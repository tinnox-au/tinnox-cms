// The asset interface of the loopback origin (docs/linux-player-build-plan.md, sections 2.3 and
// 2.4): media bytes stored under their SHA-256, in one store per organisation and registration.
// The supervisor builds its routes from this table and the device player builds its client from
// it (step 9), so a path, a method or an answer cannot differ between the two. Imported as
// '@tinnox/player-state/asset-routes', not from the package's root: the browser player has no use
// for it (src/index.ts says why that matters).
//
// A store is named by assetStoreName(orgId, registrationId), as the browser player names its
// media cache by mediaCacheName, so content never crosses an organisation or a registration: a
// hash is only ever looked up in the store of the registration that asked.
//
// Media elements. A <video> or <img> element cannot send LOCAL_REQUEST_HEADER, and a script that
// reads a file whole to hand the element a blob makes the browser keep a second copy of it: on the
// device Chromium wrote every video to its profile again at each play (board card CMS-62). So the
// same bytes are also served at mediaElementPath(store, sha256), under MEDIA_PATH_PREFIX, to
// a media element of the device's own page only: the supervisor takes that path without the
// header and instead requires the browser's own Sec-Fetch-Site: same-origin and a
// Sec-Fetch-Dest of MEDIA_ELEMENT_DESTS, which no page can set or forge
// (apps/player-supervisor/src/guard.ts). It answers as `read` does, but for a map's document
// (MAP_FILE_MEDIA_TYPE), which no element plays: 404, as for a file the store does not have.
//
// Answers. A JSON route answers 200 with its `response`. `read` answers the bytes: 200 for the
// whole file, 206 for one range of it, 416 when the range lies outside it. Every other answer is a
// JSON object { error: <code> } with one of ASSET_ERROR below; a store or a hash that is not
// well formed is answered 400 `invalid_request` before anything is touched.
//
// Storing. `put` takes the bytes as the request body, the media type as its Content-Type and the
// byte count the manifest declares in the query (`?bytes=<n>`). The supervisor hashes the bytes
// while it writes them to a temporary file and keeps them under their final name only when the
// count and the hash both match; otherwise it answers 422 and leaves no file.
//
// Storing in parts. The device player does not hold a download whole: a file of the largest size
// a manifest allows is past what the page can keep in memory, and a blob of it is a second copy
// in Chromium's profile (board cards CMS-62 and CMS-59). It sends the bytes as they arrive, in
// order, each part the body of one `appendPart` request (at most ASSET_PART_MAX_BYTES), with the
// byte count the manifest declares (`?bytes=<n>`) and the position of the part's first byte
// (`&offset=<n>`). A part at offset 0 begins an upload, in place of any other in progress: the
// device has one at a time, so at most one unfinished file. A later part must start where the
// upload stands and name the same store, hash, count and media type, or it is answered 409
// `offset_mismatch` and changes nothing. The supervisor hashes while it appends; the part that
// completes the count is answered `stored: true` when the SHA-256 matches, and 422 with no file
// left when it does not, exactly as `put`. `abandonParts` drops an upload that will not finish.
// Nothing of an upload survives a restart of the supervisor.
import { MANIFEST_MEDIA_TYPES, MAP_FILE_MEDIA_TYPE } from '@tinnox/contracts';
import { z } from 'zod';
import { LOCAL_PATH_PREFIX } from './loopback.ts';

/** Every route of the asset interface is under this prefix. */
export const ASSET_PATH_PREFIX = `${LOCAL_PATH_PREFIX}assets/`;

/**
 * Every path a media element loads is under this prefix (see "Media elements" above). Not under
 * ASSET_PATH_PREFIX, so the rule for it in the supervisor's guard can name no other route.
 */
export const MEDIA_PATH_PREFIX = `${LOCAL_PATH_PREFIX}media/`;

/** The Sec-Fetch-Dest values of the elements that may load a media path: <video> and <img>. */
export const MEDIA_ELEMENT_DESTS: readonly string[] = ['video', 'image'];

