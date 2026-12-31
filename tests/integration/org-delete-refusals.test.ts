/**
 * Everything org-delete refuses (docs/customer-deletion-design.md section 2), each with nothing
 * changed. The dates to the second are in scripts/lib/org-delete-clock.test.ts; here they come
 * from the rows, on both sides of the day.
 */
import { randomUUID } from 'node:crypto';
import { connectMigrator, type MigratorPool } from '@tinnox/db/migrate';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  administrator,
  caseOf,
  DAY,
  deleteWhole,
  deletionRows,
  fullOrg,
  noticedDaysAgo,
  orgDelete,
  person,
  REF,
  serverLine,
  snapshot,
  type FullOptions,
  type FullOrg,
} from './org-delete.test-support.ts';
import { fixtureLicenceNumber, migratorUrl } from './support.ts';

let pool: MigratorPool;
let admin: pg.Client;
/** Looks on while `admin` holds a transaction open. */
let observer: pg.Client;

beforeAll(async () => {
  pool = await connectMigrator(migratorUrl(), { applicationName: 'tinnox-org-delete' });
  admin = await administrator();
  observer = await administrator();
});
afterAll(async () => {
  await admin.end();
  await observer.end();
  await pool.end();
});

const START = ['--approved-by', 'kim', '--basis'];
const SECOND = 1 / 86_400;

/** Runs the command and expects the refusal, and every row of the customer as it was. */
async function refuses(org: FullOrg, message: RegExp | string, ...argv: string[]): Promise<void> {
  const before = await snapshot(admin, org.orgId);
  await expect(orgDelete(pool, person(org), ...argv)).rejects.toThrow(message);
  expect(await snapshot(admin, org.orgId)).toEqual(before);
}

async function licence(org: FullOrg, startDays: number, endDays: number): Promise<void> {
  await admin.query(
    `INSERT INTO licence_grant
       (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref, created_by)
     VALUES ($1, $2, 'custom', 5, now() + $3::float8 * interval '1 day',
             now() + $4::float8 * interval '1 day', 'staff_exception', $5, 'sam.staff')`,
    [org.orgId, fixtureLicenceNumber(), startDays, endDays, `Q-${randomUUID().slice(0, 8)}`],
  );
}

/** An organisation whose notice route is open: noticed 91 days ago. */
async function ready(label: string, options: FullOptions = {}): Promise<FullOrg> {
  const org = await fullOrg(admin, label, options);
  await noticedDaysAgo(admin, org, 91);
  return org;
}

const begin = (org: FullOrg, ref = REF): Promise<readonly string[]> =>
  orgDelete(pool, person(org), 'start', ...caseOf(org, ref), ...START, 'written_request');

