// The search of the updater's decisions (update/decision-search.test.ts) walks a model of what the
// launcher does with a decision and of what a write that fails or is cut leaves on the disk. This
// test holds that model to the real thing: the real Launcher class, over real files, signed release
// directories and the supervisor's real removal of superseded releases, takes the same steps in the
// same words, and after each one both must say the same: both generations of both files, the
// release directories, what the launcher holds, the child it runs and the lines it logs of its
// decision. A model that drifts from launcher.ts fails here, not in silence.
//
// One step of the walk is not taken here: a revoked key. The launcher's own check of a directory finds
// it (facts.test.ts); the walk gives the decision what that check would say. So what staging does with
// a copy under a revoked key is not compared here either: stage.test.ts holds that. A run with a
// directory that cannot be read is not taken as root, which reads every file.
import { chmod, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BASELINE,
  DeviceModel,
  SHORT_LIMITS,
  type DeviceState,
  type SearchRelease,
} from '../update/decision-search.test-support.ts';
import { realFileOps } from '../update/fs-ops.ts';
import { writeRequest, writeVerdict } from '../update/notes.ts';
import {
  MARKS_FILE,
  MARKS_MAX_BYTES,
  PREVIOUS_SUFFIX,
  readGeneration,
  SELECTION_FILE,
  SELECTION_MAX_BYTES,
  writeMarks,
  writeSelection,
  type WriteStepHook,
} from '../update/selection-files.ts';
import {
  FACTORY,
  sequenceOfId,
  type EventCode,
  type UpdateEvent,
  type Verdict,
} from '../update/selection.ts';
import type { ReleaseState } from '../update/release.ts';
import { removeSuperseded } from '../update/stage.ts';
import { limitsOf, loadLauncherConfig } from './config.ts';
import { FakeChild, ManualClock } from './fake-child.test-support.ts';
import { Launcher } from './launcher.ts';
import { install, makeRig, type Rig } from './launcher.test-support.ts';

const NEWER_STATE = { reads: [1, 2], writes: 2 };
const FIRST_STATE = { reads: [1, 2], writes: 1 };
const FIRST_ONLY = { reads: [1], writes: 1 };

/** What the releases of a run say: their levels, and the minimum that release 12 sets. */
interface RunWorld {
  readonly factory: ReleaseState;
  readonly eleven: ReleaseState;
  /** With 12 the floor rises once release 12 is confirmed, and release 11 is below it. */
  readonly minimum: 11 | 12;
  /** One more release, 13, and 12 on the first state level: the last one raises the level. */
  readonly three?: boolean;
}
const FLOOR_STAYS: RunWorld = { factory: FIRST_ONLY, eleven: FIRST_STATE, minimum: 11 };
const FLOOR_RISES: RunWorld = { ...FLOOR_STAYS, minimum: 12 };
const THREE: RunWorld = { ...FLOOR_STAYS, three: true };
/** Release 11 cannot read what 12 writes, and the factory release can. */
const ELEVEN_READS_LESS: RunWorld = { factory: FIRST_STATE, eleven: FIRST_ONLY, minimum: 11 };

/** Every line that is of a decision. The rest are the launcher's own (a child, a check, a write). */
const OF_A_DECISION: Readonly<Record<EventCode, true>> = {
  started: true,
  fallback: true,
  repair_mode: true,
  repaired: true,
  release_damaged: true,
  release_skipped: true,
  release_level_skipped: true,
  release_bad_skipped: true,
  selection_lost: true,
  marks_lost: true,
  trial_cut_off: true,
  trial_started: true,
  request_refused: true,
  request_unreadable: true,
  request_ignored: true,
  trial_confirmed: true,
  trial_failed: true,
  trial_inconclusive: true,
  trial_stopped: true,
  restored_healthy: true,
  environment: true,
  release_marked_bad: true,
  release_deferred: true,
  release_resting: true,
  release_demoted: true,
  demotion_held: true,
  ends_counted: true,
  ends_cleared: true,
  verdict_ignored: true,
  verdict_unreadable: true,
};

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** One write to fail or to cut, and where: the words of the walk's step names. */
interface WriteFault {
  readonly how: 'fail' | 'cut';
  readonly file: string;
  readonly stage: string;
}

