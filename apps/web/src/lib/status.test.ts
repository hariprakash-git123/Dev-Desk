import type { HealthCheck, Monitor } from '@devdesk/shared';
import { describe, expect, it } from 'vitest';
import { buildAttentionList, monitorHealth } from './status';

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
