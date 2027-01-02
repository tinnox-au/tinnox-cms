// The launcher's choice (selection.ts): one table test per row of sections 2, 6 (the power-cut
// table, as the files would be found after a cut at each step) and 7.2 of
// docs/linux-player-update-design.md, and the checks of step S2. The properties over random
// event sequences are in selection.property.test.ts; the helpers both use are in
// selection.test-support.ts.
import { describe, expect, it } from 'vitest';
import {
  countsOf,
  DEVICE_FAULT,
  EMPTY_MARKS,
  EMPTY_SELECTION,
  FACTORY,
  factoryFallback,
  isBad,
  isReleaseId,
  isResting,
  LIMITS,
  mergeMarks,
  namedBy,
  releaseId,
  repairTarget,
  sequenceOfId,
  statesCompatible,
  type Baseline,
  type Child,
  type Decision,
  type Ending,
  type LauncherEvent,
  type Marks,
  type ReleaseFacts,
  type ReleaseId,
  type ReleaseKey,
  type Selection,
  type Trial,
} from './selection.ts';
import {
  BASELINE,
  codes,
  DEVICE_ENDS,
  ended,
  exited,
  factoryOk,
  key,
  manifestOf,
  ok,
  R10,
  R11,
  R12,
  R13,
  R14,
  requestOf,
  run,
  selection,
  started,
  verdictOf,
  world,
  type World,
} from './selection.test-support.ts';

/** Marks that hold the level the selection holds, as the launcher writes them. */
const MARKS: Marks = { ...EMPTY_MARKS, level: 1 };
const child = (release: ReleaseKey | null, judge: Child['judge'] = { kind: 'none' }): Child => ({
  release: releaseId(release),
  judge,
  repair: false,
});
/** The factory release in repair mode. */
const REPAIR_CHILD: Child = { release: FACTORY, judge: { kind: 'none' }, repair: true };
const trialChild = (release: ReleaseKey): Child =>
  child(release, { kind: 'trial', rules: 'all', baseline: BASELINE });

/** What the factory release of these tests cannot read. */
const LEVEL_2 = { reads: [1, 2], writes: 2 };

const trialOf = (release: ReleaseKey, from: ReleaseKey | null = R12): Trial => ({
  release,
  from,
  minSequence: release.sequence,
  rules: 'all',
  baseline: BASELINE,
});

// -------------------------------------------------------------------------------------------
describe('section 2: how the running release is chosen at start', () => {
  const healthy = world([R12, ok(R12)], [R11, ok(R11)]);

  it('starts the current release, checks only it and writes nothing', () => {
    const { decision, checked } = run(healthy, {
      selection: selection(),
      marks: MARKS,
      event: { kind: 'start' },
    });
    expect(started(decision)).toEqual({ release: releaseId(R12), repair: false, judge: 'none' });
    expect(checked).toEqual([releaseId(R12)]);
    expect(decision.writeSelection).toBe(false);
    expect(decision.writeMarks).toBe(false);
    expect(decision.trash).toEqual([]);
  });

  it('a damaged current release is trashed and stays the target; the previous one starts', () => {
    const facts = world([R12, { check: 'damaged', manifest: null }], [R11, ok(R11)]);
    const { decision } = run(facts, {
      selection: selection(),
      marks: MARKS,
      event: { kind: 'start' },
    });
    expect(started(decision).release).toBe(releaseId(R11));
    expect(decision.selection.current).toEqual(R12);
    expect(decision.selection.currentDamaged).toBe(true);
    expect(decision.writeSelection).toBe(true);
    expect(decision.trash).toEqual([releaseId(R12)]);
    expect(codes(decision)).toEqual(['release_damaged', 'fallback']);
  });

  // Amendment of section 13: only damage to the release itself moves it to the trash. A check
  // that failed for the device's reasons, a revoked key or a missing directory skips it and
  // keeps it, and the selection is not changed for it.
  const keptFacts: Array<[string, ReleaseFacts]> = [
    ['unusable', { check: 'unusable' }],
    ['revoked', { check: 'revoked', manifest: null }],
    ['absent', { check: 'absent' }],
  ];
  it.each(keptFacts)(
    'a current release that is %s is skipped and kept; the selection is unchanged',
    (reason, kept) => {
      const facts = world([R11, ok(R11)]);
      if (reason !== 'absent') facts.set(releaseId(R12), kept);
      const { decision } = run(facts, {
        selection: selection(),
        marks: MARKS,
        event: { kind: 'start' },
      });
      expect(started(decision).release).toBe(releaseId(R11));
      expect(decision.selection).toEqual(selection());
      expect(decision.writeSelection).toBe(false);
      expect(decision.trash).toEqual([]);
      expect(codes(decision)).toEqual(['release_skipped', 'fallback']);
    },
  );

  it.each(keptFacts)('a previous release that is %s is kept in the selection', (reason, kept) => {
    const facts = world([R12, { check: 'damaged', manifest: null }]);
    if (reason !== 'absent') facts.set(releaseId(R11), kept);
    const { decision } = run(facts, {
      selection: selection(),
      marks: MARKS,
      event: { kind: 'start' },
    });
    expect(started(decision).release).toBe(FACTORY);
    expect(decision.selection.previous).toEqual(R11);
    expect(decision.trash).toEqual([releaseId(R12)]);
  });

  it('a directory whose verified manifest is another release counts as damaged', () => {
    const impostor = ok(key(12, 'other'));
    const facts = world([R12, impostor], [R11, ok(R11)]);
    const { decision } = run(facts, {
      selection: selection(),
      marks: EMPTY_MARKS,
      event: { kind: 'start' },
    });
    expect(started(decision).release).toBe(releaseId(R11));
  });

  it('current and previous damaged: the previous one is dropped and the factory release starts', () => {
    const facts = world(
      [R12, { check: 'damaged', manifest: null }],
      [R11, { check: 'damaged', manifest: null }],
    );
    const { decision } = run(facts, {
      selection: selection(),
      marks: EMPTY_MARKS,
      event: { kind: 'start' },
    });
    expect(started(decision)).toEqual({ release: FACTORY, repair: false, judge: 'none' });
    expect(decision.selection.previous).toBeNull();
    expect(decision.selection.current).toEqual(R12);
    expect(new Set(decision.trash)).toEqual(new Set([releaseId(R12), releaseId(R11)]));
  });

  it('skips a candidate whose state.reads lacks the recorded level, without trashing it', () => {
    const facts = world(
      [R12, ok(R12, { reads: [2], writes: 2 })],
      [R11, ok(R11, { reads: [1, 3], writes: 3 })],
    );
    const { decision } = run(facts, {
      selection: selection({ level: 3 }),
      marks: EMPTY_MARKS,
      event: { kind: 'start' },
    });
    expect(started(decision).release).toBe(releaseId(R11));
    expect(decision.trash).toEqual([]);
    expect(decision.selection.currentDamaged).toBe(false);
    expect(codes(decision)).toContain('release_level_skipped');
  });

  it('the level rises to that of the release started, in the selection and the marks', () => {
    const facts = world([R12, ok(R12, { reads: [1, 2], writes: 2 })]);
    const { decision } = run(facts, {
      selection: selection({ level: 1 }),
      marks: MARKS,
      event: { kind: 'start' },
    });
    expect(decision.selection.level).toBe(2);
    expect(decision.writeSelection).toBe(true);
    expect(decision.marks.level).toBe(2);
    expect(decision.writeMarks).toBe(true);
  });

  it('the level never goes down: a fallback that writes a lower level keeps the higher one', () => {
    // C (writes 2) is damaged, and P (reads 1 and 2, writes 1) starts. Level-2 records
    // P does not rewrite are still on the disk, so the factory release (reads 1) must not open
    // them: once P gives way, it is repair mode, never a normal start.
    const facts = world(
      [R12, { check: 'damaged', manifest: null }],
      [R11, ok(R11, { reads: [1, 2], writes: 1 })],
    );
    const first = run(facts, {
      selection: selection({ level: 2 }),
      marks: { ...EMPTY_MARKS, level: 2 },
      event: { kind: 'start' },
    }).decision;
    expect(started(first).release).toBe(releaseId(R11));
    expect(first.selection.level).toBe(2);
    expect(first.marks.level).toBe(2);
    const gone = world([R12, { check: 'damaged', manifest: null }]);
    const after = run(gone, {
      selection: first.selection,
      marks: first.marks,
      event: { kind: 'start' },
    }).decision;
    expect(started(after)).toEqual({ release: FACTORY, repair: true, judge: 'none' });
  });

  it('a selection whose level is below the marks takes the marks level at start', () => {
    const facts = world([R12, ok(R12, { reads: [1, 2] })], [R11, ok(R11)]);
    const { decision } = run(facts, {
      selection: selection({ level: 1 }),
      marks: { ...EMPTY_MARKS, level: 2 },
      event: { kind: 'start' },
    });
    expect(decision.selection.level).toBe(2);
    expect(started(decision).release).toBe(releaseId(R12));
  });

  it('the factory release runs whatever its check says', () => {
    const facts: World = new Map([[FACTORY, { check: 'damaged', manifest: null }]]);
    const { decision } = run(facts, {
      selection: { ...EMPTY_SELECTION },
      marks: EMPTY_MARKS,
      event: { kind: 'start' },
    });
    expect(started(decision)).toEqual({ release: FACTORY, repair: false, judge: 'none' });
  });

  it('repair mode: only the factory release is left and it cannot read the recorded level', () => {
    const facts: World = new Map([[FACTORY, factoryOk({ reads: [1], writes: 1 })]]);
    const { decision } = run(facts, {
      selection: selection({ level: 2 }),
      marks: EMPTY_MARKS,
      event: { kind: 'start' },
    });
    expect(started(decision)).toEqual({ release: FACTORY, repair: true, judge: 'none' });
    expect(decision.selection.level).toBe(2);
    expect(codes(decision)).toContain('repair_mode');
  });

  it('repair mode too when the factory manifest cannot be read and a level is recorded', () => {
    const facts: World = new Map([[FACTORY, { check: 'damaged', manifest: null }]]);
    const { decision } = run(facts, {
      selection: selection({ level: 1 }),
      marks: EMPTY_MARKS,
      event: { kind: 'start' },
    });
    expect(started(decision).repair).toBe(true);
  });

  it('a bad release is skipped even when the selection names it', () => {
    const marks: Marks = { ...EMPTY_MARKS, bad: [R12] };
    const { decision, checked } = run(healthy, {
      selection: selection(),
      marks,
      event: { kind: 'start' },
    });
    expect(started(decision).release).toBe(releaseId(R11));
    expect(checked).not.toContain(releaseId(R12));
  });

  it('the release before a bad current one takes its place, so it may come back from damage below the floor of the key set', () => {
    // CMS-301. The power went between the marks that call 12 bad and the selection without it. 11 ran
    // as the current one by then, so a key set that raised its floor since does not stop it (CMS-313).
    const marks: Marks = {
      floor: 11,
      confirmed: [R11, R12].map((release) => ({ release, minSequence: 11 })),
      bad: [R12],
      level: 2,
    };
    const keysetFloor = 12;
    const { decision } = run(world([R12, ok(R12, LEVEL_2)], [R11, ok(R11, LEVEL_2)]), {
      selection: selection({ level: 2 }),
      marks,
      keysetFloor,
      event: { kind: 'start' },
    });
    expect(started(decision).release).toBe(releaseId(R11));
    expect(decision.selection).toMatchObject({ current: R11, previous: null });
    expect(decision.writeSelection).toBe(true);
    // Then its directory is damaged: repair mode still has it as its target, and may start it.
    const damaged = run(world([R11, { check: 'damaged', manifest: null }]), {
      selection: decision.selection,
      marks: decision.marks,
      keysetFloor,
      event: { kind: 'start' },
    }).decision;
    expect(started(damaged)).toEqual({ release: FACTORY, repair: true, judge: 'none' });
    expect(repairTarget(damaged.selection)).toEqual(R11);
    const again = run(world([R11, ok(R11, LEVEL_2)]), {
      selection: damaged.selection,
      marks: damaged.marks,
      keysetFloor,
      event: ended(REPAIR_CHILD, { request: requestOf(R11) }),
    }).decision;
    expect(started(again)).toEqual({ release: releaseId(R11), repair: false, judge: 'none' });
  });

  it('a bad current release that was damaged too leaves no damage to the one that takes its place', () => {
    // The mark of a damaged current release is the other one's no more: it is named, so its
    // directory stays, although it cannot be checked at this start.
    const { decision } = run(world([R11, { check: 'unusable' }]), {
      selection: selection({ currentDamaged: true }),
      marks: { ...MARKS, bad: [R12] },
      event: { kind: 'start' },
    });
    expect(decision.selection).toMatchObject({ current: R11, currentDamaged: false });
    expect(namedBy(decision.selection)).toEqual(new Set([releaseId(R11)]));
  });

  it('a bad mark matches on the sequence or on the manifest hash alone', () => {
    expect(isBad({ ...EMPTY_MARKS, bad: [key(12, 'x')] }, R12)).toBe(true);
    expect(
      isBad({ ...EMPTY_MARKS, bad: [{ sequence: 99, manifestHash: R12.manifestHash }] }, R12),
    ).toBe(true);
    expect(isBad({ ...EMPTY_MARKS, bad: [R13] }, R12)).toBe(false);
  });

  it('repair: the damaged current release, fetched again and asked for, starts as current, not as a trial', () => {
    const facts = world([R12, ok(R12)], [R11, ok(R11)]);
    const { decision } = run(facts, {
      selection: selection({ currentDamaged: true }),
      marks: EMPTY_MARKS,
      event: ended(child(R11), { request: requestOf(R12) }),
    });
    expect(started(decision)).toEqual({ release: releaseId(R12), repair: false, judge: 'none' });
    expect(decision.selection.currentDamaged).toBe(false);
    expect(decision.selection.trial).toBeNull();
    expect(codes(decision)).toContain('repaired');
  });

  it('a release that is only installed never starts without a request', () => {
    const facts = world([R12, ok(R12)], [R11, ok(R11)], [R13, ok(R13)]);
    const { decision, checked } = run(facts, {
      selection: selection(),
      marks: EMPTY_MARKS,
      event: { kind: 'start' },
    });
    expect(started(decision).release).toBe(releaseId(R12));
    expect(checked).not.toContain(releaseId(R13));
  });
});

