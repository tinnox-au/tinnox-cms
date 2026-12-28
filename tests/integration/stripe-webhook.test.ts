/**
 * Stripe's messages about paid invoices, through the real route (docs/licence-stripe-design.md
 * sections 5.2 and 6.1 to 6.3): apps/api/src/routes/stripe-webhook.ts, with the real database and
 * a server on this machine that answers in Stripe's place. What the client makes of a message and
 * of an answer is in apps/api/src/billing/stripe.test.ts, and what the database makes of a paid
 * invoice in packages/db/test/licence-grant-paid.integration.test.ts.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { LicencePaidAuditDetailSchema, ROUTES, SessionResponseSchema } from '@tinnox/contracts';
import { lockLicencePayments, type OrgId } from '@tinnox/db';
import { heldOrgTx, removeAuditFault, whileAuditFails } from '@tinnox/db/testing';
import { sydneyHourOn } from '@tinnox/domain';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  asMigratorIn,
  capturedLogs,
  clientFingerprint,
  createOrg,
  expectError,
  faultHarness,
  fixtureLicenceNumber,
  invoicePayment,
  migratorUrl,
  offeredLicence,
  paidInvoice,
  paidStripeInvoice,
  paymentList,
  PORTAL_ORIGIN,
  sendStripeMessage,
  signedHeader,
  signIn,
  startStripeStandIn,
  startTestApp,
  stripeId,
  stripeSettings,
  waitForLockWaiters,
  type LoggedLine,
  type StripeStandIn,
  type TestApp,
  type TestOffer,
  type TestOrg,
} from './support.ts';

const MAX_BODY_BYTES = 256 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;

const STAFF = ['first.staff@tinnox.example', 'second.staff@tinnox.example'];

/** The fixed words of the log lines: staff's weekly check searches for them. */
const REFUSED = 'paid Stripe invoice refused: no licence written';
const NO_ORGANISATION = 'paid Stripe invoice of no organisation: no licence written';
const NO_OFFER = 'paid Stripe invoice without an offer id: no licence written';
const NOT_READ = 'Stripe invoice not read: Stripe is asked to send its message again';
const NOT_PAID =
  'Stripe invoice not paid when it was read back, after a message that it was: no licence written';
const UNKNOWN_FORM = 'Stripe message with an invoice id of an unknown form: not judged';

const logs = capturedLogs();
const faults = faultHarness();
let stripe: StripeStandIn;
let t: TestApp;

beforeAll(async () => {
  stripe = await startStripeStandIn();
  t = await startTestApp({ ...stripeSettings(), LICENCE_STAFF_EMAILS: STAFF.join(',') }, 1000, {
    stripePort: stripe.port,
    logger: logs.logger,
    wrapPool: faults.wrapPool,
  });
});
beforeEach(() => {
  logs.lines.length = 0;
  stripe.requests.length = 0;
  t.sentMail.length = 0;
});
afterEach(() => {
  faults.disarmAll();
});
afterAll(async () => {
  await removeAuditFault(migratorUrl());
  await t.close();
  await stripe.close();
});

/** One read as the database administrator, who sees every organisation's rows and those of none. */
async function administrator<R extends pg.QueryResultRow>(
  text: string,
  values: readonly unknown[] = [],
): Promise<R[]> {
  const url = new URL(migratorUrl());
  url.username = 'postgres';
  url.password = encodeURIComponent(process.env['POSTGRES_SUPERUSER_PASSWORD'] ?? '');
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    return (await client.query<R>(text, [...values])).rows;
  } finally {
    await client.end();
  }
}

/** The audit rows about payments of the organisation, the oldest first. */
const paymentRows = (orgId: OrgId) =>
  administrator<{ result: string; detail: Record<string, unknown> }>(
    `SELECT actor_type, actor_id, object_type, object_id, result, detail FROM audit_event
     WHERE org_id = $1 AND action = 'org.licence_paid' ORDER BY id`,
    [orgId],
  );
/** The licences that payments of the organisation bought, the oldest first. */
const paidLicences = (orgId: OrgId) =>
  administrator<Record<string, unknown> & { starts_at: Date; ends_at: Date }>(
    `SELECT licence_number, plan, screens, starts_at, ends_at, request_ref, created_by, offer_id,
            stripe_invoice_id
     FROM licence_grant WHERE org_id = $1 AND reason = 'payment' ORDER BY created_at`,
    [orgId],
  );
/** Everything a payment could write, in every organisation. */
const written = () =>
  administrator<Record<string, unknown>>(
    `SELECT (SELECT count(*)::int FROM licence_grant) AS licences,
            (SELECT count(*)::int FROM audit_event) AS audited`,
  );

/** What the application logged as an error, without what every line has. */
const errorLines = () =>
  logs.lines
    .filter((line) => line.level >= 50)
    .map(({ level, time, pid, hostname, reqId, ...line }: LoggedLine) => {
      void [level, time, pid, hostname, reqId];
      return line;
    });

/** The last lines of each e-mail to staff. */
const FOOTER = [
  '',
  'You receive this because this address is in LICENCE_STAFF_EMAILS of the TINNOX CMS API.',
  '',
];
/**
 * Every e-mail since the last look is one of `mails`, in this order, and each went to every staff
 * address. The first address is written to before the message is answered.
 */
async function expectStaffTold(...mails: { subject: string; lines: string[] }[]): Promise<void> {
  const each = mails.flatMap(({ subject, lines }) =>
    STAFF.map((to) => ({ to, subject, text: [...lines, ...FOOTER].join('\n') })),
  );
  await vi.waitFor(() => expect(t.sentMail).toHaveLength(each.length));
  expect(t.sentMail).toEqual(each);
  t.sentMail.length = 0;
}
/** The e-mail about a payment of the organisation that was refused. */
const refusedMail = (
  org: TestOrg,
  [why = '', ...steps]: readonly string[],
  invoice: { offerId: string | null; invoiceId: string; number: string | null },
) => ({
  subject: 'TINNOX CMS payment refused',
  lines: [
    'A paid Stripe invoice was refused. No licence was written:',
    '',
    'Organisation: Paying customer',
    `Organisation id: ${org.orgId}`,
    `Offer id: ${invoice.offerId ?? 'not an offer id'}`,
    `Stripe invoice: ${invoice.invoiceId}`,
    `Invoice number: ${invoice.number ?? 'none'}`,
    `Why: ${why}`,
    ...steps,
  ],
});
const TOO_FAR_AHEAD = 'the period would end too far ahead: it was paid too early, or twice';
const WITHDRAWN = 'the offer is withdrawn';
const AMOUNT_MISMATCH =
  "the amount or currency is not the offer's, or the invoice has a credit note";

/** A message of Stripe's about the invoice, with `fields` in place of its own. */
const messageAbout = (invoiceId: string, fields: Record<string, unknown> = {}): string =>
  // With spaces and line ends, as Stripe sends it.
  JSON.stringify(
    {
      id: 'evt_1',
      object: 'event',
      type: 'invoice.paid',
      livemode: false,
      data: { object: { id: invoiceId, object: 'invoice' } },
      ...fields,
    },
    null,
    2,
  );

const secretOf = (at: TestApp, index = 0): string => at.config.stripe?.webhookSecrets[index] ?? '';

