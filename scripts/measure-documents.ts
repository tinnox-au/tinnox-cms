// Measures how long the media worker takes to turn a PDF into page images (CMS-17,
// docs/portal-v2/stage-c-documents.md section 4.1: "Step 2 of the build measures the time with
// a text PDF, a photo brochure and a slide export on the worker's limits"). It runs the real
// worker image under the isolation and limits of its compose service (768 MB, one CPU), with
// documents switched on, on three documents of `pages` pages each, and prints each job's time
// as the worker's own log gives it.
//
// Needs Docker, the worker image (TINNOX_WORKER_IMAGE, or the compose build's name) and the
// sample files (npm run fixtures).
//   node scripts/measure-documents.ts [pages]      (50 when not given)
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { repoRoot } from './lib/env.ts';
import { photoPdf, slidesPdf, textPdf } from './lib/pdf-fixtures.ts';
import {
  DEVELOPMENT_COMPOSE_FILE,
  renderedWorkerService,
  workerRunArgs,
} from './lib/worker-runtime-check.ts';

const pages = Number(process.argv[2] ?? '50');
if (!Number.isInteger(pages) || pages < 1 || pages > 200) {
  process.stderr.write('usage: node scripts/measure-documents.ts [pages, 1 to 200]\n');
  process.exit(2);
}
const WORKER_IMAGE = process.env['TINNOX_WORKER_IMAGE'] ?? 'tinnox-cms-media-worker:m0';
const fixtures = join(repoRoot, 'apps', 'api', 'test-fixtures', 'out');
const photos = [1, 2, 3, 4].map((n) => {
  const path = join(fixtures, `photo-${n}.jpg`);
  if (!existsSync(path)) {
    process.stderr.write('the sample files are missing: run "npm run fixtures" first\n');
    process.exit(2);
  }
  return readFileSync(path);
});

const jobsDir = mkdtempSync(join(tmpdir(), 'tinnox-measure-'));
const inbox = join(jobsDir, 'inbox');
const outbox = join(jobsDir, 'outbox');
mkdirSync(inbox);
mkdirSync(outbox);
chmodSync(jobsDir, 0o755);
chmodSync(inbox, 0o755);
chmodSync(outbox, 0o1777);

const documents: [string, Buffer][] = [
  ['text (A4 portrait, 44 lines a page)', textPdf(pages)],
  ['slides (16:9, vector shapes and text)', slidesPdf(pages)],
  [
    'photo brochure (A4 landscape, a 2400 x 1600 photograph a page)',
    photoPdf(pages, (n) => ({
      jpeg: photos[(n - 1) % photos.length] ?? Buffer.alloc(0),
      width: 2400,
      height: 1600,
    })),
  ],
];
const jobs = documents.map(([label, bytes], index) => {
  const jobId = randomUUID();
  writeFileSync(join(inbox, jobId), bytes);
  chmodSync(join(inbox, jobId), 0o644);
  const spec = join(inbox, `${jobId}.json`);
  writeFileSync(
    spec,
    JSON.stringify({
      schemaVersion: 1,
      jobId,
      limits: {
        maxBytes: 200 * 1024 * 1024,
        maxImageSidePx: 8192,
        maxImagePixels: 40_000_000,
        maxVideoWidthPx: 3840,
        maxVideoHeightPx: 2160,
        maxVideoDurationMs: 600_000,
        maxDocumentPages: 200,
        // The worker's ceiling: a job over it is reported as such below.
        timeoutMs: 120_000,
      },
    }),
  );
  chmodSync(spec, 0o644);
  const at = new Date(Date.now() - 3_600_000 + index * 1000);
  utimesSync(spec, at, at);
  return { label, jobId, pdfBytes: bytes.length };
});

const container = execFileSync(
  'docker',
  [
    'run',
    '--detach',
    ...workerRunArgs(renderedWorkerService(repoRoot, DEVELOPMENT_COMPOSE_FILE), jobsDir, true),
    WORKER_IMAGE,
  ],
  { encoding: 'utf8' },
).trim();
try {
  const deadline = Date.now() + jobs.length * 130_000;
  while (
    Date.now() < deadline &&
    !jobs.every((job) => existsSync(join(outbox, `${job.jobId}.json`)))
  ) {
    await sleep(500);
  }
  const log = spawnSync('docker', ['logs', container], { encoding: 'utf8' }).stdout;
  const events = log
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  const text = (value: unknown, otherwise: string): string =>
    typeof value === 'string' || typeof value === 'number' ? String(value) : otherwise;
  const mode = events.find((event) => event['event'] === 'worker_mode');
  const host = spawnSync(
    'docker',
    ['version', '--format', '{{.Server.Arch}} {{.Server.KernelVersion}}'],
    { encoding: 'utf8' },
  ).stdout.trim();
  process.stdout.write(
    `worker image ${WORKER_IMAGE} on ${host}; ${text(mode?.['confinement'], 'unknown')}; ${pages} pages a document\n\n`,
  );
  for (const job of jobs) {
    const event = events.find((e) => e['jobId'] === job.jobId);
    const dir = join(outbox, `${job.jobId}.pages`);
    if (event?.['event'] !== 'job_accepted' || !existsSync(dir)) {
      process.stdout.write(
        `${job.label}: NOT converted (${text(event?.['errorCode'], 'no verdict')}, after ${text(event?.['ms'], '?')} ms)\n`,
      );
      continue;
    }
    const ms = Number(event['ms']);
    const sizes = readdirSync(dir)
      .filter((name) => /^page-[0-9]{3}\.jpg$/.test(name))
      .map((name) => statSync(join(dir, name)).size);
    const total = sizes.reduce((sum, size) => sum + size, 0);
    process.stdout.write(
      `${job.label}:\n` +
        `  ${(ms / 1000).toFixed(1)} s in all, ${(ms / pages / 1000).toFixed(2)} s a page\n` +
        `  PDF ${(job.pdfBytes / 1e6).toFixed(1)} MB; pages ${(total / 1e6).toFixed(1)} MB in all, ` +
        `${(total / sizes.length / 1e6).toFixed(2)} MB a page, largest ${(Math.max(...sizes) / 1e6).toFixed(2)} MB\n`,
    );
  }
} finally {
  execFileSync('docker', ['rm', '--force', container], { stdio: 'ignore' });
  rmSync(jobsDir, { recursive: true, force: true });
}
