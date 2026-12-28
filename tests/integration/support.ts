/**
 * Support for the repository-level integration and security-boundary tests.
 * The application under test is the real one (apps/api buildApp on a real listener,
 * real PostgreSQL as the runtime role tinnox_app); the harness itself lives next to
 * the API (apps/api/test/support.ts) and is re-exported here.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import pg from 'pg';
import { asMigratorIn, createOrg, fixtureLicenceNumber } from '@tinnox/api/test-support';
import type { Operator, PairedPlayer, TestApp, TestOrg } from '@tinnox/api/test-support';
import { unjudgedSql } from '@tinnox/db/testing';
import {
  DEVELOPMENT_COMPOSE_FILE,
  renderedWorkerService,
  workerRunArgs,
  type ComposeService,
} from '../../scripts/lib/worker-runtime-check.ts';

export * from '@tinnox/api/test-support';

export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const fixturesDir = join(repoRoot, 'apps', 'api', 'test-fixtures', 'out');
export const WORKER_IMAGE = process.env['TINNOX_WORKER_IMAGE'] ?? 'tinnox-cms-media-worker:m0';

function need(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set`);
  return value;
}

/** Connection string of the integration-test database for role tinnox_migrator. */
export function migratorUrl(): string {
  return need('TEST_DATABASE_MIGRATOR_URL');
}

/**
 * One connection as the runtime role, with no organisation context unless a test sets one. For
 * SQL the test writes itself, and `why` says what it is: the connection's name tells the
 * audit-debt guard of the test database that this is not product code, so a write here owes no
 * audit row. Never a route's or a job's own call.
 */
export async function appClient(why: string): Promise<pg.Client> {
  const client = new pg.Client({
    connectionString: need('TEST_DATABASE_URL'),
    application_name: unjudgedSql(why),
  });
  await client.connect();
  return client;
}

/** Arranging only: runs one statement as the owner of the security functions (bypasses row-level security). */
export async function arrangeAsDefiner(text: string, values: readonly unknown[]): Promise<void> {
  const client = new pg.Client({ connectionString: need('TEST_DATABASE_MIGRATOR_URL') });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE tinnox_definer');
    await client.query(text, [...values]);
    await client.query('COMMIT');
  } finally {
    await client.end();
  }
}

export interface Pairing {
  readonly pairingId: string;
  readonly code: string;
  readonly pollingToken: string;
  readonly expiresAt: string;
}

export async function newPairing(t: TestApp): Promise<Pairing> {
  const response = await fetch(`${t.url}/player/pairing`, { method: 'POST' });
  if (response.status !== 201) throw new Error(`pairing create failed: ${response.status}`);
  return (await response.json()) as Pairing;
}

export function pollPairing(t: TestApp, pairing: Pairing): Promise<Response> {
  return fetch(`${t.url}/player/pairing/${pairing.pairingId}`, {
    headers: { authorization: `Bearer ${pairing.pollingToken}` },
  });
}

export function heartbeatBody(
  displayId: string,
  seq: number,
  fields: Record<string, unknown> = {},
): string {
  return JSON.stringify({
    schemaVersion: 1,
    seq,
    sentAt: new Date().toISOString(),
    displayId,
    downloadedPublicationId: null,
    activePublicationId: null,
    activeItemIndex: null,
    playerState: 'idle',
    staging: null,
    errors: [],
    player: { version: 'integration-test', storagePersisted: null, online: true },
    ...fields,
  });
}

export function sendHeartbeat(t: TestApp, player: PairedPlayer, body: string): Promise<Response> {
  return fetch(`${t.url}/player/heartbeat`, {
    method: 'POST',
    headers: { ...player.headers, 'content-type': 'application/json' },
    body,
  });
}

/**
 * Sends one play record of the first item of `publicationId`, ended 20 seconds ago, as a batch
 * with an id of its own (POST /player/plays, CMS-16).
 */
export function sendPlayRecord(
  t: TestApp,
  player: PairedPlayer,
  publicationId: string,
): Promise<Response> {
  return fetch(`${t.url}/player/plays`, {
    method: 'POST',
    headers: { ...player.headers, 'content-type': 'application/json' },
    body: JSON.stringify({
      schemaVersion: 1,
      batchId: randomUUID(),
      sentAt: new Date().toISOString(),
      lost: 0,
      records: [
        {
          publicationId,
          itemIndex: 0,
          zone: 0,
          endedAt: new Date(Date.now() - 20_000).toISOString(),
          durationMs: 5000,
          plays: 1,
          end: 'completed',
          obscured: 'none',
          clock: 'server',
        },
      ],
    }),
  });
}

