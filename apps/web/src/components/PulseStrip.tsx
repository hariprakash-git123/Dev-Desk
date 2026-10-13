import type { HealthCheck } from '@devdesk/shared';
import { formatDateTime } from '../lib/format';
import { cx } from './ui';

/**
 * The last checks for one site as a tape of ticks, oldest on the left.
 * Height carries the same information as colour, so it reads without colour vision.
 */
export function PulseStrip({
  checksNewestFirst,
  slots = 30,
  stale = false,
}: {
  checksNewestFirst: HealthCheck[];
  slots?: number;
  stale?: boolean;
}) {
  const recent = checksNewestFirst.slice(0, slots).reverse();
  const failed = recent.filter((check) => check.outcome === 'down').length;
  const summary =
    recent.length === 0
      ? 'No checks recorded yet'
      : `Last ${recent.length} checks: ${recent.length - failed} succeeded, ${failed} failed`;

  return (
    <div
      role="img"
      aria-label={summary}
      className={cx('flex h-7 items-end gap-[3px]', stale && 'opacity-45')}
    >
      {Array.from({ length: slots - recent.length }, (_, index) => (
        <span key={`empty-${index}`} className="h-1 w-1.5 rounded-sm bg-line" />
      ))}
      {recent.map((check) => (
        <span
          key={check.id}
          title={`${formatDateTime(check.checkedAt)}: ${
            check.outcome === 'up'
              ? `${check.statusCode} in ${check.responseMs} ms`
              : (check.failureReason ?? 'Failed')
          }`}
          className={cx(
            'w-1.5 rounded-sm',
            check.outcome === 'up' ? 'h-full bg-up' : 'h-2.5 bg-down',
          )}
        />
      ))}
    </div>
  );
}
