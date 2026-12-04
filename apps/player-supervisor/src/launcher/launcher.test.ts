// The launcher's process logic (launcher.ts) with a clock the test moves and children that are
// not processes, over real files: what the process tests cannot time or cannot cause. A hang and
// its two signals at the design's own limits; a verdict written just before the child ends; a
// write that fails (retried after a healthy trial; no trial without its selection); a child the
// launcher replaced, whose end is not counted; and a stop signal that reached the child first.
// Then the amendments of design section 13: faults of the device never stop the launcher, the
// backoff between starts, a child that cannot be stopped, the trial's grace before its end is
// decided on, and the trial limits a key set raises.
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeRequest, writeVerdict } from '../update/notes.ts';
import { readMarks, readSelection, writeMarks, writeSelection } from '../update/selection-files.ts';
import type { ReleaseKey, Selection, StartPlan } from '../update/selection.ts';
import type { SpawnedChild } from './child.ts';
import { limitsOf, loadLauncherConfig, TIMING } from './config.ts';
import { Launcher, type Clock } from './launcher.ts';
import {
  install,
  makeRig,
  writeDataKeySet,
  writeState,
  type Installed,
  type Rig,
} from './launcher.test-support.ts';

class ManualClock implements Clock {
  private time = 0;
  private readonly timers = new Set<{ at: number; run: () => void }>();

  now(): number {
    return this.time;
  }

  after(ms: number, run: () => void): () => void {
    const timer = { at: this.time + ms, run };
    this.timers.add(timer);
    return () => this.timers.delete(timer);
  }

  /** When the next timer falls due, or null when none waits. */
  nextDue(): number | null {
    const times = [...this.timers].map((t) => t.at);
    return times.length === 0 ? null : Math.min(...times);
  }

  /** Moves the time on, running each timer that falls due, in order. */
  advance(ms: number): void {
    const end = this.time + ms;
    for (;;) {
      const due = [...this.timers].filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (due === undefined) break;
      this.timers.delete(due);
      this.time = due.at;
      due.run();
    }
    this.time = end;
  }
}

class FakeChild implements SpawnedChild {
  readonly signals: string[] = [];
  private listener: ((code: number | null, signal: string | null) => void) | null = null;
  private ended = false;
  readonly plan: StartPlan;
  readonly env: Record<string, string>;
  /** Exit at SIGTERM, as the supervisor does; a hung child does not. */
  stopsOnSigterm = true;
  /** Not even SIGKILL ends it: a process stuck in the kernel on a failing card. */
  unkillable = false;
  /** The launcher's clock when it was started. */
  startedAt = 0;

  constructor(plan: StartPlan, env: Record<string, string>) {
    this.plan = plan;
    this.env = env;
  }

  kill(signal: 'SIGTERM' | 'SIGKILL'): void {
    this.signals.push(signal);
    if (this.unkillable) return;
    if (signal === 'SIGKILL' || this.stopsOnSigterm) this.exit(null, signal);
  }

  onExit(listener: (code: number | null, signal: string | null) => void): void {
    this.listener = listener;
  }

  exit(code: number | null, signal: string | null = null): void {
    if (this.ended) return;
    this.ended = true;
    queueMicrotask(() => this.listener?.(code, signal));
  }
}

interface Harness {
  readonly rig: Rig;
  readonly clock: ManualClock;
  readonly children: FakeChild[];
  readonly lines: Record<string, unknown>[];
  readonly exits: number[];
  readonly launcher: Launcher;
  answering: boolean;
  failSelection: boolean;
  /** Spawns that throw before one succeeds. */
  failSpawns: number;
  /** The child started last. */
  child(): FakeChild;
  logged(event: string, fields?: Record<string, unknown>): boolean;
}

const rigs: Rig[] = [];
afterEach(async () => {
  for (const rig of rigs.splice(0)) await rm(rig.dir, { recursive: true, force: true });
});

