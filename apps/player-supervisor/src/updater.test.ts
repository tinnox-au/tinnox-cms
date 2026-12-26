// The updater's settings (updater.ts): off without the launcher, every setting the launcher gives
// read strictly, and the release's own file host found beside its main.js. And the wiring of the
// judge to the state store. Repair mode is src/update/repair.test.ts.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { contractRegistration } from '@tinnox/player-state/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { FileStateStore } from './file-state-store.ts';
import { childEnvironment } from './launcher/child.ts';
import { loadLauncherConfig } from './launcher/config.ts';
import { encodeStateFile, STATE_FILE } from './state-file.ts';
import { readVerdict } from './update/notes.ts';
import { releaseConfigBytes } from './update/release-config.ts';
import { LAUNCHER_PROTOCOL } from './update/release.ts';
import { writeSelection } from './update/selection-files.ts';
import { EMPTY_SELECTION, FACTORY, type StartPlan } from './update/selection.ts';
import { UPDATE_BUDGET_BYTES } from './update/stage.ts';
import { LADDER_SETTINGS, START_GRACE_MS } from './watchdog.ts';
import {
  baselineOfTrial,
  createJudge,
  JOURNAL_KEEP_FREE_BYTES,
  keepFreeBytesOf,
  ladderSettingsOf,
  TEST_SCHEDULE,
  testScheduleOf,
  type UpdateSettings,
  readFileBase,
  readUpdateEnvironment,
  releaseDirOf,
  releaseSequenceOf,
} from './updater.ts';

const HASH = 'b'.repeat(64);

const LAUNCHED: Record<string, string> = {
  TINNOX_RELEASE_ID: `13-${HASH.slice(0, 12)}`,
  TINNOX_RELEASE_SEQUENCE: '13',
  TINNOX_RELEASE_MANIFEST_HASH: HASH,
  TINNOX_UPDATE_DIR: '/data/update',
  TINNOX_UPDATE_RELEASES_DIR: '/data/releases',
  TINNOX_UPDATE_TRUST_DIR: '/opt/tinnox/trust',
  TINNOX_UPDATE_PRODUCT: 'player-device-linux',
  TINNOX_UPDATE_ENVIRONMENT: 'https://api.example.test',
  TINNOX_UPDATE_JUDGE: 'trial',
  TINNOX_UPDATE_TRIAL_RULES: 'all',
  TINNOX_UPDATE_REPAIR: '0',
  TINNOX_UPDATE_HEALTHY_WITHIN_MS: '100000',
  TINNOX_UPDATE_TEST_LIMITS: '0',
};