/** The step of writeAtomically at which each stage of the model has just been reached. */
const STAGE_AT: Readonly<Record<string, readonly [step: string, when: string]>> = {
  start: ['write-temp', 'before'],
  older: ['rename-previous', 'after'],
  renamed: ['sync-directory', 'before'],
};

/** A device with the real launcher, its files in a temporary directory and a child that is none. */
class RealDevice {
  readonly rig: Rig;
  readonly releases: ReadonlyMap<number, SearchRelease>;
  launcher: Launcher | null = null;
  #clock = new ManualClock();
  #child: FakeChild | null = null;
  #answering = true;
  #fault: WriteFault | null = null;
  #powerWent = false;
  #lines: UpdateEvent[] = [];
  readonly #timing = limitsOf(null).timing;

  private constructor(rig: Rig, releases: ReadonlyMap<number, SearchRelease>) {
    this.rig = rig;
    this.releases = releases;
  }

  static async make({ factory, eleven, minimum, three = false }: RunWorld): Promise<RealDevice> {
    const rig = await makeRig(factory);
    const releases = new Map<number, SearchRelease>();
    for (const [sequence, minSequence, state] of [
      [11, 11, eleven],
      [12, minimum, three ? FIRST_STATE : NEWER_STATE],
      ...(three ? ([[13, 11, NEWER_STATE]] as const) : []),
    ] as const) {
      const { key, id, dir } = await install(rig, sequence, { minSequence, state });
      await rm(dir, { recursive: true });
      releases.set(sequence, { id, key, manifest: { sequence, minSequence, state } });
    }
    return new RealDevice(rig, releases);
  }

  /** What the launcher holds, or null when the device is off. */
  held() {
    const { launcher } = this;
    if (launcher === null) return null;
    const child = launcher['child'];
    return {
      selection: launcher['selection'],
      marks: launcher['marks'],
      selectionOwed: launcher['selectionOwed'],
      marksOwed: launcher['marksOwed'],
      child: child && {
        release: child.plan.release,
        repair: child.plan.repair,
        judge: child.judge,
      },
    };
  }

  /** Both generations of both files, as the reader of each finds them, and the directories. */
  async onDisk() {
    const read = async (name: string, format: string, max: number): Promise<unknown> => {
      const found = await readGeneration(join(this.rig.updateDir, name), format, max);
      if (found.kind === 'read') return found.value;
      return found.kind === 'absent' ? null : 'torn';
    };
    const selection = (name: string) => read(name, 'tinnox-player-selection', SELECTION_MAX_BYTES);
    const marks = (name: string) => read(name, 'tinnox-player-marks', MARKS_MAX_BYTES);
    return {
      selection: await selection(SELECTION_FILE),
      olderSelection: await selection(`${SELECTION_FILE}${PREVIOUS_SUFFIX}`),
      marks: await marks(MARKS_FILE),
      olderMarks: await marks(`${MARKS_FILE}${PREVIOUS_SUFFIX}`),
      directories: (await readdir(this.rig.releasesDir))
        .filter((name) => sequenceOfId(name) !== null)
        .sort(),
    };
  }

