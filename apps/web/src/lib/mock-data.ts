/**
 * SAMPLE DATA. Everything in this file is invented so the interface can be
 * built before the backend exists. None of it comes from GitHub or from real
 * health checks. It is replaced by API calls in Phases 2 to 6.
 */
import type {
  ActivityEvent,
  Briefing,
  HealthCheck,
  Incident,
  Issue,
  Monitor,
  Project,
  PullRequest,
  Repository,
  Task,
} from '@devdesk/shared';
import { toDateKey } from './format';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const dayOffset = (days: number) => toDateKey(new Date(Date.now() + days * DAY));

export const repositories: Repository[] = [
  {
    id: 'repo-1',
    owner: 'sample-org',
    name: 'storefront-web',
    description: 'Customer-facing shop built with React.',
    private: false,
    defaultBranch: 'main',
    language: 'TypeScript',
    openIssues: 3,
    openPulls: 2,
    stars: 48,
    lastCommitAt: ago(35 * MINUTE),
    htmlUrl: null,
  },
  {
    id: 'repo-2',
    owner: 'sample-org',
    name: 'orders-api',
    description: 'REST API for orders, payments and fulfilment.',
    private: true,
    defaultBranch: 'main',
    language: 'TypeScript',
    openIssues: 2,
    openPulls: 2,
    stars: 0,
    lastCommitAt: ago(3 * HOUR),
    htmlUrl: null,
  },
  {
    id: 'repo-3',
    owner: 'sample-org',
    name: 'docs-site',
    description: 'Public documentation and changelog.',
    private: false,
    defaultBranch: 'trunk',
    language: 'MDX',
    openIssues: 1,
    openPulls: 1,
    stars: 12,
    lastCommitAt: ago(2 * DAY),
    htmlUrl: null,
  },
  {
    id: 'repo-4',
    owner: 'sample-org',
    name: 'infra-scripts',
    description: null,
    private: true,
    defaultBranch: 'main',
    language: 'Shell',
    openIssues: 0,
    openPulls: 0,
    stars: 0,
    lastCommitAt: ago(19 * DAY),
    htmlUrl: null,
  },
];

export const issues: Issue[] = [
  {
    id: 'issue-1',
    repositoryId: 'repo-1',
    number: 214,
    title: 'Cart total is wrong after removing a discounted item',
    state: 'open',
    author: 'sample-user-a',
    labels: ['bug', 'checkout'],
    comments: 6,
    updatedAt: ago(50 * MINUTE),
    htmlUrl: null,
  },
  {
    id: 'issue-2',
    repositoryId: 'repo-1',
    number: 209,
    title: 'Product images shift the layout while loading',
    state: 'open',
    author: 'sample-user-b',
    labels: ['performance'],
    comments: 2,
    updatedAt: ago(9 * HOUR),
    htmlUrl: null,
  },
  {
    id: 'issue-3',
    repositoryId: 'repo-1',
    number: 198,
    title: 'Add keyboard navigation to the size picker',
    state: 'open',
    author: 'sample-user-c',
    labels: ['accessibility'],
    comments: 0,
    updatedAt: ago(4 * DAY),
    htmlUrl: null,
  },
  {
    id: 'issue-4',
    repositoryId: 'repo-2',
    number: 87,
    title: 'Webhook retries create duplicate orders',
    state: 'open',
    author: 'sample-user-a',
    labels: ['bug', 'payments'],
    comments: 11,
    updatedAt: ago(2 * HOUR),
    htmlUrl: null,
  },
  {
    id: 'issue-5',
    repositoryId: 'repo-2',
    number: 81,
    title: 'Document the refund endpoint',
    state: 'open',
    author: 'sample-user-d',
    labels: ['docs'],
    comments: 1,
    updatedAt: ago(6 * DAY),
    htmlUrl: null,
  },
  {
    id: 'issue-6',
    repositoryId: 'repo-3',
    number: 33,
    title: 'Search returns no results for hyphenated terms',
    state: 'open',
    author: 'sample-user-b',
    labels: ['bug'],
    comments: 3,
    updatedAt: ago(1 * DAY),
    htmlUrl: null,
  },
];

export const pullRequests: PullRequest[] = [
  {
    id: 'pull-1',
    repositoryId: 'repo-1',
    number: 216,
    title: 'Recalculate cart totals from line items',
    state: 'open',
    draft: false,
    author: 'sample-user-a',
    review: 'review_required',
    checks: 'passing',
    updatedAt: ago(40 * MINUTE),
    htmlUrl: null,
  },
  {
    id: 'pull-2',
    repositoryId: 'repo-1',
    number: 215,
    title: 'Reserve space for product images',
    state: 'open',
    draft: true,
    author: 'sample-user-b',
    review: 'review_required',
    checks: 'pending',
    updatedAt: ago(7 * HOUR),
    htmlUrl: null,
  },
  {
    id: 'pull-3',
    repositoryId: 'repo-2',
    number: 90,
    title: 'Make order creation idempotent',
    state: 'open',
    draft: false,
    author: 'sample-user-a',
    review: 'changes_requested',
    checks: 'failing',
    updatedAt: ago(3 * HOUR),
    htmlUrl: null,
  },
  {
    id: 'pull-4',
    repositoryId: 'repo-2',
    number: 89,
    title: 'Upgrade the database client',
    state: 'open',
    draft: false,
    author: 'sample-user-d',
    review: 'approved',
    checks: 'passing',
    updatedAt: ago(1 * DAY),
    htmlUrl: null,
  },
  {
    id: 'pull-5',
    repositoryId: 'repo-3',
    number: 34,
    title: 'Tokenise hyphenated search terms',
    state: 'open',
    draft: false,
    author: 'sample-user-b',
    review: 'review_required',
    checks: 'passing',
    updatedAt: ago(20 * HOUR),
    htmlUrl: null,
  },
];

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

