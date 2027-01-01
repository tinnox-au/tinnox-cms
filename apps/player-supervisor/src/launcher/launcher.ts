// The launcher's process (docs/linux-player-update-design.md, sections 2, 6 and 7.2): it chooses
// the release to run, starts its supervisor as its child, watches the child, and carries out what
// the selection logic (selection.ts) decides. It is the only writer of the selection and the marks.
//
// Every event goes through one queue, one at a time: the launcher's start, the child's end, a
// verdict, the verdict limit, the demotion window, a stop signal, and a write tried again. For
// each, the launcher reads the key set held now, checks the releases the decision asks for (the
// whole tree, facts.ts), and then applies the decision in the design's order: the marks, then the
// selection (not after a failed marks write), then the child, then the trash. A directory is moved
// to the trash only once the selection on the disk no longer names it and the child has started.
//
// Watching the child:
//   - its health route every 10 s on loopback; no answer for the hang time (60 s by design) is a
//     hang: SIGTERM, then SIGKILL after 10 s, and its end is a hang;
//   - while it is judged (a trial, or a release restored after a failed trial), the update
//     directory every second for a verdict, and the verdict limit (120 s by design) from its
//     start;
//   - its end: with a request note, a switch (step S2); without one, an end that may count
//     towards demotion. A verdict it wrote before it ended is read first. The launcher says how
//     it ended (an exit code, a signal it did not send, a start that failed, a hang), since only
//     an exit code is the release's own doing (selection.ts, Ending);
//   - the demotion window: a child that ran that long clears the count of ends.
// The hang time, the verdict limit and the healthy window handed to the child are the design's
// (TRIAL_LIMITS of keyset.ts) unless the key set held raises them: the roots may, the release on
// trial never does.
// A stop signal (SIGTERM, SIGINT) is an event too: a trial cut off by it is recorded, the child is
// stopped (SIGTERM, then SIGKILL) and the launcher exits 0. An end of the child after the signal
// is not an end of its own: the signal may have reached the whole control group. So the end of a
// trial child waits a moment (trialExitGraceMs) before it is decided on, for a signal that comes
// just after it. The wait before a start (the backoff) ends at a stop signal, and no child is
// started after one.
//
// The launcher never exits for a fault of the device (design section 13): reads that fail are
// `unreadable`, removals and syncs are best effort, and an event that still cannot be carried out
// with no child running starts the factory release with nothing written and no judge, then tries
// the normal start again later, with a backoff. Only a bad configuration exits (main.ts). Starts
// of a child are spaced by a backoff from 2 s to 60 s, back to 2 s once a child has run for the
// demotion window. Stopping a child gives up waiting 10 s after SIGKILL: a process stuck on a
// failing card must not hold the queue.
//
// Every time, the clock and the child are given (main.ts gives the real ones), so the tests can
// drive this file with a clock of their own and a child that is not a process.
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  KEYSET_FILE,
  loadTrust,
  TRIAL_LIMITS,
  type KeySet,
  type TrialLimits,
} from '../update/keyset.ts';
import {
  readRequest,
  readVerdict,
  removeNotes,
  REQUEST_FILE,
  VERDICT_FILE,
} from '../update/notes.ts';
import { errorCode } from '../update/release.ts';
import {
  openUpdateDirectory,
  readMarks,
  readSelection,
  removeTempFiles,
  writeMarks,
  writeSelection,
  type Generation,
} from '../update/selection-files.ts';
import {
  decide,
  FACTORY,
  factoryFallback,
  higherLevel,
  namedBy,
  releaseId,
  sequenceOfId,
  type Action,
  type Child,
  type Decision,
  type DecideInput,
  type Ending,
  type Judge,
  type LauncherEvent,
  type Limits,
  type Marks,
  type ReleaseFacts,
  type ReleaseId,
  type Selection,
  type StartPlan,
} from '../update/selection.ts';
import { childEnvironment, type SpawnedChild } from './child.ts';
import type { LauncherConfig, Timing } from './config.ts';
import { checkDataMount, ensureDirectory, listLeftovers, moveToTrash, removeTree } from './disk.ts';
import { checkRelease } from './facts.ts';
import type { Log } from './log.ts';