  /** Takes one step of the walk by its name, and gives the lines logged of a decision. */
  async take(name: string): Promise<readonly UpdateEvent[]> {
    this.#lines = [];
    const [event = '', end] = name.split(', ');
    if (end !== undefined) {
      const [how, file = '', stage = ''] = end.split(' ');
      this.#fault = { how: how === 'cut' ? 'cut' : 'fail', file, stage };
    }
    await this.#event(event);
    if (this.#fault !== null) throw new Error(`"${name}" named a write that never came`);
    if (this.#powerWent) this.#off();
    return this.#lines;
  }

  async #event(event: string): Promise<void> {
    const [what = '', which = ''] = event.split(' ');
    const child = this.#child;
    switch (what) {
      case 'start':
        return this.#start();
      case 'point':
        return;
      case 'cut':
        return this.#off();
      case 'stop':
        this.#running().stop('SIGTERM');
        await this.#idle();
        return this.#off();
      case 'settled':
        return this.#pass(SHORT_LIMITS.demoteWindowMs);
      case 'no_verdict':
        return this.#pass(this.#timing.verdictLimitMs);
      case 'retry':
        this.#clock.advance(this.#timing.writeRetryMs);
        return this.#idle();
      case 'exited':
        child?.exit(1);
        return this.#ended();
      case 'not_started':
        child?.exit(null, null);
        return this.#ended();
      case 'hung':
        this.#answering = false;
        while (child !== null && child.signals.length === 0) {
          this.#clock.advance(this.#timing.healthIntervalMs);
          await tick();
        }
        this.#answering = true;
        return this.#ended();
      case 'verdict': {
        const result = which as Verdict['result'];
        const release =
          child === null || child.plan.release === FACTORY
            ? FACTORY
            : this.#release(sequenceOfId(child.plan.release)).key;
        const reason = result === 'failed' ? 'unpaired' : null;
        await writeVerdict(this.rig.updateDir, { release, result, reason });
        this.#clock.advance(this.#timing.verdictPollMs);
        return this.#idle();
      }
      case 'request': {
        const { key } = this.#release(Number(which));
        await writeRequest(this.rig.updateDir, { release: key, baseline: BASELINE });
        child?.exit(0);
        return this.#ended();
      }
      case 'fetch':
        return this.#fetch(this.#release(Number(which)));
      case 'damage': {
        const { id } = this.#release(Number(which));
        return writeFile(join(this.rig.releasesDir, id, 'supervisor', 'main.js'), 'other bytes');
      }
      case 'block': {
        const { id } = this.#release(Number(which));
        return chmod(join(this.rig.releasesDir, id, 'release.json'), 0);
      }
      case 'readable':
        for (const id of await readdir(this.rig.releasesDir)) {
          if (sequenceOfId(id) === null) continue;
          await chmod(join(this.rig.releasesDir, id, 'release.json'), 0o644);
        }
        return;
      case 'remove': {
        const { id } = this.#release(Number(which));
        return rm(join(this.rig.releasesDir, id), { recursive: true });
      }
      case 'tear':
        return writeFile(join(this.rig.updateDir, `${which}.json`), 'torn');
      case 'lose':
        for (const file of which === 'both' ? ['selection', 'marks'] : [which]) {
          const path = join(this.rig.updateDir, `${file}.json`);
          await rm(path, { force: true });
          await rm(`${path}${PREVIOUS_SUFFIX}`, { force: true });
        }
        return;
      default:
        throw new Error(`no such step: ${event}`);
    }
  }

  #running(): Launcher {
    if (this.launcher === null) throw new Error('no launcher runs');
    return this.launcher;
  }

