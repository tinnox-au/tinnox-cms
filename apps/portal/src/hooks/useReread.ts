import { useCallback, useEffect, useRef } from 'react';

/**
 * Reads an object again on demand and hands the answer to `apply`: the `reread` of a
 * useDraftSave form whose page keeps the object in its own state (an editor mounted with the
 * `initial` it was opened with), after a save whose answer was lost (SCR-11) and once a page that
 * opened read-only may be changed. A read started again replaces the one before; an answer after
 * the page has gone, and a failed read, change nothing (the notice of the save has already said to
 * check, and after `reloadCurrent` it stays until a read answers). Give a `read` and an `apply`
 * declared once (module level, a state setter, or useCallback).
 * A failed read shows nothing (FE-6 of the review of 2026-11-30): residual RES-59 in
 * docs/security/controls.json.
 */
export function useReread<T>(
  read: (signal: AbortSignal) => Promise<T>,
  apply: (value: T) => void,
): () => void {
  const current = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      current.current?.abort();
    },
    [],
  );
  return useCallback(() => {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    read(controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) apply(value);
      },
      () => undefined,
    );
  }, [read, apply]);
}

/**
 * The later of two versions of one object, by `updatedAt`: a re-read that answers after a later
 * save does not put the older version back.
 */
export function laterOf<T extends { readonly updatedAt: string }>(held: T, fresh: T): T {
  return Date.parse(fresh.updatedAt) >= Date.parse(held.updatedAt) ? fresh : held;
}
