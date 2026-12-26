/**
 * Migration 0035: licence notices and licence contacts (licences, the e-mail phase, slice E2;
 * docs/licence-email-phase-design.md sections 3.2, 5.1 and 5.3). This file holds the three
 * properties the migration adds:
 *
 *  - the facts of a licence_notice row stand still once written (licence_notice_guard): what
 *    the notice is about and its first attempt never change, attempts only grows,
 *    last_attempt_at only moves forward, and sent_at, recipients and closed_at are set once, for
 *    the runtime role and for the table's owner; the runtime role inserts a claim only, and no
 *    time of a row is before its first attempt;
 *  - a licence contact's confirmation cannot be forged (licence_contact_guard): the
 *    id, organisation and address never change, confirmed_at is set once and only while an
 *    unexpired link is out, a link changes only as a new link counted in confirm_links by the
 *    same statement or to none at the confirmation, and confirm_links changes no other way;
 *  - sec.licence_contact_by_token_hash answers the hash of a live link with two ids and
 *    nothing else, and every other hash with no row.
 *
 * Builds a database at the level before 0035 with the seeders of the migrate-forward chain
 * (levels.ts, atLevel), applies 0035 alone with the real migration runner and compares every
 * row, then applies whatever came after it. The database is this file's own, dropped in
 * `afterAll`.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type pg from 'pg';
import type { LicenceNoticeKind } from '@tinnox/contracts';
import { afterAll, beforeAll, describe, expect, expectTypeOf, it } from 'vitest';
import { withOrg, type Pool } from '../src/testing.ts';
import { atLevel, currentLevels, type LevelDatabase } from './levels.ts';
import { A as A4, B as B4 } from './levels/seed-0004.ts';
import {
  PG,
  appPool,
  asDefiner,
  inTx,
  pgCode,
  pgViolation,
  testOrgId,
  withNoOrgSet,
} from './support.ts';

const TARGET = '0035_licence_notices.sql';
const DATABASE = 'tinnox_licence_notices_test';

let level: LevelDatabase | undefined;
let migrator: pg.Client | undefined;
let pool: Pool | undefined;

interface Org {
  readonly orgId: ReturnType<typeof testOrgId>;
}
/** 0004's first organisation, with its displays, and its second. */
const a: Org = { orgId: testOrgId(A4.org) };
const b: Org = { orgId: testOrgId(B4.org) };

function clients(): { migrator: pg.Client; pool: Pool } {
  if (migrator === undefined || pool === undefined) throw new Error('beforeAll did not finish');
  return { migrator, pool };
}

/** One statement as the runtime role inside an organisation, in a transaction of its own. */
function asApp<R extends pg.QueryResultRow = pg.QueryResultRow>(
  org: Org,
  sql: string,
  values: unknown[] = [],
): Promise<{ rows: R[]; rowCount: number | null }> {
  return withOrg(clients().pool, org.orgId, (tx) => tx.query<R>(sql, values));
}

