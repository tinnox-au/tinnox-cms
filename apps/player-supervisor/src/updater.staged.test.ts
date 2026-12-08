// The updater's wiring of the downloader to the schedule (updater.ts, startUpdates), on the case
// seen on the bench Pi on 7 December 2026: a supervisor that starts again with a release already
// downloaded. Its first check names the release, the schedule decides `nothing_waiting`, and a
// moment later the downloader finds the release staged. The switch must come then, not at the
// next check inside the window, 15 minutes on.
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AliveTracker } from './alive.ts';
import type { FileStateStore } from './file-state-store.ts';
import { Downloader, RUNNING_STATE } from './update/download.ts';
import { startFakeHost, VirtualClock, type FakeHost } from './update/fake-host.test-support.ts';
import { readRequest } from './update/notes.ts';
import { TEST_ENVIRONMENT, TEST_PRODUCT } from './update/release.test-support.ts';
import { cleanup, makeDevice, type Device } from './update/stage.test-support.ts';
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
    const events: { event: string; fields: Record<string, unknown> }[] = [];
    const clock = new VirtualClock({ holdSleeps: true });
    const stateDir = join(made.dataRoot, 'player', 'state');
    await mkdir(stateDir, { recursive: true });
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
      apiOrigin: fake.apiOrigin,
      mediaReserveBytes: 0,
      store,
      alive: { last: () => null } as unknown as AliveTracker,
      stateDir,
      exit: () => {
        exits += 1;
      },
      record: (event, fields = {}) => events.push({ event, fields: { ...fields } }),
      clock,
    });

    // The first check, and nothing after it: the time does not move again.
    clock.advance(TEST_SCHEDULE.times.firstCheckMs);
    await vi.waitFor(() => expect(exits).toBe(1), { timeout: 10_000, interval: 5 });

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
    expect(updates.status().schedule?.state).toBe('switching');
    // The request is the launcher's to read: release 13, by its sequence and manifest hash.
    const request = await readRequest(made.updateDir);
    expect(request).toMatchObject({ kind: 'note', note: { release: made.next.key } });
    // And nothing was fetched again: the release on the disk needs nothing of the file host.
    expect(fake.fileRequests()).toHaveLength(fileRequestsBefore);
  }, 20_000);
});
