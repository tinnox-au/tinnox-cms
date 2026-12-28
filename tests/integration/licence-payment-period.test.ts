/**
 * The period of a paid licence is worked out twice: by sec.licence_grant_paid (0043), which writes
 * the licence, and by paidPeriodOf (docs/licence-stripe-design.md section 5.3). Here both are asked
 * about the same payments, so neither can change without the other.
 *
 * The function reads the clock itself. So this file replaces that one call, in the function's own
 * text, by a setting that says when the payment is handled. It does so in one transaction that
 * never commits: nothing of it stays in the database, whether the tests pass or fail. D11: every
 * run draws a fresh seed.
 */
import { randomUUID } from 'node:crypto';
import { LICENCE_INTERVALS } from '@tinnox/contracts';
import {
  endOfSydneyDay,
  endingBannerFromOf,
  lastSydneyDayOf,
  paidPeriodOf,
  startOfSydneyDay,
  sydneyDateOf,
  sydneyHourOn,
  type LicencePeriod,
  type PaidOffer,
} from '@tinnox/domain';
import { PAID_PERIOD_CASES, type Span } from '@tinnox/domain/testing';
import fc from 'fast-check';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { insertFixtureLicence, migratorUrl } from './support.ts';

/** A payment of the offer, handled at `now` (epoch milliseconds). */
interface Payment {
  readonly offer: PaidOffer;
  readonly now: number;
}

/**
 * The database's answer to one payment, in the form of paidPeriodOf's. It writes the offer and the
 * licences that stand before the payment, asks, and undoes it all, so one statement can ask about
 * thousands of payments, and each meets no rows but its own. Another refusal, or an error, comes
 * back by name, so it never passes for an answer of paidPeriodOf.
 */
const ANSWER = `
CREATE FUNCTION pg_temp.answer(p_offer jsonb, p_now text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_org uuid := public.app_org_id();
  v_key text := replace(v_org::text, '-', '');
  -- A licence number but for its last digit.
  v_number text := upper('TNX-' || left(v_key, 4) || '-' || substr(v_key, 5, 3));
  v_followed uuid;
  v_offer uuid;
  v_answer jsonb;
BEGIN
  PERFORM set_config('tinnox.test_now', p_now, true);
  INSERT INTO billing_account (org_id, stripe_customer_id) VALUES (v_org, 'cus_' || v_key);
  -- An offer with no followed licences follows none. Staff withdraw an offer when they write the one
  -- that follows it (design section 9).
  INSERT INTO licence_offer (org_id, plan, screens, interval, amount_cents, currency, bank_transfer,
                             request_ref, created_by, withdrawn_at)
  SELECT v_org, 'essential', 5, 'month', 5000, 'aud', false, 'Q-1', 'api-test', now()
  WHERE p_offer->'followed' <> '[]'
  RETURNING id INTO v_followed;
  INSERT INTO licence_offer (org_id, plan, screens, interval, amount_cents, currency, bank_transfer,
                             not_before, follows_offer_id, request_ref, created_by)
  VALUES (v_org, 'essential', 5, p_offer->>'interval', 5000, 'aud', false,
          to_timestamp((p_offer->>'notBefore')::float8 / 1000), v_followed, 'Q-2', 'api-test')
  RETURNING id INTO v_offer;
  INSERT INTO licence_grant (org_id, licence_number, plan, screens, starts_at, ends_at, reason,
                             request_ref, created_by, offer_id, stripe_invoice_id)
  SELECT v_org, v_number || n, 'essential', 5, to_timestamp("startsAt" / 1000),
         to_timestamp("endsAt" / 1000), reason, 'REQ-' || n, 'api-test', offer_id,
         CASE reason WHEN 'payment' THEN 'in_' || v_key || n END
  FROM (SELECT row_number() OVER () AS n, list.reason, list.offer_id, licence.*
        FROM (VALUES (p_offer->'own', 'payment', v_offer),
                     (p_offer->'followed', 'payment', v_followed),
                     (p_offer->'trials', 'trial', NULL)) AS list (licences, reason, offer_id),
             jsonb_to_recordset(list.licences) AS licence ("startsAt" float8, "endsAt" float8)) l;
  -- tinnox_migrator, which wrote these rows, may not call the function; its owner may.
  SET LOCAL ROLE tinnox_definer;
  SELECT CASE outcome
           WHEN 'written' THEN jsonb_build_object('startsAt', extract(epoch FROM starts_at) * 1000,
                                                  'endsAt', extract(epoch FROM ends_at) * 1000)
           ELSE jsonb_build_object(outcome, refusal) END
  INTO v_answer
  FROM sec.licence_grant_paid(v_offer, 'cus_' || v_key, 'in_' || v_key, 'INV-1', 5000, 'aud',
                              'card', v_number || 0);
  -- The licence it stored is the one it answers, and is one of this offer.
  IF v_answer ? 'startsAt' AND NOT EXISTS (
    SELECT 1 FROM licence_grant
    WHERE stripe_invoice_id = 'in_' || v_key AND offer_id = v_offer
      AND extract(epoch FROM starts_at) * 1000 = (v_answer->>'startsAt')::numeric
      AND extract(epoch FROM ends_at) * 1000 = (v_answer->>'endsAt')::numeric) THEN
    v_answer := '{"error": "it stored another licence than it answers"}';
  END IF;
  RAISE EXCEPTION USING ERRCODE = 'UNDO1';
EXCEPTION
  WHEN SQLSTATE 'UNDO1' THEN RETURN v_answer;
  WHEN OTHERS THEN RETURN jsonb_build_object('error', SQLERRM);
END $$`;