describe('section 2: both generations lost', () => {
  const confirmed = (...keys: ReleaseKey[]): Marks => ({
    floor: 0,
    confirmed: keys.map((release) => ({ release, minSequence: release.sequence })),
    bad: [],
    level: null,
  });

  it('runs the highest confirmed release that passes, not as a trial, and writes a new selection', () => {
    const facts = world(
      [R13, { check: 'damaged', manifest: null }],
      [R12, ok(R12, { writes: 1 })],
      [R11, ok(R11)],
      [R14, ok(R14)],
    );
    const { decision } = run(facts, {
      selection: null,
      marks: confirmed(R11, R12, R13),
      event: { kind: 'start' },
    });
    expect(started(decision)).toEqual({ release: releaseId(R12), repair: false, judge: 'none' });
    expect(decision.selection.current).toEqual(R12);
    expect(decision.selection.previous).toEqual(R11);
    expect(decision.selection.trial).toBeNull();
    expect(decision.writeSelection).toBe(true);
    expect(decision.trash).toEqual([releaseId(R13)]);
  });

  it('a confirmed release that is also bad is not run', () => {
    const marks = { ...confirmed(R12), bad: [R12] };
    const { decision } = run(world([R12, ok(R12)]), {
      selection: null,
      marks,
      event: { kind: 'start' },
    });
    expect(started(decision).release).toBe(FACTORY);
  });

  it('with no confirmed release that passes, the factory release, with the highest confirmed as its target', () => {
    const { decision } = run(world([R14, ok(R14)]), {
      selection: null,
      marks: confirmed(R11, R12),
      event: { kind: 'start' },
    });
    expect(started(decision).release).toBe(FACTORY);
    expect(decision.selection.current).toEqual(R12);
    expect(repairTarget(decision.selection)).toEqual(R12);
  });

  it('the marks keep the level: a lost selection does not start the factory release on state it cannot read', () => {
    // Without the level in the marks, it would be lost with the selection.
    const facts = world([R12, { check: 'damaged', manifest: null }]);
    const { decision } = run(facts, {
      selection: null,
      marks: { ...confirmed(R12), level: 2 },
      event: { kind: 'start' },
    });
    expect(started(decision)).toEqual({ release: FACTORY, repair: true, judge: 'none' });
    expect(decision.selection.level).toBe(2);
    expect(decision.selection.current).toEqual(R12);
  });

  it('a confirmed release that cannot read the marks level is skipped', () => {
    const facts = world([R13, ok(R13, { reads: [1] })], [R12, ok(R12, { reads: [1, 2] })]);
    const { decision } = run(facts, {
      selection: null,
      marks: { ...confirmed(R12, R13), level: 2 },
      event: { kind: 'start' },
    });
    expect(started(decision).release).toBe(releaseId(R12));
    expect(codes(decision)).toContain('release_level_skipped');
  });

  it('marks lost too: the highest sequence that passes, as a trial on rules 1 and 2, the factory behind it', () => {
    const facts = world(
      [R14, { check: 'damaged', manifest: null }],
      [R13, ok(R13, { writes: 2, reads: [1, 2] })],
      [R12, ok(R12)],
    );
    facts.set(FACTORY, factoryOk({ reads: [1, 2] }));
    const { decision } = run(facts, {
      selection: null,
      marks: null,
      installed: [
        releaseId(R14),
        releaseId(R13),
        releaseId(R12),
        '.staging-abc',
        '.trash-def',
        'junk',
      ],
      event: { kind: 'start' },
    });
    const plan = decision.action.kind === 'start' ? decision.action.plan : null;
    expect(plan?.release).toBe(releaseId(R13));
    expect(plan?.judge).toEqual({ kind: 'trial', rules: 'state_and_reports', baseline: null });
    expect(decision.selection.trial).toEqual({
      release: R13,
      from: null,
      minSequence: 13,
      rules: 'state_and_reports',
      baseline: null,
    });
    expect(decision.selection.current).toBeNull();
    expect(decision.selection.level).toBe(2);
    expect(decision.trash).toEqual([releaseId(R14)]);
    expect(codes(decision)).toEqual(
      expect.arrayContaining(['selection_lost', 'marks_lost', 'trial_started']),
    );
    // No selection on the disk, no trial: the factory release instead.
    expect(decision.ifWriteFails).toEqual({
      kind: 'instead',
      action: { kind: 'start', plan: { release: FACTORY, repair: false, judge: { kind: 'none' } } },
    });
  });

  it('marks lost too: when the factory release could not read what the release writes, it runs as current, not as a trial', () => {
    // As a trial, a power cut in it would leave the factory release in repair mode with
    // nothing to fetch.
    const facts = world([R13, ok(R13, { writes: 2, reads: [1, 2] })]);
    const { decision } = run(facts, { selection: null, marks: null, event: { kind: 'start' } });
    expect(started(decision)).toEqual({ release: releaseId(R13), repair: false, judge: 'none' });
    expect(decision.selection).toMatchObject({ current: R13, trial: null, level: 2 });
    expect(decision.selection.previous).toBeNull();
    const cut = run(facts, {
      selection: decision.selection,
      marks: decision.marks,
      event: { kind: 'start' },
    }).decision;
    expect(started(cut).release).toBe(releaseId(R13));
  });

  it("marks lost too: a release below the key set's floor is not tried", () => {
    const facts = world([R13, ok(R13)], [R12, ok(R12)]);
    const { decision, checked } = run(facts, {
      selection: null,
      marks: null,
      keysetFloor: 14,
      event: { kind: 'start' },
    });
    expect(started(decision).release).toBe(FACTORY);
    expect(checked).toEqual([FACTORY]);
  });

  it('marks lost and nothing installed (a first start): the factory release, and the selection is written', () => {
    const { decision } = run(world(), { selection: null, marks: null, event: { kind: 'start' } });
    expect(started(decision).release).toBe(FACTORY);
    expect(decision.writeSelection).toBe(true);
    expect(decision.selection.level).toBe(1);
  });

  it('the lost-marks trial that fails rolls back to the factory release', () => {
    const facts = world([R13, ok(R13)]);
    const first = run(facts, { selection: null, marks: null, event: { kind: 'start' } }).decision;
    const { decision } = run(facts, {
      selection: first.selection,
      marks: null,
      event: ended(child(R13, { kind: 'trial', rules: 'state_and_reports', baseline: null })),
    });
    expect(started(decision)).toEqual({ release: FACTORY, repair: false, judge: 'restored' });
    expect(decision.selection.pending).toEqual({ release: R13, reason: 'exited' });
  });

  // CMS-301: all four files were lost once, and then the selection again before any release was
  // confirmed. The factory release could only show repair mode, with nothing it may fetch.
  describe('marks with no confirmed release, above what the factory release reads', () => {
    const marks: Marks = { ...EMPTY_MARKS, level: 2 };
    const start = (facts: World, held: Marks = marks, keysetFloor?: number) =>
      run(facts, {
        selection: null,
        marks: held,
        event: { kind: 'start' },
        ...(keysetFloor === undefined ? {} : { keysetFloor }),
      });
    /** The factory release in repair mode, and no selection written: the next start looks again. */
    const expectNoneStarted = (decision: Decision): void => {
      expect(started(decision)).toEqual({ release: FACTORY, repair: true, judge: 'none' });
      expect(decision.selection.current).toBeNull();
      expect(decision.writeSelection).toBe(false);
    };

    it('the highest installed release that passes runs as the current one, not as a trial', () => {
      const facts = world([R12, ok(R12, LEVEL_2)], [R13, ok(R13, { reads: [1, 2], writes: 3 })]);
      const { decision } = start(facts);
      expect(started(decision)).toEqual({ release: releaseId(R13), repair: false, judge: 'none' });
      expect(decision.selection).toMatchObject({ current: R13, trial: null, level: 3 });
      expect(decision.marks).toMatchObject({ confirmed: [], level: 3 });
      expect(decision.writeSelection).toBe(true);
      expect(decision.writeMarks).toBe(true);
      expect(decision.trash).toEqual([]);
      // R12 cannot read level 3, so it is not named as the release to go back to.
      expect(decision.selection.previous).toBeNull();
      expect(codes(decision)).toEqual(['selection_lost', 'release_level_skipped', 'started']);
    });

    // Two starts with one rule: the marks that name no confirmed release, and no marks at all.
    describe.each([
      ['marks that name no confirmed release', marks],
      ['no marks', null],
    ])('a release that never works, with %s', (_title, held) => {
      const facts = (...releases: ReleaseKey[]): World =>
        world(...releases.map((r): [ReleaseKey, ReleaseFacts] => [r, ok(r, LEVEL_2)]));
      /** What runs after each of `ends` exits in a row, from the start after the lost files. */
      const runs = (of: World, ends: number): { ran: ReleaseId[]; last: Decision } => {
        let last = run(of, { selection: null, marks: held, event: { kind: 'start' } }).decision;
        const ran = [started(last).release];
        for (let end = 0; end < ends; end += 1) {
          last = run(of, {
            selection: last.selection,
            marks: last.marks,
            event: ended({
              release: ran.at(-1) ?? FACTORY,
              judge: { kind: 'none' },
              repair: false,
            }),
          }).decision;
          ran.push(started(last).release);
        }
        return { ran, last };
      };

      it('gives way to the next installed one', () => {
        const { ran, last } = runs(facts(R11, R12), 3);
        expect(ran).toEqual([R12, R12, R12, R11].map(releaseId));
        expect(last.selection).toMatchObject({ current: R11, previous: null, demoted: R12 });
      });

      it('two of them are no loop: the second is held, and a third is not looked at', () => {
        const { ran, last } = runs(facts(R11, R12, R13), 9);
        expect(ran.slice(0, 4)).toEqual([R13, R13, R13, R12].map(releaseId));
        expect(new Set(ran.slice(3))).toEqual(new Set([releaseId(R12)]));
        expect(codes(last)).toContain('demotion_held');
        expect(last.marks.bad).toEqual([]);
      });

      it('RES-182: the key of the newest one is revoked: the one behind runs, and is held', () => {
        const of = facts(R12, R13);
        let { last } = runs(of, 0);
        expect(last.selection).toMatchObject({ current: R13, previous: R12 });
        of.set(releaseId(R13), { check: 'revoked', manifest: manifestOf(R13, LEVEL_2) });
        const held = (event: LauncherEvent): Decision =>
          run(of, { selection: last.selection, marks: last.marks, event }).decision;
        last = held({ kind: 'start' });
        for (let end = 0; end < LIMITS.endsBeforeDemotion; end += 1) {
          expect(started(last).release).toBe(releaseId(R12));
          last = held(ended(child(R12)));
        }
        expect(started(last).release).toBe(releaseId(R12));
        expect(codes(last)).toContain('demotion_held');
      });

      it('the one behind it passes every check of a start, or another one is named', () => {
        const of = facts(R10, R13);
        of.set(releaseId(R12), { check: 'damaged', manifest: null });
        of.set(releaseId(R11), ok(R11, { reads: [1] }));
        expect(runs(of, 0).last.selection).toMatchObject({ current: R13, previous: R10 });
        const floor = run(of, {
          selection: null,
          marks: held,
          keysetFloor: 11,
          event: { kind: 'start' },
        }).decision;
        expect(floor.selection).toMatchObject({ current: R13, previous: null });
      });
    });

    it('confirmed releases that are all marked bad count as none', () => {
      const facts = world([R12, ok(R12, LEVEL_2)], [R13, ok(R13, LEVEL_2)]);
      const bad: Marks = { ...marks, confirmed: confirmed(R13).confirmed, bad: [R13] };
      expect(started(start(facts, bad).decision)).toMatchObject({ release: releaseId(R12) });
      // One that is not bad is the release to wait for, whether it can be checked now or not.
      const both: Marks = { ...bad, confirmed: confirmed(R11, R13).confirmed };
      const { decision, checked } = start(facts, both);
      expect(started(decision)).toEqual({ release: FACTORY, repair: true, judge: 'none' });
      expect(decision.selection.current).toEqual(R11);
      expect(checked).not.toContain(releaseId(R12));
    });

    // Each of these is refused to every other start of a release.
    const refused: ReadonlyArray<{
      readonly why: string;
      readonly of: ReleaseFacts;
      readonly held?: Partial<Marks>;
      readonly keysetFloor?: number;
    }> = [
      { why: 'is marked bad', of: ok(R13, LEVEL_2), held: { bad: [R13] } },
      {
        why: 'has the manifest of one marked bad',
        of: ok(R13, LEVEL_2),
        held: { bad: [{ ...R13, sequence: 9 }] },
      },
      { why: 'is below the floor of the marks', of: ok(R13, LEVEL_2), held: { floor: 14 } },
      { why: 'is below the floor of the key set', of: ok(R13, LEVEL_2), keysetFloor: 14 },
      { why: 'cannot read the level', of: ok(R13, { reads: [1], writes: 1 }) },
      { why: 'is damaged', of: { check: 'damaged', manifest: null } },
      { why: 'is signed by a revoked key', of: { check: 'revoked', manifest: null } },
      // The check says so and hands the manifest over all the same.
      {
        why: 'is damaged, with a manifest that reads',
        of: { check: 'damaged', manifest: manifestOf(R13, LEVEL_2) },
      },
      {
        why: 'is signed by a revoked key, with a manifest that reads',
        of: { check: 'revoked', manifest: manifestOf(R13, LEVEL_2) },
      },
      { why: 'cannot be checked now', of: { check: 'unusable' } },
      { why: 'holds the manifest of another release', of: ok(key(13, 'other'), LEVEL_2) },
    ];
    it.each(refused)('never one that $why', ({ of, held = {}, keysetFloor }) => {
      expectNoneStarted(start(world([R13, of]), { ...marks, ...held }, keysetFloor).decision);
    });
    it.each(refused)(
      'nor is it named behind the one that runs: one that $why',
      ({ of, held = {}, keysetFloor }) => {
        const facts = world([R14, ok(R14, LEVEL_2)], [R13, of]);
        const { decision } = start(facts, { ...marks, ...held }, keysetFloor);
        expect(started(decision).release).toBe(releaseId(R14));
        expect(decision.selection).toMatchObject({ current: R14, previous: null });
      },
    );

    it('a higher release that is refused does not keep a lower one from starting', () => {
      const facts = world([R12, ok(R12, LEVEL_2)], [R13, { check: 'damaged', manifest: null }]);
      const { decision } = start(facts);
      expect(started(decision).release).toBe(releaseId(R12));
      expect(decision.trash).toEqual([releaseId(R13)]);
    });

    it('a read that failed at one start leaves the release to the next', () => {
      const first = start(world([R13, { check: 'unusable' }])).decision;
      expectNoneStarted(first);
      expect(first.trash).toEqual([]);
      const next = start(world([R13, ok(R13, LEVEL_2)]), first.marks).decision;
      expect(started(next).release).toBe(releaseId(R13));
    });

    it('a confirmed release that cannot be checked now is waited for: no other takes its place', () => {
      const confirmedOne: Marks = { ...marks, ...confirmed(R12), level: 2 };
      for (const of of [{ check: 'unusable' }, { check: 'revoked', manifest: null }] as const) {
        const facts = world([R12, of], [R13, ok(R13, LEVEL_2)]);
        const { decision, checked } = start(facts, confirmedOne);
        expect(started(decision)).toEqual({ release: FACTORY, repair: true, judge: 'none' });
        expect(decision.selection.current).toEqual(R12);
        expect(checked).not.toContain(releaseId(R13));
        // Once it can be checked again, it starts.
        facts.set(releaseId(R12), ok(R12, LEVEL_2));
        const next = run(facts, {
          selection: decision.selection,
          marks: decision.marks,
          event: { kind: 'start' },
        });
        expect(started(next.decision).release).toBe(releaseId(R12));
      }
    });

    it('a factory release whose manifest cannot be read counts as one that cannot read the level', () => {
      // It runs in repair mode at such a start. The check says the same of a read that failed once
      // and of a manifest broken for good, and for the second no later start would do better.
      const facts = world([R13, ok(R13, LEVEL_2)]);
      facts.set(FACTORY, { check: 'damaged', manifest: null });
      const { decision } = start(facts);
      expect(started(decision)).toEqual({ release: releaseId(R13), repair: false, judge: 'none' });
      // If that release keeps ending, a factory release that can be read again and reads the level
      // takes over.
      facts.set(FACTORY, factoryOk({ reads: [1, 2] }));
      let { selection: held } = decision;
      for (let end = 0; end < LIMITS.endsBeforeDemotion; end += 1) {
        const next = run(facts, { selection: held, marks, event: ended(child(R13)) }).decision;
        held = next.selection;
        if (end < LIMITS.endsBeforeDemotion - 1) continue;
        expect(started(next)).toEqual({ release: FACTORY, repair: false, judge: 'none' });
      }
      expect(held.demoted).toEqual(R13);
    });

    it('a factory release that reads the level runs, and no installed release is looked at', () => {
      const facts = world([R13, ok(R13, LEVEL_2)]);
      facts.set(FACTORY, factoryOk({ reads: [1, 2] }));
      const { decision, checked } = start(facts);
      expect(started(decision)).toEqual({ release: FACTORY, repair: false, judge: 'none' });
      expect(checked).toEqual([FACTORY]);
    });
  });
});

