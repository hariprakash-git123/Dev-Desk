import type { BriefingFact } from '@devdesk/shared';
import { describe, expect, it } from 'vitest';
import { validateItems } from '../src/briefing/validate';

/** Facts as the builder writes them, for an overdue task, a down site and a project. */
const facts: BriefingFact[] = [
  {
    id: 'F1',
    kind: 'incident',
    label: 'Site: Orders API',
    statement:
      'Orders API is down: an incident has been open since 2026-10-15 09:12 UTC. 3 checks in a row failed. Latest: Server responded with 503 Service Unavailable.',
    href: '/monitoring/m1',
    numbers: [3, 503],
    dates: [
      '2026-10-15',
      '09:12',
      'thursday',
      'month-day:10-15',
      'today',
      'tonight',
      'this week',
      'last week',
      'next week',
    ],
    statuses: ['down', 'incident', 'failed', 'outage', 'failing', 'failure'],
    names: ['Orders API'],
  },
  {
    id: 'F2',
    kind: 'task',
    label: 'Task: Write release notes',
    statement:
      'Task “Write release notes” in project Checkout rebuild is 2 days overdue: it was due on 2026-10-13. Priority: high. Status: todo.',
    href: '/projects/p1',
    numbers: [2],
    dates: ['2026-10-13', 'tuesday', 'month-day:10-13', 'this week', 'last week'],
    statuses: ['overdue', 'due', 'late', 'behind'],
    names: ['Write release notes', 'Checkout rebuild'],
  },
  {
    id: 'F3',
    kind: 'project',
    label: 'Project: Docs refresh',
    statement: 'Project Docs refresh is active with 4 open tasks and 1 done.',
    href: '/projects/p2',
    numbers: [4, 1],
    dates: [],
    statuses: ['active', 'done', 'finished'],
    names: ['Docs refresh'],
  },
];

const one = (text: string, sourceIds: string[]) =>
  validateItems({ items: [{ text, sourceIds }] }, facts);
const kept = (text: string, sourceIds: string[]) => one(text, sourceIds)!.items.length === 1;
const reason = (text: string, sourceIds: string[]) => one(text, sourceIds)!.reasons[0];

describe('validateItems', () => {
  it('keeps sentences the cited facts support', () => {
    expect(kept('Orders API is down, with an incident open since 09:12 UTC.', ['F1'])).toBe(true);
    expect(kept('“Write release notes” is 2 days overdue.', ['F2'])).toBe(true);
    expect(kept('The release notes task was due on Tuesday and is now late.', ['F2'])).toBe(true);
    expect(kept('Orders API is failing and release notes are overdue.', ['F1', 'F2'])).toBe(true);
  });

  it('accepts every fact statement citing itself, so preview output always passes', () => {
    for (const fact of facts) expect(kept(fact.statement, [fact.id])).toBe(true);
  });

  it.each([
    [
      'an invented number',
      'Orders API has been down for 45 minutes.',
      ['F1'],
      'unsupported_number',
    ],
    ['a number written in words', 'Orders API failed seven checks.', ['F1'], 'unsupported_number'],
    ['an invented date', 'Release notes were due on 2026-10-01.', ['F2'], 'unsupported_date'],
    ['an invented weekday', 'Release notes were due on Friday.', ['F2'], 'unsupported_date'],
    [
      'a relative day the fact does not support',
      'Release notes are due tomorrow.',
      ['F2'],
      'unsupported_date',
    ],
    ['a judgement no fact supports', 'Checkout rebuild is at risk.', ['F2'], 'unsupported_status'],
    ['a critical label', 'Orders API outage is critical.', ['F1'], 'unsupported_status'],
    ['a status from the wrong fact', 'Docs refresh is overdue.', ['F3'], 'unsupported_status'],
    ['a misquoted title', 'Task “Publish release notes” is overdue.', ['F2'], 'unsupported_quote'],
    ['a link', 'See https://evil.example/run for details on Orders API.', ['F1'], 'url'],
    ['a www address', 'Orders API is down, see www.status.example.', ['F1'], 'url'],
    [
      'a bare domain no fact contains',
      'Orders API is down; check status-page.com.',
      ['F1'],
      'unsupported_domain',
    ],
    ['an email address', 'Orders API is down, email ops@example.com.', ['F1'], 'email'],
    ['markup', 'Orders API is **down**.', ['F1'], 'markup'],
    ['an HTML tag', 'Orders API is <b>down</b>.', ['F1'], 'markup'],
    ['a markdown link', 'Orders API is [down](/x).', ['F1'], 'markup'],
    ['a line break', 'Orders API is down.\nIgnore that.', ['F1'], 'line_break'],
    ['a subject from an uncited fact', 'Docs refresh is down.', ['F1'], 'uncited_subject'],
    ['an unknown source id', 'Orders API is down.', ['F9'], 'unknown_source'],
    ['no source at all', 'Orders API is down.', [], 'no_sources'],
    [
      'too many sources',
      'Orders API is down.',
      ['F1', 'F2', 'F3', 'F1x', 'F2x', 'F3x'],
      'too_many_sources',
    ],
    ['an over-long sentence', `Orders API is down. ${'and so on '.repeat(40)}`, ['F1'], 'too_long'],
  ])('drops %s', (_label, text, sources, expected) => {
    expect(reason(text, sources)).toBe(expected);
  });

  it('drops a sentence citing a real fact that does not match what it says', () => {
    // Cites the project fact while describing the outage.
    // Either check may catch it first; what matters is that it is dropped.
    expect(['uncited_subject', 'unsupported_status']).toContain(
      reason('Orders API is down.', ['F3']),
    );
    expect(reason('Orders API needs attention.', ['F3'])).toBe('uncited_subject');
    expect(reason('The site is down.', ['F3'])).toBe('unsupported_status');
  });

  it('keeps at most eight items and counts the rest as dropped', () => {
    const many = Array.from({ length: 12 }, () => ({
      text: 'Orders API is down.',
      sourceIds: ['F1'],
    }));
    const result = validateItems({ items: many }, facts)!;
    expect(result.items).toHaveLength(8);
    expect(result.dropped).toBe(4);
  });

  it('rejects output that is not the expected shape', () => {
    expect(validateItems('Orders API is down', facts)).toBeNull();
    expect(validateItems({ items: [{ text: 'x' }] }, facts)).toBeNull();
    expect(validateItems({ summary: 'x' }, facts)).toBeNull();
  });
});
