/**
 * The media worker's entry point (worker.ts is the worker).
 *
 *   node main.ts              the worker
 *   node main.ts --self-test  only the self-test (selftest.ts): prints its result, exits 0 when
 *                             a job's parsers can be confined and can render a PDF so, 1 when
 *                             not. With --landlock-abi=1 after it, the helper uses Landlock's
 *                             first version only, whatever the kernel has.
 *
 * Environment: MEDIA_JOBS_DIR (the job directory, /jobs) and MEDIA_DOCUMENTS_ENABLED ("true"
 * switches PDF documents on; anything else is off). No credential of any kind.
 */
import { CONFINE_HELPER } from './confine.ts';
import { createWorker } from './worker.ts';

function log(event: string, fields: Record<string, unknown> = {}): void {
  // One JSON object per line.
  process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), event, ...fields })}\n`);
}

const worker = createWorker({
  jobsDir: process.env['MEDIA_JOBS_DIR'] ?? '/jobs',
  documents: process.env['MEDIA_DOCUMENTS_ENABLED'] === 'true',
  helper: CONFINE_HELPER,
  log,
});

async function main(): Promise<void> {
  if (process.argv.includes('--self-test')) {
    const held = /^--landlock-abi=([1-9])$/.exec(process.argv.at(-1) ?? '')?.[1];
    const test = await worker.selfTest(held === undefined ? null : Number(held));
    process.exit(test.confined && test.documents ? 0 : 1);
  }
  const stopping = new AbortController();
  process.on('SIGTERM', () => stopping.abort());
  process.on('SIGINT', () => stopping.abort());
  await worker.run(stopping.signal);
}

void main().catch((error: unknown) => {
  log('worker_crashed', {
    error: error instanceof Error ? error.message.slice(0, 200) : 'unknown',
  });
  process.exit(1);
});
