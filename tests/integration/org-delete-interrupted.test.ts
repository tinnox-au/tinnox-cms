/**
 * org-delete stopped after each step, with a lost answer, with an audit row that cannot be
 * written, and run twice at once (docs/customer-deletion-design.md sections 4 and 13): the next
 * run finishes, writes one `org.deleted`, and never says "done" while something is left.
 */
import { connectMigrator, type MigratorPool } from '@tinnox/db/migrate';
import { waitForLockWaiters } from '@tinnox/db/testing';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DELETED } from '../../scripts/lib/org-delete-tables.ts';
import {
  administrator,
  caseOf,
  countsOf,
  deletionRows,
  fullOrg,
  intercepted,
  noticedDaysAgo,
  orgDelete,
  person,
  serverLine,
  snapshot,
  type Around,
  type FullOrg,
} from './org-delete.test-support.ts';
import { migratorUrl } from './support.ts';

let pool: MigratorPool;
let admin: pg.Client;

beforeAll(async () => {
  pool = await connectMigrator(migratorUrl(), { applicationName: 'tinnox-org-delete' });
  admin = await administrator();
});
afterAll(async () => {
  await admin.end();
  await pool.end();
});

const start = (org: FullOrg, through = pool, desk = person(org)): Promise<readonly string[]> =>
  orgDelete(through, desk, 'start', ...caseOf(org), '--basis', 'notice', '--approved-by', 'kim');

/** `run` with everything a person can give it: a fresh line of the server, and the accounts. */
const run = async (org: FullOrg, through = pool, desk = person(org)): Promise<readonly string[]> =>
  orgDelete(
    through,
    desk,
    'run',
    ...caseOf(org),
    '--files-result',
    await serverLine(admin, org),
    '--accounts-handled',
    '2',
  );

async function started(label: string): Promise<FullOrg> {
  const org = await fullOrg(admin, label);
  await noticedDaysAgo(admin, org, 91);
  await start(org);
  return org;
}

async function rowsLeft(org: FullOrg): Promise<string[]> {
  const counts = countsOf(await snapshot(admin, org.orgId));
  return DELETED.filter((table) => (counts[table] ?? 0) > 0);
}

const ends = async (org: FullOrg): Promise<number> =>
  (await deletionRows(admin, org.orgId)).filter(({ action }) => action === 'org.deleted').length;

/** Runs `run` until it says done; every run before that must not have said so. */
async function untilDone(org: FullOrg, attempt: () => Promise<readonly string[]>): Promise<number> {
  for (let runs = 1; runs < 100; runs += 1) {
    const said = await attempt().catch(() => []);
    if (said.some((line) => line.startsWith('DATABASE DONE'))) {
      expect(await rowsLeft(org)).toEqual([]);
      expect(await ends(org)).toBe(1);
      return runs;
    }
  }
  throw new Error('run never finished');
}

/** Loses the connection at the n-th COMMIT, before it is sent or after the database has done it. */
function losesCommit(n: number, sent: boolean): Around {
  let commits = 0;
  return async (text, send) => {
    if (text !== 'COMMIT') return send();
    commits += 1;
    if (commits !== n) return send();
    if (sent) await send();
    throw new Error('the connection was lost');
  };
}

describe.each([
  ['the answer of a COMMIT is lost', true],
  ['the tool stops before a COMMIT', false],
])('%s, at each one in turn', (_label, sent) => {
  it('the start is there once or not at all, and a second start says which', async () => {
    const org = await fullOrg(admin, 'Lost start');
    await noticedDaysAgo(admin, org, 91);
    // The first COMMIT ends the look before the questions, the second is the start.
    await expect(intercepted(pool, losesCommit(2, sent), () => start(org))).rejects.toThrow();
    const rows = (await deletionRows(admin, org.orgId)).length;
    expect(rows > 0).toBe(sent);
    const again = await start(org);
    expect(again.join('\n')).toMatch(sent ? /already started/ : /Deletion started/);
    const begun = (await deletionRows(admin, org.orgId)).filter(
      ({ action }) => action === 'org.deletion_started',
    );
    expect(begun).toHaveLength(1);
  });

  it('run finishes in the end, with one end row and no row counted twice', async () => {
    const org = await started('Lost run');
    const before = countsOf(await snapshot(admin, org.orgId));
    let n = 1;
    const runs = await untilDone(org, () => {
      n += 1;
      return intercepted(pool, losesCommit(n, sent), () => run(org));
    });
    // Ten steps change something (access, files, six groups, members, the end): each was lost once.
    expect(runs).toBeGreaterThanOrEqual(10);
    const steps = (await deletionRows(admin, org.orgId)).filter(
      ({ action }) => action === 'org.deletion_step',
    );
    const afterStart = steps.slice(steps.findIndex(({ detail }) => detail['step'] === 'access'));
    expect(afterStart.reduce((sum, { detail }) => sum + Number(detail['count']), 0)).toBe(
      DELETED.reduce((sum, table) => sum + (before[table] ?? 0), 0),
    );
  });
});

