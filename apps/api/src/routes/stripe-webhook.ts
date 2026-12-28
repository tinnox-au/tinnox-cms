/**
 * Stripe's messages about paid invoices (docs/licence-stripe-design.md sections 6.1 to 6.3):
 * `POST /api/billing/stripe-webhook`, which Stripe's server calls, with no session.
 *
 * The signature says only that a message is Stripe's. What is judged is the invoice as Stripe
 * gives it when it is read back with our own key: of the message, only the type, the mode and the
 * invoice's id are used. So the organisation too is the one whose Stripe customer that answer
 * names. This file is in UNSCOPED_HELPER_FILES, PRE_ORG_CHANGE_FILES and PAID_LICENCE_FILES
 * (eslint.config.js) for this route alone.
 *
 * Stripe sends a message again until it is answered with a 2xx status, so the answer is 200 only
 * when sending it again would not help. A paid invoice that switches no licence on leaves a line
 * in the log and, unless it may well be for something else, an e-mail to staff
 * (../billing/payment-mail.ts), for which this file reads the organisation's name and nothing more.
 *
 * What Stripe holds of a payer reaches nothing here: the client drops it (../billing/stripe.ts).
 * The log and the e-mails get ids and never an amount, which only the audit row holds.
 */
import {
  LICENCE_OFFER_CURRENCY,
  ROUTES,
  StripeCustomerIdSchema,
  StripeInvoiceIdSchema,
  StripeInvoiceNumberSchema,
  type LicencePaidAuditDetail,
} from '@tinnox/contracts';
import {
  auditStandalone,
  billingOrgByCustomer,
  changePreOrg,
  licenceGrantPaid,
  poolAsTx,
  readOrg,
  unaudited,
  type OrgId,
  type OrgReadTx,
  type PaidInvoice,
} from '@tinnox/db';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AuthFailureGuard, clientKeyOf } from '../auth/failure-guard.ts';
import { lockTimeoutAsUnavailable } from '../auth/permissions.ts';
import { sendPaymentStaffMail, type NoLicence } from '../billing/payment-mail.ts';
import { StripeReadError, type StripeClient } from '../billing/stripe.ts';
import { perMinute, type AppContext } from '../context.ts';
import { HttpError } from '../errors.ts';
import { routeStatement } from '../route-audit.ts';
import { clientFingerprint } from '../security.ts';

/** Messages a minute from one address (section 6.1). */
const MESSAGES_PER_MINUTE = 120;
/** Failed signatures of one address that are counted together, as rejected device credentials. */
const SIGNATURE_FAILURES_PER_WINDOW = 30;
const SIGNATURE_FAILURE_WINDOW_MS = 10 * 60 * 1000;

/** A paid invoice that names an offer, as Stripe gave it, or names none. */
interface PaymentRead extends Omit<PaidInvoice, 'customerId'> {
  /** Null when the invoice has no customer. */
  readonly customerId: string | null;
  /** The number printed on it, null when it has none that a licence can hold. */
  readonly number: string | null;
  /** Whether its metadata holds anything for the offer; `offerId` is null when that is no id. */
  readonly namesOffer: boolean;
}

/**
 * Why no licence was written: what staff are told, or an invoice that names no offer, of a customer
 * nobody here has. That one may well be for something else, so staff get no e-mail about it.
 */
type Judged = NoLicence | { readonly kind: 'no_offer'; readonly org: null };

/**
 * The words of the log lines, fixed: the check that staff make each week searches the log for them
 * (section 9).
 */
const NO_LICENCE_LINES: { readonly [K in NoLicence['kind']]: string } = {
  refused: 'paid Stripe invoice refused: no licence written',
  no_organisation: 'paid Stripe invoice of no organisation: no licence written',
  no_offer: 'paid Stripe invoice without an offer id: no licence written',
};
const NOT_READ_LINE = 'Stripe invoice not read: Stripe is asked to send its message again';
const NOT_PAID_LINE =
  'Stripe invoice not paid when it was read back, after a message that it was: no licence written';
const ID_FORM_LINE = 'Stripe message with an invoice id of an unknown form: not judged';

/** Any answer but a 2xx makes Stripe send the message again (section 6.3). */
const sendAgain = (): HttpError =>
  new HttpError('service_unavailable', 'This message could not be handled. Send it again.');