  #release(sequence: number | null): SearchRelease {
    const release = sequence === null ? undefined : this.releases.get(sequence);
    if (release === undefined) throw new Error(`no release ${sequence}`);
    return release;
  }

  /** The device is off: what the launcher held is gone, and so is its clock. */
  #off(): void {
    this.launcher = null;
    this.#child = null;
    this.#powerWent = false;
  }

  /** What the supervisor's download leaves: its own rule for the old ones, then the new one. */
  async #fetch(release: SearchRelease): Promise<void> {
    const { releasesDir, updateDir } = this.rig;
    const running = sequenceOfId(this.#child?.plan.release ?? FACTORY);
    const paths = { releasesDir, updateDir, downloadRoot: join(updateDir, 'download') };
    const from = running === null ? null : this.#release(running).key;
    await removeSuperseded(realFileOps, paths, release.key, from);
    await rm(join(releasesDir, release.id), { recursive: true, force: true });
    const { sequence, minSequence, state } = release.manifest;
    const { key } = await install(this.rig, sequence, { minSequence, state });
    expect(key).toEqual(release.key);
  }

  #onWriteStep(file: string): WriteStepHook {
    return async (step, when) => {
      const fault = this.#fault;
      if (fault === null || fault.file !== file) return;
      const [at, side] = STAGE_AT[fault.stage] ?? [];
      if (step !== at || when !== side) return;
      this.#fault = null;
      if (fault.how === 'fail') throw Object.assign(new Error('no space'), { code: 'ENOSPC' });
      this.#powerWent = true;
      await new Promise(() => undefined);
    };
  }

  async #start(): Promise<void> {
    const { rig } = this;
    this.#clock = new ManualClock();
    this.launcher = new Launcher({
      config: loadLauncherConfig(
        {
          TINNOX_LAUNCHER_DATA_ROOT: rig.dataRoot,
          TINNOX_LAUNCHER_TRUST_DIR: rig.trustDir,
          TINNOX_LAUNCHER_FACTORY_DIR: rig.factoryDir,
          TINNOX_LAUNCHER_PRODUCT: 'player-device-linux',
          TINNOX_LAUNCHER_ENVIRONMENT: 'https://api.example.test',
        },
        process.execPath,
      ),
      limits: SHORT_LIMITS,
      timing: this.#timing,
      testLimits: false,
      clock: this.#clock,
      log: (event, { sequence, reason, count } = {}) => {
        if (!Object.hasOwn(OF_A_DECISION, event)) return;
        this.#lines.push({ code: event, sequence, reason, count } as UpdateEvent);
      },
      spawn: (plan, env) => {
        this.#child = new FakeChild(plan, env);
        return this.#child;
      },
      probe: async () => this.#answering,
      exit: () => undefined,
      writes: {
        writeMarks: (dir, marks) => writeMarks(dir, marks, this.#onWriteStep('marks')),
        writeSelection: (dir, selection) =>
          writeSelection(dir, selection, this.#onWriteStep('selection')),
      },
      mounts: join(rig.dir, 'no-mounts'),
    });
    this.launcher.start();
    await this.#idle();
  }

  /** The child is ending: past the grace a trial's end waits for, until the next child runs. */
  async #ended(): Promise<void> {
    await tick();
    if (this.#running()['child']?.judge.kind === 'trial') {
      this.#clock.advance(this.#timing.trialExitGraceMs);
    }
    await this.#idle();
  }

  /** Time passes with the child running and answering. */
  async #pass(ms: number): Promise<void> {
    for (let passed = 0; passed < ms; passed += this.#timing.healthIntervalMs) {
      this.#clock.advance(this.#timing.healthIntervalMs);
      await tick();
    }
    await this.#idle();
  }

  /**
   * Until the launcher has nothing left to do, or the power went in a write. The clock moves only
   * while the launcher waits out the gap before a start. No bound but the test's own.
   */
  async #idle(): Promise<void> {
    const launcher = this.#running();
    for (;;) {
      const queue = launcher['queue'];
      let done = false;
      void queue.then(() => {
        done = true;
      });
      while (!done) {
        if (this.#powerWent) return;
        const due = this.#clock.nextDue();
        if (launcher['wake'] !== null && due !== null) {
          this.#clock.advance(due - this.#clock.now());
        }
        await tick();
      }
      if (launcher['queue'] !== queue) continue;
      await launcher.backgroundDone();
      return;
    }
  }
}

const devices: RealDevice[] = [];
afterEach(async () => {
  for (const { rig } of devices.splice(0)) await rm(rig.dir, { recursive: true, force: true });
});

/** The model's state in the words of the real device: no field that is the walk's own. */
const modelSays = (state: DeviceState) => {
  const { launcher, disk, directories } = state;
  const child = launcher?.child ?? null;
  return {
    held: launcher && {
      selection: launcher.selection,
      marks: launcher.marks,
      selectionOwed: launcher.selectionOwed,
      marksOwed: launcher.marksOwed,
      child: child && { release: child.release, repair: child.repair, judge: child.judge },
    },
    disk: { ...disk, directories: Object.keys(directories).sort() },
  };
};

const TO_11 = 'start > fetch 11 > request 11 > verdict confirmed';
const TO_12 = `${TO_11} > point 12 > fetch 12 > request 12 > verdict confirmed`;
/** Release 12 is confirmed and release 11 asked for: with the floor raised, 11 is below it. */
const BACK_TO_11 = 'point 11 > request 11';
/** Release 11 demoted once and back: its next demotion marks it bad. */
const DEMOTED_ONCE = `${TO_11} > exited > exited > request 11 > verdict confirmed`;

/**
 * Each run in the walk's own step names. A name the model has no step for fails the test. `refuses`:
 * the card takes no new copy in the place of one that cannot be read, so repair mode asks for the
 * release last demoted instead (CMS-319).
 */
