/**
 * What a paid Stripe invoice writes, and what it can never do: sec.licence_grant_paid and
 * sec.billing_org_by_customer (0043; docs/licence-stripe-design.md sections 5.2, 5.3 and 6.3),
 * through licenceGrantPaid and billingOrgByCustomer, as the runtime role. The limits are the ones
 * DEC-50 names. What the tables themselves hold, and who may do what with them, is in
 * migration-0043.integration.test.ts.
 *
 * Where a test names a period, its offer has a first day years ahead, so the period is known before
 * the test runs. Those instants are Sydney's wall clock with its offset written out, worked out
 * from a calendar: +11:00 is summer time, which ends on 4 April 2032, and +10:00 the rest of the
 * year.
 */
import { randomUUID } from 'node:crypto';
import type { LicencePaymentRefusal } from '@tinnox/contracts';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  billingOrgByCustomer,
  licenceGrantPaid,
  lockLicencePayments,
  poolAsTx,
  type Autocommit,
  type LicenceNumberDraw,
  type OrgId,
  type OrgTx,
  type PaidInvoice,
  type PaidLicence,
} from '../src/index.ts';
import {
  databaseOn,
  heldOrgTx,
  heldTransactions,
  waitForLockWaiters,
  withOrg,
  type HeldOrgTx,
  type Pool,
} from '../src/testing.ts';
import {
  PG,
  appPool,
  asSuperuser,
  createOrg,
  licenceNumber,
  migratorClient,
  pgViolation,
} from './support.ts';

let pool: Pool;
let db: Autocommit;
let migrator: pg.Client;

beforeAll(async () => {
  pool = appPool('runs the payment functions directly, as the runtime role', 4);
  db = poolAsTx(databaseOn(pool));
  migrator = await migratorClient();
});
afterAll(async () => {
  await pool.end();
  await migrator.end();
});

/** One statement as the staff tool sends it: as the tables' owner, inside the organisation. */
async function asStaff<R extends pg.QueryResultRow = pg.QueryResultRow>(
  { orgId }: { readonly orgId: OrgId },
  sql: string,
  values: unknown[] = [],
): Promise<R[]> {
  await migrator.query('BEGIN');
  try {
    await migrator.query("SELECT set_config('app.org_id', $1, true)", [orgId]);
    const { rows } = await migrator.query<R>(sql, values);
    await migrator.query('COMMIT');
    return rows;
  } catch (error) {
    await migrator.query('ROLLBACK');
    throw error;
  }
}

/** An id of Stripe's, new each time. */
const stripeId = (prefix: 'cus_' | 'in_'): string => `${prefix}${randomUUID().replaceAll('-', '')}`;

interface Customer {
  readonly orgId: OrgId;
  readonly customerId: string;
}
/** A new organisation with a Stripe customer of its own, no licence and no offer. */
async function newCustomer(): Promise<Customer> {
  const { orgId } = await createOrg(migrator, 'Paid licence');
  const customerId = stripeId('cus_');
  await asStaff(
    { orgId },
    'INSERT INTO billing_account (org_id, stripe_customer_id) VALUES ($1, $2)',
    [orgId, customerId],
  );
  return { orgId, customerId };
}

/** The price of every offer here that names no other: A$220. */
const PRICE = 22_000;

/** One row of the organisation as the staff tool writes it, and its id. */
async function inserted(
  org: Customer,
  table: 'licence_offer' | 'licence_grant',
  columns: Record<string, unknown>,
): Promise<string> {
  const row = { org_id: org.orgId, created_by: 'test.staff', ...columns };
  const values = Object.values(row);
  const [first] = await asStaff<{ id: string }>(
    org,
    `INSERT INTO ${table} (${Object.keys(row).join(', ')})
     VALUES (${values.map((_, i) => `$${String(i + 1)}`).join(', ')}) RETURNING id`,
    values,
  );
  if (first === undefined) throw new Error(`no row was inserted into ${table}`);
  return first.id;
}

/** An offer of staff's: five screens for A$220 a month, unless `terms` differ. */
const offered = (org: Customer, terms: Record<string, unknown> = {}) =>
  inserted(org, 'licence_offer', {
    plan: 'professional',
    screens: 5,
    interval: 'month',
    amount_cents: PRICE,
    currency: 'aud',
    bank_transfer: false,
    request_ref: `Q-${randomUUID()}`,
    ...terms,
  });

/** A licence of staff's: a contract for December 2026, unless `columns` differ. */
const granted = (org: Customer, columns: Record<string, unknown> = {}) =>
  inserted(org, 'licence_grant', {
    licence_number: licenceNumber(),
    plan: 'custom',
    screens: 3,
    starts_at: '2026-12-01T00:00+11:00',
    ends_at: '2027-01-01T00:00+11:00',
    reason: 'contract',
    request_ref: `REQ-${randomUUID()}`,
    ...columns,
  });

/** The first instant a licence counts and the first instant after it. */
type Period = readonly [from: string, to: string];

/** The columns of a licence that runs now and ends within the 7 days of a monthly offer. */
const running = () => {
  const now = Date.now();
  return { starts_at: new Date(now - 6 * DAY_MS), ends_at: new Date(now + DAY_MS) };
};
const DAY_MS = 24 * 60 * 60 * 1000;

