// A walk of every state one device can reach (decision-search.test.ts), breadth first, within small
// named bounds. Random runs (selection.property.test.ts) find a state several exact steps deep by
// luck only, and assume that every write works.
//
// What is real here: `decide` and the rest of selection.ts, for every decision of the launcher;
// `decideDownload` (download.ts), for what a supervisor installs and asks for. A request is made
// only when a real supervisor would make it: for the release the pointer names, or, in repair
// mode, for the first release of the repair list that the decide step takes.
//
// What is a model, held to the code by a test: how the launcher carries a decision out (`apply`,
// `writeOwed`, `emptyTrash` and `begin` of launcher.ts) and what a write that fails or is cut leaves
// (writeAtomically of selection-files.ts), by launcher/decision-search.launcher.test.ts, which drives
// the real Launcher over real files with the same steps; the order of the repair list (repairCandidates of
// repair.ts), by decision-search.test.ts, which asks the real one about every list the walk met.
//
// What staging makes of a release directory (stage.ts) is a model too, and no walk tests it: the
// model states the rule itself (`keptAsItIs`, `#installed`), and the comparison with the launcher
// takes no step with a revoked key. With the rule from before CMS-298 put back in stage.ts every
// walk still passes. stage.test.ts ("each release directory the search of the decisions knows")
// asks the real staging about each directory the model has, and trial.process.test.ts runs the
// whole of it.
//
// A step is one of four kinds. `healthy`: what a device with nothing wrong does (a start, a stop,
// a download, a request, a release that judges itself well). `release`: a release that fails, hangs
// or ends. `staff`: TINNOX moves the pointer, publishes a release or revokes a key. `fault`: the
// device's own, each counted against its bound. The way back from a state (`WayBack`) takes healthy
// and staff steps only.
//
// So a way back takes every release that runs to be one that can behave well: it says nothing of a
// release that never works. A walk sees such a release only where its world names it
// (`neverWorks`): that one only ever exits soon after its start, on a way back too.
//
// A release directory that cannot be read reads again later (`#readableAgain`): staging keeps one that
// it cannot read, as the read may pass. In a world with `unreadableForGood` it never does. Repair mode
// replaces such a copy of its target all the same (CMS-319), unless the card takes no new one
// (`cardRefuses`). A copy it can read and may not replace is `kept`, in a world with `keptCopies`.
//
// Not walked: a release whose release.json is damaged or gone, which the launcher skips as it does an
// unreadable one, and which gives way like one under a revoked key (CMS-312; stage.test.ts asks the
// real staging). Nor the launcher's own fallback after an event that
// failed (launcher.ts, `fail`), the times between two requests (any wait is taken
// to pass), and a supervisor that lies (RES-106).
import { decideDownload } from './download.ts';
import type { ReleaseManifest } from './release.ts';
import type { RepairCandidate } from './repair.ts';
import {
  countsOf,
  decide,
  EMPTY_MARKS,
  EMPTY_SELECTION,
  FACTORY,
  higherLevel,
  isBad,
  isResting,
  LIMITS,
  mergeMarks,
  namedBy,
  releaseId,
  repairTarget,
  sameKey,
  type Action,
  type Child,
  type DecideInput,
  type Decision,
  type EventCode,
  type LauncherEvent,
  type Limits,
  type Marks,
  type ReleaseFacts,
  type ReleaseId,
  type ReleaseKey,
  type Selection,
  type UpdateEvent,
  type Verdict,
} from './selection.ts';

// ---------------------------------------------------------------------------------------------
// The world: the releases, and what the device's faults are bounded to.

export interface SearchRelease {
  readonly id: ReleaseId;
  readonly key: ReleaseKey;
  readonly manifest: Pick<ReleaseManifest, 'sequence' | 'minSequence' | 'state'>;
}

/** A release of the walk: a hash made from its sequence, as long as a directory's name shows of it. */
export function searchRelease(
  sequence: number,
  minSequence: number,
  state: ReleaseManifest['state'],
): SearchRelease {
  const manifestHash = sequence.toString(16).padStart(12, '0');
  const key = { sequence, manifestHash };
  const id = sequence === FACTORY_SEQUENCE ? FACTORY : releaseId(key);
  return { id, key, manifest: { sequence, minSequence, state } };
}

/** The factory release's own. No other release of a walk has it. */
const FACTORY_SEQUENCE = 1;

/** Counts small enough that a walk reaches a rest and a second demotion. */
export const SHORT_LIMITS: Limits = {
  ...LIMITS,
  deferralsBeforeRest: 2,
  endsBeforeDemotion: 2,
  demotionsBeforeBad: 2,
};

export interface SearchWorld {
  /** The releases the pointer may name, the first of them from the start. */
  readonly releases: readonly SearchRelease[];
  /** A release staff can publish on a way back only: a good one that any level can take. */
  readonly fresh: SearchRelease | null;
  readonly factory: SearchRelease;
  readonly limits: Limits;
  /** A directory that cannot be read stays so. Without it, one reads again later (`#readableAgain`). */
  readonly unreadableForGood?: boolean;
  /** The card takes no new copy in the place of one that cannot be read: a write or a rename fails. */
  readonly cardRefuses?: boolean;
  /** One more fault of a directory: a copy that repair mode does not replace (`kept`). */
  readonly keptCopies?: boolean;
  /** Releases that exit soon after every start: no verdict, no download, no long run. */
  readonly neverWorks?: readonly ReleaseId[];
  /** The floor of the key set that TINNOX can sign (`Faults.keysets`). */
  readonly keysetFloor?: number;
}

/** How many of each fault of the device a walk may still use. */
export interface Faults {
  /** The power goes: at any moment, and between any two steps of a write. */
  readonly cuts: number;
  /** A write of the launcher's that fails, at any of its steps. */
  readonly failedWrites: number;
  /** While the device is off: a file torn, or both generations of one or of both files lost. */
  readonly storage: number;
  /**
   * While the device is off: all four files lost at once. Apart from `storage`, because a walk with
   * no other storage fault left need not keep what the older generations hold (`settled`).
   */
  readonly wipes: number;
  /** A release directory damaged, unreadable for now, or gone. */
  readonly directories: number;
  /**
   * Not the device's: TINNOX revokes the key that signed every release so far, and the file host
   * serves each of them signed again. The copies on the disk keep the old signature.
   */
  readonly revocations: number;
  /** Not the device's either: TINNOX signs a key set that raises the floor to `keysetFloor`. */
  readonly keysets: number;
}

export const NO_FAULTS: Faults = {
  cuts: 0,
  failedWrites: 0,
  storage: 0,
  wipes: 0,
  directories: 0,
  revocations: 0,
  keysets: 0,
};

// ---------------------------------------------------------------------------------------------
// One state of the device.

/**
 * What the launcher's check finds in a release directory. No entry: no directory. What staging makes
 * of each one is the model's own rule (`keptAsItIs`, `#installed`), so a fault in stage.ts shows in
 * no walk: stage.test.ts drives the real staging over each of these, and holds the two together.
 */
export type Directory = 'whole' | 'damaged' | 'unreadable' | 'kept' | 'revoked';
type Directories = Readonly<Record<ReleaseId, Directory>>;

/** The four files. `torn`: there, and not readable. */
export interface Disk {
  readonly selection: Selection | 'torn' | null;
  /** The generation before; only the releases it names once nothing can read the rest (`settled`). */
  readonly olderSelection: Selection | readonly ReleaseId[] | null;
  readonly marks: Marks | 'torn' | null;
  readonly olderMarks: Marks | null;
}

export interface RunningChild extends Child {
  /** It ran for the demotion window: its end is not an early one. */
  readonly ranLong: boolean;
}

/** What a launcher that runs holds (launcher.ts, the fields of the same names). */
export interface HeldState {
  readonly selection: Selection | null;
  readonly marks: Marks | null;
  readonly selectionOwed: boolean;
  readonly marksOwed: boolean;
  readonly retrying: boolean;
  readonly trash: readonly ReleaseId[];
  readonly child: RunningChild | null;
}

