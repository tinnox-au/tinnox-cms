// The update schedule (docs/linux-player-update-design.md, sections 5.1 step 1, 5.3, 6 step S1
// and 8): when the supervisor checks for a release, and when it asks the launcher to try the one
// that waits.
//
// The check. Two minutes after start, then every 60 minutes, give or take 10. While a release
// waits, also when the window opens and every 15 minutes inside it. A check is what the caller
// gives (the pointer and the download, pointer.ts and download.ts); this file only times it.
//
// The switch. A trial is asked for at the first check at which all of these hold:
//   - the device has a time zone: the system's, as Intl reports it. None, or UTC (what an image
//     with no zone set reports), or one Intl does not know: never, and the status and the log say
//     so. There is no fallback to UTC, which is midday in Australia;
//   - the window file, if there is one, can be read (below);
//   - a release waits, and it is not resting (it used its deferrals, selection.ts);
//   - the API answered a pointer request in this run of the supervisor, in the last 15 minutes.
//     Its `Date`, carried on the monotonic clock, is the only time used here: not the system
//     clock, not the page's estimate (step 16), not a file host's `Date`;
//   - on that time, the device is inside the window;
//   - on that time, no trial could still run at the image's nightly browser restart (03:30 local,
//     NIGHTLY_RESTART): not from the longest trial and a margin before it until 03:31. The
//     restart knows nothing of a trial, and a black screen in the middle of one could fail a
//     good release for good (U8);
//   - the wait since the last attempt has passed, on that time: 20 hours, or 30 minutes after the
//     waiting release's first deferral, when it was a trial cut off or stopped (the short wait,
//     below). A time earlier than the last attempt starts the wait again from now, so a clock
//     that jumped is never a dead end.
// The attempt is written before the request (attempt.json, below), so a request that fails, or a
// trial that ends in any way, waits like one that succeeded: the wait is the one the selection
// gives at the next check, and that is 20 hours in every case but the one below.
//
// The short wait (design section 13.4). A trial that a power cut or a stop of the launcher cut
// short judged nothing, so the release is asked for again 30 minutes after that attempt, once,
// and only when that cut is the release's first deferral of any kind.
// The wait is 30 minutes only when all four of these hold, and 20 hours in every other case:
//   1. the launcher's selection was read from its current file, and it names no trial and no
//      release waiting on a restored release's verdict;
//   2. its last result is `cut_off` or `stopped`;
//   3. that result's sequence is the waiting release's;
//   4. the waiting release's own count of deferrals, found by its sequence and manifest hash, is
//      exactly 1.
// "Its current file": when `selection.json` cannot be read, `readSelection` gives the generation
// before it (`selection.json.previous`). That one still serves the resting rule, as before, and
// never the short wait: while the launcher owes the write of a trial's end, the current file is
// the trial's start, and the generation before it is the first cut with its count of 1, which
// would give the short wait a second time.
// The count is the cap. Only the launcher writes it, it goes up at every deferral, and a count the
// supervisor cannot find reads as 0: so "exactly 1", not "under 2". After a trial that started
// from a request made at the short wait the current file names that trial, or a release that
// waits on a restored release's verdict (the trial failed; its last result is `failed`), or the
// count is 2, or the release waits no more, and the next request waits 20 hours. A request that
// starts no trial leaves the selection as it was, and is made again a short wait later. The cause
// of a cut is not judged: the release on trial can cause one itself. The short wait shortens no
// other condition of the list above: a retry that falls due outside the window or near the
// nightly restart waits for them.
// Known limit (design 13.4, "What the cap bounds"; not decided): that holds while the launcher's
// own start reads the current file. A launcher that cannot read it at its start takes the
// generation before it, records no cut of the trial that started from the short wait, and
// its next write makes the first cut the current file again: the short wait a second time. It
// takes a storage fault at a power cut, and nothing this file reads tells the two apart.
//
// The window file. The launcher passes no new setting to the supervisor (src/launcher/child.ts),
// so a window other than the default comes from a file on the data partition that the device's
// setup writes (the image's first-boot setup, step 14): `<update dir>/window.json`, on a device
// `/data/update/window.json`. Plain JSON, at most 256 bytes, exactly
//   {"version":1,"start":"HH:MM","end":"HH:MM"}
// in local time, 24-hour, two digits each. The window runs from `start` up to but not including
// `end`; an `end` before `start` crosses midnight. It must be at least 30 minutes long, so two
// checks fit in it. No file: 02:00 to 05:00. A file that is not exactly that: no switch until it
// is fixed (`window_invalid`), as a wrong window could switch a screen in the middle of the day.
// The file is read at every check, so a change needs no restart.
//
// Step S1, the request itself, is trial-request.ts: the schedule only decides when, and calls
// what it is given (`ScheduleParts.requestTrial`).
//
// Two parts, like the watchdog: pure functions that take the time, the zone and the facts as
// arguments (`decideSwitch`, `attemptSpacing`, `nextWake`, the window), and `UpdateSchedule`,
// which feeds them the clock and the files and carries out what they return through injected
// parts.
//
// One clock. The pointer's answer is stamped with the time it arrived on the downloader's clock,
// and the freshness rule subtracts that stamp from the schedule's time: the schedule is given
// that same clock (`ScheduleParts.clock`, the downloader's), and has no default of its own.
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Log } from '../log.ts';
import type { UpdateClock } from './clock.ts';
import { TRIAL_LIMIT_FACTOR, TRIAL_LIMITS } from './keyset.ts';
import type { TrustedTime } from './pointer.ts';
import { errorCode, isPlainObject } from './release.ts';
import {
  encodeRecordFile,
  readGeneration,
  readSelection,
  writeAtomically,
  type SelectionRead,
} from './selection-files.ts';
import { countsOf, isResting, type ReleaseKey, type Selection } from './selection.ts';

