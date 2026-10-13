/**
 * Live data from the DevDesk API, which reads it from GitHub on the server.
 * Unlike lib/api.ts, nothing here is sample data.
 */
import type {
  ActivityEvent,
  AvailableRepositories,
  Issue,
  PullRequest,
  Repository,
} from '@devdesk/shared';
import { apiFetch } from './session';

export const listTrackedRepositories = () => apiFetch<Repository[]>('/repositories');

export const getTrackedRepository = (id: string) => apiFetch<Repository>(`/repositories/${id}`);

export const listRepositoryIssues = (id: string) => apiFetch<Issue[]>(`/repositories/${id}/issues`);

export const listRepositoryPulls = (id: string) =>
  apiFetch<PullRequest[]>(`/repositories/${id}/pulls`);

export const listRepositoryActivity = (id: string) =>
  apiFetch<ActivityEvent[]>(`/activity?repositoryId=${id}&limit=15`);

export const syncRepository = (id: string) =>
  apiFetch<Repository>(`/repositories/${id}/sync`, { method: 'POST' });

export const listAvailableRepositories = () =>
  apiFetch<AvailableRepositories>('/github/available-repos');

export const trackRepository = (githubRepoId: string) =>
  apiFetch<Repository>('/repositories', {
    method: 'POST',
    body: JSON.stringify({ githubRepoId }),
  });

export const untrackRepository = (id: string) =>
  apiFetch<void>(`/repositories/${id}`, { method: 'DELETE' });

export const disconnectGithub = () => apiFetch<void>('/github/connection', { method: 'DELETE' });

/** Data older than this is refreshed from GitHub when a repository page opens. */
export const STALE_AFTER_MS = 10 * 60 * 1000;

export function isStale(repository: Repository, now: number = Date.now()): boolean {
  return !repository.syncedAt || now - new Date(repository.syncedAt).getTime() > STALE_AFTER_MS;
}