export interface DeviceState {
  readonly disk: Disk;
  readonly directories: Directories;
  /** Null: the device is off, or the launcher has ended and not started again. */
  readonly launcher: HeldState | null;
  /** The release the API names. */
  readonly pointer: ReleaseId;
  /** The floor of the key set the device holds. */
  readonly keysetFloor: number;
  readonly left: Faults;
  /**
   * Not on the device: the releases that a trial confirmed, or that the start of the lost-marks
   * case of the design took, as the current one or behind it (section 13: no marks, or marks with no
   * confirmed release and a factory release that could only run in repair mode), whatever the files
   * still say.
   */
  readonly proven: readonly ReleaseId[];
}

export type StepKind = 'healthy' | 'release' | 'staff' | 'fault';

export interface Step {
  /** What happened, in the words the launcher test takes too. */
  readonly name: string;
  readonly kind: StepKind;
  /** What the launcher logs of its decision; nothing when the power went first. */
  readonly events: readonly UpdateEvent[];
  readonly to: DeviceState;
}

/** The promises the walk checks at every step (decision-search.test.ts says them in words). */
export type PromiseName =
  | 'way_back'
  | 'repair_keeps_way_back'
  | 'untried_never_current'
  | 'bad_never_started'
  | 'withdrawn_never_started'
  | 'whole_only'
  | 'level_readable'
  | 'disk_only_grows'
  | 'trial_on_the_disk'
  | 'repair_only_after_a_fault'
  | 'request_judged'
  | 'request_answered'
  | 'restore_keeps_roles'
  | 'trash_for_cause';

export type Broken = (promise: PromiseName, step: string) => void;

/** The device's state a request carries. The launcher keeps it and decides nothing on it. */
export const BASELINE = {
  registration: { stored: true, id: 'reg-1' },
  publication: { stored: true },
  alive: 'playing',
  unreadable: [],
} as const;
const LONG = LIMITS.demoteWindowMs;
const EARLY = 1_000;

export const readSelectionOf = (disk: Disk): Selection | null => {
  if (disk.selection !== null && disk.selection !== 'torn') return disk.selection;
  return disk.olderSelection !== null && 'current' in disk.olderSelection
    ? disk.olderSelection
    : null;
};

/** The union of both generations of the marks that can be read. */
export const readMarksOf = (disk: Disk): Marks | null => {
  const file = disk.marks === 'torn' ? null : disk.marks;
  const first = file ?? disk.olderMarks;
  return first === null ? null : mergeMarks(first, disk.olderMarks ?? first);
};

/** Whether marks hold all that others hold: the same union with and without them. */
const coversMarks = (marks: Marks, others: Marks): boolean =>
  JSON.stringify(mergeMarks(marks, others)) === JSON.stringify(mergeMarks(marks, marks));

/** The releases repair mode tries, in order: repairCandidates of repair.ts on what it read. */
export function repairOrder(selection: Selection | null, marks: Marks | null): RepairCandidate[] {
  const target = selection === null ? null : repairTarget(selection);
  const demoted = selection?.demoted ?? null;
  const confirmed = (marks?.confirmed ?? [])
    .map((mark) => mark.release)
    .sort((a, b) => b.sequence - a.sequence)
    .filter((key) => !sameKey(key, target));
  const list = target === null ? confirmed : [target, ...confirmed];
  const refused = selection?.last?.result === 'rejected' ? selection.last.sequence : null;
  const last = demoted === null || list.some((key) => sameKey(key, demoted)) ? [] : [demoted];
  return [
    ...list.filter((key) => key.sequence !== refused),
    ...list.filter((key) => key.sequence === refused),
  ]
    .map((key): RepairCandidate => ({ key, role: sameKey(key, target) ? 'target' : 'confirmed' }))
    .concat(last.map((key) => ({ key, role: 'demoted' })));
}

/** Every release one generation of the selection names, as staging counts them (stage.ts). */
const namedForStaging = (older: Disk['olderSelection'] | 'torn'): readonly ReleaseId[] => {
  if (older === null || older === 'torn') return [];
  if (!('current' in older)) return older;
  const keys = [older.current, older.previous, older.demoted, older.trial?.release ?? null];
  keys.push(older.trial?.from ?? null, older.pending?.release ?? null);
  const ids = keys.filter((key) => key !== null).map((key) => releaseId(key));
  return older.ends === null ? ids : [...ids, older.ends.release];
};

/** Whether the files, as a start reads them, name a release as confirmed, current or previous. */
const saysItRuns = (disk: Disk, id: ReleaseId): boolean => {
  const current = readSelectionOf(disk)?.current ?? null;
  const confirmed = readMarksOf(disk)?.confirmed ?? [];
  const previous = readSelectionOf(disk)?.previous ?? null;
  return (
    (current !== null && releaseId(current) === id) ||
    (previous !== null && releaseId(previous) === id) ||
    confirmed.some((mark) => releaseId(mark.release) === id)
  );
};

/** How the writes of one event ended. */
interface WriteEnd {
  readonly kind: 'written' | 'failed' | 'cut';
  readonly name: string;
  readonly disk: Disk;
  readonly selectionOwed: boolean;
  readonly marksOwed: boolean;
}

/** A fix taken out of the code, for the tests that show the walk would find what it closed. */
export interface Planted {
  /** The decisions of selection.ts with a change to its source. */
  readonly decide?: (input: DecideInput) => ReturnType<typeof decide>;
  /**
   * When repair mode tries a demoted release that no mark confirms: never, as before CMS-311; after
   * any release that gave way, also for a file host that does not serve it; or as soon as the target
   * cannot be read, also when a new copy may still take its place (CMS-311 beside CMS-319).
   */
  readonly demotedRepaired?: 'never' | 'always' | 'unreadable';
  /** Repair mode keeps a copy of its target that cannot be read, as before CMS-319. */
  readonly unreadableKept?: boolean;
  /** The launcher goes back to the marks it held before a trial that was not written. */
  readonly marksPutBack?: boolean;
}

// ---------------------------------------------------------------------------------------------
// The device.

export class DeviceModel {
  readonly world: SearchWorld;
  readonly #byId: ReadonlyMap<ReleaseId, SearchRelease>;
  readonly #facts = new Map<Directories, ReadonlyMap<ReleaseId, ReleaseFacts>>();
  readonly #interned = new Map<string, object>();
  readonly #ids = new WeakMap<object, number>();
  /** What `settled` made of a selection before, with and without a storage fault left. */
  readonly #shortened = [new WeakMap<Selection, Selection>(), new WeakMap<Selection, Selection>()];
  /** Whether the older marks add nothing to the marks of the file, by the two ids. */
  readonly #adds = new Map<string, boolean>();
  readonly #exact: boolean;
  readonly #planted: Planted;
  /** Every list of repair mode the walk met, with what it was made from. */
  readonly repairs = new Map<string, { selection: Selection | null; marks: Marks | null }>();
  /** Every event code decided, and the states by name that are not a code. */
  readonly reached = new Set<EventCode | NamedState>();

  /**
   * `exact` keeps every field as the files hold it, for the comparison with the real launcher. A
   * walk leaves out what no later decision can read (`settled`).
   */
  constructor(
    world: SearchWorld,
    options: { readonly exact?: boolean; readonly planted?: Planted } = {},
  ) {
    this.world = world;
    this.#planted = options.planted ?? {};
    this.#exact = options.exact ?? false;
    const all = [world.factory, ...world.releases, ...(world.fresh === null ? [] : [world.fresh])];
    this.#byId = new Map(all.map((release) => [release.id, release]));
  }

