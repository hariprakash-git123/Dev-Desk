import type { Prisma, PrismaClient } from '@devdesk/database';
import { INCIDENT_FAILURE_THRESHOLD } from '@devdesk/shared';
import { checkUrl, type CheckResult } from './check';

/** Checks older than this are deleted. */
export const CHECK_RETENTION_DAYS = 30;

export type IncidentChange = 'opened' | 'resolved' | null;

/**
 * Feed entries for incidents. The payload has the same shape the API's
 * activity feed reads (title, detail, url) and nothing else.
 */
function incidentEvent(
  tx: Prisma.TransactionClient,
  entry: { userId: string; type: 'incident_opened' | 'incident_resolved'; incidentId: string },
  payload: { title: string; detail: string; url: string },
  at: Date,
) {
  return tx.activityEvent.create({
    data: {
      userId: entry.userId,
      eventType: entry.type,
      // One opening and one resolution per incident, however often this runs.
      externalId: entry.incidentId,
      occurredAt: at,
      payload: payload as unknown as Prisma.InputJsonValue,
    },
  });
}

/**
 * An in-app notification for an incident. The unique (user, dedupe key) pair
 * means a repeat of the same event is skipped rather than notified twice.
 */
function notify(
  tx: Prisma.TransactionClient,
  entry: {
    userId: string;
    type: 'incident_opened' | 'incident_resolved';
    incidentId: string;
    title: string;
    body: string;
    href: string;
  },
) {
  const event = entry.type === 'incident_opened' ? 'opened' : 'resolved';
  return tx.notification.createMany({
    data: [
      {
        userId: entry.userId,
        type: entry.type,
        title: entry.title,
        body: entry.body,
        href: entry.href,
        dedupeKey: `incident:${entry.incidentId}:${event}`,
      },
    ],
    skipDuplicates: true,
  });
}

/** Read notifications older than this are deleted by the worker. */
export const NOTIFICATION_RETENTION_DAYS = 90;

export async function pruneNotifications(prisma: PrismaClient, now: Date = new Date()) {
  const cutoff = new Date(now.getTime() - NOTIFICATION_RETENTION_DAYS * 86_400_000);
  const { count } = await prisma.notification.deleteMany({
    where: { readAt: { not: null, lt: cutoff } },
  });
  return count;
}

/**
 * Stores one check result and opens or resolves an incident when needed.
 *
 * The first statement updates the site's row, which locks it until the
 * transaction ends. Two results for the same site are therefore recorded one
 * after the other, so at most one incident is ever open per site.
 */
export async function recordCheck(
  prisma: PrismaClient,
  monitorId: string,
  result: CheckResult,
  at: Date = new Date(),
): Promise<IncidentChange> {
  return prisma.$transaction(async (tx) => {
    const updated = await tx.monitoredUrl.updateManyAndReturn({
      where: { id: monitorId },
      data: {
        lastCheckedAt: at,
        failureStreak: result.outcome === 'up' ? 0 : { increment: 1 },
      },
    });
    const monitor = updated[0];
    // The site was deleted while its check was running: keep nothing.
    if (!monitor) return null;

    await tx.healthCheck.create({
      data: {
        monitoredUrlId: monitorId,
        outcome: result.outcome,
        statusCode: result.statusCode,
        responseMs: result.responseMs,
        failureReason: result.failureReason,
        checkedAt: at,
      },
    });

    const open = await tx.incident.findFirst({
      where: { monitoredUrlId: monitorId, resolvedAt: null },
    });
    const href = `/monitoring/${monitorId}`;

    if (result.outcome === 'up') {
      if (!open) return null;
      await tx.incident.update({ where: { id: open.id }, data: { resolvedAt: at } });
      await notify(tx, {
        userId: monitor.userId,
        type: 'incident_resolved',
        incidentId: open.id,
        title: `${monitor.name} recovered`,
        body: 'The site is answering again.',
        href,
      });
      await incidentEvent(
        tx,
        { userId: monitor.userId, type: 'incident_resolved', incidentId: open.id },
        { title: `${monitor.name} recovered`, detail: 'The site is answering again.', url: href },
        at,
      );
      return 'resolved';
    }

    if (open || monitor.failureStreak < INCIDENT_FAILURE_THRESHOLD) return null;

    // The incident starts at the first failure of the current streak.
    const streak = await tx.healthCheck.findMany({
      where: { monitoredUrlId: monitorId },
      orderBy: { checkedAt: 'desc' },
      take: monitor.failureStreak,
      select: { checkedAt: true },
    });
    const incident = await tx.incident.create({
      data: {
        monitoredUrlId: monitorId,
        startedAt: streak.at(-1)?.checkedAt ?? at,
        cause: `${INCIDENT_FAILURE_THRESHOLD} checks in a row failed. Latest: ${result.failureReason ?? 'unknown'}`,
      },
    });
    await notify(tx, {
      userId: monitor.userId,
      type: 'incident_opened',
      incidentId: incident.id,
      title: `${monitor.name} is down`,
      body: result.failureReason ?? 'Checks are failing.',
      href,
    });
    await incidentEvent(
      tx,
      { userId: monitor.userId, type: 'incident_opened', incidentId: incident.id },
      {
        title: `${monitor.name} is down`,
        detail: result.failureReason ?? 'Checks are failing.',
        url: href,
      },
      at,
    );
    return 'opened';
  });
}

/**
 * Atomically takes up to `limit` sites whose next check is due, and moves
 * each one's next check forward by its interval. SKIP LOCKED lets several
 * runners work at once without ever checking the same site twice.
 */
export async function claimDueMonitors(
  prisma: PrismaClient,
  limit: number,
): Promise<Array<{ id: string; url: string }>> {
  return prisma.$queryRaw<Array<{ id: string; url: string }>>`
    UPDATE monitored_urls AS m
    SET next_check_at = now() + make_interval(secs => m.interval_seconds)
    WHERE m.id IN (
      SELECT id FROM monitored_urls
      WHERE enabled AND next_check_at <= now()
      ORDER BY next_check_at
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING m.id, m.url`;
}

export interface RunOptions {
  /** Most sites taken in one run. */
  batchSize?: number;
  /** Most requests in flight at once, across all users. */
  concurrency?: number;
  /** The check itself. Tests replace it; production uses checkUrl. */
  check?: (url: string) => Promise<CheckResult>;
}

export interface RunSummary {
  checked: number;
  up: number;
  down: number;
  incidentsOpened: number;
  incidentsResolved: number;
}

/** Runs every check that is due, a few at a time, and records the results. */
export async function runDueChecks(
  prisma: PrismaClient,
  options: RunOptions = {},
): Promise<RunSummary> {
  const { batchSize = 20, concurrency = 5, check = (url: string) => checkUrl(url) } = options;
  const due = await claimDueMonitors(prisma, batchSize);
  const summary: RunSummary = {
    checked: 0,
    up: 0,
    down: 0,
    incidentsOpened: 0,
    incidentsResolved: 0,
  };

  let next = 0;
  async function worker() {
    while (next < due.length) {
      const monitor = due[next++]!;
      const result = await check(monitor.url);
      const change = await recordCheck(prisma, monitor.id, result);
      summary.checked++;
      summary[result.outcome]++;
      if (change === 'opened') summary.incidentsOpened++;
      if (change === 'resolved') summary.incidentsResolved++;
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, due.length) }, worker));

  await prisma.healthCheck.deleteMany({
    where: { checkedAt: { lt: new Date(Date.now() - CHECK_RETENTION_DAYS * 86_400_000) } },
  });
  return summary;
}
