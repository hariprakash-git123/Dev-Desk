import type { Prisma } from '@devdesk/database';
import { recordCheck, resolveTarget, UnsafeTargetError } from '@devdesk/monitoring';
import {
  CHECK_NOW_COOLDOWN_SECONDS,
  createMonitorSchema,
  MAX_MONITORS_PER_USER,
  RECENT_CHECKS,
  updateMonitorSchema,
  type HealthCheck,
  type Incident,
  type MonitorSummary,
} from '@devdesk/shared';
import { Router } from 'express';
import { z } from 'zod';
import { recordAudit } from '../audit';
import { currentUser, HttpError, idParam, notFound, parse, type Deps } from '../http';

const projectRef = { projectId: z.uuid().nullable() };
const createBody = createMonitorSchema.extend(projectRef);
const updateBody = updateMonitorSchema.and(z.object(projectRef).partial());
const historyQuery = z.object({ limit: z.coerce.number().int().min(1).max(500).default(100) });

const withRecent = {
  checks: { orderBy: { checkedAt: 'desc' }, take: RECENT_CHECKS },
  incidents: { where: { resolvedAt: null }, take: 1 },
} satisfies Prisma.MonitoredUrlInclude;

type MonitorRow = Prisma.MonitoredUrlGetPayload<{ include: typeof withRecent }>;
type CheckRow = MonitorRow['checks'][number];
type IncidentRow = MonitorRow['incidents'][number];

const toCheck = (row: CheckRow): HealthCheck => ({
  id: row.id,
  monitorId: row.monitoredUrlId,
  outcome: row.outcome,
  statusCode: row.statusCode,
  responseMs: row.responseMs,
  failureReason: row.failureReason,
  checkedAt: row.checkedAt.toISOString(),
});

const toIncident = (row: IncidentRow): Incident => ({
  id: row.id,
  monitorId: row.monitoredUrlId,
  startedAt: row.startedAt.toISOString(),
  resolvedAt: row.resolvedAt?.toISOString() ?? null,
  cause: row.cause,
});

function toSummary(row: MonitorRow): MonitorSummary {
  const open = row.incidents[0];
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    url: row.url,
    intervalSeconds: row.intervalSeconds,
    enabled: row.enabled,
    lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
    recentChecks: row.checks.map(toCheck),
    openIncident: open ? toIncident(open) : null,
  };
}

