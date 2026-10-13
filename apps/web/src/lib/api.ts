/**
 * SAMPLE DATA ONLY. Monitoring and Briefing have no backend yet, so their
 * pages read the invented records in mock-data.ts through this module. Pages
 * that use it are listed in SAMPLE_PATHS (components/AppShell.tsx) and show a
 * banner saying so.
 *
 * Real data lives elsewhere: lib/workspace-api.ts (projects, tasks, activity)
 * and lib/github-api.ts (repositories, issues, pull requests).
 */
import {
  MAX_MONITORS_PER_USER,
  type Briefing,
  type CreateMonitorInput,
  type HealthCheck,
  type Incident,
  type Monitor,
  type Project,
} from '@devdesk/shared';
import * as db from './mock-data';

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

/** Invented projects, used only to fill the sample Monitoring form. */
export const listSampleProjects = (): Promise<Project[]> => respond(db.projects);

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

// ---- Briefing ----

export const getLatestBriefing = (): Promise<Briefing | null> => respond(db.briefing);