describe('section 2: a release that keeps ending (demotion)', () => {
  // 12 leaves the floor where it was: one that raises it has nothing behind it (CMS-313).
  const facts = world([R12, ok(R12, { minSequence: 11 })], [R11, ok(R11)]);
  const end = (sel: Selection, ranMs = 30_000, of: Child = child(R12)): Decision =>
    run(facts, { selection: sel, marks: EMPTY_MARKS, event: ended(of, { ranMs }) }).decision;

  it('three ends in a row, each within 10 minutes, demote the current release; nothing is marked bad', () => {
    const first = end(selection());
    expect(first.selection.ends).toEqual({ release: releaseId(R12), count: 1, faults: 0 });
    expect(started(first).release).toBe(releaseId(R12));
    const second = end(first.selection);
    expect(second.selection.ends?.count).toBe(2);
    const third = end(second.selection);
    expect(started(third).release).toBe(releaseId(R11));
    expect(third.selection.current).toEqual(R11);
    expect(third.selection.previous).toBeNull();
    expect(third.selection.last).toEqual({ result: 'demoted', sequence: 12, reason: null });
    expect(third.marks.bad).toEqual([]);
    // Kept and named, to come back as a trial at the next window or be fetched by a repair.
    expect(third.selection.demoted).toEqual(R12);
    expect(third.trash).toEqual([]);
  });

  it('an end after 10 minutes starts the count again', () => {
    const two = end(end(selection()).selection);
    const long = end(two.selection, LIMITS.demoteWindowMs);
    expect(long.selection.ends).toBeNull();
    const next = end(long.selection);
    expect(next.selection.ends?.count).toBe(1);
    expect(started(next).release).toBe(releaseId(R12));
  });

  it('a run that passes the window clears the count (settled)', () => {
    const two = end(end(selection()).selection);
    const { decision } = run(facts, {
      selection: two.selection,
      marks: EMPTY_MARKS,
      event: { kind: 'settled', child: child(R12) },
    });
    expect(decision.selection.ends).toBeNull();
    expect(decision.writeSelection).toBe(true);
    expect(decision.action).toEqual({ kind: 'continue' });
  });

  it('a settled run with nothing counted writes nothing', () => {
    const { decision } = run(facts, {
      selection: selection(),
      marks: EMPTY_MARKS,
      event: { kind: 'settled', child: child(R12) },
    });
    expect(decision.writeSelection).toBe(false);
  });

  it('an end with a request is not counted', () => {
    const two = end(end(selection()).selection);
    const facts13 = world([R12, ok(R12)], [R11, ok(R11)], [R13, ok(R13)]);
    const { decision } = run(facts13, {
      selection: two.selection,
      marks: EMPTY_MARKS,
      event: ended(child(R12), { request: requestOf(R13) }),
    });
    expect(started(decision).release).toBe(releaseId(R13));
    expect(decision.selection.ends).toBeNull();
  });

  it('the factory release is not counted and its end writes nothing', () => {
    const sel = selection({ current: null, previous: null });
    const decision = end(sel, 1_000, child(null));
    expect(started(decision).release).toBe(FACTORY);
    expect(decision.writeSelection).toBe(false);
  });

  it('a previous release running as a fallback that keeps ending gives way to the factory release', () => {
    const damaged = world([R11, ok(R11)]);
    let sel = selection({ currentDamaged: true });
    let decision: Decision | null = null;
    for (let i = 0; i < 3; i += 1) {
      decision = run(damaged, {
        selection: sel,
        marks: EMPTY_MARKS,
        event: ended(child(R11)),
      }).decision;
      sel = decision.selection;
    }
    expect(decision && started(decision).release).toBe(FACTORY);
    expect(sel.previous).toBeNull();
    expect(sel.current).toEqual(R12);
  });

  it('a demoted release comes back as a trial; a second demotion marks it bad', () => {
    let sel = selection();
    for (let i = 0; i < 3; i += 1) sel = end(sel).selection;
    expect(sel.current).toEqual(R11);
    // The next window: R11 asks for R12 again, and it is confirmed.
    const asked = run(facts, {
      selection: sel,
      marks: EMPTY_MARKS,
      event: ended(child(R11), { request: requestOf(R12) }),
    }).decision;
    expect(started(asked)).toEqual({ release: releaseId(R12), repair: false, judge: 'trial' });
    const confirmed = run(facts, {
      selection: asked.selection,
      marks: EMPTY_MARKS,
      event: { kind: 'verdict', child: trialChild(R12), verdict: verdictOf(R12, 'confirmed') },
    }).decision;
    sel = confirmed.selection;
    expect(sel.current).toEqual(R12);
    let last: Decision | null = null;
    for (let i = 0; i < 3; i += 1) {
      last = run(facts, {
        selection: sel,
        marks: confirmed.marks,
        event: ended(child(R12), { ranMs: 1_000 }),
      }).decision;
      sel = last.selection;
    }
    expect(last?.marks.bad).toEqual([R12]);
    expect(last?.writeMarks).toBe(true);
    expect(last?.trash).toEqual([releaseId(R12)]);
    expect(last && started(last).release).toBe(releaseId(R11));
  });
});

