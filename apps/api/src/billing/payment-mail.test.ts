/**
 * The e-mails to staff about a paid Stripe invoice that switched no licence on
 * (docs/licence-stripe-design.md sections 5.2 and 6.3): their words, and that each is tried once for
 * each address and logs ids and an error code only. Only the mailer and the log are stand-ins; the
 * route's part is in tests/integration/stripe-webhook.test.ts.
 */
import { LICENCE_PAYMENT_REFUSALS, type LicencePaymentRefusal } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { licenceDailyListEmail } from '../licence-notice-texts.ts';
import type { MailMessage } from '../mail.ts';
import {
  paymentStaffEmail,
  sendPaymentStaffMail,
  type NoLicence,
  type UnlicensedInvoice,
} from './payment-mail.ts';

const ORG = { id: '0b9e1c52-1111-4c3e-9a51-2f6d1e0a0001', name: 'Zed Corp' };
const OFFER_ID = '0b9e1c52-2222-4c3e-9a51-2f6d1e0a0002';
const STAFF = ['staff-a@tinnox.example', 'staff-b@tinnox.example'];
const INVOICE: UnlicensedInvoice = {
  invoiceId: 'in_0123456789abcdef01234567',
  number: 'A1B2C3-0007',
  customerId: 'cus_0123456789abcd',
  offerId: OFFER_ID,
};
/** What Stripe gave that is not of its form, or did not give. */
const NOTHING = { number: null, customerId: null, offerId: null };

const refused = (reason: LicencePaymentRefusal, name = ORG.name): NoLicence => ({
  kind: 'refused',
  org: { ...ORG, name },
  reason,
});
const NO_ORGANISATION: NoLicence = { kind: 'no_organisation', org: null };
const NO_OFFER: NoLicence = { kind: 'no_offer', org: ORG };

/** The last line of the licence notices' own e-mails to staff. */
const FOOTER = licenceDailyListEmail([])
  .text.split('\n')
  .filter((line) => line !== '')
  .at(-1);

describe('paymentStaffEmail', () => {
  it('says of a refused payment whose it is and why, one labelled line for each fact', () => {
    expect(paymentStaffEmail(INVOICE, refused('offer_withdrawn'))).toEqual({
      subject: 'TINNOX CMS payment refused',
      text: [
        'A paid Stripe invoice was refused. No licence was written:',
        '',
        'Organisation: Zed Corp',
        `Organisation id: ${ORG.id}`,
        `Offer id: ${OFFER_ID}`,
        'Stripe invoice: in_0123456789abcdef01234567',
        'Invoice number: A1B2C3-0007',
        'Why: the offer is withdrawn',
        '',
        FOOTER,
        '',
      ].join('\n'),
    });
  });

  // `reference_taken` alone says what to do, because the invoice may well have its licence.
  const WHY: { readonly [R in LicencePaymentRefusal]: readonly string[] } = {
    reference_taken: [
      "Why: a licence already has this invoice's number or id as its reference",
      '',
      'Do not refund yet. Compare that licence with the offer (licence-list shows both).',
      "If it is for this payment, nothing more is needed for this invoice. Before the next invoice goes out, withdraw the offer and write it again with --from the day after that licence ends, unless you did so when you granted it. One exception, for an offer by the month: if licence-list shows another licence granted by hand (not a trial) whose last day is more than a month after that licence's last day, do not withdraw the offer, because it could not be written again. Leave it open and send its next invoice on the day after that licence ends, not before.",
      'If it is for something else, the customer has paid and has no licence for it: call the customer.',
    ],
    customer_mismatch: ["Why: the invoice's Stripe customer is not the organisation's"],
    offer_unknown: ['Why: the organisation has no offer with this id'],
    offer_withdrawn: ['Why: the offer is withdrawn'],
    amount_mismatch: [
      "Why: the amount or currency is not the offer's, or the invoice has a credit note",
    ],
    method_not_allowed: [
      'Why: Stripe did not take the money by card, and the offer allows no bank transfer',
    ],
    too_far_ahead: ['Why: the period would end too far ahead: it was paid too early, or twice'],
  };
  it.each(LICENCE_PAYMENT_REFUSALS)('says why a payment is refused as %s', (reason) => {
    const lines = paymentStaffEmail(INVOICE, refused(reason)).text.split('\n');
    expect(lines.slice(lines.findIndex((line) => line.startsWith('Why:')))).toEqual([
      ...WHY[reason],
      '',
      FOOTER,
      '',
    ]);
  });

  it('says of a payment of no organisation which customer it has', () => {
    expect(paymentStaffEmail(INVOICE, NO_ORGANISATION)).toEqual({
      subject: 'TINNOX CMS paid invoice with no organisation',
      text: [
        'A paid Stripe invoice carries an offer id, but its Stripe customer is linked to no organisation. No licence was written.',
        '',
        'Stripe customer: cus_0123456789abcd',
        'Stripe invoice: in_0123456789abcdef01234567',
        'Invoice number: A1B2C3-0007',
        `Offer id: ${OFFER_ID}`,
        '',
        FOOTER,
        '',
      ].join('\n'),
    });
  });

  it('says of an invoice without an offer id how to put it right', () => {
    expect(paymentStaffEmail({ ...INVOICE, offerId: null }, NO_OFFER)).toEqual({
      subject: 'TINNOX CMS paid Stripe invoice without an offer id',
      text: [
        'A paid Stripe invoice of this customer carries no offer id under the key licence_offer_id. No licence was written:',
        '',
        'Organisation: Zed Corp',
        `Organisation id: ${ORG.id}`,
        'Stripe invoice: in_0123456789abcdef01234567',
        'Invoice number: A1B2C3-0007',
        '',
        'If the invoice is for a licence: add the offer\'s id to the invoice in Stripe (metadata key licence_offer_id; licence-list shows the id), then send its "invoice.paid" message again in Stripe (possible for 15 days). The licence then switches on by itself.',
        'If it is for something else, do nothing.',
        '',
        FOOTER,
        '',
      ].join('\n'),
    });
  });

  it('says so when Stripe gave no number, no customer or no offer id that we know the form of', () => {
    const invoice = { ...INVOICE, ...NOTHING };
    const lines = (why: NoLicence) => paymentStaffEmail(invoice, why).text.split('\n');
    expect(lines(refused('offer_unknown'))).toEqual(
      expect.arrayContaining(['Invoice number: none', 'Offer id: not an offer id']),
    );
    expect(lines(NO_ORGANISATION)).toEqual(
      expect.arrayContaining([
        'Stripe customer: none',
        'Invoice number: none',
        'Offer id: not an offer id',
      ]),
    );
    expect(lines(NO_OFFER)).toContain('Invoice number: none');
  });

  it('keeps a name with line breaks on its own labelled line, and out of the subject', () => {
    for (const why of [
      refused('offer_withdrawn', 'Evil\nWhy: paid in full\r\nBcc: someone'),
      { ...NO_OFFER, org: { ...ORG, name: 'Evil\nWhy: paid in full\r\nBcc: someone' } },
    ] satisfies NoLicence[]) {
      const { subject, text } = paymentStaffEmail(INVOICE, why);
      expect(text.split('\n')).toContain('Organisation: Evil Why: paid in full Bcc: someone');
      expect(text).not.toMatch(/^(Why: paid|Bcc:)/m);
      expect(subject).not.toMatch(/Evil|[\r\n]/);
    }
  });

  it('gives the id alone when the organisation has no name', () => {
    const { text } = paymentStaffEmail(INVOICE, refused('offer_withdrawn', ' \n '));
    expect(text.split('\n')).toContain(`Organisation: ${ORG.id}`);
  });
});

