import type { ApiErrorBody, SessionInfo } from '@devdesk/shared';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

/**
 * Calls the DevDesk API. Requests go to /api on the same origin, so the
 * session cookie is sent automatically and never touched by this code.
 */
export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...init,
    headers: {
      // Required by the API on every request that changes data (CSRF defence).
      'X-DevDesk-Request': '1',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...init.headers,
    },
  });
  if (response.status === 204) return undefined as T;
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = (body as ApiErrorBody | null)?.error?.message;
    throw new Error(message ?? `The server answered with an error (${response.status}).`);
  }
  return body as T;
}

export type SessionState =
  | { status: 'loading' }
  /** The API did not answer: it is not running, or the network is down. */
  | { status: 'unreachable' }
  | ({ status: 'ready' } & SessionInfo);

interface SessionContextValue {
  session: SessionState;
  refresh: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue>({
  session: { status: 'loading' },
  refresh: async () => {},
});

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<SessionState>({ status: 'loading' });

  const refresh = useCallback(async () => {
    try {
      const info = await apiFetch<SessionInfo>('/session');
      setSession({ status: 'ready', ...info });
    } catch {
      setSession({ status: 'unreachable' });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return <SessionContext value={{ session, refresh }}>{children}</SessionContext>;
}

export const useSession = () => useContext(SessionContext);