describe('the launcher settings', () => {
  it('turns the updater off for a supervisor started without the launcher', () => {
    expect(readUpdateEnvironment({ TINNOX_SUPERVISOR_DATA_DIR: '/data/player' })).toEqual({
      kind: 'off',
      reason: 'no_launcher',
    });
  });

  it('reads every setting of a trial', () => {
    expect(readUpdateEnvironment(LAUNCHED)).toEqual({
      kind: 'on',
      settings: {
        releaseId: `13-${HASH.slice(0, 12)}`,
        release: { sequence: 13, manifestHash: HASH },
        updateDir: '/data/update',
        releasesDir: '/data/releases',
        trustDir: '/opt/tinnox/trust',
        product: 'player-device-linux',
        environment: 'https://api.example.test',
        judge: 'trial',
        rules: 'all',
        repair: false,
        healthyWithinMs: 100_000,
        testLimits: false,
      },
    });
  });

  it('reads the factory release with no sequence, in repair mode', () => {
    const env: Record<string, string> = {
      ...LAUNCHED,
      TINNOX_RELEASE_ID: 'factory',
      TINNOX_UPDATE_JUDGE: 'none',
      TINNOX_UPDATE_REPAIR: '1',
    };
    delete env['TINNOX_RELEASE_SEQUENCE'];
    delete env['TINNOX_RELEASE_MANIFEST_HASH'];
    delete env['TINNOX_UPDATE_TRIAL_RULES'];
    const read = readUpdateEnvironment(env);
    expect(read).toMatchObject({ kind: 'on', settings: { release: null, repair: true } });
  });

  it.each([
    ['TINNOX_UPDATE_DIR', 'relative/update'],
    ['TINNOX_UPDATE_JUDGE', 'maybe'],
    ['TINNOX_UPDATE_TRIAL_RULES', undefined],
    ['TINNOX_UPDATE_REPAIR', 'yes'],
    ['TINNOX_UPDATE_HEALTHY_WITHIN_MS', '0'],
    ['TINNOX_UPDATE_TEST_LIMITS', 'true'],
    ['TINNOX_UPDATE_TEST_LIMITS', undefined],
    ['TINNOX_RELEASE_MANIFEST_HASH', 'short'],
    ['TINNOX_RELEASE_ID', '../13'],
  ])('turns it off for %s set to a value the launcher never gives, naming it', (name, value) => {
    const env: Record<string, string | undefined> = { ...LAUNCHED, [name]: value };
    expect(readUpdateEnvironment(env)).toEqual({ kind: 'off', reason: 'setting', name });
  });

  it("takes the alive route's sequence from TINNOX_RELEASE_SEQUENCE only when it is one", () => {
    expect(releaseSequenceOf(LAUNCHED)).toBe(13);
    expect(releaseSequenceOf({})).toBeNull();
    expect(releaseSequenceOf({ TINNOX_RELEASE_SEQUENCE: '013' })).toBeNull();
  });

  it("leaves the media reserve less the update's budget, never less than journald's and the state's room", () => {
    const MIB = 1024 ** 2;
    const floor = keepFreeBytesOf(0);
    // journald's SystemKeepFree=256M, and the state file's four names at 64 MiB.
    expect(JOURNAL_KEEP_FREE_BYTES).toBe(256 * MIB);
    expect(floor).toBe(256 * MIB + 4 * 64 * MIB);
    expect(keepFreeBytesOf(256 * MIB)).toBe(floor);
    expect(keepFreeBytesOf(4 * 1024 ** 3)).toBe(4 * 1024 ** 3 - UPDATE_BUDGET_BYTES);
  });
});

describe("the watchdog's start grace", () => {
  const settingsOf = (env: Record<string, string>): UpdateSettings => {
    const read = readUpdateEnvironment(env);
    if (read.kind !== 'on') throw new Error('the settings do not read');
    return read.settings;
  };

  it("covers a judged run's healthy window and its margin, and is as built otherwise", () => {
    expect(ladderSettingsOf(null)).toBe(LADDER_SETTINGS);
    expect(ladderSettingsOf(settingsOf({ ...LAUNCHED, TINNOX_UPDATE_JUDGE: 'none' }))).toBe(
      LADDER_SETTINGS,
    );
    // The design's 100 s window: the grace as built, 120 s.
    expect(ladderSettingsOf(settingsOf(LAUNCHED)).startGraceMs).toBe(START_GRACE_MS);
    // A key set's 500 s window, for a trial and for the release restored after one.
    for (const judge of ['trial', 'restored']) {
      const longer = ladderSettingsOf(
        settingsOf({
          ...LAUNCHED,
          TINNOX_UPDATE_JUDGE: judge,
          TINNOX_UPDATE_HEALTHY_WITHIN_MS: '500000',
        }),
      );
      expect(longer).toEqual({
        ...LADDER_SETTINGS,
        startGraceMs: 520_000,
        // A page that a visitor covers does not fail the trial either.
        coveredHoldMs: 520_000,
      });
    }
  });
});

