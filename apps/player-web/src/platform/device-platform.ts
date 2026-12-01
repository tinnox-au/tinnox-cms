// The Linux device player's platform (platform.ts; docs/linux-player-build-plan.md, sections 2.2
// to 2.4, step 9). The page is served by the device's supervisor on its loopback origin, and
// everything durable is the supervisor's: the state file and the media files, reached through
// LocalTransport on the page's own origin. Only the device build loads this file
// (selected-device.ts).
//
// What the device build does not do, on purpose:
// - it registers no service worker: the page comes from the supervisor on the device, which is
//   there with no network, so there is no shell to keep in the browser;
// - it opens no IndexedDB and no Cache Storage, and never falls back to them: the browser's
//   profile holds nothing that matters and is thrown away at every start (plan section 2.2). When
//   the supervisor cannot be reached at start, the player says so and tries again.
import { ALIVE_INTERVAL_MS, ALIVE_PATH, type AliveState } from '@tinnox/player-state/alive-route';
import { PLAYER_RELEASE } from '../release.ts';
import { describeError, sanitiseMessage } from '../core/errors.ts';
import type { PlayerPhase } from '../core/machine.ts';
import { DeviceMediaStores, type DeviceAssetStore } from './device-asset-store.ts';
import { DeviceStateStore } from './device-state-store.ts';
import { LocalFault, type LocalTransport } from './local-transport.ts';
import type { MediaOwner, OpenFailure, PlayerPlatform, PlayerStorage } from './platform.ts';

/** Reported in every heartbeat: tells the device build apart in heartbeat_log (plan section 2.5). */
export const DEVICE_PLAYER_VERSION = `player-device/${PLAYER_RELEASE}`;

/** How long the player waits before it asks an unreachable supervisor again at start. */
export const DEVICE_OPEN_RETRY_MS = 5_000;

/** Deadline of one alive report: well inside the interval, so reports never pile up. */
const ALIVE_TIMEOUT_MS = 5_000;

/** Every phase of the player is a state the supervisor accepts; a new phase fails to compile here. */
const aliveStateOf = (phase: PlayerPhase): AliveState => phase;

class DeviceStorage implements PlayerStorage {
  readonly state: DeviceStateStore;
  // The supervisor's files on the data partition: no browser can evict them.
  readonly persisted = true;
  readonly #media: DeviceMediaStores;

  constructor(transport: LocalTransport) {
    this.state = new DeviceStateStore(transport);
    this.#media = new DeviceMediaStores(transport);
  }

  assetsFor(owner: MediaOwner): DeviceAssetStore {
    return this.#media.storeFor(owner.orgId, owner.registrationId);
  }

  async purgeMedia(keep: MediaOwner | null): Promise<void> {
    await this.#media.purge(keep);
  }

  estimate(): ReturnType<PlayerStorage['estimate']> {
    return this.#media.estimate().catch(() => null);
  }

  /**
   * The state first: it holds the device credential, the part of a reset that matters. The player
   * reloads after a few seconds whether the wipe has finished or not (app.ts), and removing the
   * media files of a large publication from a slow card can take longer than that. Media left
   * behind is removed at the next start, which finds no registration and purges every store.
   */
  async wipe(): Promise<void> {
    try {
      await this.state.reset();
    } catch (err) {
      console.error('player: state removal failed', sanitiseMessage(describeError(err)));
    }
    try {
      await this.#media.purge(null);
    } catch (err) {
      console.error('player: media removal failed', sanitiseMessage(describeError(err)));
    }
  }
}

/**
 * Reports to the supervisor every ALIVE_INTERVAL_MS that the page runs, with its phase. A report
 * that fails is dropped: the next one follows on time, and the supervisor's watchdog (step 12)
 * acts only when reports stop for much longer than one interval. While `phase` is null the page
 * is stuck (a fatal screen, or a start-up that failed) and nothing is sent, so that the watchdog
 * sees it and restarts the browser.
 */
export function startAliveReports(
  transport: LocalTransport,
  phase: () => PlayerPhase | null,
  timers: {
    readonly setInterval: (run: () => void, ms: number) => unknown;
  } = { setInterval: (run, ms) => setInterval(run, ms) },
): void {
  let sending = false;
  const report = (): void => {
    // One report at a time: a supervisor that answers slowly gets no queue of them.
    if (sending) return;
    const now = phase();
    if (now === null) return;
    sending = true;
    transport
      .json(
        'alive report',
        'POST',
        ALIVE_PATH,
        { state: aliveStateOf(now) },
        {
          timeoutMs: ALIVE_TIMEOUT_MS,
        },
      )
      .then(
        () => undefined,
        () => undefined,
      )
      .finally(() => {
        sending = false;
      });
  };
  report();
  timers.setInterval(report, ALIVE_INTERVAL_MS);
}

/**
 * What went wrong, for the fatal screen. An answer the player does not understand is not the same
 * trouble as no answer: it points at a player and a supervisor of different versions. Either way
 * the player tries again, which costs little and helps once the supervisor has restarted.
 */
function describeOpenFault(error: unknown): string {
  if (!(error instanceof LocalFault)) return "The device's player service failed.";
  switch (error.failure) {
    case 'unreachable':
    case 'timeout':
      return "The device's player service is not answering.";
    case 'status':
      return "The device's player service answered with an error.";
    case 'shape':
      return "The device's player service gave an answer this player does not understand; the player and the service may be of different versions.";
  }
}

/** The device platform for a page served on `origin` (location.origin in the bundle). */
export function createDevicePlatform(transport: LocalTransport): PlayerPlatform {
  return {
    version: DEVICE_PLAYER_VERSION,
    start: ({ phase }) => {
      startAliveReports(transport, phase);
    },
    shellStatus: () => 'not used: the device serves the player itself',
    describePersistence: () => 'files of the device (not evictable)',
    // Nothing to open: the player's first read (its registration, inside the same retry loop of
    // app.ts) proves that the supervisor answers and the state file is open.
    openStorage: () => Promise.resolve(new DeviceStorage(transport)),
    openFailure: (error): OpenFailure => ({
      title: 'The player cannot reach its storage on this device',
      detail: `${describeOpenFault(error)} Trying again in ${DEVICE_OPEN_RETRY_MS / 1000} seconds. (${sanitiseMessage(describeError(error))})`,
      retryMs: DEVICE_OPEN_RETRY_MS,
    }),
  };
}
