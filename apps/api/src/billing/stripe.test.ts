/**
 * The Stripe client (docs/licence-stripe-design.md sections 6.2 and 6.3) through its two functions.
 * The messages are signed by hand and the invoices come from a server on this machine
 * (test/support/stripe-stand-in.ts): nothing here reaches Stripe.
 */
import crypto, { createHmac } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import http, { type ClientRequest } from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import type { Stripe } from 'stripe';
import { afterAll, afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  invoicePayment,
  paidInvoice,
  paymentList,
  signedHeader,
  startStripeStandIn,
  type StripeStandIn,
} from '../../test/support/stripe-stand-in.ts';
import { createStripe, StripeReadError } from './stripe.ts';

// Put together here, so that this file holds nothing shaped like a key of Stripe's.
const SECRET_KEY = ['rk', 'test', 'Z'.repeat(24)].join('_');
const CURRENT = ['whsec', 'C'.repeat(32)].join('_');
const NEXT = ['whsec', 'N'.repeat(32)].join('_');
const OTHER = ['whsec', 'X'.repeat(32)].join('_');

const CONFIG = { mode: 'test', secretKey: SECRET_KEY, webhookSecrets: [CURRENT, NEXT] } as const;

// On a whole second, so that 300 seconds ahead is the limit itself.
const NOW = new Date('2026-12-27T03:00:00.000Z');
const EVENT = {
  id: 'evt_1',
  object: 'event',
  type: 'invoice.paid',
  livemode: false,
  data: { object: { id: 'in_1', object: 'invoice', customer_name: 'Zoë', number: 'A1B2C3-0007' } },
};
// With spaces and line ends, as Stripe sends it: the signature is over these bytes and no others.
const BODY = JSON.stringify(EVENT, null, 2);

/** The two entries of a header that is right for BODY at NOW: `t=…` and `v1=…`. */
const [T = '', V1 = ''] = signedHeader(BODY, CURRENT, NOW).split(',');
/** The `v1` entry for BODY signed with CURRENT, with `time` before the dot. */
const signedAs = (time: string) =>
  `v1=${createHmac('sha256', CURRENT).update(`${time}.${BODY}`).digest('hex')}`;

/** What the client says of `body` with the `Stripe-Signature` header `signature`, at NOW. */
const messageOf = (signature: string | undefined, body = BODY) =>
  createStripe(CONFIG)?.messageOf(Buffer.from(body), signature, NOW);

// The library's errors hold the header and the whole body, and can quote the end of a secret.
const written = [
  ...(['debug', 'dir', 'error', 'info', 'log', 'warn'] as const).map((name) =>
    vi.spyOn(console, name),
  ),
  vi.spyOn(process.stdout, 'write'),
  vi.spyOn(process.stderr, 'write'),
  vi.spyOn(process, 'emitWarning'),
  vi.spyOn(fs, 'write'),
];
// The library has code that keeps an id of the machine in one of these folders. It would do so once
// for each process, so they are set before its first use.
const home = await mkdtemp(join(tmpdir(), 'stripe-client-home-'));
vi.stubEnv('HOME', home);
vi.stubEnv('XDG_CONFIG_HOME', home);
afterAll(() => rm(home, { recursive: true }));

afterEach(async () => {
  for (const spy of written) expect(spy).not.toHaveBeenCalled();
  expect(await readdir(home)).toEqual([]);
});