/** Posts `body` with the headers; without a signature of its own it is signed rightly. */
function post(
  body: string | undefined,
  headers: Record<string, string> = {},
  at: TestApp = t,
): Promise<Response> {
  return fetch(`${at.url}${ROUTES.stripeWebhook}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'stripe-signature': signedHeader(body ?? '', secretOf(at), at.ctx.now()),
      ...headers,
    },
    ...(body === undefined ? {} : { body }),
  });
}

/** The one answer to a message that was taken: 200, with nothing to say and nothing to keep. */
async function expectTaken(response: Response): Promise<void> {
  expect(await response.text()).toBe('');
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('set-cookie')).toBeNull();
}
/** The message about the invoice is sent, and taken. */
const deliver = async (invoiceId: string): Promise<void> =>
  expectTaken(await sendStripeMessage(t, invoiceId));

interface Customer {
  readonly org: TestOrg;
  readonly offer: TestOffer;
}
/** An organisation in try-out, with an offer that its Stripe customer may pay for. */
async function customer(terms: Record<string, unknown> = {}): Promise<Customer> {
  const org = await createOrg('Paying customer', { tryOut: true });
  return { org, offer: await offeredLicence(org, terms) };
}

/** Arranging only: a licence that no payment bought, of these columns. */
const licensed = (org: TestOrg, columns: Record<string, unknown>) =>
  asMigratorIn(org.orgId, (migrator) => {
    const row = {
      org_id: org.orgId,
      licence_number: fixtureLicenceNumber(),
      plan: 'professional',
      screens: 5,
      reason: 'contract',
      request_ref: `REQ-${randomUUID()}`,
      created_by: 'test.staff',
      ...columns,
    };
    const names = Object.keys(row);
    return migrator.query(
      `INSERT INTO licence_grant (${names.join(', ')})
       VALUES (${names.map((_, index) => `$${String(index + 1)}`).join(', ')})`,
      Object.values(row),
    );
  });
/** Arranging only: a statement on rows of the organisation, as staff's tool sends it. */
const asStaff = (org: TestOrg, sql: string) =>
  asMigratorIn(org.orgId, async (migrator) => {
    expect((await migrator.query(sql, [org.orgId])).rowCount).toBe(1);
  });
const withdraw = (org: TestOrg) =>
  asStaff(org, 'UPDATE licence_offer SET withdrawn_at = now() WHERE org_id = $1');
/** The one paid licence ends in three days, so the next month may be paid for. */
const letTimePass = (org: TestOrg) =>
  asStaff(
    org,
    `UPDATE licence_grant SET starts_at = now() - interval '27 days', ends_at = now() + interval '3 days'
     WHERE org_id = $1 AND reason = 'payment'`,
  );

/** The organisation's licence as its people see it. */
async function standing(org: TestOrg): Promise<{ state: string; held: boolean }> {
  const response = await (await signIn(t, org)).fetch('/api/session');
  const session = SessionResponseSchema.parse(await response.json());
  if (!session.authenticated) throw new Error('the session answered signed out');
  const { state, held } = session.licence;
  return { state, held };
}

/** The first instant of the Sydney day `days` after the one `at` is in. */
const sydneyMidnightAfter = (at: Date, days: number): Date => {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(at);
  return new Date(sydneyHourOn(day, 0, days));
};

describe('a paid invoice of an offer', () => {
  it('writes a licence on the terms of the offer, with its audit row, and is answered 200', async () => {
    const { org, offer } = await customer({ plan: 'essential', screens: 7 });
    const invoiceId = paidStripeInvoice(stripe, offer, { number: 'A1B2C3-0007' });

    await deliver(invoiceId);

    const [licence, ...others] = await paidLicences(org.orgId);
    expect(others).toEqual([]);
    expect(licence).toEqual({
      licence_number: expect.stringMatching(/^TNX-/) as unknown,
      plan: 'essential',
      screens: 7,
      starts_at: expect.any(Date) as unknown,
      ends_at: expect.any(Date) as unknown,
      request_ref: 'A1B2C3-0007',
      created_by: 'stripe',
      offer_id: offer.offerId,
      stripe_invoice_id: invoiceId,
    });
    expect(await paymentRows(org.orgId)).toEqual([
      {
        actor_type: 'system',
        actor_id: null,
        object_type: 'organization',
        object_id: org.orgId,
        result: 'success',
        detail: {
          offerId: offer.offerId,
          licenceNumber: licence?.['licence_number'],
          plan: 'essential',
          screens: 7,
          startsAt: licence?.starts_at.toISOString(),
          endsAt: licence?.ends_at.toISOString(),
          stripeInvoice: 'A1B2C3-0007',
          method: 'card',
          amountCents: 120_000,
          currency: 'aud',
        },
      },
    ]);
    expect(errorLines()).toEqual([]);
    expect(t.sentMail).toEqual([]);
    expect(await standing(org)).toEqual({ state: 'active', held: false });
  });

  it('is written for a yearly offer that was paid by bank transfer', async () => {
    const { org, offer } = await customer({ interval: 'year', bank_transfer: true });
    await deliver(paidStripeInvoice(stripe, offer, { payments: paymentList([]) }));
    expect(await paidLicences(org.orgId)).toHaveLength(1);
    expect((await paymentRows(org.orgId))[0]).toMatchObject({
      result: 'success',
      detail: { method: 'bank_transfer' },
    });
  });

  // A person types it in Stripe's Dashboard.
  it('takes an offer id with spaces round it and in capital letters, and stores it as it is', async () => {
    const { org, offer } = await customer();
    const typed = `  ${offer.offerId.toUpperCase()}\n`;
    await deliver(paidStripeInvoice(stripe, offer, { metadata: { licence_offer_id: typed } }));
    expect((await paymentRows(org.orgId))[0]).toMatchObject({
      result: 'success',
      detail: { offerId: offer.offerId },
    });
  });

  it.each([
    ['no number', null],
    ['a number that a licence cannot hold', 'N'.repeat(65)],
    ['an empty number', ' '],
  ])('names the invoice by its id when Stripe gives %s', async (_what, number) => {
    const { org, offer } = await customer();
    const invoiceId = paidStripeInvoice(stripe, offer, { number });
    await deliver(invoiceId);
    await withdraw(org);
    const refused = paidStripeInvoice(stripe, offer, { number });
    await deliver(refused);
    expect(await paidLicences(org.orgId)).toMatchObject([{ request_ref: invoiceId }]);
    expect(await paymentRows(org.orgId)).toMatchObject([
      { result: 'success', detail: { stripeInvoice: invoiceId } },
      { result: 'denied', detail: { stripeInvoice: refused } },
    ]);
  });

  it('carries a trial on from its end', async () => {
    const { org, offer } = await customer();
    const now = t.ctx.now();
    const trialEnds = sydneyMidnightAfter(now, 6);
    await licensed(org, {
      reason: 'trial',
      starts_at: new Date(now.getTime() - DAY_MS),
      ends_at: trialEnds,
    });
    await deliver(paidStripeInvoice(stripe, offer));
    expect(await paidLicences(org.orgId)).toMatchObject([{ starts_at: trialEnds }]);
    expect(await standing(org)).toEqual({ state: 'active', held: false });
    expect(t.sentMail).toEqual([]);
  });

  it('switches on an organisation that is locked, and one whose screens are held', async () => {
    for (const held of [false, true]) {
      const { org, offer } = await customer();
      const ended = new Date(t.ctx.now().getTime() - 60 * DAY_MS);
      await licensed(org, { starts_at: new Date(ended.getTime() - 30 * DAY_MS), ends_at: ended });
      if (held) {
        // The e-mail that says when the screens will be held, sent so long ago that they are.
        await asMigratorIn(org.orgId, (migrator) =>
          migrator.query(
            `INSERT INTO licence_notice
               (org_id, kind, about, first_attempt_at, last_attempt_at, attempts, sent_at, recipients)
             VALUES ($1, 'ended', $2, $2, $2, 1, $2, 1)`,
            [org.orgId, ended],
          ),
        );
      }
      expect(await standing(org)).toEqual({ state: 'locked', held });
      await deliver(paidStripeInvoice(stripe, offer));
      expect(await standing(org)).toEqual({ state: 'active', held: false });
      expect(t.sentMail).toEqual([]);
    }
  });
});

describe('what the message says of the invoice', () => {
  // Everything a message could claim, beside the id: none of it is read.
  const claims = (invoiceId: string, invoice: Parameters<typeof paidInvoice>[0]) =>
    messageAbout(invoiceId, { data: { object: { ...paidInvoice(invoice), id: invoiceId } } });

  it('[B26.10] decides nothing: another amount, customer, offer and state are not taken from it', async () => {
    const { org, offer } = await customer();
    const other = await customer({ amount_cents: 999 });
    // Stripe says that it is all in order; the message names the other customer and its offer.
    const right = paidStripeInvoice(stripe, offer, { number: 'A1B2C3-0001' });
    await expectTaken(
      await post(
        claims(right, {
          number: 'A1B2C3-0002',
          customer: other.offer.customerId,
          metadata: { licence_offer_id: other.offer.offerId },
          status: 'open',
          total: 999,
        }),
      ),
    );
    expect(await paidLicences(org.orgId)).toMatchObject([{ request_ref: 'A1B2C3-0001' }]);
    expect(await paymentRows(org.orgId)).toMatchObject([
      { detail: { stripeInvoice: 'A1B2C3-0001' } },
    ]);
    expect(await paidLicences(other.org.orgId)).toEqual([]);

    // The message says that it is all in order; Stripe says otherwise, of one thing each time.
    const inOrder = {
      customer: other.offer.customerId,
      metadata: { licence_offer_id: other.offer.offerId },
      total: 999,
      payments: paymentList([invoicePayment('payment_intent', 999)]),
    };
    const refusals = [];
    for (const otherwise of [
      { total: 1, payments: paymentList([invoicePayment('payment_intent', 1)]) },
      { currency: 'usd' },
      { payments: paymentList([]) },
      { metadata: { licence_offer_id: randomUUID() } },
      { customer: stripeId('cus_') },
      { status: 'void' as const },
    ]) {
      const id = paidStripeInvoice(stripe, other.offer, { ...inOrder, ...otherwise });
      logs.lines.length = 0;
      await expectTaken(await post(claims(id, inOrder)));
      refusals.push(errorLines().map((line) => line['reason'] ?? line.msg));
    }
    expect(await paidLicences(other.org.orgId)).toEqual([]);
    expect(refusals).toEqual([
      ['amount_mismatch'],
      ['amount_mismatch'],
      ['method_not_allowed'],
      ['offer_unknown'],
      [NO_ORGANISATION],
      [NOT_PAID],
    ]);
  });

  it('is asked for again when Stripe does not know the invoice, and nothing is written', async () => {
    const before = await written();
    const invoiceId = stripeId('in_');
    const response = await post(messageAbout(invoiceId));
    expect(response.headers.get('cache-control')).toBe('no-store');
    await expectError(response, 'service_unavailable');
    expect(await written()).toEqual(before);
  });

  it('is asked for again when it names an invoice by an id of another form, without the id in the log', async () => {
    const before = await written();
    for (const id of ['inv_0123456789abcdef', 'in_0123456789/lines', '', `in_${'a'.repeat(253)}`]) {
      logs.lines.length = 0;
      await expectError(await post(messageAbout(id)), 'service_unavailable');
      expect(errorLines()).toEqual([{ msg: UNKNOWN_FORM }]);
      if (id !== '') expect(JSON.stringify(logs.lines)).not.toContain(id);
    }
    expect(stripe.requests).toEqual([]);
    expect(await written()).toEqual(before);
  });
});

describe('the signature', () => {
  const rejected = () =>
    administrator<{ detail: Record<string, unknown> }>(
      `SELECT org_id, actor_type, actor_id, object_type, object_id, result, detail
       FROM audit_event WHERE action = 'org.licence_webhook_refused' ORDER BY id`,
    );

  it('[B26.10] is refused with the same 400 for every fault, and nothing is read or written', async () => {
    const { org, offer } = await customer();
    const body = messageAbout(paidStripeInvoice(stripe, offer));
    const at = (seconds: number) =>
      signedHeader(body, secretOf(t), new Date(t.ctx.now().getTime() + seconds * 1000));
    const right = at(0);
    const answers = [
      await fetch(`${t.url}${ROUTES.stripeWebhook}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
      }),
      await post(body, { 'stripe-signature': '' }),
      await post(body, {
        'stripe-signature': signedHeader(
          body,
          `whsec${randomBytes(24).toString('hex')}`,
          t.ctx.now(),
        ),
      }),
      await post(body.replace('invoice.paid', 'invoice.pai_'), { 'stripe-signature': right }),
      await post(JSON.stringify(JSON.parse(body)), { 'stripe-signature': right }),
      // A second more than each limit: the clock moves on while they are sent.
      await post(body, { 'stripe-signature': at(-301) }),
      await post(body, { 'stripe-signature': at(303) }),
      await post(body, { 'stripe-signature': `${right},${right.split(',')[0] ?? ''}` }),
      // No body at all, with the signature that is right for one.
      await post(undefined),
    ];
    const bodies = [];
    for (const response of answers) {
      expect(response.status).toBe(400);
      expect(response.headers.get('cache-control')).toBe('no-store');
      bodies.push((await response.text()).replace(/"requestId":"[0-9a-f-]{36}"/, ''));
    }
    expect(new Set(bodies)).toEqual(
      new Set([
        '{"error":{"code":"bad_request","message":"The signature of this message is not valid.",}}',
      ]),
    );
    expect(stripe.requests).toEqual([]);
    expect(await paymentRows(org.orgId)).toEqual([]);
    expect(await paidLicences(org.orgId)).toEqual([]);
  });

  it('is taken with the current secret and with the next one', async () => {
    for (const index of [0, 1]) {
      const { org, offer } = await customer();
      const body = messageAbout(paidStripeInvoice(stripe, offer));
      const signature = signedHeader(body, secretOf(t, index), t.ctx.now());
      await expectTaken(await post(body, { 'stripe-signature': signature }));
      expect(await paidLicences(org.orgId)).toHaveLength(1);
    }
  });

  // An application of its own, whose limits are the real ones.
  it('is audited for the first failure of an address and the one that uses its budget up, and never refuses a right one', async () => {
    const settings = { ...stripeSettings(), TRUST_PROXY: 'loopback' };
    const strict = await startTestApp(settings, 1, { stripePort: stripe.port });
    try {
      const { org, offer } = await customer();
      const from = (await rejected()).length;
      const wrong = async (times: number, address = '2001:db8:1:2::9') => {
        const headers = { 'stripe-signature': 't=1,v1=00', 'x-forwarded-for': address };
        for (let n = 0; n < times; n += 1) {
          await expectError(await post('{}', headers, strict), 'bad_request');
        }
        return (await rejected()).slice(from);
      };
      // An address of IPv6 counts by its /64, and is named by a keyed fingerprint alone.
      const row = (failuresInWindow: number, throttled: boolean, key = '2001:db8:1:2::/64') => ({
        org_id: null,
        actor_type: 'anonymous',
        actor_id: null,
        object_type: null,
        object_id: null,
        result: 'denied',
        detail: {
          client: clientFingerprint(strict.config.pairingClientKeySecret, key),
          failuresInWindow,
          throttled,
        },
      });
      expect(await wrong(1)).toEqual([row(1, false)]);
      expect(await wrong(28, '2001:db8:1:2::a')).toEqual([row(1, false)]);
      expect(await wrong(3)).toEqual([row(1, false), row(30, true)]);
      // Another address has a count of its own.
      const rows = [row(1, false), row(30, true), row(1, false, '203.0.113.9')];
      expect(await wrong(1, '203.0.113.9')).toEqual(rows);
      expect(JSON.stringify(await rejected())).not.toMatch(/2001:db8|203\.0\.113/);

      await expectTaken(await sendStripeMessage(strict, paidStripeInvoice(stripe, offer)));
      expect(await paidLicences(org.orgId)).toHaveLength(1);

      // That one forgave nothing, and another window starts with a row of its own.
      strict.advanceClock(10 * 60 * 1000 - 5_000);
      expect(await wrong(1)).toEqual(rows);
      strict.advanceClock(5_000);
      expect(await wrong(1)).toEqual([...rows, row(1, false)]);
      // The signature's own time is judged by the same clock.
      await expectTaken(await sendStripeMessage(strict, paidStripeInvoice(stripe, offer)));
    } finally {
      await strict.close();
    }
  });
});

