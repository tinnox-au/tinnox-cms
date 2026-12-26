import {
  isMapFile,
  MANIFEST_SCHEMA_VERSION_V7,
  type ManifestVersion,
  parseManifest,
  type ManifestFile,
  type Manifest,
  type PlayerError,
  type PlayerFile,
} from '@tinnox/contracts';
import { isVersion8Uuid } from '@tinnox/domain';
import { downloadAsset, downloadAssetTo, type DownloadDeps } from './download.ts';
import { readStoredMap } from './maps.ts';

/**
 * The newest manifest version the player's code reads: 7, with maps and directories (CMS-117,
 * CMS-142). What a running player takes from the server is its platform's `manifestVersion`,
 * which on the device is what its supervisor may store (PlayerPlatform): 7 since release 0.11.0,
 * and still 6 in 0.10.0, which first read stored-state level 3. Version 8 (dates on events, CMS-199)
 * is refused as unsupported until it is complete, although time-rules.ts knows its dates: the
 * first player that reads it freezes it (docs/portal-v2/schedule-event-dates.md section 4).
 */
export const PLAYER_MANIFEST_VERSION: ManifestVersion = MANIFEST_SCHEMA_VERSION_V7;
import { retryAfterMsOf } from './retry-after.ts';
import {
  AbortedError,
  PlayerFault,
  RevokedError,
  throwIfAborted,
  toPlayerError,
} from './errors.ts';
import {
  manifestHashes,
  uniqueAssets,
  type ActiveVersion,
  type PlayerAssetStore,
  type Clock,
  type DeviceApi,
  type Sleep,
  type StagingRecord,
  type StateStore,
} from './types.ts';

/** New URLs are requested when the current ones have less than this left. */
const URL_EXPIRY_MARGIN_MS = 20_000;

export interface StagingDeps {
  /** The registration this update is for; activation is refused if it changed meanwhile. */
  readonly registrationId: string;
  /** Origin of the player API. Signed media URLs on any other origin are refused. */
  readonly apiOrigin: string;
  readonly state: StateStore;
  readonly assets: PlayerAssetStore;
  readonly api: DeviceApi;
  /** Lower-case hex SHA-256 of the blob. */
  digest(blob: Blob): Promise<string>;
  /**
   * Resolves when the stored bytes, loaded from `url` as the renderer will load them, actually
   * decode as the stated media type; rejects otherwise.
   */
  probe(asset: ManifestFile, url: string): Promise<void>;
  /** Hashes the renderer has on screen right now; never garbage-collected. */
  inUse(): ReadonlySet<string>;
  readonly clock: Clock;
  readonly sleep: Sleep;
  readonly random: () => number;
  readonly signal: AbortSignal;
  /**
   * Files removed during a hold because they did not open or decode, though they were stored before
   * that try. Emptied when a publication becomes active.
   */
  readonly repaired: Set<string>;
  onProgress?(record: StagingRecord | null): void;
  /** The newest manifest version taken from the server; PLAYER_MANIFEST_VERSION when not given. */
  readonly manifestVersion?: ManifestVersion;
}

export type StageOutcome =
  | { readonly kind: 'activated'; readonly publicationId: string }
  /** `retryAfterMs`: the server's `Retry-After` on the last download attempt, if it sent one. */
  | { readonly kind: 'failed'; readonly error: PlayerError; readonly retryAfterMs: number | null }
  /** The server published something newer while this one was downloading. */
  | { readonly kind: 'superseded'; readonly next: Manifest };

function iso(clock: Clock): string {
  return new Date(clock.now()).toISOString();
}

/** Signed URLs for the assets of one publication, renewed when they expire. */
class UrlBook {
  readonly #deps: StagingDeps;
  readonly #publicationId: string;
  readonly #assetIds: readonly string[];
  #urls = new Map<string, { url: string; expiresAtMs: number }>();

  constructor(deps: StagingDeps, publicationId: string, assetIds: readonly string[]) {
    this.#deps = deps;
    this.#publicationId = publicationId;
    this.#assetIds = assetIds;
  }

