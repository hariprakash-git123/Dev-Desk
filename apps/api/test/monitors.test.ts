import { claimDueMonitors, recordCheck, runDueChecks } from '@devdesk/monitoring';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import {
  as,
  createTestContext,
  createUser,
  down,
  resetDatabase,
  testConfig,
  up,
  type TestUser,
} from './helpers';

const ctx = createTestContext();
let alice: TestUser;
let bob: TestUser;

beforeEach(async () => {
  await resetDatabase(ctx.prisma);
  alice = await createUser(ctx.prisma, 'Alice');
  bob = await createUser(ctx.prisma, 'Bob');
  ctx.checker.answers.clear();
  ctx.checker.checked = [];
});

afterAll(() => ctx.prisma.$disconnect());

const addSite = (user: TestUser, body: Record<string, unknown> = {}) =>
  as(ctx, user)
    .post('/api/monitors')
    .send({
      name: 'Shop',
      url: 'https://shop.example.com/health',
      projectId: null,
      intervalSeconds: 300,
      ...body,
    });

const siteId = async (user: TestUser, body: Record<string, unknown> = {}) => {
  const response = await addSite(user, body);
  expect(response.status).toBe(201);
  return response.body.id as string;
};

/** Makes a site due now, as if its interval had passed. */
const makeDue = (id: string) =>
  ctx.prisma.monitoredUrl.update({
    where: { id },
    data: { nextCheckAt: new Date(Date.now() - 1000) },
  });