describe('an audit row that cannot be written', () => {
  it('takes its change back with it, at the start, at a step and at the end', async () => {
    const org = await fullOrg(admin, 'Audit fails');
    await noticedDaysAgo(admin, org, 91);
    await admin.query(`CREATE FUNCTION public.org_delete_test_refuse() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'no audit row today'; END $$`);
    const failing = async (action: string, work: () => Promise<unknown>): Promise<void> => {
      await admin.query(`CREATE TRIGGER org_delete_test_refuse BEFORE INSERT ON audit_event
        FOR EACH ROW WHEN (NEW.action = '${action}') EXECUTE FUNCTION public.org_delete_test_refuse()`);
      try {
        await expect(work()).rejects.toThrow('no audit row today');
      } finally {
        await admin.query('DROP TRIGGER org_delete_test_refuse ON audit_event');
      }
    };
    try {
      const working = await snapshot(admin, org.orgId);
      await failing('org.deletion_started', () => start(org));
      expect(await snapshot(admin, org.orgId)).toEqual(working);
      await start(org);
      const closed = await snapshot(admin, org.orgId);
      await failing('org.deletion_step', () => run(org));
      expect(await snapshot(admin, org.orgId)).toEqual(closed);
      await failing('org.deletion_files', () => run(org));
      const { rows } = await admin.query(
        'SELECT deletion_files_at FROM organization WHERE id = $1',
        [org.orgId],
      );
      expect(rows).toEqual([{ deletion_files_at: null }]);
      await run(org);
      const emptied = await snapshot(admin, org.orgId);
      await failing('org.deleted', () => run(org));
      expect(await snapshot(admin, org.orgId)).toEqual(emptied);
    } finally {
      await admin.query('DROP FUNCTION public.org_delete_test_refuse()');
    }
    expect((await run(org))[0]).toMatch(/^DATABASE DONE/);
  });
});

describe('two operators at once', () => {
  let second: MigratorPool;
  beforeAll(async () => {
    second = await connectMigrator(migratorUrl(), { applicationName: 'tinnox-org-delete' });
  });
  afterAll(() => second.end());

  it('start it once, and finish it once', async () => {
    const org = await fullOrg(admin, 'Two operators');
    await noticedDaysAgo(admin, org, 91);
    const starts = await Promise.all([start(org), start(org, second)]);
    expect(starts.filter((said) => said.join('\n').includes('Deletion started'))).toHaveLength(1);
    expect(
      (await deletionRows(admin, org.orgId)).filter(
        ({ action }) => action === 'org.deletion_started',
      ),
    ).toHaveLength(1);
    await untilDone(org, async () => {
      const both = await Promise.allSettled([run(org), run(org, second)]);
      return both.flatMap((end) => (end.status === 'fulfilled' ? end.value : []));
    });
  });

  it('[B31.4] take turns: a run waits for whoever holds the customer, and decides afterwards', async () => {
    const org = await started('Turns');
    const other = await administrator();
    const { pid } = (await other.query<{ pid: number }>('SELECT pg_backend_pid() AS pid'))
      .rows[0] ?? { pid: 0 };
    const waits = async (sql: string, what: string, more: readonly string[]): Promise<void> => {
      await other.query('BEGIN');
      await other.query(sql, [org.orgId]);
      const before = await snapshot(admin, org.orgId);
      const running = orgDelete(pool, person(org), 'run', ...caseOf(org), ...more);
      await waitForLockWaiters(admin, pid, 1, what, { waiter: running });
      expect(await snapshot(admin, org.orgId)).toEqual(before);
      await other.query('COMMIT');
      await running;
    };
    try {
      await waits(
        'SELECT 1 FROM organization WHERE id = $1 FOR NO KEY UPDATE',
        'run behind the organisation row',
        [],
      );
      const files = ['--files-result', await serverLine(admin, org)];
      await orgDelete(pool, person(org), 'run', ...caseOf(org), ...files);
      // The members go in turn with the staff commands that lock them.
      await waits(
        "SELECT pg_advisory_xact_lock(hashtextextended('tinnox.membership:' || $1::text, 0))",
        'the members behind a staff command',
        ['--accounts-handled', '2'],
      );
    } finally {
      await other.end();
    }
  });
});
