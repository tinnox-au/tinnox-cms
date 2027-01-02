// Every state the updater's decisions can reach on one device, within small named bounds, and the
// promises the design makes about them (docs/linux-player-update-design.md, sections 2 and 13),
// checked in each one. decision-search.test-support.ts says how the walk works, what in it is the
// real code and what is a model; launcher/decision-search.launcher.test.ts holds the model to the
// real launcher. Nothing here is random: the same code gives the same states, so a count that
// changed says that the decisions did.
//
// The promises:
//   way_back                   from every state, some run of ordinary events and staff's own actions
//                              (the pointer moved, a good release published) ends with a confirmed
//                              release that plays;
//   repair_keeps_way_back      no download and no request of repair mode takes the last way back: where
//                              the device had one before the step, it has one after it;
//   untried_never_current      a release no trial confirmed runs only as a trial, but for the
//                              lost-marks case of the design (section 13);
//   bad_never_started          a release on the bad list is not started;
//   withdrawn_never_started    a release below the floor in force, the higher of the marks' and the key
//                              set's, is not started (CMS-313). Two that do start: the factory release,
//                              and the current one that only a key set put below the floor;
//   whole_only                 a release that is not whole on the disk is not started;
//   level_readable             nothing but repair mode starts on a state level it cannot read;
//   disk_only_grows            the floor, the state level and both lists of the marks never lose
//                              anything on the disk, unless the storage loses it;
//   trial_on_the_disk          a trial runs only once the selection on the disk names it;
//   repair_only_after_a_fault  a device with no fault never comes to repair mode;
//   request_judged             of every installed release a child could ask for, exactly those that
//                              the rules allow are started, each in its own way (step S2, and the
//                              restore of repair mode): not a bad one, one below the floor or one that
//                              cannot read the level;
//   request_answered           what the supervisor's own decide step (download.ts) asks for is started,
//                              so the two never disagree for good;
//   restore_keeps_roles        a restore in repair mode makes the release current and keeps the others
//                              in their places;
//   trash_for_cause            a release leaves the disk only when it is damaged, bad or superseded.
//
// What `way_back` does not say: a way back takes every release that runs to be one that can behave
// well, so it holds for a release that in truth never works. Some walks below have such a release.
// The one where it is the newest asks that it does not hold the screen for good while a good one is
// on the disk. The one where it is behind the newest shows that there it does (RES-182). Two more
// join it with a fault of a release directory, for what repair mode does then, and the deeper run
// does the same with three releases.
//
// `npm run test:updater-search` walks further: two faults of one kind, three releases, a factory
// release that reads every level. It takes some minutes, so the unit tests do not.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { afterEach, describe, expect, it } from 'vitest';
import {
  describeState,
  DeviceModel,
  NO_FAULTS,
  repairOrder,
  searchRelease,
  SHORT_LIMITS,
  walk,
  WayBack,
  type DeviceState,
  type Faults,
  type NamedState,
  type Planted,
  type PromiseName,
  type SearchWorld,
  type Walk,
} from './decision-search.test-support.ts';
import { repairCandidates } from './repair.ts';
import { MARKS_FILE, SELECTION_FILE, writeMarks, writeSelection } from './selection-files.ts';
import { LIMITS, type EventCode, type Limits } from './selection.ts';

const DEEP = process.env['TINNOX_UPDATER_SEARCH'] === 'deep';

const BOTH_LEVELS = { reads: [1, 2], writes: 2 };
const FIRST_LEVEL = { reads: [1, 2], writes: 1 };
const FIRST_ONLY = { reads: [1], writes: 1 };

/** Release 11 writes state level 1 and 12 raises it to 2, which the factory release cannot read. */
const world = (
  options: {
    /** The minimum release 12 sets: 12 puts 11 below the floor once 12 is confirmed. */
    readonly minimum?: 11 | 12;
    readonly limits?: Partial<Limits>;
    /** One more release, 13, and 12 on level 1: the last one raises the level. */
    readonly three?: boolean;
    /** With `three`: 12 raises the level too. */
    readonly twelveRaises?: boolean;
    readonly factoryReadsAll?: boolean;
    /** Release 11 cannot read the level that 12 writes. */
    readonly elevenReadsLess?: boolean;
    /** Release 12 exits soon after every start. */
    readonly twelveNeverWorks?: boolean;
    /** Release 11 does. */
    readonly elevenNeverWorks?: boolean;
    /** A release directory that cannot be read never reads again. */
    readonly unreadableForGood?: boolean;
    /** The card takes no new copy in the place of one that cannot be read. */
    readonly cardRefuses?: boolean;
    /** A release directory may also come to hold a copy that repair mode can read and never replaces. */
    readonly keptCopies?: boolean;
    /** The floor of the key set that staff may sign (the fault `keysets`). */
    readonly keysetFloor?: 12 | 13;
  } = {},
): SearchWorld => {
  const minSequence = options.minimum ?? 11;
  const raises = options.three !== true || options.twelveRaises === true;
  const eleven = searchRelease(11, 11, options.elevenReadsLess === true ? FIRST_ONLY : FIRST_LEVEL);
  const twelve = searchRelease(12, minSequence, raises ? BOTH_LEVELS : FIRST_LEVEL);
  return {
    releases: [
      eleven,
      twelve,
      ...(options.three === true ? [searchRelease(13, 11, BOTH_LEVELS)] : []),
    ],
    fresh: searchRelease(99, 11, FIRST_LEVEL),
    factory: searchRelease(1, 1, {
      reads: options.factoryReadsAll === true ? [1, 2] : [1],
      writes: 1,
    }),
    limits: { ...SHORT_LIMITS, ...options.limits },
    neverWorks: [
      ...(options.elevenNeverWorks === true ? [eleven.id] : []),
      ...(options.twelveNeverWorks === true ? [twelve.id] : []),
    ],
    unreadableForGood: options.unreadableForGood === true,
    cardRefuses: options.cardRefuses === true,
    keptCopies: options.keptCopies === true,
    ...(options.keysetFloor === undefined ? {} : { keysetFloor: options.keysetFloor }),
  };
};

/** One deferral before a release rests, and one early end demotes it: a shorter walk. */
const EACH_END = { deferralsBeforeRest: 1, endsBeforeDemotion: 1 };

interface Case {
  readonly title: string;
  readonly world: SearchWorld;
  readonly faults: Partial<Faults>;
  /** How many states the walk covers, exactly. */
  readonly states: number;
  /** What the walk must come to for its promises to mean something. */
  readonly reaches: ReadonlyArray<EventCode | NamedState>;
  /** The promises that do not hold, and the dead ends by name: only what the design says stays. */
  readonly broken?: readonly PromiseName[];
  readonly deadEnds?: readonly string[];
}

const TRIALS = [
  'trial_started',
  'trial_confirmed',
  'trial_failed',
  'trial_inconclusive',
  'trial_stopped',
  'restored_healthy',
  'environment',
  'release_deferred',
  'release_resting',
  'release_demoted',
  'release_marked_bad',
  'demotion_held',
] as const;

const REPAIR = [
  'repair_mode',
  'repair_started',
  'repair_requested',
  'restored',
  'repaired',
] as const;

const IN_REPAIR = 'factory in repair mode, level 2,';

/**
 * What CMS-313 leaves where repair mode can put no new copy in the place of the one it has: the card
 * refuses it, or the copy is one that is never replaced. A release that withdrew the ones before it
 * has nothing behind it, so the screen shows the holding page until a visit. Before, the release
 * behind it ran.
 */
