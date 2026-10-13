/**
 * SAMPLE DATA for Monitoring and Briefing only. These two features have no
 * backend yet, so their pages show the invented records below. None of it
 * comes from real health checks or from an AI model. Projects, tasks,
 * activity and repositories are real and do not use this file.
 */
import type { Briefing, HealthCheck, Incident, Monitor, Project } from '@devdesk/shared';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

/** Only fills the "Project" choice in the sample Monitoring form. */
export const projects: Project[] = [
  {
    id: 'project-1',
    name: 'Checkout rebuild',
    description: 'Replace the legacy checkout flow and fix pricing bugs before the sale.',
    status: 'active',
    repositoryIds: ['repo-1', 'repo-2'],
  },
  {
    id: 'project-2',
    name: 'Docs refresh',
    description: 'Bring the public docs in line with the current API.',
    status: 'active',
    repositoryIds: ['repo-3'],
  },
  {
    id: 'project-3',
    name: 'Server migration',
    description: 'Move the remaining cron jobs off the old host.',
    status: 'paused',
    repositoryIds: ['repo-4'],
  },
];

export const monitors: Monitor[] = [
  {
    id: 'monitor-1',
    projectId: 'project-1',
    name: 'Storefront',
    url: 'https://shop.example.com',
    intervalSeconds: 300,
    enabled: true,
  },
  {
    id: 'monitor-2',
    projectId: 'project-1',
    name: 'Orders API',
    url: 'https://api.example.com/health',
    intervalSeconds: 300,
    enabled: true,
  },
  {
    id: 'monitor-3',
    projectId: 'project-2',
    name: 'Docs',
    url: 'https://docs.example.com',
    intervalSeconds: 900,
    enabled: true,
  },
];

interface CheckPlan {
  monitorId: string;
  intervalMs: number;
  /** How long ago the most recent check ran. */
  latestAgoMs: number;
  /** Index 0 is the most recent check. */
  failures: Record<number, { statusCode: number | null; reason: string }>;
  baseMs: number;
}

function buildChecks(plan: CheckPlan, count = 30): HealthCheck[] {
  return Array.from({ length: count }, (_, index) => {
    const failure = plan.failures[index];
    return {
      id: `${plan.monitorId}-check-${index}`,
      monitorId: plan.monitorId,
      outcome: failure ? 'down' : 'up',
      statusCode: failure ? failure.statusCode : 200,
      // A fixed pattern, not Math.random, so the sample looks the same on every load.
      responseMs: failure?.statusCode === null ? null : plan.baseMs + ((index * 37) % 90),
      failureReason: failure?.reason ?? null,
      checkedAt: ago(plan.latestAgoMs + index * plan.intervalMs),
    } satisfies HealthCheck;
  });
}

const serverError = { statusCode: 503, reason: 'Server responded with 503 Service Unavailable' };
const timeout = { statusCode: null, reason: 'No response within 10 seconds' };

/** Newest first. */
export const healthChecks: HealthCheck[] = [
  ...buildChecks({
    monitorId: 'monitor-1',
    intervalMs: 5 * MINUTE,
    latestAgoMs: 2 * MINUTE,
    failures: { 17: timeout },
    baseMs: 180,
  }),
  ...buildChecks({
    monitorId: 'monitor-2',
    intervalMs: 5 * MINUTE,
    latestAgoMs: 3 * MINUTE,
    failures: { 0: serverError, 1: serverError, 2: serverError, 3: timeout },
    baseMs: 95,
  }),
  // The newest docs check is hours old: this monitor demonstrates stale data.
  ...buildChecks({
    monitorId: 'monitor-3',
    intervalMs: 15 * MINUTE,
    latestAgoMs: 4 * HOUR,
    failures: {},
    baseMs: 240,
  }),
];

export const incidents: Incident[] = [
  {
    id: 'incident-1',
    monitorId: 'monitor-2',
    startedAt: ago(8 * MINUTE),
    resolvedAt: null,
    cause: 'Three checks in a row failed (a timeout, then two 503 responses).',
  },
  {
    id: 'incident-2',
    monitorId: 'monitor-1',
    startedAt: ago(6 * DAY),
    resolvedAt: ago(6 * DAY - 22 * MINUTE),
    cause: 'Three checks in a row timed out.',
  },
];

/** Hand-written to show the layout. No AI model produced this text. */
export const briefing: Briefing = {
  id: 'briefing-1',
  generatedAt: ago(7 * HOUR),
  items: [
    {
      text: 'Orders API has an open incident: its last three checks failed with 503 responses and a timeout.',
      sourceIds: ['src-1'],
    },
    {
      text: 'Pull request #90 in orders-api has changes requested and failing checks. It addresses issue #87, which is the most discussed open issue.',
      sourceIds: ['src-2', 'src-3'],
    },
    {
      text: 'One high-priority task is overdue and another is due today, both in Checkout rebuild.',
      sourceIds: ['src-4'],
    },
    {
      text: 'Pull request #216 in storefront-web is waiting for a first review.',
      sourceIds: ['src-5'],
    },
  ],
  missingData: [
    'Docs has not been checked for several hours, so its current status is unknown.',
    'infra-scripts had no activity in the last 7 days.',
  ],
  sources: [
    { id: 'src-1', label: 'Monitor: Orders API', href: '/monitoring/monitor-2' },
    { id: 'src-2', label: 'orders-api pull request #90', href: '/repositories' },
    { id: 'src-3', label: 'orders-api issue #87', href: '/repositories' },
    { id: 'src-4', label: 'Tasks in Checkout rebuild', href: '/tasks' },
    { id: 'src-5', label: 'storefront-web pull request #216', href: '/repositories' },
  ],
};