describe("section 13: an end that is not the release's own exit never marks it bad", () => {
  // 12 leaves the floor where it was: one that raises it has nothing behind it (CMS-313).
  const facts = world([R12, ok(R12, { minSequence: 11 })], [R11, ok(R11)]);
  /** One end of R12, within the window. */
  const end = (sel: Selection, marks: Marks, ending: Ending): Decision =>
    run(facts, { selection: sel, marks, event: ended(child(R12), { ranMs: 1_000, ending }) })
      .decision;
  /** R12 ends three times, as `endings` say: it is demoted and R11 runs. */
  const demoteBy = (sel: Selection, marks: Marks, endings: readonly Ending[]): Decision => {
    let decision: Decision | null = null;
    for (const ending of endings) {
      decision = end(decision?.selection ?? sel, decision?.marks ?? marks, ending);
    }
    if (decision === null) throw new Error('no end given');
    expect(started(decision).release).toBe(releaseId(R11));
    expect(decision.selection).toMatchObject({ current: R11, demoted: R12 });
    return decision;
  };
  /** The next window: R11 asks for the demoted R12 again, and its trial is confirmed. */
  const comeBack = (from: Decision): Decision => {
    const asked = run(facts, {
      selection: from.selection,
      marks: from.marks,
      event: ended(child(R11), { request: requestOf(R12) }),
    }).decision;
    expect(started(asked)).toEqual({ release: releaseId(R12), repair: false, judge: 'trial' });
    const confirmed = run(facts, {
      selection: asked.selection,
      marks: asked.marks,
      event: { kind: 'verdict', child: trialChild(R12), verdict: verdictOf(R12, 'confirmed') },
    }).decision;
    expect(confirmed.selection.current).toEqual(R12);
    return confirmed;
  };
  const three = (ending: Ending): Ending[] => [ending, ending, ending];

  it.each(DEVICE_ENDS.map((ending) => [ending.kind, ending] as const))(
    'three ends by %s still demote, so the screen gets the release before, as a device fault',
    (_, ending) => {
      const first = end(selection(), MARKS, ending);
      expect(first.selection.ends).toEqual({ release: releaseId(R12), count: 1, faults: 1 });
      const demoted = demoteBy(selection(), MARKS, three(ending));
      expect(demoted.selection.last).toEqual({
        result: 'demoted',
        sequence: 12,
        reason: DEVICE_FAULT,
      });
      expect(demoted.events).toContainEqual({
        code: 'release_demoted',
        sequence: 12,
        count: 1,
        reason: DEVICE_FAULT,
      });
      expect(countsOf(demoted.selection, R12)).toMatchObject({ demotions: 0, deviceDemotions: 1 });
      expect(demoted.marks.bad).toEqual([]);
      expect(demoted.trash).toEqual([]);
    },
  );

  it('one such end among the three is enough: the demotion is a device fault', () => {
    for (const order of [
      [{ kind: 'hung' }, exited, exited],
      [exited, { kind: 'hung' }, exited],
      [exited, exited, { kind: 'hung' }],
    ] satisfies Ending[][]) {
      const demoted = demoteBy(selection(), MARKS, order);
      expect(countsOf(demoted.selection, R12)).toMatchObject({ demotions: 0, deviceDemotions: 1 });
    }
  });

  it('a count started again holds no fault of the run before', () => {
    const hung = end(selection(), MARKS, { kind: 'hung' });
    const long = run(facts, {
      selection: hung.selection,
      marks: MARKS,
      event: ended(child(R12), { ranMs: LIMITS.demoteWindowMs }),
    }).decision;
    expect(long.selection.ends).toBeNull();
    const demoted = demoteBy(long.selection, MARKS, three(exited));
    expect(countsOf(demoted.selection, R12)).toMatchObject({ demotions: 1, deviceDemotions: 0 });
  });

  it('however often the device demotes it, the release is never marked bad and comes back', () => {
    let state = demoteBy(selection(), MARKS, three({ kind: 'hung' }));
    for (let round = 2; round <= 4; round += 1) {
      state = comeBack(state);
      state = demoteBy(state.selection, state.marks, three({ kind: 'not_started' }));
      expect(countsOf(state.selection, R12)).toMatchObject({
        demotions: 0,
        deviceDemotions: round,
      });
      expect(state.marks.bad).toEqual([]);
      expect(state.trash).toEqual([]);
    }
  });

  it('only demotions made of exits count toward the second one that marks bad', () => {
    // One demotion by its own exits, then one by the device: still not bad.
    let state = demoteBy(selection(), MARKS, three(exited));
    expect(countsOf(state.selection, R12)).toMatchObject({ demotions: 1, deviceDemotions: 0 });
    state = comeBack(state);
    state = demoteBy(state.selection, state.marks, three({ kind: 'killed', signal: 'SIGKILL' }));
    expect(countsOf(state.selection, R12)).toMatchObject({ demotions: 1, deviceDemotions: 1 });
    expect(state.marks.bad).toEqual([]);
    // The second demotion by its own exits marks it bad.
    state = comeBack(state);
    let last: Decision | null = null;
    for (let i = 0; i < 3; i += 1) {
      last = end(last?.selection ?? state.selection, last?.marks ?? state.marks, exited);
    }
    expect(last?.marks.bad).toEqual([R12]);
    expect(last?.trash).toEqual([releaseId(R12)]);
  });

  it('a held demotion keeps its faults, and a fault seen while it is held is written once', () => {
    // Only the factory release is behind R12, and it cannot read level 2: the demotion is held.
    const alone = world([R12, ok(R12, { reads: [2], writes: 2 })]);
    const marks: Marks = { ...EMPTY_MARKS, level: 2 };
    let sel = selection({ previous: null, level: 2 });
    const endOf = (ending: Ending): Decision =>
      run(alone, { selection: sel, marks, event: ended(child(R12), { ranMs: 500, ending }) })
        .decision;
    for (let i = 0; i < 3; i += 1) sel = endOf(exited).selection;
    expect(sel.ends).toEqual({ release: releaseId(R12), count: 3, faults: 0 });
    const hung = endOf({ kind: 'hung' });
    expect(codes(hung)).toContain('demotion_held');
    expect(hung.selection.ends).toEqual({ release: releaseId(R12), count: 3, faults: 1 });
    sel = hung.selection;
    for (let i = 0; i < 4; i += 1) sel = endOf({ kind: 'hung' }).selection;
    expect(sel.ends).toEqual({ release: releaseId(R12), count: 3, faults: 3 });
    expect(endOf({ kind: 'hung' }).writeSelection).toBe(false);
  });
});

// -------------------------------------------------------------------------------------------
describe('section 6: a power cut between any two steps, as the files are found', () => {
  const facts = world([R12, ok(R12)], [R11, ok(R11)], [R13, ok(R13, { reads: [1] })]);
  const confirmedMarks: Marks = {
    floor: 13,
    confirmed: [{ release: R13, minSequence: 13 }],
    bad: [],
    level: null,
  };
  const rows: Array<{
    step: string;
    selection: Selection;
    marks: Marks;
    installed?: string[];
    runs: ReleaseId;
    deferrals: number;
    judge?: string;
  }> = [
    {
      step: 'D1 to D6: partial files, perhaps a staging tree',
      selection: selection(),
      marks: EMPTY_MARKS,
      installed: [releaseId(R12), releaseId(R11), '.staging-1a2b'],
      runs: releaseId(R12),
      deferrals: 0,
    },
    {
      step: 'D7: the release under its final name',
      selection: selection(),
      marks: EMPTY_MARKS,
      runs: releaseId(R12),
      deferrals: 0,
    },
    {
      step: 'S1: a request, or none (the launcher removed it before deciding)',
      selection: selection(),
      marks: EMPTY_MARKS,
      runs: releaseId(R12),
      deferrals: 0,
    },
    {
      step: 'S2: the old selection',
      selection: selection(),
      marks: EMPTY_MARKS,
      runs: releaseId(R12),
      deferrals: 0,
    },
    {
      step: 'S2: the new selection, with the trial',
      selection: selection({ trial: trialOf(R13) }),
      marks: EMPTY_MARKS,
      runs: releaseId(R12),
      deferrals: 1,
    },
    {
      step: 'S3, S4: a trial in the selection',
      selection: selection({ trial: trialOf(R13), level: 1 }),
      marks: EMPTY_MARKS,
      runs: releaseId(R12),
      deferrals: 1,
    },
    {
      step: 'S5: old selection, new marks (confirmed): as S3',
      selection: selection({ trial: trialOf(R13) }),
      marks: { ...confirmedMarks, floor: 12 },
      runs: releaseId(R12),
      deferrals: 1,
    },
    {
      step: 'S5: old selection, new marks whose floor is above the release before: the confirmed one',
      selection: selection({ trial: trialOf(R13) }),
      marks: confirmedMarks,
      runs: releaseId(R13),
      deferrals: 0,
    },
    {
      step: 'S5: old selection, old marks',
      selection: selection({ trial: trialOf(R13) }),
      marks: EMPTY_MARKS,
      runs: releaseId(R12),
      deferrals: 1,
    },
    {
      step: 'S5: new selection, new marks',
      selection: selection({ current: R13, previous: R12 }),
      marks: confirmedMarks,
      runs: releaseId(R13),
      deferrals: 0,
    },
    {
      step: 'S5: new selection, old marks (the marks generation lost)',
      selection: selection({ current: R13, previous: R12 }),
      marks: EMPTY_MARKS,
      runs: releaseId(R13),
      deferrals: 0,
    },
    {
      step: 'S6: the selection names the current release, a failed trial pending',
      selection: selection({
        pending: { release: R13, reason: 'unpaired' },
        last: { result: 'failed', sequence: 13, reason: 'unpaired' },
      }),
      marks: EMPTY_MARKS,
      runs: releaseId(R12),
      deferrals: 0,
      judge: 'restored',
    },
    {
      step: 'S6: the selection names the current release, settled',
      selection: selection({ last: { result: 'failed', sequence: 13, reason: 'unpaired' } }),
      marks: { ...EMPTY_MARKS, bad: [R13] },
      runs: releaseId(R12),
      deferrals: 0,
    },
  ];

  it.each(rows)('$step', (row) => {
    const { decision, checked } = run(facts, {
      selection: row.selection,
      marks: row.marks,
      ...(row.installed === undefined ? {} : { installed: row.installed }),
      event: { kind: 'start' },
    });
    expect(started(decision).release).toBe(row.runs);
    expect(started(decision).judge).toBe(row.judge ?? 'none');
    // A release that is only installed, or was on trial, is not even checked.
    if (row.runs !== releaseId(R13)) expect(checked).not.toContain(releaseId(R13));
    expect(decision.selection.trial).toBeNull();
    const counts = decision.selection.counts.find((c) => c.release.sequence === 13);
    expect(counts?.deferrals ?? 0).toBe(row.deferrals);
    if (row.deferrals > 0) {
      expect(decision.selection.last).toEqual({ result: 'cut_off', sequence: 13, reason: null });
      expect(decision.writeSelection).toBe(true);
    }
    expect(decision.marks.floor).toBe(row.marks.floor);
  });
});

