import { z } from 'zod';

// ---- Repositories and GitHub activity ----

export interface Repository {
  id: string;
  owner: string;
  name: string;
  description: string | null;
  private: boolean;
  defaultBranch: string;
  language: string | null;
  openIssues: number;
  openPulls: number;
  stars: number;
  lastCommitAt: string | null;
  htmlUrl: string | null;
  /** When DevDesk last read this repository from GitHub. Null before the first sync. */
  syncedAt?: string | null;
}

export type IssueState = 'open' | 'closed';

export interface Issue {
  id: string;
  repositoryId: string;
  number: number;
  title: string;
  state: IssueState;
  author: string;
  labels: string[];
  comments: number;
  updatedAt: string;
  htmlUrl: string | null;
}

export type PullState = 'open' | 'merged' | 'closed';
export type ReviewState = 'review_required' | 'approved' | 'changes_requested';
export type CheckState = 'passing' | 'failing' | 'pending';

export interface PullRequest {
  id: string;
  repositoryId: string;
  number: number;
  title: string;
  state: PullState;
  draft: boolean;
  author: string;
  /** Null when DevDesk has not been granted the permission needed to read it. */
  review: ReviewState | null;
  checks: CheckState | null;
  updatedAt: string;
  htmlUrl: string | null;
}

// ---- Projects and tasks ----

export const projectStatuses = ['active', 'paused', 'done'] as const;
export type ProjectStatus = (typeof projectStatuses)[number];

export interface Project {
  id: string;
  name: string;
  description: string;
  status: ProjectStatus;
  repositoryIds: string[];
}

export const taskPriorities = ['low', 'medium', 'high'] as const;
export type TaskPriority = (typeof taskPriorities)[number];

export const taskStatuses = ['todo', 'in_progress', 'done'] as const;
export type TaskStatus = (typeof taskStatuses)[number];

export interface Task {
  id: string;
  projectId: string;
  repositoryId: string | null;
  title: string;
  priority: TaskPriority;
  status: TaskStatus;
  dueAt: string | null;
  createdAt: string;
}

export const createTaskSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, 'Enter a task title.')
    .max(200, 'Keep the title under 200 characters.'),
  projectId: z.string().min(1, 'Choose a project.'),
  repositoryId: z.string().min(1).nullable(),
  priority: z.enum(taskPriorities),
  dueAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date.')
    .nullable(),
});
export type CreateTaskInput = z.infer<typeof createTaskSchema>;

// ---- Monitoring ----

export const MAX_MONITORS_PER_USER = 5;
export const MIN_CHECK_INTERVAL_SECONDS = 300;
/** Failed checks in a row before an incident opens. One success resolves it. */
export const INCIDENT_FAILURE_THRESHOLD = 3;
/** How soon "Check now" can be used again on the same site. */
export const CHECK_NOW_COOLDOWN_SECONDS = 60;
/** How many recent checks the site list includes, for the pulse strip. */
export const RECENT_CHECKS = 30;

export type CheckOutcome = 'up' | 'down';

export interface HealthCheck {
  id: string;
  monitorId: string;
  outcome: CheckOutcome;
  statusCode: number | null;
  responseMs: number | null;
  failureReason: string | null;
  checkedAt: string;
}

export interface Incident {
  id: string;
  monitorId: string;
  startedAt: string;
  resolvedAt: string | null;
  cause: string;
}

export interface Monitor {
  id: string;
  projectId: string | null;
  name: string;
  url: string;
  intervalSeconds: number;
  enabled: boolean;
  /** When the last check finished. Null until the first check. */
  lastCheckedAt?: string | null;
}

/** A site with what the list and dashboard need to show its state. */
export interface MonitorSummary extends Monitor {
  /** Newest first, at most RECENT_CHECKS. */
  recentChecks: HealthCheck[];
  openIncident: Incident | null;
}

/**
 * Shape check only. It rejects obviously unsafe input early so the form can
 * explain why, but it is NOT the security boundary: the server must resolve
 * DNS and validate every address before making a request (see docs/architecture.md).
 */
