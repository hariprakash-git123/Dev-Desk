import { createHash } from 'node:crypto';
import type { PrismaClient } from '@devdesk/database';
import type { BriefingFact, FactKind } from '@devdesk/shared';
import { cleanTitle, dateForms, extractDates, extractNumbers, extractStatuses } from './text';

export interface FactSheet {
  facts: BriefingFact[];
  /** Gaps in the data, written here, never by a model. */
  notCovered: string[];
  /** Changes whenever any fact or gap changes; used to reuse an unchanged briefing. */
  hash: string;
}

const DAY_MS = 86_400_000;
const ACTIVITY_WINDOW_MS = DAY_MS;
const SNAPSHOT_STALE_MS = DAY_MS;
const MAX_ACTIVITY_FACTS = 15;
const MAX_TASK_FACTS = 25;

/** Words that mean the same as what a fact of this kind states. */
const SYNONYMS: Partial<Record<string, string[]>> = {
  down: ['outage', 'failing', 'failure', 'failed', 'incident'],
  recovered: ['resolved', 'back up'],
  overdue: ['late', 'behind', 'due'],
  completed: ['done', 'finished'],
  unknown: ['stale'],
  paused: ['on hold'],
};

const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const utcStamp = (date: Date) => `${isoDay(date)} ${date.toISOString().slice(11, 16)} UTC`;
const dayDiff = (from: string, to: string) =>
  Math.round(
    (new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / DAY_MS,
  );
const plural = (count: number, word: string, many = `${word}s`) =>
  `${count} ${count === 1 ? word : many}`;

interface Draft {
  kind: FactKind;
  label: string;
  statement: string;
  href: string;
  /** Names a summary may use only when it cites this fact. */
  names: string[];
  /** Calendar dates the statement refers to, for "yesterday", weekdays and the like. */
  isoDates?: string[];
}

function toFact(draft: Draft, id: string, today: string): BriefingFact {
  const statuses = new Set(extractStatuses(draft.statement));
  for (const status of [...statuses])
    for (const synonym of SYNONYMS[status] ?? []) statuses.add(synonym);
  const dates = new Set(extractDates(draft.statement));
  for (const iso of draft.isoDates ?? []) for (const form of dateForms(iso, today)) dates.add(form);
  return {
    id,
    kind: draft.kind,
    label: draft.label,
    statement: draft.statement,
    href: draft.href,
    numbers: extractNumbers(draft.statement),
    dates: [...dates],
    statuses: [...statuses],
    names: draft.names.filter((name) => name.length >= 3),
  };
}

/**
 * Builds the facts for one user's briefing from that user's records only.
 * Every query below filters on userId. Numbers, dates and statuses are worked
 * out here; a summary is only allowed to repeat them.
 *
 * Private repositories appear only as "Private repository N" with counts:
 * no name, title or description of a private repository is ever included.
 */
export async function buildFactSheet(
  prisma: PrismaClient,
  userId: string,
  options: { today: string; now?: Date; maxChars: number },
): Promise<FactSheet> {
  const { today, maxChars } = options;
  const now = options.now ?? new Date();
  const since = new Date(now.getTime() - ACTIVITY_WINDOW_MS);
  const weekAhead = isoDay(new Date(new Date(`${today}T00:00:00Z`).getTime() + 7 * DAY_MS));

  const [monitors, resolved, tasks, projects, repositories, activity] = await Promise.all([
    prisma.monitoredUrl.findMany({
      where: { userId, enabled: true },
      include: {
        checks: { orderBy: { checkedAt: 'desc' }, take: 1 },
        incidents: { where: { resolvedAt: null }, take: 1 },
      },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.incident.findMany({
      where: { monitor: { userId }, resolvedAt: { gte: since } },
      include: { monitor: { select: { name: true } } },
      orderBy: { resolvedAt: 'desc' },
    }),
    prisma.task.findMany({
      where: {
        userId,
        status: { not: 'done' },
        dueAt: { lte: new Date(`${weekAhead}T00:00:00Z`) },
      },
      include: {
        project: { select: { name: true } },
        repository: { select: { id: true, owner: true, name: true, private: true } },
      },
      orderBy: [{ dueAt: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.project.findMany({
      where: { userId },
      include: { tasks: { select: { status: true } } },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.repository.findMany({
      where: { userId },
      include: { snapshots: { orderBy: { capturedAt: 'desc' }, take: 1 } },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.activityEvent.findMany({
      where: { userId, occurredAt: { gte: since } },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    }),
  ]);

  // Stable, content-free names for private repositories.
  const privateLabel = new Map<string, string>();
  for (const repo of repositories.filter((r) => r.private)) {
    privateLabel.set(repo.id, `Private repository ${privateLabel.size + 1}`);
  }
  const repoName = (repo: { id: string; owner: string; name: string; private: boolean }) =>
    repo.private ? privateLabel.get(repo.id)! : `${repo.owner}/${repo.name}`;

  const drafts: Draft[] = [];

  // 1. Sites: open incidents, then other failures, then stale data.
  for (const monitor of monitors) {
    const name = cleanTitle(monitor.name);
    const latest = monitor.checks[0];
    const open = monitor.incidents[0];
    const href = `/monitoring/${monitor.id}`;
    if (open) {
      drafts.push({
        kind: 'incident',
        label: `Site: ${name}`,
        statement: `${name} is down: an incident has been open since ${utcStamp(open.startedAt)}. ${cleanTitle(open.cause, 160)}`,
        href,
        names: [name],
        isoDates: [isoDay(open.startedAt)],
      });
    } else if (latest?.outcome === 'down') {
      drafts.push({
        kind: 'site',
        label: `Site: ${name}`,
        statement: `${name} failed its latest check at ${utcStamp(latest.checkedAt)}: ${cleanTitle(latest.failureReason ?? 'no reason recorded', 120)}`,
        href,
        names: [name],
        isoDates: [isoDay(latest.checkedAt)],
      });
    } else if (
      latest &&
      now.getTime() - latest.checkedAt.getTime() > monitor.intervalSeconds * 2000
    ) {
      drafts.push({
        kind: 'site',
        label: `Site: ${name}`,
        statement: `${name} has not been checked since ${utcStamp(latest.checkedAt)}, so its current status is unknown.`,
        href,
        names: [name],
        isoDates: [isoDay(latest.checkedAt)],
      });
    }
  }
  for (const incident of resolved) {
    const name = cleanTitle(incident.monitor.name);
    const minutes = Math.max(
      1,
      Math.round((incident.resolvedAt!.getTime() - incident.startedAt.getTime()) / 60_000),
    );
    drafts.push({
      kind: 'incident',
      label: `Site: ${name}`,
      statement: `${name} recovered at ${utcStamp(incident.resolvedAt!)} after an incident that lasted ${plural(minutes, 'minute')}.`,
      href: `/monitoring/${incident.monitoredUrlId}`,
      names: [name],
      isoDates: [isoDay(incident.resolvedAt!)],
    });
  }

  // 2. Tasks: overdue first (longest overdue at the top), then due today, then this week.
  let taskFacts = 0;
  for (const task of tasks) {
    if (taskFacts >= MAX_TASK_FACTS) break;
    const due = isoDay(task.dueAt!);
    const days = dayDiff(today, due);
    const title = cleanTitle(task.title);
    const project = cleanTitle(task.project.name);
    const when =
      days < 0
        ? `is ${plural(-days, 'day')} overdue: it was due on ${due}`
        : days === 0
          ? `is due today, ${due}`
          : `is due in ${plural(days, 'day')}, on ${due}`;
    const repo = task.repository ? ` It is linked to ${repoName(task.repository)}.` : '';
    drafts.push({
      kind: 'task',
      label: `Task: ${title}`,
      statement: `Task “${title}” in project ${project} ${when}. Priority: ${task.priority}. Status: ${task.status.replace('_', ' ')}.${repo}`,
      href: `/projects/${task.projectId}`,
      names: [title, project],
      isoDates: [due],
    });
    taskFacts++;
  }
  const omittedTasks = tasks.length - taskFacts;

  // 3. Projects.
  for (const project of projects) {
    const name = cleanTitle(project.name);
    const open = project.tasks.filter((task) => task.status !== 'done').length;
    const done = project.tasks.length - open;
    const status = project.status === 'paused' ? 'paused' : project.status;
    drafts.push({
      kind: 'project',
      label: `Project: ${name}`,
      statement: `Project ${name} is ${status} with ${plural(open, 'open task')} and ${done} done.`,
      href: `/projects/${project.id}`,
      names: [name],
    });
  }

  // 4. Repositories, from the last stored read of GitHub.
  const notCovered: string[] = [];
  for (const repo of repositories) {
    const name = repoName(repo);
    const snapshot = repo.snapshots[0];
    if (!snapshot) {
      notCovered.push(`${name} has not been read from GitHub yet.`);
      continue;
    }
    drafts.push({
      kind: 'repository',
      label: `Repository: ${name}`,
      statement: `${repo.private ? name : `Repository ${name}`} has ${plural(snapshot.openIssues, 'open issue')} and ${plural(snapshot.openPulls, 'open pull request')}, as last read from GitHub on ${isoDay(snapshot.capturedAt)}.`,
      href: `/repositories/${repo.id}`,
      names: repo.private ? [name] : [name, repo.name],
      isoDates: [isoDay(snapshot.capturedAt)],
    });
    if (now.getTime() - snapshot.capturedAt.getTime() > SNAPSHOT_STALE_MS) {
      notCovered.push(
        `GitHub data for ${name} was last read on ${isoDay(snapshot.capturedAt)}; open it to refresh.`,
      );
    }
  }

  // 5. Activity in the last 24 hours. Private repositories: counts only.
  const repoById = new Map(repositories.map((repo) => [repo.id, repo]));
  const privateCounts = new Map<string, { commits: number; issues: number; pulls: number }>();
  let activityFacts = 0;
  let omittedActivity = 0;
  for (const event of activity) {
    const payload = event.payload as { title?: string; detail?: string; url?: string };
    const repo = event.repositoryId ? repoById.get(event.repositoryId) : undefined;
    if (repo?.private) {
      const counts = privateCounts.get(repo.id) ?? { commits: 0, issues: 0, pulls: 0 };
      if (event.eventType === 'commit') counts.commits++;
      if (event.eventType === 'issue_opened') counts.issues++;
      if (event.eventType === 'pull_request_opened') counts.pulls++;
      privateCounts.set(repo.id, counts);
      continue;
    }
    // Task, project and incident events are already covered by the facts above.
    if (event.eventType !== 'commit' && !event.eventType.endsWith('_opened')) continue;
    if (event.eventType === 'incident_opened') continue;
    if (activityFacts >= MAX_ACTIVITY_FACTS) {
      omittedActivity++;
      continue;
    }
    if (!repo || !payload.url?.startsWith('https://github.com/')) continue;
    const name = repoName(repo);
    const what =
      event.eventType === 'commit'
        ? `commit “${cleanTitle(payload.title ?? '')}”`
        : `${cleanTitle(payload.title ?? '')}: “${cleanTitle(payload.detail ?? '')}”`;
    drafts.push({
      kind: 'activity',
      label: `Activity: ${name}`,
      statement: `In ${name}, ${what} on ${isoDay(event.occurredAt)}.`,
      href: payload.url,
      names: [name, repo.name],
      isoDates: [isoDay(event.occurredAt)],
    });
    activityFacts++;
  }
  for (const [id, counts] of privateCounts) {
    const name = privateLabel.get(id)!;
    drafts.push({
      kind: 'activity',
      label: `Activity: ${name}`,
      statement: `${name} had ${plural(counts.commits, 'commit')}, ${plural(counts.issues, 'new issue')} and ${plural(counts.pulls, 'new pull request')} in the last 24 hours.`,
      href: `/repositories/${id}`,
      names: [name],
    });
  }

  // Fit the size limit, dropping the lowest-priority facts first.
  const facts: BriefingFact[] = [];
  let size = 0;
  let omittedForSize = 0;
  for (const draft of drafts) {
    const fact = toFact(draft, `F${facts.length + 1}`, today);
    const length = JSON.stringify(fact).length;
    if (size + length > maxChars) {
      omittedForSize++;
      continue;
    }
    facts.push(fact);
    size += length;
  }

  if (monitors.length === 0)
    notCovered.push('No sites are monitored, so site health is not covered.');
  if (repositories.length === 0) {
    notCovered.push('No repositories are tracked, so GitHub activity is not covered.');
  } else {
    notCovered.push('Pull request review and check status are not available to DevDesk.');
  }
  if (omittedTasks > 0)
    notCovered.push(`${plural(omittedTasks, 'more task')} with due dates were left out.`);
  if (omittedActivity > 0) {
    notCovered.push(
      `${plural(omittedActivity, 'older GitHub event')} from the last 24 hours were left out.`,
    );
  }
  if (omittedForSize > 0) {
    notCovered.push(
      `${plural(omittedForSize, 'lower-priority fact')} were left out to stay within the size limit.`,
    );
  }
  if (facts.length === 0)
    notCovered.push('There is nothing to report from your DevDesk data right now.');

  const hash = createHash('sha256')
    .update(JSON.stringify({ today, facts, notCovered }))
    .digest('hex');
  return { facts, notCovered, hash };
}
