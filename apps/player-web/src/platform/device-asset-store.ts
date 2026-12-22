// The device player's media: the supervisor's files, through the asset interface of the loopback
// origin (docs/linux-player-build-plan.md, sections 2.3 and 2.4; step 9). Each call is a route of
// ASSET_ROUTES, the table the supervisor builds its routes from, and every JSON answer is checked
// against the route's own schema.
//
// One DeviceAssetStore is the store of one organisation and registration (assetStoreName), as one
// CacheAssetStore is one media cache: a hash is only ever looked up in the store of the
// registration that asked. DeviceMediaStores lists and removes whole stores, for the purge at
// start, at pairing and at reset.
//
// A download goes to the supervisor in parts as it arrives (receive, DevicePartsIntake): the page
// never holds a file whole. As one blob a download took four to five times its size in memory,
// could not be hashed at all near the largest size a manifest allows, and was written to the card
// twice once Chromium paged it out (board cards CMS-62 and CMS-59; infra/player-image/README.md
// 17.5).
import { PlayerFault } from '../core/errors.ts';
import type { AssetIntake, AssetUrl, PlayerAssetStore, StorageEstimate } from '../core/types.ts';
import {
  ASSET_BYTES_PARAM,
  ASSET_OFFSET_PARAM,
  ASSET_PART_MAX_BYTES,
  ASSET_ROUTES,
  assetRoutePath,
  AssetRouteErrorSchema,
  assetStoreName,
  mediaElementPath,
  SHA256_PATTERN,
  type AssetResponse,
  type AssetRouteName,
} from '@tinnox/player-state/asset-routes';
import { LOCAL_PART_TIMEOUT_MS, LocalFault, type LocalTransport } from './local-transport.ts';

/**
 * The bytes of one part of a download: half of what the supervisor takes in one request. A part
 * is all of a file the page holds at once, and a plain body of this size reaches the supervisor
 * however little space the card has left (check-large-media.sh).
 */
export const DEVICE_PART_BYTES = ASSET_PART_MAX_BYTES / 2;

function codeOf(json: unknown): string {
  const parsed = AssetRouteErrorSchema.safeParse(json);
  return parsed.success ? parsed.data.error : 'unknown';
}

/** Calls one JSON route of the asset interface and checks its answer. */
async function callJson<K extends AssetRouteName>(
  transport: LocalTransport,
  name: K,
  params: { readonly store?: string; readonly sha256?: string },
): Promise<AssetResponse<K>> {
  const route = ASSET_ROUTES[name];
  const what = `media ${name}`;
  const answer = await transport.json(what, route.method, assetRoutePath(name, params), null);
  if (answer.status !== 200 || route.response === null) {
    throw new LocalFault('status', `${what}: HTTP ${answer.status} ${codeOf(answer.json)}`, {
      status: answer.status,
    });
  }
  const parsed = route.response.safeParse(answer.json);
  if (!parsed.success) throw new LocalFault('shape', `${what}: unexpected answer`);
  // The answer matched this route's own schema, which is what AssetResponse<K> is.
  return parsed.data as AssetResponse<K>;
}

/** The hash rule of AssetStore, before any request: the browser's store throws the same fault. */
function checkHash(sha256: string): void {
  if (!SHA256_PATTERN.test(sha256)) throw new PlayerFault('internal_error', 'invalid asset hash');
}

/**
 * One download on its way to the supervisor: the bytes are gathered into parts of `partBytes`
 * and each part is one `appendPart` request, sent before the next bytes are taken. The
 * supervisor hashes what it appends and keeps the file only if the count and the SHA-256 match.
 */
class DevicePartsIntake implements AssetIntake {
  readonly #transport: LocalTransport;
  readonly #path: string;
  readonly #abandonPath: string;
  readonly #mediaType: string;
  readonly #bytes: number;
  readonly #partBytes: number;
  readonly #signal: AbortSignal;
  /** Bytes taken and not yet sent, in order. */
  #pending: Uint8Array<ArrayBuffer>[] = [];
  #pendingBytes = 0;
  /** Bytes the supervisor has taken. */
  #sent = 0;
  #stored = false;
  /** True once a part was sent: the supervisor may hold an upload to drop. */
  #begun = false;

  constructor(
    transport: LocalTransport,
    store: string,
    asset: { readonly sha256: string; readonly mediaType: string; readonly bytes: number },
    partBytes: number,
    signal: AbortSignal,
  ) {
    this.#transport = transport;
    this.#path = assetRoutePath('appendPart', { store, sha256: asset.sha256 });
    this.#abandonPath = assetRoutePath('abandonParts', { store, sha256: asset.sha256 });
    this.#mediaType = asset.mediaType;
    this.#bytes = asset.bytes;
    this.#partBytes = partBytes;
    this.#signal = signal;
  }

