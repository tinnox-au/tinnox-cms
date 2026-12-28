/**
 * Contract tests for the payment phase of licences (docs/licence-stripe-design.md sections 4.1,
 * 4.2, 4.4, 5.2, 6.2, 8.1 and 9).
 */
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  LICENCE_INTERVALS,
  LICENCE_OFFER_AMOUNT_MAX_CENTS,
  LICENCE_OFFER_CURRENCY,
  LICENCE_PAYMENT_METHODS,
  LICENCE_PAYMENT_REFUSALS,
  LICENCE_PURCHASE_ORDER_MAX,
  LicenceCustomerAuditDetailSchema,
  LicenceIntervalSchema,
  LicenceOfferAmountSchema,
  LicenceOfferAuditDetailSchema,
  LicenceOfferWithdrawAuditDetailSchema,
  LicencePaidAuditDetailSchema,
  LicencePaymentMethodSchema,
  LicencePaymentRefusalSchema,
  LicencePurchaseOrderSchema,
  LicenceWebhookRefusedAuditDetailSchema,
  STRIPE_OFFER_METADATA_KEY,
  StripeCustomerIdSchema,
  StripeInvoiceIdSchema,
  StripeInvoiceNumberSchema,
  type AuditEventShapes,
  type LicenceCustomerAuditDetail,
  type LicenceOfferAuditDetail,
  type LicenceOfferWithdrawAuditDetail,
  type LicencePaidAuditDetail,
  type LicenceWebhookRefusedAuditDetail,
} from './index.ts';

