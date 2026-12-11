// The shorter wait after a release's first cut-off or stopped trial (board card CMS-83;
// docs/linux-player-update-design.md, section 13.4; schedule.ts). Written from the design's two
// tables and its "Codes" and "Tests" lists, not from the code:
//   - `decideSwitch`, one case for each row of the two tables, and an oracle of the first table
//     over every result, count and name a selection can hold;
//   - `UpdateSchedule`: when the request comes, and the `waitMs` of the `update_switch_held` line;
//   - a model device, in which the launcher's real `decide` (selection.ts, frozen) and
//     `decideSwitch` take turns: the bound the cap gives ("What the cap bounds").
//
// The model. One device with a launcher, the release that runs and five releases the pointer can
// name, two of them under one sequence. Its launcher is `decide` with the writes of
// src/launcher/launcher.ts (`apply`): the marks before the selection, a write that failed owed to
// the next event, no trial without its selection. Its supervisor is `decideSwitch` at any moment
// the model picks, on the selection as the disk holds it. Time moves forward only, `attempt.json`
// is never removed and no count is dropped from the list (seven releases, under COUNTS_MAX), as
// the design's "Tests" says. The supervisor reads the current file of the selection, the
// generation before it, or neither, at any check: also the generation before while the launcher
// owes a write. That last read is the one the first form of the rule got wrong (the example
// before the property, "a trial's end that is owed"): the short wait is for the current file only.
// The model's launcher always starts from the current file. One that starts from the generation
// before it, because the current file could not be read at its start, is the known limit of
// "What the cap bounds": an example test of its own ("known limit"), and no step of the property.
//
// D11: every run draws a fresh seed, and a failure prints the seed and the shrunk
// counterexample. A counterexample is committed as a plain example test with its fix, never as a
// seed or path.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureLog } from '../state.test-support.ts';
import type { UpdateClock } from './clock.ts';
import { readSelection, SELECTION_FILE, writeSelection } from './selection-files.ts';
import {
  COUNTS_MAX,
  EMPTY_MARKS,
  EMPTY_SELECTION,
  FACTORY,
  LIMITS,
  releaseId,
  sameKey,
  type Action,
  type Child,
  type Decision,
  type LauncherEvent,
  type Marks,
  type ReleaseFacts,
  type ReleaseKey,
  type ResultCode,
  type Selection,
} from './selection.ts';
import {
  BASELINE,
  DEVICE_ENDS,
  ended,
  exited,
  key,
  ok,
  R11,
  R12,
  R13,
  R14,
  requestOf,
  run,
  selection as confirmedSelection,
  verdictOf,
  world,
  type World,
} from './selection.test-support.ts';
import {
  ATTEMPT_FILE,
  ATTEMPT_SPACING_MS,
  decideSwitch,
  DEFAULT_WINDOW,
  parseWindow,
  readLastAttempt,
  RETRY_SPACING_MS,
  UpdateSchedule,
  WINDOW_FILE,
  writeLastAttempt,
  type LastAttempt,
  type ScheduleFacts,
  type SelectionSeen,
  type SelectionSource,
  type SwitchInput,
  type UpdateWindow,
  type WindowRead,
  type ZoneRead,
} from './schedule.ts';
import { windowArb } from './schedule.test-support.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** The two waits as the design gives them, in its own numbers (13.4, "Codes"). */
const SHORT = 1_800_000;
const LONG = 72_000_000;
const SYDNEY = 'Australia/Sydney';
const utc = (text: string): number => Date.parse(`${text}Z`);

/** A second manifest under release 13's sequence. */
const R13B = key(13, 'r13-another-manifest');

const RESULTS: readonly ResultCode[] = [
  'confirmed',
  'failed',
  'cut_off',
  'stopped',
  'inconclusive',
  'environment',
  'demoted',
  'rejected',
];
const CUT: readonly ResultCode[] = ['cut_off', 'stopped'];
const NOT_CUT = RESULTS.filter((result) => !CUT.includes(result));

const counts = (release: ReleaseKey, deferrals: number, stops = 0) => ({
  release,
  deferrals,
  stops,
  demotions: 0,
  deviceDemotions: 0,
});

/**
 * The selection of a device on release 12 whose last result is `result` for `release`, with
 * `deferrals` counted for it: what the launcher writes when that release's trial ends so.
 */
const after = (
  result: ResultCode,
  deferrals: number,
  fields: Partial<Selection> = {},
  release: ReleaseKey = R13,
): Selection =>
  confirmedSelection({
    last: { result, sequence: release.sequence, reason: null },
    counts: [counts(release, deferrals, result === 'stopped' ? deferrals : 0)],
    ...fields,
  });

const trialOf = (release: ReleaseKey): Selection['trial'] => ({
  release,
  from: R12,
  minSequence: release.sequence,
  rules: 'all',
  baseline: BASELINE,
});

const window = (start: string, end: string): UpdateWindow => {
  const parsed = parseWindow(Buffer.from(JSON.stringify({ version: 1, start, end })));
  if (parsed === null) throw new Error('not a window');
  return parsed;
};

describe('the two waits', () => {
  it('are 30 minutes and 20 hours', () => {
    expect(RETRY_SPACING_MS).toBe(30 * MINUTE);
    expect(RETRY_SPACING_MS).toBe(SHORT);
    expect(ATTEMPT_SPACING_MS).toBe(20 * HOUR);
    expect(ATTEMPT_SPACING_MS).toBe(LONG);
  });

  it('the short wait is well above the demotion window of the launcher', () => {
    // 13.4, "A request that leaves no result": a supervisor that asks again has run for the
    // short wait less a restart, so its end clears the count of ends.
    expect(RETRY_SPACING_MS).toBeGreaterThanOrEqual(2 * LIMITS.demoteWindowMs);
  });
});

