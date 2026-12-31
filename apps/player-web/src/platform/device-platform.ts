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
// release's sequence from the meta element the release builder wrote into its index.html, in the
// document it was loaded as and with no request, and names it in every alive report, so the
// supervisor counts only reports of its own release's page. A supervisor of another release
// answers 409: this page is left over from before a switch, so it stops reporting and waits for
// the browser restart (the supervisor's, or its watchdog's), with no retry. The heartbeat's version
// string carries the release and one result, read from GET /local/update/status: a release the
// supervisor skipped for an image feature (section 17.7), else the launcher's last result.
import { DEVICE_STORED_MANIFEST_VERSION } from '@tinnox/player-state';
import {
  ALIVE_INTERVAL_MS,
  ALIVE_PATH,
  type AlivePage,
  type AliveRequest,
  type AliveState,
} from '@tinnox/player-state/alive-route';
import {
  IMAGE_FEATURE_SKIP_REASONS,
  readReleaseMeta,
  RELEASE_META_NAME,
  UPDATE_STATUS_PATH,
  UpdateStatusResponseSchema,
  type LastResultCode,
  type UpdateStatusResponse,
} from '@tinnox/player-state/update-route';
import { PLAYER_RELEASE } from '../release.ts';
import { describeError, sanitiseMessage } from '../core/errors.ts';
import type { ClosuresMemory } from '../core/closures.ts';
import type { PlayerPhase } from '../core/machine.ts';
import { DeviceMediaStores, type DeviceAssetStore } from './device-asset-store.ts';
import { deviceClosures } from './device-closures.ts';
import { DeviceStateStore } from './device-state-store.ts';
import { createDeviceWeb } from './device-web.ts';
import { LocalFault, type LocalTransport } from './local-transport.ts';
import type {
  MediaOwner,
  OpenFailure,
  PageContext,
  PlayerPlatform,
  PlayerStorage,
} from './platform.ts';
import type { PlatformWeb } from '../core/web.ts';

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
 * The letter of a release the supervisor skipped (design 17.7): the display's image lacks a
 * feature the release needs, or the release's list of needs could not be read. `n14` beside
 * `r13` says release 14 was skipped while 13 runs. It is the supervisor's own refusal, read from
 * the status's `download`, not a launcher result; the API raises it to TINNOX staff
 * (apps/api/src/update-result.ts).
 */
export const SKIP_LETTER = 'n';

/** The one result the version string carries: its letter and the release it is about. */
export interface ReportedResult {
  readonly letter: string;
  readonly sequence: number;
}

const isSkipReason = (reason: string): boolean =>
  (IMAGE_FEATURE_SKIP_REASONS as readonly string[]).includes(reason);

/**
 * The result the version string carries for `status`, or null for none. The string has one slot:
 * - A skip that stands takes it, whatever the launcher's last result is. The launcher keeps its
 *   result until the next one and a skipped release never makes a next one, so the other order
 *   would hide a skip behind an old `f13` for good. A skip stands while the download's phase is
 *   `refused`, its last result is a refusal for one of the two skip reasons, and that result is
 *   about the release the API names now. The phase is part of the rule because `download.last`
 *   outlives its pointer: once staff move the channel away, the phase leaves `refused` at the
 *   device's next check and the letter goes with it.
 * - Otherwise the launcher's last result, by RESULT_LETTERS; none for a confirmed trial.
 */
export function reportedResult(
  status: Pick<UpdateStatusResponse, 'last' | 'download'>,
): ReportedResult | null {
  const download = status.download;
  const refusal = download?.last ?? null;
  if (
    download?.phase === 'refused' &&
    refusal?.result === 'refused' &&
    isSkipReason(refusal.reason) &&
    refusal.sequence !== null &&
    refusal.sequence === download.sequence
  ) {
    return { letter: SKIP_LETTER, sequence: refusal.sequence };
  }
  const letter = status.last === null ? null : RESULT_LETTERS[status.last.result];
  return status.last === null || letter === null
    ? null
    : { letter, sequence: status.last.sequence };
}

/**
 * The heartbeat's version on the device: `player-device/<version> r<sequence>`, then after a
 * result (reportedResult) its letter and sequence (`player-device/0.5.0 r13 f14`). A part that
 * would take the string past HEARTBEAT_VERSION_MAX is left out, with every part after it: the
 * release first, the result only with it.
 */
export function deviceVersion(sequence: number | null, result: ReportedResult | null): string {
  if (sequence === null) return DEVICE_PLAYER_VERSION;
  const release = `${DEVICE_PLAYER_VERSION} r${sequence}`;
  if (release.length > HEARTBEAT_VERSION_MAX) return DEVICE_PLAYER_VERSION;
  if (result === null) return release;
  const withResult = `${release} ${result.letter}${result.sequence}`;
  return withResult.length > HEARTBEAT_VERSION_MAX ? release : withResult;
}

