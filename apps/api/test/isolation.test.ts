import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { as, createTestContext, createUser, resetDatabase, type TestUser } from './helpers';

/**
 * The Phase 2 completion check: two users cannot reach each other's data.
 * Alice owns a project and a task; every test below is Bob trying to get at them.
 */
const ctx = createTestContext();
let alice: TestUser;
let bob: TestUser;
let projectId: string;
let taskId: string;

beforeEach(async () => {
  await resetDatabase(ctx.prisma);
  alice = await createUser(ctx.prisma, 'Alice');
  bob = await createUser(ctx.prisma, 'Bob');
  const project = await as(ctx, alice).post('/api/projects').send({ name: 'Alice project' });
  projectId = project.body.id;
  const task = await as(ctx, alice)
    .post('/api/tasks')
    .send({ title: 'Alice task', projectId, repositoryId: null, priority: 'high', dueAt: null });
  taskId = task.body.id;
});

afterAll(() => ctx.prisma.$disconnect());

describe('unauthenticated requests', () => {
  it.each([
    ['get', '/api/me'],
    ['get', '/api/projects'],
    ['post', '/api/projects'],
    ['get', '/api/tasks'],
    ['post', '/api/tasks'],
    ['delete', '/api/me'],
  ] as const)('%s %s returns 401', async (method, path) => {
    const response = await as(ctx, null)[method](path);
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('unauthenticated');
  });

  it('rejects a session cookie that matches no session', async () => {
    const response = await as(ctx, { id: 'x', cookie: 'devdesk_session=not-a-real-token' }).get(
      '/api/projects',
    );
    expect(response.status).toBe(401);
  });

  it('rejects an expired session', async () => {
    await ctx.prisma.session.updateMany({
      where: { userId: alice.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await as(ctx, alice).get('/api/projects')).status).toBe(401);
  });
});

describe('cross-user access', () => {
  it('lists only the caller’s own projects and tasks', async () => {
    expect((await as(ctx, bob).get('/api/projects')).body).toEqual([]);
    expect((await as(ctx, bob).get('/api/tasks')).body).toEqual([]);
    expect((await as(ctx, alice).get('/api/projects')).body).toHaveLength(1);
    expect((await as(ctx, alice).get('/api/tasks')).body).toHaveLength(1);
  });

  it('does not let a filter reach into another user’s project', async () => {
    const response = await as(ctx, bob).get(`/api/tasks?projectId=${projectId}`);
    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);
  });

  it.each([
    ['get', () => `/api/projects/${projectId}`, undefined],
    ['patch', () => `/api/projects/${projectId}`, { name: 'Taken over' }],
    ['delete', () => `/api/projects/${projectId}`, undefined],
    ['get', () => `/api/tasks/${taskId}`, undefined],
    ['patch', () => `/api/tasks/${taskId}`, { status: 'done' }],
    ['delete', () => `/api/tasks/${taskId}`, undefined],
  ] as const)(
    '%s on another user’s record returns 404 and changes nothing',
    async (method, path, body) => {
      const response = await as(ctx, bob)[method](path()).send(body);
      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe('not_found');

      const project = await ctx.prisma.project.findUniqueOrThrow({ where: { id: projectId } });
      const task = await ctx.prisma.task.findUniqueOrThrow({ where: { id: taskId } });
      expect(project.name).toBe('Alice project');
      expect(task.status).toBe('todo');
    },
  );

  it('answers the same way for a record that does not exist at all', async () => {
    const missing = '00000000-0000-4000-8000-000000000000';
    const other = await as(ctx, bob).get(`/api/projects/${projectId}`);
    const none = await as(ctx, bob).get(`/api/projects/${missing}`);
    expect(none.status).toBe(other.status);
    expect(none.body).toEqual(other.body);
  });

  it('refuses to create a task inside another user’s project', async () => {
    const response = await as(ctx, bob)
      .post('/api/tasks')
      .send({ title: 'Intruder', projectId, repositoryId: null, priority: 'low', dueAt: null });
    expect(response.status).toBe(404);
    expect(await ctx.prisma.task.count()).toBe(1);
  });

  it('refuses to move a task into another user’s project', async () => {
    const own = await as(ctx, bob).post('/api/projects').send({ name: 'Bob project' });
    const task = await as(ctx, bob).post('/api/tasks').send({
      title: 'Bob task',
      projectId: own.body.id,
      repositoryId: null,
      priority: 'low',
      dueAt: null,
    });
    const response = await as(ctx, bob).patch(`/api/tasks/${task.body.id}`).send({ projectId });
    expect(response.status).toBe(404);
  });

  it('refuses to link a task to another user’s repository', async () => {
    const repository = await ctx.prisma.repository.create({
      data: {
        userId: alice.id,
        githubRepoId: '42',
        owner: 'alice',
        name: 'secret',
        private: true,
        defaultBranch: 'main',
        htmlUrl: 'https://github.com/alice/secret',
      },
    });
    const own = await as(ctx, bob).post('/api/projects').send({ name: 'Bob project' });
    const response = await as(ctx, bob).post('/api/tasks').send({
      title: 'Peek',
      projectId: own.body.id,
      repositoryId: repository.id,
      priority: 'low',
      dueAt: null,
    });
    expect(response.status).toBe(404);
  });

  it('the database itself rejects a task that points at another user’s project', async () => {
    await expect(
      ctx.prisma.task.create({ data: { userId: bob.id, projectId, title: 'Bypass' } }),
    ).rejects.toThrow();
  });

  it('deleting one account leaves the other untouched', async () => {
    expect((await as(ctx, bob).delete('/api/me')).status).toBe(204);
    expect(await ctx.prisma.user.count()).toBe(1);
    expect((await as(ctx, alice).get('/api/tasks')).body).toHaveLength(1);
    expect((await as(ctx, bob).get('/api/me')).status).toBe(401);
  });
});
