// IdbStateStore against the StateStore contract that the device's FileStateStore also runs
// (apps/player-supervisor/src/file-state-store.test.ts), so the two cannot drift
// (docs/linux-player-build-plan.md, step 7). What only IndexedDB has (versions, lost
// connections, the exact heartbeat numbers) stays in idb-store.test.ts.
import 'fake-indexeddb/auto';
import { describeStateStoreContract } from '@tinnox/player-state/testing';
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
