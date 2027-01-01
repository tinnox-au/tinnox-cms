// The launcher's process logic (launcher.ts) with a clock the test moves and children that are
// not processes, over real files: what the process tests cannot time or cannot cause. A hang and
// its two signals at the design's own limits; a verdict written just before the child ends; a
// write that fails (retried after a healthy trial; no trial without its selection); a child the
// launcher replaced, whose end is not counted; and a stop signal that reached the child first.
// Then the amendments of design section 13: faults of the device never stop the launcher, the
// backoff between starts, a child that cannot be stopped, the trial's grace before its end is
// decided on, the trial limits a key set raises, and the ends that are not the release's doing.
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeRequest, writeVerdict } from '../update/notes.ts';
import {
  readMarks,
  readSelection,
  SELECTION_FILE,
  writeMarks,
  writeSelection,
} from '../update/selection-files.ts';
import type { Marks, ReleaseKey, Selection } from '../update/selection.ts';
import { spawnSupervisor } from './child.ts';
import { limitsOf, loadLauncherConfig, TIMING } from './config.ts';
import { FakeChild, ManualClock } from './fake-child.test-support.ts';
import { Launcher } from './launcher.ts';
import {
  install,
  makeRig,
  writeDataKeySet,
  writeState,
  type Installed,
  type Rig,
} from './launcher.test-support.ts';

interface Harness {
  readonly rig: Rig;
  readonly clock: ManualClock;
  readonly children: FakeChild[];
  readonly lines: Record<string, unknown>[];
  readonly exits: number[];
  readonly launcher: Launcher;
  answering: boolean;
  failSelection: boolean;
  /** The write of the marks fails, at its first step: the files stay as they were. */
  failMarks: boolean;
  /**
   * The log throws once, when it is given this event. Nothing a device does is known to make an
   * event fail outside the launcher's own checks; this stands for whatever might.
   */
  throwOnLog: string | null;
  /** The child started last. */
  child(): FakeChild;
  logged(event: string, fields?: Record<string, unknown>): boolean;
  /**
   * Resolves once `holds` is true: checked now and after every line the launcher logs (it logs
   * child_started once a child is started). A wait with no bound of real time but the test's own:
   * the steps write real files and sync them, which takes what the machine takes. vi.waitFor's
   * 1 s was not enough on a busy CI runner for an exit, a verdict and the end (13 Dec).
   */
  until(holds: () => boolean): Promise<void>;
}

const rigs: Rig[] = [];
afterEach(async () => {
  for (const rig of rigs.splice(0)) await rm(rig.dir, { recursive: true, force: true });
});