describe("the schedule's test mode", () => {
  const settingsOf = (env: Record<string, string>): UpdateSettings => {
    const read = readUpdateEnvironment({ ...LAUNCHED, TINNOX_UPDATE_JUDGE: 'none', ...env });
    if (read.kind !== 'on') throw new Error('the settings do not read');
    return read.settings;
  };

  it('is on only when the launcher says its test limits are in force', () => {
    expect(testScheduleOf(settingsOf({ TINNOX_UPDATE_TEST_LIMITS: '0' }))).toBeNull();
    expect(testScheduleOf(settingsOf({ TINNOX_UPDATE_TEST_LIMITS: '1' }))).toBe(TEST_SCHEDULE);
    expect(TEST_SCHEDULE).toEqual({
      times: { firstCheckMs: 10_000, windowCheckMs: 5_000 },
      zone: 'Australia/Brisbane',
    });
  });

  it.each(['1', '99999', '100000', '100001', '500000'])(
    'is never read off the healthy window (%s ms): a launcher on a card and a later release may hold different design values',
    (healthyWithinMs) => {
      const field = { TINNOX_UPDATE_HEALTHY_WITHIN_MS: healthyWithinMs };
      expect(testScheduleOf(settingsOf({ ...field, TINNOX_UPDATE_TEST_LIMITS: '0' }))).toBeNull();
      expect(testScheduleOf(settingsOf({ ...field, TINNOX_UPDATE_TEST_LIMITS: '1' }))).toBe(
        TEST_SCHEDULE,
      );
    },
  );
});