const MINUTE_MS = 60_000;

/** The first check, after the supervisor's start. */
export const FIRST_CHECK_MS = 2 * MINUTE_MS;
/** Then every CHECK_EVERY_MS, give or take CHECK_SPREAD_MS. */
export const CHECK_EVERY_MS = 60 * MINUTE_MS;
export const CHECK_SPREAD_MS = 10 * MINUTE_MS;
/** While a release waits: a check this often inside the window. */
export const WINDOW_CHECK_MS = 15 * MINUTE_MS;

/**
 * The two waits a test may shorten: the first check and the checks inside the window. Only the
 * launcher's test limits shorten them (updater.ts, testScheduleOf); a device runs these.
 */
export interface ScheduleTimes {
  readonly firstCheckMs: number;
  readonly windowCheckMs: number;
}
export const SCHEDULE_TIMES: ScheduleTimes = {
  firstCheckMs: FIRST_CHECK_MS,
  windowCheckMs: WINDOW_CHECK_MS,
};
/** A pointer answer older than this is not enough to switch (section 8). */
export const POINTER_FRESH_MS = 15 * MINUTE_MS;
/** No attempt sooner than this after the last, on the API's time, in every case but one. */
export const ATTEMPT_SPACING_MS = 20 * 60 * MINUTE_MS;
/**
 * The short wait (design 13.4): after the waiting release's first deferral, when it was a trial
 * cut off or stopped, and only then (attemptSpacing). It must stay well above the launcher's
 * demotion window (10 minutes, frozen in the image): a request the launcher cannot read ends the
 * supervisor, and ends that close together would demote the current release.
 */
export const RETRY_SPACING_MS = 30 * MINUTE_MS;
/**
 * The wake at the window's opening comes this much after it: the next pointer's `Date` has whole
 * seconds and a network on its way, so it can read a little earlier than the time it was planned
 * on.
 */
export const OPENING_MARGIN_MS = 5_000;
/**
 * The image's nightly browser restart, in minutes of the local day: `tinnox-browser-nightly.timer`
 * (OnCalendar 03:30, infra/player-image/README.md, "The nightly restart"). schedule.test.ts reads
 * the timer file and holds the two equal.
 */
export const NIGHTLY_RESTART = 3 * 60 + 30;
/** The longest trial: the launcher's verdict limit at the most a key set may raise it (design 13). */
export const LONGEST_TRIAL_MS = TRIAL_LIMITS.verdictLimitMs * TRIAL_LIMIT_FACTOR;
/** Before it: the time from the request to the trial's start, and clocks a little apart. */
export const NIGHTLY_MARGIN_MS = 2 * MINUTE_MS;
/** After it: the restart itself, which takes a few seconds. */
export const NIGHTLY_AFTER_MS = MINUTE_MS;

// ---------------------------------------------------------------------------------------------
// The time zone.

export type ZoneRead =
  | { readonly kind: 'zone'; readonly zone: string }
  | { readonly kind: 'not_set' }
  | { readonly kind: 'unknown' };