const NONE_LEFT = `${IN_REPAIR} current 12, demoted none, confirmed 11+12, bad none, whole on the disk none`;
/** As before CMS-313: 12 failed its trial, or is bad, and 11, the release before it, is such a copy. */
const ELEVEN_KEPT = [
  `${IN_REPAIR} current 11, demoted none, confirmed 11, bad none, whole on the disk 12`,
  `${IN_REPAIR} current 11, demoted none, confirmed 11, bad 12, whole on the disk none`,
];
/** The same by a key set that puts 11 below the floor. The first two are new with CMS-313. */
const BY_A_KEY_SET = [
  NONE_LEFT,
  `${IN_REPAIR} current 12, demoted none, confirmed 11+12, bad none, whole on the disk 11`,
  ...ELEVEN_KEPT,
  `${IN_REPAIR} current 11, demoted none, confirmed 11+12, bad 12, whole on the disk none`,
  `${IN_REPAIR} current 12, demoted none, confirmed 11+12, bad 11, whole on the disk none`,
  `${IN_REPAIR} current 12, demoted 11, confirmed 11+12, bad none, whole on the disk 11`,
];

const UNIT_CASES: readonly Case[] = [
  {
    title:
      'one write that fails, one power cut and all four files lost once: a way back from every state',
    world: world({ limits: { deferralsBeforeRest: 1 } }),
    faults: { failedWrites: 1, cuts: 1, wipes: 1 },
    states: 253_944,
    reaches: [
      ...TRIALS,
      ...REPAIR,
      'trial_cut_off',
      'trial_not_written',
      'write_retried',
      'selection_lost',
      'lost_marks_current',
    ],
  },
  {
    title: 'one file torn or lost, or all of them: a way back from every state',
    world: world({ minimum: 12 }),
    faults: { storage: 1 },
    states: 26_126,
    reaches: [
      ...TRIALS,
      'older_selection_read',
      'selection_lost',
      'marks_lost',
      'lost_marks_current',
      'withdrawn_dropped',
    ],
  },
  {
    title: 'one release directory damaged, unreadable or gone: a way back from every state',
    world: world({ minimum: 12 }),
    faults: { directories: 1 },
    states: 16_016,
    reaches: [...TRIALS, ...REPAIR, 'fallback', 'release_damaged', 'release_skipped'],
  },
  {
    // Release 11 is not kept behind the one that raised the floor: 12 must be able to come back.
    title:
      'one power cut and one release directory damaged, unreadable or gone: a way back from every state',
    world: world({ minimum: 12, limits: { deferralsBeforeRest: 1, endsBeforeDemotion: 1 } }),
    faults: { cuts: 1, directories: 1 },
    states: 16_474,
    reaches: [...REPAIR, 'trial_cut_off', 'fallback', 'release_damaged', 'release_skipped'],
  },
  {
    // CMS-298: staging puts the same release, signed again, in the place of a copy whose key is
    // refused. Repair mode has nothing else to install.
    title: 'the key of every release revoked, each signed again: a way back from every state',
    world: world({ minimum: 12 }),
    faults: { revocations: 1 },
    states: 8_426,
    reaches: [...TRIALS, ...REPAIR],
  },
  {
    // CMS-313. The floor comes from a key set here, so it may rise over a release that runs, one that
    // is on trial, and one that waits behind the current one.
    title: 'a key set that puts release 11 below the floor, and one power cut: a way back',
    world: world({ keysetFloor: 12, limits: EACH_END }),
    faults: { keysets: 1, cuts: 1 },
    states: 34_744,
    reaches: [...TRIALS, 'withdrawn_dropped', 'current_below_keyset_floor'],
  },
  {
    title: 'a key set that puts both releases below the floor, and the files lost: a way back',
    world: world({ keysetFloor: 13, limits: EACH_END }),
    faults: { keysets: 1, wipes: 1 },
    states: 30_982,
    reaches: ['lost_marks_current', 'withdrawn_dropped', 'current_below_keyset_floor'],
  },
  {
    title:
      'CMS-313: 12 withdrew 11, its copy never reads again and the card takes no new one: a visit',
    world: world({ minimum: 12, unreadableForGood: true, cardRefuses: true, limits: EACH_END }),
    faults: { directories: 1 },
    states: 5_452,
    reaches: [...REPAIR, 'withdrawn_dropped'],
    broken: ['way_back'],
    deadEnds: [NONE_LEFT, ...ELEVEN_KEPT],
  },
  {
    title: 'CMS-313: 12 withdrew 11, and its copy is one that repair mode never replaces: a visit',
    world: world({ minimum: 12, keptCopies: true, limits: EACH_END }),
    faults: { directories: 1 },
    states: 6_642,
    reaches: [...REPAIR, 'withdrawn_dropped'],
    broken: ['way_back'],
    deadEnds: [NONE_LEFT, ...ELEVEN_KEPT],
  },
  {
    // A trial of the start after lost files is not written, so the launcher holds no selection and
    // the marks alone hold the level. A request for release 11, which cannot read it, was judged
    // without it: 11 was confirmed, and given up at the next start.
    title: 'a release that cannot read what the next one writes, one write that fails, files lost',
    world: world({ factoryReadsAll: true, elevenReadsLess: true }),
    faults: { failedWrites: 1, wipes: 1 },
    states: 39_556,
    reaches: ['trial_confirmed', 'marks_lost', 'trial_not_written', 'request_refused'],
  },
  {
    // Release 12 was downloaded, never tried and does not work. After the files are lost it runs as
    // the current release, and release 11, named behind it, takes its place. What is left has no
    // other release on the disk: 11 is marked bad and gone.
    title: 'release 12 never works, the files lost and one power cut: release 11 takes its place',
    world: world({ twelveNeverWorks: true }),
    faults: { cuts: 1, wipes: 1 },
    states: 8_496,
    reaches: ['demotion_held', 'lost_marks_current', 'release_marked_bad'],
    broken: ['way_back'],
    deadEnds: [
      `12, level 2, current 12, demoted none, confirmed none, bad none, whole on the disk 12`,
    ],
  },
  {
    // Both releases can work. Where the newest one fails after the files are lost, the other runs:
    // the run of steps is below ("the release behind an untried one").
    title: 'two good releases and the files lost: a way back from every state',
    world: world(),
    faults: { wipes: 1 },
    states: 35_948,
    reaches: ['lost_marks_current', 'release_demoted', 'trial_confirmed'],
  },
  {
    // What the release named behind the newest one costs (RES-182, accepted by Michael, CMS-311).
    // Release 13 is good and ran; the channel went back to 12, which never works, and it was
    // downloaded. After the files are lost 13 runs, ends once too often and gives way to 12, whose
    // demotion is held as nothing is behind it. Without 12 behind it 13 would go on being started.
    title:
      'RES-182: the files lost, 13 good, and 12 behind it never works: 12 holds the screen for good',
    world: world({
      three: true,
      twelveNeverWorks: true,
      limits: { deferralsBeforeRest: 1, endsBeforeDemotion: 1 },
    }),
    faults: { wipes: 1 },
    states: 196_182,
    reaches: ['lost_marks_current', 'release_demoted', 'demotion_held'],
    broken: ['way_back'],
    deadEnds: [
      `12, level 2, current 12, demoted 13, confirmed none, bad none, whole on the disk 11+12+13`,
      `12, level 2, current 12, demoted 13, confirmed none, bad none, whole on the disk 12+13`,
      `12, level 2, current 12, demoted 13, confirmed none, bad 11, whole on the disk 12+13`,
    ],
  },
];

