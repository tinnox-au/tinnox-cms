// The asset interface: the media stores under /local/assets/ (docs/linux-player-build-plan.md,
// section 2.3). The paths, the methods and the JSON answers are the table ASSET_ROUTES of
// @tinnox/player-state/asset-routes, which the device player's client reads too (step 9).
//
// A route here checks the store name and the hash, then makes one call to the media directory or
// to one store (file-asset-store.ts). The refusals of guard.ts and the body limit run before it
// (server.ts), and the answer goes out through reply.ts. Nothing of a request is logged but the
// route's name: not the store, not the hash.
import { Readable } from 'node:stream';
import { ABSOLUTE, MAP_FILE_MEDIA_TYPE } from '@tinnox/contracts';
import {
  ASSET_BYTES_PARAM,
  ASSET_ERROR,
  ASSET_OFFSET_PARAM,
  ASSET_PART_MAX_BYTES,
  ASSET_ROUTES,
  ASSET_STORE_NAME_PATTERN,
  MEDIA_ELEMENT_ROUTE_PATH,
  SHA256_PATTERN,
  type AssetErrorCode,
  type AssetResponse,
  type AssetRouteName,
} from '@tinnox/player-state/asset-routes';
import { AssetFault, type FileAssetStore, type MediaDirectory } from './file-asset-store.ts';
import { parseRange } from './range.ts';
import type { LocalRequest, LocalResponse, LocalRoute } from './routes.ts';

/** The largest body `put` takes: the largest asset a manifest may name. */
export const ASSET_PUT_MAX_BYTES = ABSOLUTE.maxAssetBytes;

const BYTE_COUNT = /^[0-9]{1,16}$/;

const refusal = (code: AssetErrorCode): LocalResponse => ({
  status: ASSET_ERROR[code],
  json: { error: code },
});

/** The answer of a JSON route, held to the route's own schema by its type. */
const ok = <K extends AssetRouteName>(_name: K, json: AssetResponse<K>): LocalResponse => ({
  status: 200,
  json,
});

/** The log name of a route: `asset_` and the route's name in lower case with underscores. */
const logName = (name: string): string =>
  `asset_${name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}`;

/** The log name of a media element's read. */
export const MEDIA_ELEMENT_LOG_NAME = 'media_element_read';

