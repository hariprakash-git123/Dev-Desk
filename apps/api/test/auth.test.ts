import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret, pkceChallenge, sha256 } from '../src/crypto';
import { loadConfig } from '../src/config';
import {
  as,
  createTestContext,
  createUser,
  resetDatabase,
  SESSION_COOKIE,
  testConfig,
  WEB_ORIGIN,
} from './helpers';

const ctx = createTestContext();

beforeEach(async () => {
  await resetDatabase(ctx.prisma);
  ctx.github.failExchange = false;
  ctx.github.lastExchange = null;
});

afterAll(() => ctx.prisma.$disconnect());

const cookiesOf = (response: request.Response): string[] =>
  ([] as string[]).concat(response.headers['set-cookie'] ?? []);

/** Runs /start and returns what a browser would hold afterwards. */
async function startSignIn() {
  const response = await request(ctx.app).get('/api/auth/github/start');
  const location = new URL(response.headers.location as string);
  const oauthCookie = cookiesOf(response).find((cookie) => cookie.startsWith('devdesk_oauth='));
  return {
    response,
    state: location.searchParams.get('state') as string,
    challenge: location.searchParams.get('code_challenge') as string,
    oauthCookie: oauthCookie as string,
    cookieHeader: (oauthCookie as string).split(';')[0] as string,
  };
}

describe('GET /api/session', () => {
  it('reports no user and that sign-in is available', async () => {
    const response = await request(ctx.app).get('/api/session');
    expect(response.body).toEqual({ user: null, signInAvailable: true });
  });

  it('reports the signed-in user without any secret fields', async () => {
    const user = await createUser(ctx.prisma, 'Alice');
    const response = await as(ctx, user).get('/api/session');
    expect(response.body).toEqual({
      user: { id: user.id, name: 'Alice', githubLogin: null },
      signInAvailable: true,
    });
  });

  it('reports sign-in as unavailable when GitHub is not configured', async () => {
    const bare = createTestContext({ withGithub: false });
    expect((await request(bare.app).get('/api/session')).body.signInAvailable).toBe(false);
    const start = await request(bare.app).get('/api/auth/github/start');
    expect(start.status).toBe(503);
    await bare.prisma.$disconnect();
  });
});

