// [CMS-82] Brick guards on the image-feature skip at the updater's wiring (updater.ts,
// startUpdates; design section 17.5): what a skip leaves in the update directory, which is all
// the launcher and the next run ever see of it.
//
// A release that needs a feature the image lacks, found fresh on the host or already under its
// final name (staged by a supervisor older than the skip, or on an image that had the feature):
// no request.json is written, so the launcher runs no trial; no attempt.json is written or
// changed, so the 20 hours between attempts are not spent; no file of the release is asked of the
// host; and the release that comes next is switched to at its first check, as if the skipped one
// had never been named. A repair of the same release is asked for all the same. The first case
// with an image that has the feature is the other half: the same wiring does ask.
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AliveTracker } from './alive.ts';
import type { FileStateStore } from './file-state-store.ts';
import { startFakeHost, VirtualClock, type FakeHost } from './update/fake-host.test-support.ts';
import type { ImageFeatures } from './update/image-features.ts';
import { readRequest, REQUEST_FILE } from './update/notes.ts';
import { TEST_ENVIRONMENT, TEST_PRODUCT, writeReleaseTree } from './update/release.test-support.ts';
import {
  ATTEMPT_FILE,
  ATTEMPT_SPACING_MS,
  CHECK_EVERY_MS,
  CHECK_SPREAD_MS,
  readLastAttempt,
  writeLastAttempt,
} from './update/schedule.ts';
import { writeSelection } from './update/selection-files.ts';
import {
  cleanup,
  makeDevice,
  nextFiles,
  signedRelease,
  type Device,
  type TestRelease,
} from './update/stage.test-support.ts';
import type { TrialStateStore } from './update/trial-request.ts';
import {
  startUpdates,
  TEST_SCHEDULE,
  type RunningUpdates,
  type UpdateSettings,
} from './updater.ts';

const TOKEN = 'A'.repeat(43);
// 02:30 in Brisbane, the zone of the test schedule: inside the default window (02:00 to 05:00)
// and clear of the hold around the 03:30 browser restart.
const API_TIME = 'Mon, 07 Dec 2026 16:30:00 GMT';
const API_TIME_MS = Date.parse(API_TIME);

let device: Device | null = null;
let host: FakeHost | null = null;
let updates: RunningUpdates | null = null;

afterEach(async () => {
  await updates?.stop();
  await host?.close();
  if (device !== null) await cleanup(device);
  updates = null;
  host = null;
  device = null;
});

/** A device and a fake host. */
async function rig(): Promise<{ made: Device; fake: FakeHost }> {
  const made = await makeDevice();
  device = made;
  const fake = await startFakeHost();
  host = fake;
  await mkdir(join(made.dataRoot, 'player', 'state'), { recursive: true });
  return { made, fake };
}

/** The API names `release` from now on, with a time inside the window on each answer. */
function offer(fake: FakeHost, release: TestRelease): void {
  fake.offer(release.key);
  fake.pointer.date = API_TIME;
  fake.pointer.cacheControl = 'no-store';
}

/** The wiring of main.ts over the device and the fake API, on a clock the test moves. */
function wired(made: Device, fake: FakeHost, imageFeatures: ImageFeatures) {
  const events: { event: string; fields: Record<string, unknown> }[] = [];
  const clock = new VirtualClock({ holdSleeps: true });
  let exits = 0;
  const settings: UpdateSettings = {
    releaseId: made.old.id,
    release: made.old.key,
    updateDir: made.updateDir,
    releasesDir: made.paths.releasesDir,
    trustDir: made.trustDir,
    product: TEST_PRODUCT,
    environment: TEST_ENVIRONMENT,
    judge: 'none',
    rules: null,
    repair: false,
    healthyWithinMs: 100_000,
    // The test schedule: its zone is fixed, whatever zone this machine has.
    testLimits: true,
  };
  const store = {
    getRegistration: () => Promise.resolve({ deviceToken: TOKEN }),
    unreadableAtOpen: () => [],
    close: () => Promise.resolve(),
  } as unknown as FileStateStore & TrialStateStore;
  const running = startUpdates({
    settings,
    fileBase: fake.fileBase,
    imageFeatures,
    apiOrigin: fake.apiOrigin,
    mediaReserveBytes: 0,
    store,
    alive: { last: () => null } as unknown as AliveTracker,
    stateDir: join(made.dataRoot, 'player', 'state'),
    exit: () => {
      exits += 1;
    },
    record: (event, fields = {}) => events.push({ event, fields: { ...fields } }),
    clock,
  });
  updates = running;
  const pointerRequests = () => fake.requests.filter((r) => r.server === 'api').length;
  return {
    events,
    exits: () => exits,
    status: () => running.status(),
    named: (event: string) => events.filter((entry) => entry.event === event),
    /**
     * Moves the time to the next check of the pointer and waits for the API to be asked. Call it
     * only when no attempt is running: wait for the attempt's line in the log first.
     */
    async nextCheck(): Promise<void> {
      const asked = pointerRequests();
      clock.advance(
        asked === 0 ? TEST_SCHEDULE.times.firstCheckMs : CHECK_EVERY_MS + CHECK_SPREAD_MS,
      );
      await vi.waitFor(
        () => {
          // A check placed only after the time moved (the one before was still deciding) is due
          // at once: the clock fires it when it is next asked, without moving.
          clock.advance(0);
          expect(pointerRequests()).toBe(asked + 1);
        },
        { timeout: 10_000, interval: 5 },
      );
    },
  };
}