/** The system's zone as Intl reports it: undefined when the process could not find one. */
export const systemZone = (): string | undefined =>
  Intl.DateTimeFormat().resolvedOptions().timeZone;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterOf(zone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(zone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hour: 'numeric',
      minute: 'numeric',
      hourCycle: 'h23',
    });
    formatters.set(zone, formatter);
  }
  return formatter;
}

/**
 * The zone to switch in. Intl names every alias of UTC `UTC`; an image with no zone set reports
 * one of them (or nothing, or `Etc/Unknown`), so UTC counts as not set (design 5.3).
 */
export function resolveZone(name: string | undefined): ZoneRead {
  if (name === undefined || name === '' || name === 'Etc/Unknown') return { kind: 'not_set' };
  let zone: string;
  try {
    zone = formatterOf(name).resolvedOptions().timeZone;
  } catch {
    return { kind: 'unknown' };
  }
  // shortcut: a zone Intl reports as UTC counts as not set, so a site that really runs on UTC
  // never switches; read the zone from a setting the installer writes if a site ever needs UTC.
  return zone === 'UTC' ? { kind: 'not_set' } : { kind: 'zone', zone };
}

/** The local minute of the day, 0 to 1439, at `ms` in `zone` (a zone resolveZone accepted). */
export function localMinute(ms: number, zone: string): number {
  let hour = -1;
  let minute = -1;
  for (const part of formatterOf(zone).formatToParts(ms)) {
    if (part.type === 'hour') hour = Number(part.value);
    if (part.type === 'minute') minute = Number(part.value);
  }
  if (!(hour >= 0 && hour < 24 && minute >= 0 && minute < 60)) {
    throw new Error('the local time could not be read');
  }
  return hour * 60 + minute;
}

// ---------------------------------------------------------------------------------------------
// The window.

/** Minutes of the local day: from `start` up to but not including `end`. */
export interface UpdateWindow {
  readonly start: number;
  readonly end: number;
}

export const DEFAULT_WINDOW: UpdateWindow = { start: 2 * 60, end: 5 * 60 };
export const WINDOW_FILE = 'window.json';
export const WINDOW_MAX_BYTES = 256;
export const WINDOW_MIN_MINUTES = 30;
const DAY_MINUTES = 24 * 60;
const CLOCK_TIME = /^([01][0-9]|2[0-3]):([0-5][0-9])$/;

export type WindowRead =
  | { readonly kind: 'window'; readonly window: UpdateWindow; readonly source: 'file' | 'default' }
  | { readonly kind: 'invalid'; readonly reason: 'not_a_file' | 'too_large' | 'bad_file' | 'io' };

function minuteOf(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = CLOCK_TIME.exec(value);
  return match === null ? null : Number(match[1]) * 60 + Number(match[2]);
}

/** The window in the bytes of a window file, or null when they are not exactly the format. */
export function parseWindow(bytes: Uint8Array): UpdateWindow | null {
  if (bytes.byteLength > WINDOW_MAX_BYTES) return null;
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
  if (!isPlainObject(value)) return null;
  const keys = Object.keys(value).sort();
  if (keys.join(',') !== 'end,start,version' || value['version'] !== 1) return null;
  const start = minuteOf(value['start']);
  const end = minuteOf(value['end']);
  if (start === null || end === null) return null;
  const length = (end - start + DAY_MINUTES) % DAY_MINUTES;
  return length >= WINDOW_MIN_MINUTES ? { start, end } : null;
}

/** Reads `<updateDir>/window.json` with lstat first: a link or a directory is not read. */
export async function readWindow(updateDir: string): Promise<WindowRead> {
  const path = join(updateDir, WINDOW_FILE);
  try {
    const info = await lstat(path);
    if (!info.isFile()) return { kind: 'invalid', reason: 'not_a_file' };
    if (info.size > WINDOW_MAX_BYTES) return { kind: 'invalid', reason: 'too_large' };
    const window = parseWindow(await readFile(path));
    return window === null
      ? { kind: 'invalid', reason: 'bad_file' }
      : { kind: 'window', window, source: 'file' };
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return { kind: 'window', window: DEFAULT_WINDOW, source: 'default' };
    }
    return { kind: 'invalid', reason: 'io' };
  }
}

const DAY_MS = DAY_MINUTES * MINUTE_MS;