describe('adding a site', () => {
  it('saves a public URL and schedules its first check straight away', async () => {
    const response = await addSite(alice);
    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      name: 'Shop',
      url: 'https://shop.example.com/health',
      enabled: true,
      lastCheckedAt: null,
      recentChecks: [],
      openIncident: null,
    });
    const row = await ctx.prisma.monitoredUrl.findUniqueOrThrow({
      where: { id: response.body.id },
    });
    expect(row.nextCheckAt.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it.each([
    'http://localhost/',
    'http://127.0.0.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/',
    'http://10.0.0.1/',
    'https://admin.internal.test/', // resolves to a private address
  ])('refuses %s with a message on the URL field', async (url) => {
    const response = await addSite(alice, { url });
    expect(response.status).toBe(400);
    expect(response.body.error.fields.url).toMatch(/private network|Local/);
    expect(await ctx.prisma.monitoredUrl.count()).toBe(0);
  });

  it.each([
    [{ url: 'ftp://example.com' }, 'url'],
    [{ url: 'https://example.com:8443' }, 'url'],
    [{ name: '' }, 'name'],
    [{ intervalSeconds: 60 }, 'intervalSeconds'],
    [{ projectId: 'not-a-uuid' }, 'projectId'],
  ])('rejects invalid input %j', async (body, field) => {
    const response = await addSite(alice, body);
    expect(response.status).toBe(400);
    expect(response.body.error.fields).toHaveProperty(field);
  });

  it('allows five sites per user and refuses a sixth', async () => {
    for (let i = 0; i < 5; i++) await siteId(alice, { url: `https://site${i}.example.com/` });
    const sixth = await addSite(alice, { url: 'https://six.example.com/' });
    expect(sixth.status).toBe(409);
    expect(sixth.body.error.code).toBe('monitor_limit');
    // The limit is per user: Bob can still add his own.
    expect((await addSite(bob)).status).toBe(201);
  });

  it('refuses the same URL twice for one user', async () => {
    await siteId(alice);
    const again = await addSite(alice);
    expect(again.status).toBe(409);
    expect(again.body.error.fields.url).toBe('That URL is already monitored.');
  });

  it('links a site only to the user’s own project', async () => {
    const own = await as(ctx, alice).post('/api/projects').send({ name: 'Mine' });
    const bobs = await as(ctx, bob).post('/api/projects').send({ name: 'Bob only' });
    expect((await addSite(alice, { projectId: own.body.id })).status).toBe(201);
    const refused = await addSite(alice, {
      url: 'https://other.example.com/',
      projectId: bobs.body.id,
    });
    expect(refused.status).toBe(404);
  });

  it('requires a session', async () => {
    expect((await as(ctx, null).get('/api/monitors')).status).toBe(401);
    expect((await addSite(null as unknown as TestUser)).status).toBe(401);
  });
});

describe('keeping users apart', () => {
  it('never lets one user see or change another user’s site', async () => {
    const id = await siteId(alice);
    expect((await as(ctx, bob).get('/api/monitors')).body).toEqual([]);
    for (const [method, path, body] of [
      ['get', `/api/monitors/${id}`, undefined],
      ['get', `/api/monitors/${id}/checks`, undefined],
      ['get', `/api/monitors/${id}/incidents`, undefined],
      ['patch', `/api/monitors/${id}`, { enabled: false }],
      ['post', `/api/monitors/${id}/check`, undefined],
      ['delete', `/api/monitors/${id}`, undefined],
    ] as const) {
      const response = await as(ctx, bob)[method](path).send(body);
      expect(response.status, `${method} ${path}`).toBe(404);
    }
    const row = await ctx.prisma.monitoredUrl.findUniqueOrThrow({ where: { id } });
    expect(row.enabled).toBe(true);
    expect(ctx.checker.checked).toEqual([]);
  });

  it('shows incidents in the owner’s activity feed only', async () => {
    const id = await siteId(alice);
    for (let i = 0; i < 3; i++) await recordCheck(ctx.prisma, id, down());
    const feed = await as(ctx, alice).get('/api/activity?kind=incident');
    expect(feed.body.map((e: { title: string }) => e.title)).toEqual(['Shop is down']);
    expect((await as(ctx, bob).get('/api/activity')).body).toEqual([]);
  });
});

describe('changing and removing a site', () => {
  it('pauses and resumes checks; resuming schedules a check now', async () => {
    const id = await siteId(alice);
    await as(ctx, alice).patch(`/api/monitors/${id}`).send({ enabled: false });
    await makeDue(id);
    expect(await claimDueMonitors(ctx.prisma, 10)).toEqual([]);

    await ctx.prisma.monitoredUrl.update({
      where: { id },
      data: { nextCheckAt: new Date(Date.now() + 3_600_000) },
    });
    const resumed = await as(ctx, alice).patch(`/api/monitors/${id}`).send({ enabled: true });
    expect(resumed.body.enabled).toBe(true);
    expect((await claimDueMonitors(ctx.prisma, 10)).map((m) => m.id)).toEqual([id]);
  });

  it('deleting a site deletes its checks and incidents', async () => {
    const id = await siteId(alice);
    for (let i = 0; i < 3; i++) await recordCheck(ctx.prisma, id, down());
    expect((await as(ctx, alice).delete(`/api/monitors/${id}`)).status).toBe(204);
    expect(await ctx.prisma.healthCheck.count()).toBe(0);
    expect(await ctx.prisma.incident.count()).toBe(0);
  });

  it('deleting a project keeps its sites, unlinked', async () => {
    const project = await as(ctx, alice).post('/api/projects').send({ name: 'P' });
    const id = await siteId(alice, { projectId: project.body.id });
    await as(ctx, alice).delete(`/api/projects/${project.body.id}`);
    expect((await as(ctx, alice).get(`/api/monitors/${id}`)).body.projectId).toBeNull();
  });

  it('deleting the account deletes every site and its history', async () => {
    const id = await siteId(alice);
    await recordCheck(ctx.prisma, id, up());
    await as(ctx, alice).delete('/api/me');
    expect(await ctx.prisma.monitoredUrl.count()).toBe(0);
    expect(await ctx.prisma.healthCheck.count()).toBe(0);
  });
});

describe('incidents', () => {
  it('opens one incident on the third failure in a row, dated from the first', async () => {
    const id = await siteId(alice);
    const first = new Date(Date.now() - 10 * 60_000);
    expect(await recordCheck(ctx.prisma, id, down(), first)).toBeNull();
    expect(await recordCheck(ctx.prisma, id, down(), new Date(Date.now() - 5 * 60_000))).toBeNull();
    expect(await recordCheck(ctx.prisma, id, down('No response within 10 seconds.'))).toBe(
      'opened',
    );

    const incidents = (await as(ctx, alice).get(`/api/monitors/${id}/incidents`)).body;
    expect(incidents).toHaveLength(1);
    expect(incidents[0]).toMatchObject({
      resolvedAt: null,
      startedAt: first.toISOString(),
      cause: '3 checks in a row failed. Latest: No response within 10 seconds.',
    });
    const site = (await as(ctx, alice).get(`/api/monitors/${id}`)).body;
    expect(site.openIncident.id).toBe(incidents[0].id);
  });

  it('keeps a single open incident however long the outage lasts', async () => {
    const id = await siteId(alice);
    for (let i = 0; i < 8; i++) await recordCheck(ctx.prisma, id, down());
    expect(await ctx.prisma.incident.count()).toBe(1);
    expect(await ctx.prisma.activityEvent.count({ where: { eventType: 'incident_opened' } })).toBe(
      1,
    );
  });

  it('opens only one incident when failures are recorded at the same moment', async () => {
    const id = await siteId(alice);
    await recordCheck(ctx.prisma, id, down());
    await recordCheck(ctx.prisma, id, down());
    await Promise.all(Array.from({ length: 6 }, () => recordCheck(ctx.prisma, id, down())));
    expect(await ctx.prisma.incident.count()).toBe(1);
  });

  it('does not open an incident for failures broken up by a success', async () => {
    const id = await siteId(alice);
    for (const result of [down(), down(), up(), down(), down()]) {
      await recordCheck(ctx.prisma, id, result);
    }
    expect(await ctx.prisma.incident.count()).toBe(0);
  });

  it('resolves the incident on the first success, once', async () => {
    const id = await siteId(alice);
    for (let i = 0; i < 3; i++) await recordCheck(ctx.prisma, id, down());
    expect(await recordCheck(ctx.prisma, id, up())).toBe('resolved');
    expect(await recordCheck(ctx.prisma, id, up())).toBeNull();

    const incidents = (await as(ctx, alice).get(`/api/monitors/${id}/incidents`)).body;
    expect(incidents[0].resolvedAt).not.toBeNull();
    const titles = (await as(ctx, alice).get('/api/activity?kind=incident')).body.map(
      (e: { title: string }) => e.title,
    );
    expect(titles).toEqual(['Shop recovered', 'Shop is down']);
  });

  it('records nothing for a site deleted while its check was running', async () => {
    const id = await siteId(alice);
    await ctx.prisma.monitoredUrl.delete({ where: { id } });
    expect(await recordCheck(ctx.prisma, id, down())).toBeNull();
    expect(await ctx.prisma.healthCheck.count()).toBe(0);
  });
});

describe('Check now', () => {
  it('checks the site and returns its new state', async () => {
    const id = await siteId(alice);
    ctx.checker.script('https://shop.example.com/health', down());
    const response = await as(ctx, alice).post(`/api/monitors/${id}/check`);
    expect(response.status).toBe(200);
    expect(response.body.recentChecks[0]).toMatchObject({
      outcome: 'down',
      statusCode: 503,
      failureReason: 'Server responded with 503 Service Unavailable.',
    });
    expect(response.body.lastCheckedAt).not.toBeNull();
  });

  it('allows one check per minute per site, and says when to try again', async () => {
    const id = await siteId(alice);
    expect((await as(ctx, alice).post(`/api/monitors/${id}/check`)).status).toBe(200);
    const again = await as(ctx, alice).post(`/api/monitors/${id}/check`);
    expect(again.status).toBe(429);
    expect(again.body.error.code).toBe('check_cooldown');
    expect(Number(again.headers['retry-after'])).toBeGreaterThan(50);
    expect(ctx.checker.checked).toHaveLength(1);
  });

  it('sends one request however many times the button is pressed at once', async () => {
    const id = await siteId(alice);
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => as(ctx, alice).post(`/api/monitors/${id}/check`)),
    );
    expect(responses.filter((r) => r.status === 200)).toHaveLength(1);
    expect(responses.filter((r) => r.status === 429)).toHaveLength(4);
    expect(ctx.checker.checked).toHaveLength(1);
  });

  it('pushes the next scheduled check a full interval away', async () => {
    const id = await siteId(alice);
    await as(ctx, alice).post(`/api/monitors/${id}/check`);
    const row = await ctx.prisma.monitoredUrl.findUniqueOrThrow({ where: { id } });
    expect(row.nextCheckAt.getTime()).toBeGreaterThan(Date.now() + 290_000);
  });
});

