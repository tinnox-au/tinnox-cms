/**
 * The client of Stripe (docs/licence-stripe-design.md sections 6.2 and 6.3). It can say whether a
 * webhook message is Stripe's and read one invoice back, and nothing else. Stripe's library stays
 * in this file, with its objects and its errors, which hold what a payer told Stripe.
 */
import { STRIPE_OFFER_METADATA_KEY, type LicencePaymentMethod } from '@tinnox/contracts';
import { errorField } from '@tinnox/db';
import Stripe from 'stripe';
import { z } from 'zod';
import type { AppConfig } from '../config.ts';
import { within } from '../within.ts';

/** What a message of Stripe's says. The rest of its body is dropped. */
interface StripeMessage {
  /** For example `invoice.paid`. */
  readonly type: string;
  readonly livemode: boolean;
  /** The id of the object it is about, whose form is not checked here. */
  readonly objectId: string;
}

/** What Stripe says of an invoice when it is asked. */
interface StripeInvoice {
  readonly id: string;
  readonly livemode: boolean;
  /** It stays paid after the money went back: only `amountCents` can show that. */
  readonly paid: boolean;
  /** Cancelled: it can never be paid. */
  readonly voided: boolean;
  readonly customerId: string | null;
  /** The number printed on it. */
  readonly number: string | null;
  /** What its metadata holds for STRIPE_OFFER_METADATA_KEY: a person's text, not judged here. */
  readonly offerId: string | null;
  /** Its total less its credit notes, those before the payment and those after it. */
  readonly amountCents: number;
  readonly currency: string;
  readonly method: LicencePaymentMethod;
}

export interface StripeClient {
  /** What the message says, or null when it is refused, for any reason. Never throws. */
  messageOf(body: Buffer, signature: string | undefined, now: Date): StripeMessage | null;
  /** Rejects with a StripeReadError, at the latest after READ_LIMIT_MS. */
  readInvoice(id: string): Promise<StripeInvoice>;
}

/** What is safe to log of a code or an error type: a short word of letters and underscores. */
const WORD = /^[A-Za-z_]{1,64}$/;

/** `value` when it is a text of this form, and so safe to log, else null. */
function ofForm(value: unknown, form: RegExp): string | null {
  return typeof value === 'string' && form.test(value) ? value : null;
}

/**
 * Stripe did not give the invoice. The three fields are safe to log, and there is no `cause`: the
 * library's own error holds the answer's body and headers, and can quote the end of the key.
 */
export class StripeReadError extends Error {
  /** Ours (`ETIMEDOUT`, `unexpected_answer`), Stripe's, its library's, or `unknown`. */
  readonly code: string;
  /**
   * The status of Stripe's answer, null when none came or one that is not JSON. Not `statusCode`,
   * which the API gives its caller (errors.ts).
   */
  readonly status: number | null;
  /** Stripe's id of the request, by which its Dashboard and its support find it. */
  readonly requestId: string | null;

  /** `from` is an error, ours or the library's, or what it keeps of an answer (`lastResponse`). */
  constructor(from: unknown) {
    super('Stripe did not give the invoice');
    this.name = 'StripeReadError';
    this.code =
      ofForm(errorField(from, 'code'), WORD) ?? ofForm(errorField(from, 'type'), WORD) ?? 'unknown';
    const status = errorField(from, 'statusCode');
    this.status = typeof status === 'number' ? status : null;
    this.requestId = ofForm(errorField(from, 'requestId'), /^req_[A-Za-z0-9]+$/);
  }
}

/** The furthest a message's time may be from ours: the default of Stripe's libraries. */
const SIGNATURE_TOLERANCE_S = 300;

/** The longest one read takes (section 6.3 step 2). */
const READ_LIMIT_MS = 5_000;

const EventSchema = z.object({
  type: z.string(),
  livemode: z.boolean(),
  data: z.object({ object: z.object({ id: z.string() }) }),
});

/**
 * The fields used of an invoice. An answer that lacks one is refused. Only the offer id and
 * `payments` may be missing: without `payments` it counts as a bank transfer.
 */
const InvoiceSchema = z.object({
  id: z.string(),
  livemode: z.boolean(),
  status: z.string().nullable(),
  customer: z.string().nullable(),
  number: z.string().nullable(),
  metadata: z.object({ [STRIPE_OFFER_METADATA_KEY]: z.string().optional() }).nullable(),
  // The one text of an answer that an audit row holds as it came (licence-payment.ts of
  // @tinnox/contracts), so its form is checked.
  currency: z.string().regex(/^[a-z]{3}$/),
  total: z.number().int(),
  // Below zero, a credit note would make the invoice count for more than it was for.
  pre_payment_credit_notes_amount: z.number().int().nonnegative(),
  post_payment_credit_notes_amount: z.number().int().nonnegative(),
  // Stripe leaves the list out unless the read asks for it.
  payments: z
    .object({
      has_more: z.boolean(),
      data: z.array(
        z.object({
          status: z.string(),
          // Null until the entry is paid.
          amount_paid: z.number().int().nonnegative().nullable(),
          payment: z.object({ type: z.string() }),
        }),
      ),
    })
    .optional(),
});

/**
 * How the invoice was paid (section 6.3 step 3). We know no field that says "marked as paid by
 * hand" (`amount_paid_off_stripe` may: trial T4), so it counts as paid by card only when Stripe
 * itself took all that was due (the total less the credit notes before the payment), in a list of
 * payments that came whole. All else counts as a bank transfer, that is, as staff's word.
 */