/** Further out, for `npm run test:updater-search`. */
const DEEP_CASES: readonly Case[] = [
  {
    title: 'the unit walk of the failed write, with a minimum that puts release 11 below the floor',
    world: world({ minimum: 12 }),
    faults: { failedWrites: 1, cuts: 1, wipes: 1 },
    states: 82_580,
    reaches: [],
  },
  {
    title: 'two storage faults',
    world: world({ limits: { deferralsBeforeRest: 1 } }),
    faults: { storage: 2 },
    states: 851_166,
    reaches: [],
  },
  {
    // RES-181 as it was accepted: one fault cost the marks release 11, the other the selection, and
    // release 12, the only one the marks name, was bad. Now 12 has nothing behind it, so the end that
    // marked it bad is held: 12 goes on being started (CMS-313).
    title: 'two storage faults, with a minimum that puts release 11 below the floor',
    world: world({ minimum: 12, limits: { deferralsBeforeRest: 1 } }),
    faults: { storage: 2 },
    states: 86_184,
    reaches: [],
  },
  {
    // What stays of RES-181: the other state it names, with a power cut as the third fault.
    title:
      'two storage faults and a power cut, with a minimum that puts release 11 below the floor: one dead end stays',
    world: world({ minimum: 12, limits: EACH_END }),
    faults: { storage: 2, cuts: 1 },
    states: 155_166,
    reaches: [],
    broken: ['way_back'],
    deadEnds: [
      `${IN_REPAIR} current none, demoted none, confirmed none, bad none, whole on the disk 11+12`,
    ],
  },
  {
    title: 'one storage fault and one write that fails',
    world: world({ limits: { deferralsBeforeRest: 1 } }),
    faults: { storage: 1, failedWrites: 1 },
    states: 734_048,
    reaches: [],
  },
  {
    title: 'one storage fault and one power cut',
    world: world({ limits: { deferralsBeforeRest: 1 } }),
    faults: { storage: 1, cuts: 1 },
    states: 488_326,
    reaches: [],
  },
  {
    title: 'the keys revoked, with one power cut and one write that fails',
    world: world({ limits: { deferralsBeforeRest: 1, endsBeforeDemotion: 1 } }),
    faults: { revocations: 1, cuts: 1, failedWrites: 1 },
    states: 668_450,
    reaches: [],
  },
  {
    title:
      'the keys revoked, all four files lost and one release directory damaged, unreadable or gone',
    world: world({ minimum: 12, limits: { deferralsBeforeRest: 1, endsBeforeDemotion: 1 } }),
    faults: { revocations: 1, wipes: 1, directories: 1 },
    states: 176_720,
    reaches: [],
  },
  {
    title: 'the unit walk of a release that cannot read what the next one writes, and a power cut',
    world: world({
      factoryReadsAll: true,
      elevenReadsLess: true,
      limits: { deferralsBeforeRest: 1 },
    }),
    faults: { failedWrites: 1, wipes: 1, cuts: 1 },
    states: 72_062,
    reaches: [],
  },
  {
    title: 'two release directories damaged, unreadable or gone',
    world: world({ minimum: 12, limits: { deferralsBeforeRest: 1 } }),
    faults: { directories: 2 },
    states: 26_422,
    reaches: [],
  },
  {
    title: 'one release directory and one write that fails, each end a demotion',
    world: world({ limits: { deferralsBeforeRest: 1, endsBeforeDemotion: 1 } }),
    faults: { directories: 1, failedWrites: 1 },
    states: 486_664,
    reaches: [],
  },
  {
    title: 'three releases and no fault, each end a demotion',
    world: world({ three: true, limits: { deferralsBeforeRest: 1, endsBeforeDemotion: 1 } }),
    faults: {},
    states: 740_487,
    reaches: [],
  },
  {
    title: 'three releases and one write that fails, each end a demotion and a bad mark',
    world: world({
      three: true,
      limits: { deferralsBeforeRest: 1, endsBeforeDemotion: 1, demotionsBeforeBad: 1 },
    }),
    faults: { failedWrites: 1 },
    states: 558_417,
    reaches: [],
  },
  {
    title: 'a key set that puts release 11 below the floor, and one release directory',
    world: world({ keysetFloor: 12, unreadableForGood: true, limits: EACH_END }),
    faults: { keysets: 1, directories: 1 },
    states: 263_880,
    reaches: [...REPAIR, 'withdrawn_dropped', 'current_below_keyset_floor'],
  },
  {
    title: 'a key set that puts both releases below the floor, and one release directory',
    world: world({ keysetFloor: 13, unreadableForGood: true, limits: EACH_END }),
    faults: { keysets: 1, directories: 1 },
    states: 288_370,
    reaches: [...REPAIR, 'withdrawn_dropped', 'current_below_keyset_floor'],
  },
  {
    title: 'the same for release 11, on a card that takes no new copy: a visit',
    world: world({
      keysetFloor: 12,
      unreadableForGood: true,
      cardRefuses: true,
      limits: EACH_END,
    }),
    faults: { keysets: 1, directories: 1 },
    states: 263_880,
    reaches: [],
    broken: ['way_back'],
    deadEnds: BY_A_KEY_SET,
  },
  {
    title: 'the same for both releases, on a card that takes no new copy: a visit',
    world: world({
      keysetFloor: 13,
      unreadableForGood: true,
      cardRefuses: true,
      limits: EACH_END,
    }),
    faults: { keysets: 1, directories: 1 },
    states: 288_370,
    reaches: [],
    broken: ['way_back'],
    deadEnds: [
      ...BY_A_KEY_SET,
      // The last was there before; the other two are new with CMS-313.
      `${IN_REPAIR} current 11, demoted none, confirmed 11+12, bad none, whole on the disk none`,
      `${IN_REPAIR} current 11, demoted none, confirmed 11+12, bad none, whole on the disk 12`,
      `${IN_REPAIR} current 11, demoted 12, confirmed 11+12, bad none, whole on the disk 12`,
    ],
  },
  {
    title: 'a key set that puts both releases below the floor, and one storage fault',
    world: world({ keysetFloor: 13, limits: EACH_END }),
    faults: { keysets: 1, storage: 1 },
    states: 201_546,
    reaches: [],
  },
  {
    title: 'a key set that puts release 11 below the floor, and the keys revoked',
    world: world({ keysetFloor: 12, limits: EACH_END }),
    faults: { keysets: 1, revocations: 1 },
    states: 139_498,
    reaches: [],
  },
  {
    title: 'three releases, 12 raises the floor to itself and no fault, each end a demotion',
    world: world({ three: true, minimum: 12, limits: EACH_END }),
    faults: {},
    states: 150_945,
    reaches: ['withdrawn_dropped'],
  },
  {
    title: 'a factory release that reads every level, a minimum of 12 and one release directory',
    world: world({ factoryReadsAll: true, minimum: 12, limits: EACH_END }),
    faults: { directories: 1, storage: 1 },
    states: 498_210,
    reaches: [],
  },
  {
    title: 'a factory release that reads every level',
    world: world({ factoryReadsAll: true, limits: { deferralsBeforeRest: 1 } }),
    faults: { failedWrites: 1, cuts: 1, wipes: 1 },
    states: 511_272,
    reaches: [],
  },
];

