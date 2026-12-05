// The update schedule (schedule.ts): the window on the zone's own rules across a change of
// daylight saving, the zone, the trusted time, the spacing, the resting rule, the timers, and step
// S1 over a real state store in a temporary directory.
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AliveRecord } from '@tinnox/player-state/alive-route';
import { contractManifest, contractRegistration } from '@tinnox/player-state/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileStateStore, readStateCopy } from '../file-state-store.ts';
import { encodeStateFile, STATE_FILE } from '../state-file.ts';
import { captureLog } from '../state.test-support.ts';
import type { UpdateClock } from './clock.ts';
import { readRequest, writeRequest } from './notes.ts';
import { writeSelection } from './selection-files.ts';
import {
  EMPTY_SELECTION,
  type ReleaseKey,
  type Selection,
  type TrialRequest,
} from './selection.ts';
import {
  ATTEMPT_FILE,
  ATTEMPT_SPACING_MS,
  BEFORE_TRIAL_FILE,
  CHECK_EVERY_MS,
  CHECK_SPREAD_MS,
  decideSwitch,
  DEFAULT_WINDOW,
  FIRST_CHECK_MS,
  inWindow,
  localMinute,
  LONGEST_TRIAL_MS,
  nearNightlyRestart,
  NIGHTLY_RESTART,
  nextOpening,
  nextWake,
  OPENING_MARGIN_MS,
  parseWindow,
  POINTER_FRESH_MS,
  readLastAttempt,
  readWindow,
  regularDelay,
  requestTrial,
  resolveZone,
  SCHEDULE_TIMES,
  STATE_FILE_NAME,
  unreadableRecords,
  UpdateSchedule,
  WINDOW_CHECK_MS,
  WINDOW_FILE,
  writeLastAttempt,
  type ScheduleFacts,
  type ScheduleTimes,
  type SwitchInput,
  type TrialStateStore,
  type UpdateWindow,
  type WindowRead,
  type ZoneRead,
} from './schedule.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const SYDNEY = 'Australia/Sydney';
const PERTH = 'Australia/Perth';
const utc = (text: string): number => Date.parse(`${text}Z`);

const R13: ReleaseKey = {
  sequence: 13,
  manifestHash: createHash('sha256').update('r13').digest('hex'),
};
const R14: ReleaseKey = {
  sequence: 14,
  manifestHash: createHash('sha256').update('r14').digest('hex'),
};

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tinnox-schedule-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const window = (start: string, end: string): UpdateWindow => {
  const parsed = parseWindow(Buffer.from(JSON.stringify({ version: 1, start, end })));
  if (parsed === null) throw new Error('not a window');
  return parsed;
};
const local = (ms: number, zone: string): string => {
  const minute = localMinute(ms, zone);
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
};

