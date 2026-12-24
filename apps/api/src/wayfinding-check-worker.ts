/**
 * The worker thread of ./wayfinding-check.ts: runs one job of ./wayfinding-documents.ts on the
 * text it was started with, posts the result once, and ends. It reads nothing else and writes
 * nothing anywhere: no database, no file, no log.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { checkClosureText, checkImportText, derivePublicText } from './wayfinding-documents.ts';
import type { WayfindingCheckJob } from './wayfinding-check.ts';

const job = workerData as WayfindingCheckJob;
function run(): unknown {
  switch (job.kind) {
    case 'import':
      return checkImportText(job.text);
    case 'publish':
      return derivePublicText(job.text, job.published);
    case 'closure':
      return checkClosureText(job.text, job.check);
  }
}
parentPort?.postMessage(run());