describe('a message that is not for us', () => {
  it('is taken, nothing is written, and Stripe is not asked when it is of another type or the other mode', async () => {
    const { offer } = await customer();
    const invoiceId = paidStripeInvoice(stripe, offer);
    const before = await written();
    for (const type of ['invoice.payment_succeeded', 'invoice.payment_failed', 'invoice.paid ']) {
      await expectTaken(await post(messageAbout(invoiceId, { type })));
    }
    // The object of another type of message need not be an invoice.
    await expectTaken(await post(messageAbout('ch_0123456789', { type: 'charge.refunded' })));
    await expectTaken(await post(messageAbout(invoiceId, { livemode: true })));
    expect(stripe.requests).toEqual([]);
    expect(await written()).toEqual(before);
    expect(errorLines()).toEqual([]);
    expect(t.sentMail).toEqual([]);
  });

  it('[B26.10] is taken and nothing is written when Stripe says that the invoice is void, or of the other mode', async () => {
    const { offer } = await customer();
    const before = await written();
    // Its message said that it was paid, so a line of the log is left of it.
    const invoiceId = paidStripeInvoice(stripe, offer, { status: 'void' });
    await deliver(invoiceId);
    expect(errorLines()).toEqual([{ msg: NOT_PAID, invoiceId }]);
    logs.lines.length = 0;
    // The mode comes first: an unpaid one of the other mode is not asked for again.
    for (const status of ['paid', 'open'] as const)
      await deliver(paidStripeInvoice(stripe, offer, { status, livemode: true }));
    expect(errorLines()).toEqual([]);
    expect(stripe.requests).toHaveLength(3);
    expect(await written()).toEqual(before);
    expect(t.sentMail).toEqual([]);
  });

  it('[B26.10] is asked for again, and nothing is written, while Stripe says that the invoice is not paid and may still be', async () => {
    const { org, offer } = await customer();
    const before = await written();
    const unpaid = (['draft', 'open', 'uncollectible', null] as const).map((status) =>
      paidStripeInvoice(stripe, offer, { status }),
    );
    for (const invoiceId of unpaid)
      await expectError(await sendStripeMessage(t, invoiceId), 'service_unavailable');
    expect(errorLines()).toEqual(unpaid.map((invoiceId) => ({ msg: NOT_PAID, invoiceId })));
    expect(await written()).toEqual(before);
    expect(t.sentMail).toEqual([]);

    // Stripe was a moment behind: the message it sends again switches the licence on.
    const invoiceId = paidStripeInvoice(stripe, offer, { status: 'open' });
    await expectError(await sendStripeMessage(t, invoiceId), 'service_unavailable');
    stripe.answers.set(
      invoiceId,
      paidInvoice({
        id: invoiceId,
        customer: offer.customerId,
        metadata: { licence_offer_id: offer.offerId },
      }),
    );
    await deliver(invoiceId);
    expect(await paidLicences(org.orgId)).toMatchObject([{ stripe_invoice_id: invoiceId }]);
  });

  it('is the one of the test mode where the live mode is set', async () => {
    const live = await startTestApp(stripeSettings(), 1000, { stripePort: stripe.port });
    try {
      // The configuration takes STRIPE_MODE=live in production alone, so it is set after the start.
      const { stripe: settings } = live.config;
      if (settings === null) throw new Error('the STRIPE_ settings are not set');
      Object.assign(live.ctx, {
        config: { ...live.config, stripe: { ...settings, mode: 'live' } },
      });
      const { org, offer } = await customer();
      const invoiceId = paidStripeInvoice(stripe, offer, { livemode: true });
      await expectTaken(await post(messageAbout(invoiceId), {}, live));
      expect(stripe.requests).toEqual([]);
      const ofTestMode = paidStripeInvoice(stripe, offer);
      await expectTaken(await post(messageAbout(ofTestMode, { livemode: true }), {}, live));
      expect(await paidLicences(org.orgId)).toEqual([]);
      await expectTaken(await post(messageAbout(invoiceId, { livemode: true }), {}, live));
      expect(await paidLicences(org.orgId)).toMatchObject([{ stripe_invoice_id: invoiceId }]);
    } finally {
      await live.close();
    }
  });

  it('is taken with no audit row when the invoice names no offer, and staff are told when they know the customer', async () => {
    const { org, offer } = await customer();
    const before = await written();
    const noOffer: readonly (Record<string, string> | null)[] = [
      {},
      null,
      { licence_offer_id: '' },
      { licence_offer_id: ' \t ' },
    ];
    for (const metadata of noOffer) {
      logs.lines.length = 0;
      const number = metadata === null ? null : 'G7H8J9-0001';
      const invoiceId = paidStripeInvoice(stripe, offer, { metadata, number });
      await deliver(invoiceId);
      await expectStaffTold({
        subject: 'TINNOX CMS paid Stripe invoice without an offer id',
        lines: [
          'A paid Stripe invoice of this customer carries no offer id under the key licence_offer_id. No licence was written:',
          '',
          'Organisation: Paying customer',
          `Organisation id: ${org.orgId}`,
          `Stripe invoice: ${invoiceId}`,
          `Invoice number: ${number ?? 'none'}`,
          '',
          'If the invoice is for a licence: add the offer\'s id to the invoice in Stripe (metadata key licence_offer_id; licence-list shows the id), then send its "invoice.paid" message again in Stripe (possible for 15 days). The licence then switches on by itself.',
          'If it is for something else, do nothing.',
        ],
      });
      expect(errorLines()).toEqual([
        {
          msg: NO_OFFER,
          orgId: org.orgId,
          invoiceId,
          customerId: offer.customerId,
          offerId: null,
          staffAddresses: 2,
        },
      ]);
    }
    // A customer of nobody we know: this account may invoice other things, so staff are not told.
    for (const stranger of [stripeId('cus_'), null]) {
      logs.lines.length = 0;
      const invoiceId = paidStripeInvoice(stripe, offer, { metadata: {}, customer: stranger });
      await deliver(invoiceId);
      expect(errorLines()).toEqual([
        {
          msg: NO_OFFER,
          orgId: null,
          invoiceId,
          customerId: stranger,
          offerId: null,
          staffAddresses: 0,
        },
      ]);
      expect(t.sentMail).toEqual([]);
    }
    expect(await written()).toEqual(before);
  });

  it('is taken with no audit row, and staff are told, when the customer is linked to no organisation', async () => {
    const { offer } = await customer();
    const before = await written();
    const stranger = stripeId('cus_');
    for (const [customerId, logged, typed, number] of [
      [stranger, stranger, offer.offerId, 'G7H8J9-0002'],
      [null, null, offer.offerId, null],
      // A customer, or an offer, of another form is written nowhere.
      ['a customer', null, 'Quote 17, five screens', 'G7H8J9-0003'],
    ] as const) {
      logs.lines.length = 0;
      const invoiceId = paidStripeInvoice(stripe, offer, {
        customer: customerId,
        metadata: { licence_offer_id: typed },
        number,
      });
      await deliver(invoiceId);
      const offerId = typed === offer.offerId ? typed : null;
      await expectStaffTold({
        subject: 'TINNOX CMS paid invoice with no organisation',
        lines: [
          'A paid Stripe invoice carries an offer id, but its Stripe customer is linked to no organisation. No licence was written.',
          '',
          `Stripe customer: ${logged ?? 'none'}`,
          `Stripe invoice: ${invoiceId}`,
          `Invoice number: ${number ?? 'none'}`,
          `Offer id: ${offerId ?? 'not an offer id'}`,
        ],
      });
      expect(errorLines()).toEqual([
        {
          msg: NO_ORGANISATION,
          orgId: null,
          invoiceId,
          customerId: logged,
          offerId,
          staffAddresses: 2,
        },
      ]);
    }
    expect(await written()).toEqual(before);
  });
});

