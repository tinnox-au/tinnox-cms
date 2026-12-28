import { describe, expect, it } from 'vitest';
import {
  EMPTY_RUN_STATE,
  countedReturn,
  reduceRuns,
  runOf,
  type RunState,
} from './copy-detection.ts';
import { heartbeat } from './fixtures.test-support.ts';

// The worked numbers of docs/licence-copied-players-design.md section 6.3.

const REG = 'aaaaaaaa-0000-4000-8000-000000000001';
const OTHER_REG = 'aaaaaaaa-0000-4000-8000-000000000002';
const run = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const A = run(1);
const B = run(2);
const T0 = Date.parse('2026-12-20T00:00:00.000Z');
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** Feeds reports `[atMs after T0, run]` in order, from `start`. */
function feed(reports: readonly (readonly [number, string | null])[], start = EMPTY_RUN_STATE) {
  let state: RunState = start;
  const seenAt: number[] = [];
  for (const [at, r] of reports) {
    const before = state.copiesLastSeenAt;
    state = reduceRuns(state, { registrationId: REG, run: r, receivedAt: new Date(T0 + at) });
    if (state.copiesLastSeenAt !== null && state.copiesLastSeenAt !== before) seenAt.push(at);
  }
  return { state, seenAt };
}

/** Two copies at `everyMs` each, the second `offsetMs` after the first, for `untilMs`. */
function twoCopies(everyMs: number, offsetMs: number, untilMs: number, from = 0) {
  const reports: [number, string][] = [];
  for (let t = from; t < from + untilMs; t += everyMs) {
    reports.push([t, A], [t + offsetMs, B]);
  }
  return reports.sort((x, y) => x[0] - y[0]);
}

describe('reduceRuns: copies seen', () => {
  it('two copies at 15 s each reach 10 returns after about 82 s', () => {
    const { state, seenAt } = feed(twoCopies(15 * SECOND, 7.5 * SECOND, 3 * MINUTE));
    // Reports 3 to 12 are the ten returns: the 12th report is sent at 82.5 s.
    expect(seenAt[0]).toBe(82.5 * SECOND);
    // Every return after the tenth meets the threshold again: the 13th report (11th return).
    expect(seenAt[1]).toBe(90 * SECOND);
    expect(state.copiesFirstSeenAt).toEqual(new Date(T0 + 82.5 * SECOND));
  });

  it('a copy backing off to one report a minute is seen within about 5 minutes', () => {
    const reports: [number, string][] = [];
    for (let t = 0; t < 10 * MINUTE; t += 15 * SECOND) reports.push([t, A]);
    for (let t = 30 * SECOND; t < 10 * MINUTE; t += MINUTE) reports.push([t + 1, B]);
    reports.sort((x, y) => x[0] - y[0]);
    const { seenAt } = feed(reports);
    expect(seenAt[0]).toBeGreaterThan(4 * MINUTE);
    expect(seenAt[0]).toBeLessThan(6 * MINUTE);
  });

  it('counts a report without a run as the run "none"', () => {
    const reports: [number, string | null][] = [];
    for (let i = 0; i < 12; i++) reports.push([i * 7.5 * SECOND, i % 2 === 0 ? null : A]);
    const { seenAt } = feed(reports);
    expect(seenAt).toEqual([82.5 * SECOND]);
  });

  /** `copies` copies in a strict turn, one report a second, `rounds` times round. */
  const strictTurn = (copies: number, rounds: number) => {
    const reports: [number, string][] = [];
    for (let i = 0; i < copies * rounds; i++) reports.push([i * SECOND, run(100 + (i % copies))]);
    return feed(reports);
  };

  it('sixteen copies in a strict turn all return', () => {
    expect(strictTurn(16, 3).state.runReturns).toBe(32);
  });

  it.each([17, 32])('%i copies in a strict turn are seen in the second round', (copies) => {
    const { state, seenAt } = strictTurn(copies, 3);
    expect(seenAt[0]).toBeLessThan(copies * 2 * SECOND);
    expect(state.recentRuns).toHaveLength(16);
  });
});

/** The times, from `from` on, at which a report of `reports` counted as a return. */
function returnsAfter(from: number, reports: readonly (readonly [number, string])[]) {
  let state = EMPTY_RUN_STATE;
  const at: number[] = [];
  for (const [t, r] of reports) {
    const next = reduceRuns(state, { registrationId: REG, run: r, receivedAt: new Date(T0 + t) });
    const counted =
      next.runReturns !== state.runReturns || next.runReturnsSince !== state.runReturnsSince;
    if (counted && t >= from) at.push(t);
    state = next;
  }
  return at;
}