const ok = (schema: { safeParse(v: unknown): { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;

// Made up, and put together here, so the source holds nothing that looks like a real id.
const ID_TAIL = 'Ab3'.repeat(5);

describe('the lists and limits of an offer and its payments', () => {
  it('pins the closed lists', () => {
    expect(LICENCE_INTERVALS).toEqual(['month', 'year']);
    expect(LICENCE_PAYMENT_METHODS).toEqual(['card', 'bank_transfer']);
    expect(LICENCE_PAYMENT_REFUSALS).toEqual([
      'reference_taken',
      'customer_mismatch',
      'offer_unknown',
      'offer_withdrawn',
      'amount_mismatch',
      'method_not_allowed',
      'too_far_ahead',
    ]);
  });

  it.each([
    ['interval', LicenceIntervalSchema, LICENCE_INTERVALS, ['week', 'Month', 'yearly', '']],
    ['method', LicencePaymentMethodSchema, LICENCE_PAYMENT_METHODS, ['cash', 'bank transfer', '']],
    [
      'refusal',
      LicencePaymentRefusalSchema,
      LICENCE_PAYMENT_REFUSALS,
      // The first two need a renewal, which only the full version has.
      ['offer_renews', 'period_over', 'refunded', ''],
    ],
  ] as const)('takes each %s and refuses any other', (_what, schema, list, others) => {
    for (const value of list) expect(ok(schema, value), value).toBe(true);
    for (const bad of others) expect(ok(schema, bad), bad).toBe(false);
  });

  it('keeps the codes shorter than a token looks: an audit row carries them, and its scan takes 32 characters for one', () => {
    // scripts/lib/audit-row-scan.ts flags 32 or more characters of letters, digits, "-" and "_".
    for (const code of [...LICENCE_PAYMENT_METHODS, ...LICENCE_PAYMENT_REFUSALS])
      expect(code.length, code).toBeLessThan(32);
  });

  it('takes a price of one cent to a million dollars, in whole cents of Australian dollars', () => {
    expect(LICENCE_OFFER_AMOUNT_MAX_CENTS).toBe(100_000_000);
    expect(LICENCE_OFFER_CURRENCY).toBe('aud');
    for (const cents of [1, 44_000, 100_000_000])
      expect(ok(LicenceOfferAmountSchema, cents), String(cents)).toBe(true);
    for (const bad of [0, -1, 100_000_001, 0.5, 440.5, '44000'])
      expect(ok(LicenceOfferAmountSchema, bad), String(bad)).toBe(false);
  });

  it('takes a purchase order number of 1 to 64 printable characters, trimmed', () => {
    expect(LICENCE_PURCHASE_ORDER_MAX).toBe(64);
    expect(LicencePurchaseOrderSchema.parse(' PO 4500/12 (B) ')).toBe('PO 4500/12 (B)');
    expect(ok(LicencePurchaseOrderSchema, 'P'.repeat(64))).toBe(true);
    for (const bad of ['P'.repeat(65), '', '  ', 'PO\t4500', 'PO\n4500', 'PO\u202e4500'])
      expect(ok(LicencePurchaseOrderSchema, bad), JSON.stringify(bad)).toBe(false);
  });
});

describe("Stripe's ids and invoice numbers", () => {
  it('pins the metadata key that staff write on an invoice', () => {
    expect(STRIPE_OFFER_METADATA_KEY).toBe('licence_offer_id');
  });

  it.each([
    ['cus_', StripeCustomerIdSchema, 'in_'],
    ['in_', StripeInvoiceIdSchema, 'cus_'],
  ] as const)(
    'takes %s then letters and digits, 255 characters in all',
    (prefix, schema, other) => {
      for (const id of [`${prefix}${ID_TAIL}`, `${prefix}7`, prefix.padEnd(255, 'a')])
        expect(ok(schema, id), id).toBe(true);
      for (const bad of [
        prefix.padEnd(256, 'a'),
        prefix,
        ID_TAIL,
        '',
        `${other}${ID_TAIL}`,
        `${prefix.toUpperCase()}${ID_TAIL}`,
        `${prefix.replace('_', '-')}${ID_TAIL}`,
        `x${prefix}${ID_TAIL}`,
        ` ${prefix}${ID_TAIL}`,
        `${prefix}${ID_TAIL}\n`,
        `${prefix}${ID_TAIL}_1`,
        `${prefix}${ID_TAIL}-1`,
        `${prefix}${ID_TAIL} 1`,
        `${prefix}${ID_TAIL}\u00e9`,
      ])
        expect(ok(schema, bad), JSON.stringify(bad)).toBe(false);
    },
  );

  it('takes an invoice number that a licence can hold as its reference: 1 to 64 letters, digits and . _ : / -', () => {
    for (const number of ['A1B2C3-0007', '7', 'a.b_c:d/e-f', 'N'.repeat(64)])
      expect(ok(StripeInvoiceNumberSchema, number), number).toBe(true);
    for (const bad of [
      '',
      'N'.repeat(65),
      'A1B2C3 0007',
      'A1B2C3#0007',
      'A1B2C3-0007\n',
      'N\u00ba7',
    ])
      expect(ok(StripeInvoiceNumberSchema, bad), JSON.stringify(bad)).toBe(false);
  });
});

describe('the audit details of the payment phase', () => {
  const OFFER = '00000000-0000-4000-8000-0000000000f1';
  const WRITTEN: LicencePaidAuditDetail = {
    offerId: OFFER,
    licenceNumber: 'TNX-7K3M-9QWZ',
    plan: 'professional',
    screens: 120,
    startsAt: '2031-12-17T03:00:00.000Z',
    endsAt: '2032-01-17T13:00:00.000Z',
    stripeInvoice: 'A1B2C3-0007',
    method: 'card',
    amountCents: 44_000,
    currency: 'aud',
  };
  const REFUSED: LicencePaidAuditDetail = {
    offerId: OFFER,
    reason: 'offer_withdrawn',
    stripeInvoice: 'A1B2C3-0007',
    method: 'bank_transfer',
    amountCents: 44_000,
    currency: 'aud',
  };
  /** For an offer that is not the organisation's: the reason alone. */
  const FOREIGN_OFFER: LicencePaidAuditDetail = { reason: 'reference_taken' };
  const OFFERED: LicenceOfferAuditDetail = {
    offerId: OFFER,
    plan: 'professional',
    screens: 120,
    interval: 'year',
    amountCents: 480_000,
    currency: 'aud',
    // Not true: a wrong interval must meet its own list, not the rule on bank transfers.
    bankTransfer: false,
    notBefore: '2032-02-29T13:00:00.000Z',
    followsOfferId: '00000000-0000-4000-8000-0000000000f2',
    stripeCustomerId: `cus_${ID_TAIL}`,
    requestRef: 'Q-2031-014',
    executedBy: 'sam.staff',
  };
  const WITHDRAWN: LicenceOfferWithdrawAuditDetail = {
    offerId: OFFER,
    requestRef: 'Q-2031-015',
    executedBy: 'sam.staff',
  };
  const CORRECTED: LicenceCustomerAuditDetail = {
    previousStripeCustomerId: `cus_${ID_TAIL}`,
    stripeCustomerId: `cus_${ID_TAIL}2`,
    requestRef: 'T-2031-016',
    executedBy: 'sam.staff',
  };
  const REJECTED: LicenceWebhookRefusedAuditDetail = {
    client: 'Ab3_Ab3-Ab3_Ab3-',
    failuresInWindow: 1,
    throttled: false,
  };

  type Detail = Readonly<Record<string, unknown>>;
  const NOT_UTC = ['2031-12-17', '2031-12-17T14:00:00+11:00', '2031-12-17T03:00:00'];
  /** For each field, values that no detail takes. */
  const WRONG: Readonly<Record<string, readonly unknown[]>> = {
    offerId: ['offer-1'],
    licenceNumber: ['TNX-7K3I-9QWZ'],
    plan: ['enterprise'],
    screens: [0, 10_001, 1.5],
    startsAt: NOT_UTC,
    endsAt: NOT_UTC,
    stripeInvoice: ['A1B2C3 0007'],
    method: ['cash'],
    amountCents: [440.5, '44000'],
    currency: ['AUD', 'au', 'audx', 'au1'],
    reason: ['offer_renews'],
    interval: ['week'],
    bankTransfer: ['yes'],
    notBefore: NOT_UTC,
    followsOfferId: ['offer-1'],
    stripeCustomerId: [`in_${ID_TAIL}`],
    previousStripeCustomerId: [`in_${ID_TAIL}`],
    requestRef: ['Q 1'],
    executedBy: ['Sam Staff', 'Sam.Staff'],
    // An address as long as a fingerprint is refused for its signs, not for its length.
    client: [
      '2001:db8::1:7:77',
      'a'.repeat(15),
      'a'.repeat(17),
      ...[...'.:/+='].map((sign) => sign.padEnd(16, 'a')),
    ],
    failuresInWindow: [0, 1.5],
    throttled: ['yes'],
  };
  /** For each field, the values at its limits, or of the kind its example is not. */
  const RIGHT: Readonly<Record<string, readonly unknown[]>> = {
    screens: [1, 10_000],
    method: ['card', 'bank_transfer'],
    failuresInWindow: [30],
    throttled: [true],
  };
  type Schema = { readonly shape: object; safeParse(value: unknown): { success: boolean } };
  const [written, refused, foreignOffer] = LicencePaidAuditDetailSchema.options;
  // Null is for what may not be there: the first day, the followed offer and the newly linked
  // customer of an offer.
  it.each<[string, Schema, Detail, readonly string[]]>([
    ['a licence written', written, WRITTEN, []],
    ['a payment refused', refused, REFUSED, []],
    ['a payment refused for an offer of nobody here', foreignOffer, FOREIGN_OFFER, []],
    [
      'an offer',
      LicenceOfferAuditDetailSchema,
      OFFERED,
      ['notBefore', 'followsOfferId', 'stripeCustomerId'],
    ],
    ['an offer withdrawn', LicenceOfferWithdrawAuditDetailSchema, WITHDRAWN, []],
    ['a Stripe customer corrected', LicenceCustomerAuditDetailSchema, CORRECTED, []],
    ['a webhook message refused', LicenceWebhookRefusedAuditDetailSchema, REJECTED, []],
  ])(
    'takes the detail of %s whole: no field missing, wrong or added, and no e-mail address in any',
    (_what, schema, detail, mayBeNull) => {
      expect(ok(schema, detail)).toBe(true);
      expect(ok(schema, { ...detail, note: 'renewal' })).toBe(false);
      const fields = Object.keys(detail);
      expect(Object.keys(schema.shape)).toEqual(fields);
      expect(Object.keys(WRONG)).toEqual(expect.arrayContaining(fields));
      for (const field of fields) {
        const takes = (value: unknown) => ok(schema, { ...detail, [field]: value });
        const { [field]: _removed, ...rest } = detail;
        expect(ok(schema, rest), field).toBe(false);
        for (const wrong of ['accounts@example.com', ...(WRONG[field] ?? [])])
          expect(takes(wrong), `${field} ${String(wrong)}`).toBe(false);
        for (const right of RIGHT[field] ?? [])
          expect(takes(right), `${field} ${String(right)}`).toBe(true);
        expect(takes(null), `${field} null`).toBe(mayBeNull.includes(field));
      }
    },
  );

  it('takes a licence written or a payment refused, and no mixture of the two', () => {
    for (const whole of [WRITTEN, REFUSED, FOREIGN_OFFER, { reason: 'offer_unknown' }])
      expect(ok(LicencePaidAuditDetailSchema, whole)).toBe(true);
    for (const mixed of [
      { ...WRITTEN, reason: 'offer_withdrawn' },
      { ...REFUSED, licenceNumber: 'TNX-7K3M-9QWZ' },
      { ...WRITTEN, ...REFUSED },
      // What was paid stays out of an entry that another organisation may be reading.
      { ...REFUSED, reason: 'offer_unknown' },
      { reason: 'reference_taken', stripeInvoice: 'A1B2C3-0007' },
    ])
      expect(ok(LicencePaidAuditDetailSchema, mixed), JSON.stringify(mixed)).toBe(false);
  });

  it('says of a refused payment what Stripe says, and of a licence or an offer only what an offer can be', () => {
    for (const said of [
      { amountCents: 0 },
      { amountCents: -500 },
      { amountCents: 100_000_001 },
      { currency: 'usd' },
    ]) {
      const what = JSON.stringify(said);
      expect(ok(LicencePaidAuditDetailSchema, { ...REFUSED, ...said }), what).toBe(true);
      expect(ok(LicencePaidAuditDetailSchema, { ...WRITTEN, ...said }), what).toBe(false);
      expect(ok(LicenceOfferAuditDetailSchema, { ...OFFERED, ...said }), what).toBe(false);
    }
  });

  it('lets a yearly offer alone allow a bank transfer', () => {
    const takes = (interval: string, bankTransfer: boolean) =>
      ok(LicenceOfferAuditDetailSchema, { ...OFFERED, interval, bankTransfer });
    expect(takes('year', true)).toBe(true);
    expect(takes('year', false)).toBe(true);
    expect(takes('month', false)).toBe(true);
    expect(takes('month', true)).toBe(false);
  });

  it('has for a refused webhook message the very fields of a rejected map link', () => {
    expectTypeOf<LicenceWebhookRefusedAuditDetail>().toEqualTypeOf<
      AuditEventShapes['wayfinding.link_rejected']['detail']
    >();
  });
});