const CASES = DEEP ? [...UNIT_CASES, ...DEEP_CASES] : UNIT_CASES;

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

/** A value of the walk with every hash as long as the files want it. */
const withWholeHashes = <T>(value: T): T =>
  // The same value but for the longer strings.
  JSON.parse(
    JSON.stringify(value).replace(
      /("manifestHash":")([0-9a-f]+)"/g,
      (_, name: string, hash: string) => `${name}${hash.padEnd(64, '0')}"`,
    ),
  ) as T;

/** The model's order of the repair list against the real one, for every list the walk met. */
async function expectRealRepairOrder(repairs: Walk['repairs']): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'decision-search-'));
  dirs.push(dir);
  for (const met of repairs.values()) {
    const { selection, marks } = withWholeHashes(met);
    await rm(join(dir, SELECTION_FILE), { force: true });
    await rm(join(dir, MARKS_FILE), { force: true });
    if (selection !== null) await writeSelection(dir, selection);
    if (marks !== null) await writeMarks(dir, marks);
    expect(repairOrder(selection, marks)).toEqual(await repairCandidates(dir));
  }
}

/** The decisions of selection.ts with one text of its source, which must be there once, changed. */
async function decisionsWith(text: string, instead: string): Promise<Planted> {
  const source = await readFile(new URL('./selection.ts', import.meta.url), 'utf8');
  const [before, after, ...more] = source.split(text);
  if (before === undefined || after === undefined || more.length > 0) {
    throw new Error(`selection.ts does not hold this text once: ${text}`);
  }
  const { outputText } = ts.transpileModule(`${before}${instead}${after}`, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext },
  });
  const url = `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`;
  // selection.ts imports nothing, so its text alone is the whole module.
  const changed = (await import(/* @vite-ignore */ url)) as Required<Pick<Planted, 'decide'>>;
  return { decide: changed.decide };
}

interface PlantedCase {
  readonly route: string;
  readonly world: SearchWorld;
  readonly faults: Partial<Faults>;
  readonly planted: () => Planted | Promise<Planted>;
  readonly broken: readonly PromiseName[];
  readonly deadEnds: readonly string[];
}

const PLANTED: readonly PlantedCase[] = [
  {
    // A write failed at the start of the trial that raises the level. The launcher goes back to the
    // marks it held, on level 1; release 11 then ends too often and is demoted and marked bad, where
    // the level on the disk would have held the demotion.
    // The old behaviour is planted in the walk's model of the launcher, not in launcher.ts, so this
    // shows what the walk would find, not that the launcher is right. What holds launcher.ts: `a
    // trial not written (...) still raises the state level` in launcher.test.ts, and the runs of
    // `route A` in decision-search.launcher.test.ts.
    route: 'route A: the launcher puts the marks back when the trial was not written',
    world: world({ minimum: 12, limits: { deferralsBeforeRest: 1 } }),
    faults: { failedWrites: 1 },
    planted: () => ({ marksPutBack: true }),
    broken: ['level_readable', 'way_back'],
    deadEnds: [
      `${IN_REPAIR} current none, demoted none, confirmed 11, bad 11, whole on the disk 12`,
    ],
  },
  {
    // All four files were lost and the power went between the two writes of the start that follows:
    // marks with no confirmed release, so no installed release was looked at.
    route: 'route B: marks that name no confirmed release start none',
    world: world({ minimum: 12, limits: { deferralsBeforeRest: 1 } }),
    faults: { cuts: 1, wipes: 1 },
    planted: () => decisionsWith('confirmed.length === 0 &&', 'false &&'),
    broken: ['way_back'],
    deadEnds: [
      `${IN_REPAIR} current none, demoted none, confirmed none, bad none, whole on the disk 11+12`,
      `${IN_REPAIR} current none, demoted none, confirmed none, bad none, whole on the disk 12`,
    ],
  },
  {
    // The selection on the disk is older than the marks: the current release is bad, and the release
    // that runs in its place is the one whose failed trial still waits for a verdict. Its own
    // healthy verdict marked it bad, and then every release was.
    route: 'route C: a release marks itself bad by its own healthy verdict',
    world: world({ limits: { deferralsBeforeRest: 1, endsBeforeDemotion: 1 } }),
    faults: { cuts: 1 },
    planted: () =>
      decisionsWith("verdict.result === 'confirmed' && !own", "verdict.result === 'confirmed'"),
    broken: ['way_back'],
    deadEnds: [
      `${IN_REPAIR} current 12, demoted none, confirmed 11+12, bad 11+12, whole on the disk 11+12`,
      `${IN_REPAIR} current 11, demoted none, confirmed 11+12, bad 11+12, whole on the disk 11+12`,
      `${IN_REPAIR} current none, demoted none, confirmed 11+12, bad 11+12, whole on the disk 11+12`,
    ],
  },
  {
    // The power went between the marks that call the current release bad and the selection without
    // it, and then the release that ran in its place was damaged: below the floor, and not current.
    // Only a key set puts it there now, after it took the place.
    route: 'route D: a bad release stays named as the current one',
    world: world({ keysetFloor: 12, limits: { ...EACH_END, demotionsBeforeBad: 1 } }),
    faults: { cuts: 1, directories: 1, keysets: 1 },
    planted: () =>
      decisionsWith('draft.sel.current !== null && isBad(draft.marks, draft.sel.current)', 'false'),
    broken: ['way_back'],
    deadEnds: [
      `11, level 2, current 12, demoted none, confirmed 11+12, bad 12, whole on the disk 12`,
      ...['none', '11', '12', '11+12'].map(
        (whole) =>
          `${IN_REPAIR} current 12, demoted none, confirmed 11+12, bad 12, whole on the disk ${whole}`,
      ),
    ],
  },
];

/** The guard that lets a release at the floor or above stay behind the current one (CMS-313). */
const AT_THE_FLOOR = 'previous === null || previous.sequence >= floor';

interface WithdrawnCase {
  readonly title: string;
  readonly world: SearchWorld;
  readonly faults: Partial<Faults>;
  readonly planted: () => Promise<Planted>;
  /** The shortest run of steps to a release below the floor. */
  readonly last: string;
}
const ALL_KEPT = (): Promise<Planted> => decisionsWith(AT_THE_FLOOR, 'true');
const WITHDRAWN: readonly WithdrawnCase[] = [
  {
    title: 'release 12 raised the floor, and 11 is kept behind it, as before CMS-313',
    world: world({ minimum: 12, limits: EACH_END }),
    faults: { wipes: 1 },
    planted: ALL_KEPT,
    last: 'verdict confirmed > exited',
  },
  {
    title: 'a key set raised the floor, and 11 is kept behind 12, as before CMS-313',
    world: world({ keysetFloor: 12, limits: EACH_END }),
    faults: { keysets: 1 },
    planted: ALL_KEPT,
    last: 'raise the floor > exited',
  },
  {
    title: "a key set raised the floor, and only the marks' floor counts",
    world: world({ keysetFloor: 12, limits: EACH_END }),
    faults: { keysets: 1 },
    planted: () =>
      decisionsWith('Math.max(this.marks.floor, this.input.keysetFloor ?? 0)', 'this.marks.floor'),
    last: 'raise the floor > exited',
  },
  {
    title: "release 12 raised the floor, and only the key set's floor counts",
    world: world({ minimum: 12, limits: EACH_END }),
    faults: {},
    planted: () =>
      decisionsWith(
        'Math.max(this.marks.floor, this.input.keysetFloor ?? 0)',
        'this.input.keysetFloor ?? 0',
      ),
    last: 'verdict confirmed > exited',
  },
];