describe('reduceRuns: a copy beside a player that keeps restarting', () => {
  /** A player that starts a new run every `everyMs` and reports every 15 s, for `untilMs`. */
  function restarting(everyMs: number, untilMs: number) {
    const reports: [number, string][] = [];
    for (let t = 0; t < untilMs; t += 15 * SECOND)
      reports.push([t, run(1000 + Math.floor(t / everyMs))]);
    return reports;
  }
  /** The restarting player and a copy C that reports every `copyMs`, first at `offsetMs`. */
  function withCopy(everyMs: number, copyMs: number, offsetMs: number, untilMs: number) {
    const reports = restarting(everyMs, untilMs);
    for (let t = offsetMs; t < untilMs; t += copyMs) reports.push([t, A]);
    return reports.sort((x, y) => x[0] - y[0]);
  }

  it('a copy at 15 s beside a player restarting every 30 s still returns at every report after 16 runs', () => {
    const reports = withCopy(30 * SECOND, 15 * SECOND, 7 * SECOND, 30 * MINUTE);
    expect(feed(reports).seenAt[0]).toBeLessThan(2 * MINUTE);
    // Sixteen runs are remembered after eight minutes. The copy returns 80 times in the last 20.
    const late = returnsAfter(10 * MINUTE, reports);
    expect(late.filter((t) => t % (15 * SECOND) === 7 * SECOND)).toHaveLength(80);
  });

  it('a copy at 60 s beside a player restarting every 15 s is seen, wherever it starts', () => {
    for (let offset = 1; offset < 60; offset += 3) {
      const { seenAt } = feed(withCopy(15 * SECOND, MINUTE, offset * SECOND, 30 * MINUTE));
      expect(seenAt[0], `offset ${String(offset)} s`).toBeLessThan(11 * MINUTE);
      // Seen again in a later window, long after 16 runs are remembered (four minutes).
      expect(seenAt.at(-1), `offset ${String(offset)} s`).toBeGreaterThan(20 * MINUTE);
    }
  });

  it('the seventeenth run drops the ninth newest, with its time', () => {
    const { state } = feed(Array.from({ length: 17 }, (_, i) => [i * SECOND, run(i)] as const));
    // Newest first: 16 to 9, then 7 to 0. Run 8 is the ninth newest.
    const kept = [16, 15, 14, 13, 12, 11, 10, 9, 7, 6, 5, 4, 3, 2, 1, 0];
    expect(state.recentRuns).toEqual(kept.map(run));
    expect(state.recentRunsAt).toEqual(kept.map((i) => new Date(T0 + i * SECOND)));
  });

  it('once 16 runs are remembered, a copy returns after seven other runs and not after eight', () => {
    // Ten rounds, each the copies in turn and then `newRuns` new starts.
    const returns = (copies: number, newRuns: number) => {
      const reports: [number, string][] = [];
      for (let i = 0; i < 16; i++) reports.push([i * SECOND, run(500 + i)]);
      const round = copies + newRuns;
      for (let i = 0; i < 10 * round; i++)
        reports.push([(16 + i) * SECOND, run(i % round < copies ? i % round : 1000 + i)]);
      return feed(reports).state.runReturns;
    };
    expect(returns(1, 7)).toBe(9);
    expect(returns(2, 6)).toBe(18);
    // The limit of section 6.3: the other copies count among the eight, as new starts do.
    expect(returns(1, 8)).toBe(0);
    expect(returns(2, 7)).toBe(0);
  });

  it('a player that only restarts is never reported, however often', () => {
    for (const every of [15 * SECOND, 30 * SECOND, MINUTE]) {
      const { state } = feed(restarting(every, 4 * HOUR));
      expect(state).toMatchObject({ runReturns: 0, copiesFirstSeenAt: null });
      expect(state.recentRuns.length).toBeLessThanOrEqual(16);
    }
  });
});