function methodOf(invoice: z.infer<typeof InvoiceSchema>): LicencePaymentMethod {
  const { payments } = invoice;
  const due = invoice.total - invoice.pre_payment_credit_notes_amount;
  if (payments === undefined || payments.has_more || due <= 0) return 'bank_transfer';
  let taken = 0;
  for (const { status, payment, amount_paid } of payments.data) {
    const byStripe = payment.type === 'payment_intent' || payment.type === 'charge';
    if (status === 'paid' && byStripe) taken += amount_paid ?? 0;
  }
  return taken === due ? 'card' : 'bank_transfer';
}

/**
 * The library's own HTTP client, which changes two things of an answer before the library reads
 * it. The header Stripe-Notice goes, because the library prints its text. JSON that is no object
 * (`5`) is wrapped in one, which InvoiceSchema refuses: the library would throw where nobody
 * listens.
 */
function httpClient(): ReturnType<typeof Stripe.createNodeHttpClient> {
  const client = Stripe.createNodeHttpClient();
  const send = client.makeRequest.bind(client);
  client.makeRequest = async (...request) => {
    const answer = await send(...request);
    delete answer.getHeaders()['stripe-notice'];
    const read = answer.toJSON.bind(answer);
    answer.toJSON = async () => Object(await read()) as unknown;
    return answer;
  };
  return client;
}

/**
 * The client of the configured Stripe account, or null when the settings are unset. `standInPort`
 * is for tests only: the port of a server on this machine that answers in Stripe's place, over
 * plain HTTP. It is a port and not a host, so no caller can send the key to another machine.
 */
export function createStripe(
  config: AppConfig['stripe'],
  standInPort?: number,
): StripeClient | null {
  if (config === null) return null;
  const library = new Stripe(config.secretKey, {
    // The version whose fields InvoiceSchema reads. Its type is the one version the installed
    // library was made for, so an update that changes the version does not compile until this is
    // read again.
    apiVersion: '2026-12-16.endive',
    // Stripe sends its message again when a read fails. Whatever this says, the library tries once
    // more after a connection that closed without an answer.
    maxNetworkRetries: 0,
    timeout: READ_LIMIT_MS,
    // It would tell Stripe this machine's system and processor.
    telemetry: false,
    httpClient: httpClient(),
    ...(standInPort === undefined
      ? {}
      : { host: '127.0.0.1', port: standInPort, protocol: 'http' }),
  });
  return {
    messageOf(body, signature, now) {
      if (signature === undefined) return null;
      const entries = signature.split(',');
      // Of several times the library takes the last, and it reads `t=12abc` as 12. With exactly one
      // time, of digits only, it reads what we read here.
      const [time, ...others] = entries.filter((entry) => /^t(=|$)/.test(entry));
      const seconds = /^t=(\d+)$/.exec(time ?? '')?.[1];
      if (seconds === undefined || others.length > 0) return null;
      // The library refuses a time that is too old, but not one that lies ahead.
      if (Number(seconds) - now.getTime() / 1000 > SIGNATURE_TOLERANCE_S) return null;
      // The library gets no other entry: some make it work longer when they name the right end of a
      // secret, and at an empty `v1` it stops before a right one.
      const signatures = entries.filter((entry) => /^v1=[0-9a-f]{64}$/.test(entry));
      const header = [time, ...signatures].join(',');
      for (const secret of config.webhookSecrets) {
        try {
          const { type, livemode, data } = EventSchema.parse(
            Stripe.webhooks.constructEvent(
              body,
              header,
              secret,
              SIGNATURE_TOLERANCE_S,
              undefined, // The library's own cryptography.
              now.getTime(),
            ),
          );
          return { type, livemode, objectId: data.object.id };
        } catch {
          // Refused with this secret. The error goes nowhere: the library's holds the header and
          // the whole body, and can quote the end of the secret.
        }
      }
      return null;
    },

    async readInvoice(id) {
      let answer: Stripe.Response<Stripe.Invoice>;
      try {
        // The library has no abort. After the limit its request may still be sent once more, and
        // what comes is kept in memory until the answer ends, Stripe closes the connection, or
        // READ_LIMIT_MS passes without a byte. One that never opened goes when the system gives up.
        answer = await within(
          READ_LIMIT_MS,
          'the read of an invoice',
          library.invoices.retrieve(id, { expand: ['payments'] }),
        );
      } catch (error) {
        throw new StripeReadError(error);
      }
      const read = InvoiceSchema.safeParse(answer);
      // An answer of any status is a good one to the library when its body names no `error`.
      if (answer.lastResponse.statusCode !== 200 || !read.success || read.data.id !== id) {
        throw new StripeReadError({ ...answer.lastResponse, code: 'unexpected_answer' });
      }
      const invoice = read.data;
      return {
        id,
        livemode: invoice.livemode,
        paid: invoice.status === 'paid',
        voided: invoice.status === 'void',
        customerId: invoice.customer,
        number: invoice.number,
        offerId: invoice.metadata?.[STRIPE_OFFER_METADATA_KEY] ?? null,
        amountCents:
          invoice.total -
          invoice.pre_payment_credit_notes_amount -
          invoice.post_payment_credit_notes_amount,
        currency: invoice.currency,
        method: methodOf(invoice),
      };
    },
  };
}