// -------------------------------------------------------------------------------------------
describe('step S2: the checks of a request', () => {
  const facts = world([R12, ok(R12)], [R11, ok(R11)], [R13, ok(R13)]);
  const ask = (
    release: ReleaseKey,
    options: {
      selection?: Selection;
      marks?: Marks;
      facts?: World;
      running?: Child;
      keysetFloor?: number;
    } = {},
  ): Decision =>
    run(options.facts ?? facts, {
      selection: options.selection ?? selection(),
      marks: options.marks ?? EMPTY_MARKS,
      ...(options.keysetFloor === undefined ? {} : { keysetFloor: options.keysetFloor }),
      event: ended(options.running ?? child(R12), { request: requestOf(release) }),
    }).decision;

  it('judged by the level of the marks too, where the launcher holds no selection', () => {
    // CMS-301. All four files were lost, and the trial of R12 that followed could not be written:
    // the launcher holds its marks and no selection. R11 was started as a trial, confirmed, and
    // given up at the next start for the level it cannot read.
    const facts = world(
      [R11, ok(R11, { reads: [1] })],
      [R12, ok(R12, { reads: [1, 2], writes: 2 })],
    );
    facts.set(FACTORY, factoryOk({ reads: [1, 2] }));
    const ask = (release: ReleaseKey): Decision =>
      run(facts, {
        selection: null,
        marks: { ...EMPTY_MARKS, level: 2 },
        event: ended(child(null), { request: requestOf(release) }),
      }).decision;
    expect(started(ask(R11))).toEqual({ release: FACTORY, repair: false, judge: 'none' });
    expect(ask(R11).selection).toMatchObject({
      trial: null,
      level: 2,
      last: { result: 'rejected', sequence: 11, reason: 'state_incompatible' },
    });
    expect(started(ask(R12))).toEqual({ release: releaseId(R12), repair: false, judge: 'trial' });
  });

  it('a request that passes writes the trial and starts it, judged with the baseline', () => {
    const decision = ask(R13);
    expect(decision.action).toEqual({
      kind: 'start',
      plan: {
        release: releaseId(R13),
        repair: false,
        judge: { kind: 'trial', rules: 'all', baseline: BASELINE },
      },
    });
    expect(decision.selection.trial).toEqual(trialOf(R13));
    expect(decision.selection.current).toEqual(R12);
    expect(decision.writeSelection).toBe(true);
    // With no selection on the disk, no trial: the current release instead.
    expect(decision.ifWriteFails).toEqual({
      kind: 'instead',
      action: {
        kind: 'start',
        plan: { release: releaseId(R12), repair: false, judge: { kind: 'none' } },
      },
    });
  });

  it('the baseline is kept as given, fields this launcher does not know included', () => {
    const baseline: Baseline = { ...BASELINE, futureFact: { a: 1 } };
    const decision = run(facts, {
      selection: selection(),
      marks: EMPTY_MARKS,
      event: ended(child(R12), { request: requestOf(R13, baseline) }),
    }).decision;
    expect(decision.selection.trial?.baseline).toEqual(baseline);
  });

  it('a baseline with none of the fields of today starts the trial all the same', () => {
    // A later supervisor records what it likes: the launcher decides nothing on it.
    const baseline: Baseline = { version: 2, paired: { id: 'display-1' }, pages: [] };
    const decision = ask(R13, {});
    const later = run(facts, {
      selection: selection(),
      marks: EMPTY_MARKS,
      event: ended(child(R12), { request: requestOf(R13, baseline) }),
    }).decision;
    expect(started(later)).toEqual(started(decision));
    expect(later.selection.trial?.baseline).toEqual(baseline);
  });

  it('a request for the release that runs in place of the current one is refused, not tried against itself', () => {
    // R12 could not be checked, so R11 runs as the fallback, and asks for R11.
    const fallback = world([R12, { check: 'unusable' }], [R11, ok(R11)]);
    const decision = ask(R11, { facts: fallback, running: child(R11), marks: MARKS });
    expect(decision.selection.trial).toBeNull();
    expect(decision.selection.last).toEqual({
      result: 'rejected',
      sequence: 11,
      reason: 'already_current',
    });
    expect(started(decision)).toEqual({ release: releaseId(R11), repair: false, judge: 'none' });
    expect(decision.selection).toMatchObject({ current: R12, previous: R11 });
    expect(decision.trash).toEqual([]);
  });

  const refusals: Array<{
    why: string;
    release: ReleaseKey;
    reason: string;
    trash: boolean;
    selection?: Selection;
    marks?: Marks;
    facts?: World;
    keysetFloor?: number;
  }> = [
    { why: 'the intact current release', release: R12, reason: 'already_current', trash: false },
    {
      why: 'a bad release',
      release: R13,
      reason: 'bad',
      trash: true,
      marks: { ...EMPTY_MARKS, bad: [R13] },
    },
    {
      why: 'a release below the floor',
      release: R13,
      reason: 'below_floor',
      trash: false,
      selection: selection({ previous: null }),
      marks: { ...EMPTY_MARKS, floor: 14 },
    },
    {
      why: "a release below the key set's floor",
      release: R13,
      reason: 'below_floor',
      trash: false,
      selection: selection({ previous: null }),
      keysetFloor: 14,
    },
    {
      why: 'a resting release',
      release: R13,
      reason: 'resting',
      trash: false,
      selection: selection({
        counts: [{ release: R13, deferrals: 10, stops: 0, demotions: 0, deviceDemotions: 0 }],
      }),
    },
    {
      why: 'a damaged release',
      release: R13,
      reason: 'damaged',
      trash: true,
      facts: world([R12, ok(R12)], [R13, { check: 'damaged', manifest: null }]),
    },
    {
      why: 'a revoked release',
      release: R13,
      reason: 'revoked',
      trash: false,
      facts: world([R12, ok(R12)], [R13, { check: 'revoked', manifest: null }]),
    },
    {
      why: 'a release the device cannot check now',
      release: R13,
      reason: 'unusable',
      trash: false,
      facts: world([R12, ok(R12)], [R13, { check: 'unusable' }]),
    },
    {
      why: 'a release that is not there',
      release: R13,
      reason: 'absent',
      trash: false,
      facts: world([R12, ok(R12)]),
    },
    {
      why: 'a directory whose manifest is another release',
      release: R13,
      reason: 'damaged',
      trash: true,
      facts: world([R12, ok(R12)], [R13, ok(key(13, 'other'))]),
    },
    {
      why: 'a release that writes a level the running one cannot read',
      release: R13,
      reason: 'state_incompatible',
      trash: false,
      facts: world([R12, ok(R12, { reads: [1] })], [R13, ok(R13, { reads: [1, 2], writes: 2 })]),
    },
    {
      why: 'a release that cannot read the level the running one writes',
      release: R13,
      reason: 'state_incompatible',
      trash: false,
      facts: world(
        [R12, ok(R12, { reads: [1, 2], writes: 2 })],
        [R13, ok(R13, { reads: [1], writes: 1 })],
      ),
    },
    {
      why: 'a release that cannot read the recorded level',
      release: R13,
      reason: 'state_incompatible',
      trash: false,
      selection: selection({ level: 3 }),
      facts: world([R12, ok(R12, { reads: [1, 3] })], [R13, ok(R13, { reads: [1] })]),
    },
  ];

  it.each(refusals)(
    '[B19.2] refuses $why ($reason) and starts the current release again',
    (row) => {
      const decision = ask(row.release, {
        ...(row.selection === undefined ? {} : { selection: row.selection }),
        ...(row.marks === undefined ? {} : { marks: row.marks }),
        ...(row.facts === undefined ? {} : { facts: row.facts }),
        ...(row.keysetFloor === undefined ? {} : { keysetFloor: row.keysetFloor }),
      });
      expect(started(decision)).toEqual({ release: releaseId(R12), repair: false, judge: 'none' });
      expect(decision.selection.trial).toBeNull();
      expect(decision.selection.last).toEqual({
        result: 'rejected',
        sequence: row.release.sequence,
        reason: row.reason,
      });
      expect(decision.trash).toEqual(row.trash ? [releaseId(row.release)] : []);
      expect(decision.events).toContainEqual({
        code: 'request_refused',
        sequence: row.release.sequence,
        reason: row.reason,
      });
    },
  );

  it('a release whose minimum is above its own sequence is refused, and its directory goes', () => {
    // Confirmed, it would raise the floor above itself: the device would refuse what it runs.
    const facts = world([R12, ok(R12)], [R13, ok(R13, { minSequence: 14 })]);
    const { decision } = run(facts, {
      selection: selection(),
      marks: MARKS,
      event: ended(child(R12), { request: requestOf(R13) }),
    });
    expect(started(decision)).toEqual({ release: releaseId(R12), repair: false, judge: 'none' });
    expect(decision.selection.last).toEqual({
      result: 'rejected',
      sequence: 13,
      reason: 'bad_manifest',
    });
    expect(decision.trash).toEqual([releaseId(R13)]);
  });

  it('a request from the factory release is checked against the factory manifest', () => {
    const decision = ask(R13, {
      selection: selection({ current: null, previous: null }),
      running: child(null),
    });
    expect(started(decision).judge).toBe('trial');
    expect(decision.selection.trial?.from).toBeNull();
  });

  it('a request from a factory release whose manifest cannot be read is refused', () => {
    const noManifest: World = new Map([
      [FACTORY, { check: 'damaged', manifest: null }],
      [releaseId(R13), ok(R13)],
    ]);
    const decision = ask(R13, {
      selection: selection({ current: null, previous: null, level: null }),
      running: child(null),
      facts: noManifest,
    });
    expect(decision.selection.last?.reason).toBe('state_incompatible');
  });

  it('an unreadable request is logged and the end is counted as any other', () => {
    const decision = run(facts, {
      selection: selection(),
      marks: EMPTY_MARKS,
      event: ended(child(R12), { request: { kind: 'unreadable', reason: 'checksum_mismatch' } }),
    }).decision;
    expect(codes(decision)).toEqual(['request_unreadable', 'ends_counted', 'started']);
    expect(decision.selection.ends?.count).toBe(1);
  });
});