describe('decideSwitch: the wait since the last attempt (13.4, the first table)', () => {
  // 02:30 AEST on 11 June 2026: inside the window, before the hold around 03:30, with no change
  // of offset near.
  const NOW = utc('2026-06-10T16:30:00');
  const RECEIVED = 5_000;
  const ZONE: ZoneRead = { kind: 'zone', zone: SYDNEY };
  const WINDOW: WindowRead = { kind: 'window', window: DEFAULT_WINDOW, source: 'default' };
  /** The API's time now is `now`. */
  const pointerAt = (now: number): Pick<SwitchInput, 'pointer' | 'elapsed'> => ({
    pointer: { dateMs: now - MINUTE, receivedAt: RECEIVED },
    elapsed: RECEIVED + MINUTE,
  });
  const BASE: SwitchInput = {
    zone: ZONE,
    window: WINDOW,
    waiting: R13,
    selection: after('cut_off', 1),
    selectionSource: 'file',
    ...pointerAt(NOW),
    lastAttempt: { kind: 'none' },
  };
  const decide = (changes: Partial<SwitchInput>) => decideSwitch({ ...BASE, ...changes });
  /** The decision `ms` after the last attempt. */
  const sinceAttempt = (ms: number, changes: Partial<SwitchInput>) =>
    decide({ ...changes, lastAttempt: { kind: 'at', at: NOW - ms } });

  /** Holds one millisecond before `wait`, with that wait in the hold, and switches at it. */
  function expectWait(wait: number, changes: Partial<SwitchInput>): void {
    const waiting = 'waiting' in changes ? changes.waiting : R13;
    expect(sinceAttempt(wait - 1, changes)).toEqual({
      kind: 'hold',
      reason: 'spacing',
      waitMs: wait,
    });
    expect(sinceAttempt(wait, changes)).toEqual({
      kind: 'switch',
      release: waiting,
      at: NOW,
      waitMs: wait,
    });
    expect(sinceAttempt(0, changes)).toEqual({ kind: 'hold', reason: 'spacing', waitMs: wait });
    if (wait === LONG) {
      // What the short wait would have let through.
      for (const ms of [SHORT, 31 * MINUTE, 19 * HOUR]) {
        expect(sinceAttempt(ms, changes)).toEqual({
          kind: 'hold',
          reason: 'spacing',
          waitMs: LONG,
        });
      }
    } else {
      expect(sinceAttempt(31 * MINUTE, changes).kind).toBe('switch');
      expect(sinceAttempt(LONG, changes)).toEqual({
        kind: 'switch',
        release: waiting,
        at: NOW,
        waitMs: SHORT,
      });
    }
  }

  describe('the bold row: cut off or stopped, the waiting release own count exactly 1', () => {
    it.each(CUT)(
      '%s with one deferral: holds one millisecond before 30 minutes, switches at 30',
      (result) => {
        expectWait(SHORT, { selection: after(result, 1) });
      },
    );

    it('the count is found by sequence and manifest hash, among other releases', () => {
      const selection = after('stopped', 1, {
        counts: [counts(R14, 0, 3), counts(R13B, 0, 2), counts(R13, 1, 1), counts(R12, 0)],
      });
      expectWait(SHORT, { selection });
    });

    it('whatever else the selection holds: ends counted, a demoted release, a damaged current', () => {
      const selection = after('cut_off', 1, {
        ends: { release: releaseId(R12), count: 2, faults: 1 },
        demoted: R11,
        previous: null,
        currentDamaged: true,
      });
      expectWait(SHORT, { selection });
    });
  });

  describe('every other row: 20 hours', () => {
    it.each(
      CUT.flatMap((result) =>
        [2, 3, 4, 5, 6, 7, 8, 9].map((n): [ResultCode, number] => [result, n]),
      ),
    )('%s with %i deferrals', (result, deferrals) => {
      expectWait(LONG, { selection: after(result, deferrals) });
    });

    it.each(CUT)('%s with no count: the list is empty, or does not hold the release', (result) => {
      expectWait(LONG, { selection: after(result, 0, { counts: [] }) });
      expectWait(LONG, { selection: after(result, 0, { counts: [counts(R14, 1)] }) });
    });

    it.each(CUT)('%s with a count of 0 beside a stop or a demotion', (result) => {
      expectWait(LONG, { selection: after(result, 0, { counts: [counts(R13, 0, 1)] }) });
      expectWait(LONG, {
        selection: after(result, 0, { counts: [{ ...counts(R13, 0), demotions: 1 }] }),
      });
    });

    it.each(NOT_CUT)('a last result of %s with one deferral', (result) => {
      expectWait(LONG, { selection: after(result, 1) });
    });

    it('no last result, with one deferral', () => {
      expectWait(LONG, { selection: after('cut_off', 1, { last: null }) });
    });

    it('a cut the list of counts has no room for is not counted: 20 hours', () => {
      // The list holds COUNTS_MAX releases and keeps the highest sequences (selection.ts,
      // setCounts). Sixteen releases above 13 were each stopped in a trial and not confirmed
      // since. Release 13's trial is cut, and the launcher's real `decide` records it at its
      // start: the last result is 13's cut, and its deferral is one entry too many.
      const others = Array.from({ length: COUNTS_MAX }, (_, i) => counts(key(20 + i), 0, 1));
      const { decision } = run(world([R11, ok(R11)], [R12, ok(R12)], [R13, ok(R13)]), {
        selection: confirmedSelection({ trial: trialOf(R13), counts: others }),
        marks: EMPTY_MARKS,
        event: { kind: 'start' },
      });
      const cut = decision.selection;
      expect(cut).toMatchObject({ trial: null, last: { result: 'cut_off', sequence: 13 } });
      expect(decision.events.map((e) => e.code)).toContain('release_deferred');
      expect(cut.counts).toHaveLength(COUNTS_MAX);
      expect(cut.counts.some((c) => sameKey(c.release, R13))).toBe(false);
      expectWait(LONG, { selection: cut });
      // With room for it, the same cut is the bold row.
      const room = run(world([R11, ok(R11)], [R12, ok(R12)], [R13, ok(R13)]), {
        selection: confirmedSelection({ trial: trialOf(R13), counts: others.slice(1) }),
        marks: EMPTY_MARKS,
        event: { kind: 'start' },
      });
      expectWait(SHORT, { selection: room.decision.selection });
      // No entry is added between a trial's start and its end, so a second cut of 13 finds its
      // entry on the full list: a count of 2.
      const second = run(world([R11, ok(R11)], [R12, ok(R12)], [R13, ok(R13)]), {
        selection: { ...room.decision.selection, trial: trialOf(R13) },
        marks: EMPTY_MARKS,
        event: { kind: 'start' },
      });
      expect(second.decision.selection.counts).toHaveLength(COUNTS_MAX);
      expect(oracleDeferrals(second.decision.selection, R13)).toBe(2);
      expectWait(LONG, { selection: second.decision.selection });
    });

    it.each(CUT)('%s of another sequence than the waiting release', (result) => {
      // Release 14 was cut; release 13, which waits, has a count of 1 all the same.
      expectWait(LONG, {
        selection: after(result, 1, { last: { result, sequence: 14, reason: null } }),
      });
      // The other way round: release 13 was cut and counted, and release 14 waits.
      expectWait(LONG, { selection: after(result, 1), waiting: R14 });
      expectWait(LONG, {
        selection: after(result, 1, { counts: [counts(R13, 1), counts(R14, 1)] }),
        waiting: R14,
      });
    });

    it.each(CUT)(
      '%s of the same sequence, the deferral held by another manifest under it',
      (result) => {
        expectWait(LONG, { selection: after(result, 1, {}, R13B) });
        expectWait(LONG, {
          selection: after(result, 1, { counts: [counts(R13B, 1), counts(R13, 2)] }),
        });
        expectWait(LONG, {
          selection: after(result, 1, { counts: [counts(R13B, 1), counts(R13, 0, 1)] }),
        });
        // And for the other manifest, when that one waits.
        expectWait(LONG, { selection: after(result, 1), waiting: R13B });
      },
    );

    it('a selection that could not be read', () => {
      expectWait(LONG, { selection: null, selectionSource: 'lost' });
      expectWait(LONG, { selection: null });
    });

    it.each(CUT)(
      '%s with one deferral, read from the generation before the current file',
      (result) => {
        // The current file could not be read. The generation before it may be the one from
        // before a trial whose end the launcher still owes the disk.
        expectWait(SHORT, { selection: after(result, 1), selectionSource: 'file' });
        expectWait(LONG, { selection: after(result, 1), selectionSource: 'previous' });
        // A source that does not go with a selection gives nothing either.
        expectWait(LONG, { selection: after(result, 1), selectionSource: 'lost' });
      },
    );

    it('the generation before the current file still serves the resting rule', () => {
      for (const ms of [0, SHORT, LONG, 3 * DAY]) {
        expect(
          sinceAttempt(ms, { selection: after('cut_off', 10), selectionSource: 'previous' }),
        ).toEqual({ kind: 'hold', reason: 'resting' });
      }
      // And a count under ten from it does not rest: 20 hours, then a switch.
      expectWait(LONG, { selection: after('inconclusive', 9), selectionSource: 'previous' });
    });

    it.each(CUT)('%s with one deferral in a selection that names a trial', (result) => {
      expectWait(LONG, { selection: after(result, 1, { trial: trialOf(R13) }) });
      expectWait(LONG, { selection: after(result, 1, { trial: trialOf(R14) }) });
      expectWait(LONG, { selection: after(result, 1, { trial: trialOf(R13B) }) });
    });

    it.each(CUT)(
      '%s with one deferral in a selection that names a release waiting on a verdict',
      (result) => {
        // The launcher as frozen names one only beside `failed`; the check does not rest on that.
        const pending = { release: R13, reason: 'no_verdict' };
        expectWait(LONG, { selection: after(result, 1, { pending }) });
        expectWait(LONG, {
          selection: after(result, 1, { pending: { release: R14, reason: 'exited' } }),
        });
        expectWait(LONG, { selection: after('failed', 1, { pending }) });
      },
    );
  });

  it('the oracle of the first table, over every result, count, name, holder and source', () => {
    // Short exactly when: read from the current file, no trial, no pending, cut_off or stopped,
    // the waiting release's sequence, and its own count 1. Nothing else in the table is short.
    let short = 0;
    let long = 0;
    for (const result of [null, ...RESULTS]) {
      for (const sequence of [R13.sequence, R14.sequence]) {
        for (const deferrals of [null, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9]) {
          for (const holder of [R13, R13B, R14]) {
            for (const named of ['nothing', 'trial', 'pending'] as const) {
              for (const selectionSource of ['file', 'previous'] as const) {
                const selection = confirmedSelection({
                  last: result === null ? null : { result, sequence, reason: null },
                  counts: deferrals === null ? [] : [counts(holder, deferrals)],
                  trial: named === 'trial' ? trialOf(R13) : null,
                  pending: named === 'pending' ? { release: R13, reason: 'hung' } : null,
                });
                const isShort =
                  selectionSource === 'file' &&
                  (result === 'cut_off' || result === 'stopped') &&
                  sequence === R13.sequence &&
                  deferrals === 1 &&
                  holder === R13 &&
                  named === 'nothing';
                const wait = isShort ? SHORT : LONG;
                if (isShort) short += 1;
                else long += 1;
                const facts = JSON.stringify({
                  result,
                  sequence,
                  deferrals,
                  holder: releaseId(holder),
                  named,
                  selectionSource,
                });
                expect(sinceAttempt(wait - 1, { selection, selectionSource }), facts).toEqual({
                  kind: 'hold',
                  reason: 'spacing',
                  waitMs: wait,
                });
                expect(sinceAttempt(wait, { selection, selectionSource }), facts).toEqual({
                  kind: 'switch',
                  release: R13,
                  at: NOW,
                  waitMs: wait,
                });
              }
            }
          }
        }
      }
    }
    expect(short).toBe(2);
    expect(long).toBe(9 * 2 * 11 * 3 * 3 * 2 - 2);
  });

  describe('what is decided before the spacing still is, with the bold row and 31 minutes passed', () => {
    const BOLD: Partial<SwitchInput> = {
      selection: after('cut_off', 1),
      lastAttempt: { kind: 'at', at: NOW - 31 * MINUTE },
    };

    it('the bold row itself switches', () => {
      expect(decide(BOLD)).toEqual({ kind: 'switch', release: R13, at: NOW, waitMs: SHORT });
    });

    it.each<[string, Partial<SwitchInput>, string]>([
      ['no zone', { zone: { kind: 'not_set' } }, 'zone_not_set'],
      ['an unknown zone', { zone: { kind: 'unknown' } }, 'zone_unknown'],
      [
        'a window file that is wrong',
        { window: { kind: 'invalid', reason: 'bad_file' } },
        'window_invalid',
      ],
      ['nothing waiting', { waiting: null }, 'nothing_waiting'],
      ['no pointer answer in this run', { pointer: null }, 'no_trusted_time'],
      [
        'a pointer answer older than 15 minutes',
        {
          pointer: { dateMs: NOW - 16 * MINUTE, receivedAt: RECEIVED },
          elapsed: RECEIVED + 16 * MINUTE,
        },
        'pointer_stale',
      ],
      [
        'a Date that is not a time',
        { pointer: { dateMs: Number.NaN, receivedAt: RECEIVED } },
        'no_trusted_time',
      ],
    ])('%s: hold (%s), with no wait in it', (_what, changes, reason) => {
      expect(decide({ ...BOLD, ...changes })).toEqual({ kind: 'hold', reason });
    });

    it.each(CUT)('ten deferrals after %s: resting, decided before the spacing', (result) => {
      for (const deferrals of [10, 11, 25]) {
        for (const ms of [0, SHORT, 31 * MINUTE, LONG, 3 * DAY]) {
          expect(sinceAttempt(ms, { selection: after(result, deferrals) })).toEqual({
            kind: 'hold',
            reason: 'resting',
          });
        }
        expect(
          decide({ selection: after(result, deferrals), lastAttempt: { kind: 'none' } }),
        ).toEqual({
          kind: 'hold',
          reason: 'resting',
        });
      }
    });

    it('a retry that falls due outside the window waits for the window', () => {
      // The attempt at 04:45 AEST; 05:16 is 31 minutes on and outside 02:00 to 05:00.
      const now = utc('2026-06-10T19:16:00');
      expect(
        decide({
          ...pointerAt(now),
          selection: after('stopped', 1),
          lastAttempt: { kind: 'at', at: now - 31 * MINUTE },
        }),
      ).toEqual({ kind: 'hold', reason: 'outside_window' });
    });

    it('a retry that falls due in the hold around 03:30 waits for its end', () => {
      // The attempt at 02:45 AEST. 03:17:59 is before the hold; 03:18:00 to 03:30:59 are in it.
      const attempt = utc('2026-06-10T16:45:00');
      const at = (text: string) =>
        decide({
          ...pointerAt(utc(text)),
          selection: after('cut_off', 1),
          lastAttempt: { kind: 'at', at: attempt },
        });
      expect(at('2026-06-10T17:14:59')).toEqual({ kind: 'hold', reason: 'spacing', waitMs: SHORT });
      expect(at('2026-06-10T17:15:00').kind).toBe('switch');
      expect(at('2026-06-10T17:17:59').kind).toBe('switch');
      expect(at('2026-06-10T17:18:00')).toEqual({ kind: 'hold', reason: 'nightly_restart' });
      expect(at('2026-06-10T17:30:59')).toEqual({ kind: 'hold', reason: 'nightly_restart' });
      expect(at('2026-06-10T17:31:00')).toEqual({
        kind: 'switch',
        release: R13,
        at: utc('2026-06-10T17:31:00'),
        waitMs: SHORT,
      });
    });
  });

  describe('attempt.json (13.4, the second table)', () => {
    it('absent: switches at once, whatever the wait, and says which wait applies', () => {
      expect(decide({ selection: after('cut_off', 1) })).toEqual({
        kind: 'switch',
        release: R13,
        at: NOW,
        waitMs: SHORT,
      });
      for (const selection of [null, EMPTY_SELECTION, after('cut_off', 2), after('failed', 1)]) {
        expect(decide({ selection })).toEqual({
          kind: 'switch',
          release: R13,
          at: NOW,
          waitMs: LONG,
        });
      }
    });

    it.each<[string, LastAttempt]>([
      ['unreadable', { kind: 'unreadable' }],
      ['one millisecond later than the time now', { kind: 'at', at: NOW + 1 }],
      ['hours later than the time now', { kind: 'at', at: NOW + 3 * HOUR }],
    ])('%s: attempt_reset with the time now and no wait, bold row or not', (_what, lastAttempt) => {
      for (const selection of [
        after('cut_off', 1),
        after('stopped', 1),
        after('cut_off', 2),
        null,
      ]) {
        expect(decide({ selection, lastAttempt })).toEqual({
          kind: 'hold',
          reason: 'attempt_reset',
          resetAttempt: NOW,
        });
      }
    });

    it('after a reset the wait runs from that time, and its length is the row own', () => {
      // The reset wrote NOW. A window of all but a minute of the day, so 20 hours on is inside.
      const allDay: WindowRead = {
        kind: 'window',
        window: window('00:00', '23:59'),
        source: 'file',
      };
      const later = (ms: number, selection: Selection | null) =>
        decide({
          window: allDay,
          ...pointerAt(NOW + ms),
          selection,
          lastAttempt: { kind: 'at', at: NOW },
        });
      const bold = after('stopped', 1);
      expect(later(SHORT - 1, bold)).toEqual({ kind: 'hold', reason: 'spacing', waitMs: SHORT });
      expect(later(SHORT, bold)).toEqual({
        kind: 'switch',
        release: R13,
        at: NOW + SHORT,
        waitMs: SHORT,
      });
      // The same attempt, and a selection that reads another row at the later check.
      for (const selection of [after('stopped', 2), after('inconclusive', 1), null]) {
        expect(later(SHORT, selection)).toEqual({ kind: 'hold', reason: 'spacing', waitMs: LONG });
        expect(later(LONG - 1, selection)).toEqual({
          kind: 'hold',
          reason: 'spacing',
          waitMs: LONG,
        });
        expect(later(LONG, selection)).toEqual({
          kind: 'switch',
          release: R13,
          at: NOW + LONG,
          waitMs: LONG,
        });
      }
    });

    it('an attempt at this very millisecond holds', () => {
      expect(sinceAttempt(0, { selection: after('cut_off', 1) })).toEqual({
        kind: 'hold',
        reason: 'spacing',
        waitMs: SHORT,
      });
    });
  });
});