async function harness(rig: Rig): Promise<Harness> {
  const config = loadLauncherConfig(
    {
      TINNOX_LAUNCHER_DATA_ROOT: rig.dataRoot,
      TINNOX_LAUNCHER_TRUST_DIR: rig.trustDir,
      TINNOX_LAUNCHER_FACTORY_DIR: rig.factoryDir,
      TINNOX_LAUNCHER_PRODUCT: 'player-device-linux',
      TINNOX_LAUNCHER_ENVIRONMENT: 'https://api.example.test',
    },
    process.execPath,
  );
  const { limits, timing } = limitsOf(null);
  const children: FakeChild[] = [];
  const lines: Record<string, unknown>[] = [];
  const exits: number[] = [];
  const clock = new ManualClock();
  const state = { answering: true, failSelection: false, failSpawns: 0 };
  const launcher = new Launcher({
    config,
    limits,
    timing,
    clock,
    log: (event, fields = {}) => lines.push({ event, ...fields }),
    spawn: (plan, env) => {
      if (state.failSpawns > 0) {
        state.failSpawns -= 1;
        throw new Error('no process');
      }
      const child = new FakeChild(plan, env);
      child.startedAt = clock.now();
      children.push(child);
      return child;
    },
    probe: async () => state.answering,
    exit: (code) => exits.push(code),
    writes: {
      writeMarks,
      writeSelection: async (dir: string, selection: Selection) => {
        if (state.failSelection) throw Object.assign(new Error('no space'), { code: 'ENOSPC' });
        await writeSelection(dir, selection);
      },
    },
    mounts: join(rig.dir, 'no-mounts'),
  });
  const logged = (event: string, fields: Record<string, unknown> = {}) =>
    lines.some(
      (line) =>
        line['event'] === event &&
        Object.entries(fields).every(([key, value]) => line[key] === value),
    );
  return Object.assign(state, {
    rig,
    clock,
    children,
    lines,
    exits,
    launcher,
    logged,
    child: () => {
      const last = children.at(-1);
      if (last === undefined) throw new Error('no child started');
      return last;
    },
  });
}

/** Release 12 current (11 before it), 13 installed, and the launcher running 12. */
async function runningTwelve(
  setup: (rig: Rig) => Promise<void> = async () => undefined,
): Promise<Harness & { r11: Installed; r12: Installed; r13: Installed }> {
  const rig = await makeRig();
  rigs.push(rig);
  const r11 = await install(rig, 11);
  const r12 = await install(rig, 12);
  const r13 = await install(rig, 13, { minSequence: 12 });
  await writeState(rig, { current: r12.key, previous: r11.key }, [r11.key, r12.key]);
  await setup(rig);
  const h = await harness(rig);
  h.launcher.start();
  await vi.waitFor(() => expect(h.children).toHaveLength(1));
  expect(h.child().plan).toEqual({ release: r12.id, repair: false, judge: { kind: 'none' } });
  return Object.assign(h, { r11, r12, r13 });
}

const BASELINE = {
  registration: { stored: true, id: 'reg-1' },
  publication: { stored: true },
  alive: 'playing',
  unreadable: [],
};

/** Step S1 by the running child, then the trial of `key`. */
async function askFor(h: Harness, key: ReleaseKey): Promise<FakeChild> {
  const count = h.children.length;
  await writeRequest(h.rig.updateDir, { release: key, baseline: BASELINE });
  h.child().exit(0);
  // The child that ran did not end long ago: the trial starts after the start gap.
  await vi.waitFor(() => expect(h.logged('trial_started', { sequence: key.sequence })).toBe(true));
  h.clock.advance(TIMING.startGapMs);
  await vi.waitFor(() => expect(h.children).toHaveLength(count + 1));
  expect(h.child().plan.judge.kind).toBe('trial');
  return h.child();
}