// The launcher's environment for its child is frozen in the image (src/launcher/child.ts). This
// table is protocol 1's sample of it: every later supervisor must read what the launcher on the
// cards writes. When the launcher's code changes (a new image), keep these rows as the old
// generation's and add the new ones beside them: do not edit them to follow the launcher.
describe(`the launcher's environment for its child, protocol ${LAUNCHER_PROTOCOL}`, () => {
  const HASH13 = 'b'.repeat(64);
  const ID13 = `13-${HASH13.slice(0, 12)}`;
  const config = loadLauncherConfig(
    {
      TINNOX_LAUNCHER_DATA_ROOT: '/data',
      TINNOX_LAUNCHER_TRUST_DIR: '/opt/tinnox/trust',
      TINNOX_LAUNCHER_FACTORY_DIR: '/opt/tinnox/factory',
      TINNOX_LAUNCHER_PRODUCT: 'player-device-linux',
      TINNOX_LAUNCHER_ENVIRONMENT: 'https://api.example.test',
      TINNOX_SUPERVISOR_PORT: '7421',
      PATH: '/usr/bin',
    },
    '/usr/bin/node',
  );
  const manifest = {
    sequence: 13,
    manifestHash: HASH13,
    minSequence: 12,
    state: { reads: [1], writes: 1 },
  };
  const baseline = {
    registration: { stored: true, id: 'display-1' },
    publication: { stored: true },
    alive: 'playing',
    unreadable: [],
  };
  const common = {
    updateDir: '/data/update',
    releasesDir: '/data/releases',
    trustDir: '/opt/tinnox/trust',
    product: 'player-device-linux',
    environment: 'https://api.example.test',
  };
  const release13 = { releaseId: ID13, release: { sequence: 13, manifestHash: HASH13 } };

  const rows: readonly {
    readonly name: string;
    readonly plan: StartPlan;
    readonly manifest: typeof manifest | null;
    readonly healthyWithinMs: number;
    readonly testLimits: boolean;
    readonly settings: UpdateSettings;
  }[] = [
    {
      name: 'the current release, not judged',
      plan: { release: ID13, repair: false, judge: { kind: 'none' } },
      manifest,
      healthyWithinMs: 100_000,
      testLimits: false,
      settings: {
        ...common,
        ...release13,
        judge: 'none',
        rules: null,
        repair: false,
        healthyWithinMs: 100_000,
        testLimits: false,
      },
    },
    {
      name: 'a trial on all three rules',
      plan: { release: ID13, repair: false, judge: { kind: 'trial', rules: 'all', baseline } },
      manifest,
      healthyWithinMs: 100_000,
      testLimits: false,
      settings: {
        ...common,
        ...release13,
        judge: 'trial',
        rules: 'all',
        repair: false,
        healthyWithinMs: 100_000,
        testLimits: false,
      },
    },
    {
      name: 'a trial of the lost-marks case, under a window a key set raised',
      plan: {
        release: ID13,
        repair: false,
        judge: { kind: 'trial', rules: 'state_and_reports', baseline: null },
      },
      manifest,
      healthyWithinMs: 150_000,
      testLimits: false,
      settings: {
        ...common,
        ...release13,
        judge: 'trial',
        rules: 'state_and_reports',
        repair: false,
        healthyWithinMs: 150_000,
        testLimits: false,
      },
    },
    {
      name: 'the release restored after a failed trial',
      plan: { release: ID13, repair: false, judge: { kind: 'restored' } },
      manifest,
      healthyWithinMs: 100_000,
      testLimits: false,
      settings: {
        ...common,
        ...release13,
        judge: 'restored',
        rules: null,
        repair: false,
        healthyWithinMs: 100_000,
        testLimits: false,
      },
    },
    {
      name: 'the factory release, whose manifest the launcher could not read',
      plan: { release: FACTORY, repair: false, judge: { kind: 'none' } },
      manifest: null,
      healthyWithinMs: 100_000,
      testLimits: false,
      settings: {
        ...common,
        releaseId: FACTORY,
        release: null,
        judge: 'none',
        rules: null,
        repair: false,
        healthyWithinMs: 100_000,
        testLimits: false,
      },
    },
    {
      name: 'the factory release in repair mode',
      plan: { release: FACTORY, repair: true, judge: { kind: 'none' } },
      manifest: null,
      healthyWithinMs: 100_000,
      testLimits: false,
      settings: {
        ...common,
        releaseId: FACTORY,
        release: null,
        judge: 'none',
        rules: null,
        repair: true,
        healthyWithinMs: 100_000,
        testLimits: false,
      },
    },
    {
      name: "a release under the launcher's test limits",
      plan: { release: ID13, repair: false, judge: { kind: 'none' } },
      manifest,
      healthyWithinMs: 3_000,
      testLimits: true,
      settings: {
        ...common,
        ...release13,
        judge: 'none',
        rules: null,
        repair: false,
        healthyWithinMs: 3_000,
        testLimits: true,
      },
    },
  ];

  it.each(rows)('$name: every setting reads', (row) => {
    const env = childEnvironment(
      config,
      row.healthyWithinMs,
      row.testLimits,
      row.plan,
      row.manifest,
    );
    expect(readUpdateEnvironment(env)).toEqual({ kind: 'on', settings: row.settings });
    expect(releaseSequenceOf(env)).toBe(row.manifest?.sequence ?? null);
  });

  it('is exactly these names: a name the launcher adds or drops is seen here', () => {
    const plan: StartPlan = {
      release: ID13,
      repair: false,
      judge: { kind: 'trial', rules: 'all', baseline },
    };
    expect(Object.keys(childEnvironment(config, 100_000, false, plan, manifest)).sort()).toEqual([
      'PATH',
      'TINNOX_RELEASE_ID',
      'TINNOX_RELEASE_MANIFEST_HASH',
      'TINNOX_RELEASE_SEQUENCE',
      'TINNOX_SUPERVISOR_BUNDLE_DIR',
      'TINNOX_SUPERVISOR_DATA_DIR',
      'TINNOX_SUPERVISOR_PORT',
      'TINNOX_UPDATE_DIR',
      'TINNOX_UPDATE_ENVIRONMENT',
      'TINNOX_UPDATE_HEALTHY_WITHIN_MS',
      'TINNOX_UPDATE_JUDGE',
      'TINNOX_UPDATE_PRODUCT',
      'TINNOX_UPDATE_RELEASES_DIR',
      'TINNOX_UPDATE_REPAIR',
      'TINNOX_UPDATE_TEST_LIMITS',
      'TINNOX_UPDATE_TRIAL_RULES',
      'TINNOX_UPDATE_TRUST_DIR',
    ]);
  });
});