  /** A device as flashed: no file, no release but the factory's, not started yet. */
  first(left: Faults): DeviceState {
    const [release] = this.world.releases;
    if (release === undefined) throw new Error('the world has no release');
    return this.#settled({
      disk: { selection: null, olderSelection: null, marks: null, olderMarks: null },
      directories: {},
      launcher: null,
      pointer: release.id,
      keysetFloor: 0,
      left,
      proven: [],
    });
  }

  /**
   * A device that is off and has just lost all four files. What is left of its history is the release
   * directories and the pointer, so walks from every pair of them need none of the ways into it.
   */
  afterLostFiles(directories: Directories, pointer: ReleaseId, left: Faults): DeviceState {
    return this.#settled({ ...this.first(left), directories: sorted(directories), pointer });
  }

  release(id: ReleaseId): SearchRelease {
    const release = this.#byId.get(id);
    if (release === undefined) throw new Error(`no release ${id}`);
    return release;
  }

  // --- one key per state ---------------------------------------------------------------------

  #id(value: object): number {
    const id = this.#ids.get(value);
    if (id === undefined) throw new Error('a value of the state was not interned');
    return id;
  }

  #intern<T extends object>(value: T): T {
    if (this.#ids.has(value)) return value;
    const text = JSON.stringify(value);
    const seen = this.#interned.get(text);
    // The text is the value: the same text was interned from a value of the same type.
    if (seen !== undefined) return seen as T;
    this.#interned.set(text, value);
    this.#ids.set(value, this.#interned.size);
    return value;
  }

  key(state: DeviceState): string {
    const id = (value: object | 'torn' | null) =>
      value === null ? '-' : value === 'torn' ? 'x' : this.#id(value);
    const { disk, launcher, left } = state;
    const files = `${id(disk.selection)},${id(disk.olderSelection)},${id(disk.marks)},${id(disk.olderMarks)}`;
    const faults = Object.values(left).join('');
    const outside = `${id(state.directories)};${state.pointer},${state.keysetFloor};${faults};${state.proven.join()}`;
    if (launcher === null) return `${files};${outside}`;
    const { child } = launcher;
    const flags = `${+launcher.selectionOwed}${+launcher.marksOwed}${+launcher.retrying}`;
    const runs =
      child === null ? '' : `${child.release}${child.judge.kind}${+child.repair}${+child.ranLong}`;
    return `${files};${outside};${id(launcher.selection)},${id(launcher.marks)};${flags};${launcher.trash.join()};${runs}`;
  }

  /**
   * The state with what no later step can read left out, so states that differ in it alone are one:
   *   - `stops` and `deviceDemotions` grow for ever, and selection.ts compares them with 0 only;
   *   - with no storage fault left, the last result but for a refusal (repair.ts reads that) and the
   *     reason of a pending release, which selection.ts writes and never reads. With one left they
   *     stay: whether a write happens decides what the older generation holds;
   *   - with no storage fault left, the older generations, but for the releases the selection's
   *     names (staging keeps those) and what the marks' adds to the union.
   */
  #settled(state: DeviceState): DeviceState {
    const forget = !this.#exact && state.left.storage === 0;
    const selection = <T extends Selection | null>(value: T): T => {
      if (value === null) return value;
      if (this.#exact) return this.#intern(value);
      const known = this.#shortened[+forget]?.get(value);
      if (known !== undefined) return known as T;
      const short = shorten(value);
      this.#shortened[+forget]?.set(value, short);
      this.#shortened[+forget]?.set(short, short);
      return short as T;
    };
    const shorten = (value: Selection): Selection => {
      const { last, pending } = value;
      const counts = value.counts.some((c) => c.stops > 1 || c.deviceDemotions > 1)
        ? value.counts.map((c) => ({
            ...c,
            stops: Math.min(c.stops, 1),
            deviceDemotions: Math.min(c.deviceDemotions, 1),
          }))
        : value.counts;
      const kept: Selection = { ...value, counts };
      if (!forget) return this.#intern(kept);
      return this.#intern({
        ...kept,
        last: last?.result === 'rejected' ? { ...last, reason: null } : null,
        pending: pending === null ? null : { ...pending, reason: 'x' },
      });
    };
    const marks = <T extends Marks | null>(value: T): T =>
      value === null ? value : this.#intern(value);
    const { disk, launcher } = state;
    const file = disk.selection === 'torn' ? 'torn' : selection(disk.selection);
    const marksFile = disk.marks === 'torn' ? 'torn' : marks(disk.marks);
    let olderSelection: Disk['olderSelection'] = disk.olderSelection;
    let { olderMarks } = disk;
    if (forget && file !== 'torn' && file !== null && olderSelection !== null) {
      const now = new Set(namedForStaging(file));
      const names = namedForStaging(olderSelection).filter(
        (id) => !now.has(id) && state.directories[id] !== undefined,
      );
      olderSelection = names.length === 0 ? null : this.#intern([...new Set(names)].sort());
    } else if (olderSelection !== null && 'current' in olderSelection) {
      olderSelection = selection(olderSelection);
    }
    if (olderMarks !== null) {
      olderMarks = marks(olderMarks);
      if (forget && marksFile !== null && marksFile !== 'torn') {
        const pair = `${this.#id(marksFile)},${this.#id(olderMarks)}`;
        let adds = this.#adds.get(pair);
        if (adds === undefined) {
          adds = !coversMarks(marksFile, olderMarks);
          this.#adds.set(pair, adds);
        }
        if (!adds) olderMarks = null;
      }
    }
    return {
      ...state,
      disk: { selection: file, olderSelection, marks: marksFile, olderMarks },
      directories: this.#intern(state.directories),
      launcher:
        launcher === null
          ? null
          : {
              ...launcher,
              selection: selection(launcher.selection),
              marks: marks(launcher.marks),
              retrying: launcher.retrying && (launcher.selectionOwed || launcher.marksOwed),
            },
    };
  }

  // --- what the launcher's check and the supervisor see ----------------------------------------

  #factsOf(directories: Directories): ReadonlyMap<ReleaseId, ReleaseFacts> {
    const known = this.#facts.get(directories);
    if (known !== undefined) return known;
    const facts = new Map<ReleaseId, ReleaseFacts>();
    for (const [id, release] of this.#byId) {
      const { sequence, minSequence, state } = release.manifest;
      const manifest = {
        sequence,
        minSequence,
        state,
        manifestHash: release.key.manifestHash,
      };
      const directory = id === FACTORY ? 'whole' : directories[id];
      if (directory === undefined) facts.set(id, { check: 'absent' });
      else if (directory === 'whole') facts.set(id, { check: 'ok', manifest });
      else if (directory === 'damaged') facts.set(id, { check: 'damaged', manifest: null });
      else if (directory === 'revoked') facts.set(id, { check: 'revoked', manifest });
      else facts.set(id, { check: 'unusable' });
    }
    this.#facts.set(directories, facts);
    return facts;
  }

  #decide(
    held: HeldState,
    { directories, keysetFloor }: Pick<DeviceState, 'directories' | 'keysetFloor'>,
    event: LauncherEvent,
  ): Decision {
    const step = (this.#planted.decide ?? decide)({
      selection: held.selection,
      marks: held.marks,
      installed: Object.keys(directories),
      facts: this.#factsOf(directories),
      event,
      limits: this.world.limits,
      keysetFloor,
    });
    if (step.kind === 'check') throw new Error(`no facts for ${step.release}`);
    return step.decision;
  }

  /** The decide step of the supervisor that runs (download.ts), on what it reads from the disk. */
  #supervisorTakes(state: DeviceState, child: Child, release: SearchRelease): boolean {
    const running = this.release(child.release);
    // Every other field of the manifest is for the checks before this one, or for the image's
    // features, which the world has none of.
    const manifest = release.manifest as ReleaseManifest;
    const decision = decideDownload(manifest, release.key.manifestHash, {
      selection: readSelectionOf(state.disk),
      marks: readMarksOf(state.disk),
      running: {
        key: child.release === FACTORY ? null : running.key,
        state: running.manifest.state,
      },
      keySetFloor: state.keysetFloor,
      repairMode: child.repair,
    });
    return decision.kind === 'install';
  }

  // --- the writes ------------------------------------------------------------------------------

  /**
   * Every way the owed writes can end: all written; one of them failed, or the power went, with the
   * disk as it was, with the older generation replaced, or with the file itself replaced (a sync of
   * the directory that fails leaves the new file there). Marks first, and no selection after marks
   * that failed.
   */
  #writes(
    state: DeviceState,
    held: Pick<HeldState, 'selection' | 'marks' | 'selectionOwed' | 'marksOwed'>,
  ): WriteEnd[] {
    const { left } = state;
    const ends: WriteEnd[] = [];
    let { disk } = state;
    let { marksOwed } = held;
    const write = (file: 'marks' | 'selection', older: Disk | null, renamed: Disk): void => {
      const stages: Array<[string, Disk]> = [['start', disk]];
      if (older !== null) stages.push(['older', older]);
      stages.push(['renamed', renamed]);
      for (const [stage, then] of stages) {
        const owed = { selectionOwed: held.selectionOwed, marksOwed };
        if (left.failedWrites > 0) {
          ends.push({ kind: 'failed', name: `fail ${file} ${stage}`, disk: then, ...owed });
        }
        // A cut before the first change is a cut before the event.
        if (left.cuts > 0 && then !== state.disk && stage !== 'start') {
          ends.push({ kind: 'cut', name: `cut ${file} ${stage}`, disk: then, ...owed });
        }
      }
      disk = renamed;
    };
    if (held.marksOwed && held.marks !== null) {
      const older = disk.marks === null || disk.marks === 'torn' ? disk.olderMarks : disk.marks;
      write('marks', older === disk.olderMarks ? null : { ...disk, olderMarks: older }, {
        ...disk,
        olderMarks: older,
        marks: held.marks,
      });
    }
    marksOwed = false;
    if (held.selectionOwed && held.selection !== null) {
      const whole = disk.selection !== null && disk.selection !== 'torn';
      const older = whole ? (disk.selection as Selection) : disk.olderSelection;
      write(
        'selection',
        older === disk.olderSelection ? null : { ...disk, olderSelection: older },
        {
          ...disk,
          olderSelection: older,
          selection: held.selection,
        },
      );
    }
    ends.unshift({ kind: 'written', name: '', disk, selectionOwed: false, marksOwed: false });
    return ends;
  }

  /** The faults left after one write end. */
  #leftAfter(left: Faults, end: WriteEnd): Faults {
    if (end.kind === 'failed') return { ...left, failedWrites: left.failedWrites - 1 };
    return end.kind === 'cut' ? { ...left, cuts: left.cuts - 1 } : left;
  }

  /** `emptyTrash`: nothing while a write is owed; the child's own directory waits. */
  #emptyTrash(
    held: HeldState,
    directories: Directories,
  ): Pick<HeldState, 'trash'> & { directories: Directories } {
    if (held.selectionOwed || held.marksOwed || held.trash.length === 0) {
      return { trash: held.trash, directories };
    }
    const named = held.selection === null ? new Set<ReleaseId>() : namedBy(held.selection);
    const waiting = held.trash.filter((id) => id === held.child?.release);
    const gone = held.trash.filter((id) => id !== held.child?.release && !named.has(id));
    return {
      trash: waiting,
      directories: Object.fromEntries(
        Object.entries(directories).filter(([id]) => !gone.includes(id)),
      ),
    };
  }

  // --- one event ---------------------------------------------------------------------------------

  /** Decides one event and carries it out as `apply` does, once for each way its writes can end. */
  #send(
    state: DeviceState,
    held: HeldState,
    event: LauncherEvent,
    name: string,
    kind: StepKind,
    broken: Broken | null,
  ): Step[] {
    const decision = this.#decide(held, state, event);
    for (const { code } of decision.events) this.reached.add(code);
    if (broken !== null) this.#checkDecision(state, held, event, decision, name, broken);
    const steps: Step[] = [];
    const { action: wants } = decision;
    const lostMarks =
      wants.kind === 'start' &&
      wants.plan.judge.kind === 'none' &&
      wants.plan.release !== FACTORY &&
      held.selection === null &&
      (held.marks === null || held.marks.confirmed.length === 0) &&
      event.kind === 'start';
    const { previous } = decision.selection;
    const proved = lostMarks
      ? [wants.plan.release, ...(previous === null ? [] : [releaseId(previous)])]
      : decision.events.some((e) => e.code === 'trial_confirmed') && held.child !== null
        ? [held.child.release]
        : [];
    const provenWith = (ids: readonly ReleaseId[]): readonly ReleaseId[] =>
      ids.every((id) => state.proven.includes(id))
        ? state.proven
        : [...new Set([...state.proven, ...ids])].sort();
    const proven = provenWith(proved);
    if (lostMarks) this.reached.add('lost_marks_current');
    if (decision.events.some((e) => e.code === 'release_skipped' && e.reason === 'below_floor')) {
      this.reached.add('withdrawn_dropped');
    }
    const next = {
      selection: decision.writeSelection
        ? decision.selection
        : (held.selection ?? decision.selection),
      marks: decision.writeMarks ? decision.marks : (held.marks ?? decision.marks),
      selectionOwed: held.selectionOwed || decision.writeSelection,
      marksOwed: held.marksOwed || decision.writeMarks,
    };
    for (const end of this.#writes(state, next)) {
      const step = end.name === '' ? name : `${name}, ${end.name}`;
      const to = { ...state, disk: end.disk, left: this.#leftAfter(state.left, end) };
      if (end.kind === 'cut') {
        // A cut before the files say so takes the confirmation back: the trial is on the disk still.
        const said = provenWith(proved.filter((id) => saysItRuns(end.disk, id)));
        steps.push(
          this.#step(state, step, 'fault', { ...to, launcher: null, proven: said }, broken),
        );
        continue;
      }
      const failed = end.kind === 'failed';
      const undone = failed && decision.ifWriteFails.kind === 'instead';
      const action =
        failed && decision.ifWriteFails.kind === 'instead'
          ? decision.ifWriteFails.action
          : decision.action;
      let after: HeldState = {
        ...next,
        selectionOwed: end.selectionOwed,
        marksOwed: end.marksOwed,
        retrying: held.retrying || (failed && decision.ifWriteFails.kind === 'retry'),
        trash: [...new Set([...held.trash, ...decision.trash])].sort(),
        child: held.child,
      };
      if (undone) {
        this.reached.add('trial_not_written');
        after = { ...held, ...this.#heldAfterUndo(held, next, end) };
      }
      after = { ...after, child: this.#childAfter(after, action, event) };
      let { directories } = state;
      if (!undone) {
        const emptied = this.#emptyTrash(after, directories);
        after = { ...after, trash: emptied.trash };
        directories = emptied.directories;
      }
      if (broken !== null) {
        // A trial that was not written never ran, so the state is still on the level of before.
        const level = undone
          ? this.#knownLevel(state.disk, held)
          : this.#knownLevel(end.disk, after);
        const now = { ...state, disk: end.disk };
        this.#checkStart(now, action, after, level, lostMarks, step, broken);
        this.#checkFloor(now, action, held, after, step, broken);
      }
      const done: DeviceState = {
        ...to,
        directories,
        launcher: action.kind === 'exit' ? null : after,
        proven,
      };
      steps.push(this.#step(state, step, failed ? 'fault' : kind, done, broken, decision.events));
    }
    return steps;
  }

  /**
   * What the launcher holds after a trial whose selection could not be written (launcher.ts,
   * `apply`): the selection it held before, on the trial's level, and the trial's marks.
   */
  #heldAfterUndo(
    before: HeldState,
    next: Pick<HeldState, 'marks'>,
    end: WriteEnd,
  ): Pick<HeldState, 'selection' | 'marks' | 'selectionOwed' | 'marksOwed'> {
    const { selection, marks, selectionOwed, marksOwed } = before;
    if (this.#planted.marksPutBack === true) return { selection, marks, selectionOwed, marksOwed };
    return {
      selection: selection && {
        ...selection,
        level: higherLevel(selection.level, next.marks?.level ?? null),
      },
      marks: next.marks,
      selectionOwed,
      marksOwed: end.marksOwed,
    };
  }

  #childAfter(held: HeldState, action: Action, event: LauncherEvent): RunningChild | null {
    if (action.kind === 'exit') return null;
    if (action.kind === 'start') {
      const { release, repair, judge } = action.plan;
      if (repair) this.reached.add('repair_started');
      return { release, repair, judge, ranLong: false };
    }
    const { child, selection } = held;
    if (child === null || selection === null) return child;
    const { trial, pending } = selection;
    const judged =
      (child.judge.kind === 'trial' &&
        trial !== null &&
        releaseId(trial.release) === child.release) ||
      (child.judge.kind === 'restored' && pending !== null);
    return {
      ...child,
      judge: judged ? child.judge : { kind: 'none' },
      ranLong: child.ranLong || event.kind === 'settled',
    };
  }

  #step(
    from: DeviceState,
    name: string,
    kind: StepKind,
    to: DeviceState,
    broken: Broken | null,
    events: readonly UpdateEvent[] = [],
  ): Step {
    const settled = this.#settled(to);
    if (broken !== null) this.#checkDisk(from.disk, to.disk, name, broken);
    return { name, kind, to: settled, events };
  }

  // --- the steps of a state ----------------------------------------------------------------------

  /**
   * Every step from a state. `wayBack`: the healthy and the staff's steps only, the fresh release
   * among what staff can publish. With `broken`, the promises are checked on the way.
   */
  steps(state: DeviceState, wayBack: boolean, broken: Broken | null = null): Step[] {
    const { launcher, left } = state;
    if (launcher === null) return this.#stepsWhileOff(state, wayBack, broken);
    const steps: Step[] = [];
    const { child } = launcher;
    if (child === null) throw new Error('a launcher that runs has a child after every event');
    const send = (name: string, kind: StepKind, event: LauncherEvent): void => {
      if (wayBack && kind !== 'healthy') return;
      steps.push(...this.#send(state, launcher, event, name, kind, broken));
    };
    const own: Verdict['release'] =
      child.release === FACTORY ? FACTORY : this.release(child.release).key;
    const verdict = (result: Verdict['result'], kind: StepKind): void =>
      send(`verdict ${result}`, kind, {
        kind: 'verdict',
        child,
        verdict: {
          kind: 'note',
          note: { release: own, result, reason: result === 'failed' ? 'unpaired' : null },
        },
      });
    const end = (ending: 'exited' | 'hung' | 'not_started', kind: StepKind = 'release'): void =>
      send(ending, kind, {
        kind: 'ended',
        child,
        ending: ending === 'exited' ? { kind: ending, code: 1 } : { kind: ending },
        ranMs: child.ranLong ? LONG : EARLY,
        request: { kind: 'none' },
      });

    if (launcher.retrying) steps.push(...this.#retry(state, launcher, broken));
    const neverWorks = this.world.neverWorks?.includes(child.release) === true;
    if (neverWorks) {
      // Its end is all it ever does, so a way back has to get past it.
    } else if (child.judge.kind === 'none') {
      steps.push(...this.#supervisorSteps(state, launcher, child, broken));
      if (!child.ranLong) send('settled', 'healthy', { kind: 'settled', child });
    } else {
      verdict('confirmed', 'healthy');
      verdict('failed', 'release');
      verdict('inconclusive', 'release');
      send('no_verdict', 'release', { kind: 'no_verdict', child });
      if (child.judge.kind === 'trial') end('not_started');
    }
    end('exited', neverWorks ? 'healthy' : 'release');
    end('hung');
    send('stop', 'healthy', { kind: 'stop', child });
    this.#staffSteps(state, wayBack, steps);
    if (left.cuts > 0) {
      const off = { ...state, launcher: null, left: { ...left, cuts: left.cuts - 1 } };
      steps.push(this.#step(state, 'cut', 'fault', off, broken));
    }
    if (left.directories > 0) this.#directoryFaults(state, steps, broken);
    if (left.revocations > 0) {
      const revoked = Object.entries(state.directories).map(([id, directory]) => [
        id,
        directory === 'whole' ? 'revoked' : directory,
      ]);
      const to = {
        ...state,
        directories: Object.fromEntries(revoked) as Directories,
        left: { ...left, revocations: left.revocations - 1 },
      };
      steps.push(this.#step(state, 'revoke the key', 'staff', to, broken));
    }
    if (left.keysets > 0) {
      const to = {
        ...state,
        keysetFloor: this.world.keysetFloor ?? 0,
        left: { ...left, keysets: left.keysets - 1 },
      };
      steps.push(this.#step(state, 'raise the floor', 'staff', to, broken));
    }
    if (wayBack) this.#readableAgain(state, steps);
    return steps;
  }

  #stepsWhileOff(state: DeviceState, wayBack: boolean, broken: Broken | null): Step[] {
    const { disk, left } = state;
    const selection = readSelectionOf(disk);
    if (disk.selection === 'torn' && selection !== null) this.reached.add('older_selection_read');
    const held: HeldState = {
      selection,
      marks: readMarksOf(disk),
      selectionOwed: false,
      marksOwed: false,
      retrying: false,
      trash: [],
      child: null,
    };
    const start = this.#settled({ ...state, launcher: held });
    const steps = this.#send(
      state,
      start.launcher ?? held,
      { kind: 'start' },
      'start',
      'healthy',
      broken,
    );
    this.#staffSteps(state, wayBack, steps);
    if (left.wipes > 0 && (disk.selection !== null || disk.marks !== null)) {
      const wiped = { selection: null, olderSelection: null, marks: null, olderMarks: null };
      const to = { ...state, disk: wiped, left: { ...left, wipes: left.wipes - 1 } };
      steps.push(this.#step(state, 'lose both', 'fault', to, null));
    }
    if (left.storage === 0) return steps;
    const without = { ...left, storage: left.storage - 1 };
    const noSelection = { selection: null, olderSelection: null };
    const noMarks = { marks: null, olderMarks: null };
    const faults: Array<[string, Partial<Disk>]> = [
      ...(disk.selection === null
        ? []
        : ([
            ['tear selection', { selection: 'torn' }],
            ['lose selection', noSelection],
          ] satisfies Array<[string, Partial<Disk>]>)),
      ...(disk.marks === null
        ? []
        : ([
            ['tear marks', { marks: 'torn' }],
            ['lose marks', noMarks],
            ['lose both', { ...noSelection, ...noMarks }],
          ] satisfies Array<[string, Partial<Disk>]>)),
    ];
    for (const [name, change] of faults) {
      const to = { ...state, disk: { ...disk, ...change }, left: without };
      // The storage took it: the promise that the disk only grows is not about this step.
      steps.push(this.#step(state, name, 'fault', to, null));
    }
    return steps;
  }

  /** TINNOX moves the pointer; on a way back it can also publish the fresh release. */
  #staffSteps(state: DeviceState, wayBack: boolean, steps: Step[]): void {
    const { releases, fresh } = this.world;
    for (const release of wayBack && fresh !== null ? [...releases, fresh] : releases) {
      if (release.id === state.pointer) continue;
      steps.push({
        name: `point ${release.key.sequence}`,
        kind: 'staff',
        events: [],
        to: { ...state, pointer: release.id },
      });
    }
  }

  /** The write owed is tried again on its own (launcher.ts, `retryLater`). */
  #retry(state: DeviceState, held: HeldState, broken: Broken | null): Step[] {
    return this.#writes(state, held).map((end) => {
      const name = end.name === '' ? 'retry' : `retry, ${end.name}`;
      const to = { ...state, disk: end.disk, left: this.#leftAfter(state.left, end) };
      if (end.kind === 'cut') {
        return this.#step(state, name, 'fault', { ...to, launcher: null }, broken);
      }
      const { selectionOwed, marksOwed } = end;
      let after: HeldState = { ...held, selectionOwed, marksOwed };
      if (end.kind === 'failed') {
        return this.#step(state, name, 'fault', { ...to, launcher: after }, broken);
      }
      this.reached.add('write_retried');
      const emptied = this.#emptyTrash(after, state.directories);
      after = { ...after, trash: emptied.trash, retrying: false };
      const done = { ...to, launcher: after, directories: emptied.directories };
      return this.#step(state, name, 'healthy', done, broken);
    });
  }

  /**
   * What the supervisor that runs does by itself, once it is judged no more: it installs the
   * release it wants, and asks for the one that is installed.
   */
  #supervisorSteps(
    state: DeviceState,
    held: HeldState,
    child: RunningChild,
    broken: Broken | null,
  ): Step[] {
    const steps: Step[] = [];
    if (broken !== null) this.#checkEveryRequest(state, held, child, broken);
    for (const { release, kind } of this.#wanted(state, child)) {
      const directory = state.directories[release.id];
      if (directory !== 'whole') {
        const to = { ...state, directories: this.#installed(state, child, release) };
        steps.push(this.#step(state, `fetch ${release.key.sequence}`, kind, to, broken));
        continue;
      }
      const event = this.#requestOf(child, release);
      if (child.repair) this.reached.add('repair_requested');
      steps.push(
        ...this.#send(state, held, event, `request ${release.key.sequence}`, kind, broken),
      );
    }
    return steps;
  }

  #requestOf(child: RunningChild, release: SearchRelease): LauncherEvent {
    return {
      kind: 'ended',
      child,
      ending: { kind: 'exited', code: 0 },
      ranMs: child.ranLong ? LONG : EARLY,
      request: { kind: 'note', note: { release: release.key, baseline: BASELINE } },
    };
  }

  /**
   * The releases the supervisor works on now. Outside repair mode the pointer's, unless it runs,
   * is refused, cannot be read, or rests. In repair mode the first of the list that the decide step
   * takes and the disk lets it install; a later one is tried only when the file host does not
   * serve the ones before it, which is no healthy step. One that cannot be read gives way with no
   * fault of the host. Where that one is the repair target, it comes once more behind the confirmed
   * ones, as its copy is then replaced (CMS-319); and only where nothing may replace it is a demoted
   * release that no mark confirms tried.
   */
  #wanted(
    state: DeviceState,
    child: RunningChild,
  ): Array<{ release: SearchRelease; kind: StepKind }> {
    const selection = readSelectionOf(state.disk);
    if (!child.repair) {
      const release = this.release(state.pointer);
      if (release.id === child.release || keptAsItIs(state.directories[release.id], false))
        return [];
      if (!this.#supervisorTakes(state, child, release)) return [];
      // decideSwitch's rule (schedule.ts); its times are left out, and its limit is the world's.
      const rests = selection !== null && isResting(selection, release.key, this.world.limits);
      return rests && state.directories[release.id] === 'whole'
        ? []
        : [{ release, kind: 'healthy' }];
    }
    const marks = readMarksOf(state.disk);
    const name = JSON.stringify([
      selection?.current,
      selection?.previous,
      selection?.demoted,
      selection?.last,
      marks,
    ]);
    if (!this.repairs.has(name)) this.repairs.set(name, { selection, marks });
    const wanted: Array<{ release: SearchRelease; kind: StepKind }> = [];
    const { demotedRepaired, unreadableKept } = this.#planted;
    const replaces = this.world.cardRefuses !== true && unreadableKept !== true;
    let opens = demotedRepaired === 'always';
    const order = repairOrder(selection, marks);
    const list = [
      ...order.filter(({ role }) => role !== 'demoted'),
      // The target once more, over its copy: after the confirmed releases, before the demoted one.
      ...order.filter(({ role }) => role === 'target').map(({ key }) => ({ key, role: 'over' })),
      ...order.filter(({ role }) => role === 'demoted'),
    ];
    for (const { key, role } of list) {
      if (role === 'demoted' && (!opens || demotedRepaired === 'never')) continue;
      const release = this.release(releaseId(key));
      const directory = state.directories[release.id];
      if (!this.#supervisorTakes(state, child, release)) continue;
      if (
        role === 'target' &&
        keptAsItIs(directory, replaces && demotedRepaired !== 'unreadable')
      ) {
        opens = true;
      }
      if (
        role === 'over' ? directory !== 'unreadable' || !replaces : keptAsItIs(directory, false)
      ) {
        continue;
      }
      wanted.push({ release, kind: wanted.length === 0 ? 'healthy' : 'fault' });
      // One that is whole on the disk asks nothing of the file host: no other comes after it.
      if (directory === 'whole') break;
    }
    return wanted;
  }

  /** The directories after a download: the new one, without those nothing names (stage.ts). */
  #installed(state: DeviceState, child: Child, release: SearchRelease): Directories {
    const { selection, olderSelection } = state.disk;
    const kept = new Set([release.id, child.release]);
    for (const id of namedForStaging(selection)) kept.add(id);
    for (const id of namedForStaging(olderSelection)) kept.add(id);
    const stay = Object.entries(state.directories).filter(
      ([id]) => selection === 'torn' || kept.has(id),
    );
    return sorted({ ...Object.fromEntries(stay), [release.id]: 'whole' });
  }

  #directoryFaults(state: DeviceState, steps: Step[], broken: Broken | null): void {
    const { left, directories } = state;
    const less = { ...left, directories: left.directories - 1 };
    for (const [id, directory] of Object.entries(directories)) {
      const { sequence } = this.release(id).key;
      const without = Object.fromEntries(Object.entries(directories).filter(([d]) => d !== id));
      const kinds: Array<[string, Directories]> = [
        [`damage ${sequence}`, sorted({ ...without, [id]: 'damaged' })],
        [`block ${sequence}`, sorted({ ...without, [id]: 'unreadable' })],
        [`remove ${sequence}`, sorted(without)],
        ...(this.world.keptCopies === true
          ? [[`keep ${sequence}`, sorted({ ...without, [id]: 'kept' })] as [string, Directories]]
          : []),
      ];
      if (directory !== 'whole') continue;
      for (const [name, changed] of kinds) {
        const to = { ...state, directories: changed, left: less };
        steps.push(this.#step(state, name, 'fault', to, broken));
      }
    }
  }

  /** A read that failed works again: the fault was the device's, and it passed. */
  #readableAgain(state: DeviceState, steps: Step[]): void {
    if (this.world.unreadableForGood === true) return;
    if (!Object.values(state.directories).includes('unreadable')) return;
    const again = Object.entries(state.directories).map(([id, directory]): [string, Directory] => [
      id,
      directory === 'unreadable' ? 'whole' : directory,
    ]);
    steps.push({
      name: 'readable again',
      kind: 'healthy',
      events: [],
      to: this.#settled({ ...state, directories: Object.fromEntries(again) }),
    });
  }

  // --- the promises --------------------------------------------------------------------------------

  /** The level the device's files and the decision know, together. */
  #knownLevel(disk: Disk, held: HeldState): number {
    return Math.max(
      held.selection?.level ?? 0,
      held.marks?.level ?? 0,
      readSelectionOf(disk)?.level ?? 0,
      readMarksOf(disk)?.level ?? 0,
    );
  }

  #checkStart(
    state: DeviceState,
    action: Action,
    held: HeldState,
    level: number,
    lostMarks: boolean,
    step: string,
    broken: Broken,
  ): void {
    if (action.kind !== 'start') return;
    const { plan } = action;
    const { disk, directories, left, proven } = state;
    if (plan.repair) {
      const none = Object.values(left).join() === Object.values(this.faults).join();
      if (none) broken('repair_only_after_a_fault', step);
      return;
    }
    const release = this.release(plan.release);
    if (level > 0 && !release.manifest.state.reads.includes(level)) broken('level_readable', step);
    if (plan.release === FACTORY) return;
    if (directories[plan.release] !== 'whole') broken('whole_only', step);
    const marks = [held.marks, readMarksOf(disk)];
    if (marks.some((m) => m !== null && isBad(m, release.key))) broken('bad_never_started', step);
    if (plan.judge.kind === 'trial') {
      const onDisk = readSelectionOf(disk)?.trial ?? null;
      if (onDisk === null || !sameKey(onDisk.release, release.key)) {
        broken('trial_on_the_disk', step);
      }
    } else if (!lostMarks && !proven.includes(plan.release)) {
      broken('untried_never_current', step);
    }
  }

  /**
   * No release below the floor in force is started, but for the factory's, and for the current one
   * where only a key set raised the floor over it. Where the selection is lost, or older than the
   * marks, the highest release that they confirm stands for the current one.
   */
  #checkFloor(
    { disk, keysetFloor }: DeviceState,
    action: Action,
    before: HeldState,
    after: HeldState,
    step: string,
    broken: Broken,
  ): void {
    if (action.kind !== 'start' || action.plan.release === FACTORY) return;
    const { key } = this.release(action.plan.release);
    const all = [before.marks, after.marks, readMarksOf(disk)].filter((marks) => marks !== null);
    const marks = all.reduce(mergeMarks, EMPTY_MARKS);
    if (key.sequence >= Math.max(marks.floor, keysetFloor)) return;
    let named = before.selection?.current ?? null;
    const lost =
      before.selection === null || (named !== null && named.sequence < (before.marks?.floor ?? 0));
    // Bad marks and the selection of before: the one behind it had taken its place.
    if (named !== null && isBad(marks, named)) named = before.selection?.previous ?? null;
    const [highest = null] = marks.confirmed
      .map((mark) => mark.release)
      .filter((one) => one.sequence >= marks.floor && !isBad(marks, one))
      .sort((a, b) => b.sequence - a.sequence);
    if (key.sequence >= marks.floor && sameKey(key, lost ? highest : named)) {
      this.reached.add('current_below_keyset_floor');
      return;
    }
    broken('withdrawn_never_started', step);
  }

  /** The faults the walk began with: repair mode with all of them left came from none. */
  faults: Faults = NO_FAULTS;

  #checkDecision(
    state: DeviceState,
    held: HeldState,
    event: LauncherEvent,
    decision: Decision,
    step: string,
    broken: Broken,
  ): void {
    const confirmed = decision.events.some((e) => e.code === 'trial_confirmed');
    const floor = Math.max(decision.marks.floor, state.keysetFloor);
    for (const id of decision.trash) {
      const cause =
        state.directories[id] === 'damaged' ||
        state.directories[id] === undefined ||
        confirmed ||
        this.release(id).key.sequence < floor ||
        isBad(decision.marks, this.release(id).key);
      if (!cause) broken('trash_for_cause', step);
    }
    // What a real supervisor asks for is started, unless the launcher holds what the disk does not.
    if (event.kind !== 'ended' || event.request.kind !== 'note') return;
    const { release } = event.request.note;
    const same =
      !held.selectionOwed &&
      !held.marksOwed &&
      held.selection === readSelectionOf(state.disk) &&
      JSON.stringify(held.marks) === JSON.stringify(readMarksOf(state.disk));
    const readable = manifestReadable(state.directories, event.child.release);
    if (same && readable && !startsIt(decision, release)) broken('request_answered', step);
    if (event.child.repair && startsIt(decision, release)) this.reached.add('restored');
  }

  /**
   * The launcher trusts nothing of a request but the release it names, so every installed release
   * is asked for here, also those no real supervisor would name. The answers are judged and
   * dropped: they are no step of the walk.
   */
  #checkEveryRequest(
    state: DeviceState,
    held: HeldState,
    child: RunningChild,
    broken: Broken,
  ): void {
    const selection = held.selection ?? EMPTY_SELECTION;
    const marks = held.marks ?? EMPTY_MARKS;
    // By both, as the supervisor judges it: without a selection, the marks alone hold the level.
    const level = higherLevel(selection.level, marks.level);
    const floor = Math.max(marks.floor, state.keysetFloor);
    for (const id of Object.keys(state.directories)) {
      if (id === child.release) continue;
      const release = this.release(id);
      const { key, manifest } = release;
      const step = `asked for ${key.sequence}`;
      const decision = this.#decide(held, state, this.#requestOf(child, release));
      const isCurrent = sameKey(key, selection.current);
      const before =
        sameKey(key, selection.demoted) || marks.confirmed.some((m) => sameKey(m.release, key));
      const restores = isCurrent || (child.repair && before);
      const allowed =
        state.directories[id] === 'whole' &&
        !isBad(marks, key) &&
        (isCurrent || key.sequence >= floor) &&
        (level === null || manifest.state.reads.includes(level));
      const running = this.release(child.release).manifest.state;
      // A failed trial whose rollback was never judged: this end is its deferral (settlePending).
      const deferred = sameKey(selection.pending?.release ?? null, key) ? 1 : 0;
      const trialAllowed =
        !restores &&
        manifestReadable(state.directories, child.release) &&
        countsOf(selection, key).deferrals + deferred < this.world.limits.deferralsBeforeRest &&
        running.reads.includes(manifest.state.writes) &&
        manifest.state.reads.includes(running.writes);
      const { action } = decision;
      const accepted = !decision.events.some((e) => e.code === 'request_refused');
      const asTrial =
        action.kind === 'start' && action.plan.release === id && action.plan.judge.kind === 'trial';
      if (
        accepted !== (allowed && (restores || trialAllowed)) ||
        asTrial !== (accepted && !restores)
      ) {
        broken('request_judged', step);
      }
      if (!accepted || !restores || isCurrent) continue;
      const after = decision.selection;
      const old = selection.currentDamaged ? null : selection.current;
      const previous = sameKey(selection.previous, key) ? null : selection.previous;
      const behind = previous ?? old;
      const stays = behind !== null && behind.sequence >= floor ? behind : null;
      const kept =
        sameKey(after.current, key) &&
        !after.currentDamaged &&
        sameKey(after.previous, stays) &&
        sameKey(after.demoted, sameKey(selection.demoted, key) ? null : selection.demoted) &&
        after.trial === null;
      if (!kept) broken('restore_keeps_roles', step);
    }
  }

  /** The floor, the level and both lists on the disk, over both generations. */
  #checkDisk(before: Disk, after: Disk, step: string, broken: Broken): void {
    if (before.marks === after.marks && before.olderMarks === after.olderMarks) return;
    const old = readMarksOf(before);
    if (old === null) return;
    const now = readMarksOf(after);
    if (now === null || !coversMarks(now, old)) {
      broken('disk_only_grows', step);
    }
  }
}