export const tasks: Task[] = [
  {
    id: 'task-1',
    projectId: 'project-1',
    repositoryId: 'repo-1',
    title: 'Review the cart totals pull request',
    priority: 'high',
    status: 'todo',
    dueAt: dayOffset(0),
    createdAt: ago(2 * DAY),
  },
  {
    id: 'task-2',
    projectId: 'project-1',
    repositoryId: 'repo-2',
    title: 'Write a regression test for duplicate orders',
    priority: 'high',
    status: 'in_progress',
    dueAt: dayOffset(-2),
    createdAt: ago(5 * DAY),
  },
  {
    id: 'task-3',
    projectId: 'project-1',
    repositoryId: null,
    title: 'Agree the sale-day rollback plan',
    priority: 'medium',
    status: 'todo',
    dueAt: dayOffset(3),
    createdAt: ago(1 * DAY),
  },
  {
    id: 'task-4',
    projectId: 'project-1',
    repositoryId: 'repo-1',
    title: 'Remove the old discount banner',
    priority: 'low',
    status: 'done',
    dueAt: dayOffset(-4),
    createdAt: ago(8 * DAY),
  },
  {
    id: 'task-5',
    projectId: 'project-2',
    repositoryId: 'repo-3',
    title: 'Rewrite the authentication guide',
    priority: 'medium',
    status: 'in_progress',
    dueAt: dayOffset(6),
    createdAt: ago(3 * DAY),
  },
  {
    id: 'task-6',
    projectId: 'project-2',
    repositoryId: 'repo-3',
    title: 'Add code samples for the refund endpoint',
    priority: 'low',
    status: 'todo',
    dueAt: null,
    createdAt: ago(6 * DAY),
  },
  {
    id: 'task-7',
    projectId: 'project-3',
    repositoryId: 'repo-4',
    title: 'List the cron jobs still on the old host',
    priority: 'medium',
    status: 'todo',
    dueAt: dayOffset(14),
    createdAt: ago(12 * DAY),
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

export const activity: ActivityEvent[] = [
  {
    id: 'event-1',
    kind: 'incident',
    title: 'Orders API is down',
    detail: 'Three checks in a row failed.',
    repositoryId: null,
    occurredAt: ago(8 * MINUTE),
    href: '/monitoring/monitor-2',
  },
  {
    id: 'event-2',
    kind: 'commit',
    title: 'Recalculate totals from line items',
    detail: 'sample-user-a pushed 2 commits to main',
    repositoryId: 'repo-1',
    occurredAt: ago(35 * MINUTE),
    href: '/repositories/repo-1',
  },
  {
    id: 'event-3',
    kind: 'pull_request',
    title: 'Pull request #216 opened',
    detail: 'Recalculate cart totals from line items',
    repositoryId: 'repo-1',
    occurredAt: ago(40 * MINUTE),
    href: '/repositories/repo-1',
  },
  {
    id: 'event-4',
    kind: 'issue',
    title: 'Issue #87 got 3 new comments',
    detail: 'Webhook retries create duplicate orders',
    repositoryId: 'repo-2',
    occurredAt: ago(2 * HOUR),
    href: '/repositories/repo-2',
  },
  {
    id: 'event-5',
    kind: 'pull_request',
    title: 'Changes requested on #90',
    detail: 'Make order creation idempotent',
    repositoryId: 'repo-2',
    occurredAt: ago(3 * HOUR),
    href: '/repositories/repo-2',
  },
  {
    id: 'event-6',
    kind: 'task',
    title: 'Task started',
    detail: 'Rewrite the authentication guide',
    repositoryId: 'repo-3',
    occurredAt: ago(6 * HOUR),
    href: '/tasks',
  },
  {
    id: 'event-7',
    kind: 'ai_report',
    title: 'Briefing saved',
    detail: 'Sample briefing with 4 items',
    repositoryId: null,
    occurredAt: ago(7 * HOUR),
    href: '/briefing',
  },
  {
    id: 'event-8',
    kind: 'pull_request',
    title: 'Pull request #34 opened',
    detail: 'Tokenise hyphenated search terms',
    repositoryId: 'repo-3',
    occurredAt: ago(20 * HOUR),
    href: '/repositories/repo-3',
  },
  {
    id: 'event-9',
    kind: 'task',
    title: 'Task completed',
    detail: 'Remove the old discount banner',
    repositoryId: 'repo-1',
    occurredAt: ago(2 * DAY),
    href: '/tasks',
  },
  {
    id: 'event-10',
    kind: 'incident',
    title: 'Storefront recovered',
    detail: 'Down for 22 minutes.',
    repositoryId: null,
    occurredAt: ago(6 * DAY - 22 * MINUTE),
    href: '/monitoring/monitor-1',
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
    { id: 'src-2', label: 'orders-api pull request #90', href: '/repositories/repo-2' },
    { id: 'src-3', label: 'orders-api issue #87', href: '/repositories/repo-2' },
    { id: 'src-4', label: 'Tasks in Checkout rebuild', href: '/projects/project-1' },
    { id: 'src-5', label: 'storefront-web pull request #216', href: '/repositories/repo-1' },
  ],
};
