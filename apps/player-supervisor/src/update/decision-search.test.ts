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
//   untried_never_current      a release no trial confirmed runs only as a trial, but for the
//                              lost-marks case of the design (section 13);
//   bad_never_started          a release on the bad list is not started;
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
// `npm run test:updater-search` walks further: two faults of one kind, three releases, a factory
// release that reads every level. It takes some minutes, so the unit tests do not.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  NO_FAULTS,
  repairOrder,
  searchRelease,
  SHORT_LIMITS,
  walk,
  type Faults,
  type NamedState,
  type PromiseName,
  type SearchWorld,
  type Walk,
} from './decision-search.test-support.ts';
import { repairCandidates } from './repair.ts';
import { MARKS_FILE, SELECTION_FILE, writeMarks, writeSelection } from './selection-files.ts';
import type { EventCode, Limits } from './selection.ts';

const DEEP = process.env['TINNOX_UPDATER_SEARCH'] === 'deep';

const BOTH_LEVELS = { reads: [1, 2], writes: 2 };
const FIRST_LEVEL = { reads: [1, 2], writes: 1 };

/** Release 11 writes state level 1 and 12 raises it to 2, which the factory release cannot read. */
const world = (
  options: {
    /** The minimum release 12 sets: 12 puts 11 below the floor once 12 is confirmed. */
    readonly minimum?: 11 | 12;
    readonly limits?: Partial<Limits>;
    /** One more release, 13, and 12 on level 1: the last one raises the level. */
    readonly three?: boolean;
    readonly factoryReadsAll?: boolean;
  } = {},
): SearchWorld => {
  const minSequence = options.minimum ?? 11;
  return {
    releases: [
      searchRelease(11, 11, FIRST_LEVEL),
      searchRelease(12, minSequence, options.three === true ? FIRST_LEVEL : BOTH_LEVELS),
      ...(options.three === true ? [searchRelease(13, 11, BOTH_LEVELS)] : []),
    ],
    fresh: searchRelease(99, 11, FIRST_LEVEL),
    factory: searchRelease(1, 1, {
      reads: options.factoryReadsAll === true ? [1, 2] : [1],
      writes: 1,
    }),
    limits: { ...SHORT_LIMITS, ...options.limits },
  };
};