let client: pg.Client;
beforeAll(async () => {
  client = new pg.Client({ connectionString: migratorUrl() });
  await client.connect();
  await client.query('BEGIN');
  const { rows } = await client.query<{ text: string }>(
    "SELECT pg_get_functiondef('sec.licence_grant_paid'::regproc) AS text",
  );
  const aroundTheClock = (rows[0]?.text ?? '').split('clock_timestamp()');
  expect(aroundTheClock).toHaveLength(2);
  await client.query('SET LOCAL ROLE tinnox_definer');
  await client.query(
    aroundTheClock.join("to_timestamp(current_setting('tinnox.test_now')::float8 / 1000)"),
  );
  await client.query('RESET ROLE');
  const org = randomUUID();
  await client.query("SELECT set_config('app.org_id', $1, true)", [org]);
  await client.query("INSERT INTO organization (id, name) VALUES ($1, 'Paid period')", [org]);
  // Of the licences that staff write only a trial moves a paid one, so these never do: one that runs
  // for each other reason.
  await insertFixtureLicence(client, org, 5);
  await client.query(
    `INSERT INTO licence_grant (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref, created_by)
     SELECT g.org_id, 'TNX-000' || n || '-0000', g.plan, g.screens, g.starts_at, g.ends_at, staff.reason, 'REQ-STAFF-' || n, g.created_by
     FROM licence_grant g,
          unnest('{contract,pilot,demo,hardware_included}'::text[]) WITH ORDINALITY AS staff (reason, n)`,
  );
  await client.query(ANSWER);
});
afterAll(async () => {
  await client.query('ROLLBACK');
  await client.end();
});

/** What the database answers to each payment. */
async function answersTo(payments: readonly Payment[]): Promise<unknown[]> {
  const { rows } = await client.query<{ answer: unknown }>(
    `SELECT pg_temp.answer(payment->'offer', payment->>'now') AS answer
     FROM jsonb_array_elements($1) WITH ORDINALITY AS asked (payment, n) ORDER BY n`,
    [JSON.stringify(payments)],
  );
  return rows.map((row) => row.answer);
}

/** Holds the database to what paidPeriodOf answers to each payment. */
async function expectOneAnswer(payments: readonly Payment[]): Promise<void> {
  const answers = await answersTo(payments);
  for (const [i, payment] of payments.entries()) {
    const rule = paidPeriodOf(payment.offer, payment.now);
    expect({ payment, answer: answers[i] }).toEqual({ payment, answer: rule });
  }
}

const period = ([from, to]: Span): LicencePeriod => ({
  startsAt: Date.parse(from),
  endsAt: Date.parse(to),
});

