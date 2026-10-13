import type { HealthCheck, Monitor, Task } from '@devdesk/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { describeDue } from './format';
import { buildAttentionList, monitorHealth, outstandingTasks } from './status';

const now = new Date('2026-03-10T12:00:00');
const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();

const monitor: Monitor = {
  id: 'm1',
  projectId: null,
  name: 'Site',
  url: 'https://example.com',
  intervalSeconds: 300,
  enabled: true,
};

const check = (outcome: 'up' | 'down', minutes: number): HealthCheck => ({
  id: `c-${minutes}`,
  monitorId: 'm1',
  outcome,
  statusCode: outcome === 'up' ? 200 : 503,
  responseMs: 100,
  failureReason: outcome === 'up' ? null : 'Server responded with 503',
  checkedAt: minutesAgo(minutes),
});

describe('monitorHealth', () => {
  it('reports unknown when there are no checks', () => {
    expect(monitorHealth(monitor, [], now)).toBe('unknown');
  });

  it('reports the outcome of a fresh check', () => {
    expect(monitorHealth(monitor, [check('up', 2)], now)).toBe('up');
    expect(monitorHealth(monitor, [check('down', 2)], now)).toBe('down');
  });

  it('reports stale, not up or down, when the newest check is older than two intervals', () => {
    expect(monitorHealth(monitor, [check('up', 11)], now)).toBe('stale');
    expect(monitorHealth(monitor, [check('down', 11)], now)).toBe('stale');
  });
});

describe('buildAttentionList', () => {
  const base = {
    monitors: [monitor],
    checks: [check('down', 2)],
    incidents: [],
    tasks: [],
    pulls: [],
    repoName: () => 'repo',
  };

  it('is empty when everything is healthy', () => {
    expect(buildAttentionList({ ...base, checks: [check('up', 2)] }, now)).toEqual([]);
  });

  it('puts a down site before a blocked pull request and a task due today', () => {
    const items = buildAttentionList(
      {
        ...base,
        tasks: [
          {
            id: 't1',
            projectId: 'p1',
            repositoryId: null,
            title: 'Due today',
            priority: 'low',
            status: 'todo',
            dueAt: '2026-03-10',
            createdAt: minutesAgo(60),
          },
          {
            id: 't2',
            projectId: 'p1',
            repositoryId: null,
            title: 'Finished late',
            priority: 'low',
            status: 'done',
            dueAt: '2026-03-01',
            createdAt: minutesAgo(60),
          },
        ],
        pulls: [
          {
            id: 'pr1',
            repositoryId: 'r1',
            number: 7,
            title: 'Fix',
            state: 'open',
            draft: false,
            author: 'a',
            review: 'approved',
            checks: 'failing',
            updatedAt: minutesAgo(30),
            htmlUrl: null,
          },
        ],
      },
      now,
    );
    expect(items.map((item) => item.id)).toEqual(['monitor-m1', 'pull-pr1', 'task-t1']);
  });

  it('flags stale monitoring separately from downtime', () => {
    const items = buildAttentionList({ ...base, checks: [check('up', 60)] }, now);
    expect(items).toHaveLength(1);
    expect(items[0]?.title).toContain('stale');
  });
});

