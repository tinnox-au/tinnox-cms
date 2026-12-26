// The browser's media cache reading a map whole into memory (CMS-117, step 3.3): only a stored
// file of at most the map's size is read. Its other behaviour is the contract's
// (cache-assets.contract.browser.test.ts, in Chromium).
import { describe, expect, it } from 'vitest';
import { CacheAssetStore } from './cache-assets.ts';

const ORIGIN = 'http://player.test';
const HASH = 'ab'.repeat(32);

/** A Cache Storage holding one answer under the store's key for HASH. */
function cachesWith(stored: Response): CacheStorage {
  const cache = {
    match: async (key: string) =>
      key === `${ORIGIN}/__asset/${HASH}` ? stored.clone() : undefined,
  };
  return { open: async () => cache } as unknown as CacheStorage;
}

/** A stored answer whose body fails when it is read: a refusal that reads it shows. */
const unreadable = (headers: Record<string, string>): Response =>
  new Response(
    new ReadableStream({
      pull: () => {
        throw new Error('the body was read');
      },
    }),
    { status: 200, headers },
  );

describe('CacheAssetStore.getBytes', () => {
  it('reads a stored file of at most the limit', async () => {
    const store = new CacheAssetStore(
      cachesWith(new Response(new Uint8Array([7, 8]), { headers: { 'x-asset-bytes': '2' } })),
      'tinnox-media-v1:test',
      ORIGIN,
    );
    expect(await store.getBytes(HASH, 2)).toEqual(new Uint8Array([7, 8]));
    expect(await store.getBytes('cd'.repeat(32), 2)).toBeNull();
  });

  it.each([
    ['larger than the limit', { 'x-asset-bytes': '58000000' }],
    ['of no recorded size', {}],
  ])(
    '[B28.4] refuses a stored file %s as a storage error, before its body is read',
    async (_n, h) => {
      const store = new CacheAssetStore(cachesWith(unreadable(h)), 'tinnox-media-v1:test', ORIGIN);
      await expect(store.getBytes(HASH, 2048)).rejects.toMatchObject({ code: 'storage_error' });
    },
  );
});