/** States that are not an event code, which a walk must reach for its promises to mean something. */
export type NamedState =
  | 'repair_started'
  | 'repair_requested'
  | 'restored'
  | 'trial_not_written'
  | 'write_retried'
  | 'older_selection_read'
  | 'lost_marks_current'
  | 'withdrawn_dropped'
  | 'current_below_keyset_floor';

/**
 * A directory staging neither takes as installed nor replaces (inspectTarget of stage.ts, `kept`, and
 * `unreadable` unless `replaces`: repair mode's leave for its target, `replaceUnreadable`). One under
 * a revoked key is none: the same release signed again takes its place (`gives_way`).
 */
export const keptAsItIs = (directory: Directory | undefined, replaces: boolean): boolean =>
  directory === 'kept' || (directory === 'unreadable' && !replaces);

/** Whether the launcher can read the manifest of a release: a trial is judged against the one that asks. */
const manifestReadable = (directories: Directories, id: ReleaseId): boolean =>
  id === FACTORY || directories[id] === 'whole' || directories[id] === 'revoked';

const sorted = (directories: Directories): Directories =>
  Object.fromEntries(Object.entries(directories).sort(([a], [b]) => (a < b ? -1 : 1)));

const startsIt = (decision: Decision, release: ReleaseKey): boolean =>
  decision.action.kind === 'start' &&
  decision.action.plan.release === releaseId(release) &&
  !decision.events.some((e) => e.code === 'request_refused');

