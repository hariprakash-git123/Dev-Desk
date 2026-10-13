const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function timeAgo(iso: string, now: Date = new Date()): string {
  const diff = now.getTime() - new Date(iso).getTime();
  if (diff < MINUTE) return 'just now';
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)} min ago`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)} hr ago`;
  const days = Math.floor(diff / DAY);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatDuration(fromIso: string, toIso: string | null, now = new Date()): string {
  const end = toIso ? new Date(toIso).getTime() : now.getTime();
  const minutes = Math.max(1, Math.round((end - new Date(fromIso).getTime()) / MINUTE));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} hr` : `${hours} hr ${rest} min`;
}

export function formatInterval(seconds: number): string {
  if (seconds < 3600) return `every ${Math.round(seconds / 60)} min`;
  const hours = Math.round(seconds / 3600);
  return hours === 1 ? 'every hour' : `every ${hours} hr`;
}

/** Local calendar date as YYYY-MM-DD. */
export function toDateKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export type DueTone = 'overdue' | 'today' | 'soon' | 'later';

export function describeDue(
  dueAt: string | null,
  now: Date = new Date(),
): { label: string; tone: DueTone } | null {
  if (!dueAt) return null;
  const today = new Date(`${toDateKey(now)}T00:00:00`);
  const due = new Date(`${dueAt}T00:00:00`);
  const days = Math.round((due.getTime() - today.getTime()) / DAY);
  if (days < 0) {
    return { label: days === -1 ? 'Due yesterday' : `${-days} days overdue`, tone: 'overdue' };
  }
  if (days === 0) return { label: 'Due today', tone: 'today' };
  if (days === 1) return { label: 'Due tomorrow', tone: 'soon' };
  if (days <= 7) return { label: `Due in ${days} days`, tone: 'soon' };
  return {
    label: `Due ${due.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`,
    tone: 'later',
  };
}
