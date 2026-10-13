/**
 * The only module pages use to read or change data. Today every function is
 * backed by the in-memory sample data in mock-data.ts; later phases swap the
 * bodies for fetch() calls to the Express API without touching the pages.
 */
import {
  MAX_MONITORS_PER_USER,
  type ActivityEvent,
  type Briefing,
  type CreateMonitorInput,
  type CreateTaskInput,
  type HealthCheck,
  type Incident,
  type Issue,
  type Monitor,
  type Project,
  type PullRequest,
  type Repository,
  type Task,
  type TaskStatus,
} from '@devdesk/shared';
import * as db from './mock-data';

/** True while the app runs on sample data. Drives the notice shown on every page. */
export const USING_SAMPLE_DATA = true;

export class NotFoundError extends Error {
  constructor(what: string) {
    super(`${what} was not found.`);
    this.name = 'NotFoundError';
  }
}

const DELAY_MS = import.meta.env.MODE === 'test' ? 0 : 220;

function respond<T>(value: T): Promise<T> {
  // structuredClone so callers cannot mutate the store by accident.
  return new Promise((resolve) => setTimeout(() => resolve(structuredClone(value)), DELAY_MS));
}

function required<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new NotFoundError(what);
  return value;
}

let nextId = 1000;
const newId = (prefix: string) => `${prefix}-${nextId++}`;

// ---- Repositories ----

export const listRepositories = (): Promise<Repository[]> => respond(db.repositories);

export const getRepository = async (id: string): Promise<Repository> =>
  respond(
    required(
      db.repositories.find((repo) => repo.id === id),
      'That repository',
    ),
  );

export const listIssues = (repositoryId?: string): Promise<Issue[]> =>
  respond(db.issues.filter((issue) => !repositoryId || issue.repositoryId === repositoryId));

export const listPullRequests = (repositoryId?: string): Promise<PullRequest[]> =>
  respond(db.pullRequests.filter((pull) => !repositoryId || pull.repositoryId === repositoryId));

// ---- Projects and tasks ----

export const listProjects = (): Promise<Project[]> => respond(db.projects);

export const getProject = async (id: string): Promise<Project> =>
  respond(
    required(
      db.projects.find((project) => project.id === id),
      'That project',
    ),
  );

export const listTasks = (projectId?: string): Promise<Task[]> =>
  respond(db.tasks.filter((task) => !projectId || task.projectId === projectId));

export async function createTask(input: CreateTaskInput): Promise<Task> {
  const task: Task = {
    id: newId('task'),
    ...input,
    status: 'todo',
    createdAt: new Date().toISOString(),
  };
  db.tasks.unshift(task);
  return respond(task);
}

export async function setTaskStatus(id: string, status: TaskStatus): Promise<Task> {
  const task = required(
    db.tasks.find((candidate) => candidate.id === id),
    'That task',
  );
  task.status = status;
  return respond(task);
}

// ---- Monitoring ----

export const listMonitors = (): Promise<Monitor[]> => respond(db.monitors);

export const getMonitor = async (id: string): Promise<Monitor> =>
  respond(
    required(
      db.monitors.find((monitor) => monitor.id === id),
      'That monitor',
    ),
  );

/** Newest first. */
export const listHealthChecks = (monitorId?: string): Promise<HealthCheck[]> =>
  respond(db.healthChecks.filter((check) => !monitorId || check.monitorId === monitorId));

export const listIncidents = (monitorId?: string): Promise<Incident[]> =>
  respond(db.incidents.filter((incident) => !monitorId || incident.monitorId === monitorId));

export async function createMonitor(input: CreateMonitorInput): Promise<Monitor> {
  if (db.monitors.length >= MAX_MONITORS_PER_USER) {
    throw new Error(`You can monitor up to ${MAX_MONITORS_PER_USER} URLs.`);
  }
  if (db.monitors.some((monitor) => monitor.url === input.url)) {
    throw new Error('That URL is already monitored.');
  }
  const monitor: Monitor = { id: newId('monitor'), ...input, enabled: true };
  db.monitors.push(monitor);
  return respond(monitor);
}

export async function deleteMonitor(id: string): Promise<void> {
  const index = db.monitors.findIndex((monitor) => monitor.id === id);
  if (index === -1) throw new NotFoundError('That monitor');
  db.monitors.splice(index, 1);
  return respond(undefined);
}

// ---- Feed and briefing ----

export const listActivity = (): Promise<ActivityEvent[]> => respond(db.activity);

export const getLatestBriefing = (): Promise<Briefing | null> => respond(db.briefing);
