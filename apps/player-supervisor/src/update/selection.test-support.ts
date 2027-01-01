// What the tests of the launcher's choice (selection.ts) share: releases and their facts as a
// check would find them, `run`, which drives decide as the launcher does, the notes and events a
// child leaves, and the fast-check generators of selection.property.test.ts.
//
// Choosing a generator: a run is a world (what each of six installed releases is, as the launcher
// would check it) and a list of steps. A step is a choice, not an event: the event is made from it
// and the child that is running (eventOf), so a step drawn for one child is still an event of the
// right child after an earlier step changed which one runs. The weights are those of the seeded
// runs this replaced: a step's fault one time in 25, an end 40 times in 100.
import { createHash } from 'node:crypto';
import fc from 'fast-check';
import { expect } from 'vitest';
import { readMarksBody, readSelectionBody } from './selection-files.ts';
import {
  decide,
  EMPTY_SELECTION,
  FACTORY,
  LIMITS,
  releaseId,
  type Baseline,
  type Child,
  type DecideInput,
  type Decision,
  type Ending,
  type LauncherEvent,
  type ManifestFacts,
  type NoteRead,
  type ReleaseFacts,
  type ReleaseId,
  type ReleaseKey,
  type Selection,
  type TrialRequest,
  type Verdict,
} from './selection.ts';

const hashOf = (salt: string): string => createHash('sha256').update(salt).digest('hex');
export const key = (sequence: number, salt = `r${sequence}`): ReleaseKey => ({
  sequence,
  manifestHash: hashOf(salt),
});

export interface FactsOptions {
  readonly reads?: readonly number[];
  readonly writes?: number;
  readonly minSequence?: number;
}
export const manifestOf = (release: ReleaseKey, options: FactsOptions = {}): ManifestFacts => ({
  sequence: release.sequence,
  manifestHash: release.manifestHash,
  minSequence: options.minSequence ?? release.sequence,
  state: { reads: options.reads ?? [1], writes: options.writes ?? 1 },
});
export const ok = (release: ReleaseKey, options: FactsOptions = {}): ReleaseFacts => ({
  check: 'ok',
  manifest: manifestOf(release, options),
});
const FACTORY_KEY = key(1, 'factory');
export const factoryOk = (options: FactsOptions = {}): ReleaseFacts => ok(FACTORY_KEY, options);

export const BASELINE: Baseline = {
  registration: { stored: true, id: 'display-1' },
  publication: { stored: true },
  alive: 'playing',
  unreadable: [],
};

export const R10 = key(10);
export const R11 = key(11);
export const R12 = key(12);
export const R13 = key(13);
export const R14 = key(14);

/** The release directories and the factory release as a check would find them. */
export type World = Map<ReleaseId, ReleaseFacts>;
export const world = (...entries: Array<[ReleaseKey | null, ReleaseFacts]>): World =>
  new Map([
    [FACTORY, factoryOk()],
    ...entries.map(([k, f]): [ReleaseId, ReleaseFacts] => [releaseId(k), f]),
  ]);

export const selection = (fields: Partial<Selection> = {}): Selection => ({
  ...EMPTY_SELECTION,
  current: R12,
  previous: R11,
  level: 1,
  ...fields,
});

export interface Run {
  readonly decision: Decision;
  readonly checked: ReleaseId[];
}

/** The launcher's own readers take back what it would write: nothing decided is ever refused. */
function expectReadsBack(decision: Decision): void {
  const written = (value: unknown): unknown => JSON.parse(JSON.stringify(value));
  expect(readSelectionBody(written(decision.selection))).toEqual(decision.selection);
  expect(readMarksBody(written(decision.marks))).toEqual(decision.marks);
}

/**
 * Runs `decide` as the launcher does: checks what it asks for, until it decides. Every decision
 * of every test must read back from its files.
 */
