import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DEVICE_FAULT,
  EMPTY_MARKS,
  EMPTY_SELECTION,
  FACTORY,
  LIMITS,
  releaseId,
  repairTarget,
  type Child,
  type Decision,
  type LauncherEvent,
  type Marks,
  type Selection,
} from './selection.ts';
import {
  applyFault,
  codes,
  eventOf,
  fallbackCaseArb,
  fallbackOf,
  run,
  started,
  stepsArb,
  worldCaseArb,
  worldOf,
  type World,
} from './selection.test-support.ts';

// The launcher's choice (selection.ts) over random runs of events, with the device's own faults
// between them (docs/linux-player-update-design.md, sections 2, 6 and 7.2). D11: every run draws
// a fresh seed, and a failure prints the seed and the shrunk counterexample. A counterexample is
// committed in selection.test.ts as a plain example test with its fix, never as a seed or path.

/** Shorter counts, so random runs reach a rest and a second demotion. */
const SHORT_LIMITS = { ...LIMITS, deferralsBeforeRest: 3, endsBeforeDemotion: 2 };

/** A launcher with perfect writes, driven by the events of a run. */
class Device {
  selection: Selection | null = null;
  marks: Marks | null = null;
  child: Child | null = null;
  readonly facts: World;

  constructor(facts: World) {
    this.facts = facts;
  }

  send(event: LauncherEvent): Decision {
    const { decision } = run(this.facts, {
      selection: this.selection,
      marks: this.marks,
      event,
      limits: SHORT_LIMITS,
    });
    if (decision.writeMarks) this.marks = decision.marks;
    this.selection = decision.selection;
    for (const id of decision.trash) this.facts.delete(id);
    if (decision.action.kind === 'start') {
      const { plan } = decision.action;
      this.child = { release: plan.release, judge: plan.judge, repair: plan.repair };
    } else if (decision.action.kind === 'exit') {
      this.child = null;
    }
    return decision;
  }
}

/**
 * Every kind of ending the runs must reach between them: a generator that misses one is too
 * narrow, and the properties below would hold of a launcher that never gets there.
 */
const ENDINGS = [
  'trial_started',
  'trial_confirmed',
  'trial_failed',
  'trial_inconclusive',
  'trial_stopped',
  'trial_cut_off',
  'restored_healthy',
  'environment',
  'release_marked_bad',
  'release_demoted',
  'release_resting',
  'request_refused',
  'repair_mode',
  'selection_lost',
  // Not event codes: what the runs must also reach for the properties to mean something.
  'demoted',
  'demoted_by_device',
  'request_in_repair_mode',
];

describe('the launcher over random runs of events', () => {
  // About 2 s in a full unit run, and 5 s beside a second one: past Vitest's default limit.
  const LONG = { timeout: 30_000 };

  it(
    'the floor and the level never go down, the marks only grow, a bad release never starts',
    LONG,
    () => {
      // Every event code the runs produced, to show they reach every ending.
      const seen = new Set<string>();
      fc.assert(
        fc.property(worldCaseArb, stepsArb, (worldCase, steps) => {
          const device = new Device(worldOf(worldCase));
          // Some runs start from lost files with installed releases.
          if (worldCase.lostFiles) device.selection = { ...EMPTY_SELECTION, level: 1 };
          const everBad = new Set<string>();
          for (const step of steps) {
            if (step.fault !== null) applyFault(step.fault, device.facts);
            const before = device.marks ?? EMPTY_MARKS;
            const factsBefore = new Map(device.facts);
            const endsBefore = device.selection?.ends ?? null;
            const event = eventOf(step.event, device.child);
            const decision = device.send(event);
            for (const code of codes(decision)) seen.add(code);
            // A demotion marks a release bad only when every end counted was its own exit.
            if (
              decision.events.some((e) => e.code === 'release_marked_bad' && e.reason === 'demoted')
            ) {
              expect(event.kind === 'ended' && event.ending.kind === 'exited').toBe(true);
              expect(endsBefore?.faults ?? 0).toBe(0);
            }
            if (decision.events.some((e) => e.code === 'release_demoted')) {
              seen.add(
                decision.selection.last?.reason === DEVICE_FAULT ? 'demoted_by_device' : 'demoted',
              );
            }
            if (event.kind === 'ended' && event.child.repair && event.request.kind === 'note') {
              seen.add('request_in_repair_mode');
            }
            const after = device.marks ?? EMPTY_MARKS;
            // The floor and the level never decrease; the lists only grow.
            expect(after.floor).toBeGreaterThanOrEqual(before.floor);
            expect(after.level ?? 0).toBeGreaterThanOrEqual(before.level ?? 0);
            const sel0 = device.selection;
            if (sel0?.level !== null && sel0?.level !== undefined && after.level !== null) {
              expect(after.level).toBeGreaterThanOrEqual(sel0.level);
            }
            for (const mark of before.confirmed) expect(after.confirmed).toContainEqual(mark);
            for (const bad of before.bad) expect(after.bad).toContainEqual(bad);
            for (const bad of after.bad) everBad.add(releaseId(bad));
            // A bad release is never started.
            if (decision.action.kind === 'start') {
              expect(everBad.has(decision.action.plan.release)).toBe(false);
              // Repair mode is the factory release's only, and always has a target to fetch.
              if (decision.action.plan.repair) {
                expect(decision.action.plan.release).toBe(FACTORY);
                expect(repairTarget(decision.selection)).not.toBeNull();
              }
            }
            // Nothing the next selection still names is trashed, but a damaged current release. A
            // release the device could not check, or whose key is revoked, is trashed only when it
            // is bad or a confirmed release replaced it: never for the device's fault.
            const sel = decision.selection;
            for (const id of decision.trash) {
              const check = factsBefore.get(id)?.check;
              if (check === 'unusable' || check === 'revoked') {
                const bad = after.bad.some((k) => releaseId(k) === id);
                expect(bad || codes(decision).includes('trial_confirmed')).toBe(true);
              }
              const named = [
                sel.previous,
                sel.demoted,
                sel.trial?.release ?? null,
                sel.pending?.release ?? null,
                sel.currentDamaged ? null : sel.current,
              ];
              expect(named.filter((k) => k !== null).map((k) => releaseId(k))).not.toContain(id);
            }
            // A trial runs only under a trial judge, and the selection names it.
            if (decision.action.kind === 'start' && decision.action.plan.judge.kind === 'trial') {
              expect(sel.trial && releaseId(sel.trial.release)).toBe(decision.action.plan.release);
            }
          }
        }),
        // The rarest ending, repair mode, comes in about 1.5 runs in 100 (measured over 3,000
        // runs): at 1,500 runs a pass that never reaches it is a chance of about 1 in 10^9, so the
        // check below does not flake.
        { numRuns: 1_500 },
      );
      expect(ENDINGS.filter((code) => !seen.has(code))).toEqual([]);
    },
  );

  it('the factory release is always the final fallback', () => {
    fc.assert(
      fc.property(fallbackCaseArb, (fallback) => {
        const { facts, selection } = fallbackOf(fallback);
        const { decision } = run(facts, {
          selection,
          marks: fallback.marksLost ? null : EMPTY_MARKS,
          event: { kind: 'start' },
        });
        expect(started(decision).release).toBe(FACTORY);
      }),
    );
  });
});
