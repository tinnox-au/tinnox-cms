import { z } from 'zod';
import { UtcTimestampSchema } from './ids.ts';
import {
  LICENCE_SCREENS_MAX,
  LicenceGrantAuditDetailSchema,
  LicenceIntervalSchema,
  LicenceNumberSchema,
  LicencePlanSchema,
} from './licence.ts';
import { labelSchema } from './text.ts';

// Licences, the payment phase (docs/licence-stripe-design.md): the offers staff write, how they are
// paid and what the audit rows say of both. Values are the design's; the section is named on each.

/** The most one period of an offer may cost, in cents: A$1 million (section 4.1). */
export const LICENCE_OFFER_AMOUNT_MAX_CENTS = 100_000_000;
/** The price of one period, in whole cents, GST included (section 4.1). */
export const LicenceOfferAmountSchema = z.number().int().min(1).max(LICENCE_OFFER_AMOUNT_MAX_CENTS);

/** The one currency of an offer (section 4.1), in lower case as Stripe writes it. */
export const LICENCE_OFFER_CURRENCY = 'aud';

/** The longest purchase order number of a customer, which its invoice prints (section 4.1). */
export const LICENCE_PURCHASE_ORDER_MAX = 64;
export const LicencePurchaseOrderSchema = labelSchema(
  LICENCE_PURCHASE_ORDER_MAX,
  'purchase order number',
);

/**
 * How an invoice was paid (section 6.3). `card`: Stripe itself took the whole total.
 * `bank_transfer`: anything else, marked paid by staff or settled from a balance the customer had
 * with Stripe.
 */
export const LICENCE_PAYMENT_METHODS = ['card', 'bank_transfer'] as const;
export const LicencePaymentMethodSchema = z.enum(LICENCE_PAYMENT_METHODS);
export type LicencePaymentMethod = z.infer<typeof LicencePaymentMethodSchema>;

/**
 * Why a paid invoice switched no licence on (section 5.2). `reference_taken`: a licence of the
 * organisation already has the invoice's number or its `in_` id as its reference, for this payment
 * or for another: staff look.
 * The section's `offer_renews` and `period_over` are not here: both need a renewal, which only the
 * full version has.
 */
export const LICENCE_PAYMENT_REFUSALS = [
  'reference_taken',
  'customer_mismatch',
  'offer_unknown',
  'offer_withdrawn',
  'amount_mismatch',
  'method_not_allowed',
  'too_far_ahead',
] as const;
export const LicencePaymentRefusalSchema = z.enum(LICENCE_PAYMENT_REFUSALS);
export type LicencePaymentRefusal = z.infer<typeof LicencePaymentRefusalSchema>;

/**
 * Stripe's id of a customer (section 4.2) and of an invoice (section 4.4). Stripe says its ids "can
 * contain up to 255 characters" (https://docs.stripe.com/api-versions).
 */
export const StripeCustomerIdSchema = z
  .string()
  .max(255)
  .regex(/^cus_[A-Za-z0-9]+$/);
export const StripeInvoiceIdSchema = z
  .string()
  .max(255)
  .regex(/^in_[A-Za-z0-9]+$/);

/** The references of a staff run, as every licence command's audit row holds them. */
const { requestRef, executedBy } = LicenceGrantAuditDetailSchema.shape;

/**
 * The number printed on a Stripe invoice, for example `A1B2C3-0007`, when a paid licence can hold it
 * as its `request_ref`. An invoice with no number, or with one this refuses, gives its own id
 * instead (section 4.4).
 */
export const StripeInvoiceNumberSchema = requestRef;

/**
 * The key in a Stripe invoice's metadata whose value is the id of the offer it is for (section
 * 6.3). Staff write both by hand when they make the invoice in Stripe's Dashboard.
 */
export const STRIPE_OFFER_METADATA_KEY = 'licence_offer_id';

// The details of this phase's audit rows (section 8.1), each closed. None has a field for an e-mail
// address, a customer's name, a purchase order number, a page address or a session id. An action is
// in AUDIT_ACTIONS only once something writes it (D3).

/**
 * The detail of `org.licence_paid` (section 5.2): the licence written for a paid invoice, on its
 * offer's terms, or why the invoice was refused, with what Stripe says of it. Never a mixture. For an
 * offer the organisation does not have it is the reason alone: the payer may be another
 * organisation's customer, whose link is wrong.
 * `stripeInvoice` is the licence's `request_ref`, or what it would have been: the invoice's number,
 * or its id (StripeInvoiceNumberSchema).
 */