const RUNS: ReadonlyArray<readonly [title: string, steps: string, card?: 'refuses']> = [
  [
    'updates, a rollback and its bad mark, a long run, a stop and a start',
    `${TO_11} > settled > point 12 > fetch 12 > request 12 > verdict failed > verdict confirmed > exited > settled > stop > start`,
  ],
  [
    'the other ends of a trial: nothing said, not known, hung, not started, stopped',
    `${TO_11} > point 12 > fetch 12 > request 12 > verdict inconclusive > stop > start > request 12`,
  ],
  [
    'a trial that says nothing, and the restored release that ends before it says anything',
    `${TO_11} > point 12 > fetch 12 > request 12 > no_verdict > exited > request 12 > hung > verdict confirmed`,
  ],
  [
    'a trial that cannot be started, one that is stopped, and a pointer moved back',
    `${TO_12} > point 11 > request 11 > not_started > request 11 > stop > start`,
  ],
  [
    'demoted for its own ends and back, then bad; the end of a hang marks nothing',
    `${TO_12} > exited > exited > request 12 > verdict confirmed > hung > exited > request 12 > verdict confirmed > exited > exited`,
  ],
  [
    'a demotion that is held: the release before it is gone',
    `${TO_12} > remove 11 > exited > exited > exited`,
  ],
  [
    'repair mode: the current release damaged, fetched again and restored',
    `${TO_12} > remove 11 > damage 12 > exited > fetch 12 > request 12 > settled`,
  ],
  [
    'a bad mark whose selection is not written: the release goes to the trash only once it is',
    `${TO_11} > point 12 > fetch 12 > request 12 > verdict failed > verdict confirmed, fail selection start > stop > start`,
  ],
  ['a trial cut off by the power', `${TO_11} > point 12 > fetch 12 > request 12 > cut > start`],
  [
    'a trial whose marks fail, at each step, then one whose selection fails',
    `${TO_11} > point 12 > fetch 12 > request 12, fail marks start > request 12, fail marks older > request 12, fail marks renamed > request 12, fail selection start > request 12, fail selection older > request 12, fail selection renamed > request 12 > verdict confirmed`,
  ],
  [
    'a confirmation whose marks fail, then its selection, tried again until both are written',
    `${TO_11} > point 12 > fetch 12 > request 12 > verdict confirmed, fail marks start > retry, fail marks renamed > retry, fail selection older > retry`,
  ],
  [
    'a confirmation cut after its marks',
    `${TO_11} > point 12 > fetch 12 > request 12 > verdict confirmed, cut marks renamed > start`,
  ],
  [
    'a trial cut while its marks and then its selection are written',
    `${TO_11} > point 12 > fetch 12 > request 12, cut marks older > start > request 12, cut selection older > start > request 12, cut selection renamed > start`,
  ],
  [
    'a write owed when the power goes, and a retry cut',
    `${TO_11} > exited, fail selection start > cut > start > point 12 > fetch 12 > request 12 > verdict confirmed, fail selection start > retry, cut selection older > start`,
  ],
  [
    'the selection torn, the marks torn, the marks lost, the selection lost',
    `${TO_12} > stop > tear selection > start > stop > tear marks > start > stop > lose marks > start > stop > lose selection > start`,
  ],
  [
    'all four files lost with a release the factory release can follow: a trial',
    `${TO_11} > stop > lose both > start > verdict confirmed > stop > lose both > start, fail selection start`,
  ],
  [
    'all four files lost with one it cannot follow: that release as the current one',
    `${TO_12} > stop > lose both > start > exited > stop > start`,
  ],
  // The ways that ended in repair mode with nothing to fetch (CMS-296), as the fixes of CMS-301 left
  // them.
  [
    'route A: a trial whose write failed still raises the state level, and the demotion is held',
    `${DEMOTED_ONCE} > exited > point 12 > fetch 12 > request 12, fail marks renamed > exited > stop > start`,
  ],
  [
    'route A with marks that never reached the disk: they are owed, and written with the next decision',
    `${DEMOTED_ONCE} > exited > point 12 > fetch 12 > request 12, fail marks start > exited > exited > stop > start`,
  ],
  [
    'route A with the selection as the write that fails, then the same trial once more',
    `${DEMOTED_ONCE} > exited > point 12 > fetch 12 > request 12, fail selection start > exited > request 12 > verdict confirmed > stop > start`,
  ],
  [
    'route B: all four files lost, then a cut between the two writes of the start: that start again',
    `${TO_12} > stop > lose both > start, cut marks renamed > start > settled > stop > start`,
  ],
  [
    'route B with a failed write and a cut, and with the selection lost again',
    `${TO_12} > stop > lose both > start, fail selection start > cut > start > stop > lose both > start > stop > lose selection > start`,
  ],
  [
    'route B, where the start itself is cut and then not written',
    `${TO_12} > stop > lose both > start, cut marks renamed > start, cut selection renamed > start > stop > lose selection > start, fail selection start > exited > stop > start`,
  ],
  [
    'route B with no release that passes: repair mode, and no selection written for it',
    `${TO_12} > stop > lose both > start, cut marks renamed > start > remove 11 > damage 12 > stop > lose selection > start > stop > start`,
  ],
  [
    'route D: a cut between the marks that call the current release bad and the selection, then damage',
    `${TO_12} > exited > exited > request 12 > verdict confirmed > exited > exited, cut marks renamed > start > stop > start > remove 11 > exited > fetch 11 > request 11`,
  ],
  [
    'route B where the only confirmed release the marks still name is bad',
    `${TO_12} > stop > point 11 > tear marks > start > request 11 > verdict failed > verdict confirmed > stop > lose selection > start > stop > start`,
  ],
  [
    'all files lost with release 12 never tried: it keeps ending, and release 11 takes its place',
    `${TO_11} > point 12 > fetch 12 > stop > lose both > start > exited > exited > exited > exited > stop > start`,
  ],
  [
    'the same after a cut in that start',
    `${TO_11} > point 12 > fetch 12 > stop > lose both > start, cut marks renamed > start > exited > exited > exited > stop > start`,
  ],
  [
    'the same, and release 11 is gone: repair mode fetches it again',
    `${TO_11} > point 12 > fetch 12 > stop > lose both > start > hung > hung > remove 11 > exited > fetch 11 > request 11 > settled > stop > start`,
  ],
  [
    'the same, and release 11 cannot be read: repair mode fetches it again',
    `${TO_11} > point 12 > fetch 12 > stop > lose both > start > hung > hung > block 11 > exited > fetch 11 > request 11 > settled > stop > start`,
  ],
  [
    'the same, and the card takes no new copy: repair mode goes on to release 12, the one demoted, and 11 takes the screen back once it can be read',
    `${TO_11} > point 12 > fetch 12 > stop > lose both > start > hung > hung > block 11 > exited > request 12 > exited > exited > exited > readable again > exited > stop > start`,
    'refuses',
  ],
  [
    'route C: a restored release that is the pending one does not mark itself bad',
    `${TO_12} > exited > exited > request 12 > verdict confirmed > point 11 > request 11 > verdict failed > exited > exited, cut marks renamed > tear selection > start > verdict confirmed > exited`,
  ],
];