// ---------------------------------------------------------------------------------------------
// The way back.

/** The state named as a person would: what runs, what the files hold, what is on the disk. */
export function describeState(model: DeviceModel, state: DeviceState): string {
  const { launcher, disk, directories } = state;
  const selection = launcher?.selection ?? readSelectionOf(disk);
  const marks = launcher?.marks ?? readMarksOf(disk);
  const seq = (key: ReleaseKey | null | undefined): string => String(key?.sequence ?? 'none');
  const list = (keys: readonly ReleaseKey[] | undefined): string =>
    keys === undefined || keys.length === 0 ? 'none' : keys.map((key) => key.sequence).join('+');
  const child = launcher?.child ?? null;
  const runs =
    child === null
      ? 'off'
      : `${child.release === FACTORY ? FACTORY : model.release(child.release).key.sequence}${child.repair ? ' in repair mode' : ''}`;
  const whole = Object.keys(directories)
    .filter((id) => directories[id] === 'whole')
    .map((id) => model.release(id).key);
  return [
    runs,
    `level ${Math.max(selection?.level ?? 0, marks?.level ?? 0)}`,
    `current ${seq(selection?.current)}`,
    `demoted ${seq(selection?.demoted)}`,
    `confirmed ${list(marks?.confirmed.map((m) => m.release))}`,
    `bad ${list(marks?.bad)}`,
    `whole on the disk ${list(whole)}`,
  ].join(', ');
}