describe('a paid invoice that is refused', () => {
  /** What Stripe gives of an invoice that is refused, for each reason but customer_mismatch. */
  const CASES: readonly {
    readonly reason: string;
    /** What the e-mail says after "Why: ", and its lines after that one. */
    readonly why: readonly string[];
    readonly terms?: Record<string, unknown>;
    readonly invoice?: Parameters<typeof paidInvoice>[0];
    readonly arrange?: (org: TestOrg) => Promise<void>;
    readonly detail?: Record<string, unknown>;
    /** The whole detail of the audit row, where it does not say what was paid. */
    readonly audited?: Record<string, unknown>;
  }[] = [
    {
      reason: 'reference_taken',
      why: [
        "a licence already has this invoice's number or id as its reference",
        '',
        'Do not refund yet. Compare that licence with the offer (licence-list shows both).',
        "If it is for this payment, nothing more is needed for this invoice. Before the next invoice goes out, withdraw the offer and write it again with --from the day after that licence ends, unless you did so when you granted it. One exception, for an offer by the month: if licence-list shows another licence granted by hand (not a trial) whose last day is more than a month after that licence's last day, do not withdraw the offer, because it could not be written again. Leave it open and send its next invoice on the day after that licence ends, not before.",
        'If it is for something else, the customer has paid and has no licence for it: call the customer.',
      ],
      invoice: { number: 'TAKEN-0001' },
      arrange: (org) =>
        licensed(org, {
          request_ref: 'TAKEN-0001',
          starts_at: new Date('2026-11-01T00:00+11:00'),
          ends_at: new Date('2026-12-01T00:00+11:00'),
        }),
    },
    {
      reason: 'offer_unknown',
      why: ['the organisation has no offer with this id'],
      invoice: { metadata: { licence_offer_id: 'Quote 17, five screens' } },
      detail: { offerId: null },
      audited: { reason: 'offer_unknown' },
    },
    { reason: 'offer_withdrawn', why: [WITHDRAWN], arrange: withdraw },
    {
      reason: 'amount_mismatch',
      why: [AMOUNT_MISMATCH],
      // Refunded in part: Stripe still says that it is paid.
      invoice: { post_payment_credit_notes_amount: 20_000 },
      detail: { amountCents: 100_000 },
    },
    {
      reason: 'amount_mismatch',
      why: [AMOUNT_MISMATCH],
      invoice: { currency: 'usd' },
      detail: { currency: 'usd' },
    },
    {
      reason: 'method_not_allowed',
      why: ['Stripe did not take the money by card, and the offer allows no bank transfer'],
      invoice: { payments: paymentList([]) },
      detail: { method: 'bank_transfer' },
    },
    {
      reason: 'too_far_ahead',
      why: [TOO_FAR_AHEAD],
      arrange: async (org) => {
        await asMigratorIn(org.orgId, (migrator) =>
          migrator.query(
            `INSERT INTO licence_grant
               (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref,
                created_by, offer_id, stripe_invoice_id)
             SELECT org_id, $2, plan, screens, now(), now() + interval '1 month', 'payment', 'PAID-0001',
                    'stripe', id, $3
             FROM licence_offer WHERE org_id = $1`,
            [org.orgId, fixtureLicenceNumber(), stripeId('in_')],
          ),
        );
      },
    },
  ];

  it.each(CASES)(
    '[B26.10] as $reason is taken, with one denied row, one line in the log, one e-mail to each staff address and no licence',
    async ({ reason, why, terms, invoice, arrange, detail, audited }) => {
      const { org, offer } = await customer(terms);
      await arrange?.(org);
      const licences = await paidLicences(org.orgId);
      const invoiceId = paidStripeInvoice(stripe, offer, { number: 'D4E5F6-0001', ...invoice });
      await deliver(invoiceId);

      const row = {
        offerId: offer.offerId,
        reason,
        stripeInvoice: invoice?.number ?? 'D4E5F6-0001',
        method: 'card',
        amountCents: 120_000,
        currency: 'aud',
        ...detail,
      };
      expect(await paymentRows(org.orgId)).toEqual([
        {
          actor_type: 'system',
          actor_id: null,
          object_type: 'organization',
          object_id: org.orgId,
          result: 'denied',
          detail: audited ?? row,
        },
      ]);
      expect(await paidLicences(org.orgId)).toEqual(licences);
      expect(errorLines()).toEqual([
        {
          msg: REFUSED,
          reason,
          orgId: org.orgId,
          invoiceId,
          customerId: offer.customerId,
          offerId: row.offerId,
          staffAddresses: 2,
        },
      ]);
      await expectStaffTold(
        refusedMail(org, why, {
          offerId: row.offerId,
          invoiceId,
          number: row.stripeInvoice,
        }),
      );
    },
  );

  it('sends nothing, and says so in the log, when there is no mailer or no staff address', async () => {
    for (const [emails, mail] of [
      [STAFF.join(','), null],
      ['', undefined],
    ] as const) {
      const own = capturedLogs();
      const settings = { ...stripeSettings(), LICENCE_STAFF_EMAILS: emails };
      const other = await startTestApp(settings, 1000, {
        stripePort: stripe.port,
        logger: own.logger,
        mail,
      });
      try {
        const { org, offer } = await customer();
        await withdraw(org);
        await expectTaken(await sendStripeMessage(other, paidStripeInvoice(stripe, offer)));
      } finally {
        await other.close();
      }
      expect(own.lines.filter((line) => line.level >= 50)).toMatchObject([
        { msg: REFUSED, staffAddresses: 0 },
      ]);
      expect(other.sentMail).toEqual([]);
    }
  });

  it('is answered before the mail server has said a word, and an address it refuses is logged by ids alone', async () => {
    const own = capturedLogs();
    const replies: ((error?: Error) => void)[] = [];
    const settings = { ...stripeSettings(), LICENCE_STAFF_EMAILS: STAFF.join(',') };
    const other = await startTestApp(settings, 1000, {
      stripePort: stripe.port,
      logger: own.logger,
      mail: {
        send: (message) =>
          new Promise((resolve, reject) => {
            other.sentMail.push(message);
            replies.push((error) => (error === undefined ? resolve() : reject(error)));
          }),
      },
    });
    try {
      const { org, offer } = await customer();
      await withdraw(org);
      const invoiceId = paidStripeInvoice(stripe, offer);
      await expectTaken(await sendStripeMessage(other, invoiceId));
      expect(replies).toHaveLength(1);
      replies[0]?.(
        Object.assign(new Error(`550 mailbox ${STAFF[0] ?? ''} unavailable`), {
          code: 'EENVELOPE',
        }),
      );
      await vi.waitFor(() => expect(replies).toHaveLength(2));
      replies[1]?.();
      expect(other.sentMail.map(({ to }) => to)).toEqual(STAFF);
      expect(own.lines.filter((line) => line.level >= 50)).toMatchObject([
        { msg: REFUSED, staffAddresses: 2 },
        {
          msg: 'payment staff e-mail was not sent',
          mail: 'payment',
          orgId: org.orgId,
          invoiceId,
          errorCode: 'EENVELOPE',
        },
      ]);
      expect(JSON.stringify(own.lines)).not.toMatch(/@|mailbox|Paying customer/);
    } finally {
      await other.close();
    }
  });

  // Staff give the customer to another organisation after the route has asked whose it is, and
  // before the database judges the payment.
  it('as customer_mismatch is taken, in the record of the organisation it was found for', async () => {
    const { org, offer } = await customer();
    const invoiceId = paidStripeInvoice(stripe, offer, { number: 'D4E5F6-0002' });
    const held = faults.hold((text) => text.includes('sec.licence_grant_paid('));
    const answer = sendStripeMessage(t, invoiceId);
    await held.reached;
    await asMigratorIn(org.orgId, (migrator) =>
      migrator.query('UPDATE billing_account SET stripe_customer_id = $2 WHERE org_id = $1', [
        org.orgId,
        stripeId('cus_'),
      ]),
    );
    held.release();
    await expectTaken(await answer);
    expect(await paymentRows(org.orgId)).toMatchObject([
      { result: 'denied', detail: { reason: 'customer_mismatch' } },
    ]);
    expect(await paidLicences(org.orgId)).toEqual([]);
    expect(errorLines()).toMatchObject([{ msg: REFUSED, reason: 'customer_mismatch' }]);
    await expectStaffTold(
      refusedMail(org, ["the invoice's Stripe customer is not the organisation's"], {
        offerId: offer.offerId,
        invoiceId,
        number: 'D4E5F6-0002',
      }),
    );
  });

  it("[B26.10] for another organisation's offer reads as one for an offer that was never issued, and its row holds the reason alone", async () => {
    const a = await customer();
    const b = await customer();
    const rows = [];
    for (const offerId of [b.offer.offerId, randomUUID()]) {
      const invoiceId = paidStripeInvoice(stripe, a.offer, {
        metadata: { licence_offer_id: offerId },
        number: null,
      });
      logs.lines.length = 0;
      await deliver(invoiceId);
      await expectStaffTold(
        refusedMail(a.org, ['the organisation has no offer with this id'], {
          offerId,
          invoiceId,
          number: null,
        }),
      );
      const row = (await paymentRows(a.org.orgId)).at(-1);
      // The payer may be another organisation's customer, whose link is wrong (RES-164).
      expect(row?.detail).toEqual({ reason: 'offer_unknown' });
      const said = JSON.stringify([row, errorLines()]);
      rows.push(said.replaceAll(offerId, 'the offer').replaceAll(invoiceId, 'the invoice'));
    }
    expect(rows[0]).toContain('"reason":"offer_unknown"');
    expect(rows[0]).toBe(rows[1]);
    for (const { org } of [a, b]) expect(await paidLicences(org.orgId)).toEqual([]);
    expect(await paymentRows(b.org.orgId)).toEqual([]);
  });

  // The database looks at the reference and at the customer before it looks at the offer.
  it("[B26.10] leaves the reason alone for another organisation's offer whatever it is refused for", async () => {
    const a = await customer();
    const b = await customer();
    const metadata = { licence_offer_id: b.offer.offerId };
    await licensed(a.org, {
      request_ref: 'TAKEN-0002',
      starts_at: new Date('2026-11-01T00:00+11:00'),
      ends_at: new Date('2026-12-01T00:00+11:00'),
    });
    await deliver(paidStripeInvoice(stripe, a.offer, { metadata, number: 'TAKEN-0002' }));

    const held = faults.hold((text) => text.includes('sec.licence_grant_paid('));
    const answer = sendStripeMessage(t, paidStripeInvoice(stripe, a.offer, { metadata }));
    await held.reached;
    await asMigratorIn(a.org.orgId, (migrator) =>
      migrator.query('UPDATE billing_account SET stripe_customer_id = $2 WHERE org_id = $1', [
        a.org.orgId,
        stripeId('cus_'),
      ]),
    );
    held.release();
    await expectTaken(await answer);

    expect((await paymentRows(a.org.orgId)).map(({ detail }) => detail)).toEqual([
      { reason: 'reference_taken' },
      { reason: 'customer_mismatch' },
    ]);
    expect(await paymentRows(b.org.orgId)).toEqual([]);
  });
});