describe('reduceRuns: no copies', () => {
  it('one page gives no return however long it runs', () => {
    const reports: [number, string][] = [];
    for (let t = 0; t < 2 * HOUR; t += 15 * SECOND) reports.push([t, A]);
    expect(feed(reports).state).toMatchObject({ runReturns: 0, copiesFirstSeenAt: null });
  });

  it('a restart gives no return, and four restarts each with a late report give eight', () => {
    expect(
      feed([
        [0, A],
        [15 * SECOND, A],
        [30 * SECOND, B],
        [45 * SECOND, B],
      ]).state.runReturns,
    ).toBe(0);
    // Each restart: the old run's late request lands after the new run's first report (2 returns).
    const reports: [number, string][] = [];
    for (let k = 0; k < 5; k++) {
      const t = k * 2 * MINUTE;
      reports.push([t, run(10 + k)], [t + 15 * SECOND, run(10 + k)]);
      if (k > 0) reports.push([t + 16 * SECOND, run(10 + k - 1)], [t + 30 * SECOND, run(10 + k)]);
    }
    reports.sort((x, y) => x[0] - y[0]);
    const { state, seenAt } = feed(reports);
    expect(state.runReturns).toBe(8);
    expect(seenAt).toEqual([]);
  });

  it('a Linux trial rolled back to a release without the run gives one or two', () => {
    const reports: [number, string | null][] = [
      [0, null],
      [15 * SECOND, null],
      [30 * SECOND, A],
      [45 * SECOND, A],
      [60 * SECOND, null],
      [75 * SECOND, null],
    ];
    expect(feed(reports).state.runReturns).toBe(1);
  });

  it('a crash loop, one start every 30 s, gives new runs only', () => {
    const reports: [number, string][] = [];
    for (let k = 0; k < 40; k++)
      reports.push([k * 30 * SECOND, run(200 + k)], [k * 30 * SECOND + 15 * SECOND, run(200 + k)]);
    expect(feed(reports).state).toMatchObject({ runReturns: 0, copiesFirstSeenAt: null });
  });
});