/** A monotonic clock in milliseconds, and a timer that can be cancelled. */
export interface Clock {
  now(): number;
  /** Runs `run` after `ms`; the function returned cancels it. */
  after(ms: number, run: () => void): () => void;
}

/** The two writes of selection-files.ts; a test may make them fail. */
export interface FileWrites {
  writeSelection(dir: string, selection: Selection): Promise<void>;
  writeMarks(dir: string, marks: Marks): Promise<void>;
}

export interface LauncherDeps {
  readonly config: LauncherConfig;
  readonly limits: Limits;
  readonly timing: Timing;
  /** True when `limits` and `timing` are a test's (limitsOf): every child is told. */
  readonly testLimits: boolean;
  readonly log: Log;
  readonly clock: Clock;
  readonly spawn: (plan: StartPlan, env: Record<string, string>) => SpawnedChild;
  /** One health request: true when the child answered. */
  readonly probe: () => Promise<boolean>;
  /** Ends the process (main.ts); called once. */
  readonly exit: (code: number) => void;
  readonly writes?: FileWrites;
  /** The mount table; /proc/self/mounts by default. */
  readonly mounts?: string;
}

type TimerName = 'health' | 'poll' | 'limit' | 'settle' | 'kill';

/** A child the launcher started. */
interface Running {
  readonly plan: StartPlan;
  /**
   * Started by the launcher's own fallback (fail), outside the selection: nothing is decided on
   * it, and its end tries the normal start again.
   */
  readonly fallback: boolean;
  /** The trial's limits this child runs under: the design's, or those the key set raised. */
  readonly limits: TrialLimits;
  /** The plan's judge until a verdict or the limit settles it; then `none`. */
  judge: Judge;
  readonly handle: SpawnedChild;
  readonly startedAt: number;
  lastAnswer: number;
  probing: boolean;
  verdictQueued: boolean;
  hung: boolean;
  /** Stopped by the launcher: its end is not an event. */
  stopped: boolean;
  ended: {
    readonly code: number | null;
    readonly signal: string | null;
    readonly ranMs: number;
  } | null;
  readonly exited: Promise<void>;
  readonly timers: Map<TimerName, () => void>;
}

const NO_JUDGE: Judge = { kind: 'none' };

const childOf = (running: Running): Child => ({
  release: running.plan.release,
  judge: running.judge,
  repair: running.plan.repair,
});

/** A limit the key set raised above the design's value replaces the configured one if higher. */
const raised = (configured: number, fromKeySet: number, design: number): number =>
  fromKeySet > design ? Math.max(configured, fromKeySet) : configured;

/** How a child the launcher neither stopped nor found hung ended (selection.ts, Ending). */
const endingOf = (code: number | null, signal: string | null): Ending => {
  if (code !== null) return { kind: 'exited', code };
  return signal === null ? { kind: 'not_started' } : { kind: 'killed', signal };
};

export class Launcher {
  private readonly deps: LauncherDeps;
  private readonly writes: FileWrites;
  /** What the launcher holds; the files say this unless a write is still owed. */
  private selection: Selection | null = null;
  private marks: Marks | null = null;
  private selectionOwed = false;
  private marksOwed = false;
  /** Directories to move to the trash once nothing is owed and the child no longer runs them. */
  private readonly trash = new Set<ReleaseId>();
  /** The facts of the last event: the manifest of the release it started. */
  private facts: ReadonlyMap<ReleaseId, ReleaseFacts> = new Map();
  private child: Running | null = null;
  private lastStart: number | null = null;
  /** The least time before the next start of a child (the backoff). */
  private gapMs: number;
  /** The wait before the normal start is tried again after a failure (the same backoff). */
  private recoverMs: number;
  private cancelRecover: (() => void) | null = null;
  /** The trial's limits of the key set held at the last event. */
  private keySetLimits: TrialLimits = TRIAL_LIMITS;
  private queue: Promise<void> = Promise.resolve();
  private stopping = false;
  private finished = false;
  private cancelRetry: (() => void) | null = null;
  /** Ends the wait before a start now (sleep); null when nothing waits. */
  private wake: (() => void) | null = null;
  private trustSeen = '';
  private readonly background = new Set<Promise<void>>();

