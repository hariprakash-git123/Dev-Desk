import { describe, expect, it } from 'vitest';
import { describeDue, formatDuration, formatInterval, timeAgo } from './format';

const now = new Date('2026-03-10T12:00:00');
const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();

describe('timeAgo', () => {
  it('uses the largest sensible unit', () => {
    expect(timeAgo(minutesAgo(0), now)).toBe('just now');
    expect(timeAgo(minutesAgo(5), now)).toBe('5 min ago');
    expect(timeAgo(minutesAgo(180), now)).toBe('3 hr ago');
    expect(timeAgo(minutesAgo(60 * 24), now)).toBe('yesterday');
    expect(timeAgo(minutesAgo(60 * 24 * 4), now)).toBe('4 days ago');
  });
});

describe('describeDue', () => {
  it('returns null when there is no due date', () => {
    expect(describeDue(null, now)).toBeNull();
  });

  it('classifies dates relative to today', () => {
    expect(describeDue('2026-03-08', now)).toEqual({ label: '2 days overdue', tone: 'overdue' });
    expect(describeDue('2026-03-09', now)).toEqual({ label: 'Due yesterday', tone: 'overdue' });
    expect(describeDue('2026-03-10', now)).toEqual({ label: 'Due today', tone: 'today' });
    expect(describeDue('2026-03-11', now)).toEqual({ label: 'Due tomorrow', tone: 'soon' });
    expect(describeDue('2026-03-15', now)).toEqual({ label: 'Due in 5 days', tone: 'soon' });
    expect(describeDue('2026-04-20', now)?.tone).toBe('later');
  });
});

describe('formatDuration and formatInterval', () => {
  it('formats spans and schedules', () => {
    expect(formatDuration(minutesAgo(22), minutesAgo(0))).toBe('22 min');
    expect(formatDuration(minutesAgo(125), null, now)).toBe('2 hr 5 min');
    expect(formatInterval(300)).toBe('every 5 min');
    expect(formatInterval(3600)).toBe('every hour');
  });
});