export const LicencePaidAuditDetailSchema = z.union([
  z
    .object({
      offerId: z.uuid(),
      licenceNumber: LicenceNumberSchema,
      plan: LicencePlanSchema,
      screens: z.number().int().min(1).max(LICENCE_SCREENS_MAX),
      startsAt: UtcTimestampSchema,
      endsAt: UtcTimestampSchema,
      stripeInvoice: requestRef,
      method: LicencePaymentMethodSchema,
      amountCents: LicenceOfferAmountSchema,
      currency: z.literal(LICENCE_OFFER_CURRENCY),
    })
    .strict(),
  z
    .object({
      offerId: z.uuid(),
      reason: LicencePaymentRefusalSchema.exclude(['offer_unknown']),
      stripeInvoice: requestRef,
      method: LicencePaymentMethodSchema,
      /** The invoice's total less its credit notes (section 6.3), so it may be 0 or below. */
      amountCents: z.number().int(),
      /** Any currency: one that is not the offer's is refused as `amount_mismatch`. */
      currency: z.string().regex(/^[a-z]{3}$/),
    })
    .strict(),
  z.object({ reason: LicencePaymentRefusalSchema }).strict(),
]);
export type LicencePaidAuditDetail = Readonly<z.infer<typeof LicencePaidAuditDetailSchema>>;

/**
 * The detail of `org.licence_offer`: the terms staff wrote (section 4.1) and the references of the
 * run. `notBefore` and `followsOfferId` are null for an offer that names none. An organisation's
 * first offer also links its Stripe customer (section 4.2), and this one row says so:
 * `stripeCustomerId` is the customer it linked, null when one was linked before.
 */
export const LicenceOfferAuditDetailSchema = z
  .object({
    offerId: z.uuid(),
    plan: LicencePlanSchema,
    screens: z.number().int().min(1).max(LICENCE_SCREENS_MAX),
    interval: LicenceIntervalSchema,
    amountCents: LicenceOfferAmountSchema,
    currency: z.literal(LICENCE_OFFER_CURRENCY),
    bankTransfer: z.boolean(),
    notBefore: UtcTimestampSchema.nullable(),
    followsOfferId: z.uuid().nullable(),
    stripeCustomerId: StripeCustomerIdSchema.nullable(),
    requestRef,
    executedBy,
  })
  .strict()
  .refine((offer) => offer.interval === 'year' || !offer.bankTransfer, {
    path: ['bankTransfer'],
    message: 'only a yearly offer may allow a bank transfer',
  });
export type LicenceOfferAuditDetail = Readonly<z.infer<typeof LicenceOfferAuditDetailSchema>>;

/** The detail of `org.licence_offer_withdraw`: which offer, and the references of the run. */
export const LicenceOfferWithdrawAuditDetailSchema = z
  .object({ offerId: z.uuid(), requestRef, executedBy })
  .strict();
export type LicenceOfferWithdrawAuditDetail = Readonly<
  z.infer<typeof LicenceOfferWithdrawAuditDetailSchema>
>;

/**
 * The detail of `org.licence_customer` (section 9): staff corrected which Stripe customer the
 * organisation has, from the first to the second, and the references of the run.
 */
export const LicenceCustomerAuditDetailSchema = z
  .object({
    previousStripeCustomerId: StripeCustomerIdSchema,
    stripeCustomerId: StripeCustomerIdSchema,
    requestRef,
    executedBy,
  })
  .strict();
export type LicenceCustomerAuditDetail = Readonly<z.infer<typeof LicenceCustomerAuditDetailSchema>>;

/**
 * The detail of `org.licence_webhook_refused` (section 6.2): a sender whose messages fail the
 * signature check, counted and named as `wayfinding.link_rejected` does it. `client` is a keyed
 * fingerprint of the address (clientFingerprint, apps/api/src/security.ts), never the address.
 */
export const LicenceWebhookRefusedAuditDetailSchema = z
  .object({
    client: z.string().regex(/^[A-Za-z0-9_-]{16}$/),
    failuresInWindow: z.number().int().min(1),
    throttled: z.boolean(),
  })
  .strict();
export type LicenceWebhookRefusedAuditDetail = Readonly<
  z.infer<typeof LicenceWebhookRefusedAuditDetailSchema>
>;