describe('reduceRuns: windows and episodes', () => {
  it('forgets runs older than 10 minutes', () => {
    const { state } = feed([
      [0, A],
      [5 * MINUTE, B],
      [10 * MINUTE + 1, A],
    ]);
    expect(state.runReturns).toBe(0);
    expect(state.recentRuns).toEqual([A, B]);
    expect(state.recentRunsAt).toEqual([new Date(T0 + 10 * MINUTE + 1), new Date(T0 + 5 * MINUTE)]);
  });

  it('keeps each run with its own time when runs return out of order', () => {
    const { state } = feed([
      [0, A],
      [SECOND, B],
      [2 * SECOND, null],
      [3 * SECOND, B],
    ]);
    expect(state.recentRuns).toEqual([B, null, A]);
    expect(state.recentRunsAt).toEqual([3, 2, 0].map((t) => new Date(T0 + t * SECOND)));
  });

  it('forgets the old runs before it counts to 16, those past the ninth too', () => {
    // Runs 0 to 15 a second apart; the next report comes when 0 to 3 are over 10 minutes old.
    const reports = Array.from({ length: 16 }, (_, i) => [i * SECOND, run(i)] as const);
    const at = 10 * MINUTE + 3 * SECOND + 1;
    const { state } = feed([...reports, [at, run(16)]]);
    const kept = [15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4];
    expect(state.recentRuns).toEqual([run(16), ...kept.map(run)]);
    expect(state.recentRunsAt).toEqual(
      [at, ...kept.map((i) => i * SECOND)].map((t) => new Date(T0 + t)),
    );
  });

  it('a clock that steps back forgets nothing, and "none" is dropped only as the ninth newest', () => {
    // "None" first, then runs 1 to 15, then run 16 after the clock went back an hour.
    const reports = Array.from({ length: 16 }, (_, i) => [i * SECOND, i ? run(i) : null] as const);
    const { state } = feed([...reports, [-HOUR, run(16)]]);
    const kept = [16, 15, 14, 13, 12, 11, 10, 9, 7, 6, 5, 4, 3, 2, 1];
    expect(state.recentRuns).toEqual([...kept.map(run), null]);
  });

  it('restarts the count when its window is more than 10 minutes old', () => {
    // Nine returns from 15 s to 75 s, then quiet. At 620 s both runs are still remembered (less
    // than 10 minutes old) but the window that began at 15 s is not: the next return restarts it.
    const first = twoCopies(15 * SECOND, 7.5 * SECOND, 82.5 * SECOND).slice(0, 11);
    const late = twoCopies(15 * SECOND, 7.5 * SECOND, 30 * SECOND, 620 * SECOND);
    const { state, seenAt } = feed([...first, ...late]);
    expect(seenAt).toEqual([]);
    expect(state.runReturns).toBe(3);
    expect(state.runReturnsSince).toEqual(new Date(T0 + 627.5 * SECOND));
  });

  it('restarts the count when the clock was set back past its window, not for reports a moment out of order', () => {
    // Six returns, then the clock goes back two hours: without a restart the window would stay
    // open until the clock caught up, and returns hours apart would add up to an episode.
    const { state } = feed(twoCopies(15 * SECOND, 7.5 * SECOND, 52 * SECOND));
    expect(state.runReturns).toBe(6);
    const back = feed([[-2 * HOUR, state.recentRuns[1] ?? null]], state).state;
    expect(back.runReturns).toBe(1);
    expect(back.runReturnsSince).toEqual(new Date(T0 - 2 * HOUR));

    const began = (state.runReturnsSince?.getTime() ?? 0) - T0;
    const early = feed([[began - SECOND, state.recentRuns[1] ?? null]], state).state;
    expect(early.runReturns).toBe(7);
    expect(early.runReturnsSince).toEqual(state.runReturnsSince);
  });

  it('keeps one episode while copies are seen within 24 hours, and starts another after', () => {
    const day1 = feed(twoCopies(15 * SECOND, 7.5 * SECOND, 2 * MINUTE)).state;
    const first = day1.copiesFirstSeenAt;
    expect(first).toEqual(new Date(T0 + 82.5 * SECOND));

    const later = feed(twoCopies(15 * SECOND, 7.5 * SECOND, 2 * MINUTE, 23 * HOUR), day1).state;
    expect(later.copiesFirstSeenAt).toEqual(first);
    expect(later.copiesLastSeenAt?.getTime()).toBeGreaterThan(T0 + 23 * HOUR);

    const lastSeen = later.copiesLastSeenAt?.getTime() ?? 0;
    const next = feed(
      twoCopies(15 * SECOND, 7.5 * SECOND, 2 * MINUTE, lastSeen - T0 + 24 * HOUR + 1),
      later,
    ).state;
    expect(next.copiesFirstSeenAt?.getTime()).toBe(lastSeen + 24 * HOUR + 1 + 82.5 * SECOND);
  });

  it('remembers a run exactly 10 minutes old, and counts a return exactly 10 minutes into the window', () => {
    expect(
      feed([
        [0, A],
        [5 * MINUTE, B],
        [10 * MINUTE, A],
      ]).state.runReturns,
    ).toBe(1);
    const { state } = feed([
      [0, A],
      [SECOND, B],
      [2 * SECOND, A], // return 1: the window starts
      [5 * MINUTE, B],
      [9 * MINUTE, A],
      [10 * MINUTE + 2 * SECOND, B], // exactly 10 minutes after the window started
    ]);
    expect(state.runReturns).toBe(4);
    expect(state.runReturnsSince).toEqual(new Date(T0 + 2 * SECOND));
  });

  /** Twelve reports of two copies from `from`: copies are seen at the last, `from` + 82.5 s. */
  const burst = (from: number) => twoCopies(15 * SECOND, 7.5 * SECOND, 90 * SECOND, from);

  it('measures the 24 hours from when copies were last seen, not first', () => {
    const seen = [0, 13 * HOUR, 26 * HOUR].flatMap(burst);
    const { state, seenAt } = feed(seen);
    expect(seenAt).toEqual([0, 13 * HOUR, 26 * HOUR].map((t) => t + 82.5 * SECOND));
    expect(state.copiesFirstSeenAt).toEqual(new Date(T0 + 82.5 * SECOND));
  });

  it('keeps the episode exactly 24 hours after copies were last seen, and starts one a millisecond later', () => {
    const first = 82.5 * SECOND;
    const same = feed([...burst(0), ...burst(24 * HOUR)]).state;
    expect(same.copiesFirstSeenAt).toEqual(new Date(T0 + first));
    expect(same.copiesLastSeenAt).toEqual(new Date(T0 + first + 24 * HOUR));
    const next = feed([...burst(0), ...burst(24 * HOUR + 1)]).state;
    expect(next.copiesFirstSeenAt).toEqual(new Date(T0 + first + 24 * HOUR + 1));
  });

  it('[B26.9] starts an episode when the clock was set back by more than 24 hours, and not by exactly 24', () => {
    // The time copies were last seen is then in the future: without this rule, copies that start
    // before the clock has passed it by a day would be added to the old episode, unrecorded.
    const old = feed(burst(0)).state;
    const lastSeen = 82.5 * SECOND;
    expect(old.copiesLastSeenAt).toEqual(new Date(T0 + lastSeen));
    // Both runs are still remembered, so each of ten reports returns: copies are seen at the last.
    const tenEnding = (at: number) => burst(at - 67.5 * SECOND).slice(0, 10);
    const same = feed(tenEnding(lastSeen - 24 * HOUR), old).state;
    expect(same.copiesFirstSeenAt).toEqual(old.copiesFirstSeenAt);
    expect(same.copiesLastSeenAt).toEqual(new Date(T0 + lastSeen - 24 * HOUR));
    const next = feed(tenEnding(lastSeen - 24 * HOUR - 1), old).state;
    expect(next.copiesFirstSeenAt).toEqual(new Date(T0 + lastSeen - 24 * HOUR - 1));
    expect(next.copiesLastSeenAt).toEqual(next.copiesFirstSeenAt);
  });

  it('a report of another registration starts afresh', () => {
    const seen = feed(twoCopies(15 * SECOND, 7.5 * SECOND, 2 * MINUTE)).state;
    expect(seen.copiesFirstSeenAt).not.toBeNull();
    const at = new Date(T0 + 3 * MINUTE);
    expect(reduceRuns(seen, { registrationId: OTHER_REG, run: A, receivedAt: at })).toEqual({
      registrationId: OTHER_REG,
      recentRuns: [A],
      recentRunsAt: [at],
      runReturns: 0,
      runReturnsSince: null,
      copiesFirstSeenAt: null,
      copiesLastSeenAt: null,
    });
  });

  it('never changes the state it is given', () => {
    const seen = feed(twoCopies(15 * SECOND, 7.5 * SECOND, 2 * MINUTE)).state;
    const copy = structuredClone(seen);
    reduceRuns(seen, { registrationId: REG, run: A, receivedAt: new Date(T0 + 3 * MINUTE) });
    reduceRuns(seen, { registrationId: OTHER_REG, run: B, receivedAt: new Date(T0 + 3 * MINUTE) });
    expect(seen).toEqual(copy);
  });
});

