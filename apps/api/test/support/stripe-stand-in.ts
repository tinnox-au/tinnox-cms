/**
 * What the tests use in Stripe's place (docs/licence-stripe-design.md section 6): a server on this
 * machine that answers for invoices as Stripe does, and the signature of a webhook message, made
 * by hand. The client reaches it through the second parameter of `createStripe`:
 *
 *   const stripe = await startStripeStandIn();
 *   stripe.answers.set('in_1', paidInvoice({ id: 'in_1' }));
 *   await createStripe(config, stripe.port)?.readInvoice('in_1');
 *   expect(stripe.requests).toHaveLength(1);
 *   await stripe.close();
 */
import { createHmac } from 'node:crypto';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Stripe } from 'stripe';

/** An answer other than an invoice, for example one of Stripe's errors or a text that is no JSON. */
interface PlainAnswer {
  readonly status: number;
  readonly text: string;
  readonly headers?: Readonly<Record<string, string>>;
}

/**
 * No answer at all: it takes the request and says nothing (`hang`), sends the head and then one
 * byte after another without an end (`drip`), or closes the connection (`cut`).
 */
type NoAnswer = 'hang' | 'drip' | 'cut';

export interface StripeStandIn {
  readonly port: number;
  /** What it does for each invoice id. For one that is not here it answers 404, as Stripe does. */
  readonly answers: Map<string, Partial<Stripe.Invoice> | PlainAnswer | NoAnswer>;
  /** Every request it got, the oldest first; `path` holds the query string. */
  readonly requests: {
    readonly method: string;
    readonly path: string;
    readonly headers: IncomingHttpHeaders;
  }[];
  /** Ends it, with the connections that are still open. */
  close(): Promise<void>;
}

const HEAD = {
  'content-type': 'application/json',
  'request-id': 'req_StandIn1',
  // The library prints the text of this one.
  'stripe-notice': 'planted notice',
};

/** What Stripe answers for an id it does not have (https://docs.stripe.com/error-codes). */
const noSuchInvoice = (id: string): PlainAnswer => ({
  status: 404,
  text: JSON.stringify({
    error: {
      code: 'resource_missing',
      doc_url: 'https://docs.stripe.com/error-codes/resource-missing',
      message: `No such invoice: '${id}'`,
      param: 'invoice',
      type: 'invalid_request_error',
    },
  }),
});

export async function startStripeStandIn(): Promise<StripeStandIn> {
  const answers: StripeStandIn['answers'] = new Map();
  const requests: StripeStandIn['requests'] = [];
  const server = createServer((request, response) => {
    const { method = '', url: path = '', headers } = request;
    requests.push({ method, path, headers });
    const id = /^GET \/v1\/invoices\/([^/?]+)/.exec(`${method} ${path}`)?.[1] ?? '';
    const answer = answers.get(id) ?? noSuchInvoice(id);
    if (answer === 'hang') return;
    if (answer === 'cut') {
      request.socket.destroy();
      return;
    }
    if (answer === 'drip') {
      response.writeHead(200, HEAD);
      // Spaces, which may stand before a JSON text.
      const drip = setInterval(() => response.write(' '), 10);
      response.on('close', () => clearInterval(drip));
      return;
    }
    const plain =
      'text' in answer ? answer : { status: 200, text: JSON.stringify(answer), headers: {} };
    response.writeHead(plain.status, { ...HEAD, ...plain.headers }).end(plain.text);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.address() as AddressInfo).port,
    answers,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

/** The fields of a paid invoice, with `fields` in place of its own. */
export function paidInvoice(fields: Partial<Stripe.Invoice> = {}): Partial<Stripe.Invoice> {
  return {
    id: 'in_1',
    object: 'invoice',
    livemode: false,
    status: 'paid',
    customer: 'cus_1',
    customer_email: 'payer@example.com',
    number: 'A1B2C3-0007',
    metadata: {},
    currency: 'aud',
    total: 120_000,
    pre_payment_credit_notes_amount: 0,
    post_payment_credit_notes_amount: 0,
    payments: paymentList([invoicePayment('payment_intent', 120_000)]),
    ...fields,
  };
}

/** The `payments` of an invoice, as Stripe gives them when the read asks for them. */
export function paymentList(
  data: Stripe.InvoicePayment[],
  hasMore = false,
): Stripe.ApiList<Stripe.InvoicePayment> {
  return { object: 'list', data, has_more: hasMore, url: '/v1/invoice_payments?invoice=in_1' };
}

/** One entry of that list: `amount` in cents, which Stripe gives as null until it is paid. */
export function invoicePayment(
  type: Stripe.InvoicePayment.Payment.Type,
  amount: number,
  status = 'paid',
): Stripe.InvoicePayment {
  const paid = status === 'paid';
  return {
    id: 'inpay_1',
    object: 'invoice_payment',
    amount_paid: paid ? amount : null,
    amount_requested: amount,
    created: 1_798_340_400,
    currency: 'aud',
    invoice: 'in_1',
    is_default: true,
    livemode: false,
    payment: { type },
    status,
    status_transitions: { canceled_at: null, paid_at: paid ? 1_798_340_460 : null },
  };
}

/**
 * The `Stripe-Signature` header of `body`, signed with `secret` at `at` as Stripe's page describes
 * it (https://docs.stripe.com/webhooks/signature). Never made with the library's own helper: the
 * tests hold the library to the page.
 */
export function signedHeader(body: string | Buffer, secret: string, at: Date): string {
  const seconds = Math.floor(at.getTime() / 1000);
  const signature = createHmac('sha256', secret).update(`${seconds}.`).update(body).digest('hex');
  return `t=${seconds},v1=${signature}`;
}