describe('the same payment again, and two at once', () => {
  it('writes nothing the second time, after the offer was withdrawn too', async () => {
    const { org, offer } = await customer();
    const invoiceId = paidStripeInvoice(stripe, offer);
    await deliver(invoiceId);
    const before = await written();
    await deliver(invoiceId);
    await withdraw(org);
    await deliver(invoiceId);
    expect(await written()).toEqual(before);
    expect(errorLines()).toEqual([]);
    expect(t.sentMail).toEqual([]);
  });

  it('is judged again when it was refused, as things stand then', async () => {
    const { org, offer } = await customer();
    await deliver(paidStripeInvoice(stripe, offer));
    const mailed = (invoiceId: string, why: string) =>
      refusedMail(org, [why], { offerId: offer.offerId, invoiceId, number: 'D4E5F6-0003' });
    const early = paidStripeInvoice(stripe, offer, { number: 'D4E5F6-0003' });
    await deliver(early);
    await deliver(early);
    // Staff are told each time it is refused.
    await expectStaffTold(mailed(early, TOO_FAR_AHEAD), mailed(early, TOO_FAR_AHEAD));
    // The credit note that staff write for a payment that came twice.
    stripe.answers.set(early, {
      ...(stripe.answers.get(early) as ReturnType<typeof paidInvoice>),
      post_payment_credit_notes_amount: 120_000,
    });
    await deliver(early);
    await expectStaffTold(mailed(early, AMOUNT_MISMATCH));
    const second = paidStripeInvoice(stripe, offer, { number: 'D4E5F6-0003' });
    await deliver(second);
    await expectStaffTold(mailed(second, TOO_FAR_AHEAD));
    await letTimePass(org);
    await deliver(second);
    expect(t.sentMail).toEqual([]);
    expect(
      (await paymentRows(org.orgId)).map(({ result, detail }) => detail['reason'] ?? result),
    ).toEqual([
      'success',
      'too_far_ahead',
      'too_far_ahead',
      'amount_mismatch',
      'too_far_ahead',
      'success',
    ]);
    expect(await paidLicences(org.orgId)).toHaveLength(2);
  });

  /** The requests, all of them held at the organisation's turn until every one waits for it. */
  async function atOnce(org: TestOrg, invoiceIds: readonly string[]): Promise<void> {
    const sql = t.testSql("holds the turn of an organisation's payments");
    const turn = await heldOrgTx(sql, org.orgId);
    try {
      await lockLicencePayments(turn.tx);
      const answers = Promise.all(invoiceIds.map((id) => sendStripeMessage(t, id)));
      await waitForLockWaiters(sql, turn.pid, invoiceIds.length, 'the payments', {
        locktype: 'advisory',
        waiter: answers,
      });
      expect(await paymentRows(org.orgId)).toEqual([]);
      await turn.commit();
      for (const response of await answers) await expectTaken(response);
    } finally {
      await turn.rollback();
    }
  }

  it('waits for a staff command that holds the turn, and writes one licence for two messages at once', async () => {
    const { org, offer } = await customer();
    const invoiceId = paidStripeInvoice(stripe, offer);
    await atOnce(org, [invoiceId, invoiceId]);
    expect(await paidLicences(org.orgId)).toHaveLength(1);
    expect(await paymentRows(org.orgId)).toMatchObject([{ result: 'success' }]);
  });

  it('writes one licence for two invoices of one offer at once, and refuses the other', async () => {
    const { org, offer } = await customer();
    await atOnce(org, [paidStripeInvoice(stripe, offer), paidStripeInvoice(stripe, offer)]);
    expect(await paidLicences(org.orgId)).toHaveLength(1);
    expect(await paymentRows(org.orgId)).toMatchObject([
      { result: 'success' },
      { result: 'denied', detail: { reason: 'too_far_ahead' } },
    ]);
  });

  it('is asked for again when the turn does not come in time, and then pays', async () => {
    const { org, offer } = await customer();
    const invoiceId = paidStripeInvoice(stripe, offer);
    const turn = await heldOrgTx(t.testSql('a staff command that takes long'), org.orgId);
    try {
      await lockLicencePayments(turn.tx);
      const response = await sendStripeMessage(t, invoiceId);
      expect(response.headers.get('retry-after')).toBe('2');
      await expectError(response, 'service_unavailable');
    } finally {
      await turn.rollback();
    }
    expect(await paymentRows(org.orgId)).toEqual([]);
    expect(t.sentMail).toEqual([]);
    await deliver(invoiceId);
    expect(await paidLicences(org.orgId)).toHaveLength(1);
  });
});