async function harness(
  rig: Rig,
  options: { readonly nodePath?: string; readonly testLimits?: boolean } = {},
): Promise<Harness> {
  const config = loadLauncherConfig(
    {
      TINNOX_LAUNCHER_DATA_ROOT: rig.dataRoot,
      TINNOX_LAUNCHER_TRUST_DIR: rig.trustDir,
      TINNOX_LAUNCHER_FACTORY_DIR: rig.factoryDir,
      TINNOX_LAUNCHER_PRODUCT: 'player-device-linux',
      TINNOX_LAUNCHER_ENVIRONMENT: 'https://api.example.test',
    },
    options.nodePath ?? process.execPath,
  );
  const { limits, timing } = limitsOf(null);
  const children: FakeChild[] = [];
  const lines: Record<string, unknown>[] = [];
  const exits: number[] = [];
  const waiting = new Set<{ holds: () => boolean; resolve: () => void }>();
  const clock = new ManualClock();
  const state: Pick<Harness, 'answering' | 'failSelection' | 'failMarks' | 'throwOnLog'> = {
    answering: true,
    failSelection: false,
    failMarks: false,
    throwOnLog: null,
  };
  const launcher = new Launcher({
    config,
    limits,
    timing,
    testLimits: options.testLimits ?? false,
    clock,
    log: (event, fields = {}) => {
      lines.push({ event, ...fields });
      for (const wait of [...waiting]) {
        if (!wait.holds()) continue;
        waiting.delete(wait);
        wait.resolve();
      }
      if (state.throwOnLog === event) {
        state.throwOnLog = null;
        throw new Error('the log failed');
      }
    },
    spawn: (plan, env) => {
      // With a Node path of its own, the real start: a process that cannot be started.
      if (options.nodePath !== undefined) return spawnSupervisor(config, plan, env);
      const child = new FakeChild(plan, env);
      child.startedAt = clock.now();
      children.push(child);
      return child;
    },
    probe: async () => state.answering,
    exit: (code) => exits.push(code),
    writes: {
      writeMarks: async (dir: string, marks: Marks) => {
        if (state.failMarks) throw Object.assign(new Error('no space'), { code: 'ENOSPC' });
        await writeMarks(dir, marks);
      },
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
    until: (holds: () => boolean) =>
      holds() ? Promise.resolve() : new Promise<void>((resolve) => waiting.add({ holds, resolve })),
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
  await h.until(() => h.children.length === 1);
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
  await h.until(() => h.logged('trial_started', { sequence: key.sequence }));
  h.clock.advance(TIMING.startGapMs);
  await h.until(() => h.children.length === count + 1);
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
    // A hang is an end: counted, as one that was not the release's doing, and the release
    // started again.
    await vi.waitFor(() =>
      expect(h.logged('ends_counted', { count: 1, sequence: 12, reason: 'hung' })).toBe(true),
    );
    h.answering = true;
    h.clock.advance(TIMING.startGapMs);
    await vi.waitFor(() => expect(h.children).toHaveLength(2));
    expect((await readSelection(h.rig.updateDir)).selection?.ends).toEqual({
      release: h.r12.id,
      count: 1,
      faults: 1,
    });
  });

  it('reads a verdict the trial wrote just before it ended before the end itself', async () => {
    const h = await runningTwelve();
    const trial = await askFor(h, h.r13.key);
    await writeVerdict(h.rig.updateDir, { release: h.r13.key, result: 'confirmed', reason: null });
    trial.exit(1);
    await h.until(() => h.logged('child_exited', { code: 1 }));
    h.clock.advance(TIMING.trialExitGraceMs);
    await h.until(() => h.logged('ends_counted', { sequence: 13 }));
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

  it('writes no selection after marks that failed: the file on the disk says what it said before', async () => {
    const h = await runningTwelve();
    await askFor(h, h.r13.key);
    const before = await readFile(join(h.rig.updateDir, SELECTION_FILE));
    h.failMarks = true;
    await writeVerdict(h.rig.updateDir, { release: h.r13.key, result: 'confirmed', reason: null });
    h.clock.advance(TIMING.verdictPollMs);
    await h.until(() => h.logged('trial_confirmed'));
    expect(h.logged('write_failed', { file: 'marks', code: 'ENOSPC' })).toBe(true);
    // A selection that named 13 as the current release, beside marks that do not hold it as
    // confirmed, would be a release no mark speaks for.
    expect(await readFile(join(h.rig.updateDir, SELECTION_FILE))).toEqual(before);
    expect((await readSelection(h.rig.updateDir)).selection?.trial?.release).toEqual(h.r13.key);

    // Both are still owed, and the next try writes both.
    h.failMarks = false;
    h.clock.advance(TIMING.writeRetryMs);
    await h.until(() => h.logged('write_retried'));
    expect((await readMarks(h.rig.updateDir)).marks?.floor).toBe(12);
    expect((await readSelection(h.rig.updateDir)).selection?.current).toEqual(h.r13.key);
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

  it.each(['failMarks', 'failSelection'] as const)(
    'a trial not written (%s) still raises the state level: the last release that reads it is not demoted',
    async (fault) => {
      // CMS-301. A launcher that held level 1 again gave 12 up for a factory release that the level
      // in the file, 2, leaves in repair mode with nothing to fetch.
      const rig = await makeRig({ reads: [1], writes: 1 });
      rigs.push(rig);
      const reads = [1, 2];
      const r12 = await install(rig, 12, { state: { reads, writes: 1 } });
      const r13 = await install(rig, 13, { minSequence: 12, state: { reads, writes: 2 } });
      await writeState(rig, { current: r12.key }, [r12.key]);
      const h = await harness(rig);
      h.launcher.start();
      await h.until(() => h.children.length === 1);
      h[fault] = true;
      await writeRequest(rig.updateDir, { release: r13.key, baseline: BASELINE });
      h.child().exit(0);
      await h.until(() => h.logged('decision_not_written'));
      h[fault] = false;
      // 12 runs again and ends far more often than a demotion takes.
      for (let count = 2; count < 8; count += 1) {
        // No child runs: the only timer is the wait before the next start.
        await vi.waitFor(() => expect(h.clock.nextDue()).not.toBeNull(), { timeout: 4_000 });
        h.clock.advance(TIMING.startGapMaxMs);
        await h.until(() => h.children.length === count);
        expect(h.child().plan).toMatchObject({ release: r12.id, repair: false });
        h.child().exit(1);
      }
      await h.until(() => h.logged('demotion_held'));
      expect(h.logged('release_demoted')).toBe(false);
      // The marks the trial left are still owed, and the next write brings them to the disk.
      expect((await readMarks(rig.updateDir)).marks?.level).toBe(2);
      expect((await readSelection(rig.updateDir)).selection?.level).toBe(2);
    },
  );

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
      { release: h.r13.key, deferrals: 1, stops: 1, demotions: 0, deviceDemotions: 0 },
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

  it("a directory at a name of the launcher's files does not stop it or its writes: it is removed", async () => {
    // Only something else can put one there. Left in place, each would stop the launcher at
    // every start or refuse every later write, until a visit.
    const names = [
      'request.json',
      'verdict.json',
      'selection.json.tmp',
      'marks.json.tmp',
      'selection.json.previous',
      'marks.json',
    ];
    const h = await runningTwelve(async (rig) => {
      for (const name of names) {
        await rm(join(rig.updateDir, name), { force: true });
        await mkdir(join(rig.updateDir, name));
        await writeFile(join(rig.updateDir, name, 'inside'), 'x');
      }
    });
    expect(h.exits).toEqual([]);
    expect(h.logged('remove_failed')).toBe(false);
    // The next writes of both files go through: a trial, confirmed.
    await askFor(h, h.r13.key);
    await writeVerdict(h.rig.updateDir, { release: h.r13.key, result: 'confirmed', reason: null });
    h.clock.advance(TIMING.verdictPollMs);
    await vi.waitFor(() => expect(h.logged('trial_confirmed', { sequence: 13 })).toBe(true));
    expect(h.logged('write_failed')).toBe(false);
    expect((await readSelection(h.rig.updateDir)).selection?.current).toEqual(h.r13.key);
    expect((await readMarks(h.rig.updateDir)).marks?.confirmed).toContainEqual({
      release: h.r13.key,
      minSequence: 12,
    });
    expect((await readdir(h.rig.updateDir)).sort()).toEqual([
      'marks.json',
      'marks.json.previous',
      'selection.json',
      'selection.json.previous',
    ]);
  });

  it('an event that cannot be carried out starts the factory release, writes nothing, and tries again', async () => {
    const rig = await makeRig();
    rigs.push(rig);
    const r12 = await install(rig, 12);
    await writeState(rig, { current: r12.key }, [r12.key]);
    const before = (await readSelection(rig.updateDir)).selection;
    const h = await harness(rig);
    h.throwOnLog = 'release_checked';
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

  it.each([
    [true, '1'],
    [false, '0'],
  ])(
    'tells every child whether its test limits are in force (%s), a trial child too',
    async (testLimits, word) => {
      const rig = await makeRig();
      rigs.push(rig);
      const r12 = await install(rig, 12);
      const r13 = await install(rig, 13, { minSequence: 12 });
      await writeState(rig, { current: r12.key }, [r12.key]);
      const h = await harness(rig, { testLimits });
      h.launcher.start();
      await vi.waitFor(() => expect(h.children).toHaveLength(1));
      expect(h.child().env['TINNOX_UPDATE_TEST_LIMITS']).toBe(word);
      const trial = await askFor(h, r13.key);
      expect(trial.plan.judge.kind).toBe('trial');
      expect(trial.env['TINNOX_UPDATE_TEST_LIMITS']).toBe(word);
    },
  );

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

/**
 * Real time `advanceUntil` waits for, at most. Measured on 10 Dec: the longest wait in this file
 * takes about 45 steps and 110 ms on an idle Mac, 350 ms under full CPU load. The bound is real
 * time, not a count of steps: a step that finds the files and child processes still busy only
 * waits 2 ms, so 400 steps were under a second, and a busy CI runner stalled longer than that
 * (PR 143, 10 Dec). Under the unit project's 5 s test timeout.
 */
const ADVANCE_DEADLINE_MS = 3000;

/** Moves the clock from timer to timer, with real time for the files between, until `done`. */
async function advanceUntil(h: Harness, done: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + ADVANCE_DEADLINE_MS;
  while (Date.now() < deadline) {
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 2));
    if (done()) return;
    const due = h.clock.nextDue();
    if (due !== null) h.clock.advance(due - h.clock.now());
  }
  throw new Error(`the launcher never got to: ${what}`);
}

describe("ends that are not the release's doing", () => {
  const ends: Array<[string, (child: FakeChild) => void]> = [
    ['could not be started at all', (child) => child.exit(null, null)],
    ['is killed by a signal the launcher did not send', (child) => child.exit(null, 'SIGKILL')],
  ];
  it.each(ends)(
    'a current release whose supervisor %s three times gives way, as a device fault, and is not marked',
    async (_, end) => {
      const h = await runningTwelve();
      for (let run = 1; run <= 3; run += 1) {
        const child = h.child();
        end(child);
        await advanceUntil(h, () => h.child() !== child, `the start after end ${run}`);
      }
      expect(h.child().plan).toEqual({ release: h.r11.id, repair: false, judge: { kind: 'none' } });
      expect(h.logged('release_demoted', { sequence: 12, count: 1, reason: 'device_fault' })).toBe(
        true,
      );
      const { selection } = await readSelection(h.rig.updateDir);
      expect(selection).toMatchObject({
        current: h.r11.key,
        demoted: h.r12.key,
        last: { result: 'demoted', sequence: 12, reason: 'device_fault' },
      });
      expect(selection?.counts).toEqual([
        { release: h.r12.key, deferrals: 0, stops: 0, demotions: 0, deviceDemotions: 1 },
      ]);
      expect((await readMarks(h.rig.updateDir)).marks?.bad).toEqual([]);
      expect(await readdir(h.rig.releasesDir)).toContain(h.r12.id);
    },
  );

  it('a release that hangs in every run gives way as a device fault too', async () => {
    const h = await runningTwelve();
    h.answering = false;
    await advanceUntil(h, () => h.logged('release_demoted'), 'the demotion');
    h.answering = true;
    expect(h.lines.filter((line) => line['event'] === 'child_hung')).toHaveLength(3);
    expect(h.logged('release_demoted', { sequence: 12, count: 1, reason: 'device_fault' })).toBe(
      true,
    );
    expect(h.logged('release_marked_bad')).toBe(false);
    expect((await readMarks(h.rig.updateDir)).marks?.bad).toEqual([]);
  });

  it('a supervisor that exits with a code three times is demoted on its own account', async () => {
    const h = await runningTwelve();
    for (let run = 1; run <= 3; run += 1) {
      const child = h.child();
      child.exit(1);
      await advanceUntil(h, () => h.child() !== child, `the start after end ${run}`);
    }
    expect(h.logged('release_demoted', { sequence: 12, count: 1 })).toBe(true);
    const { selection } = await readSelection(h.rig.updateDir);
    expect(selection?.last).toEqual({ result: 'demoted', sequence: 12, reason: null });
    expect(selection?.counts).toEqual([
      { release: h.r12.key, deferrals: 0, stops: 0, demotions: 1, deviceDemotions: 0 },
    ]);
  });

  it('a Node that cannot be started is an end like those: counted, never a failure of the launcher', async () => {
    // The real start of a child (child.ts), with no Node at the path the launcher was given.
    const rig = await makeRig();
    rigs.push(rig);
    const r11 = await install(rig, 11);
    const r12 = await install(rig, 12);
    await writeState(rig, { current: r12.key, previous: r11.key }, [r11.key, r12.key]);
    const h = await harness(rig, { nodePath: join(rig.dir, 'no-node') });
    h.launcher.start();
    await advanceUntil(h, () => h.logged('release_demoted', { sequence: 11 }), 'both demotions');
    expect(h.logged('launcher_failed')).toBe(false);
    expect(h.exits).toEqual([]);
    const counted = h.lines.filter((line) => line['event'] === 'ends_counted');
    expect(counted.map((line) => line['reason'])).toEqual(Array(6).fill('not_started'));
    expect(h.logged('release_demoted', { sequence: 12, reason: 'device_fault' })).toBe(true);
    expect(h.logged('release_demoted', { sequence: 11, reason: 'device_fault' })).toBe(true);
    // Nothing is marked or deleted, and the factory release is what the launcher goes on trying.
    expect((await readMarks(rig.updateDir)).marks?.bad).toEqual([]);
    expect(await readdir(rig.releasesDir)).toEqual(expect.arrayContaining([r11.id, r12.id]));
    await advanceUntil(
      h,
      () =>
        h.lines.filter((line) => line['factory'] === true && line['event'] === 'child_started')
          .length >= 2,
      'the factory release tried again',
    );
    h.launcher.stop('SIGTERM');
    await vi.waitFor(() => expect(h.exits).toEqual([0]));
  });
});

describe('a launcher that fails or is stopped part of the way', () => {
  it('an event that fails while the launcher still holds a child that has ended starts the factory release, not nothing', async () => {
    const h = await runningTwelve();
    const trial = await askFor(h, h.r13.key);
    await writeVerdict(h.rig.updateDir, {
      release: h.r13.key,
      result: 'failed',
      reason: 'unpaired',
    });
    // The verdict is decided on at the trial child's end, while the launcher still holds it.
    h.throwOnLog = 'trial_failed';
    trial.exit(1);
    await advanceUntil(h, () => h.logged('launcher_failed'), 'the failure');
    await advanceUntil(h, () => h.children.length === 3, 'a child after the failure');
    expect(h.logged('fallback_started', { repair: false })).toBe(true);
    expect(h.child().plan).toEqual({ release: 'factory', repair: false, judge: { kind: 'none' } });
    // Then the normal start again: release 12, restored after the failed trial.
    await advanceUntil(h, () => h.children.length === 4, 'the start tried again');
    expect(h.child().plan).toEqual({
      release: h.r12.id,
      repair: false,
      judge: { kind: 'restored' },
    });
  });

  it('a stop signal in the wait before a start ends the launcher at once, and no child is started', async () => {
    const h = await runningTwelve();
    // A crash loop: the next start waits out the backoff, up to a minute.
    h.child().exit(1);
    await vi.waitFor(() => expect(h.logged('ends_counted', { count: 1 })).toBe(true));
    await vi.waitFor(() => expect(h.clock.nextDue()).not.toBeNull());
    h.launcher.stop('SIGTERM');
    // The clock does not move: the unit gives a stop 30 s before it kills.
    await vi.waitFor(() => expect(h.exits).toEqual([0]));
    expect(h.children).toHaveLength(1);
    expect(h.clock.nextDue()).toBeNull();
    expect(h.logged('child_stopping')).toBe(false);
  });

  it("the start tried again beside the fallback child leaves that child's work alone", async () => {
    const rig = await makeRig();
    rigs.push(rig);
    const r12 = await install(rig, 12);
    await writeState(rig, { current: r12.key }, [r12.key]);
    const h = await harness(rig);
    h.throwOnLog = 'release_checked';
    h.launcher.start();
    await vi.waitFor(() => expect(h.children).toHaveLength(1));
    expect(h.logged('fallback_started')).toBe(true);
    // What the factory supervisor that now runs is in the middle of.
    await mkdir(join(rig.releasesDir, '.staging-0123'));
    await writeFile(join(rig.updateDir, 'request.json.tmp'), 'half a request');
    await writeFile(join(rig.updateDir, 'verdict.json'), 'a note');
    // The start is tried again and fails again: the fallback child goes on.
    h.throwOnLog = 'release_checked';
    await advanceUntil(
      h,
      () => h.lines.filter((line) => line['event'] === 'launcher_failed').length === 2,
      'the second failure',
    );
    await h.launcher.backgroundDone();
    expect(h.logged('start_retried')).toBe(true);
    expect(h.children).toHaveLength(1);
    expect(await readdir(rig.releasesDir)).toContain('.staging-0123');
    expect(await readdir(rig.updateDir)).toEqual(
      expect.arrayContaining(['request.json.tmp', 'verdict.json']),
    );
    expect(h.logged('temp_files_removed')).toBe(false);
    expect(h.logged('note_dropped')).toBe(false);
    // Tried once more, it works: release 12 replaces the fallback child, and the notes go then.
    await advanceUntil(h, () => h.children.length === 2, 'release 12');
    expect(h.child().plan).toEqual({ release: r12.id, repair: false, judge: { kind: 'none' } });
    expect(await readdir(rig.updateDir)).not.toContain('verdict.json');
  });
});