describe('the target', () => {
  let org: FullOrg;
  beforeAll(async () => {
    org = await ready('Target');
  });

  it.each([
    ['plan', []],
    ['notice', []],
    ['withdraw-notice', ['--reason', 'bounced']],
    ['start', [...START, 'notice']],
    ['accounts', []],
    ['run', []],
  ])('%s gives one answer for a wrong name and for an unknown id', async (mode, more) => {
    const args = (o: { orgId: string }) =>
      mode === 'plan' ? ['--org', o.orgId, ...more] : [...caseOf(o), ...more];
    const before = await snapshot(admin, org.orgId);
    const answers: unknown[] = [];
    for (const target of [
      { orgId: org.orgId, name: `${org.name} ` },
      { orgId: org.orgId, name: org.name.toUpperCase() },
      { orgId: org.orgId, name: '' },
      { orgId: randomUUID(), name: org.name },
    ]) {
      answers.push(
        await orgDelete(pool, person(target), mode, ...args(target)).then(
          () => 'accepted',
          (error: unknown) => (error as Error).message,
        ),
      );
    }
    expect(new Set(answers)).toEqual(
      new Set([
        'no organisation has this id and this exact name. For one that is already deleted, give its case with --request-ref',
      ]),
    );
    expect(await snapshot(admin, org.orgId)).toEqual(before);
  });

  it('[B31.2] refuses a name that changed while the questions were asked', async () => {
    const before = await fullOrg(admin, 'Renamed');
    await noticedDaysAgo(admin, before, 91);
    const desk = person(before);
    let renamed = false;
    const asked = {
      ...desk,
      ask: async (question: string) => {
        if (question.startsWith('Type the id')) {
          await admin.query('UPDATE organization SET name = $2 WHERE id = $1', [
            before.orgId,
            'Another customer',
          ]);
          renamed = true;
        }
        return desk.ask(question);
      },
    };
    await expect(
      orgDelete(pool, asked, 'start', ...caseOf(before), ...START, 'notice'),
    ).rejects.toThrow(
      'no organisation has this id and this exact name. For one that is already deleted, give its case with --request-ref',
    );
    expect(renamed).toBe(true);
    expect(await deletionRows(admin, before.orgId)).toEqual([]);
  });

  it('[B31.2] refuses a table nobody decided about, and a schema it does not know', async () => {
    await admin.query('CREATE TABLE public.org_delete_test_new_table (id int)');
    try {
      await refuses(org, /org_delete_test_new_table/, 'plan', '--org', org.orgId);
      await refuses(org, /org_delete_test_new_table/, 'start', ...caseOf(org), ...START, 'notice');
    } finally {
      await admin.query('DROP TABLE public.org_delete_test_new_table');
    }
    await admin.query(
      "INSERT INTO schema_migrations (name, sha256) VALUES ('9999_later.sql', repeat('0', 64))",
    );
    try {
      await refuses(org, /is at 9999_later\.sql/, 'run', ...caseOf(org));
    } finally {
      await admin.query("DELETE FROM schema_migrations WHERE name = '9999_later.sql'");
    }
  });
});

describe('the notice', () => {
  it('[B31.2] is refused with a licence that runs or starts later, and before 90 days', async () => {
    const org = await fullOrg(admin, 'Notice refused', { lockedDays: 90 - 60 * SECOND });
    await refuses(org, /the first 90 days have not passed/, 'notice', ...caseOf(org));
    await licence(org, 10, 20);
    await refuses(org, /a licence runs now or starts later/, 'notice', ...caseOf(org));
  });

  it('is recorded from day 90, keeps its first time, and shuts out another case', async () => {
    const org = await fullOrg(admin, 'Notice', { lockedDays: 90 });
    const said = await orgDelete(pool, person(org), 'notice', ...caseOf(org));
    expect(said[0]).toMatch(/^Notice recorded \S+Z under DEL-195\. The earliest start is \S+Z\.$/);
    const [row] = await deletionRows(admin, org.orgId);
    expect(row).toMatchObject({
      action: 'org.deletion_notice',
      detail: { requestRef: REF, executedBy: 'sam.staff', clock: 'locked' },
    });
    const after = await snapshot(admin, org.orgId);
    const again = await orgDelete(pool, person(org), 'notice', ...caseOf(org));
    expect(again[0]).toMatch(/already recorded/);
    expect(await snapshot(admin, org.orgId)).toEqual(after);
    await refuses(org, /still recorded: withdraw it first/, 'notice', ...caseOf(org, 'DEL-9'));
    await refuses(
      org,
      /the recorded notice is of case DEL-195/,
      'withdraw-notice',
      ...caseOf(org, 'DEL-9'),
      '--reason',
      'bounced',
    );

    // Too young for a start, and withdrawn it is gone.
    await refuses(org, /90 days after the notice/, 'start', ...caseOf(org), ...START, 'notice');
    const withdraw = ['withdraw-notice', ...caseOf(org), '--reason', 'objected'];
    expect(await orgDelete(pool, person(org), ...withdraw)).toEqual([
      'The notice of DEL-195 is withdrawn.',
    ]);
    expect((await deletionRows(admin, org.orgId)).at(-1)).toEqual({
      action: 'org.deletion_notice_withdrawn',
      detail: { requestRef: REF, executedBy: 'sam.staff', reason: 'objected' },
    });
    const withdrawn = await snapshot(admin, org.orgId);
    expect(await orgDelete(pool, person(org), ...withdraw)).toEqual([
      'No notice is recorded; nothing changed.',
    ]);
    expect(await snapshot(admin, org.orgId)).toEqual(withdrawn);
    await refuses(org, /no notice is recorded/, 'start', ...caseOf(org), ...START, 'notice');
  });
});

