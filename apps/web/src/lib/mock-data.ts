/**
 * SAMPLE DATA for the Briefing page only, which has no backend until Phase 6.
 * This briefing was written by hand to show the layout; no AI model produced
 * it. Every other page in DevDesk shows real data and does not use this file.
 */
import type { Briefing } from '@devdesk/shared';

const HOUR = 60 * 60_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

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
    { id: 'src-1', label: 'Monitor: Orders API', href: '/monitoring' },
    { id: 'src-2', label: 'orders-api pull request #90', href: '/repositories' },
    { id: 'src-3', label: 'orders-api issue #87', href: '/repositories' },
    { id: 'src-4', label: 'Tasks in Checkout rebuild', href: '/tasks' },
    { id: 'src-5', label: 'storefront-web pull request #216', href: '/repositories' },
  ],
};
