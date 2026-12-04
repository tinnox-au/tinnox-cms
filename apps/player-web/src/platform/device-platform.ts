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
//
// Updates (docs/linux-player-update-design.md, sections 7.1 and 7.4). The page reads its own
// release's sequence from the bundle's release-info.json and names it in every alive report, so
// the supervisor counts only reports of its own release's page. A supervisor of another release
// answers 409: this page is left over from before a switch, so it stops reporting and waits for
// the browser restart (the supervisor's, or its watchdog's), with no retry. The heartbeat's version
// string carries the release and the launcher's last result, read from GET /local/update/status.
import {
  ALIVE_INTERVAL_MS,
  ALIVE_PATH,
  type AliveRequest,
  type AliveState,
} from '@tinnox/player-state/alive-route';
import {
  ReleaseInfoSchema,
  UPDATE_STATUS_PATH,
  UpdateStatusResponseSchema,
  type LastResultCode,
  type UpdateStatusResponse,
} from '@tinnox/player-state/update-route';
import { PLAYER_RELEASE } from '../release.ts';
import { describeError, sanitiseMessage } from '../core/errors.ts';
import type { PlayerPhase } from '../core/machine.ts';
import { DeviceMediaStores, type DeviceAssetStore } from './device-asset-store.ts';
import { DeviceStateStore } from './device-state-store.ts';
import { LocalFault, type LocalTransport } from './local-transport.ts';
import type {
  MediaOwner,
  OpenFailure,
  PageContext,
  PlayerPlatform,
  PlayerStorage,
} from './platform.ts';

/**
 * Reported in every heartbeat: tells the device build apart in heartbeat_log (plan section 2.5).
 * Under the launcher the release and the last result follow it (deviceVersion).
 */
export const DEVICE_PLAYER_VERSION = `player-device/${PLAYER_RELEASE}`;

/** The longest version the heartbeat takes (HeartbeatV1Schema, player.version). */
export const HEARTBEAT_VERSION_MAX = 40;

/** How often the page reads the updater's status again, for the version string. */
export const UPDATE_STATUS_INTERVAL_MS = 60_000;

/**
 * The letter of each launcher result in the version string (design 7.4), before the sequence it
 * is about; null for a result that needs none:
 * - `f`: the trial failed, rolled back (`failed`);
 * - `i`: the trial was cut off with no result about the release: a power cut (`cut_off`), the
 *   launcher stopped (`stopped`), or the network dropped (`inconclusive`);
 * - `e`: the restored release failed too: a fault of the device (`environment`);
 * - `d`: demoted for ending again and again (`demoted`);
 * - `x`: the request was refused (`rejected`);
 * - none: the trial was confirmed, which `r<sequence>` already says.
 */
export const RESULT_LETTERS: Readonly<Record<LastResultCode, string | null>> = {
  confirmed: null,
  failed: 'f',
  cut_off: 'i',
  stopped: 'i',
  inconclusive: 'i',
  environment: 'e',
  demoted: 'd',
  rejected: 'x',
};

/**
 * The heartbeat's version on the device: `player-device/<version> r<sequence>`, then after a
 * result its letter and sequence (`player-device/0.5.0 r13 f14`). A part that would take the
 * string past HEARTBEAT_VERSION_MAX is left out, with every part after it: the release first,
 * the result only with it.
 */
export function deviceVersion(sequence: number | null, last: UpdateStatusResponse['last']): string {
  if (sequence === null) return DEVICE_PLAYER_VERSION;
  const release = `${DEVICE_PLAYER_VERSION} r${sequence}`;
  if (release.length > HEARTBEAT_VERSION_MAX) return DEVICE_PLAYER_VERSION;
  const letter = last === null ? null : RESULT_LETTERS[last.result];
  if (last === null || letter === null) return release;
  const withResult = `${release} ${letter}${last.sequence}`;
  return withResult.length > HEARTBEAT_VERSION_MAX ? release : withResult;
}

/**
 * The sequence of the release the page's bundle belongs to, from release-info.json; null when the
 * bundle has none (a development build: no file, or a server's page in its place). Throws when
 * the supervisor did not answer, so the caller asks again.
 */
async function readReleaseSequence(transport: LocalTransport): Promise<number | null> {
  let answer;
  try {
    answer = await transport.releaseInfo({ timeoutMs: ALIVE_TIMEOUT_MS });
  } catch (error) {
    if (error instanceof LocalFault && error.failure === 'shape') return null;
    throw error;
  }
  if (answer.status === 404) return null;
  if (answer.status !== 200) throw new LocalFault('status', `release info: HTTP ${answer.status}`);
  const parsed = ReleaseInfoSchema.safeParse(answer.json);
  return parsed.success ? parsed.data.sequence : null;
}