/** The media type of a request body: its Content-Type without parameters, in lower case. */
function mediaTypeOf(request: LocalRequest): string {
  return (request.header('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}

type Handler = (media: MediaDirectory, request: LocalRequest) => Promise<LocalResponse>;

/** A handler for one store, given a store name that is well formed. */
const inStore =
  (handle: (store: FileAssetStore, request: LocalRequest) => Promise<LocalResponse>): Handler =>
  async (media, request) => {
    const name = request.params['store'] ?? '';
    if (!ASSET_STORE_NAME_PATTERN.test(name)) return refusal('invalid_request');
    return handle(media.store(name), request);
  };

/** A handler for one hash in one store, given a hash that is well formed. */
const forHash = (
  handle: (store: FileAssetStore, sha256: string, request: LocalRequest) => Promise<LocalResponse>,
): Handler =>
  inStore(async (store, request) => {
    const sha256 = request.params['sha256'] ?? '';
    if (!SHA256_PATTERN.test(sha256)) return refusal('invalid_request');
    return handle(store, sha256, request);
  });

async function read(
  store: FileAssetStore,
  sha256: string,
  request: LocalRequest,
  forElement = false,
) {
  const opened = await store.openRead(sha256);
  if (opened === null) return refusal('not_found');
  // No media element plays a map's document, which the page reads with the local header: to an
  // element it is a file the store does not have.
  if (forElement && opened.mediaType === MAP_FILE_MEDIA_TYPE) {
    await opened.close();
    return refusal('not_found');
  }
  const range = parseRange(request.header('range'), opened.size);
  if (range.kind === 'unsatisfiable') {
    await opened.close();
    const body = Buffer.from(JSON.stringify({ error: 'range_not_satisfiable' }), 'utf8');
    return {
      status: ASSET_ERROR.range_not_satisfiable,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': String(body.length),
        'Content-Range': `bytes */${opened.size}`,
      },
      stream: Readable.from([body]),
    } satisfies LocalResponse;
  }
  const part = range.kind === 'part';
  const start = part ? range.start : 0;
  const end = part ? range.end : opened.size - 1;
  let stream: Readable;
  if (end < start) {
    // An empty file has no byte to read, and createReadStream would read 0 to -1 as "to the end".
    await opened.close();
    stream = Readable.from([]);
  } else {
    stream = opened.stream(start, end);
  }
  return {
    status: part ? 206 : 200,
    headers: {
      'Content-Type': opened.mediaType,
      'Content-Length': String(end - start + 1),
      'Accept-Ranges': 'bytes',
      ...(part ? { 'Content-Range': `bytes ${start}-${end}/${opened.size}` } : {}),
    },
    stream,
  } satisfies LocalResponse;
}

async function put(store: FileAssetStore, sha256: string, request: LocalRequest) {
  const declared = request.query.get(ASSET_BYTES_PARAM) ?? '';
  const mediaType = mediaTypeOf(request);
  if (!BYTE_COUNT.test(declared) || request.stream === null) return refusal('invalid_request');
  const bytes = Number(declared);
  if (bytes < 1 || bytes > ASSET_PUT_MAX_BYTES) return refusal('invalid_request');
  // A Content-Length that differs from the declared count: refused before a byte is read.
  const length = request.header('content-length');
  if (length !== undefined && Number(length) !== bytes) {
    request.stream.destroy();
    return refusal('length_mismatch');
  }
  await store.write(sha256, mediaType, bytes, request.stream);
  return ok('put', {});
}

async function appendPart(store: FileAssetStore, sha256: string, request: LocalRequest) {
  const declared = request.query.get(ASSET_BYTES_PARAM) ?? '';
  const at = request.query.get(ASSET_OFFSET_PARAM) ?? '';
  const part = request.body;
  if (!BYTE_COUNT.test(declared) || !BYTE_COUNT.test(at) || part === null || part.length === 0) {
    return refusal('invalid_request');
  }
  const bytes = Number(declared);
  if (bytes < 1 || bytes > ASSET_PUT_MAX_BYTES) return refusal('invalid_request');
  return ok(
    'appendPart',
    await store.appendPart(sha256, mediaTypeOf(request), bytes, Number(at), part),
  );
}

/** How each route takes its body: `put` as a stream, a part whole in memory, the rest none. */
const BODY: Partial<Record<AssetRouteName, LocalRoute['body']>> = {
  put: { kind: 'stream', maxBytes: ASSET_PUT_MAX_BYTES },
  appendPart: { kind: 'buffered', maxBytes: ASSET_PART_MAX_BYTES },
};

const HANDLERS: { readonly [K in AssetRouteName]: Handler } = {
  listStores: async (media) => ok('listStores', { stores: await media.listStores() }),
  deleteStore: async (media, request) => {
    const name = request.params['store'] ?? '';
    if (!ASSET_STORE_NAME_PATTERN.test(name)) return refusal('invalid_request');
    await media.deleteStore(name);
    return ok('deleteStore', {});
  },
  list: inStore(async (store) => ok('list', { hashes: await store.list() })),
  entry: forHash(async (store, sha256) => ok('entry', { entry: await store.entry(sha256) })),
  put: forHash(put),
  appendPart: forHash(appendPart),
  abandonParts: forHash(async (store, sha256) => {
    await store.abandonParts(sha256);
    return ok('abandonParts', {});
  }),
  read: forHash(read),
  delete: forHash(async (store, sha256) => {
    await store.delete(sha256);
    return ok('delete', {});
  }),
  estimate: async (media) => ok('estimate', { estimate: await media.estimate() }),
};

/**
 * The routes of the asset interface over `media`. The media directory may still be opening:
 * main.ts starts to listen first, as for the state file, and a request that arrives meanwhile
 * waits for it.
 */
export function assetRoutes(media: MediaDirectory | PromiseLike<MediaDirectory>): LocalRoute[] {
  const handled =
    (handler: Handler): LocalRoute['handle'] =>
    async (request) => {
      try {
        return await handler(await media, request);
      } catch (error) {
        // A refusal of the store is answered with its code; anything else is a failure (500).
        if (error instanceof AssetFault) return refusal(error.code);
        throw error;
      }
    };
  const routes = (Object.keys(HANDLERS) as AssetRouteName[]).map((name): LocalRoute => {
    const definition = ASSET_ROUTES[name];
    return {
      method: definition.method,
      path: definition.path,
      name: logName(name),
      body: BODY[name] ?? { kind: 'none' },
      // A file in parts is hundreds of requests: one that goes well writes no log line, as for a
      // read (server.ts says what a line costs the card). The store logs the file once it is kept.
      ...(name === 'appendPart' ? { routine: true } : {}),
      handle: handled(HANDLERS[name]),
    };
  });
  // The same read, of media only, for a <video> or <img> element of the page, which streams the
  // file, whole or in ranges, and keeps no second copy of it (the top of
  // @tinnox/player-state/asset-routes).
  // guard.ts lets a media element reach this path and nothing else.
  routes.push({
    method: 'GET',
    path: MEDIA_ELEMENT_ROUTE_PATH,
    name: MEDIA_ELEMENT_LOG_NAME,
    // The element reads the file for as long as the video plays (server.ts).
    paced: true,
    body: { kind: 'none' },
    handle: handled(forHash((store, sha256, request) => read(store, sha256, request, true))),
  });
  return routes;
}
