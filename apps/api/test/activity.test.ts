import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  as,
  createTestContext,
  createUser,
  githubRepo,
  resetDatabase,
  type TestUser,
} from './helpers';

const ctx = createTestContext();
let alice: TestUser;
let bob: TestUser;

beforeEach(async () => {
  await resetDatabase(ctx.prisma);
  alice = await createUser(ctx.prisma, 'Alice', { accessToken: 'ghu_alice' });
  bob = await createUser(ctx.prisma, 'Bob', { accessToken: 'ghu_bob' });
  ctx.github.failWith = null;
  ctx.github.issues = [];
  ctx.github.pulls = [];
  ctx.github.commits = [];
  ctx.github.reposByToken = new Map([
    ['ghu_alice', [githubRepo('501', 'storefront'), githubRepo('502', 'docs')]],
    ['ghu_bob', [githubRepo('601', 'bobs-blog')]],
  ]);
});

afterAll(() => ctx.prisma.$disconnect());

const track = async (user: TestUser, githubRepoId: string) =>
  (await as(ctx, user).post('/api/repositories').send({ githubRepoId })).body.id as string;

const newProject = async (user: TestUser, body: Record<string, unknown> = {}) =>
  as(ctx, user)
    .post('/api/projects')
    .send({ name: 'Checkout rebuild', ...body });

const newTask = async (user: TestUser, projectId: string, title = 'Write tests') =>
  as(ctx, user)
    .post('/api/tasks')
    .send({ title, projectId, repositoryId: null, priority: 'medium', dueAt: null });

const feed = async (user: TestUser, query = '') =>
  (await as(ctx, user).get(`/api/activity${query}`)).body as Array<{
    id: string;
    kind: string;
    title: string;
    detail: string;
    href: string;
    occurredAt: string;
    repositoryId: string | null;
  }>;