/** A licence that an earlier payment of the offer bought. */
const paidBefore = (org: Customer, offerId: string, period: Record<string, unknown>) =>
  granted(org, {
    reason: 'payment',
    created_by: 'stripe',
    offer_id: offerId,
    stripe_invoice_id: stripeId('in_'),
    ...period,
  });

/** A new invoice of the organisation's for the offer, paid by card, unless `facts` differ. */
const invoiceFor = (
  org: Customer,
  offerId: string | null,
  facts: Partial<PaidInvoice> = {},
): PaidInvoice => ({
  offerId,
  customerId: org.customerId,
  invoiceId: stripeId('in_'),
  requestRef: `INV-${randomUUID()}`,
  amountCents: PRICE,
  currency: 'aud',
  method: 'card',
  ...facts,
});

/** The payment, in a transaction of its own that commits. */
const pay = (org: Customer, invoice: PaidInvoice, draw?: LicenceNumberDraw) =>
  withOrg(pool, org.orgId, (tx) => licenceGrantPaid(tx, invoice, draw));

/** The licence of an answer that must be `written`. */
function written(answer: PaidLicence) {
  if (answer.outcome !== 'written') throw new Error(`no licence: ${JSON.stringify(answer)}`);
  return answer;
}
const bought = async (org: Customer, invoice: PaidInvoice, draw?: LicenceNumberDraw) =>
  written(await pay(org, invoice, draw));

const CALL = 'SELECT * FROM sec.licence_grant_paid($1, $2, $3, $4, $5, $6, $7, $8)';
/** What CALL is given for the invoice. */
const argumentsOf = (i: PaidInvoice, number = licenceNumber()): unknown[] => [
  ...[i.offerId, i.customerId, i.invoiceId, i.requestRef, i.amountCents, i.currency, i.method],
  number,
];

/** The row the function itself answers, which licenceGrantPaid makes its answer from. */
const answered = (org: Customer, invoice: PaidInvoice, number?: string) =>
  withOrg(pool, org.orgId, async (tx) => {
    const { rows } = await tx.query(CALL, argumentsOf(invoice, number));
    expect(rows).toHaveLength(1);
    return rows[0];
  });

/** Every licence of every organisation, in every column, to the microsecond. */
const everyLicence = () =>
  asSuperuser(
    async (admin) =>
      (
        await admin.query<{ row: Record<string, unknown> }>(
          'SELECT to_jsonb(g) AS row FROM licence_grant g ORDER BY id',
        )
      ).rows,
  );

/** What a payment that must write nothing answers: every licence is as it was, and none is new. */
async function unwritten(org: Customer, invoice: PaidInvoice) {
  const before = await everyLicence();
  const answer = await pay(org, invoice);
  expect(await everyLicence()).toEqual(before);
  return answer;
}

/** The database's clock, to the millisecond, as a licence holds it. */
const clock = async (on: Autocommit | OrgTx = db): Promise<string> => {
  const { rows } = await on.query<{ now: Date }>('SELECT clock_timestamp() AS now');
  return rows[0]?.now.toISOString() ?? '';
};

const utc = (sydney: string): string => new Date(sydney).toISOString();

