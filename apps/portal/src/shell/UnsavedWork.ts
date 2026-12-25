import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

/**
 * What is known about unsaved work on the page showing: the number of editor pages that hold a
 * draft with unsaved changes or a save that has not answered (`DraftLeaveGuard` reports it). The
 * notice of a newer build reads it, to say what a reload would lose, and the session, to say on
 * the sign-in screen that unsaved work went when the session ended.
 */
export interface UnsavedWork {
  readonly count: number;
  /** Counts one page as unsaved until the returned function is called. */
  readonly hold: () => () => void;
}

export const UnsavedWorkContext = createContext<UnsavedWork | null>(null);

/** The value `SessionProvider` provides: the count of pages holding unsaved work, and how a page joins it. */
export function useUnsavedWorkValue(): UnsavedWork {
  const [count, setCount] = useState(0);
  const hold = useCallback(() => {
    setCount((pages) => pages + 1);
    return () => {
      setCount((pages) => pages - 1);
    };
  }, []);
  return useMemo(() => ({ count, hold }), [count, hold]);
}

/** True while a page holds unsaved work; false outside a session. */
export function useHasUnsavedWork(): boolean {
  return (useContext(UnsavedWorkContext)?.count ?? 0) > 0;
}

/**
 * Reports that this page holds unsaved work while `blocks` is true. Outside a session (a test
 * that renders the guard alone) it reports nowhere.
 */
export function useReportUnsavedWork(blocks: boolean): void {
  const work = useContext(UnsavedWorkContext);
  useEffect(() => {
    if (!blocks || work === null) return;
    return work.hold();
  }, [blocks, work]);
}