describe('countedReturn', () => {
  const step = (state: RunState, at: number, r: string, registrationId = REG) =>
    reduceRuns(state, { registrationId, run: r, receivedAt: new Date(T0 + at) });

  it('is true for each report that returns, and for no other', () => {
    const first = step(EMPTY_RUN_STATE, 0, A);
    const second = step(first, SECOND, B);
    const back = step(second, 2 * SECOND, A);
    const same = step(back, 3 * SECOND, A);
    expect(countedReturn(EMPTY_RUN_STATE, first)).toBe(false);
    expect(countedReturn(first, second)).toBe(false);
    expect(countedReturn(second, back)).toBe(true);
    expect(countedReturn(back, same)).toBe(false);
  });

  it('is true for a return that starts a new window, though the count is 1 as before', () => {
    // One return at 2 s; two new runs; then one of those returns, more than 10 minutes after it.
    const { state } = feed([
      [0, A],
      [SECOND, B],
      [2 * SECOND, A],
      [5 * MINUTE, run(3)],
      [6 * MINUTE, run(4)],
    ]);
    const again = step(state, 10 * MINUTE + 3 * SECOND, run(3));
    expect([state.runReturns, again.runReturns]).toEqual([1, 1]);
    expect(countedReturn(state, again)).toBe(true);
  });

  it('is false for a new registration, whatever the old one had counted', () => {
    const { state } = feed(twoCopies(15 * SECOND, 7.5 * SECOND, MINUTE));
    expect(state.runReturns).toBeGreaterThan(0);
    expect(countedReturn(state, step(state, 2 * MINUTE, A, OTHER_REG))).toBe(false);
  });
});

describe('runOf', () => {
  it('reads the run of versions 3 and 4 in lower case, and none from versions 1 and 2', () => {
    const v1 = heartbeat();
    expect(runOf(v1)).toBeNull();
    expect(runOf({ ...v1, schemaVersion: 2, emergency: null })).toBeNull();
    const upper = 'ABCDEF01-0000-4000-8000-00000000000A';
    const v3 = { ...v1, schemaVersion: 3, emergency: null, run: upper } as const;
    expect(runOf(v3)).toBe(upper.toLowerCase());
    expect(runOf({ ...v3, schemaVersion: 4, sound: 'on' })).toBe(upper.toLowerCase());
  });
});