  async get(assetId: string, refresh: boolean): Promise<string> {
    const known = this.#urls.get(assetId);
    const fresh =
      known !== undefined && known.expiresAtMs - this.#deps.clock.now() > URL_EXPIRY_MARGIN_MS;
    if (known !== undefined && fresh && !refresh) return known.url;

    const response = await this.#deps.api.requestMediaUrls(
      this.#publicationId,
      this.#assetIds,
      this.#deps.signal,
    );
    if (response.publicationId !== this.#publicationId) {
      throw new PlayerFault('download_failed', 'media URLs were issued for another publication');
    }
    const next = new Map<string, { url: string; expiresAtMs: number }>();
    for (const entry of response.urls) {
      let origin: string;
      try {
        origin = new URL(entry.url).origin;
      } catch {
        throw new PlayerFault('download_failed', 'server issued a malformed media URL');
      }
      if (origin !== this.#deps.apiOrigin) {
        // The device credential is attached to media requests; never send it elsewhere.
        throw new PlayerFault(
          'download_failed',
          'server issued a media URL on an unexpected origin',
        );
      }
      next.set(entry.assetId, { url: entry.url, expiresAtMs: Date.parse(entry.expiresAt) });
    }
    this.#urls = next;
    const issued = next.get(assetId);
    if (issued === undefined) {
      throw new PlayerFault('download_failed', 'server issued no URL for a required asset', {
        assetId,
      });
    }
    return issued.url;
  }
}

/**
 * Removes cached assets that nothing needs. An asset is kept when it belongs to
 * the active version, to the staging version, or is on screen right now.
 * If the state cannot be read, nothing is deleted.
 *
 * While a holding manifest is active ("Screen paused") nothing is removed, so that the screen's
 * own content is back without a download when the hold ends. Only an update that could not be
 * stored, `noRoomFor`, removes files then: all but its own, which its next try uses. Without that
 * the screen would stay paused. Another holding manifest needs no room, so it removes nothing.
 */
export async function collectGarbage(
  deps: Pick<StagingDeps, 'state' | 'assets' | 'inUse'>,
  noRoomFor?: Manifest,
): Promise<{ removed: string[]; kept: number }> {
  const [active, staging, cached] = await Promise.all([
    deps.state.getActive(),
    deps.state.getStaging(),
    deps.assets.list(),
  ]);
  const keep = new Set<string>(deps.inUse());
  let update = staging?.manifest;
  if (isHolding(active)) {
    if (noRoomFor === undefined || isVersion8Uuid(noRoomFor.publicationId)) {
      return { removed: [], kept: cached.length };
    }
    // Not the staging record's: a full disk may still have an earlier update there.
    update = noRoomFor;
  }
  if (active !== null) for (const hash of manifestHashes(active.manifest)) keep.add(hash);
  if (update !== undefined) for (const hash of manifestHashes(update)) keep.add(hash);
  const removed: string[] = [];
  for (const hash of cached) {
    if (keep.has(hash)) continue;
    await deps.assets.delete(hash);
    removed.push(hash);
  }
  return { removed, kept: cached.length - removed.length };
}

/** "Screen paused" is active: the id of a holding manifest is version 8, a publication's never. */
function isHolding(active: ActiveVersion | null): boolean {
  return active !== null && isVersion8Uuid(active.manifest.publicationId);
}

/**
 * `file` was stored before this try and `err` says that it does not open or decode. During a hold
 * it is removed, so that the next try downloads it: it may have been damaged on the disk since it
 * was checked, and `has` sees its length only. Once for each file until a publication becomes
 * active, or one that this player cannot play would be downloaded at every try. A store that is
 * away for a moment looks the same to a video that loads from it, so nothing goes unless the store
 * answers here.
 */
async function removeDamaged(file: PlayerFile, err: unknown, deps: StagingDeps): Promise<void> {
  const { sha256, bytes } = file;
  // The Linux store's own fault (away, or too slow) says nothing about the bytes. In the browser a
  // failed read of Cache Storage arrives as a raw error, like a file that cannot be read any more:
  // one such failure removes a good file, which is downloaded once more.
  if (err instanceof PlayerFault && err.code === 'storage_error') return;
  if (deps.repaired.has(sha256)) return;
  try {
    if (!isHolding(await deps.state.getActive())) return;
    if (!(await deps.assets.has(sha256, bytes))) return;
    // Directly before the delete: the file may have come on screen during the calls above.
    if (deps.signal.aborted || deps.inUse().has(sha256)) return;
    await deps.assets.delete(sha256);
    deps.repaired.add(sha256);
  } catch {
    // The store is away or refuses. The next try finds the file as this one did.
  }
}