describe('a paid invoice', () => {
  it("writes a licence on the offer's plan and screens, and answers with the row it stored", async () => {
    const org = await newCustomer();
    const offerId = await offered(org, {
      plan: 'essential',
      screens: 7,
      not_before: '2032-03-01T09:30+11:00',
    });
    const invoice = invoiceFor(org, offerId, { requestRef: 'A1B2C3-0007' });
    const number = licenceNumber();

    expect(await pay(org, invoice, () => number)).toEqual({
      outcome: 'written',
      licenceNumber: number,
      plan: 'essential',
      screens: 7,
      startsAt: utc('2032-03-01T09:30+11:00'),
      endsAt: utc('2032-04-02T00:00+11:00'),
    });
    expect(await asStaff(org, 'SELECT * FROM licence_grant')).toEqual([
      {
        id: expect.any(String) as unknown,
        org_id: org.orgId,
        licence_number: number,
        plan: 'essential',
        screens: 7,
        starts_at: new Date('2032-03-01T09:30+11:00'),
        ends_at: new Date('2032-04-02T00:00+11:00'),
        reason: 'payment',
        request_ref: 'A1B2C3-0007',
        created_by: 'stripe',
        created_at: expect.any(Date) as unknown,
        offer_id: offerId,
        stripe_invoice_id: invoice.invoiceId,
      },
    ]);
  });

  // The most that the tables take.
  it('writes the largest offer, on the longest ids and reference', async () => {
    const org = await newCustomer();
    const customerId = stripeId('cus_').padEnd(255, 'Z');
    await asStaff(org, 'UPDATE billing_account SET stripe_customer_id = $1', [customerId]);
    const amountCents = 100_000_000;
    const offerId = await offered(org, { screens: 10_000, amount_cents: amountCents });
    const invoice = invoiceFor(org, offerId, {
      customerId,
      invoiceId: stripeId('in_').padEnd(255, 'Z'),
      requestRef: 'INV-'.padEnd(64, 'Z'),
      amountCents,
    });
    expect(await bought(org, invoice)).toMatchObject({ screens: 10_000 });
    expect(await asStaff(org, 'SELECT request_ref, stripe_invoice_id FROM licence_grant')).toEqual([
      { request_ref: invoice.requestRef, stripe_invoice_id: invoice.invoiceId },
    ]);
  });

  // The answer goes through a JavaScript date, which holds no microseconds.
  it('starts at once when nothing comes before it, at the very instant it answers', async () => {
    const org = await newCustomer();
    const { startsAt } = await bought(org, invoiceFor(org, await offered(org)));
    expect(
      await asStaff(org, 'SELECT 1 FROM licence_grant WHERE starts_at = $1', [startsAt]),
    ).toHaveLength(1);
  });

  it('[B26.10] is answered already the second time, with the number of its licence, and writes nothing', async () => {
    const org = await newCustomer();
    const invoice = invoiceFor(org, await offered(org));
    const { licenceNumber: number } = await bought(org, invoice);
    expect(await unwritten(org, invoice)).toEqual({ outcome: 'already', licenceNumber: number });
  });

  // 'already' comes before every check, so a message sent again is never reported as a refusal.
  it.each<{ since: string; sql?: string; facts?: Partial<PaidInvoice> }>([
    { since: 'its offer was withdrawn', sql: 'UPDATE licence_offer SET withdrawn_at = now()' },
    {
      since: 'its organisation has another customer',
      sql: "UPDATE billing_account SET stripe_customer_id = 'cus_Relinked' || md5(org_id::text)",
    },
    { since: 'its licence was voided', sql: 'UPDATE licence_grant SET ends_at = starts_at' },
    {
      since: 'its licence is over',
      sql: "UPDATE licence_grant SET starts_at = starts_at - interval '40 days', ends_at = starts_at - interval '1 day'",
    },
    { since: 'it was refunded', facts: { amountCents: 0 } },
    { since: 'it names no offer any more', facts: { offerId: null } },
    { since: 'it has another number', facts: { requestRef: 'A1B2C3-0008' } },
  ])('is still answered already when $since', async ({ sql, facts }) => {
    const org = await newCustomer();
    const invoice = invoiceFor(org, await offered(org));
    const { licenceNumber: number } = await bought(org, invoice);
    if (sql !== undefined) expect(await asStaff(org, `${sql} RETURNING 1`)).toHaveLength(1);
    // Another paid licence of the organisation, whose number is not the answer.
    await paidBefore(org, await offered(org), running());
    expect(await unwritten(org, { ...invoice, ...facts })).toEqual({
      outcome: 'already',
      licenceNumber: number,
    });
  });
});

const refused = (refusal: LicencePaymentRefusal) => ({ outcome: 'refused', refusal });

