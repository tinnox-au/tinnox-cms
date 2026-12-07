// The device player's media: the supervisor's files, through the asset interface of the loopback
// origin (docs/linux-player-build-plan.md, sections 2.3 and 2.4; step 9). Each call is a route of
// ASSET_ROUTES, the table the supervisor builds its routes from, and every JSON answer is checked
// against the route's own schema.
//
// One DeviceAssetStore is the store of one organisation and registration (assetStoreName), as one
// CacheAssetStore is one media cache: a hash is only ever looked up in the store of the
// registration that asked. DeviceMediaStores lists and removes whole stores, for the purge at
// start, at pairing and at reset.
import { PlayerFault } from '../core/errors.ts';
import type { AssetUrl, PlayerAssetStore, StorageEstimate } from '../core/types.ts';
import {
  ASSET_BYTES_PARAM,
  ASSET_ROUTES,
  assetRoutePath,
  AssetRouteErrorSchema,
  assetStoreName,
  mediaElementPath,
  SHA256_PATTERN,
  type AssetResponse,
  type AssetRouteName,
} from '@tinnox/player-state/asset-routes';
import { LocalFault, type LocalTransport } from './local-transport.ts';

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

export class DeviceAssetStore implements PlayerAssetStore {
  readonly #transport: LocalTransport;
  readonly #store: string;

  constructor(transport: LocalTransport, orgId: string, registrationId: string) {
    this.#transport = transport;
    this.#store = assetStoreName(orgId, registrationId);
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

  /**
   * The supervisor's address for a <video> or <img> element, which streams the file from it and
   * keeps no copy: nothing is read here but the entry, and there is nothing to release. Playback
   * never goes through getBlob: a blob of a large file is a second copy in Chromium's profile on
   * the card, written again at each play (board card CMS-62).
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