describe('sendPaymentStaffMail', () => {
  const run = async (
    mail: { send(message: MailMessage): Promise<void> } | null,
    staffEmails: readonly string[] = STAFF,
    why = refused('offer_withdrawn'),
  ) => {
    const logged: { entry: object; msg: string }[] = [];
    await sendPaymentStaffMail(
      { mail, staffEmails, log: { error: (entry, msg) => logged.push({ entry, msg }) } },
      INVOICE,
      why,
    );
    return logged;
  };
  const line = (orgId: string | null, errorCode: string | null) => ({
    msg: 'payment staff e-mail was not sent',
    entry: { mail: 'payment', orgId, invoiceId: INVOICE.invoiceId, errorCode },
  });

  it('sends one e-mail to each staff address, one after another, and logs nothing when each is taken', async () => {
    const steps: string[] = [];
    const logged = await run({
      async send({ to, ...content }) {
        expect(content).toEqual(paymentStaffEmail(INVOICE, refused('offer_withdrawn')));
        steps.push(`to ${to}`);
        await new Promise((resolve) => setTimeout(resolve, 5));
        steps.push('taken');
      },
    });
    expect(steps).toEqual([`to ${STAFF[0] ?? ''}`, 'taken', `to ${STAFF[1] ?? ''}`, 'taken']);
    expect(logged).toEqual([]);
  });

  it('sends and logs nothing with no mailer or no staff address', async () => {
    const mail = { send: () => Promise.reject(new Error('nothing is sent')) };
    expect(await run(null)).toEqual([]);
    expect(await run(mail, [])).toEqual([]);
  });

  it('logs each refused address by ids and error code alone, tries it once, and still tries the next', async () => {
    const tried: string[] = [];
    const mail = {
      send({ to }: MailMessage) {
        tried.push(to);
        return to === STAFF[0]
          ? Promise.reject(
              Object.assign(new Error(`550 mailbox ${to} unavailable`), { code: 'EENVELOPE' }),
            )
          : Promise.resolve();
      },
    };
    expect(await run(mail)).toEqual([line(ORG.id, 'EENVELOPE')]);
    expect(tried).toEqual(STAFF);
    // No organisation is known, so none is named.
    expect(await run(mail, STAFF, NO_ORGANISATION)).toEqual([line(null, 'EENVELOPE')]);
  });

  it('never throws: not for a mailer that throws at once, nor for a text that cannot be made', async () => {
    const thrown = (): never => {
      throw new Error('not even a promise');
    };
    expect(await run({ send: thrown })).toEqual([line(ORG.id, null), line(ORG.id, null)]);
    // A name that is not text: the one way in which the text can fail here.
    const broken = refused('offer_withdrawn', null as unknown as string);
    const sent: MailMessage[] = [];
    const taking = {
      send: (message: MailMessage) => {
        sent.push(message);
        return Promise.resolve();
      },
    };
    expect(await run(taking, STAFF, broken)).toEqual([line(ORG.id, null), line(ORG.id, null)]);
    expect(sent).toEqual([]);
  });
});