describe('a payment that is refused, and writes nothing', () => {
  // Nobody can tell from here whether that licence was for this payment: staff look.
  it.each([
    ['runs', { starts_at: '2026-11-01T00:00+11:00', ends_at: '2032-02-01T00:00+11:00' }],
    ['is void', { starts_at: '2026-12-01T00:00+11:00', ends_at: '2026-12-01T00:00+11:00' }],
    ['is over', { starts_at: '2026-11-01T00:00+11:00', ends_at: '2026-12-01T00:00+11:00' }],
    ['is to come', { starts_at: '2032-01-01T00:00+11:00', ends_at: '2032-02-01T00:00+11:00' }],
  ])(
    'is reference_taken when a licence of the organisation has its reference, one that %s',
    async (_state, period) => {
      const org = await newCustomer();
      const invoice = invoiceFor(org, await offered(org));
      await granted(org, { request_ref: invoice.requestRef, ...period });
      expect(await unwritten(org, invoice)).toEqual(refused('reference_taken'));
    },
  );

  it("is reference_taken when staff granted a licence under the invoice's id; another organisation's does not count", async () => {
    const org = await newCustomer();
    const invoice = invoiceFor(org, await offered(org));
    const period = { starts_at: '2032-01-01T00:00+11:00', ends_at: '2032-02-01T00:00+11:00' };
    await granted(await newCustomer(), { request_ref: invoice.invoiceId, ...period });
    const other = invoiceFor(org, invoice.offerId);
    await granted(org, { request_ref: other.invoiceId, ...period });
    expect(await unwritten(org, other)).toEqual(refused('reference_taken'));
    await bought(org, invoice);
  });

  it("[B26.10] is customer_mismatch when its Stripe customer is not the organisation's", async () => {
    const org = await newCustomer();
    const offerId = await offered(org);
    // One that no organisation has, and one that another organisation has.
    for (const { customerId } of [{ customerId: stripeId('cus_') }, await newCustomer()]) {
      expect(await unwritten(org, invoiceFor(org, offerId, { customerId }))).toEqual(
        refused('customer_mismatch'),
      );
    }
  });

  it('is customer_mismatch when the organisation has no Stripe customer', async () => {
    const org = await newCustomer();
    const invoice = invoiceFor(org, await offered(org));
    await asStaff(org, 'DELETE FROM billing_account');
    expect(await unwritten(org, invoice)).toEqual(refused('customer_mismatch'));
  });

  // Stripe tells capital letters from small ones in its ids.
  it('is customer_mismatch, and names no organisation, for a customer id that only looks like its own', async () => {
    const org = await newCustomer();
    const { customerId } = org;
    const offerId = await offered(org);
    for (const other of [
      `cus_${customerId.slice(4).toUpperCase()}`,
      `${customerId}0`,
      customerId.slice(0, -1),
    ]) {
      expect(await billingOrgByCustomer(db, other)).toBeNull();
      expect(await unwritten(org, invoiceFor(org, offerId, { customerId: other }))).toEqual(
        refused('customer_mismatch'),
      );
    }
  });

  it('is not taken for a paid invoice whose id only looks like its own', async () => {
    const org = await newCustomer();
    const offerId = await offered(org);
    const { invoiceId } = invoiceFor(org, offerId);
    await bought(org, invoiceFor(org, offerId, { invoiceId }));
    for (const other of [
      `in_${invoiceId.slice(3).toUpperCase()}`,
      `${invoiceId}0`,
      invoiceId.slice(0, -1),
    ]) {
      expect(await unwritten(org, invoiceFor(org, offerId, { invoiceId: other }))).toEqual(
        refused('too_far_ahead'),
      );
    }
  });

  it('is offer_unknown when it names no offer, or one that does not exist', async () => {
    const org = await newCustomer();
    await offered(org);
    for (const offerId of [null, randomUUID()]) {
      expect(await unwritten(org, invoiceFor(org, offerId))).toEqual(refused('offer_unknown'));
    }
  });

  it('[B26.10] is offer_unknown for an offer of another organisation, in the very row an offer that does not exist gets', async () => {
    const org = await newCustomer();
    const other = await newCustomer();
    const answers = (offerId: string) => answered(org, invoiceFor(org, offerId));
    const before = await everyLicence();
    const unknown = await answers(randomUUID());
    expect(unknown).toEqual({
      ...{ outcome: 'refused', refusal: 'offer_unknown', licence_number: null },
      ...{ plan: null, screens: null, starts_at: null, ends_at: null },
    });
    // One that could be paid there, a withdrawn one, and one at another price.
    expect(await answers(await offered(other))).toEqual(unknown);
    expect(await answers(await offered(other, { withdrawn_at: new Date() }))).toEqual(unknown);
    expect(await answers(await offered(other, { amount_cents: 1 }))).toEqual(unknown);
    expect(await everyLicence()).toEqual(before);
  });

  it('[B26.10] is offer_withdrawn when staff have withdrawn its offer', async () => {
    const org = await newCustomer();
    const offerId = await offered(org, { withdrawn_at: '2026-12-01T00:00+11:00' });
    expect(await unwritten(org, invoiceFor(org, offerId))).toEqual(refused('offer_withdrawn'));
  });

  it('is offer_withdrawn when staff have withdrawn its offer from a day to come', async () => {
    const org = await newCustomer();
    const offerId = await offered(org, { withdrawn_at: '2032-01-01T00:00+11:00' });
    expect(await unwritten(org, invoiceFor(org, offerId))).toEqual(refused('offer_withdrawn'));
  });

  // A credit note can leave nothing of an invoice, or part of it (design section 6.3).
  it('is amount_mismatch at nothing, below nothing and at part of the price, for the next period too', async () => {
    const org = await newCustomer();
    const offerId = await offered(org, { interval: 'year' });
    for (const next of [false, true]) {
      if (next) await bought(org, invoiceFor(org, offerId));
      for (const amountCents of [0, -PRICE, PRICE / 2, PRICE / 10]) {
        expect(await unwritten(org, invoiceFor(org, offerId, { amountCents }))).toEqual(
          refused('amount_mismatch'),
        );
      }
    }
  });

  it('[B26.10] is amount_mismatch a cent below the price, and a cent above it', async () => {
    const org = await newCustomer();
    const offerId = await offered(org);
    for (const amountCents of [PRICE - 1, PRICE + 1]) {
      expect(await unwritten(org, invoiceFor(org, offerId, { amountCents }))).toEqual(
        refused('amount_mismatch'),
      );
    }
  });

  it('[B26.10] is amount_mismatch in another currency, at the same number of cents', async () => {
    const org = await newCustomer();
    const invoice = invoiceFor(org, await offered(org), { currency: 'usd' });
    expect(await unwritten(org, invoice)).toEqual(refused('amount_mismatch'));
  });

  it('[B26.10] is method_not_allowed by bank transfer, unless its offer allows one', async () => {
    const org = await newCustomer();
    const cardOnly = await offered(org, { interval: 'year' });
    const byTransfer = invoiceFor(org, cardOnly, { method: 'bank_transfer' });
    expect(await unwritten(org, byTransfer)).toEqual(refused('method_not_allowed'));
    await bought(org, invoiceFor(org, cardOnly));
    for (const method of ['bank_transfer', 'card'] as const) {
      const either = await offered(org, { interval: 'year', bank_transfer: true });
      await bought(org, invoiceFor(org, either, { method }));
    }
  });

  it.each(['month', 'year'])(
    '[B26.10] is too_far_ahead when the %s after this one is paid at the same time',
    async (interval) => {
      const org = await newCustomer();
      const offerId = await offered(org, { interval });
      await bought(org, invoiceFor(org, offerId));
      expect(await unwritten(org, invoiceFor(org, offerId))).toEqual(refused('too_far_ahead'));
    },
  );

  it('is too_far_ahead by bank transfer too', async () => {
    const org = await newCustomer();
    const offerId = await offered(org, { interval: 'year', bank_transfer: true });
    const byTransfer = () => invoiceFor(org, offerId, { method: 'bank_transfer' });
    await bought(org, byTransfer());
    expect(await unwritten(org, byTransfer())).toEqual(refused('too_far_ahead'));
  });

  // At the last minute of the day before the first on which it is written (below, one period at a
  // time).
  it.each([
    {
      interval: 'month',
      days: 7,
      not_before: '2032-03-24T23:59+11:00',
      last: { starts_at: '2032-03-01T00:00+11:00', ends_at: '2032-04-01T00:00+11:00' },
    },
    {
      interval: 'year',
      days: 60,
      not_before: '2032-05-01T23:59+10:00',
      last: { starts_at: '2031-07-01T00:00+10:00', ends_at: '2032-07-01T00:00+10:00' },
    },
  ])(
    '[B26.10] is too_far_ahead more than $days days before the last paid $interval ends',
    async ({ interval, not_before, last }) => {
      const org = await newCustomer();
      const offerId = await offered(org, { interval, not_before });
      await paidBefore(org, offerId, last);
      expect(await unwritten(org, invoiceFor(org, offerId))).toEqual(refused('too_far_ahead'));
    },
  );

  it('[B26.10] is named by the first check it fails, in the order of design section 5.2', async () => {
    const org = await newCustomer();
    const other = await newCustomer();
    const offerId = await offered(org);
    const paid = invoiceFor(org, offerId);
    const { licenceNumber: number } = await bought(org, paid);
    await asStaff(org, 'UPDATE licence_offer SET withdrawn_at = now()');
    // It fails every check at once, and is then put right one check at a time.
    let invoice: PaidInvoice = {
      offerId: await offered(other),
      customerId: other.customerId,
      invoiceId: paid.invoiceId,
      requestRef: paid.requestRef,
      amountCents: PRICE - 1,
      currency: 'usd',
      method: 'bank_transfer',
    };
    const corrected = (facts: Partial<PaidInvoice>) => {
      invoice = { ...invoice, ...facts };
      return unwritten(org, invoice);
    };
    expect(await unwritten(org, invoice)).toEqual({ outcome: 'already', licenceNumber: number });
    expect(await corrected({ invoiceId: stripeId('in_') })).toEqual(refused('reference_taken'));
    expect(await corrected({ requestRef: 'A1B2C3-0009' })).toEqual(refused('customer_mismatch'));
    expect(await corrected({ customerId: org.customerId })).toEqual(refused('offer_unknown'));
    expect(await corrected({ offerId })).toEqual(refused('offer_withdrawn'));
    await asStaff(org, 'UPDATE licence_offer SET withdrawn_at = NULL');
    expect(await unwritten(org, invoice)).toEqual(refused('amount_mismatch'));
    expect(await corrected({ amountCents: PRICE, currency: 'aud' })).toEqual(
      refused('method_not_allowed'),
    );
    expect(await corrected({ method: 'card' })).toEqual(refused('too_far_ahead'));
  });
});

