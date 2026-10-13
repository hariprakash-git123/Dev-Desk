import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  as,
  createTestContext,
  createUser,
  resetDatabase,
  WEB_ORIGIN,
  type TestUser,
} from './helpers';

const ctx = createTestContext();
let user: TestUser;

beforeEach(async () => {
  await resetDatabase(ctx.prisma);
  user = await createUser(ctx.prisma, 'Alice');
});

afterAll(() => ctx.prisma.$disconnect());

const newProject = async (name = 'Checkout rebuild') =>
  (await as(ctx, user).post('/api/projects').send({ name })).body.id as string;

describe('health', () => {
  it('reports liveness and readiness without a session', async () => {
    expect((await request(ctx.app).get('/api/health/live')).body).toEqual({ status: 'ok' });
    expect((await request(ctx.app).get('/api/health/ready')).body).toEqual({ status: 'ok' });
  });

  it('returns JSON 404 for an unknown endpoint and tags every response with a request id', async () => {
    const response = await request(ctx.app).get('/api/nope');
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('not_found');
    expect(response.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(response.headers['x-powered-by']).toBeUndefined();
  });
});

describe('CSRF protection', () => {
  it('rejects a state-changing request without the custom header', async () => {
    const response = await request(ctx.app)
      .post('/api/projects')
      .set('Cookie', user.cookie)
      .set('Origin', WEB_ORIGIN)
      .send({ name: 'Forged' });
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('missing_csrf_header');
    expect(await ctx.prisma.project.count()).toBe(0);
  });

  it('rejects a state-changing request from another origin', async () => {
    const response = await request(ctx.app)
      .post('/api/projects')
      .set('Cookie', user.cookie)
      .set('Origin', 'https://evil.example')
      .set('X-DevDesk-Request', '1')
      .send({ name: 'Forged' });
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('bad_origin');
    expect(await ctx.prisma.project.count()).toBe(0);
  });

  it('does not answer cross-origin preflight with permission', async () => {
    const response = await request(ctx.app)
      .options('/api/projects')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'POST');
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('projects', () => {
  it('creates, reads, updates and deletes a project', async () => {
    const created = await as(ctx, user)
      .post('/api/projects')
      .send({ name: '  Docs refresh  ', description: 'Bring docs up to date' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      name: 'Docs refresh',
      status: 'active',
      repositoryIds: [],
    });

    const id = created.body.id;
    const updated = await as(ctx, user).patch(`/api/projects/${id}`).send({ status: 'paused' });
    expect(updated.body.status).toBe('paused');
    expect((await as(ctx, user).get(`/api/projects/${id}`)).body.status).toBe('paused');

    expect((await as(ctx, user).delete(`/api/projects/${id}`)).status).toBe(204);
    expect((await as(ctx, user).get(`/api/projects/${id}`)).status).toBe(404);
  });

  it.each([
    [{}, 'name'],
    [{ name: '' }, 'name'],
    [{ name: 'x'.repeat(121) }, 'name'],
    [{ name: 'Ok', status: 'archived' }, 'status'],
  ])('rejects invalid input %j', async (body, field) => {
    const response = await as(ctx, user).post('/api/projects').send(body);
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('invalid_input');
    expect(response.body.error.fields).toHaveProperty(field);
  });

  it('rejects an empty update and a malformed id', async () => {
    const id = await newProject();
    expect((await as(ctx, user).patch(`/api/projects/${id}`).send({})).status).toBe(400);
    expect((await as(ctx, user).get('/api/projects/not-a-uuid')).status).toBe(404);
  });

  it('rejects malformed JSON without a server error', async () => {
    const response = await as(ctx, user)
      .post('/api/projects')
      .set('Content-Type', 'application/json')
      .send('{"name": ');
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('invalid_json');
  });

  it('deleting a project deletes its tasks', async () => {
    const id = await newProject();
    await as(ctx, user)
      .post('/api/tasks')
      .send({ title: 'T', projectId: id, repositoryId: null, priority: 'low', dueAt: null });
    await as(ctx, user).delete(`/api/projects/${id}`);
    expect(await ctx.prisma.task.count()).toBe(0);
  });

  it('writes audit entries that hold ids only', async () => {
    const id = await newProject();
    const entries = await ctx.prisma.auditLog.findMany({ where: { userId: user.id } });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      action: 'project.create',
      resourceType: 'project',
      resourceId: id,
    });
  });
});

describe('tasks', () => {
  it('creates a task, keeps its due date exact and persists changes', async () => {
    const projectId = await newProject();
    const created = await as(ctx, user).post('/api/tasks').send({
      title: 'Write tests',
      projectId,
      repositoryId: null,
      priority: 'high',
      dueAt: '2026-03-10',
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ status: 'todo', dueAt: '2026-03-10', priority: 'high' });

    const id = created.body.id;
    await as(ctx, user).patch(`/api/tasks/${id}`).send({ status: 'done', dueAt: null });
    const reread = await as(ctx, user).get(`/api/tasks/${id}`);
    expect(reread.body).toMatchObject({ status: 'done', dueAt: null, title: 'Write tests' });
  });

  it('stores a due date as a calendar date and returns exactly the same date', async () => {
    const projectId = await newProject();
    // Month ends, a leap day and year boundaries are where an off-by-one would show.
    for (const dueAt of ['2026-03-01', '2026-03-31', '2028-02-29', '2026-12-31', '2027-01-01']) {
      const created = await as(ctx, user)
        .post('/api/tasks')
        .send({ title: dueAt, projectId, repositoryId: null, priority: 'low', dueAt });
      expect(created.body.dueAt).toBe(dueAt);
      const stored = await ctx.prisma.$queryRaw<Array<{ due: string }>>`
        SELECT due_at::text AS due FROM tasks WHERE id = ${created.body.id}::uuid`;
      expect(stored[0]?.due).toBe(dueAt);
      expect((await as(ctx, user).get(`/api/tasks/${created.body.id}`)).body.dueAt).toBe(dueAt);
    }
  });

  it('lists tasks by due date, earliest first, with undated tasks last', async () => {
    const projectId = await newProject();
    for (const [title, dueAt] of [
      ['today', '2026-03-10'],
      ['undated', null],
      ['yesterday', '2026-03-09'],
    ] as const) {
      await as(ctx, user)
        .post('/api/tasks')
        .send({ title, projectId, repositoryId: null, priority: 'low', dueAt });
    }
    const listed = await as(ctx, user).get('/api/tasks');
    expect(listed.body.map((t: { title: string }) => t.title)).toEqual([
      'yesterday',
      'today',
      'undated',
    ]);
  });

  it('filters by status, priority, project and text', async () => {
    const projectA = await newProject('A');
    const projectB = await newProject('B');
    const add = (title: string, projectId: string, priority: string) =>
      as(ctx, user)
        .post('/api/tasks')
        .send({ title, projectId, repositoryId: null, priority, dueAt: null });
    await add('Fix cart totals', projectA, 'high');
    const second = await add('Update docs', projectB, 'low');
    await as(ctx, user).patch(`/api/tasks/${second.body.id}`).send({ status: 'done' });

    const titles = async (query: string) =>
      (await as(ctx, user).get(`/api/tasks?${query}`)).body.map((t: { title: string }) => t.title);
    expect(await titles('status=done')).toEqual(['Update docs']);
    expect(await titles('priority=high')).toEqual(['Fix cart totals']);
    expect(await titles(`projectId=${projectB}`)).toEqual(['Update docs']);
    expect(await titles('q=CART')).toEqual(['Fix cart totals']);
  });

  it.each([
    [{ title: '' }, 'title'],
    [{ priority: 'urgent' }, 'priority'],
    [{ dueAt: '10/03/2026' }, 'dueAt'],
    [{ projectId: 'not-a-uuid' }, 'projectId'],
  ])('rejects invalid input %j', async (override, field) => {
    const projectId = await newProject();
    const response = await as(ctx, user)
      .post('/api/tasks')
      .send({
        title: 'Ok',
        projectId,
        repositoryId: null,
        priority: 'low',
        dueAt: null,
        ...override,
      });
    expect(response.status).toBe(400);
    expect(response.body.error.fields).toHaveProperty(field);
  });

  it('rejects an unknown filter value', async () => {
    expect((await as(ctx, user).get('/api/tasks?status=everything')).status).toBe(400);
  });
});