describe('when something fails', () => {
  /** An error as Stripe words it, which names the payer. */
  const failed = (status: number, code: string | null = null) => ({
    status,
    text: JSON.stringify({
      error: { type: 'api_error', code, message: 'about payer@example.com' },
    }),
  });

  it.each<{
    what: string;
    answer: Parameters<StripeStandIn['answers']['set']>[1];
    line: Record<string, unknown>;
  }>([
    { what: '401', answer: failed(401), line: { status: 401 } },
    { what: '403', answer: failed(403), line: { status: 403 } },
    {
      what: '404',
      answer: failed(404, 'resource_missing'),
      line: { status: 404, errorCode: 'resource_missing' },
    },
    { what: '429', answer: failed(429, 'rate_limit'), line: { status: 429 } },
    { what: '500', answer: failed(500), line: { status: 500 } },
    {
      what: 'nothing: the connection is cut',
      answer: 'cut',
      line: { status: null, requestId: null },
    },
    {
      what: 'something that is no invoice',
      answer: { status: 200, text: '{"object":"list"}' },
      line: { status: 200, errorCode: 'unexpected_answer' },
    },
    {
      what: 'nothing at all, for five seconds',
      answer: 'hang',
      line: { status: null, requestId: null, errorCode: 'ETIMEDOUT' },
    },
  ])('asks for the message again when Stripe answers $what, and then it pays', async (failure) => {
    const { org, offer } = await customer();
    const invoiceId = paidStripeInvoice(stripe, offer);
    const invoice = stripe.answers.get(invoiceId);
    if (invoice === undefined) throw new Error('the stand-in has no invoice');
    const before = await written();
    stripe.answers.set(invoiceId, failure.answer);

    const started = performance.now();
    const answered = sendStripeMessage(t, invoiceId);
    if (failure.answer === 'hang') {
      // A connection of the database is not held while Stripe takes its time.
      await vi.waitFor(() => expect(stripe.requests).toHaveLength(1));
      expect(
        await administrator(
          `SELECT state FROM pg_stat_activity
           WHERE datname = current_database() AND usename = 'tinnox_app' AND xact_start IS NOT NULL`,
        ),
      ).toEqual([]);
    }
    const response = await answered;
    expect(performance.now() - started).toBeLessThan(6_500);
    const { message } = await expectError(response, 'service_unavailable');
    expect(message).toBe('This message could not be handled. Send it again.');
    expect(await written()).toEqual(before);
    expect(errorLines()).toEqual([
      {
        msg: NOT_READ,
        invoiceId,
        errorCode: expect.stringMatching(/^[A-Za-z_]+$/) as unknown,
        requestId: 'req_StandIn1',
        ...failure.line,
      },
    ]);
    expect(JSON.stringify(logs.lines)).not.toContain('payer@');
    expect(t.sentMail).toEqual([]);

    stripe.answers.set(invoiceId, invoice);
    await deliver(invoiceId);
    expect(await paidLicences(org.orgId)).toHaveLength(1);
  });

  it('asks for the message again when the organisation cannot be looked up, and then it pays', async () => {
    const { org, offer } = await customer();
    const invoiceId = paidStripeInvoice(stripe, offer);
    const noOffer = paidStripeInvoice(stripe, offer, { metadata: {} });
    // The lookup runs on no transaction of the route's, so no fault can be armed at it.
    await administrator('ALTER FUNCTION sec.billing_org_by_customer(text) RENAME TO gone');
    try {
      await expectError(await sendStripeMessage(t, invoiceId), 'internal_error');
      await expectError(await sendStripeMessage(t, noOffer), 'internal_error');
    } finally {
      await administrator('ALTER FUNCTION sec.gone(text) RENAME TO billing_org_by_customer');
    }
    expect(t.sentMail).toEqual([]);
    await deliver(invoiceId);
    expect(await paidLicences(org.orgId)).toHaveLength(1);
  });

  it('asks for the message without an offer again when the name for the e-mail cannot be read', async () => {
    const { offer } = await customer();
    const invoiceId = paidStripeInvoice(stripe, offer, { metadata: {} });
    const fault = faults.arm({
      mode: 'statement-timeout',
      at: (text) => text.includes('SELECT name FROM organization'),
    });
    await expectError(await sendStripeMessage(t, invoiceId), 'internal_error');
    await fault.delivered;
    expect(t.sentMail).toEqual([]);
    await deliver(invoiceId);
    await vi.waitFor(() => expect(t.sentMail).toHaveLength(STAFF.length));
  });

  it('answers 500 for an invoice whose licence is in another organisation, and writes no second one', async () => {
    const first = await customer();
    const second = await customer();
    const invoiceId = paidStripeInvoice(stripe, first.offer);
    await deliver(invoiceId);
    // Staff correct the customer after the payment, and send its message again.
    stripe.answers.set(invoiceId, {
      ...paidInvoice({ id: invoiceId, customer: second.offer.customerId }),
      metadata: { licence_offer_id: second.offer.offerId },
    });
    await expectError(await sendStripeMessage(t, invoiceId), 'internal_error');
    expect(await paidLicences(second.org.orgId)).toEqual([]);
    expect(await paymentRows(second.org.orgId)).toEqual([]);
    expect(await paidLicences(first.org.orgId)).toHaveLength(1);
  });

  it('keeps nothing of a payment whose audit row cannot be written, and pays when it is sent again', async () => {
    const { org, offer } = await customer();
    const invoiceId = paidStripeInvoice(stripe, offer);
    const early = paidStripeInvoice(stripe, offer, { currency: 'usd' });
    const { refused } = await whileAuditFails(migratorUrl(), 'org.licence_paid', async () => {
      await expectError(await sendStripeMessage(t, invoiceId), 'internal_error');
      await expectError(await sendStripeMessage(t, early), 'internal_error');
    });
    expect(refused).toBe(2);
    expect(await paidLicences(org.orgId)).toEqual([]);
    expect(await paymentRows(org.orgId)).toEqual([]);
    // Nobody is told of a refusal that was not recorded: it comes again.
    expect(errorLines().filter((line) => line.msg === REFUSED)).toEqual([]);
    expect(t.sentMail).toEqual([]);
    await deliver(invoiceId);
    expect(await paidLicences(org.orgId)).toHaveLength(1);
  });

  it('pays once when the answer to the COMMIT is lost', async () => {
    const { org, offer } = await customer();
    const invoiceId = paidStripeInvoice(stripe, offer);
    const lost = faults.arm({
      mode: 'lost-commit-answer',
      at: (text) => text.includes('INSERT INTO audit_event'),
    });
    await expectError(await sendStripeMessage(t, invoiceId), 'commit_outcome_unknown');
    expect((await lost.delivered).commitTag).toBe('COMMIT');
    await deliver(invoiceId);
    expect(await paidLicences(org.orgId)).toHaveLength(1);
    expect(await paymentRows(org.orgId)).toMatchObject([{ result: 'success' }]);
  });

  it('tells staff of a refusal only once it is known to be recorded', async () => {
    const { org, offer } = await customer();
    await withdraw(org);
    const invoiceId = paidStripeInvoice(stripe, offer, { number: 'D4E5F6-0005' });
    const lost = faults.arm({
      mode: 'lost-commit-answer',
      at: (text) => text.includes('INSERT INTO audit_event'),
    });
    await expectError(await sendStripeMessage(t, invoiceId), 'commit_outcome_unknown');
    expect((await lost.delivered).commitTag).toBe('COMMIT');
    expect(t.sentMail).toEqual([]);
    // Stripe sends it again, and it is refused again.
    await deliver(invoiceId);
    await expectStaffTold(
      refusedMail(org, [WITHDRAWN], { offerId: offer.offerId, invoiceId, number: 'D4E5F6-0005' }),
    );
    expect(await paymentRows(org.orgId)).toMatchObject([
      { result: 'denied' },
      { result: 'denied' },
    ]);
  });

  it('refuses a wrong signature with the same 400 when its audit row cannot be written', async () => {
    const own = capturedLogs();
    const other = await startTestApp(stripeSettings(), 1000, {
      stripePort: stripe.port,
      logger: own.logger,
    });
    try {
      const { refused } = await whileAuditFails(
        migratorUrl(),
        'org.licence_webhook_refused',
        async () => {
          const response = await post('{}', { 'stripe-signature': 't=1,v1=00' }, other);
          await expectError(response, 'bad_request');
        },
      );
      expect(refused).toBe(1);
      expect(own.lines.filter((line) => line.level >= 50)).toMatchObject([
        { msg: 'failed to audit a refused Stripe signature' },
      ]);
    } finally {
      await other.close();
    }
  });
});