const imageWith = (...names: string[]): ImageFeatures => ({ names, source: 'file', fault: null });

/** Release `sequence` of the device's key, with `imageFeatures` in its signed manifest. */
const releaseOf = (made: Device, sequence: number, imageFeatures?: unknown): TestRelease =>
  signedRelease(
    made.trust,
    sequence,
    { ...nextFiles(), 'bundle/index.html': `<!doctype html><title>${sequence}</title>` },
    imageFeatures === undefined ? {} : { imageFeatures },
  );

/** Puts `release` under its final name, whole, as a run before this one left it. */
async function stagedBefore(made: Device, release: TestRelease): Promise<void> {
  const files: Record<string, Buffer> = {};
  for (const file of release.release.manifest.files) {
    files[file.path] = release.bytesBySha.get(file.sha256) ?? Buffer.alloc(0);
  }
  await writeReleaseTree(made.paths.releasesDir, {
    signers: [],
    files,
    releaseFile: release.release.bytes,
    name: release.id,
  });
}

/** Every file of the update directory by name, with its bytes; a directory as its names. */
async function updateDirOf(made: Device): Promise<Record<string, string>> {
  const seen: Record<string, string> = {};
  for (const entry of await readdir(made.updateDir, { withFileTypes: true })) {
    seen[entry.name] = entry.isDirectory()
      ? `directory: ${(await readdir(join(made.updateDir, entry.name))).join(',')}`
      : (await readFile(join(made.updateDir, entry.name))).toString('base64');
  }
  return seen;
}

/** The names in the update directory that are a request or an attempt, also half-written ones. */
const trialFiles = (dir: Record<string, string>) =>
  Object.keys(dir).filter((name) => name.includes(REQUEST_FILE) || name.includes(ATTEMPT_FILE));