describe('the window, on the zone own rules', () => {
  // Sydney leaves daylight saving on 5 April 2026 at 03:00 AEDT (16:00Z on the 4th), the clock
  // going back to 02:00 AEST, and enters it on 4 October 2026 at 02:00 AEST (16:00Z on the 3rd),
  // the clock going on to 03:00 AEDT. Perth has no daylight saving: +08:00 all year.
  it('reads local time across both changes', () => {
    expect(local(utc('2026-04-04T15:59:00'), SYDNEY)).toBe('02:59');
    expect(local(utc('2026-04-04T16:00:00'), SYDNEY)).toBe('02:00');
    expect(local(utc('2026-10-03T15:59:00'), SYDNEY)).toBe('01:59');
    expect(local(utc('2026-10-03T16:00:00'), SYDNEY)).toBe('03:00');
    expect(local(utc('2026-04-04T18:00:00'), PERTH)).toBe('02:00');
    expect(local(utc('2026-10-03T18:00:00'), PERTH)).toBe('02:00');
  });

  const edges: readonly (readonly [string, string, string, boolean])[] = [
    // April, Sydney: the hour from 02:00 to 03:00 comes twice; the window is four hours long.
    ['Sydney, April', SYDNEY, '2026-04-04T14:59:00', false], // 01:59 AEDT
    ['Sydney, April', SYDNEY, '2026-04-04T15:00:00', true], // 02:00 AEDT
    ['Sydney, April', SYDNEY, '2026-04-04T16:30:00', true], // 02:30 AEST, the second time
    ['Sydney, April', SYDNEY, '2026-04-04T18:59:00', true], // 04:59 AEST
    ['Sydney, April', SYDNEY, '2026-04-04T19:00:00', false], // 05:00 AEST
    // October, Sydney: 02:00 never comes; the window opens at 03:00 AEDT and is two hours long.
    ['Sydney, October', SYDNEY, '2026-10-03T15:59:00', false], // 01:59 AEST
    ['Sydney, October', SYDNEY, '2026-10-03T16:00:00', true], // 03:00 AEDT
    ['Sydney, October', SYDNEY, '2026-10-03T17:59:00', true], // 04:59 AEDT
    ['Sydney, October', SYDNEY, '2026-10-03T18:00:00', false], // 05:00 AEDT
    // Perth on the same nights: 02:00 to 05:00 at +08:00.
    ['Perth, April', PERTH, '2026-04-04T17:59:00', false],
    ['Perth, April', PERTH, '2026-04-04T18:00:00', true],
    ['Perth, April', PERTH, '2026-04-04T20:59:00', true],
    ['Perth, April', PERTH, '2026-04-04T21:00:00', false],
    ['Perth, October', PERTH, '2026-10-03T17:59:00', false],
    ['Perth, October', PERTH, '2026-10-03T18:00:00', true],
    ['Perth, October', PERTH, '2026-10-03T20:59:00', true],
    ['Perth, October', PERTH, '2026-10-03T21:00:00', false],
  ];
  it.each(edges)('%s: %s at %s is inside: %s', (_night, zone, at, inside) => {
    expect(inWindow(utc(at), zone, DEFAULT_WINDOW)).toBe(inside);
  });

  it('finds the opening across a change of offset', () => {
    // From 23:00 AEDT on 4 April and 22:00 AEST on 3 October.
    expect(nextOpening(utc('2026-04-04T12:00:00'), SYDNEY, DEFAULT_WINDOW)).toBe(
      utc('2026-04-04T15:00:00'),
    );
    expect(nextOpening(utc('2026-10-03T12:00:00'), SYDNEY, DEFAULT_WINDOW)).toBe(
      utc('2026-10-03T16:00:00'),
    );
    expect(nextOpening(utc('2026-10-03T12:00:00'), SYDNEY, window('03:00', '05:00'))).toBe(
      utc('2026-10-03T16:00:00'),
    );
    expect(nextOpening(utc('2026-04-04T12:00:00'), PERTH, DEFAULT_WINDOW)).toBe(
      utc('2026-04-04T18:00:00'),
    );
    expect(nextOpening(utc('2026-10-03T12:00:00'), PERTH, DEFAULT_WINDOW)).toBe(
      utc('2026-10-03T18:00:00'),
    );
  });

  it('a window that falls in the gap of the change opens the next night', () => {
    // 02:00 to 02:30 does not exist in Sydney on 4 October; on the 5th it is 15:00Z on the 4th.
    expect(nextOpening(utc('2026-10-03T12:00:00'), SYDNEY, window('02:00', '02:30'))).toBe(
      utc('2026-10-04T15:00:00'),
    );
  });

  it('inside the window, the opening is the next whole minute', () => {
    expect(nextOpening(utc('2026-06-10T16:30:20'), SYDNEY, DEFAULT_WINDOW)).toBe(
      utc('2026-06-10T16:31:00'),
    );
  });

  it('a window across midnight', () => {
    const late = window('23:00', '01:00');
    expect(inWindow(utc('2026-06-10T12:59:00'), SYDNEY, late)).toBe(false); // 22:59 AEST
    expect(inWindow(utc('2026-06-10T13:00:00'), SYDNEY, late)).toBe(true); // 23:00
    expect(inWindow(utc('2026-06-10T14:30:00'), SYDNEY, late)).toBe(true); // 00:30
    expect(inWindow(utc('2026-06-10T15:00:00'), SYDNEY, late)).toBe(false); // 01:00
    expect(nextOpening(utc('2026-06-10T03:00:00'), SYDNEY, late)).toBe(utc('2026-06-10T13:00:00'));
  });
});

describe('the window file', () => {
  const file = (text: string) => writeFile(join(dir, WINDOW_FILE), text);

  it('no file: 02:00 to 05:00', async () => {
    expect(await readWindow(dir)).toEqual({
      kind: 'window',
      window: { start: 120, end: 300 },
      source: 'default',
    });
  });

  it('reads exactly the format', async () => {
    await file('{"version":1,"start":"22:30","end":"01:15"}\n');
    expect(await readWindow(dir)).toEqual({
      kind: 'window',
      window: { start: 22 * 60 + 30, end: 75 },
      source: 'file',
    });
  });

  it.each([
    ['not JSON', 'start=02:00'],
    ['an unknown field', '{"version":1,"start":"02:00","end":"05:00","zone":"UTC"}'],
    ['a field missing', '{"version":1,"start":"02:00"}'],
    ['another version', '{"version":2,"start":"02:00","end":"05:00"}'],
    ['one digit for the hour', '{"version":1,"start":"2:00","end":"05:00"}'],
    ['24:00', '{"version":1,"start":"22:00","end":"24:00"}'],
    ['seconds', '{"version":1,"start":"02:00:00","end":"05:00"}'],
    ['a number', '{"version":1,"start":120,"end":300}'],
    ['an empty window', '{"version":1,"start":"02:00","end":"02:00"}'],
    ['under 30 minutes', '{"version":1,"start":"02:00","end":"02:29"}'],
    ['an array', '[1]'],
  ])('refuses %s', async (_what, text) => {
    await file(text);
    expect(await readWindow(dir)).toEqual({ kind: 'invalid', reason: 'bad_file' });
  });

  it('refuses a file over 256 bytes, a link and a directory', async () => {
    await file(`{"version":1,"start":"02:00","end":"05:00"}${' '.repeat(256)}`);
    expect(await readWindow(dir)).toEqual({ kind: 'invalid', reason: 'too_large' });
    await rm(join(dir, WINDOW_FILE));
    await writeFile(join(dir, 'elsewhere.json'), '{"version":1,"start":"02:00","end":"05:00"}');
    await symlink(join(dir, 'elsewhere.json'), join(dir, WINDOW_FILE));
    expect(await readWindow(dir)).toEqual({ kind: 'invalid', reason: 'not_a_file' });
    await rm(join(dir, WINDOW_FILE));
    await mkdir(join(dir, WINDOW_FILE));
    expect(await readWindow(dir)).toEqual({ kind: 'invalid', reason: 'not_a_file' });
  });
});