const TO_12_FIRST = 'start > point 12 > fetch 12 > request 12 > verdict confirmed';
/**
 * Where release 11 reads the first state level only. A trial of the start after lost files is not
 * written, so the launcher holds no selection, and only its marks hold the level of that trial:
 * release 11, which cannot read it, is refused.
 */
const RUNS_READS_LESS: ReadonlyArray<readonly [title: string, steps: string]> = [
  [
    'a level that only the marks hold, and that never reached the disk: a request is judged by it',
    `${TO_12_FIRST} > stop > lose both > start, fail marks start > point 11 > fetch 11 > request 11 > settled > stop > start > point 12 > fetch 12 > request 12 > verdict confirmed`,
  ],
];

const RUNS_THREE: ReadonlyArray<readonly [title: string, steps: string]> = [
  [
    'RES-182: 13 runs after the files are lost, hangs and gives way to 12, which is held',
    `${TO_11} > point 13 > fetch 13 > request 13 > verdict confirmed > point 12 > fetch 12 > stop > lose both > start > hung > hung > exited > exited > exited > stop > start`,
  ],
];

/** Each run in its world. */
const WORLD_RUNS = [
  ...RUNS.map(([title, steps, card]) => ({ title, steps, of: FLOOR_STAYS, card })),
  ...RUNS.filter(([, steps]) => !steps.includes(BACK_TO_11)).map(([title, steps, card]) => ({
    title: `${title}; the floor raised`,
    steps,
    of: FLOOR_RISES,
    card,
  })),
  ...RUNS_READS_LESS.map(([title, steps]) => ({
    title,
    steps,
    of: ELEVEN_READS_LESS,
    card: undefined,
  })),
  ...RUNS_THREE.map(([title, steps]) => ({ title, steps, of: THREE, card: undefined })),
];

