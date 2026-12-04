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
//   2. The reports. Four counted reports in a row were healthy, by the table below. A report is
//      counted only when it comes from this release's page (alive.ts answers another sequence
//      409) after the browser restart the supervisor ordered (the start gate, server.ts).
//   3. The network. The API answered one pointer request of the supervisor's own: a pointer, a
//      401 or a 404 (the route is not built yet, U10). A failure on the way is no answer. And the
//      release's own file host (supervisor/release-config.json) served this release's
//      release.json, byte for byte the one on the disk: a release built with a wrong file host
//      would otherwise be confirmed and never update again.
// At the end of the window, with rules 1 and 2: no API answer is `inconclusive` (the network
// dropped, a deferral); an API answer and no good answer from the file host is `failed`
// (`file_host`). Rule 1 or 2 missing: `failed`. So is a browser restart that failed.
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
// `revoked` on a paired device is healthy only once the supervisor's own pointer request was
// answered 401: the server refuses the token. Any other answer first fails the trial; before any
// answer the report is not healthy.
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
// removes the copy itself.
import { lstat, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { RegistrationRecord } from '@tinnox/player-state';
import type { AliveState } from '@tinnox/player-state/alive-route';
import type { AliveReport } from '../alive.ts';
import type { StateCopy } from '../file-state-store.ts';
import type { Log } from '../log.ts';
import { deadlineFor, httpGet, readBody, systemClock, urlUnder, type UpdateClock } from './http.ts';
import type { PointerResult } from './pointer.ts';
import { maxSignedFileBytes, RELEASE_FILE, RELEASE_KIND } from './release.ts';
import { BEFORE_TRIAL_FILE } from './schedule.ts';
import { syncDirectory } from './selection-files.ts';
import {
  type FACTORY,
  type Baseline,
  type ReleaseKey,
  type TrialRules,
  type Verdict,
} from './selection.ts';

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
export function rowOf(baseline: Baseline | null, registration: RegistrationRecord | null): Row {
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
  /** The supervisor's own pointer request was answered 401. */
  readonly refused: boolean;
  /** It was answered at all (a pointer, a 401, a 404). */
  readonly answered: boolean;
  /** The active record is as it was when the judge started. */
  readonly activeUnchanged: boolean;
}

export type ReportJudgement = 'healthy' | 'not_healthy' | { readonly fail: string };

/** One counted report, by the table and its rules (see the top of this file). */
export function judgeReport(row: Row, report: AliveReport, facts: ReportFacts): ReportJudgement {
  const { state } = report;
  if (NEVER_HEALTHY.has(state)) return 'not_healthy';
  if (isPairedRow(row)) {
    if (state === 'unpaired' || state === 'pairing') return { fail: 'unpaired' };
    if (state === 'revoked') {
      if (facts.refused) return 'healthy';
      return facts.answered ? { fail: 'revoked' } : 'not_healthy';
    }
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
  baseline: Baseline | null,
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
export function baselineOfCopy(copy: StateCopy | null): Baseline | null {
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
  readonly baseline: Baseline | null;
  /** The release the verdict names: this one's key, or FACTORY. */
  readonly release: ReleaseKey | typeof FACTORY;
  readonly store: JudgeStore;
  /** The records the store could not read as it opened (unreadableRecords of schedule.ts). */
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

/** True when the API itself answered (rule 3). */
const isAnswer = (result: PointerResult): boolean => result.kind !== 'failed';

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
  #reportsHold = false;
  #answered = false;
  #refused = false;
  #fileHost = false;
  #fileHostTimer: unknown = null;
  #verdict: Verdict | null = null;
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

  /** The verdict, once written (or given up on); null before. */
  verdict(): Verdict | null {
    return this.#verdict;
  }

  /** Resolves once a verdict is settled, or the judge stopped. */
  done(): Promise<void> {
    return this.#done;
  }

  /**
   * Rule 1, the row and the snapshot of the active record, as the store opens; then the window
   * and the pointer requests start. Resolves false when rule 1 failed (the verdict is written).
   */
  async start(): Promise<boolean> {
    const { baseline, store, unreadable } = this.#parts;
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
        if (check === 'verified') {
          this.#enqueue(async () => {
            this.#fileHost = true;
            this.#parts.log('update_judge_file_host', { check });
            await this.#check();
          });
        } else if (this.#verdict === null && !this.#stopped) {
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
        if (!isAnswer(result) && this.#verdict === null && !this.#stopped) {
          this.#pointerTimer = this.#timers.set(ask, every);
        }
      });
    };
    ask();
  }

  async #onPointer(result: PointerResult): Promise<void> {
    if (!isAnswer(result)) return;
    if (!this.#answered) this.#parts.log('update_judge_answered', { answer: result.kind });
    this.#answered = true;
    if (result.kind === 'refused') this.#refused = true;
    await this.#check();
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
    const judged = judgeReport(this.#row, report, {
      refused: this.#refused,
      answered: this.#answered,
      activeUnchanged,
    });
    if (typeof judged === 'object') {
      await this.#settle('failed', judged.fail);
      return;
    }
    this.#counted += 1;
    this.#run = judged === 'healthy' ? this.#run + 1 : 0;
    if (this.#run >= HEALTHY_IN_A_ROW) this.#reportsHold = true;
    await this.#check();
  }

  async #check(): Promise<void> {
    if (this.#reportsHold && (!this.#needsNetwork || (this.#answered && this.#fileHost))) {
      await this.#settle('confirmed', null);
    }
  }

  async #atDeadline(): Promise<void> {
    if (this.#reportsHold) {
      // Only rule 3 is missing. With no answer from the API the network dropped: not the
      // release's fault, and not proof of its health. With the API answering, the release's own
      // file host did not serve it: a release that could never update again.
      if (this.#answered) await this.#settle('failed', 'file_host');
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

/** What one request to the file host showed. Only `verified` counts. */
export type FileHostCheck = 'verified' | 'differs' | 'status' | 'unreachable';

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

/**
 * Asks the file host for this release's release.json, `<fileBase>/<product>/<sequence>/
 * release.json` (design section 9), with no token, and compares it byte for byte with the one on
 * the disk. Never throws.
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
      return 'status';
    }
    const bytes = await readBody(answer, maxSignedFileBytes(RELEASE_KIND));
    const own = await readFile(join(parts.releaseDir, RELEASE_FILE));
    return bytes !== null && own.equals(bytes) ? 'verified' : 'differs';
  } catch {
    return 'unreachable';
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
 * the copy, so the next start tries again. Never throws: a fault is logged.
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

const errorCode = (error: unknown): string | null =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : null;
