/**
 * Migration 0043: paid licences (licences, the payment phase, slice P2;
 * docs/licence-stripe-design.md sections 4.1, 4.2 and 4.4). Two tenant tables that only TINNOX's
 * staff tool writes, licence_offer and billing_account; two columns of licence_grant, which a
 * licence with the reason 'payment' has and no other; and two functions for the API,
 * sec.licence_grant_paid and sec.billing_org_by_customer. This file holds the tables' own rules and
 * what each role may do with them, whatever the code that writes and reads them does. What the
 * first function writes and refuses, case by case, is in licence-grant-paid.integration.test.ts.
 *
 * Builds a database at the level before 0043 with the seeders of the migrate-forward chain
 * (levels.ts, atLevel), applies 0043 alone with the real migration runner, compares every row and
 * reads the catalogue, then applies whatever came after it. The database is this file's own,
 * dropped in `afterAll`.
 */
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import type {
  LicenceInterval,
  LicencePlan,
  LicenceReason,
  StaffLicenceReason,
} from '@tinnox/contracts';
import { afterAll, beforeAll, describe, expect, expectTypeOf, it } from 'vitest';
import { withOrg, type Pool } from '../src/testing.ts';
import { atLevel, currentLevels, type LevelDatabase } from './levels.ts';
import { A as A4, B as B4 } from './levels/seed-0004.ts';
import {
  PG,
  appPool,
  asDefiner,
  inTx,
  licenceNumber,
  pgCode,
  pgViolation,
  testOrgId,
  withNoOrgSet,
} from './support.ts';

const TARGET = '0043_licence_payment.sql';
/** This file's own level database, so a run elsewhere of the migrate-forward chain is not hit. */
const DATABASE = 'tinnox_licence_payment_test';

// The lists and limits of packages/contracts/src/licence.ts and licence-payment.ts, restated:
// packages/db takes only types from @tinnox/contracts (D19). The lists are held to the contract's
// types (below, at compile time) and the CHECKs to the lists, as the catalogue prints them.
const STAFF_REASONS = [
  'contract',
  'pilot',
  'demo',
  'hardware_included',
  'staff_exception',
  'trial',
] as const;
const LICENCE_REASONS = [...STAFF_REASONS, 'payment'] as const;
const LICENCE_PLANS = ['essential', 'professional', 'custom'] as const;
const LICENCE_INTERVALS = ['month', 'year'] as const;
expectTypeOf<(typeof STAFF_REASONS)[number]>().toEqualTypeOf<StaffLicenceReason>();
expectTypeOf<(typeof LICENCE_REASONS)[number]>().toEqualTypeOf<LicenceReason>();
expectTypeOf<(typeof LICENCE_PLANS)[number]>().toEqualTypeOf<LicencePlan>();
expectTypeOf<(typeof LICENCE_INTERVALS)[number]>().toEqualTypeOf<LicenceInterval>();
const LICENCE_SCREENS_MAX = 10_000;
const LICENCE_OFFER_AMOUNT_MAX_CENTS = 100_000_000;
const LICENCE_PURCHASE_ORDER_MAX = 64;
/** The longest id Stripe gives (StripeCustomerIdSchema and StripeInvoiceIdSchema). */
const STRIPE_ID_MAX = 255;

/** The columns tinnox_definer is granted, and those of the same tables that it is not. */
const OFFER_TERMS = [
  'amount_cents',
  'bank_transfer',
  'currency',
  'follows_offer_id',
  'id',
  'interval',
  'not_before',
  'org_id',
  'plan',
  'screens',
  'withdrawn_at',
] as const;
const OFFER_STAFF_ONLY = ['created_at', 'created_by', 'purchase_order', 'request_ref'] as const;
/**
 * What tinnox_app reads of an offer, to tell whether paying its invoice renews the licence, and
 * what it never does: what was agreed, what it costs and what only staff know of it.
 */
const OFFER_READABLE = [
  'created_at',
  'follows_offer_id',
  'id',
  'interval',
  'not_before',
  'org_id',
  'withdrawn_at',
] as const;
const OFFER_KEPT_FROM_APP = [
  'amount_cents',
  'bank_transfer',
  'created_by',
  'currency',
  'plan',
  'purchase_order',
  'request_ref',
  'screens',
] as const;
const ACCOUNT_LINK = ['org_id', 'stripe_customer_id'] as const;
const LICENCE_FACTS = [
  'ends_at',
  'licence_number',
  'offer_id',
  'org_id',
  'reason',
  'request_ref',
  'starts_at',
  'stripe_invoice_id',
] as const;
const LICENCE_NOT_READ = ['created_at', 'created_by', 'id', 'plan', 'screens'] as const;
const LICENCE_WRITTEN = [
  'created_by',
  'ends_at',
  'licence_number',
  'offer_id',
  'org_id',
  'plan',
  'reason',
  'request_ref',
  'screens',
  'starts_at',
  'stripe_invoice_id',
] as const;
/** What tinnox_app reads of a licence: which offer paid it, and never which invoice. */
const LICENCE_READABLE = [
  'created_at',
  'ends_at',
  'id',
  'licence_number',
  'offer_id',
  'org_id',
  'plan',
  'reason',
  'screens',
  'starts_at',
] as const;

