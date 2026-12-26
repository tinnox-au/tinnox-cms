import type { AssetStore } from '@tinnox/player-state';
import {
  manifestItemDownloads,
  type Manifest,
  type MediaUrlsResponse,
  type PlayerFile,
} from '@tinnox/contracts';

// The stored records and the StateStore and AssetStore interfaces live in @tinnox/player-state,
// which the device supervisor shares. They are re-exported so the player's imports stay as they were.
export {
  ActiveVersionSchema,
  CLOCK_MAX_MS,
  CLOCK_MIN_MS,
  ClockRecordSchema,
  PairingRecordSchema,
  RegistrationRecordSchema,
  StagingRecordSchema,
  StoredErrorsSchema,
  type ActiveVersion,
  type AssetStore,
  type ClockRecord,
  type PairingRecord,
  type RegistrationRecord,
  type StagingRecord,
  type StateStore,
  type StorageEstimate,
} from '@tinnox/player-state';

/**
 * One stored asset as a <video> or <img> element of the page loads it: a URL that works until
 * `release`, and the byte count the store holds for it.
 */
export interface AssetUrl {
  readonly url: string;
  readonly bytes: number;
  /** Gives the URL up. Call it once the element has let go of it. */
  release(): void;
}

/**
 * A download on its way into a store that takes it as it arrives (PlayerAssetStore.receive).
 * The store keeps the asset only when every byte was written and their SHA-256 is the asset's.
 */
export interface AssetIntake {
  /** Takes the next bytes of the asset, in order. */
  write(chunk: Uint8Array<ArrayBuffer>): Promise<void>;
  /** Forgets every byte written so far: the transfer starts again from the first one. */
  restart(): void;
  /**
   * Every byte was written. Resolves once the store keeps the asset; rejects with
   * `integrity_mismatch` when the bytes do not have the asset's SHA-256, and nothing is kept.
   */
  finish(): Promise<void>;
  /** Gives the download up: nothing of it is kept. Never rejects. */
  abandon(): Promise<void>;
}

/**
 * The media store as the player plays from it. In the browser an asset's URL is a blob URL of
 * the cached bytes. On the device it is an address of the supervisor, which the element streams
 * from: a blob there made Chromium write every video to the card again at each play (CMS-62).
 */
export interface PlayerAssetStore extends AssetStore {
  /** Null when the hash is not stored. */
  openUrl(sha256: string): Promise<AssetUrl | null>;
  /**
   * The stored bytes of a small file, read whole into the page's memory and never as a blob; null
   * when the hash is not stored. Rejects with `storage_error`, before a byte is read, when the
   * store holds more than `maxBytes` under the hash or cannot say how much. For a map's document
   * (at most 8 MiB), which is parsed whole: on the device a blob read from a response of 16 MiB
   * failed with Chromium's profile in RAM (infra/player-image/README.md 17.5). Media is never
   * read so (openUrl).
   */
  getBytes(sha256: string, maxBytes: number): Promise<Uint8Array<ArrayBuffer> | null>;
  /**
   * Opens the store for a download of `asset` as it arrives, or answers null when the store only
   * takes an asset whole (`put`). The device's store takes it in parts and checks the SHA-256
   * itself, so the page never holds the file: a blob of a large one is more memory than the
   * page has, and a second copy on the card (CMS-62). The browser's Cache Storage takes a whole
   * blob and answers null. `signal` cancels a write in progress.
   */
  receive(
    asset: { readonly sha256: string; readonly mediaType: string; readonly bytes: number },
    signal: AbortSignal,
  ): AssetIntake | null;
}

export type ManifestFetchResult =
  | { readonly kind: 'not_modified' }
  /** Nothing is published to this display. */
  | { readonly kind: 'none' }
  /** Raw, unvalidated manifest from the response body. */
  | { readonly kind: 'manifest'; readonly raw: unknown };

export interface MediaResponse {
  readonly status: number;
  /** First byte position from `Content-Range`, or null when absent or unreadable. */
  readonly rangeStart: number | null;
  /** Capped `Retry-After` when `status` is 429; otherwise null. */
  readonly retryAfterMs: number | null;
  /** Body chunks; iteration rejects when the transfer breaks or stalls. */
  readonly chunks: AsyncIterable<Uint8Array<ArrayBuffer>>;
  /** Releases the connection without reading the rest. */
  cancel(): void;
}

/**
 * Player API calls for one registered device. `fetchManifest` and `requestMediaUrls`
 * throw RevokedError on 401. `fetchMedia` uses only the signed URL and returns the
 * status instead: a rejected URL may merely have expired, and asking for new URLs
 * is what tells expiry and revocation apart.
 *
 * `signal` cancels the call, including a body read that has already started.
 */
export interface DeviceApi {
  fetchManifest(
    ifNoneMatchPublicationId: string | null,
    signal?: AbortSignal,
  ): Promise<ManifestFetchResult>;
  requestMediaUrls(
    publicationId: string,
    assetIds: readonly string[],
    signal?: AbortSignal,
  ): Promise<MediaUrlsResponse>;
  fetchMedia(url: string, rangeStart: number | null, signal: AbortSignal): Promise<MediaResponse>;
}

export interface Clock {
  now(): number;
}

export type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>;

/**
 * The files of a manifest with duplicates (same bytes used twice in the playlist) removed: every
 * media item's own, a web item's fallback image and a wayfinding item's map
 * (`manifestItemDownloads`), each downloaded, verified and kept as any other asset. Apps, and web
 * items without a fallback, have nothing to download, so a publication of those alone stages
 * with none.
 */
export function uniqueAssets(manifest: Manifest): PlayerFile[] {
  const bySha = new Map<string, PlayerFile>();
  for (const item of manifest.assets) {
    for (const file of manifestItemDownloads(item)) {
      if (!bySha.has(file.sha256)) bySha.set(file.sha256, file);
    }
  }
  return [...bySha.values()];
}

export function manifestHashes(manifest: Manifest): Set<string> {
  return new Set(manifest.assets.flatMap(manifestItemDownloads).map((file) => file.sha256));
}