/**
 * Two-phase update (prototype-m0.md D14).
 *
 * 1. Staging: every asset of `manifest` is downloaded (unless already cached),
 *    checked for exact length and SHA-256, stored, and probed for decodability. The browser's
 *    store takes a whole, checked blob; the device's takes the bytes as they arrive and makes
 *    the same two checks itself before it keeps them.
 * 2. Activation: one atomic state-store transaction makes the publication active.
 *
 * Until step 2 succeeds the active version is not touched, so any failure, at any
 * point, leaves the previous publication playing. RevokedError and AbortedError
 * are thrown to the caller; every other failure is returned as `failed`.
 */
export async function stagePublication(
  manifest: Manifest,
  deps: StagingDeps,
): Promise<StageOutcome> {
  const { state, assets } = deps;
  const publicationId = manifest.publicationId;
  const unique = uniqueAssets(manifest);
  let record: StagingRecord = {
    manifest,
    phase: 'downloading',
    assetsDone: 0,
    assetsTotal: unique.length,
    startedAt: iso(deps.clock),
  };
  let currentAssetId: string | null = null;

  const save = async (patch: Partial<StagingRecord>): Promise<void> => {
    record = { ...record, ...patch };
    await state.putStaging(record);
    deps.onProgress?.(record);
  };

  try {
    throwIfAborted(deps.signal);
    await save({});

    const missing: PlayerFile[] = [];
    let done = 0;
    for (const asset of unique) {
      if (await assets.has(asset.sha256, asset.bytes)) done += 1;
      else missing.push(asset);
    }
    if (done > 0) await save({ assetsDone: done });

    if (missing.length > 0) {
      const needed = missing.reduce((sum, asset) => sum + asset.bytes, 0);
      const estimate = await assets.estimate();
      if (estimate !== null && needed > estimate.quota - estimate.usage) {
        throw new PlayerFault(
          'quota_exceeded',
          `update needs ${needed} bytes but the browser reports ${Math.max(0, estimate.quota - estimate.usage)} bytes free`,
        );
      }

      const urls = new UrlBook(deps, publicationId, [
        ...new Set(missing.map((asset) => asset.assetId)),
      ]);
      for (const asset of missing) {
        throwIfAborted(deps.signal);
        currentAssetId = asset.assetId;
        const download: DownloadDeps = {
          getUrl: (assetId, refresh) => urls.get(assetId, refresh),
          fetchMedia: (url, rangeStart, signal) => deps.api.fetchMedia(url, rangeStart, signal),
          sleep: deps.sleep,
          random: deps.random,
          signal: deps.signal,
        };
        const intake = assets.receive(asset, deps.signal);
        if (intake !== null) {
          // The device: the store takes the bytes as they arrive and checks length and SHA-256
          // itself, so no blob of the file is ever made (PlayerAssetStore.receive).
          try {
            await downloadAssetTo(asset, download, intake);
            await intake.finish();
          } catch (err) {
            await intake.abandon();
            throw err;
          }
          done += 1;
          await save({ assetsDone: done });
          continue;
        }
        const blob = await downloadAsset(asset, download);
        if (blob.size !== asset.bytes) {
          throw new PlayerFault('size_mismatch', `expected ${asset.bytes} bytes, got ${blob.size}`);
        }
        const digest = await deps.digest(blob);
        if (digest !== asset.sha256) {
          throw new PlayerFault(
            'integrity_mismatch',
            'SHA-256 of the download does not match the manifest',
          );
        }
        await assets.put(asset.sha256, asset.mediaType, blob);
        done += 1;
        await save({ assetsDone: done });
      }
    }

    await save({ phase: 'verifying' });
    for (const asset of unique) {
      throwIfAborted(deps.signal);
      currentAssetId = asset.assetId;
      try {
        // From the store, as the renderer will load it (on the device: streamed, with no blob).
        const stored = await assets.openUrl(asset.sha256);
        try {
          if (stored === null || stored.bytes !== asset.bytes) {
            // Evicted or damaged between download and verification: drop it so a retry downloads again.
            await assets.delete(asset.sha256).catch(() => undefined);
            throw new PlayerFault('storage_error', 'a verified asset is missing from the cache');
          }
          if (isMapFile(asset)) await checkStoredMap(deps, asset);
          else await deps.probe(asset, stored.url);
        } finally {
          stored?.release();
        }
      } catch (err) {
        if (!missing.includes(asset)) await removeDamaged(asset, err, deps);
        throw err;
      }
    }
    currentAssetId = null;
    await save({ phase: 'ready' });

    // The publication may have been replaced while it was downloading. Ask once more;
    // if the question cannot be answered (offline), the verified version is still activated.
    const newer = await newerManifest(deps, manifest);
    if (newer !== null) {
      await state.clearStaging();
      deps.onProgress?.(null);
      return { kind: 'superseded', next: newer };
    }

    throwIfAborted(deps.signal);
    const activated = await state.activate(deps.registrationId, manifest, iso(deps.clock));
    if (!activated) {
      throw new PlayerFault(
        'storage_error',
        'registration changed during the update; not activated',
      );
    }
    // Every file of a publication has just decoded, so this cannot start downloads again and again.
    if (!isVersion8Uuid(publicationId)) deps.repaired.clear();
    deps.onProgress?.(null);
  } catch (err) {
    if (err instanceof RevokedError || err instanceof AbortedError) throw err;
    if (deps.signal.aborted) throw new AbortedError();
    if (err instanceof PlayerFault && err.status === 404) {
      // The server no longer serves this publication's media. The usual reason is that
      // something newer was published meanwhile: move on to it at once, without backoff.
      const newer = await newerManifest(deps, manifest);
      if (newer !== null) {
        await state.clearStaging().catch(() => undefined);
        deps.onProgress?.(null);
        return { kind: 'superseded', next: newer };
      }
    }
    const error = toPlayerError(err, {
      at: iso(deps.clock),
      publicationId,
      assetId: currentAssetId,
      fallbackCode: 'internal_error',
    });
    try {
      if (error.code === 'quota_exceeded') {
        // Give the space back: forget this update and remove what only it needed. During a hold
        // the old files go instead, even when a full disk refuses to forget the update.
        try {
          await state.clearStaging();
          deps.onProgress?.(null);
        } finally {
          await collectGarbage(deps, manifest);
        }
      } else {
        // Keep the record: assets already verified are reused by the next attempt.
        record = { ...record, phase: 'failed' };
        try {
          await state.putStaging(record);
          deps.onProgress?.(record);
        } finally {
          // A full disk can also be reported as a general error. During a hold the old files go
          // then too; at any other time they are the active version's, or go when it is replaced.
          const storeAway = err instanceof PlayerFault && err.storeAway;
          if (error.code === 'storage_error' && !storeAway) {
            if (isHolding(await state.getActive())) await collectGarbage(deps, manifest);
          }
        }
      }
    } catch {
      // Storage is failing too. The active version is untouched, which is what matters.
      deps.onProgress?.({ ...record, phase: 'failed' });
    }
    return { kind: 'failed', error, retryAfterMs: retryAfterMsOf(err) };
  }

  // Activation is committed. Cleaning up is best effort and can never undo it.
  try {
    await collectGarbage(deps);
  } catch {
    // Unreferenced assets stay until the next successful collection.
  }
  return { kind: 'activated', publicationId };
}

