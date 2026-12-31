/**
 * scripts/seed.ts run for real, as a child process the way `npm run db:seed` and the e2e
 * setup run it. It connects through connectMigrator, so before it writes it refuses a
 * connection whose session does not act as tinnox_migrator (session_user and current_user;
 * poteto adoption plan, D4), and it writes each organisation in one changeOrgAsMigrator
 * transaction under seedStatement(), with no audit row (development_seed; D25, step 20). Each
 * organisation then gets one licence through licence-grant's own code, with its org.licence_grant
 * audit row (docs/licence-phase-1-build-spec.md section 8): the development_seed exemption does
 * not cover licences.
 *
 * Each case uses this run's own tinnox_seedcheck_test (scratchDatabase), never the shared
 * integration-test database: the seed's organisation ids are fixed and membership.oidc_sub is
 * unique, so its rows would outlive this file there. The subjects are fresh for each run.
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  LicenceContactSetAuditDetailSchema,
  LicenceGrantAuditDetailSchema,
} from '@tinnox/contracts';
import { connectMigrator, runMigrations } from '@tinnox/db/migrate';
import { licenceStateOf } from '@tinnox/domain';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { IdpDirectory } from '../../scripts/lib/idp.ts';
import { licenceEnd } from '../../scripts/lib/provision.ts';
import { scratchDatabase } from '../support/scratch-database.ts';
import { repoRoot } from './support.ts';

const SEED_DB = scratchDatabase('tinnox_seedcheck_test');
/** The seed's fixed organisation ids (scripts/seed.ts, SEED). */
const PRIMARY_ORG = '10000000-0000-4000-8000-000000000001';
const SECOND_ORG = '20000000-0000-4000-8000-000000000001';
/**
 * The end of the seeded licences: the end of 30 June 2036 in Sydney (AEST, UTC+10), as
 * SEED_LICENCE_UNTIL of scripts/seed.ts names it. Fixed, never taken from the day of a run, or a
 * re-run on a later day would differ from what is written.
 */
const SEED_LICENCE_ENDS = new Date('2036-06-30T14:00:00.000Z');