/** Every query here filters on the session's userId. Never trust an id alone. */
export function monitorRoutes(deps: Deps): Router {
  const router = Router();
  const { prisma } = deps;
  const check = deps.checkUrl;

  async function assertOwnsProject(userId: string, projectId: string | null | undefined) {
    if (!projectId) return;
    const project = await prisma.project.findFirst({ where: { id: projectId, userId } });
    if (!project) throw notFound('That project');
  }

  async function summary(userId: string, id: string) {
    const row = await prisma.monitoredUrl.findFirst({ where: { id, userId }, include: withRecent });
    if (!row) throw notFound('That site');
    return toSummary(row);
  }

  router.get('/', async (_req, res) => {
    const { userId } = currentUser(res);
    const rows = await prisma.monitoredUrl.findMany({
      where: { userId },
      include: withRecent,
      orderBy: { createdAt: 'asc' },
    });
    res.json(rows.map(toSummary));
  });

  router.post('/', async (req, res) => {
    const { userId } = currentUser(res);
    const input = parse(createBody, req.body);
    await assertOwnsProject(userId, input.projectId);

    // The shared schema only checks the shape. This resolves the name and
    // refuses private addresses now, so the user hears about it straight away.
    // Every check repeats this, because DNS can change after a site is added.
    try {
      await (deps.resolveMonitorTarget ?? resolveTarget)(input.url);
    } catch (error) {
      if (error instanceof UnsafeTargetError) {
        throw new HttpError(400, 'invalid_input', 'Some fields are not valid.', {
          url: error.message,
        });
      }
      throw error;
    }

    const row = await prisma.$transaction(async (tx) => {
      if ((await tx.monitoredUrl.count({ where: { userId } })) >= MAX_MONITORS_PER_USER) {
        throw new HttpError(
          409,
          'monitor_limit',
          `You can monitor up to ${MAX_MONITORS_PER_USER} sites. Remove one to add another.`,
        );
      }
      if (await tx.monitoredUrl.findFirst({ where: { userId, url: input.url } })) {
        throw new HttpError(409, 'monitor_exists', 'That URL is already monitored.', {
          url: 'That URL is already monitored.',
        });
      }
      const created = await tx.monitoredUrl.create({
        data: { ...input, userId, nextCheckAt: new Date() },
        include: withRecent,
      });
      await recordAudit(tx, {
        userId,
        action: 'monitor.create',
        resourceType: 'monitor',
        resourceId: created.id,
      });
      return created;
    });
    res.status(201).json(toSummary(row));
  });

  router.get('/:id', async (req, res) => {
    const { userId } = currentUser(res);
    res.json(await summary(userId, idParam(req, 'That site')));
  });

  router.patch('/:id', async (req, res) => {
    const { userId } = currentUser(res);
    const id = idParam(req, 'That site');
    const input = parse(updateBody, req.body);
    await assertOwnsProject(userId, input.projectId);
    const { count } = await prisma.monitoredUrl.updateMany({
      where: { id, userId },
      // Turning a site back on schedules its next check straight away.
      data: { ...input, ...(input.enabled === true ? { nextCheckAt: new Date() } : {}) },
    });
    if (count === 0) throw notFound('That site');
    res.json(await summary(userId, id));
  });

  router.delete('/:id', async (req, res) => {
    const { userId } = currentUser(res);
    const id = idParam(req, 'That site');
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.monitoredUrl.deleteMany({ where: { id, userId } });
      if (count === 0) throw notFound('That site');
      await recordAudit(tx, {
        userId,
        action: 'monitor.delete',
        resourceType: 'monitor',
        resourceId: id,
      });
    });
    res.status(204).end();
  });

  router.get('/:id/checks', async (req, res) => {
    const { userId } = currentUser(res);
    const id = idParam(req, 'That site');
    const { limit } = parse(historyQuery, req.query);
    await summary(userId, id);
    const rows = await prisma.healthCheck.findMany({
      where: { monitoredUrlId: id, monitor: { userId } },
      orderBy: { checkedAt: 'desc' },
      take: limit,
    });
    res.json(rows.map(toCheck));
  });

  router.get('/:id/incidents', async (req, res) => {
    const { userId } = currentUser(res);
    const id = idParam(req, 'That site');
    await summary(userId, id);
    const rows = await prisma.incident.findMany({
      where: { monitoredUrlId: id, monitor: { userId } },
      orderBy: { startedAt: 'desc' },
      take: 50,
    });
    res.json(rows.map(toIncident));
  });

  /**
   * Checks a site immediately. Limited to once a minute per site, so the
   * button cannot be used to flood someone else's server with requests.
   */
  router.post('/:id/check', async (req, res) => {
    const { userId } = currentUser(res);
    const id = idParam(req, 'That site');
    const now = new Date();
    const cooldownStart = new Date(now.getTime() - CHECK_NOW_COOLDOWN_SECONDS * 1000);

    // Claiming the check and enforcing the cooldown happen in one statement,
    // so two clicks at the same moment still produce a single request.
    const claimed = await prisma.monitoredUrl.updateManyAndReturn({
      where: {
        id,
        userId,
        OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lt: cooldownStart } }],
      },
      data: { lastCheckedAt: now },
    });
    const monitor = claimed[0];
    if (!monitor) {
      const existing = await prisma.monitoredUrl.findFirst({ where: { id, userId } });
      if (!existing) throw notFound('That site');
      const wait = Math.ceil(
        ((existing.lastCheckedAt?.getTime() ?? 0) +
          CHECK_NOW_COOLDOWN_SECONDS * 1000 -
          now.getTime()) /
          1000,
      );
      res.setHeader('Retry-After', String(Math.max(wait, 1)));
      throw new HttpError(
        429,
        'check_cooldown',
        `This site was just checked. Try again in ${Math.max(wait, 1)} seconds.`,
      );
    }

    const result = await check(monitor.url);
    await recordCheck(prisma, monitor.id, result);
    // A manual check counts as the scheduled one, so the next follows a full interval later.
    await prisma.monitoredUrl.updateMany({
      where: { id, userId },
      data: { nextCheckAt: new Date(Date.now() + monitor.intervalSeconds * 1000) },
    });
    res.json(await summary(userId, id));
  });

  return router;
}