describe('scheduled checks', () => {
  it('checks only enabled sites that are due, and moves each one’s next check forward', async () => {
    const due = await siteId(alice, { url: 'https://due.example.com/' });
    const later = await siteId(alice, { url: 'https://later.example.com/' });
    const paused = await siteId(alice, { url: 'https://paused.example.com/' });
    await makeDue(due);
    await ctx.prisma.monitoredUrl.update({
      where: { id: later },
      data: { nextCheckAt: new Date(Date.now() + 60_000) },
    });
    await ctx.prisma.monitoredUrl.update({ where: { id: paused }, data: { enabled: false } });

    const summary = await runDueChecks(ctx.prisma, { check: ctx.checker.check });
    expect(summary).toMatchObject({ checked: 1, up: 1, down: 0 });
    expect(ctx.checker.checked).toEqual(['https://due.example.com/']);
    const row = await ctx.prisma.monitoredUrl.findUniqueOrThrow({ where: { id: due } });
    expect(row.nextCheckAt.getTime()).toBeGreaterThan(Date.now() + 290_000);
    expect(row.lastCheckedAt).not.toBeNull();
  });

  it('never checks a site twice when two runners start together', async () => {
    for (let i = 0; i < 5; i++) await siteId(alice, { url: `https://s${i}.example.com/` });
    await ctx.prisma.monitoredUrl.updateMany({
      data: { nextCheckAt: new Date(Date.now() - 1000) },
    });
    const [first, second] = await Promise.all([
      runDueChecks(ctx.prisma, { check: ctx.checker.check }),
      runDueChecks(ctx.prisma, { check: ctx.checker.check }),
    ]);
    expect(first.checked + second.checked).toBe(5);
    expect(new Set(ctx.checker.checked).size).toBe(5);
    expect(ctx.checker.checked).toHaveLength(5);
  });

  it('opens an incident through scheduled runs', async () => {
    const id = await siteId(alice);
    ctx.checker.script('https://shop.example.com/health', down());
    let opened = 0;
    for (let run = 0; run < 3; run++) {
      await makeDue(id);
      opened += (await runDueChecks(ctx.prisma, { check: ctx.checker.check })).incidentsOpened;
    }
    expect(opened).toBe(1);
  });

  it('deletes checks older than 30 days', async () => {
    const id = await siteId(alice);
    await recordCheck(ctx.prisma, id, up(), new Date(Date.now() - 31 * 86_400_000));
    await recordCheck(ctx.prisma, id, up());
    await runDueChecks(ctx.prisma, { check: ctx.checker.check });
    const cutoff = new Date(Date.now() - 30 * 86_400_000);
    expect(await ctx.prisma.healthCheck.count({ where: { checkedAt: { lt: cutoff } } })).toBe(0);
    // The recent check and the one this run made are kept.
    expect(await ctx.prisma.healthCheck.count()).toBe(2);
  });
});

