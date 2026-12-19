/**
 * The worker thread of ./wayfinding-check.ts: runs one job of ./wayfinding-documents.ts on the
 * text it was started with, posts the result once, and ends. It reads nothing else and writes
 * nothing anywhere: no database, no file, no log.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { checkImportText, derivePublicText } from './wayfinding-documents.ts';
import type { WayfindingCheckJob } from './wayfinding-check.ts';

const job = workerData as WayfindingCheckJob;
parentPort?.postMessage(
  job.kind === 'import' ? checkImportText(job.text) : derivePublicText(job.text),
);