describe('the launcher, with a clock of its own', () => {
  it('kills a child whose health route stops answering for 60 s: SIGTERM, then SIGKILL after 10 s', async () => {
    const h = await runningTwelve();
    h.answering = false;
    h.child().stopsOnSigterm = false;
    for (let second = 10; second < 60; second += 10) {
      h.clock.advance(10_000);
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(h.child().signals).toEqual([]);
    h.clock.advance(10_000);
    await vi.waitFor(() => expect(h.child().signals).toEqual(['SIGTERM']));
    expect(h.logged('child_hung', { silentMs: 60_000 })).toBe(true);
    h.clock.advance(9_999);
    expect(h.child().signals).toEqual(['SIGTERM']);
    h.clock.advance(1);
    expect(h.child().signals).toEqual(['SIGTERM', 'SIGKILL']);
    // A hang is an end: counted, and the release started again.
    await vi.waitFor(() => expect(h.logged('ends_counted', { count: 1, sequence: 12 })).toBe(true));
    h.answering = true;
    h.clock.advance(TIMING.startGapMs);
    await vi.waitFor(() => expect(h.children).toHaveLength(2));
    expect((await readSelection(h.rig.updateDir)).selection?.ends).toEqual({
      release: h.r12.id,
      count: 1,
    });
  });

  it('reads a verdict the trial wrote just before it ended before the end itself', async () => {
    const h = await runningTwelve();
    const trial = await askFor(h, h.r13.key);
    await writeVerdict(h.rig.updateDir, { release: h.r13.key, result: 'confirmed', reason: null });
    trial.exit(1);
    await vi.waitFor(() => expect(h.logged('child_exited', { code: 1 })).toBe(true));
    h.clock.advance(TIMING.trialExitGraceMs);
    await vi.waitFor(() => expect(h.logged('ends_counted', { sequence: 13 })).toBe(true));
    expect(h.logged('trial_confirmed', { sequence: 13 })).toBe(true);
    expect(h.logged('trial_failed')).toBe(false);
    expect((await readSelection(h.rig.updateDir)).selection).toMatchObject({
      current: h.r13.key,
      previous: h.r12.key,
    });
  });

  it('after a healthy trial, writes the selection again every 10 s while the child runs, and trashes only then', async () => {
    const h = await runningTwelve();
    const trial = await askFor(h, h.r13.key);
    h.failSelection = true;
    await writeVerdict(h.rig.updateDir, { release: h.r13.key, result: 'confirmed', reason: null });
    h.clock.advance(TIMING.verdictPollMs);
    await vi.waitFor(() => expect(h.logged('trial_confirmed')).toBe(true));
    expect(h.logged('write_failed', { file: 'selection', code: 'ENOSPC' })).toBe(true);
    // The marks are written; the selection on the disk still holds the trial, so release 11,
    // which the new selection no longer names, stays where it is.
    expect((await readMarks(h.rig.updateDir)).marks?.floor).toBe(12);
    expect((await readSelection(h.rig.updateDir)).selection?.trial?.release).toEqual(h.r13.key);
    expect(await readdir(h.rig.releasesDir)).toContain(h.r11.id);

    h.clock.advance(10_000);
    await vi.waitFor(() =>
      expect(h.lines.filter((line) => line['event'] === 'write_failed')).toHaveLength(2),
    );
    h.failSelection = false;
    h.clock.advance(10_000);
    await vi.waitFor(() => expect(h.logged('write_retried')).toBe(true));
    await vi.waitFor(() => expect(h.logged('release_trashed', { sequence: 11 })).toBe(true));
    expect((await readSelection(h.rig.updateDir)).selection).toMatchObject({
      current: h.r13.key,
      previous: h.r12.key,
      trial: null,
    });
    expect(trial.signals).toEqual([]);
    expect(h.children).toHaveLength(2);
  });

  it('starts no trial whose selection cannot be written: the release that asked runs again', async () => {
    const h = await runningTwelve();
    h.failSelection = true;
    await writeRequest(h.rig.updateDir, { release: h.r13.key, baseline: BASELINE });
    h.child().exit(0);
    await vi.waitFor(() => expect(h.logged('decision_not_written')).toBe(true));
    h.clock.advance(TIMING.startGapMs);
    await vi.waitFor(() => expect(h.children).toHaveLength(2));
    expect(h.child().plan).toEqual({ release: h.r12.id, repair: false, judge: { kind: 'none' } });
    expect((await readSelection(h.rig.updateDir)).selection?.trial).toBeNull();
    // The request is gone: the supervisor asks again at its next window.
    expect(await readdir(h.rig.updateDir)).not.toContain('request.json');
  });

  it('does not count the end of a child it stopped itself', async () => {
    const h = await runningTwelve();
    const trial = await askFor(h, h.r13.key);
    h.clock.advance(119_999);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(h.logged('trial_failed')).toBe(false);
    h.clock.advance(1);
    await vi.waitFor(() => expect(trial.signals).toEqual(['SIGTERM']));
    await vi.waitFor(() =>
      expect(h.logged('trial_failed', { sequence: 13, reason: 'no_verdict' })).toBe(true),
    );
    h.clock.advance(TIMING.startGapMs);
    await vi.waitFor(() => expect(h.children).toHaveLength(3));
    expect(h.child().plan).toEqual({
      release: h.r12.id,
      repair: false,
      judge: { kind: 'restored' },
    });
    expect(h.logged('ends_counted')).toBe(false);
  });

  it('takes a stop signal that reached the trial child first as a stop, not as the trial ending', async () => {
    const h = await runningTwelve();
    const trial = await askFor(h, h.r13.key);
    // The unit's stop reaches the whole control group: the child may end before the launcher
    // has read its own signal.
    trial.exit(null, 'SIGTERM');
    h.launcher.stop('SIGTERM');
    await vi.waitFor(() => expect(h.exits).toEqual([0]));
    expect(h.logged('trial_stopped', { sequence: 13 })).toBe(true);
    expect(h.logged('trial_failed')).toBe(false);
    const { selection } = await readSelection(h.rig.updateDir);
    expect(selection?.counts).toEqual([
      { release: h.r13.key, deferrals: 1, stops: 1, demotions: 0 },
    ]);
  });
});

/** Lets the queue run what is due without the clock moving. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

describe('the amendments of design section 13', () => {
  it('a stop signal a second after the trial child ended is a stop, not a failed trial', async () => {
    const h = await runningTwelve();
    const trial = await askFor(h, h.r13.key);
    trial.exit(null, 'SIGTERM');
    await vi.waitFor(() => expect(h.logged('child_exited', { signal: 'SIGTERM' })).toBe(true));
    h.clock.advance(TIMING.trialExitGraceMs / 2);
    await settle();
    h.launcher.stop('SIGTERM');
    await vi.waitFor(() => expect(h.exits).toEqual([0]));
    expect(h.logged('trial_stopped', { sequence: 13 })).toBe(true);
    expect(h.logged('trial_failed')).toBe(false);
  });

  it('a trial child that ends with no stop signal within the grace is a failed trial', async () => {
    const h = await runningTwelve();
    const trial = await askFor(h, h.r13.key);
    trial.exit(1);
    await vi.waitFor(() => expect(h.logged('child_exited', { code: 1 })).toBe(true));
    h.clock.advance(TIMING.trialExitGraceMs - 1);
    await settle();
    expect(h.logged('trial_failed')).toBe(false);
    h.clock.advance(1);
    await vi.waitFor(() =>
      expect(h.logged('trial_failed', { sequence: 13, reason: 'exited' })).toBe(true),
    );
  });

  it('spaces the starts of a child that keeps ending: 2 s doubling to 60 s, back to 2 s after a long run', async () => {
    const h = await runningTwelve();
    // Each end is decided (and a start chosen) before the clock moves on to the start.
    const chosen = (): number =>
      h.lines.filter((line) =>
        ['started', 'fallback', 'repair_mode'].includes(String(line['event'])),
      ).length;
    const gaps: number[] = [];
    for (let i = 0; i < 7; i += 1) {
      const count = h.children.length;
      const decided = chosen();
      const before = h.child();
      before.exit(1);
      await vi.waitFor(() => expect(chosen()).toBe(decided + 1));
      // No child runs: the only timer is the wait before the next start.
      await vi.waitFor(() => expect(h.clock.nextDue()).not.toBeNull());
      h.clock.advance((h.clock.nextDue() ?? 0) - h.clock.now());
      await vi.waitFor(() => expect(h.children).toHaveLength(count + 1));
      gaps.push(h.child().startedAt - before.startedAt);
    }
    expect(gaps).toEqual([2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000]);
    // A child that ran for the demotion window ends the backoff.
    h.clock.advance(10 * 60_000);
    await settle();
    const long = h.child();
    const decided = chosen();
    long.exit(1);
    await vi.waitFor(() => expect(chosen()).toBe(decided + 1));
    await settle();
    h.clock.advance(TIMING.startGapMs);
    await vi.waitFor(() => expect(h.child()).not.toBe(long));
  });

  it('gives up on a child that does not end 10 s after SIGKILL, and goes on', async () => {
    const h = await runningTwelve();
    h.child().unkillable = true;
    h.launcher.stop('SIGTERM');
    await vi.waitFor(() => expect(h.logged('child_stopping')).toBe(true));
    await settle();
    h.clock.advance(TIMING.killGraceMs);
    await settle();
    expect(h.child().signals).toEqual(['SIGTERM', 'SIGKILL']);
    expect(h.exits).toEqual([]);
    h.clock.advance(TIMING.killGraceMs);
    await vi.waitFor(() => expect(h.exits).toEqual([0]));
    expect(h.logged('child_not_ended')).toBe(true);
  });

  it('a directory in place of a note or a temporary file does not stop the launcher', async () => {
    // Review finding (verified): removeNotes and removeTempFiles threw, and the launcher exited 1
    // at every start with no child.
    const h = await runningTwelve(async (rig) => {
      for (const name of ['request.json', 'verdict.json', 'selection.json.tmp']) {
        await mkdir(join(rig.updateDir, name));
      }
    });
    expect(h.exits).toEqual([]);
    expect(h.logged('remove_failed', { what: 'note' })).toBe(true);
    expect(h.logged('remove_failed', { what: 'temp_file' })).toBe(true);
  });

  it('an event that cannot be carried out starts the factory release, writes nothing, and tries again', async () => {
    const rig = await makeRig();
    rigs.push(rig);
    const r12 = await install(rig, 12);
    await writeState(rig, { current: r12.key }, [r12.key]);
    const before = (await readSelection(rig.updateDir)).selection;
    const h = await harness(rig);
    h.failSpawns = 1;
    h.launcher.start();
    await vi.waitFor(() => expect(h.children).toHaveLength(1));
    expect(h.child().plan).toEqual({ release: 'factory', repair: false, judge: { kind: 'none' } });
    expect(h.logged('launcher_failed')).toBe(true);
    expect(h.logged('fallback_started', { repair: false })).toBe(true);
    expect(h.exits).toEqual([]);
    expect((await readSelection(rig.updateDir)).selection).toEqual(before);
    // After the backoff, the normal start again: release 12 replaces the factory release.
    h.clock.advance(TIMING.startGapMs);
    await vi.waitFor(() => expect(h.children).toHaveLength(2));
    expect(h.children[0]?.signals).toEqual(['SIGTERM']);
    expect(h.child().plan).toEqual({ release: r12.id, repair: false, judge: { kind: 'none' } });
    expect(h.logged('start_retried')).toBe(true);
  });

  it('runs a trial under the limits the key set raised: the healthy window and the verdict limit', async () => {
    const limits = { healthyWithinMs: 150_000, verdictLimitMs: 180_000, hangAfterMs: 90_000 };
    const h = await runningTwelve(async (rig) => {
      await writeDataKeySet(rig, 2, [{ key: rig.trust.releaseKey }], { limits });
    });
    expect(h.child().env['TINNOX_UPDATE_HEALTHY_WITHIN_MS']).toBe('150000');
    expect(h.logged('keyset_trial_limits', limits)).toBe(true);
    const trial = await askFor(h, h.r13.key);
    expect(trial.env['TINNOX_UPDATE_HEALTHY_WITHIN_MS']).toBe('150000');
    h.clock.advance(150_000);
    await settle();
    expect(h.logged('trial_failed')).toBe(false);
    h.clock.advance(30_000);
    await vi.waitFor(() =>
      expect(h.logged('trial_failed', { sequence: 13, reason: 'no_verdict' })).toBe(true),
    );
  });
});