describe('linking repositories to a project', () => {
  it('creates a project with its repository links in one step', async () => {
    const storefront = await track(alice, '501');
    const docs = await track(alice, '502');
    const response = await newProject(alice, { repositoryIds: [storefront, docs] });
    expect(response.status).toBe(201);
    expect(response.body.repositoryIds.sort()).toEqual([storefront, docs].sort());
  });

  it('replaces the links on update and leaves them alone when not mentioned', async () => {
    const storefront = await track(alice, '501');
    const docs = await track(alice, '502');
    const id = (await newProject(alice, { repositoryIds: [storefront] })).body.id;

    const renamed = await as(ctx, alice).patch(`/api/projects/${id}`).send({ name: 'Renamed' });
    expect(renamed.body.repositoryIds).toEqual([storefront]);

    const relinked = await as(ctx, alice)
      .patch(`/api/projects/${id}`)
      .send({ repositoryIds: [docs] });
    expect(relinked.status).toBe(200);
    expect(relinked.body).toMatchObject({ name: 'Renamed', repositoryIds: [docs] });

    const cleared = await as(ctx, alice).patch(`/api/projects/${id}`).send({ repositoryIds: [] });
    expect(cleared.body.repositoryIds).toEqual([]);
  });

  it('ignores a repository listed twice', async () => {
    const storefront = await track(alice, '501');
    const response = await newProject(alice, { repositoryIds: [storefront, storefront] });
    expect(response.body.repositoryIds).toEqual([storefront]);
  });

  it('refuses another user’s repository and creates nothing at all', async () => {
    const bobsRepo = await track(bob, '601');
    const response = await newProject(alice, { repositoryIds: [bobsRepo] });
    expect(response.status).toBe(404);
    // The whole transaction rolled back: no project, no feed entry, no audit entry.
    expect(await ctx.prisma.project.count({ where: { userId: alice.id } })).toBe(0);
    expect(await feed(alice)).toEqual([]);
    expect(await ctx.prisma.auditLog.count({ where: { action: 'project.create' } })).toBe(0);
  });

  it('refuses to add another user’s repository to an existing project', async () => {
    const storefront = await track(alice, '501');
    const bobsRepo = await track(bob, '601');
    const id = (await newProject(alice, { repositoryIds: [storefront] })).body.id;
    const response = await as(ctx, alice)
      .patch(`/api/projects/${id}`)
      .send({ name: 'Should not stick', repositoryIds: [storefront, bobsRepo] });
    expect(response.status).toBe(404);
    const unchanged = await as(ctx, alice).get(`/api/projects/${id}`);
    expect(unchanged.body).toMatchObject({ name: 'Checkout rebuild', repositoryIds: [storefront] });
  });

  it('does not let a user change links on another user’s project', async () => {
    const id = (await newProject(alice)).body.id;
    const bobsRepo = await track(bob, '601');
    const response = await as(ctx, bob)
      .patch(`/api/projects/${id}`)
      .send({ repositoryIds: [bobsRepo] });
    expect(response.status).toBe(404);
    expect(await ctx.prisma.projectRepository.count()).toBe(0);
  });

  it('the database itself rejects a link between two users’ records', async () => {
    const id = (await newProject(alice)).body.id;
    const bobsRepo = await track(bob, '601');
    for (const userId of [alice.id, bob.id]) {
      await expect(
        ctx.prisma.projectRepository.create({
          data: { projectId: id, repositoryId: bobsRepo, userId },
        }),
      ).rejects.toThrow();
    }
  });

  it('rejects malformed ids and too many repositories', async () => {
    expect((await newProject(alice, { repositoryIds: ['not-a-uuid'] })).status).toBe(400);
    expect((await newProject(alice, { repositoryIds: 'all' })).status).toBe(400);
    const tooMany = Array.from(
      { length: 21 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    );
    expect((await newProject(alice, { repositoryIds: tooMany })).status).toBe(400);
  });

  it('stops tracking a repository without deleting the project', async () => {
    const storefront = await track(alice, '501');
    const id = (await newProject(alice, { repositoryIds: [storefront] })).body.id;
    await as(ctx, alice).delete(`/api/repositories/${storefront}`);
    expect((await as(ctx, alice).get(`/api/projects/${id}`)).body.repositoryIds).toEqual([]);
  });
});

describe('recording activity', () => {
  it('records project creation, task creation and task completion', async () => {
    const projectId = (await newProject(alice)).body.id;
    const taskId = (await newTask(alice, projectId)).body.id;
    await as(ctx, alice).patch(`/api/tasks/${taskId}`).send({ status: 'done' });

    const events = await feed(alice);
    expect(events.map((event) => [event.kind, event.title, event.detail])).toEqual([
      ['task', 'Task completed', 'Write tests'],
      ['task', 'Task created', 'Write tests'],
      ['project', 'Project created', 'Checkout rebuild'],
    ]);
    expect(events.every((event) => event.href === `/projects/${projectId}`)).toBe(true);
  });

  it('does not record edits that are not one of the agreed events', async () => {
    const projectId = (await newProject(alice)).body.id;
    const taskId = (await newTask(alice, projectId)).body.id;
    await as(ctx, alice).patch(`/api/tasks/${taskId}`).send({ title: 'Renamed' });
    await as(ctx, alice).patch(`/api/tasks/${taskId}`).send({ status: 'in_progress' });
    await as(ctx, alice)
      .patch(`/api/tasks/${taskId}`)
      .send({ priority: 'high', dueAt: '2026-04-01' });
    await as(ctx, alice).patch(`/api/projects/${projectId}`).send({ status: 'paused' });
    await as(ctx, alice).delete(`/api/tasks/${taskId}`);
    expect((await feed(alice)).map((event) => event.title)).toEqual([
      'Task created',
      'Project created',
    ]);
  });

  it('records one completion however many times the same update is repeated', async () => {
    const projectId = (await newProject(alice)).body.id;
    const taskId = (await newTask(alice, projectId)).body.id;
    const complete = () => as(ctx, alice).patch(`/api/tasks/${taskId}`).send({ status: 'done' });

    await complete();
    await complete();
    // Several at once, as a double-click or a retry would send them.
    const responses = await Promise.all([complete(), complete(), complete()]);
    expect(responses.every((response) => response.status === 200)).toBe(true);

    const completions = (await feed(alice)).filter((event) => event.title === 'Task completed');
    expect(completions).toHaveLength(1);
  });

  it('records exactly one completion when two requests complete a task at the same moment', async () => {
    const projectId = (await newProject(alice)).body.id;
    const taskId = (await newTask(alice, projectId)).body.id;
    await Promise.all(
      Array.from({ length: 5 }, () =>
        as(ctx, alice).patch(`/api/tasks/${taskId}`).send({ status: 'done' }),
      ),
    );
    expect(await ctx.prisma.activityEvent.count({ where: { eventType: 'task_completed' } })).toBe(
      1,
    );
  });

  it('records a second completion after the task is reopened', async () => {
    const projectId = (await newProject(alice)).body.id;
    const taskId = (await newTask(alice, projectId)).body.id;
    const setStatus = (status: string) =>
      as(ctx, alice).patch(`/api/tasks/${taskId}`).send({ status });
    await setStatus('done');
    await setStatus('todo');
    await setStatus('done');
    const completions = (await feed(alice)).filter((event) => event.title === 'Task completed');
    expect(completions).toHaveLength(2);
  });

  it('uses the task’s new title and other edits sent with the completing update', async () => {
    const projectId = (await newProject(alice)).body.id;
    const taskId = (await newTask(alice, projectId)).body.id;
    const response = await as(ctx, alice)
      .patch(`/api/tasks/${taskId}`)
      .send({ status: 'done', title: 'Final title', priority: 'high' });
    expect(response.body).toMatchObject({ status: 'done', title: 'Final title', priority: 'high' });
    expect((await feed(alice))[0]).toMatchObject({
      title: 'Task completed',
      detail: 'Final title',
    });
  });

  it('records nothing when the change is rejected', async () => {
    const projectId = (await newProject(alice)).body.id;
    const before = await ctx.prisma.activityEvent.count();
    await newTask(alice, projectId, '');
    await as(ctx, alice).post('/api/tasks').send({
      title: 'Orphan',
      projectId: '00000000-0000-4000-8000-000000000000',
      repositoryId: null,
      priority: 'low',
      dueAt: null,
    });
    await as(ctx, alice).post('/api/projects').send({ name: '' });
    expect(await ctx.prisma.activityEvent.count()).toBe(before);
  });

  it('ties every event to the signed-in user, whatever the request body says', async () => {
    const response = await as(ctx, alice)
      .post('/api/projects')
      .send({ name: 'Mine', userId: bob.id });
    expect(response.status).toBe(201);
    const events = await ctx.prisma.activityEvent.findMany();
    expect(events).toHaveLength(1);
    expect(events[0]?.userId).toBe(alice.id);
    expect(await feed(bob)).toEqual([]);
  });

  it('never shows one user’s activity to another, including through filters and cursors', async () => {
    const projectId = (await newProject(alice)).body.id;
    const taskId = (await newTask(alice, projectId)).body.id;
    await as(ctx, alice).patch(`/api/tasks/${taskId}`).send({ status: 'done' });
    const alicesEvents = await feed(alice);
    const last = alicesEvents.at(-1)!;

    expect(await feed(bob)).toEqual([]);
    expect(await feed(bob, '?kind=task')).toEqual([]);
    expect(await feed(bob, '?kind=project')).toEqual([]);
    expect(
      await feed(bob, `?before=${alicesEvents[0]!.occurredAt}_${alicesEvents[0]!.id}`),
    ).toEqual([]);
    expect(await feed(bob, `?before=${last.occurredAt}_${last.id}`)).toEqual([]);
    // Bob cannot complete Alice's task, and trying leaves no trace in either feed.
    await as(ctx, bob).patch(`/api/tasks/${taskId}`).send({ status: 'todo' });
    expect(await feed(alice)).toHaveLength(alicesEvents.length);
  });

  it('deleting the account deletes its activity', async () => {
    const projectId = (await newProject(alice)).body.id;
    await newTask(alice, projectId);
    await as(ctx, alice).delete('/api/me');
    expect(await ctx.prisma.activityEvent.count()).toBe(0);
  });
});

describe('reading the feed', () => {
  it('merges GitHub events with task and project events, newest first', async () => {
    ctx.github.commits = [
      {
        sha: 'abc123',
        summary: 'Recalculate totals',
        author: 'sam',
        committedAt: '2026-03-03T08:00:00Z',
        htmlUrl: 'https://github.com/octo-test/storefront/commit/abc123',
      },
    ];
    const repositoryId = await track(alice, '501');
    const projectId = (await newProject(alice)).body.id;
    await newTask(alice, projectId);

    const events = await feed(alice);
    expect(events.map((event) => event.title)).toEqual([
      'Task created',
      'Project created',
      'Recalculate totals',
    ]);
    expect(events[2]).toMatchObject({
      kind: 'commit',
      repositoryId,
      href: 'https://github.com/octo-test/storefront/commit/abc123',
    });
  });

  it('filters by kind on the server', async () => {
    const projectId = (await newProject(alice)).body.id;
    await newTask(alice, projectId);
    expect((await feed(alice, '?kind=project')).map((e) => e.title)).toEqual(['Project created']);
    expect((await feed(alice, '?kind=task')).map((e) => e.title)).toEqual(['Task created']);
    expect(await feed(alice, '?kind=commit')).toEqual([]);
    expect((await as(ctx, alice).get('/api/activity?kind=everything')).status).toBe(400);
  });

  it('pages through every event exactly once, even when events share a timestamp', async () => {
    const projectId = (await newProject(alice)).body.id;
    for (let index = 0; index < 6; index++) await newTask(alice, projectId, `Task ${index}`);
    // Force ties: the cursor must still walk every row without repeats or gaps.
    await ctx.prisma.activityEvent.updateMany({
      data: { occurredAt: new Date('2026-03-03T10:00:00.000Z') },
    });

    const seen: string[] = [];
    let cursor = '';
    for (let page = 0; page < 10; page++) {
      const events = await feed(alice, `?limit=3${cursor}`);
      seen.push(...events.map((event) => event.id));
      if (events.length < 3) break;
      const last = events.at(-1)!;
      cursor = `&before=${last.occurredAt}_${last.id}`;
    }
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
  });

  it('rejects a malformed cursor', async () => {
    for (const before of ['yesterday', "2026-03-03T10:00:00.000Z_'; DROP TABLE users;--"]) {
      const response = await as(ctx, alice).get(
        `/api/activity?before=${encodeURIComponent(before)}`,
      );
      expect(response.status).toBe(400);
    }
  });

  it('requires a session', async () => {
    expect((await as(ctx, null).get('/api/activity')).status).toBe(401);
  });
});