// -------------------------------------------------------------------------------------------
describe('section 7.2: how a trial ends', () => {
  const facts = world([R12, ok(R12)], [R11, ok(R11)], [R13, ok(R13, { minSequence: 12 })]);
  const inTrial = selection({ trial: { ...trialOf(R13), minSequence: 12 }, level: 1 });
  const marks: Marks = {
    floor: 11,
    confirmed: [{ release: R12, minSequence: 11 }],
    bad: [],
    level: 1,
  };
  const on = (event: LauncherEvent, sel: Selection = inTrial, m: Marks = marks): Decision =>
    run(facts, { selection: sel, marks: m, event }).decision;

  it('confirmed: the marks (release and floor) first, then current becomes previous', () => {
    const decision = on({
      kind: 'verdict',
      child: trialChild(R13),
      verdict: verdictOf(R13, 'confirmed'),
    });
    expect(decision.writeMarks).toBe(true);
    expect(decision.marks.floor).toBe(12);
    expect(decision.marks.confirmed).toContainEqual({ release: R13, minSequence: 12 });
    expect(decision.selection).toMatchObject({
      current: R13,
      previous: R12,
      trial: null,
      pending: null,
    });
    expect(decision.selection.last).toEqual({ result: 'confirmed', sequence: 13, reason: null });
    expect(decision.action).toEqual({ kind: 'continue' });
    expect(decision.trash).toEqual([releaseId(R11)]);
    // A selection write that fails after a healthy trial is tried again; the child keeps running.
    expect(decision.ifWriteFails).toEqual({ kind: 'retry' });
  });

  it('confirmed: the floor never goes down for a release pinned back', () => {
    const high: Marks = { floor: 13, confirmed: [], bad: [], level: null };
    const decision = on(
      { kind: 'verdict', child: trialChild(R13), verdict: verdictOf(R13, 'confirmed') },
      inTrial,
      high,
    );
    expect(decision.marks.floor).toBe(13);
  });

  const clearFailures: Array<{ ending: string; event: LauncherEvent; reason: string }> = [
    {
      ending: 'verdict failed',
      event: {
        kind: 'verdict',
        child: trialChild(R13),
        verdict: verdictOf(R13, 'failed', 'unpaired'),
      },
      reason: 'unpaired',
    },
    { ending: 'the new supervisor exits', event: ended(trialChild(R13)), reason: 'exited' },
    {
      ending: 'the new supervisor is killed by a signal the launcher did not send',
      event: ended(trialChild(R13), { ending: { kind: 'killed', signal: 'SIGKILL' } }),
      reason: 'killed',
    },
    {
      ending: 'the new supervisor hangs',
      event: ended(trialChild(R13), { ending: { kind: 'hung' } }),
      reason: 'hung',
    },
    {
      ending: 'no verdict in 120 s',
      event: { kind: 'no_verdict', child: trialChild(R13) },
      reason: 'no_verdict',
    },
  ];

  describe.each(clearFailures)('$ending', ({ event, reason }) => {
    const rolledBack = on(event);

    it('rolls back to the current release, which judges itself; nothing is bad yet', () => {
      expect(started(rolledBack)).toEqual({
        release: releaseId(R12),
        repair: false,
        judge: 'restored',
      });
      expect(rolledBack.selection.trial).toBeNull();
      expect(rolledBack.selection.pending).toEqual({ release: R13, reason });
      expect(rolledBack.selection.last).toEqual({ result: 'failed', sequence: 13, reason });
      expect(rolledBack.writeMarks).toBe(false);
      expect(rolledBack.trash).toEqual([]);
    });

    it('bad once the restored release passes rules 1 and 2 in its own 100 s', () => {
      const decision = on(
        {
          kind: 'verdict',
          child: child(R12, { kind: 'restored' }),
          verdict: verdictOf(R12, 'confirmed'),
        },
        rolledBack.selection,
      );
      expect(decision.marks.bad).toEqual([R13]);
      expect(decision.writeMarks).toBe(true);
      expect(decision.selection.pending).toBeNull();
      expect(decision.trash).toEqual([releaseId(R13)]);
      expect(decision.action).toEqual({ kind: 'continue' });
    });

    const notHealthy: Array<[string, LauncherEvent]> = [
      [
        'its verdict is failed',
        {
          kind: 'verdict',
          child: child(R12, { kind: 'restored' }),
          verdict: verdictOf(R12, 'failed'),
        },
      ],
      [
        'its verdict is inconclusive',
        {
          kind: 'verdict',
          child: child(R12, { kind: 'restored' }),
          verdict: verdictOf(R12, 'inconclusive'),
        },
      ],
      ['it gives no verdict', { kind: 'no_verdict', child: child(R12, { kind: 'restored' }) }],
      ['it ends', ended(child(R12, { kind: 'restored' }))],
    ];
    it.each(notHealthy)('otherwise (%s) it was the environment: a deferral', (_, next) => {
      const decision = on(next, rolledBack.selection);
      expect(decision.marks.bad).toEqual([]);
      expect(decision.selection.pending).toBeNull();
      expect(decision.selection.last).toEqual({ result: 'environment', sequence: 13, reason });
      expect(decision.selection.counts).toEqual([
        { release: R13, deferrals: 1, stops: 0, demotions: 0, deviceDemotions: 0 },
      ]);
    });

    it('a power cut before the restored verdict judges the restored release again', () => {
      const decision = on({ kind: 'start' }, rolledBack.selection);
      expect(started(decision).judge).toBe('restored');
      expect(decision.selection.pending).toEqual({ release: R13, reason });
    });
  });

  it('a trial whose supervisor could not be started at all is a deferral: nothing of it ran', () => {
    const decision = on(ended(trialChild(R13), { ending: { kind: 'not_started' } }));
    expect(started(decision)).toEqual({ release: releaseId(R12), repair: false, judge: 'none' });
    expect(decision.selection).toMatchObject({ trial: null, pending: null });
    expect(decision.selection.last).toEqual({
      result: 'environment',
      sequence: 13,
      reason: 'not_started',
    });
    expect(countsOf(decision.selection, R13).deferrals).toBe(1);
    expect(decision.writeMarks).toBe(false);
    expect(decision.trash).toEqual([]);
  });

  it('a release marked bad is not kept as the previous one: its directory goes', () => {
    // The display was pinned back: R12 ran and asked for R11, the release before it.
    const pinnedBack = selection({ trial: { ...trialOf(R11), minSequence: 11 } });
    const failed = on(ended(trialChild(R11)), pinnedBack);
    expect(failed.selection).toMatchObject({ previous: R11, pending: { release: R11 } });
    const healthy = on(
      {
        kind: 'verdict',
        child: child(R12, { kind: 'restored' }),
        verdict: verdictOf(R12, 'confirmed'),
      },
      failed.selection,
    );
    expect(healthy.marks.bad).toEqual([R11]);
    expect(healthy.selection).toMatchObject({ current: R12, previous: null });
    expect(healthy.trash).toEqual([releaseId(R11)]);
  });

  it('a healthy verdict of the release that waits for its mark says nothing against itself', () => {
    // CMS-301. The selection on the disk is older than the marks, which call its current release
    // bad: the release that runs in that one's place is the one whose own trial failed.
    const held: Marks = { ...marks, confirmed: [...marks.confirmed], bad: [R12], level: 1 };
    const older = selection({ pending: { release: R11, reason: 'unpaired' } });
    const start = on({ kind: 'start' }, older, held);
    expect(started(start)).toEqual({ release: releaseId(R11), repair: false, judge: 'restored' });
    const healthy = on(
      {
        kind: 'verdict',
        child: child(R11, { kind: 'restored' }),
        verdict: verdictOf(R11, 'confirmed'),
      },
      start.selection,
      held,
    );
    expect(healthy.marks.bad).toEqual([R12]);
    expect(healthy.trash).not.toContain(releaseId(R11));
    // As when the restored release is not healthy: it was the device, a deferral.
    expect(healthy.selection).toMatchObject({
      pending: null,
      last: { result: 'environment', sequence: 11, reason: 'unpaired' },
    });
    expect(countsOf(healthy.selection, R11).deferrals).toBe(1);
  });

  it('only rule 3 missing (inconclusive): rolled back, a deferral, nothing pending', () => {
    const decision = on({
      kind: 'verdict',
      child: trialChild(R13),
      verdict: verdictOf(R13, 'inconclusive'),
    });
    expect(started(decision)).toEqual({ release: releaseId(R12), repair: false, judge: 'none' });
    expect(decision.selection.pending).toBeNull();
    expect(decision.selection.last).toEqual({ result: 'inconclusive', sequence: 13, reason: null });
    expect(decision.selection.counts).toEqual([
      { release: R13, deferrals: 1, stops: 0, demotions: 0, deviceDemotions: 0 },
    ]);
  });

  it('power cut: the next start finds the trial and no stop signal, a deferral', () => {
    const decision = on({ kind: 'start' });
    expect(started(decision).release).toBe(releaseId(R12));
    expect(decision.selection.last?.result).toBe('cut_off');
    expect(decision.selection.counts[0]?.deferrals).toBe(1);
  });

  it('SIGTERM in a trial is a deferral, and never marks the release bad', () => {
    // Design section 13: a UPS or a site's power schedule stops the device in a trial too.
    const first = on({ kind: 'stop', child: trialChild(R13) });
    expect(first.action).toEqual({ kind: 'exit' });
    expect(first.selection.trial).toBeNull();
    expect(first.selection.last).toEqual({ result: 'stopped', sequence: 13, reason: null });
    expect(first.selection.counts).toEqual([
      { release: R13, deferrals: 1, stops: 1, demotions: 0, deviceDemotions: 0 },
    ]);
    expect(first.writeMarks).toBe(false);
    let sel = first.selection;
    for (let stop = 2; stop <= 10; stop += 1) {
      const next = on({ kind: 'stop', child: trialChild(R13) }, { ...sel, trial: inTrial.trial });
      expect(next.marks.bad).toEqual([]);
      expect(next.trash).toEqual([]);
      sel = next.selection;
    }
    // Ten deferrals: it rests, which bounds a release that stops the device itself.
    expect(isResting(sel, R13)).toBe(true);
  });

  it('SIGTERM outside a trial writes nothing', () => {
    const decision = on({ kind: 'stop', child: child(R12) }, selection());
    expect(decision).toMatchObject({
      writeSelection: false,
      writeMarks: false,
      action: { kind: 'exit' },
    });
  });

  it('ten deferrals: the release rests until a request names another target', () => {
    let sel: Selection = inTrial;
    for (let i = 0; i < 10; i += 1)
      sel = on({ kind: 'start' }, { ...sel, trial: inTrial.trial }).selection;
    expect(isResting(sel, R13)).toBe(true);
    const refused = on(ended(child(R12), { request: requestOf(R13) }), sel);
    expect(refused.selection.last?.reason).toBe('resting');
    const facts14 = world([R12, ok(R12)], [R13, ok(R13)], [R14, ok(R14)]);
    const other = run(facts14, {
      selection: refused.selection,
      marks,
      event: ended(child(R12), { request: requestOf(R14) }),
    }).decision;
    expect(started(other).release).toBe(releaseId(R14));
    expect(isResting(other.selection, R13)).toBe(false);
  });

  const ignored: Array<[string, LauncherEvent]> = [
    [
      'a verdict that names another release',
      { kind: 'verdict', child: trialChild(R13), verdict: verdictOf(R14, 'confirmed') },
    ],
    [
      'a verdict naming the factory release from a trial',
      { kind: 'verdict', child: trialChild(R13), verdict: verdictOf(FACTORY, 'confirmed') },
    ],
    [
      'a verdict from a child that is not judged',
      { kind: 'verdict', child: child(R12), verdict: verdictOf(R12, 'confirmed') },
    ],
    [
      'an unreadable verdict',
      {
        kind: 'verdict',
        child: trialChild(R13),
        verdict: { kind: 'unreadable', reason: 'length_mismatch' },
      },
    ],
    ['no verdict from a child that is not judged', { kind: 'no_verdict', child: child(R12) }],
  ];
  it.each(ignored)('%s changes nothing', (_, event) => {
    const decision = on(event);
    expect(decision).toMatchObject({
      writeSelection: false,
      writeMarks: false,
      action: { kind: 'continue' },
      trash: [],
    });
  });

  it('a trial that ends with a request of its own is rolled back; the request is not read', () => {
    const decision = on(ended(trialChild(R13), { request: requestOf(R14) }));
    expect(started(decision).judge).toBe('restored');
    expect(codes(decision)).toContain('request_ignored');
  });
});

