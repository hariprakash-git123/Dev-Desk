import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { decryptSecret } from '../src/crypto';
import { GithubError } from '../src/github';
import {
  as,
  createTestContext,
  createUser,
  githubRepo,
  resetDatabase,
  testConfig,
  type TestUser,
} from './helpers';

const ctx = createTestContext();
let alice: TestUser;
let bob: TestUser;

const ALICE_TOKEN = 'ghu_alice';
const BOB_TOKEN = 'ghu_bob';

beforeEach(async () => {
  await resetDatabase(ctx.prisma);
  alice = await createUser(ctx.prisma, 'Alice', { accessToken: ALICE_TOKEN });
  bob = await createUser(ctx.prisma, 'Bob', { accessToken: BOB_TOKEN });
  const github = ctx.github;
  github.failWith = null;
  github.calls = [];
  github.refreshed = [];
  github.revoked = [];
  github.reposByToken = new Map([
    [
      ALICE_TOKEN,
      [
        githubRepo('501', 'storefront', { openIssuesIncludingPulls: 3, stars: 12 }),
        githubRepo('502', 'secret-plans', { private: true }),
      ],
    ],
    [BOB_TOKEN, [githubRepo('601', 'bobs-blog')]],
  ]);
  github.issues = [
    {
      id: '9001',
      number: 7,
      title: 'Cart total is wrong',
      author: 'sam',
      labels: ['bug'],
      comments: 2,
      createdAt: '2026-03-02T09:00:00Z',
      updatedAt: '2026-03-03T09:00:00Z',
      htmlUrl: 'https://github.com/octo-test/storefront/issues/7',
    },
  ];
  github.pulls = [
    {
      id: '9101',
      number: 8,
      title: 'Fix cart total',
      draft: true,
      author: 'sam',
      createdAt: '2026-03-03T10:00:00Z',
      updatedAt: '2026-03-03T11:00:00Z',
      htmlUrl: 'https://github.com/octo-test/storefront/pull/8',
    },
  ];
  github.commits = [
    {
      sha: 'abc123',
      summary: 'Recalculate totals',
      author: 'sam',
      committedAt: '2026-03-03T08:00:00Z',
      htmlUrl: 'https://github.com/octo-test/storefront/commit/abc123',
    },
  ];
});

afterAll(() => ctx.prisma.$disconnect());

const track = (user: TestUser, githubRepoId: string) =>
  as(ctx, user).post('/api/repositories').send({ githubRepoId });

describe('choosing repositories', () => {
  it('lists what GitHub lets this user’s token read, and nothing else', async () => {
    const response = await as(ctx, alice).get('/api/github/available-repos');
    expect(response.status).toBe(200);
    expect(response.body.manageAccessUrl).toBe(
      'https://github.com/apps/devdesk-test/installations/new',
    );
    expect(response.body.repositories.map((r: { name: string }) => r.name)).toEqual([
      'secret-plans',
      'storefront',
    ]);
    const bobs = await as(ctx, bob).get('/api/github/available-repos');
    expect(bobs.body.repositories.map((r: { name: string }) => r.name)).toEqual(['bobs-blog']);
  });

  it('tracks a repository using GitHub’s data, not the client’s, and syncs it', async () => {
    const response = await as(ctx, alice).post('/api/repositories').send({
      githubRepoId: '501',
      // Extra fields a tampering client might send are ignored.
      owner: 'evil',
      name: 'renamed',
      private: false,
    });
    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      owner: 'octo-test',
      name: 'storefront',
      stars: 12,
      openPulls: 1,
      openIssues: 2,
      language: 'TypeScript',
      htmlUrl: 'https://github.com/octo-test/storefront',
    });
    expect(response.body.syncedAt).not.toBeNull();
    expect(JSON.stringify(response.body)).not.toMatch(/ghu_|token/i);

    const listed = await as(ctx, alice).get('/api/github/available-repos');
    const row = listed.body.repositories.find((r: { name: string }) => r.name === 'storefront');
    expect(row.trackedId).toBe(response.body.id);
  });

  it('tracking the same repository twice does not duplicate it', async () => {
    const first = await track(alice, '501');
    const second = await track(alice, '501');
    expect(second.body.id).toBe(first.body.id);
    expect(await ctx.prisma.repository.count()).toBe(1);
  });

  it('refuses a repository the user’s own token cannot read', async () => {
    // 601 is Bob's. Alice knows the id, but GitHub does not list it for her.
    const response = await track(alice, '601');
    expect(response.status).toBe(404);
    expect(await ctx.prisma.repository.count()).toBe(0);
  });

  it.each([{}, { githubRepoId: 'abc' }, { githubRepoId: '1; DROP TABLE users' }])(
    'rejects invalid input %j',
    async (body) => {
      expect((await as(ctx, alice).post('/api/repositories').send(body)).status).toBe(400);
    },
  );

  it('requires a session', async () => {
    expect((await as(ctx, null).get('/api/github/available-repos')).status).toBe(401);
    expect((await as(ctx, null).get('/api/repositories')).status).toBe(401);
  });
});