describe('GitHub sign-in', () => {
  it('redirects to GitHub with a state and PKCE challenge held in an HttpOnly cookie', async () => {
    const { response, state, challenge, oauthCookie } = await startSignIn();
    expect(response.status).toBe(302);
    expect(state.length).toBeGreaterThanOrEqual(43);
    expect(oauthCookie).toMatch(/HttpOnly/i);
    expect(oauthCookie).toMatch(/SameSite=Lax/i);
    expect(oauthCookie).toMatch(/Path=\/api\/auth\/github/);
    const verifier = decodeURIComponent(oauthCookie.split(';')[0]!.split('=')[1]!).split('.')[1]!;
    expect(pkceChallenge(verifier)).toBe(challenge);
  });

  it('creates the user, stores only encrypted tokens and starts a session', async () => {
    const { state, cookieHeader } = await startSignIn();
    const response = await request(ctx.app)
      .get(`/api/auth/github/callback?code=abc&state=${state}`)
      .set('Cookie', cookieHeader);

    expect(response.status).toBe(302);
    expect(response.headers.location).toBe(`${WEB_ORIGIN}/`);

    const connection = await ctx.prisma.githubConnection.findFirstOrThrow();
    expect(connection.providerUserId).toBe('1001');
    expect(connection.encryptedToken).not.toContain(ctx.github.tokens.accessToken);
    expect(connection.encryptedRefreshToken).not.toContain('ghr_plaintext_refresh_token');
    expect(decryptSecret(connection.encryptedToken, testConfig.tokenEncryptionKey)).toBe(
      ctx.github.tokens.accessToken,
    );

    const sessionCookie = cookiesOf(response).find((c) => c.startsWith(`${SESSION_COOKIE}=`))!;
    expect(sessionCookie).toMatch(/HttpOnly/i);
    expect(sessionCookie).toMatch(/SameSite=Lax/i);
    const token = decodeURIComponent(sessionCookie.split(';')[0]!.split('=')[1]!);
    const session = await ctx.prisma.session.findFirstOrThrow();
    // Only a hash of the cookie is stored.
    expect(session.tokenHash).toBe(sha256(token));
    expect(session.tokenHash).not.toBe(token);

    const me = await request(ctx.app).get('/api/me').set('Cookie', sessionCookie.split(';')[0]!);
    expect(me.body).toMatchObject({ name: 'Octo Test', githubLogin: 'octo-test' });
    expect(JSON.stringify(me.body)).not.toMatch(/token/i);

    const audit = await ctx.prisma.auditLog.findMany();
    expect(audit.map((entry) => entry.action)).toEqual(['auth.login']);
  });

  it('signing in twice with the same GitHub account reuses the user', async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const { state, cookieHeader } = await startSignIn();
      await request(ctx.app)
        .get(`/api/auth/github/callback?code=abc&state=${state}`)
        .set('Cookie', cookieHeader);
    }
    expect(await ctx.prisma.user.count()).toBe(1);
    expect(await ctx.prisma.githubConnection.count()).toBe(1);
    expect(await ctx.prisma.session.count()).toBe(2);
  });

  it.each([
    ['a state that does not match the cookie', (s: string) => `code=abc&state=${s}x`, true],
    ['no cookie at all', (s: string) => `code=abc&state=${s}`, false],
    ['no code', (s: string) => `state=${s}`, true],
  ])('refuses %s', async (_label, query, sendCookie) => {
    const { state, cookieHeader } = await startSignIn();
    const req = request(ctx.app).get(`/api/auth/github/callback?${query(state)}`);
    if (sendCookie) req.set('Cookie', cookieHeader);
    const response = await req;
    expect(response.headers.location).toBe(`${WEB_ORIGIN}/settings?signin=failed`);
    expect(ctx.github.lastExchange).toBeNull();
    expect(await ctx.prisma.user.count()).toBe(0);
    expect(cookiesOf(response).some((c) => c.startsWith(`${SESSION_COOKIE}=`))).toBe(false);
  });

  it('reports a cancelled sign-in and a GitHub failure without creating anything', async () => {
    const first = await startSignIn();
    const cancelled = await request(ctx.app)
      .get(`/api/auth/github/callback?error=access_denied&state=${first.state}`)
      .set('Cookie', first.cookieHeader);
    expect(cancelled.headers.location).toBe(`${WEB_ORIGIN}/settings?signin=cancelled`);

    ctx.github.failExchange = true;
    const second = await startSignIn();
    const failed = await request(ctx.app)
      .get(`/api/auth/github/callback?code=abc&state=${second.state}`)
      .set('Cookie', second.cookieHeader);
    expect(failed.headers.location).toBe(`${WEB_ORIGIN}/settings?signin=failed`);
    expect(await ctx.prisma.user.count()).toBe(0);
  });
});

describe('sign-out and account deletion', () => {
  it('sign-out ends the session on the server, not just in the browser', async () => {
    const user = await createUser(ctx.prisma, 'Alice');
    expect((await as(ctx, user).post('/api/auth/logout')).status).toBe(204);
    expect(await ctx.prisma.session.count()).toBe(0);
    // Replaying the old cookie no longer works.
    expect((await as(ctx, user).get('/api/me')).status).toBe(401);
  });

  it('deleting the account removes every row the user owned', async () => {
    const user = await createUser(ctx.prisma, 'Alice');
    const project = await as(ctx, user).post('/api/projects').send({ name: 'P' });
    await as(ctx, user).post('/api/tasks').send({
      title: 'T',
      projectId: project.body.id,
      repositoryId: null,
      priority: 'low',
      dueAt: null,
    });

    expect((await as(ctx, user).delete('/api/me')).status).toBe(204);
    for (const table of ['user', 'session', 'project', 'task', 'githubConnection'] as const) {
      // @ts-expect-error -- each delegate has count(); the union is too wide for TypeScript.
      expect(await ctx.prisma[table].count(), table).toBe(0);
    }
    // The deletion itself stays on record, detached from the removed user.
    const audit = await ctx.prisma.auditLog.findMany({ where: { action: 'account.delete' } });
    expect(audit).toHaveLength(1);
    expect(audit[0]?.userId).toBeNull();
  });
});

