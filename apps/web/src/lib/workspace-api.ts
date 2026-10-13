/**
 * Projects, tasks and the activity feed, read from and saved to the DevDesk
 * API. Nothing here is sample data.
 */
import type {
  ActivityEvent,
  ActivityKind,
  CreateProjectInput,
  CreateTaskInput,
  Project,
  Task,
  UpdateProjectInput,
  UpdateTaskInput,
} from '@devdesk/shared';
import { apiFetch } from './session';

const json = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
});

// ---- Projects ----

export const listProjects = () => apiFetch<Project[]>('/projects');

export const getProject = (id: string) => apiFetch<Project>(`/projects/${id}`);

export const createProject = (input: CreateProjectInput) =>
  apiFetch<Project>('/projects', json('POST', input));

export const updateProject = (id: string, input: UpdateProjectInput) =>
  apiFetch<Project>(`/projects/${id}`, json('PATCH', input));

export const deleteProject = (id: string) =>
  apiFetch<void>(`/projects/${id}`, { method: 'DELETE' });

// ---- Tasks ----

export const listTasks = (projectId?: string) =>
  apiFetch<Task[]>(projectId ? `/tasks?projectId=${projectId}` : '/tasks');

export const createTask = (input: CreateTaskInput) => apiFetch<Task>('/tasks', json('POST', input));

export const updateTask = (id: string, input: UpdateTaskInput) =>
  apiFetch<Task>(`/tasks/${id}`, json('PATCH', input));

export const deleteTask = (id: string) => apiFetch<void>(`/tasks/${id}`, { method: 'DELETE' });

// ---- Activity ----

export const ACTIVITY_PAGE_SIZE = 30;

/**
 * One page of the feed, newest first. Pass the last event already shown as
 * `after` to get the events older than it.
 */
export function listActivity(
  options: { kind?: ActivityKind; after?: ActivityEvent; limit?: number } = {},
) {
  const params = new URLSearchParams({ limit: String(options.limit ?? ACTIVITY_PAGE_SIZE) });
  if (options.kind) params.set('kind', options.kind);
  if (options.after) params.set('before', `${options.after.occurredAt}_${options.after.id}`);
  return apiFetch<ActivityEvent[]>(`/activity?${params}`);
}