export function requestMediaUrls(
  t: TestApp,
  player: PairedPlayer,
  publicationId: string,
  assetIds: readonly string[],
): Promise<Response> {
  return fetch(`${t.url}/player/media-urls`, {
    method: 'POST',
    headers: { ...player.headers, 'content-type': 'application/json' },
    body: JSON.stringify({ publicationId, assetIds }),
  });
}

/** Adds an address to the operator's alert list; its confirmation e-mail lands in `t.sentMail`. */
export function addAlertAddress(operator: Operator, email: string): Promise<Response> {
  return operator.fetch('/api/alert-recipients', { method: 'POST', json: { email } });
}

/** Posts a confirmation token as the address's owner does: with no session. */
export function confirmAlertAddress(t: TestApp, token: string): Promise<Response> {
  return fetch(`${t.url}/api/alert-recipients/confirm`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token }),
  });
}

/** The token of the newest confirmation e-mail. */
export function lastConfirmationToken(t: TestApp): string {
  const match = /\/alerts\/confirm#([A-Za-z0-9_-]{43})/.exec(t.sentMail.at(-1)?.text ?? '');
  if (match?.[1] === undefined) throw new Error('no confirmation e-mail');
  return match[1];
}

/** A licence contact that has been sent a confirmation link: its id and the link's token. */
export interface LinkedLicenceContact {
  readonly id: string;
  readonly token: string;
}

/**
 * Arranging only: a licence contact with one confirmation link out, as its two writers leave it
 * (docs/licence-email-phase-design.md sections 3.1 and 3.2): TINNOX's staff tool records the
 * address, unconfirmed, and the notice job stores the hash and expiry of the link it sends,
 * counted in the same statement. Written as the migrator inside the organisation. The link
 * expires at `expiresAt`: 14 days from now unless a test says otherwise.
 */
export async function licenceContactWithLink(
  org: TestOrg,
  email: string,
  expiresAt: Date = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
): Promise<LinkedLicenceContact> {
  const token = randomBytes(32).toString('base64url');
  let id = '';
  await asMigratorIn(org.orgId, async (migrator) => {
    const added = await migrator.query<{ id: string }>(
      'INSERT INTO licence_contact (org_id, email) VALUES ($1, $2) RETURNING id',
      [org.orgId, email],
    );
    id = added.rows[0]?.id ?? '';
    await migrator.query(
      `UPDATE licence_contact
       SET confirm_token_hash = $2, confirm_expires_at = $3, confirm_links = confirm_links + 1
       WHERE id = $1`,
      [id, createHash('sha256').update(token).digest(), expiresAt],
    );
  });
  return { id, token };
}

/**
 * Arranging only: a licence contact as TINNOX's staff tool records it, with no link, and already
 * confirmed at `confirmedAt` when one is given. Written as the migrator inside the organisation.
 */
export async function licenceContact(
  org: TestOrg,
  email: string,
  confirmedAt: Date | null = null,
): Promise<string> {
  let id = '';
  await asMigratorIn(org.orgId, async (migrator) => {
    const added = await migrator.query<{ id: string }>(
      'INSERT INTO licence_contact (org_id, email, confirmed_at) VALUES ($1, $2, $3) RETURNING id',
      [org.orgId, email, confirmedAt],
    );
    id = added.rows[0]?.id ?? '';
  });
  return id;
}

/**
 * Arranging only: an organisation whose one licence, of 30 days, ended at `endedAt`, so it has
 * been locked since then. Written as the migrator, like createOrg's own fixture licence.
 */
export async function lockedOrg(name: string, endedAt: Date): Promise<TestOrg> {
  const org = await createOrg(name, { tryOut: true });
  await asMigratorIn(org.orgId, (migrator) =>
    migrator.query(
      `INSERT INTO licence_grant
         (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref, created_by)
       VALUES ($1, $2, 'custom', 5, $3::timestamptz - interval '30 days', $3, 'staff_exception',
               'api-test-fixture', 'api-test')`,
      [org.orgId, fixtureLicenceNumber(), endedAt],
    ),
  );
  return org;
}

/** Posts a licence contact's confirmation token as the address's owner does: with no session. */
export function confirmLicenceContact(t: TestApp, token: string): Promise<Response> {
  return fetch(`${t.url}/api/licence-contacts/confirm`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token }),
  });
}

/**
 * The worker service of a compose file (from the repository root), as Docker Compose renders
 * it (renderedWorkerService of scripts/lib/worker-runtime-check.ts, which says why when Compose
 * cannot render it).
 */
export function composeWorkerService(file: string): ComposeService {
  return renderedWorkerService(repoRoot, file);
}