describe('the request', () => {
  it('is refused when it is too large or of another type, before anything of it is judged', async () => {
    const large = `"${'a'.repeat(MAX_BODY_BYTES)}"`;
    await expectError(await post(large), 'payload_too_large');
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data']) {
      await expectError(await post('{}', { 'content-type': type }), 'unsupported_media_type');
    }
    // One of the largest size is read whole, and signed for.
    const { org, offer } = await customer();
    const invoiceId = paidStripeInvoice(stripe, offer);
    const small = messageAbout(invoiceId, { padding: '' });
    const padding = 'a'.repeat(MAX_BODY_BYTES - Buffer.byteLength(small));
    await expectTaken(await post(small.replace('"padding": ""', `"padding": "${padding}"`)));
    expect(await paidLicences(org.orgId)).toHaveLength(1);
  });

  it('is limited to 120 a minute for one address', async () => {
    const settings = { ...stripeSettings(), TRUST_PROXY: 'loopback' };
    const strict = await startTestApp(settings, 1, { stripePort: stripe.port });
    try {
      const body = messageAbout(stripeId('in_'), { type: 'customer.updated' });
      const from = async (address: string) =>
        (await post(body, { 'x-forwarded-for': address }, strict)).status;
      const statuses = [];
      for (let n = 0; n < 121; n += 1) statuses.push(await from('203.0.113.9'));
      expect(statuses).toEqual([...Array<number>(120).fill(200), 429]);
      expect(await from('203.0.113.10')).toBe(200);
    } finally {
      await strict.close();
    }
  });

  it('is judged the same with a session cookie, from the portal or another site, and sets none', async () => {
    const { org, offer } = await customer();
    const operator = await signIn(t, org);
    for (const origin of [PORTAL_ORIGIN, 'https://elsewhere.example']) {
      const session = { cookie: operator.cookie, 'x-csrf-token': operator.csrfToken, origin };
      const wrong = await post('{}', { ...session, 'stripe-signature': 't=1,v1=00' });
      expect(wrong.headers.get('set-cookie')).toBeNull();
      await expectError(wrong, 'bad_request');
      await expectTaken(
        await post(messageAbout(paidStripeInvoice(stripe, offer), { type: 'x' }), session),
      );
    }
    await expectTaken(
      await post(messageAbout(paidStripeInvoice(stripe, offer)), { cookie: operator.cookie }),
    );
    expect(await paidLicences(org.orgId)).toHaveLength(1);
  });

  it('is answered at once when Stripe is', async () => {
    const times = [];
    for (let n = 0; n < 10; n += 1) {
      const { offer } = await customer();
      const invoiceId = paidStripeInvoice(stripe, offer);
      const started = performance.now();
      await deliver(invoiceId);
      times.push(performance.now() - started);
    }
    expect(Math.max(...times)).toBeLessThan(3_000);
  });
});