  async write(chunk: Uint8Array<ArrayBuffer>): Promise<void> {
    if (chunk.byteLength === 0) return;
    this.#pending.push(chunk);
    this.#pendingBytes += chunk.byteLength;
    while (this.#pendingBytes >= this.#partBytes) await this.#send(this.#partBytes);
  }

  restart(): void {
    // The next part goes out at offset 0, which begins the upload anew at the supervisor.
    this.#pending = [];
    this.#pendingBytes = 0;
    this.#sent = 0;
    this.#stored = false;
  }

  async finish(): Promise<void> {
    if (this.#pendingBytes > 0) await this.#send(this.#pendingBytes);
    if (!this.#stored) {
      throw new LocalFault('shape', 'media store: the device did not keep the asset');
    }
  }

  async abandon(): Promise<void> {
    this.#pending = [];
    this.#pendingBytes = 0;
    if (!this.#begun || this.#stored) return;
    try {
      // Not under the download's signal: an aborted download is when this matters most.
      await this.#transport.json(
        'media abandon',
        ASSET_ROUTES.abandonParts.method,
        this.#abandonPath,
        null,
      );
    } catch {
      // The supervisor drops it at the next upload or at its next start.
    }
  }

  /** The first `size` pending bytes as one array; what is left stays pending. */
  #take(size: number): Uint8Array<ArrayBuffer> {
    const part = new Uint8Array(size);
    let filled = 0;
    while (filled < size) {
      const head = this.#pending[0];
      if (head === undefined) throw new Error('fewer bytes pending than counted');
      const use = Math.min(head.byteLength, size - filled);
      part.set(use === head.byteLength ? head : head.subarray(0, use), filled);
      filled += use;
      if (use === head.byteLength) this.#pending.shift();
      else this.#pending[0] = head.subarray(use);
    }
    this.#pendingBytes -= size;
    return part;
  }

  async #send(size: number): Promise<void> {
    const what = 'media part';
    const part = this.#take(size);
    const query = `${ASSET_BYTES_PARAM}=${this.#bytes}&${ASSET_OFFSET_PARAM}=${this.#sent}`;
    this.#begun = true;
    const answer = await this.#transport.sendBytes(
      what,
      'PUT',
      `${this.#path}?${query}`,
      this.#mediaType,
      part,
      { timeoutMs: LOCAL_PART_TIMEOUT_MS, signal: this.#signal },
    );
    if (answer.status !== 200) {
      const code = codeOf(answer.json);
      if (code === 'quota_exceeded') {
        throw new PlayerFault('quota_exceeded', 'the device refused to store the asset: no space', {
          status: answer.status,
        });
      }
      if (code === 'hash_mismatch') {
        throw new PlayerFault(
          'integrity_mismatch',
          'SHA-256 of the download does not match the manifest',
        );
      }
      if (code === 'length_mismatch') {
        throw new PlayerFault(
          'size_mismatch',
          'the download has more bytes than the manifest states',
        );
      }
      throw new LocalFault('status', `${what}: HTTP ${answer.status} ${code}`, {
        status: answer.status,
      });
    }
    const parsed = ASSET_ROUTES.appendPart.response.safeParse(answer.json);
    if (!parsed.success || parsed.data.received !== this.#sent + size) {
      throw new LocalFault('shape', `${what}: unexpected answer`);
    }
    this.#sent = parsed.data.received;
    this.#stored = parsed.data.stored;
  }
}

export class DeviceAssetStore implements PlayerAssetStore {
  readonly #transport: LocalTransport;
  readonly #store: string;
  readonly #partBytes: number;

  /** `partBytes`: the size of a download's parts; a test names a small one. */
  constructor(
    transport: LocalTransport,
    orgId: string,
    registrationId: string,
    partBytes: number = DEVICE_PART_BYTES,
  ) {
    if (!Number.isSafeInteger(partBytes) || partBytes < 1 || partBytes > ASSET_PART_MAX_BYTES) {
      throw new Error('a part has between 1 and ASSET_PART_MAX_BYTES bytes');
    }
    this.#transport = transport;
    this.#store = assetStoreName(orgId, registrationId);
    this.#partBytes = partBytes;
  }

