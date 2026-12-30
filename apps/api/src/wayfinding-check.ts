/**
 * Runs the wayfinding checker off the API's event loop (CMS-116; docs/wayfinding-plan.md section
 * 7.3, item 6): each import, publish and closure checks its document in a worker thread of its own,
 * with a time budget and a memory ceiling, before any transaction opens. The checker counts its
 * own work and stops at the format's limits (packages/domain/src/wayfinding-check-v2.ts, about
 * 0.6 s on a laptop at the worst), so the budget is a second fence, not the first.
 *
 * At most CHECKS_AT_ONCE run in one API process, and at most one per organisation, so that one
 * organisation's imports cannot take every slot from the others (finding 4 of the step 2.2
 * review); another request then gets 503 with a short Retry-After, as a lock timeout does. The
 * worker is started for the job and ended after it, so nothing of one member's map stays in a
 * thread another member's job uses.
 */
import { WAYFINDING_V2_LIMITS, type ApiErrorDetail } from '@tinnox/contracts';
import { Worker } from 'node:worker_threads';
import { HttpError } from './errors.ts';
import { createInFlightLimit } from './in-flight.ts';
import type {
  WayfindingClosureCheck,
  WayfindingClosureResult,
  WayfindingDocumentRefusal,
  WayfindingImportResult,
  WayfindingPublishAgainst,
  WayfindingPublishResult,
} from './wayfinding-documents.ts';

/** One job of the worker: the text it reads and what it does with it. */
export type WayfindingCheckJob =
  | { readonly kind: 'import'; readonly text: string }
  | { readonly kind: 'publish'; readonly text: string; readonly against: WayfindingPublishAgainst }
  | { readonly kind: 'closure'; readonly text: string; readonly check: WayfindingClosureCheck };

/** How long one check may take before its worker is ended. */
export const CHECK_TIME_BUDGET_MS = 20_000;
/** Checks running at once in one API process. */
export const CHECKS_AT_ONCE = 2;
/** Checks running at once for one organisation, in one API process. */
export const CHECKS_PER_ORG = 1;
/** The heap a worker may use: an 8 MiB document parses to a few hundred megabytes at most. */
const WORKER_HEAP_MB = 768;

const running = createInFlightLimit(CHECKS_AT_ONCE);
const runningForOrg = createInFlightLimit(CHECKS_PER_ORG);
const WORKER_URL = new URL('./wayfinding-check-worker.ts', import.meta.url);

const busy = (message: string): HttpError =>
  new HttpError('service_unavailable', message, { headers: { 'retry-after': '5' } });

/** What a check that could not finish answers: the time ran out, or the worker failed. */
const unfinished = (): HttpError =>
  new HttpError(
    'service_unavailable',
    'The map could not be checked in time. Try again, or import a smaller map.',
  );

function runInWorker(job: WayfindingCheckJob): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_URL, {
      workerData: job,
      resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_MB },
      // The worker needs no environment: nothing of the API's configuration reaches it.
      env: {},
      stdout: false,
      stderr: false,
    });
    let settled = false;
    const finish = (outcome: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      outcome();
      void worker.terminate();
    };
    const timer = setTimeout(() => {
      finish(() => reject(unfinished()));
    }, CHECK_TIME_BUDGET_MS);
    worker.once('message', (result: unknown) => finish(() => resolve(result)));
    worker.once('error', () => finish(() => reject(unfinished())));
    worker.once('exit', () => finish(() => reject(unfinished())));
  });
}

/**
 * Runs `job` for the organisation `orgId` in a worker. Throws 503 when that organisation already
 * has a check running, when CHECKS_AT_ONCE are already running, or when the check did not finish
 * within its budget; never logs the text or a finding.
 */
async function check(orgId: string, job: WayfindingCheckJob): Promise<unknown> {
  const releaseOrg = runningForOrg.acquire(orgId);
  if (releaseOrg === null) {
    throw busy('Another map of this organisation is being checked. Try again in a moment.');
  }
  try {
    const release = running.acquire('all');
    if (release === null) throw busy('Other maps are being checked. Try again in a moment.');
    try {
      return await runInWorker(job);
    } finally {
      release();
    }
  } finally {
    releaseOrg();
  }
}

/** Checks an import's text (./wayfinding-documents.ts, checkImportText) in a worker. */
export async function checkImportInWorker(
  orgId: string,
  text: string,
): Promise<WayfindingImportResult> {
  return (await check(orgId, { kind: 'import', text })) as WayfindingImportResult;
}

/** Checks a stored document again, derives its public part and compares it (`against`). */
export async function derivePublicInWorker(
  orgId: string,
  text: string,
  against: WayfindingPublishAgainst,
): Promise<WayfindingPublishResult> {
  return (await check(orgId, { kind: 'publish', text, against })) as WayfindingPublishResult;
}

/** Finds what a closure names in a public document, and what it cuts off, in a worker. */
export async function checkClosureInWorker(
  orgId: string,
  text: string,
  closure: WayfindingClosureCheck,
): Promise<WayfindingClosureResult> {
  return (await check(orgId, {
    kind: 'closure',
    text,
    check: closure,
  })) as WayfindingClosureResult;
}

/** What a check that refused a document answers as details: the checker's findings, or the one reason. */
export function refusedDocumentDetails(refusal: WayfindingDocumentRefusal): ApiErrorDetail[] {
  if (refusal.reason === 'faults') {
    return refusal.faults.map((fault) => ({ path: fault.path, message: fault.message }));
  }
  const message = {
    not_json: 'The file is not JSON. Export the map again from the tool that made it.',
    too_deep: 'The file nests deeper than any map does. Export the map again.',
    too_large: `The map is larger than ${String(WAYFINDING_V2_LIMITS.maxDocumentBytes / 1024 / 1024)} MiB once checked.`,
  }[refusal.reason];
  return [{ path: 'document', message }];
}