/**
 * True when a trial asked for at `ms` could still run at the nightly restart: from
 * LONGEST_TRIAL_MS and NIGHTLY_MARGIN_MS before 03:30 local time up to NIGHTLY_AFTER_MS after.
 */
export function nearNightlyRestart(ms: number, zone: string): boolean {
  // Zones today are whole minutes off UTC, so the seconds are the UTC ones.
  const local = localMinute(ms, zone) * MINUTE_MS + (((ms % MINUTE_MS) + MINUTE_MS) % MINUTE_MS);
  const restart = NIGHTLY_RESTART * MINUTE_MS;
  const before = (restart - local + DAY_MS) % DAY_MS;
  const after = (local - restart + DAY_MS) % DAY_MS;
  return before <= LONGEST_TRIAL_MS + NIGHTLY_MARGIN_MS || after < NIGHTLY_AFTER_MS;
}

export function inWindow(ms: number, zone: string, window: UpdateWindow): boolean {
  const minute = localMinute(ms, zone);
  return window.start < window.end
    ? minute >= window.start && minute < window.end
    : minute >= window.start || minute < window.end;
}

const SCAN_STEP_MS = 15 * MINUTE_MS;
const SCAN_SPAN_MS = 48 * 60 * MINUTE_MS;

/**
 * The first whole minute at or after `ms` that is inside the window, within the next 48 hours;
 * null when there is none. A window that falls in a daylight-saving gap is gone for that day and
 * opens the day after.
 * Found on the zone's own rules, so a change of offset in between is no special case: steps of
 * 15 minutes find the first one inside (a window is at least 30 minutes long), then the minute.
 */
