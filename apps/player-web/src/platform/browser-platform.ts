// The browser player's platform (platform.ts): state in IndexedDB (idb-store.ts), media in Cache
// Storage (cache-assets.ts), and the shell's service worker for a reload with no network
// (sw-register.ts). Only the browser build loads this file (selected.ts).
import { PLAYER_VERSION, IS_PRODUCTION_BUILD } from '../config.ts';
import { describeError, sanitiseMessage } from '../core/errors.ts';
import { PLAYER_MANIFEST_VERSION } from '../core/staging.ts';
import {
  CacheAssetStore,
  deleteAllMediaCaches,
  mediaCacheName,
  requestPersistence,
  storageEstimate,
} from './cache-assets.ts';
import { IdbStateStore } from './idb-store.ts';
import type { MediaOwner, OpenFailure, PlayerPlatform, PlayerStorage } from './platform.ts';
import { registerShellWorker, shellCacheStatus } from './sw-register.ts';

class BrowserStorage implements PlayerStorage {
  readonly state: IdbStateStore;
  readonly persisted: boolean | null;

  constructor(state: IdbStateStore, persisted: boolean | null) {
    this.state = state;
    this.persisted = persisted;
  }

  assetsFor(owner: MediaOwner): CacheAssetStore {
    return new CacheAssetStore(
      caches,
      mediaCacheName(owner.orgId, owner.registrationId),
      location.origin,
    );
  }

  closuresFor(): null {
    return null;
  }

  async purgeMedia(keep: MediaOwner | null): Promise<void> {
    if (keep === null) {
      await deleteAllMediaCaches(caches);
      return;
    }
    const kept = mediaCacheName(keep.orgId, keep.registrationId);
    for (const name of await caches.keys()) {
      if (name.startsWith('tinnox-media-') && name !== kept) await caches.delete(name);
    }
  }

  estimate(): ReturnType<PlayerStorage['estimate']> {
    return storageEstimate();
  }

  /**
   * Every media cache of this origin, then the records and the database. The service worker and
   * its cache of static player files stay: they hold no customer content and keep the player
   * loadable offline.
   */
  async wipe(): Promise<void> {
    try {
      await deleteAllMediaCaches(caches);
    } catch (err) {
      console.error('player: cache removal failed', sanitiseMessage(describeError(err)));
    }
    try {
      // Empty the records first: this works even if deleting the database is delayed.
      await this.state.wipe();
      await IdbStateStore.destroy(this.state);
    } catch (err) {
      console.error('player: state removal failed', sanitiseMessage(describeError(err)));
    }
  }
}

export const browserPlatform: PlayerPlatform = {
  version: PLAYER_VERSION,
  manifestVersion: PLAYER_MANIFEST_VERSION,
  // A Chrome tab has no second browser: a web page is always a frame of this page
  // (docs/portal-v2/stage-c-web-pages.md, section 3).
  web: {
    window: null,
    features: () => Promise.resolve({ window: false, frame: true, touch: true, sound: true }),
  },
  device: false,
  start: () => {
    void registerShellWorker(IS_PRODUCTION_BUILD);
  },
  shellStatus: () => shellCacheStatus(),
  describePersistence: (persisted) =>
    persisted === null
      ? 'not available'
      : persisted
        ? 'granted'
        : 'not granted (browser may evict)',
  openStorage: async ({ onLost }) => {
    const state = await IdbStateStore.open(undefined, { onConnectionLost: onLost });
    return new BrowserStorage(state, await requestPersistence());
  },
  // A failed first read is not the browser refusing storage, so it keeps the message the player
  // showed for it before the platforms were split (index.ts): reload, or open diagnostics.
  openFailure: (error, stage): OpenFailure =>
    stage === 'open'
      ? {
          title: 'This browser will not store player data',
          detail: `The player needs IndexedDB and Cache Storage. Private or restricted browsing modes often block them. (${sanitiseMessage(describeError(error))})`,
          retryMs: null,
        }
      : {
          title: 'The player could not start',
          detail: `Reload the page; if this persists, open diagnostics with "d". (${sanitiseMessage(describeError(error))})`,
          retryMs: null,
        },
};
