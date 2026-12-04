// The updater's settings (updater.ts): off without the launcher, every setting the launcher gives
// read strictly, and the release's own file host found beside its main.js.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startFakeHost, type FakeHost } from './update/fake-host.test-support.ts';
import { readRequest } from './update/notes.ts';
import {
  keySetBody,
  makeKey,
  releaseManifest,
  signKeySet,
  signRelease,
  TEST_ENVIRONMENT,
  TEST_PRODUCT,
} from './update/release.test-support.ts';
import { releaseConfigBytes } from './update/release-config.ts';
import { writeMarks, writeSelection } from './update/selection-files.ts';
import { cleanup, makeDevice, nextFiles, type Device } from './update/stage.test-support.ts';
import { UPDATE_BUDGET_BYTES } from './update/stage.ts';
import { LADDER_SETTINGS, START_GRACE_MS } from './watchdog.ts';
import {
  JOURNAL_KEEP_FREE_BYTES,
  keepFreeBytesOf,
  ladderSettingsOf,
  REPAIR_BASELINE,
  startRepair,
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
      expect(longer).toEqual({ ...LADDER_SETTINGS, startGraceMs: 520_000 });
    }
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

describe('repair mode', () => {
  let device: Device | null = null;
  let host: FakeHost | null = null;
  afterEach(async () => {
    await host?.close();
    if (device !== null) await cleanup(device);
    device = null;
    host = null;
  });

  const repairSettings = (on: Device): UpdateSettings => ({
    releaseId: 'factory',
    release: null,
    updateDir: on.updateDir,
    releasesDir: on.paths.releasesDir,
    trustDir: on.trustDir,
    product: TEST_PRODUCT,
    environment: TEST_ENVIRONMENT,
    judge: 'none',
    rules: null,
    repair: true,
    healthyWithinMs: 100_000,
  });

  /** The current release (13) damaged and trashed; the factory release runs in repair mode. */
  async function damagedCurrent(on: Device): Promise<void> {
    await writeSelection(on.updateDir, {
      ...on.initialSelection,
      current: on.next.key,
      currentDamaged: true,
    });
  }

  type Recorded = { event: string; fields: Record<string, unknown> };
  const recorder =
    (into: Recorded[]) =>
    (event: string, fields: Record<string, unknown> = {}) =>
      into.push({ event, fields });

  it('fetches the damaged current release with no token, stages it, and asks for it', async () => {
    device = await makeDevice();
    host = await startFakeHost();
    await host.publishRelease(device.next);
    await damagedCurrent(device);
    const events: string[] = [];
    const repair = startRepair({
      settings: repairSettings(device),
      fileBase: host.fileBase,
      mediaReserveBytes: 0,
      record: (event) => events.push(event),
    });
    expect(await repair.done).toBe(true);
    // The status route's facts: the repair target's download, no schedule.
    expect(repair.status()).toMatchObject({
      download: { phase: 'waiting', target: device.next.key },
      waiting: { key: device.next.key, repair: true },
      schedule: null,
    });
    expect(await readRequest(device.updateDir)).toEqual({
      kind: 'note',
      note: { release: device.next.key, baseline: REPAIR_BASELINE },
    });
    expect(events).toEqual(
      expect.arrayContaining(['update_repair_started', 'update_staged', 'update_repair_requested']),
    );
    // No request reached the API, and none carried a token.
    expect(host.requests.every((r) => r.server === 'files' && r.authorization === null)).toBe(true);
  });

  it('offers the highest key set version the device holds, not 1', async () => {
    device = await makeDevice();
    host = await startFakeHost();
    await host.publishRelease(device.next);
    await damagedCurrent(device);
    const [first, second] = device.trust.rootKeys;
    await writeFile(
      join(device.updateDir, 'keyset.json'),
      signKeySet(keySetBody({ version: 4, keys: [{ key: device.trust.releaseKey }] }), [
        first!,
        second!,
      ]),
    );
    const seen: Recorded[] = [];
    const repair = startRepair({
      settings: repairSettings(device),
      fileBase: host.fileBase,
      mediaReserveBytes: 0,
      record: recorder(seen),
    });
    expect(await repair.done).toBe(true);
    expect(seen.find((r) => r.event === 'update_repair_started')?.fields).toEqual({
      sequence: 13,
      keysetVersion: 4,
    });
    expect(seen.find((r) => r.event === 'update_target')?.fields).toMatchObject({
      keysetVersion: 4,
    });
  });

  it('gives way to the next confirmed release when the target is rejected (its key set was lost)', async () => {
    device = await makeDevice();
    host = await startFakeHost();
    // Release 13 as the file host holds it: signed by a key the device no longer knows.
    const published = host.pathOf(TEST_PRODUCT, '13');
    await mkdir(published, { recursive: true });
    await writeFile(
      join(published, 'release.json'),
      signRelease(releaseManifest(nextFiles(), { sequence: 13 }), [makeKey()]),
    );
    // Release 12, confirmed, is gone from the disk too, and on the file host.
    await rm(join(device.paths.releasesDir, device.old.id), { recursive: true });
    await host.publishRelease(device.old);
    await damagedCurrent(device);
    const seen: Recorded[] = [];
    const repair = startRepair({
      settings: repairSettings(device),
      fileBase: host.fileBase,
      mediaReserveBytes: 0,
      record: recorder(seen),
    });
    expect(await repair.done).toBe(true);
    expect(seen.map((r) => r.event)).toEqual(
      expect.arrayContaining(['update_rejected', 'update_repair_next', 'update_repair_requested']),
    );
    expect(seen.find((r) => r.event === 'update_repair_next')?.fields).toEqual({
      sequence: 13,
      outcome: 'rejected',
    });
    expect(await readRequest(device.updateDir)).toEqual({
      kind: 'note',
      note: { release: device.old.key, baseline: REPAIR_BASELINE },
    });
  });

  it('gives way to the next on a refusal, and holds once none is left: no endless wait', async () => {
    device = await makeDevice();
    host = await startFakeHost();
    await host.publishRelease(device.next);
    await damagedCurrent(device);
    // Both candidates are marked bad: the decide step refuses each.
    await writeMarks(device.updateDir, {
      ...device.initialMarks,
      bad: [device.next.key, device.old.key],
    });
    const seen: Recorded[] = [];
    const repair = startRepair({
      settings: repairSettings(device),
      fileBase: host.fileBase,
      mediaReserveBytes: 0,
      record: recorder(seen),
    });
    expect(await repair.done).toBe(false);
    expect(
      seen.filter((r) => r.event.startsWith('update_repair')).map((r) => [r.event, r.fields]),
    ).toEqual([
      ['update_repair_started', { sequence: 13, keysetVersion: 1 }],
      ['update_repair_next', { sequence: 13, outcome: 'refused' }],
      ['update_repair_started', { sequence: 12, keysetVersion: 1 }],
      ['update_repair_next', { sequence: 12, outcome: 'refused' }],
      ['update_repair_held', { reason: 'no_release_left' }],
    ]);
    expect(await readRequest(device.updateDir)).toEqual({ kind: 'none' });
  });

  it('holds when the selection names nothing to repair', async () => {
    const updateDir = await mkdtemp(join(tmpdir(), 'updater-repair-'));
    made.push(updateDir);
    const events: string[] = [];
    const repair = startRepair({
      settings: {
        releaseId: 'factory',
        release: null,
        updateDir,
        releasesDir: updateDir,
        trustDir: updateDir,
        product: TEST_PRODUCT,
        environment: TEST_ENVIRONMENT,
        judge: 'none',
        rules: null,
        repair: true,
        healthyWithinMs: 100_000,
      },
      fileBase: 'https://files.example.test',
      mediaReserveBytes: 0,
      record: (event) => events.push(event),
    });
    expect(await repair.done).toBe(false);
    expect(events).toEqual(['update_repair_held']);
  });
});

const made: string[] = [];
afterEach(async () => {
  for (const dir of made.splice(0)) await rm(dir, { recursive: true, force: true });
});
