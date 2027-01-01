import {
  isWayfindingItem,
  localWallClock,
  manifestV2Facts,
  type ManifestItem,
  type PairingPollResponse,
  type PlayerError,
  type PlayRecordObscured,
} from '@tinnox/contracts';
import { API_ORIGIN, IS_PRODUCTION_BUILD } from './config.ts';
import { backoffDelay, type BackoffPolicy } from './core/backoff.ts';
import { CLOCK_SAVE_INTERVAL_MS, PlayerClock, type ClockSource } from './core/clock.ts';
import { MapClosures } from './core/closures.ts';
import { EmergencyState } from './core/emergency.ts';
import {
  describeError,
  ErrorLog,
  PlayerFault,
  sanitiseMessage,
  toPlayerError,
} from './core/errors.ts';
import { MisfitReporter } from './core/led-fit.ts';
import { atMostHourly, KioskSessions } from './core/kiosk.ts';
import { MapScreens } from './core/maps.ts';
import { heldRetryMs, retryAfterMsOf, retryDelay } from './core/retry-after.ts';
import { revokeSession } from './core/revocation.ts';
import { HeartbeatLoop, type HeartbeatSnapshot } from './core/heartbeat.ts';
import {
  canReusePairing,
  localPairingDeadline,
  pairingAbandoned,
  pairingPollRetryWait,
  pairingSecondsLeft,
} from './core/pairing-clock.ts';
import { heartbeatStateFor, PlayerMachine, type PlayerPhase } from './core/machine.ts';
import type { PlaybackEvent } from './core/playback.ts';
import { MemoryPlayQueue } from './core/play-queue.ts';
import { PlayRecorder } from './core/play-recorder.ts';
import { PlaySender } from './core/play-sender.ts';
import { PlaybackSession } from './core/session.ts';
import { ScreenSound, SILENT } from './core/sound.ts';
import { WebGate, WebWindowTurns } from './core/web.ts';
import { SyncLoop } from './core/sync.ts';
import { schedulePick } from './core/time-rules.ts';
import { monotonicClock, sleep, systemClock } from './core/timing.ts';
import type {
  AssetUrl,
  Clock,
  PairingRecord,
  RegistrationRecord,
  StagingRecord,
  StateStore,
} from './core/types.ts';
import { PlayerHttpApi } from './platform/api.ts';
import { acquireLeadership, type LeadershipMode } from './platform/leader.ts';
import { probeAsset, sha256Hex } from './platform/media.ts';
import type {
  MediaOwner,
  OpenStage,
  PlayerPlatform,
  PlayerStorage,
  StorageLoss,
} from './platform/platform.ts';
import { selectedPlatform } from './platform/selected.ts';
import { openSoundOutput } from './platform/sound-output.ts';
import { Diagnostics, type DiagnosticsModel } from './ui/diagnostics.ts';
import { EmergencyLayer } from './ui/emergency-layer.ts';
import { DomPresenter, FADE_MS, type PresenterKiosk, type PresenterWeb } from './ui/presenter.ts';
import { Screens } from './ui/screens.ts';
import { DomStage } from './ui/stage.ts';

const PAIRING_BACKOFF: BackoffPolicy = { baseMs: 5_000, maxMs: 2 * 60_000, factor: 2, jitter: 0.5 };
/** A stored pairing session is reused after a reload only if it has at least this long left. */
const PAIRING_MIN_REMAINING_MS = 20_000;
/** A session that ends sooner than this counts as a failure, so a refusing server is not hammered. */
const PAIRING_SHORT_LIVED_MS = 30_000;
const WIPE_TIMEOUT_MS = 4_000;
const RELEASE_TIMEOUT_MS = 3_000;
/** Pause before reloading after the storage connection was lost (lets a blocked upgrade finish). */
const STORAGE_LOST_RELOAD_MS = 2_000;

const WAITING_TEXT = 'Waiting for content';
const FAULT_TEXT =
  'The published content cannot be played in this browser. The problem has been reported.';

/** All that is ever said of a fault in a visitor's session (docs/wayfinding-kiosk-design.md 8.8). */
const KIOSK_FAULT_TEXT = 'a touch session on a map ended with a fault; the map shows again';

/** What PlayerApp takes from the page. The defaults are the real ones; tests pass their own. */
export interface PlayerEnvironment {
  readonly platform: PlayerPlatform;
  readonly acquireLeadership: (onWaiting: () => void) => Promise<LeadershipMode>;
  readonly reload: () => void;
  /** The device clock and a monotonic one, which the player's clock reads (core/clock.ts). */
  readonly wallClock: Clock;
  readonly monotonicClock: Clock;
}

const PAGE_ENVIRONMENT: PlayerEnvironment = {
  platform: selectedPlatform,
  acquireLeadership,
  reload: () => {
    location.reload();
  },
  wallClock: systemClock,
  monotonicClock,
};

/** Everything that exists only while the player is registered. Dropped as a whole. */
interface Session {
  readonly registration: RegistrationRecord;
  readonly abort: AbortController;
  readonly sync: SyncLoop;
  readonly heartbeat: HeartbeatLoop;
  /** What is closed on the maps of its content (CMS-168), in memory only. */
  readonly closures: MapClosures;
  /** The main zone and zones 1 and up; its `wake()` wakes them all. */
  readonly playback: PlaybackSession;
  readonly stage: DomStage;
  /**
   * The emergency message the server named (CMS-14), in memory only: a new session, like a new
   * page, starts without one (stage-c-emergency.md section 4, rule 5).
   */
  readonly emergency: EmergencyState;
  /** Visitors' touch sessions (CMS-118), in memory only, for what ends them all at once. */
  readonly kiosks: KioskSessions;
  /** What of the videos is heard (CMS-242): the last setting is in memory only. */
  readonly sound: ScreenSound;
  /**
   * Play records (CMS-16, stage-c-playback-report.md): the recorder of every zone, the queue in
   * memory (decision E) and the sender. Dropped with the session: a revoke, a reset or a new
   * pairing starts with none.
   */
  readonly plays: {
    readonly recorder: PlayRecorder;
    readonly queue: MemoryPlayQueue;
    readonly sender: PlaySender;
  };
  /** Tells the server this player gives up its credential. Best effort. */
  readonly release: () => Promise<boolean>;
  staging: StagingRecord | null;
  rendering: { publicationId: string; itemIndex: number } | null;
  /**
   * The last playback event said nothing of the active publication is due now (`no_content` with
   * `not_now`): an `idle` page has content and shows none on purpose. The device's alive report
   * gives this reason, which an update's trial needs (docs/linux-player-update-design.md, 7.1).
   * Kept with the session, so a revoke, a reset or a new pairing starts without it.
   */
  nothingDue: boolean;
}