describe('sec.licence_grant_paid: the case table of paidPeriodOf', () => {
  it.each(PAID_PERIOD_CASES.map((c) => [c.name, c] as const))('%s', async (_name, c) => {
    const { notBefore, own = [], followed = [], trials = [], expected } = c;
    const offer = {
      interval: c.interval,
      notBefore: notBefore === undefined ? null : Date.parse(notBefore),
      own: own.map(period),
      followed: followed.map(period),
      trials: trials.map(period),
    };
    // The order in which the licences were written never matters either.
    const turned = {
      ...offer,
      own: offer.own.toReversed(),
      followed: offer.followed.toReversed(),
      trials: offer.trials.toReversed(),
    };
    const now = Date.parse(c.now);
    const answer = expected === 'too_far_ahead' ? { refused: expected } : period(expected);
    // Nor does the time zone of the connection. UTC, the database's own, is last and so stays set.
    for (const [zone, asked] of [
      ['Pacific/Auckland', offer],
      ['UTC', turned],
    ] as const) {
      await client.query("SELECT set_config('TimeZone', $1, true)", [zone]);
      expect(await answersTo([{ offer: asked, now }]), zone).toEqual([answer]);
    }
  });
});

/** The first instant of each day in Sydney from 1 January 2027 to 31 December 2030. */
const MIDNIGHTS = Array.from({ length: 1461 }, (_, day) => sydneyHourOn('2027-01-01', 0, day));

/** The kind of cover each interval buys. */
const COVER = { month: 'monthly', year: 'yearly' } as const;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/**
 * A payment, drawn as packages/domain/src/licence-payment.property.test.ts draws one: every instant
 * is one of a few near each other, so licences often touch and overlap. It keeps to what the
 * database allows: no licence ends before it starts (more than half are void), and an organisation
 * has at most one trial, of at most 32 days.
 */
const paymentArb: fc.Arbitrary<Payment> = fc
  .tuple(
    fc.nat({ max: 3_650 }),
    fc.array(
      fc.tuple(fc.nat({ max: 100 }), fc.oneof(fc.constant(0), fc.nat({ max: 24 * 60 - 1 }))),
      { minLength: 2, maxLength: 8 },
    ),
  )
  .chain(([from, marks]) => {
    const instantArb = fc.constantFrom(
      ...marks.map(([day, minute]) => sydneyHourOn('2026-01-01', 0, from + day) + minute * MINUTE),
    );
    const licenceArb = fc
      .tuple(instantArb, instantArb)
      .map(([startsAt, end]) => ({ startsAt, endsAt: Math.max(startsAt, end) }));
    const licencesArb = fc.array(licenceArb, { maxLength: 4 });
    const trialArb = licenceArb.map(({ startsAt, endsAt }) => ({
      startsAt,
      endsAt: Math.min(endsAt, startsAt + 32 * DAY),
    }));
    return fc.record({
      now: instantArb,
      offer: fc.record({
        interval: fc.constantFrom(...LICENCE_INTERVALS),
        notBefore: fc.option(instantArb, { freq: 2 }),
        own: licencesArb,
        followed: licencesArb,
        trials: fc.array(trialArb, { maxLength: 1 }),
      }),
    });
  });

describe('sec.licence_grant_paid and paidPeriodOf give one answer', () => {
  it.each(LICENCE_INTERVALS)(
    'to a first payment on each day of 2027 to 2030, and to the next one, by the %s',
    async (interval) => {
      const unpaid: PaidOffer = { interval, notBefore: null, own: [], followed: [], trials: [] };
      const payments = MIDNIGHTS.flatMap((midnight) => {
        const first = paidPeriodOf(unpaid, midnight) as LicencePeriod;
        const paid = { ...unpaid, own: [first] };
        // The next payment is taken from the day the ending banner shows, or up to three days before
        // it, as months differ in length.
        let opens = endingBannerFromOf(COVER[interval], first.endsAt);
        while (!('refused' in paidPeriodOf(paid, opens - 1))) {
          opens = startOfSydneyDay(lastSydneyDayOf(opens));
        }
        return [
          // The first, at both ends of the day.
          { offer: unpaid, now: midnight },
          { offer: unpaid, now: endOfSydneyDay(sydneyDateOf(midnight)) - 1 },
          // The next: last refused, first taken, and last taken with no gap after the first.
          { offer: paid, now: opens - 1 },
          { offer: paid, now: opens },
          { offer: paid, now: first.endsAt },
        ];
      });
      await expectOneAnswer(payments);
    },
  );

  // These show which of the licences count, and which of them ends last. Few meet the limit at its
  // edge, which the table and the days above hold.
  it('to any payment, whatever licences stand before it', async () => {
    await fc.assert(
      fc.asyncProperty(paymentArb, (payment) => expectOneAnswer([payment])),
      { numRuns: 300 },
    );
  });
});