describe('the time zone', () => {
  it.each([
    ['none', undefined],
    ['empty', ''],
    ['Etc/Unknown', 'Etc/Unknown'],
    ['UTC', 'UTC'],
    ['Etc/UTC', 'Etc/UTC'],
    ['an alias of UTC', 'Etc/Zulu'],
    ['GMT', 'GMT'],
  ])('%s is not set: no fallback to UTC', (_what, name) => {
    expect(resolveZone(name)).toEqual({ kind: 'not_set' });
  });

  it('a zone Intl does not know', () => {
    expect(resolveZone('Australia/Atlantis')).toEqual({ kind: 'unknown' });
    expect(resolveZone('../../etc/passwd')).toEqual({ kind: 'unknown' });
  });

  it('a known zone, by its canonical name', () => {
    expect(resolveZone(SYDNEY)).toEqual({ kind: 'zone', zone: SYDNEY });
    expect(resolveZone('Australia/ACT')).toEqual({ kind: 'zone', zone: SYDNEY });
    expect(resolveZone(PERTH)).toEqual({ kind: 'zone', zone: PERTH });
  });
});

describe('decideSwitch', () => {
  // 02:30 AEST on 11 June 2026: inside the window, with no change of offset near.
  const NOW = utc('2026-06-10T16:30:00');
  const RECEIVED = 5_000;
  const ELAPSED = RECEIVED + MINUTE;
  const ZONE: ZoneRead = { kind: 'zone', zone: SYDNEY };
  const WINDOW: WindowRead = { kind: 'window', window: DEFAULT_WINDOW, source: 'default' };
  const BASE: SwitchInput = {
    zone: ZONE,
    window: WINDOW,
    waiting: R13,
    selection: EMPTY_SELECTION,
    pointer: { dateMs: NOW - MINUTE, receivedAt: RECEIVED },
    elapsed: ELAPSED,
    lastAttempt: { kind: 'none' },
  };
  const decide = (changes: Partial<SwitchInput>) => decideSwitch({ ...BASE, ...changes });
  const counted = (key: ReleaseKey, deferrals: number): Selection => ({
    ...EMPTY_SELECTION,
    counts: [{ release: key, deferrals, stops: 0, demotions: 0, deviceDemotions: 0 }],
  });

  it('every condition holds: switch, on the API time carried forward', () => {
    expect(decide({})).toEqual({ kind: 'switch', release: R13, at: NOW });
  });

  it.each<[string, Partial<SwitchInput>, string]>([
    ['no zone', { zone: { kind: 'not_set' } }, 'zone_not_set'],
    ['an unknown zone', { zone: { kind: 'unknown' } }, 'zone_unknown'],
    ['no zone, nothing waiting', { zone: { kind: 'not_set' }, waiting: null }, 'zone_not_set'],
    [
      'a window file that is wrong',
      { window: { kind: 'invalid', reason: 'bad_file' } },
      'window_invalid',
    ],
    ['nothing waiting', { waiting: null }, 'nothing_waiting'],
    ['no pointer answer in this run', { pointer: null }, 'no_trusted_time'],
    [
      'a pointer answer older than 15 minutes',
      { elapsed: RECEIVED + POINTER_FRESH_MS + 1 },
      'pointer_stale',
    ],
    [
      'outside the window',
      { pointer: { dateMs: utc('2026-06-10T19:00:00'), receivedAt: RECEIVED } },
      'outside_window',
    ],
    ['resting', { selection: counted(R13, 10) }, 'resting'],
  ])('%s: hold (%s)', (_what, changes, reason) => {
    expect(decide(changes)).toEqual({ kind: 'hold', reason });
  });

  describe('the nightly browser restart at 03:30', () => {
    // The API's time is `text` (UTC) at the moment of the decision.
    const at = (text: string, zone: ZoneRead = ZONE) =>
      decide({ zone, pointer: { dateMs: utc(text) - MINUTE, receivedAt: RECEIVED } });

    it('is 03:30, and the longest trial is five verdict limits', () => {
      expect(NIGHTLY_RESTART).toBe(3 * 60 + 30);
      expect(LONGEST_TRIAL_MS).toBe(5 * 120_000);
    });

    it("is the image timer's time (tinnox-browser-nightly.timer)", async () => {
      const timer = await readFile(
        new URL(
          '../../../../infra/player-image/recipe/layer/tinnox-supervisor.d/customize.overlay/usr/lib/systemd/system/tinnox-browser-nightly.timer',
          import.meta.url,
        ),
        'utf8',
      );
      const at = /^OnCalendar=\*-\*-\* ([0-9]{2}):([0-9]{2}):00$/m.exec(timer);
      expect(at).not.toBeNull();
      expect(Number(at?.[1]) * 60 + Number(at?.[2])).toBe(NIGHTLY_RESTART);
    });

    it('holds from the longest trial and two minutes before it until 03:31, local time', () => {
      // Sydney in June is UTC+10: 03:30 local is 17:30 UTC the day before.
      expect(at('2026-06-10T17:17:59').kind).toBe('switch');
      expect(at('2026-06-10T17:18:00')).toEqual({ kind: 'hold', reason: 'nightly_restart' });
      expect(at('2026-06-10T17:30:00')).toEqual({ kind: 'hold', reason: 'nightly_restart' });
      expect(at('2026-06-10T17:30:59')).toEqual({ kind: 'hold', reason: 'nightly_restart' });
      expect(at('2026-06-10T17:31:00').kind).toBe('switch');
    });

    it("follows the device's zone and daylight saving", () => {
      // Perth is UTC+8 all year: 03:25 there is 19:25 UTC; 02:25 there is 18:25 UTC, which is
      // 04:25 in Sydney, past its restart.
      const perth: ZoneRead = { kind: 'zone', zone: PERTH };
      expect(at('2026-06-10T19:25:00', perth)).toEqual({ kind: 'hold', reason: 'nightly_restart' });
      expect(at('2026-06-10T18:25:00', perth).kind).toBe('switch');
      expect(at('2026-06-10T18:25:00').kind).toBe('switch');
      // Sydney in January is UTC+11: 03:25 local is 16:25 UTC.
      expect(nearNightlyRestart(utc('2026-01-10T16:25:00'), SYDNEY)).toBe(true);
      expect(nearNightlyRestart(utc('2026-01-10T17:25:00'), SYDNEY)).toBe(false);
    });

    it('holds before the attempt is spent', () => {
      expect(
        decide({
          pointer: { dateMs: utc('2026-06-10T17:20:00') - MINUTE, receivedAt: RECEIVED },
          lastAttempt: { kind: 'none' },
        }),
      ).toEqual({ kind: 'hold', reason: 'nightly_restart' });
    });
  });

  it('a pointer answer exactly 15 minutes old is still enough', () => {
    expect(decide({ elapsed: RECEIVED + POINTER_FRESH_MS })).toEqual({
      kind: 'switch',
      release: R13,
      at: NOW - MINUTE + POINTER_FRESH_MS,
    });
  });

  it('the resting rule is the release own count, and nine deferrals are not ten', () => {
    expect(decide({ selection: counted(R13, 9) }).kind).toBe('switch');
    expect(decide({ selection: counted(R14, 10) }).kind).toBe('switch');
    // A selection the supervisor could not read: the launcher still judges the request.
    expect(decide({ selection: null }).kind).toBe('switch');
  });

  it('20 hours after the last attempt, not one millisecond sooner', () => {
    expect(decide({ lastAttempt: { kind: 'at', at: NOW - ATTEMPT_SPACING_MS + 1 } })).toEqual({
      kind: 'hold',
      reason: 'spacing',
    });
    expect(decide({ lastAttempt: { kind: 'at', at: NOW - ATTEMPT_SPACING_MS } }).kind).toBe(
      'switch',
    );
  });

  it('a time earlier than the last attempt starts the 20 hours again from now', () => {
    const first = decide({ lastAttempt: { kind: 'at', at: NOW + 3 * HOUR } });
    expect(first).toEqual({ kind: 'hold', reason: 'attempt_reset', resetAttempt: NOW });
    // The attempt is now NOW. With a window of all but one minute of the day, 19 hours 59
    // minutes on is too soon, and 20 hours is not.
    const later = (ms: number) =>
      decide({
        window: { kind: 'window', window: window('00:00', '23:59'), source: 'file' },
        pointer: { dateMs: NOW - MINUTE + ms, receivedAt: RECEIVED },
        lastAttempt: { kind: 'at', at: NOW },
      });
    expect(later(ATTEMPT_SPACING_MS - MINUTE)).toEqual({ kind: 'hold', reason: 'spacing' });
    expect(later(ATTEMPT_SPACING_MS).kind).toBe('switch');
  });

  it('an attempt file that cannot be read starts the 20 hours again', () => {
    expect(decide({ lastAttempt: { kind: 'unreadable' } })).toEqual({
      kind: 'hold',
      reason: 'attempt_reset',
      resetAttempt: NOW,
    });
  });

  it('a Date that is not a time is no trusted time', () => {
    expect(decide({ pointer: { dateMs: Number.NaN, receivedAt: RECEIVED } })).toEqual({
      kind: 'hold',
      reason: 'no_trusted_time',
    });
  });
});

