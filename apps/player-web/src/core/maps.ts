// Maps on the screen (CMS-117, step 3.3; docs/wayfinding-plan.md section 6.5). A wayfinding
// item's map is a file of its publication: downloaded by the media routes, checked for size and
// SHA-256 and kept with the other files (staging.ts). This module reads it back and works out
// what the screen shows, once per map.
import { WAYFINDING_V2_LIMITS, type ManifestWayfindingItem, type MapFile } from '@tinnox/contracts';
import { prepareWayfindingKioskV2, type WayfindingKioskResult } from '@tinnox/domain';
import { PlayerFault } from './errors.ts';
import type { PlayerAssetStore } from './types.ts';

/** The store a map is read from: whole, into memory, never as a blob. */
export type MapStore = Pick<PlayerAssetStore, 'getBytes'>;

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * A stored map's document, parsed: only bytes the store holds under the map's SHA-256, of the
 * manifest's size, within the format's limit and with that SHA-256 again (a card or a cache can
 * change under a file), are parsed. Throws `storage_error` when the file is missing or not those
 * bytes, `decode_failed` when it is not JSON. No message names an address.
 */
export async function readStoredMap(
  assets: MapStore,
  file: Pick<MapFile, 'assetId' | 'bytes' | 'sha256'>,
): Promise<unknown> {
  const { assetId } = file;
  // The read's own limit: a larger file under the hash is refused before it is read in.
  const limit = Math.min(file.bytes, WAYFINDING_V2_LIMITS.maxDocumentBytes);
  const bytes = await assets.getBytes(file.sha256, limit).catch((cause: unknown) => {
    // A store that is away for a moment says nothing about the bytes: the caller must see that.
    const storeAway = cause instanceof PlayerFault && cause.storeAway;
    const message = storeAway
      ? 'the store is away: the map was not read'
      : 'the stored map has another size';
    throw new PlayerFault('storage_error', message, { assetId, cause, storeAway });
  });
  if (bytes === null) {
    throw new PlayerFault('storage_error', 'the map is missing from the local cache', { assetId });
  }
  if (bytes.byteLength !== file.bytes || bytes.byteLength > WAYFINDING_V2_LIMITS.maxDocumentBytes) {
    throw new PlayerFault('storage_error', 'the stored map has another size', { assetId });
  }
  if ((await sha256Hex(bytes)) !== file.sha256) {
    throw new PlayerFault('storage_error', 'the stored map has another SHA-256', { assetId });
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown;
  } catch (cause) {
    throw new PlayerFault('decode_failed', 'the map is not a JSON document', { assetId, cause });
  }
}

/** What a screen shows when its map cannot be read: the renderer's plain state. */
const UNREADABLE = { ok: false, reason: 'failed' } as const;

/** Prepared maps kept at once, of each kind; a manifest with more prepares them again in turn. */
const KEPT = 8;
/** Of a map that takes no touches, which nobody can leave idle. */
const NO_TOUCH_IDLE_SECONDS = 60;

/**
 * Each wayfinding item's map made ready, once per map and item settings, not per turn, page or
 * resize: `prepareWayfindingKioskV2` runs on the page's main thread (12 to 30 ms for the invented
 * shopping centre on a Mac). A map without touch is made ready in the same way and shows
 * `kiosk.screen`: the ways round what is closed are worked out from it (CMS-168). One for a
 * session, shared by its zones. Never rejects: a map that cannot be read or shown is the
 * renderer's plain state.
 */
export class MapScreens {
  readonly #assets: MapStore;
  /** Apart, so that many maps without touch in other zones never let go of one in use. */
  readonly #plain = new Map<string, Promise<WayfindingKioskResult>>();
  readonly #touch = new Map<string, Promise<WayfindingKioskResult>>();

  constructor(assets: MapStore) {
    this.#assets = assets;
  }

  kioskFor(item: ManifestWayfindingItem): Promise<WayfindingKioskResult> {
    const { hereRef, facingDegrees, categories, code } = item;
    const idleSeconds = item.touch?.idleSeconds ?? NO_TOUCH_IDLE_SECONDS;
    const settings = { hereRef, facingDegrees, categories, code, idleSeconds };
    const key = JSON.stringify([item.map.sha256, settings]);
    const kept = item.touch ? this.#touch : this.#plain;
    const known = kept.get(key);
    if (known !== undefined) {
      // Most recently used last, so the oldest is the one let go.
      kept.delete(key);
      kept.set(key, known);
      return known;
    }
    const made = readStoredMap(this.#assets, item.map).then(
      (document) => prepareWayfindingKioskV2(document, settings),
      () => {
        // Not kept: the file may be readable at the next turn.
        kept.delete(key);
        return UNREADABLE;
      },
    );
    kept.set(key, made);
    for (const old of kept.keys()) {
      if (kept.size <= KEPT) break;
      kept.delete(old);
    }
    return made;
  }
}
