/**
 * A customer with many plays beside another with many more (docs/customer-deletion-design.md
 * section 13). It proves the rounds and the clean-up; the times it prints are for people, and it
 * sets no limit on them.
 */
import { connectMigrator, type MigratorPool } from '@tinnox/db/migrate';
import type pg from 'pg';
import { afterAll, beforeAll, expect, it, onTestFinished, vi } from 'vitest';
import {
  administrator,
  caseOf,
  countsOf,
  deletionRows,
  fullOrg,
  orgDelete,
  person,
  plays,
  serverLine,
  snapshot,
  startNow,
  type FullOrg,
} from './org-delete.test-support.ts';
import { migratorUrl } from './support.ts';

const EACH = 50;
const BATCHES = { target: 2_000, other: 4_000 };
const PUBLICATIONS = 300;
const REGISTRATIONS = 25;

let pool: MigratorPool;
let admin: pg.Client;
let target: FullOrg;
let other: FullOrg;

beforeAll(async () => {
  pool = await connectMigrator(migratorUrl(), { applicationName: 'tinnox-org-delete' });
  admin = await administrator();
  target = await fullOrg(admin, 'Many plays');
  other = await fullOrg(admin, 'More plays of another');
  await plays(admin, target, BATCHES.target, EACH);
  await plays(admin, other, BATCHES.other, EACH);
  await admin.query(
    `INSERT INTO publication (id, org_id, display_id, playlist_id, manifest, idempotency_key, created_by)
     SELECT n.id, p.org_id, p.display_id, p.playlist_id,
            jsonb_set(p.manifest, '{publicationId}', to_jsonb(n.id::text)), 'many-' || n.id, p.created_by
     FROM publication p,
          (SELECT gen_random_uuid() AS id FROM generate_series(1, $2)) n
     WHERE p.id = $1`,
    [target.publicationId, PUBLICATIONS],
  );
  await admin.query(
    `INSERT INTO player_registration (org_id, display_id, token_hash, revoked_at, revoked_reason)
     SELECT $1, $2, sha256(gen_random_uuid()::text::bytea), now(), 'operator'
     FROM generate_series(1, $3)`,
    [target.orgId, target.displayId, REGISTRATIONS],
  );
  await startNow(pool, target);
}, 300_000);
afterAll(async () => {
  await admin.end();
  await pool.end();
});

it('goes in rounds, each with its own audit row, and leaves the other customer its plays', async () => {
  const left = async (org: FullOrg): Promise<number> =>
    (
      await admin.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM play_record WHERE org_id = $1',
        [org.orgId],
      )
    ).rows[0]?.n ?? -1;
  const beside = await left(other);
  const began = Date.now();
  const at: [string, number][] = [];
  const desk = person(target, {
    onLine: (line) => {
      at.push([line, Date.now() - began]);
    },
  });
  await orgDelete(
    pool,
    desk,
    'run',
    ...caseOf(target),
    '--files-result',
    await serverLine(admin, target),
  );

  const steps = (await deletionRows(admin, target.orgId)).map(({ detail }) => detail);
  const rounds = steps.filter(({ step }) => step === 'plays');
  expect(rounds.length).toBeGreaterThanOrEqual(BATCHES.target / 500);
  expect(rounds.reduce((sum, { count }) => sum + Number(count), 0)).toBeGreaterThanOrEqual(
    BATCHES.target * (EACH + 1),
  );
  const counts = countsOf(await snapshot(admin, target.orgId));
  expect(counts).toMatchObject({
    play_record: 0,
    play_batch: 0,
    publication: 0,
    player_registration: 0,
  });
  expect(await left(other)).toBe(beside);
  // The clean-up ran: no deleted row of the plays is left in the way of the next steps.
  expect(desk.printed.join('\n')).not.toMatch(/deleted rows still stand/);
  console.info(at.map(([line, ms]) => `${String(ms).padStart(7)} ms  ${line}`).join('\n'));
}, 300_000);

/**
 * A customer's deletion beside a transaction that was open before it, which holds the deleted rows
 * back from VACUUM. Gives the customer's play rows, what the command said of them and how often
 * it cleaned up.
 */
async function besideOldTransaction(label: string, release: 'after the first' | 'never') {
  const org = await fullOrg(admin, label);
  await plays(admin, org, 1, EACH);
  await startNow(pool, org);
  const number = async (text: string, values: unknown[] = []): Promise<number> =>
    (await admin.query<{ n: number }>(text, values)).rows[0]?.n ?? -1;
  const rows = await number(
    `SELECT ((SELECT count(*) FROM play_record WHERE org_id = $1)
           + (SELECT count(*) FROM play_batch WHERE org_id = $1))::int AS n`,
    [org.orgId],
  );
  const cleanUps = () =>
    number(`SELECT vacuum_count::int AS n FROM pg_stat_user_tables
            WHERE relid = 'public.play_record'::regclass`);
  const before = await cleanUps();
  const line = await serverLine(admin, org);

  const old = await administrator();
  onTestFinished(() => old.end());
  await old.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  await old.query('SELECT 1');
  const [printed] = await Promise.all([
    orgDelete(pool, person(org), 'run', ...caseOf(org), '--files-result', line),
    release === 'never'
      ? null
      : vi
          .waitFor(async () => expect(await cleanUps()).toBeGreaterThan(before), 60_000)
          .then(() => old.query('COMMIT')),
  ]);
  expect(printed.at(-1)).toMatch(/^Next: accounts\./);
  const warnings = printed.filter((text) => text.includes('deleted rows still stand'));
  return { rows, warnings, cleanUps: (await cleanUps()) - before };
}

it('cleans up again when an old transaction ends meanwhile, and says nothing', async () => {
  const { warnings, cleanUps } = await besideOldTransaction('Held a moment', 'after the first');
  expect(warnings).toEqual([]);
  expect(cleanUps).toBeGreaterThan(1);
}, 120_000);

it('says how many rows are left when an old transaction stays open, and carries on', async () => {
  const { rows, warnings, cleanUps } = await besideOldTransaction('Held all along', 'never');
  expect(rows).toBeGreaterThan(EACH);
  expect(warnings).toEqual([
    expect.stringMatching(`^${String(rows)} deleted rows still stand`) as string,
  ]);
  expect(cleanUps).toBeGreaterThan(1);
}, 120_000);