describe('reading a tracked repository', () => {
  let repositoryId: string;

  beforeEach(async () => {
    repositoryId = (await track(alice, '501')).body.id;
  });

  it('returns open issues and pull requests with links back to GitHub', async () => {
    const issues = await as(ctx, alice).get(`/api/repositories/${repositoryId}/issues`);
    expect(issues.body).toEqual([
      expect.objectContaining({
        number: 7,
        title: 'Cart total is wrong',
        repositoryId,
        labels: ['bug'],
        htmlUrl: 'https://github.com/octo-test/storefront/issues/7',
      }),
    ]);
    const pulls = await as(ctx, alice).get(`/api/repositories/${repositoryId}/pulls`);
    expect(pulls.body[0]).toMatchObject({ number: 8, draft: true, review: null, checks: null });
  });

  it('serves a repeat request from the short cache instead of calling GitHub again', async () => {
    await as(ctx, alice).get(`/api/repositories/${repositoryId}/issues`);
    const before = ctx.github.calls.filter((call) => call === 'listOpenIssues').length;
    await as(ctx, alice).get(`/api/repositories/${repositoryId}/issues`);
    expect(ctx.github.calls.filter((call) => call === 'listOpenIssues').length).toBe(before);
  });

  it('stores recent activity once, however many times it syncs', async () => {
    const countBefore = await ctx.prisma.activityEvent.count();
    expect(countBefore).toBe(3);
    const synced = await as(ctx, alice).post(`/api/repositories/${repositoryId}/sync`);
    expect(synced.status).toBe(200);
    expect(await ctx.prisma.activityEvent.count()).toBe(3);
    expect(await ctx.prisma.repositorySnapshot.count()).toBe(2);

    const feed = await as(ctx, alice).get('/api/activity');
    expect(feed.body.map((e: { title: string }) => e.title)).toEqual([
      'Pull request #8 opened',
      'Recalculate totals',
      'Issue #7 opened',
    ]);
    expect(feed.body[0]).toMatchObject({ kind: 'pull_request', repositoryId });
  });

  it('picks up a rename on the next sync', async () => {
    ctx.github.reposByToken.set(ALICE_TOKEN, [githubRepo('501', 'storefront')]);
    const repos = ctx.github.reposByToken.get(ALICE_TOKEN)!;
    // GitHub still answers the old path after a rename, returning the new name.
    ctx.github.getRepo = async () => ({ ...repos[0]!, name: 'shop' });
    const synced = await as(ctx, alice).post(`/api/repositories/${repositoryId}/sync`);
    expect(synced.body.name).toBe('shop');
  });

  it('keeps another user out of every repository endpoint', async () => {
    for (const [method, path] of [
      ['get', `/api/repositories/${repositoryId}`],
      ['get', `/api/repositories/${repositoryId}/issues`],
      ['get', `/api/repositories/${repositoryId}/pulls`],
      ['post', `/api/repositories/${repositoryId}/sync`],
      ['delete', `/api/repositories/${repositoryId}`],
    ] as const) {
      const response = await as(ctx, bob)[method](path);
      expect(response.status, `${method} ${path}`).toBe(404);
    }
    expect((await as(ctx, bob).get('/api/repositories')).body).toEqual([]);
    expect((await as(ctx, bob).get('/api/activity')).body).toEqual([]);
    expect((await as(ctx, bob).get(`/api/activity?repositoryId=${repositoryId}`)).body).toEqual([]);
    expect(await ctx.prisma.repository.count()).toBe(1);
  });

  it('removing a repository deletes its snapshots and activity', async () => {
    expect((await as(ctx, alice).delete(`/api/repositories/${repositoryId}`)).status).toBe(204);
    expect(await ctx.prisma.repositorySnapshot.count()).toBe(0);
    expect(await ctx.prisma.activityEvent.count()).toBe(0);
  });
});

