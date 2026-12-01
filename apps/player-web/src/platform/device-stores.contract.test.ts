// The device build's stores against the same contracts as the browser's IndexedDB and Cache
// Storage stores and the supervisor's own files (docs/linux-player-build-plan.md, step 9): the
// player's DeviceStateStore and DeviceAssetStore, through LocalTransport and the global fetch, talk
// to a real supervisor process on a free port. A restart in the contract is a restart of that
// process on the same data directory, as after a power cut.
import {
  describeAssetStoreContract,
  describeStateStoreContract,
} from '@tinnox/player-state/testing';
import { vi } from 'vitest';
import { DeviceAssetStore } from './device-asset-store.ts';
import { DeviceStateStore } from './device-state-store.ts';
import { LocalTransport } from './local-transport.ts';
import { makeSupervisorHome, type SupervisorProcess } from './supervisor-process.test-support.ts';

// Each test starts a supervisor process and restarts it: slow on a loaded machine, never stuck.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

describeStateStoreContract('DeviceStateStore (a real supervisor process)', async () => {
  const home = await makeSupervisorHome();
  let running: SupervisorProcess | null = null;
  return {
    open: async () => {
      running ??= await home.start();
      return new DeviceStateStore(new LocalTransport(running.origin));
    },
    close: async () => {
      await running?.stop();
      running = null;
    },
    dispose: async () => {
      await running?.stop();
      running = null;
      await home.remove();
    },
  };
});

describeAssetStoreContract('DeviceAssetStore (a real supervisor process)', async () => {
  const home = await makeSupervisorHome();
  let running: SupervisorProcess | null = null;
  return {
    open: async (orgId, registrationId) => {
      running ??= await home.start();
      return new DeviceAssetStore(new LocalTransport(running.origin), orgId, registrationId);
    },
    close: async () => {
      await running?.stop();
      running = null;
    },
    dispose: async () => {
      await running?.stop();
      running = null;
      await home.remove();
    },
  };
});