export const createMonitorSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(80, 'Keep the name under 80 characters.'),
  url: z
    .string()
    .trim()
    .min(1, 'Enter a URL.')
    .max(2048, 'That URL is too long.')
    .superRefine((value, ctx) => {
      let parsed: URL;
      try {
        parsed = new URL(value);
      } catch {
        ctx.addIssue({ code: 'custom', message: 'Enter a full URL, such as https://example.com.' });
        return;
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        ctx.addIssue({ code: 'custom', message: 'Only http and https URLs can be monitored.' });
      }
      if (parsed.username || parsed.password) {
        ctx.addIssue({ code: 'custom', message: 'Remove the username and password from the URL.' });
      }
      if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
        ctx.addIssue({ code: 'custom', message: 'Only ports 80 and 443 can be monitored.' });
      }
      if (isObviouslyInternalHost(parsed.hostname)) {
        ctx.addIssue({
          code: 'custom',
          message: 'Local and private network addresses cannot be monitored.',
        });
      }
    }),
  projectId: z.string().min(1).nullable(),
  intervalSeconds: z
    .number()
    .int()
    .min(MIN_CHECK_INTERVAL_SECONDS, 'Checks can run at most every 5 minutes.')
    .max(86_400),
});
export type CreateMonitorInput = z.infer<typeof createMonitorSchema>;

export const updateMonitorSchema = z
  .object({
    name: createMonitorSchema.shape.name,
    projectId: createMonitorSchema.shape.projectId,
    intervalSeconds: createMonitorSchema.shape.intervalSeconds,
    enabled: z.boolean(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Send at least one field to change.');
export type UpdateMonitorInput = z.infer<typeof updateMonitorSchema>;

export function isObviouslyInternalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  if (host.endsWith('.internal')) return true;
  if (host.includes(':')) {
    // IPv6 literal: loopback, unspecified, unique-local, link-local, IPv4-mapped.
    return (
      host === '::1' ||
      host === '::' ||
      /^f[cd]/.test(host) ||
      /^fe[89ab]/.test(host) ||
      host.startsWith('::ffff:')
    );
  }
  const parts = host.split('.');
  if (parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part))) {
    const [a = 0, b = 0] = parts.map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  // A bare number such as "2130706433" is a decimal IPv4 address in disguise.
  return /^\d+$/.test(host) || /^0x[0-9a-f]+$/.test(host);
}

// ---- Activity feed ----

export const activityKinds = [
  'commit',
  'issue',
  'pull_request',
  'task',
  'project',
  'incident',
  'ai_report',
] as const;
export type ActivityKind = (typeof activityKinds)[number];

export interface ActivityEvent {
  id: string;
  kind: ActivityKind;
  title: string;
  detail: string;
  repositoryId: string | null;
  occurredAt: string;
  /** Where the event came from: an in-app path, or an https address on GitHub. */
  href: string | null;
}

// ---- Briefings ----

/** Who wrote a briefing's summary. "preview" is DevDesk's own templates: never an AI model. */
export type BriefingProvider = 'preview' | 'anthropic';

export type FactKind = 'incident' | 'site' | 'task' | 'project' | 'repository' | 'activity';

/**
 * One fact, built by the server from the user's own records. Facts are the
 * authoritative part of a briefing; a summary may only restate them.
 */
export interface BriefingFact {
  /** Short id the summary cites, such as "F3". */
  id: string;
  kind: FactKind;
  /** What the fact is about, for the Facts panel and source chips. */
  label: string;
  /** The fact in one plain sentence, written by the server. */
  statement: string;
  /** In-app path or GitHub address, always built by the server. */
  href: string;
  /** Values a summary sentence citing this fact may mention. */
  numbers: number[];
  dates: string[];
  statuses: string[];
  names: string[];
}

export interface BriefingItem {
  text: string;
  sourceIds: string[];
}

export interface BriefingReport {
  id: string;
  provider: BriefingProvider;
  /** The model that wrote the summary. Null for preview briefings. */
  model: string | null;
  status: 'succeeded' | 'failed';
  createdAt: string;
  facts: BriefingFact[];
  items: BriefingItem[];
  /** Gaps in the data, written by the server, never by a model. */
  notCovered: string[];
  /** Summary sentences removed because the facts did not support them. */
  droppedItems: number;
  /** Why a failed briefing failed, in words safe to show. */
  errorMessage: string | null;
}

export interface BriefingSummary {
  id: string;
  provider: BriefingProvider;
  status: 'succeeded' | 'failed';
  createdAt: string;
  itemCount: number;
}

export interface BriefingStatus {
  provider: BriefingProvider | 'off';
  /** False when briefings are switched off or cannot run; reason says why. */
  available: boolean;
  reason: string | null;
  model: string | null;
  usedToday: number;
  dailyLimit: number;
  /** When the next briefing may be generated, if a limit or cooldown applies. */
  nextAllowedAt: string | null;
  monthlyCapReached: boolean;
  generating: boolean;
}

export interface GenerateBriefingResult {
  briefing: BriefingReport;
  /** True when nothing had changed, so the last briefing was returned without a new one. */
  reused: boolean;
}

export const generateBriefingSchema = z.object({
  /** The viewer's local date, so "overdue" and "due today" match what they see. */
  today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Send today as YYYY-MM-DD.'),
});

// ---- Notifications ----

export type NotificationType = 'incident_opened' | 'incident_resolved';

export interface AppNotification {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  href: string;
  createdAt: string;
  readAt: string | null;
}

// ---- API contracts (request bodies the Express API accepts) ----

export const MAX_TRACKED_REPOSITORIES = 20;

const linkedRepositoryIds = z
  .array(z.string().min(1))
  .max(MAX_TRACKED_REPOSITORIES, `Link at most ${MAX_TRACKED_REPOSITORIES} repositories.`);

export const createProjectSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Enter a project name.')
    .max(120, 'Keep the name under 120 characters.'),
  description: z
    .string()
    .trim()
    .max(2000, 'Keep the description under 2000 characters.')
    .default(''),
  status: z.enum(projectStatuses).default('active'),
  /** Tracked repositories that belong to this project. */
  repositoryIds: linkedRepositoryIds.default([]),
});
export type CreateProjectInput = z.infer<typeof createProjectSchema>;

