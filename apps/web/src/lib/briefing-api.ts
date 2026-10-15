/**
 * Briefings from the DevDesk API. Summaries are written on the server, either
 * by DevDesk's preview templates or by the configured AI provider; the browser
 * never talks to an AI service and never sees a key.
 */
import type {
  BriefingReport,
  BriefingStatus,
  BriefingSummary,
  GenerateBriefingResult,
} from '@devdesk/shared';
import { toDateKey } from './format';
import { apiFetch } from './session';

export const getBriefingStatus = () => apiFetch<BriefingStatus>('/briefings/status');

export const getLatestBriefing = () => apiFetch<BriefingReport | null>('/briefings/latest');

export const getBriefing = (id: string) => apiFetch<BriefingReport>(`/briefings/${id}`);

export const listBriefings = () => apiFetch<BriefingSummary[]>('/briefings');

/** Sends the viewer's local date, so "overdue" and "due today" match what they see. */
export const generateBriefing = () =>
  apiFetch<GenerateBriefingResult>('/briefings', {
    method: 'POST',
    body: JSON.stringify({ today: toDateKey(new Date()) }),
  });