describe('the scheduler endpoint', () => {
  const run = (authorization?: string) => {
    const req = request(ctx.app).post('/api/internal/monitoring/run');
    return authorization ? req.set('Authorization', authorization) : req;
  };

  it('runs due checks for a caller with the secret, without a session or CSRF header', async () => {
    const id = await siteId(alice);
    await makeDue(id);
    const response = await run(`Bearer ${testConfig.monitoringRunSecret}`);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ checked: 1, up: 1 });
  });

  it.each([
    ['no secret', undefined],
    ['a wrong secret', 'Bearer wrong-secret-of-the-wrong-length'],
    ['the secret without the Bearer prefix', testConfig.monitoringRunSecret!],
  ])('refuses %s', async (_label, header) => {
    const id = await siteId(alice);
    await makeDue(id);
    const response = await run(header);
    expect(response.status).toBe(401);
    expect(ctx.checker.checked).toEqual([]);
  });

  it('does not exist when no secret is configured', async () => {
    const app = createApp({
      config: { ...testConfig, monitoringRunSecret: null },
      prisma: ctx.prisma,
      github: null,
      logger: pino({ level: 'silent' }),
      checkUrl: ctx.checker.check,
      briefingWriter: null,
    });
    const response = await request(app)
      .post('/api/internal/monitoring/run')
      .set('Authorization', 'Bearer anything-at-all');
    expect(response.status).toBe(404);
  });

  it('is not reachable with a user’s session alone', async () => {
    const response = await as(ctx, alice).post('/api/internal/monitoring/run');
    expect(response.status).toBe(401);
  });
});
