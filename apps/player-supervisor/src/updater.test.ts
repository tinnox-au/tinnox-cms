// The updater's settings (updater.ts): off without the launcher, every setting the launcher gives
// read strictly, and the release's own file host found beside its main.js.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startFakeHost, type FakeHost } from './update/fake-host.test-support.ts';
import { readRequest } from './update/notes.ts';
import { TEST_ENVIRONMENT, TEST_PRODUCT } from './update/release.test-support.ts';
import { releaseConfigBytes } from './update/release-config.ts';
import { writeSelection } from './update/selection-files.ts';
import { cleanup, makeDevice, type Device } from './update/stage.test-support.ts';
import { UPDATE_BUDGET_BYTES } from './update/stage.ts';
import {
  JOURNAL_KEEP_FREE_BYTES,
  keepFreeBytesOf,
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

  it('fetches the damaged current release with no token, stages it, and asks for it', async () => {
    device = await makeDevice();
    host = await startFakeHost();
    await host.publishRelease(device.next);
    // The current release was damaged and trashed; the factory release runs in repair mode.
    await writeSelection(device.updateDir, {
      ...device.initialSelection,
      current: device.next.key,
      currentDamaged: true,
    });
    const settings: UpdateSettings = {
      releaseId: 'factory',
      release: null,
      updateDir: device.updateDir,
      releasesDir: device.paths.releasesDir,
      trustDir: device.trustDir,
      product: TEST_PRODUCT,
      environment: TEST_ENVIRONMENT,
      judge: 'none',
      rules: null,
      repair: true,
      healthyWithinMs: 100_000,
    };
    const events: string[] = [];
    const repair = startRepair({
      settings,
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
