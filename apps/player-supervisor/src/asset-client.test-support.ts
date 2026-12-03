// An AssetStore that calls the supervisor's asset routes over HTTP, built from the same table
// (ASSET_ROUTES) the routes are built from. It is what the device player's own client will do
// (step 9), written here so the contract suite can run through the routes.
import type { AssetStore } from '@tinnox/player-state';
import {
  ASSET_BYTES_PARAM,
  ASSET_ROUTES,
  assetRoutePath,
  AssetRouteErrorSchema,
  type AssetResponse,
  type AssetRouteName,
} from '@tinnox/player-state/asset-routes';
import { sameOriginHeaders } from './state-client.test-support.ts';
import { sendRaw, type RawResponse } from './test-http.test-support.ts';

export interface AssetRequest {
  readonly method?: string;
  readonly target: string;
  /** Sent after the same-origin headers of the device's page; a name may appear twice. */
  readonly headers?: readonly (readonly [string, string])[];
  /** Sent as bytes, with a Content-Length that matches them unless `headers` names one. */
  readonly body?: Uint8Array;
  /** Leave out the same-origin headers (a refusal test names its own). */
  readonly bare?: boolean;
  /** Send the body with no Content-Length (a chunked body names Transfer-Encoding itself). */
  readonly noLength?: boolean;
}

/** One request with `Connection: close`; the body of the answer as bytes. */
export async function assetRequest(
  port: number,
  parts: AssetRequest,
): Promise<RawResponse & { readonly bytes: Buffer }> {
  const headers = [
    ...(parts.bare === true ? [] : sameOriginHeaders(port)),
    ...(parts.headers ?? []),
  ];
  const lines = [
    `${parts.method ?? 'GET'} ${parts.target} HTTP/1.1`,
    ...headers.map(([name, value]) => `${name}: ${value}`),
    'Connection: close',
  ];
  const named = headers.some(([name]) => name.toLowerCase() === 'content-length');
  if (parts.body !== undefined && !named && parts.noLength !== true)
    lines.push(`Content-Length: ${parts.body.length}`);
  const body = parts.body === undefined ? '' : Buffer.from(parts.body).toString('latin1');
  const response = await sendRaw(port, `${lines.join('\r\n')}\r\n\r\n${body}`);
  return { ...response, bytes: Buffer.from(response.body, 'latin1') };
}

/** The path and query of a put of `bytes` bytes. */
export const putTarget = (store: string, sha256: string, bytes: number | string): string =>
  `${assetRoutePath('put', { store, sha256 })}?${ASSET_BYTES_PARAM}=${bytes}`;

/** The error code of an answer that is not a 200 or a 206. */
export const errorCodeOf = (response: { readonly bytes: Buffer }): string =>
  AssetRouteErrorSchema.parse(JSON.parse(response.bytes.toString('utf8'))).error;

export function loopbackAssetStore(port: number, store: string): AssetStore {
  async function call<K extends AssetRouteName>(
    name: K,
    sha256?: string,
  ): Promise<AssetResponse<K>> {
    const route = ASSET_ROUTES[name];
    const response = await assetRequest(port, {
      method: route.method,
      target: assetRoutePath(name, { store, ...(sha256 === undefined ? {} : { sha256 }) }),
    });
    if (response.status !== 200 || route.response === null) {
      throw new Error(`${name} was answered ${response.status}: ${response.body}`);
    }
    // The answer must match the route's own schema, as the player's client will require.
    const parsed: unknown = route.response.parse(JSON.parse(response.bytes.toString('utf8')));
    return parsed as AssetResponse<K>;
  }
  return {
    has: async (sha256, bytes) => (await call('entry', sha256)).entry?.bytes === bytes,
    put: async (sha256, mediaType, blob) => {
      const response = await assetRequest(port, {
        method: 'PUT',
        target: putTarget(store, sha256, blob.size),
        headers: [['Content-Type', mediaType]],
        body: new Uint8Array(await blob.arrayBuffer()),
      });
      if (response.status !== 200) {
        throw new Error(`put was answered ${response.status}: ${response.body}`);
      }
    },
    getBlob: async (sha256) => {
      const response = await assetRequest(port, {
        target: assetRoutePath('read', { store, sha256 }),
      });
      if (response.status === 404) return null;
      if (response.status !== 200) throw new Error(`read was answered ${response.status}`);
      return new Blob([response.bytes], { type: response.headers.get('content-type')?.[0] ?? '' });
    },
    list: async () => (await call('list')).hashes,
    delete: async (sha256) => {
      await call('delete', sha256);
    },
    estimate: async () => (await call('estimate')).estimate,
  };
}
