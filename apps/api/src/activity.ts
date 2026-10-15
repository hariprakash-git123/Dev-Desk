import { randomUUID } from 'node:crypto';
import type { Prisma } from '@devdesk/database';
import type { ActivityKind } from '@devdesk/shared';

/** What the feed shows for an event. Nothing else about the source record is kept. */
export interface StoredEvent {
  title: string;
  detail: string;
  /** An in-app path for DevDesk records, or an https address on GitHub. */
  url: string;
}

/** How each stored event type appears in the feed. */
export const eventKind: Record<string, ActivityKind> = {
  commit: 'commit',
  issue_opened: 'issue',
  pull_request_opened: 'pull_request',
  task_created: 'task',
  task_completed: 'task',
  project_created: 'project',
  // Written by the monitoring package when an incident opens or resolves.
  incident_opened: 'incident',
  incident_resolved: 'incident',
};

/** The stored event types behind each feed filter. */
export function eventTypesFor(kind: ActivityKind): string[] {
  return Object.entries(eventKind)
    .filter(([, value]) => value === kind)
    .map(([type]) => type);
}

type WorkspaceEvent = 'task_created' | 'task_completed' | 'project_created';

/**
 * Records something the user did in DevDesk. Call it inside the same
 * transaction as the change, so the feed never shows an event for a change
 * that was rolled back, and never misses one that was saved.
 *
 * The caller decides whether the event happened (for example, that a task
 * really moved to done); this function only writes it.
 */
export function recordActivity(
  tx: Prisma.TransactionClient,
  event: {
    /** Always the signed-in user from the session, never a value from the request. */
    userId: string;
    type: WorkspaceEvent;
    /** The task or project id. Creation events use it as their identity. */
    subjectId: string;
    repositoryId?: string | null;
  } & StoredEvent,
) {
  const { userId, type, subjectId, repositoryId, ...payload } = event;
  return tx.activityEvent.create({
    data: {
      userId,
      repositoryId: repositoryId ?? null,
      eventType: type,
      // A record is created once, so its id identifies the event. A task can be
      // completed, reopened and completed again, so each completion is its own event.
      externalId: type === 'task_completed' ? `${subjectId}:${randomUUID()}` : subjectId,
      occurredAt: new Date(),
      payload: payload satisfies StoredEvent as unknown as Prisma.InputJsonValue,
    },
  });
}