describe('outstandingTasks', () => {
  const at = new Date(2026, 2, 10, 12, 0); // 10 March 2026, midday, local time
  const make = (id: string, dueAt: string | null, overrides: Partial<Task> = {}): Task => ({
    id,
    projectId: 'p1',
    repositoryId: null,
    title: id,
    priority: 'medium',
    status: 'todo',
    dueAt,
    createdAt: '2026-03-01T00:00:00.000Z',
    ...overrides,
  });
  const ids = (tasks: Task[], now = at) => outstandingTasks(tasks, now).map((task) => task.id);

  it('puts an overdue incomplete task first, then tasks due today, then the coming week', () => {
    const tasks = [
      make('next-week', '2026-03-16'),
      make('today', '2026-03-10'),
      make('tomorrow', '2026-03-11'),
      make('yesterday', '2026-03-09'),
    ];
    expect(ids(tasks)).toEqual(['yesterday', 'today', 'tomorrow', 'next-week']);
  });

  it('puts the longest-overdue task at the very top', () => {
    const tasks = [
      make('one-day-late', '2026-03-09'),
      make('a-month-late', '2026-02-08'),
      make('today', '2026-03-10'),
    ];
    expect(ids(tasks)).toEqual(['a-month-late', 'one-day-late', 'today']);
  });

  it('keeps overdue tasks that are in progress, and drops completed ones', () => {
    const tasks = [
      make('done-late', '2026-03-01', { status: 'done' }),
      make('started-late', '2026-03-08', { status: 'in_progress' }),
      make('done-today', '2026-03-10', { status: 'done' }),
    ];
    expect(ids(tasks)).toEqual(['started-late']);
  });

  it('leaves out tasks with no due date and tasks due more than a week away', () => {
    const tasks = [
      make('no-date', null),
      make('in-eight-days', '2026-03-18'),
      make('in-seven-days', '2026-03-17'),
    ];
    expect(ids(tasks)).toEqual(['in-seven-days']);
  });

  it('orders tasks that share a due date by when they were created', () => {
    const tasks = [
      make('second', '2026-03-09', { createdAt: '2026-03-02T00:00:00.000Z' }),
      make('first', '2026-03-09', { createdAt: '2026-03-01T00:00:00.000Z' }),
    ];
    expect(ids(tasks)).toEqual(['first', 'second']);
  });

  it('does not change the list it was given', () => {
    const tasks = [make('today', '2026-03-10'), make('yesterday', '2026-03-09')];
    outstandingTasks(tasks, at);
    expect(tasks.map((task) => task.id)).toEqual(['today', 'yesterday']);
  });

  it('gives the same answer just after midnight and just before it', () => {
    const tasks = [make('today', '2026-03-10'), make('yesterday', '2026-03-09')];
    for (const now of [new Date(2026, 2, 10, 0, 1), new Date(2026, 2, 10, 23, 59)]) {
      expect(ids(tasks, now)).toEqual(['yesterday', 'today']);
    }
  });

  describe('in other timezones', () => {
    const original = process.env.TZ;
    afterEach(() => {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    });

    // Far west, far east, a half-hour offset, and UTC itself.
    it.each(['Pacific/Pago_Pago', 'Pacific/Kiritimati', 'Asia/Kolkata', 'America/New_York', 'UTC'])(
      'a date-only value stays on its own day in %s',
      (zone) => {
        process.env.TZ = zone;
        const tasks = [
          make('tomorrow', '2026-03-11'),
          make('today', '2026-03-10'),
          make('yesterday', '2026-03-09'),
        ];
        // The first and last minute of 10 March in this zone. Converting through
        // UTC would move "today" to the 9th or the 11th at one of these moments.
        for (const now of [new Date(2026, 2, 10, 0, 1), new Date(2026, 2, 10, 23, 59)]) {
          expect(describeDue('2026-03-09', now)).toEqual({
            label: 'Due yesterday',
            tone: 'overdue',
          });
          expect(describeDue('2026-03-10', now)).toEqual({ label: 'Due today', tone: 'today' });
          expect(describeDue('2026-03-11', now)).toEqual({ label: 'Due tomorrow', tone: 'soon' });
          expect(ids(tasks, now)).toEqual(['yesterday', 'today', 'tomorrow']);
        }
      },
    );

    it('counts whole days across a daylight-saving change', () => {
      process.env.TZ = 'America/New_York';
      // Clocks go forward on 8 March 2026, so that day is 23 hours long.
      const now = new Date(2026, 2, 9, 12, 0);
      expect(describeDue('2026-03-07', now)).toEqual({ label: '2 days overdue', tone: 'overdue' });
      expect(describeDue('2026-03-08', now)).toEqual({ label: 'Due yesterday', tone: 'overdue' });
    });
  });
});