/** A confirmed release runs as the current one, judged no more, with nothing owed to the disk. */
function plays(state: DeviceState): boolean {
  const { launcher } = state;
  if (launcher === null) return false;
  const { child, selection, marks, selectionOwed, marksOwed } = launcher;
  if (child === null || selection === null || marks === null || selection.current === null) {
    return false;
  }
  const { current } = selection;
  return (
    !selectionOwed &&
    !marksOwed &&
    child.judge.kind === 'none' &&
    !child.repair &&
    child.release === releaseId(current) &&
    marks.confirmed.some((mark) => sameKey(mark.release, current))
  );
}

/** Whether some healthy and staff steps lead from a state to a confirmed release that plays. */
export class WayBack {
  readonly #model: DeviceModel;
  readonly #cap: number;
  readonly #known = new Map<string, boolean>();

  constructor(model: DeviceModel, cap: number) {
    this.#model = model;
    this.#cap = cap;
  }

  get states(): number {
    return this.#known.size;
  }

  from(state: DeviceState): boolean {
    const model = this.#model;
    const start = model.steps({ ...state, left: NO_FAULTS }, true);
    // The state itself with no fault left is one of the walk's own only once it is settled again,
    // which each step does: so the ways back are known by where the first step leads.
    if (plays(state)) return true;
    const queue: Array<{ state: DeviceState; key: string; from: number }> = [];
    const seen = new Set<string>();
    const good = (index: number): true => {
      for (let at = index; at !== -1; at = queue[at]?.from ?? -1) {
        const entry = queue[at];
        if (entry !== undefined) this.#known.set(entry.key, true);
      }
      return true;
    };
    const add = (to: DeviceState, from: number): boolean => {
      const key = model.key(to);
      const known = this.#known.get(key);
      if (known === true) return good(from);
      if (known === false || seen.has(key)) return false;
      seen.add(key);
      queue.push({ state: to, key, from });
      return plays(to) && good(queue.length - 1);
    };
    for (const step of start) if (add(step.to, -1)) return true;
    for (let at = 0; at < queue.length; at += 1) {
      const entry = queue[at];
      if (entry === undefined) break;
      for (const step of model.steps(entry.state, true)) if (add(step.to, at)) return true;
      if (this.#known.size + queue.length > this.#cap) {
        throw new Error(`the ways back passed their cap of ${this.#cap} states`);
      }
    }
    for (const { key } of queue) this.#known.set(key, false);
    return false;
  }
}