export function registerStripeWebhookRoute(app: FastifyInstance, ctx: AppContext): void {
  const { stripe } = ctx;
  if (!stripe) {
    // Without the settings the route answers as an address that nobody registered, whatever is sent
    // to it. So it has no rate limit, whose headers such an address does not answer with, and it
    // leaves a body of any type but the inherited ones unread, which is a 415 on other routes. It
    // is registered all the same, because its entry in OTHER_ROUTE_AUDIT has to match a route.
    app.addContentTypeParser('*', (_request, _payload, done) => {
      done(null);
    });
    app.post(ROUTES.stripeWebhook, { config: { rateLimit: false } }, async () => {
      throw new HttpError('not_found', 'There is nothing at this address.');
    });
    return;
  }

  // The signature is over the body's exact bytes, so nothing parses them before it is checked.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_request, body, done) => {
    done(null, body);
  });

  // Failed signatures are counted for the audit trail alone, which gets a row when an address
  // starts failing and one when it has used its budget up, never one per message. No address is
  // refused for them: a message that is rightly signed is Stripe's, whatever came before it.
  const failures = new AuthFailureGuard({
    maxFailures: Math.ceil(SIGNATURE_FAILURES_PER_WINDOW * (ctx.rateLimitScale ?? 1)),
    windowMs: SIGNATURE_FAILURE_WINDOW_MS,
    now: () => ctx.now().getTime(),
  });

  app.post(
    ROUTES.stripeWebhook,
    { config: { rateLimit: perMinute(ctx, MESSAGES_PER_MINUTE) } },
    async (request, reply) => {
      const { body, headers } = request;
      const signature = headers['stripe-signature'];
      const message = stripe.messageOf(
        // A request without a body has none to parse.
        Buffer.isBuffer(body) ? body : Buffer.alloc(0),
        typeof signature === 'string' ? signature : undefined,
        ctx.now(),
      );
      if (message === null) {
        await recordRefusedSignature(ctx, request, failures);
        throw new HttpError('bad_request', 'The signature of this message is not valid.');
      }
      // Another type, or a message about the other mode of the account, is not for us.
      if (message.type === 'invoice.paid' && message.livemode === isLive(ctx)) {
        await handlePaid(ctx, stripe, request, message.objectId);
      }
      return reply.header('cache-control', 'no-store').code(200).send();
    },
  );
}

const isLive = (ctx: AppContext): boolean => ctx.config.stripe?.mode === 'live';

async function recordRefusedSignature(
  ctx: AppContext,
  request: FastifyRequest,
  failures: AuthFailureGuard,
): Promise<void> {
  const record = failures.recordFailure(request.ip, '');
  if (!record.first && !record.crossedLimit) return;
  try {
    await auditStandalone(ctx.db, {
      actorType: 'anonymous',
      actorId: null,
      action: 'org.licence_webhook_refused',
      objectType: null,
      objectId: null,
      result: 'denied',
      detail: {
        client: clientFingerprint(ctx.config.pairingClientKeySecret, clientKeyOf(request.ip)),
        failuresInWindow: record.count,
        throttled: record.crossedLimit,
      },
    });
  } catch (error) {
    request.log.error({ err: error }, 'failed to audit a refused Stripe signature');
  }
}

/** Reads the invoice back and writes the licence it pays for, or tells staff why there is none. */
async function handlePaid(
  ctx: AppContext,
  stripe: StripeClient,
  request: FastifyRequest,
  invoiceId: string,
): Promise<void> {
  // Were Stripe to change the form of its ids, a payment would be lost here in silence.
  if (!StripeInvoiceIdSchema.safeParse(invoiceId).success) {
    request.log.error(ID_FORM_LINE);
    throw sendAgain();
  }
  const payment = await readPayment(ctx, stripe, request, invoiceId);
  if (payment === null) return;
  const why = await judge(ctx, request, payment);
  if (why === null) return;
  const told = why.kind !== 'no_offer' || why.org !== null;
  const { mail, config } = ctx;
  const { customerId, offerId } = payment;
  request.log.error(
    {
      reason: why.kind === 'refused' ? why.reason : undefined,
      orgId: why.org?.id ?? null,
      invoiceId,
      customerId,
      offerId,
      staffAddresses: told && mail !== null ? config.licenceStaffEmails.length : 0,
    },
    NO_LICENCE_LINES[why.kind],
  );
  if (!told) return;
  // After the commit and not waited for: it never fails the request (../billing/payment-mail.ts).
  const deps = { mail, staffEmails: config.licenceStaffEmails, log: request.log };
  void sendPaymentStaffMail(deps, payment, why);
}