// ---------------------------------------------------------------------------------------------
// An oracle of the whole decision, on a zone with one fixed offset, written from 5.3, 8, 13.1 and
// the two tables of 13.4. It reads no function of schedule.ts.

const BRISBANE = 'Australia/Brisbane';
const BRISBANE_ZONE: ZoneRead = { kind: 'zone', zone: BRISBANE };
/** Brisbane is UTC+10 all year. */
const brisbaneMsOfDay = (ms: number): number => (((ms + 10 * HOUR) % DAY) + DAY) % DAY;
const ALL_DAY: UpdateWindow = { start: 0, end: 24 * 60 - 1 };

function oracleInWindow(ms: number, { start, end }: UpdateWindow): boolean {
  const minute = Math.floor(brisbaneMsOfDay(ms) / MINUTE);
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}

/** 03:18:00 up to but not including 03:31:00, local time (13.1; 13.4 "The order does not change"). */
function oracleNightlyHold(ms: number): boolean {
  const local = brisbaneMsOfDay(ms);
  return local >= 3 * HOUR + 18 * MINUTE && local < 3 * HOUR + 31 * MINUTE;
}

/** The waiting release's own count: by sequence and manifest hash; none found reads as 0. */
function oracleDeferrals(selection: Selection, waiting: ReleaseKey): number {
  for (const entry of selection.counts) {
    if (
      entry.release.sequence === waiting.sequence &&
      entry.release.manifestHash === waiting.manifestHash
    ) {
      return entry.deferrals;
    }
  }
  return 0;
}

/** The first table of 13.4, row by row. */
function oracleWait(
  selection: Selection | null,
  source: SelectionSource,
  waiting: ReleaseKey,
): number {
  if (selection === null) return LONG;
  if (source !== 'file') return LONG;
  if (selection.trial !== null || selection.pending !== null) return LONG;
  if (selection.last === null) return LONG;
  if (selection.last.result !== 'cut_off' && selection.last.result !== 'stopped') return LONG;
  if (selection.last.sequence !== waiting.sequence) return LONG;
  return oracleDeferrals(selection, waiting) === 1 ? SHORT : LONG;
}

interface OracleInput {
  /** The API's time now: a whole millisecond, with a pointer answer that is fresh. */
  readonly now: number;
  readonly window: UpdateWindow;
  readonly waiting: ReleaseKey | null;
  readonly selection: Selection | null;
  /** Where the selection was read from; `lost` with none. */
  readonly source: SelectionSource;
  readonly lastAttempt: LastAttempt;
}

/** What the switch decides in Brisbane with a valid window and a fresh pointer answer. */
function oracleDecision(input: OracleInput): Record<string, unknown> {
  const { now, window: updateWindow, waiting, selection, source, lastAttempt } = input;
  if (waiting === null) return { kind: 'hold', reason: 'nothing_waiting' };
  if (selection !== null && oracleDeferrals(selection, waiting) >= 10) {
    return { kind: 'hold', reason: 'resting' };
  }
  if (!oracleInWindow(now, updateWindow)) return { kind: 'hold', reason: 'outside_window' };
  if (oracleNightlyHold(now)) return { kind: 'hold', reason: 'nightly_restart' };
  if (lastAttempt.kind === 'unreadable' || (lastAttempt.kind === 'at' && lastAttempt.at > now)) {
    return { kind: 'hold', reason: 'attempt_reset', resetAttempt: now };
  }
  const waitMs = oracleWait(selection, source, waiting);
  if (lastAttempt.kind === 'at' && now - lastAttempt.at < waitMs) {
    return { kind: 'hold', reason: 'spacing', waitMs };
  }
  return { kind: 'switch', release: waiting, at: now, waitMs };
}

/** decideSwitch on the oracle's facts: the pointer answer arrived this moment. */
const decideOn = (input: OracleInput) =>
  decideSwitch({
    zone: BRISBANE_ZONE,
    window: { kind: 'window', window: input.window, source: 'file' },
    waiting: input.waiting,
    selection: input.selection,
    selectionSource: input.source,
    pointer: { dateMs: input.now, receivedAt: 0 },
    elapsed: 0,
    lastAttempt: input.lastAttempt,
  });

const weighted = <T>(...entries: Array<[number, fc.Arbitrary<T>]>): fc.Arbitrary<T> =>
  fc.oneof(...entries.map(([weight, arbitrary]) => ({ weight, arbitrary })));