describe('a message', () => {
  it.each([
    ['the current secret', CURRENT],
    ['the next one, while a secret is rolled', NEXT],
  ])('signed with %s gives three things and nothing else of its body', (_name, secret) => {
    expect(messageOf(signedHeader(BODY, secret, NOW))).toStrictEqual({
      type: 'invoice.paid',
      livemode: false,
      objectId: 'in_1',
    });
  });

  it.each([
    ['300 seconds old', -300, true],
    ['301 seconds old', -301, false],
    ['300 seconds ahead', 300, true],
    ['301 seconds ahead', 301, false],
  ])('%s', (_name, seconds, accepted) => {
    const at = new Date(NOW.getTime() + seconds * 1000);
    expect(messageOf(signedHeader(BODY, CURRENT, at)) !== null).toBe(accepted);
  });

  it.each([
    [
      'several v1 signatures of which one is right',
      `${T},v1=${'0'.repeat(64)},${V1},v1=00,v1=${'1'.repeat(64)}`,
    ],
    ['entries it does not know', `scheme=x,${T},v0=${'0'.repeat(64)},t2=5,${V1},v2=,last`],
    ['the time after the signature', `${V1},${T}`],
    ['an empty v1 beside the right one', `${T},v1=,${V1}`],
  ])('is accepted with %s', (_name, signature) => {
    expect(messageOf(signature)).toMatchObject({ objectId: 'in_1' });
  });

  it('gives the type, the mode and the id of another one, whose last line ends in two bytes', () => {
    const other = { ...EVENT, type: 'invoice.voided', livemode: true };
    const body = `${JSON.stringify({ ...other, data: { object: { id: 'in_1Other' } } })}\r\n`;
    expect(messageOf(signedHeader(body, CURRENT, NOW), body)).toStrictEqual({
      type: 'invoice.voided',
      livemode: true,
      objectId: 'in_1Other',
    });
  });

  it.each([
    ['no header', undefined],
    ['an empty header', ''],
    ['no time', V1],
    // Of two times the library takes the last, here the one that is signed.
    ['two times', `t=1,${T},${V1}`],
    ['the same time twice', `${T},${T},${V1}`],
    // The library reads the digits before the letters: the time that is signed.
    ['a time with letters after it', `${T}abc,${V1}`],
    ['a second time that is no number', `${T},t,${signedAs('NaN')}`],
    ['no v1 signature', T],
    ['only an older v0 signature that would be right', `${T},v0=${V1.slice('v1='.length)}`],
    ['the wrong secret', signedHeader(BODY, OTHER, NOW)],
    ['one byte of the body changed', signedHeader(BODY.replace('in_1', 'in_2'), CURRENT, NOW)],
    ['a signature made for another time', `${T},${signedAs('1')}`],
    ['an empty v1 signature', `${T},v1=`],
    ['a v1 signature with a letter of two bytes', `${T},v1=${'é'.repeat(64)}`],
  ])('is refused with %s', (_name, signature) => {
    expect(messageOf(signature)).toBeNull();
  });

  it.each([
    ['not JSON', 'paid'],
    ['empty', ''],
    ['null', 'null'],
    ['a list', JSON.stringify([EVENT])],
    ['without a type', JSON.stringify({ ...EVENT, type: undefined })],
    ['without a livemode', JSON.stringify({ ...EVENT, livemode: undefined })],
    ['without an object', JSON.stringify({ ...EVENT, data: {} })],
    ['about an object without an id', JSON.stringify({ ...EVENT, data: { object: {} } })],
    [
      'one of the thin events',
      JSON.stringify({
        id: 'evt_1',
        object: 'v2.core.event',
        type: 'v1.invoice.paid',
        livemode: false,
        related_object: { id: 'in_1', type: 'invoice', url: '/v1/invoices/in_1' },
      }),
    ],
  ])('is refused, though rightly signed, when its body is %s', (_name, body) => {
    expect(messageOf(signedHeader(body, CURRENT, NOW), body)).toBeNull();
  });

  it('takes no more work when a forger guesses the end of a secret', () => {
    // The library reads these two entries as well: it hashes the body when the end is right.
    const hash = vi.spyOn(crypto, 'createHash');
    syncBuiltinESMExports();
    onTestFinished(() => {
      hash.mockRestore();
      syncBuiltinESMExports();
    });
    const guess = `secret=${'*'.repeat(CURRENT.length - 4)}${CURRENT.slice(-4)},payload=00000000`;
    expect(messageOf(`${T},v1=${'0'.repeat(64)},${guess}`)).toBeNull();
    expect(hash).not.toHaveBeenCalled();
  });
});

/** An answer in the form of Stripe's errors. None of its planted words may show up anywhere. */
const stripeError = (status: number, error: object) => ({
  status,
  text: JSON.stringify({ error: { message: 'planted message', param: 'planted', ...error } }),
  headers: { 'x-planted': 'planted header' },
});

/** Holds that `error` is the client's own, with these fields and nothing else to log or answer. */
function expectReadError(
  error: unknown,
  fields: { code: string; status: number | null; requestId: string | null },
): void {
  expect(error).toBeInstanceOf(StripeReadError);
  expect({ ...(error as StripeReadError) }).toStrictEqual({ name: 'StripeReadError', ...fields });
  expect(error).not.toHaveProperty('cause');
  expect(error).toHaveProperty('message', 'Stripe did not give the invoice');
  const shown = [
    String(error),
    JSON.stringify(error),
    inspect(error, { depth: null, showHidden: true }),
  ];
  for (const text of shown) {
    expect(text).not.toMatch(/planted/i);
    expect(text).not.toContain('Bearer');
    expect(text).not.toContain(SECRET_KEY.slice(-4));
  }
}

