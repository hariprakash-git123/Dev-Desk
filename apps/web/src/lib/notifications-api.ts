import type { AppNotification } from '@devdesk/shared';
import { apiFetch } from './session';

export const listNotifications = (limit = 10) =>
  apiFetch<AppNotification[]>(`/notifications?limit=${limit}`);

export const unreadCount = () => apiFetch<{ count: number }>('/notifications/unread-count');

export const markRead = (id: string) =>
  apiFetch<AppNotification>(`/notifications/${id}/read`, { method: 'POST' });

export const markAllRead = () =>
  apiFetch<{ marked: number }>('/notifications/read-all', { method: 'POST' });