describe('nextWake', () => {
  const ZONE: ZoneRead = { kind: 'zone', zone: SYDNEY };
  const WINDOW: WindowRead = { kind: 'window', window: DEFAULT_WINDOW, source: 'default' };
  const ELAPSED = 1_000_000;
  const NEXT_CHECK = ELAPSED + CHECK_EVERY_MS;
  const at = (text: string) => ({ dateMs: utc(text), receivedAt: ELAPSED });
  const base = {
    elapsed: ELAPSED,
    nextCheck: NEXT_CHECK,
    waiting: true,
    zone: ZONE,
    window: WINDOW,
  };

  it('nothing waiting, no pointer, no zone or a wrong window: the regular check', () => {
    const pointer = at('2026-06-10T15:30:00'); // 01:30 AEST
    expect(nextWake({ ...base, waiting: false, pointer })).toBe(NEXT_CHECK);
    expect(nextWake({ ...base, pointer: null })).toBe(NEXT_CHECK);
    expect(nextWake({ ...base, zone: { kind: 'not_set' }, pointer })).toBe(NEXT_CHECK);
    expect(nextWake({ ...base, window: { kind: 'invalid', reason: 'bad_file' }, pointer })).toBe(
      NEXT_CHECK,
    );
  });

  it('a release waits: the window opening, when it comes before the regular check', () => {
    expect(nextWake({ ...base, pointer: at('2026-06-10T15:30:00') })).toBe(
      ELAPSED + 30 * MINUTE + OPENING_MARGIN_MS,
    );
    // Across the change of October: from 01:30 AEST, the window opens 30 minutes on, at 03:00.
    expect(nextWake({ ...base, pointer: at('2026-10-03T15:30:00') })).toBe(
      ELAPSED + 30 * MINUTE + OPENING_MARGIN_MS,
    );
    // Far from the window: the regular check comes first.
    expect(nextWake({ ...base, pointer: at('2026-06-10T03:00:00') })).toBe(NEXT_CHECK);
  });

  it('inside the window: every 15 minutes', () => {
    expect(nextWake({ ...base, pointer: at('2026-06-10T16:30:00') })).toBe(
      ELAPSED + WINDOW_CHECK_MS,
    );
  });
});