export function run(
  facts: World,
  input: Omit<DecideInput, 'facts' | 'installed'> & { installed?: readonly string[] },
): Run {
  const known = new Map<ReleaseId, ReleaseFacts>();
  const checked: ReleaseId[] = [];
  const installed = input.installed ?? [...facts.keys()].filter((id) => id !== FACTORY);
  for (let round = 0; round < 50; round += 1) {
    const step = decide({ ...input, installed, facts: known });
    if (step.kind === 'decided') {
      expectReadsBack(step.decision);
      return { decision: step.decision, checked };
    }
    expect(known.has(step.release)).toBe(false);
    checked.push(step.release);
    known.set(step.release, facts.get(step.release) ?? { check: 'absent' });
  }
  throw new Error('decide did not settle');
}

export const started = (
  decision: Decision,
): { release: ReleaseId; repair: boolean; judge: string } => {
  if (decision.action.kind !== 'start') throw new Error(`not a start: ${decision.action.kind}`);
  const { plan } = decision.action;
  return { release: plan.release, repair: plan.repair, judge: plan.judge.kind };
};
export const codes = (decision: Decision): string[] => decision.events.map((e) => e.code);

export const NO_NOTE: NoteRead<never> = { kind: 'none' };
export const requestOf = (release: ReleaseKey, baseline = BASELINE): NoteRead<TrialRequest> => ({
  kind: 'note',
  note: { release, baseline },
});
export const verdictOf = (
  release: ReleaseKey | typeof FACTORY,
  result: Verdict['result'],
  reason: string | null = result === 'failed' ? 'unpaired' : null,
): NoteRead<Verdict> => ({ kind: 'note', note: { release, result, reason } });
export const exited: Ending = { kind: 'exited', code: 1 };
/** The ends that are not the release's own doing. */
export const DEVICE_ENDS: readonly Ending[] = [
  { kind: 'hung' },
  { kind: 'killed', signal: 'SIGKILL' },
  { kind: 'not_started' },
];
export const ended = (
  of: Child,
  options: { ranMs?: number; request?: NoteRead<TrialRequest>; ending?: Ending } = {},
): LauncherEvent => ({
  kind: 'ended',
  child: of,
  ending: options.ending ?? exited,
  ranMs: options.ranMs ?? 5_000,
  request: options.request ?? NO_NOTE,
});

// -------------------------------------------------------------------------------------------
// Generators.

/** The releases a random run installs: sequences 10 to 15. */
export const RANDOM_RELEASES: readonly ReleaseKey[] = [10, 11, 12, 13, 14, 15].map((n) => key(n));

const releaseIndexArb = fc.nat({ max: RANDOM_RELEASES.length - 1 });
const weighted = <T>(...entries: Array<[number, fc.Arbitrary<T>]>): fc.Arbitrary<T> =>
  fc.oneof(...entries.map(([weight, arbitrary]) => ({ weight, arbitrary })));
/** True `percent` times in 100. */
const chance = (percent: number): fc.Arbitrary<boolean> =>
  weighted([percent, fc.constant(true)], [100 - percent, fc.constant(false)]);

/** What one installed release is, as the launcher's check would find it. */
export type ReleaseCase =
  | { readonly kind: 'damaged' | 'revoked' | 'absent' }
  /** Verified: writes level 1 or 2, a floor up to two below its own sequence. */
  | { readonly kind: 'ok'; readonly writes: 1 | 2; readonly below: number };

export interface WorldCase {
  /** The levels the factory release reads; it writes 1. */
  readonly factoryReads: readonly number[];
  /** One per RANDOM_RELEASES, in order. */
  readonly releases: readonly ReleaseCase[];
  /** The run starts with both generations of the selection lost (a level and nothing else). */
  readonly lostFiles: boolean;
}