describe('decideSwitch against the oracle, for any selection, attempt and time', () => {
  const namedArb = weighted<ReleaseKey | null>(
    [80, fc.constant(null)],
    [20, fc.constantFrom(R13, R13B, R14)],
  );
  const deferralsArb = weighted<number | null>(
    [20, fc.constant(null)],
    [40, fc.constant(1)],
    [40, fc.nat({ max: 12 })],
  );
  const lastArb = weighted<Selection['last']>(
    [10, fc.constant(null)],
    [
      90,
      fc.record({
        result: weighted<ResultCode>(
          [50, fc.constantFrom(...CUT)],
          [50, fc.constantFrom(...RESULTS)],
        ),
        sequence: weighted([70, fc.constant(13)], [30, fc.constantFrom(12, 14)]),
        reason: fc.constant(null),
      }),
    ],
  );
  const selectionArb: fc.Arbitrary<Pick<OracleInput, 'selection' | 'source'>> = weighted<
    Pick<OracleInput, 'selection' | 'source'>
  >(
    [8, fc.constant({ selection: null, source: 'lost' })],
    [
      92,
      fc
        .record({
          source: weighted<SelectionSource>(
            [75, fc.constant('file')],
            [25, fc.constant('previous')],
          ),
          trial: namedArb,
          pending: namedArb,
          last: lastArb,
          own: deferralsArb,
          sameSequence: deferralsArb,
          other: deferralsArb,
          ownFirst: fc.boolean(),
        })
        .map(({ source, trial, pending, last, own, sameSequence, other, ownFirst }) => {
          const list = [
            ...(sameSequence === null ? [] : [counts(R13B, sameSequence)]),
            ...(other === null ? [] : [counts(R14, other)]),
          ];
          const mine = own === null ? [] : [counts(R13, own)];
          const selection = confirmedSelection({
            trial: trial === null ? null : trialOf(trial),
            pending: pending === null ? null : { release: pending, reason: 'exited' },
            last,
            counts: ownFirst ? [...mine, ...list] : [...list, ...mine],
          });
          return { selection, source };
        }),
    ],
  );
  /** A time of the local day: any, or an edge of the default window or of the hold around 03:30. */
  const msOfDayArb = weighted(
    [50, fc.integer({ min: 2 * HOUR, max: 5 * HOUR - 1 })],
    [30, fc.integer({ min: 0, max: DAY - 1 })],
    [
      20,
      fc.constantFrom(
        2 * HOUR - 1,
        2 * HOUR,
        3 * HOUR + 18 * MINUTE - 1,
        3 * HOUR + 18 * MINUTE,
        3 * HOUR + 31 * MINUTE - 1,
        3 * HOUR + 31 * MINUTE,
        5 * HOUR - 1,
        5 * HOUR,
      ),
    ],
  );
  /** Midnight in Brisbane on 11 June 2026. */
  const MIDNIGHT = utc('2026-06-10T14:00:00');
  const nowArb = fc
    .tuple(fc.integer({ min: 0, max: 400 }), msOfDayArb)
    .map(([day, ms]) => MIDNIGHT + day * DAY + ms);
  /** How long ago the last attempt was; under 0 is a time later than now. */
  const agoArb = weighted(
    [45, fc.constantFrom(0, 1, SHORT - 1, SHORT, SHORT + 1, 31 * MINUTE, LONG - 1, LONG, LONG + 1)],
    [45, fc.integer({ min: 0, max: 30 * HOUR })],
    [10, fc.integer({ min: -30 * HOUR, max: -1 })],
  );
  const attemptArb = (now: number): fc.Arbitrary<LastAttempt> =>
    weighted<LastAttempt>(
      [8, fc.constant({ kind: 'none' })],
      [4, fc.constant({ kind: 'unreadable' })],
      [88, agoArb.map((ago): LastAttempt => ({ kind: 'at', at: now - ago }))],
    );
  const inputArb: fc.Arbitrary<OracleInput> = nowArb.chain((now) =>
    fc
      .record({
        now: fc.constant(now),
        window: weighted<UpdateWindow>(
          [50, fc.constant(DEFAULT_WINDOW)],
          [30, fc.constant(ALL_DAY)],
          [20, windowArb],
        ),
        waiting: weighted<ReleaseKey | null>([95, fc.constant(R13)], [5, fc.constant(null)]),
        read: selectionArb,
        lastAttempt: attemptArb(now),
      })
      .map(({ read, ...rest }) => ({ ...rest, ...read })),
  );

  it('never waits less than 20 hours unless the four conditions hold, and never more', () => {
    const seen = new Set<string>();
    fc.assert(
      fc.property(inputArb, (input) => {
        const expected = oracleDecision(input);
        expect(decideOn(input)).toEqual(expected);
        seen.add(
          `${String(expected['kind'])}:${String(expected['reason'])}:${String(expected['waitMs'])}`,
        );
        // The bold row in the generation before the current file: the long wait.
        if (
          input.source === 'previous' &&
          input.waiting !== null &&
          expected['waitMs'] === LONG &&
          oracleWait(input.selection, 'file', input.waiting) === SHORT
        ) {
          seen.add(`bold_previous:${String(expected['kind'])}`);
        }
      }),
      { numRuns: 5_000 },
    );
    // The generator reaches both waits on both sides, and every hold the oracle knows.
    expect(
      [
        `switch:undefined:${SHORT}`,
        `switch:undefined:${LONG}`,
        `hold:spacing:${SHORT}`,
        `hold:spacing:${LONG}`,
        'hold:attempt_reset:undefined',
        'hold:resting:undefined',
        'hold:nightly_restart:undefined',
        'hold:outside_window:undefined',
        'hold:nothing_waiting:undefined',
        'bold_previous:hold',
        'bold_previous:switch',
      ].filter((code) => !seen.has(code)),
    ).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// The schedule with its timers.

/** The schedule's clock with its timer fired by hand, as in schedule.test.ts. */
function manualTimers(elapsed: () => number) {
  let armed: { at: number; run: () => void; id: number } | null = null;
  let count = 0;
  const clock: UpdateClock = {
    now: elapsed,
    sleep: () => Promise.reject(new Error('the schedule does not sleep')),
    timer: (ms, run) => {
      count += 1;
      const id = count;
      armed = { at: elapsed() + ms, run, id };
      return () => {
        if (armed?.id === id) armed = null;
      };
    },
  };
  return {
    clock,
    take: () => {
      const taken = armed;
      armed = null;
      return taken;
    },
    sets: () => count,
  };
}

describe('UpdateSchedule: the short wait and the log line (13.4, "Codes")', () => {
  let dir: string;
  let clock = 0;
  let facts: ScheduleFacts = { waiting: null, pointer: null };
  // The API's time at monotonic 0: 23:00 AEST on 10 June 2026. With the regular check every 60
  // minutes, the checks come at 23:02, 00:02, 01:02, 02:00:05 (the window's opening), 02:02, and
  // then every 15 minutes: 02:17, 02:32, 02:47, 03:02, 03:17, 03:32, 03:47, 04:02, 04:17, 04:32,
  // 04:47, and 05:02, which is outside.
  const API_AT_ZERO = utc('2026-06-10T13:00:00');
  /** The API's time at a local time of that night, as minutes after 23:00. */
  const apiAt = (minutes: number, ms = 0): number => API_AT_ZERO + minutes * MINUTE + ms;
  const AT_0200 = 180;
  const AT_0202 = 182;
  const AT_0232 = 212;
  /** The number of checks up to and including the one at 04:47, and the one at 05:02. */
  const CHECKS_TO_0447 = 16;
  const CHECKS_TO_0502 = 17;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'tinnox-schedule-retry-'));
    clock = 0;
    facts = { waiting: R13, pointer: null };
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  interface Options {
    /** What step S1 answers; true by default. */
    readonly requestOk?: boolean;
    /**
     * The selection a check reads from the current file at the monotonic time now, or null for
     * neither generation; the files on the disk when not given.
     */
    readonly readSelection?: (elapsed: number) => Selection | null;
  }

  function make(options: Options = {}) {
    const manual = manualTimers(() => clock);
    const captured = captureLog();
    const checks: number[] = [];
    const requested: { release: ReleaseKey; at: number; attempt: LastAttempt }[] = [];
    let switched = false;
    const { readSelection: readAt } = options;
    const schedule = new UpdateSchedule({
      updateDir: dir,
      check: async () => {
        checks.push(clock);
        facts = { ...facts, pointer: { dateMs: API_AT_ZERO + clock, receivedAt: clock } };
      },
      facts: () => facts,
      requestTrial: async (release) => {
        // The attempt is on the disk before the request.
        requested.push({ release, at: API_AT_ZERO + clock, attempt: await readLastAttempt(dir) });
        switched = options.requestOk ?? true;
        return switched;
      },
      log: captured.log,
      clock: manual.clock,
      random: () => 0.5,
      systemZone: () => SYDNEY,
      ...(readAt === undefined
        ? {}
        : {
            readSelection: async (): Promise<SelectionSeen> => {
              const selection = readAt(clock);
              return { selection, source: selection === null ? 'lost' : 'file' };
            },
          }),
    });
    /** Fires the armed timer at its time and waits for the next one, or for the switch. */
    const fire = async (times = 1) => {
      for (let i = 0; i < times; i += 1) {
        const armed = manual.take();
        if (armed === null) throw new Error('no timer is armed');
        const before = manual.sets();
        clock = armed.at;
        armed.run();
        await vi.waitFor(
          () => {
            if (manual.sets() === before && !switched) throw new Error('not yet');
          },
          { interval: 1 },
        );
      }
    };
    /** The `update_switch_held` lines: the reason, and the wait when the line has one. */
    const held = () =>
      captured
        .events()
        .filter((e) => e.event === 'update_switch_held')
        .map((e) =>
          'waitMs' in e ? { reason: e['reason'], waitMs: e['waitMs'] } : { reason: e['reason'] },
        );
    return { schedule, captured, checks, requested, fire, held };
  }

  const OUTSIDE = { reason: 'outside_window' };
  const SPACING_SHORT = { reason: 'spacing', waitMs: SHORT };
  const SPACING_LONG = { reason: 'spacing', waitMs: LONG };

  it.each(CUT)(
    'after %s with one deferral the request comes at the first check at or after 30 minutes',
    async (result) => {
      await writeSelection(dir, after(result, 1));
      // The attempt at 02:00: the checks at 02:00:05, 02:02 and 02:17 are too soon.
      await writeLastAttempt(dir, apiAt(AT_0200));
      const { schedule, checks, requested, fire, held } = make();
      schedule.start();
      await fire(6);
      expect(checks.at(-1)).toBe((AT_0200 + 17) * MINUTE);
      expect(requested).toEqual([]);
      expect(schedule.status().state).toBe('spacing');
      expect(await readLastAttempt(dir)).toEqual({ kind: 'at', at: apiAt(AT_0200) });
      await fire();
      // 02:32, and the attempt on the disk before the request is that check's time.
      expect(requested).toEqual([
        { release: R13, at: apiAt(AT_0232), attempt: { kind: 'at', at: apiAt(AT_0232) } },
      ]);
      expect(schedule.status().state).toBe('switching');
      expect(held()).toEqual([OUTSIDE, SPACING_SHORT]);
    },
  );

  it('a check exactly 30 minutes after the attempt asks; one a millisecond short of it holds', async () => {
    await writeSelection(dir, after('cut_off', 1));
    // The attempt at 01:32, before the window: 02:00:05 is 28 minutes on, 02:02 is 30.
    await writeLastAttempt(dir, apiAt(AT_0202 - 30));
    const exact = make();
    exact.schedule.start();
    await exact.fire(4);
    expect(exact.requested).toEqual([]);
    await exact.fire();
    expect(exact.requested.map((request) => request.at)).toEqual([apiAt(AT_0202)]);

    clock = 0;
    facts = { waiting: R13, pointer: null };
    await writeLastAttempt(dir, apiAt(AT_0202 - 30, 1));
    const short = make();
    short.schedule.start();
    await short.fire(5);
    expect(short.requested).toEqual([]);
    await short.fire();
    // 02:17: the next check inside the window, up to 15 minutes later.
    expect(short.requested.map((request) => request.at)).toEqual([apiAt(AT_0202 + 15)]);
  });

  it.each<[string, Selection | null]>([
    ['a second deferral', after('cut_off', 2)],
    ['a stop counted twice', after('stopped', 2)],
    ['a trial that was inconclusive', after('inconclusive', 1)],
    ['a trial the device could not judge', after('environment', 1)],
    ['a selection that names a trial', after('cut_off', 1, { trial: trialOf(R13) })],
    ['the deferral of another manifest under the sequence', after('cut_off', 1, {}, R13B)],
    ['no selection on the disk', null],
  ])('%s: no request that night, and the line says 20 hours', async (_what, selection) => {
    if (selection !== null) await writeSelection(dir, selection);
    await writeLastAttempt(dir, apiAt(AT_0200));
    const { schedule, requested, fire, held } = make();
    schedule.start();
    await fire(CHECKS_TO_0447);
    expect(requested).toEqual([]);
    expect(schedule.status()).toEqual({
      state: 'spacing',
      zone: SYDNEY,
      window: { start: '02:00', end: '05:00' },
    });
    expect(held()).toEqual([OUTSIDE, SPACING_LONG]);
  });

  it.each(CUT)(
    'after %s with one deferral in the generation before a current file that cannot be read: no request that night, and the line says 20 hours',
    async (result) => {
      // As on a device whose launcher owes the end of a trial: the current file is the trial's
      // start and the generation before it the first cut. Here the current file cannot be read.
      const bold = after(result, 1);
      await writeSelection(dir, bold);
      await writeSelection(dir, after(result, 1, { trial: trialOf(R13) }));
      await writeFile(join(dir, SELECTION_FILE), 'not a selection\n');
      expect(await readSelection(dir)).toMatchObject({ selection: bold, source: 'previous' });
      await writeLastAttempt(dir, apiAt(AT_0200));
      const { schedule, requested, fire, held } = make();
      schedule.start();
      await fire(CHECKS_TO_0447);
      expect(requested).toEqual([]);
      expect(schedule.status().state).toBe('spacing');
      expect(held()).toEqual([OUTSIDE, SPACING_LONG]);
    },
  );

  it('the same generation in the current file: the request comes 30 minutes on', async () => {
    // The control of the case above: what differs is the file the selection was read from.
    const bold = after('cut_off', 1);
    await writeSelection(dir, after('cut_off', 1, { trial: trialOf(R13) }));
    await writeSelection(dir, bold);
    expect(await readSelection(dir)).toMatchObject({ selection: bold, source: 'file' });
    await writeLastAttempt(dir, apiAt(AT_0200));
    const { requested, schedule, fire, held } = make();
    schedule.start();
    await fire(7);
    expect(requested.map((request) => request.at)).toEqual([apiAt(AT_0232)]);
    expect(held()).toEqual([OUTSIDE, SPACING_SHORT]);
  });

  it('a resting release in the generation before a current file that cannot be read: resting, as before', async () => {
    const resting = after('cut_off', 10);
    await writeSelection(dir, resting);
    await writeSelection(dir, after('cut_off', 10, { trial: trialOf(R13) }));
    await writeFile(join(dir, SELECTION_FILE), 'not a selection\n');
    expect(await readSelection(dir)).toMatchObject({ selection: resting, source: 'previous' });
    await writeLastAttempt(dir, apiAt(AT_0200));
    const { schedule, requested, fire, held } = make();
    schedule.start();
    await fire(CHECKS_TO_0447);
    expect(requested).toEqual([]);
    expect(held()).toEqual([{ reason: 'resting' }]);
  });

  it('the wait is in the log line only: the status holds the state, the zone and the window', async () => {
    await writeSelection(dir, after('cut_off', 1));
    await writeLastAttempt(dir, apiAt(AT_0200));
    const { schedule, fire, held } = make();
    schedule.start();
    await fire(4);
    expect(held()).toEqual([OUTSIDE, SPACING_SHORT]);
    expect(schedule.status()).toEqual({
      state: 'spacing',
      zone: SYDNEY,
      window: { start: '02:00', end: '05:00' },
    });
  });

  it('the spacing line is written again when the wait changes under an unchanged state, and only then', async () => {
    await writeLastAttempt(dir, apiAt(AT_0200));
    // What each check reads, by its time. At 02:32 the short wait would ask, so the selection
    // is unreadable again by then.
    const bold = after('stopped', 1);
    const readAt = (elapsed: number): Selection | null => {
      if (elapsed < AT_0202 * MINUTE) return null; // 02:00:05: could not be read, 20 hours
      if (elapsed < AT_0232 * MINUTE) return bold; // 02:02 and 02:17: read, 30 minutes
      if (elapsed < (AT_0232 + 30) * MINUTE) return null; // 02:32 and 02:47: 20 hours
      return after('stopped', 2); // 03:02: another selection, the same wait
    };
    const { schedule, requested, fire, held } = make({ readSelection: readAt });
    schedule.start();
    await fire(3);
    expect(held()).toEqual([OUTSIDE]);
    await fire();
    expect(held()).toEqual([OUTSIDE, SPACING_LONG]);
    await fire();
    expect(held()).toEqual([OUTSIDE, SPACING_LONG, SPACING_SHORT]);
    await fire();
    expect(held()).toEqual([OUTSIDE, SPACING_LONG, SPACING_SHORT]);
    await fire();
    expect(held()).toEqual([OUTSIDE, SPACING_LONG, SPACING_SHORT, SPACING_LONG]);
    await fire(2);
    expect(held()).toEqual([OUTSIDE, SPACING_LONG, SPACING_SHORT, SPACING_LONG]);
    expect(requested).toEqual([]);
    expect(schedule.status().state).toBe('spacing');
  });

  it('every other state logs as before: once for each new state, with no wait', async () => {
    await writeFile(join(dir, WINDOW_FILE), '{"version":1,"start":"02:00"}');
    await writeSelection(dir, after('cut_off', 1));
    await writeLastAttempt(dir, apiAt(AT_0200));
    const { schedule, fire, held } = make();
    schedule.start();
    await fire(5);
    expect(held()).toEqual([{ reason: 'window_invalid' }]);
  });

  it('a resting release: the state and the line are resting, with no wait', async () => {
    await writeSelection(dir, after('cut_off', 10));
    await writeLastAttempt(dir, apiAt(AT_0200));
    const { schedule, requested, fire, held } = make();
    schedule.start();
    await fire(CHECKS_TO_0447);
    expect(requested).toEqual([]);
    expect(held()).toEqual([{ reason: 'resting' }]);
  });

  it('a request that could not be written: the line carries the wait of the decision that made it (20 hours)', async () => {
    // No attempt and no selection: the first check in the window asks, under the long wait.
    const { schedule, requested, fire, held } = make({ requestOk: false });
    schedule.start();
    await fire(4);
    expect(requested).toHaveLength(1);
    expect(held()).toEqual([OUTSIDE, SPACING_LONG]);
    // Every later check that night finds the same wait: no line, no request.
    await fire(CHECKS_TO_0447 - 4);
    expect(requested).toHaveLength(1);
    expect(held()).toEqual([OUTSIDE, SPACING_LONG]);
    expect(schedule.status().state).toBe('spacing');
  });

  it('a request that could not be written at the short wait: the line says 30 minutes, and it is asked again each 30 minutes', async () => {
    await writeSelection(dir, after('cut_off', 1));
    // The attempt at 01:00, an hour before the window opens.
    await writeLastAttempt(dir, apiAt(120));
    const { schedule, requested, fire, held } = make({ requestOk: false });
    schedule.start();
    await fire(4);
    // 02:00:05: asked, not written. Nothing was written to the selection, so the wait of that
    // decision is the wait the next check finds.
    expect(requested.map((request) => request.at)).toEqual([apiAt(AT_0200, 5_000)]);
    expect(held()).toEqual([OUTSIDE, SPACING_SHORT]);
    await fire(2);
    // 02:02 and 02:17: the same state and the same wait.
    expect(requested).toHaveLength(1);
    expect(held()).toEqual([OUTSIDE, SPACING_SHORT]);
    await fire(CHECKS_TO_0502 - 6);
    // Asked again at 02:32, 03:02, 03:32, 04:02 and 04:32: six in the default window (13.4, "A
    // request that leaves no result"), and no two closer than the short wait.
    expect(requested.map((request) => request.at)).toEqual([
      apiAt(AT_0200, 5_000),
      apiAt(AT_0232),
      apiAt(AT_0232 + 30),
      apiAt(AT_0232 + 60),
      apiAt(AT_0232 + 90),
      apiAt(AT_0232 + 120),
    ]);
    for (const request of requested)
      expect(request.attempt).toEqual({ kind: 'at', at: request.at });
    const lines = held();
    expect(lines.at(-1)).toEqual(OUTSIDE);
    // Every line of the night between the two `outside_window` lines is the short wait's.
    expect(lines.slice(1, -1).length).toBeGreaterThan(0);
    for (const line of lines.slice(1, -1)) expect(line).toEqual(SPACING_SHORT);
  });

  it('an attempt that cannot be read: attempt_reset with no wait, then the spacing line with it, and the request 30 minutes on', async () => {
    await writeSelection(dir, after('stopped', 1));
    await writeFile(join(dir, ATTEMPT_FILE), 'not an attempt\n');
    const { schedule, requested, fire, held } = make();
    schedule.start();
    await fire(4);
    // 02:00:05: the wait runs again from this time.
    expect(held()).toEqual([OUTSIDE, { reason: 'attempt_reset' }]);
    expect(await readLastAttempt(dir)).toEqual({ kind: 'at', at: apiAt(AT_0200, 5_000) });
    await fire();
    expect(held()).toEqual([OUTSIDE, { reason: 'attempt_reset' }, SPACING_SHORT]);
    await fire();
    expect(requested).toEqual([]);
    await fire();
    // 02:32 is 31 minutes 55 seconds after the reset.
    expect(requested.map((request) => request.at)).toEqual([apiAt(AT_0232)]);
    expect(held()).toEqual([OUTSIDE, { reason: 'attempt_reset' }, SPACING_SHORT]);
  });

  it('an attempt later than the time now, with a second deferral: reset, then 20 hours', async () => {
    await writeSelection(dir, after('cut_off', 2));
    await writeLastAttempt(dir, apiAt(AT_0200) + 3 * DAY);
    const { schedule, requested, fire, held } = make();
    schedule.start();
    await fire(CHECKS_TO_0447);
    expect(requested).toEqual([]);
    expect(await readLastAttempt(dir)).toEqual({ kind: 'at', at: apiAt(AT_0200, 5_000) });
    expect(held()).toEqual([OUTSIDE, { reason: 'attempt_reset' }, SPACING_LONG]);
  });
});

// ---------------------------------------------------------------------------------------------
// The model device.

/** The releases the pointer can name: two manifests under sequence 13, and three more. */
const TARGETS: readonly ReleaseKey[] = [key(13, 'a'), key(13, 'b'), key(14), key(15), key(16)];
const EVERY_RELEASE: readonly ReleaseKey[] = [R11, R12, ...TARGETS];
/** A floor of 1 in every manifest, so that a confirmed release never refuses a lower sequence. */
const stagedFacts = (release: ReleaseKey) => ok(release, { minSequence: 1 });
/** 02:30 in Brisbane on 11 June 2026. */
const MODEL_START = utc('2026-06-10T16:30:00');

/** What becomes of a request once the attempt is written (13.4, "A request that leaves no result"). */
type Fate =
  /** Written, and read by the launcher at the supervisor's end (S2). */
  | 'read'
  /** A power cut between S1 and S2: the launcher drops the request at its start. */
  | 'power_cut'
  /** A stop of the launcher between S1 and S2. */
  | 'launcher_stopped'
  /** The launcher cannot read it. */
  | 'unreadable'
  /** The supervisor could not write it, and goes on running. */
  | 'not_written';

/** Which write of the launcher's fails at this event, if it has one to make. */
type WriteFault = null | 'marks' | 'selection';

/**
 * How the supervisor's read of the selection goes (selection-files.ts, readSelection): the
 * current file; the generation before it, because the current file could not be read; or neither.
 */
type SelectionReadCase = 'newer' | 'older' | 'neither';

type StepAction =
  | { readonly kind: 'check' }
  | { readonly kind: 'pointer'; readonly target: number }
  | { readonly kind: 'verdict'; readonly result: 'confirmed' | 'failed' | 'inconclusive' }
  | { readonly kind: 'no_verdict' }
  /** The child ends on its own: its exit (null) or an end that is the device's (DEVICE_ENDS). */
  | { readonly kind: 'ended'; readonly deviceEnd: number | null }
  | { readonly kind: 'power_cut' }
  | { readonly kind: 'launcher_stopped' }
  | { readonly kind: 'settled' }
  | { readonly kind: 'write_retried' };

interface ModelStep {
  /** Time passes first: forward only. */
  readonly dt: number;
  readonly action: StepAction;
  /** For the check this step makes, also when its action does not apply and it checks instead. */
  readonly read: SelectionReadCase;
  /**
   * When given, the read of a check made while the launcher owes a write, in place of `read`.
   * The generator draws it apart, with the generation before the current file more often: that
   * read is rare, and it is the one the short wait must not be given on.
   */
  readonly readOwed?: SelectionReadCase;
  readonly fate: Fate;
  readonly fault: WriteFault;
}

interface TrialRecord {
  readonly at: number;
  readonly release: ReleaseKey;
  /** The last result the launcher holds for its end; null while it runs. */
  ending: ResultCode | null;
}

interface RequestRecord {
  readonly at: number;
  readonly release: ReleaseKey;
  /** The wait the decision gave. */
  readonly waitMs: number;
  /** The time since the attempt before it; null when there was none. */
  readonly sinceLast: number | null;
  readonly fate: Fate;
  /** The trial that started from it, if one did. */
  trial: TrialRecord | null;
}

interface ModelOptions {
  readonly window: UpdateWindow;
  /**
   * No pointer move, no confirmed trial and no restored release that judges itself healthy: every
   * trial of the one waiting release ends in a deferral.
   */
  readonly deferOnly: boolean;
}

type ModelChild = Child & { readonly startedAt: number };

class ModelDevice {
  now = MODEL_START;
  readonly options: ModelOptions;
  readonly facts: World;
  // What the launcher holds, and what it still owes the disk (launcher.ts).
  private held: Selection;
  private marks: Marks;
  private selectionOwed = false;
  private marksOwed = false;
  private retryArmed = false;
  child: ModelChild | null = null;
  // The disk: both generations of the selection, the marks, the supervisor's attempt.
  file: Selection;
  older: Selection | null = null;
  /**
   * True after a power cut that left the current file unreadable (`powerCutTearingFile`). Every
   * read then gives the generation before it, the launcher's own at its start too (launcher.ts,
   * `begin`), until the launcher's next write replaces the file.
   */
  private torn = false;
  private diskMarks: Marks = EMPTY_MARKS;
  attempt: LastAttempt = { kind: 'none' };
  /** The pointer's target. */
  target: ReleaseKey = TARGETS[0] ?? R13;
  readonly requests: RequestRecord[] = [];
  readonly trials: TrialRecord[] = [];
  /** What the run reached, for the check that the generator is wide enough. */
  readonly seen = new Set<string>();
  /** The last decision of the switch, as decideSwitch gave it. */
  lastSwitch: ReturnType<typeof decideSwitch> | null = null;

  constructor(options: ModelOptions) {
    this.options = options;
    this.facts = world(
      ...EVERY_RELEASE.map((r): [ReleaseKey, ReleaseFacts] => [r, stagedFacts(r)]),
    );
    this.file = confirmedSelection();
    this.held = this.file;
    this.marks = this.diskMarks;
    this.boot();
  }

  /** True while the launcher holds a write the disk does not have. */
  get owes(): boolean {
    return this.selectionOwed || this.marksOwed;
  }

  /**
   * The launcher starts: it holds what the disk holds, and nothing of the run before. That is the
   * current file, or the generation before it when the current file cannot be read.
   */
  private boot(): void {
    if (this.torn && this.older === null) throw new Error('no generation before the torn file');
    this.held = this.torn && this.older !== null ? this.older : this.file;
    this.marks = this.diskMarks;
    this.selectionOwed = false;
    this.marksOwed = false;
    this.retryArmed = false;
    this.child = null;
    this.send({ kind: 'start' }, null);
  }

  /** Marks first, and the selection only after them (launcher.ts, writeOwed). */
  private writeOwed(fault: WriteFault): boolean {
    if (this.marksOwed) {
      if (fault === 'marks') return false;
      this.diskMarks = this.marks;
      this.marksOwed = false;
    }
    if (this.selectionOwed) {
      if (fault === 'selection') return false;
      // A current file that cannot be read is not kept as the generation before
      // (selection-files.ts, writeAtomically: `keepPrevious`).
      if (!this.torn) this.older = this.file;
      this.file = this.held;
      this.torn = false;
      this.selectionOwed = false;
    }
    return true;
  }

  /** One event of the launcher, carried out as launcher.ts does (apply). */
  private send(event: LauncherEvent, fault: WriteFault): Decision {
    const trialBefore = this.held.trial;
    const { decision } = run(this.facts, { selection: this.held, marks: this.marks, event });
    const before = {
      held: this.held,
      marks: this.marks,
      selectionOwed: this.selectionOwed,
      marksOwed: this.marksOwed,
    };
    this.held = decision.selection;
    this.marks = decision.marks;
    this.selectionOwed ||= decision.writeSelection;
    this.marksOwed ||= decision.writeMarks;
    const written = this.writeOwed(fault);
    if (!written) this.seen.add('write_failed');
    if (!written && decision.ifWriteFails.kind === 'instead') {
      // No trial starts without its selection.
      this.held = before.held;
      this.marks = before.marks;
      this.selectionOwed = before.selectionOwed;
      this.marksOwed = before.marksOwed;
      this.seen.add('trial_not_written');
      this.act(decision.ifWriteFails.action);
      return decision;
    }
    if (!written && decision.ifWriteFails.kind === 'retry') this.retryArmed = true;
    if (trialBefore !== null && decision.selection.trial === null) {
      const trial = this.trials.at(-1);
      const result = decision.selection.last?.result ?? null;
      if (trial === undefined || result === null) throw new Error('a trial ended with no record');
      expect(sameKey(trial.release, trialBefore.release)).toBe(true);
      trial.ending = result;
      this.seen.add(`ended_${result}`);
    }
    for (const code of decision.events.map((e) => e.code)) {
      if (
        code === 'release_marked_bad' ||
        code === 'release_resting' ||
        code === 'request_refused'
      ) {
        this.seen.add(code);
      }
    }
    this.act(decision.action);
    if (decision.action.kind === 'start' && decision.action.plan.judge.kind === 'trial') {
      const started = decision.selection.trial;
      if (started === null) throw new Error('a trial started that the selection does not name');
      this.trials.push({ at: this.now, release: started.release, ending: null });
    }
    for (const id of decision.trash) {
      if (id !== this.child?.release) this.facts.delete(id);
    }
    return decision;
  }

  private act(action: Action): void {
    if (action.kind === 'start') {
      const { plan } = action;
      this.child = {
        release: plan.release,
        judge: plan.judge,
        repair: plan.repair,
        startedAt: this.now,
      };
      return;
    }
    if (action.kind === 'exit') {
      this.child = null;
      return;
    }
    // launcher.ts, settleJudge: a trial no longer in the selection, a restored release with no
    // pending mark, is judged no more.
    const running = this.child;
    if (running === null) return;
    const { trial, pending } = this.held;
    const settled =
      (running.judge.kind === 'trial' &&
        (trial === null || releaseId(trial.release) !== running.release)) ||
      (running.judge.kind === 'restored' && pending === null);
    if (settled) this.child = { ...running, judge: { kind: 'none' } };
  }

  private running(): ModelChild {
    if (this.child === null) throw new Error('no child runs');
    return this.child;
  }

  /** The release staged and waiting: the pointer's target, unless it is the one that runs. */
  waiting(): ReleaseKey | null {
    return releaseId(this.target) === this.running().release ? null : this.target;
  }

  /**
   * The selection as the supervisor reads it (selection-files.ts, readSelection). The generation
   * before the current file can be read at any check, also while the launcher owes a write.
   */
  private readSelection(read: SelectionReadCase): SelectionSeen {
    if (read === 'neither') return { selection: null, source: 'lost' };
    if (read === 'older' || this.torn) {
      // No generation before the first write: neither could be read.
      if (this.older === null) return { selection: null, source: 'lost' };
      this.seen.add(this.owes ? 'read_older_while_owed' : 'read_older');
      return { selection: this.older, source: 'previous' };
    }
    return { selection: this.file, source: 'file' };
  }

  /** The supervisor decides the switch now, and carries the decision out. */
  check(read: SelectionReadCase, fate: Fate, fault: WriteFault): void {
    const child = this.running();
    // A supervisor on trial starts no schedule before its own `confirmed` (13.1); in this model
    // the launcher records that verdict at once.
    if (child.judge.kind === 'trial') return;
    const waiting = this.waiting();
    const { selection, source }: SelectionSeen =
      waiting === null ? { selection: null, source: 'lost' } : this.readSelection(read);
    const input: OracleInput = {
      now: this.now,
      window: this.options.window,
      waiting,
      selection,
      source,
      lastAttempt: this.attempt,
    };
    const decision = decideOn(input);
    this.lastSwitch = decision;
    // The oracle of the two tables, at every decision of every run.
    expect(decision).toEqual(oracleDecision(input));
    // The generation before the current file holds the bold row, and the wait is the long one.
    // While the launcher owes a write, it is the read the short wait must not be given on.
    if (
      waiting !== null &&
      source === 'previous' &&
      'waitMs' in decision &&
      oracleWait(selection, 'file', waiting) === SHORT
    ) {
      expect(decision.waitMs).toBe(LONG);
      this.seen.add(this.owes ? 'older_bold_while_owed' : 'older_bold');
    }
    if (decision.kind === 'hold') {
      if (decision.reason === 'spacing') {
        this.seen.add(
          oracleWait(selection, source, waiting ?? R12) === SHORT ? 'held_short' : 'held_long',
        );
      }
      if (decision.resetAttempt !== undefined) throw new Error('the model time never goes back');
      return;
    }
    if (waiting === null) throw new Error('a switch with nothing waiting');
    const waitMs = oracleWait(selection, source, waiting);
    const short = waitMs === SHORT;
    const record: RequestRecord = {
      at: decision.at,
      release: decision.release,
      waitMs,
      sinceLast: this.attempt.kind === 'at' ? decision.at - this.attempt.at : null,
      fate,
      trial: null,
    };
    // The attempt first, then the request (S1).
    this.attempt = { kind: 'at', at: decision.at };
    this.requests.push(record);
    this.seen.add(short ? 'request_short' : 'request_long');
    const ranMs = this.now - child.startedAt;
    const trialsBefore = this.trials.length;
    switch (fate) {
      case 'not_written':
        break;
      case 'power_cut':
        this.boot();
        break;
      case 'launcher_stopped':
        this.send({ kind: 'stop', child }, fault);
        this.boot();
        break;
      case 'unreadable':
        this.send(
          ended(child, { ranMs, request: { kind: 'unreadable', reason: 'bad_json' } }),
          fault,
        );
        break;
      case 'read':
        this.send(ended(child, { ranMs, request: requestOf(decision.release) }), fault);
        break;
    }
    const trial = this.trials.length > trialsBefore ? (this.trials.at(-1) ?? null) : null;
    record.trial = trial;
    if (trial !== null) {
      expect(fate).toBe('read');
      expect(sameKey(trial.release, record.release)).toBe(true);
      this.seen.add(short ? 'trial_from_short' : 'trial_from_long');
    } else if (short) {
      this.seen.add(
        fate === 'read'
          ? this.file.last?.result === 'rejected'
            ? 'short_refused'
            : 'short_no_result_trial_not_written'
          : `short_no_result_${fate}`,
      );
    }
  }

  /**
   * The power goes, and afterwards the current file of the selection cannot be read: the known
   * limit of 13.4, "What the cap bounds". For its example test only; no step of the property
   * does this.
   */
  powerCutTearingFile(dt: number): void {
    this.now += dt;
    this.torn = true;
    this.boot();
  }

  step(step: ModelStep): void {
    this.now += step.dt;
    const child = this.running();
    const { fault } = step;
    const checkInstead = () => {
      this.check(this.owes ? (step.readOwed ?? step.read) : step.read, step.fate, fault);
    };
    let { action } = step;
    if (this.options.deferOnly) {
      if (action.kind === 'pointer') action = { kind: 'check' };
      // A trial is never confirmed, and a restored release never shows the device healthy.
      if (action.kind === 'verdict' && action.result === 'confirmed') {
        action = {
          kind: 'verdict',
          result: child.judge.kind === 'trial' ? 'inconclusive' : 'failed',
        };
      }
    }
    switch (action.kind) {
      case 'check':
        checkInstead();
        return;
      case 'pointer': {
        const target = TARGETS[action.target];
        if (target === undefined) throw new Error('no such target');
        if (
          releaseId(target) !== releaseId(this.target) &&
          target.sequence === this.target.sequence
        ) {
          this.seen.add('pointer_moved_under_one_sequence');
        }
        this.target = target;
        // The download stages it again when its directory is gone, unless it is marked bad.
        const bad = this.diskMarks.bad.some(
          (b) => b.sequence === target.sequence || b.manifestHash === target.manifestHash,
        );
        if (!bad && !this.facts.has(releaseId(target))) {
          this.facts.set(releaseId(target), stagedFacts(target));
        }
        return;
      }
      case 'power_cut':
        this.boot();
        return;
      case 'launcher_stopped':
        this.send({ kind: 'stop', child }, fault);
        this.boot();
        return;
      case 'write_retried':
        // launcher.ts, retryLater: after a healthy trial the write is tried again on its own.
        if (this.retryArmed && this.writeOwed(null)) this.retryArmed = false;
        else checkInstead();
        return;
      case 'settled':
        if (this.now - child.startedAt >= LIMITS.demoteWindowMs) {
          this.send({ kind: 'settled', child }, fault);
        } else {
          checkInstead();
        }
        return;
      case 'no_verdict':
        if (child.judge.kind === 'none') checkInstead();
        else this.send({ kind: 'no_verdict', child }, fault);
        return;
      case 'verdict': {
        if (child.judge.kind === 'none') {
          checkInstead();
          return;
        }
        const own = EVERY_RELEASE.find((r) => releaseId(r) === child.release) ?? FACTORY;
        this.send({ kind: 'verdict', child, verdict: verdictOf(own, action.result) }, fault);
        return;
      }
      case 'ended': {
        const ending =
          action.deviceEnd === null ? exited : (DEVICE_ENDS[action.deviceEnd] ?? exited);
        this.send(ended(child, { ranMs: this.now - child.startedAt, ending }), fault);
        return;
      }
    }
  }
}

/** A wait of the model: mostly short, often exactly one of the two waits or a millisecond under. */
const dtArb: fc.Arbitrary<number> = weighted(
  [10, fc.constant(0)],
  [25, fc.integer({ min: 1, max: 15 * MINUTE })],
  [15, fc.constant(SHORT)],
  [5, fc.constant(SHORT - 1)],
  [15, fc.integer({ min: SHORT, max: 90 * MINUTE })],
  [10, fc.constant(LONG)],
  [5, fc.constant(LONG - 1)],
  [12, fc.integer({ min: LONG, max: 26 * HOUR })],
  [3, fc.integer({ min: 0, max: 3 * DAY })],
);

const actionArb: fc.Arbitrary<StepAction> = weighted<StepAction>(
  [42, fc.constant({ kind: 'check' })],
  [
    8,
    fc.record({
      kind: fc.constant('pointer' as const),
      target: fc.nat({ max: TARGETS.length - 1 }),
    }),
  ],
  [
    15,
    fc.record({
      kind: fc.constant('verdict' as const),
      result: weighted<'confirmed' | 'failed' | 'inconclusive'>(
        [30, fc.constant('confirmed')],
        [30, fc.constant('failed')],
        [40, fc.constant('inconclusive')],
      ),
    }),
  ],
  [4, fc.constant({ kind: 'no_verdict' })],
  [
    8,
    fc.record({
      kind: fc.constant('ended' as const),
      deviceEnd: weighted<number | null>(
        [60, fc.constant(null)],
        [40, fc.nat({ max: DEVICE_ENDS.length - 1 })],
      ),
    }),
  ],
  [9, fc.constant({ kind: 'power_cut' })],
  [9, fc.constant({ kind: 'launcher_stopped' })],
  [2, fc.constant({ kind: 'settled' })],
  [3, fc.constant({ kind: 'write_retried' })],
);

const stepArb: fc.Arbitrary<ModelStep> = fc.record({
  dt: dtArb,
  action: actionArb,
  read: weighted<SelectionReadCase>(
    [85, fc.constant('newer')],
    [10, fc.constant('older')],
    [5, fc.constant('neither')],
  ),
  readOwed: weighted<SelectionReadCase>(
    [45, fc.constant('newer')],
    [50, fc.constant('older')],
    [5, fc.constant('neither')],
  ),
  fate: weighted<Fate>(
    [64, fc.constant('read')],
    [9, fc.constant('power_cut')],
    [9, fc.constant('launcher_stopped')],
    [9, fc.constant('unreadable')],
    [9, fc.constant('not_written')],
  ),
  fault: weighted<WriteFault>(
    [88, fc.constant(null)],
    [10, fc.constant('selection')],
    [2, fc.constant('marks')],
  ),
});

const modelStepsArb = fc.array(stepArb, { minLength: 1, maxLength: 100, size: 'max' });
const modelWindowArb = weighted<UpdateWindow>(
  [75, fc.constant(ALL_DAY)],
  [25, fc.constant(DEFAULT_WINDOW)],
);

/** The bound of 13.4, "What the cap bounds" and "Tests", over what one run of the model did. */
function expectBound(device: ModelDevice): void {
  const { requests, trials } = device;
  for (let i = 0; i + 1 < requests.length; i += 1) {
    const first = requests[i];
    const next = requests[i + 1];
    if (first === undefined || next === undefined) throw new Error('unreachable');
    const gap = next.at - first.at;
    // No two requests are closer than the short wait.
    expect(gap).toBeGreaterThanOrEqual(SHORT);
    // After a trial that started from a request made sooner than 20 hours after the attempt
    // before it, the next request comes 20 hours after that request or later, whichever release
    // it names.
    if (first.trial !== null && first.sinceLast !== null && first.sinceLast < LONG) {
      expect(gap).toBeGreaterThanOrEqual(LONG);
    }
    // Two requests in a row closer than 20 hours: at most one trial started between them, the
    // first request's own (a trial starts only from a request, so there is no other), and it
    // ended `cut_off` or `stopped`.
    if (gap < LONG && first.trial !== null) {
      expect(sameKey(first.trial.release, first.release)).toBe(true);
      expect(['cut_off', 'stopped']).toContain(first.trial.ending);
      // And the second request is for that same release.
      expect(sameKey(next.release, first.release)).toBe(true);
    }
  }
  // Every trial started from a request, at that request's time.
  expect(trials).toEqual(
    requests.flatMap((request) => (request.trial === null ? [] : [request.trial])),
  );
  for (const request of requests) {
    if (request.trial !== null) expect(request.trial.at).toBe(request.at);
  }
  // Any 20 hours hold at most two trial starts.
  for (let i = 0; i + 2 < trials.length; i += 1) {
    const first = trials[i];
    const third = trials[i + 2];
    if (first === undefined || third === undefined) throw new Error('unreachable');
    expect(third.at - first.at).toBeGreaterThanOrEqual(LONG);
  }
}

describe('the bound of the cap, on a model device with the launcher real decide', () => {
  const LONG_TEST = { timeout: 120_000 };

  it("a trial's end that is owed, and the generation before the current file read: 20 hours", () => {
    // The counterexample to the rule's first form, which took a selection from either generation
    // (D11: kept as an example, with its fix). The launcher cannot write the end of the trial that
    // started from the short wait, and goes on with the write owed. The current file is that
    // trial's start. The generation before it is the first cut: a count of 1 and no trial.
    const waiting = TARGETS[0] ?? R13;
    const device = new ModelDevice({ window: ALL_DAY, deferOnly: true });
    const calm = { read: 'newer', fate: 'read', fault: null } as const;
    const check = { kind: 'check' } as const;
    // 02:30: the first request and its trial, cut a minute in.
    device.step({ ...calm, dt: 0, action: check });
    device.step({ ...calm, dt: MINUTE, action: { kind: 'power_cut' } });
    const firstCut = device.file;
    expect(firstCut).toMatchObject({ trial: null, last: { result: 'cut_off' } });
    expect(oracleDeferrals(firstCut, waiting)).toBe(1);
    // 03:00: the one request at the short wait, and the second trial.
    device.step({ ...calm, dt: SHORT - MINUTE, action: check });
    expect(device.requests.map((request) => request.waitMs)).toEqual([LONG, SHORT]);
    expect(device.trials).toHaveLength(2);
    // 03:01: the trial ends with no verdict of the network, and its end cannot be written.
    device.step({
      ...calm,
      dt: MINUTE,
      action: { kind: 'verdict', result: 'inconclusive' },
      fault: 'selection',
    });
    expect(device.trials[1]?.ending).toBe('inconclusive');
    expect(device.owes).toBe(true);
    expect(device.child?.judge.kind).not.toBe('trial');
    expect(device.file.trial?.release).toEqual(waiting);
    expect(device.older).toEqual(firstCut);
    // 03:32, past the short wait and the hold around 03:30: the supervisor cannot read the
    // current file and reads the generation before it. No request, and the wait is 20 hours.
    device.step({ ...calm, dt: 31 * MINUTE, action: check, read: 'older' });
    expect(device.lastSwitch).toEqual({ kind: 'hold', reason: 'spacing', waitMs: LONG });
    expect(device.requests).toHaveLength(2);
    // A millisecond short of 20 hours after the second request it still holds, and at 20 hours
    // the request comes, on that same read.
    device.step({ ...calm, dt: LONG - 32 * MINUTE - 1, action: check, read: 'older' });
    expect(device.lastSwitch).toEqual({ kind: 'hold', reason: 'spacing', waitMs: LONG });
    device.step({ ...calm, dt: 1, action: check, read: 'older' });
    expect(device.requests.map((request) => request.waitMs)).toEqual([LONG, SHORT, LONG]);
    expect(device.requests[2]?.sinceLast).toBe(LONG);
    expectBound(device);
  });

  it('known limit: a launcher that starts from the generation before the current file gives the short wait again', () => {
    // Review finding CRS-01 (docs/reviews/2026-12-11-cms-83-retry-spacing/), recorded in 13.4,
    // "What the cap bounds", as a limit that Michael accepted on 11 December 2026 (RES-126). This
    // test shows the limit; it does not hold it. The same fault as the example above, reaching the
    // current file through the launcher: at its own start it cannot read the file that names the
    // trial from the short wait, takes the generation before it (the first cut: a count of 1, no
    // trial), records no second cut, and its next write puts that back as the current file.
    const waiting = TARGETS[0] ?? R13;
    const device = new ModelDevice({ window: ALL_DAY, deferOnly: true });
    const calm = { read: 'newer', fate: 'read', fault: null } as const;
    const check = { kind: 'check' } as const;
    // 02:30: the first request and its trial, cut a minute in. 03:00: the one request at the
    // short wait, and the second trial.
    device.step({ ...calm, dt: 0, action: check });
    device.step({ ...calm, dt: MINUTE, action: { kind: 'power_cut' } });
    const firstCut = device.file;
    device.step({ ...calm, dt: SHORT - MINUTE, action: check });
    expect(device.requests.map((request) => request.waitMs)).toEqual([LONG, SHORT]);
    expect(device.trials).toHaveLength(2);
    expect(device.file.trial?.release).toEqual(waiting);
    expect(device.older).toEqual(firstCut);
    // 03:01: the power goes in that trial, and the current file cannot be read afterwards. The
    // launcher starts from the first cut: no cut of the second trial, nothing to write.
    device.powerCutTearingFile(MINUTE);
    expect(device.child).toMatchObject({ release: releaseId(R12), judge: { kind: 'none' } });
    expect(device.owes).toBe(false);
    expect(device.trials[1]?.ending).toBeNull();
    // 03:02: the supervisor reads the generation before the current file. 20 hours, as 13.4 says.
    device.step({ ...calm, dt: MINUTE, action: check });
    expect(device.lastSwitch).toEqual({ kind: 'hold', reason: 'spacing', waitMs: LONG });
    // 03:04: release 12's supervisor ends once, inside the launcher's ten minutes. The launcher
    // counts the end and writes what it holds, and that is the current file now: the bold row.
    device.step({ ...calm, dt: 2 * MINUTE, action: { kind: 'ended', deviceEnd: null } });
    expect(device.file).toMatchObject({ trial: null, last: { result: 'cut_off' } });
    expect(device.file.ends).not.toBeNull();
    expect(oracleDeferrals(device.file, waiting)).toBe(1);
    // 03:32, past the hold around 03:30: the short wait a second time, and a third trial 62
    // minutes after the first.
    device.step({ ...calm, dt: 28 * MINUTE, action: check });
    expect(device.requests.map((request) => request.waitMs)).toEqual([LONG, SHORT, SHORT]);
    expect(device.trials.map((trial) => (trial.at - MODEL_START) / MINUTE)).toEqual([0, 30, 62]);
    // So the bound does not hold through this fault.
    expect(() => {
      expectBound(device);
    }).toThrow();
  });

  it(
    'after a trial from the short wait the next request waits 20 hours; any 20 hours hold at most two trial starts; the oracle holds at every decision',
    LONG_TEST,
    () => {
      const seen = new Set<string>();
      fc.assert(
        fc.property(modelWindowArb, modelStepsArb, (updateWindow, steps) => {
          const device = new ModelDevice({ window: updateWindow, deferOnly: false });
          for (const step of steps) {
            const before = device.now;
            device.step(step);
            expect(device.now).toBeGreaterThanOrEqual(before);
          }
          expectBound(device);
          for (const code of device.seen) seen.add(code);
        }),
        { numRuns: 2_000 },
      );
      // What the runs must reach between them for the property to mean something: both waits on
      // both sides of the decision, a trial from each, the four requests that leave no result at
      // the short wait, a trial whose selection could not be written, every ending of 7.2, an
      // older generation read (also while the launcher owes a write, and with the bold row in
      // it), and the pointer moved between two manifests of one sequence.
      expect(
        [
          'request_long',
          'request_short',
          'held_long',
          'held_short',
          'trial_from_long',
          'trial_from_short',
          'short_no_result_power_cut',
          'short_no_result_launcher_stopped',
          'short_no_result_unreadable',
          'short_no_result_not_written',
          'short_no_result_trial_not_written',
          'write_failed',
          'trial_not_written',
          'read_older',
          'read_older_while_owed',
          'older_bold',
          'older_bold_while_owed',
          'ended_confirmed',
          'ended_failed',
          'ended_cut_off',
          'ended_stopped',
          'ended_inconclusive',
          'ended_environment',
          'release_marked_bad',
          'request_refused',
          'pointer_moved_under_one_sequence',
        ].filter((code) => !seen.has(code)),
      ).toEqual([]);
    },
  );

  it(
    'a release that only ever defers rests after exactly ten trials when the pointer does not move',
    LONG_TEST,
    () => {
      const waiting = TARGETS[0] ?? R13;
      const shortTrials = { most: 0 };
      fc.assert(
        fc.property(modelStepsArb, (steps) => {
          const device = new ModelDevice({ window: ALL_DAY, deferOnly: true });
          const ownTrials = () => device.trials.filter((t) => sameKey(t.release, waiting)).length;
          for (const step of steps) {
            device.step(step);
            expect(device.trials.length).toBe(ownTrials());
            expect(ownTrials()).toBeLessThanOrEqual(LIMITS.deferralsBeforeRest);
          }
          // Then to the rest: each trial is cut, each release restored after a failure gives no
          // verdict, and the supervisor checks every 21 hours.
          const calm = { read: 'newer', fate: 'read', fault: null } as const;
          for (let i = 0; i < 80; i += 1) {
            const judge = device.child?.judge.kind;
            if (judge === 'trial')
              device.step({ ...calm, dt: MINUTE, action: { kind: 'power_cut' } });
            else if (judge === 'restored') {
              device.step({ ...calm, dt: 100_000, action: { kind: 'no_verdict' } });
            } else device.step({ ...calm, dt: 21 * HOUR, action: { kind: 'check' } });
          }
          expectBound(device);
          expect(ownTrials()).toBe(LIMITS.deferralsBeforeRest);
          expect(device.trials.every((t) => t.ending !== null && t.ending !== 'confirmed')).toBe(
            true,
          );
          expect(oracleDeferrals(device.file, waiting)).toBe(LIMITS.deferralsBeforeRest);
          expect(device.lastSwitch).toEqual({ kind: 'hold', reason: 'resting' });
          // The count never goes back to 0 here, so at most one trial came at the short wait.
          const fromShort = device.requests.filter((r) => r.trial !== null && r.waitMs === SHORT);
          expect(fromShort.length).toBeLessThanOrEqual(1);
          shortTrials.most = Math.max(shortTrials.most, fromShort.length);
        }),
        { numRuns: 500 },
      );
      expect(shortTrials.most).toBe(1);
    },
  );

  it('the worst first night: two trials, then one a night, and the rest after nine nights', () => {
    // 13.4, "What the cap bounds": a release that ends every one of its trials by a cut or a
    // stop gets ten trials, two on the first night and one on each of the next eight.
    const device = new ModelDevice({ window: DEFAULT_WINDOW, deferOnly: true });
    const calm = { read: 'newer', fate: 'read', fault: null } as const;
    // A check every 15 minutes for twelve days, and each trial cut 30 seconds in, in turn by a
    // power cut and by a stop of the launcher.
    let cuts = 0;
    for (let i = 0; i < 12 * 24 * 4; i += 1) {
      device.step({ ...calm, dt: 15 * MINUTE, action: { kind: 'check' } });
      if (device.child?.judge.kind === 'trial') {
        cuts += 1;
        device.step({
          ...calm,
          dt: 0,
          action: { kind: cuts % 2 === 0 ? 'power_cut' : 'launcher_stopped' },
        });
      }
    }
    expectBound(device);
    /** The local date, counted from the model's first night. */
    const night = (ms: number): number =>
      Math.floor((ms + 10 * HOUR) / DAY) - Math.floor((MODEL_START + 10 * HOUR) / DAY);
    const perNight = new Map<number, number>();
    for (const trial of device.trials) {
      perNight.set(night(trial.at), (perNight.get(night(trial.at)) ?? 0) + 1);
    }
    expect([...perNight.entries()]).toEqual([
      [0, 2],
      [1, 1],
      [2, 1],
      [3, 1],
      [4, 1],
      [5, 1],
      [6, 1],
      [7, 1],
      [8, 1],
    ]);
    expect(device.trials).toHaveLength(10);
    // The second trial came from the one request at the short wait, 30 minutes after the first.
    expect(device.requests.map((request) => request.waitMs)).toEqual([
      LONG,
      SHORT,
      ...Array.from({ length: 8 }, () => LONG),
    ]);
    expect((device.requests[1]?.at ?? 0) - (device.requests[0]?.at ?? 0)).toBe(SHORT);
    expect(device.lastSwitch).toEqual({ kind: 'hold', reason: 'resting' });
  });
});