// The words of DEC-50, one test for each limit, but for two that are held above: only an offer of
// the organisation that is not withdrawn (offer_unknown, offer_withdrawn), and only at its price
// (amount_mismatch).
describe('what the API may write (DEC-50)', () => {
  it('only the function writes: the runtime role itself inserts, changes, deletes and locks no licence', async () => {
    const org = await newCustomer();
    const id = await granted(org);
    const before = await everyLicence();
    for (const [sql, values] of [
      [
        `INSERT INTO licence_grant (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref, created_by)
         VALUES ($1, $2, 'custom', 3, now(), now() + interval '1 month', 'contract', 'REQ-API', 'api')`,
        [org.orgId, licenceNumber()],
      ],
      ['UPDATE licence_grant SET ends_at = ends_at WHERE id = $1', [id]],
      ['DELETE FROM licence_grant WHERE id = $1', [id]],
      ['SELECT id FROM licence_grant WHERE id = $1 FOR UPDATE', [id]],
    ] as const) {
      const sent = withOrg(pool, org.orgId, (tx) => tx.query(sql, [...values]));
      await expect(sent, sql).rejects.toMatchObject({
        code: PG.insufficientPrivilege,
        message: 'permission denied for table licence_grant',
      });
    }
    expect(await everyLicence()).toEqual(before);
  });

  // In the same organisation it is 'already' (above). In another, the function never says so: that
  // would name a licence of an organisation that is not the caller's.
  it('at most one licence for each invoice, in every organisation together', async () => {
    const org = await newCustomer();
    const other = await newCustomer();
    const { invoiceId } = invoiceFor(org, null);
    await bought(org, invoiceFor(org, await offered(org), { invoiceId }));
    const again = invoiceFor(other, await offered(other), { invoiceId });
    const before = await everyLicence();
    expect(await pgViolation(pay(other, again))).toEqual({
      code: PG.unique,
      constraint: 'licence_grant_invoice_key',
    });
    expect(await everyLicence()).toEqual(before);
  });

  // The offers with licences paid before are paid 7 and 60 days before the last of those ends: the
  // first day on which that is not too_far_ahead.
  it.each<{ buys: string; terms: Record<string, unknown>; paid: Period[]; period: Period }>([
    {
      buys: 'a month and the rest of its first day',
      terms: { interval: 'month', not_before: '2032-03-01T09:30+11:00' },
      paid: [],
      period: ['2032-03-01T09:30+11:00', '2032-04-02T00:00+11:00'],
    },
    {
      buys: 'a month after three that were paid',
      terms: { interval: 'month', not_before: '2032-03-25T00:00+11:00' },
      paid: [
        ['2032-01-01T00:00+11:00', '2032-02-01T00:00+11:00'],
        ['2032-02-01T00:00+11:00', '2032-03-01T00:00+11:00'],
        ['2032-03-01T00:00+11:00', '2032-04-01T00:00+11:00'],
      ],
      period: ['2032-04-01T00:00+11:00', '2032-05-01T00:00+10:00'],
    },
    {
      buys: 'a year and the rest of its first day',
      terms: { interval: 'year', not_before: '2032-06-30T14:00+10:00' },
      paid: [],
      period: ['2032-06-30T14:00+10:00', '2033-07-01T00:00+10:00'],
    },
    {
      buys: 'a year after two that were paid',
      terms: { interval: 'year', not_before: '2032-05-02T00:00+10:00' },
      paid: [
        ['2030-07-01T00:00+10:00', '2031-07-01T00:00+10:00'],
        ['2031-07-01T00:00+10:00', '2032-07-01T00:00+10:00'],
      ],
      period: ['2032-07-01T00:00+10:00', '2033-07-01T00:00+10:00'],
    },
  ])('[B26.10] one period at a time: $buys', async ({ terms, paid, period: [from, to] }) => {
    const org = await newCustomer();
    const offerId = await offered(org, terms);
    for (const [starts_at, ends_at] of paid) await paidBefore(org, offerId, { starts_at, ends_at });
    expect(await bought(org, invoiceFor(org, offerId))).toMatchObject({
      startsAt: utc(from),
      endsAt: utc(to),
    });
  });

  it("on the offer's own terms: its plan, its screens and its price, not those of the offer it follows", async () => {
    const org = await newCustomer();
    const small = await offered(org, { plan: 'essential', screens: 1, amount_cents: 1_100 });
    const large = await offered(org, {
      plan: 'custom',
      screens: 40,
      amount_cents: 88_000,
      follows_offer_id: small,
    });
    const forLarge = invoiceFor(org, large, { amountCents: 1_100 });
    expect(await unwritten(org, forLarge)).toEqual(refused('amount_mismatch'));
    expect(await bought(org, { ...forLarge, amountCents: 88_000 })).toMatchObject({
      plan: 'custom',
      screens: 40,
    });
    expect(await bought(org, invoiceFor(org, small, { amountCents: 1_100 }))).toMatchObject({
      plan: 'essential',
      screens: 1,
    });
    expect(await asStaff(org, 'SELECT plan, screens FROM licence_grant ORDER BY screens')).toEqual([
      { plan: 'essential', screens: 1 },
      { plan: 'custom', screens: 40 },
    ]);
  });

  it('it changes and ends no licence: each that stood before is the same in every column', async () => {
    const org = await newCustomer();
    const followed = await offered(org);
    const offerId = await offered(org, { follows_offer_id: followed });
    await granted(org);
    await granted(org, { reason: 'trial', ...running() });
    await paidBefore(org, followed, running());
    await paidBefore(org, offerId, running());
    // A void one, and one of another organisation.
    await granted(org, { starts_at: '2027-01-01T00:00Z', ends_at: '2027-01-01T00:00Z' });
    await granted(await newCustomer(), running());
    const before = await everyLicence();
    const { licenceNumber: number } = await bought(org, invoiceFor(org, offerId));
    const after = await everyLicence();
    expect(after.filter(({ row }) => row['licence_number'] !== number)).toEqual(before);
    expect(after).toHaveLength(before.length + 1);
  });
});

