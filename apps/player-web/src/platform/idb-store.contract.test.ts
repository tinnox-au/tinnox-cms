// IdbStateStore against the StateStore contract that the device's FileStateStore also runs
// (apps/player-supervisor/src/file-state-store.test.ts), so the two cannot drift
// (docs/linux-player-build-plan.md, step 7). What only IndexedDB has (versions, lost
// connections, the exact heartbeat numbers) stays in idb-store.test.ts.
import 'fake-indexeddb/auto';
import {
  contractRegistration,
  contractStaging,
  contractTouchManifest,
  describeStateStoreContract,
} from '@tinnox/player-state/testing';
import { expect, it } from 'vitest';
import { IdbStateStore } from './idb-store.ts';

let counter = 0;

describeStateStoreContract('IdbStateStore (against fake-indexeddb)', async () => {
  counter += 1;
  const name = `tinnox-player-contract-${counter}`;
  return {
    // A reload of the page: a new connection to the same database.
    open: () => IdbStateStore.open(name),
    close: async (store) => {
      if (store instanceof IdbStateStore) store.close();
    },
    dispose: () => IdbStateStore.destroy(null, name),
  };
});

it('keeps a map that takes touch and gives it back after a reload, the object as it was', async () => {
  // Not in the contract: a device's store refuses version 7 until a release writes level 3.
  const name = 'tinnox-player-touch';
  const registration = contractRegistration();
  const manifest = contractTouchManifest(1);
  const first = await IdbStateStore.open(name);
  await first.replaceRegistration(registration);
  await first.putStaging(contractStaging(manifest));
  expect((await first.getStaging())?.manifest).toEqual(manifest);
  await first.activate(registration.registrationId, manifest, '2026-11-14T03:02:00.000Z');
  first.close();
  const second = await IdbStateStore.open(name);
  const active = await second.getActive();
  expect(JSON.stringify(active?.manifest.assets)).toBe(JSON.stringify(manifest.assets));
  await IdbStateStore.destroy(second, name);
});
