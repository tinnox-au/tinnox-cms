// The updater's clock (docs/linux-player-update-design.md, sections 5.2 and 5.3): monotonic
// milliseconds, a sleep that a signal can end, and a timer. The downloads, the pointer and the
// schedule all run on one clock, given by whoever wires them (updater.ts): the pointer's answer is
// stamped with the time it arrived, and the schedule later subtracts that stamp from its own
// time, which only works when both are the same clock. Tests give a virtual one and move the
// time instead of waiting minutes.
import { performance } from 'node:perf_hooks';

/** The monotonic clock and timers the updater runs on. */
export interface UpdateClock {
  /** Monotonic milliseconds. */
  now(): number;
  /** Resolves after `ms`; rejects with SleepAborted when `signal` aborts first. */
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
  /** Calls `fire` once after `ms`; the function returned cancels it. */
  timer(ms: number, fire: () => void): () => void;
}

/** A sleep ended by its signal. Not a failure of anything: the caller was stopped. */
export class SleepAborted extends Error {
  constructor() {
    super('the sleep was stopped');
    this.name = 'SleepAborted';
  }
}

/** The process's clock. Its timers do not keep the process alive. */
export const systemClock: UpdateClock = {
  now: () => performance.now(),
  sleep: (ms, signal) =>
    new Promise<void>((resolve, reject) => {
      if (signal?.aborted === true) {
        reject(new SleepAborted());
        return;
      }
      const onAbort = () => {
        clearTimeout(timer);
        reject(new SleepAborted());
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      timer.unref();
      signal?.addEventListener('abort', onAbort, { once: true });
    }),
  timer: (ms, fire) => {
    const timer = setTimeout(fire, ms);
    timer.unref();
    return () => clearTimeout(timer);
  },
};