// licenceGrantPaid would not show it, so the function is asked itself.
describe('what the function answers when it writes nothing', () => {
  const nothing = {
    ...{ refusal: null, licence_number: null },
    ...{ plan: null, screens: null, starts_at: null, ends_at: null },
  };
  it('is one row: the number of the licence that was there, or the reason, and nothing of the offer', async () => {
    const org = await newCustomer();
    const offerId = await offered(org);
    const paid = invoiceFor(org, offerId);
    const { licenceNumber: number } = await bought(org, paid);
    expect(await answered(org, paid)).toEqual({
      ...nothing,
      outcome: 'already',
      licence_number: number,
    });
    expect(await answered(org, invoiceFor(org, offerId))).toEqual({
      ...nothing,
      outcome: 'refused',
      refusal: 'too_far_ahead',
    });
  });
});

// tinnox_definer, which owns the function, sees the rows of every organisation: only the function's
// own words keep it to the caller's.
describe('the licences of another organisation', () => {
  it('neither take the reference of a payment nor move its first day, as its own running trial does', async () => {
    const org = await newCustomer();
    const other = await newCustomer();
    const trial = { reason: 'trial', ...running() };
    const invoice = invoiceFor(org, await offered(org));
    await granted(other, { ...trial, request_ref: invoice.requestRef });
    const before = await clock();
    const { startsAt } = await bought(org, invoice);
    expect(startsAt >= before && startsAt <= (await clock())).toBe(true);

    // The other organisation's payment starts where its trial ends.
    expect(await bought(other, invoiceFor(other, await offered(other)))).toMatchObject({
      startsAt: trial.ends_at.toISOString(),
    });
  });
});

