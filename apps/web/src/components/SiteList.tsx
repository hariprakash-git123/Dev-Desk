import type { MonitorSummary } from '@devdesk/shared';
import { Link } from 'react-router-dom';
import { timeAgo } from '../lib/format';
import { healthLabel, monitorHealth, type MonitorHealth } from '../lib/status';
import { PulseStrip } from './PulseStrip';
import { Badge, EmptyState, type Tone } from './ui';

const healthTone: Record<MonitorHealth, Tone> = {
  up: 'up',
  down: 'down',
  stale: 'warn',
  unknown: 'neutral',
};

/** A compact list of sites with their recent checks, for the dashboard and project pages. */
export function SiteList({
  monitors,
  emptyTitle,
  emptyText,
}: {
  monitors: MonitorSummary[];
  emptyTitle: string;
  emptyText: string;
}) {
  if (monitors.length === 0) {
    return (
      <EmptyState
        title={emptyTitle}
        action={
          <Link to="/monitoring" className="font-semibold text-accent">
            Go to Monitoring
          </Link>
        }
      >
        {emptyText}
      </EmptyState>
    );
  }
  return (
    <ul className="divide-y divide-line">
      {monitors.map((monitor) => {
        const health = monitorHealth(monitor, monitor.recentChecks);
        const latest = monitor.recentChecks[0];
        const label = monitor.enabled ? healthLabel[health] : 'Paused';
        const tone = monitor.enabled ? healthTone[health] : 'neutral';
        return (
          <li key={monitor.id}>
            <Link
              to={`/monitoring/${monitor.id}`}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 hover:bg-sunken"
            >
              <span className="min-w-32 flex-1">
                <span className="block font-semibold text-ink">{monitor.name}</span>
                <span className="block truncate font-mono text-xs text-muted">
                  {latest ? `checked ${timeAgo(latest.checkedAt)}` : 'not checked yet'}
                </span>
              </span>
              <Badge tone={tone}>{label}</Badge>
              <span className="basis-full">
                <PulseStrip
                  checksNewestFirst={monitor.recentChecks}
                  stale={!monitor.enabled || health === 'stale'}
                />
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