// -------------------------------------------------------------------------------------------
// The rules of design section 13, each on the state a device can reach.

describe('a revocation does not strand the release that replaces it', () => {
  const C = key(20);
  const P = key(19);
  const R = key(30);
  // C and P were signed by a key that key set N now revokes; R by the new key.
  const revoked = (release: ReleaseKey, writes: number): ReleaseFacts => ({
    check: 'revoked',
    manifest: {
      sequence: release.sequence,
      manifestHash: release.manifestHash,
      minSequence: release.sequence,
      state: { reads: [2, 3], writes },
    },
  });
  const facts = world(
    [C, revoked(C, 3)],
    [P, revoked(P, 3)],
    [R, ok(R, { reads: [2, 3], writes: 3 })],
  );
  facts.set(FACTORY, factoryOk({ reads: [1], writes: 1 }));
  const sel = selection({ current: C, previous: P, level: 3 });
  const marks: Marks = { floor: 19, confirmed: [], bad: [], level: 3 };

  it('the running release, revoked while it ran, asks for R: the trial starts, judged on its manifest', () => {
    const { decision } = run(facts, {
      selection: sel,
      marks,
      event: ended(child(C), { ranMs: 3_600_000, request: requestOf(R) }),
    });
    expect(started(decision)).toEqual({ release: releaseId(R), repair: false, judge: 'trial' });
    expect(decision.selection.trial?.release).toEqual(R);
    expect(decision.trash).toEqual([]);
  });

  it('a revoked current release is refused at start and kept; a confirmed replacement trashes it', () => {
    const start = run(facts, { selection: sel, marks, event: { kind: 'start' } }).decision;
    // Repair mode (the factory reads level 1 only), with C still the target.
    expect(started(start)).toEqual({ release: FACTORY, repair: true, judge: 'none' });
    expect(start.selection.current).toEqual(C);
    expect(start.selection.currentDamaged).toBe(false);
    expect(start.trash).toEqual([]);
    const trial = run(facts, {
      selection: sel,
      marks,
      event: ended(child(C), { ranMs: 3_600_000, request: requestOf(R) }),
    }).decision;
    const confirmed = run(facts, {
      selection: trial.selection,
      marks: trial.marks,
      event: { kind: 'verdict', child: trialChild(R), verdict: verdictOf(R, 'confirmed') },
    }).decision;
    expect(confirmed.selection.current).toEqual(R);
    expect(new Set(confirmed.trash)).toEqual(new Set([releaseId(C), releaseId(P)]));
  });
});

describe('no dead end in repair mode', () => {
  it('a demotion whose next start would be repair mode is held: the release goes on running', () => {
    const T3 = key(23);
    const T4 = key(24);
    const facts = world(
      [T3, ok(T3, { reads: [2, 3], writes: 2 })],
      [T4, ok(T4, { reads: [2, 3], writes: 3 })],
    );
    let sel = selection({ current: T4, previous: T3, level: 3 });
    const marks: Marks = { ...EMPTY_MARKS, level: 3 };
    const starts: string[] = [];
    let last: Decision | null = null;
    for (const who of [T4, T4, T4, T3, T3, T3, T3, T3]) {
      last = run(facts, {
        selection: sel,
        marks,
        event: ended(child(who), { ranMs: 1_000 }),
      }).decision;
      sel = last.selection;
      starts.push(started(last).release);
    }
    // T4 gave way to T3; T3 has nothing but the factory release, which cannot read level 3.
    expect(starts.slice(2)).toEqual(Array(6).fill(releaseId(T3)));
    expect(last && codes(last)).toContain('demotion_held');
    expect(last?.action).not.toMatchObject({ plan: { repair: true } });
    expect(sel).toMatchObject({ current: T3, previous: null, demoted: T4 });
    // Held at the limit: the next end changes nothing on the disk.
    expect(last?.writeSelection).toBe(false);
    expect(countsOf(sel, T3).demotions).toBe(0);
  });

  it('repair mode may ask for the demoted release: it starts as current, judged on the level only', () => {
    const D = key(15);
    const facts = world([D, ok(D, { reads: [2], writes: 2 })]);
    const sel = selection({ current: null, previous: null, demoted: D, level: 2 });
    const { decision } = run(facts, {
      selection: sel,
      marks: { ...EMPTY_MARKS, level: 2 },
      event: ended(REPAIR_CHILD, { request: requestOf(D) }),
    });
    expect(started(decision)).toEqual({ release: releaseId(D), repair: false, judge: 'none' });
    expect(decision.selection).toMatchObject({ current: D, demoted: null, trial: null });
    expect(codes(decision)).toContain('repaired');
  });

  it('repair mode may ask for a confirmed release; outside repair mode the same request is a trial', () => {
    const facts = world([R13, ok(R13, { reads: [1, 2], writes: 2 })]);
    const marks: Marks = {
      floor: 13,
      confirmed: [{ release: R13, minSequence: 13 }],
      bad: [],
      level: 2,
    };
    const sel = selection({ current: R14, currentDamaged: true, previous: null, level: 2 });
    const repairing = run(facts, {
      selection: sel,
      marks,
      event: ended(REPAIR_CHILD, { request: requestOf(R13) }),
    }).decision;
    expect(started(repairing)).toEqual({ release: releaseId(R13), repair: false, judge: 'none' });
    expect(repairing.selection).toMatchObject({ current: R13, currentDamaged: false });
    const asking = run(facts, {
      selection: sel,
      marks,
      event: ended(child(null), { request: requestOf(R13) }),
    }).decision;
    // The factory release reads level 1 only: not a trial, and refused.
    expect(asking.selection.last?.reason).toBe('state_incompatible');
  });

  // The launcher cannot be changed on a device, and a later supervisor's list of repairs may be
  // wrong: what repair mode starts as the current release, with no trial, is the launcher's to judge.
  describe('repair mode starts only a release that was confirmed and still may run', () => {
    const facts = world([R13, ok(R13, LEVEL_2)]);
    const confirmed = [{ release: R13, minSequence: 11 }];
    const held: Marks = { floor: 11, confirmed, bad: [], level: 2 };
    const ask = (marks: Marks, found = facts, sel: Partial<Selection> = {}): Decision =>
      run(found, {
        selection: selection({ current: null, previous: null, level: 2, ...sel }),
        marks,
        event: ended(REPAIR_CHILD, { request: requestOf(R13) }),
      }).decision;
    const expectRefused = (decision: Decision, reason: string): void => {
      expect(started(decision)).toEqual({ release: FACTORY, repair: true, judge: 'none' });
      expect(decision.selection).toMatchObject({ current: null, trial: null });
      expect(decision.selection.last).toEqual({ result: 'rejected', sequence: 13, reason });
    };

    it('starts it when it is confirmed, good, at the floor or above and reads the level', () => {
      expect(started(ask(held)).release).toBe(releaseId(R13));
      expect(started(ask({ ...held, floor: 13 })).release).toBe(releaseId(R13));
    });

    it('refuses a confirmed one that is marked bad, and its directory goes', () => {
      const decision = ask({ ...held, bad: [R13] });
      expectRefused(decision, 'bad');
      expect(decision.trash).toEqual([releaseId(R13)]);
    });

    it('refuses a confirmed one below the floor, and a demoted one below it', () => {
      expectRefused(ask({ ...held, floor: 14 }), 'below_floor');
      expectRefused(ask({ ...held, floor: 14 }, facts, { demoted: R13 }), 'below_floor');
    });

    it('refuses a confirmed one that cannot read the recorded level', () => {
      const old = world([R13, ok(R13, { reads: [1], writes: 1 })]);
      expectRefused(ask(held, old), 'state_incompatible');
    });

    it('refuses one that no trial confirmed', () => {
      expectRefused(ask({ ...held, confirmed: [] }), 'state_incompatible');
    });
  });

  it('a fallback that asks for the current release it runs in place of starts it, not a trial', () => {
    // The current release could not be checked at start (a read failed); now it passes.
    const facts = world([R12, ok(R12)], [R11, ok(R11)]);
    const { decision } = run(facts, {
      selection: selection(),
      marks: MARKS,
      event: ended(child(R11), { request: requestOf(R12) }),
    });
    expect(started(decision)).toEqual({ release: releaseId(R12), repair: false, judge: 'none' });
    expect(decision.selection.trial).toBeNull();
  });

  it('factoryFallback: repair mode when the factory release cannot read the level known', () => {
    expect(factoryFallback(factoryOk({ reads: [1] }), 2)).toEqual({
      release: FACTORY,
      repair: true,
      judge: { kind: 'none' },
    });
    expect(factoryFallback(factoryOk({ reads: [1] }), null).repair).toBe(false);
    expect(factoryFallback({ check: 'damaged', manifest: null }, 1).repair).toBe(true);
  });
});

