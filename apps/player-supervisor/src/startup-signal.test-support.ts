// Preloaded only for the two tests that send SIGTERM during startup. Delay opening the state
// store until Node dispatches SIGTERM. All signal listeners run before the open resumes,
// including main's handler that remembers the signal.
import { once } from 'node:events';
import { FileStateStore } from './file-state-store.ts';

const sigterm = once(process, 'SIGTERM');
const openState = FileStateStore.open;
FileStateStore.open = async (dir, options) => {
  await sigterm;
  return openState(dir, options);
};