export function nextOpening(ms: number, zone: string, window: UpdateWindow): number | null {
  const first = Math.ceil(ms / MINUTE_MS) * MINUTE_MS;
  if (inWindow(first, zone, window)) return first;
  let outside = first;
  for (let at = first + SCAN_STEP_MS; at <= first + SCAN_SPAN_MS; at += SCAN_STEP_MS) {
    if (!inWindow(at, zone, window)) {
      outside = at;
      continue;
    }
    // The opening is in (outside, at]: halve it to the minute.
    let low = outside;
    let high = at;
    while (high - low > MINUTE_MS) {
      const middle = low + Math.floor((high - low) / 2 / MINUTE_MS) * MINUTE_MS;
      if (inWindow(middle, zone, window)) high = middle;
      else low = middle;
    }
    return high;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// The trusted time.

export type { TrustedTime };

/**
 * The API's time now: its last `Date` (pointer.ts, TrustedTime), carried forward on the clock
 * the answer was stamped on.
 */
export const trustedNow = (time: TrustedTime, elapsed: number): number =>
  time.dateMs + Math.max(0, elapsed - time.receivedAt);

// ---------------------------------------------------------------------------------------------
// The last attempt.

export const ATTEMPT_FILE = 'attempt.json';
const ATTEMPT_FORMAT = 'tinnox-player-attempt';
const ATTEMPT_MAX_BYTES = 1024;

export type LastAttempt =
  | { readonly kind: 'none' }
  | { readonly kind: 'at'; readonly at: number }
  | { readonly kind: 'unreadable' };

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** `<updateDir>/attempt.json`: the API's time of the last attempt, the supervisor's own file. */
export async function readLastAttempt(updateDir: string): Promise<LastAttempt> {
  const generation = await readGeneration(
    join(updateDir, ATTEMPT_FILE),
    ATTEMPT_FORMAT,
    ATTEMPT_MAX_BYTES,
  );
  if (generation.kind === 'absent') return { kind: 'none' };
  if (generation.kind === 'unreadable') return { kind: 'unreadable' };
  const { value } = generation;
  if (!isPlainObject(value) || Object.keys(value).join(',') !== 'at' || !isTime(value['at'])) {
    return { kind: 'unreadable' };
  }
  return { kind: 'at', at: value['at'] };
}

export async function writeLastAttempt(updateDir: string, at: number): Promise<void> {
  if (!isTime(at)) throw new RangeError('the attempt time must be a time in milliseconds');
  await writeAtomically({
    dir: updateDir,
    name: ATTEMPT_FILE,
    bytes: encodeRecordFile(ATTEMPT_FORMAT, { at }),
  });
}

// ---------------------------------------------------------------------------------------------
// The decision.

/** Why no trial is asked for now: a code for the status and the log. */
export type HoldReason =
  | 'zone_not_set'
  | 'zone_unknown'
  | 'window_invalid'
  | 'nothing_waiting'
  | 'resting'
  | 'no_trusted_time'
  | 'pointer_stale'
  | 'outside_window'
  /** A trial could still run at the nightly browser restart (NIGHTLY_RESTART). */
  | 'nightly_restart'
  | 'spacing'
  /** The time reads earlier than the last attempt, or that attempt could not be read. */
  | 'attempt_reset';

/**
 * Where a selection was read from (selection-files.ts, readSelection): `file` is the current
 * file, `previous` the generation before it, read because the current file could not be, and
 * `lost` neither.
 */
export type SelectionSource = SelectionRead['source'];

/** What the switch takes of a read of the selection. */
export type SelectionSeen = Pick<SelectionRead, 'selection' | 'source'>;

export interface SwitchInput {
  readonly zone: ZoneRead;
  readonly window: WindowRead;
  /** The release staged and waiting, or null. */
  readonly waiting: ReleaseKey | null;
  /** The launcher's selection as the supervisor read it; null when it could not. */
  readonly selection: Selection | null;
  /** Where that selection was read from. Only `file` can give the short wait (attemptSpacing). */
  readonly selectionSource: SelectionSource;
  /** The last pointer answer of this run, or null when there was none. */
  readonly pointer: TrustedTime | null;
  /** The monotonic clock now. */
  readonly elapsed: number;
  readonly lastAttempt: LastAttempt;
}

export type SwitchDecision =
  /**
   * Write `at` as the last attempt, then ask for a trial of `release`. `waitMs` is the wait since
   * the last attempt that this decision was made under (attemptSpacing), also when there was no
   * attempt to wait from: it is the wait the next check finds if the request starts no trial.
   */
  | {
      readonly kind: 'switch';
      readonly release: ReleaseKey;
      readonly at: number;
      readonly waitMs: number;
    }
  /**
   * No trial now. With `resetAttempt`, write it as the last attempt: the wait starts again from
   * it, and its length is the one each later check works out. `waitMs` comes with `spacing` and
   * with no other reason: the wait that applies, ATTEMPT_SPACING_MS or RETRY_SPACING_MS.
   */
  | {
      readonly kind: 'hold';
      readonly reason: HoldReason;
      readonly resetAttempt?: number;
      readonly waitMs?: number;
    };

const hold = (reason: HoldReason): SwitchDecision => ({ kind: 'hold', reason });

/**
 * The wait since the last attempt before `waiting` may be asked for again (design 13.4):
 * RETRY_SPACING_MS when the selection's current file shows that this release's one deferral is a
 * trial that was cut off or stopped, ATTEMPT_SPACING_MS in every other case. Written as the one
 * case that gives the short wait, so anything it does not name (a selection that could not be
 * read or was read from the generation before, a result or a count of another release, a count
 * that was lost) is the long one.
 */
export function attemptSpacing(
  selection: Selection | null,
  source: SelectionSource,
  waiting: ReleaseKey,
): number {
  if (selection === null) return ATTEMPT_SPACING_MS;
  // Only the current file. The generation before it is at least one write behind. While the
  // launcher owes the write of the end of a trial that started from the short wait, the current
  // file names that trial and the generation before it is the first cut: a count of 1, no trial.
  // Read in the current file's place, it would give the short wait again.
  if (source !== 'file') return ATTEMPT_SPACING_MS;
  // A selection that names a trial does not say how that trial ended; one that names a pending
  // release has a last result of `failed` with the launcher as frozen, and the rule does not rest
  // on that.
  if (selection.trial !== null || selection.pending !== null) return ATTEMPT_SPACING_MS;
  const { last } = selection;
  if (last === null) return ATTEMPT_SPACING_MS;
  if (last.result !== 'cut_off' && last.result !== 'stopped') return ATTEMPT_SPACING_MS;
  // The last result holds a sequence only. The count is held by sequence and manifest hash, and a
  // trial's start sets every other release's deferrals to 0: a count of exactly 1 beside a cut of
  // this sequence is this release's own cut. One the supervisor cannot find reads as 0.
  if (last.sequence !== waiting.sequence) return ATTEMPT_SPACING_MS;
  return countsOf(selection, waiting).deferrals === 1 ? RETRY_SPACING_MS : ATTEMPT_SPACING_MS;
}

export function decideSwitch(input: SwitchInput): SwitchDecision {
  const { zone, window, waiting, selection, selectionSource, pointer, elapsed, lastAttempt } =
    input;
  // What the device's configuration lacks comes first: the status says it whether or not a
  // release waits.
  if (zone.kind === 'not_set') return hold('zone_not_set');
  if (zone.kind === 'unknown') return hold('zone_unknown');
  if (window.kind === 'invalid') return hold('window_invalid');
  if (waiting === null) return hold('nothing_waiting');
  // The resting rule takes the selection from either generation.
  if (selection !== null && isResting(selection, waiting)) return hold('resting');
  if (pointer === null) return hold('no_trusted_time');
  if (elapsed - pointer.receivedAt > POINTER_FRESH_MS) return hold('pointer_stale');
  const now = trustedNow(pointer, elapsed);
  if (!Number.isSafeInteger(Math.floor(now)) || now < 0) return hold('no_trusted_time');
  if (!inWindow(now, zone.zone, window.window)) return hold('outside_window');
  if (nearNightlyRestart(now, zone.zone)) return hold('nightly_restart');
  const at = Math.floor(now);
  if (lastAttempt.kind === 'unreadable' || (lastAttempt.kind === 'at' && lastAttempt.at > at)) {
    return { kind: 'hold', reason: 'attempt_reset', resetAttempt: at };
  }
  // The spacing: every hold above is decided first, and the short wait shortens none of them.
  const waitMs = attemptSpacing(selection, selectionSource, waiting);
  if (lastAttempt.kind === 'at' && at - lastAttempt.at < waitMs) {
    return { kind: 'hold', reason: 'spacing', waitMs };
  }
  return { kind: 'switch', release: waiting, at, waitMs };
}

export interface WakeInput {
  readonly elapsed: number;
  /** The monotonic time of the next regular check. */
  readonly nextCheck: number;
  readonly waiting: boolean;
  readonly zone: ZoneRead;
  readonly window: WindowRead;
  readonly pointer: TrustedTime | null;
  /** WINDOW_CHECK_MS unless the launcher's test limits shortened it. */
  readonly windowCheckMs?: number;
}

/**
 * The monotonic time of the next check: the regular one, or, while a release waits, the window's
 * opening or 15 minutes on inside it. Without a pointer answer the window cannot be placed, and
 * the regular check asks for one.
 */
export function nextWake(input: WakeInput): number {
  const { elapsed, nextCheck, waiting, zone, window, pointer } = input;
  const windowCheckMs = input.windowCheckMs ?? WINDOW_CHECK_MS;
  if (!waiting || zone.kind !== 'zone' || window.kind !== 'window' || pointer === null) {
    return nextCheck;
  }
  const now = trustedNow(pointer, elapsed);
  if (inWindow(now, zone.zone, window.window)) {
    return Math.min(nextCheck, elapsed + windowCheckMs);
  }
  const opening = nextOpening(now, zone.zone, window.window);
  if (opening === null) return nextCheck;
  return Math.min(nextCheck, elapsed + (opening - now) + OPENING_MARGIN_MS);
}

/** The delay to the regular check after this one: 60 minutes, give or take 10. */
export const regularDelay = (random: number): number =>
  CHECK_EVERY_MS -
  CHECK_SPREAD_MS +
  Math.floor(Math.min(Math.max(random, 0), 1) * 2 * CHECK_SPREAD_MS);

// ---------------------------------------------------------------------------------------------
// The timers.

/** What the caller knows after a check. */
export interface ScheduleFacts {
  /** The release staged and waiting (download.ts), or null. */
  readonly waiting: ReleaseKey | null;
  /** The last pointer answer of this run (pointer.ts), or null. */
  readonly pointer: TrustedTime | null;
}

export interface ScheduleParts {
  readonly updateDir: string;
  /**
   * The clock the pointer's answers are stamped on: the downloader's (`Downloader.clock`). The
   * times and the timer are its.
   */
  readonly clock: UpdateClock;
  /** Fetches the pointer and moves the download on. Should not reject; a rejection is logged. */
  readonly check: () => Promise<void>;
  readonly facts: () => ScheduleFacts;
  /** Step S1 for `release` (requestTrial): true when the process is on its way out. */
  readonly requestTrial: (release: ReleaseKey) => Promise<boolean>;
  /** The journal and update.log. */
  readonly log: Log;
  /** In [0, 1): the spread of the regular check. */
  readonly random?: () => number;
  readonly systemZone?: () => string | undefined;
  /** `readSelection` of selection-files.ts unless a test gives its own. */
  readonly readSelection?: (updateDir: string) => Promise<SelectionSeen>;
  /** SCHEDULE_TIMES unless the launcher's test limits shortened them. */
  readonly times?: ScheduleTimes;
}

/** For the status route: why the device does not switch now. */
export interface ScheduleStatus {
  /** `switching` once the request is written; otherwise the hold reason of the last check. */
  readonly state: HoldReason | 'switching' | 'not_checked';
  /** The zone the window is read in, or null when there is none. */
  readonly zone: string | null;
  readonly window: { readonly start: string; readonly end: string } | null;
}

const clockTime = (minute: number): string =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

/** With nothing waiting the selection is not read. */
const NOT_READ: SelectionSeen = { selection: null, source: 'lost' };

export class UpdateSchedule {
  readonly #parts: ScheduleParts;
  readonly #elapsed: () => number;
  readonly #random: () => number;
  readonly #zone: ZoneRead;
  readonly #times: ScheduleTimes;
  /** Cancels the armed timer; null when none is armed. */
  #timer: (() => void) | null = null;
  #nextCheck = 0;
  #running = false;
  #stopped = false;
  /** A release was staged while a wake or a replan was deciding: it decides once more. */
  #staged = false;
  #window: WindowRead | null = null;
  #state: ScheduleStatus['state'] = 'not_checked';
  /** The `waitMs` of the last `spacing` line in the log; null while the state is another. */
  #loggedWaitMs: number | null = null;

  constructor(parts: ScheduleParts) {
    this.#parts = parts;
    this.#elapsed = () => parts.clock.now();
    this.#random = parts.random ?? Math.random;
    this.#times = parts.times ?? SCHEDULE_TIMES;
    // Read once: the process keeps the zone it started with.
    this.#zone = resolveZone((parts.systemZone ?? systemZone)());
  }

  /** The first check comes FIRST_CHECK_MS from now. */
  start(): void {
    this.#nextCheck = this.#elapsed() + this.#times.firstCheckMs;
    this.#arm(this.#nextCheck);
  }

  stop(): void {
    this.#stopped = true;
    this.#disarm();
  }

  status(): ScheduleStatus {
    const window = this.#window;
    return {
      state: this.#state,
      zone: this.#zone.kind === 'zone' ? this.#zone.zone : null,
      window:
        window === null || window.kind !== 'window'
          ? null
          : { start: clockTime(window.window.start), end: clockTime(window.window.end) },
    };
  }

  /**
   * A download has finished and a release now waits (also one that was found already staged, just
   * after a check): the switch is decided now, on what the last check brought, and the next check
   * placed again. The switch comes at the first moment its conditions hold (design section 8), so
   * a release staged inside the window does not wait for the next check there. No new pointer is
   * asked for: an answer older than POINTER_FRESH_MS holds the switch (`pointer_stale`), and the
   * wake placed here asks. While a wake is deciding, it is told to decide once more. Never
   * rejects: its caller is an event of the downloader, with nobody to catch.
   */
  async replan(): Promise<void> {
    if (this.#stopped) return;
    if (this.#running) {
      this.#staged = true;
      return;
    }
    this.#running = true;
    try {
      if (await this.#decide()) {
        // The check that was armed is not needed any more.
        this.stop();
        return;
      }
    } catch (error) {
      this.#failed(error);
    } finally {
      this.#running = false;
    }
    this.#settle();
  }

  #arm(at: number): void {
    this.#disarm();
    if (this.#stopped) return;
    this.#timer = this.#parts.clock.timer(Math.max(0, at - this.#elapsed()), () => {
      this.#timer = null;
      // #wake catches what it can; this is for what it could not even log.
      this.#wake().catch(() => undefined);
    });
  }

  #disarm(): void {
    this.#timer?.();
    this.#timer = null;
  }

  /** A fault of the schedule's own: logged, and never thrown on. */
  #failed(error: unknown): void {
    try {
      this.#parts.log('update_schedule_failed', {
        error: error instanceof Error ? error.name : 'unknown',
        code: errorCode(error),
      });
    } catch {
      // The log's trouble changes nothing here.
    }
  }

  #plan(): void {
    const facts = this.#parts.facts();
    this.#arm(
      nextWake({
        elapsed: this.#elapsed(),
        nextCheck: this.#nextCheck,
        waiting: facts.waiting !== null,
        zone: this.#zone,
        window: this.#window ?? { kind: 'window', window: DEFAULT_WINDOW, source: 'default' },
        pointer: facts.pointer,
        windowCheckMs: this.#times.windowCheckMs,
      }),
    );
  }

  async #wake(): Promise<void> {
    if (this.#stopped || this.#running) return;
    this.#running = true;
    try {
      if (this.#elapsed() >= this.#nextCheck) {
        this.#nextCheck = this.#elapsed() + regularDelay(this.#random());
      }
      try {
        await this.#parts.check();
      } catch (error) {
        this.#parts.log('update_check_failed', {
          error: error instanceof Error ? error.name : 'unknown',
        });
      }
      if (this.#stopped) return;
      if (await this.#decide()) {
        this.#stopped = true;
        return;
      }
    } catch (error) {
      // A fault of the schedule's own reads: logged, and the next check is planned all the same.
      this.#failed(error);
    } finally {
      this.#running = false;
    }
    this.#settle();
  }

  /**
   * After a decision that did not switch: places the next wake, unless a release was staged in the
   * moment between the decision's last look and its end, which decides once more (replan places
   * the wake itself).
   */
  #settle(): void {
    if (this.#staged && !this.#stopped) void this.replan();
    else this.#place();
  }

  /** Places the next wake, unless the schedule has stopped. */
  #place(): void {
    if (this.#stopped) return;
    try {
      this.#plan();
    } catch (error) {
      // The wake could not be placed (the facts or the zone's rules threw): the regular check
      // still comes, so one fault does not end every later check. Left to reject, it would end
      // the supervisor, and the launcher counts that end toward a demotion.
      this.#failed(error);
      this.#arm(this.#nextCheck);
    }
  }

  /**
   * Decides the switch, and once more for each release staged while it was deciding: the facts
   * are read early in a decision, and a release staged a moment later would otherwise wait for
   * the next check. True when the request is written and the process is on its way out.
   */
  async #decide(): Promise<boolean> {
    do {
      this.#staged = false;
      if (await this.#trySwitch()) return true;
    } while (this.#staged && !this.#stopped);
    return false;
  }

  /** True when the request is written and the process is on its way out. */
  async #trySwitch(): Promise<boolean> {
    const { updateDir } = this.#parts;
    this.#window = await readWindow(updateDir);
    const facts = this.#parts.facts();
    const seen =
      facts.waiting === null
        ? NOT_READ
        : await (this.#parts.readSelection ?? readSelection)(updateDir);
    const decision = decideSwitch({
      zone: this.#zone,
      window: this.#window,
      waiting: facts.waiting,
      selection: seen.selection,
      selectionSource: seen.source,
      pointer: facts.pointer,
      elapsed: this.#elapsed(),
      lastAttempt: await readLastAttempt(updateDir),
    });
    if (decision.kind === 'hold') {
      if (decision.resetAttempt !== undefined) {
        await writeLastAttempt(updateDir, decision.resetAttempt);
      }
      this.#setState(decision.reason, decision.waitMs);
      return false;
    }
    // The attempt first: whatever happens to the request or the trial, the next one waits from
    // this time. How long is the next check's to work out from the selection (attemptSpacing): 20
    // hours, unless the trial is this release's first and is cut off or stopped.
    await writeLastAttempt(updateDir, decision.at);
    this.#setState('switching');
    if (await this.#parts.requestTrial(decision.release)) return true;
    // requestTrial logged why; the attempt is written, so the next check holds on the spacing.
    // Nothing was written to the selection, so the wait is the one this decision was made under.
    this.#setState('spacing', decision.waitMs);
    return false;
  }

  /**
   * Each new state is logged once, as a code: a zone or a window that is wrong says so. The line
   * of `spacing` carries the wait that applies (`waitMs`, in the log only: the status route has
   * the state alone), and is written again when that wait is not the one the last line gave,
   * for example after a selection that could not be read at one check and could at the next.
   * A `waitMs` given with any other state is not logged.
   */
  #setState(state: ScheduleStatus['state'], waitMs?: number): void {
    const wait = state === 'spacing' && waitMs !== undefined ? waitMs : null;
    if (state === this.#state && wait === this.#loggedWaitMs) return;
    this.#state = state;
    this.#loggedWaitMs = wait;
    if (state !== 'switching' && state !== 'not_checked') {
      this.#parts.log(
        'update_switch_held',
        wait === null ? { reason: state } : { reason: state, waitMs: wait },
      );
    }
  }
}
