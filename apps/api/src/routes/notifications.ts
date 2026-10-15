import type { AppNotification } from '@devdesk/shared';
import { Router } from 'express';
import { z } from 'zod';
import { currentUser, idParam, notFound, parse, type Deps } from '../http';

const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  unread: z.enum(['true', 'false']).optional(),
  /** Cursor for the next page: the time and id of the last notification shown. */
  before: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z_[0-9a-f-]{36}$/, 'That is not a valid cursor.')
    .optional(),
});

type Row = {
  id: string;
  type: AppNotification['type'];
  title: string;
  body: string;
  href: string;
  createdAt: Date;
  readAt: Date | null;
};

const toNotification = (row: Row): AppNotification => ({
  id: row.id,
  type: row.type,
  title: row.title,
  body: row.body,
  href: row.href,
  createdAt: row.createdAt.toISOString(),
  readAt: row.readAt?.toISOString() ?? null,
});

/** Every query here filters on the session's userId. Never trust an id alone. */
export function notificationRoutes(deps: Deps): Router {
  const router = Router();
  const { prisma } = deps;

  router.get('/', async (req, res) => {
    const { userId } = currentUser(res);
    const query = parse(listQuery, req.query);
    let older = {};
    if (query.before) {
      const [time = '', id = ''] = query.before.split('_');
      const at = new Date(time);
      older = { OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: id } }] };
    }
    const rows = await prisma.notification.findMany({
      where: { userId, ...(query.unread === 'true' ? { readAt: null } : {}), ...older },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
    });
    res.json(rows.map(toNotification));
  });

  router.get('/unread-count', async (_req, res) => {
    const { userId } = currentUser(res);
    res.json({ count: await prisma.notification.count({ where: { userId, readAt: null } }) });
  });

  router.post('/read-all', async (_req, res) => {
    const { userId } = currentUser(res);
    const { count } = await prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    res.json({ marked: count });
  });

  router.post('/:id/read', async (req, res) => {
    const { userId } = currentUser(res);
    const id = idParam(req, 'That notification');
    // Marking an already-read notification again leaves its first read time alone.
    await prisma.notification.updateMany({
      where: { id, userId, readAt: null },
      data: { readAt: new Date() },
    });
    const row = await prisma.notification.findFirst({ where: { id, userId } });
    if (!row) throw notFound('That notification');
    res.json(toNotification(row));
  });

  return router;
}