function need(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set`);
  return value;
}

/** The integration migrator login, pointed at the seed's own database. */
function migratorUrl(): URL {
  const url = new URL(need('TEST_DATABASE_MIGRATOR_URL'));
  url.pathname = `/${SEED_DB}`;
  return url;
}

function superuserUrl(database: string): URL {
  const url = migratorUrl();
  url.username = 'postgres';
  url.password = encodeURIComponent(need('POSTGRES_SUPERUSER_PASSWORD'));
  url.pathname = `/${database}`;
  return url;
}

/** Runs `sql` as the cluster superuser, the only role that may create a database. */
async function asSuperuser(...statements: string[]): Promise<void> {
  const client = new pg.Client({ connectionString: superuserUrl('postgres').toString() });
  await client.connect();
  try {
    for (const sql of statements) await client.query(sql);
  } finally {
    await client.end();
  }
}

/** Fresh subjects for every seeded member, so a run never meets another run's rows. */
function subjects(): Record<string, string> {
  return Object.fromEntries(
    [
      'DEV_OPERATOR_OIDC_SUB',
      'DEV_ADMIN_OIDC_SUB',
      'DEV_EDITOR_OIDC_SUB',
      'DEV_VIEWER_OIDC_SUB',
      'DEV_SECOND_ORG_OIDC_SUB',
    ].map((name) => [name, `seed-${randomUUID()}`]),
  );
}

async function seed(
  login: string,
  env: Record<string, string>,
): Promise<{ code: number | undefined; stdout: string; stderr: string }> {
  return promisify(execFile)(
    join(repoRoot, 'node_modules', '.bin', 'tsx'),
    ['scripts/seed.ts', '--second-org'],
    { cwd: repoRoot, env: { ...process.env, ...env, DATABASE_MIGRATOR_URL: login } },
  ).then(
    ({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
    (error: { code?: number; stdout?: string; stderr?: string }) => ({
      code: error.code,
      stdout: error.stdout ?? '',
      stderr: error.stderr ?? '',
    }),
  );
}

interface SeededRows {
  readonly orgs: number;
  readonly sites: number;
  readonly members: number;
  readonly audits: number;
  readonly licences: number;
  readonly contacts: number;
}

/**
 * Counts the seed's rows as the superuser, who bypasses row-level security. The audit rows are
 * every row of this database's audit_event, scoped or not: the seed's organisations write none
 * (development_seed, kept as built at step 20); only its licences and their contacts do, and nothing
 * else writes here.
 */
async function seededRows(): Promise<SeededRows> {
  const client = new pg.Client({ connectionString: superuserUrl(SEED_DB).toString() });
  await client.connect();
  try {
    const { rows } = await client.query<SeededRows>(
      `SELECT (SELECT count(*)::int FROM organization WHERE id = ANY($1)) AS orgs,
              (SELECT count(*)::int FROM site WHERE org_id = ANY($1)) AS sites,
              (SELECT count(*)::int FROM membership WHERE org_id = ANY($1)) AS members,
              (SELECT count(*)::int FROM audit_event) AS audits,
              (SELECT count(*)::int FROM licence_grant WHERE org_id = ANY($1)) AS licences,
              (SELECT count(*)::int FROM licence_contact WHERE org_id = ANY($1)) AS contacts`,
      [[PRIMARY_ORG, SECOND_ORG]],
    );
    return rows[0] ?? { orgs: -1, sites: -1, members: -1, audits: -1, licences: -1, contacts: -1 };
  } finally {
    await client.end();
  }
}

interface SeededMember {
  readonly org_id: string | undefined;
  readonly oidc_sub: string | undefined;
  readonly role: string | undefined;
}

function bySubject(a: SeededMember, b: SeededMember): number {
  return (a.oidc_sub ?? '').localeCompare(b.oidc_sub ?? '');
}

async function seededMembers(): Promise<SeededMember[]> {
  const client = new pg.Client({ connectionString: superuserUrl(SEED_DB).toString() });
  await client.connect();
  try {
    const { rows } = await client.query<SeededMember>(
      'SELECT org_id, oidc_sub, role FROM membership WHERE org_id = ANY($1)',
      [[PRIMARY_ORG, SECOND_ORG]],
    );
    return rows.sort(bySubject);
  } finally {
    await client.end();
  }
}

/** Every licence contact of the seeded organisations: its address and when it was confirmed. */
async function seededContacts(): Promise<[string, string, Date | null][]> {
  const client = new pg.Client({ connectionString: superuserUrl(SEED_DB).toString() });
  await client.connect();
  try {
    const { rows } = await client.query<{
      org_id: string;
      email: string;
      confirmed_at: Date | null;
    }>(
      'SELECT org_id, email, confirmed_at FROM licence_contact WHERE org_id = ANY($1) ORDER BY org_id, email',
      [[PRIMARY_ORG, SECOND_ORG]],
    );
    return rows.map((row) => [row.org_id, row.email, row.confirmed_at]);
  } finally {
    await client.end();
  }
}

interface SeededLicence {
  readonly org_id: string;
  readonly licence_number: string;
  readonly screens: number;
  readonly starts_at: Date;
  readonly ends_at: Date;
  readonly request_ref: string;
  readonly now: Date;
}

/** Every licence of the seeded organisations, with the database's now() of the same statement. */
async function seededLicences(): Promise<SeededLicence[]> {
  const client = new pg.Client({ connectionString: superuserUrl(SEED_DB).toString() });
  await client.connect();
  try {
    const { rows } = await client.query<SeededLicence>(
      `SELECT org_id, licence_number, screens, starts_at, ends_at, request_ref, now() AS now
       FROM licence_grant WHERE org_id = ANY($1) ORDER BY org_id`,
      [[PRIMARY_ORG, SECOND_ORG]],
    );
    return rows;
  } finally {
    await client.end();
  }
}

interface SeededAudit {
  readonly org_id: string | null;
  readonly action: string;
  readonly object_id: string | null;
  readonly detail: unknown;
}

/** Every audit row of the database, which is the seed's alone. */
async function seededAudits(): Promise<SeededAudit[]> {
  const client = new pg.Client({ connectionString: superuserUrl(SEED_DB).toString() });
  await client.connect();
  try {
    const { rows } = await client.query<SeededAudit>(
      'SELECT org_id, action, object_id, detail FROM audit_event ORDER BY org_id, action',
    );
    return rows;
  } finally {
    await client.end();
  }
}

/** One statement in the seed's database as the superuser, who bypasses row-level security. */
async function inSeedDatabase(sql: string, values: unknown[]): Promise<void> {
  const client = new pg.Client({ connectionString: superuserUrl(SEED_DB).toString() });
  await client.connect();
  try {
    await client.query(sql, values);
  } finally {
    await client.end();
  }
}

/** The seeded subjects, the same for every run of the seed after the first case's refusals. */
const seededSubjects = subjects();

beforeAll(async () => {
  await asSuperuser(
    `DROP DATABASE IF EXISTS ${SEED_DB} WITH (FORCE)`,
    // Fixed identifier, same settings as tinnox_test in infra/postgres/init/01-roles.sh.
    `CREATE DATABASE ${SEED_DB} OWNER tinnox_migrator ENCODING 'UTF8'`,
    `REVOKE ALL ON DATABASE ${SEED_DB} FROM PUBLIC`,
    `GRANT CONNECT ON DATABASE ${SEED_DB} TO tinnox_app`,
    `ALTER DATABASE ${SEED_DB} SET timezone = 'UTC'`,
  );
  await runMigrations({
    connectionString: migratorUrl().toString(),
    directory: join(repoRoot, 'db', 'migrations'),
  });
}, 120_000);

afterAll(async () => {
  await asSuperuser(`DROP DATABASE IF EXISTS ${SEED_DB} WITH (FORCE)`);
});

describe('scripts/seed.ts', () => {
  it('refuses the superuser and the runtime role before it writes anything (D4)', async () => {
    const superuser = superuserUrl(SEED_DB);
    // The superuser acting as the migrator: current_user passes, session_user does not.
    const superuserAsMigrator = new URL(superuser);
    superuserAsMigrator.searchParams.set('options', '-c role=tinnox_migrator');
    const app = new URL(need('TEST_DATABASE_URL'));
    app.pathname = `/${SEED_DB}`;
    for (const login of [superuser, superuserAsMigrator, app]) {
      const outcome = await seed(login.toString(), subjects());
      expect(outcome.code).toBe(1);
      expect(outcome.stderr).toMatch(/must log in and act as role tinnox_migrator/);
    }
    expect(await seededRows()).toEqual({
      orgs: 0,
      sites: 0,
      members: 0,
      audits: 0,
      licences: 0,
      contacts: 0,
    });
  });

  it('as the migrator writes both organisations once, each with one licence and its audit row, and a second run adds nothing (D25, D3)', async () => {
    const env = seededSubjects;
    const first = await seed(migratorUrl().toString(), env);
    expect(first).toMatchObject({ code: 0, stderr: '' });
    expect(first.stdout).toMatch(/TINNOX Internal: .*owner membership created/);
    expect(first.stdout).toMatch(/Isolation Test Organisation: .*owner membership created/);
    // The licence lines the command returns: the new number, then the organisation's state.
    expect(first.stdout).toMatch(/Licence TNX-[0-9A-Z]{4}-[0-9A-Z]{4} written\./);
    expect(first.stdout).toMatch(/State: active, limit 1000 screens/);
    expect(first.stdout).toMatch(/State: active, limit 100 screens/);
    const expected = { orgs: 2, sites: 2, members: 5, audits: 4, licences: 2, contacts: 2 };
    expect(await seededRows()).toEqual(expected);
    const written = await seededLicences();

    const again = await seed(migratorUrl().toString(), env);
    expect(again).toMatchObject({ code: 0, stderr: '' });
    expect(again.stdout).not.toMatch(/created/);
    expect(again.stdout).toMatch(/was already written for request reference seed-primary/);
    expect(again.stdout).toMatch(/was already written for request reference seed-second/);
    expect(await seededRows()).toEqual(expected);
    // Not one licence changed: the same rows, the same numbers, the same instants.
    const unchanged = (await seededLicences()).map(({ now: _now, ...row }) => row);
    expect(unchanged).toEqual(written.map(({ now: _now, ...row }) => row));

    // Each organisation has exactly one licence, and it is active at the database's clock.
    const limits = new Map([
      [PRIMARY_ORG, 1000],
      [SECOND_ORG, 100],
    ]);
    expect(written.map((row) => [row.org_id, row.request_ref, row.ends_at])).toEqual([
      [PRIMARY_ORG, 'seed-primary', SEED_LICENCE_ENDS],
      [SECOND_ORG, 'seed-second', SEED_LICENCE_ENDS],
    ]);
    for (const row of written) {
      // More than a year left: this fails first, so the date (and with it the request references,
      // scripts/seed.ts) is moved before a fresh database refuses the licence.
      expect(row.ends_at.getTime() - row.now.getTime()).toBeGreaterThan(365 * 86_400_000);
      const state = licenceStateOf(
        [
          {
            screens: row.screens,
            startsAt: row.starts_at.getTime(),
            endsAt: row.ends_at.getTime(),
            trial: false,
          },
        ],
        row.now.getTime(),
      );
      expect(state).toMatchObject({ state: 'active', limit: limits.get(row.org_id) });
    }

    // Exactly one org.licence_grant audit row per organisation after two runs, in the closed shape.
    const audits = await seededAudits();
    expect(audits.map((row) => [row.org_id, row.action, row.object_id])).toEqual([
      [PRIMARY_ORG, 'org.licence_contact_set', PRIMARY_ORG],
      [PRIMARY_ORG, 'org.licence_grant', PRIMARY_ORG],
      [SECOND_ORG, 'org.licence_contact_set', SECOND_ORG],
      [SECOND_ORG, 'org.licence_grant', SECOND_ORG],
    ]);
    for (const [index, licence] of written.entries()) {
      const audit = audits[index * 2 + 1];
      const detail = LicenceGrantAuditDetailSchema.parse(audit?.detail);
      expect(detail).toMatchObject({
        licenceNumber: licence?.licence_number,
        screens: licence?.screens,
        startsAt: licence?.starts_at.toISOString(),
        endsAt: licence?.ends_at.toISOString(),
        requestRef: licence?.request_ref,
        executedBy: 'dev-seed',
      });
      // Its licence contact: one row of counts, no address, the seed's request reference.
      expect(LicenceContactSetAuditDetailSchema.parse(audits[index * 2]?.detail)).toEqual({
        before: 0,
        after: 1,
        requestRef: licence.request_ref,
        confirmedWith: licence.request_ref,
        executedBy: 'dev-seed',
      });
    }
    expect(await seededContacts()).toEqual([
      [PRIMARY_ORG, 'licence.contact@example.com', null],
      [SECOND_ORG, 'licence.contact.second@example.com', null],
    ]);

    // Each subject landed in its organisation with its role.
    expect(await seededMembers()).toEqual(
      [
        [PRIMARY_ORG, env['DEV_OPERATOR_OIDC_SUB'], 'owner'],
        [PRIMARY_ORG, env['DEV_ADMIN_OIDC_SUB'], 'admin'],
        [PRIMARY_ORG, env['DEV_EDITOR_OIDC_SUB'], 'editor'],
        [PRIMARY_ORG, env['DEV_VIEWER_OIDC_SUB'], 'viewer'],
        [SECOND_ORG, env['DEV_SECOND_ORG_OIDC_SUB'], 'owner'],
      ]
        .map(([org_id, oidc_sub, role]) => ({ org_id, oidc_sub, role }))
        .sort(bySubject),
    );
  });

  it('leaves a seeded licence ended since with licence-end as it is, and still fails on any other difference', async () => {
    // After the case above: both organisations hold their seeded licence.
    const strip = (rows: SeededLicence[]) => rows.map(({ now: _now, ...row }) => row);
    const [primary] = await seededLicences();
    if (primary === undefined) throw new Error('the seed wrote no licence');
    // A developer ends the first organisation's licence now, as staff would, to try it unlicensed
    // (it has started, so it cannot be voided). An ended licence is not given a new end, so no
    // staff command could make the seed's repeat pass.
    const idp: IdpDirectory = {
      findByUsername: () => Promise.reject(new Error('licence-end reads no identity provider')),
    };
    const pool = await connectMigrator(migratorUrl().toString(), { applicationName: 'seed-test' });
    try {
      const ended = await licenceEnd(pool, idp, {
        orgId: PRIMARY_ORG,
        orgName: 'TINNOX Internal',
        licenceNumber: primary.licence_number,
        end: { how: 'now' },
        requestRef: 'seed-test-end',
        executedBy: 'dev-tester',
      });
      expect(ended.written).toBe(true);
    } finally {
      await pool.end();
    }
    const ended = strip(await seededLicences());
    // It counted from its start until now: an end between the two, no longer the seed's.
    const endedAt = ended[0]?.ends_at.getTime() ?? 0;
    expect(endedAt).toBeGreaterThan(primary.starts_at.getTime());
    expect(endedAt).toBeLessThan(primary.ends_at.getTime());
    const rows = { orgs: 2, sites: 2, members: 5, audits: 5, licences: 2, contacts: 2 };
    expect(await seededRows()).toEqual(rows);

    // The seed runs to the end, leaves that licence as it is and changes nothing.
    const again = await seed(migratorUrl().toString(), seededSubjects);
    expect(again).toMatchObject({ code: 0, stderr: '' });
    expect(again.stdout).toContain(
      `Licence ${primary.licence_number} of request reference seed-primary is already written, and its end was changed since (licence-end); left as is, nothing changed.`,
    );
    expect(again.stdout).toMatch(/was already written for request reference seed-second/);
    expect(strip(await seededLicences())).toEqual(ended);
    expect(await seededRows()).toEqual(rows);

    // A licence that differs in more than its end is not the seed's to leave: the run fails.
    await inSeedDatabase('UPDATE licence_grant SET screens = 99 WHERE org_id = $1', [SECOND_ORG]);
    const differs = await seed(migratorUrl().toString(), seededSubjects);
    expect(differs.code).toBe(1);
    expect(differs.stderr).toMatch(
      /request reference seed-second already has licence TNX-[0-9A-Z]{4}-[0-9A-Z]{4} \(custom, 99 screens, .*\), which differs from this command; nothing was written/,
    );
    expect(await seededRows()).toEqual(rows);
  });

  it('gives a database seeded before licence contacts existed its contacts, once', async () => {
    // The case above left the second licence differing: put it back as the seed wrote it.
    await inSeedDatabase('UPDATE licence_grant SET screens = 100 WHERE org_id = $1', [SECOND_ORG]);
    // Such a database holds the licence (licence-grant's repeat writes no contacts) and no contact.
    await inSeedDatabase('DELETE FROM licence_contact WHERE org_id = ANY($1)', [
      [PRIMARY_ORG, SECOND_ORG],
    ]);
    const before = (await seededRows()).audits;
    const again = await seed(migratorUrl().toString(), seededSubjects);
    expect(again).toMatchObject({ code: 0, stderr: '' });
    expect(await seededContacts()).toEqual([
      [PRIMARY_ORG, 'licence.contact@example.com', null],
      [SECOND_ORG, 'licence.contact.second@example.com', null],
    ]);
    // One org.licence_contact_set row for each organisation, and a run after it writes nothing.
    expect((await seededRows()).audits).toBe(before + 2);
    const third = await seed(migratorUrl().toString(), seededSubjects);
    expect(third).toMatchObject({ code: 0, stderr: '' });
    expect((await seededRows()).audits).toBe(before + 2);
  });

  it('keeps a licence contact a developer set by hand, and writes nothing for it', async () => {
    // A developer's own test mailbox in place of the seed's address (licence-contact --set).
    await inSeedDatabase('DELETE FROM licence_contact WHERE org_id = $1', [PRIMARY_ORG]);
    await inSeedDatabase('INSERT INTO licence_contact (org_id, email) VALUES ($1, $2)', [
      PRIMARY_ORG,
      'dev.mailbox@example.com',
    ]);
    const before = await seededRows();
    const again = await seed(migratorUrl().toString(), seededSubjects);
    expect(again).toMatchObject({ code: 0, stderr: '' });
    // The licence's repeat was given no --contact, so it says nothing about the contacts.
    expect(again.stdout).not.toMatch(/licence contacts were not changed/);
    expect(await seededContacts()).toEqual([
      [PRIMARY_ORG, 'dev.mailbox@example.com', null],
      [SECOND_ORG, 'licence.contact.second@example.com', null],
    ]);
    expect(await seededRows()).toEqual(before);
  });

  it('refuses an organisation whose deletion has started, and gives it nothing back (CMS-195)', async () => {
    await inSeedDatabase(
      `UPDATE organization SET deletion_ref = 'DEL-1', deletion_basis = 'written_request',
         deletion_started_at = now(), web_pages_enabled = false, wayfinding_enabled = false
       WHERE id = $1`,
      [PRIMARY_ORG],
    );
    const before = await seededRows();
    const again = await seed(migratorUrl().toString(), seededSubjects);
    expect(again).toMatchObject({
      code: 1,
      stderr: 'this organisation is deleted or being deleted\n',
    });
    expect(await seededRows()).toEqual(before);
  });
});
