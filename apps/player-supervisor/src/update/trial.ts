// The trial (docs/linux-player-update-design.md, sections 6 (S3, S4) and 7.1 to 7.3): how a
// supervisor started on trial, or restored after a failed one, judges itself and writes its
// verdict for the launcher.
//
// A trial is confirmed when all three rules hold within the healthy window of the supervisor's
// start (TINNOX_UPDATE_HEALTHY_WITHIN_MS, 100 s on a device):
//   1. The state. The store read, with this build's schemas, every record the old supervisor
//      could read, and, when the old one had a registration, one with the same identifier. Judged
//      once, as the store opens: a trial that fails it writes `failed` and exits at once, before it
//      writes anything.
//   2. The reports. At least four counted reports in a row were healthy, by the table below, at
//      the moment the last rule is met: a report that is not healthy starts the run again, also
//      after four. A report is counted only when it comes from this release's page (alive.ts
//      answers another sequence 409) after the browser restart the supervisor ordered (the start
//      gate, server.ts; on a device the restart command returns at once and a path unit restarts
//      the browser later, so the gate lasts milliseconds and the sequence check is the guard).
//   3. The network. The API answered one pointer request of the supervisor's own with a pointer:
//      every trial of all three rules exists because the release before it got one, so the route
//      is there, and a 404 or a failure on the way is no answer. On a device revoked before the
//      trial (the row is `revoked`) the store holds no token (a revoke removes it), so the
//      supervisor has nothing to ask with: there the API's half holds without a request
//      (`no_token`), and by a 401 should a revoked row ever still hold a token. On a paired
//      device a 401 or a missing token is the release's own fault as likely as the server's: no
//      answer, and the judge asks again.
//      And the release's own file host (supervisor/release-config.json) served this release's
//      release.json with the manifest (line 2) of the one on the disk: a release built with a
//      wrong file host would otherwise be confirmed and never update again. Line 2 only, not the
//      whole file: a release signed again for a key rotation (design 3.2) has another line 1 and
//      the same manifest, and is the same release.
// At the end of the window, with rules 1 and 2: an API answer and a definite answer from the file
// host that it does not hold this release (another manifest, or a 404 or 410), or the image's
// fetcher saying that it asks another file host than this release's (design section 15), is
// `failed` (`file_host`). Anything else short of rule 3 is `inconclusive` (the network dropped, the file
// host is down, overloaded or refuses every request with 403: a deferral, the old release runs
// on). Rule 1 or 2 missing: `failed`. So is a browser restart that failed.
//
// A trial on all three rules always has a baseline: its request carried one. When there is none
// (the selection or the baseline in it could not be read), rule 1 cannot be judged against
// anything, so the trial settles `inconclusive` at once: a deferral, not a pass on a weaker rule
// and not a failure of the release.
//
// The table of healthy states, by what the old supervisor recorded (its baseline):
//   paired, page playing           playing; idle only with the reason nothing_due and the active
//                                  record as it was at the start
//   paired, page idle              idle, playing
//   paired, page faulted           playing, idle, faulted
//   paired, page silent (or other) playing, idle
//   not paired                     unpaired, pairing, idle, playing
//   a revoked registration         revoked, unpaired, pairing
// booting, standby and resetting are never healthy. On a paired device `unpaired` or `pairing`
// fails the trial at once, and so does a registration that disappears or changes its identifier.
// `revoked` on a paired device never confirms the trial. With a pointer, before or after it (the
// server took the token the supervisor read), it fails it: the page's own fault. With a 401, or
// at the end of the window, it is `inconclusive`: a token the server revoked and a token path
// this release broke for the page and the supervisor alike look the same from here. The copy
// below keeps the registration, so the release restored after it puts the token back; a token the
// server did revoke is refused again at its next request (design 7.1).
//
// The restored release (judge `restored`) is judged on rules 1 and 2 the same way and writes its
// own verdict: the launcher marks the failed trial bad only when the release before it shows the
// device healthy. It has no baseline of its own: the copy of the state kept before the trial
// stands for it (its registration and the records it could not read), and with no copy rule 1
// asks that every record reads. A restored release that fails keeps running: it is the release
// the device falls back to.
//
// The copy (7.1). Step S1 kept the state file as `state.json.before-trial`. A supervisor started
// after a trial that was not confirmed compares its registration with the copy's: gone, or
// another one, and it writes the old record back (FileStateStore.restoreRegistration). Then the
// copy goes. Only the registration: the old publication's media may be gone. A confirmed trial
// removes the copy itself. A new registration the server issued and a person's local reset during
// the trial remove it too (the store's write), so neither is undone; a revoke does not, as the page
// marks one on any 401, one its own bug caused included, and a trial with one is not confirmed.
import { lstat, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { RegistrationRecord } from '@tinnox/player-state';
import type { AliveState } from '@tinnox/player-state/alive-route';
import type { AliveReport } from '../alive.ts';
import type { StateCopy } from '../file-state-store.ts';
import type { Log } from '../log.ts';
import type { TrialBaseline } from './baseline.ts';
import { systemClock, type UpdateClock } from './clock.ts';
import { deadlineFor, httpGet, HttpFailure, readBody, urlUnder } from './http.ts';
import type { PointerResult } from './pointer.ts';
import {
  errorCode,
  frameSignedFile,
  maxSignedFileBytes,
  RELEASE_FILE,
  RELEASE_KIND,
} from './release.ts';
import { BEFORE_TRIAL_FILE } from './trial-request.ts';
import { syncDirectory } from './selection-files.ts';
import { type FACTORY, type ReleaseKey, type TrialRules, type Verdict } from './selection.ts';

/** Counted healthy reports in a row for rule 2 (30 s of reports every 10 s). */
export const HEALTHY_IN_A_ROW = 4;
/** How often the judge asks the pointer until the API answers; less in a shortened window. */
export const POINTER_EVERY_MS = 10_000;
/** A verdict that cannot be written is tried again this often, this many times. */
export const VERDICT_RETRY_MS = 500;
export const VERDICT_ATTEMPTS = 4;
/** The largest state file the copy is read from (state-file.ts reads up to the same). */
const COPY_MAX_BYTES = 64 * 1024 * 1024;

// ---------------------------------------------------------------------------------------------
// The table.

/** The row of the table a page is judged by. */
export type Row =
  'paired_playing' | 'paired_idle' | 'paired_faulted' | 'paired_silent' | 'not_paired' | 'revoked';

/**
 * The row for a baseline and the registration the store holds now. No baseline (a trial of the
 * lost-marks case, or a restored release with no copy): paired when a registration is stored, as
 * if its page had been silent.
 */
export function rowOf(
  baseline: TrialBaseline | null,
  registration: RegistrationRecord | null,
): Row {
  if (baseline === null) {
    if (registration === null) return 'not_paired';
    return registration.revokedAt === null ? 'paired_silent' : 'revoked';
  }
  if (!baseline.registration.stored) return 'not_paired';
  if (baseline.alive === 'revoked' || (registration?.revokedAt ?? null) !== null) return 'revoked';
  switch (baseline.alive) {
    case 'playing':
      return 'paired_playing';
    case 'idle':
      return 'paired_idle';
    case 'faulted':
      return 'paired_faulted';
    default:
      return 'paired_silent';
  }
}

export const isPairedRow = (row: Row): boolean => row.startsWith('paired_');

const NEVER_HEALTHY: ReadonlySet<AliveState> = new Set(['booting', 'standby', 'resetting']);

const HEALTHY: Readonly<Record<Row, ReadonlySet<AliveState>>> = {
  // idle is judged apart for this row: it needs its reason and an unchanged active record.
  paired_playing: new Set(['playing']),
  paired_idle: new Set(['idle', 'playing']),
  paired_faulted: new Set(['playing', 'idle', 'faulted']),
  paired_silent: new Set(['playing', 'idle']),
  not_paired: new Set(['unpaired', 'pairing', 'idle', 'playing']),
  revoked: new Set(['revoked', 'unpaired', 'pairing']),
};

/** What the judge knows beside the report. */
export interface ReportFacts {
  /** The supervisor's own pointer request was answered with a pointer: the server took the token. */
  readonly accepted: boolean;
  /** The active record is as it was when the judge started. */
  readonly activeUnchanged: boolean;
}

/** `revoked`: a paired device's page says `revoked`; the trial can no longer be confirmed. */
export type ReportJudgement = 'healthy' | 'not_healthy' | 'revoked' | { readonly fail: string };

/** One counted report, by the table and its rules (see the top of this file). */
export function judgeReport(row: Row, report: AliveReport, facts: ReportFacts): ReportJudgement {
  const { state } = report;
  if (NEVER_HEALTHY.has(state)) return 'not_healthy';
  if (isPairedRow(row)) {
    if (state === 'unpaired' || state === 'pairing') return { fail: 'unpaired' };
    if (state === 'revoked') return facts.accepted ? { fail: 'revoked' } : 'revoked';
    if (row === 'paired_playing' && state === 'idle') {
      return report.reason === 'nothing_due' && facts.activeUnchanged ? 'healthy' : 'not_healthy';
    }
  }
  return HEALTHY[row].has(state) ? 'healthy' : 'not_healthy';
}

/**
 * Rule 1: null when it holds, else the reason it fails. `unreadable` is what the store could not
 * read as it opened; `registration` what it holds now.
 */
export function judgeState(
  baseline: TrialBaseline | null,
  unreadable: readonly string[],
  registration: RegistrationRecord | null,
): string | null {
  const allowed = new Set(baseline?.unreadable ?? []);
  if (unreadable.some((name) => !allowed.has(name))) return 'state_unreadable';
  if (baseline?.registration.stored === true) {
    if (registration?.registrationId !== baseline.registration.id) return 'registration_lost';
  }
  return null;
}

/** A restored release's baseline: the copy kept before the trial, or none. */
export function baselineOfCopy(copy: StateCopy | null): TrialBaseline | null {
  if (copy === null) return null;
  return {
    registration: {
      stored: copy.registration !== null,
      id: copy.registration?.registrationId ?? null,
    },
    publication: { stored: false },
    alive: 'silent',
    unreadable: [...copy.unreadable],
  };
}

// ---------------------------------------------------------------------------------------------
// The judge.

export type JudgeKind = 'trial' | 'restored';

/** What the judge reads of the state store (FileStateStore). */
export interface JudgeStore {
  getRegistration(): Promise<RegistrationRecord | null>;
  getActive(): Promise<unknown>;
}

export interface JudgeTimers {
  set(run: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const SYSTEM_TIMERS: JudgeTimers = {
  set: (run, ms) => setTimeout(run, ms).unref(),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface TrialJudgeParts {
  readonly kind: JudgeKind;
  /** TINNOX_UPDATE_TRIAL_RULES for a trial; a restored release is judged on rules 1 and 2. */
  readonly rules: TrialRules;
  /** The trial's baseline from selection.json, or the restored release's from the copy. */
  readonly baseline: TrialBaseline | null;
  /** The release the verdict names: this one's key, or FACTORY. */
  readonly release: ReleaseKey | typeof FACTORY;
  readonly store: JudgeStore;
  /** The records the store could not read as it opened (FileStateStore.unreadableAtOpen). */
  readonly unreadable: readonly string[];
  /** TINNOX_UPDATE_HEALTHY_WITHIN_MS. */
  readonly withinMs: number;
  /** Milliseconds since the supervisor's start (performance.now). */
  readonly elapsed: () => number;
  /** One pointer request of the supervisor's own (fetchPointer); never rejects. */
  readonly askPointer: () => Promise<PointerResult>;
  /**
   * One request to the release's own file host (verifyFileHost); never rejects. Null when the
   * release names none: rule 3 cannot hold.
   */
  readonly askFileHost: (() => Promise<FileHostCheck>) | null;
  /** notes.ts's writeVerdict, bound to the update directory. */
  readonly writeVerdict: (verdict: Verdict) => Promise<void>;
  /** The journal and update.log. */
  readonly log: Log;
  readonly timers?: JudgeTimers;
}

/** No request was made: the store holds no token to ask with. */
const noToken = (result: PointerResult): boolean =>
  result.kind === 'failed' && result.reason === 'no_token';

/**
 * The pointer requests stop once one of these came: the same comes again. A 401 or a missing
 * token is final only on a revoked row, where it is the answer; on another one a passing refusal
 * must not end the asking before a pointer comes.
 */
const isFinal = (result: PointerResult, row: Row): boolean =>
  result.kind === 'pointer' ||
  ((result.kind === 'refused' || noToken(result)) && row === 'revoked');

/** The file host's answers that it does not hold this release: rule 3 fails on them. */
const DEFINITE_FILE_HOST: ReadonlySet<FileHostCheck> = new Set([
  'differs',
  'missing',
  'not_the_images',
]);

export class TrialJudge {
  readonly #parts: TrialJudgeParts;
  readonly #timers: JudgeTimers;
  readonly #needsNetwork: boolean;
  #row: Row = 'not_paired';
  /** The registration identifier a paired device must keep; null when there is none to keep. */
  #keepId: string | null = null;
  #active = 'null';
  #run = 0;
  #counted = 0;
  /** The API answered with a pointer. */
  #accepted = false;
  /** The API answered 401. */
  #refused = false;
  /** On a revoked row: the store holds no token, so there is nothing to ask the API with. */
  #revokedNoToken = false;
  /** A paired device's page reported `revoked`: no confirmation any more (see the top). */
  #sawRevoked = false;
  /** The file host's last answer; null before the first. */
  #fileHost: FileHostCheck | null = null;
  #fileHostTimer: unknown = null;
  #verdict: Verdict | null = null;
  /** The verdict, once the write of it succeeded. */
  #written: Verdict | null = null;
  #stopped = false;
  #deadline: unknown = null;
  #pointerTimer: unknown = null;
  #queue: Promise<void> = Promise.resolve();
  #settled: () => void = () => undefined;
  readonly #done: Promise<void>;

  constructor(parts: TrialJudgeParts) {
    this.#parts = parts;
    this.#timers = parts.timers ?? SYSTEM_TIMERS;
    this.#needsNetwork = parts.kind === 'trial' && parts.rules === 'all';
    this.#done = new Promise((resolve) => {
      this.#settled = resolve;
    });
  }

  /** The verdict, once settled (written or given up on); null before. */
  verdict(): Verdict | null {
    return this.#verdict;
  }

  /** The verdict, once it is written; null before, and when every write failed. */
  written(): Verdict | null {
    return this.#written;
  }

  /** Resolves once a verdict is settled, or the judge stopped. */
  done(): Promise<void> {
    return this.#done;
  }

  /**
   * Rule 1, the row and the snapshot of the active record, as the store opens; then the window
   * and the pointer requests start. Resolves false when the verdict is settled already: rule 1
   * failed, or a trial on all three rules has no baseline to judge it against.
   */
  async start(): Promise<boolean> {
    const { baseline, store, unreadable } = this.#parts;
    if (this.#needsNetwork && baseline === null) {
      this.#parts.log('update_judge_no_baseline', { judge: this.#parts.kind });
      await this.#settle('inconclusive', null);
      return false;
    }
    const registration = await store.getRegistration();
    this.#active = JSON.stringify((await store.getActive()) ?? null);
    this.#row = rowOf(baseline, registration);
    if (isPairedRow(this.#row)) {
      this.#keepId = baseline?.registration.id ?? registration?.registrationId ?? null;
    }
    this.#parts.log('update_judging', {
      judge: this.#parts.kind,
      rules: this.#needsNetwork ? 'all' : 'state_and_reports',
      row: this.#row,
    });
    const failed = judgeState(baseline, unreadable, registration);
    if (failed !== null) {
      await this.#settle('failed', failed);
      return false;
    }
    const left = Math.max(0, this.#parts.withinMs - this.#parts.elapsed());
    this.#deadline = this.#timers.set(() => {
      this.#deadline = null;
      this.#enqueue(() => this.#atDeadline());
    }, left);
    this.#askPointer();
    if (this.#needsNetwork) this.#askFileHost();
    return true;
  }

  /** A counted alive report (alive.ts, after the start gate). */
  report(report: AliveReport): void {
    this.#enqueue(() => this.#onReport(report));
  }

  /** The browser restart of step S3 failed: the trial fails. */
  restartFailed(): void {
    this.#enqueue(() => this.#settle('failed', 'browser_restart'));
  }

  /** Stops the timers; a verdict being written still finishes. */
  stop(): void {
    this.#stopped = true;
    this.#clearTimers();
    this.#settled();
  }

  #enqueue(task: () => Promise<void>): void {
    this.#queue = this.#queue.then(async () => {
      if (this.#verdict !== null || this.#stopped) return;
      try {
        await task();
      } catch (error) {
        // A store that stopped answering: the report is not counted, the window still runs.
        this.#parts.log('update_judge_failed', {
          error: error instanceof Error ? error.name : 'unknown',
        });
      }
    });
  }

  #clearTimers(): void {
    if (this.#deadline !== null) this.#timers.clear(this.#deadline);
    if (this.#pointerTimer !== null) this.#timers.clear(this.#pointerTimer);
    if (this.#fileHostTimer !== null) this.#timers.clear(this.#fileHostTimer);
    this.#deadline = null;
    this.#pointerTimer = null;
    this.#fileHostTimer = null;
  }

  #every(): number {
    return Math.min(POINTER_EVERY_MS, Math.max(50, Math.floor(this.#parts.withinMs / 10)));
  }

  #askFileHost(): void {
    const ask = this.#parts.askFileHost;
    if (ask === null) return;
    const once = () => {
      this.#fileHostTimer = null;
      void ask().then((check) => {
        this.#enqueue(async () => {
          if (check !== this.#fileHost) this.#parts.log('update_judge_file_host', { check });
          this.#fileHost = check;
          await this.#check();
        });
        if (check !== 'verified' && this.#verdict === null && !this.#stopped) {
          this.#fileHostTimer = this.#timers.set(once, this.#every());
        }
      });
    };
    once();
  }

  #askPointer(): void {
    const every = this.#every();
    const ask = () => {
      this.#pointerTimer = null;
      void this.#parts.askPointer().then((result) => {
        this.#enqueue(() => this.#onPointer(result));
        if (!isFinal(result, this.#row) && this.#verdict === null && !this.#stopped) {
          this.#pointerTimer = this.#timers.set(ask, every);
        }
      });
    };
    ask();
  }

  async #onPointer(result: PointerResult): Promise<void> {
    if (noToken(result) && this.#row === 'revoked') {
      if (!this.#revokedNoToken) this.#parts.log('update_judge_answered', { answer: 'no_token' });
      this.#revokedNoToken = true;
      await this.#check();
      return;
    }
    if (result.kind === 'failed') return;
    // Each kind of answer once: a 401 on a paired row may be followed by a pointer.
    if (!this.#accepted && !(this.#refused && result.kind === 'refused')) {
      this.#parts.log('update_judge_answered', { answer: result.kind });
    }
    if (result.kind === 'pointer') this.#accepted = true;
    if (result.kind === 'refused') this.#refused = true;
    if (this.#sawRevoked) {
      // The server took the token the page says was refused: the page's fault. A 401 too: the
      // judge can learn nothing more. A 404 says nothing of the token: the window runs on.
      if (this.#accepted) await this.#settle('failed', 'revoked');
      else if (this.#refused) await this.#settle('inconclusive', null);
      return;
    }
    await this.#check();
  }

  /** Rule 3's half from the API (see the top of this file). */
  #apiAnswered(): boolean {
    return this.#accepted || ((this.#refused || this.#revokedNoToken) && this.#row === 'revoked');
  }

  /** Rule 2 at this moment. */
  #reportsHold(): boolean {
    return this.#run >= HEALTHY_IN_A_ROW;
  }

  async #onReport(report: AliveReport): Promise<void> {
    const { store } = this.#parts;
    if (this.#keepId !== null) {
      const registration = await store.getRegistration();
      if (registration?.registrationId !== this.#keepId) {
        await this.#settle('failed', 'registration_lost');
        return;
      }
    }
    const activeUnchanged =
      report.state === 'idle' && this.#row === 'paired_playing'
        ? JSON.stringify((await store.getActive()) ?? null) === this.#active
        : true;
    const judged = judgeReport(this.#row, report, { accepted: this.#accepted, activeUnchanged });
    if (typeof judged === 'object') {
      await this.#settle('failed', judged.fail);
      return;
    }
    this.#counted += 1;
    if (judged === 'revoked') {
      if (!this.#sawRevoked) this.#parts.log('update_judge_revoked', { refused: this.#refused });
      this.#sawRevoked = true;
      this.#run = 0;
      // After a 401 nothing more can come: the page has dropped the token, and the server refused
      // the supervisor's. A verdict carries no reason but `failed`'s (notes.ts): the log says why.
      if (this.#refused) await this.#settle('inconclusive', null);
      return;
    }
    this.#run = judged === 'healthy' ? this.#run + 1 : 0;
    await this.#check();
  }

  async #check(): Promise<void> {
    if (this.#sawRevoked || !this.#reportsHold()) return;
    if (!this.#needsNetwork || (this.#apiAnswered() && this.#fileHost === 'verified')) {
      await this.#settle('confirmed', null);
    }
  }

  async #atDeadline(): Promise<void> {
    if (this.#sawRevoked) {
      await this.#settle('inconclusive', null);
      return;
    }
    if (this.#reportsHold()) {
      // Only rule 3 is missing. With the API answering and the release's own file host saying it
      // does not hold this release, it could never update again: failed. Anything else (no
      // answer from the API, a file host that is down, slow or overloaded) is not the release's
      // fault, and not proof of its health: a deferral.
      const definite = this.#fileHost !== null && DEFINITE_FILE_HOST.has(this.#fileHost);
      if (this.#apiAnswered() && definite) await this.#settle('failed', 'file_host');
      else await this.#settle('inconclusive', null);
      return;
    }
    await this.#settle('failed', this.#counted === 0 ? 'no_reports' : 'reports');
  }

  async #settle(result: Verdict['result'], reason: string | null): Promise<void> {
    if (this.#verdict !== null) return;
    const verdict: Verdict = { release: this.#parts.release, result, reason };
    this.#verdict = verdict;
    this.#clearTimers();
    const { log } = this.#parts;
    log('update_verdict', { judge: this.#parts.kind, result, reason });
    for (let attempt = 1; ; attempt += 1) {
      try {
        await this.#parts.writeVerdict(verdict);
        this.#written = verdict;
        break;
      } catch (error) {
        log('update_verdict_write_failed', {
          attempt,
          error: error instanceof Error ? error.name : 'unknown',
          code: errorCode(error),
        });
        // Not written: the launcher's own limit ends the trial (no_verdict), as for a hang.
        if (attempt >= VERDICT_ATTEMPTS || this.#stopped) break;
        await new Promise<void>((resolve) => this.#timers.set(resolve, VERDICT_RETRY_MS));
      }
    }
    this.#settled();
  }
}

// ---------------------------------------------------------------------------------------------
// The release's own file host (rule 3).

/**
 * What one request to the file host showed. Only `verified` counts. `differs` (another manifest,
 * or no signed file at all) and `missing` (404 or 410) say the host does not hold this release;
 * `status` (another status: a
 * 5xx, a 429, a 403) and `unreachable` (no answer, a stall, a deadline) say nothing about the
 * release. A 403 is a status: a bucket policy or a CDN that refuses every object answers it for a
 * release it holds, and that would mark every release on trial that night bad for good.
 */
export type FileHostCheck =
  | 'verified'
  | 'differs'
  | 'missing'
  /**
   * The image's fetcher asks another file host than the one this release was built for (design
   * section 15): the release could never fetch the one after it from this device.
   */
  | 'not_the_images'
  | 'status'
  | 'unreachable';

/** The statuses that say the file host does not hold the file. */
const MISSING_STATUSES: ReadonlySet<number> = new Set([404, 410]);

export interface FileHostParts {
  /** The file host's base URL, from supervisor/release-config.json. */
  readonly fileBase: string;
  readonly product: string;
  readonly sequence: number;
  /** The release directory: its release.json is the one compared with. */
  readonly releaseDir: string;
  readonly clock?: UpdateClock;
  readonly stallMs?: number;
}

/** Line 2 of a release.json, the manifest's bytes; null when the file is not a signed file. */
function manifestBytes(file: Uint8Array): Buffer | null {
  const framed = frameSignedFile(file, RELEASE_KIND);
  return framed.ok ? framed.file.body : null;
}

/**
 * Asks the file host for this release's release.json, `<fileBase>/<product>/<sequence>/
 * release.json` (design section 9), with no token, and compares its manifest (line 2) with that
 * of the one on the disk. Line 1 holds the signatures, which a release signed again after a key
 * rotation changes (design 3.2) while it stays the same release: a device that staged it before
 * and trials it after must not fail it, and so mark it bad, for that. Never throws.
 */
export async function verifyFileHost(parts: FileHostParts): Promise<FileHostCheck> {
  try {
    const url = urlUnder(parts.fileBase, [parts.product, String(parts.sequence), RELEASE_FILE]);
    const answer = await httpGet(url, {
      clock: parts.clock ?? systemClock,
      deadlineMs: deadlineFor(maxSignedFileBytes(RELEASE_KIND)),
      ...(parts.stallMs === undefined ? {} : { stallMs: parts.stallMs }),
    });
    if (answer.status !== 200) {
      answer.discard();
      return MISSING_STATUSES.has(answer.status) ? 'missing' : 'status';
    }
    const bytes = await readBody(answer, maxSignedFileBytes(RELEASE_KIND));
    const own = manifestBytes(await readFile(join(parts.releaseDir, RELEASE_FILE)));
    // The release's own file does not read: nothing can be said of the host.
    if (own === null) return 'unreachable';
    const served = bytes === null ? null : manifestBytes(bytes);
    return served !== null && own.equals(served) ? 'verified' : 'differs';
  } catch (error) {
    // The fetcher's own word that the address is under neither of the image's two bases. Any
    // other refusal of its (busy, a request it does not take) says nothing about the release.
    return error instanceof HttpFailure && error.causeCode === 'FETCHER_DESTINATION'
      ? 'not_the_images'
      : 'unreachable';
  }
}

// ---------------------------------------------------------------------------------------------
// The copy of the state kept before the trial.

export interface CopyStore {
  getRegistration(): Promise<RegistrationRecord | null>;
  restoreRegistration(copy: StateCopy): Promise<void>;
}

export interface CopyParts {
  /** `<data dir>/state`. */
  readonly stateDir: string;
  readonly store: CopyStore;
  /** readStateCopy of file-state-store.ts: the copy read with this build's schemas. */
  readonly readCopy: (bytes: Uint8Array) => StateCopy | null;
  /**
   * The copy belongs to a trial of this release that was confirmed, and a stop came before the
   * trial removed it: removed, nothing put back.
   */
  readonly confirmed: boolean;
  readonly log: Log;
}

/** What the start found of the copy: nothing, an unreadable one, or the copy as it was read. */
export type CopyFound =
  | { readonly kind: 'none' }
  | { readonly kind: 'unreadable' }
  | { readonly kind: 'read'; readonly copy: StateCopy };

/** The copy's bytes; null when there is none. A link or anything but a file reads as unreadable. */
async function readCopyBytes(path: string): Promise<Buffer | 'unreadable' | null> {
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.size > COPY_MAX_BYTES) return 'unreadable';
    return await readFile(path);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null;
    throw error;
  }
}

export async function removeStateCopy(stateDir: string): Promise<void> {
  await rm(join(stateDir, BEFORE_TRIAL_FILE), { force: true });
  await syncDirectory(stateDir);
}

/**
 * At the start of a supervisor that is not itself on trial: puts the copy's registration back
 * when it is gone or another one, then removes the copy. A put-back that cannot be written keeps
 * the copy (the put-back's write does not remove it, file-state-store.ts), so the next start tries
 * again. Never throws: a fault is logged.
 */
export async function settleStateCopy(parts: CopyParts): Promise<CopyFound> {
  const { stateDir, store, log } = parts;
  const path = join(stateDir, BEFORE_TRIAL_FILE);
  let step = 'read';
  try {
    const bytes = await readCopyBytes(path);
    if (bytes === null) return { kind: 'none' };
    if (parts.confirmed) {
      step = 'remove';
      await removeStateCopy(stateDir);
      log('update_state_copy_removed', { reason: 'confirmed' });
      return { kind: 'none' };
    }
    const copy = bytes === 'unreadable' ? null : parts.readCopy(bytes);
    if (copy === null) {
      step = 'remove';
      await removeStateCopy(stateDir);
      log('update_state_copy_removed', { reason: 'unreadable' });
      return { kind: 'unreadable' };
    }
    if (copy.registration !== null) {
      const now = await store.getRegistration();
      if (now === null || JSON.stringify(now) !== JSON.stringify(copy.registration)) {
        step = 'put_back';
        await store.restoreRegistration(copy);
        // Codes only: never the registration or its token.
        log('update_registration_put_back', {
          reason:
            now === null
              ? 'gone'
              : now.registrationId === copy.registration.registrationId
                ? 'changed'
                : 'replaced',
        });
      }
    }
    step = 'remove';
    await removeStateCopy(stateDir);
    log('update_state_copy_removed', { reason: 'settled' });
    return { kind: 'read', copy };
  } catch (error) {
    log('update_state_copy_failed', {
      step,
      error: error instanceof Error ? error.name : 'unknown',
      code: errorCode(error),
    });
    return { kind: 'none' };
  }
}
