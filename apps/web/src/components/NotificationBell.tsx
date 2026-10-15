import type { AppNotification } from '@devdesk/shared';
import { Bell } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { timeAgo } from '../lib/format';
import * as notifications from '../lib/notifications-api';
import { errorMessage, useSession } from '../lib/session';
import { cx } from './ui';

/** How often the unread count is refreshed while the tab is visible. */
const POLL_MS = 60_000;

/** The bell with an unread count, opening a short list of recent notifications. */
export function NotificationBell() {
  const { session } = useSession();
  const signedIn = session.status === 'ready' && session.user !== null;
  const navigate = useNavigate();
  const [count, setCount] = useState(0);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<AppNotification[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement>(null);

  const refreshCount = useCallback(async () => {
    try {
      setCount((await notifications.unreadCount()).count);
    } catch {
      // The bell stays quiet when the API is unreachable; pages explain that.
    }
  }, []);

  useEffect(() => {
    if (!signedIn) return;
    void refreshCount();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refreshCount();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [signedIn, refreshCount]);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (
        event instanceof KeyboardEvent
          ? event.key === 'Escape'
          : !panel.current?.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  if (!signedIn) return null;

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (!next) return;
    setError(null);
    try {
      setItems(await notifications.listNotifications());
    } catch (caught) {
      setError(errorMessage(caught, 'Notifications could not be loaded.'));
    }
  }

  async function openNotification(item: AppNotification) {
    setOpen(false);
    if (!item.readAt) {
      await notifications.markRead(item.id).catch(() => undefined);
      void refreshCount();
    }
    navigate(item.href);
  }

  async function readAll() {
    try {
      await notifications.markAllRead();
      setItems(
        (current) =>
          current?.map((item) => ({ ...item, readAt: item.readAt ?? new Date().toISOString() })) ??
          null,
      );
      setCount(0);
    } catch (caught) {
      setError(errorMessage(caught, 'That did not work. Try again.'));
    }
  }

  return (
    <div className="relative" ref={panel}>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="true"
        className="relative flex h-10 w-10 items-center justify-center rounded-lg border border-line bg-surface hover:bg-sunken"
      >
        <Bell size={18} aria-hidden="true" />
        <span className="sr-only">Notifications{count > 0 ? `, ${count} unread` : ''}</span>
        {count > 0 && (
          <span
            aria-hidden="true"
            className="absolute -right-1.5 -top-1.5 min-w-5 rounded-full bg-down px-1 text-center font-mono text-xs font-semibold leading-5 text-accent-ink"
          >
            {count > 99 ? '99+' : count}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          className="absolute right-0 z-40 mt-2 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-line bg-surface shadow-lg"
        >
          <div className="flex items-center justify-between border-b border-line px-4 py-2">
            <p className="font-display font-semibold">Notifications</p>
            {count > 0 && (
              <button type="button" onClick={readAll} className="text-sm font-semibold text-accent">
                Mark all as read
              </button>
            )}
          </div>
          {error ? (
            <p role="alert" className="px-4 py-3 text-sm text-down">
              {error}
            </p>
          ) : items === null ? (
            <p className="px-4 py-3 text-sm text-muted">Loading…</p>
          ) : items.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-muted">
              No notifications yet. You’ll hear here when a monitored site goes down or recovers.
            </p>
          ) : (
            <ul className="max-h-96 divide-y divide-line overflow-y-auto">
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => openNotification(item)}
                    className="flex w-full gap-3 px-4 py-3 text-left hover:bg-sunken"
                  >
                    <span
                      aria-hidden="true"
                      className={cx(
                        'mt-1.5 h-2 w-2 shrink-0 rounded-full',
                        item.readAt
                          ? 'bg-transparent'
                          : item.type === 'incident_opened'
                            ? 'bg-down'
                            : 'bg-up',
                      )}
                    />
                    <span className="min-w-0 flex-1">
                      <span
                        className={cx(
                          'block text-sm',
                          item.readAt ? 'text-muted' : 'font-semibold text-ink',
                        )}
                      >
                        {item.title}
                        {!item.readAt && <span className="sr-only"> (unread)</span>}
                      </span>
                      <span className="block truncate text-xs text-muted">{item.body}</span>
                      <span className="block text-xs text-muted">{timeAgo(item.createdAt)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