/** As many ends in a row as a device counts (LIMITS): three. */
const THREE_ENDS = { endsBeforeDemotion: LIMITS.endsBeforeDemotion };
const TWO_GOOD = world({ limits: THREE_ENDS });
const LOWER_NEVER_WORKS = world({ three: true, twelveNeverWorks: true, limits: THREE_ENDS });
/** Release 12 shows nothing of use, but its supervisor runs long enough to ask for another one. */
const LOWER_CAN_ASK = world({ three: true, limits: THREE_ENDS });

/** Release 12, downloaded and never tried, does not work. */
const NEWEST_NEVER_WORKS = world({ twelveNeverWorks: true, limits: THREE_ENDS });

/** The card takes no new copy in the place of one that cannot be read. */
const REFUSES = { cardRefuses: true };

/** Release 12 raises the floor to itself, so 11 is below it. */
const FLOOR_RISES = world({ minimum: 12, limits: THREE_ENDS });

/** Release 11 and then 12 are confirmed. */
const ON_THE_NEWEST =
  'start > fetch 11 > request 11 > verdict confirmed > point 12 > fetch 12 > request 12 > verdict confirmed';
/** Release 11 runs, 12 is downloaded and not tried yet, and all four files are lost. */
const FILES_LOST =
  'start > fetch 11 > request 11 > verdict confirmed > point 12 > fetch 12 > stop > lose both > start';
/** Release 13 runs, the channel goes back to 12, which is downloaded, and all four files are lost. */
const FILES_LOST_AFTER_13 =
  'start > fetch 11 > request 11 > verdict confirmed > point 13 > fetch 13 > request 13 > verdict confirmed > point 12 > fetch 12 > stop > lose both > start';
/** The newest release hung three times, and the one behind it runs. */
const HELD_BY_12 = `${FILES_LOST_AFTER_13} > hung > hung > hung`;
const ON_12 =
  '12, level 2, current 12, demoted 13, confirmed none, bad none, whole on the disk 11+12+13';

/** Release 12 never works and ended three times, and the good 11 runs in its place. */
const ON_11 = `${FILES_LOST} > exited > exited > exited`;
const HELD_BY_THE_NEWEST =
  '12, level 2, current 12, demoted none, confirmed none, bad none, whole on the disk 12';

/** Release 11 never works, 12 is good, and both are on the disk when the files are lost. */
const LOWEST_NEVER_WORKS = world({
  elevenNeverWorks: true,
  unreadableForGood: true,
  limits: { deferralsBeforeRest: 1, endsBeforeDemotion: 1 },
});
const filesLostWithBoth = (model: DeviceModel): DeviceState =>
  model.afterLostFiles(
    Object.fromEntries(model.world.releases.map(({ id }) => [id, 'whole' as const])),
    model.world.releases[0]!.id,
    { ...NO_FAULTS, directories: 1 },
  );
/** Release 12 ended once, and 11 runs in its place. */
const ON_THE_LOWEST = 'start > exited';

/** Runs of steps by name, and where each one ends. */
const BEHIND: ReadonlyArray<
  readonly [title: string, of: SearchWorld, steps: string, ends: string]
> = [
  [
    'two good ones: the newest hangs three times, and the other takes over',
    TWO_GOOD,
    `${FILES_LOST} > hung > hung > hung`,
    '11, level 2, current 11, demoted 12, confirmed none, bad none, whole on the disk 11+12',
  ],
  [
    'and the newest comes back as a trial',
    TWO_GOOD,
    `${FILES_LOST} > hung > hung > hung > request 12 > verdict confirmed`,
    '12, level 2, current 12, demoted none, confirmed 12, bad none, whole on the disk 11+12',
  ],
  [
    'RES-182: the lost marks held a floor of 12, and 11 below it is gone since 12 was confirmed',
    FLOOR_RISES,
    `${ON_THE_NEWEST} > stop > lose both > start > hung > hung > hung`,
    '12, level 2, current 12, demoted none, confirmed none, bad none, whole on the disk 12',
  ],
  [
    'RES-182: but not where the power went before its directory was moved: then 11 takes over',
    FLOOR_RISES,
    `${ON_THE_NEWEST}, cut selection renamed > lose both > start > hung > hung > hung`,
    '11, level 2, current 11, demoted 12, confirmed none, bad none, whole on the disk 11+12',
  ],
  [
    'with its files intact a device does not go below the floor either: 12 goes on being started',
    FLOOR_RISES,
    `${ON_THE_NEWEST} > hung > hung > hung`,
    '12, level 2, current 12, demoted none, confirmed 11+12, bad none, whole on the disk 12',
  ],
  ['RES-182: a good one hangs three times, and 12 runs', LOWER_NEVER_WORKS, HELD_BY_12, ON_12],
  [
    'RES-182: 12 keeps ending, and keeps being started',
    LOWER_NEVER_WORKS,
    `${HELD_BY_12} > exited > exited > exited > exited`,
    ON_12,
  ],
  [
    'RES-182: a restart does not help',
    LOWER_NEVER_WORKS,
    `${HELD_BY_12} > stop > start > exited > exited > exited`,
    ON_12,
  ],
  [
    'RES-182: the channel moved does not help, as 12 never asks',
    LOWER_NEVER_WORKS,
    `${HELD_BY_12} > point 13 > exited > exited > exited > stop > start`,
    ON_12,
  ],
  [
    'RES-182: a revoked key would not help if it came: repair mode fetches 12 again first',
    LOWER_NEVER_WORKS,
    `${HELD_BY_12} > point 13 > revoke the key > stop > start > fetch 12 > request 12`,
    '12, level 2, current 12, demoted 13, confirmed none, bad none, whole on the disk 12',
  ],
  [
    'RES-182: a good one is damaged, and 12 runs in its place where repair mode would fetch it again',
    LOWER_NEVER_WORKS,
    `${FILES_LOST_AFTER_13} > damage 13 > hung > exited > exited > exited > stop > start`,
    '12, level 2, current 13, demoted none, confirmed none, bad none, whole on the disk 11+12',
  ],
  [
    'RES-182: a good one is gone, and 12 runs in its place in the same way',
    LOWER_NEVER_WORKS,
    `${FILES_LOST_AFTER_13} > remove 13 > hung > exited > exited > exited > stop > start`,
    '12, level 2, current 13, demoted none, confirmed none, bad none, whole on the disk 11+12',
  ],
  [
    'the other cannot be read any more: repair mode replaces its copy, and it runs again',
    { ...TWO_GOOD, unreadableForGood: true },
    `${FILES_LOST} > hung > hung > hung > block 11 > exited > fetch 11 > request 11`,
    '11, level 2, current 11, demoted 12, confirmed none, bad none, whole on the disk 11+12',
  ],
  [
    'the same where the newest never works: the good one comes back, and not the newest',
    { ...NEWEST_NEVER_WORKS, unreadableForGood: true },
    `${ON_11} > block 11 > exited > fetch 11 > request 11`,
    '11, level 2, current 11, demoted 12, confirmed none, bad none, whole on the disk 11+12',
  ],
  [
    'the other cannot be read any more and the card takes no new copy: repair mode goes on to the newest',
    { ...TWO_GOOD, ...REFUSES, unreadableForGood: true },
    `${FILES_LOST} > hung > hung > hung > block 11 > exited > request 12`,
    '12, level 2, current 12, demoted none, confirmed none, bad none, whole on the disk 12',
  ],
  [
    'and when the newest hangs again, it is held: it gives way to nothing but the holding page',
    { ...TWO_GOOD, ...REFUSES, unreadableForGood: true },
    `${FILES_LOST} > hung > hung > hung > block 11 > exited > request 12 > hung > hung > hung > hung`,
    '12, level 2, current 12, demoted none, confirmed none, bad none, whole on the disk 12',
  ],
  [
    'RES-182: 11 cannot be read for a while, the card takes no new copy, and 12, which never works, runs in its place',
    { ...NEWEST_NEVER_WORKS, ...REFUSES },
    `${ON_11} > block 11 > exited > request 12 > exited > exited > exited > exited`,
    HELD_BY_THE_NEWEST,
  ],
  [
    'RES-182: and once 11 can be read, it takes the screen back at the next end of 12',
    { ...NEWEST_NEVER_WORKS, ...REFUSES },
    `${ON_11} > block 11 > exited > request 12 > exited > exited > exited > exited > readable again > exited`,
    '11, level 2, current 11, demoted none, confirmed none, bad 12, whole on the disk 11',
  ],
  [
    'RES-182: but not where 11 was damaged and fetched again just before: nothing names it any more',
    { ...NEWEST_NEVER_WORKS, ...REFUSES },
    `${ON_11} > damage 11 > exited > fetch 11 > block 11 > request 12 > readable again > exited > exited > exited > exited > stop > start`,
    '12, level 2, current 12, demoted none, confirmed none, bad none, whole on the disk 11+12',
  ],
  [
    'RES-182: out, where 12 runs long enough to ask and the channel names another release',
    LOWER_CAN_ASK,
    `${HELD_BY_12} > point 13 > request 13 > verdict confirmed`,
    '13, level 2, current 13, demoted none, confirmed 13, bad none, whole on the disk 11+12+13',
  ],
  [
    'RES-182: out, for as long as 13 does not hang, when the files are lost once more',
    LOWER_NEVER_WORKS,
    `${HELD_BY_12} > stop > lose both > start`,
    '13, level 2, current 13, demoted none, confirmed none, bad none, whole on the disk 11+12+13',
  ],
];