describe('the regular check', () => {
  it('is 60 minutes, give or take 10', () => {
    expect(regularDelay(0)).toBe(CHECK_EVERY_MS - CHECK_SPREAD_MS);
    expect(regularDelay(0.5)).toBe(CHECK_EVERY_MS);
    expect(regularDelay(0.999_999_9)).toBeLessThan(CHECK_EVERY_MS + CHECK_SPREAD_MS);
    expect(regularDelay(0.999_999_9)).toBeGreaterThan(CHECK_EVERY_MS + CHECK_SPREAD_MS - 1000);
  });
});

describe('the last attempt', () => {
  it('round-trips, and reads none and unreadable', async () => {
    expect(await readLastAttempt(dir)).toEqual({ kind: 'none' });
    await writeLastAttempt(dir, utc('2026-06-10T16:30:00'));
    expect(await readLastAttempt(dir)).toEqual({ kind: 'at', at: utc('2026-06-10T16:30:00') });
    await writeFile(join(dir, ATTEMPT_FILE), '{"at":1}\n');
    expect(await readLastAttempt(dir)).toEqual({ kind: 'unreadable' });
  });
});

// ---------------------------------------------------------------------------------------------
// The schedule with its timers.

/**
 * The schedule's clock with its timer fired by hand: one armed at a time, as the schedule keeps
 * it. The time is the test's own (`elapsed`).
 */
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
    /** When the armed timer fires, on the monotonic clock; null when none is armed. */
    armedAt: (): number | null => armed?.at ?? null,
    /** Takes the armed timer off, to fire it. */
    take: () => {
      const taken = armed;
      armed = null;
      return taken;
    },
    sets: () => count,
  };
}