const releaseCaseArb: fc.Arbitrary<ReleaseCase> = weighted<ReleaseCase>(
  [10, fc.constant({ kind: 'damaged' })],
  [5, fc.constant({ kind: 'revoked' })],
  [5, fc.constant({ kind: 'absent' })],
  [
    80,
    fc.record({
      kind: fc.constant('ok' as const),
      writes: weighted<1 | 2>([80, fc.constant(1)], [20, fc.constant(2)]),
      below: fc.nat({ max: 2 }),
    }),
  ],
);

export const worldCaseArb: fc.Arbitrary<WorldCase> = fc.record({
  factoryReads: fc.constantFrom([1], [1, 2]),
  releases: fc.array(releaseCaseArb, {
    minLength: RANDOM_RELEASES.length,
    maxLength: RANDOM_RELEASES.length,
  }),
  lostFiles: fc.boolean(),
});

/** The facts of a world case. */
export function worldOf(worldCase: WorldCase): World {
  const facts: World = new Map([
    [FACTORY, factoryOk({ reads: worldCase.factoryReads, writes: 1 })],
  ]);
  RANDOM_RELEASES.forEach((release, n) => {
    const entry = worldCase.releases[n];
    if (entry === undefined || entry.kind === 'absent') return;
    if (entry.kind === 'ok') {
      facts.set(
        releaseId(release),
        ok(release, {
          reads: [1, 2],
          writes: entry.writes,
          minSequence: release.sequence - entry.below,
        }),
      );
    } else {
      facts.set(releaseId(release), { check: entry.kind, manifest: null });
    }
  });
  return facts;
}

/** The device's own fault before a step: a release that becomes damaged, unusable, revoked or absent. */
export interface FaultCase {
  readonly release: number;
  readonly kind: 'damaged' | 'unusable' | 'revoked' | 'absent';
}

/** The event of a step, before it is given the child that runs. */
export type EventCase =
  | { readonly kind: 'start' | 'stop' | 'settled' | 'no_verdict' }
  | {
      readonly kind: 'verdict';
      /** The verdict names the running release, or else the release at `other`. */
      readonly namesRunning: boolean;
      readonly other: number;
      readonly result: Verdict['result'];
    }
  | {
      readonly kind: 'ended';
      /** It ran past the demotion window. */
      readonly long: boolean;
      /** The index of the release a trial request names, or no request. */
      readonly request: number | null;
      /** Its own exit, or the index of an end that is not the release's doing (DEVICE_ENDS). */
      readonly deviceEnd: number | null;
    };

export interface StepCase {
  readonly fault: FaultCase | null;
  readonly event: EventCase;
}

const faultCaseArb: fc.Arbitrary<FaultCase> = fc.record({
  release: releaseIndexArb,
  kind: weighted<FaultCase['kind']>(
    [40, fc.constant('damaged')],
    [30, fc.constant('unusable')],
    [15, fc.constant('revoked')],
    [15, fc.constant('absent')],
  ),
});

const eventCaseArb: fc.Arbitrary<EventCase> = weighted<EventCase>(
  [8, fc.constant({ kind: 'start' })],
  [7, fc.constant({ kind: 'stop' })],
  [10, fc.constant({ kind: 'settled' })],
  [10, fc.constant({ kind: 'no_verdict' })],
  [
    25,
    fc.record({
      kind: fc.constant('verdict' as const),
      namesRunning: chance(80),
      other: releaseIndexArb,
      result: fc.constantFrom('confirmed' as const, 'failed' as const, 'inconclusive' as const),
    }),
  ],
  [
    40,
    fc.record({
      kind: fc.constant('ended' as const),
      long: chance(30),
      request: weighted<number | null>([50, fc.constant(null)], [50, releaseIndexArb]),
      deviceEnd: weighted<number | null>(
        [70, fc.constant(null)],
        [30, fc.integer({ min: 0, max: DEVICE_ENDS.length - 1 })],
      ),
    }),
  ],
);