describe('the start', () => {
  it('[B31.2] wants 90 days after the notice, by the database clock', async () => {
    const org = await fullOrg(admin, 'Young notice');
    await noticedDaysAgo(admin, org, 90 - 60 * SECOND);
    await refuses(org, /90 days after the notice/, 'start', ...caseOf(org), ...START, 'notice');
    await refuses(
      org,
      /another case, DEL-195/,
      'start',
      ...caseOf(org, 'DEL-9'),
      ...START,
      'notice',
    );
  });

  it('[B31.2] refuses after a renewal that has ended again: the notice covered an earlier clock', async () => {
    const org = await fullOrg(admin, 'Renewed', { lockedDays: 400 });
    await noticedDaysAgo(admin, org, 200);
    await licence(org, -150, -95);
    await refuses(org, /covers an earlier clock/, 'start', ...caseOf(org), ...START, 'notice');
    await refuses(org, /withdraw it as overtaken/, 'notice', ...caseOf(org));
  });

  it('refuses a try-out that somebody signed in to after the notice', async () => {
    const org = await fullOrg(admin, 'Try-out', { lockedDays: null });
    await admin.query(
      "UPDATE organization SET created_at = now() - interval '400 days' WHERE id = $1",
      [org.orgId],
    );
    await noticedDaysAgo(admin, org, 91);
    const plan = await orgDelete(pool, person(org), 'plan', '--org', org.orgId);
    expect(plan).toContain('Nothing blocks the start.');
    await admin.query(
      `INSERT INTO audit_event (org_id, actor_type, actor_id, action, object_type, object_id, result)
       VALUES ($1, 'operator', $2, 'auth.login', 'session', $2, 'success')`,
      [org.orgId, org.membershipId],
    );
    await refuses(org, /covers an earlier clock/, 'start', ...caseOf(org), ...START, 'notice');
  });

  it('[B31.2] refuses a licence that runs or starts later on every basis, and an open offer', async () => {
    const org = await ready('Licence and offer');
    await admin.query('ALTER TABLE licence_offer DISABLE TRIGGER USER');
    await admin.query('UPDATE licence_offer SET withdrawn_at = NULL WHERE id = $1', [org.offerId]);
    await admin.query('ALTER TABLE licence_offer ENABLE TRIGGER USER');
    await refuses(
      org,
      `offers are not withdrawn: ${org.offerId}`,
      'start',
      ...caseOf(org),
      ...START,
      'notice',
    );
    await licence(org, 5, 10);
    for (const basis of [
      ['notice'],
      ['written_request'],
      ['restore', '--started-on', new Date().toISOString()],
    ]) {
      await refuses(
        org,
        /a licence runs now or starts later/,
        'start',
        ...caseOf(org),
        ...START,
        ...basis,
      );
    }
  });

  it('refuses while media are being checked', async () => {
    const org = await ready('Processing');
    await admin.query(
      `INSERT INTO media (org_id, kind, status, original_name) VALUES ($1, 'image', 'processing', 'a.png')`,
      [org.orgId],
    );
    await refuses(
      org,
      /1 media item is still being checked/,
      'start',
      ...caseOf(org),
      ...START,
      'notice',
    );
  });

  it('[B31.2] judges the media again after the doors are closed, and rolls everything back', async () => {
    const org = await ready('Late upload');
    const desk = person(org);
    const before = await snapshot(admin, org.orgId);
    const held = {
      ...desk,
      ask: async (question: string) => {
        if (question.startsWith('Type the id')) {
          await admin.query(
            `INSERT INTO media (org_id, kind, status, original_name)
             VALUES ($1, 'image', 'processing', 'late.png')`,
            [org.orgId],
          );
        }
        return desk.ask(question);
      },
    };
    await expect(
      orgDelete(pool, held, 'start', ...caseOf(org), ...START, 'notice'),
    ).rejects.toThrow(/1 media item is still being checked/);
    const after = await snapshot(admin, org.orgId);
    expect(after['media']).toHaveLength((before['media']?.length ?? 0) + 1);
    expect({ ...after, media: [] }).toEqual({ ...before, media: [] });
  });

  it('refuses a no to any question, and another id typed', async () => {
    const org = await ready('Answers');
    const before = await snapshot(admin, org.orgId);
    for (const [asked, given, message] of [
      ['Is there no dispute', 'no', /not confirmed/],
      ['Is there no legal hold', '', /not confirmed/],
      ['Is no invoice open', 'y', /not confirmed/],
      ['Type the id', randomUUID(), /the id is not the same/],
    ] as const) {
      const desk = person(org, { answer: (q) => (q.startsWith(asked) ? given : undefined) });
      await expect(
        orgDelete(pool, desk, 'start', ...caseOf(org), ...START, 'notice'),
      ).rejects.toThrow(message);
    }
    expect(await snapshot(admin, org.orgId)).toEqual(before);
  });

  it('refuses --started-on in the future or not later than the newest audit row', async () => {
    const org = await fullOrg(admin, 'Restored');
    const restore = (at: Date) => [
      'start',
      ...caseOf(org),
      ...START,
      'restore',
      '--started-on',
      at.toISOString(),
    ];
    await refuses(org, /in the future/, ...restore(new Date(Date.now() + DAY)));
    await refuses(org, /may not be the copy/, ...restore(new Date(Date.now() - DAY)));
  });
});