describe('UpdateSchedule', () => {
  let clock = 0;
  let facts: ScheduleFacts = { waiting: null, pointer: null };
  // The API's time at monotonic 0: 23:00 AEST on 10 June 2026.
  const API_AT_ZERO = utc('2026-06-10T13:00:00');

  /** How often the schedule has read the facts, and the read that throws (none by default). */
  let factsReads = 0;
  let failFactsAt = -1;

  beforeEach(() => {
    clock = 0;
    facts = { waiting: null, pointer: null };
    factsReads = 0;
    failFactsAt = -1;
  });

  interface Options {
    readonly zone?: string | undefined;
    /** What step S1 answers; true by default. */
    readonly requestOk?: boolean;
    /** Whether a check gets a pointer answer from the API; true by default. */
    readonly pointer?: boolean;
    readonly times?: ScheduleTimes;
  }

  function make(options: Options = {}) {
    const manual = manualTimers(() => clock);
    const captured = captureLog();
    const checks: number[] = [];
    const requested: { release: ReleaseKey; attempt: unknown }[] = [];
    let switched = false;
    const schedule = new UpdateSchedule({
      updateDir: dir,
      check: async () => {
        checks.push(clock);
        if (options.pointer === false) return;
        facts = { ...facts, pointer: { dateMs: API_AT_ZERO + clock, receivedAt: clock } };
      },
      facts: () => {
        factsReads += 1;
        if (factsReads === failFactsAt) throw new RangeError('the facts failed');
        return facts;
      },
      requestTrial: async (release) => {
        requested.push({ release, attempt: await readLastAttempt(dir) });
        switched = options.requestOk ?? true;
        return switched;
      },
      log: captured.log,
      clock: manual.clock,
      random: () => 0.5,
      systemZone: () => ('zone' in options ? options.zone : SYDNEY),
      ...(options.times === undefined ? {} : { times: options.times }),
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
    return { schedule, manual, captured, checks, requested, fire };
  }

  const held = (captured: ReturnType<typeof captureLog>) =>
    captured
      .events()
      .filter((e) => e.event === 'update_switch_held')
      .map((e) => e['reason']);

  it('checks two minutes after start, then every 60 minutes give or take 10', async () => {
    const { schedule, checks, fire } = make();
    schedule.start();
    await fire(2);
    expect(checks).toEqual([FIRST_CHECK_MS, FIRST_CHECK_MS + CHECK_EVERY_MS]);
    expect(schedule.status()).toEqual({
      state: 'nothing_waiting',
      zone: SYDNEY,
      window: { start: '02:00', end: '05:00' },
    });
  });

  it('a release waits: a check when the window opens, and the switch', async () => {
    const { schedule, manual, checks, requested, fire } = make();
    facts = { waiting: R13, pointer: null };
    schedule.start();
    // 23:02, 00:02 and 01:02: regular checks, each before the window's opening.
    await fire(3);
    // 02:00 AEST is 3 hours after 23:00; the wake comes the margin after it.
    expect(manual.armedAt()).toBe(3 * HOUR + OPENING_MARGIN_MS);
    await fire();
    expect(checks.at(-1)).toBe(3 * HOUR + OPENING_MARGIN_MS);
    expect(requested).toEqual([
      // The attempt is on the disk before the request.
      { release: R13, attempt: { kind: 'at', at: API_AT_ZERO + 3 * HOUR + OPENING_MARGIN_MS } },
    ]);
    expect(schedule.status().state).toBe('switching');
    expect(manual.armedAt()).toBeNull();
  });

  it("takes the test limits' first check and window checks when given them", async () => {
    const times: ScheduleTimes = { firstCheckMs: 10_000, windowCheckMs: 5_000 };
    const { schedule, manual, requested, fire } = make({ requestOk: false, times });
    facts = { waiting: R13, pointer: null };
    schedule.start();
    expect(manual.armedAt()).toBe(10_000);
    // 23:00:10, 00:00:10 and 01:00:10: regular checks, then the opening, as with the design's
    // times.
    await fire(3);
    expect(manual.armedAt()).toBe(3 * HOUR + OPENING_MARGIN_MS);
    await fire();
    expect(requested).toHaveLength(1);
    // Inside the window: 5 s on, not 15 minutes.
    expect(manual.armedAt()).toBe(3 * HOUR + OPENING_MARGIN_MS + 5_000);
    expect(SCHEDULE_TIMES).toEqual({
      firstCheckMs: FIRST_CHECK_MS,
      windowCheckMs: WINDOW_CHECK_MS,
    });
  });

  it('a failed request: the attempt stands, and every later check that night holds', async () => {
    const { schedule, manual, requested, captured, fire } = make({ requestOk: false });
    facts = { waiting: R13, pointer: null };
    schedule.start();
    await fire(4);
    expect(requested).toHaveLength(1);
    // The regular check at 01:02 planned the next for 02:02; inside the window, 15 minutes on.
    expect(manual.armedAt()).toBe(FIRST_CHECK_MS + 3 * CHECK_EVERY_MS);
    await fire();
    expect(manual.armedAt()).toBe(FIRST_CHECK_MS + 3 * CHECK_EVERY_MS + WINDOW_CHECK_MS);
    // Every 15 minutes up to 04:32: all inside the window, all held.
    await fire(6);
    expect(requested).toHaveLength(1);
    expect(schedule.status().state).toBe('spacing');
    expect(held(captured)).toEqual(['outside_window', 'spacing']);
  });

  it('a resting release is not asked for', async () => {
    await writeSelection(dir, {
      ...EMPTY_SELECTION,
      counts: [{ release: R13, deferrals: 10, stops: 0, demotions: 0, deviceDemotions: 0 }],
    });
    const { schedule, requested, fire } = make();
    facts = { waiting: R13, pointer: null };
    schedule.start();
    await fire(6);
    expect(requested).toEqual([]);
    expect(schedule.status().state).toBe('resting');
  });

  it('no zone: never a switch, and the log and the status say so once', async () => {
    const { schedule, requested, captured, fire } = make({ zone: 'Etc/UTC' });
    facts = { waiting: R13, pointer: null };
    schedule.start();
    await fire(30);
    expect(requested).toEqual([]);
    expect(schedule.status()).toEqual({
      state: 'zone_not_set',
      zone: null,
      window: { start: '02:00', end: '05:00' },
    });
    expect(held(captured)).toEqual(['zone_not_set']);
  });

  it('no zone at all, and an unknown zone, the same', async () => {
    for (const zone of [undefined, 'Australia/Atlantis']) {
      const { schedule, requested, fire } = make({ zone });
      facts = { waiting: R13, pointer: null };
      clock = 0;
      schedule.start();
      await fire(30);
      schedule.stop();
      expect(requested).toEqual([]);
      expect(schedule.status().state).toBe(zone === undefined ? 'zone_not_set' : 'zone_unknown');
    }
  });

  it('no pointer answer in this run: no switch, inside the window or not', async () => {
    const { schedule, requested, checks, fire } = make({ pointer: false });
    facts = { waiting: R13, pointer: null };
    schedule.start();
    await fire(30);
    expect(requested).toEqual([]);
    expect(schedule.status().state).toBe('no_trusted_time');
    // Only the regular checks: with no time from the API there is no window to wait for.
    expect(checks[1]).toBe(FIRST_CHECK_MS + CHECK_EVERY_MS);
  });

  it('the window file moves the window', async () => {
    await writeFile(join(dir, WINDOW_FILE), '{"version":1,"start":"00:30","end":"01:30"}');
    const { schedule, requested, fire } = make();
    facts = { waiting: R13, pointer: null };
    schedule.start();
    // 23:02, 00:02, then the opening at 00:30.
    await fire(3);
    expect(requested).toEqual([
      { release: R13, attempt: { kind: 'at', at: API_AT_ZERO + 90 * MINUTE + OPENING_MARGIN_MS } },
    ]);
  });

  it('a release staged later: replan places the opening', async () => {
    await writeFile(join(dir, WINDOW_FILE), '{"version":1,"start":"23:30","end":"01:00"}');
    const { schedule, manual, fire } = make();
    schedule.start();
    await fire(); // 23:02, nothing waits
    expect(manual.armedAt()).toBe(FIRST_CHECK_MS + CHECK_EVERY_MS);
    facts = { ...facts, waiting: R13 };
    clock = 10 * MINUTE; // 23:10: the download finished
    await schedule.replan();
    expect(manual.armedAt()).toBe(30 * MINUTE + OPENING_MARGIN_MS);
  });

  it('a wake that cannot be placed is logged, and the regular check still comes', async () => {
    const { schedule, manual, captured, checks, fire } = make();
    schedule.start();
    await fire();
    // Each wake reads the facts twice: for the switch, then to place the next wake.
    failFactsAt = factsReads + 2;
    await fire();
    expect(
      captured
        .events()
        .filter((e) => e.event === 'update_schedule_failed')
        .map((e) => e['error']),
    ).toEqual(['RangeError']);
    // Still armed, for the regular check, and the check after it runs.
    expect(manual.armedAt()).toBe(FIRST_CHECK_MS + 2 * CHECK_EVERY_MS);
    await fire();
    expect(checks).toHaveLength(3);
  });

  it('replan never rejects: a fault in it is logged', async () => {
    const { schedule, captured, fire } = make();
    schedule.start();
    await fire();
    failFactsAt = factsReads + 1;
    await expect(schedule.replan()).resolves.toBeUndefined();
    expect(captured.events().filter((e) => e.event === 'update_schedule_failed')).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------
// Step S1.

describe('requestTrial (step S1)', () => {
  it('names the state file as state-file.ts does', () => {
    expect(STATE_FILE_NAME).toBe(STATE_FILE);
  });

  const REGISTRATION = contractRegistration();
  const ALIVE_AT = '2026-06-10T16:29:55.000Z';
  const playing = { last: (): AliveRecord => ({ state: 'playing', at: ALIVE_AT, ageMs: 5_000 }) };
  let stateDir: string;
  let updateDir: string;

  beforeEach(async () => {
    stateDir = join(dir, 'player', 'state');
    updateDir = join(dir, 'update');
    await mkdir(join(dir, 'player'));
    await mkdir(updateDir);
  });

  async function storeWith(records: Record<string, unknown> | null) {
    await mkdir(stateDir, { recursive: true, mode: 0o700 });
    if (records !== null) {
      await writeFile(join(stateDir, STATE_FILE), encodeStateFile(records), { mode: 0o600 });
    }
    const captured = captureLog();
    const unreadable = unreadableRecords(captured.log);
    const store = await FileStateStore.open(stateDir, { log: unreadable.log });
    return { store, unreadable, captured };
  }

  it('a paired device: the copy, the request with its baseline, the store closed, the exit', async () => {
    const active = { manifest: contractManifest(1), activatedAt: '2026-06-10T01:00:00.000Z' };
    const { store, unreadable, captured } = await storeWith({
      registration: REGISTRATION,
      activeVersion: active,
    });
    const exit = vi.fn();
    const ok = await requestTrial({
      release: R13,
      store,
      unreadable: unreadable.names(),
      alive: playing,
      readCopy: readStateCopy,
      stateDir,
      updateDir,
      exit,
      log: captured.log,
    });
    expect(ok).toBe(true);
    expect(exit).toHaveBeenCalledOnce();
    expect(await readRequest(updateDir)).toEqual({
      kind: 'note',
      note: {
        release: R13,
        baseline: {
          registration: { stored: true, id: REGISTRATION.registrationId },
          publication: { stored: true },
          alive: 'playing',
          unreadable: [],
        },
      },
    });
    const [kept, current] = await Promise.all([
      stat(join(stateDir, BEFORE_TRIAL_FILE)),
      stat(join(stateDir, STATE_FILE)),
    ]);
    expect(kept.ino).toBe(current.ino);
    await expect(store.getRegistration()).rejects.toThrow('closed');
    // Codes only: no registration id, no path.
    expect(captured.lines.join('')).not.toContain(REGISTRATION.registrationId);
    expect(captured.lines.join('')).not.toContain(dir);
  });

  it('a device with no registration, a page that fell silent and a record it could not read', async () => {
    const { store, unreadable, captured } = await storeWith({
      activeVersion: { manifest: { schemaVersion: 99 }, activatedAt: ALIVE_AT },
    });
    expect(unreadable.names()).toEqual(['activeVersion']);
    const ok = await requestTrial({
      release: R13,
      store,
      unreadable: unreadable.names(),
      alive: { last: () => ({ state: 'playing', at: ALIVE_AT, ageMs: 30_001 }) },
      readCopy: readStateCopy,
      stateDir,
      updateDir,
      exit: () => undefined,
      log: captured.log,
    });
    expect(ok).toBe(true);
    const request = await readRequest(updateDir);
    expect(request).toEqual({
      kind: 'note',
      note: {
        release: R13,
        baseline: {
          registration: { stored: false, id: null },
          publication: { stored: false },
          alive: 'silent',
          unreadable: ['activeVersion'],
        },
      },
    });
  });

  it('a page that never reported is silent', async () => {
    const { store, unreadable } = await storeWith({ registration: REGISTRATION });
    await requestTrial({
      release: R13,
      store,
      unreadable: unreadable.names(),
      alive: { last: () => null },
      readCopy: readStateCopy,
      stateDir,
      updateDir,
      exit: () => undefined,
      log: () => undefined,
    });
    const request = await readRequest(updateDir);
    expect(request.kind === 'note' && request.note.baseline.alive).toBe('silent');
  });

  it('the hard link is made before the request is written', async () => {
    const { store, unreadable } = await storeWith({ registration: REGISTRATION });
    const seen: string[] = [];
    await requestTrial({
      release: R13,
      store,
      unreadable: unreadable.names(),
      alive: playing,
      readCopy: readStateCopy,
      stateDir,
      updateDir,
      exit: () => seen.push('exit'),
      log: () => undefined,
      writeRequest: async (target: string, request: TrialRequest) => {
        const [kept, current] = await Promise.all([
          stat(join(stateDir, BEFORE_TRIAL_FILE)),
          stat(join(stateDir, STATE_FILE)),
        ]);
        seen.push(kept.ino === current.ino ? 'linked' : 'not linked');
        // The store is still open while the request is written.
        seen.push((await store.getRegistration()) === null ? 'no registration' : 'open');
        await writeRequest(target, request);
        seen.push('request');
      },
    });
    expect(seen).toEqual(['linked', 'open', 'request', 'exit']);
  });

  it('a copy left by an earlier trial is replaced', async () => {
    const { store, unreadable } = await storeWith({ registration: REGISTRATION });
    await writeFile(join(stateDir, BEFORE_TRIAL_FILE), 'an old copy');
    await requestTrial({
      release: R13,
      store,
      unreadable: unreadable.names(),
      alive: playing,
      readCopy: readStateCopy,
      stateDir,
      updateDir,
      exit: () => undefined,
      log: () => undefined,
    });
    expect(await readFile(join(stateDir, BEFORE_TRIAL_FILE))).toEqual(
      await readFile(join(stateDir, STATE_FILE)),
    );
  });

  it('no state file: no copy, and an old one is removed', async () => {
    const { store, unreadable } = await storeWith(null);
    await writeFile(join(stateDir, BEFORE_TRIAL_FILE), 'an old copy');
    const ok = await requestTrial({
      release: R13,
      store,
      unreadable: unreadable.names(),
      alive: playing,
      readCopy: readStateCopy,
      stateDir,
      updateDir,
      exit: () => undefined,
      log: () => undefined,
    });
    expect(ok).toBe(true);
    await expect(stat(join(stateDir, BEFORE_TRIAL_FILE))).rejects.toThrow();
    const request = await readRequest(updateDir);
    expect(request.kind === 'note' && request.note.baseline.registration).toEqual({
      stored: false,
      id: null,
    });
  });

  it('a request that cannot be written: no exit, the store stays open', async () => {
    const { store, unreadable, captured } = await storeWith({ registration: REGISTRATION });
    const exit = vi.fn();
    const ok = await requestTrial({
      release: R13,
      store,
      unreadable: unreadable.names(),
      alive: playing,
      readCopy: readStateCopy,
      stateDir,
      updateDir,
      exit,
      log: captured.log,
      writeRequest: async () => {
        throw Object.assign(new Error('no space'), { code: 'ENOSPC' });
      },
    });
    expect(ok).toBe(false);
    expect(exit).not.toHaveBeenCalled();
    expect(await store.getRegistration()).toEqual(REGISTRATION);
    expect(captured.events().at(-1)).toEqual(
      expect.objectContaining({ event: 'update_request_failed', step: 'request', code: 'ENOSPC' }),
    );
    expect(await readRequest(updateDir)).toEqual({ kind: 'none' });
    await store.close();
  });

  it('takes only what it needs of the store', async () => {
    await mkdir(stateDir);
    const calls: string[] = [];
    const store: TrialStateStore = {
      close: async () => {
        calls.push('close');
      },
    };
    await requestTrial({
      release: R13,
      store,
      unreadable: ['clock', 'clock'],
      alive: playing,
      readCopy: readStateCopy,
      stateDir,
      updateDir,
      exit: () => calls.push('exit'),
      log: () => undefined,
    });
    expect(calls).toEqual(['close', 'exit']);
    const request = await readRequest(updateDir);
    expect(request.kind === 'note' && request.note.baseline.unreadable).toEqual(['clock']);
  });

  it('the baseline is the copy: a store write while S1 runs cannot split them', async () => {
    const { store, unreadable } = await storeWith({ registration: REGISTRATION });
    // A store whose read of the publication is followed at once by a write of one, as a
    // publication that activates while S1 runs.
    const racing = Object.assign(Object.create(store) as FileStateStore, {
      getActive: async () => {
        const active = await store.getActive();
        await store.activate(REGISTRATION.registrationId, contractManifest(1), ALIVE_AT);
        return active;
      },
      close: () => store.close(),
    });
    const ok = await requestTrial({
      release: R13,
      store: racing,
      unreadable: unreadable.names(),
      alive: playing,
      readCopy: readStateCopy,
      stateDir,
      updateDir,
      exit: () => undefined,
      log: () => undefined,
    });
    expect(ok).toBe(true);
    const copy = readStateCopy(await readFile(join(stateDir, BEFORE_TRIAL_FILE)));
    const request = await readRequest(updateDir);
    expect(request.kind === 'note' && request.note.baseline).toMatchObject({
      registration: { stored: true, id: copy?.registration?.registrationId },
      publication: { stored: copy?.active },
    });
  });

  it('a copy the store cannot read: no request, and the store stays open', async () => {
    const { store, unreadable, captured } = await storeWith({ registration: REGISTRATION });
    const exit = vi.fn();
    const ok = await requestTrial({
      release: R13,
      store,
      unreadable: unreadable.names(),
      alive: playing,
      readCopy: () => null,
      stateDir,
      updateDir,
      exit,
      log: captured.log,
    });
    expect(ok).toBe(false);
    expect(exit).not.toHaveBeenCalled();
    expect(captured.events().at(-1)).toEqual(
      expect.objectContaining({ event: 'update_request_failed', step: 'baseline' }),
    );
    expect(await readRequest(updateDir)).toEqual({ kind: 'none' });
    expect(await store.getRegistration()).toEqual(REGISTRATION);
    await store.close();
  });
});