describe('without the Stripe settings', () => {
  let off: TestApp;
  beforeAll(async () => {
    off = await startTestApp();
  });
  afterAll(async () => {
    await off.close();
  });

  /** The whole answer: the status, every header and the body; what is each request's is blanked. */
  async function answerOf(path: string, init: RequestInit): Promise<unknown> {
    const response = await fetch(`${off.url}${path}`, init);
    const headers = [...response.headers.entries()]
      .map(([name, value]) => [name, /^(date|x-request-id)$/.test(name) ? '' : value])
      .sort(([a = ''], [b = '']) => a.localeCompare(b));
    const body = (await response.text()).replace(/"requestId":"[0-9a-f-]{36}"/, '');
    return { status: response.status, headers, body };
  }

  const large = `"${'a'.repeat(MAX_BODY_BYTES)}"`;
  const posted = (type: string, body: string): RequestInit => ({
    method: 'POST',
    headers: { 'content-type': type },
    body,
  });
  it.each<{ what: string; status: number; init: RequestInit }>([
    { what: 'a message', status: 404, init: posted('application/json', '{}') },
    { what: 'malformed JSON', status: 400, init: posted('application/json', '{"a":') },
    { what: 'an empty body of JSON', status: 400, init: posted('application/json', '') },
    { what: 'too large a body', status: 413, init: posted('application/json', large) },
    { what: 'another content type', status: 404, init: posted('text/plain', 'a') },
    { what: 'too large a body of it', status: 404, init: posted('text/plain', large) },
    { what: 'a form', status: 404, init: posted('multipart/form-data; boundary=a', '--a--') },
    { what: 'a content type that is none', status: 415, init: posted('none', 'a') },
    { what: 'no body', status: 404, init: { method: 'POST' } },
    ...['GET', 'HEAD', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].map((method) => ({
      what: method,
      status: 404,
      init: { method },
    })),
  ])('answers $what as an address nobody registered does', async ({ status, init }) => {
    const answer = await answerOf(ROUTES.stripeWebhook, init);
    expect(answer).toMatchObject({ status });
    expect(answer).toEqual(await answerOf('/api/billing/nothing', init));
  });
});

describe('what a payer told Stripe', () => {
  const MARK = 'PAYER-';
  /** A marked detail; every string that Stripe gives and we do not use holds one. */
  const personal = (what: string) => `${MARK}${what} payer@example.com`;
  const details: Record<string, unknown> = {
    account_name: personal('account'),
    customer_address: { line1: personal('address'), city: personal('city') },
    customer_email: personal('email'),
    customer_name: personal('name'),
    customer_phone: personal('phone'),
    customer_tax_ids: [{ type: 'au_abn', value: personal('tax') }],
    default_payment_method: personal('card'),
    description: personal('description'),
    footer: personal('footer'),
    hosted_invoice_url: `https://invoice.example/${MARK}page?sig=${MARK}page`,
    invoice_pdf: `https://invoice.example/${MARK}pdf`,
    receipt_number: personal('receipt'),
    statement_descriptor: personal('statement'),
  };

  it('[B26.5][B26.10] is in no line of the log, no audit row, no e-mail and no answer, however the payment goes', async () => {
    const { org, offer } = await customer();
    const from = (
      await administrator<{ id: string }>('SELECT max(id)::text AS id FROM audit_event')
    )[0]?.id;
    const metadata = { licence_offer_id: offer.offerId, note: personal('metadata') };
    const invoice = (fields: Record<string, unknown> = {}) =>
      paidStripeInvoice(stripe, offer, { ...details, metadata, ...fields });
    const unreadable = invoice();
    stripe.answers.set(unreadable, {
      status: 402,
      text: JSON.stringify({
        error: {
          type: personal('type'),
          code: personal('code'),
          message: personal('message'),
          param: personal('param'),
        },
      }),
      headers: { 'request-id': personal('request'), 'stripe-notice': personal('notice') },
    });
    const noInvoice = invoice();
    stripe.answers.set(noInvoice, { status: 200, text: `{"object":"${personal('object')}"` });
    const strangeCustomer = stripeId('cus_');

    let said = '';
    const send = async (id: string, headers: Record<string, string> = {}): Promise<number> => {
      const body = messageAbout(id, {
        account: personal('event'),
        data: { object: { ...details, id, object: 'invoice', metadata } },
      });
      const response = await post(body, headers);
      said += JSON.stringify([...response.headers]) + (await response.text());
      return response.status;
    };
    expect([
      await send(invoice()),
      await send(invoice({ number: personal('a number too long for a licence').repeat(2) })),
      await send(invoice({ metadata: { licence_offer_id: personal('offer') } })),
      await send(invoice({ metadata: { note: personal('metadata') } })),
      await send(invoice({ customer: strangeCustomer })),
      await send(invoice({ customer: personal('customer') })),
      await send(invoice({ status: 'void' })),
      await send(invoice({ status: 'open' })),
      await send(invoice({ currency: personal('currency') })),
      await send(unreadable),
      await send(noInvoice),
      await send(personal('id')),
      await send(invoice(), { 'stripe-signature': `t=1,v1=${MARK}signature` }),
    ]).toEqual([200, 200, 200, 200, 200, 200, 200, 503, 503, 503, 503, 503, 400]);

    expect(await paidLicences(org.orgId)).toHaveLength(1);
    const audited = await administrator<{ row: unknown }>(
      'SELECT to_jsonb(e) AS row FROM audit_event e WHERE id > $1',
      [from],
    );
    // The licence, two refusals and, it may be, the first wrong signature of the address.
    expect(audited.length).toBeGreaterThanOrEqual(3);
    // Without the times, whose digits may be any.
    const lines = JSON.stringify(logs.lines.map((line) => ({ ...line, time: 0, responseTime: 0 })));
    expect(errorLines()).toHaveLength(11);
    // The first pays, and the next five are refused, name no offer or are of no organisation.
    await vi.waitFor(() => expect(t.sentMail).toHaveLength(5 * STAFF.length));
    const mail = JSON.stringify(t.sentMail);
    for (const [where, text] of Object.entries({
      lines,
      said,
      audited: JSON.stringify(audited),
      mail,
    })) {
      expect(text, where).not.toContain(MARK);
      expect(text, where).not.toContain('payer@');
      for (const secret of [t.config.stripe?.secretKey, secretOf(t, 0), secretOf(t, 1)]) {
        expect(text, where).not.toContain(secret);
      }
    }
    // The amount is the audit row's alone.
    expect(lines).not.toContain('120000');
    expect(mail).not.toMatch(/120000|1,?200\.00/);
  });

  it('is not in a log line that holds the headers of a message', () => {
    const headers = { 'stripe-signature': `t=1,v1=${MARK}signature` };
    logs.logger.info({ req: { headers }, headers }, 'a line with headers');
    expect(logs.lines).toMatchObject([{ msg: 'a line with headers' }]);
    expect(JSON.stringify(logs.lines)).not.toContain(MARK);
  });

  it('is not in the audit rows of any payment here, by the closed form of their detail', async () => {
    const rows = await administrator<{ detail: unknown }>(
      "SELECT detail FROM audit_event WHERE action = 'org.licence_paid'",
    );
    expect(rows.length).toBeGreaterThan(20);
    for (const { detail } of rows) LicencePaidAuditDetailSchema.parse(detail);
  });
});