interface Case {
  readonly title: string;
  readonly world: SearchWorld;
  readonly faults: Partial<Faults>;
  /** How many states the walk covers, exactly. */
  readonly states: number;
  /** What the walk must come to for its promises to mean something. */
  readonly reaches: ReadonlyArray<EventCode | NamedState>;
  /** The promises that do not hold yet, and the dead ends by name: board cards only. */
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
 * Board card CMS-296, not fixed yet: the ways to a factory release in repair mode with nothing it
 * may fetch. The fix empties these lists; until then they are held exactly, so a change that adds a
 * dead end, or closes one, shows here.
 */
const CMS_296 = {
  /**
   * Route A. A write failed at the start of the trial that raises the level. The launcher goes back
   * to the marks it held, on level 1; release 11 then ends too often and is demoted and marked bad,
   * where the level on the disk would have held the demotion.
   */
  routeA: [
    `${IN_REPAIR} current none, demoted none, confirmed 11, bad 11, whole on the disk 12`,
    `${IN_REPAIR} current none, demoted none, confirmed 11, bad 11, whole on the disk 11+12`,
    `${IN_REPAIR} current 11, demoted none, confirmed 11, bad 11, whole on the disk 11+12`,
    `${IN_REPAIR} current none, demoted 11, confirmed 11, bad 11, whole on the disk 11+12`,
  ],
  /**
   * Route B. All four files were lost and the power went between the two writes of the start that
   * follows: marks with no confirmed release, so no installed release is looked at.
   */
  routeB: [
    `${IN_REPAIR} current none, demoted none, confirmed none, bad none, whole on the disk 11+12`,
    `${IN_REPAIR} current none, demoted none, confirmed none, bad none, whole on the disk 12`,
  ],
  /**
   * Route C. The selection on the disk is older than the marks: the current release is bad, and the
   * release that runs in its place is the one whose failed trial still waits for a verdict. Its own
   * healthy verdict marks it bad, and then every release is.
   */
  routeC: [
    `${IN_REPAIR} current 12, demoted none, confirmed 11+12, bad 11+12, whole on the disk 12`,
    `${IN_REPAIR} current 11, demoted none, confirmed 11+12, bad 11+12, whole on the disk 11`,
    `${IN_REPAIR} current 11, demoted none, confirmed 11, bad 11+12, whole on the disk 11`,
  ],
} as const;

const UNIT_CASES: readonly Case[] = [
  {
    title:
      'one write that fails, one power cut and all four files lost once: the dead ends of CMS-296 and no other',
    world: world({ limits: { deferralsBeforeRest: 1 } }),
    faults: { failedWrites: 1, cuts: 1, wipes: 1 },
    states: 231_634,
    reaches: [
      ...TRIALS,
      ...REPAIR,
      'trial_cut_off',
      'trial_not_written',
      'write_retried',
      'selection_lost',
      'lost_marks_current',
    ],
    broken: ['level_readable', 'way_back'],
    deadEnds: [...CMS_296.routeA, ...CMS_296.routeB, ...CMS_296.routeC],
  },
  {
    title: 'one file torn or lost, or all of them: a way back from every state',
    world: world({ minimum: 12 }),
    faults: { storage: 1 },
    states: 88_618,
    reaches: [
      ...TRIALS,
      'older_selection_read',
      'selection_lost',
      'marks_lost',
      'lost_marks_current',
    ],
  },
  {
    title: 'one release directory damaged, unreadable or gone: a way back from every state',
    world: world({ minimum: 12 }),
    faults: { directories: 1 },
    states: 66_488,
    reaches: [...TRIALS, ...REPAIR, 'fallback', 'release_damaged', 'release_skipped'],
  },
  {
    // Board card CMS-298, not fixed yet: staging keeps a directory whose key is refused, so the same
    // release signed again never takes its place, and repair mode has nothing else to install.
    title:
      'the key of every release revoked, each signed again: the dead ends of CMS-298 and no other',
    world: world({ minimum: 12 }),
    faults: { revocations: 1 },
    states: 13_314,
    reaches: [...TRIALS, 'repair_mode', 'repair_started'],
    broken: ['way_back'],
    deadEnds: [
      `${IN_REPAIR} current 11, demoted none, confirmed 11, bad none, whole on the disk none`,
      `${IN_REPAIR} current 11, demoted none, confirmed 11, bad none, whole on the disk 12`,
      `${IN_REPAIR} current 12, demoted none, confirmed 11+12, bad none, whole on the disk none`,
      `${IN_REPAIR} current 11, demoted none, confirmed 11, bad 12, whole on the disk none`,
      `${IN_REPAIR} current 11, demoted 12, confirmed 11+12, bad none, whole on the disk none`,
      `${IN_REPAIR} current 11, demoted none, confirmed 11+12, bad 12, whole on the disk none`,
    ],
  },
];

/**
 * Further out, for `npm run test:updater-search`. What is broken here is CMS-296 again, its three
 * routes by other faults. The marks that lose a level on the disk are route A's: a launcher that
 * holds the old marks writes them twice.
 */
const DEEP_CASES: readonly Case[] = [
  {
    title: 'the unit walk of the failed write, with a minimum that puts release 11 below the floor',
    world: world({ minimum: 12 }),
    faults: { failedWrites: 1, cuts: 1, wipes: 1 },
    states: 149_388,
    reaches: [],
    broken: ['level_readable', 'way_back'],
    deadEnds: [
      `${IN_REPAIR} current none, demoted none, confirmed none, bad none, whole on the disk 11+12`,
      `${IN_REPAIR} current 11, demoted none, confirmed 11, bad 11, whole on the disk 11+12`,
      `${IN_REPAIR} current none, demoted none, confirmed 11, bad 11, whole on the disk 11+12`,
      `${IN_REPAIR} current none, demoted 11, confirmed 11, bad 11, whole on the disk 11+12`,
      `${IN_REPAIR} current none, demoted none, confirmed 11, bad 11, whole on the disk 12`,
      `${IN_REPAIR} current none, demoted none, confirmed none, bad none, whole on the disk 12`,
      `${IN_REPAIR} current 11, demoted none, confirmed 11, bad 11+12, whole on the disk 11`,
    ],
  },
  {
    title: 'two storage faults: route B with the selection lost again in the place of the cut',
    world: world({ limits: { deferralsBeforeRest: 1 } }),
    faults: { storage: 2 },
    states: 834_536,
    reaches: [],
    broken: ['way_back'],
    deadEnds: [
      `${IN_REPAIR} current none, demoted none, confirmed none, bad none, whole on the disk 11+12`,
      `${IN_REPAIR} current none, demoted none, confirmed none, bad 12, whole on the disk 11`,
      `${IN_REPAIR} current none, demoted none, confirmed none, bad none, whole on the disk 11`,
      `${IN_REPAIR} current none, demoted none, confirmed none, bad 11, whole on the disk 12`,
      `${IN_REPAIR} current none, demoted none, confirmed none, bad none, whole on the disk 12`,
      `${IN_REPAIR} current none, demoted none, confirmed 11, bad 11, whole on the disk 12`,
      `${IN_REPAIR} current none, demoted none, confirmed 12, bad 12, whole on the disk 11`,
    ],
  },
  {
    title: 'one storage fault and one write that fails',
    world: world({ limits: { deferralsBeforeRest: 1 } }),
    faults: { storage: 1, failedWrites: 1 },
    states: 745_058,
    reaches: [],
    broken: ['disk_only_grows', 'level_readable', 'way_back'],
    deadEnds: [
      `${IN_REPAIR} current none, demoted none, confirmed 11, bad 11, whole on the disk 12`,
      `${IN_REPAIR} current 11, demoted none, confirmed 11, bad 11, whole on the disk 12`,
      `${IN_REPAIR} current none, demoted 11, confirmed 11, bad 11, whole on the disk 12`,
      `${IN_REPAIR} current none, demoted none, confirmed none, bad 11, whole on the disk 12`,
      `${IN_REPAIR} current none, demoted none, confirmed none, bad none, whole on the disk 12`,
      `${IN_REPAIR} current 12, demoted none, confirmed 11+12, bad 11+12, whole on the disk none`,
      `${IN_REPAIR} current 11, demoted none, confirmed 11+12, bad 11+12, whole on the disk none`,
    ],
  },
  {
    title: 'one storage fault and one power cut',
    world: world({ limits: { deferralsBeforeRest: 1 } }),
    faults: { storage: 1, cuts: 1 },
    states: 477_366,
    reaches: [],
    broken: ['way_back'],
    deadEnds: [
      `${IN_REPAIR} current none, demoted none, confirmed none, bad none, whole on the disk 11+12`,
      `${IN_REPAIR} current none, demoted none, confirmed none, bad none, whole on the disk 12`,
      `${IN_REPAIR} current 12, demoted none, confirmed 11+12, bad 11+12, whole on the disk 12`,
      `${IN_REPAIR} current 11, demoted none, confirmed 11+12, bad 11+12, whole on the disk 11`,
    ],
  },
  {
    title: 'two release directories damaged, unreadable or gone',
    world: world({ minimum: 12, limits: { deferralsBeforeRest: 1 } }),
    faults: { directories: 2 },
    states: 208_694,
    reaches: [],
  },
  {
    title: 'one release directory and one write that fails, each end a demotion',
    world: world({ limits: { deferralsBeforeRest: 1, endsBeforeDemotion: 1 } }),
    faults: { directories: 1, failedWrites: 1 },
    states: 496_192,
    reaches: [],
    broken: ['level_readable', 'way_back'],
    deadEnds: [
      `${IN_REPAIR} current none, demoted none, confirmed 11, bad 11, whole on the disk 12`,
      `${IN_REPAIR} current none, demoted none, confirmed 11, bad 11, whole on the disk none`,
    ],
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
    states: 602_289,
    reaches: [],
    broken: ['disk_only_grows', 'level_readable', 'way_back'],
    deadEnds: [
      `${IN_REPAIR} current none, demoted none, confirmed 11, bad 11, whole on the disk 13`,
      `${IN_REPAIR} current none, demoted none, confirmed 12, bad 12, whole on the disk 13`,
      `${IN_REPAIR} current none, demoted none, confirmed 11, bad 11, whole on the disk 12`,
      `${IN_REPAIR} current none, demoted none, confirmed 11, bad 11, whole on the disk 12+13`,
      `${IN_REPAIR} current none, demoted none, confirmed 12, bad 12, whole on the disk 11`,
      `${IN_REPAIR} current none, demoted none, confirmed 12, bad 12, whole on the disk 11+13`,
      `${IN_REPAIR} current none, demoted none, confirmed 11+12, bad 11+12, whole on the disk 13`,
      `${IN_REPAIR} current none, demoted none, confirmed 11, bad 11+12, whole on the disk 13`,
      `${IN_REPAIR} current none, demoted none, confirmed 12, bad 11+12, whole on the disk 13`,
    ],
  },
  {
    title: 'a factory release that reads every level: no dead end, whatever the writes do',
    world: world({ factoryReadsAll: true, limits: { deferralsBeforeRest: 1 } }),
    faults: { failedWrites: 1, cuts: 1, wipes: 1 },
    states: 506_642,
    reaches: [],
    broken: ['disk_only_grows'],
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

  it('a walk that reaches its cap fails: it has not seen every state', () => {
    expect(() => walk(world(), { faults: NO_FAULTS, cap: 100 })).toThrow('it proved nothing');
  });
});
