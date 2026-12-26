import { useCallback, useEffect, useRef, useState } from 'react';
import { isAbort } from '../api/client.ts';

export interface PollState<T> {
  /** The last answer, or `null` before the first. After a failed read it is still the last one. */
  readonly data: T | null;
  /** The number of the read that produced `data`; 0 before the first answer. */
  readonly dataSeq: number;
  /** `Date.now()` when `data` arrived. */
  readonly loadedAt: number;
  /** The failure of the latest finished read, or `null` when it succeeded. */
  readonly error: unknown;
  /** The number of the read that failed with `error`. */
  readonly errorSeq: number;
}

export interface PollOptions<T> {
  /** How long after a read started the next one is due, while the tab is visible. */
  readonly everyMs: number;
  /** True while the timer must rest (a dialog shows the data); `read()` still reads. */
  readonly resting?: () => boolean;
  /** True when an answer equals the one shown, which then keeps its identity. */
  readonly same?: (shown: T, next: T) => boolean;
}

export interface Poll<T> {
  readonly state: PollState<T>;
  /**
   * Reads now. The latest read wins: one still out is cancelled, and its answer is dropped if it
   * comes anyway. The promise settles when this read is over, whatever its outcome.
   */
  readonly read: () => Promise<void>;
  /** The number of the latest read started, to wait for an answer at least that recent. */
  readonly latest: () => number;
}

const NOTHING_YET = { data: null, dataSeq: 0, loadedAt: 0, error: null, errorSeq: 0 } as const;

/**
 * A read repeated for the life of the component, for data that others read on demand and wait
 * on: the push plan, which the header's count, the pages and the push dialog share. It reads
 * when mounted, again once `everyMs` has passed since the last read started (checked a little
 * more often, so a tick never slips a whole period), when the tab becomes visible after a longer
 * pause, and whenever `read()` is called. A failed read never ends the poll (UTX-03): the next
 * one is due on the same rhythm. While `resting()` is true the timer reads nothing.
 *
 * Everything else reads through useLoad (hooks/useLoad.ts), which decides its rhythm from each
 * answer and lets a save replace the data. This hook is for the one read that needs what useLoad
 * does not do: a read others start and wait on (a promise per read and its number), a timer that
 * rests while a dialog is open, and a read when the tab comes back.
 */
export function usePoll<T>(
  load: (signal: AbortSignal) => Promise<T>,
  { everyMs, resting, same }: PollOptions<T>,
): Poll<T> {
  const [state, setState] = useState<PollState<T>>(NOTHING_YET);
  const seq = useRef(0);
  const inFlight = useRef<AbortController | null>(null);
  const startedAt = useRef(0);
  // Read at the moment of use, so the caller's latest functions apply without a new timer.
  const options = useRef({ resting, same });
  useEffect(() => {
    options.current = { resting, same };
  }, [resting, same]);

  const read = useCallback((): Promise<void> => {
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    seq.current += 1;
    const mine = seq.current;
    startedAt.current = Date.now();
    return load(controller.signal).then(
      (data) => {
        // A newer read started, or the component went away: this answer is not the latest.
        if (seq.current !== mine || controller.signal.aborted) return;
        const keep = options.current.same;
        setState((previous) => ({
          data:
            previous.data !== null && keep !== undefined && keep(previous.data, data)
              ? previous.data
              : data,
          dataSeq: mine,
          loadedAt: Date.now(),
          error: null,
          errorSeq: previous.errorSeq,
        }));
      },
      (error: unknown) => {
        if (seq.current !== mine || controller.signal.aborted || isAbort(error)) return;
        setState((previous) => ({ ...previous, error, errorSeq: mine }));
      },
    );
  }, [load]);

  const latest = useCallback(() => seq.current, []);

  useEffect(() => {
    void read();
    const readIfDue = () => {
      if (document.visibilityState !== 'visible' || options.current.resting?.() === true) return;
      const since = Date.now() - startedAt.current;
      // Below zero the computer's clock was set back: due, or it would wait until it caught up.
      if (since < 0 || since >= everyMs) void read();
    };
    const timer = window.setInterval(readIfDue, everyMs / 6);
    document.addEventListener('visibilitychange', readIfDue);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', readIfDue);
      inFlight.current?.abort();
      inFlight.current = null;
    };
  }, [read, everyMs]);

  return { state, read, latest };
}
