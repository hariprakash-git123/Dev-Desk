/**
 * Monitored sites, their checks and incidents, from the DevDesk API. The
 * checks themselves run on the server; the browser never requests a site.
 */
import type {
  CreateMonitorInput,
  HealthCheck,
  Incident,
  MonitorSummary,
  UpdateMonitorInput,
} from '@devdesk/shared';
import { apiFetch } from './session';

export const listMonitors = () => apiFetch<MonitorSummary[]>('/monitors');

export const getMonitor = (id: string) => apiFetch<MonitorSummary>(`/monitors/${id}`);

export const createMonitor = (input: CreateMonitorInput) =>
  apiFetch<MonitorSummary>('/monitors', { method: 'POST', body: JSON.stringify(input) });

export const updateMonitor = (id: string, input: UpdateMonitorInput) =>
  apiFetch<MonitorSummary>(`/monitors/${id}`, { method: 'PATCH', body: JSON.stringify(input) });

export const deleteMonitor = (id: string) =>
  apiFetch<void>(`/monitors/${id}`, { method: 'DELETE' });

/** Runs a check on the server now. Allowed once a minute per site. */
export const checkNow = (id: string) =>
  apiFetch<MonitorSummary>(`/monitors/${id}/check`, { method: 'POST' });

export const listChecks = (id: string) => apiFetch<HealthCheck[]>(`/monitors/${id}/checks`);

export const listIncidents = (id: string) => apiFetch<Incident[]>(`/monitors/${id}/incidents`);
