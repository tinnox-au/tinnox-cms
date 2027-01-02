// Repair mode (repair.ts) against the fake host: which releases it tries and in what order, when
// one gives way to the next, the probe for a key set nothing names, and that every hold is tried
// again. Time is a virtual clock.
import { chmod, lstat, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { KEYSET_PROBE_MAX, RETRY_FIRST_MS, type AttemptReport } from './download.ts';
import { startFakeHost, VirtualClock, type FakeHost } from './fake-host.test-support.ts';
import { NO_IMAGE_FEATURES } from './image-features.ts';
import { KEYSET_FILE, verifyKeySet } from './keyset.ts';
import { readRequest, writeRequest } from './notes.ts';
import {
  keySetBody,
  makeKey,
  releaseManifest,
  signKeySet,
  signRelease,
  TEST_ENVIRONMENT,
  TEST_PRODUCT,
  type TestKey,
} from './release.test-support.ts';
import { MARKS_FILE, writeMarks, writeSelection } from './selection-files.ts';
import { EMPTY_MARKS, FACTORY, type Marks, type ReleaseKey, type Selection } from './selection.ts';
import { realFileOps } from './fs-ops.ts';
import { installRelease } from './stage.ts';
import {
  CANNOT_READ,
  changeReleaseFile,
  cleanup,
  decideOn,
  LISTED_FILE,
  makeDevice,
  NEVER_REPAIRED,
  nextFiles,
  readsAsRoot,
  signedRelease,
  sourceOf,
  type Device,
  type TestRelease,
  withKeyIdChanged,
  withSignatureChanged,
} from './stage.test-support.ts';
import {
  candidateEndOf,
  REPAIR_BASELINE,
  REPAIR_FAILURES_BEFORE_NEXT,
  REPAIR_RETRY_MS,
  refusedByDevice,
  repairCandidates,
  startRepair,
  type RepairParts,
  type RepairSettings,
} from './repair.ts';

let device: Device | null = null;
let host: FakeHost | null = null;
const made: string[] = [];
afterEach(async () => {
  await host?.close();
  if (device !== null) await cleanup(device);
  device = null;
  host = null;
  for (const dir of made.splice(0)) await rm(dir, { recursive: true, force: true });
});

const repairSettings = (on: Device): RepairSettings => ({
  release: null,
  updateDir: on.updateDir,
  releasesDir: on.paths.releasesDir,
  trustDir: on.trustDir,
  product: TEST_PRODUCT,
  environment: TEST_ENVIRONMENT,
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
const repairEvents = (seen: readonly Recorded[]) =>
  seen.filter((r) => r.event.startsWith('update_repair')).map((r) => [r.event, r.fields]);

/** A repair over the device and the host, with every line it records. */
function repairOf(on: Device, from: FakeHost, extra: Partial<RepairParts> = {}) {
  const seen: Recorded[] = [];
  const repair = startRepair({
    settings: repairSettings(on),
    fileBase: from.fileBase,
    keepFreeBytes: 0,
    imageFeatures: NO_IMAGE_FEATURES,
    record: recorder(seen),
    // The rate cap's sleeps would wait for a held clock.
    rateBytesPerSecond: Number.POSITIVE_INFINITY,
    ...extra,
  });
  return { repair, seen };
}

const requested = async (on: Device) => readRequest(on.updateDir);
const requestFor = (key: ReleaseKey) => ({
  kind: 'note',
  note: { release: key, baseline: REPAIR_BASELINE },
});

describe('repair mode', () => {
  it('fetches the damaged current release with no token, stages it, and asks for it', async () => {
    device = await makeDevice();
    host = await startFakeHost();
    await host.publishRelease(device.next);
    await damagedCurrent(device);
    const { repair, seen } = repairOf(device, host);
    expect(await repair.done).toBe(true);
    // The status route's facts: the repair target's download.
    expect(repair.status()).toMatchObject({
      download: { phase: 'waiting', target: device.next.key },
      waiting: { key: device.next.key, repair: true },
    });
    expect(await requested(device)).toEqual(requestFor(device.next.key));
    expect(seen.map((r) => r.event)).toEqual(
      expect.arrayContaining(['update_repair_started', 'update_staged', 'update_repair_requested']),
    );
    // No request reached the API, and none carried a token.
    expect(host.requests.every((r) => r.server === 'files' && r.authorization === null)).toBe(true);
  });

  it('repairs a release that needs an image feature the image lacks: a repair is never skipped', async () => {
    device = await makeDevice();
    host = await startFakeHost();
    // Release 13 again, with a need in its signed manifest that no image has (design 17.5).
    const needing = signedRelease(device.trust, 13, nextFiles(), {
      imageFeatures: ['display-mode-1'],
    });
    await host.publishRelease(needing);
    await writeSelection(device.updateDir, {
      ...device.initialSelection,
      current: needing.key,
      currentDamaged: true,
    });
    const { repair, seen } = repairOf(device, host, { imageFeatures: NO_IMAGE_FEATURES });
    expect(await repair.done).toBe(true);
    expect(await requested(device)).toEqual(requestFor(needing.key));
    expect(seen.filter((r) => r.event === 'update_refused')).toEqual([]);
    expect(seen.find((r) => r.event === 'update_staged')?.fields).toMatchObject({
      sequence: 13,
      repair: true,
    });
  });

  it('offers the highest key set version the device holds, not 1', async () => {
    device = await makeDevice();
    host = await startFakeHost();
    await host.publishRelease(device.next);
    await damagedCurrent(device);
    const [first, second] = device.trust.rootKeys;
    await writeFile(
      join(device.updateDir, KEYSET_FILE),
      signKeySet(keySetBody({ version: 4, keys: [{ key: device.trust.releaseKey }] }), [
        first!,
        second!,
      ]),
    );
    const { repair, seen } = repairOf(device, host);
    expect(await repair.done).toBe(true);
    expect(seen.find((r) => r.event === 'update_repair_started')?.fields).toEqual({
      sequence: 13,
      keysetVersion: 4,
    });
    expect(seen.find((r) => r.event === 'update_target')?.fields).toMatchObject({
      keysetVersion: 4,
    });
  });

  it('gives way to the next on a refusal, and tries the list again after a long wait once none is left', async () => {
    device = await makeDevice();
    host = await startFakeHost();
    await host.publishRelease(device.next);
    await damagedCurrent(device);
    // Both candidates are marked bad: the decide step refuses each.
    await writeMarks(device.updateDir, {
      ...device.initialMarks,
      bad: [device.next.key, device.old.key],
    });
    const clock = new VirtualClock({ holdSleeps: true });
    const { repair, seen } = repairOf(device, host, { clock });
    const onePass = [
      ['update_repair_started', { sequence: 13, keysetVersion: 1 }],
      ['update_repair_next', { sequence: 13, outcome: 'refused' }],
      ['update_repair_started', { sequence: 12, keysetVersion: 1 }],
      ['update_repair_next', { sequence: 12, outcome: 'refused' }],
      ['update_repair_held', { reason: 'no_release_left', retryInMs: REPAIR_RETRY_MS }],
    ];
    await clock.untilHeld();
    expect(repairEvents(seen)).toEqual(onePass);
    expect(REPAIR_RETRY_MS).toBe(6 * 60 * 60_000);
    clock.advance(REPAIR_RETRY_MS - 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(repairEvents(seen)).toEqual(onePass);
    clock.advance(1);
    await clock.untilHeld();
    expect(repairEvents(seen)).toEqual([...onePass, ...onePass]);
    // A stop ends the wait: nothing is asked for.
    await repair.stop();
    expect(await repair.done).toBe(false);
    expect(await requested(device)).toEqual({ kind: 'none' });
  });

  it.each([
    ['not there (404)', null],
    ['refused by the bucket (403)', 403],
    ['gone (410)', 410],
    ['failing (503)', 503],
  ])(
    'gives way to the next when the release.json is %s, and the next release is asked for',
    async (_what, status) => {
      device = await makeDevice();
      host = await startFakeHost();
      await damagedCurrent(device);
      // 12, confirmed, is gone from the disk and on the host; 13 is not served.
      await rm(join(device.paths.releasesDir, device.old.id), { recursive: true });
      await host.publishRelease(device.old);
      if (status !== null) {
        await host.publishRelease(device.next);
        host.fault({ kind: 'status', status }, { match: (path) => path.includes('/13/') });
      }
      const { repair, seen } = repairOf(device, host, {
        clock: new VirtualClock({ holdSleeps: true }),
      });
      expect(await repair.done).toBe(true);
      expect(repairEvents(seen)).toEqual([
        ['update_repair_started', { sequence: 13, keysetVersion: 1 }],
        ['update_repair_next', { sequence: 13, outcome: 'not_served' }],
        ['update_repair_started', { sequence: 12, keysetVersion: 1 }],
        ['update_repair_requested', { sequence: 12 }],
      ]);
      // One request for 13's release.json, and no wait for it: the downloader's retry is cut.
      expect(host.fileRequests().filter((r) => r.path.includes('/13/'))).toHaveLength(1);
      expect(await requested(device)).toEqual(requestFor(device.old.key));
    },
  );

  it('gives way to the next once a release failed three times for any reason: a file the host lacks', async () => {
    device = await makeDevice();
    host = await startFakeHost();
    await host.publishRelease(device.next);
    const file = device.next.release.manifest.files[1]?.sha256 ?? '';
    await rm(host.pathOf(TEST_PRODUCT, '13', file));
    await rm(join(device.paths.releasesDir, device.old.id), { recursive: true });
    await host.publishRelease(device.old);
    await damagedCurrent(device);
    // The downloader's waits between attempts pass at once.
    const clock = new VirtualClock();
    const { repair, seen } = repairOf(device, host, { clock });
    expect(await repair.done).toBe(true);
    expect(
      seen
        .filter((r) => r.event === 'update_failed')
        .map((r) => [r.fields['step'], r.fields['reason']]),
    ).toEqual(Array.from({ length: REPAIR_FAILURES_BEFORE_NEXT }, () => ['file', 'not_found']));
    // The downloader's own waits came between: 5 minutes, then 10.
    expect(clock.slept.filter((ms) => ms >= RETRY_FIRST_MS).slice(0, 2)).toEqual([
      RETRY_FIRST_MS,
      2 * RETRY_FIRST_MS,
    ]);
    expect(seen.find((r) => r.event === 'update_repair_next')?.fields).toEqual({
      sequence: 13,
      outcome: 'failing',
    });
    expect(await requested(device)).toEqual(requestFor(device.old.key));
  });

  it('gives way to the next once a release failed its hash three times', async () => {
    device = await makeDevice();
    host = await startFakeHost();
    await host.publishRelease(device.next);
    const file = device.next.release.manifest.files[1]?.sha256 ?? '';
    host.fault({ kind: 'corrupt', offset: 5000 }, { match: (path) => path.endsWith(file) });
    await rm(join(device.paths.releasesDir, device.old.id), { recursive: true });
    await host.publishRelease(device.old);
    await damagedCurrent(device);
    const { repair, seen } = repairOf(device, host, { clock: new VirtualClock() });
    expect(await repair.done).toBe(true);
    expect(
      seen.filter((r) => r.event === 'update_failed').map((r) => r.fields['hashFailures']),
    ).toEqual([1, 2, 3]);
    expect(seen.find((r) => r.event === 'update_repair_next')?.fields).toEqual({
      sequence: 13,
      outcome: 'failing',
    });
    expect(await requested(device)).toEqual(requestFor(device.old.key));
  });
});

describe('repair mode: every hold is tried again', () => {
  it('no candidate (one failed read of the selection and the marks): tried again, and repaired then', async () => {
    device = await makeDevice();
    host = await startFakeHost();
    await host.publishRelease(device.next);
    // Nothing reads: neither file is there.
    await rm(join(device.updateDir, 'selection.json'));
    await rm(join(device.updateDir, 'marks.json'));
    const clock = new VirtualClock({ holdSleeps: true });
    const { repair, seen } = repairOf(device, host, { clock });
    await clock.untilHeld();
    expect(repairEvents(seen)).toEqual([
      ['update_repair_held', { reason: 'no_target', retryInMs: REPAIR_RETRY_MS }],
    ]);
    // They read by the next round.
    await damagedCurrent(device);
    clock.advance(REPAIR_RETRY_MS);
    expect(await repair.done).toBe(true);
    expect(await requested(device)).toEqual(requestFor(device.next.key));
  });

  it('a request that cannot be written: logged, held, and written at the next round from the staged release', async () => {
    device = await makeDevice();
    host = await startFakeHost();
    await host.publishRelease(device.next);
    await damagedCurrent(device);
    const clock = new VirtualClock({ holdSleeps: true });
    let fail = true;
    const { repair, seen } = repairOf(device, host, {
      clock,
      writeRequest: async (dir, request) => {
        if (fail) {
          fail = false;
          throw Object.assign(new Error('no space'), { code: 'ENOSPC' });
        }
        await writeRequest(dir, request);
      },
    });
    // The round fetches and stages the release over real files and requests, which take what the
    // machine takes (vi.waitFor's 1 s did not, on a busy CI runner on 13 Dec). Its end is the
    // hold: the first sleep. Every event is named if it is another one, such as a retry.
    await clock.untilHeld();
    expect(repairEvents(seen).slice(1), seen.map((r) => r.event).join(', ')).toEqual([
      ['update_repair_failed', { error: 'Error' }],
      ['update_repair_held', { reason: 'failed', retryInMs: REPAIR_RETRY_MS }],
    ]);
    expect(await requested(device)).toEqual({ kind: 'none' });
    const requests = host.fileRequests().length;
    clock.advance(REPAIR_RETRY_MS);
    expect(await repair.done).toBe(true);
    expect(await requested(device)).toEqual(requestFor(device.next.key));
    // The release was staged already: nothing is fetched again.
    expect(host.fileRequests()).toHaveLength(requests);
    expect(seen.filter((r) => r.event === 'update_staged').map((r) => r.fields['already'])).toEqual(
      [false, true],
    );
  });

  it('holds for good only without a file host, and says so once', async () => {
    const updateDir = await mkdtemp(join(tmpdir(), 'repair-'));
    made.push(updateDir);
    const seen: Recorded[] = [];
    const repair = startRepair({
      settings: {
        release: null,
        updateDir,
        releasesDir: updateDir,
        trustDir: updateDir,
        product: TEST_PRODUCT,
        environment: TEST_ENVIRONMENT,
      },
      fileBase: null,
      keepFreeBytes: 0,
      imageFeatures: NO_IMAGE_FEATURES,
      record: recorder(seen),
    });
    expect(await repair.done).toBe(false);
    expect(repairEvents(seen)).toEqual([['update_repair_held', { reason: 'no_file_host' }]]);
  });
});

describe('repair mode: the releases it tries', () => {
  const r10 = { sequence: 10, manifestHash: 'd'.repeat(64) };
  const r11 = { sequence: 11, manifestHash: 'c'.repeat(64) };
  const target = (key: ReleaseKey) => ({ key, role: 'target' });
  const confirmed = (key: ReleaseKey) => ({ key, role: 'confirmed' });
  const demotedOne = (key: ReleaseKey) => ({ key, role: 'demoted' });

  // Every list below is exact, and each selection names a release behind the current one (10) that
  // no mark confirms: that one is never asked for.
  it('the repair target first, then the confirmed releases, highest first', async () => {
    device = await makeDevice();
    await writeSelection(device.updateDir, {
      ...device.initialSelection,
      current: device.next.key,
      currentDamaged: true,
      previous: r10,
    });
    await writeMarks(device.updateDir, {
      ...device.initialMarks,
      confirmed: [
        { release: r11, minSequence: 9 },
        { release: device.old.key, minSequence: 9 },
        { release: device.next.key, minSequence: 9 },
      ],
    });
    expect(await repairCandidates(device.updateDir)).toEqual([
      target(device.next.key),
      confirmed(device.old.key),
      confirmed(r11),
    ]);
  });

  it('a demoted release that no mark confirms last, and marked so; the target marked wherever it stands', async () => {
    device = await makeDevice();
    const demoted = (key: ReleaseKey, last: Selection['last'] = null) =>
      writeSelection(device!.updateDir, {
        ...device!.initialSelection,
        current: r11,
        previous: r10,
        demoted: key,
        last,
      });
    await demoted(device.next.key);
    expect(await repairCandidates(device.updateDir)).toEqual([
      target(r11),
      confirmed(device.old.key),
      demotedOne(device.next.key),
    ]);
    // Also after a release that goes behind the others, as the launcher refused it.
    await demoted(device.next.key, {
      result: 'rejected',
      sequence: 11,
      reason: 'state_incompatible',
    });
    expect(await repairCandidates(device.updateDir)).toEqual([
      confirmed(device.old.key),
      target(r11),
      demotedOne(device.next.key),
    ]);
    // One that a mark confirms is tried as any confirmed one, once.
    await demoted(device.old.key);
    expect(await repairCandidates(device.updateDir)).toEqual([
      target(r11),
      confirmed(device.old.key),
    ]);
    // With the factory release as the current one it is the target itself.
    await writeSelection(device.updateDir, {
      ...device.initialSelection,
      current: null,
      demoted: device.next.key,
    });
    expect(await repairCandidates(device.updateDir)).toEqual([
      target(device.next.key),
      confirmed(device.old.key),
    ]);
  });

  /** After lost files (CMS-311): 13 took the place of 12, and the marks confirm neither. */
  async function demotedAfterLostFiles(
    on: Device,
    marks: Partial<Marks> = {},
    last: Selection['last'] = null,
  ): Promise<void> {
    await writeSelection(on.updateDir, {
      ...on.initialSelection,
      current: on.next.key,
      demoted: on.old.key,
      last,
    });
    // Without this the older generation would still name 12 as confirmed.
    await rm(join(on.updateDir, MARKS_FILE));
    await writeMarks(on.updateDir, { ...EMPTY_MARKS, level: 1, ...marks });
  }

  /** A release's directory is there, and holds a copy that reads and that nothing replaces (`kept`). */
  async function neverReplaced(on: Device, release: TestRelease): Promise<void> {
    const dir = join(on.paths.releasesDir, release.id);
    await mkdir(dir);
    await writeFile(join(dir, 'release.json'), withKeyIdChanged(release.release.bytes));
  }

  /** A release's directory is there and cannot be read. False for root, which reads every file. */
  async function unreadable(on: Device, release: { readonly id: string }): Promise<boolean> {
    if (process.getuid?.() === 0) return false;
    const dir = join(on.paths.releasesDir, release.id);
    await mkdir(dir);
    await writeFile(join(dir, 'release.json'), 'there, and no one may read it', { mode: 0 });
    return true;
  }

  const failuresOf = (seen: readonly Recorded[]) =>
    seen
      .filter((r) => r.event === 'update_failed')
      .map((r) => [r.fields['step'], r.fields['reason']]);
  const UNREADABLE_THREE_TIMES = Array.from({ length: REPAIR_FAILURES_BEFORE_NEXT }, () => [
    'stage',
    'unreadable',
  ]);

  // CMS-319. 12 is on the disk, whole, and may be one that never works, so it is not asked for.
  it('a current release whose directory cannot be read is fetched again after three failures, and takes its place', async () => {
    device = await makeDevice();
    host = await startFakeHost();
    await host.publishRelease(device.next);
    await demotedAfterLostFiles(device);
    if (!(await unreadable(device, device.next))) return;
    const clock = new VirtualClock();
    const { repair, seen } = repairOf(device, host, { clock });
    expect(await repair.done).toBe(true);
    expect(failuresOf(seen)).toEqual(UNREADABLE_THREE_TIMES);
    // The read had 15 minutes to pass: the downloader's waits between the three.
    // (A third begins with the third failure, and the end of that downloader cuts it.)
    expect(clock.slept.filter((ms) => ms >= RETRY_FIRST_MS).slice(0, 2)).toEqual([
      RETRY_FIRST_MS,
      2 * RETRY_FIRST_MS,
    ]);
    expect(repairEvents(seen)).toEqual([
      ['update_repair_started', { sequence: 13, keysetVersion: 1 }],
      ['update_repair_next', { sequence: 13, outcome: 'unreadable' }],
      ['update_repair_replacing', { sequence: 13 }],
      ['update_repair_started', { sequence: 13, keysetVersion: 1 }],
      ['update_repair_requested', { sequence: 13 }],
    ]);
    expect(await requested(device)).toEqual(requestFor(device.next.key));
    const names = await readdir(device.paths.releasesDir);
    expect(names.sort()).toEqual([device.old.id, device.next.id].sort());
  });

  it('a current release held in a copy that is never replaced gives way to the demoted one on the disk', async () => {
    device = await makeDevice();
    host = await startFakeHost();
    await host.publishRelease(device.next);
    await demotedAfterLostFiles(device);
    await neverReplaced(device, device.next);
    const { repair, seen } = repairOf(device, host, { clock: new VirtualClock() });
    expect(await repair.done).toBe(true);
    // Once more with leave to replace it, which ends at once.
    expect(failuresOf(seen)).toEqual([...UNREADABLE_THREE_TIMES, ['stage', 'unreadable']]);
    expect(repairEvents(seen)).toEqual([
      ['update_repair_started', { sequence: 13, keysetVersion: 1 }],
      ['update_repair_next', { sequence: 13, outcome: 'unreadable' }],
      ['update_repair_replacing', { sequence: 13 }],
      ['update_repair_started', { sequence: 13, keysetVersion: 1 }],
      ['update_repair_next', { sequence: 13, outcome: 'unreadable' }],
      ['update_repair_started', { sequence: 12, keysetVersion: 1 }],
      ['update_repair_requested', { sequence: 12 }],
    ]);
    // It is whole on the disk, so the host is not asked for it.
    expect(host.fileRequests().filter((r) => r.path.includes('/12/'))).toEqual([]);
    expect(await requested(device)).toEqual(requestFor(device.old.key));
  });

  // A confirmed release may be whole on the disk, where it needs neither the host nor the wait. So it
  // comes before the target's copy is replaced, and the device goes on with that older release.
  it.each([
    ['first on the list', null],
    [
      'behind the confirmed one, as the launcher refused it',
      { result: 'rejected', sequence: 13, reason: 'state_incompatible' },
    ],
  ] as const)(
    'the target cannot be read and a confirmed release is whole on the disk: that one is asked for, before the target is fetched again; the target %s',
    async (_what, last) => {
      device = await makeDevice();
      host = await startFakeHost();
      await host.publishRelease(device.next);
      host.fault({ kind: 'status', status: 503 }, { match: (path) => !path.endsWith('.json') });
      await writeSelection(device.updateDir, {
        ...device.initialSelection,
        current: device.next.key,
        last,
      });
      if (!(await unreadable(device, device.next))) return;
      const dir = join(device.paths.releasesDir, device.next.id);
      const before = (await lstat(dir)).ino;
      const clock = new VirtualClock();
      const { repair, seen } = repairOf(device, host, { clock });
      expect(await repair.done).toBe(true);
      expect(repairEvents(seen)).toEqual([
        ...(last === null
          ? [
              ['update_repair_started', { sequence: 13, keysetVersion: 1 }],
              ['update_repair_next', { sequence: 13, outcome: 'unreadable' }],
            ]
          : []),
        ['update_repair_started', { sequence: 12, keysetVersion: 1 }],
        ['update_repair_requested', { sequence: 12 }],
      ]);
      expect(await requested(device)).toEqual(requestFor(device.old.key));
      // No longer than before CMS-319: the three tries of the target, and none of its files asked for.
      expect(clock.slept.filter((ms) => ms >= RETRY_FIRST_MS).slice(0, 3)).toEqual(
        last === null ? [RETRY_FIRST_MS, 2 * RETRY_FIRST_MS, 4 * RETRY_FIRST_MS] : [],
      );
      expect(host.fileRequests().filter((r) => !r.path.endsWith('.json'))).toEqual([]);
      expect((await lstat(dir)).ino).toBe(before);
    },
  );

  /** releases/ takes no new name, as on a card that refuses every write. */
  const refuseWrites = (on: Device) => chmod(on.paths.releasesDir, 0o555);

  it.each([
    ['has no room for it', 'space', 'free_space', { keepFreeBytes: Number.MAX_SAFE_INTEGER }],
    ['refuses to write it', 'io', 'EACCES', {}],
  ] as const)(
    'a current release that cannot be read, and the card %s each time: the demoted one is asked for',
    async (_what, step, reason, extra) => {
      device = await makeDevice();
      host = await startFakeHost();
      await host.publishRelease(device.next);
      await demotedAfterLostFiles(device);
      if (!(await unreadable(device, device.next))) return;
      if (step === 'io') await refuseWrites(device);
      const { repair, seen } = repairOf(device, host, { clock: new VirtualClock(), ...extra });
      expect(await repair.done).toBe(true);
      expect(failuresOf(seen)).toEqual([
        ...UNREADABLE_THREE_TIMES,
        ...Array.from({ length: REPAIR_FAILURES_BEFORE_NEXT }, () => [step, reason]),
      ]);
      expect(repairEvents(seen).slice(3)).toEqual([
        ['update_repair_started', { sequence: 13, keysetVersion: 1 }],
        ['update_repair_next', { sequence: 13, outcome: 'not_replaced' }],
        ['update_repair_started', { sequence: 12, keysetVersion: 1 }],
        ['update_repair_requested', { sequence: 12 }],
      ]);
      expect(await requested(device)).toEqual(requestFor(device.old.key));
    },
  );

  // CMS-312: such a copy gives way to the same release from the host, so it opens nothing. 12 is on
  // the disk, whole, and may be one that never works.
  it.each([
    ['gone', () => null],
    ['empty', () => Buffer.alloc(0)],
    ['cut short', (whole: Uint8Array) => whole.subarray(0, -100)],
    ['changed in a signature', withSignatureChanged],
  ])(
    'a current release whose release.json is %s is fetched again, and the demoted one is not asked for',
    async (_what, damage) => {
      device = await makeDevice();
      host = await startFakeHost();
      await host.publishRelease(device.next);
      await demotedAfterLostFiles(device);
      const dir = join(device.paths.releasesDir, device.next.id);
      await mkdir(dir);
      const held = damage(device.next.release.bytes);
      if (held !== null) await writeFile(join(dir, 'release.json'), held);
      const { repair, seen } = repairOf(device, host, { clock: new VirtualClock() });
      expect(await repair.done).toBe(true);
      expect(repairEvents(seen)).toEqual([
        ['update_repair_started', { sequence: 13, keysetVersion: 1 }],
        ['update_repair_requested', { sequence: 13 }],
      ]);
      expect(await requested(device)).toEqual(requestFor(device.next.key));
    },
  );

  /** The downloader's waits pass at once; the one after a whole pass of repair mode is held. */
  class HeldAtTheEnd extends VirtualClock {
    override sleep(ms: number, signal?: AbortSignal): Promise<void> {
      this.holdSleeps = ms === REPAIR_RETRY_MS;
      return super.sleep(ms, signal);
    }
  }

  // What the rule costs (RES-182): 12 may be good, and only have hung. While the host serves the
  // release.json of 13 and not its files, the device shows the holding page, and looks again every six
  // hours. Before CMS-319 it went on to 12 after a quarter of an hour.
  it.each([
    ['fails each time', undefined, 'failing'],
    ['fails once, and the card refuses the copy after that', 1, 'failing'],
    // The first try that may replace the copy fails for the files, the second for the release.json:
    // no answer of the host opens the way to 12, whichever file it is for.
    ['fails, and then stops serving its release.json', undefined, 'not_served'],
  ] as const)(
    'RES-182: the current release cannot be read and the host %s: the demoted one is not asked for, and six hours later 13 is fetched',
    async (_what, times, outcome) => {
      device = await makeDevice();
      host = await startFakeHost();
      await host.publishRelease(device.next);
      await demotedAfterLostFiles(device);
      if (!(await unreadable(device, device.next))) return;
      const dir = join(device.paths.releasesDir, device.next.id);
      const before = (await lstat(dir)).ino;
      const files = device.next.release.manifest.files.map((file) => file.sha256);
      host.fault(
        { kind: 'status', status: 503 },
        {
          match: (path) => files.some((name) => path.endsWith(name)),
          ...(times === undefined ? {} : { times }),
        },
      );
      let asked = 0;
      if (outcome === 'not_served') {
        host.fault(
          { kind: 'status', status: 503 },
          { match: (path) => path.endsWith('/13/release.json') && ++asked > 4 },
        );
      }
      if (times !== undefined) await refuseWrites(device);
      const clock = new HeldAtTheEnd();
      const { repair, seen } = repairOf(device, host, { clock });
      await clock.untilHeld();
      expect(repairEvents(seen)).toEqual([
        ['update_repair_started', { sequence: 13, keysetVersion: 1 }],
        ['update_repair_next', { sequence: 13, outcome: 'unreadable' }],
        ['update_repair_replacing', { sequence: 13 }],
        ['update_repair_started', { sequence: 13, keysetVersion: 1 }],
        ['update_repair_next', { sequence: 13, outcome }],
        ['update_repair_held', { reason: 'no_release_left', retryInMs: REPAIR_RETRY_MS }],
      ]);
      expect(await requested(device)).toEqual({ kind: 'none' });
      // The whole round took half an hour (less where the host's answer for the release.json ended
      // it), and the old copy is where it was. The last wait of each downloader begins with its last
      // failure and is cut at once.
      const waits = [RETRY_FIRST_MS, 2 * RETRY_FIRST_MS, 4 * RETRY_FIRST_MS];
      expect(clock.slept.filter((ms) => ms >= RETRY_FIRST_MS)).toEqual([
        ...waits,
        ...(outcome === 'not_served' ? waits.slice(0, 2) : waits),
        REPAIR_RETRY_MS,
      ]);
      expect((await lstat(dir)).ino).toBe(before);
      // The host serves the files again, and the card takes them.
      host.clearFaults();
      await chmod(device.paths.releasesDir, 0o755);
      clock.advance(REPAIR_RETRY_MS);
      expect(await repair.done).toBe(true);
      expect(await requested(device)).toEqual(requestFor(device.next.key));
      expect((await lstat(dir)).ino).not.toBe(before);
    },
  );

  // Only a copy that cannot be read opens the way to the demoted one. Without it the device waits, as
  // it does for the host.
  it('the current release is gone and the card has no room for it: the demoted one is not asked for', async () => {
    device = await makeDevice();
    host = await startFakeHost();
    await host.publishRelease(device.next);
    await demotedAfterLostFiles(device);
    const clock = new HeldAtTheEnd();
    const { repair, seen } = repairOf(device, host, {
      clock,
      keepFreeBytes: Number.MAX_SAFE_INTEGER,
    });
    await clock.untilHeld();
    expect(repairEvents(seen)).toEqual([
      ['update_repair_started', { sequence: 13, keysetVersion: 1 }],
      ['update_repair_next', { sequence: 13, outcome: 'failing' }],
      ['update_repair_held', { reason: 'no_release_left', retryInMs: REPAIR_RETRY_MS }],
    ]);
    await repair.stop();
    expect(await requested(device)).toEqual({ kind: 'none' });
  });

  it('the current release cannot be read, the host fails, and the read passes: the old copy is asked for, with nothing fetched', async () => {
    device = await makeDevice();
    host = await startFakeHost();
    await host.publishRelease(device.next);
    await demotedAfterLostFiles(device);
    const installed = await installRelease(
      {
        fs: realFileOps,
        paths: device.paths,
        context: device.context,
        source: sourceOf(device.next),
        running: null,
        keepFreeBytes: 0,
      },
      device.next.release,
    );
    expect(installed.kind).toBe('staged');
    if (readsAsRoot('never reads')) return;
    const dir = join(device.paths.releasesDir, device.next.id);
    const before = (await lstat(dir)).ino;
    await chmod(join(dir, 'release.json'), 0);
    host.fault({ kind: 'truncate', afterBytes: 1 }, { match: (path) => !path.endsWith('.json') });
    const clock = new HeldAtTheEnd();
    const { repair } = repairOf(device, host, { clock });
    await clock.untilHeld();
    await chmod(join(dir, 'release.json'), 0o444);
    const files = () => host?.fileRequests().filter((r) => !r.path.endsWith('.json')).length;
    const asked = files();
    clock.advance(REPAIR_RETRY_MS);
    expect(await repair.done).toBe(true);
    expect(await requested(device)).toEqual(requestFor(device.next.key));
    expect(files()).toBe(asked);
    expect((await lstat(dir)).ino).toBe(before);
  });

  // The demoted release is on the disk, whole, in each of these: 12 may be one that never works, and
  // the current release is 13 for as long as a later answer of the host may bring it back.
  it.each([
    ['damaged or gone, and not on the host (404)', 'not_served', null],
    ['damaged or gone, and the host fails (503)', 'not_served', { kind: 'status', status: 503 }],
    ['damaged or gone, and the host breaks off', 'failing', { kind: 'truncate', afterBytes: 1 }],
  ] as const)(
    'the current release is %s: the demoted one is not asked for, and the device waits for the host',
    async (_what, outcome, fault) => {
      device = await makeDevice();
      host = await startFakeHost();
      if (fault !== null) {
        await host.publishRelease(device.next);
        host.fault(fault, { match: (path) => path.includes('/13/') });
      }
      await demotedAfterLostFiles(device);
      const clock = new HeldAtTheEnd();
      const { repair, seen } = repairOf(device, host, { clock });
      await clock.untilHeld();
      expect(repairEvents(seen)).toEqual([
        ['update_repair_started', { sequence: 13, keysetVersion: 1 }],
        ['update_repair_next', { sequence: 13, outcome }],
        ['update_repair_held', { reason: 'no_release_left', retryInMs: REPAIR_RETRY_MS }],
      ]);
      expect(await requested(device)).toEqual({ kind: 'none' });
      // The host answers again: 13 comes back at the next round.
      host.clearFaults();
      await host.publishRelease(device.next);
      clock.advance(REPAIR_RETRY_MS);
      expect(await repair.done).toBe(true);
      expect(await requested(device)).toEqual(requestFor(device.next.key));
    },
  );

  // The directory of 13 is there and cannot be read in each of these, and its release.json says no
  // before that matters. Only the directory's own fault may be one that no later answer ends.
  it.each([
    ['the decide step refuses it', 'refused', 'refused'],
    ['the host serves another release under its number', 'rejected', 'rejected'],
    ['the host serves it signed by a key no set lists', 'rejected_key', 'rejected_key'],
  ] as const)(
    'the current release gives way as %s: the demoted one is not asked for',
    async (_what, outcome, how) => {
      device = await makeDevice();
      host = await startFakeHost();
      await host.publishRelease(device.next);
      const served = host.pathOf(TEST_PRODUCT, '13', 'release.json');
      if (how === 'rejected') await writeFile(served, device.old.release.bytes);
      if (how === 'rejected_key') {
        const manifest = device.next.release.bytes.toString().split('\n')[1] ?? '';
        await writeFile(served, signRelease(manifest, [makeKey()]));
      }
      await demotedAfterLostFiles(device, how === 'refused' ? { bad: [device.next.key] } : {});
      if (!(await unreadable(device, device.next))) return;
      const clock = new HeldAtTheEnd();
      const { repair, seen } = repairOf(device, host, { clock });
      await clock.untilHeld();
      expect(
        repairEvents(seen).filter(([event]) => event !== 'update_repair_keyset_probe'),
      ).toEqual([
        ['update_repair_started', { sequence: 13, keysetVersion: 1 }],
        ['update_repair_next', { sequence: 13, outcome }],
        ['update_repair_held', { reason: 'no_release_left', retryInMs: REPAIR_RETRY_MS }],
      ]);
      await repair.stop();
      expect(await requested(device)).toEqual({ kind: 'none' });
    },
  );

  // 14 is confirmed, 13 is the repair target and 12 the demoted one. The launcher refused 13 at the
  // last request in the second of each pair, so 13 stands after 14: its place says nothing.
  const refusedLast = { result: 'rejected', sequence: 13, reason: 'state_incompatible' } as const;
  it.each([
    ['first on the list', null, [13, 14]],
    ['behind the confirmed one, as the launcher refused it', refusedLast, [14, 13]],
  ])(
    'a confirmed release that cannot be read opens nothing: the target waits for the host, and the demoted one is not asked for; the target %s',
    async (_what, last, order) => {
      device = await makeDevice();
      host = await startFakeHost();
      const r14 = signedRelease(device.trust, 14, nextFiles());
      await host.publishRelease(r14);
      await demotedAfterLostFiles(
        device,
        { confirmed: [{ release: r14.key, minSequence: 9 }] },
        last,
      );
      if (!(await unreadable(device, r14))) return;
      const clock = new HeldAtTheEnd();
      const { repair, seen } = repairOf(device, host, { clock });
      await clock.untilHeld();
      const outcomes: Record<number, string> = { 13: 'not_served', 14: 'unreadable' };
      expect(repairEvents(seen)).toEqual([
        ...order.flatMap((sequence) => [
          ['update_repair_started', { sequence, keysetVersion: 1 }],
          ['update_repair_next', { sequence, outcome: outcomes[sequence] }],
        ]),
        ['update_repair_held', { reason: 'no_release_left', retryInMs: REPAIR_RETRY_MS }],
      ]);
      expect(await requested(device)).toEqual({ kind: 'none' });
      // The host serves 13 at the next round, and it comes back.
      await host.publishRelease(device.next);
      clock.advance(REPAIR_RETRY_MS);
      expect(await repair.done).toBe(true);
      expect(await requested(device)).toEqual(requestFor(device.next.key));
    },
  );

  it.each([
    ['first on the list', null, [13, 14]],
    ['behind the confirmed one, as the launcher refused it', refusedLast, [14, 13]],
  ])(
    'the target is held in a copy that is never replaced and a confirmed release is not served: the demoted one is asked for; the target %s',
    async (_what, last, order) => {
      device = await makeDevice();
      host = await startFakeHost();
      await host.publishRelease(device.next);
      const r14 = signedRelease(device.trust, 14, nextFiles());
      await demotedAfterLostFiles(
        device,
        { confirmed: [{ release: r14.key, minSequence: 9 }] },
        last,
      );
      await neverReplaced(device, device.next);
      const { repair, seen } = repairOf(device, host, { clock: new VirtualClock() });
      expect(await repair.done).toBe(true);
      const outcomes: Record<number, string> = { 13: 'unreadable', 14: 'not_served' };
      // The target once more at the end, with leave to replace its copy.
      expect(seen.filter((r) => r.event === 'update_repair_next').map((r) => r.fields)).toEqual(
        [...order, 13].map((sequence) => ({ sequence, outcome: outcomes[sequence] })),
      );
      expect(await requested(device)).toEqual(requestFor(device.old.key));
    },
  );

  it.each([
    ['marked bad', 'bad', (on: Device): Partial<Marks> => ({ bad: [on.old.key] })],
    ['below the floor the marks hold', 'below_floor', (): Partial<Marks> => ({ floor: 13 })],
  ])('a demoted release that is %s is refused, and not asked for', async (_what, reason, marks) => {
    device = await makeDevice();
    host = await startFakeHost();
    await host.publishRelease(device.next);
    await demotedAfterLostFiles(device, marks(device));
    await neverReplaced(device, device.next);
    const clock = new HeldAtTheEnd();
    const { repair, seen } = repairOf(device, host, { clock });
    await clock.untilHeld();
    expect(seen.filter((r) => r.event === 'update_refused').map((r) => r.fields)).toEqual([
      expect.objectContaining({ sequence: 12, reason }),
    ]);
    expect(repairEvents(seen).at(-1)).toEqual([
      'update_repair_held',
      { reason: 'no_release_left', retryInMs: REPAIR_RETRY_MS },
    ]);
    await repair.stop();
    expect(await requested(device)).toEqual({ kind: 'none' });
  });

  it('a release the launcher refused at the last request goes last', async () => {
    device = await makeDevice();
    await writeSelection(device.updateDir, {
      ...device.initialSelection,
      current: device.next.key,
      currentDamaged: true,
      last: { result: 'rejected', sequence: 13, reason: 'state_incompatible' },
    });
    expect(await repairCandidates(device.updateDir)).toEqual([
      confirmed(device.old.key),
      target(device.next.key),
    ]);
    // Any other last result leaves the order.
    await writeSelection(device.updateDir, {
      ...device.initialSelection,
      current: device.next.key,
      currentDamaged: true,
      last: { result: 'demoted', sequence: 13, reason: null },
    });
    expect(await repairCandidates(device.updateDir)).toEqual([
      target(device.next.key),
      confirmed(device.old.key),
    ]);
  });

  it('asks for the next candidate, not again for the one the launcher refused', async () => {
    device = await makeDevice();
    host = await startFakeHost();
    await host.publishRelease(device.next);
    await host.publishRelease(device.old);
    await rm(join(device.paths.releasesDir, device.old.id), { recursive: true });
    await writeSelection(device.updateDir, {
      ...device.initialSelection,
      current: device.next.key,
      currentDamaged: true,
      last: { result: 'rejected', sequence: 13, reason: 'state_incompatible' },
    });
    const { repair } = repairOf(device, host);
    expect(await repair.done).toBe(true);
    expect(await requested(device)).toEqual(requestFor(device.old.key));
  });
});

// The damage that staging never repairs (CMS-312), where repair mode is all there is: the factory
// release cannot read the recorded state, and every release repair mode may fetch is held in such a
// copy. Each thing that could change it is run here, and the launcher's own choice at each start.
// With a changed signature instead, or a copy that cannot be read (CMS-319), release 13 starts again.
describe('repair mode: every release it may fetch is held in a damaged copy', () => {
  const LEVEL_5 = { state: { reads: [5], writes: 5 } };

  /** Release 13, current, and 11, previous: both confirmed, on level 5, and installed by staging. */
  async function onLevel5() {
    const on = await makeDevice();
    device = on;
    const from = await startFakeHost();
    host = from;
    const r13 = signedRelease(on.trust, 13, nextFiles(), LEVEL_5);
    const r11 = signedRelease(on.trust, 11, nextFiles(), LEVEL_5);
    await rm(join(on.paths.releasesDir, on.old.id), { recursive: true });
    await writeSelection(on.updateDir, {
      ...on.initialSelection,
      current: r13.key,
      previous: r11.key,
      level: 5,
    });
    const marks = {
      ...on.initialMarks,
      confirmed: [r13, r11].map(({ key }) => ({ release: key, minSequence: 9 })),
      level: 5,
    };
    // Twice: the marks are the union of both generations, and release 12 is in the first.
    await writeMarks(on.updateDir, marks);
    await writeMarks(on.updateDir, marks);
    for (const release of [r13, r11]) {
      await from.publishRelease(release);
      const installed = await installRelease(
        {
          fs: realFileOps,
          paths: on.paths,
          context: on.context,
          source: async function* (file) {
            yield release.bytesBySha.get(file.sha256) ?? Buffer.alloc(0);
          },
          running: null,
          keepFreeBytes: 0,
        },
        release.release,
      );
      expect(installed.kind).toBe('staged');
    }
    const dirOf = (release: TestRelease) => join(on.paths.releasesDir, release.id);
    return { on, from, r13, r11, dirOf };
  }

  /**
   * On the file host: a new key set with a new key, and the old key `status` in it, and `releases`
   * signed again by the new key.
   */
  async function publishSignedAgain(
    on: Device,
    from: FakeHost,
    releases: readonly TestRelease[],
    status: 'retired' | 'revoked',
  ) {
    const second = makeKey();
    const keys = [{ key: second }, { key: on.trust.releaseKey, status }];
    const [rootA, rootB] = on.trust.rootKeys;
    await from.publishKeySet(signKeySet(keySetBody({ version: 2, keys }), [rootA!, rootB!]), 2);
    for (const release of releases) {
      const line2 = release.release.bytes.toString().split('\n')[1] ?? '';
      await writeFile(
        from.pathOf(TEST_PRODUCT, String(release.key.sequence), 'release.json'),
        signRelease(line2, [second]),
      );
    }
  }

  /** What the launcher starts on the files as they are. */
  const startOf = async (on: Device) =>
    (await decideOn(on, on.dataRoot, { kind: 'start' })).decision.action;
  const REPAIR_MODE = { kind: 'start', plan: { release: FACTORY, repair: true } };

  /**
   * Lets every wait pass, the downloader's and the hold's, until `rounds` holds are recorded. A
   * repair that ends instead, as it does when it got a release, fails the test at once.
   */
  async function untilRound(
    clock: VirtualClock,
    { repair, seen }: ReturnType<typeof repairOf>,
    rounds: number,
  ) {
    const ended = repair.done.then(() => {
      throw new Error(`the repair ended: ${JSON.stringify(repairEvents(seen))}`);
    });
    await Promise.race([clock.untilHeld(), ended]);
    while (seen.filter((r) => r.event === 'update_repair_held').length < rounds) {
      clock.advance(REPAIR_RETRY_MS);
      await Promise.race([clock.untilHeld(), ended]);
    }
  }

  /**
   * A round that fetches nothing: each release fails three times, as its name is held, and the target
   * once more, as leave to replace a copy that cannot be read changes nothing for this one.
   */
  const roundUnder = (keysetVersion: number) => [
    ['update_repair_started', { sequence: 13, keysetVersion }],
    ['update_repair_next', { sequence: 13, outcome: 'unreadable' }],
    ['update_repair_started', { sequence: 11, keysetVersion }],
    ['update_repair_next', { sequence: 11, outcome: 'unreadable' }],
    ['update_repair_replacing', { sequence: 13 }],
    ['update_repair_started', { sequence: 13, keysetVersion }],
    ['update_repair_next', { sequence: 13, outcome: 'unreadable' }],
    ['update_repair_held', { reason: 'no_release_left', retryInMs: REPAIR_RETRY_MS }],
  ];

  it.each(
    Object.entries(NEVER_REPAIRED).flatMap(([name, damage]) =>
      (['retired', 'revoked'] as const).map((status) => [name, status, damage] as const),
    ),
  )(
    '%s: no round, new release, move of the channel, key set (the old key %s) or restart ends it',
    async (_name, status, damage) => {
      const { on, from, r13, r11, dirOf } = await onLevel5();
      // Whole, the current one starts: the damage alone is what leads here.
      expect(await startOf(on)).toMatchObject({ plan: { release: r13.id, repair: false } });
      for (const release of [r13, r11]) await damage(dirOf(release));
      const before = await Promise.all([r13, r11].map(async (r) => (await lstat(dirOf(r))).ino));
      expect(await startOf(on)).toMatchObject(REPAIR_MODE);

      const clock = new VirtualClock({ holdSleeps: true });
      const first = repairOf(on, from, { clock });
      await untilRound(clock, first, 3);
      expect(repairEvents(first.seen)).toEqual([
        ...roundUnder(1),
        ...roundUnder(1),
        ...roundUnder(1),
      ]);
      const failures = first.seen.filter((r) => r.event === 'update_failed');
      expect(failures).toHaveLength(3 * (2 * REPAIR_FAILURES_BEFORE_NEXT + 1));
      for (const { fields } of failures) {
        expect(fields).toMatchObject({ step: 'stage', reason: 'unreadable' });
      }

      // A new release that reads the state, published, and the channel moved to it.
      const r14 = signedRelease(on.trust, 14, nextFiles(), LEVEL_5);
      await from.publishRelease(r14);
      from.offer(r14.key);
      first.seen.length = 0;
      await untilRound(clock, first, 1);
      expect(repairEvents(first.seen)).toEqual(roundUnder(1));
      expect(from.requests.filter((r) => r.path.includes('/14/'))).toEqual([]);

      await publishSignedAgain(on, from, [r13, r11], status);
      first.seen.length = 0;
      await untilRound(clock, first, 1);
      expect(repairEvents(first.seen)).toEqual([
        ['update_repair_started', { sequence: 13, keysetVersion: 1 }],
        [
          'update_repair_keyset_probe',
          { sequence: 13, version: 2, accepted: 1, ended: 'none_published' },
        ],
        ...roundUnder(2),
      ]);
      await first.repair.stop();
      expect(await first.repair.done).toBe(false);

      // A restart: the launcher starts repair mode again, and it does the same.
      expect(await startOf(on)).toMatchObject(REPAIR_MODE);
      const restarted = new VirtualClock({ holdSleeps: true });
      const last = repairOf(on, from, { clock: restarted });
      await untilRound(restarted, last, 1);
      expect(repairEvents(last.seen)).toEqual(roundUnder(2));
      await last.repair.stop();

      expect(await requested(on)).toEqual({ kind: 'none' });
      const after = await Promise.all([r13, r11].map(async (r) => (await lstat(dirOf(r))).ino));
      expect(after).toEqual(before);
      // No channel was asked: every request went to the file host, for these two and the key sets.
      expect(from.requests.every((r) => r.server === 'files')).toBe(true);
    },
    30_000,
  );

  // CMS-319. Until then each of these needed a visit, as the ones above still do.
  it.each(Object.entries(CANNOT_READ))(
    '%s: release 13 is fetched into the place of its copy, and starts again',
    async (name, damage) => {
      if (readsAsRoot(name)) return;
      const { on, from, r13, r11, dirOf } = await onLevel5();
      for (const release of [r13, r11]) await damage(dirOf(release));
      const behind = (await lstat(dirOf(r11))).ino;
      expect(await startOf(on)).toMatchObject(REPAIR_MODE);
      const { repair, seen } = repairOf(on, from, { clock: new VirtualClock() });
      expect(await repair.done).toBe(true);
      expect(repairEvents(seen)).toEqual([
        ['update_repair_started', { sequence: 13, keysetVersion: 1 }],
        ['update_repair_next', { sequence: 13, outcome: 'unreadable' }],
        ['update_repair_started', { sequence: 11, keysetVersion: 1 }],
        ['update_repair_next', { sequence: 11, outcome: 'unreadable' }],
        ['update_repair_replacing', { sequence: 13 }],
        ['update_repair_started', { sequence: 13, keysetVersion: 1 }],
        ['update_repair_requested', { sequence: 13 }],
      ]);
      expect(await requested(on)).toEqual(requestFor(r13.key));
      expect(await startOf(on)).toMatchObject({ plan: { release: r13.id, repair: false } });
      // The one that is not the target is never replaced.
      expect((await lstat(dirOf(r11))).ino).toBe(behind);
    },
  );

  // A host that does not serve the target opens nothing, and only the target is ever replaced.
  it('a release.json that never reads, and the host does not serve the target: no confirmed copy that cannot be read is replaced', async () => {
    const name = 'a release.json that never reads';
    if (readsAsRoot(name)) return;
    const { on, from, r13, r11, dirOf } = await onLevel5();
    for (const release of [r13, r11]) await CANNOT_READ[name]?.(dirOf(release));
    const before = await Promise.all([r13, r11].map(async (r) => (await lstat(dirOf(r))).ino));
    await rm(from.pathOf(TEST_PRODUCT, '13', 'release.json'));
    const clock = new VirtualClock({ holdSleeps: true });
    const running = repairOf(on, from, { clock });
    await untilRound(clock, running, 1);
    expect(repairEvents(running.seen)).toEqual([
      ['update_repair_started', { sequence: 13, keysetVersion: 1 }],
      ['update_repair_next', { sequence: 13, outcome: 'not_served' }],
      ['update_repair_started', { sequence: 11, keysetVersion: 1 }],
      ['update_repair_next', { sequence: 11, outcome: 'unreadable' }],
      ['update_repair_held', { reason: 'no_release_left', retryInMs: REPAIR_RETRY_MS }],
    ]);
    await running.repair.stop();
    const after = await Promise.all([r13, r11].map(async (r) => (await lstat(dirOf(r))).ino));
    expect(after).toEqual(before);
  });

  it(`${LISTED_FILE}: a key set that revokes the key, with the releases signed again, ends it without that leave`, async () => {
    if (readsAsRoot(LISTED_FILE)) return;
    const { on, from, r13, r11, dirOf } = await onLevel5();
    for (const release of [r13, r11]) await CANNOT_READ[LISTED_FILE]?.(dirOf(release));
    await publishSignedAgain(on, from, [r13, r11], 'revoked');
    expect(await startOf(on)).toMatchObject(REPAIR_MODE);
    const { repair, seen } = repairOf(on, from, { clock: new VirtualClock() });
    expect(await repair.done).toBe(true);
    expect(repairEvents(seen).at(-1)).toEqual(['update_repair_requested', { sequence: 13 }]);
    expect(seen.some((r) => r.event === 'update_repair_replacing')).toBe(false);
    expect(await startOf(on)).toMatchObject({ plan: { release: r13.id, repair: false } });
  });

  it('a changed byte in a signature: release 13 is fetched and starts again', async () => {
    const { on, from, r13, r11, dirOf } = await onLevel5();
    for (const release of [r13, r11]) {
      await changeReleaseFile(dirOf(release), withSignatureChanged);
    }
    expect(await startOf(on)).toMatchObject(REPAIR_MODE);
    const { repair, seen } = repairOf(on, from, { clock: new VirtualClock() });
    expect(await repair.done).toBe(true);
    expect(repairEvents(seen)).toEqual([
      ['update_repair_started', { sequence: 13, keysetVersion: 1 }],
      ['update_repair_requested', { sequence: 13 }],
    ]);
    expect(await requested(on)).toEqual(requestFor(r13.key));
    expect(await startOf(on)).toMatchObject({ plan: { release: r13.id, repair: false } });
  });

  // The copy is kept under the image's set, which does not list its key, and gives way once the probe
  // has brought the set that does.
  it('a changed byte in a signature, by a key of a key set the device lost: release 13 starts again once that set is fetched', async () => {
    const { on, from, r13, r11, dirOf } = await onLevel5();
    const second = makeKey();
    const keys = [{ key: second }, { key: on.trust.releaseKey, status: 'retired' as const }];
    const [rootA, rootB] = on.trust.rootKeys;
    await from.publishKeySet(signKeySet(keySetBody({ version: 2, keys }), [rootA!, rootB!]), 2);
    const signed = signRelease(r13.release.bytes.toString().split('\n')[1] ?? '', [second]);
    await writeFile(from.pathOf(TEST_PRODUCT, '13', 'release.json'), signed);
    await changeReleaseFile(dirOf(r13), () => withSignatureChanged(signed));
    await changeReleaseFile(dirOf(r11), withSignatureChanged);
    expect(await startOf(on)).toMatchObject(REPAIR_MODE);
    const { repair, seen } = repairOf(on, from, { clock: new VirtualClock() });
    expect(await repair.done).toBe(true);
    expect(repairEvents(seen).map(([event]) => event)).toEqual([
      'update_repair_started',
      'update_repair_keyset_probe',
      'update_repair_started',
      'update_repair_requested',
    ]);
    expect(await requested(on)).toEqual(requestFor(r13.key));
    expect(await startOf(on)).toMatchObject({ plan: { release: r13.id, repair: false } });
  });

  it.each(Object.entries(NEVER_REPAIRED))(
    '%s: a release confirmed before that is not on the disk ends it, when the file host has it',
    async (_name, damage) => {
      const { on, from, r13, r11, dirOf } = await onLevel5();
      await damage(dirOf(r13));
      await rm(dirOf(r11), { recursive: true });
      expect(await startOf(on)).toMatchObject(REPAIR_MODE);
      const { repair, seen } = repairOf(on, from, { clock: new VirtualClock() });
      expect(await repair.done).toBe(true);
      expect(repairEvents(seen)).toEqual([
        ...roundUnder(1).slice(0, 3),
        ['update_repair_requested', { sequence: 11 }],
      ]);
      expect(await requested(on)).toEqual(requestFor(r11.key));
    },
  );
});

describe('repair mode: a key set nothing names', () => {
  /** Key set `version` of the device's roots, holding `keys` as active. */
  const keySetOf = (on: Device, version: number, keys: readonly TestKey[]): Buffer =>
    signKeySet(keySetBody({ version, keys: keys.map((key) => ({ key })) }), [
      on.trust.rootKeys[0]!,
      on.trust.rootKeys[1]!,
    ]);

  /** Release 13 signed by `key`, which only the key set in `bytes` holds. */
  function signedUnder(on: Device, key: TestKey, bytes: Buffer): TestRelease {
    const keySet = verifyKeySet(bytes, on.trust.roots, null);
    if (!keySet.ok) throw new Error(`the key set does not verify: ${keySet.reason}`);
    return signedRelease(
      {
        ...on.trust,
        releaseKey: key,
        context: (purpose) => ({ ...on.trust.context(purpose), keySet: keySet.keySet }),
      },
      13,
      nextFiles(),
    );
  }

  it('the key set was lost after a rotation: the next sets are fetched from the file host, and the release is repaired', async () => {
    device = await makeDevice();
    host = await startFakeHost();
    // Two rotations since the image: the release is signed by a key only version 3 holds. The
    // device holds the image's version 1 again: its update/keyset.json is gone.
    const second = makeKey();
    const third = makeKey();
    const v2 = keySetOf(device, 2, [device.trust.releaseKey, second]);
    const v3 = keySetOf(device, 3, [second, third]);
    await host.publishKeySet(v2, 2);
    await host.publishKeySet(v3, 3);
    const release = signedUnder(device, third, v3);
    await host.publishRelease(release);
    await writeSelection(device.updateDir, {
      ...device.initialSelection,
      current: release.key,
      currentDamaged: true,
    });
    const { repair, seen } = repairOf(device, host);
    expect(await repair.done).toBe(true);
    expect(await requested(device)).toEqual(requestFor(release.key));
    expect(repairEvents(seen)).toEqual([
      ['update_repair_started', { sequence: 13, keysetVersion: 1 }],
      [
        'update_repair_keyset_probe',
        { sequence: 13, version: 3, accepted: 2, ended: 'none_published' },
      ],
      ['update_repair_started', { sequence: 13, keysetVersion: 3 }],
      ['update_repair_requested', { sequence: 13 }],
    ]);
    expect(seen.filter((r) => r.event === 'update_keyset_installed').map((r) => r.fields)).toEqual([
      { version: 2 },
      { version: 3 },
    ]);
    // Every request went to the file host, with no token: no pointer named these sets.
    expect(host.requests.every((r) => r.server === 'files' && r.authorization === null)).toBe(true);
    expect(host.fileRequests().map((r) => r.path)).toEqual(
      expect.arrayContaining([
        `/${TEST_PRODUCT}/keyset-2`,
        `/${TEST_PRODUCT}/keyset-3`,
        `/${TEST_PRODUCT}/keyset-4`,
      ]),
    );
  });

  it('no newer set on the host: one probe, and the next confirmed release is asked for', async () => {
    device = await makeDevice();
    host = await startFakeHost();
    // Release 13 as the file host holds it: signed by a key the device does not know.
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
    const { repair, seen } = repairOf(device, host);
    expect(await repair.done).toBe(true);
    expect(repairEvents(seen)).toEqual([
      ['update_repair_started', { sequence: 13, keysetVersion: 1 }],
      [
        'update_repair_keyset_probe',
        { sequence: 13, version: 1, accepted: 0, ended: 'none_published' },
      ],
      ['update_repair_next', { sequence: 13, outcome: 'rejected_key' }],
      ['update_repair_started', { sequence: 12, keysetVersion: 1 }],
      ['update_repair_requested', { sequence: 12 }],
    ]);
    expect(await requested(device)).toEqual(requestFor(device.old.key));
  });

  it('a held copy whose key was left out of the set held: the set that lists it again is fetched while the host serves the release as first published', async () => {
    device = await makeDevice();
    host = await startFakeHost();
    // Release 12 is whole on the disk, signed by the image's key. Key set 2, which the device holds,
    // leaves that key out; set 3, on the host, lists it again as retired.
    const second = makeKey();
    const [rootA, rootB] = device.trust.rootKeys;
    await writeFile(join(device.updateDir, KEYSET_FILE), keySetOf(device, 2, [second]));
    const again = [{ key: second }, { key: device.trust.releaseKey, status: 'retired' as const }];
    const v3 = signKeySet(keySetBody({ version: 3, keys: again }), [rootA!, rootB!]);
    await host.publishKeySet(v3, 3);
    await writeMarks(device.updateDir, device.initialMarks);
    // The host serves release 12 signed again by the new key. That verifies under set 2, so nothing
    // asks for a newer set, and the held copy is kept: no way back.
    await host.publishRelease(device.old);
    const onHost = host.pathOf(TEST_PRODUCT, '12', 'release.json');
    const line2 = device.old.release.bytes.toString().split('\n')[1] ?? '';
    await writeFile(onHost, signRelease(line2, [second]));
    const clock = new VirtualClock({ holdSleeps: true });
    const { repair, seen } = repairOf(device, host, { clock });
    // The downloader's own waits pass; the hold of the whole list does not.
    await clock.untilHeld();
    while (!seen.some((r) => r.event === 'update_repair_held')) {
      clock.advance(2 * RETRY_FIRST_MS);
      await clock.untilHeld();
    }
    expect(repairEvents(seen)).toEqual([
      ['update_repair_started', { sequence: 12, keysetVersion: 2 }],
      ['update_repair_next', { sequence: 12, outcome: 'unreadable' }],
      ['update_repair_replacing', { sequence: 12 }],
      ['update_repair_started', { sequence: 12, keysetVersion: 2 }],
      ['update_repair_next', { sequence: 12, outcome: 'unreadable' }],
      ['update_repair_held', { reason: 'no_release_left', retryInMs: REPAIR_RETRY_MS }],
    ]);
    seen.length = 0;
    // The release.json as first published is put back: the next try finds set 3, and the held copy.
    await writeFile(onHost, device.old.release.bytes);
    clock.advance(REPAIR_RETRY_MS);
    expect(await repair.done).toBe(true);
    expect(repairEvents(seen)).toEqual([
      ['update_repair_started', { sequence: 12, keysetVersion: 2 }],
      [
        'update_repair_keyset_probe',
        { sequence: 12, version: 3, accepted: 1, ended: 'none_published' },
      ],
      ['update_repair_started', { sequence: 12, keysetVersion: 3 }],
      ['update_repair_requested', { sequence: 12 }],
    ]);
    expect(seen.find((r) => r.event === 'update_staged')?.fields).toMatchObject({ already: true });
  });

  it('a set the roots did not sign is refused, and nothing is written', async () => {
    device = await makeDevice();
    host = await startFakeHost();
    const forged = signKeySet(keySetBody({ version: 2, keys: [{ key: makeKey() }] }), [
      makeKey(),
      makeKey(),
    ]);
    await host.publishKeySet(forged, 2);
    const published = host.pathOf(TEST_PRODUCT, '13');
    await mkdir(published, { recursive: true });
    await writeFile(
      join(published, 'release.json'),
      signRelease(releaseManifest(nextFiles(), { sequence: 13 }), [makeKey()]),
    );
    await damagedCurrent(device);
    const { repair, seen } = repairOf(device, host);
    expect(await repair.done).toBe(true);
    expect(repairEvents(seen).slice(0, 3)).toEqual([
      ['update_repair_started', { sequence: 13, keysetVersion: 1 }],
      ['update_repair_keyset_probe', { sequence: 13, version: 1, accepted: 0, ended: 'refused' }],
      ['update_repair_next', { sequence: 13, outcome: 'rejected_key' }],
    ]);
    // The device holds the image's set still: nothing was written beside it.
    await expect(rm(join(device.updateDir, KEYSET_FILE))).rejects.toThrow();
    expect(seen.map((r) => r.event)).not.toContain('update_keyset_installed');
  });

  it('a probe steps through at most a fixed number of sets', () => {
    expect(KEYSET_PROBE_MAX).toBe(64);
  });
});

describe('candidateEndOf: what an attempt means for its candidate', () => {
  const target = { sequence: 13, manifestHash: 'a'.repeat(64) };
  const failed = (
    step: 'manifest' | 'file' | 'stage' | 'space' | 'io' | 'trust',
    reason: string,
    failures: number,
  ): AttemptReport => ({
    outcome: {
      kind: 'failed',
      target,
      step,
      reason,
      file: null,
      hashFailure: false,
      cause: null,
      error: null,
    } as AttemptReport['outcome'],
    failures,
    hashFailures: 0,
    retryInMs: RETRY_FIRST_MS,
  });
  const settled = (outcome: AttemptReport['outcome']): AttemptReport => ({
    outcome,
    failures: 1,
    hashFailures: 0,
    retryInMs: null,
  });

  it('a staged release ends the search; a refusal and a rejection give way', () => {
    expect(
      candidateEndOf(settled({ kind: 'staged', target, dir: '/x', already: false, repair: true })),
    ).toEqual({ kind: 'staged', target });
    expect(
      candidateEndOf(
        settled({ kind: 'refused', target, reason: 'bad', feature: null, source: null }),
      ),
    ).toEqual({ kind: 'next', why: 'refused' });
    expect(
      candidateEndOf(settled({ kind: 'rejected', target, step: 'manifest', reason: 'framing' })),
    ).toEqual({ kind: 'next', why: 'rejected' });
  });

  it.each([
    'signature',
    'key_revoked',
    'key_retired',
    'key_product',
    'key_environment',
    'out_of_range',
  ] as const)('a rejection for the key (%s) is one a newer key set could change', (reason) => {
    expect(candidateEndOf(settled({ kind: 'rejected', target, step: 'manifest', reason }))).toEqual(
      { kind: 'next', why: 'rejected_key' },
    );
  });

  it('a release.json the host does not serve gives way at once, whatever the status', () => {
    expect(candidateEndOf(failed('manifest', 'not_found', 1))).toEqual({
      kind: 'next',
      why: 'not_served',
    });
    expect(candidateEndOf(failed('manifest', 'status', 1))).toEqual({
      kind: 'next',
      why: 'not_served',
    });
  });

  it.each([
    ['manifest', 'network'],
    ['manifest', 'stall'],
    ['file', 'not_found'],
    ['file', 'status'],
    ['file', 'hash_mismatch'],
    ['stage', 'missing_download'],
    ['space', 'free_space'],
    ['io', 'ENOSPC'],
    ['trust', 'keyset'],
  ] as const)('a failure at %s (%s) is retried, and gives way at the third', (step, reason) => {
    expect(candidateEndOf(failed(step, reason, 1))).toBeNull();
    expect(candidateEndOf(failed(step, reason, REPAIR_FAILURES_BEFORE_NEXT - 1))).toBeNull();
    expect(candidateEndOf(failed(step, reason, REPAIR_FAILURES_BEFORE_NEXT))).toEqual({
      kind: 'next',
      why: 'failing',
    });
    expect(REPAIR_FAILURES_BEFORE_NEXT).toBe(3);
  });

  it('a directory that is there and cannot be read gives way at the third too, by its own name', () => {
    expect(candidateEndOf(failed('stage', 'unreadable', 1))).toBeNull();
    expect(
      candidateEndOf(failed('stage', 'unreadable', REPAIR_FAILURES_BEFORE_NEXT - 1)),
    ).toBeNull();
    expect(candidateEndOf(failed('stage', 'unreadable', REPAIR_FAILURES_BEFORE_NEXT))).toEqual({
      kind: 'next',
      why: 'unreadable',
    });
  });

  it('with leave to replace it, a copy that is unreadable all the same gives way at once; every other failure as before', () => {
    expect(candidateEndOf(failed('stage', 'unreadable', 1), true)).toEqual({
      kind: 'next',
      why: 'unreadable',
    });
    for (const [step, reason] of [
      ['file', 'status'],
      ['io', 'EIO'],
      ['stage', 'target_exists'],
    ] as const) {
      expect(
        candidateEndOf(failed(step, reason, REPAIR_FAILURES_BEFORE_NEXT - 1), true),
      ).toBeNull();
      expect(candidateEndOf(failed(step, reason, REPAIR_FAILURES_BEFORE_NEXT), true)).toEqual({
        kind: 'next',
        why: 'failing',
      });
    }
  });

  // Only what the device itself did opens the way to the release last demoted.
  it.each([
    ['space', 'free_space', true],
    ['space', 'budget', true],
    ['io', 'EIO', true],
    ['io', 'ENOSPC', true],
    ['stage', 'cross_device', true],
    ['stage', 'hash_mismatch', true],
    ['io', 'network', false],
    ['io', 'stall', false],
    ['io', 'aborted', false],
    ['io', 'unknown', false],
    ['file', 'status', false],
    ['file', 'hash_mismatch', false],
    ['manifest', 'network', false],
    ['trust', 'keyset', false],
    ['stage', 'unreadable', false],
    ['stage', 'target_exists', false],
  ] as const)(
    'a failure at %s (%s) is the device that refused the copy: %s',
    (step, reason, is) => {
      expect(refusedByDevice(failed(step, reason, 1))).toBe(is);
    },
  );

  it('nothing but a failure is the device that refused the copy', () => {
    const settledAs: AttemptReport['outcome'][] = [
      { kind: 'refused', target, reason: 'bad', feature: null, source: null },
      { kind: 'rejected', target, step: 'manifest', reason: 'framing' },
      { kind: 'staged', target, dir: '/x', already: false, repair: true },
    ];
    for (const outcome of settledAs) expect(refusedByDevice(settled(outcome))).toBe(false);
  });
});
