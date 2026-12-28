/**
 * The e-mails to TINNOX staff about a paid Stripe invoice that switched no licence on
 * (docs/licence-stripe-design.md sections 5.2 and 6.3), so that a customer who paid does not wait
 * for the check that staff make each week. They go to LICENCE_STAFF_EMAILS as the staff e-mail of
 * an emergency message does (../emergency-mail.ts): tried once, with nothing recorded.
 *
 * Stripe's id of the customer is all they say of the payer, and they never say an amount: staff
 * look the invoice up in Stripe by its id.
 */
import { STRIPE_OFFER_METADATA_KEY, type LicencePaymentRefusal } from '@tinnox/contracts';
import { mailErrorCode } from '../alerts.ts';
import { oneLine, STAFF_FOOTER } from '../licence-notice-texts.ts';
import type { MailMessage, Mailer } from '../mail.ts';

/** What the e-mails name of the invoice. Null: Stripe gave nothing, or nothing of a form we know. */
export interface UnlicensedInvoice {
  readonly invoiceId: string;
  readonly number: string | null;
  readonly customerId: string | null;
  readonly offerId: string | null;
}

interface Organisation {
  readonly id: string;
  readonly name: string;
}

/** Why a paid invoice switched no licence on, and the organisation when it is known. */
export type NoLicence =
  | { readonly kind: 'refused'; readonly org: Organisation; readonly reason: LicencePaymentRefusal }
  | { readonly kind: 'no_organisation'; readonly org: null }
  | { readonly kind: 'no_offer'; readonly org: Organisation };

const WHY_TEXT: { readonly [R in LicencePaymentRefusal]: string } = {
  reference_taken: "a licence already has this invoice's number or id as its reference",
  customer_mismatch: "the invoice's Stripe customer is not the organisation's",
  offer_unknown: 'the organisation has no offer with this id',
  offer_withdrawn: 'the offer is withdrawn',
  amount_mismatch: "the amount or currency is not the offer's, or the invoice has a credit note",
  method_not_allowed:
    'Stripe did not take the money by card, and the offer allows no bank transfer',
  too_far_ahead: 'the period would end too far ahead: it was paid too early, or twice',
};

/**
 * What staff do about `reference_taken`, the one refusal after which the customer may well have its
 * licence (section 9). The API may not read the reference of a licence, so it cannot say which
 * licence that is.
 */
const REFERENCE_TAKEN_STEPS = [
  '',
  'Do not refund yet. Compare that licence with the offer (licence-list shows both).',
  "If it is for this payment, nothing more is needed for this invoice. Before the next invoice goes out, withdraw the offer and write it again with --from the day after that licence ends, unless you did so when you granted it. One exception, for an offer by the month: if licence-list shows another licence granted by hand (not a trial) whose last day is more than a month after that licence's last day, do not withdraw the offer, because it could not be written again. Leave it open and send its next invoice on the day after that licence ends, not before.",
  'If it is for something else, the customer has paid and has no licence for it: call the customer.',
];

/** The organisation's two lines. A blank name gives the id alone. */
const organisationLines = ({ id, name }: Organisation): string[] => [
  `Organisation: ${oneLine(name) || id}`,
  `Organisation id: ${id}`,
];

/** The subject, which is fixed text, and the lines above the footer. */
function wordsOf(
  { invoiceId, number, customerId, offerId }: UnlicensedInvoice,
  why: NoLicence,
): { readonly subject: string; readonly lines: readonly string[] } {
  const invoice = [`Stripe invoice: ${invoiceId}`, `Invoice number: ${number ?? 'none'}`];
  const offer = `Offer id: ${offerId ?? 'not an offer id'}`;
  switch (why.kind) {
    case 'refused':
      return {
        subject: 'TINNOX CMS payment refused',
        lines: [
          'A paid Stripe invoice was refused. No licence was written:',
          '',
          ...organisationLines(why.org),
          offer,
          ...invoice,
          `Why: ${WHY_TEXT[why.reason]}`,
          ...(why.reason === 'reference_taken' ? REFERENCE_TAKEN_STEPS : []),
        ],
      };
    case 'no_organisation':
      return {
        subject: 'TINNOX CMS paid invoice with no organisation',
        lines: [
          // The design's own words (section 6.3 step 4).
          'A paid Stripe invoice carries an offer id, but its Stripe customer is linked to no organisation. No licence was written.',
          '',
          `Stripe customer: ${customerId ?? 'none'}`,
          ...invoice,
          offer,
        ],
      };
    case 'no_offer':
      return {
        subject: 'TINNOX CMS paid Stripe invoice without an offer id',
        lines: [
          `A paid Stripe invoice of this customer carries no offer id under the key ${STRIPE_OFFER_METADATA_KEY}. No licence was written:`,
          '',
          ...organisationLines(why.org),
          ...invoice,
          '',
          // This rests on Stripe letting staff add metadata to an invoice that is paid, which only a
          // trial in its sandbox can show.
          `If the invoice is for a licence: add the offer's id to the invoice in Stripe (metadata key ${STRIPE_OFFER_METADATA_KEY}; licence-list shows the id), then send its "invoice.paid" message again in Stripe (possible for 15 days). The licence then switches on by itself.`,
          'If it is for something else, do nothing.',
        ],
      };
  }
}

/** The e-mail: one labelled line for each fact, and the organisation's name on one line. */
export function paymentStaffEmail(
  invoice: UnlicensedInvoice,
  why: NoLicence,
): Omit<MailMessage, 'to'> {
  const { subject, lines } = wordsOf(invoice, why);
  return { subject, text: [...lines, '', STAFF_FOOTER, ''].join('\n') };
}

/**
 * Mails each staff address, one after another, once what was decided about the payment is
 * committed. The caller does not wait for it (`void`): Stripe's message must not wait on a mail
 * server. Never throws: a refusal, or a text that could not be made, logs one line for each address
 * with ids and the error code only, never an address, the name or the server's reply.
 */
export async function sendPaymentStaffMail(
  deps: {
    readonly mail: Mailer | null;
    readonly staffEmails: readonly string[];
    readonly log: { error(obj: object, msg: string): void };
  },
  invoice: UnlicensedInvoice,
  why: NoLicence,
): Promise<void> {
  const { mail, staffEmails, log } = deps;
  if (mail === null) return;
  for (const to of staffEmails) {
    try {
      await mail.send({ to, ...paymentStaffEmail(invoice, why) });
    } catch (error) {
      const { invoiceId } = invoice;
      log.error(
        { mail: 'payment', orgId: why.org?.id ?? null, invoiceId, ...mailErrorCode(error) },
        'payment staff e-mail was not sent',
      );
    }
  }
}