let level: LevelDatabase | undefined;
let migrator: pg.Client | undefined;
let pool: Pool | undefined;

interface Org {
  readonly orgId: ReturnType<typeof testOrgId>;
}
/** 0004's first organisation, which has licences from before 0043, and its second, which has none. */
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

/**
 * One statement as the staff tool sends it: as the migrator (the tables' owner) inside an
 * organisation, in a transaction of its own.
 */
async function asStaff<R extends pg.QueryResultRow = pg.QueryResultRow>(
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

async function asAdministrator<R = unknown>(sql: string, values: unknown[] = []): Promise<R[]> {
  if (level === undefined) throw new Error('no level database');
  const admin = await level.administrator();
  try {
    return (await admin.query<Record<string, unknown>>(sql, values)).rows as R[];
  } finally {
    await admin.end();
  }
}

const fresh = (prefix: string, length: number): string =>
  `${prefix}${randomUUID().replaceAll('-', '')}`.padEnd(length, 'x').slice(0, length);
/** An id of Stripe's, and a staff reference, of `length` characters and new each time. */
const customerId = (length = 24): string => fresh('cus_', length);
const invoiceId = (length = 24): string => fresh('in_', length);
const reference = (length = 24): string => fresh('Q-', length);

/** An offer as the staff tool writes it: five screens for A$220 a month, unless `columns` differ. */
async function offered(org: Org, columns: Record<string, unknown> = {}): Promise<string> {
  const row = {
    org_id: org.orgId,
    plan: 'professional',
    screens: 5,
    interval: 'month',
    amount_cents: 22_000,
    currency: 'aud',
    bank_transfer: false,
    request_ref: reference(),
    created_by: 'test.staff',
    ...columns,
  };
  const values = Object.values(row);
  const { rows } = await asStaff<{ id: string }>(
    org,
    `INSERT INTO licence_offer (${Object.keys(row).join(', ')})
     VALUES (${values.map((_, i) => `$${String(i + 1)}`).join(', ')}) RETURNING id`,
    values,
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('the offer was not inserted');
  return id;
}

const linked = (org: Org, customer: string, orgId: string = org.orgId) =>
  asStaff(org, 'INSERT INTO billing_account (org_id, stripe_customer_id) VALUES ($1, $2)', [
    orgId,
    customer,
  ]);

interface Licence {
  readonly reason?: string;
  readonly offerId?: string | null;
  readonly invoice?: string | null;
}
/** A licence of three screens for a week, which a trial may be too: a paid one unless `l` differs. */
async function licensed(org: Org, l: Licence = {}): Promise<string> {
  const { rows } = await asStaff<{ id: string }>(
    org,
    `INSERT INTO licence_grant
       (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref, created_by,
        offer_id, stripe_invoice_id)
     VALUES ($1, $2, 'professional', 3, now(), now() + interval '168 hours', $3, $4, 'stripe', $5, $6)
     RETURNING id`,
    [
      org.orgId,
      licenceNumber(),
      l.reason ?? 'payment',
      reference(),
      l.offerId === undefined ? await offered(org) : l.offerId,
      l.invoice === undefined ? invoiceId() : l.invoice,
    ],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('the licence was not inserted');
  return id;
}

const refused = (constraint: string, code: string = PG.check) => ({ code, constraint });

type Rows = Record<string, { row: Record<string, unknown> }[]>;
/** Every row of every table, by table, as the administrator reads them. */
async function everyRow(): Promise<Rows> {
  // schema_migrations is left out: the runner adds 0043's row to it.
  const tables = await asAdministrator<{ name: string }>(
    `SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables
     WHERE schemaname NOT IN ('pg_catalog', 'information_schema')
       AND tablename <> 'schema_migrations'
     ORDER BY 1`,
  );
  const found: Rows = {};
  for (const { name } of tables) {
    found[name] = await asAdministrator(
      `SELECT to_jsonb(t) AS row FROM ${name} t ORDER BY to_jsonb(t)::text`,
    );
  }
  return found;
}

/**
 * Every column, constraint and index of a table, by name, as the catalogue prints it, on one line.
 * A constraint that was never checked against the rows is printed NOT VALID.
 */
async function shapeOf(table: string): Promise<Record<string, string>> {
  const rows = await asAdministrator<{ name: string; definition: string }>(
    `SELECT 'column ' || a.attname AS name,
            format_type(a.atttypid, a.atttypmod)
              || CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END
              || coalesce(' DEFAULT ' || pg_get_expr(d.adbin, d.adrelid), '') AS definition
     FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
     WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped
     UNION ALL
     SELECT 'constraint ' || conname, regexp_replace(pg_get_constraintdef(oid), '\\s+', ' ', 'g')
     FROM pg_constraint WHERE conrelid = $1::regclass
     UNION ALL
     SELECT 'index ' || c.relname, pg_get_indexdef(i.indexrelid)
     FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
     WHERE i.indrelid = $1::regclass
       AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid = i.indexrelid)`,
    [`public.${table}`],
  );
  return Object.fromEntries(rows.map((r) => [r.name, r.definition]));
}

const TABLES = "('licence_offer', 'billing_account', 'licence_grant')";
const grantee = (x: string) =>
  `CASE WHEN ${x}.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(${x}.grantee)::text END`;

/** What the catalogue holds of the three tables and of the two functions. */
async function catalogue() {
  return {
    licence: await shapeOf('licence_grant'),
    offer: await shapeOf('licence_offer'),
    account: await shapeOf('billing_account'),
    security: await asAdministrator(
      `SELECT c.relname::text AS table, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced,
              p.policyname::text AS policy, p.cmd, p.roles::text[] AS roles, p.permissive, p.qual,
              p.with_check
       FROM pg_class c LEFT JOIN pg_policies p
         ON p.schemaname = 'public' AND p.tablename = c.relname
       WHERE c.relnamespace = 'public'::regnamespace AND c.relname IN ${TABLES} ORDER BY 1, 4`,
    ),
    /** Who holds anything on a whole table: nobody but its owner. */
    onTables: await asAdministrator(
      `SELECT DISTINCT ${grantee('x')} AS grantee
       FROM pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
       WHERE c.relnamespace = 'public'::regnamespace AND c.relname IN ${TABLES} ORDER BY 1`,
    ),
    onColumns: await asAdministrator<{ held: string; columns: string[] }>(
      `SELECT ${grantee('x')} || ' ' || x.privilege_type || ' ' || c.relname AS held,
              array_agg(a.attname::text ORDER BY a.attname::text) AS columns
       FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND NOT a.attisdropped,
            aclexplode(a.attacl) x
       WHERE c.relnamespace = 'public'::regnamespace AND c.relname IN ${TABLES}
       GROUP BY 1 ORDER BY 1`,
    ),
    functions: await asAdministrator(
      `SELECT p.oid::regprocedure::text AS name, pg_get_function_result(p.oid) AS returns,
              l.lanname::text AS language, p.provolatile::text AS volatility,
              p.prosecdef AS definer, pg_get_userbyid(p.proowner)::text AS owner,
              p.proconfig AS settings,
              ARRAY(SELECT ${grantee('x')} || CASE WHEN x.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END
                    FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
                    WHERE x.grantee <> p.proowner ORDER BY 1) AS executors
       FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
       WHERE p.pronamespace = 'sec'::regnamespace
         AND p.proname IN ('licence_grant_paid', 'billing_org_by_customer') ORDER BY 1`,
    ),
  };
}

/** `CHECK (column = ANY (…))`, as the catalogue prints a closed list. */
const listed = (column: string, values: readonly string[]): string =>
  `CHECK ((${column} = ANY (ARRAY[${values.map((v) => `'${v}'::text`).join(', ')}])))`;

/** Every row and the shape of licence_grant at the level before; every row and the catalogue at 0043. */
let before: Rows;
let after: Rows;
let licenceBefore: Record<string, string>;
let at0043: Awaited<ReturnType<typeof catalogue>>;

beforeAll(async () => {
  const levels = await currentLevels();
  const at = levels.findIndex((l) => l.file === TARGET);
  const [prior, target] = [levels[at - 1], levels[at]];
  if (prior === undefined || target === undefined) throw new Error(`${TARGET} is not a level`);
  level = await atLevel(prior.level, { seed: true, database: DATABASE });
  migrator = await level.migrator();
  before = await everyRow();
  licenceBefore = await shapeOf('licence_grant');
  expect((await level.applyThrough(target)).applied).toEqual([TARGET]);
  after = await everyRow();
  at0043 = await catalogue();
  await level.upgrade();
  pool = appPool('tries the payment tables of 0043 as the runtime role', 2, level.appUrl);
});

afterAll(async () => {
  await pool?.end();
  await migrator?.end();
  await level?.drop();
});

describe('migration 0043 on a database seeded by every level before it', () => {
  it('changes no row of any table it finds, and adds two empty tables', () => {
    const licences = before['public.licence_grant'] ?? [];
    expect(before['public.organization']?.length).toBeGreaterThan(1);
    expect(new Set(licences.map(({ row }) => row['reason']))).toEqual(
      new Set(['contract', 'pilot', 'staff_exception', 'demo', 'trial']),
    );
    expect(after).toEqual({
      ...before,
      // A licence from before has neither an offer nor an invoice, and is otherwise as it was.
      'public.licence_grant': licences.map(({ row }) => ({
        row: { ...row, offer_id: null, stripe_invoice_id: null },
      })),
      'public.billing_account': [],
      'public.licence_offer': [],
    });
  });
});

describe('0043 as the catalogue holds it', () => {
  it('gives licence_grant two columns, one more reason, two checks and two keys, and changes nothing else of it', () => {
    expect(licenceBefore['constraint licence_grant_reason_known']).toBe(
      listed('reason', STAFF_REASONS),
    );
    expect(at0043.licence).toEqual({
      ...licenceBefore,
      'column offer_id': 'uuid',
      'column stripe_invoice_id': 'text',
      'constraint licence_grant_reason_known': listed('reason', LICENCE_REASONS),
      'constraint licence_grant_payment':
        "CHECK (((num_nonnulls(offer_id, stripe_invoice_id) = CASE WHEN (reason = 'payment'::text) THEN 2 ELSE 0 END) IS TRUE))",
      'constraint licence_grant_invoice_shape': `CHECK ((((stripe_invoice_id IS NULL) OR ((stripe_invoice_id ~ '^in_[A-Za-z0-9]+$'::text) AND (char_length(stripe_invoice_id) <= ${String(STRIPE_ID_MAX)}))) IS TRUE))`,
      'constraint licence_grant_invoice_key': 'UNIQUE (stripe_invoice_id)',
      'constraint licence_grant_offer_fkey':
        'FOREIGN KEY (offer_id, org_id) REFERENCES licence_offer(id, org_id)',
    });
  });

  it('holds an offer to the columns, limits and keys of the design', () => {
    expect(at0043.offer).toEqual({
      'column id': 'uuid NOT NULL DEFAULT gen_random_uuid()',
      'column org_id': 'uuid NOT NULL',
      'column plan': 'text NOT NULL',
      'column screens': 'integer NOT NULL',
      'column interval': 'text NOT NULL',
      'column amount_cents': 'integer NOT NULL',
      'column currency': 'text NOT NULL',
      'column bank_transfer': 'boolean NOT NULL',
      'column not_before': 'timestamp with time zone',
      'column follows_offer_id': 'uuid',
      'column purchase_order': 'text',
      'column withdrawn_at': 'timestamp with time zone',
      'column request_ref': 'text NOT NULL',
      'column created_by': 'text NOT NULL',
      'column created_at': 'timestamp with time zone NOT NULL DEFAULT now()',
      'constraint licence_offer_pkey': 'PRIMARY KEY (id)',
      'constraint licence_offer_id_org_id_key': 'UNIQUE (id, org_id)',
      'constraint licence_offer_org_request_ref_key': 'UNIQUE (org_id, request_ref)',
      'constraint licence_offer_org_id_fkey': 'FOREIGN KEY (org_id) REFERENCES organization(id)',
      'constraint licence_offer_follows_fkey':
        'FOREIGN KEY (follows_offer_id, org_id) REFERENCES licence_offer(id, org_id)',
      'constraint licence_offer_follows_another':
        'CHECK ((((follows_offer_id IS NULL) OR (follows_offer_id <> id)) IS TRUE))',
      'constraint licence_offer_plan_known': listed('plan', LICENCE_PLANS),
      'constraint licence_offer_screens_range': `CHECK (((screens >= 1) AND (screens <= ${String(LICENCE_SCREENS_MAX)})))`,
      'constraint licence_offer_interval_known': listed('"interval"', LICENCE_INTERVALS),
      'constraint licence_offer_amount_range': `CHECK (((amount_cents >= 1) AND (amount_cents <= ${String(LICENCE_OFFER_AMOUNT_MAX_CENTS)})))`,
      'constraint licence_offer_currency_aud': "CHECK ((currency = 'aud'::text))",
      'constraint licence_offer_transfer_yearly': `CHECK (((NOT bank_transfer) OR ("interval" = 'year'::text)))`,
      'constraint licence_offer_purchase_order_length': `CHECK ((((purchase_order IS NULL) OR ((char_length(purchase_order) >= 1) AND (char_length(purchase_order) <= ${String(LICENCE_PURCHASE_ORDER_MAX)}))) IS TRUE))`,
      // As a licence's own.
      'constraint licence_offer_request_ref_length':
        licenceBefore['constraint licence_grant_request_ref_length'],
      'constraint licence_offer_created_by_length':
        licenceBefore['constraint licence_grant_created_by_length'],
    });
  });

  it('links one Stripe customer to an organisation, in the shape of its id', () => {
    expect(at0043.account).toEqual({
      'column org_id': 'uuid NOT NULL',
      'column stripe_customer_id': 'text NOT NULL',
      'column created_at': 'timestamp with time zone NOT NULL DEFAULT now()',
      'constraint billing_account_pkey': 'PRIMARY KEY (org_id)',
      'constraint billing_account_org_id_fkey': 'FOREIGN KEY (org_id) REFERENCES organization(id)',
      'constraint billing_account_customer_key': 'UNIQUE (stripe_customer_id)',
      'constraint billing_account_customer_shape': `CHECK (((stripe_customer_id ~ '^cus_[A-Za-z0-9]+$'::text) AND (char_length(stripe_customer_id) <= ${String(STRIPE_ID_MAX)})))`,
    });
  });

  it('forces row-level security on each table, with the tenant policy and no other', () => {
    const own = '(org_id = app_org_id())';
    expect(at0043.security).toEqual(
      ['billing_account', 'licence_grant', 'licence_offer'].map((table) => ({
        table,
        enabled: true,
        forced: true,
        policy: 'tenant_isolation',
        cmd: 'ALL',
        roles: ['public'],
        permissive: 'PERMISSIVE',
        qual: own,
        with_check: own,
      })),
    );
  });

  it('grants the runtime role the interval and dates of an offer, the offer of a licence and the organisation of a customer, and the definer the columns its functions name', () => {
    expect(at0043.onTables).toEqual([{ grantee: 'tinnox_migrator' }]);
    expect(at0043.onColumns).toEqual([
      { held: 'tinnox_app SELECT billing_account', columns: ['org_id'] },
      { held: 'tinnox_app SELECT licence_grant', columns: LICENCE_READABLE },
      { held: 'tinnox_app SELECT licence_offer', columns: OFFER_READABLE },
      { held: 'tinnox_definer INSERT licence_grant', columns: LICENCE_WRITTEN },
      { held: 'tinnox_definer SELECT billing_account', columns: ACCOUNT_LINK },
      { held: 'tinnox_definer SELECT licence_grant', columns: LICENCE_FACTS },
      { held: 'tinnox_definer SELECT licence_offer', columns: OFFER_TERMS },
    ]);
  });

  it('creates both functions as definer functions that tinnox_app alone may call', () => {
    const common = {
      definer: true,
      owner: 'tinnox_definer',
      settings: ['search_path=pg_catalog, pg_temp'],
      executors: ['tinnox_app'],
    };
    expect(at0043.functions).toEqual([
      {
        name: 'sec.billing_org_by_customer(text)',
        returns: 'TABLE(org_id uuid)',
        language: 'sql',
        // s is STABLE: it cannot write.
        volatility: 's',
        ...common,
      },
      {
        name: 'sec.licence_grant_paid(uuid,text,text,text,bigint,text,text,text)',
        returns:
          'TABLE(outcome text, refusal text, licence_number text, plan text, screens integer, starts_at timestamp with time zone, ends_at timestamp with time zone)',
        language: 'plpgsql',
        // v is VOLATILE: each statement after its lock sees what the last holder committed.
        volatility: 'v',
        ...common,
      },
    ]);
  });
});

describe('the rules of an offer', () => {
  const violation = (columns: Record<string, unknown>, org = a) =>
    pgViolation(offered(org, columns));

  it('takes every value of its lists and both ends of its limits, and refuses what lies beside them', async () => {
    for (const [column, constraint, taken, beside] of [
      ['plan', 'plan_known', LICENCE_PLANS, ['enterprise', 'Essential', '']],
      ['interval', 'interval_known', LICENCE_INTERVALS, ['week', 'Month', '']],
      ['currency', 'currency_aud', ['aud'], ['usd', 'AUD', '']],
      ['screens', 'screens_range', [1, LICENCE_SCREENS_MAX], [0, -1, LICENCE_SCREENS_MAX + 1]],
      [
        'amount_cents',
        'amount_range',
        [1, LICENCE_OFFER_AMOUNT_MAX_CENTS],
        [0, -1, LICENCE_OFFER_AMOUNT_MAX_CENTS + 1],
      ],
      [
        'purchase_order',
        'purchase_order_length',
        [null, 'P', 'P'.repeat(LICENCE_PURCHASE_ORDER_MAX)],
        ['', 'P'.repeat(LICENCE_PURCHASE_ORDER_MAX + 1)],
      ],
      ['request_ref', 'request_ref_length', ['Q', reference(64)], ['', reference(65)]],
      ['created_by', 'created_by_length', ['xx', 'x'.repeat(40)], ['', 'x', 'x'.repeat(41)]],
    ] as const) {
      for (const value of taken) {
        expect(await violation({ [column]: value }), `${column} ${String(value)}`).toBeNull();
      }
      for (const value of beside) {
        expect(await violation({ [column]: value }), `${column} ${String(value)}`).toEqual(
          refused(`licence_offer_${constraint}`),
        );
      }
    }
  });

  it('lets a bank transfer pay a yearly offer only', async () => {
    expect(await violation({ interval: 'year', bank_transfer: true })).toBeNull();
    expect(await violation({ interval: 'month', bank_transfer: true })).toEqual(
      refused('licence_offer_transfer_yearly'),
    );
  });

  it('follows another offer of its own organisation, and never itself', async () => {
    const mine = await offered(a);
    expect(await violation({ follows_offer_id: mine })).toBeNull();
    const id = randomUUID();
    expect(await violation({ id, follows_offer_id: id })).toEqual(
      refused('licence_offer_follows_another'),
    );
    expect(
      await pgViolation(
        asStaff(a, 'UPDATE licence_offer SET follows_offer_id = id WHERE id = $1', [mine]),
      ),
    ).toEqual(refused('licence_offer_follows_another'));
    // An offer of another organisation is answered as one that was never written.
    for (const unknown of [await offered(b), randomUUID()]) {
      expect(await violation({ follows_offer_id: unknown })).toEqual(
        refused('licence_offer_follows_fkey', PG.foreignKey),
      );
    }
  });

  it('gives a request reference to one offer of an organisation, and leaves it free in another', async () => {
    const same = { request_ref: reference() };
    expect(await violation(same)).toBeNull();
    expect(await violation(same)).toEqual(refused('licence_offer_org_request_ref_key', PG.unique));
    expect(await violation(same, b)).toBeNull();
  });
});

describe('the rules of a billing account', () => {
  it('links one customer to an organisation, and no customer to a second organisation', async () => {
    const customer = customerId();
    expect(await pgViolation(linked(a, customer))).toBeNull();
    expect(await pgViolation(linked(a, customerId()))).toEqual(
      refused('billing_account_pkey', PG.unique),
    );
    expect(await pgViolation(linked(b, customer))).toEqual(
      refused('billing_account_customer_key', PG.unique),
    );
    expect(await pgViolation(linked(b, customerId()))).toBeNull();
  });

  it("takes an id in the shape of a Stripe customer's, the longest too, and no other", async () => {
    const relinked = (id: string) =>
      pgViolation(asStaff(a, 'UPDATE billing_account SET stripe_customer_id = $1', [id]));
    expect(await relinked('cus_A')).toBeNull();
    expect(await relinked(customerId(STRIPE_ID_MAX))).toBeNull();
    for (const id of [
      customerId(STRIPE_ID_MAX + 1),
      '',
      'cus_',
      'CUS_Ab1',
      'cus-Ab1',
      'cus_Ab 1',
      'cus_Ab_1',
      'cus_Ab1\n',
      ' cus_Ab1',
      'cus_\u00c4b1',
      'in_Ab1',
    ]) {
      expect(await relinked(id), JSON.stringify(id)).toEqual(
        refused('billing_account_customer_shape'),
      );
    }
  });
});

describe('the rules of a paid licence', () => {
  it('has an offer and an invoice; a licence with any other reason has neither; and none has one alone', async () => {
    // In the organisation with no licence yet, so its one trial is this test's.
    const offer = await offered(b);
    for (const reason of LICENCE_REASONS) {
      const paid = reason === 'payment';
      for (const [has, offerId, invoice, fits] of [
        ['neither', null, null, !paid],
        ['an offer alone', offer, null, false],
        ['an invoice alone', null, invoiceId(), false],
        ['both', offer, invoiceId(), paid],
      ] as const) {
        expect(
          await pgViolation(licensed(b, { reason, offerId, invoice })),
          `${reason} with ${has}`,
        ).toEqual(fits ? null : refused('licence_grant_payment'));
      }
    }
  });

  it('refuses a reason that is not in the list', async () => {
    for (const reason of ['Payment', 'payment ', 'paid', '']) {
      expect(
        await pgViolation(licensed(a, { reason, offerId: null, invoice: null })),
        JSON.stringify(reason),
      ).toEqual(refused('licence_grant_reason_known'));
    }
  });

  it("takes an invoice id in the shape of Stripe's, the longest too, and no other", async () => {
    const invoiced = (invoice: string) => pgViolation(licensed(a, { invoice }));
    expect(await invoiced('in_A')).toBeNull();
    expect(await invoiced(invoiceId(STRIPE_ID_MAX))).toBeNull();
    for (const id of [
      invoiceId(STRIPE_ID_MAX + 1),
      '',
      'in_',
      'IN_Ab1',
      'in-Ab1',
      'in_Ab 1',
      'in_Ab_1',
      'in_Ab1\n',
      ' in_Ab1',
      'in_\u00c4b1',
      'cus_Ab1',
    ]) {
      expect(await invoiced(id), JSON.stringify(id)).toEqual(
        refused('licence_grant_invoice_shape'),
      );
    }
  });

  it('is the one licence of its invoice, in every organisation, and stays so once voided', async () => {
    const invoice = invoiceId();
    const id = await licensed(a, { invoice });
    const taken = refused('licence_grant_invoice_key', PG.unique);
    expect(await pgViolation(licensed(a, { invoice }))).toEqual(taken);
    expect(await pgViolation(licensed(b, { invoice }))).toEqual(taken);
    await asStaff(a, 'UPDATE licence_grant SET ends_at = starts_at WHERE id = $1', [id]);
    expect(await pgViolation(licensed(a, { invoice }))).toEqual(taken);
  });

  it('comes from an offer of its own organisation, which then keeps its row', async () => {
    const offerId = await offered(a);
    const unknown = refused('licence_grant_offer_fkey', PG.foreignKey);
    // An offer of another organisation is answered as one that was never written.
    expect(await pgViolation(licensed(b, { offerId }))).toEqual(unknown);
    expect(await pgViolation(licensed(b, { offerId: randomUUID() }))).toEqual(unknown);
    expect(await pgViolation(licensed(a, { offerId }))).toBeNull();
    expect(
      await pgViolation(asStaff(a, 'DELETE FROM licence_offer WHERE id = $1', [offerId])),
    ).toEqual(unknown);
  });
});

describe('who may do what with an offer, a billing account and a paid licence', () => {
  const customers = { a: customerId(), b: customerId() };
  let paid: string;
  let paidOffer: string;

  beforeAll(async () => {
    // Both organisations have a row in each table, so no refusal below is an empty answer.
    for (const [org, customer] of [
      [a, customers.a],
      [b, customers.b],
    ] as const) {
      await asStaff(org, 'DELETE FROM billing_account');
      await linked(org, customer);
    }
    paidOffer = await offered(a);
    paid = await licensed(a, { offerId: paidOffer });
    await licensed(b);
  });

  /** Every write of a table, a row lock and a whole row; `column` is any one of the table's. */
  const everyWrite = (table: string, column: string): string[] => [
    `INSERT INTO ${table} (${column}) VALUES (DEFAULT)`,
    `UPDATE ${table} SET ${column} = ${column}`,
    `DELETE FROM ${table}`,
    `TRUNCATE ${table}`,
    `SELECT ${column} FROM ${table} FOR UPDATE`,
    `SELECT ${column} FROM ${table} FOR SHARE`,
    `SELECT * FROM ${table}`,
  ];

  it("shows tinnox_app the interval and dates of its own organisation's offers", async () => {
    const terms = {
      interval: 'year',
      not_before: new Date('2027-03-01T13:00:00.000Z'),
      follows_offer_id: paidOffer,
      withdrawn_at: new Date('2026-12-30T01:02:03.000Z'),
    };
    const id = await offered(a, terms);
    const read = `SELECT ${OFFER_READABLE.join(', ')} FROM licence_offer WHERE id = $1`;
    const { rows } = await asApp(a, read, [id]);
    expect(rows).toMatchObject([{ ...terms, id, org_id: a.orgId }]);
    expect(rows[0]).toHaveProperty('created_at');
    expect((await asApp(b, read, [id])).rows).toEqual([]);
  });

  it('keeps the plan, the screens, the price and the staff columns of an offer from tinnox_app, and all of a billing account but whose it is', async () => {
    // Every column of an offer is on one of the two sides.
    expect([...OFFER_READABLE, ...OFFER_KEPT_FROM_APP].sort()).toEqual(
      [...OFFER_TERMS, ...OFFER_STAFF_ONLY].sort(),
    );
    for (const [table, columns] of [
      ['licence_offer', OFFER_KEPT_FROM_APP],
      ['billing_account', ['stripe_customer_id', 'created_at']],
    ] as const) {
      expect((await asApp(a, `SELECT DISTINCT org_id FROM ${table}`)).rows, table).toEqual([
        { org_id: a.orgId },
      ]);
      for (const statement of [
        ...everyWrite(table, 'org_id'),
        `SELECT t FROM ${table} t`,
        `SELECT to_jsonb(t) FROM ${table} t`,
        ...columns.flatMap((column) => [
          `SELECT ${column} FROM ${table}`,
          `SELECT org_id FROM ${table} WHERE ${column} IS NOT NULL`,
          `SELECT org_id FROM ${table} ORDER BY ${column}`,
          `SELECT count(${column}) FROM ${table}`,
        ]),
      ]) {
        expect(await pgCode(asApp(a, statement)), statement).toBe(PG.insufficientPrivilege);
      }
    }
  });

  it("keeps a paid licence's invoice from tinnox_app in any clause, and lets it read the rest, its offer too", async () => {
    for (const statement of [
      'SELECT stripe_invoice_id FROM licence_grant',
      'SELECT id FROM licence_grant WHERE stripe_invoice_id IS NOT NULL',
      'SELECT id FROM licence_grant ORDER BY stripe_invoice_id',
      'SELECT count(stripe_invoice_id) FROM licence_grant',
      'SELECT reason FROM licence_grant GROUP BY reason, stripe_invoice_id',
    ]) {
      expect(await pgCode(asApp(a, statement)), statement).toBe(PG.insufficientPrivilege);
    }
    const read = `SELECT ${LICENCE_READABLE.join(', ')} FROM licence_grant WHERE id = $1`;
    expect((await asApp(a, read, [paid])).rows).toMatchObject([
      { id: paid, reason: 'payment', offer_id: paidOffer },
    ]);
    expect((await asApp(b, read, [paid])).rows).toEqual([]);
  });

  it('refuses tinnox_app every write of a paid licence', async () => {
    const offerId = await offered(a);
    for (const statement of [
      ...everyWrite('licence_grant', 'ends_at'),
      `INSERT INTO licence_grant (${LICENCE_WRITTEN.join(', ')})
       VALUES ('stripe', now() + interval '1 month', '${licenceNumber()}', '${offerId}',
               app_org_id(), 'professional', 'payment', '${reference()}', 5, now(), '${invoiceId()}')`,
      `UPDATE licence_grant SET offer_id = '${offerId}'`,
      `UPDATE licence_grant SET stripe_invoice_id = '${invoiceId()}'`,
      'UPDATE licence_grant SET offer_id = NULL, stripe_invoice_id = NULL',
    ]) {
      expect(await pgCode(asApp(a, statement)), statement).toBe(PG.insufficientPrivilege);
    }
  });

  it('lets tinnox_app reach the three tables through the two functions', async () => {
    // A customer is looked up before the organisation is known, so with none set.
    const orgOf = (customer: string) =>
      inTx(clients().pool, async (tx) => {
        const sql = 'SELECT org_id FROM sec.billing_org_by_customer($1)';
        return (await withNoOrgSet(tx).query(sql, [customer])).rows;
      });
    expect(await orgOf(customers.b)).toEqual([{ org_id: b.orgId }]);
    expect(await orgOf(customerId())).toEqual([]);

    const [offerId, invoice, ref, number] = [
      await offered(b),
      invoiceId(),
      reference(),
      licenceNumber(),
    ];
    const { rows } = await asApp(
      b,
      `SELECT outcome, refusal, licence_number, plan, screens
       FROM sec.licence_grant_paid($1, $2, $3, $4, 22000, 'aud', 'card', $5)`,
      [offerId, customers.b, invoice, ref, number],
    );
    const written = { licence_number: number, plan: 'professional', screens: 5 };
    expect(rows).toEqual([{ outcome: 'written', refusal: null, ...written }]);
    expect(
      await asAdministrator(
        `SELECT licence_number, plan, screens, org_id, reason, request_ref, created_by, offer_id
         FROM licence_grant WHERE stripe_invoice_id = $1`,
        [invoice],
      ),
    ).toEqual([
      {
        ...written,
        org_id: b.orgId,
        reason: 'payment',
        request_ref: ref,
        created_by: 'stripe',
        offer_id: offerId,
      },
    ]);
  });

  it('lets tinnox_definer read the columns the functions name, in every organisation, and add a licence', async () => {
    const owner = clients().migrator;
    for (const [table, columns] of [
      ['licence_offer', OFFER_TERMS],
      ['billing_account', ACCOUNT_LINK],
      ['licence_grant', LICENCE_FACTS],
    ] as const) {
      const rows = await asDefiner<{ org_id: string }>(
        owner,
        `SELECT ${columns.join(', ')} FROM ${table}`,
      );
      // It bypasses row-level security, so each statement of the function that writes names the
      // organisation itself.
      const orgs = rows.map((row) => row.org_id);
      expect(orgs, table).toContain(a.orgId);
      expect(orgs, table).toContain(b.orgId);
    }
    const number = licenceNumber();
    expect(
      await asDefiner(
        owner,
        `INSERT INTO licence_grant (${LICENCE_WRITTEN.join(', ')})
         VALUES ('stripe', now() + interval '1 month', $1, $2, $3, 'professional', 'payment', $4, 5,
                 now(), $5)
         RETURNING licence_number`,
        [number, await offered(a), a.orgId, reference(), invoiceId()],
      ),
    ).toEqual([{ licence_number: number }]);
  });

  it('refuses tinnox_definer every other column, and any change or end of a row', async () => {
    const other = { id: 'gen_random_uuid()', created_at: 'now()' };
    const offerId = await offered(a);
    for (const statement of [
      ...OFFER_STAFF_ONLY.map((column) => `SELECT ${column} FROM licence_offer`),
      'SELECT created_at FROM billing_account',
      ...LICENCE_NOT_READ.map((column) => `SELECT ${column} FROM licence_grant`),
      ...everyWrite('licence_offer', 'withdrawn_at'),
      ...everyWrite('billing_account', 'stripe_customer_id'),
      // It may insert a licence: the next lines hold that it never gives the id or the time.
      ...everyWrite('licence_grant', 'ends_at').filter((sql) => !sql.startsWith('INSERT')),
      ...Object.entries(other).map(
        ([column, value]) => `INSERT INTO licence_grant (${LICENCE_WRITTEN.join(', ')}, ${column})
         VALUES ('stripe', now() + interval '1 month', '${licenceNumber()}', '${offerId}',
                 '${a.orgId}', 'professional', 'payment', '${reference()}', 5, now(),
                 '${invoiceId()}', ${value})`,
      ),
    ]) {
      expect(await pgCode(asDefiner(clients().migrator, statement)), statement).toBe(
        PG.insufficientPrivilege,
      );
    }
  });

  it('holds the staff tool to the organisation it entered, in both new tables', async () => {
    const owner = clients().migrator;
    for (const table of ['licence_offer', 'billing_account']) {
      // Row-level security is forced: with no organisation set, the owner sees no row either.
      expect((await owner.query(`SELECT 1 FROM ${table}`)).rowCount, table).toBe(0);
      expect((await asStaff(a, `SELECT DISTINCT org_id FROM ${table}`)).rows, table).toEqual([
        { org_id: a.orgId },
      ]);
      for (const change of [`UPDATE ${table} SET created_at = now()`, `DELETE FROM ${table}`]) {
        const { rowCount } = await asStaff(a, `${change} WHERE org_id = $1`, [b.orgId]);
        expect(rowCount, change).toBe(0);
      }
    }
    expect(await pgCode(offered(a, { org_id: b.orgId }))).toBe(PG.rlsViolation);
    expect(await pgCode(linked(a, customerId(), b.orgId))).toBe(PG.rlsViolation);
    // An organisation that does not exist has no offer and no customer.
    const nobody: Org = { orgId: testOrgId(randomUUID()) };
    expect(await pgViolation(offered(nobody))).toEqual(
      refused('licence_offer_org_id_fkey', PG.foreignKey),
    );
    expect(await pgViolation(linked(nobody, customerId()))).toEqual(
      refused('billing_account_org_id_fkey', PG.foreignKey),
    );
  });
});