/** What the page's release is read from: the document it was loaded as (a Document is one). */
export interface PageDocument {
  querySelector(selector: string): { getAttribute(name: string): string | null } | null;
}

/**
 * The sequence of the release the page's bundle belongs to, from the meta element the release
 * builder wrote into index.html (@tinnox/player-state/update-route); null when the page has none
 * (a development build). Read from the loaded document, never from the supervisor: the page that
 * runs is the one it names, whichever supervisor answers on the port, and nothing can fail.
 */
export function pageRelease(
  document: PageDocument | undefined = globalThis.document,
): number | null {
  const meta = document?.querySelector(`meta[name="${RELEASE_META_NAME}"]`) ?? null;
  return readReleaseMeta(meta?.getAttribute('content'));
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
  readonly #transport: LocalTransport;

  constructor(transport: LocalTransport) {
    this.#transport = transport;
    this.state = new DeviceStateStore(transport);
    this.#media = new DeviceMediaStores(transport);
  }

  assetsFor(owner: MediaOwner): DeviceAssetStore {
    return this.#media.storeFor(owner.orgId, owner.registrationId);
  }

  closuresFor(registrationId: string): ClosuresMemory {
    return deviceClosures(this.#transport, registrationId);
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
 * What the page says of itself in its reports, on a touch image only (AlivePageSchema): null until
 * the image has said that it takes touch, and always on one that does not. Read when a report is
 * sent, so that no touch, and no change a touch makes, sends anything or moves a report.
 * A load's first report never has it: the supervisor's watchdog knows a new load by that.
 */
export function touchImageFacts(web: PlatformWeb): () => AlivePage | null {
  let touch: boolean | null = null;
  return () => {
    if (touch === null) {
      // Not waited for: the report goes on time, and the next one asks again.
      web.features().then(
        (features) => {
          touch = features.touch;
        },
        () => undefined,
      );
    }
    if (touch !== true) return null;
    return {
      visible: document.visibilityState === 'visible',
      focused: document.hasFocus(),
      touchPoints: navigator.maxTouchPoints,
    };
  };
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
 * that the watchdog sees it and restarts the browser.
 *
 * A 409 says the supervisor runs another release: this page is left over from before a switch.
 * It reports nothing more, so it is not counted alive, and waits for the browser restart.
 *
 * A 400 to a report that says something of the page comes from a supervisor older than the page,
 * which refuses a field it does not know. The same report goes again without it, at once, and it
 * stays out: a refused report is not counted, and the watchdog would restart the browser.
 */
export function startAliveReports(
  transport: LocalTransport,
  page: PageContext,
  timers: PageTimers = PAGE_TIMERS,
  sequence: number | null = pageRelease(),
  facts: () => AlivePage | null = () => null,
): void {
  let factsRefused = false;
  let sending = false;
  let retired = false;
  const send = async (): Promise<void> => {
    const now = page.phase();
    if (now === null) return;
    const body = aliveReportOf(now, sequence, page.nothingDue());
    const post = (report: AliveRequest) =>
      transport.json('alive report', 'POST', ALIVE_PATH, report, { timeoutMs: ALIVE_TIMEOUT_MS });
    const said = factsRefused ? null : facts();
    let answer = await post(said === null ? body : { ...body, page: said });
    if (answer.status === 400 && said !== null) {
      factsRefused = true;
      answer = await post(body);
    }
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
 * when the supervisor names none) and the one result of reportedResult. A read that fails keeps
 * the string of the last one that did not, so a result is not dropped for a moment's trouble.
 */
export function startStatusReads(
  transport: LocalTransport,
  own: number | null,
  onVersion: (version: string) => void,
  timers: PageTimers = PAGE_TIMERS,
): void {
  let reading = false;
  let read = false;
  const readOnce = async (): Promise<void> => {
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
      onVersion(deviceVersion(status.release.sequence ?? own, reportedResult(status)));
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
  document: PageDocument | undefined = globalThis.document,
): PlayerPlatform {
  const release = pageRelease(document);
  const web = createDeviceWeb(transport);
  let version = DEVICE_PLAYER_VERSION;
  return {
    get version() {
      return version;
    },
    // What the supervisor stores: version 7, with maps and directories, since release 0.11.0 (its
    // stored-state level 3; docs/linux-player-update-design.md section 7.3). A later version is
    // refused here as unsupported for one release, while its supervisor reads it and does not
    // yet write it.
    manifestVersion: DEVICE_STORED_MANIFEST_VERSION,
    web,
    device: true,
    start: (page) => {
      startAliveReports(transport, page, timers, release, touchImageFacts(web));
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
