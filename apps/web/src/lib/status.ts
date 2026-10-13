import type { HealthCheck, Incident, Monitor, PullRequest, Task } from '@devdesk/shared';
import { describeDue, timeAgo } from './format';

export type MonitorHealth = 'up' | 'down' | 'stale' | 'unknown';

/**
 * A monitor is stale when its newest check is older than two intervals: the
 * site may be fine, but we can no longer say so. Stale is reported separately
 * from down because the fix is different (the checker stopped, not the site).
 */
export function monitorHealth(
  monitor: Monitor,
  checksNewestFirst: HealthCheck[],
  now: Date = new Date(),
): MonitorHealth {
  const latest = checksNewestFirst[0];
  if (!latest) return 'unknown';
  const age = now.getTime() - new Date(latest.checkedAt).getTime();
  if (age > monitor.intervalSeconds * 2 * 1000) return 'stale';
  return latest.outcome;
}

export const healthLabel: Record<MonitorHealth, string> = {
  up: 'Up',
  down: 'Down',
  stale: 'Stale',
  unknown: 'No checks yet',
};

export interface AttentionItem {
  id: string;
  tone: 'down' | 'warn' | 'accent';
  title: string;
  detail: string;
  href: string;
}

export interface AttentionInput {
  monitors: Monitor[];
  checks: HealthCheck[];
  incidents: Incident[];
  tasks: Task[];
  pulls: PullRequest[];
  repoName: (repositoryId: string) => string;
}

/** What needs the user today, most urgent first. */
export function buildAttentionList(input: AttentionInput, now: Date = new Date()): AttentionItem[] {
  const items: AttentionItem[] = [];

  for (const monitor of input.monitors) {
    const checks = input.checks.filter((check) => check.monitorId === monitor.id);
    const health = monitorHealth(monitor, checks, now);
    const href = `/monitoring/${monitor.id}`;
    if (health === 'down') {
      const open = input.incidents.find(
        (incident) => incident.monitorId === monitor.id && !incident.resolvedAt,
      );
      items.push({
        id: `monitor-${monitor.id}`,
        tone: 'down',
        title: `${monitor.name} is down`,
        detail: open
          ? `Incident opened ${timeAgo(open.startedAt, now)}.`
          : (checks[0]?.failureReason ?? 'The last check failed.'),
        href,
      });
    }
  }

  for (const task of input.tasks) {
    if (task.status === 'done') continue;
    const due = describeDue(task.dueAt, now);
    if (due?.tone === 'overdue') {
      items.push({
        id: `task-${task.id}`,
        tone: 'down',
        title: task.title,
        detail: `Task, ${due.label.toLowerCase()}.`,
        href: `/projects/${task.projectId}`,
      });
    }
  }

  for (const pull of input.pulls) {
    if (pull.state !== 'open') continue;
    const problems = [
      pull.checks === 'failing' ? 'checks are failing' : null,
      pull.review === 'changes_requested' ? 'changes were requested' : null,
    ].filter((problem) => problem !== null);
    if (problems.length > 0) {
      items.push({
        id: `pull-${pull.id}`,
        tone: 'warn',
        title: `${input.repoName(pull.repositoryId)} #${pull.number}: ${pull.title}`,
        detail: `Pull request, ${problems.join(' and ')}.`,
        href: `/repositories/${pull.repositoryId}`,
      });
    }
  }

  for (const monitor of input.monitors) {
    const checks = input.checks.filter((check) => check.monitorId === monitor.id);
    const latest = checks[0];
    if (latest && monitorHealth(monitor, checks, now) === 'stale') {
      items.push({
        id: `stale-${monitor.id}`,
        tone: 'warn',
        title: `${monitor.name} has stale monitoring data`,
        detail: `Last checked ${timeAgo(latest.checkedAt, now)}. Its current status is unknown.`,
        href: `/monitoring/${monitor.id}`,
      });
    }
  }

  for (const task of input.tasks) {
    if (task.status === 'done') continue;
    if (describeDue(task.dueAt, now)?.tone === 'today') {
      items.push({
        id: `task-${task.id}`,
        tone: 'accent',
        title: task.title,
        detail: 'Task, due today.',
        href: `/projects/${task.projectId}`,
      });
    }
  }

  return items;
}

/**
 * The tasks that need doing soon, most urgent first: overdue tasks (longest
 * overdue at the top), then tasks due today, then tasks due in the next seven
 * days. Completed tasks, tasks with no due date and tasks due later are left out.
 *
 * Due dates are calendar dates ("2026-03-10") with no time or timezone. They
 * are compared with today's date in the viewer's own timezone and are never
 * converted through UTC, so a date cannot slip to the day before or after.
 */
export function outstandingTasks(tasks: Task[], now: Date = new Date()): Task[] {
  return (
    tasks
      .filter((task) => task.status !== 'done')
      .filter((task) => {
        const tone = describeDue(task.dueAt, now)?.tone;
        return tone === 'overdue' || tone === 'today' || tone === 'soon';
      })
      // YYYY-MM-DD strings sort in date order, so the earliest date comes first.
      .sort(
        (a, b) =>
          (a.dueAt ?? '').localeCompare(b.dueAt ?? '') || a.createdAt.localeCompare(b.createdAt),
      )
  );
}