/** The route of a media element's read: GET only, answered as `read`, but 404 for a map. */
export const MEDIA_ELEMENT_ROUTE_PATH = `${MEDIA_PATH_PREFIX}:store/:sha256`;

/** A SHA-256 as the manifest gives it: 64 lower-case hex digits. */
export const SHA256_PATTERN = /^[0-9a-f]{64}$/;
export const Sha256Schema = z.string().regex(SHA256_PATTERN);

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/** The name of a store: the organisation and the registration, two lower-case UUIDs. */
export const ASSET_STORE_NAME_PATTERN = new RegExp(`^${UUID}_${UUID}$`);
export const AssetStoreNameSchema = z.string().regex(ASSET_STORE_NAME_PATTERN);

/**
 * The store of one organisation and registration. A UUID names the same thing in either case, so
 * the name is in lower case whatever case the ids arrive in.
 */
export function assetStoreName(orgId: string, registrationId: string): string {
  const name = `${orgId.toLowerCase()}_${registrationId.toLowerCase()}`;
  if (!ASSET_STORE_NAME_PATTERN.test(name)) {
    throw new Error('an asset store is named by two UUIDs');
  }
  return name;
}

/**
 * The types of the files a store keeps: a manifest's media types, and a map's public document
 * (manifest version 7, stored-state level 3). A store reads each of them; it writes a map only
 * once the level its release writes holds one (apps/player-supervisor/src/file-asset-store.ts).
 */
export const ASSET_MEDIA_TYPES = [...MANIFEST_MEDIA_TYPES, MAP_FILE_MEDIA_TYPE] as const;
export const AssetMediaTypeSchema = z.enum(ASSET_MEDIA_TYPES);

/** The query parameter of `put` and `appendPart`: the byte count the manifest declares. */
export const ASSET_BYTES_PARAM = 'bytes';

/** The query parameter of `appendPart`: the position in the asset of the part's first byte. */
export const ASSET_OFFSET_PARAM = 'offset';

/** The largest body `appendPart` takes. The supervisor holds one part in memory while it appends. */
export const ASSET_PART_MAX_BYTES = 8 * 1024 * 1024;

export type AssetRouteMethod = 'GET' | 'PUT' | 'DELETE';

export interface AssetRouteDefinition {
  readonly method: AssetRouteMethod;
  /** The path; `:store` and `:sha256` stand for a store name and a hash (assetRoutePath). */
  readonly path: string;
  /** The JSON body of a 200 answer; null for `read`, which answers the bytes. */
  readonly response: z.ZodType | null;
}

/** The answer of a call that returns nothing. */
const Done = z.object({}).strict();

const path = (rest: string): string => `${ASSET_PATH_PREFIX}${rest}`;

export const ASSET_ROUTES = {
  /** The stores on the device, of every registration: for the purge at start (step 9). */
  listStores: {
    method: 'GET',
    path: path('stores'),
    response: z.object({ stores: z.array(AssetStoreNameSchema) }).strict(),
  },
  /** Removes a store and everything in it; nothing happens when there is none. */
  deleteStore: {
    method: 'DELETE',
    path: path('stores/:store'),
    response: Done,
  },
  /** AssetStore.list: the hashes in one store. */
  list: {
    method: 'GET',
    path: path('stores/:store'),
    response: z.object({ hashes: z.array(Sha256Schema) }).strict(),
  },
  /** AssetStore.has: whether a hash is stored, and with how many bytes. */
  entry: {
    method: 'GET',
    path: path('stores/:store/:sha256/entry'),
    response: z
      .object({
        entry: z
          .object({
            bytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
            mediaType: AssetMediaTypeSchema,
          })
          .strict()
          .nullable(),
      })
      .strict(),
  },
  /** AssetStore.put: the body is the bytes (see the top of this file). */
  put: {
    method: 'PUT',
    path: path('stores/:store/:sha256'),
    response: Done,
  },
  /** The next part of an asset that arrives in parts (see "Storing in parts" above). */
  appendPart: {
    method: 'PUT',
    path: path('stores/:store/:sha256/parts'),
    response: z
      .object({
        /** The bytes of the asset taken so far, this part included. */
        received: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
        /** True when this part completed the asset and it is now stored under its hash. */
        stored: z.boolean(),
      })
      .strict(),
  },
  /** Drops the upload in parts of this hash, if one is in progress; nothing happens otherwise. */
  abandonParts: {
    method: 'DELETE',
    path: path('stores/:store/:sha256/parts'),
    response: Done,
  },
  /** AssetStore.getBlob: the bytes, with their media type, whole or one range of them. */
  read: {
    method: 'GET',
    path: path('stores/:store/:sha256'),
    response: null,
  },
  /** AssetStore.delete; nothing happens when the hash is not stored. */
  delete: {
    method: 'DELETE',
    path: path('stores/:store/:sha256'),
    response: Done,
  },
  /** AssetStore.estimate: bytes used by every store, and that plus what is free less a reserve. */
  estimate: {
    method: 'GET',
    path: path('estimate'),
    response: z
      .object({
        estimate: z
          .object({
            usage: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
            quota: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
          })
          .strict()
          .nullable(),
      })
      .strict(),
  },
} as const satisfies Record<string, AssetRouteDefinition>;