  /** A download as it arrives, in parts, to the supervisor (the top of this file). */
  receive(
    asset: { readonly sha256: string; readonly mediaType: string; readonly bytes: number },
    signal: AbortSignal,
  ): AssetIntake {
    checkHash(asset.sha256);
    return new DevicePartsIntake(this.#transport, this.#store, asset, this.#partBytes, signal);
  }

  async has(sha256: string, bytes: number): Promise<boolean> {
    checkHash(sha256);
    const { entry } = await callJson(this.#transport, 'entry', { store: this.#store, sha256 });
    return entry !== null && entry.bytes === bytes;
  }

  async put(sha256: string, mediaType: string, blob: Blob): Promise<void> {
    checkHash(sha256);
    const what = 'media put';
    const path = `${assetRoutePath('put', { store: this.#store, sha256 })}?${ASSET_BYTES_PARAM}=${blob.size}`;
    const answer = await this.#transport.sendBytes(what, 'PUT', path, mediaType, blob);
    if (answer.status === 200) return;
    const code = codeOf(answer.json);
    if (code === 'quota_exceeded') {
      throw new PlayerFault('quota_exceeded', 'the device refused to store the asset: no space', {
        status: answer.status,
      });
    }
    throw new LocalFault('status', `${what}: HTTP ${answer.status} ${code}`, {
      status: answer.status,
    });
  }

  async getBlob(sha256: string): Promise<Blob | null> {
    checkHash(sha256);
    const what = 'media read';
    const answer = await this.#transport.readBytes(
      what,
      assetRoutePath('read', { store: this.#store, sha256 }),
    );
    if ('blob' in answer) return answer.blob;
    if (answer.status === 404) return null;
    throw new LocalFault('status', `${what}: HTTP ${answer.status} ${codeOf(answer.json)}`, {
      status: answer.status,
    });
  }

  /** A map's document read whole into memory, never as a blob (LocalTransport.readInMemory). */
  async getBytes(sha256: string, maxBytes: number): Promise<Uint8Array<ArrayBuffer> | null> {
    checkHash(sha256);
    const what = 'map read';
    const answer = await this.#transport.readInMemory(
      what,
      assetRoutePath('read', { store: this.#store, sha256 }),
      maxBytes,
    );
    if ('bytes' in answer) return answer.bytes;
    if (answer.status === 404) return null;
    throw new LocalFault('status', `${what}: HTTP ${answer.status} ${codeOf(answer.json)}`, {
      status: answer.status,
    });
  }

  /**
   * The supervisor's address for a <video> or <img> element, which streams the file from it and
   * keeps no copy: nothing is read here but the entry, and there is nothing to release. Playback
   * never goes through getBlob: a blob of a large file is a second copy in Chromium's profile,
   * written to the card again at each play when the profile is there (an https address or
   * kiosk-browser's fallback), and not readable at all with the profile in RAM (board cards
   * CMS-62 and CMS-77; infra/player-image/README.md 17.5).
   */
  async openUrl(sha256: string): Promise<AssetUrl | null> {
    checkHash(sha256);
    const { entry } = await callJson(this.#transport, 'entry', { store: this.#store, sha256 });
    if (entry === null) return null;
    return {
      url: `${this.#transport.origin}${mediaElementPath(this.#store, sha256)}`,
      bytes: entry.bytes,
      release: () => undefined,
    };
  }

  async list(): Promise<string[]> {
    return (await callJson(this.#transport, 'list', { store: this.#store })).hashes;
  }

  async delete(sha256: string): Promise<void> {
    checkHash(sha256);
    await callJson(this.#transport, 'delete', { store: this.#store, sha256 });
  }

  async estimate(): Promise<StorageEstimate | null> {
    return (await callJson(this.#transport, 'estimate', {})).estimate;
  }
}

/** The stores of every registration on the device, as the browser player sees its media caches. */
export class DeviceMediaStores {
  readonly #transport: LocalTransport;

  constructor(transport: LocalTransport) {
    this.#transport = transport;
  }

  /** The store of one organisation and registration. */
  storeFor(orgId: string, registrationId: string): DeviceAssetStore {
    return new DeviceAssetStore(this.#transport, orgId, registrationId);
  }

  /**
   * Removes every store but the one of `keep` (null: every store). Returns the names removed.
   * A store is named by two UUIDs and nothing else (assetStoreName), so none can be missed.
   */
  async purge(keep: { orgId: string; registrationId: string } | null): Promise<string[]> {
    const kept = keep === null ? null : assetStoreName(keep.orgId, keep.registrationId);
    const { stores } = await callJson(this.#transport, 'listStores', {});
    const removed: string[] = [];
    for (const store of stores) {
      if (store === kept) continue;
      await callJson(this.#transport, 'deleteStore', { store });
      removed.push(store);
    }
    return removed;
  }

  async estimate(): Promise<StorageEstimate | null> {
    return (await callJson(this.#transport, 'estimate', {})).estimate;
  }
}