  constructor(deps: LauncherDeps) {
    this.deps = deps;
    this.writes = deps.writes ?? { writeSelection, writeMarks };
    this.gapMs = deps.timing.startGapMs;
    this.recoverMs = deps.timing.startGapMs;
  }

  /** Steps 1 to 4 of design section 2, then the first child. */
  start(): void {
    this.enqueue(() => this.begin());
  }

  /** SIGTERM or SIGINT. A second signal changes nothing. */
  stop(signal: string): void {
    if (this.stopping) return;
    this.stopping = true;
    this.deps.log('stopping', { signal });
    // The queue may be waiting out the backoff before a start, up to a minute: the unit's stop
    // does not wait that long.
    this.wake?.();
    this.enqueue(async () => {
      const running = this.child;
      const child = running === null || running.fallback ? null : childOf(running);
      await this.runEvent({ kind: 'stop', child });
    });
  }

  /** For tests: resolves when the removals that run in the background are done. */
  async backgroundDone(): Promise<void> {
    while (this.background.size > 0) await Promise.all([...this.background]);
  }

  private enqueue(task: () => Promise<void>): void {
    this.queue = this.queue
      .then(() => (this.finished ? undefined : task()))
      .catch((error: unknown) => this.fail(error));
  }

  // --- the start ---------------------------------------------------------------------------------

  /**
   * The start, also when tried again after a failure. Everything before the decision is best
   * effort: a directory that cannot be made, a leftover or a note that cannot be removed is
   * logged, and the start goes on to choose a release.
   */
  private async begin(): Promise<void> {
    const { config, log } = this.deps;
    await this.attempt('update_directory', () => openUpdateDirectory(config.updateDir));
    await this.attempt('releases_directory', () => ensureDirectory(config.releasesDir));
    await this.attempt('player_directory', () => ensureDirectory(config.playerDir));

    const mount = await checkDataMount(config.dataRoot, this.deps.mounts ?? '/proc/self/mounts');
    if (mount.kind === 'unsafe')
      log('data_mount_unsafe', { reason: mount.reason, type: mount.type });
    if (mount.kind === 'unknown') log('data_mount_unknown', { reason: mount.reason });

    // What earlier runs left is removed only while no child runs. When the start is tried again
    // beside the launcher's own fallback child, a temporary file, a staging tree or a note may be
    // that child's work in progress: they stay, and the notes go when it is replaced (startChild).
    if (this.child === null) await this.removeLeftBehind();

    const selection = await readSelection(config.updateDir);
    this.logGeneration('selection', 'file', selection.file);
    if (selection.previous !== null)
      this.logGeneration('selection', 'previous', selection.previous);
    const marks = await readMarks(config.updateDir);
    this.logGeneration('marks', 'file', marks.file);
    this.logGeneration('marks', 'previous', marks.previous);
    this.selection = selection.selection;
    this.marks = marks.marks;
    this.selectionOwed = false;
    this.marksOwed = false;
    await this.runEvent({ kind: 'start' });
  }

  /** Temporary files, the `.trash-*` and `.staging-*` trees, and notes nobody read. */
  private async removeLeftBehind(): Promise<void> {
    const { config, log } = this.deps;
    const temp = await removeTempFiles(config.updateDir);
    if (temp.removed > 0) log('temp_files_removed', { count: temp.removed });
    for (const code of temp.failed) log('remove_failed', { what: 'temp_file', code });

    // Listed now, before any child runs: a staging tree a new supervisor starts is not among them.
    await this.attempt('leftovers', async () => {
      this.removeInBackground(await listLeftovers(config.releasesDir), 'leftovers_removed');
    });

    // Step 2: notes left from before this start are not read (section 6, S1 and S4).
    const [request, verdict] = await Promise.all([
      readRequest(config.updateDir),
      readVerdict(config.updateDir),
    ]);
    if (request.kind !== 'none') log('note_dropped', { note: 'request' });
    if (verdict.kind !== 'none') log('note_dropped', { note: 'verdict' });
    await this.removeNotes();
  }

  /** Runs one step of the start that may fail without stopping it: the failure is logged. */
  private async attempt(step: string, run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (error) {
      this.deps.log('start_step_failed', { step, code: errorCode(error) });
    }
  }

