// Preloaded only for the test of a judged start that fails after the port is held. The state
// store's first registration read fails, as a store that must read its file again after a failed
// write can (EIO). In a run of a restored release with no copy of the state, that read is the
// judge's start.
import { FileStateStore } from './file-state-store.ts';

const getRegistration = FileStateStore.prototype.getRegistration;
let failed = false;
FileStateStore.prototype.getRegistration = function (this: FileStateStore) {
  if (failed) return getRegistration.call(this);
  failed = true;
  return Promise.reject(Object.assign(new Error('a read that failed'), { code: 'EIO' }));
};