/** The real launcher and the model take the same steps; after each one both must say the same. */
async function takeBoth(of: RunWorld, steps: string, card?: 'refuses') {
  const device = await RealDevice.make(of);
  devices.push(device);
  const model = new DeviceModel(
    {
      releases: [...device.releases.values()],
      fresh: null,
      factory: {
        id: FACTORY,
        key: { sequence: 1, manifestHash: 'f'.repeat(64) },
        manifest: { sequence: 1, minSequence: 1, state: of.factory },
      },
      limits: SHORT_LIMITS,
      cardRefuses: card === 'refuses',
    },
    { exact: true },
  );
  let state = model.first({
    cuts: 9,
    failedWrites: 9,
    storage: 9,
    wipes: 0,
    directories: 9,
    revocations: 0,
    keysets: 0,
  });
  const done: string[] = [];
  for (const name of steps.split(' > ')) {
    done.push(name);
    const so = done.join(' > ');
    // The steps of a way back have one that the others have not: a directory that reads again.
    const step = [...model.steps(state, false), ...model.steps(state, true)].find(
      (one) => one.name === name,
    );
    if (step === undefined) throw new Error(`the model has no such step: ${so}`);
    state = step.to;
    const logged = await device.take(name);
    expect({ held: device.held(), disk: await device.onDisk() }, so).toEqual(modelSays(state));
    expect(logged, so).toEqual(step.events);
  }
  return { device, model, state };
}

describe('the launcher of the search does what the real one does, over real files', () => {
  it.each(WORLD_RUNS)('$title', { timeout: 60_000 }, async ({ steps, of, card }) => {
    if (steps.includes(' > block ') && process.getuid?.() === 0) return;
    await takeBoth(of, steps, card);
  });

  // With the floor raised, these runs end where the pointer goes back to release 11: no supervisor
  // asks for a release below the floor, so the walk has no such step, and the rest of the run is
  // held with the floor as it was only. The launcher refuses a request for it all the same.
  it.each(
    RUNS.filter(([, steps]) => steps.includes(BACK_TO_11)).map(
      ([title, steps]) => [title, steps] as const,
    ),
  )(
    '%s; the floor raised: a request below it is no step, and is refused',
    { timeout: 60_000 },
    async (_title, steps) => {
      const before = `${steps.slice(0, steps.indexOf(BACK_TO_11))}point 11`;
      const { device, model, state } = await takeBoth(FLOOR_RISES, before);
      expect(model.steps(state, false).map(({ name }) => name)).not.toContain('request 11');
      expect(await device.take('request 11')).toContainEqual(
        expect.objectContaining({ code: 'request_refused', sequence: 11, reason: 'below_floor' }),
      );
    },
  );

  it('the runs take every step of the walk but the one named at the top of this file', () => {
    const plain = (name: string): string =>
      name.replace(/ \d+/, '').replace(/^verdict .*/, 'verdict');
    const taken = new Set<string>();
    const ends = new Set<string>();
    for (const [, steps] of RUNS) {
      for (const step of steps.split(' > ')) {
        const [event = '', end] = step.split(', ');
        taken.add(plain(event));
        if (end !== undefined) ends.add(end);
      }
    }
    expect([...taken].sort()).toEqual(
      [
        ['start', 'stop', 'cut', 'point', 'fetch', 'request', 'verdict', 'no_verdict', 'settled'],
        ['exited', 'hung', 'not_started', 'retry', 'damage', 'remove'],
        ['block', 'readable again'],
        ['tear selection', 'tear marks', 'lose selection', 'lose marks', 'lose both'],
      ]
        .flat()
        .sort(),
    );
    // A cut before a write changed anything is a cut before the event, so it is no step.
    const stages = (how: string, names: readonly string[]) =>
      ['marks', 'selection'].flatMap((file) => names.map((stage) => `${how} ${file} ${stage}`));
    expect([...ends].sort()).toEqual(
      [
        ...stages('fail', ['start', 'older', 'renamed']),
        ...stages('cut', ['older', 'renamed']),
      ].sort(),
    );
  });
});
