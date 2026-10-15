/**
 * SAMPLE DATA ONLY. The Briefing page has no backend until Phase 6, so it
 * reads the hand-written example in mock-data.ts through this module, and
 * shows a banner saying so (SAMPLE_PATHS in components/AppShell.tsx).
 *
 * Real data lives elsewhere: lib/workspace-api.ts (projects, tasks, activity),
 * lib/github-api.ts (repositories, issues, pull requests) and
 * lib/monitoring-api.ts (sites, checks, incidents).
 */
import type { Briefing } from '@devdesk/shared';
import * as db from './mock-data';

const DELAY_MS = import.meta.env.MODE === 'test' ? 0 : 220;

export const getLatestBriefing = (): Promise<Briefing | null> =>
  new Promise((resolve) => setTimeout(() => resolve(structuredClone(db.briefing)), DELAY_MS));