describe('[CMS-82] a skipped release spends nothing of the trial', () => {
  it.each([
    ['fresh on the host', false, ['display-mode-1']],
    ['already under its final name', true, ['display-mode-1']],
    ['fresh on the host, its list malformed', false, { fetcher: 1 }],
    ['already under its final name, its list malformed', true, 'fetcher-1'],
  ] as const)(
    '%s: no request, no attempt, no file of it fetched, and the next release is switched to at its first check',
    async (_where, staged, imageFeatures) => {
      const { made, fake } = await rig();
      const skipped = releaseOf(made, 13, imageFeatures);
      await fake.publishRelease(skipped);
      if (staged) await stagedBefore(made, skipped);
      offer(fake, skipped);
      const before = await updateDirOf(made);
      const releasesBefore = await readdir(made.paths.releasesDir);

      const run = wired(made, fake, imageWith('fetcher-1'));
      // The first check names the release the image cannot run. (The time is not moved again
      // before the attempt has ended: a clock moved under a request in flight ends it as
      // stalled. That the later checks of the same pointer change nothing is the case of
      // updater.staged.test.ts.)
      await run.nextCheck();
      await vi.waitFor(() => expect(run.named('update_refused')).toHaveLength(1));
      await vi.waitFor(() => expect(run.status().schedule?.state).toBe('nothing_waiting'));

      const reason = Array.isArray(imageFeatures) ? 'image_feature' : 'image_features_invalid';
      expect(run.status()).toMatchObject({
        download: { phase: 'refused', last: { result: 'refused', sequence: 13, reason } },
        waiting: null,
        schedule: { state: 'nothing_waiting' },
      });
      // The launcher was asked nothing, and this supervisor did not end for a switch.
      expect(run.exits()).toBe(0);
      expect(run.named('update_requested')).toEqual([]);
      expect(await readRequest(made.updateDir)).toEqual({ kind: 'none' });
      // The 20 hours between attempts were not started.
      expect(await readLastAttempt(made.updateDir)).toEqual({ kind: 'none' });
      const after = await updateDirOf(made);
      expect(trialFiles(after)).toEqual([]);
      // The launcher's own files are as they were, byte for byte.
      for (const name of Object.keys(before)) expect(after[name], name).toBe(before[name]);
      // Of the release, only release.json was asked of the host, once; none when it was staged.
      expect(fake.fileRequests().map((r) => r.path)).toEqual(
        staged ? [] : [`/${TEST_PRODUCT}/13/release.json`],
      );
      // Nothing was installed, and a release staged before is left for the ordinary clean-up.
      expect(await readdir(made.paths.releasesDir)).toEqual(releasesBefore);

      // The release after it, which needs only what the image has: asked for at the first check
      // that names it. A skip that had spent the spacing would hold it for 20 hours.
      const next = releaseOf(made, 14, ['fetcher-1']);
      await stagedBefore(made, next);
      offer(fake, next);
      await run.nextCheck();
      await vi.waitFor(() => expect(run.exits()).toBe(1), { timeout: 10_000, interval: 5 });
      expect(run.named('update_switch_held').map((entry) => entry.fields['reason'])).not.toContain(
        'spacing',
      );
      expect(await readRequest(made.updateDir)).toMatchObject({
        kind: 'note',
        note: { release: next.key },
      });
      expect(await readLastAttempt(made.updateDir)).toMatchObject({ kind: 'at' });
      expect(run.named('update_refused')).toHaveLength(1);
    },
    30_000,
  );

  it('leaves the attempt of an earlier night as it is, and the next release is not held for it', async () => {
    const { made, fake } = await rig();
    // The last attempt was 21 hours before the API's time: the spacing has passed.
    const earlier = API_TIME_MS - ATTEMPT_SPACING_MS - 60 * 60 * 1000;
    await writeLastAttempt(made.updateDir, earlier);
    const attemptBefore = await readFile(join(made.updateDir, ATTEMPT_FILE));
    const skipped = releaseOf(made, 13, ['display-mode-1']);
    await stagedBefore(made, skipped);
    offer(fake, skipped);

    const run = wired(made, fake, imageWith('fetcher-1'));
    await run.nextCheck();
    await vi.waitFor(() => expect(run.named('update_refused')).toHaveLength(1));
    await vi.waitFor(() => expect(run.status().schedule?.state).toBe('nothing_waiting'));
    expect((await readFile(join(made.updateDir, ATTEMPT_FILE))).equals(attemptBefore)).toBe(true);
    expect(await readLastAttempt(made.updateDir)).toEqual({ kind: 'at', at: earlier });
    expect(await readRequest(made.updateDir)).toEqual({ kind: 'none' });
    expect(run.exits()).toBe(0);
  }, 30_000);

  it('a recent attempt holds the skipped release no differently: it is refused, not held, and the attempt stays', async () => {
    const { made, fake } = await rig();
    // An attempt one hour before: an ordinary release would wait out the spacing.
    const recent = API_TIME_MS - 60 * 60 * 1000;
    await writeLastAttempt(made.updateDir, recent);
    const skipped = releaseOf(made, 13, ['display-mode-1']);
    await fake.publishRelease(skipped);
    offer(fake, skipped);
    const run = wired(made, fake, imageWith());
    await run.nextCheck();
    await vi.waitFor(() => expect(run.named('update_refused')).toHaveLength(1));
    expect(run.named('update_switch_held').map((entry) => entry.fields['reason'])).toEqual([
      'nothing_waiting',
    ]);
    expect(await readLastAttempt(made.updateDir)).toEqual({ kind: 'at', at: recent });
    expect(await readRequest(made.updateDir)).toEqual({ kind: 'none' });
  }, 30_000);
});

describe('[CMS-82] the same wiring, when the release is not skipped', () => {
  it('a staged release whose needs the image has is asked for at the first check', async () => {
    const { made, fake } = await rig();
    const release = releaseOf(made, 13, ['display-mode-1']);
    await stagedBefore(made, release);
    offer(fake, release);
    const run = wired(made, fake, imageWith('display-mode-1', 'fetcher-1'));
    await run.nextCheck();
    await vi.waitFor(() => expect(run.exits()).toBe(1), { timeout: 10_000, interval: 5 });
    expect(run.named('update_refused')).toEqual([]);
    expect(await readRequest(made.updateDir)).toMatchObject({
      kind: 'note',
      note: { release: release.key },
    });
    expect(await readLastAttempt(made.updateDir)).toEqual({ kind: 'at', at: API_TIME_MS });
    expect(fake.fileRequests()).toEqual([]);
  }, 30_000);

  it.each([
    ['a need the image lacks', ['display-mode-1']],
    ['a malformed list', 'everything'],
  ])(
    'a repair of the damaged current release, with %s, is never skipped: the launcher is asked',
    async (_what, imageFeatures) => {
      const { made, fake } = await rig();
      const release = releaseOf(made, 13, imageFeatures);
      await stagedBefore(made, release);
      // The launcher fell back to release 12 from a damaged release 13, which is fetched again.
      await writeSelection(made.updateDir, {
        ...made.initialSelection,
        current: release.key,
        currentDamaged: true,
        previous: made.old.key,
      });
      offer(fake, release);
      const run = wired(made, fake, imageWith());
      await run.nextCheck();
      await vi.waitFor(() => expect(run.exits()).toBe(1), { timeout: 10_000, interval: 5 });
      expect(run.named('update_refused')).toEqual([]);
      expect(run.named('update_staged')[0]?.fields).toEqual({
        sequence: 13,
        already: true,
        repair: true,
      });
      expect(await readRequest(made.updateDir)).toMatchObject({
        kind: 'note',
        note: { release: release.key },
      });
    },
    30_000,
  );
});