describe('GitHub failures', () => {
  it('reports a rate limit as temporary, with the time to retry', async () => {
    const repositoryId = (await track(alice, '501')).body.id;
    ctx.github.failWith = new GithubError(
      'rate_limited',
      'GitHub rate limit reached.',
      new Date('2026-03-03T12:30:00Z'),
    );
    const response = await as(ctx, alice).post(`/api/repositories/${repositoryId}/sync`);
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('github_rate_limited');
    expect(response.body.error.message).toContain('12:30 UTC');
  });

  it('reports GitHub being unreachable without leaking details', async () => {
    ctx.github.failWith = new GithubError('unavailable', 'GitHub answered with HTTP 500.');
    const response = await as(ctx, alice).get('/api/github/available-repos');
    expect(response.status).toBe(502);
    expect(response.body.error.message).not.toContain('500');
  });

  it('asks the user to reconnect when GitHub rejects the token', async () => {
    ctx.github.failWith = new GithubError('unauthorized', 'GitHub rejected the token.');
    const response = await as(ctx, alice).get('/api/github/available-repos');
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('github_reconnect_required');
  });

  it('says so when a tracked repository is no longer readable', async () => {
    const repositoryId = (await track(alice, '501')).body.id;
    ctx.github.reposByToken.set(ALICE_TOKEN, []);
    const response = await as(ctx, alice).post(`/api/repositories/${repositoryId}/sync`);
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('github_not_found');
  });
});

describe('token lifetime', () => {
  it('refreshes an expiring token once and stores the new one encrypted', async () => {
    const carol = await createUser(ctx.prisma, 'Carol', {
      accessToken: 'ghu_old',
      expiresAt: new Date(Date.now() + 60_000),
      refreshToken: 'ghr_carol',
    });
    ctx.github.reposByToken.set('ghu_refreshed', [githubRepo('701', 'carols-repo')]);

    // Two requests at once must not both spend the single-use refresh token.
    const [first, second] = await Promise.all([
      as(ctx, carol).get('/api/github/available-repos'),
      as(ctx, carol).get('/api/github/available-repos'),
    ]);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(ctx.github.refreshed).toEqual(['ghr_carol']);

    const stored = await ctx.prisma.githubConnection.findUniqueOrThrow({
      where: { userId: carol.id },
    });
    expect(stored.encryptedToken).not.toContain('ghu_refreshed');
    expect(decryptSecret(stored.encryptedToken, testConfig.tokenEncryptionKey)).toBe(
      'ghu_refreshed',
    );
    expect(decryptSecret(stored.encryptedRefreshToken!, testConfig.tokenEncryptionKey)).toBe(
      'ghr_rotated',
    );
  });

  it('asks to reconnect when the token expired and cannot be refreshed', async () => {
    const dave = await createUser(ctx.prisma, 'Dave', {
      accessToken: 'ghu_old',
      expiresAt: new Date(Date.now() - 1000),
      refreshToken: null,
    });
    const response = await as(ctx, dave).get('/api/github/available-repos');
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('github_reconnect_required');
  });
});

describe('disconnecting GitHub', () => {
  it('revokes access, deletes GitHub data and tokens, keeps projects, and signs out', async () => {
    await track(alice, '501');
    await as(ctx, alice).post('/api/projects').send({ name: 'Keep me' });

    expect((await as(ctx, alice).delete('/api/github/connection')).status).toBe(204);

    expect(ctx.github.revoked).toEqual([ALICE_TOKEN]);
    const connection = await ctx.prisma.githubConnection.findUniqueOrThrow({
      where: { userId: alice.id },
    });
    expect(connection.encryptedToken).toBe('');
    expect(connection.encryptedRefreshToken).toBeNull();
    expect(await ctx.prisma.repository.count({ where: { userId: alice.id } })).toBe(0);
    // GitHub events go; the record of creating the kept project stays.
    expect(await ctx.prisma.activityEvent.count({ where: { repositoryId: { not: null } } })).toBe(
      0,
    );
    expect(await ctx.prisma.project.count({ where: { userId: alice.id } })).toBe(1);
    expect((await as(ctx, alice).get('/api/me')).status).toBe(401);
    // Bob is unaffected.
    expect((await as(ctx, bob).get('/api/me')).status).toBe(200);
  });

  it('deleting the account also revokes access at GitHub', async () => {
    await as(ctx, alice).delete('/api/me');
    expect(ctx.github.revoked).toEqual([ALICE_TOKEN]);
  });

  it('still deletes local data when GitHub cannot be reached', async () => {
    ctx.github.revokeGrant = async () => {
      throw new GithubError('unavailable', 'down');
    };
    expect((await as(ctx, alice).delete('/api/github/connection')).status).toBe(204);
    const connection = await ctx.prisma.githubConnection.findUniqueOrThrow({
      where: { userId: alice.id },
    });
    expect(connection.encryptedToken).toBe('');
  });
});