describe('a payment beside the start', () => {
  it('[B31.2] that commits first blocks it, though the start was already waiting', async () => {
    const org = await ready('Paid first');
    await admin.query('BEGIN');
    let refused: Promise<void>;
    try {
      // The turn a payment takes too (sec.licence_grant_paid, 0043).
      await admin.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('tinnox.licence_payment:' || $1::text, 0))",
        [org.orgId],
      );
      refused = expect(
        orgDelete(pool, person(org), 'start', ...caseOf(org), ...START, 'notice'),
      ).rejects.toThrow(/a licence runs now or starts later/);
      await expect
        .poll(async () => {
          const { rows } = await observer.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM pg_stat_activity
             WHERE application_name = 'tinnox-org-delete' AND wait_event_type = 'Lock'`,
          );
          return rows[0]?.n;
        })
        .toBe(1);
      await licence(org, 0, 365);
    } finally {
      await admin.query('COMMIT');
    }
    await refused;
    expect(await deletionRows(admin, org.orgId)).toEqual([]);
  });

  it('that comes second finds no payment link', async () => {
    const org = await ready('Paid second');
    const { rows: linked } = await admin.query<{ customer: string }>(
      'SELECT stripe_customer_id AS customer FROM billing_account WHERE org_id = $1',
      [org.orgId],
    );
    await begin(org);
    const { rows } = await admin.query('SELECT * FROM sec.billing_org_by_customer($1)', [
      linked[0]?.customer,
    ]);
    expect(rows).toEqual([]);
  });
});

describe('once a deletion has started', () => {
  let org: FullOrg;
  beforeAll(async () => {
    org = await ready('Started');
    await begin(org);
  });

  it('another case is refused everywhere, and the same case never starts twice', async () => {
    const other = caseOf(org, 'DEL-9');
    await refuses(org, /already started, under case DEL-195/, 'notice', ...other);
    await refuses(
      org,
      /already started, under case DEL-195/,
      'withdraw-notice',
      ...other,
      '--reason',
      'bounced',
    );
    await refuses(
      org,
      /already started, under case DEL-195/,
      'start',
      ...other,
      ...START,
      'notice',
    );
    await refuses(org, /started under case DEL-195, not DEL-9/, 'run', ...other);
    await refuses(org, /started under case DEL-195, not DEL-9/, 'accounts', ...other);
    await refuses(org, /already started/, 'notice', ...caseOf(org));
    const before = await snapshot(admin, org.orgId);
    expect((await begin(org))[0]).toMatch(/^The deletion already started, \S+Z; nothing changed/);
    expect(await snapshot(admin, org.orgId)).toEqual(before);
  });

  it("[B31.4] refuses the server's line when it does not fit, with nothing changed", async () => {
    const line = async (change: Parameters<typeof serverLine>[2], message: RegExp) => {
      await refuses(
        org,
        message,
        'run',
        ...caseOf(org),
        '--files-result',
        await serverLine(admin, org, change),
      );
    };
    await line({ host: 'other-database.example' }, /another database host/);
    await line({ orgId: randomUUID() }, /another organisation/);
    await line({ requestRef: 'DEL-9' }, /another case/);
    await line({ absent: false }, /still there/);
    await line({ at: new Date(Date.now() - DAY).toISOString() }, /after the start/);
    await line({ at: new Date(Date.now() + DAY).toISOString() }, /from the future/);
  });

  it('[B31.4] refuses another number of accounts than there are member rows', async () => {
    const files = ['--files-result', await serverLine(admin, org)];
    await orgDelete(pool, person(org), 'run', ...caseOf(org), ...files);
    for (const n of ['1', '3']) {
      await refuses(
        org,
        /there are 2 member records/,
        'run',
        ...caseOf(org),
        '--accounts-handled',
        n,
      );
    }
  });

  it('[B31.4] never ends while a row is left, and names its table', async () => {
    // A row that arrives while the members go: after every group, before the end.
    await admin.query(`CREATE FUNCTION public.org_delete_test_late() RETURNS trigger LANGUAGE plpgsql
      SECURITY DEFINER SET search_path = public, pg_temp
      AS $$ BEGIN
        INSERT INTO folder (org_id, name) VALUES (OLD.org_id, 'late');
        -- The migrator does not see this one: only the count as tinnox_definer finds it.
        INSERT INTO pairing_session (code, polling_token_hash, status, client_key, expires_at, org_id)
        VALUES ('PATE2345', sha256('late'), 'expired', 'org-delete-test', now(), OLD.org_id);
        RETURN NULL;
      END $$`);
    await admin.query(`CREATE TRIGGER org_delete_test_late AFTER DELETE ON membership
      FOR EACH ROW WHEN (OLD.role = 'owner') EXECUTE FUNCTION public.org_delete_test_late()`);
    try {
      const last = async () => [
        'run',
        ...caseOf(org),
        '--accounts-handled',
        '2',
        '--files-result',
        await serverLine(admin, org),
      ];
      await expect(orgDelete(pool, person(org), ...(await last()))).rejects.toThrow(
        'rows are left in pairing_session, folder. Run the same command again',
      );
      const rows = await deletionRows(admin, org.orgId);
      expect(rows.map(({ action }) => action)).not.toContain('org.deleted');
    } finally {
      await admin.query('DROP TRIGGER org_delete_test_late ON membership');
      await admin.query('DROP FUNCTION public.org_delete_test_late()');
    }
    const stale = await serverLine(admin, org);
    await expect(
      orgDelete(pool, person(org), 'run', ...caseOf(org), '--files-result', stale),
    ).rejects.toThrow(/taken before the last step/);
    const done = await orgDelete(
      pool,
      person(org),
      'run',
      ...caseOf(org),
      '--files-result',
      await serverLine(admin, org),
    );
    expect(done[0]).toMatch(/^DATABASE DONE/);
  });

  it('a finished one is never started or noticed again', async () => {
    const done = await fullOrg(admin, 'Finished');
    await deleteWhole(pool, admin, done);
    const nameless = { ...done, name: '' };
    await refuses(nameless, /already deleted, under case DEL-195/, 'notice', ...caseOf(done));
    await refuses(
      nameless,
      /already deleted, under case DEL-195/,
      'start',
      ...caseOf(done),
      ...START,
      'notice',
    );
  });
});