/**
 * The options of `docker run` that start the worker on `jobsDir` with the isolation of its
 * service in infra/docker-compose.yml, read from that file each time (OTH-15): the compose file
 * is the one place it is written. `documents` switches PDF documents on in that container
 * (MEDIA_DOCUMENTS_ENABLED, CMS-17), which the compose file leaves to its environment.
 */
export function workerContainerArgs(jobsDir: string, documents = false): string[] {
  return workerRunArgs(composeWorkerService(DEVELOPMENT_COMPOSE_FILE), jobsDir, documents);
}

/**
 * Starts the real validation worker image on the test application's job directory, with
 * the isolation of infra/docker-compose.yml. Returns a function that removes it.
 */
export function startWorkerContainer(t: TestApp): () => void {
  // mkdtemp makes the parent 0700; the worker (uid 10001) must be able to enter it on Linux.
  chmodSync(dirname(t.jobsDir), 0o755);
  chmodSync(t.jobsDir, 0o755);
  const id = execFileSync(
    'docker',
    ['run', '--detach', '--rm', ...workerContainerArgs(t.jobsDir), WORKER_IMAGE],
    { encoding: 'utf8' },
  ).trim();
  return () => {
    execFileSync('docker', ['rm', '--force', id], { stdio: 'ignore' });
  };
}

/** Lets the API ingest worker verdicts until the media leaves `processing`. */
export async function waitForVerdict(
  t: TestApp,
  operator: { fetch(path: string): Promise<Response> },
  mediaId: string,
  timeoutMs = 60_000,
): Promise<{ status: string; errorCode: string | null; codec: string | null; kind: string }> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    await t.ctx.media.tick();
    const media = (await (await operator.fetch(`/api/media/${mediaId}`)).json()) as {
      status: string;
      errorCode: string | null;
      codec: string | null;
      kind: string;
    };
    if (media.status !== 'processing') return media;
    if (Date.now() > deadline) throw new Error(`media ${mediaId} is still processing`);
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
}

/** A TCP port on loopback that nothing listens on at the moment of asking. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => {
        resolve(port);
      });
    });
  });
}

/**
 * Runs a real entry point of the API (`src/main.ts`, `src/alerts-once.ts`) with `args` as a child
 * process with exactly `env` (and PATH) as its environment, and resolves with its exit code and output.
 * The entry point also reads the names it knows from the root `.env`, where `env` does not set
 * them (runtimeEnv in apps/api/src/config.ts). Rejects if it is still running after 20 s: every
 * caller expects it to refuse and exit.
 */
export function runApiEntryPoint(
  script: string,
  env: Record<string, string>,
  args: readonly string[] = [],
): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', script, ...args], {
      cwd: join(repoRoot, 'apps', 'api'),
      env: { PATH: process.env['PATH'] ?? '', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString('utf8')));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString('utf8')));
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${script} kept running with an unacceptable configuration:\n${output}`));
    }, 20_000);
    // 'close', not 'exit': it comes after stdout and stderr are drained, and the refusal the
    // callers assert on is the last thing the entry point prints before it exits (E2E-4).
    child.once('close', (code) => {
      clearTimeout(timer);
      resolve({ code, output });
    });
  });
}

/**
 * Runs the real API (`src/main.ts`) as runApiEntryPoint does, until its output holds every one of
 * `lines`, then asks it to shut down, and resolves with its exit code and output. Rejects if a
 * line is still missing after 20 s, or if it exits before that. The shutdown has 20 s of its own.
 */
export function runApiUntil(
  lines: readonly string[],
  env: Record<string, string>,
): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
      cwd: join(repoRoot, 'apps', 'api'),
      env: { PATH: process.env['PATH'] ?? '', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let seen = false;
    const read = (chunk: Buffer): void => {
      output += chunk.toString('utf8');
      if (seen || !lines.every((line) => output.includes(line))) return;
      seen = true;
      timer.refresh();
      child.kill('SIGTERM');
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    const timer = setTimeout(() => child.kill('SIGKILL'), 20_000);
    child.once('close', (code) => {
      clearTimeout(timer);
      if (seen) resolve({ code, output });
      else reject(new Error(`the API ended before it logged every line:\n${output}`));
    });
  });
}

/** True when something answers HTTP on the loopback port. */
export async function listening(port: number): Promise<boolean> {
  try {
    await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(500) });
    return true;
  } catch {
    return false;
  }
}

/**
 * The root `.env` (the generated development configuration), or nothing when it is missing.
 * It holds the administrator credentials too: give an entry point `apiEnvironment` of it.
 */
export function developmentEnv(): Record<string, string> {
  const envFile = join(repoRoot, '.env');
  return existsSync(envFile)
    ? (parseEnv(readFileSync(envFile, 'utf8')) as Record<string, string>)
    : {};
}