  /** Removes notes (both by default); a removal that fails is logged and the launcher goes on. */
  private async removeNotes(names?: readonly string[]): Promise<void> {
    const failed = await removeNotes(this.deps.config.updateDir, names);
    for (const code of failed) this.deps.log('remove_failed', { what: 'note', code });
  }

  private logGeneration(file: string, generation: string, read: Generation<unknown>): void {
    if (read.kind === 'unreadable') {
      this.deps.log('file_unreadable', { file, generation, reason: read.reason });
    }
  }

  // --- one event -----------------------------------------------------------------------------------

  /** The key set held now (design 3.3), read again for each event: the supervisor may rotate it. */
  private async keySet(): Promise<KeySet | null> {
    const { config, log } = this.deps;
    const trust = await loadTrust({
      trustDir: config.trustDir,
      dataKeySetPath: join(config.updateDir, KEYSET_FILE),
    });
    const fields = trust.ok
      ? {
          source: trust.source,
          version: trust.keySet.version,
          data: trust.dataRefusal ?? undefined,
        }
      : {
          reason: trust.reason,
          image: trust.imageRefusal ?? undefined,
          data: trust.dataRefusal ?? undefined,
        };
    this.keySetLimits = trust.ok ? trust.keySet.limits : TRIAL_LIMITS;
    const limits = this.keySetLimits;
    const seen = JSON.stringify({ ...fields, limits });
    if (seen !== this.trustSeen) {
      this.trustSeen = seen;
      log(trust.ok ? 'keyset_in_use' : 'keyset_unusable', fields);
      if (limits !== TRIAL_LIMITS) {
        log('keyset_trial_limits', {
          healthyWithinMs: limits.healthyWithinMs,
          verdictLimitMs: limits.verdictLimitMs,
          hangAfterMs: limits.hangAfterMs,
        });
      }
    }
    return trust.ok ? trust.keySet : null;
  }

  /** Decides one event, checking the releases the decision asks for, and applies it. */
  private async runEvent(event: LauncherEvent): Promise<Action> {
    const { config, log, limits } = this.deps;
    const keySet = await this.keySet();
    const installed = await this.installed();
    const facts = new Map<ReleaseId, ReleaseFacts>();
    const input: DecideInput = {
      selection: this.selection,
      marks: this.marks,
      installed,
      facts,
      event,
      limits,
      keysetFloor: keySet?.minSequence ?? 0,
    };
    let decision: Decision | null = null;
    while (decision === null) {
      const step = decide(input);
      if (step.kind === 'decided') {
        decision = step.decision;
        continue;
      }
      // decide asks for each release once; a second ask would never end.
      if (facts.has(step.release)) throw new Error('the selection asked for a release twice');
      const checked = await checkRelease(step.release, {
        releasesDir: config.releasesDir,
        factoryDir: config.factoryDir,
        keySet,
        product: config.product,
        environment: config.environment,
      });
      log('release_checked', {
        sequence: checked.sequence ?? sequenceOfId(step.release) ?? undefined,
        factory: step.release === FACTORY ? true : undefined,
        result: checked.result,
        file: checked.file,
      });
      facts.set(step.release, checked.facts);
    }
    this.facts = facts;
    return this.apply(decision);
  }

  /** The names in releases/; none when it cannot be read (only a lost selection uses them). */
  private async installed(): Promise<string[]> {
    try {
      return await readdir(this.deps.config.releasesDir);
    } catch (error) {
      this.deps.log('releases_unreadable', { code: errorCode(error) });
      return [];
    }
  }