/** The page's release, read once; asked again at the next call after a read that failed. */
export function pageRelease(transport: LocalTransport): () => Promise<number | null> {
  let known: Promise<number | null> | null = null;
  return () => {
    known ??= readReleaseSequence(transport).catch((error: unknown) => {
      known = null;
      throw error;
    });
    return known;
  };
}

/** The timers of the page's reports; the tests give their own. */
export interface PageTimers {
  readonly setInterval: (run: () => void, ms: number) => unknown;
}

const PAGE_TIMERS: PageTimers = { setInterval: (run, ms) => setInterval(run, ms) };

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

/** The body of one report: the phase, the page's release, and why an `idle` page shows nothing. */
export function aliveReportOf(
  phase: PlayerPhase,
  sequence: number | null,
  nothingDue: boolean,
): AliveRequest {
  const state = aliveStateOf(phase);
  return {
    state,
    ...(sequence === null ? {} : { sequence }),
    ...(state === 'idle' && nothingDue ? { reason: 'nothing_due' as const } : {}),
  };
}

/**
 * Reports to the supervisor every ALIVE_INTERVAL_MS that the page runs, with its phase and its
 * release. A report that fails is dropped: the next one follows on time, and the supervisor's
 * watchdog (step 12) acts only when reports stop for much longer than one interval. While `phase`
 * is null the page is stuck (a fatal screen, or a start-up that failed) and nothing is sent, so
 * that the watchdog sees it and restarts the browser. The release is read before the first
 * report, and again before the next while the supervisor gives no answer.
 *
 * A 409 says the supervisor runs another release: this page is left over from before a switch.
 * It reports nothing more, so it is not counted alive, and waits for the browser restart.
 */
export function startAliveReports(
  transport: LocalTransport,
  page: PageContext,
  timers: PageTimers = PAGE_TIMERS,
  release: () => Promise<number | null> = pageRelease(transport),
): void {
  let sending = false;
  let retired = false;
  const send = async (): Promise<void> => {
    const sequence = await release();
    // The phase now, after the read: a page that got stuck meanwhile sends nothing.
    const now = page.phase();
    if (now === null) return;
    const answer = await transport.json(
      'alive report',
      'POST',
      ALIVE_PATH,
      aliveReportOf(now, sequence, page.nothingDue()),
      { timeoutMs: ALIVE_TIMEOUT_MS },
    );
    if (answer.status === 409 && !retired) {
      retired = true;
      console.warn(
        'player: the device runs another release; alive reports stop until the browser restarts',
      );
    }
  };
  const report = (): void => {
    // One report at a time: a supervisor that answers slowly gets no queue of them.
    if (sending || retired) return;
    if (page.phase() === null) return;
    sending = true;
    send()
      .catch(() => undefined)
      .finally(() => {
        sending = false;
      });
  };
  report();
  timers.setInterval(report, ALIVE_INTERVAL_MS);
}

/**
 * Reads the updater's status at once and every UPDATE_STATUS_INTERVAL_MS, and gives the
 * heartbeat's version string to `onVersion`: the release the supervisor runs (the page's own
 * when the supervisor names none) and the launcher's last result. A read that fails keeps the
 * string of the last one that did not, so a result is not dropped for a moment's trouble.
 */
export function startStatusReads(
  transport: LocalTransport,
  release: () => Promise<number | null>,
  onVersion: (version: string) => void,
  timers: PageTimers = PAGE_TIMERS,
): void {
  let reading = false;
  let read = false;
  const readOnce = async (): Promise<void> => {
    const own = await release().catch(() => null);
    let status: UpdateStatusResponse | null = null;
    try {
      const answer = await transport.json('update status', 'GET', UPDATE_STATUS_PATH, null);
      const parsed =
        answer.status === 200 ? UpdateStatusResponseSchema.safeParse(answer.json) : null;
      if (parsed?.success === true) status = parsed.data;
    } catch {
      // Kept as it was, below.
    }
    if (status !== null) {
      read = true;
      onVersion(deviceVersion(status.release.sequence ?? own, status.last));
    } else if (!read) {
      onVersion(deviceVersion(own, null));
    }
  };
  const tick = (): void => {
    if (reading) return;
    reading = true;
    readOnce()
      .catch(() => undefined)
      .finally(() => {
        reading = false;
      });
  };
  tick();
  timers.setInterval(tick, UPDATE_STATUS_INTERVAL_MS);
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
export function createDevicePlatform(
  transport: LocalTransport,
  timers: PageTimers = PAGE_TIMERS,
): PlayerPlatform {
  const release = pageRelease(transport);
  let version = DEVICE_PLAYER_VERSION;
  return {
    get version() {
      return version;
    },
    start: (page) => {
      startAliveReports(transport, page, timers, release);
      startStatusReads(
        transport,
        release,
        (next) => {
          version = next;
        },
        timers,
      );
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
