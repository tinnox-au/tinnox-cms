import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

/**
 * Asks "Leave without saving?" before `leave` when the page would lose something, and returns
 * whether it did; `leave` then runs only if the person chooses to leave. It answers whether they
 * did leave: false when the attempt failed and the page is still theirs.
 */
export type AskBeforeLeaving = (leave: () => Promise<boolean>) => boolean;

/**
 * What is known about unsaved work on the page showing: the number of editor pages that hold a
 * draft with unsaved changes or a save that has not answered (`DraftLeaveGuard` reports it). The
 * notice of a newer build reads it, to say what a reload would lose, and the session, to say on
 * the sign-in screen that unsaved work went when the session ended. Sign-out asks the page first,
 * through the page's own guard.
 */
export interface UnsavedWork {
  readonly count: number;
  /** Counts one page as unsaved until the returned function is called. */
  readonly hold: () => () => void;
  /** Makes `ask` the question of the page showing until the returned function is called. */
  readonly guard: (ask: AskBeforeLeaving) => () => void;
  /** Has the page showing ask; false when no page has anything to lose. */
  readonly askBeforeLeaving: AskBeforeLeaving;
}

export const UnsavedWorkContext = createContext<UnsavedWork | null>(null);

/** The value `SessionProvider` provides: the count of pages holding unsaved work, and the page's question. */
export function useUnsavedWorkValue(): UnsavedWork {
  const [count, setCount] = useState(0);
  const hold = useCallback(() => {
    setCount((pages) => pages + 1);
    return () => {
      setCount((pages) => pages - 1);
    };
  }, []);
  const asking = useRef<AskBeforeLeaving | null>(null);
  const guard = useCallback((ask: AskBeforeLeaving) => {
    asking.current = ask;
    return () => {
      if (asking.current === ask) asking.current = null;
    };
  }, []);
  const askBeforeLeaving = useCallback<AskBeforeLeaving>(
    (leave) => asking.current?.(leave) ?? false,
    [],
  );
  return useMemo(
    () => ({ count, hold, guard, askBeforeLeaving }),
    [count, hold, guard, askBeforeLeaving],
  );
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

/** Has sign-out ask the page first, with `ask`. Outside the shell nothing signs out through it. */
export function useAskBeforeSignOut(ask: AskBeforeLeaving): void {
  const guard = useContext(UnsavedWorkContext)?.guard;
  useLayoutEffect(() => guard?.(ask), [guard, ask]);
}