describe('a licence number that another licence has', () => {
  it('is answered number_taken by the function, which writes nothing', async () => {
    const org = await newCustomer();
    const other = await newCustomer();
    const number = licenceNumber();
    await granted(other, { licence_number: number });
    const before = await everyLicence();
    expect(await answered(org, invoiceFor(org, await offered(org)), number)).toEqual({
      outcome: 'number_taken',
      refusal: null,
      licence_number: null,
      plan: null,
      screens: null,
      starts_at: null,
      ends_at: null,
    });
    expect(await everyLicence()).toEqual(before);
  });

  it('is drawn again, and the payment writes its one licence', async () => {
    const org = await newCustomer();
    const [theirs, own, free] = [licenceNumber(), licenceNumber(), licenceNumber()];
    await granted(await newCustomer(), { licence_number: theirs });
    await granted(org, { licence_number: own });
    const numbers = [theirs, own, free];
    const { licenceNumber: number } = await bought(
      org,
      invoiceFor(org, await offered(org)),
      () => numbers.shift() ?? '',
    );
    expect(number).toBe(free);
    expect(numbers).toEqual([]);
    expect(
      await asStaff(org, "SELECT licence_number FROM licence_grant WHERE reason = 'payment'"),
    ).toEqual([{ licence_number: free }]);
  });

  it('is drawn five times at most: the payment then fails and writes nothing', async () => {
    const org = await newCustomer();
    const taken = licenceNumber();
    await granted(org, { licence_number: taken });
    const invoice = invoiceFor(org, await offered(org));
    const before = await everyLicence();
    let draws = 0;
    await expect(
      pay(org, invoice, () => {
        draws += 1;
        return taken;
      }),
    ).rejects.toThrow('no free licence number after 5 draws');
    expect(draws).toBe(5);
    expect(await everyLicence()).toEqual(before);
  });
});

describe('two payments at once, on two connections', () => {
  /** Returns once `waiter`, the call of the other side, waits for the lock that `holder` took. */
  const waitsFor = (holder: HeldOrgTx, waiter: Promise<unknown>) =>
    waitForLockWaiters(pool, holder.pid, 1, 'the second side', { locktype: 'advisory', waiter });

  it('of one invoice: the second waits for the first, and is then answered already', async () => {
    const org = await newCustomer();
    const invoice = invoiceFor(org, await offered(org));
    const number = licenceNumber();
    await heldTransactions(pool, org.orgId, async (first, second) => {
      written(await licenceGrantPaid(first.tx, invoice, () => number));
      const waiting = licenceGrantPaid(second.tx, invoice);
      await waitsFor(first, waiting);
      await first.commit();
      expect(await waiting).toEqual({ outcome: 'already', licenceNumber: number });
      await second.commit();
    });
    expect(await asStaff(org, 'SELECT licence_number FROM licence_grant')).toEqual([
      { licence_number: number },
    ]);
  });

  it('[B26.10] of one offer: the second waits for the first, and is then too_far_ahead', async () => {
    const org = await newCustomer();
    const offerId = await offered(org);
    await heldTransactions(pool, org.orgId, async (first, second) => {
      written(await licenceGrantPaid(first.tx, invoiceFor(org, offerId)));
      const waiting = licenceGrantPaid(second.tx, invoiceFor(org, offerId));
      await waitsFor(first, waiting);
      await first.commit();
      expect(await waiting).toEqual(refused('too_far_ahead'));
      await second.commit();
    });
    expect(await asStaff(org, 'SELECT 1 FROM licence_grant')).toHaveLength(1);
  });

  // The caller answers it with 503, and Stripe sends the message again (design section 6.3).
  it('throws the lock timeout when the wait is too long, and never calls it a refusal', async () => {
    const org = await newCustomer();
    const invoice = invoiceFor(org, await offered(org));
    await heldTransactions(pool, org.orgId, async (change, payment) => {
      await lockLicencePayments(change.tx);
      await payment.tx.query("SET LOCAL lock_timeout = '50ms'");
      await expect(licenceGrantPaid(payment.tx, invoice)).rejects.toMatchObject({ code: '55P03' });
    });
  });

  it('of two organisations: neither waits for the other', async () => {
    const org = await newCustomer();
    const other = await newCustomer();
    const theirs = invoiceFor(other, await offered(other));
    const first = await heldOrgTx(pool, org.orgId);
    try {
      written(await licenceGrantPaid(first.tx, invoiceFor(org, await offered(org))));
      // The first is still open: a wait for it would end on the pool's lock timeout.
      await bought(other, theirs);
    } finally {
      await first.rollback();
    }
  });

  it('waits for a change that holds lockLicencePayments, and starts no earlier than that lock was free', async () => {
    const org = await newCustomer();
    const invoice = invoiceFor(org, await offered(org));
    await heldTransactions(pool, org.orgId, async (change, payment) => {
      await lockLicencePayments(change.tx);
      const waiting = licenceGrantPaid(payment.tx, invoice);
      await waitsFor(change, waiting);
      // The payment waits already, so in 10 ms a clock that it read before is behind this one.
      await change.tx.query('SELECT pg_sleep(0.01)');
      const free = await clock(change.tx);
      await change.commit();
      expect(written(await waiting).startsAt >= free).toBe(true);
      await payment.commit();
    });
  });

  // Item 35 of the design: whatever the function reads, it reads after the wait.
  it.each<{ staff: string; sql: string; refusal?: LicencePaymentRefusal }>([
    {
      staff: 'withdraw its offer',
      sql: 'UPDATE licence_offer SET withdrawn_at = now()',
      refusal: 'offer_withdrawn',
    },
    {
      staff: 'link another customer',
      sql: "UPDATE billing_account SET stripe_customer_id = 'cus_Relinked' || md5(org_id::text)",
      refusal: 'customer_mismatch',
    },
    {
      staff: 'give a licence its reference',
      sql: "UPDATE licence_grant SET request_ref = 'INV-WAITED' WHERE reason = 'contract'",
      refusal: 'reference_taken',
    },
    {
      staff: 'end the running trial',
      sql: "UPDATE licence_grant SET ends_at = now() WHERE reason = 'trial'",
    },
    {
      staff: 'end the licence of the offer it follows',
      sql: "UPDATE licence_grant SET ends_at = now() WHERE reason = 'payment'",
    },
  ])(
    'waits for a change in which staff $staff, and then goes by it',
    async ({ staff, sql, refusal }) => {
      const org = await newCustomer();
      await granted(org);
      if (staff.includes('trial')) await granted(org, { reason: 'trial', ...running() });
      const followed = await offered(org);
      if (staff.includes('follows')) await paidBefore(org, followed, running());
      const offerId = await offered(org, { follows_offer_id: followed });
      const invoice = invoiceFor(org, offerId, { requestRef: 'INV-WAITED' });
      await heldTransactions(pool, org.orgId, async (change, payment) => {
        await lockLicencePayments(change.tx);
        const waiting = licenceGrantPaid(payment.tx, invoice);
        await waitsFor(change, waiting);
        expect(await asStaff(org, `${sql} RETURNING 1`)).not.toEqual([]);
        await change.commit();
        const answer = await waiting;
        if (refusal !== undefined) expect(answer).toEqual(refused(refusal));
        // What held it back has ended, so it starts at once.
        else expect(written(answer).startsAt <= (await clock())).toBe(true);
        await payment.commit();
      });
    },
  );

  it('holds up a change that takes lockLicencePayments, which then reads the licence', async () => {
    const org = await newCustomer();
    const invoice = invoiceFor(org, await offered(org));
    await heldTransactions(pool, org.orgId, async (payment, change) => {
      const { licenceNumber: number } = written(await licenceGrantPaid(payment.tx, invoice));
      const waiting = lockLicencePayments(change.tx);
      await waitsFor(payment, waiting);
      await payment.commit();
      await waiting;
      expect((await change.tx.query('SELECT licence_number FROM licence_grant')).rows).toEqual([
        { licence_number: number },
      ]);
    });
  });
});