// ---------------------------------------------------------------------------------------------
// The walk.

export interface WalkOptions {
  readonly faults: Faults;
  /** The most states the walk may hold. A walk that reaches it has proved nothing: it throws. */
  readonly cap: number;
  readonly planted?: Planted;
  /** The states to start from, by name, in place of a device as flashed. */
  readonly starts?: (model: DeviceModel) => ReadonlyMap<string, DeviceState>;
}

export interface BrokenPromise {
  /** How many steps, or states for `way_back`, broke it. */
  readonly count: number;
  /** The shortest run of steps to one of them. */
  readonly example: readonly string[];
}

export interface Walk {
  readonly states: number;
  readonly steps: number;
  readonly broken: ReadonlyMap<PromiseName, BrokenPromise>;
  /** The states with no way back in which something runs, by name. */
  readonly deadEnds: ReadonlyMap<string, readonly string[]>;
  readonly reached: ReadonlySet<EventCode | NamedState>;
  readonly repairs: DeviceModel['repairs'];
}

export function walk(world: SearchWorld, options: WalkOptions): Walk {
  const { planted } = options;
  const model = new DeviceModel(world, planted === undefined ? {} : { planted });
  model.faults = options.faults;
  const states: DeviceState[] = [];
  const names: string[] = [];
  const parents: number[] = [];
  const known = new Set<string>();
  const broken = new Map<PromiseName, { count: number; example: readonly string[] }>();
  const pathTo = (index: number, last?: string): string[] => {
    const path = last === undefined ? [] : [last];
    for (let at = index; at !== -1; at = parents[at] ?? -1) path.unshift(names[at] ?? '');
    return path;
  };
  const breaks = (promise: PromiseName, example: () => readonly string[]): void => {
    const seen = broken.get(promise);
    if (seen === undefined) broken.set(promise, { count: 1, example: example() });
    else seen.count += 1;
  };
  const add = (state: DeviceState, name: string, parent: number): void => {
    const key = model.key(state);
    if (known.has(key)) return;
    if (states.length >= options.cap) {
      throw new Error(`the walk reached its cap of ${options.cap} states: it proved nothing`);
    }
    known.add(key);
    states.push(state);
    names.push(name);
    parents.push(parent);
  };
  const starts = options.starts?.(model) ?? new Map([['as flashed', model.first(options.faults)]]);
  for (const [name, state] of starts) add(state, name, -1);
  let steps = 0;
  const repairs: Array<{ readonly at: number; readonly step: Step }> = [];
  for (let at = 0; at < states.length; at += 1) {
    const state = states[at];
    if (state === undefined) break;
    const inRepair = state.launcher?.child?.repair === true;
    const found = model.steps(state, false, (promise, step) =>
      breaks(promise, () => pathTo(at, step)),
    );
    for (const step of found) {
      steps += 1;
      add(step.to, step.name, at);
      if (inRepair && /^(fetch|request) /.test(step.name)) repairs.push({ at, step });
    }
  }
  const reached = new Set(model.reached);
  const wayBack = new WayBack(model, options.cap);
  const deadEnds = new Map<string, readonly string[]>();
  for (const [at, state] of states.entries()) {
    if (wayBack.from(state)) continue;
    breaks('way_back', () => pathTo(at));
    if (state.launcher === null) continue;
    const name = describeState(model, state);
    if (!deadEnds.has(name)) deadEnds.set(name, pathTo(at));
  }
  // A dead end says what is left, not what led there: two ways into one have the same name.
  for (const { at, step } of repairs) {
    const state = states[at];
    if (state === undefined || wayBack.from(step.to) || !wayBack.from(state)) continue;
    breaks('repair_keeps_way_back', () => pathTo(at, step.name));
  }
  return { states: states.length, steps, broken, deadEnds, reached, repairs: model.repairs };
}
