import { useCallback, useEffect, useState, type DependencyList } from 'react';

export type AsyncState<T> =
  | { status: 'loading'; data: undefined; error: undefined }
  | { status: 'error'; data: undefined; error: Error }
  | { status: 'ready'; data: T; error: undefined };

export type AsyncResult<T> = AsyncState<T> & { reload: () => void };

const LOADING = { status: 'loading', data: undefined, error: undefined } as const;

/**
 * Runs an async loader and tracks loading, error and ready states.
 * A reload keeps showing the current data until the new data arrives.
 */
export function useAsync<T>(loader: () => Promise<T>, deps: DependencyList): AsyncResult<T> {
  const [state, setState] = useState<AsyncState<T>>(LOADING);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    loader().then(
      (data) => {
        if (!cancelled) setState({ status: 'ready', data, error: undefined });
      },
      (error: unknown) => {
        if (cancelled) return;
        const asError = error instanceof Error ? error : new Error('Something went wrong.');
        setState({ status: 'error', data: undefined, error: asError });
      },
    );
    return () => {
      cancelled = true;
    };
    // The caller lists what the loader depends on, as with useEffect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, version]);

  const reload = useCallback(() => setVersion((current) => current + 1), []);

  return { ...state, reload };
}