  /** Marks, then selection, then the child, then the trash (design section 6). */
  private async apply(decision: Decision): Promise<Action> {
    const { log } = this.deps;
    const before = { selection: this.selection, selectionOwed: this.selectionOwed };
    this.selection = decision.selection;
    this.marks = decision.marks;
    this.selectionOwed ||= decision.writeSelection;
    this.marksOwed ||= decision.writeMarks;
    const written = await this.writeOwed();
    // Logged once the files say so (or a write failed, which is logged before them).
    for (const event of decision.events) {
      log(event.code, { sequence: event.sequence, reason: event.reason, count: event.count });
    }
    if (!written && decision.ifWriteFails.kind === 'instead') {
      // No trial starts without its selection: the launcher holds the one it held before. Not so
      // the marks: a write that failed may still have reached the file, and a launcher that went on
      // at a lower state level than the file's would demote the last release that can read it. So
      // the trial's marks stay (owed, if they were not written), and their level counts from now
      // on, as it will at the next start. With no selection to go back to, the marks alone hold it,
      // and the next decision on a child's end takes it from there.
      this.selection = before.selection && {
        ...before.selection,
        level: higherLevel(before.selection.level, decision.marks.level),
      };
      this.selectionOwed = before.selectionOwed;
      log('decision_not_written');
      await this.act(decision.ifWriteFails.action);
      return decision.ifWriteFails.action;
    }
    // `proceed`: the files on the disk say what the next start does, and the write is owed to
    // the next event. `retry`: after a healthy trial, it is also tried again on its own.
    if (!written && decision.ifWriteFails.kind === 'retry') this.retryLater();
    for (const id of decision.trash) this.trash.add(id);
    await this.act(decision.action);
    await this.emptyTrash();
    return decision.action;
  }

  /** Writes what is owed: the marks first, and the selection only after them. */
  private async writeOwed(): Promise<boolean> {
    const { config, log } = this.deps;
    try {
      if (this.marksOwed && this.marks !== null)
        await this.writes.writeMarks(config.updateDir, this.marks);
      this.marksOwed = false;
    } catch (error) {
      log('write_failed', { file: 'marks', code: errorCode(error) });
      return false;
    }
    try {
      if (this.selectionOwed && this.selection !== null) {
        await this.writes.writeSelection(config.updateDir, this.selection);
      }
      this.selectionOwed = false;
    } catch (error) {
      log('write_failed', { file: 'selection', code: errorCode(error) });
      return false;
    }
    return true;
  }

  /** After a healthy trial: the write is tried again every writeRetryMs while the child runs. */
  private retryLater(): void {
    if (this.cancelRetry !== null || this.finished) return;
    this.cancelRetry = this.deps.clock.after(this.deps.timing.writeRetryMs, () => {
      this.cancelRetry = null;
      this.enqueue(async () => {
        if (!this.selectionOwed && !this.marksOwed) return;
        if (!(await this.writeOwed())) {
          this.retryLater();
          return;
        }
        this.deps.log('write_retried');
        await this.emptyTrash();
      });
    });
  }

  private async act(action: Action): Promise<void> {
    if (action.kind === 'start') {
      await this.stopChild();
      await this.startChild(action.plan);
    } else if (action.kind === 'exit') {
      await this.finish(0);
    } else {
      this.settleJudge();
    }
  }

  /**
   * A verdict or the limit may have settled the child's judge: a trial that is no longer in the
   * selection, a restored release with no pending mark. It is then judged no more.
   */
  private settleJudge(): void {
    const running = this.child;
    if (running === null || this.selection === null) return;
    const { trial, pending } = this.selection;
    const settled =
      (running.judge.kind === 'trial' &&
        (trial === null || releaseId(trial.release) !== running.plan.release)) ||
      (running.judge.kind === 'restored' && pending === null);
    if (!settled) return;
    running.judge = NO_JUDGE;
    this.cancel(running, 'poll');
    this.cancel(running, 'limit');
  }

  // --- the trash -------------------------------------------------------------------------------------

  private async emptyTrash(): Promise<void> {
    if (this.selectionOwed || this.marksOwed || this.trash.size === 0) return;
    const { config, log } = this.deps;
    // The directories the selection names stay installed (as selection.ts trashes).
    const named = this.selection === null ? new Set<ReleaseId>() : namedBy(this.selection);
    for (const id of [...this.trash]) {
      if (this.child?.plan.release === id) continue;
      this.trash.delete(id);
      if (id === FACTORY || named.has(id)) continue;
      try {
        const moved = await moveToTrash(config.releasesDir, id);
        if (moved === null) continue;
        log('release_trashed', { sequence: sequenceOfId(id) ?? undefined });
        this.removeInBackground([moved], 'trash_removed');
      } catch (error) {
        log('trash_failed', { code: errorCode(error) });
      }
    }
  }

