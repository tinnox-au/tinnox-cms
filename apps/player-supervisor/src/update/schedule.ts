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
//   - 20 hours have passed since the last attempt, on that time. A time earlier than the last
//     attempt starts the 20 hours again from now, so a clock that jumped is never a dead end.
// The attempt is written before the request (attempt.json, below), so a request that fails, or a
// trial that ends in any way, waits the 20 hours like one that succeeded.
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
// Step S1 (`requestTrial`): hard-link the state file to `state.json.before-trial` for the trial's
// registration check (section 7.1), read the baseline from that copy, write `request.json` with
// it, close the state store and exit. The launcher does the rest. The baseline comes from the
// copy's own bytes, not from the store: a store write between two reads would otherwise leave the
// request's baseline and the copy holding different registrations.
//
// Two parts, like the watchdog: pure functions that take the time, the zone and the facts as
// arguments (`decideSwitch`, `nextWake`, the window), and `UpdateSchedule`, which feeds them the
// clock and the files and carries out what they return through injected parts.
//
// One clock. The pointer's answer is stamped with the time it arrived on the downloader's clock,
// and the freshness rule subtracts that stamp from the schedule's time: the schedule is given
// that same clock (`ScheduleParts.clock`, the downloader's), and has no default of its own.
import { link, lstat, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { AliveRecord } from '@tinnox/player-state/alive-route';
import type { Log, LogFields } from '../log.ts';
import { trialBaseline, type TrialBaseline } from './baseline.ts';
import type { UpdateClock } from './clock.ts';
import { TRIAL_LIMIT_FACTOR, TRIAL_LIMITS } from './keyset.ts';
import { writeRequest as writeRequestNote } from './notes.ts';
import type { TrustedTime } from './pointer.ts';
import { errorCode, isPlainObject } from './release.ts';
import {
  encodeRecordFile,
  readGeneration,
  readSelection,
  syncDirectory,
  writeAtomically,
} from './selection-files.ts';
import { isResting, type ReleaseKey, type Selection, type TrialRequest } from './selection.ts';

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
 * launcher's test limits shorten them (updater.ts, scheduleTimesOf); a device runs these.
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
/** No attempt sooner than this after the last, on the API's time. */
export const ATTEMPT_SPACING_MS = 20 * 60 * MINUTE_MS;
/**
 * The wake at the window's opening comes this much after it: the next pointer's `Date` has whole
 * seconds and a network on its way, so it can read a little earlier than the time it was planned
 * on.
 */
export const OPENING_MARGIN_MS = 5_000;
/** A page whose last report is older than this is `silent` in the baseline (section 7.1). */
export const SILENT_AFTER_MS = 30_000;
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

export interface SwitchInput {
  readonly zone: ZoneRead;
  readonly window: WindowRead;
  /** The release staged and waiting, or null. */
  readonly waiting: ReleaseKey | null;
  /** The launcher's selection as the supervisor read it; null when it could not. */
  readonly selection: Selection | null;
  /** The last pointer answer of this run, or null when there was none. */
  readonly pointer: TrustedTime | null;
  /** The monotonic clock now. */
  readonly elapsed: number;
  readonly lastAttempt: LastAttempt;
}

export type SwitchDecision =
  /** Write `at` as the last attempt, then ask for a trial of `release`. */
  | { readonly kind: 'switch'; readonly release: ReleaseKey; readonly at: number }
  /** No trial now. With `resetAttempt`, write it as the last attempt (the 20 hours start again). */
  | { readonly kind: 'hold'; readonly reason: HoldReason; readonly resetAttempt?: number };

const hold = (reason: HoldReason): SwitchDecision => ({ kind: 'hold', reason });

export function decideSwitch(input: SwitchInput): SwitchDecision {
  const { zone, window, waiting, selection, pointer, elapsed, lastAttempt } = input;
  // What the device's configuration lacks comes first: the status says it whether or not a
  // release waits.
  if (zone.kind === 'not_set') return hold('zone_not_set');
  if (zone.kind === 'unknown') return hold('zone_unknown');
  if (window.kind === 'invalid') return hold('window_invalid');
  if (waiting === null) return hold('nothing_waiting');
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
  if (lastAttempt.kind === 'at' && at - lastAttempt.at < ATTEMPT_SPACING_MS) {
    return hold('spacing');
  }
  return { kind: 'switch', release: waiting, at };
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
// Step S1.

/** What step S1 needs of the state store (FileStateStore): only to close it. */
export interface TrialStateStore {
  close(): Promise<void>;
}

/** What the baseline takes of a kept state file (StateCopy of file-state-store.ts). */
export interface CopyFacts {
  /** The registration it holds, as this build reads it; null for none. */
  readonly registration: { readonly registrationId: string } | null;
  /** It holds an active publication this build reads. */
  readonly active: boolean;
  /** The records it holds that this build cannot read, by name. */
  readonly unreadable: readonly string[];
}

/**
 * The names of the stored records the store could not read. The store says so only in its log
 * (`state_record_unreadable`), so the caller opens it with this log in front of its own.
 */
export function unreadableRecords(log: Log): { readonly log: Log; names(): readonly string[] } {
  const names = new Set<string>();
  return {
    log: (event: string, fields?: LogFields) => {
      const record = fields?.['record'];
      if (event === 'state_record_unreadable' && typeof record === 'string') names.add(record);
      log(event, fields);
    },
    names: () => [...names],
  };
}

/** The state file's name (state-file.ts; this folder imports no file above it but types). */
export const STATE_FILE_NAME = 'state.json';
export const BEFORE_TRIAL_FILE = `${STATE_FILE_NAME}.before-trial`;
// Ends in `.tmp`, which the state file removes at its start (state-file.ts): a link left by a
// power cut does not stay.
const BEFORE_TRIAL_TEMP = `${BEFORE_TRIAL_FILE}.tmp`;

export interface TrialRequestParts {
  readonly release: ReleaseKey;
  readonly store: TrialStateStore;
  /** From `unreadableRecords`. */
  readonly unreadable: readonly string[];
  /** The page's last report (AliveTracker). */
  readonly alive: { last(): AliveRecord | null };
  /**
   * Reads a kept state file's bytes with the store's own schemas (readStateCopy of
   * file-state-store.ts); null when they cannot be read.
   */
  readonly readCopy: (bytes: Uint8Array) => CopyFacts | null;
  /** The state file's directory: `<data dir>/state`. */
  readonly stateDir: string;
  readonly updateDir: string;
  /** Ends the process once the store is closed: the launcher reads the request. */
  readonly exit: () => void;
  readonly log: Log;
  /** For the tests: notes.ts's writeRequest. */
  readonly writeRequest?: (dir: string, request: TrialRequest) => Promise<void>;
}

/**
 * What the old supervisor recorded, for the trial's rule 1 and its table (section 7.1): the kept
 * copy's facts (null when there is no state file), the page's last report, and the records the
 * store could not read when it opened.
 */
export function baselineOf(
  copy: CopyFacts | null,
  unreadable: readonly string[],
  last: AliveRecord | null,
): TrialBaseline {
  return trialBaseline({
    registrationId: copy?.registration?.registrationId ?? null,
    publication: copy?.active ?? false,
    alive: last === null || last.ageMs > SILENT_AFTER_MS ? 'silent' : last.state,
    unreadable: [...unreadable, ...(copy?.unreadable ?? [])],
  });
}

/** A kept copy whose bytes the store's schemas cannot read: no baseline can be had from it. */
class CopyUnreadable extends Error {
  constructor() {
    super('the kept state file cannot be read');
    this.name = 'CopyUnreadable';
  }
}

/**
 * `state.json` kept as `state.json.before-trial`: a second name, put in place by a rename. True
 * when there was a state file to keep.
 */
async function keepStateBeforeTrial(stateDir: string): Promise<boolean> {
  const temp = join(stateDir, BEFORE_TRIAL_TEMP);
  const kept = join(stateDir, BEFORE_TRIAL_FILE);
  await rm(temp, { force: true });
  try {
    await link(join(stateDir, STATE_FILE_NAME), temp);
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error;
    // No state file: nothing to put back after the trial, and no copy of an older one may stay.
    await rm(kept, { force: true });
    await syncDirectory(stateDir);
    return false;
  }
  await rename(temp, kept);
  await syncDirectory(stateDir);
  return true;
}

/**
 * Step S1. True when the request is written and `exit` was called. False when the copy or the
 * request could not be written: the store stays open and the supervisor goes on running; the
 * schedule has written the attempt, so the next one waits its 20 hours.
 */
export async function requestTrial(parts: TrialRequestParts): Promise<boolean> {
  const { release, store, stateDir, updateDir, log } = parts;
  const write = parts.writeRequest ?? writeRequestNote;
  let step = 'keep_state';
  try {
    const last = parts.alive.last();
    const kept = await keepStateBeforeTrial(stateDir);
    // The copy is one inode that no store write changes (each write renames a new file over
    // state.json), so a baseline read from it is the state the trial is judged against.
    step = 'baseline';
    let copy: CopyFacts | null = null;
    if (kept) {
      copy = parts.readCopy(await readFile(join(stateDir, BEFORE_TRIAL_FILE)));
      if (copy === null) throw new CopyUnreadable();
    }
    const baseline = baselineOf(copy, parts.unreadable, last);
    step = 'request';
    await write(updateDir, { release, baseline });
  } catch (error) {
    log('update_request_failed', {
      step,
      error: error instanceof Error ? error.name : 'unknown',
      code: errorCode(error),
    });
    return false;
  }
  log('update_requested', { sequence: release.sequence });
  // The writes asked for before this finish first; any later one is refused, so the file the
  // launcher's trial starts from is the one the copy was made of, give or take those writes.
  await store.close().catch(() => undefined);
  parts.exit();
  return true;
}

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
  readonly readSelection?: (updateDir: string) => Promise<Selection | null>;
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

const readSelectionOrNull = async (updateDir: string): Promise<Selection | null> =>
  (await readSelection(updateDir)).selection;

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
  #window: WindowRead | null = null;
  #state: ScheduleStatus['state'] = 'not_checked';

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
   * Places the next check again: a download has finished and a release now waits. Never rejects:
   * its caller is an event of the downloader, with nobody to catch.
   */
  async replan(): Promise<void> {
    if (this.#stopped || this.#running) return;
    try {
      this.#window = await readWindow(this.#parts.updateDir);
      this.#plan();
    } catch (error) {
      this.#failed(error);
    }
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
      if (await this.#trySwitch()) {
        this.#stopped = true;
        return;
      }
    } catch (error) {
      // A fault of the schedule's own reads: logged, and the next check is planned all the same.
      this.#failed(error);
    } finally {
      this.#running = false;
    }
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

  /** True when the request is written and the process is on its way out. */
  async #trySwitch(): Promise<boolean> {
    const { updateDir } = this.#parts;
    this.#window = await readWindow(updateDir);
    const facts = this.#parts.facts();
    const decision = decideSwitch({
      zone: this.#zone,
      window: this.#window,
      waiting: facts.waiting,
      selection:
        facts.waiting === null
          ? null
          : await (this.#parts.readSelection ?? readSelectionOrNull)(updateDir),
      pointer: facts.pointer,
      elapsed: this.#elapsed(),
      lastAttempt: await readLastAttempt(updateDir),
    });
    if (decision.kind === 'hold') {
      if (decision.resetAttempt !== undefined) {
        await writeLastAttempt(updateDir, decision.resetAttempt);
      }
      this.#setState(decision.reason);
      return false;
    }
    // The attempt first: whatever happens to the request or the trial, the next waits 20 hours.
    await writeLastAttempt(updateDir, decision.at);
    this.#setState('switching');
    if (await this.#parts.requestTrial(decision.release)) return true;
    // requestTrial logged why; the attempt is written, so the next check holds on the spacing.
    this.#setState('spacing');
    return false;
  }

  /** Each new state is logged once, as a code: a zone or a window that is wrong says so. */
  #setState(state: ScheduleStatus['state']): void {
    if (state === this.#state) return;
    this.#state = state;
    if (state !== 'switching' && state !== 'not_checked') {
      this.#parts.log('update_switch_held', { reason: state });
    }
  }
}