describe('token encryption', () => {
  const key = Buffer.alloc(32, 1);

  it('round-trips and never produces the same ciphertext twice', () => {
    const first = encryptSecret('secret-value', key);
    const second = encryptSecret('secret-value', key);
    expect(first).not.toBe(second);
    expect(decryptSecret(first, key)).toBe('secret-value');
  });

  it('refuses a tampered value and the wrong key', () => {
    const stored = encryptSecret('secret-value', key);
    const tampered = stored.slice(0, -2) + (stored.endsWith('AA') ? 'BB' : 'AA');
    expect(() => decryptSecret(tampered, key)).toThrow();
    expect(() => decryptSecret(stored, Buffer.alloc(32, 2))).toThrow();
    expect(() => decryptSecret('garbage', key)).toThrow();
  });
});

describe('configuration', () => {
  const valid = {
    DATABASE_URL: 'postgresql://u:p@localhost/db',
    TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString('base64'),
  };

  it('accepts a valid environment and leaves sign-in off without GitHub credentials', () => {
    expect(loadConfig(valid).github).toBeNull();
  });

  it('treats blank GitHub credentials, as in a fresh .env, as not set', () => {
    const config = loadConfig({ ...valid, GITHUB_APP_CLIENT_ID: '', GITHUB_APP_CLIENT_SECRET: '' });
    expect(config.github).toBeNull();
  });

  it('turns sign-in on when both GitHub credentials are present', () => {
    const config = loadConfig({
      ...valid,
      GITHUB_APP_CLIENT_ID: 'Iv1.example',
      GITHUB_APP_CLIENT_SECRET: 'example-secret',
    });
    expect(config.github).toEqual({ clientId: 'Iv1.example', clientSecret: 'example-secret' });
  });

  it('prefers API_PORT, then the host-provided PORT, then 4000', () => {
    expect(loadConfig({ ...valid, API_PORT: '4100', PORT: '5173' }).port).toBe(4100);
    expect(loadConfig({ ...valid, PORT: '10000' }).port).toBe(10000);
    expect(loadConfig(valid).port).toBe(4000);
  });

  it('listens on every interface unless API_HOST names an IP address', () => {
    expect(loadConfig(valid).host).toBeNull();
    expect(loadConfig({ ...valid, API_HOST: '' }).host).toBeNull();
    expect(loadConfig({ ...valid, API_HOST: '127.0.0.1' }).host).toBe('127.0.0.1');
    expect(loadConfig({ ...valid, API_HOST: '::1' }).host).toBe('::1');
    for (const bad of ['localhost', 'example.com', '127.0.0.1:4000', '999.0.0.1', ' 127.0.0.1']) {
      expect(() => loadConfig({ ...valid, API_HOST: bad })).toThrow(/API_HOST must be an IP/);
    }
  });

  it('rejects a short encryption key without echoing it', () => {
    const attempt = () => loadConfig({ ...valid, TOKEN_ENCRYPTION_KEY: 'c2hvcnQ=' });
    expect(attempt).toThrow(/32 bytes/);
    expect(attempt).not.toThrow(/c2hvcnQ=/);
  });

  it('requires https for the web origin in production', () => {
    expect(() =>
      loadConfig({ ...valid, NODE_ENV: 'production', WEB_ORIGIN: 'http://example.com' }),
    ).toThrow(/https/);
  });
});