export type AssetRouteName = keyof typeof ASSET_ROUTES;

/** The body of a JSON route's 200 answer. */
export type AssetResponse<K extends AssetRouteName> =
  (typeof ASSET_ROUTES)[K]['response'] extends z.ZodType
    ? z.infer<(typeof ASSET_ROUTES)[K]['response']>
    : never;

/** The path of a route for one store and hash. Throws for a name or a hash that is not well formed. */
export function assetRoutePath(
  name: AssetRouteName,
  params: { readonly store?: string; readonly sha256?: string } = {},
): string {
  const template: string = ASSET_ROUTES[name].path;
  if (template.includes(':store') && !ASSET_STORE_NAME_PATTERN.test(params.store ?? '')) {
    throw new Error('not an asset store name');
  }
  if (template.includes(':sha256') && !SHA256_PATTERN.test(params.sha256 ?? '')) {
    throw new Error('not a SHA-256');
  }
  return template.replace(':store', params.store ?? '').replace(':sha256', params.sha256 ?? '');
}

/**
 * The path a media element of the device's page loads one stored asset from. Throws for a name or
 * a hash that is not well formed.
 */
export function mediaElementPath(store: string, sha256: string): string {
  if (!ASSET_STORE_NAME_PATTERN.test(store)) throw new Error('not an asset store name');
  if (!SHA256_PATTERN.test(sha256)) throw new Error('not a SHA-256');
  return MEDIA_ELEMENT_ROUTE_PATH.replace(':store', store).replace(':sha256', sha256);
}

/** The codes of the answers that are not a 200 or a 206, with their status. */
export const ASSET_ERROR = {
  /** A store name, a hash, a byte count or a media type that is not well formed. */
  invalid_request: 400,
  /** `read` of a hash that is not stored. */
  not_found: 404,
  /** `read` with a range that lies outside the file. */
  range_not_satisfiable: 416,
  /**
   * `appendPart`: the part does not start where the upload stands, names another count or media
   * type than the upload began with, or there is no upload of this hash. Nothing was changed.
   */
  offset_mismatch: 409,
  /**
   * `put`: the body did not have the declared number of bytes. `appendPart`: the part would pass
   * the declared count. Nothing was stored.
   */
  length_mismatch: 422,
  /** `put`, `appendPart`: the SHA-256 of the bytes is not the one in the path. Nothing was stored. */
  hash_mismatch: 422,
  /** `put`, `appendPart`: storing it would leave less free space than the reserve. Nothing was stored. */
  quota_exceeded: 507,
} as const;

export type AssetErrorCode = keyof typeof ASSET_ERROR;

/** The body of every answer of the asset interface that is not a 200 or a 206. */
export const AssetRouteErrorSchema = z.object({ error: z.string().max(64) }).strict();