/** One statement as the table's owner (the migrator) inside an organisation. */
async function asOwner<R extends pg.QueryResultRow = pg.QueryResultRow>(
  org: Org,
  sql: string,
  values: unknown[] = [],
): Promise<pg.QueryResult<R>> {
  const client = clients().migrator;
  await client.query('BEGIN');
  try {
    await client.query("SELECT set_config('app.org_id', $1, true)", [org.orgId]);
    const result = await client.query<R>(sql, values);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

const FIRST = '2027-03-01T22:00:00.000Z';
const SENT = '2027-03-01T22:00:05.000Z';
const CLOSED = '2027-03-09T03:15:00.000Z';
const LATER = '2027-03-20T00:00:00.000Z';

let claims = 0;
/** A notice as the job claims it, as the runtime role: one attempt, not sent, open. */
async function claimed(kind: string, displayId: string | null = null): Promise<string> {
  const { rows } = await asApp<{ id: string }>(
    a,
    `INSERT INTO licence_notice
       (org_id, kind, display_id, about, first_attempt_at, last_attempt_at, attempts)
     VALUES (app_org_id(), $1, $2, $3, $4, $4, 1) RETURNING id`,
    // A day earlier each time: (org, kind, about, display) is unique.
    [kind, displayId, new Date(Date.parse(FIRST) - ++claims * 86_400_000).toISOString(), FIRST],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('the notice was not inserted');
  return id;
}

const rowOf = async (id: string): Promise<unknown> =>
  (await asApp(a, 'SELECT to_jsonb(n) AS row FROM licence_notice n WHERE id = $1', [id])).rows[0];

const guarded = { code: PG.restrict, constraint: 'licence_notice_guard' };

/** Every row of every table, by table, as the administrator reads them: at the level before, and at 0035. */
let before: Record<string, unknown[]>;
let after: Record<string, unknown[]>;
async function everyRow(): Promise<Record<string, unknown[]>> {
  if (level === undefined) throw new Error('no level database');
  const admin = await level.administrator();
  try {
    // schema_migrations is left out: the runner adds 0035's row to it.
    const { rows: tables } = await admin.query<{ name: string }>(
      `SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables
       WHERE schemaname NOT IN ('pg_catalog', 'information_schema')
         AND tablename <> 'schema_migrations'
       ORDER BY 1`,
    );
    const found: Record<string, unknown[]> = {};
    for (const { name } of tables) {
      const sql = `SELECT to_jsonb(t) AS row FROM ${name} t ORDER BY to_jsonb(t)::text`;
      found[name] = (await admin.query(sql)).rows;
    }
    return found;
  } finally {
    await admin.end();
  }
}

beforeAll(async () => {
  const levels = await currentLevels();
  const at = levels.findIndex((l) => l.file === TARGET);
  const [prior, target] = [levels[at - 1], levels[at]];
  if (prior === undefined || target === undefined) throw new Error(`${TARGET} is not a level`);
  level = await atLevel(prior.level, { seed: true, database: DATABASE });
  migrator = await level.migrator();
  before = await everyRow();
  expect((await level.applyThrough(target)).applied).toEqual([TARGET]);
  after = await everyRow();
  await level.upgrade();
  pool = appPool('writes licence notices of 0035 as the runtime role', 2, level.appUrl);
});

afterAll(async () => {
  await pool?.end();
  await migrator?.end();
  await level?.drop();
});

describe('migration 0035 on a database seeded by every level before it', () => {
  it('changes no row of any table it finds, and adds the two tables', () => {
    expect(before['public.organization']?.length).toBeGreaterThan(1);
    expect(before['public.display']?.length).toBeGreaterThan(0);
    expect(before['public.licence_grant']?.length).toBeGreaterThan(0);
    expect(Object.keys(after).filter((table) => !(table in before))).toEqual([
      'public.licence_contact',
      'public.licence_notice',
    ]);
    for (const [table, rows] of Object.entries(before)) expect(after[table], table).toEqual(rows);
  });
});

describe('licence_notice_guard: the facts a hold rests on stand still', () => {
  /** What a notice is about, and its first attempt: each with a value the row could take. */
  const IMMUTABLE: readonly (readonly [string, string])[] = [
    ['org_id', `'${B4.org}'`],
    ['kind', "'parked_held'"],
    ['display_id', `'${A4.republished}'`],
    ['display_id', 'NULL'],
    ['about', "about + interval '1 day'"],
    ['about', "about - interval '31 days'"],
    ['first_attempt_at', "first_attempt_at - interval '31 days'"],
    ['first_attempt_at', "first_attempt_at + interval '1 microsecond'"],
  ];

  it('refuses the runtime role every column but the five it is granted', async () => {
    const id = await claimed('parked', A4.published);
    const before = await rowOf(id);
    for (const [column, value] of [...IMMUTABLE, ['id', `'${randomUUID()}'`] as const]) {
      const statement = `UPDATE licence_notice SET ${column} = ${value} WHERE id = '${id}'`;
      expect(await pgCode(asApp(a, statement)), statement).toBe(PG.insufficientPrivilege);
    }
    for (const statement of [
      `DELETE FROM licence_notice WHERE id = '${id}'`,
      'TRUNCATE licence_notice',
    ]) {
      expect(await pgCode(asApp(a, statement)), statement).toBe(PG.insufficientPrivilege);
    }
    expect(await rowOf(id)).toEqual(before);
    await asApp(a, 'UPDATE licence_notice SET closed_at = $2 WHERE id = $1', [id, CLOSED]);
  });

  it('refuses the owner of the table a change of what a notice is about or of its first attempt', async () => {
    const id = await claimed('parked', A4.published);
    const before = await rowOf(id);
    for (const [column, value] of IMMUTABLE) {
      const statement = `UPDATE licence_notice SET ${column} = ${value} WHERE id = '${id}'`;
      expect(await pgViolation(asOwner(a, statement)), statement).toEqual(guarded);
    }
    // Written again with the value it has, a column is not changed.
    expect(
      await pgViolation(
        asOwner(
          a,
          `UPDATE licence_notice SET org_id = org_id, kind = kind, display_id = display_id,
                  about = about, first_attempt_at = first_attempt_at WHERE id = '${id}'`,
        ),
      ),
    ).toBeNull();
    expect(await rowOf(id)).toEqual(before);
    await asApp(a, 'UPDATE licence_notice SET closed_at = $2 WHERE id = $1', [id, CLOSED]);
  });

  it('lets attempts grow and never shrink', async () => {
    const id = await claimed('ended');
    const attempt = (attempts: string) =>
      asApp(
        a,
        `UPDATE licence_notice SET attempts = ${attempts}, last_attempt_at = $2 WHERE id = $1`,
        [id, LATER],
      );
    expect(await pgViolation(attempt('attempts + 1'))).toBeNull();
    expect(await pgViolation(attempt('attempts + 1'))).toBeNull();
    expect(await pgViolation(attempt('attempts'))).toBeNull();
    for (const less of ['attempts - 1', '1', '0']) {
      expect(await pgViolation(attempt(less)), less).toEqual(guarded);
    }
    for (const less of ['attempts - 1', '1']) {
      expect(
        await pgViolation(
          asOwner(a, `UPDATE licence_notice SET attempts = ${less} WHERE id = $1`, [id]),
        ),
        less,
      ).toEqual(guarded);
    }
    expect(await rowOf(id)).toMatchObject({ row: { attempts: 3 } });
  });

  it('sets sent_at and recipients once: no later time, no other count, no clearing', async () => {
    const id = await claimed('ended');
    expect(
      await pgViolation(
        asApp(a, 'UPDATE licence_notice SET sent_at = $2, recipients = 2 WHERE id = $1', [
          id,
          SENT,
        ]),
      ),
    ).toBeNull();
    const sent = await rowOf(id);
    expect(sent).toMatchObject({ row: { recipients: 2 } });
    for (const set of [
      // Earlier would start a hold earlier; later would end one that has begun.
      "sent_at = sent_at - interval '31 days'",
      "sent_at = sent_at + interval '1 microsecond'",
      'recipients = 3',
      'recipients = 0',
      'sent_at = NULL, recipients = NULL',
      `sent_at = '${LATER}', recipients = 5`,
    ]) {
      const statement = `UPDATE licence_notice SET ${set} WHERE id = '${id}'`;
      expect(await pgViolation(asApp(a, statement)), statement).toEqual(guarded);
      expect(await pgViolation(asOwner(a, statement)), statement).toEqual(guarded);
    }
    // A further attempt is still recorded on a sent row; the sent facts stay.
    await asApp(a, 'UPDATE licence_notice SET attempts = attempts + 1 WHERE id = $1', [id]);
    expect(await rowOf(id)).toEqual({
      row: { ...(sent as { row: object }).row, attempts: 2 },
    });
  });

  it("sets a parked row's closed_at once: it cannot be reopened or closed at another time", async () => {
    const id = await claimed('parked', A4.published);
    // Not sent yet, so only the first attempt can refuse this one.
    const tooEarly = "first_attempt_at - interval '1 microsecond'";
    expect(
      await pgViolation(
        asApp(a, `UPDATE licence_notice SET closed_at = ${tooEarly} WHERE id = $1`, [id]),
      ),
    ).toEqual({ code: PG.check, constraint: 'licence_notice_closed_order' });
    await asApp(a, 'UPDATE licence_notice SET sent_at = $2, recipients = 1 WHERE id = $1', [
      id,
      SENT,
    ]);
    // Never before the first attempt or the send (the table's CHECK), so not "closed" early.
    for (const early of [
      "first_attempt_at - interval '1 second'",
      "sent_at - interval '1 second'",
    ]) {
      expect(
        await pgViolation(
          asApp(a, `UPDATE licence_notice SET closed_at = ${early} WHERE id = $1`, [id]),
        ),
        early,
      ).toEqual({ code: PG.check, constraint: 'licence_notice_closed_order' });
    }
    expect(
      await pgViolation(
        asApp(a, 'UPDATE licence_notice SET closed_at = $2 WHERE id = $1', [id, CLOSED]),
      ),
    ).toBeNull();
    const closed = await rowOf(id);
    for (const set of ['closed_at = NULL', `closed_at = '${LATER}'`, 'closed_at = sent_at']) {
      const statement = `UPDATE licence_notice SET ${set} WHERE id = '${id}'`;
      expect(await pgViolation(asApp(a, statement)), statement).toEqual(guarded);
      expect(await pgViolation(asOwner(a, statement)), statement).toEqual(guarded);
    }
    expect(await rowOf(id)).toEqual(closed);
  });

  it('moves last_attempt_at forward only', async () => {
    const id = await claimed('ended');
    const attemptAt = (at: string) =>
      `UPDATE licence_notice SET last_attempt_at = ${at}, attempts = attempts + 1 WHERE id = '${id}'`;
    expect(await pgViolation(asApp(a, attemptAt(`'${LATER}'`)))).toBeNull();
    // The same time again is not a move back.
    expect(await pgViolation(asApp(a, attemptAt('last_attempt_at')))).toBeNull();
    const refusesMovesBack = async () => {
      const before = await rowOf(id);
      for (const back of ["last_attempt_at - interval '1 microsecond'", `'${SENT}'`]) {
        expect(await pgViolation(asApp(a, attemptAt(back))), back).toEqual(guarded);
        expect(await pgViolation(asOwner(a, attemptAt(back))), back).toEqual(guarded);
      }
      expect(await rowOf(id)).toEqual(before);
    };
    await refusesMovesBack();
    // Once sent, too.
    await asApp(a, 'UPDATE licence_notice SET sent_at = $2, recipients = 1 WHERE id = $1', [
      id,
      SENT,
    ]);
    await refusesMovesBack();
  });

  it('leaves each guard enabled and bound to every update of a row', async () => {
    const { rows } = await clients().migrator.query<Record<string, unknown>>(
      `SELECT g.tgenabled::text AS enabled, pg_get_triggerdef(g.oid) AS definition
       FROM pg_trigger g
       WHERE g.tgrelid IN ('public.licence_notice'::regclass, 'public.licence_contact'::regclass)
         AND NOT g.tgisinternal
       ORDER BY g.tgname`,
    );
    expect(rows).toEqual([
      {
        enabled: 'O',
        definition:
          'CREATE TRIGGER licence_contact_guard BEFORE UPDATE ON public.licence_contact FOR EACH ROW EXECUTE FUNCTION licence_contact_guard()',
      },
      {
        enabled: 'O',
        definition:
          'CREATE TRIGGER licence_notice_guard BEFORE UPDATE ON public.licence_notice FOR EACH ROW EXECUTE FUNCTION licence_notice_guard()',
      },
    ]);
  });
});

describe('licence_notice: a claim is all the runtime role inserts, and the times keep their order', () => {
  const CLAIM = 'org_id, kind, display_id, about, first_attempt_at, last_attempt_at, attempts';
  const about = (): string => new Date(Date.parse(FIRST) - ++claims * 86_400_000).toISOString();

  it('refuses the runtime role an insert that names sent_at, recipients, closed_at or id', async () => {
    const count = async (): Promise<unknown> =>
      (await asApp(a, 'SELECT count(*)::int AS n FROM licence_notice')).rows[0];
    const before = await count();
    for (const [columns, values] of [
      ['sent_at, recipients', `'${SENT}', 1`],
      ['sent_at', `'${SENT}'`],
      ['recipients', '1'],
      ['closed_at', 'NULL'],
      ['id', `'${randomUUID()}'`],
    ] as const) {
      const statement = `INSERT INTO licence_notice (${CLAIM}, ${columns})
        VALUES (app_org_id(), 'ended', NULL, '${about()}', '${FIRST}', '${FIRST}', 1, ${values})`;
      expect(await pgCode(asApp(a, statement)), columns).toBe(PG.insufficientPrivilege);
    }
    expect(await count()).toEqual(before);
    // The claim itself is written: unsent and open, whatever the job goes on to record.
    expect(await rowOf(await claimed('ended'))).toMatchObject({
      row: { attempts: 1, sent_at: null, recipients: null, closed_at: null },
    });
  });

  it('refuses a last attempt or a send before the first attempt, inserted or updated', async () => {
    const attemptOrder = { code: PG.check, constraint: 'licence_notice_attempt_order' };
    const sentOrder = { code: PG.check, constraint: 'licence_notice_sent_order' };
    const insert = (rest: string, values: string): Promise<unknown> =>
      asOwner(
        a,
        `INSERT INTO licence_notice (org_id, kind, about, first_attempt_at, attempts, ${rest})
         VALUES ($1, 'ended', $2, $3, 1, ${values})`,
        [a.orgId, about(), FIRST],
      );
    expect(
      await pgViolation(insert('last_attempt_at', "$3::timestamptz - interval '1 microsecond'")),
    ).toEqual(attemptOrder);
    expect(
      await pgViolation(
        insert(
          'last_attempt_at, sent_at, recipients',
          "$3, $3::timestamptz - interval '1 microsecond', 1",
        ),
      ),
    ).toEqual(sentOrder);
    // At the first attempt's own instant, both stand.
    expect(
      await pgViolation(insert('last_attempt_at, sent_at, recipients', '$3, $3, 1')),
    ).toBeNull();

    const id = await claimed('ended');
    for (const early of [
      "first_attempt_at - interval '1 microsecond'",
      "first_attempt_at - interval '40 days'",
    ]) {
      expect(
        await pgViolation(
          asApp(a, `UPDATE licence_notice SET sent_at = ${early}, recipients = 1 WHERE id = $1`, [
            id,
          ]),
        ),
        early,
      ).toEqual(sentOrder);
    }
    expect(await rowOf(id)).toMatchObject({ row: { sent_at: null } });
  });

  it("keeps one open parked row per screen in an organisation, and answers another organisation's screen as an unknown one", async () => {
    const parked = (org: Org, displayId: string): Promise<unknown> =>
      asApp(
        org,
        `INSERT INTO licence_notice (${CLAIM})
         VALUES (app_org_id(), 'parked', $1, $2, $3, $3, 1)`,
        [displayId, about(), FIRST],
      );
    const unknown = { code: PG.foreignKey, constraint: 'licence_notice_display_fk' };
    // Before the screen has any row: another organisation's id and an id never issued.
    expect(await pgViolation(parked(b, A4.published))).toEqual(unknown);
    expect(await pgViolation(parked(b, randomUUID()))).toEqual(unknown);

    const open = await claimed('parked', A4.published);
    expect(await pgViolation(parked(a, A4.published))).toEqual({
      code: PG.unique,
      constraint: 'licence_notice_open_parked',
    });
    // The open row of organisation A changes nothing of what organisation B is answered.
    expect(await pgViolation(parked(b, A4.published))).toEqual(unknown);
    // Another screen of the organisation has its own open row.
    const other = await claimed('parked', A4.republished);
    // Closed, the screen can be parked again.
    for (const id of [open, other]) {
      await asApp(a, 'UPDATE licence_notice SET closed_at = $2 WHERE id = $1', [id, CLOSED]);
    }
    const again = await claimed('parked', A4.published);
    await asApp(a, 'UPDATE licence_notice SET closed_at = $2 WHERE id = $1', [again, CLOSED]);
  });
});

describe('the keys and CHECKs that give a notice and a contact their shape', () => {
  const check = (constraint: string) => ({ code: PG.check, constraint });
  const claim = (kind: string, displayId: string | null, about: string): Promise<unknown> =>
    asApp(
      a,
      `INSERT INTO licence_notice
         (org_id, kind, display_id, about, first_attempt_at, last_attempt_at, attempts)
       VALUES (app_org_id(), $1, $2, $3, $4, $4, 1)`,
      [kind, displayId, about, FIRST],
    );
  const about = (): string => new Date(Date.parse(FIRST) - ++claims * 86_400_000).toISOString();

  it('refuses a second claim of the same notice when it has no display (NULLS NOT DISTINCT)', async () => {
    const same = about();
    expect(await pgViolation(claim('ended', null, same))).toBeNull();
    expect(await pgViolation(claim('ended', null, same))).toEqual({
      code: PG.unique,
      constraint: 'licence_notice_once',
    });
  });

  it('gives a parked row a display, and no other row one', async () => {
    for (const [kind, displayId] of [
      ['parked', null],
      ['ended', A4.published],
    ] as const) {
      expect(await pgViolation(claim(kind, displayId, about())), kind).toEqual(
        check('licence_notice_display_parked'),
      );
    }
  });

  it('sets sent_at and recipients together', async () => {
    const id = await claimed('ended');
    const before = await rowOf(id);
    for (const set of [`sent_at = '${SENT}'`, 'recipients = 1']) {
      const statement = `UPDATE licence_notice SET ${set} WHERE id = $1`;
      expect(await pgViolation(asApp(a, statement, [id])), set).toEqual(
        check('licence_notice_sent'),
      );
    }
    expect(await rowOf(id)).toEqual(before);
  });

  it('closes a parked row only', async () => {
    const id = await claimed('ended');
    expect(
      await pgViolation(
        asApp(a, 'UPDATE licence_notice SET closed_at = $2 WHERE id = $1', [id, CLOSED]),
      ),
    ).toEqual(check('licence_notice_closed_parked'));
    expect(await rowOf(id)).toMatchObject({ row: { closed_at: null } });
  });

  it('refuses a claim with no attempt, and a send that no address took', async () => {
    const none = `INSERT INTO licence_notice
         (org_id, kind, about, first_attempt_at, last_attempt_at, attempts)
       VALUES (app_org_id(), 'ended', $1, $2, $2, 0)`;
    expect(await pgViolation(asApp(a, none, [about(), FIRST]))).toEqual(
      check('licence_notice_attempts_range'),
    );
    const id = await claimed('ended');
    const sent = 'UPDATE licence_notice SET sent_at = $2, recipients = $3 WHERE id = $1';
    for (const recipients of [0, -1]) {
      expect(await pgViolation(asApp(a, sent, [id, SENT, recipients])), String(recipients)).toEqual(
        check('licence_notice_recipients_range'),
      );
    }
  });

  const insert = (email: string): Promise<unknown> =>
    asOwner(a, 'INSERT INTO licence_contact (org_id, email) VALUES ($1, $2)', [a.orgId, email]);

  it('refuses an address too short, too long, or not one plain mailbox at a domain', async () => {
    const at = '@example.test';
    for (const email of ['a@', `${'a'.repeat(255 - at.length)}${at}`]) {
      expect(await pgViolation(insert(email)), email).toEqual(
        check('licence_contact_email_length'),
      );
    }
    expect(await pgViolation(insert(`${'a'.repeat(254 - at.length)}${at}`))).toBeNull();
    // Each character by itself, so none is refused only because of another beside it.
    const refused = [...'[]<>()\\,;:" \t'].map((c) => `a${c}b${at}`);
    for (const email of [...refused, 'a.b', at, 'ab@']) {
      expect(await pgViolation(insert(email)), email).toEqual(check('licence_contact_email_shape'));
    }
  });

  it('refuses a link whose hash is not 32 bytes', async () => {
    const { rows } = await asOwner<{ id: string }>(
      a,
      'INSERT INTO licence_contact (org_id, email) VALUES ($1, $2) RETURNING id',
      [a.orgId, `licences-${randomUUID()}@example.test`],
    );
    const link = (bytes: number): Promise<unknown> =>
      asApp(
        a,
        `UPDATE licence_contact
         SET confirm_token_hash = $2, confirm_expires_at = $3, confirm_links = 1 WHERE id = $1`,
        [rows[0]?.id, randomBytes(bytes), LATER],
      );
    for (const bytes of [31, 33]) {
      expect(await pgViolation(link(bytes)), String(bytes)).toEqual(
        check('licence_contact_token_length'),
      );
    }
    expect(await pgViolation(link(32))).toBeNull();
  });

  it('refuses an address with a capital letter: the staff tool lower-cases it', async () => {
    const email = `licences-${randomUUID()}@example.test`;
    expect(await pgViolation(insert(email.replace('licences', 'Licences')))).toEqual(
      check('licence_contact_email_shape'),
    );
    expect(await pgViolation(insert(email))).toBeNull();
  });
});

describe('licence_contact_guard: a confirmation cannot be forged', () => {
  const guardedContact = { code: PG.restrict, constraint: 'licence_contact_guard' };
  const HASH = (): Buffer => randomBytes(32);
  const EXPIRES = '2027-03-15T22:00:00.000Z';
  const BEFORE_EXPIRY = '2027-03-15T21:59:59.999Z';
  const CONFIRM =
    'UPDATE licence_contact SET confirmed_at = $2, confirm_token_hash = NULL, confirm_expires_at = NULL WHERE id = $1';

  /** A contact as the staff tool writes it: unconfirmed, no link. */
  async function recorded(): Promise<string> {
    const { rows } = await asOwner<{ id: string }>(
      a,
      'INSERT INTO licence_contact (org_id, email) VALUES ($1, $2) RETURNING id',
      [a.orgId, `guard-${randomUUID()}@example.test`],
    );
    const id = rows[0]?.id;
    if (id === undefined) throw new Error('the contact was not inserted');
    return id;
  }
  /** As the job issues a link: its hash and expiry, and one more link counted. */
  const ISSUE = `UPDATE licence_contact
       SET confirm_token_hash = $2, confirm_expires_at = $3, confirm_links = confirm_links + 1
       WHERE id = $1`;
  const issue = (id: string, expires = EXPIRES, hash = HASH()): Promise<unknown> =>
    asApp(a, ISSUE, [id, hash, expires]);
  const contactOf = async (id: string): Promise<unknown> =>
    (await asApp(a, 'SELECT to_jsonb(c) AS row FROM licence_contact c WHERE id = $1', [id]))
      .rows[0];
  /** The statement refused by the guard for the runtime role and the owner, the row unchanged. */
  async function refused(id: string, sql: string, values: unknown[] = []): Promise<void> {
    const before = await contactOf(id);
    expect(await pgViolation(asApp(a, sql, [id, ...values])), sql).toEqual(guardedContact);
    expect(await pgViolation(asOwner(a, sql, [id, ...values])), sql).toEqual(guardedContact);
    expect(await contactOf(id)).toEqual(before);
  }

  it('issues a link, then another, and confirms before the expiry, clearing the link', async () => {
    const id = await recorded();
    expect(await pgViolation(issue(id))).toBeNull();
    expect(await pgViolation(issue(id))).toBeNull();
    expect(await contactOf(id)).toMatchObject({ row: { confirm_links: 2, confirmed_at: null } });
    expect(await pgViolation(asApp(a, CONFIRM, [id, BEFORE_EXPIRY]))).toBeNull();
    expect(await contactOf(id)).toMatchObject({
      row: { confirm_links: 2, confirm_token_hash: null, confirm_expires_at: null },
    });
    expect(
      (await asApp(a, 'SELECT confirmed_at FROM licence_contact WHERE id = $1', [id])).rows,
    ).toEqual([{ confirmed_at: new Date(BEFORE_EXPIRY) }]);
  });

  it('refuses a confirmation with no link out', async () => {
    const id = await recorded();
    await refused(id, 'UPDATE licence_contact SET confirmed_at = $2 WHERE id = $1', [
      BEFORE_EXPIRY,
    ]);
    // Not by setting the link in the same statement either: the link must already be out.
    await refused(
      id,
      `UPDATE licence_contact SET confirmed_at = $2, confirm_links = 1 WHERE id = $1`,
      [BEFORE_EXPIRY],
    );
  });

  it("refuses a confirmation at or after the expiry of the link, by the confirmation's own time", async () => {
    const id = await recorded();
    // A link that expired long ago by any clock: only the two times of the row are compared.
    await issue(id, '2020-01-10T00:00:00.000Z');
    for (const at of ['2020-01-10T00:00:00.000Z', '2020-01-10T00:00:00.001Z', LATER]) {
      await refused(id, CONFIRM, [at]);
    }
    // A microsecond before it, the same link confirms.
    expect(await pgViolation(asApp(a, CONFIRM, [id, '2020-01-09T23:59:59.999Z']))).toBeNull();
  });

  it('refuses to un-confirm, to confirm again and to change confirmed_at', async () => {
    const id = await recorded();
    await issue(id);
    await asApp(a, CONFIRM, [id, BEFORE_EXPIRY]);
    for (const set of [
      'confirmed_at = NULL',
      "confirmed_at = confirmed_at - interval '31 days'",
      "confirmed_at = confirmed_at + interval '1 microsecond'",
      `confirmed_at = '${LATER}'`,
    ]) {
      await refused(id, `UPDATE licence_contact SET ${set} WHERE id = $1`);
    }
    // Written again with the value it has, it is not changed.
    expect(
      await pgViolation(
        asApp(a, 'UPDATE licence_contact SET confirmed_at = confirmed_at WHERE id = $1', [id]),
      ),
    ).toBeNull();
  });

  it('refuses a new link that is not counted, by one, in the same statement', async () => {
    const id = await recorded();
    const LINK =
      'UPDATE licence_contact SET confirm_token_hash = $2, confirm_expires_at = $3 WHERE id = $1';
    // The first link of a contact, then a further one.
    for (const round of [0, 1]) {
      await refused(id, LINK, [HASH(), EXPIRES]);
      await refused(id, `${LINK.replace(' WHERE', ', confirm_links = confirm_links + 2 WHERE')}`, [
        HASH(),
        EXPIRES,
      ]);
      await refused(id, `${LINK.replace(' WHERE', ', confirm_links = confirm_links - 1 WHERE')}`, [
        HASH(),
        EXPIRES,
      ]);
      expect(await pgViolation(issue(id))).toBeNull();
      expect(await contactOf(id)).toMatchObject({ row: { confirm_links: round + 1 } });
    }
  });

  it('refuses the hash the row has as a new link, and a count with no new link', async () => {
    const id = await recorded();
    const hash = HASH();
    await issue(id, EXPIRES, hash);
    // The same hash again, counted, with the same expiry or a later one.
    await refused(id, ISSUE, [hash, EXPIRES]);
    await refused(id, ISSUE, [hash, LATER]);
    // A count alone, up or down, and a count with only the expiry.
    for (const set of [
      'confirm_links = confirm_links + 1',
      'confirm_links = confirm_links - 1',
      'confirm_links = 0',
      `confirm_links = confirm_links + 1, confirm_expires_at = '${LATER}'`,
    ]) {
      await refused(id, `UPDATE licence_contact SET ${set} WHERE id = $1`);
    }
    // Written again with the values it has, nothing is changed.
    expect(
      await pgViolation(
        asApp(
          a,
          `UPDATE licence_contact SET confirm_links = confirm_links,
             confirm_token_hash = confirm_token_hash, confirm_expires_at = confirm_expires_at
           WHERE id = $1`,
          [id],
        ),
      ),
    ).toBeNull();
    expect(await contactOf(id)).toMatchObject({ row: { confirm_links: 1 } });
  });

  it('refuses to move the expiry of a stored link, so an expired link cannot be extended and confirmed', async () => {
    const id = await recorded();
    await issue(id, '2020-01-10T00:00:00.000Z');
    for (const expires of [LATER, '2020-01-10T00:00:00.001Z', '2020-01-09T00:00:00.000Z']) {
      await refused(id, 'UPDATE licence_contact SET confirm_expires_at = $2 WHERE id = $1', [
        expires,
      ]);
    }
    // Not in the confirming statement either: it is judged by the stored expiry, and the link
    // may only be cleared there.
    await refused(
      id,
      'UPDATE licence_contact SET confirmed_at = $2, confirm_expires_at = $3 WHERE id = $1',
      ['2020-01-09T23:59:59.999Z', LATER],
    );
    await refused(id, CONFIRM, [BEFORE_EXPIRY]);
  });

  it('refuses to clear a link but at the confirmation, and a confirmation that changes the count', async () => {
    const id = await recorded();
    await issue(id);
    for (const set of [
      'confirm_token_hash = NULL, confirm_expires_at = NULL',
      'confirm_token_hash = NULL',
      'confirm_expires_at = NULL',
      'confirm_token_hash = NULL, confirm_expires_at = NULL, confirm_links = confirm_links + 1',
    ]) {
      await refused(id, `UPDATE licence_contact SET ${set} WHERE id = $1`);
    }
    // The confirmation clears both or the guard refuses, before licence_contact_confirmation.
    for (const set of ['confirm_token_hash = NULL', 'confirm_expires_at = NULL']) {
      await refused(id, `UPDATE licence_contact SET confirmed_at = $2, ${set} WHERE id = $1`, [
        BEFORE_EXPIRY,
      ]);
    }
    for (const count of ['confirm_links + 1', 'confirm_links - 1']) {
      await refused(id, CONFIRM.replace(' WHERE', `, confirm_links = ${count} WHERE`), [
        BEFORE_EXPIRY,
      ]);
    }
    // A confirmation and a new link in one statement pass the guard and meet the CHECK.
    expect(
      await pgViolation(
        asApp(a, ISSUE.replace(' WHERE', `, confirmed_at = '${BEFORE_EXPIRY}' WHERE`), [
          id,
          HASH(),
          EXPIRES,
        ]),
      ),
    ).toEqual({ code: PG.check, constraint: 'licence_contact_confirmation' });
    expect(await pgViolation(asApp(a, CONFIRM, [id, BEFORE_EXPIRY]))).toBeNull();
    // Once confirmed, no new link.
    expect(await pgViolation(issue(id))).toEqual({
      code: PG.check,
      constraint: 'licence_contact_confirmation',
    });
  });

  it('stores three links at most: a fourth is refused whether it is counted or not', async () => {
    const id = await recorded();
    for (let link = 1; link <= 3; link++) expect(await pgViolation(issue(id))).toBeNull();
    for (const run of [asApp, asOwner]) {
      expect(await pgViolation(run(a, ISSUE, [id, HASH(), EXPIRES]))).toEqual({
        code: PG.check,
        constraint: 'licence_contact_links_range',
      });
    }
    await refused(
      id,
      'UPDATE licence_contact SET confirm_token_hash = $2, confirm_expires_at = $3 WHERE id = $1',
      [HASH(), EXPIRES],
    );
    expect(await contactOf(id)).toMatchObject({ row: { confirm_links: 3 } });
  });

  it('refuses a change of the id or the organisation: the runtime role by its grant, the owner by the guard', async () => {
    const id = await recorded();
    const before = await contactOf(id);
    for (const [statement, values] of [
      ['UPDATE licence_contact SET id = gen_random_uuid() WHERE id = $1', [id]],
      ['UPDATE licence_contact SET org_id = $2 WHERE id = $1', [id, b.orgId]],
    ] as const) {
      expect(await pgCode(asApp(a, statement, [...values])), statement).toBe(
        PG.insufficientPrivilege,
      );
      // The guard answers the owner before the tenant policy's WITH CHECK is asked.
      expect(await pgViolation(asOwner(a, statement, [...values])), statement).toEqual(
        guardedContact,
      );
    }
    expect(await contactOf(id)).toEqual(before);
    expect(
      await pgViolation(
        asOwner(a, 'UPDATE licence_contact SET id = id, org_id = org_id WHERE id = $1', [id]),
      ),
    ).toBeNull();
  });

  it('refuses a change of the address: the runtime role by its grant, the owner by the guard', async () => {
    const unconfirmed = await recorded();
    const confirmed = await recorded();
    await issue(confirmed);
    await asApp(a, CONFIRM, [confirmed, BEFORE_EXPIRY]);
    for (const id of [confirmed, unconfirmed]) {
      const before = await contactOf(id);
      const statement = `UPDATE licence_contact SET email = 'other-${randomUUID()}@example.test' WHERE id = $1`;
      expect(await pgCode(asApp(a, statement, [id]))).toBe(PG.insufficientPrivilege);
      expect(await pgViolation(asOwner(a, statement, [id]))).toEqual(guardedContact);
      expect(await contactOf(id)).toEqual(before);
    }
    expect(
      await pgViolation(
        asOwner(a, 'UPDATE licence_contact SET email = email WHERE id = $1', [confirmed]),
      ),
    ).toBeNull();
  });
});

// The list and the limit of packages/contracts/src/licence.ts, restated: packages/db takes only
// types from @tinnox/contracts (D19). The list is held to the contract's type at compile time;
// packages/contracts/src/licence.test.ts pins the limit (LICENCE_CONFIRM_LINKS_MAX).
const LICENCE_NOTICE_KINDS = [
  'ending_60',
  'ending_14',
  'ending_7',
  'ending_3',
  'ending_1',
  'drop',
  'ended',
  'hold_7',
  'hold_1',
  'held',
  'renewed',
  'parked',
  'parked_hold_7',
  'parked_held',
  'unreachable',
] as const;
expectTypeOf<(typeof LICENCE_NOTICE_KINDS)[number]>().toEqualTypeOf<LicenceNoticeKind>();
const LICENCE_CONFIRM_LINKS_MAX = 3;

describe('the twins of the contract', () => {
  it('hold the notice kinds whole and the most links of a contact', async () => {
    const { rows } = await clients().migrator.query<{ name: string; definition: string }>(
      `SELECT conname::text AS name, pg_get_constraintdef(oid) AS definition
       FROM pg_constraint
       WHERE conname IN ('licence_notice_kind_known', 'licence_contact_links_range') ORDER BY 1`,
    );
    expect(rows).toEqual([
      {
        name: 'licence_contact_links_range',
        definition: `CHECK (((confirm_links >= 0) AND (confirm_links <= ${LICENCE_CONFIRM_LINKS_MAX})))`,
      },
      {
        name: 'licence_notice_kind_known',
        definition: `CHECK ((kind = ANY (ARRAY[${LICENCE_NOTICE_KINDS.map((k) => `'${k}'::text`).join(', ')}])))`,
      },
    ]);
  });
});

describe('sec.licence_contact_by_token_hash', () => {
  const sha256 = (token: Buffer): Buffer => createHash('sha256').update(token).digest();
  const SQL = 'SELECT * FROM sec.licence_contact_by_token_hash($1)';

  /** A contact as the staff tool writes it, then as the job leaves it after sending a link. */
  async function contact(org: Org, expires: string): Promise<{ id: string; token: Buffer }> {
    const token = randomBytes(32);
    const { rows } = await asOwner<{ id: string }>(
      org,
      `INSERT INTO licence_contact (org_id, email) VALUES ($1, $2) RETURNING id`,
      [org.orgId, `contact-${randomUUID()}@example.test`],
    );
    const id = rows[0]?.id;
    if (id === undefined) throw new Error('the contact was not inserted');
    await asApp(
      org,
      `UPDATE licence_contact
       SET confirm_token_hash = $2, confirm_expires_at = ${expires}, confirm_links = 1
       WHERE id = $1`,
      [id, sha256(token)],
    );
    return { id, token };
  }

  /** As the confirmation route asks: the runtime role, in no organisation. */
  const lookup = (hash: Buffer): Promise<unknown[]> =>
    inTx(clients().pool, async (tx) => (await withNoOrgSet(tx).query(SQL, [hash])).rows);

  it('answers the hash of a live link with the organisation and the contact id, and nothing else', async () => {
    const live = await contact(a, "now() + interval '14 days'");
    const found = [{ org_id: a.orgId, contact_id: live.id }];
    expect(await lookup(sha256(live.token))).toEqual(found);
    // Whoever asks, in any organisation: the token is the whole address.
    expect((await asApp(b, SQL, [sha256(live.token)])).rows).toEqual(found);
    // And the other organisation still reads nothing of the contact's own row.
    expect(
      (await asApp(b, 'SELECT 1 FROM licence_contact WHERE id = $1', [live.id])).rowCount,
    ).toBe(0);
  });

  it('answers no row for an unknown hash, the token itself, an expired link and a used one', async () => {
    const live = await contact(a, "now() + interval '14 days'");
    const expired = await contact(a, "now() - interval '1 second'");
    const used = await contact(b, "now() + interval '14 days'");
    await asApp(
      b,
      `UPDATE licence_contact
       SET confirmed_at = now(), confirm_token_hash = NULL, confirm_expires_at = NULL
       WHERE id = $1`,
      [used.id],
    );
    for (const hash of [
      sha256(randomBytes(32)),
      live.token,
      sha256(expired.token),
      sha256(used.token),
    ]) {
      expect(await lookup(hash), hash.toString('hex')).toEqual([]);
    }
    expect(await lookup(sha256(live.token))).toHaveLength(1);
    // A confirmed contact cannot keep a link to be found by.
    expect(
      await pgViolation(
        asApp(a, 'UPDATE licence_contact SET confirmed_at = now() WHERE id = $1', [live.id]),
      ),
    ).toEqual({ code: PG.check, constraint: 'licence_contact_confirmation' });
  });

  it('reads four columns as tinnox_definer, never the address', async () => {
    const { migrator: client } = clients();
    expect(
      await pgCode(
        asDefiner(
          client,
          'SELECT id, org_id, confirm_token_hash, confirm_expires_at FROM licence_contact',
        ),
      ),
    ).toBe('no error');
    for (const statement of [
      'SELECT email FROM licence_contact',
      'SELECT confirmed_at FROM licence_contact',
      'SELECT confirm_links FROM licence_contact',
      'SELECT * FROM licence_contact',
      "SELECT id FROM licence_contact WHERE email LIKE 'a%'",
      'SELECT 1 FROM licence_notice',
      'UPDATE licence_contact SET confirm_expires_at = now()',
      'DELETE FROM licence_contact',
    ]) {
      expect(await pgCode(asDefiner(client, statement)), statement).toBe(PG.insufficientPrivilege);
    }
  });
});