// CMS-313. The floor in force is the higher of the marks' and the key set's. A release below it was
// withdrawn: no start runs it in the place of another, and the release that raised the floor above it
// has nothing behind it but the factory release.
describe.each([
  ['the marks', { ...MARKS, floor: 12 }, {}],
  ['the key set', { ...MARKS, floor: 11 }, { keysetFloor: 12 }],
])(
  '[B19.2] a release below the floor of %s is never started as the fallback',
  (_of, marks, held) => {
    const whole = [R11, ok(R11, LEVEL_2)] as const;
    const decideOn = (
      twelve: ReleaseFacts,
      event: LauncherEvent,
      sel: Selection = selection(),
      more: Partial<Marks> = {},
    ): Decision =>
      run(world([R12, twelve], [...whole]), {
        selection: sel,
        marks: { ...marks, ...more },
        ...held,
        event,
      }).decision;
    const skipped = { code: 'release_skipped', sequence: 11, reason: 'below_floor' };
    const factory = { release: FACTORY, repair: false, judge: 'none' };
    const inRepair = { ...factory, repair: true };

    it('a damaged current release stays the target, and the factory release runs', () => {
      const decision = decideOn({ check: 'damaged', manifest: null }, { kind: 'start' });
      expect(started(decision)).toEqual(factory);
      expect(decision.selection).toMatchObject({
        current: R12,
        currentDamaged: true,
        previous: null,
      });
      expect(decision.trash.toSorted()).toEqual([R11, R12].map(releaseId));
      expect(decision.events).toContainEqual(skipped);
    });

    it.each<[string, ReleaseFacts]>([
      ['damaged', { check: 'damaged', manifest: null }],
      ['not readable', { check: 'unusable' }],
      ['under a revoked key', { check: 'revoked', manifest: null }],
    ])(
      'a current release that is %s: repair mode, where the factory release cannot read the state',
      (_what, twelve) => {
        const decision = decideOn(twelve, { kind: 'start' }, selection({ level: 2 }), { level: 2 });
        expect(started(decision)).toEqual(inRepair);
        expect(repairTarget(decision.selection)).toEqual(R12);
      },
    );

    const threeEnds = (sel: Selection, more: Partial<Marks> = {}): Decision => {
      let last = decideOn(ok(R12, LEVEL_2), { kind: 'start' }, sel, more);
      for (let end = 0; end < LIMITS.endsBeforeDemotion; end += 1) {
        expect(started(last).release).toBe(releaseId(R12));
        last = decideOn(ok(R12, LEVEL_2), ended(child(R12)), last.selection, more);
      }
      return last;
    };
    it('a current release that keeps ending goes on being started, where the factory release cannot read the state', () => {
      const last = threeEnds(selection({ level: 2 }), { level: 2 });
      expect(started(last).release).toBe(releaseId(R12));
      expect(last.selection).toMatchObject({ current: R12, previous: null, demoted: null });
      expect(codes(last)).toContain('demotion_held');
    });
    it('and gives way to the factory release where that one can', () => {
      const facts = world([R12, ok(R12)], [R11, ok(R11)]);
      let sel = selection();
      let last: Decision | null = null;
      for (let end = 0; end < LIMITS.endsBeforeDemotion; end += 1) {
        last = run(facts, { selection: sel, marks, ...held, event: ended(child(R12)) }).decision;
        sel = last.selection;
      }
      expect(last && started(last)).toEqual(factory);
      expect(sel).toMatchObject({ current: null, previous: null, demoted: R12 });
    });

    it('a current release that the marks call bad gives its place to the factory release', () => {
      const decision = decideOn(ok(R12), { kind: 'start' }, selection(), { bad: [R12] });
      expect(started(decision)).toEqual(factory);
      expect(decision.selection).toMatchObject({ current: null, previous: null });
    });

    it('a release that is confirmed keeps none behind it: the directory of the one before it goes', () => {
      const asTrial = selection({
        current: R11,
        previous: null,
        trial: { ...trialOf(R12, R11), minSequence: marks.floor },
      });
      const decision = run(world([R12, ok(R12)], [R11, ok(R11)]), {
        selection: asTrial,
        marks: MARKS,
        ...held,
        event: {
          kind: 'verdict',
          child: trialChild(R12),
          verdict: verdictOf(R12, 'confirmed'),
        },
      }).decision;
      expect(decision.action).toEqual({ kind: 'continue' });
      expect(decision.marks.floor).toBe(marks.floor);
      expect(decision.selection).toMatchObject({ current: R12, previous: null });
      expect(decision.trash).toEqual([releaseId(R11)]);
      expect(decision.events).toContainEqual(skipped);
    });

    it('a release that repair mode starts again keeps none behind it either', () => {
      const decision = decideOn(
        ok(R12, LEVEL_2),
        ended(REPAIR_CHILD, { request: requestOf(R12) }),
        selection({ current: null, previous: R11, demoted: R12, level: 2 }),
        { level: 2 },
      );
      expect(started(decision).release).toBe(releaseId(R12));
      expect(decision.selection).toMatchObject({ current: R12, previous: null, demoted: null });
    });

    it('repair mode may not start it, though it is the release last demoted or a confirmed one', () => {
      const confirmed = [{ release: R11, minSequence: 11 }];
      for (const [sel, more] of [
        [{ demoted: R11 }, {}],
        [{}, { confirmed }],
      ] as const) {
        const decision = decideOn(
          { check: 'unusable' },
          ended(REPAIR_CHILD, { request: requestOf(R11) }),
          selection({ previous: null, level: 2, ...sel }),
          { level: 2, ...more },
        );
        expect(started(decision)).toEqual(inRepair);
        expect(decision.selection.last).toMatchObject({
          result: 'rejected',
          reason: 'below_floor',
        });
      }
    });

    it('with the selection lost, a confirmed release below it does not stand in for the highest one', () => {
      const decision = run(world([R12, { check: 'unusable' }], [...whole]), {
        selection: null,
        marks: {
          ...marks,
          level: 2,
          confirmed: [R11, R12].map((release) => ({ release, minSequence: 11 })),
        },
        ...held,
        event: { kind: 'start' },
      }).decision;
      expect(started(decision)).toEqual(inRepair);
      expect(repairTarget(decision.selection)).toEqual(R12);
      expect(decision.selection.previous).toBeNull();
    });
  },
);

it("[B19.2] with the selection lost and the highest confirmed release bad, one below the marks' floor is not started", () => {
  // The floor is 12's own, and a bad mark does not lower it (RES-181).
  const { decision } = run(world([R11, ok(R11, LEVEL_2)]), {
    selection: null,
    marks: {
      floor: 12,
      confirmed: [R11, R12].map((release) => ({ release, minSequence: release.sequence })),
      bad: [R12],
      level: 2,
    },
    event: { kind: 'start' },
  });
  expect(started(decision)).toEqual({ release: FACTORY, repair: true, judge: 'none' });
  expect(decision.selection.current).toBeNull();
  expect(decision.writeSelection).toBe(false);
});

describe('what the floor does not stop (CMS-313)', () => {
  it('a previous release at the floor is the fallback as before', () => {
    const { decision } = run(world([R11, ok(R11)]), {
      selection: selection(),
      marks: { ...MARKS, floor: 11 },
      keysetFloor: 11,
      event: { kind: 'start' },
    });
    expect(started(decision).release).toBe(releaseId(R11));
    expect(decision.writeSelection).toBe(false);
  });

  // A key set raised its floor over the release that runs: that one stays until another is confirmed.
  const keysetFloor = 13;
  const facts = world([R12, ok(R12, LEVEL_2)], [R11, ok(R11, LEVEL_2)], [R13, ok(R13, LEVEL_2)]);
  const marks: Marks = {
    floor: 11,
    confirmed: [R11, R12].map((release) => ({ release, minSequence: 11 })),
    bad: [],
    level: 2,
  };
  const of12 = { release: releaseId(R12), repair: false, judge: 'none' };
  const on = (event: LauncherEvent, sel: Selection | null, found: World = facts): Decision =>
    run(found, { selection: sel, marks, keysetFloor, event }).decision;

  it("the current release, below the key set's floor alone: it starts, with nothing behind it", () => {
    const decision = on({ kind: 'start' }, selection({ level: 2 }));
    expect(started(decision)).toEqual(of12);
    expect(decision.selection).toMatchObject({ current: R12, previous: null });
    expect(decision.trash).toEqual([releaseId(R11)]);
  });

  it('it takes the screen back from a trial that failed', () => {
    const decision = on(
      { kind: 'verdict', child: trialChild(R13), verdict: verdictOf(R13, 'failed') },
      selection({ level: 2, trial: trialOf(R13) }),
    );
    expect(started(decision).release).toBe(releaseId(R12));
  });

  it('repair mode starts it again once it is whole', () => {
    const decision = on(
      ended(REPAIR_CHILD, { request: requestOf(R12) }),
      selection({ level: 2, previous: null, currentDamaged: true }),
    );
    expect(started(decision)).toEqual(of12);
    expect(codes(decision)).not.toContain('request_refused');
  });

  it('with the selection lost, the highest confirmed release stands for it, and no other', () => {
    expect(started(on({ kind: 'start' }, null))).toEqual(of12);
    const without = on({ kind: 'start' }, null, world([R11, ok(R11, LEVEL_2)]));
    expect(started(without)).toEqual({ release: FACTORY, repair: true, judge: 'none' });
    expect(repairTarget(without.selection)).toEqual(R12);
  });

  it("but one below the marks' floor is older than the marks: the release they confirmed runs, on the higher level", () => {
    const { decision } = run(facts, {
      selection: selection({ current: R11, previous: null, level: 3 }),
      marks: { ...marks, floor: 12 },
      event: { kind: 'start' },
    });
    expect(codes(decision)).toContain('selection_lost');
    expect(decision.selection).toMatchObject({ current: R12, previous: null, level: 3 });
  });
});

describe('a refused request is an end, and an unchanged selection is not written', () => {
  it('a supervisor that asks for its own release at every start is demoted', () => {
    const facts = world([R12, ok(R12)], [R11, ok(R11)]);
    let sel = selection();
    const decisions: Decision[] = [];
    for (let i = 0; i < 3; i += 1) {
      const { decision } = run(facts, {
        selection: sel,
        marks: MARKS,
        event: ended(child(R12), { ranMs: 500, request: requestOf(R12) }),
      });
      decisions.push(decision);
      sel = decision.selection;
    }
    expect(decisions.map((d) => d.selection.ends?.count ?? 0)).toEqual([1, 2, 0]);
    expect(started(decisions[2] as Decision).release).toBe(releaseId(R11));
    expect(sel).toMatchObject({ current: R11, demoted: R12 });
  });

  it('the same refusal again, while a demotion is held, writes nothing', () => {
    const facts = world([R12, ok(R12, { reads: [2], writes: 2 })]);
    const sel = selection({
      previous: null,
      level: 2,
      ends: { release: releaseId(R12), count: 3, faults: 0 },
      last: { result: 'rejected', sequence: 12, reason: 'already_current' },
    });
    const { decision } = run(facts, {
      selection: sel,
      marks: { ...EMPTY_MARKS, level: 2 },
      event: ended(child(R12), { ranMs: 500, request: requestOf(R12) }),
    });
    expect(codes(decision)).toContain('demotion_held');
    expect(decision.writeSelection).toBe(false);
    expect(decision.writeMarks).toBe(false);
  });
});

describe('a trial raises the level in the marks before it starts', () => {
  it('the marks are written with the new level, so a lost selection keeps it', () => {
    const facts = world(
      [R12, ok(R12, { reads: [1, 2] })],
      [R13, ok(R13, { reads: [1, 2], writes: 2 })],
    );
    const { decision } = run(facts, {
      selection: selection(),
      marks: MARKS,
      event: ended(child(R12), { request: requestOf(R13) }),
    });
    expect(started(decision).judge).toBe('trial');
    expect(decision.marks.level).toBe(2);
    expect(decision.writeMarks).toBe(true);
  });
});

// -------------------------------------------------------------------------------------------
describe('mergeMarks', () => {
  it('is the highest floor and the union of both lists', () => {
    const a: Marks = {
      floor: 12,
      confirmed: [{ release: R12, minSequence: 12 }],
      bad: [R13],
      level: 2,
    };
    const b: Marks = {
      floor: 9,
      confirmed: [{ release: R11, minSequence: 9 }],
      bad: [R10],
      level: 3,
    };
    const merged = mergeMarks(a, b);
    expect(merged.floor).toBe(12);
    expect(merged.level).toBe(3);
    expect(mergeMarks(a, EMPTY_MARKS).level).toBe(2);
    expect(merged.confirmed.map((m) => m.release)).toEqual([R11, R12]);
    expect(merged.bad).toEqual([R10, R13]);
    expect(mergeMarks(merged, merged)).toEqual(merged);
  });
});

describe('the rules the other frozen files take from the selection', () => {
  it('the state rule holds both ways (section 7.3)', () => {
    const one = { reads: [1], writes: 1 };
    const both = { reads: [1, 2], writes: 1 };
    const two = { reads: [1, 2], writes: 2 };
    expect(statesCompatible(one, both)).toBe(true);
    expect(statesCompatible(both, two)).toBe(true);
    // `one` cannot read level 2, so `two` may not replace it.
    expect(statesCompatible(one, two)).toBe(false);
    expect(statesCompatible(two, one)).toBe(false);
  });

  it('a release is named `<sequence>-<hash12>`, and only such a name or `factory` is an id', () => {
    const id = releaseId(R12);
    expect(id).toBe(`12-${R12.manifestHash.slice(0, 12)}`);
    expect(sequenceOfId(id)).toBe(12);
    expect(releaseId(null)).toBe(FACTORY);
    expect(isReleaseId(id)).toBe(true);
    expect(isReleaseId(FACTORY)).toBe(true);
    for (const name of ['', '../x', '.trash-12', '012-0123456789ab', '12-0123456789AB', `${id}0`]) {
      expect(isReleaseId(name)).toBe(false);
      expect(sequenceOfId(name)).toBeNull();
    }
  });

  it('a selection names every release with a role, but not a damaged current one', () => {
    const sel = selection({
      current: R12,
      previous: R11,
      demoted: R10,
      trial: trialOf(R13),
      pending: { release: R14, reason: 'exited' },
    });
    expect(namedBy(sel)).toEqual(new Set([R12, R11, R10, R13, R14].map((k) => releaseId(k))));
    expect(namedBy({ ...sel, currentDamaged: true }).has(releaseId(R12))).toBe(false);
    expect(namedBy(EMPTY_SELECTION)).toEqual(new Set());
  });
});