/** A wait in real time, which goes on while a test holds the clock of the client's own limit. */
const realMoment = (): Promise<void> =>
  new Promise((resolve) => {
    const timer = setInterval(() => {
      clearInterval(timer);
      resolve();
    }, 30);
  });

describe('an invoice read back', () => {
  let stripe: StripeStandIn;
  beforeEach(async () => {
    stripe = await startStripeStandIn();
  });
  afterEach(() => stripe.close());
  const read = () => createStripe(CONFIG, stripe.port)?.readInvoice('in_1');
  /** What a read that must fail rejects with. */
  const failure = (): Promise<unknown> | undefined => read()?.catch((error: unknown) => error);

  it('gives ten things and nothing else of the answer', async () => {
    stripe.answers.set(
      'in_1',
      paidInvoice({
        metadata: { licence_offer_id: ' the offer, as a person typed it into Stripe ' },
      }),
    );
    await expect(read()).resolves.toStrictEqual({
      id: 'in_1',
      livemode: false,
      paid: true,
      voided: false,
      customerId: 'cus_1',
      number: 'A1B2C3-0007',
      offerId: ' the offer, as a person typed it into Stripe ',
      amountCents: 120_000,
      currency: 'aud',
      method: 'card',
    });
  });

  it('takes one request, which tells Stripe nothing of this machine', async () => {
    stripe.answers.set('in_1', paidInvoice());
    const client = createStripe(CONFIG, stripe.port);
    await client?.readInvoice('in_1');
    expect(stripe.requests).toHaveLength(1);
    // The library sends what it measured of one request with the next one.
    await client?.readInvoice('in_1');
    expect(stripe.requests).toHaveLength(2);
    for (const { method, path, headers } of stripe.requests) {
      expect(`${method} ${path}`).toBe('GET /v1/invoices/in_1?expand[0]=payments');
      expect(headers).toMatchObject({
        authorization: `Bearer ${SECRET_KEY}`,
        'stripe-version': '2026-12-16.endive',
      });
      expect(headers).not.toHaveProperty('x-stripe-client-telemetry');
      const agent: unknown = JSON.parse(String(headers['x-stripe-client-user-agent']));
      expect(agent).toHaveProperty('lang', 'node');
      expect(agent).not.toHaveProperty('platform');
      expect(agent).not.toHaveProperty('telemetry_id');
    }
  });

  it('of live mode, in another currency, with no customer, number or metadata', async () => {
    stripe.answers.set(
      'in_1',
      paidInvoice({
        livemode: true,
        currency: 'nzd',
        customer: null,
        number: null,
        metadata: null,
      }),
    );
    await expect(read()).resolves.toMatchObject({
      livemode: true,
      currency: 'nzd',
      customerId: null,
      number: null,
      offerId: null,
    });
  });

  it.each(['draft', 'open', 'uncollectible', 'void', null])(
    'is not paid with the status %s, and only a void one is cancelled',
    async (status) => {
      stripe.answers.set('in_1', paidInvoice({ status }));
      await expect(read()).resolves.toMatchObject({
        paid: false,
        voided: status === 'void',
      });
    },
  );

  it.each([
    ['a credit note before the payment', 20_000, 0, 100_000],
    ['one after it', 0, 5_000, 115_000],
    ['both', 20_000, 5_000, 95_000],
    ['one for the whole', 0, 120_000, 0],
  ])('counts its total less %s', async (_name, before, after, amountCents) => {
    stripe.answers.set(
      'in_1',
      paidInvoice({
        pre_payment_credit_notes_amount: before,
        post_payment_credit_notes_amount: after,
      }),
    );
    await expect(read()).resolves.toMatchObject({ amountCents });
  });

  it.each([
    ['one card payment', [invoicePayment('payment_intent', 120_000)]],
    ['one charge', [invoicePayment('charge', 120_000)]],
    ['two', [invoicePayment('payment_intent', 100_000), invoicePayment('charge', 20_000)]],
    [
      'one after another that failed',
      [
        invoicePayment('payment_intent', 120_000, 'canceled'),
        invoicePayment('payment_intent', 120_000),
      ],
    ],
  ])('was paid by card when Stripe took the whole total in %s', async (_name, payments) => {
    stripe.answers.set('in_1', paidInvoice({ payments: paymentList(payments) }));
    await expect(read()).resolves.toMatchObject({ method: 'card' });
  });

  it.each([
    ['before', { pre_payment_credit_notes_amount: 5_000 }, 115_000],
    ['after', { post_payment_credit_notes_amount: 5_000 }, 120_000],
  ])(
    'was still paid by card when a credit note came %s the payment',
    async (_name, note, taken) => {
      const payments = paymentList([invoicePayment('payment_intent', taken)]);
      stripe.answers.set('in_1', paidInvoice({ ...note, payments }));
      await expect(read()).resolves.toMatchObject({ method: 'card', amountCents: 115_000 });
    },
  );

  const whole = [invoicePayment('payment_intent', 120_000)];
  it.each<[string, Partial<Stripe.Invoice>]>([
    ['Stripe took nothing', { payments: paymentList([]) }],
    ['staff recorded it', { payments: paymentList([invoicePayment('payment_record', 120_000)]) }],
    [
      'Stripe took a part and staff recorded the rest',
      {
        payments: paymentList([
          invoicePayment('payment_intent', 100_000),
          invoicePayment('payment_record', 20_000),
        ]),
      },
    ],
    [
      'the card payment is not paid, whatever amount it names',
      { payments: paymentList(whole.map((payment) => ({ ...payment, status: 'open' }))) },
    ],
    [
      'the card payment was canceled, whatever amount it names',
      { payments: paymentList(whole.map((payment) => ({ ...payment, status: 'canceled' }))) },
    ],
    ['its kind is new to us', { payments: paymentList([invoicePayment('new_kind', 120_000)]) }],
    ['Stripe took less than the total', { total: 120_001 }],
    ['Stripe took more than the total', { total: 119_999 }],
    ['there was nothing to pay', { total: 0, payments: paymentList([]) }],
    [
      'a credit note left nothing to pay',
      { pre_payment_credit_notes_amount: 120_000, payments: paymentList([]) },
    ],
    ['the list has more entries than we read', { payments: paymentList(whole, true) }],
    ['the list is missing', { payments: undefined }],
  ])('counts as paid by bank transfer when %s', async (_name, fields) => {
    stripe.answers.set('in_1', paidInvoice(fields));
    await expect(read()).resolves.toMatchObject({ paid: true, method: 'bank_transfer' });
  });

  it.each([
    // Stripe repeats the end of a key that it does not know.
    [401, { message: `planted ${SECRET_KEY.slice(-4)}` }, 'StripeAuthenticationError'],
    [404, { code: 'resource_missing' }, 'resource_missing'],
    [429, { code: 'rate_limit' }, 'rate_limit'],
    [500, { type: 'api_error' }, 'StripeAPIError'],
  ])('rejects on the status %i after one request', async (status, error, code) => {
    stripe.answers.set('in_1', stripeError(status, error));
    expectReadError(await failure(), { code, status, requestId: 'req_StandIn1' });
    expect(stripe.requests).toHaveLength(1);
  });

  it.each([
    ['planted words', 'req_planted words'],
    ['planted-1', 'planted req_1'],
    ['p'.repeat(65), 'req_'],
  ])("names no code and no request without Stripe's form: %s, %s", async (code, requestId) => {
    stripe.answers.set('in_1', {
      ...stripeError(400, { code }),
      headers: { 'request-id': requestId },
    });
    expectReadError(await failure(), {
      code: 'StripeInvalidRequestError',
      status: 400,
      requestId: null,
    });
  });

  it.each<[string, Partial<Stripe.Invoice>]>([
    ['another invoice', { id: 'in_2' }],
    ['one without an id', { id: undefined }],
    ['one without a livemode', { livemode: undefined }],
    ['one without a status', { status: undefined }],
    ['one without a customer', { customer: undefined }],
    ['one without a number', { number: undefined }],
    ['one without metadata', { metadata: undefined }],
    ['one without a currency', { currency: undefined }],
    ['one whose currency is not three small letters', { currency: 'AUD' }],
    ['one whose currency says more', { currency: 'aud payer@example.com' }],
    ['one without a total', { total: undefined }],
    ['one without a credit note amount', { pre_payment_credit_notes_amount: undefined }],
    ['one without the other', { post_payment_credit_notes_amount: undefined }],
    ['one with a part of a cent', { total: 120_000.5 }],
    ['one with a credit note below zero', { pre_payment_credit_notes_amount: -1 }],
    ['one with the other below zero', { post_payment_credit_notes_amount: -1 }],
    ['one with a payment below zero', { payments: paymentList([invoicePayment('charge', -1)]) }],
  ])('rejects %s', async (_name, fields) => {
    stripe.answers.set('in_1', paidInvoice({ description: 'planted words', ...fields }));
    expectReadError(await failure(), {
      code: 'unexpected_answer',
      status: 200,
      requestId: 'req_StandIn1',
    });
  });

  const [entry] = whole;
  it.each<[string, unknown]>([
    ['that is null', null],
    ['without has_more', { ...paymentList(whole), has_more: undefined }],
    [
      'with an entry without a status',
      { ...paymentList([]), data: [{ ...entry, status: undefined }] },
    ],
    ['with an entry without a kind', { ...paymentList([]), data: [{ ...entry, payment: {} }] }],
    [
      'with an entry without an amount',
      { ...paymentList([]), data: [{ ...entry, amount_paid: undefined }] },
    ],
  ])('rejects one with a list of payments %s', async (_name, payments) => {
    const text = JSON.stringify({ ...paidInvoice(), payments });
    stripe.answers.set('in_1', { status: 200, text });
    expectReadError(await failure(), {
      code: 'unexpected_answer',
      status: 200,
      requestId: 'req_StandIn1',
    });
  });

  it.each([201, 302, 404, 500])(
    'rejects an invoice that comes with the status %i',
    async (status) => {
      // The library takes an answer that names no `error` for a good one, whatever its status is.
      stripe.answers.set('in_1', { status, text: JSON.stringify(paidInvoice()) });
      expectReadError(await failure(), {
        code: 'unexpected_answer',
        status,
        requestId: 'req_StandIn1',
      });
    },
  );

  it.each([
    ['planted text that is no JSON', 'StripeAPIError', null],
    ['null', 'unexpected_answer', 200],
    ['5', 'unexpected_answer', 200],
    ['"planted"', 'unexpected_answer', 200],
  ])('rejects the answer: %s', async (text, code, status) => {
    stripe.answers.set('in_1', { status: 200, text });
    expectReadError(await failure(), { code, status, requestId: 'req_StandIn1' });
  });

  it('rejects when the connection is cut', async () => {
    stripe.answers.set('in_1', 'cut');
    expectReadError(await failure(), {
      code: 'StripeConnectionError',
      status: null,
      requestId: null,
    });
    // The library's one retry.
    expect(stripe.requests).toHaveLength(2);
  });

  describe('has 5 seconds', () => {
    beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
    afterEach(() => vi.useRealTimers());

    it.each([
      ['says nothing', 'hang'],
      ['sends one byte after another, which starts the idle limit of the library again', 'drip'],
    ] as const)('when the server %s', async (_name, behaviour) => {
      stripe.answers.set('in_1', behaviour);
      const ended = vi.fn();
      const pending = failure()?.then(ended);
      // Real time, which the clock of the test does not see, for the request and some bytes.
      while (stripe.requests.length === 0) await realMoment();
      await realMoment();
      await vi.advanceTimersByTimeAsync(4_999);
      expect(ended).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await pending;
      expectReadError(ended.mock.lastCall?.[0], {
        code: 'ETIMEDOUT',
        status: null,
        requestId: null,
      });
      expect(vi.getTimerCount()).toBe(0);
    });

    it('and leaves no timer behind when the invoice came', async () => {
      stripe.answers.set('in_1', paidInvoice());
      await read();
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});

it('reads from Stripe over https when no stand-in is named, with an idle limit of 5 seconds', async () => {
  // Nothing is sent: both ways to make a request fail for the length of this test.
  const idleLimit = vi.fn();
  const notSent = (): ClientRequest => {
    const request = new EventEmitter() as ClientRequest;
    const end = () => request.emit('error', new Error('not sent'));
    return Object.assign(request, { setTimeout: idleLimit, write: vi.fn(), end });
  };
  const overHttps = vi.spyOn(https, 'request').mockImplementation(notSent);
  const overHttp = vi.spyOn(http, 'request').mockImplementation(notSent);
  syncBuiltinESMExports();
  onTestFinished(() => {
    overHttps.mockRestore();
    overHttp.mockRestore();
    syncBuiltinESMExports();
  });
  await expect(createStripe(CONFIG)?.readInvoice('in_1')).rejects.toBeInstanceOf(StripeReadError);
  expect(overHttp).not.toHaveBeenCalled();
  expect(overHttps).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ host: 'api.stripe.com', port: '443' }),
  );
  expect(idleLimit).toHaveBeenCalledExactlyOnceWith(5_000, expect.any(Function));
});

it('hands out nothing of the library', async () => {
  expect(Object.keys(await import('./stripe.ts')).sort()).toEqual([
    'StripeReadError',
    'createStripe',
  ]);
});

it('is no client when the settings are unset, and two functions when they are set', () => {
  expect(createStripe(null)).toBeNull();
  expect(Object.keys(createStripe(CONFIG) ?? {})).toEqual(['messageOf', 'readInvoice']);
});
