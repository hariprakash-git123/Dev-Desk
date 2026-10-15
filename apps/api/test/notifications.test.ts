import { pruneNotifications, recordCheck } from '@devdesk/monitoring';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  as,
  createTestContext,
  createUser,
  down,
  resetDatabase,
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
});

afterAll(() => ctx.prisma.$disconnect());

async function site(user: TestUser, name = 'Orders API') {
  const monitor = await ctx.prisma.monitoredUrl.create({
    data: {
      userId: user.id,
      name,
      url: `https://${name.replace(/\s/g, '')}.example.com`,
      intervalSeconds: 300,
    },
  });
  return monitor.id;
}

const failThreeTimes = async (id: string) => {
  for (let i = 0; i < 3; i++) await recordCheck(ctx.prisma, id, down());
};

describe('incident notifications', () => {
  it('notifies the owner once when an incident opens and once when it resolves', async () => {
    const id = await site(alice);
    await failThreeTimes(id);
    await recordCheck(ctx.prisma, id, down());
    await recordCheck(ctx.prisma, id, up());
    await recordCheck(ctx.prisma, id, up());

    const list = (await as(ctx, alice).get('/api/notifications')).body;
    expect(list.map((n: { type: string; title: string }) => [n.type, n.title])).toEqual([
      ['incident_resolved', 'Orders API recovered'],
      ['incident_opened', 'Orders API is down'],
    ]);
    expect(list[1]).toMatchObject({
      body: 'Server responded with 503 Service Unavailable.',
      href: `/monitoring/${id}`,
      readAt: null,
    });
  });

  it('creates exactly one notification when the same incident is recorded at the same moment', async () => {
    const id = await site(alice);
    await recordCheck(ctx.prisma, id, down());
    await recordCheck(ctx.prisma, id, down());
    await Promise.all(Array.from({ length: 6 }, () => recordCheck(ctx.prisma, id, down())));
    expect(await ctx.prisma.notification.count({ where: { type: 'incident_opened' } })).toBe(1);
  });

  it('notifies again for a new incident on the same site', async () => {
    const id = await site(alice);
    await failThreeTimes(id);
    await recordCheck(ctx.prisma, id, up());
    await failThreeTimes(id);
    expect(await ctx.prisma.notification.count({ where: { type: 'incident_opened' } })).toBe(2);
  });

  it('shows each user only their own notifications', async () => {
    await failThreeTimes(await site(bob, 'Bob site'));
    await failThreeTimes(await site(alice));
    const alices = (await as(ctx, alice).get('/api/notifications')).body;
    expect(alices.map((n: { title: string }) => n.title)).toEqual(['Orders API is down']);
    expect((await as(ctx, alice).get('/api/notifications/unread-count')).body).toEqual({
      count: 1,
    });

    const bobsId = (await ctx.prisma.notification.findFirstOrThrow({ where: { userId: bob.id } }))
      .id;
    expect((await as(ctx, alice).post(`/api/notifications/${bobsId}/read`)).status).toBe(404);
    expect(
      (await ctx.prisma.notification.findUniqueOrThrow({ where: { id: bobsId } })).readAt,
    ).toBeNull();
    // Marking all as read touches only the caller's.
    await as(ctx, alice).post('/api/notifications/read-all');
    expect(
      (await ctx.prisma.notification.findUniqueOrThrow({ where: { id: bobsId } })).readAt,
    ).toBeNull();
  });

  it('marks one or all as read, and keeps the first read time', async () => {
    const id = await site(alice);
    await failThreeTimes(id);
    await recordCheck(ctx.prisma, id, up());
    const [first] = (await as(ctx, alice).get('/api/notifications')).body;
    const read = await as(ctx, alice).post(`/api/notifications/${first.id}/read`);
    expect(read.body.readAt).not.toBeNull();
    const again = await as(ctx, alice).post(`/api/notifications/${first.id}/read`);
    expect(again.body.readAt).toBe(read.body.readAt);
    expect((await as(ctx, alice).get('/api/notifications?unread=true')).body).toHaveLength(1);
    expect((await as(ctx, alice).post('/api/notifications/read-all')).body).toEqual({ marked: 1 });
    expect((await as(ctx, alice).get('/api/notifications/unread-count')).body).toEqual({
      count: 0,
    });
  });

  it('pages with a cursor and rejects a malformed one', async () => {
    const id = await site(alice);
    for (let i = 0; i < 3; i++) {
      await failThreeTimes(id);
      await recordCheck(ctx.prisma, id, up());
    }
    const page = (await as(ctx, alice).get('/api/notifications?limit=4')).body;
    const last = page.at(-1);
    const rest = (
      await as(ctx, alice).get(`/api/notifications?limit=4&before=${last.createdAt}_${last.id}`)
    ).body;
    expect(page.length + rest.length).toBe(6);
    expect(new Set([...page, ...rest].map((n: { id: string }) => n.id)).size).toBe(6);
    expect((await as(ctx, alice).get('/api/notifications?before=yesterday')).status).toBe(400);
  });

  it('requires a session', async () => {
    expect((await as(ctx, null).get('/api/notifications')).status).toBe(401);
    expect((await as(ctx, null).post('/api/notifications/read-all')).status).toBe(401);
  });

  it('deletes read notifications after 90 days and keeps unread ones', async () => {
    const id = await site(alice);
    await failThreeTimes(id);
    await recordCheck(ctx.prisma, id, up());
    const old = new Date(Date.now() - 91 * 86_400_000);
    const [readOne, unreadOne] = await ctx.prisma.notification.findMany({
      orderBy: { createdAt: 'asc' },
    });
    await ctx.prisma.notification.update({ where: { id: readOne!.id }, data: { readAt: old } });
    expect(await pruneNotifications(ctx.prisma)).toBe(1);
    expect((await ctx.prisma.notification.findMany()).map((n) => n.id)).toEqual([unreadOne!.id]);
  });

  it('deleting the account deletes its notifications', async () => {
    await failThreeTimes(await site(alice));
    await as(ctx, alice).delete('/api/me');
    expect(await ctx.prisma.notification.count()).toBe(0);
  });
});