/** The invoice as Stripe gives it now, or null when it is void or of the other mode. */
async function readPayment(
  ctx: AppContext,
  stripe: StripeClient,
  request: FastifyRequest,
  invoiceId: string,
): Promise<PaymentRead | null> {
  const invoice = await stripe.readInvoice(invoiceId).catch((error: unknown) => {
    if (!(error instanceof StripeReadError)) throw error;
    // Not `code`, which the logger redacts.
    const { code: errorCode, status, requestId } = error;
    request.log.error({ invoiceId, errorCode, status, requestId }, NOT_READ_LINE);
    throw sendAgain();
  });
  if (invoice.livemode !== isLive(ctx)) return null;
  if (!invoice.paid) {
    // Its message said that it was. Nothing else is left of it (section 6.3).
    request.log.error({ invoiceId }, NOT_PAID_LINE);
    if (invoice.voided) return null;
    // Stripe may be a moment behind its own message.
    throw sendAgain();
  }
  // Stripe's own ids and number, and the text a person typed as the offer's id. What is not of the
  // form is null from here on, and so is written nowhere.
  const number = StripeInvoiceNumberSchema.safeParse(invoice.number).data ?? null;
  const offer = (invoice.offerId ?? '').trim();
  return {
    invoiceId,
    customerId: StripeCustomerIdSchema.safeParse(invoice.customerId).data ?? null,
    number,
    // The licence's reference (section 4.4), and the invoice as both forms of the audit row name it.
    requestRef: number ?? invoiceId,
    namesOffer: offer !== '',
    // In small letters, as the database gives an id.
    offerId: z.uuid().safeParse(offer.toLowerCase()).data ?? null,
    amountCents: invoice.amountCents,
    currency: invoice.currency,
    method: invoice.method,
  };
}

/** Writes the licence, or answers why none was. Null: it is written, now or before. */
async function judge(
  ctx: AppContext,
  request: FastifyRequest,
  payment: PaymentRead,
): Promise<Judged | null> {
  const { customerId } = payment;
  const orgId =
    customerId === null ? null : await billingOrgByCustomer(poolAsTx(ctx.db), customerId);
  // An invoice for something else, or one whose offer id staff forgot. No audit row: the
  // customer's activity log is not the place for either.
  if (!payment.namesOffer) {
    const org = orgId === null ? null : await readOrg(ctx.db, orgId, (tx) => named(tx, orgId));
    return { kind: 'no_offer', org };
  }
  if (customerId === null || orgId === null) return { kind: 'no_organisation', org: null };
  return grant(ctx, request, orgId, { ...payment, customerId });
}

/** The organisation of `tx`, as the e-mails to staff name it. */
async function named(tx: OrgReadTx, id: OrgId): Promise<{ id: OrgId; name: string }> {
  const { rows } = await tx.query<{ name: string }>(
    'SELECT name FROM organization WHERE id = app_org_id()',
  );
  return { id, name: rows[0]?.name ?? '' };
}

/** Whether staff wrote the offer for the organisation of `tx`, withdrawn or not. */
async function isOwnOffer(tx: OrgReadTx, offerId: string): Promise<boolean> {
  const { rows } = await tx.query(
    'SELECT 1 FROM licence_offer WHERE org_id = app_org_id() AND id = $1',
    [offerId],
  );
  return rows.length > 0;
}

/** The change: the licence, or the reason it is refused, with its audit row (section 5.2). */
async function grant(
  ctx: AppContext,
  request: FastifyRequest,
  orgId: OrgId,
  invoice: PaidInvoice,
): Promise<NoLicence | null> {
  return changePreOrg(ctx.db, routeStatement(request), async (_pre, enterOrg) => {
    const tx = await enterOrg(orgId);
    const answer = await licenceGrantPaid(tx, invoice);
    // A message that Stripe sent again.
    if (answer.outcome === 'already') return { value: null, audit: unaudited('nothing_changed') };
    const { offerId, requestRef: stripeInvoice, method, amountCents, currency } = invoice;
    const paid = { stripeInvoice, method, amountCents };
    const row = (result: 'success' | 'denied', detail: LicencePaidAuditDetail) =>
      ({
        actorType: 'system',
        actorId: null,
        action: 'org.licence_paid',
        objectType: 'organization',
        objectId: orgId,
        result,
        detail,
      }) as const;
    if (answer.outcome === 'refused') {
      const { refusal: reason } = answer;
      // With a wrong link the payer is another organisation's customer, so what was paid stays out
      // of this one's activity log when the offer is not its own. The database looks at the
      // reference and at the customer first, so the reason alone does not say whose offer it is.
      const own = offerId !== null && reason !== 'offer_unknown' && (await isOwnOffer(tx, offerId));
      return {
        value: { kind: 'refused' as const, org: await named(tx, orgId), reason },
        audit: row('denied', own ? { offerId, reason, ...paid, currency } : { reason }),
      };
    }
    // The database writes no licence without an offer.
    if (offerId === null) throw new Error('a licence was written for no offer');
    const { licenceNumber, plan, screens, startsAt, endsAt } = answer;
    const licence = { offerId, licenceNumber, plan, screens, startsAt, endsAt };
    return {
      value: null,
      audit: row('success', { ...licence, ...paid, currency: LICENCE_OFFER_CURRENCY }),
    };
  }).catch((error: unknown) => {
    throw lockTimeoutAsUnavailable(request, error);
  });
}
