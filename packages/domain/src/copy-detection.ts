import type { Heartbeat } from '@tinnox/contracts';

// Copied players: two pages that send one device credential in turn
// (docs/licence-copied-players-design.md section 6.3). A page draws a random run id when it
// starts; a run that comes back after another run reported is a return, and ten returns within
// ten minutes mean copies are seen.

/** Runs older than this are forgotten, and a count older than this starts again. */
export const RUN_WINDOW_MS = 10 * 60_000;
/** Returns within one window that mean copies are seen. */
export const RUN_RETURNS_THRESHOLD = 10;
/** Runs remembered. */
export const RECENT_RUNS_MAX = 16;
/**
 * Where the run dropped beyond the limit stands, newest first: the ninth newest. The eight newer
 * keep a slow copy beside a player that restarts; the eight older are the ones that return when
 * more copies than the limit report in turn, which dropping the oldest never let them do.
 */
const DROPPED_RUN_INDEX = 8;
/** An episode ends after this long without copies seen. */
export const COPIES_EPISODE_GAP_MS = 24 * 60 * 60_000;

/** What the server remembers about a display's runs (table display_delivery). */
export interface RunState {
  /** The registration the runs belong to: `reporting_registration_id`. */
  readonly registrationId: string | null;
  /** Newest first, no repeats; null is a report without a run ("none"). */
  readonly recentRuns: readonly (string | null)[];
  /** Server time of each run's latest report, the same length as `recentRuns`. */
  readonly recentRunsAt: readonly Date[];
  readonly runReturns: number;
  /** Start of the current window, or null before the first return. */
  readonly runReturnsSince: Date | null;
  /** Start of the current episode. */
  readonly copiesFirstSeenAt: Date | null;
  /** Latest time the threshold was met. */
  readonly copiesLastSeenAt: Date | null;
}

export const EMPTY_RUN_STATE: RunState = Object.freeze({
  registrationId: null,
  recentRuns: Object.freeze([]),
  recentRunsAt: Object.freeze([]),
  runReturns: 0,
  runReturnsSince: null,
  copiesFirstSeenAt: null,
  copiesLastSeenAt: null,
});

export interface RunEvent {
  /** Registration authenticated by the device credential, never taken from the body. */
  readonly registrationId: string;
  /** The report's run (`runOf`), or null for a report without one. */
  readonly run: string | null;
  /** Server clock at receipt. No player time takes part. */
  readonly receivedAt: Date;
}

/**
 * The run a report names, or null: versions 1 and 2 have none. Lower case, as PostgreSQL writes a
 * uuid, so one run is one value whatever case the player sent.
 */
export function runOf(report: Heartbeat): string | null {
  return 'run' in report ? report.run.toLowerCase() : null;
}

/**
 * Applies one report's run to the stored state (section 6.3, steps 1 to 7). The caller runs it
 * only for a report that passed every check that can refuse it, whether the report was accepted
 * or ignored as stale. It never mutates its input.
 */
export function reduceRuns(current: RunState, event: RunEvent): RunState {
  const now = event.receivedAt.getTime();
  const x = event.run;
  // 1. A new registration starts afresh.
  const start = current.registrationId === event.registrationId ? current : EMPTY_RUN_STATE;
  // 2. Forget runs older than the window.
  const runs: (string | null)[] = [];
  const runsAt: Date[] = [];
  start.recentRuns.forEach((r, i) => {
    const at = start.recentRunsAt[i];
    if (at !== undefined && now - at.getTime() <= RUN_WINDOW_MS) {
      runs.push(r);
      runsAt.push(at);
    }
  });
  // 3 and 4. A return: a run other than the previous one, seen within the window.
  const isReturn = runs[0] !== x && runs.includes(x);
  let runReturns = start.runReturns;
  let runReturnsSince = start.runReturnsSince;
  if (isReturn) {
    // Either side of now: a clock set back would leave the window's start in the future, and the
    // count would run on until the clock caught up with it.
    if (runReturnsSince === null || Math.abs(now - runReturnsSince.getTime()) > RUN_WINDOW_MS) {
      runReturns = 1;
      runReturnsSince = event.receivedAt;
    } else {
      runReturns += 1;
    }
  }
  // 5. The run moves to the front; beyond the limit the ninth newest is dropped.
  const at = runs.indexOf(x);
  if (at !== -1) {
    runs.splice(at, 1);
    runsAt.splice(at, 1);
  }
  runs.unshift(x);
  runsAt.unshift(event.receivedAt);
  if (runs.length > RECENT_RUNS_MAX) {
    runs.splice(DROPPED_RUN_INDEX, 1);
    runsAt.splice(DROPPED_RUN_INDEX, 1);
  }
  // 6. Copies seen; a new episode after a day without, either side of now as in step 4: with the
  // clock set back, copies that start would be added to an episode that is over, and not recorded.
  let copiesFirstSeenAt = start.copiesFirstSeenAt;
  let copiesLastSeenAt = start.copiesLastSeenAt;
  if (isReturn && runReturns >= RUN_RETURNS_THRESHOLD) {
    if (
      copiesFirstSeenAt === null ||
      copiesLastSeenAt === null ||
      Math.abs(now - copiesLastSeenAt.getTime()) > COPIES_EPISODE_GAP_MS
    ) {
      copiesFirstSeenAt = event.receivedAt;
    }
    copiesLastSeenAt = event.receivedAt;
  }
  return {
    registrationId: event.registrationId,
    recentRuns: runs,
    recentRunsAt: runsAt,
    runReturns,
    runReturnsSince,
    copiesFirstSeenAt,
    copiesLastSeenAt,
  };
}

/**
 * True when the report that turned `before` into `after` was a return. The start of the window
 * tells one that began a new window at 1 while the old count was 1 too.
 */
export function countedReturn(before: RunState, after: RunState): boolean {
  return (
    after.runReturns > 0 &&
    (after.runReturns !== before.runReturns ||
      after.runReturnsSince?.getTime() !== before.runReturnsSince?.getTime())
  );
}