/** The diagnostics' words for where the clock's time comes from (core/clock.ts). */
const CLOCK_SOURCE_TEXT: Readonly<Record<ClockSource, string>> = {
  server: 'trusted: server time',
  floor: 'estimated: last known good time plus running time (no server time yet)',
  device: "estimated: this device's clock (no server time yet)",
};

/** The content of an update under way. The record of one that failed stays, and may be of no use. */
const onItsWay = (record: StagingRecord | null | undefined) =>
  record?.phase === 'failed' ? undefined : record?.manifest;

function bytes(value: number): string {
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(0)} KiB`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MiB`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GiB`;
}

/**
 * Wires the state machine, storage, network loops, renderer and screens together. Where the state
 * and the media are kept is the platform's (src/platform/platform.ts): the browser's IndexedDB and
 * Cache Storage, or the Linux device's supervisor, chosen when the bundle is built.
 */
export class PlayerApp {
  readonly #stage: HTMLElement;
  /** The full-window information screens' root: a slate over the content when not hidden. */
  readonly #screenRoot: HTMLElement;
  readonly #screens: Screens;
  readonly #emergencyLayer: EmergencyLayer;
  readonly #diagnostics: Diagnostics;
  readonly #api = new PlayerHttpApi(API_ORIGIN);
  readonly #platform: PlayerPlatform;
  readonly #environment: PlayerEnvironment;
  readonly #machine: PlayerMachine;
  #storage: PlayerStorage | null = null;
  #store: StateStore | null = null;
  #errors = new ErrorLog();
  #session: Session | null = null;
  #pairingAbort: AbortController | null = null;
  #pairingCode: PairingRecord | null = null;
  #persisted: boolean | null = null;
  #leadership: LeadershipMode | 'waiting' = 'waiting';
  /**
   * This page's run, drawn once leadership is won and sent in every heartbeat from version 3 on: two
   * pages that send one credential in turn show as runs that return (copied players,
   * docs/licence-copied-players-design.md section 6.2). Memory only: never stored, logged, shown
   * or sent on another route, so a reload draws a new one.
   */
  #run: string | null = null;
  /**
   * What schedules, working hours and the presenter read: the device clock corrected by the
   * heartbeat's server time, never behind the last known good time (core/clock.ts, OFF-06).
   * Replaced at boot by one that starts from the stored clock record.
   */
  #clock: PlayerClock;
  #revokedDisplayName: string | null = null;
  #reloading = false;
  /**
   * The page cannot go on by itself: a fatal screen is up, or start-up failed. The device's alive
   * reports stop meanwhile, so that its watchdog restarts the browser (PlayerPlatform.start).
   */
  #stuck = false;
  /** Whether the device's image takes touches (WebFeatures.touch), as last asked for a reset. */
  #imageTouch: boolean | null = null;

  constructor(
    stage: HTMLElement,
    screenRoot: HTMLElement,
    diagnosticsRoot: HTMLElement,
    environment: Partial<PlayerEnvironment> = {},
  ) {
    this.#environment = { ...PAGE_ENVIRONMENT, ...environment };
    this.#platform = this.#environment.platform;
    this.#clock = new PlayerClock(
      null,
      this.#environment.wallClock,
      this.#environment.monotonicClock,
    );
    this.#stage = stage;
    this.#screenRoot = screenRoot;
    this.#screens = new Screens(screenRoot);
    this.#emergencyLayer = new EmergencyLayer(screenRoot);
    this.#diagnostics = new Diagnostics(
      diagnosticsRoot,
      () => this.#diagnosticsModel(),
      () => void this.reset(),
    );
    this.#machine = new PlayerMachine(
      (phase) => {
        document.documentElement.dataset.playerPhase = phase;
        this.#session?.heartbeat.notifyChange();
      },
      (phase, event) => {
        console.warn(`player: event ${event.type} ignored in phase ${phase}`);
      },
    );
    document.documentElement.dataset.playerPhase = this.#machine.phase;
  }

  get phase(): PlayerPhase {
    return this.#machine.phase;
  }

  toggleDiagnostics(): void {
    this.#diagnostics.toggle();
  }

  closeDiagnostics(): void {
    this.#diagnostics.close();
  }

  async boot(): Promise<void> {
    try {
      await this.#boot();
    } catch (err) {
      // index.ts says so on screen; the page cannot recover by itself.
      this.#stuck = true;
      throw err;
    }
  }

  async #boot(): Promise<void> {
    this.#screens.starting('Starting…');
    this.#leadership = await this.#environment.acquireLeadership(() => {
      this.#machine.dispatch({ type: 'LEADERSHIP_WAITING' });
      this.#screens.standby();
    });
    this.#run = crypto.randomUUID();
    this.#platform.start({
      phase: () => (this.#stuck ? null : this.#machine.phase),
      nothingDue: () => this.#session?.nothingDue ?? false,
    });

    const opened = await this.#openStorage();
    if (opened === null) return;
    const { storage, registration } = opened;
    const store = storage.state;
    this.#storage = storage;
    this.#store = store;
    this.#persisted = storage.persisted;
    this.#errors = new ErrorLog(await store.getErrors().catch(() => []));
    // A store without the record (a first start, or one written before it existed) or one that
    // cannot be read starts the clock as a first start does.
    this.#clock = new PlayerClock(
      await store.getClock().catch(() => null),
      this.#environment.wallClock,
      this.#environment.monotonicClock,
    );
    setInterval(() => {
      this.#saveClock();
    }, CLOCK_SAVE_INTERVAL_MS);
    // A stop the page sees (a reload, a browser closed for a reboot) writes the floor, best
    // effort: the write may not land before the page goes (core/clock.ts, OFF-06).
    addEventListener('pagehide', () => {
      this.#saveClock(true);
      this.#sendLastPlays();
    });

    addEventListener('online', () => {
      this.#session?.sync.wake();
      this.#session?.closures.wake();
      this.#session?.heartbeat.notifyChange();
    });
    addEventListener('offline', () => {
      this.#session?.heartbeat.notifyChange();
    });
    document.addEventListener('visibilitychange', () => {
      this.#updateObscured();
      if (document.visibilityState === 'hidden') {
        this.#session?.kiosks.endAll();
        this.#saveClock(true);
      }
      if (document.visibilityState === 'visible') {
        this.#session?.emergency.check();
        this.#session?.sync.wake();
        this.#session?.closures.wake();
        this.#session?.heartbeat.notifyChange();
      }
    });

    if (registration === null) {
      // Not registered: nothing cached may remain from any earlier registration.
      await this.#purgeMedia(null);
      this.#machine.dispatch({ type: 'NO_REGISTRATION' });
      void this.#pairingLoop();
      return;
    }
    if (registration.revokedAt !== null || registration.deviceToken === null) {
      await this.#purgeMedia(null);
      this.#revokedDisplayName = registration.display.name;
      this.#machine.dispatch({ type: 'REVOKED_REGISTRATION_LOADED' });
      this.#showRevoked(registration.display.name);
      return;
    }
    await this.#purgeMedia(registration);
    this.#machine.dispatch({ type: 'REGISTRATION_LOADED' });
    this.#startSession(registration, registration.deviceToken);
  }

  /**
   * Opens the platform's storage and reads the registration from it: the first read is part of
   * the open, because on the device it is the first call to the supervisor that can fail (the
   * supervisor may still be starting, or restart in between). When either fails, says so on
   * screen, and tries again when the platform says that can help; never falls back to another
   * storage. Null when the player cannot run.
   */
  async #openStorage(): Promise<{
    storage: PlayerStorage;
    registration: RegistrationRecord | null;
  } | null> {
    for (;;) {
      let stage: OpenStage = 'open';
      try {
        const storage = await this.#platform.openStorage({
          onLost: (reason) => {
            this.#onStorageLost(reason);
          },
        });
        stage = 'read';
        const registration = await storage.state.getRegistration();
        this.#stuck = false;
        return { storage, registration };
      } catch (err) {
        const failure = this.#platform.openFailure(err, stage);
        this.#screens.fatal(failure.title, failure.detail);
        this.#stuck = true;
        if (failure.retryMs === null) return null;
        // The message stays on screen while the player waits; what opens next replaces it.
        await sleep(failure.retryMs);
      }
    }
  }

  /** Deletes the media of every registration except `keep`. Failure is recorded, never fatal. */
  async #purgeMedia(keep: MediaOwner | null): Promise<void> {
    try {
      await this.#storage?.purgeMedia(keep);
    } catch (err) {
      this.#report(
        toPlayerError(err, {
          at: new Date().toISOString(),
          publicationId: null,
          fallbackCode: 'storage_error',
        }),
      );
    }
  }

  /**
   * The IndexedDB connection is gone (a newer build or a reset in another tab needs the
   * database, or the browser closed it). No further state can be read or written, so
   * carrying on would keep stale content on screen with no updates and no reports.
   * Stop everything and reload; the next start reopens the database (whatever its
   * version) and resumes from the cache, or pairs again if the data is gone.
   */
  #onStorageLost(reason: StorageLoss): void {
    if (this.#machine.phase === 'resetting' || this.#reloading) return;
    this.#reloading = true;
    console.warn(`player: storage connection lost (${reason}); restarting`);
    this.#pairingAbort?.abort();
    // The reload's pagehide finds no session: the last batch goes now.
    this.#sendLastPlays();
    const session = this.#session;
    this.#session = null;
    session?.abort.abort();
    session?.emergency.dispose();
    session?.kiosks.endAll();
    this.#storage = null;
    this.#store = null;
    this.#screens.starting('Player storage was closed by the browser. Restarting…');
    setTimeout(() => {
      this.#environment.reload();
    }, STORAGE_LOST_RELOAD_MS);
  }

  /**
   * Writes the clock record when one is due (core/clock.ts says when; `force` when the page is
   * hidden or going). Failure is retried.
   */
  #saveClock(force = false): void {
    const store = this.#store;
    if (store === null) return;
    void this.#clock.save((record) => store.putClock(record), force);
  }

  /** Keeps `error` for the next heartbeat, whenever that is. */
  #record(error: PlayerError): void {
    this.#errors.add(error);
    void this.#store?.putErrors(this.#errors.list()).catch(() => undefined);
  }

  #report(error: PlayerError): void {
    this.#record(error);
    this.#session?.heartbeat.notifyChange();
  }

  // ───────────────────────────── pairing ─────────────────────────────

  async #pairingLoop(): Promise<void> {
    const store = this.#store;
    if (store === null) return;
    const abort = new AbortController();
    this.#pairingAbort = abort;
    const { signal } = abort;
    let failures = 0;
    let requestError: string | null = null;
    let pairingNote: string | null = null;
    let retryAfterMs: number | null = null;

    while (!signal.aborted) {
      let record = await store.getPairing().catch(() => null);
      if (
        record !== null &&
        !canReusePairing(record.localExpiresAtMs, Date.now(), PAIRING_MIN_REMAINING_MS)
      ) {
        record = null;
      }
      if (record === null) {
        this.#screens.unpaired(requestError ?? pairingNote);
        if (failures > 0) {
          try {
            await sleep(
              retryDelay(backoffDelay(PAIRING_BACKOFF, failures, Math.random), retryAfterMs),
              signal,
            );
          } catch {
            return;
          }
          retryAfterMs = null;
        }
        try {
          const created = await this.#api.createPairing(signal);
          record = {
            pairingId: created.pairingId,
            code: created.code,
            pollingToken: created.pollingToken,
            expiresAt: created.expiresAt,
            // The device clock may be wrong: count down from the relative lifetime.
            localExpiresAtMs: localPairingDeadline(Date.now(), created.expiresInSeconds),
            pollIntervalMs: created.pollIntervalMs,
          };
          await store.putPairing(record);
        } catch (err) {
          if (signal.aborted) return;
          failures += 1;
          retryAfterMs = retryAfterMsOf(err);
          requestError = `Could not get a pairing code (${sanitiseMessage(describeError(err))}). Trying again.`;
          continue;
        }
      }

      this.#pairingCode = record;
      this.#machine.dispatch({ type: 'PAIRING_CODE_ISSUED' });
      const startedAt = Date.now();
      const outcome = await this.#awaitClaim(record, signal, pairingNote);
      this.#pairingCode = null;
      if (outcome.kind === 'paired' || signal.aborted) return;

      await store.clearPairing().catch(() => undefined);
      this.#machine.dispatch({ type: 'PAIRING_LOST' });
      requestError = null;
      pairingNote = outcome.note ?? pairingNote;
      failures = Date.now() - startedAt < PAIRING_SHORT_LIVED_MS ? failures + 1 : 0;
    }
  }

  async #awaitClaim(
    record: PairingRecord,
    signal: AbortSignal,
    pairingNote: string | null,
  ): Promise<{ kind: 'paired' } | { kind: 'lost'; note: string | null }> {
    const deadlineMs = record.localExpiresAtMs;
    let note: string | null = null;
    const paint = (): void => {
      this.#screens.pairing(
        record.code,
        pairingSecondsLeft(deadlineMs, Date.now()),
        note ?? pairingNote,
      );
    };
    paint();
    const ticker = setInterval(paint, 1_000);
    let pollFailures = 0;
    try {
      while (!signal.aborted) {
        // Normally the server's poll answer ("expired") ends a code. This only gives up
        // when the server could not be asked for a while after the local deadline.
        if (pairingAbandoned(deadlineMs, Date.now())) return { kind: 'lost', note: null };
        let result: PairingPollResponse | { status: 'gone' };
        try {
          result = await this.#api.pollPairing(record.pairingId, record.pollingToken, signal);
          pollFailures = 0;
          note = null;
        } catch (err) {
          if (signal.aborted) break;
          pollFailures += 1;
          note = `The server cannot be reached (${sanitiseMessage(describeError(err))}). Still trying.`;
          paint();
          // Still bounded by the code's own deadline (an expired code is replaced, not held),
          // except that the server's Retry-After is always honoured.
          const retryAfterMs = retryAfterMsOf(err);
          const wait = retryDelay(
            Math.max(
              record.pollIntervalMs,
              backoffDelay(PAIRING_BACKOFF, pollFailures, Math.random),
            ),
            retryAfterMs,
          );
          await sleep(
            pairingPollRetryWait(wait, heldRetryMs(retryAfterMs), deadlineMs, Date.now()),
            signal,
          ).catch(() => undefined);
          continue;
        }
        if (result.status === 'claimed') {
          const saved = await this.#completePairing(result);
          if (saved) return { kind: 'paired' };
          return {
            kind: 'lost',
            note: 'Pairing succeeded but this browser could not store the registration. Please pair again.',
          };
        }
        if (result.status === 'consumed') {
          return {
            kind: 'lost',
            note: 'This player did not receive a registration. Pair the screen again with the new code.',
          };
        }
        if (result.status !== 'pending') return { kind: 'lost', note: null };
        paint();
        await sleep(record.pollIntervalMs, signal).catch(() => undefined);
      }
      return { kind: 'lost', note: null };
    } finally {
      clearInterval(ticker);
    }
  }

  async #completePairing(
    claim: Extract<PairingPollResponse, { status: 'claimed' }>,
  ): Promise<boolean> {
    const store = this.#store;
    const storage = this.#storage;
    if (store === null || storage === null) return false;
    const registration: RegistrationRecord = {
      registrationId: claim.registrationId,
      orgId: claim.orgId,
      deviceToken: claim.deviceToken,
      display: {
        id: claim.display.id,
        name: claim.display.name.slice(0, 200),
        canvas: claim.display.canvas,
        contentRect: claim.display.contentRect,
      },
      pairedAt: new Date().toISOString(),
      revokedAt: null,
    };
    try {
      // A registration change never inherits cached media, whichever organisation it came from.
      await storage.purgeMedia(null);
      await store.replaceRegistration(registration);
    } catch (err) {
      console.error(
        'player: could not store the registration',
        sanitiseMessage(describeError(err)),
      );
      return false;
    }
    this.#errors.clear();
    this.#pairingAbort = null;
    this.#machine.dispatch({ type: 'PAIRED' });
    this.#startSession(registration, claim.deviceToken);
    return true;
  }

  // ─────────────────────────── registered ────────────────────────────

  #startSession(registration: RegistrationRecord, deviceToken: string): void {
    const store = this.#store;
    const storage = this.#storage;
    const run = this.#run;
    if (store === null || storage === null || run === null) return;
    const abort = new AbortController();
    const { signal } = abort;
    const assets = storage.assetsFor(registration);
    const deviceApi = this.#api.forDevice(deviceToken);
    const clock = { now: () => this.#clock.now() };
    const openUrl = (sha256: string): Promise<AssetUrl | null> => assets.openUrl(sha256);
    // A screen with a content rectangle that cannot be drawn at scale 1 is fitted, and says so in
    // the errors list (CMS-87): unattributed, so it is reported while it lasts (led-fit.ts).
    const misfit = new MisfitReporter();
    const { monotonicClock: steady } = this.#environment;
    const every = (ms: number, run: () => void): (() => void) => {
      const timer = setInterval(run, ms);
      return () => {
        clearInterval(timer);
      };
    };
    const sound = new ScreenSound({ open: openSoundOutput, now: () => steady.now(), every });
    // A video may play on behind the screen that follows the session.
    signal.addEventListener('abort', () => {
      sound.end();
    });
    const stage = new DomStage(this.#stage, (placement, window, hidden) => {
      sound.hide(hidden);
      const message = misfit.note(placement, window, this.#environment.monotonicClock.now());
      if (message === null) return;
      this.#report(
        toPlayerError(new PlayerFault('internal_error', message), {
          at: new Date(this.#clock.now()).toISOString(),
          publicationId: null,
        }),
      );
    });
    const displayName = registration.display.name;
    const onRevoked = (): void => void this.#handleRevoked();
    const layer = this.#emergencyLayer;
    // Web pages (CMS-18): one gate for the emergency rule and one holder of the device's window,
    // shared by every zone's presenter.
    const webWindow = this.#platform.web.window;
    const webTurns = webWindow === null ? null : new WebWindowTurns(webWindow);
    const webGate = new WebGate({
      hideWindow:
        webTurns === null
          ? null
          : () => {
              webTurns.hideAll();
            },
      // The message is gone: a web item that was held back or removed starts a fresh turn. Every
      // zone's still or app ends its hold with it; a video plays on.
      onRelease: () => {
        if (this.#session?.emergency === emergency) playback.wake();
      },
    });
    const web: PresenterWeb = {
      platform: this.#platform.web,
      turns: webTurns,
      gate: webGate,
      timers: { sleep, now: () => this.#environment.monotonicClock.now() },
    };
    const kiosks = new KioskSessions();
    const kioskClock = { now: () => steady.now(), every };
    const kiosk: PresenterKiosk = {
      clock: kioskClock,
      sessions: kiosks,
      // The one thing a session may leave behind (section 8.8): a fixed sentence, which waits for
      // the next ordinary heartbeat so that nothing is sent at the time of a touch.
      onFault: atMostHourly(
        () => steady.now(),
        () => {
          this.#record(
            toPlayerError(new PlayerFault('internal_error', KIOSK_FAULT_TEXT), {
              at: new Date(this.#clock.now()).toISOString(),
              publicationId: null,
            }),
          );
        },
      ),
      panel: () => ({ width: screen.width, height: screen.height }),
    };
    const emergency = new EmergencyState({
      clock: this.#environment.monotonicClock,
      setTimer: (run, ms) => {
        const timer = setTimeout(run, Math.min(ms, 2_147_000_000));
        return () => {
          clearTimeout(timer);
        };
      },
      onChange: (shown) => {
        // A visitor's session ends the moment a message comes, whether or not it can be drawn
        // (docs/wayfinding-kiosk-design.md 8.7), and none begins until it is gone.
        if (shown !== null) kiosks.hold();
        else kiosks.release();
        // Videos play on under a message, without their sound (CMS-242).
        if (shown !== null) sound.hold('message');
        else sound.release('message');
        // A message stops every web item first (CMS-18, section 3.3): the device's web window
        // is told to hide, then every frame leaves the page, and none is prepared or shown
        // until the message is gone. Whether the message can be drawn changes nothing of that.
        if (shown !== null) webGate.block();
        // Taking down is always right; drawing only for the session that is current.
        if (shown === null) layer.hide();
        else if (this.#session?.emergency === emergency) layer.show(shown.message);
        if (shown === null) webGate.unblock();
        this.#updateObscured();
        // Report what is drawn now, after the minimum gap (section 6).
        this.#session?.heartbeat.notifyChange();
      },
    });
    /** The message covers the active manifest's content rectangle (section 1.2). */
    const placeEmergency = (): void => {
      void store
        .getActive()
        .then((active) => {
          if (this.#session?.emergency === emergency) layer.setFrame(active?.manifest ?? null);
        })
        .catch(() => undefined);
    };

    const playQueue = new MemoryPlayQueue({
      monotonic: this.#environment.monotonicClock,
      newId: () => crypto.randomUUID(),
    });
    const playSender = new PlaySender({
      store: playQueue,
      send: (batch, sendSignal, keepalive) => deviceApi.plays(batch, sendSignal, keepalive),
      clock,
      sleep,
      random: Math.random,
      signal,
      onRevoked,
      onDropped: (message) => {
        // Local only, as a refused heartbeat is: not a fault of the screen's content.
        console.warn(`player: ${message}`);
      },
    });
    const playRecorder = new PlayRecorder({
      monotonic: this.#environment.monotonicClock,
      wallTime: () => ({ ms: this.#clock.now(), clock: this.#clock.status.source }),
      setTimer: (run, ms) => {
        const timer = setTimeout(run, ms);
        return () => {
          clearTimeout(timer);
        };
      },
      onRecord: (record) => {
        playQueue.push(record);
        playSender.notify();
      },
    });

    const closures = new MapClosures({
      ask: (askSignal) => deviceApi.closures(askSignal),
      maps: async () =>
        // What is on its way first: it can become active while the store is being read.
        [onItsWay(this.#session?.staging), (await store.getActive())?.manifest]
          .flatMap((manifest): readonly ManifestItem[] => manifest?.assets ?? [])
          .filter(isWayfindingItem)
          .map(({ map }) => map.assetId),
      online: () => navigator.onLine,
      clock: kioskClock,
      sleep,
      random: Math.random,
      memory: storage.closuresFor(registration.registrationId),
      signal,
      onRevoked,
    });
    // One for the session: each map is read and worked out once, whichever zone shows it.
    const maps = new MapScreens(assets);
    const presenterOf = (zone: number): DomPresenter =>
      new DomPresenter(stage, zone, openUrl, clock.now, web, maps, kiosk, sound, closures);
    const playback: PlaybackSession = new PlaybackSession({
      loadActive: async () => (await store.getActive())?.manifest ?? null,
      presenter: presenterOf(0),
      createPresenter: presenterOf,
      clock,
      sleep,
      random: Math.random,
      signal,
      onEvent: (event) => {
        this.#onPlaybackEvent(event, displayName);
      },
      // Zones 1 and up only play and report failures; zone 0 speaks for the screen.
      onZoneEvent: (_zone, event) => {
        if (event.type === 'item_failed') this.#report(event.error);
      },
      plays: playRecorder,
      sound,
    });

    const sync = new SyncLoop(
      {
        registrationId: registration.registrationId,
        displayId: registration.display.id,
        apiOrigin: this.#api.origin,
        state: store,
        assets,
        api: deviceApi,
        digest: sha256Hex,
        probe: (asset, url) => probeAsset(asset, url),
        inUse: () => playback.inUse(),
        repaired: new Set(),
        manifestVersion: this.#platform.manifestVersion,
        clock: systemClock,
        sleep,
        random: Math.random,
        signal,
        report: (error) => {
          this.#report(error);
        },
        onProgress: (record) => {
          const session = this.#session;
          if (session === null) return;
          const before = session.staging;
          session.staging = record;
          // Report phase changes promptly; per-asset progress rides on the regular heartbeat.
          if (
            before?.phase !== record?.phase ||
            before?.manifest.publicationId !== record?.manifest.publicationId
          ) {
            session.heartbeat.notifyChange();
          }
          // Other content is on its way: it may bring a map.
          const next = onItsWay(record);
          if (next !== undefined && next.publicationId !== onItsWay(before)?.publicationId)
            closures.wake();
        },
      },
      {
        onRevoked,
        onActivated: (publicationId, repair) => {
          // The main zone and every band, also for a repair of the same publication (LYX-02).
          playback.wake(repair ? undefined : publicationId);
          heartbeat.notifyChange();
          placeEmergency();
        },
        onSettled: (result) => {
          if (result.kind !== 'up_to_date' && result.kind !== 'activated') return;
          void store
            .getActive()
            .then((active) => {
              const activeId = active?.manifest.publicationId ?? null;
              if (!this.#errors.resolveAfterSync(activeId, Date.now())) return;
              void store.putErrors(this.#errors.list()).catch(() => undefined);
              this.#session?.heartbeat.notifyChange();
            })
            .catch(() => undefined);
        },
      },
    );

    const heartbeat = new HeartbeatLoop({
      state: store,
      snapshot: () => this.#heartbeatSnapshot(),
      send: (body, signal) => deviceApi.heartbeat(body, signal),
      clock: systemClock,
      monotonic: this.#environment.monotonicClock,
      run,
      sleep,
      random: Math.random,
      signal,
      onRevoked,
      onSendFailure: () => {
        // No valid reply: the message stays until its countdown ends (section 4, rule 4).
        emergency.check();
      },
      onVersionRefused: (error) => {
        // Said here and in diagnostics, not in the reported error list: the server sees it already
        // (a 0.6.0 player reporting in version 1 is "player too old" in the portal), and an error
        // there would read as a delivery fault on every screen until the API has version 2.
        console.warn(`player: ${error.message}`);
      },
      onVersion: (version) => {
        // Below version 4 no reply could mute the screen, so it is silent.
        if (version < 4) sound.set(SILENT);
      },
      onResponse: (response, sent) => {
        if ('sound' in response) {
          sound.set(response.sound);
          // The image does not change while it runs, and the platform keeps its answer.
          if (!response.sound.muted)
            void this.#platform.web.features().then((features) => {
              sound.allow(features.sound === true);
            });
        }
        // Only a reply to version 2 or later speaks of messages. A version 1 reply (after a server
        // refused version 2) names none and clears none: the message is left to its countdown.
        if (sent.version >= 2 && 'emergency' in response) {
          // The overlay never costs the reply its server time or publication hint.
          try {
            emergency.applyReply(response.emergency, sent.atMs);
            // A message named again that could not be drawn the first time is tried again.
            const shown = emergency.shown;
            if (
              shown !== null &&
              layer.shownId !== shown.message.id &&
              this.#session?.emergency === emergency
            ) {
              layer.show(shown.message);
              this.#updateObscured();
            }
          } catch (err) {
            console.error('player: the emergency message could not be applied', err);
          }
        }
        const before = this.#clock.status;
        if (this.#clock.observe(response.serverTime)) {
          const after = this.#clock.status;
          if (!before.trusted && after.correctionMs !== null) {
            // OFF-06: the drift of the estimate the player ran on until now.
            console.info(
              `player: clock set from server time, ${(after.correctionMs / 1000).toFixed(1)} s from the estimate (${before.source})`,
            );
          }
          this.#saveClock();
        }
        void store
          .getActive()
          .then((active) => {
            sync.hintDesired(response.desiredPublicationId, active?.manifest.publicationId ?? null);
          })
          .catch(() => undefined);
      },
    });

    this.#session = {
      registration,
      abort,
      sync,
      heartbeat,
      closures,
      playback,
      stage,
      emergency,
      kiosks,
      sound,
      plays: { recorder: playRecorder, queue: playQueue, sender: playSender },
      release: () => deviceApi.releaseRegistration(RELEASE_TIMEOUT_MS),
      staging: null,
      rendering: null,
      nothingDue: false,
    };
    this.#screens.slate(displayName, WAITING_TEXT);
    this.#updateObscured();
    placeEmergency();
    playback.start();
    sync.start();
    heartbeat.start();
    closures.start();
    playSender.start();
  }

  #onPlaybackEvent(event: PlaybackEvent, displayName: string): void {
    const session = this.#session;
    if (session === null) return;
    try {
      this.#applyPlaybackEvent(session, event, displayName);
    } finally {
      // A slate went up or came down: what is over the other zones changed.
      this.#updateObscured();
    }
  }

  #applyPlaybackEvent(session: Session, event: PlaybackEvent, displayName: string): void {
    switch (event.type) {
      // shortcut: heartbeat v1 reports the main zone; a band can play while the screen reports idle. Heartbeat v2 with per-zone state if support needs it.
      case 'item_started': {
        const publicationChanged = session.rendering?.publicationId !== event.publicationId;
        session.rendering = { publicationId: event.publicationId, itemIndex: event.index };
        session.nothingDue = false;
        this.#machine.dispatch({ type: 'ITEM_STARTED' });
        this.#screens.hide();
        session.sound.release('fault');
        if (publicationChanged) {
          session.heartbeat.notifyChange();
          // The first item of the new version is now on screen and the presenter has
          // released the last item of the previous one, so what only the previous
          // version needed can be removed. (Collecting at 'version_adopted' would be
          // too early: the old item is still on screen then and would be kept for ever.)
          session.sync.requestGarbageCollection();
          // A fade keeps the previous version's last image on screen, and so in use, for
          // FADE_MS more; collect once more after the presenter has dropped it.
          setTimeout(() => {
            session.sync.requestGarbageCollection();
          }, FADE_MS);
        }
        break;
      }
      case 'item_ended':
        // Play records only (the session tells the recorder); the item stays on screen.
        break;
      case 'version_adopted':
        // Nothing to do yet: the old item stays visible until the new one can be shown.
        break;
      case 'item_failed':
        this.#report(event.error);
        break;
      case 'all_failed':
        session.rendering = null;
        session.nothingDue = false;
        this.#machine.dispatch({ type: 'PLAYBACK_FAILED' });
        this.#screens.slate(displayName, FAULT_TEXT);
        // Another zone may play on behind it.
        session.sound.hold('fault');
        session.heartbeat.notifyChange();
        break;
      case 'no_content':
        if (session.rendering !== null) {
          session.rendering = null;
          session.heartbeat.notifyChange();
        }
        session.nothingDue = event.reason === 'not_now';
        this.#machine.dispatch({ type: 'NO_CONTENT' });
        // Outside working hours or windows the stage stays black: this is planned, not waiting.
        if (event.reason === 'not_now') this.#screens.hide();
        else this.#screens.slate(displayName, WAITING_TEXT);
        session.sound.release('fault');
        break;
    }
  }

  /**
   * What is over the content now, for play records (section 2.3): a hidden page, then an
   * emergency message drawn, then a slate. The diagnostics panel does not count: a person at the
   * screen opens it, and it covers only a strip at the side.
   */
  #obscured(): PlayRecordObscured {
    if (document.visibilityState === 'hidden') return 'hidden';
    if (this.#emergencyLayer.shownId !== null) return 'emergency';
    if (!this.#screenRoot.hidden) return 'slate';
    return 'none';
  }

  #updateObscured(): void {
    const recorder = this.#session?.plays.recorder;
    if (recorder === undefined) return;
    let obscured: PlayRecordObscured;
    try {
      obscured = this.#obscured();
    } catch (err) {
      // Never let play records stop a screen update, a report or the message's countdown.
      console.error('player: could not tell what is over the content', err);
      return;
    }
    recorder.setObscured(obscured);
  }

  /**
   * The page is going (or reloading): the open play records close and one last batch goes with
   * `keepalive`, best effort (section 3.5). Never throws.
   */
  #sendLastPlays(): void {
    const plays = this.#session?.plays;
    if (plays === undefined) return;
    plays.recorder.closeForUnload();
    try {
      plays.sender.sendOnUnload();
    } catch (err) {
      console.error('player: the last play records could not be sent', err);
    }
  }

  async #heartbeatSnapshot(): Promise<HeartbeatSnapshot | null> {
    const session = this.#session;
    const store = this.#store;
    const playerState = heartbeatStateFor(this.#machine.phase);
    if (session === null || store === null || playerState === null) return null;
    const active = await store.getActive();
    // A message whose countdown has run out is taken down before it could be reported.
    session.emergency.check();
    return {
      displayId: session.registration.display.id,
      downloadedPublicationId: active?.manifest.publicationId ?? null,
      rendering: session.rendering,
      playerState,
      staging: session.staging,
      errors: this.#errors.list(),
      version: this.#platform.version,
      storagePersisted: this.#persisted,
      online: navigator.onLine,
      // What is drawn, not what was named: a message that could not be drawn is not reported.
      emergencyId: this.#emergencyLayer.shownId,
      sound: session.sound.state,
    };
  }

  /**
   * The server answered 401. From this moment the player makes no further API calls,
   * stops playback, and removes the credential and all cached content from this browser.
   * (A player that is offline never receives the 401 and keeps playing its cache: the
   * server cannot erase a device it cannot reach. See README, "Revocation".)
   */
  async #handleRevoked(): Promise<void> {
    const session = this.#session;
    if (session === null || this.#machine.phase === 'revoked') return;
    if (!this.#machine.dispatch({ type: 'REVOKED' })) return;
    this.#session = null;
    await revokeSession(session, {
      showRevoked: () => {
        session.emergency.dispose();
        session.playback.clear();
        session.stage.dispose();
        this.#revokedDisplayName = session.registration.display.name;
        this.#showRevoked(this.#revokedDisplayName);
      },
      markRevoked: async () => {
        try {
          await this.#store?.markRevoked(new Date().toISOString());
        } catch (err) {
          console.error('player: could not record revocation', sanitiseMessage(describeError(err)));
        }
      },
      purgeMedia: () => this.#purgeMedia(null),
    }).catch((err: unknown) => {
      console.error('player: could not show revocation', sanitiseMessage(describeError(err)));
    });
  }

  /**
   * The unregistered screen. Its button takes no touch on a touch image (K10), and on a device
   * that has not said what its image is.
   */
  #showRevoked(displayName: string | null): void {
    this.#screens.revoked(
      displayName,
      () => void this.reset(),
      () => this.#platform.device && this.#imageTouch !== false,
    );
    if (!this.#platform.device) return;
    void this.#platform.web.features().then(({ touch }) => {
      this.#imageTouch = touch;
    });
  }

  /**
   * Local reset. Removes the registration (with the device credential), all player
   * state and every media store of the platform (PlayerStorage.wipe), then reloads into
   * the unpaired state.
   */
  async reset(): Promise<void> {
    if (!this.#machine.dispatch({ type: 'RESET_REQUESTED' })) return;
    this.#diagnostics.close();
    this.#pairingAbort?.abort();
    const session = this.#session;
    this.#session = null;
    session?.abort.abort();
    session?.emergency.dispose();
    session?.playback.clear();
    session?.stage.dispose();
    this.#screens.starting('Removing registration and cached content…');
    // Ask the server to revoke the credential that is about to be deleted. If the server
    // cannot be reached the local reset still happens; the credential then stays valid on
    // the server until an operator revokes it, but no copy of it remains in this browser.
    if (session !== null) await session.release();

    const wipe = async (): Promise<void> => {
      await this.#storage?.wipe();
    };
    await Promise.race([wipe(), sleep(WIPE_TIMEOUT_MS)]);
    this.#storage = null;
    this.#store = null;
    this.#environment.reload();
  }

  // ─────────────────────────── diagnostics ───────────────────────────

  async #diagnosticsModel(): Promise<DiagnosticsModel> {
    const session = this.#session;
    const store = this.#store;
    const estimate = (await this.#storage?.estimate()) ?? null;
    const active = store === null ? null : await store.getActive().catch(() => null);
    const sections: { title: string; rows: (readonly [string, string])[] }[] = [];

    sections.push({
      title: 'Player',
      rows: [
        ['State', this.#machine.phase],
        ['Build', `${this.#platform.version}${IS_PRODUCTION_BUILD ? '' : ' (development server)'}`],
        ['API', API_ORIGIN],
        ['Network', navigator.onLine ? 'browser reports online' : 'browser reports offline'],
        ['Single-tab guard', this.#leadership],
        ['Offline shell', this.#platform.shellStatus()],
        ['Persistent storage', this.#platform.describePersistence(this.#persisted)],
        [
          'Storage use',
          estimate === null
            ? 'unknown'
            : `${bytes(estimate.usage)} of ${bytes(estimate.quota)} quota`,
        ],
      ],
    });

    if (this.#pairingCode !== null) {
      sections.push({
        title: 'Pairing',
        rows: [
          ['Session', this.#pairingCode.pairingId],
          [
            'Expires',
            `in about ${Math.round(pairingSecondsLeft(this.#pairingCode.localExpiresAtMs, Date.now()))} s (server time ${this.#pairingCode.expiresAt})`,
          ],
        ],
      });
    }

    if (session !== null) {
      const { registration } = session;
      const canvas = registration.display.canvas;
      sections.push({
        title: 'Registration',
        rows: [
          ['Display', `${registration.display.name} (${registration.display.id})`],
          ['Canvas at pairing', `${canvas.width}×${canvas.height}`],
          ['Organisation', registration.orgId],
          ['Registration', registration.registrationId],
          ['Paired', registration.pairedAt],
        ],
      });
      const sync = session.sync.status;
      const hb = session.heartbeat.status;
      const plays = session.plays.sender.status;
      const manifest = active?.manifest ?? null;
      const facts = manifest === null ? null : manifestV2Facts(manifest);
      const timeZone = facts?.timeZone ?? null;
      // One instant for "Local time there" and "Schedule picks".
      const correctedNow = this.#clock.now();
      const clock = this.#clock.status;
      const there = timeZone === null ? null : localWallClock(correctedNow, timeZone);
      const schedulePicks =
        manifest === null ? '— (no schedule)' : schedulePick(manifest, correctedNow);
      sections.push({
        title: 'Content',
        rows: [
          [
            'Downloaded',
            manifest === null
              ? 'none'
              : `${manifest.publicationId} (${manifest.assets.length} items)`,
          ],
          ['Activated', active?.activatedAt ?? '—'],
          [
            'Canvas',
            manifest === null ? '—' : `${manifest.canvas.width}×${manifest.canvas.height}`,
          ],
          [
            'Content rectangle',
            manifest === null || manifest.contentRect === null
              ? 'whole canvas'
              : `${manifest.contentRect.width}×${manifest.contentRect.height} at ${manifest.contentRect.x},${manifest.contentRect.y}`,
          ],
          ['Rotation', facts === null ? '—' : `${facts.rotation}°`],
          ['Time zone', timeZone ?? '— (no time rules)'],
          [
            'Local time there',
            timeZone === null
              ? '—'
              : (there?.stamp.replace('T', ' ') ?? 'zone unknown to this browser'),
          ],
          ['Clock', CLOCK_SOURCE_TEXT[clock.source]],
          [
            'Clock offset',
            clock.offsetMs === null
              ? 'not known yet'
              : `${(clock.offsetMs / 1000).toFixed(1)} s from server time${clock.trusted ? '' : ' (stored at the last run)'}`,
          ],
          ['Last known good time', new Date(clock.floorMs).toISOString()],
          [
            'Corrected at first server time',
            clock.correctionMs === null ? '—' : `by ${(clock.correctionMs / 1000).toFixed(1)} s`,
          ],
          ['Schedule picks', schedulePicks],
          [
            'On screen',
            session.rendering === null
              ? 'nothing'
              : `${session.rendering.publicationId} item ${session.rendering.itemIndex + 1}`,
          ],
          [
            'Update',
            session.staging === null
              ? 'none in progress'
              : `${session.staging.manifest.publicationId}: ${session.staging.phase} (${session.staging.assetsDone}/${session.staging.assetsTotal})`,
          ],
        ],
      });
      sections.push({
        title: 'Server contact',
        rows: [
          [
            'Last manifest check',
            sync.lastCycleAt === null ? 'not yet' : `${sync.lastCycleAt}: ${sync.lastResult}`,
          ],
          [
            'Next check in',
            sync.nextCycleInMs === null ? '—' : `about ${Math.round(sync.nextCycleInMs / 1000)} s`,
          ],
          [
            'Failures in a row',
            `network ${sync.counters.networkFailures}, update ${sync.counters.updateFailures}`,
          ],
          ['Last heartbeat accepted', hb.lastAcceptedAt ?? 'not yet'],
          [
            'Heartbeat version',
            {
              4: '4',
              3: '3 (the server refused version 4; videos play without sound; version 4 is tried again every hour)',
              2: '2 (the server refused version 3; videos play without sound; version 4 is tried again every hour)',
              1: '1 (the server refused version 2; videos play without sound and emergency messages are off; version 4 is tried again every hour)',
            }[session.heartbeat.version],
          ],
          ['Heartbeat sequence', hb.lastSeq === null ? '—' : String(hb.lastSeq)],
          ['Heartbeat problem', hb.lastFailure ?? 'none'],
          [
            'Play records',
            `${String(session.plays.queue.waiting)} waiting, ${String(session.plays.queue.lost)} lost (kept in memory only)`,
          ],
          ['Last play batch stored', plays.lastStoredAt ?? 'not yet'],
          [
            'Play records problem',
            plays.routeMissing
              ? 'the server has no play record route (HTTP 404); tried again every hour'
              : (plays.lastProblem ?? 'none'),
          ],
        ],
      });
      const shown = session.emergency.shown;
      sections.push({
        title: 'Emergency message',
        rows: [
          [
            'On screen',
            shown === null
              ? 'none'
              : `${shown.message.severity} ${shown.message.id}${this.#emergencyLayer.shownId === shown.message.id ? '' : ' (could not be drawn)'}`,
          ],
          [
            'Ends in',
            shown === null
              ? '—'
              : `about ${String(Math.ceil((shown.endsAtMs - this.#environment.monotonicClock.now()) / 1000))} s, unless a heartbeat reply says otherwise`,
          ],
        ],
      });
    } else if (this.#revokedDisplayName !== null) {
      sections.push({
        title: 'Registration',
        rows: [['Display', `${this.#revokedDisplayName} (unregistered)`]],
      });
    }

    return { sections, errors: this.#errors.list() };
  }
}
