// The updater's wiring of the downloader to the schedule (updater.ts, startUpdates), on the case
// seen on the bench Pi on 7 December 2026: a supervisor that starts again with a release already
// downloaded. Its first check names the release, the schedule decides `nothing_waiting`, and a
// moment later the downloader finds the release staged. The switch must come then, not at the
// next check inside the window, 15 minutes on.
//
// And the same wiring on a release that is skipped for an image feature (design 17.5): the
// downloader hands the schedule nothing, so no request and no attempt is written, at the first
// check or at any later one.
import { mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AliveTracker } from './alive.ts';
import type { FileStateStore } from './file-state-store.ts';
import { Downloader, RUNNING_STATE } from './update/download.ts';
import { startFakeHost, VirtualClock, type FakeHost } from './update/fake-host.test-support.ts';
import { NO_IMAGE_FEATURES, type ImageFeatures } from './update/image-features.ts';
import { readRequest, REQUEST_FILE } from './update/notes.ts';
import { TEST_ENVIRONMENT, TEST_PRODUCT } from './update/release.test-support.ts';
import {
  ATTEMPT_FILE,
  CHECK_EVERY_MS,
  CHECK_SPREAD_MS,
  readLastAttempt,
} from './update/schedule.ts';
import {
  cleanup,
  makeDevice,
  nextFiles,
  signedRelease,
  type Device,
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

/**
 * The clock of the wiring, which also counts the regular checks the schedule has placed. A check
 * is over when the schedule places the next one (schedule.ts, #plan): a timer of 50 to 70
 * minutes, where a request's own timers are a minute or two (http.ts). A test that makes more
 * than one check moves the time only then. Moved while a check is still out, the time runs out
 * the request's own limits, and the next check is placed at a time already gone, which nothing
 * fires: the checks stop. That the API was asked says only that the check has begun.
 */
class WatchedClock extends VirtualClock {
  #placed = 0;

  override timer(ms: number, fire: () => void): () => void {
    if (ms >= CHECK_EVERY_MS - CHECK_SPREAD_MS) this.#placed += 1;
    return super.timer(ms, fire);
  }

  /** How many regular checks the schedule has placed: one at the end of each check. */
  get checksPlaced(): number {
    return this.#placed;
  }
}

/** The wiring of main.ts over the device and the fake API, on a clock the test moves. */
function wired(made: Device, fake: FakeHost, imageFeatures: ImageFeatures) {
  const events: { event: string; fields: Record<string, unknown> }[] = [];
  const clock = new WatchedClock({ holdSleeps: true });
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
  updates = startUpdates({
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
  return { events, clock, exits: () => exits };
}

describe('a supervisor that starts with a release already downloaded', () => {
  it('switches to it at its first check inside the window, without waiting for the next one', async () => {
    const made = await makeDevice();
    device = made;
    const fake = await startFakeHost();
    host = fake;
    await fake.publishRelease(made.next);
    fake.offer(made.next.key);
    fake.pointer.date = API_TIME;
    fake.pointer.cacheControl = 'no-store';

    // The run before: release 13 is downloaded and staged, and that supervisor ends.
    const before = new Downloader({
      fileBase: fake.fileBase,
      apiOrigin: fake.apiOrigin,
      product: TEST_PRODUCT,
      environment: TEST_ENVIRONMENT,
      trustDir: made.trustDir,
      updateDir: made.updateDir,
      releasesDir: made.paths.releasesDir,
      running: { key: made.old.key, state: RUNNING_STATE },
      keepFreeBytes: 0,
      record: () => undefined,
      token: () => Promise.resolve(TOKEN),
      clock: new VirtualClock(),
      rateBytesPerSecond: Number.POSITIVE_INFINITY,
    });
    await before.check();
    await before.settled();
    expect(before.waiting()?.key).toEqual(made.next.key);
    await before.stop();
    const fileRequestsBefore = fake.fileRequests().length;

    // This run: the wiring of main.ts, on a clock the test moves.
    const { events, clock, exits } = wired(made, fake, NO_IMAGE_FEATURES);
    await mkdir(join(made.dataRoot, 'player', 'state'), { recursive: true });

    // The first check, and nothing after it: the time does not move again.
    clock.advance(TEST_SCHEDULE.times.firstCheckMs);
    await vi.waitFor(() => expect(exits()).toBe(1), { timeout: 10_000, interval: 5 });

    const named = events.map((entry) => entry.event);
    // What the bench Pi logged, in its order, and then the switch it did not make.
    expect(named.filter((event) => event !== 'update_schedule_test')).toEqual([
      'update_target',
      'update_switch_held',
      'update_staged',
      'update_requested',
    ]);
    expect(events.find((entry) => entry.event === 'update_switch_held')?.fields).toEqual({
      reason: 'nothing_waiting',
    });
    expect(events.find((entry) => entry.event === 'update_staged')?.fields).toMatchObject({
      sequence: 13,
      already: true,
    });
    expect(updates?.status().schedule?.state).toBe('switching');
    // The request is the launcher's to read: release 13, by its sequence and manifest hash.
    const request = await readRequest(made.updateDir);
    expect(request).toMatchObject({ kind: 'note', note: { release: made.next.key } });
    // And nothing was fetched again: the release on the disk needs nothing of the file host.
    expect(fake.fileRequests()).toHaveLength(fileRequestsBefore);
  }, 20_000);
});

describe('a release that needs an image feature the image lacks (design 17.5)', () => {
  it('is skipped at the first check and stays skipped at the later ones: no request, no attempt, nothing waiting', async () => {
    const made = await makeDevice();
    device = made;
    const fake = await startFakeHost();
    host = fake;
    const release = signedRelease(made.trust, 13, nextFiles(), {
      imageFeatures: ['display-mode-1'],
    });
    await fake.publishRelease(release);
    fake.offer(release.key);
    fake.pointer.date = API_TIME;
    fake.pointer.cacheControl = 'no-store';
    await mkdir(join(made.dataRoot, 'player', 'state'), { recursive: true });

    const { events, clock, exits } = wired(made, fake, {
      names: ['fetcher-1'],
      source: 'file',
      fault: null,
    });
    const named = (event: string) => events.filter((entry) => entry.event === event);
    clock.advance(TEST_SCHEDULE.times.firstCheckMs);
    await vi.waitFor(() => expect(named('update_refused')).toHaveLength(1), {
      timeout: 10_000,
      interval: 5,
    });
    // The hourly checks that follow: the API names the same release each time. The time moves
    // on only when the check before is over (WatchedClock), and the last one is waited for too.
    const pointerRequests = () => fake.requests.filter((r) => r.server === 'api').length;
    const checkOver = (check: number) =>
      vi.waitFor(() => expect(clock.checksPlaced).toBe(check), { timeout: 10_000, interval: 5 });
    await checkOver(1);
    for (let check = 2; check <= 3; check += 1) {
      clock.advance(CHECK_EVERY_MS + CHECK_SPREAD_MS);
      await checkOver(check);
      expect(pointerRequests()).toBe(check);
    }
    expect(updates?.status().schedule?.state).toBe('nothing_waiting');

    expect(named('update_refused')).toEqual([
      {
        event: 'update_refused',
        fields: {
          sequence: 13,
          reason: 'image_feature',
          feature: 'display-mode-1',
          source: 'file',
        },
      },
    ]);
    expect(events.map((entry) => entry.event).filter((e) => e !== 'update_schedule_test')).toEqual([
      'update_target',
      'update_switch_held',
      'update_refused',
    ]);
    expect(named('update_switch_held')[0]?.fields).toEqual({ reason: 'nothing_waiting' });
    expect(updates?.status()).toMatchObject({
      download: {
        phase: 'refused',
        last: { result: 'refused', sequence: 13, reason: 'image_feature' },
      },
      waiting: null,
      schedule: { state: 'nothing_waiting' },
    });
    // Nothing was asked of the launcher, and the 20 hours between attempts were not started.
    expect(exits()).toBe(0);
    expect(await readRequest(made.updateDir)).toEqual({ kind: 'none' });
    expect(await readLastAttempt(made.updateDir)).toEqual({ kind: 'none' });
    const left = await readdir(made.updateDir);
    expect(left.filter((name) => name.includes(REQUEST_FILE))).toEqual([]);
    expect(left.filter((name) => name.includes(ATTEMPT_FILE))).toEqual([]);
    // Only release.json was asked of the file host, once, and nothing is installed.
    expect(fake.fileRequests().map((r) => r.path)).toEqual([`/${TEST_PRODUCT}/13/release.json`]);
    expect(await readdir(made.paths.releasesDir)).toEqual([made.old.id]);
  }, 20_000);
});