// The function reads nothing before it holds the organisation's lock. So while another transaction
// holds it, a call that gets as far as reading ends on the lock timeout, and one that is refused
// before that has an error of its own.
describe('a call that is refused before anything is read', () => {
  /** The function called in a transaction that `begin` opens, while another holds the lock. */
  async function whileLocked(org: Customer, values: unknown[], begin = 'BEGIN') {
    const holder = await heldOrgTx(pool, org.orgId);
    const client = await pool.connect();
    try {
      await lockLicencePayments(holder.tx);
      await client.query(begin);
      await client.query("SELECT set_config('app.org_id', $1, true)", [org.orgId]);
      await client.query("SET LOCAL lock_timeout = '50ms'");
      return await client.query(CALL, values);
    } finally {
      await client.query('ROLLBACK');
      client.release();
      await holder.rollback();
    }
  }
  const lockTimeout = { code: '55P03' };

  it('lacks an argument, unless it is the offer, or names another way to pay', async () => {
    const org = await newCustomer();
    const complete = argumentsOf(invoiceFor(org, await offered(org)));
    await expect(whileLocked(org, complete)).rejects.toMatchObject(lockTimeout);
    for (const [i, value] of complete.entries()) {
      const without = complete.with(i, null);
      await expect(whileLocked(org, without), String(value)).rejects.toMatchObject(
        i === 0 ? lockTimeout : { code: '22023', message: 'invalid payment' },
      );
    }
    for (const method of ['cash', 'CARD', '']) {
      await expect(whileLocked(org, complete.with(6, method)), method).rejects.toMatchObject({
        code: '22023',
        message: 'invalid payment',
      });
    }
  });

  it.each(['REPEATABLE READ', 'SERIALIZABLE', 'READ UNCOMMITTED'])(
    '[B26.10] runs at %s, not at READ COMMITTED',
    async (isolation) => {
      const org = await newCustomer();
      const complete = argumentsOf(invoiceFor(org, await offered(org)));
      await expect(
        whileLocked(org, complete, `BEGIN ISOLATION LEVEL ${isolation}`),
      ).rejects.toMatchObject({
        code: '25000',
        message: 'licence_grant_paid runs at READ COMMITTED',
      });
    },
  );

  it('has no organisation', async () => {
    const org = await newCustomer();
    const complete = argumentsOf(invoiceFor(org, await offered(org)));
    await expect(db.query(CALL, complete)).rejects.toMatchObject({
      code: PG.insufficientPrivilege,
      message: 'licence_grant_paid requires an organisation context',
    });
  });
});

describe('the organisation of a Stripe customer', () => {
  it('is the one staff linked it to, and none for a customer no organisation has', async () => {
    const org = await newCustomer();
    await newCustomer();
    expect(await billingOrgByCustomer(db, org.customerId)).toBe(org.orgId);
    expect(await billingOrgByCustomer(db, stripeId('cus_'))).toBeNull();
  });
});