  private removeInBackground(paths: readonly string[], event: string): void {
    if (paths.length === 0) return;
    const work = (async () => {
      let removed = 0;
      for (const path of paths) {
        try {
          await removeTree(path);
          removed += 1;
        } catch (error) {
          this.deps.log('remove_failed', { code: errorCode(error) });
        }
      }
      if (removed > 0) this.deps.log(event, { count: removed });
    })();
    this.background.add(work);
    void work.finally(() => this.background.delete(work));
  }

  // --- the child ---------------------------------------------------------------------------------------

  /** Waits `ms`, or until a stop signal if that comes first (stop). */
  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      if (ms <= 0 || this.stopping) {
        resolve();
        return;
      }
      let cancel: () => void = () => undefined;
      this.wake = () => {
        this.wake = null;
        cancel();
        resolve();
      };
      cancel = this.deps.clock.after(ms, () => this.wake?.());
    });
  }

  private later(running: Running, name: TimerName, ms: number, run: () => void): void {
    this.cancel(running, name);
    running.timers.set(name, this.deps.clock.after(ms, run));
  }

  private cancel(running: Running, name: TimerName): void {
    running.timers.get(name)?.();
    running.timers.delete(name);
  }

  /** The trial's limits for a child started now: the configured ones, raised by the key set. */
  private childLimits(): TrialLimits {
    const { timing } = this.deps;
    const set = this.keySetLimits;
    return {
      healthyWithinMs: raised(
        timing.healthyWithinMs,
        set.healthyWithinMs,
        TRIAL_LIMITS.healthyWithinMs,
      ),
      verdictLimitMs: raised(
        timing.verdictLimitMs,
        set.verdictLimitMs,
        TRIAL_LIMITS.verdictLimitMs,
      ),
      hangAfterMs: raised(timing.hangAfterMs, set.hangAfterMs, TRIAL_LIMITS.hangAfterMs),
    };
  }

  private async startChild(plan: StartPlan, fallback = false): Promise<void> {
    const { config, clock, timing, limits, log } = this.deps;
    if (this.lastStart !== null) await this.sleep(this.lastStart + this.gapMs - clock.now());
    // A stop signal came: the launcher is about to exit, and a child started now would only be
    // stopped again.
    if (this.stopping) return;
    if (this.lastStart !== null) {
      this.gapMs = Math.min(this.gapMs * 2, Math.max(timing.startGapMaxMs, timing.startGapMs));
    }
    // A note left by an earlier child is not this one's.
    await this.removeNotes();
    const facts = this.facts.get(plan.release);
    const manifest =
      facts !== undefined && (facts.check === 'ok' || facts.check === 'damaged')
        ? facts.manifest
        : null;
    const childLimits = this.childLimits();
    const env = childEnvironment(
      config,
      childLimits.healthyWithinMs,
      this.deps.testLimits,
      plan,
      manifest,
    );
    const handle = this.deps.spawn(plan, env);
    const startedAt = clock.now();
    this.lastStart = startedAt;
    let exited: () => void = () => undefined;
    const running: Running = {
      plan,
      fallback,
      limits: childLimits,
      judge: plan.judge,
      handle,
      startedAt,
      lastAnswer: startedAt,
      probing: false,
      verdictQueued: false,
      hung: false,
      stopped: false,
      ended: null,
      exited: new Promise((resolve) => {
        exited = resolve;
      }),
      timers: new Map(),
    };
    this.child = running;
    log('child_started', {
      sequence: manifest?.sequence,
      factory: plan.release === FACTORY ? true : undefined,
      judge: plan.judge.kind,
      repair: plan.repair,
      fallback: fallback ? true : undefined,
    });
    handle.onExit((code, signal) => {
      running.ended = { code, signal, ranMs: Math.max(0, Math.round(clock.now() - startedAt)) };
      for (const cancel of running.timers.values()) cancel();
      running.timers.clear();
      exited();
      log('child_exited', {
        code,
        signal,
        ranMs: running.ended.ranMs,
        hung: running.hung ? true : undefined,
      });
      if (running.stopped) return;
      if (running.fallback) {
        this.enqueue(() => this.onFallbackEnded(running));
      } else if (running.judge.kind === 'trial') {
        // A stop signal that comes just after the trial child's end is a stop, not a failure.
        clock.after(timing.trialExitGraceMs, () => this.enqueue(() => this.onEnded(running)));
      } else {
        this.enqueue(() => this.onEnded(running));
      }
    });
    this.watchHealth(running);
    if (fallback) return;
    if (running.judge.kind !== 'none') this.watchVerdict(running);
    this.later(running, 'settle', limits.demoteWindowMs, () =>
      this.enqueue(async () => {
        if (this.child !== running || this.stopping) return;
        // A child that ran this long ends the backoff.
        this.gapMs = timing.startGapMs;
        await this.runEvent({ kind: 'settled', child: childOf(running) });
      }),
    );
  }

  /** True once the child has exited; false when `ms` passed first. */
  private exitedWithin(running: Running, ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      const cancel = this.deps.clock.after(ms, () => resolve(false));
      void running.exited.then(() => {
        cancel();
        resolve(true);
      });
    });
  }

  /**
   * Stops the child, if one runs: SIGTERM, then SIGKILL after the grace. A child that has not
   * ended a grace after SIGKILL (stuck in the kernel on a failing card) is given up on: logged,
   * and the launcher goes on.
   */
  private async stopChild(): Promise<void> {
    const running = this.child;
    if (running === null) return;
    this.child = null;
    running.stopped = true;
    for (const cancel of running.timers.values()) cancel();
    running.timers.clear();
    if (running.ended !== null) return;
    const { log, timing } = this.deps;
    log('child_stopping');
    running.handle.kill('SIGTERM');
    if (await this.exitedWithin(running, timing.killGraceMs)) return;
    running.handle.kill('SIGKILL');
    if (await this.exitedWithin(running, timing.killGraceMs)) return;
    log('child_not_ended');
  }

  private watchHealth(running: Running): void {
    const { clock, timing, log } = this.deps;
    const { hangAfterMs } = running.limits;
    const tick = (): void => {
      if (running.ended !== null || running.stopped) return;
      this.later(running, 'health', timing.healthIntervalMs, tick);
      if (running.probing || running.hung) return;
      running.probing = true;
      void this.deps
        .probe()
        .catch(() => false)
        .then((answered) => {
          running.probing = false;
          const now = clock.now();
          if (answered) running.lastAnswer = now;
          if (answered || running.hung || running.ended !== null || running.stopped) return;
          if (now - running.lastAnswer < hangAfterMs) return;
          running.hung = true;
          log('child_hung', { silentMs: Math.round(now - running.lastAnswer) });
          running.handle.kill('SIGTERM');
          this.later(running, 'kill', timing.killGraceMs, () => running.handle.kill('SIGKILL'));
        });
    };
    this.later(running, 'health', timing.healthIntervalMs, tick);
  }

  private watchVerdict(running: Running): void {
    const { config, timing } = this.deps;
    const judged = () => this.child === running && running.judge.kind !== 'none' && !this.stopping;
    const poll = (): void => {
      if (running.judge.kind === 'none' || running.ended !== null) return;
      this.later(running, 'poll', timing.verdictPollMs, poll);
      if (running.verdictQueued) return;
      running.verdictQueued = true;
      this.enqueue(async () => {
        running.verdictQueued = false;
        if (!judged()) return;
        const verdict = await readVerdict(config.updateDir);
        if (verdict.kind === 'none') return;
        await this.removeNotes([VERDICT_FILE]);
        await this.runEvent({ kind: 'verdict', child: childOf(running), verdict });
      });
    };
    this.later(running, 'poll', timing.verdictPollMs, poll);
    this.later(running, 'limit', running.limits.verdictLimitMs, () =>
      this.enqueue(async () => {
        if (!judged()) return;
        await this.runEvent({ kind: 'no_verdict', child: childOf(running) });
      }),
    );
  }

  /** The child ended on its own, or hung and was killed. */
  private async onEnded(running: Running): Promise<void> {
    const { config } = this.deps;
    const ended = running.ended;
    if (this.child !== running || this.stopping || ended === null) return;
    // A verdict written just before the end is the child's last word: read it first.
    if (running.judge.kind !== 'none') {
      const verdict = await readVerdict(config.updateDir);
      if (verdict.kind !== 'none') {
        await this.removeNotes([VERDICT_FILE]);
        const action = await this.runEvent({ kind: 'verdict', child: childOf(running), verdict });
        if (action.kind !== 'continue' || this.child !== running) return;
      }
    }
    this.child = null;
    const request = await readRequest(config.updateDir);
    if (request.kind !== 'none') await this.removeNotes([REQUEST_FILE]);
    const ending: Ending = running.hung ? { kind: 'hung' } : endingOf(ended.code, ended.signal);
    await this.runEvent({
      kind: 'ended',
      child: childOf(running),
      ending,
      ranMs: ended.ranMs,
      request,
    });
  }

  // --- the end -------------------------------------------------------------------------------------------

  private async finish(code: number): Promise<void> {
    if (this.finished) return;
    this.finished = true;
    this.cancelRetry?.();
    this.cancelRetry = null;
    this.cancelRecover?.();
    this.cancelRecover = null;
    try {
      await this.stopChild();
    } finally {
      this.deps.log('stopped', { code });
      this.deps.exit(code);
    }
  }

  /**
   * An event that could not be carried out (something failed that the files' own checks and the
   * best-effort steps do not cover). The launcher never exits for it, which would leave the screen
   * black with systemd starting it again for good:
   *   - while stopping, it stops the child and exits 0;
   *   - a child of the selection that still runs goes on, and so do the events after it;
   *   - with no child, the factory release starts with nothing written and no judge (in repair
   *     mode when it cannot read the level known), and the normal start is tried again later.
   * A child that has ended is no child, even while the launcher still holds it: the event that
   * failed may be the one that decides on its end, and nothing else would start another.
   */
  private async fail(error: unknown): Promise<void> {
    const { log, exit } = this.deps;
    log('launcher_failed', {
      error: error instanceof Error ? error.name : 'unknown',
      code: errorCode(error),
    });
    if (this.finished) return;
    if (this.stopping) {
      await this.finish(0).catch(() => exit(0));
      return;
    }
    if (this.child !== null && this.child.ended !== null) this.child = null;
    const running = this.child;
    if (running !== null && !running.fallback) return;
    if (running === null) {
      try {
        await this.startFallback();
      } catch (fallbackError) {
        log('fallback_failed', { code: errorCode(fallbackError) });
      }
    }
    this.recoverLater();
  }

  /** The factory release, outside the selection: nothing written, nothing judged. */
  private async startFallback(): Promise<void> {
    const { config } = this.deps;
    const checked = await checkRelease(FACTORY, {
      releasesDir: config.releasesDir,
      factoryDir: config.factoryDir,
      keySet: null,
      product: config.product,
      environment: config.environment,
    });
    const level = higherLevel(this.selection?.level ?? null, this.marks?.level ?? null);
    const plan = factoryFallback(checked.facts, level);
    this.facts = new Map([[FACTORY, checked.facts]]);
    this.deps.log('fallback_started', { repair: plan.repair });
    await this.startChild(plan, true);
  }

  /** Tries the normal start again after the backoff. */
  private recoverLater(): void {
    if (this.cancelRecover !== null || this.finished || this.stopping) return;
    const { timing } = this.deps;
    const wait = this.recoverMs;
    this.recoverMs = Math.min(wait * 2, Math.max(timing.startGapMaxMs, timing.startGapMs));
    this.cancelRecover = this.deps.clock.after(wait, () => {
      this.cancelRecover = null;
      this.enqueue(() => this.recover());
    });
  }

  /** The normal start again, while the fallback child runs: it is replaced once a choice is made. */
  private async recover(): Promise<void> {
    if (this.stopping) return;
    this.deps.log('start_retried');
    await this.begin();
    this.recoverMs = this.deps.timing.startGapMs;
  }

  /** The fallback child ended: the normal start is tried again now, spaced by the backoff. */
  private async onFallbackEnded(running: Running): Promise<void> {
    if (this.child !== running || this.stopping) return;
    this.child = null;
    this.cancelRecover?.();
    this.cancelRecover = null;
    await this.recover();
  }
}