describe('the judge over the state store', () => {
  const settingsFor = (updateDir: string): UpdateSettings => {
    const read = readUpdateEnvironment({ ...LAUNCHED, TINNOX_UPDATE_DIR: updateDir });
    if (read.kind !== 'on') throw new Error('the settings do not read');
    return read.settings;
  };
  const REGISTRATION = contractRegistration();
  const BASELINE = {
    registration: { stored: true, id: REGISTRATION.registrationId },
    publication: { stored: false },
    alive: 'playing',
    unreadable: [],
  };

  /** A device directory with a state file of `records`, and the store opened with a plain log. */
  async function opened(records: Record<string, unknown>) {
    const dir = await mkdtemp(join(tmpdir(), 'updater-judge-'));
    made.push(dir);
    const stateDir = join(dir, 'state');
    const updateDir = join(dir, 'update');
    await mkdir(stateDir, { mode: 0o700 });
    await mkdir(updateDir);
    await writeFile(join(stateDir, STATE_FILE), encodeStateFile(records), { mode: 0o600 });
    // The log is the plain one: nothing between the store and its log collects names.
    const store = await FileStateStore.open(stateDir, { log: () => undefined });
    return { store, updateDir };
  }

  it('fails rule 1 on a record this build cannot read, from the names the store itself holds', async () => {
    const { store, updateDir } = await opened({
      registration: REGISTRATION,
      activeVersion: { manifest: { schemaVersion: 99 }, activatedAt: '2026-06-10T01:00:00.000Z' },
    });
    const judge = createJudge({
      settings: settingsFor(updateDir),
      baseline: BASELINE,
      store,
      releaseDir: updateDir,
      fileBase: null,
      record: () => undefined,
    });
    expect(await judge.start()).toBe(false);
    expect(judge.verdict()).toMatchObject({ result: 'failed', reason: 'state_unreadable' });
    expect(await readVerdict(updateDir)).toMatchObject({
      kind: 'note',
      note: { result: 'failed', reason: 'state_unreadable' },
    });
    await store.close();
  });

  it('a trial on all three rules whose baseline cannot be read is inconclusive, not judged on a weaker rule', async () => {
    const { store, updateDir } = await opened({ registration: REGISTRATION });
    // The selection holds a trial whose baseline is not this build's form.
    await writeSelection(updateDir, {
      ...EMPTY_SELECTION,
      trial: {
        release: { sequence: 13, manifestHash: HASH },
        from: null,
        minSequence: 13,
        rules: 'all',
        baseline: { version: 2, paired: true },
      },
    });
    const baseline = await baselineOfTrial(updateDir);
    expect(baseline).toBeNull();
    const judge = createJudge({
      settings: settingsFor(updateDir),
      baseline,
      store,
      releaseDir: updateDir,
      fileBase: null,
      record: () => undefined,
    });
    expect(await judge.start()).toBe(false);
    expect(judge.verdict()).toMatchObject({ result: 'inconclusive', reason: null });
    await store.close();
  });

  it('reads the baseline the request carried from the selection', async () => {
    const { store, updateDir } = await opened({ registration: REGISTRATION });
    await writeSelection(updateDir, {
      ...EMPTY_SELECTION,
      trial: {
        release: { sequence: 13, manifestHash: HASH },
        from: null,
        minSequence: 13,
        rules: 'all',
        baseline: BASELINE,
      },
    });
    expect(await baselineOfTrial(updateDir)).toEqual(BASELINE);
    await store.close();
  });
});

describe("the release's file host", () => {
  const made: string[] = [];
  afterEach(async () => {
    for (const dir of made.splice(0)) await rm(dir, { recursive: true, force: true });
  });

  it('is read from supervisor/release-config.json beside the bundle, and is null without it', async () => {
    const release = await mkdtemp(join(tmpdir(), 'updater-release-'));
    made.push(release);
    await mkdir(join(release, 'bundle'));
    expect(releaseDirOf(join(release, 'bundle'))).toBe(release);
    expect(await readFileBase(release)).toBeNull();
    await mkdir(join(release, 'supervisor'));
    const base = 'https://files.example.test/player';
    await writeFile(join(release, 'supervisor', 'release-config.json'), releaseConfigBytes(base)!);
    expect(await readFileBase(release)).toBe(base);
    await writeFile(join(release, 'supervisor', 'release-config.json'), '{"fileBase": "x"}');
    expect(await readFileBase(release)).toBeNull();
  });
});

const made: string[] = [];
afterEach(async () => {
  for (const dir of made.splice(0)) await rm(dir, { recursive: true, force: true });
});