interface UnreadableCase {
  readonly title: string;
  readonly minimum: 11 | 12;
  /** With a card that takes the new copy, and with one that refuses it. */
  readonly states: number;
  readonly refusedStates: number;
  /** How many dead ends there are where the copy is kept: before CMS-319, or on such a card. */
  readonly deadEndsKept: number;
}
/** Files lost once, and one release directory damaged, gone, or not readable ever again. */
const UNREADABLE: readonly UnreadableCase[] = [
  {
    title: 'release 11 below the floor of 12',
    minimum: 12,
    states: 33_226,
    refusedStates: 33_746,
    deadEndsKept: 14,
  },
  ...(DEEP
    ? [
        {
          title: 'the floor as it was',
          minimum: 11 as const,
          states: 276_240,
          refusedStates: 276_760,
          deadEndsKept: 17,
        },
      ]
    : []),
];
const unreadableWorld = (minimum: 11 | 12, more: { readonly cardRefuses?: boolean } = {}) =>
  world({
    minimum,
    unreadableForGood: true,
    limits: { deferralsBeforeRest: 1, endsBeforeDemotion: 1 },
    ...more,
  });

/**
 * Release 12 never works, the files are lost once, and one release directory is damaged, gone or not
 * readable. Where the read may pass, and where it never does.
 */
const NEVER_WORKS_AND_A_DIRECTORY = [
  { title: 'the read may pass', options: {}, states: 11_892, deadEnds: 5, deadEndsKept: 5 },
  {
    title: 'the read never passes',
    options: { unreadableForGood: true },
    states: 11_892,
    deadEnds: 5,
    deadEndsKept: 13,
  },
  {
    title: 'the read never passes, and the card takes no new copy',
    options: { unreadableForGood: true, cardRefuses: true },
    states: 12_052,
    deadEnds: 13,
    deadEndsKept: 13,
  },
  {
    title: 'the read never passes, or the copy is one that repair mode never replaces',
    options: { unreadableForGood: true, keptCopies: true },
    states: 14_690,
    deadEnds: 13,
    deadEndsKept: 13,
  },
].map(({ options, ...one }) => ({
  ...one,
  world: world({
    twelveNeverWorks: true,
    limits: { deferralsBeforeRest: 1, endsBeforeDemotion: 1 },
    ...options,
  }),
}));

/**
 * Three releases, 12 never works, and one release directory is damaged, gone or not readable, before
 * the files are lost or after. Lost files leave only the directories and the pointer, so the walk
 * starts there, from each set of releases on the disk and each pointer. From a device as flashed it
 * would take far more states. One demotion marks a release bad, to keep the walk short enough for the
 * job that runs it before an image is built (.github/workflows/player-image.yml).
 */
const THREE_AFTER_LOST_FILES = (DEEP ? [false, true] : []).map((unreadableForGood) => ({
  title: unreadableForGood ? 'the read never passes' : 'the read may pass',
  world: world({
    three: true,
    twelveRaises: true,
    twelveNeverWorks: true,
    unreadableForGood,
    limits: { deferralsBeforeRest: 1, endsBeforeDemotion: 1, demotionsBeforeBad: 1 },
  }),
  states: 1_384_044,
  deadEnds: 42,
}));

/** A device that has just lost its files, in every way `THREE_AFTER_LOST_FILES` starts from. */
function everyLossOfFiles(model: DeviceModel): ReadonlyMap<string, DeviceState> {
  const { releases } = model.world;
  const starts = new Map<string, DeviceState>();
  for (let set = 0; set < 2 ** releases.length; set += 1) {
    const on = releases.filter((_, at) => (set & (1 << at)) !== 0);
    const faults = on.flatMap((one) => [
      { one, as: 'damaged' as const },
      { one, as: 'unreadable' as const },
    ]);
    for (const fault of [null, ...faults]) {
      const directories = Object.fromEntries(
        on.map((release) => [release.id, release === fault?.one ? fault.as : ('whole' as const)]),
      );
      const left = { ...NO_FAULTS, directories: fault === null ? 1 : 0 };
      for (const pointer of releases) {
        const names = on.map(({ key }) => key.sequence).join('+') || 'none';
        const what = fault === null ? '' : `, ${fault.one.key.sequence} ${fault.as}`;
        starts.set(
          `files lost, ${names} on the disk${what}, the pointer at ${pointer.key.sequence}`,
          model.afterLostFiles(directories, pointer.id, left),
        );
      }
    }
  }
  return starts;
}

/** The state one run of steps leads to. A step that is not there throws. */
function follow(
  model: DeviceModel,
  steps: string,
  from = model.first({ ...NO_FAULTS, cuts: 1, wipes: 2, directories: 2, revocations: 1 }),
): DeviceState {
  let state = from;
  for (const name of steps.split(' > ')) {
    // The steps of a way back have one that the others have not: a directory that reads again.
    const step = [...model.steps(state, false), ...model.steps(state, true)].find(
      (one) => one.name === name,
    );
    if (step === undefined) throw new Error(`no step "${name}" in: ${steps}`);
    state = step.to;
  }
  return state;
}