/**
 * A map's probe: the stored document is read back, checked again for size and SHA-256 and
 * parsed. One that is not JSON is refused as `decode_failed`, as a picture that does not decode
 * is, and removed so it is never taken for a good file. A store that is away for a moment has not
 * read it, so then it stays. Whether it is a map the screen can show is the drawing's question:
 * that one draws the renderer's plain state for its time.
 */
async function checkStoredMap(deps: StagingDeps, file: PlayerFile): Promise<void> {
  try {
    await readStoredMap(deps.assets, file);
  } catch (err) {
    if (!(err instanceof PlayerFault && err.storeAway)) {
      await deps.assets.delete(file.sha256).catch(() => undefined);
    }
    throw err;
  }
}

async function newerManifest(deps: StagingDeps, staged: Manifest): Promise<Manifest | null> {
  try {
    const result = await deps.api.fetchManifest(staged.publicationId, deps.signal);
    if (result.kind !== 'manifest') return null;
    const parsed = parseManifest(result.raw, deps.manifestVersion ?? PLAYER_MANIFEST_VERSION);
    if (!parsed.ok) return null;
    if (parsed.manifest.publicationId === staged.publicationId) return null;
    if (parsed.manifest.displayId !== staged.displayId) return null;
    return parsed.manifest;
  } catch (err) {
    if (err instanceof RevokedError || err instanceof AbortedError) throw err;
    return null;
  }
}
