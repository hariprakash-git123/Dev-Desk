import type { ApiErrorBody, SessionInfo } from '@devdesk/shared';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

/** A failed API call. `fields` carries the server's message for each invalid form field. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Called when the API says the session is no longer valid. Set by SessionProvider. */
let onSessionEnded: (() => void) | null = null;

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
    const error = (body as ApiErrorBody | null)?.error;
    // The session expired or was ended elsewhere: show the sign-in prompt.
    if (response.status === 401 && path !== '/session') onSessionEnded?.();
    throw new ApiError(
      error?.message ?? `The server answered with an error (${response.status}).`,
      response.status,
      error?.code ?? 'unknown',
      error?.fields,
    );
  }
  return body as T;
}

/** The text to show for any thrown value. */
export function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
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
    onSessionEnded = () => void refresh();
    return () => {
      onSessionEnded = null;
    };
  }, [refresh]);

  return <SessionContext value={{ session, refresh }}>{children}</SessionContext>;
}

export const useSession = () => useContext(SessionContext);