export const updateProjectSchema = z
  .object({
    name: createProjectSchema.shape.name,
    description: z.string().trim().max(2000, 'Keep the description under 2000 characters.'),
    status: z.enum(projectStatuses),
    /** When present, replaces the whole list of linked repositories. */
    repositoryIds: linkedRepositoryIds,
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Send at least one field to change.');
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;

export const updateTaskSchema = z
  .object({
    title: createTaskSchema.shape.title,
    projectId: createTaskSchema.shape.projectId,
    repositoryId: createTaskSchema.shape.repositoryId,
    priority: createTaskSchema.shape.priority,
    dueAt: createTaskSchema.shape.dueAt,
    status: z.enum(taskStatuses),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Send at least one field to change.');
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;

/** The signed-in user as the API reports it. Never includes tokens. */
export interface SessionUser {
  id: string;
  name: string;
  githubLogin: string | null;
}

export interface SessionInfo {
  user: SessionUser | null;
  /** False until the GitHub App credentials are configured on the API. */
  signInAvailable: boolean;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    /** Per-field validation messages, keyed by field name. */
    fields?: Record<string, string>;
  };
}

// ---- GitHub connection ----

/** A repository GitHub lets DevDesk read, whether or not the user tracks it yet. */
export interface AvailableRepository {
  githubRepoId: string;
  owner: string;
  name: string;
  description: string | null;
  private: boolean;
  /** The DevDesk repository id when tracked, otherwise null. */
  trackedId: string | null;
}

export interface AvailableRepositories {
  /** Where the user chooses which repositories the GitHub App may read. Null if unknown. */
  manageAccessUrl: string | null;
  repositories: AvailableRepository[];
}

export const trackRepositorySchema = z.object({
  githubRepoId: z.string().regex(/^\d{1,20}$/, 'That is not a GitHub repository id.'),
});
