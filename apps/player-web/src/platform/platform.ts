// What the player's wiring (src/app.ts) needs from the place it runs: a browser, where the state
// is in IndexedDB and the media in Cache Storage (browser-platform.ts), or the Linux device, where
// both are the supervisor's files (device-platform.ts; docs/linux-player-build-plan.md, step 9).
// The build picks one: src/platform/selected.ts is the browser's, and the device build
// (VITE_PLAYER_PLATFORM=device, build/shell-plugin.mjs) loads selected-device.ts in its place, so
// each bundle holds the code of its own platform only.
import type { ManifestVersion } from '@tinnox/contracts';
import type { ClosuresMemory } from '../core/closures.ts';
import type { PlayerPhase } from '../core/machine.ts';
import type { PlayerAssetStore, StateStore, StorageEstimate } from '../core/types.ts';
import type { PlatformWeb } from '../core/web.ts';

/** Why the open storage stopped being usable (IndexedDB only; see IdbStateStore). */
export type StorageLoss = 'blocking' | 'terminated';

/** The organisation and registration whose media a store holds. */
export interface MediaOwner {
  readonly orgId: string;
  readonly registrationId: string;
}

/** The player's durable storage, open. */
export interface PlayerStorage {
  readonly state: StateStore;
  /**
   * Whether the storage is safe from eviction, for the heartbeat's `storagePersisted`: the
   * browser's answer to a persistence request, or true for the device's files. Null when the
   * browser cannot say.
   */
  readonly persisted: boolean | null;
  /** The media store of one organisation and registration. */
  assetsFor(owner: MediaOwner): PlayerAssetStore;
  /** What was closed at the server's last answer, for the next start of the page; null in a browser. */
  closuresFor(registrationId: string): ClosuresMemory | null;
  /** Removes the media of every registration but `keep` (null: of every one). Throws on failure. */
  purgeMedia(keep: MediaOwner | null): Promise<void>;
  /** Bytes used and available for media; null when the platform cannot say. */
  estimate(): Promise<StorageEstimate | null>;
  /**
   * The local reset: removes every media store and every record, the registration with its
   * credential included. Never throws: a part that fails is logged, and the reload that follows
   * starts from whatever is left.
   */
  wipe(): Promise<void>;
}

/** What the player shows when its storage cannot be opened at start. */
export interface OpenFailure {
  readonly title: string;
  readonly detail: string;
  /** When to try again; null when trying again cannot help (the page must be reloaded). */
  readonly retryMs: number | null;
}

export interface PlayerPlatform {
  /** Reported in every heartbeat (at most 40 characters). */
  readonly version: string;
  /**
   * The newest manifest version this player takes from the server; a newer one is reported as
   * `manifest_unsupported_version` and the last content stays. The browser player reads every
   * version it knows, up to 8. The device reads what its supervisor may store
   * (DEVICE_STORED_MANIFEST_VERSION of @tinnox/player-state), up to 7: a new version waits for
   * the two releases a new stored format takes.
   */
  readonly manifestVersion: ManifestVersion;
  /** Web pages (CMS-18): the device's second browser, and whether frames may be shown here. */
  readonly web: PlatformWeb;
  /**
   * The Linux device, which nobody but its installer may take out of the player: the input rules
   * hold for the whole page from its first script (ui/input-rules.ts), and "Reset this player"
   * takes no touch on a touch image (docs/wayfinding-kiosk-design.md 8.3, K10).
   */
  readonly device: boolean;
  /**
   * Starts what runs beside the player for the life of the page once it holds the player lock:
   * the shell's service worker in the browser, the alive report to the supervisor on the device.
   * `phase` is null while the page is stuck (on a fatal screen, or after start-up failed): then
   * the page is not well, and the device reports nothing, so its watchdog restarts it.
   * `nothingDue` is true while the page has content and nothing of it is due now (working hours,
   * a schedule, windows): the device's alive report gives that reason for `idle`.
   */
  start(context: PageContext): void;
  /** The diagnostics panel's line about loading the page with no network. */
  shellStatus(): string;
  /** The diagnostics panel's line about eviction. */
  describePersistence(persisted: boolean | null): string;
  /**
   * Opens the durable storage. Rejects when it cannot; `openFailure` says what to show, for this
   * error (`stage` 'open') and for one of the first read the player makes on the storage it
   * returns (`stage` 'read').
   */
  openStorage(hooks: { readonly onLost: (reason: StorageLoss) => void }): Promise<PlayerStorage>;
  openFailure(error: unknown, stage: OpenStage): OpenFailure;
}

/** What the platform may ask the running player (PlayerPlatform.start). */
export interface PageContext {
  readonly phase: () => PlayerPhase | null;
  readonly nothingDue: () => boolean;
}

/** Which part of opening the storage failed: the open itself, or the first read after it. */
export type OpenStage = 'open' | 'read';