/** Where one run of steps ends, in the words of a dead end. */
function endOf(of: SearchWorld, steps: string): string {
  const model = new DeviceModel(of);
  return describeState(model, follow(model, steps));
}

/** What repair mode may do next, cut writes apart. `fault`: only where the host fails the one before. */
const repairSteps = (model: DeviceModel, state: DeviceState): string[] =>
  model
    .steps(state, false)
    .filter(({ name }) => /^(fetch|request) \d+$/.test(name))
    .map(({ kind, name }) => `${kind}: ${name}`);

const inOrder = (names: Iterable<string>): string[] => [...names].sort();

/** Far above every walk's count: one that comes near it has changed out of all proportion. */
const CAP = 1_500_000;
/** About five times what the longest walk of each set took on a laptop busy with other work. */
const TIMEOUT_MS = DEEP ? 450_000 : 100_000;

describe('every state the updater can come to', () => {
  it.each(
    CASES.map((one) => [`${one.title} (${one.states.toLocaleString('en')} states)`, one] as const),
  )(
    '%s',
    { timeout: TIMEOUT_MS },
    async (_title, { world: of, faults, states, reaches, broken = [], deadEnds = [] }) => {
      const found = walk(of, { faults: { ...NO_FAULTS, ...faults }, cap: CAP });
      // The message: for each promise that broke, how often, and the shortest run of steps to it.
      const examples = JSON.stringify(Object.fromEntries(found.broken), null, 2);
      expect(inOrder(found.broken.keys()), examples).toEqual(inOrder(broken));
      const paths = JSON.stringify(Object.fromEntries(found.deadEnds), null, 2);
      expect(inOrder(found.deadEnds.keys()), paths).toEqual(inOrder(deadEnds));
      expect(inOrder(found.reached)).toEqual(expect.arrayContaining(inOrder(reaches)));
      await expectRealRepairOrder(found.repairs);
      expect(found.states).toBe(states);
    },
  );

  // The search is worth what it finds. Each of these takes one fix of CMS-301 out of the code and
  // walks the shortest way into the dead end it closed.
  it.each(PLANTED)(
    'without its fix, the walk reports the dead end of $route',
    { timeout: TIMEOUT_MS },
    async ({ world: of, faults, planted, broken, deadEnds }) => {
      const options = { faults: { ...NO_FAULTS, ...faults }, cap: CAP };
      expect(inOrder(walk(of, options).broken.keys())).toEqual([]);
      const found = walk(of, { ...options, planted: await planted() });
      expect(inOrder(found.broken.keys())).toEqual(inOrder(broken));
      expect(inOrder(found.deadEnds.keys())).toEqual(inOrder(deadEnds));
    },
  );

  // CMS-313: the rule is asked in every walk of this file. Here it is taken out, or one of the two
  // floors is not looked at, and the walk says which step starts a withdrawn release.
  it.each(WITHDRAWN)(
    'the walk reports a release started below the floor: $title',
    { timeout: TIMEOUT_MS },
    async ({ world: of, faults, planted, last }) => {
      const options = { faults: { ...NO_FAULTS, ...faults }, cap: CAP };
      expect(inOrder(walk(of, options).broken.keys())).toEqual([]);
      const found = walk(of, { ...options, planted: await planted() });
      const broke = found.broken.get('withdrawn_never_started');
      expect(broke?.example.join(' > ')).toMatch(new RegExp(`${last}$`));
    },
  );

  // CMS-319: a directory that never reads again no longer needs a visit, as long as the file host
  // serves the release and the card takes it. Kept, as before, it leaves every dead end counted here.
  it.each(UNREADABLE)(
    'a directory that stays unreadable: repair mode replaces the copy, and there is a way back from every state; $title ($states states)',
    { timeout: TIMEOUT_MS },
    async ({ minimum, states, deadEndsKept }) => {
      const options = { faults: { ...NO_FAULTS, wipes: 1, directories: 1 }, cap: CAP };
      const found = walk(unreadableWorld(minimum), options);
      const examples = JSON.stringify(Object.fromEntries(found.broken), null, 2);
      expect(inOrder(found.broken.keys()), examples).toEqual([]);
      await expectRealRepairOrder(found.repairs);
      expect(found.states).toBe(states);
      const kept = walk(unreadableWorld(minimum), {
        ...options,
        planted: { unreadableKept: true },
      });
      expect(inOrder(kept.broken.keys())).toEqual(['way_back']);
      expect(kept.deadEnds.size).toBe(deadEndsKept);
    },
  );

  // Where the card takes no new copy no start can close the dead ends: most have no good release left
  // on the disk. What is asked here is what repair mode does where there is one.
  it.each(UNREADABLE)(
    'a directory that stays unreadable on a card that takes no new copy: repair mode goes on to the demoted release; $title ($refusedStates states)',
    { timeout: TIMEOUT_MS },
    async ({ minimum, refusedStates, deadEndsKept }) => {
      const of = unreadableWorld(minimum, { cardRefuses: true });
      const options = { faults: { ...NO_FAULTS, wipes: 1, directories: 1 }, cap: CAP };
      const found = walk(of, options);
      expect(inOrder(found.broken.keys())).toEqual(['way_back']);
      await expectRealRepairOrder(found.repairs);
      const ends = inOrder(found.deadEnds.keys());
      expect(ends).toHaveLength(deadEndsKept);
      // Release 12 failed its trial while 11 could not be read; or 11 was fetched again after the
      // lost files and not tried yet, so nothing names it. No release runs that could ask for it.
      expect(ends.filter((name) => !name.endsWith('whole on the disk none'))).toEqual([
        `12, level 2, current 12, demoted none, confirmed none, bad none, whole on the disk 11`,
        `${IN_REPAIR} current 11, demoted none, confirmed 11, bad none, whole on the disk 12`,
        `${IN_REPAIR} current 12, demoted none, confirmed none, bad none, whole on the disk 11`,
      ]);
      expect(found.states).toBe(refusedStates);
      // Without the demoted release on the list two more, and the same others.
      const without = walk(of, { ...options, planted: { demotedRepaired: 'never' } });
      expect(inOrder(without.deadEnds.keys())).toEqual(
        inOrder([
          ...ends,
          `11, level 2, current 11, demoted 12, confirmed none, bad none, whole on the disk 12`,
          `${IN_REPAIR} current 11, demoted 12, confirmed none, bad none, whole on the disk 12`,
        ]),
      );
    },
  );

  // Repair mode that goes on to the demoted release after any failure takes the last way back: 11 is
  // damaged or gone, the host does not serve it once, and 12, which never works, becomes the current
  // release with nothing behind it. The dead end it leads to has the name of one that other faults
  // lead to as well, so only the promise on the step tells them apart. The same holds for going on to
  // it while a new copy of 11 may still take the place of one that cannot be read.
  it.each(NEVER_WORKS_AND_A_DIRECTORY)(
    'a release that never works and a directory fault: no step of repair mode takes the last way back; $title ($states states)',
    { timeout: TIMEOUT_MS },
    ({ world: of, states, deadEnds, deadEndsKept }) => {
      const options = { faults: { ...NO_FAULTS, wipes: 1, directories: 1 }, cap: CAP };
      const found = walk(of, options);
      const examples = JSON.stringify(Object.fromEntries(found.broken), null, 2);
      expect(inOrder(found.broken.keys()), examples).toEqual(['way_back']);
      expect(found.states).toBe(states);
      const ends = inOrder(found.deadEnds.keys());
      expect(ends).toHaveLength(deadEnds);
      // No dead end that was not there when such a copy was kept.
      const kept = inOrder(
        walk(of, { ...options, planted: { unreadableKept: true } }).deadEnds.keys(),
      );
      expect(kept).toHaveLength(deadEndsKept);
      expect(kept).toEqual(expect.arrayContaining(ends));
      const never = walk(of, { ...options, planted: { demotedRepaired: 'never' } });
      expect(inOrder(never.deadEnds.keys())).toEqual(ends);
      const always = walk(of, { ...options, planted: { demotedRepaired: 'always' } });
      expect(inOrder(always.deadEnds.keys())).toEqual(ends);
      expect(inOrder(always.broken.keys())).toEqual(['repair_keeps_way_back', 'way_back']);
      expect(always.broken.get('repair_keeps_way_back')?.example.at(-1)).toBe('request 12');
    },
  );

  it('going on to the demoted release while the copy of the target may still be replaced takes the last way back', () => {
    const of = world({
      twelveNeverWorks: true,
      unreadableForGood: true,
      limits: { deferralsBeforeRest: 1, endsBeforeDemotion: 1 },
    });
    const found = walk(of, {
      faults: { ...NO_FAULTS, wipes: 1, directories: 1 },
      cap: CAP,
      planted: { demotedRepaired: 'unreadable' },
    });
    expect(inOrder(found.broken.keys())).toEqual(['repair_keeps_way_back', 'way_back']);
    const broke = found.broken.get('repair_keeps_way_back');
    expect(broke?.count).toBe(104);
    expect(broke?.example.slice(-6)).toEqual([
      'lose both',
      'start',
      'exited',
      'block 11',
      // Release 11 asks for a trial of 12, and its own manifest cannot be read: repair mode.
      'request 12',
      'request 12',
    ]);
  });

  it.each(THREE_AFTER_LOST_FILES)(
    'three releases after lost files, 12 never works, and a directory fault: no step of repair mode takes the last way back; $title ($states states)',
    { timeout: TIMEOUT_MS },
    async ({ world: of, states, deadEnds }) => {
      const found = walk(of, {
        faults: { ...NO_FAULTS, directories: 1 },
        cap: 2 * CAP,
        starts: everyLossOfFiles,
      });
      const examples = JSON.stringify(Object.fromEntries(found.broken), null, 2);
      expect(inOrder(found.broken.keys()), examples).toEqual(['way_back']);
      await expectRealRepairOrder(found.repairs);
      expect(found.states).toBe(states);
      expect(found.deadEnds.size).toBe(deadEnds);
    },
  );

  // 11 took the place of 12 after lost files, and 13 was then confirmed, but the power went before the
  // selection said so: 11 is the repair target. It is gone, and 13 cannot be read. Once 12 is the
  // current release nothing names 11 any more, so 13 may not open the way to it.
  it('a confirmed release that cannot be read does not open the way to the demoted one: the target is fetched', () => {
    const of = world({
      three: true,
      twelveRaises: true,
      twelveNeverWorks: true,
      limits: THREE_ENDS,
    });
    const model = new DeviceModel(of);
    const state = follow(
      model,
      `${ON_11} > point 13 > fetch 13 > request 13 > verdict confirmed, cut marks renamed > start > remove 11 > block 13 > exited`,
    );
    expect(describeState(model, state)).toBe(
      `${IN_REPAIR} current 11, demoted 12, confirmed 13, bad none, whole on the disk 12`,
    );
    expect(repairSteps(model, state)).toEqual(['healthy: fetch 11']);
  });

  // What repair mode asks for when 11 took the place of 12 after lost files. That a good 12 which
  // only hung waits for the host too is what the rule costs (RES-182): the model cannot tell the two
  // apart, nor can a device.
  it.each([
    ['damaged', 'damage 11', ['healthy: fetch 11'], {}],
    ['gone', 'remove 11', ['healthy: fetch 11'], {}],
    ['there and cannot be read', 'block 11', ['healthy: fetch 11'], {}],
    [
      'there, cannot be read, and the card refuses a new copy',
      'block 11',
      ['healthy: request 12'],
      REFUSES,
    ],
    [
      'there in a copy that is never replaced',
      'keep 11',
      ['healthy: request 12'],
      { keptCopies: true },
    ],
  ])(
    'RES-182: release 11 is %s, and release 12 never works or only hung: what repair mode asks for',
    (_what, fault, asked, more) => {
      for (const [of, before] of [
        [NEWEST_NEVER_WORKS, ON_11],
        [TWO_GOOD, `${FILES_LOST} > hung > hung > hung`],
      ] as const) {
        const model = new DeviceModel({ ...of, ...more });
        const state = follow(model, `${before} > ${fault} > exited`);
        expect(repairSteps(model, state)).toEqual(asked);
      }
    },
  );

  // What replacing the copy costs, the other way round (RES-182): 11 is the one that never works, and
  // 12 is good and failed once. Repair mode went on to 12 when it could not read 11. Now it fetches 11
  // again, as it did before CMS-319 when 11 was damaged or gone, and 11 holds the screen for good.
  it.each([
    ['cannot be read', 'block 11', {}],
    ['is damaged', 'damage 11', {}],
    ['is damaged, before CMS-319', 'damage 11', { unreadableKept: true }],
    ['is gone', 'remove 11', {}],
    ['is gone, before CMS-319', 'remove 11', { unreadableKept: true }],
  ])(
    'RES-182: release 11 never works and %s, and 12 is good: 11 is fetched again and holds the screen',
    (_what, fault, planted) => {
      const model = new DeviceModel(LOWEST_NEVER_WORKS, { planted });
      const state = follow(model, `${ON_THE_LOWEST} > ${fault} > exited`, filesLostWithBoth(model));
      expect(repairSteps(model, state)).toEqual(['healthy: fetch 11']);
      const after = follow(model, 'fetch 11 > request 11 > exited > stop > start > exited', state);
      expect(describeState(model, after)).toBe(
        '11, level 2, current 11, demoted 12, confirmed none, bad none, whole on the disk 11+12',
      );
      expect(new WayBack(model, CAP).from(after)).toBe(false);
    },
  );

  it('RES-182: release 11 never works and cannot be read, and 12 is good: before CMS-319 12 ran', () => {
    const model = new DeviceModel(LOWEST_NEVER_WORKS, { planted: { unreadableKept: true } });
    const state = follow(model, `${ON_THE_LOWEST} > block 11 > exited`, filesLostWithBoth(model));
    expect(repairSteps(model, state)).toEqual(['healthy: request 12']);
    expect(new WayBack(model, CAP).from(state)).toBe(true);
  });

  // CMS-311: a release that no trial confirmed runs as the current one after lost files, with the next
  // installed one behind it.
  it.each(BEHIND)('the release behind an untried one. %s', (_title, of, steps, ends) => {
    expect(endOf(of, steps)).toBe(ends);
  });

  it('a walk that reaches its cap fails: it has not seen every state', () => {
    expect(() => walk(world(), { faults: NO_FAULTS, cap: 100 })).toThrow('it proved nothing');
  });
});
