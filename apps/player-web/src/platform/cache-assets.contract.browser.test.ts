// CacheAssetStore against the AssetStore contract that the device's FileAssetStore also runs
// (apps/player-supervisor/src/file-asset-store.test.ts), so the two cannot drift
// (docs/linux-player-build-plan.md, step 8). It runs in the component project, in headless
// Chromium: Node has no Cache Storage, and a fake of it would prove nothing about the browser's.
import { describeAssetStoreContract } from '@tinnox/player-state/testing';
import { CacheAssetStore, MEDIA_CACHE_PREFIX, mediaCacheName } from './cache-assets.ts';

let counter = 0;

describeAssetStoreContract('CacheAssetStore (Cache Storage in Chromium)', async () => {
  counter += 1;
  const names = new Set<string>();
  return {
    // A reload of the page: a new store over the same caches.
    open: async (orgId, registrationId) => {
      // A cache of its own for each test, so a test sees nothing another left.
      const name = `${mediaCacheName(orgId, registrationId)}:contract-${counter}`;
      names.add(name);
      return new CacheAssetStore(caches, name, location.origin);
    },
    close: async () => undefined,
    dispose: async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith(MEDIA_CACHE_PREFIX) && names.has(name)) await caches.delete(name);
      }
    },
  };
});