export const stepCaseArb: fc.Arbitrary<StepCase> = fc.record({
  fault: weighted<FaultCase | null>([24, fc.constant(null)], [1, faultCaseArb]),
  event: eventCaseArb,
});

/** Up to 120 steps; `size: 'max'` so that long runs, which reach rests and demotions, are drawn. */
export const stepsArb: fc.Arbitrary<readonly StepCase[]> = fc.array(stepCaseArb, {
  minLength: 1,
  maxLength: 120,
  size: 'max',
});

const releaseAt = (n: number): ReleaseKey => {
  const release = RANDOM_RELEASES[n];
  if (release === undefined) throw new Error(`no release at ${n}`);
  return release;
};

/** Applies a fault to the facts. */
export function applyFault(fault: FaultCase, facts: World): void {
  const id = releaseId(releaseAt(fault.release));
  if (!facts.has(id)) return;
  if (fault.kind === 'absent') facts.delete(id);
  else if (fault.kind === 'unusable') facts.set(id, { check: 'unusable' });
  else facts.set(id, { check: fault.kind, manifest: null });
}

/** The event a step makes with the child that runs: a start when none does. */
export function eventOf(event: EventCase, running: Child | null): LauncherEvent {
  if (running === null) return { kind: 'start' };
  switch (event.kind) {
    case 'start':
      return { kind: 'start' };
    case 'stop':
    case 'settled':
    case 'no_verdict':
      return { kind: event.kind, child: running };
    case 'verdict': {
      const own =
        running.release === FACTORY
          ? FACTORY
          : (RANDOM_RELEASES.find((r) => releaseId(r) === running.release) ??
            releaseAt(event.other));
      return {
        kind: 'verdict',
        child: running,
        verdict: verdictOf(event.namesRunning ? own : releaseAt(event.other), event.result),
      };
    }
    case 'ended':
      return ended(running, {
        ranMs: event.long ? LIMITS.demoteWindowMs + 1 : 1_000,
        request: event.request === null ? NO_NOTE : requestOf(releaseAt(event.request)),
        ending: event.deviceEnd === null ? exited : (DEVICE_ENDS[event.deviceEnd] ?? exited),
      });
  }
}

/** A start where every installed release is damaged or revoked, from any selection and marks. */
export interface FallbackCase {
  readonly factoryDamaged: boolean;
  /** One per RANDOM_RELEASES: absent, damaged or revoked. */
  readonly releases: readonly ('absent' | 'damaged' | 'revoked')[];
  readonly current: number | null;
  readonly previous: number | null;
  readonly lostLevel: boolean;
  readonly marksLost: boolean;
}

export const fallbackCaseArb: fc.Arbitrary<FallbackCase> = fc.record({
  factoryDamaged: fc.boolean(),
  releases: fc.array(fc.constantFrom('absent' as const, 'damaged' as const, 'revoked' as const), {
    minLength: RANDOM_RELEASES.length,
    maxLength: RANDOM_RELEASES.length,
  }),
  current: fc.option(releaseIndexArb),
  previous: fc.option(releaseIndexArb),
  lostLevel: fc.boolean(),
  marksLost: fc.boolean(),
});

/** The facts and the selection of a fallback case. */
export function fallbackOf(fallback: FallbackCase): { facts: World; selection: Selection } {
  const facts: World = new Map([
    [FACTORY, fallback.factoryDamaged ? { check: 'damaged', manifest: null } : factoryOk()],
  ]);
  RANDOM_RELEASES.forEach((release, n) => {
    const entry = fallback.releases[n];
    if (entry === 'damaged' || entry === 'revoked') {
      facts.set(releaseId(release), { check: entry, manifest: null });
    }
  });
  return {
    facts,
    selection: selection({
      current: fallback.current === null ? null : releaseAt(fallback.current),
      previous: fallback.previous === null ? null : releaseAt(fallback.previous),
      level: fallback.lostLevel ? null : 1,
    }),
  };
}
