/**
 * The rules of an offer (docs/licence-stripe-design.md sections 4.1, 4.2 and 9): what an
 * organisation needs before one is written, when its licence starts beside what the organisation
 * has, the statements that write it, withdraw it and link the Stripe customer, and what staff read
 * of it. Every function that takes an OrgTx runs inside the organisation, in the transaction of a
 * command of ./provision.ts that has taken the organisation's turn (takeLicenceTurn), and none
 * writes an audit row: the command returns that. No message holds a purchase order number, but for
 * the lines the invoice in Stripe is made from.
 */
import {
  LICENCE_CONFIRM_LINKS_MAX,
  LICENCE_OFFER_CURRENCY,
  STRIPE_OFFER_METADATA_KEY,
  StripeCustomerIdSchema,
  type LicenceInterval,
} from '@tinnox/contracts';
import { violatedConstraint, type ConstraintName, type OrgTx } from '@tinnox/db';
import {
  counts,
  lastSydneyDayOf,
  monthsAfter,
  paidPeriodOf,
  startOfSydneyDay,
  sydneyDateOf,
  type LicencePeriod,
} from '@tinnox/domain';
import { RefusedError, dollars, type LicenceOfferArgs } from './provision-args.ts';
import { iso, licencePeriod, type RunningTrial } from './licence-terms.ts';
import {
  connectedScreens,
  describeOffer,
  first,
  grantOf,
  limitWarnings,
  linkedCustomer,
  overlapLines,
  plural,
  printable,
  type LicenceRow,
  type OfferRow,
} from './licence-records.ts';

/** 23505 from billing_account's UNIQUE (stripe_customer_id): one organisation per Stripe customer. */
const CUSTOMER_TAKEN: ConstraintName = 'billing_account_customer_key';

const isOpen = (offer: OfferRow): boolean => offer.withdrawn_at === null;

/** The licences that payments of an offer wrote, without the void ones. */
export const paidLicences = (
  licences: readonly LicenceRow[],
  offerId: string,
): readonly LicenceRow[] =>
  licences.filter((row) => row.offer_id === offerId && row.ends_at > row.starts_at);

/** How many months ahead the first day of an offer may lie (design section 9). */
const FIRST_DAY_MONTHS_MAX = 6;

/** Never says which organisation: a mistyped id must not show another customer's. */
const customerOfAnother = (customer: string): RefusedError =>
  new RefusedError(
    `${customer} is linked to another organisation. Nothing was written. Look at the customer in Stripe: its metadata holds the organisation id. If the name and the id there are this organisation's, the other organisation's link is the wrong one. Ask the database administrator which organisation it is. Correct its link with licence-customer, to its own customer in Stripe; make one if it has none. Then look in Stripe at the invoices this customer has paid: one may have switched on a licence of that organisation. Then run this again.`,
  );

/** licence-offer named another customer than the one that is linked. */
export const customerDiffers = (linked: string, given: string): RefusedError =>
  new RefusedError(
    `the organisation's Stripe customer is ${linked}, not ${given}; nothing was written. Leave out --stripe-customer to keep ${linked}. If that link is wrong, correct it with licence-customer first`,
  );

export const unknownOffer = (id: string): RefusedError =>
  new RefusedError(
    `the organisation has no offer ${id}; nothing was written (licence-list --org lists its offers)`,
  );

/**
 * The Stripe customer of the organisation, for its next offer (design section 4.2): the one that
 * is linked, or `given`, which its first offer links. Only licence-customer changes a link.
 */
export async function customerForOffer(
  tx: OrgTx,
  given: string | null,
): Promise<{ readonly customer: string; readonly linkedNow: boolean }> {
  const linked = await linkedCustomer(tx);
  if (linked !== null) {
    if (given !== null && given !== linked) {
      throw customerDiffers(linked, given);
    }
    return { customer: linked, linkedNow: false };
  }
  if (given === null) {
    throw new RefusedError(
      'the organisation has no Stripe customer yet, and its first offer records one; nothing was written. Make the customer in Stripe, with the organisation id in its metadata, and give its id with --stripe-customer',
    );
  }
  const written = await tx.query(
    `INSERT INTO billing_account (org_id, stripe_customer_id) VALUES (app_org_id(), $1)
     ON CONFLICT DO NOTHING`,
    [given],
  );
  // This organisation had no row a moment ago, and only a run in its turn writes one.
  if (written.rowCount !== 1) throw customerOfAnother(given);
  return { customer: given, linkedNow: true };
}

/** Puts `customer` in the place of the organisation's linked one: licence-customer's one write. */
export async function correctCustomer(tx: OrgTx, customer: string): Promise<void> {
  try {
    await tx.query(
      'UPDATE billing_account SET stripe_customer_id = $1 WHERE org_id = app_org_id()',
      [customer],
    );
  } catch (error) {
    // An UPDATE has no ON CONFLICT, so the taken customer is read from the constraint's name.
    if (violatedConstraint(error) === CUSTOMER_TAKEN) throw customerOfAnother(customer);
    throw error;
  }
}

/**
 * The customer that an earlier run of licence-customer with this request reference put `customer`
 * in the place of, or null when none did: from the organisation's own audit records, for a repeat
 * whose first answer was lost. The API may write such a record too, and staff void the invoices of
 * the customer it names: so null as well when the records name two, or something else than an id.
 */
export async function correctedFrom(
  tx: OrgTx,
  customer: string,
  requestRef: string,
): Promise<string | null> {
  const { rows } = await tx.query<{ previous: string | null }>(
    `SELECT DISTINCT detail->>'previousStripeCustomerId' AS previous FROM audit_event
     WHERE org_id = app_org_id() AND action = 'org.licence_customer' AND result = 'success'
       AND detail->>'stripeCustomerId' = $1 AND detail->>'requestRef' = $2`,
    [customer, requestRef],
  );
  const previous = StripeCustomerIdSchema.safeParse(rows[0]?.previous);
  return rows.length === 1 && previous.success ? previous.data : null;
}

/**
 * An offer is written only for an organisation with a licence contact who has confirmed the
 * address (shared decision 6): it is the billing e-mail of the Stripe customer, and the notice
 * before a licence ends goes there. Counts only: no address is read.
 */
export async function refuseUnconfirmedContact(tx: OrgTx): Promise<void> {
  const { recorded, confirmed, links } = first(
    (
      await tx.query<{ recorded: number; confirmed: number; links: number }>(
        `SELECT count(*)::int AS recorded, count(confirmed_at)::int AS confirmed,
                coalesce(sum(confirm_links), 0)::int AS links
         FROM licence_contact WHERE org_id = app_org_id()`,
      )
    ).rows,
  );
  if (confirmed > 0) return;
  if (recorded === 0) {
    throw new RefusedError(
      'the organisation has no licence contact, and an offer is written only when one has confirmed the address; nothing was written. Record one with licence-contact, and run this again when the customer has opened the link in the e-mail and pressed "Confirm this address"',
    );
  }
  throw new RefusedError(
    `the organisation has ${plural(recorded, 'licence contact')} and none has confirmed the address (${plural(links, 'confirmation link')} sent; a contact gets ${String(LICENCE_CONFIRM_LINKS_MAX)} at most); nothing was written. Ask the customer to open the newest link and press "Confirm this address", then run this again. A contact whose links have all run out gets no more: record another address with licence-contact`,
  );
}

/** What the organisation has when an offer is written: read in its turn, at the instant `now`. */
interface Beside {
  readonly offers: readonly OfferRow[];
  readonly licences: readonly LicenceRow[];
  readonly running: RunningTrial | undefined;
  readonly now: number;
}

/** Where an offer's licence starts: the offer it follows, and the first instant it may start. */
interface OfferPlace {
  readonly follows: OfferRow | null;
  readonly notBefore: number | null;
}

/** An offer as its next licence is worked out: one on file, or, with no `id`, one being written. */
interface OfferTerms extends OfferPlace {
  readonly id: string | null;
  readonly interval: LicenceInterval;
}

/**
 * The next licence of an offer if it is paid at `now`, by the rule that decides when it is paid
 * (paidPeriodOf), but for the limit on paying ahead: the licences of the offer itself are given
 * with those of the offer it follows, since that limit alone tells the two apart.
 */
function nextLicence(
  { id, interval, follows, notBefore }: OfferTerms,
  licences: readonly LicenceRow[],
  now: number,
): LicencePeriod {
  const periods = (of: (row: LicenceRow) => boolean): LicencePeriod[] =>
    licences.filter(of).map(grantOf);
  const period = paidPeriodOf(
    {
      interval,
      notBefore,
      own: [],
      followed: periods(
        (row) => row.offer_id !== null && (row.offer_id === id || row.offer_id === follows?.id),
      ),
      trials: periods((row) => row.reason === 'trial'),
    },
    now,
  );
  if ('refused' in period)
    throw new Error('an offer with no licence of its own is never too far ahead');
  return period;
}

/** An offer on file, as its next licence is worked out. */
export const termsOf = (offer: OfferRow, offers: readonly OfferRow[]): OfferTerms => ({
  id: offer.id,
  interval: offer.interval,
  follows: offers.find((other) => other.id === offer.follows_offer_id) ?? null,
  notBefore: offer.not_before?.getTime() ?? null,
});

/**
 * Where the licence of a new offer starts beside what the organisation has (design section 9), or
 * the refusal: with another open offer or a licence that has not ended, a trial apart, staff say
 * how the two go together, so no customer pays twice for the same days unseen.
 */
export function placeOfOffer(
  { interval, start }: Pick<LicenceOfferArgs, 'interval' | 'start'>,
  beside: Beside,
): OfferPlace {
  const { running, now } = beside;
  switch (start?.how) {
    case undefined:
      refuseSilentOverlap(beside);
      return { follows: null, notBefore: null };
    case 'follows':
      return { follows: followedOffer(start.offerId, interval, beside), notBefore: null };
    case 'adds-screens':
      if (running !== undefined) {
        throw new RefusedError(
          `trial ${running.licenceNumber} counts until ${lastSydneyDayOf(running.endsAt)} (Sydney), and an offer with no first day waits for its end, so the screens would not come on the day they are paid; nothing was written. Give --from ${sydneyDateOf(now)} instead of --adds-screens`,
        );
      }
      return { follows: null, notBefore: null };
    case 'from': {
      // The first day alone, judged as licence-grant judges it, and refused in its words.
      const notBefore = licencePeriod({ from: start.from, until: start.from }, now).startsAt;
      refuseFarFirstDay(notBefore, beside);
      return { follows: null, notBefore };
    }
  }
}

/**
 * A first day that a slip put a year away: the customer would pay now, nothing would switch on and
 * nobody would be told (design section 9). The day after a licence ends is never one, however far.
 */
function refuseFarFirstDay(notBefore: number, { licences, now }: Beside): void {
  const months = monthsAfter(startOfSydneyDay(sydneyDateOf(now)), FIRST_DAY_MONTHS_MAX);
  const latest = Math.max(
    months,
    ...licences.filter((row) => row.ends_at > row.starts_at).map((row) => row.ends_at.getTime()),
  );
  if (notBefore <= latest) return;
  throw new RefusedError(
    `--from ${sydneyDateOf(notBefore)} is too far ahead; nothing was written. The last day it may be now is ${sydneyDateOf(latest)}, ${latest === months ? `${String(FIRST_DAY_MONTHS_MAX)} months from today` : 'the day after the last licence of the organisation ends'}: a payment would be taken now and switch nothing on before the first day. Check the year. If the day is right, write the offer when it is nearer`,
  );
}

/**
 * A licence paid by the month never runs beside one that another offer is paid for, by the month or
 * by the year, whichever was written first and however the start is given (design section 9). The
 * customer's cover would run to the end of the other, so before the end of each month nothing would
 * tell the customer, or staff, that a licence ends: only an e-mail that screens will be parked.
 */
export function refuseMonthBesideOthers(
  interval: LicenceInterval,
  place: OfferPlace,
  { offers, licences, now }: Beside,
): void {
  const { startsAt } = nextLicence({ ...place, id: null, interval }, licences, now);
  const paidUntil = (offer: OfferRow): number =>
    Math.max(...paidLicences(licences, offer.id).map((row) => row.ends_at.getTime()));
  const beside = offers.filter(
    (offer) =>
      (interval === 'month' || offer.interval === 'month') &&
      (isOpen(offer) || paidUntil(offer) > startsAt),
  );
  const other = beside.find((offer) => offer.id !== place.follows?.id);
  if (other === undefined) return;
  const [last] = beside
    .filter((offer) => paidUntil(offer) > now)
    .sort((a, b) => paidUntil(b) - paidUntil(a));
  const open = beside.filter((offer) => isOpen(offer) && offer !== last).map(({ id }) => id);
  const instead =
    last === undefined
      ? `If this offer takes the place of ${open.join(' and ')}, withdraw that first with licence-offer-withdraw. Otherwise write one offer for all the screens`
      : beside.some(isOpen)
        ? `${open.length === 0 ? '' : `Withdraw ${open.join(' and ')} first with licence-offer-withdraw: licences already paid stay as they are. `}Write one offer for all the screens, with --follows ${last.id}: it starts when the time paid for ends. Screens needed before that day go on by hand, with licence-grant`
        : `Give --from ${sydneyDateOf(paidUntil(last))}, the day after its last paid day`;
  throw new RefusedError(
    `${isOpen(other) ? 'open ' : ''}offer ${other.id} (${describeOffer(other)}) is paid by the ${other.interval}, and ${other.interval === interval ? 'so is this offer' : `this offer by the ${interval}`}; nothing was written. The two never run side by side: the customer would get no warning before a month ends, only an e-mail every month that screens will be parked. ${instead}`,
  );
}

/** The licences by hand, a trial apart, that run past the end of an offer's first month. */
const pastFirstMonth = (
  licences: readonly LicenceRow[],
  month: LicencePeriod,
): readonly LicenceRow[] =>
  licences.filter(
    (row) =>
      row.reason !== 'trial' &&
      row.reason !== 'payment' &&
      row.ends_at > row.starts_at &&
      row.ends_at.getTime() > month.endsAt,
  );

/** Of some licences the one that ends last. */
const endsLast = (licences: readonly LicenceRow[]): LicenceRow | undefined =>
  [...licences].sort((a, b) => b.ends_at.getTime() - a.ends_at.getTime())[0];

/**
 * The licence by hand that keeps an offer by the month from starting as `offer` says, with the one
 * that ends last: one that runs when the first month ends, and past it. Never in the way of an
 * offer that follows one by the month with paid days left: staff could change no price.
 */
function grantInTheWay(
  offer: OfferTerms,
  licences: readonly LicenceRow[],
  now: number,
): {
  readonly inTheWay: LicenceRow;
  readonly last: LicenceRow;
  readonly month: LicencePeriod;
} | null {
  const { interval, follows } = offer;
  if (interval !== 'month') return null;
  const goesOn =
    follows?.interval === 'month' &&
    paidLicences(licences, follows.id).some((row) => row.ends_at.getTime() > now);
  if (goesOn) return null;
  const month = nextLicence(offer, licences, now);
  const past = pastFirstMonth(licences, month);
  const inTheWay = past.find((row) => row.starts_at.getTime() < month.endsAt);
  const last = endsLast(past);
  return inTheWay === undefined || last === undefined ? null : { inTheWay, last, month };
}

/**
 * An offer by the month does not start beside a licence granted by hand that runs past its first
 * month (design section 9), for the reason of refuseMonthBesideOthers.
 */
export function refuseMonthBesideGrant(
  interval: LicenceInterval,
  place: OfferPlace,
  { licences, now }: Beside,
): void {
  const found = grantInTheWay({ ...place, id: null, interval }, licences, now);
  if (found === null) return;
  const { inTheWay, last, month } = found;
  const { follows } = place;
  const lastDay = lastSydneyDayOf(last.ends_at.getTime());
  // Open, it would refuse the offer that --from writes.
  const give =
    follows !== null && isOpen(follows)
      ? `Withdraw offer ${follows.id} first with licence-offer-withdraw: licences already paid stay as they are. Then give`
      : 'Give';
  throw new RefusedError(
    `licence ${inTheWay.licence_number} (${inTheWay.plan}, ${plural(inTheWay.screens, 'screen')}, last day ${lastSydneyDayOf(inTheWay.ends_at.getTime())} in Sydney) was granted by hand and runs past the end of this offer's first month, ${lastSydneyDayOf(month.endsAt)}; nothing was written. The customer would get no warning before a month ends, only an e-mail every month that screens will be parked. ${give} --from ${sydneyDateOf(last.ends_at.getTime())}, the day after licence ${last.licence_number} ends. Or sell the screens by the year, or grant them by hand until ${lastDay}, not month by month. To start sooner, first move the last day of the licence with licence-end --until, never --now, and then give --from the day after; not if the customer has paid for that licence`,
  );
}

/** What comes of a licence that runs past the end of a month somebody pays for. */
const PARKED_EVERY_MONTH =
  'the customer gets an e-mail before the end of every month that screens will be parked, if they are in use, also when it has paid on time. It gets no e-mail that a licence ends, and staff get no reminder to send the next invoice: keep those dates yourself.';

function refuseSilentOverlap({ offers, licences, now }: Beside): void {
  const beside = [
    ...licences
      .filter((row) => row.reason !== 'trial')
      .map((row) => ({ row, ...grantOf(row) }))
      .filter(({ startsAt, endsAt }) => endsAt > Math.max(now, startsAt))
      .map(
        ({ row, endsAt }) =>
          `licence ${row.licence_number} (${row.plan}, ${plural(row.screens, 'screen')}, last day ${lastSydneyDayOf(endsAt)} in Sydney)`,
      ),
    ...offers.filter(isOpen).map((offer) => `open offer ${offer.id} (${describeOffer(offer)})`),
  ];
  if (beside.length === 0) return;
  throw new RefusedError(
    `the organisation already has ${beside.join('; ')}. Say how this offer goes beside that; nothing was written. Give one of: --follows <offer id>, for a new price or new terms (its licence starts where that offer's licences end, and that offer is withdrawn); --adds-screens, for more screens beside the others from the day they are paid (by the year only); or --from <date>, for a first day (its licence starts then, or on the day it is paid when that is later)`,
  );
}

/** The offer that a new one replaces: its licences give the end that the new one starts at. */
function followedOffer(id: string, interval: LicenceInterval, beside: Beside): OfferRow {
  const { offers, licences } = beside;
  const followed = offers.find((offer) => offer.id === id);
  if (followed === undefined) throw unknownOffer(id);
  if (paidLicences(licences, id).length === 0) {
    throw new RefusedError(
      `offer ${id} has no licence, or only void ones, so there is no end for this offer to start at; nothing was written. ${isOpen(followed) ? 'Withdraw it with licence-offer-withdraw, then write' : 'Write'} this offer as that one was written: ${writtenAs(followed, interval, beside)}`,
    );
  }
  const followers = offers.filter((offer) => offer.follows_offer_id === id);
  // Withdrawn or not: the customer has paid for the days after `id` already.
  const paid = followers.find((offer) => paidLicences(licences, offer.id).length > 0);
  if (paid !== undefined) {
    throw new RefusedError(
      `offer ${paid.id} already follows offer ${id} and has been paid, and both would start at the same end; nothing was written. Follow that one instead, with --follows ${paid.id}`,
    );
  }
  const open = followers.find(isOpen);
  if (open !== undefined) {
    throw new RefusedError(
      `open offer ${open.id} already follows offer ${id}, and both would start at the same end; nothing was written. To replace it, withdraw it with licence-offer-withdraw and run this again`,
    );
  }
  return followed;
}

/**
 * The start option of an offer nobody paid, for the one that takes its place. A licence that runs
 * past the day it would start, a trial apart, is named with the day after it: it may stand in for
 * the payment that never came, and the customer would pay for the same days twice. That day is the
 * only one left when the new offer is by the month and does not start beside that licence.
 */
function writtenAs(
  offer: OfferRow,
  interval: LicenceInterval,
  { offers, licences, now }: Beside,
): string {
  const terms = { ...termsOf(offer, offers), interval };
  const { startsAt } = nextLicence(terms, licences, now);
  const last = endsLast(
    licences.filter(
      (row) =>
        row.reason !== 'trial' && row.ends_at > row.starts_at && row.ends_at.getTime() > startsAt,
    ),
  );
  if (
    last !== undefined &&
    interval === 'month' &&
    (last.reason === 'payment' || grantInTheWay(terms, licences, now) !== null)
  ) {
    return `with --from ${sydneyDateOf(last.ends_at.getTime())}, the day after licence ${last.licence_number} ends: an offer by the month does not start beside it`;
  }
  const had =
    offer.follows_offer_id !== null
      ? `with --follows ${offer.follows_offer_id}`
      : offer.not_before === null
        ? 'with --adds-screens if that one had it, otherwise with no --follows and no --from'
        : `with --from${last === undefined ? ` ${sydneyDateOf(startsAt)}` : ''}`;
  if (last === undefined) return had;
  const standsIn = `licence ${last.licence_number} runs until ${lastSydneyDayOf(last.ends_at.getTime())} (Sydney). If it stands in for a payment, give --from ${sydneyDateOf(last.ends_at.getTime())}, so the customer does not pay for the same days twice`;
  return `${had}. But ${standsIn}${offer.not_before === null ? '' : '; if it does not, give the first day agreed with the customer'}`;
}

/** Writes the offer of `args` and gives its id. */
export async function insertOffer(
  tx: OrgTx,
  args: LicenceOfferArgs,
  { follows, notBefore }: OfferPlace,
): Promise<string> {
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO licence_offer
       (org_id, plan, screens, interval, amount_cents, currency, bank_transfer, not_before,
        follows_offer_id, purchase_order, request_ref, created_by)
     VALUES (app_org_id(), $1, $2, $3, $4, $5, $6, $7::timestamptz, $8, $9, $10, $11)
     ON CONFLICT DO NOTHING RETURNING id`,
    [
      args.plan,
      args.screens,
      args.interval,
      args.amountCents,
      LICENCE_OFFER_CURRENCY,
      args.bankTransfer,
      notBefore === null ? null : iso(notBefore),
      follows?.id ?? null,
      args.purchaseOrder,
      args.requestRef,
      args.executedBy,
    ],
  );
  const written = rows[0];
  if (written === undefined) {
    // A writer that takes no turn committed an offer under this reference after this run looked.
    throw new RefusedError(
      `another run wrote an offer under request reference ${args.requestRef} at the same moment; nothing was written by this one. Run it again: it answers with that offer, or says how it differs`,
    );
  }
  return written.id;
}

/**
 * Withdraws an open offer: a payment of it is refused from now (design section 5.2). Conditional,
 * so that a withdrawal keeps its first day whoever writes at the same moment.
 */
export async function withdrawOffer(tx: OrgTx, id: string, now: number): Promise<void> {
  const changed = await tx.query(
    `UPDATE licence_offer SET withdrawn_at = $2::timestamptz
     WHERE org_id = app_org_id() AND id = $1 AND withdrawn_at IS NULL`,
    [id, iso(now)],
  );
  if (changed.rowCount !== 1) {
    throw new RefusedError(
      `another run withdrew offer ${id} first; nothing was written. Run licence-list and decide again`,
    );
  }
}

/** Said again when the command is run again: the first answer may have been lost. */
export const VOID_ITS_INVOICES =
  'A payment of it switches nothing on from now, and has to be refunded: void any open invoice of it in Stripe, but not one whose number a licence has (first read the rule about voiding in section 7.8). Licences already paid stay as they are.';

export const withdrawnLines = (id: string): string[] => [
  `Offer ${id} is withdrawn.`,
  VOID_ITS_INVOICES,
];

/** What the command names that `earlier`, the offer under its request reference, does not hold. */
export function offerDifferences(
  earlier: OfferRow,
  args: LicenceOfferArgs,
  customer: string | null,
): string[] {
  const { start } = args;
  const notBefore = start?.how === 'from' ? startOfSydneyDay(start.from) : null;
  const follows = start?.how === 'follows' ? start.offerId : null;
  const differs: readonly (readonly [string, boolean])[] = [
    ['--plan', earlier.plan !== args.plan],
    ['--screens', earlier.screens !== args.screens],
    ['--interval', earlier.interval !== args.interval],
    ['--amount', earlier.amount_cents !== args.amountCents],
    ['--bank-transfer', earlier.bank_transfer !== args.bankTransfer],
    ['--po', earlier.purchase_order !== args.purchaseOrder],
    ['--from', (earlier.not_before?.getTime() ?? null) !== notBefore],
    ['--follows', earlier.follows_offer_id !== follows],
    ['--stripe-customer', args.stripeCustomer !== null && args.stripeCustomer !== customer],
  ];
  return differs.flatMap(([option, different]) => (different ? [option] : []));
}

/** What staff copy into the invoice they make in Stripe (design section 9, "Asking for payment"). */
export function invoiceLines(
  id: string,
  offer: { readonly amountCents: number; readonly purchaseOrder: string | null },
  customer: string,
): string[] {
  return [
    'For the invoice in Stripe:',
    `  Customer: ${customer}`,
    `  Amount: A$${dollars(offer.amountCents)} including GST`,
    ...(offer.purchaseOrder === null
      ? []
      : [`  Purchase order number: ${printable(offer.purchaseOrder)}`]),
    `  Metadata: ${STRIPE_OFFER_METADATA_KEY} = ${id}`,
  ];
}

/**
 * What staff read of a trial that counts while they write an offer. No command runs when the
 * payment comes, so this is where it is said: that the licence waits for the trial's end, or, with
 * a first day before that end, that the two add up and when to end the trial.
 */
export function offerTrialLines(
  { screens, start }: Pick<LicenceOfferArgs, 'screens' | 'start'>,
  { notBefore }: OfferPlace,
  { running, now }: Beside,
): string[] {
  if (running === undefined) return [];
  const last = lastSydneyDayOf(running.endsAt);
  if (start === null) {
    return [
      `The licence starts the day after the last day of trial ${running.licenceNumber}, whatever that day is when the payment arrives. It is ${last} (Sydney) now.`,
      'Once the payment has arrived, that first day is fixed: do not end or move the trial after it. Ending it then locks the organisation until the licence starts.',
    ];
  }
  if (notBefore === null || notBefore >= running.endsAt) return [];
  const [from, end] =
    notBefore > now
      ? [
          `from ${sydneyDateOf(notBefore)}, or from the payment when that is later,`,
          `--until ${lastSydneyDayOf(notBefore)}, or --now when that day has passed`,
        ]
      : ['from the payment', '--now'];
  const early = running.others.some((other) => counts(other, now))
    ? "ending it first takes the trial's screens away before the licence has come"
    : 'ending it first locks the organisation';
  return [
    `Once this offer is paid, its licence and trial ${running.licenceNumber} add up ${from} until the trial's last day, ${last} (Sydney): this offer's ${plural(screens, 'screen')} and the trial's ${String(running.screens)}. End the trial after the payment has come, with licence-end ${end}, and never before it: ${early}. licence-list prints the command then.`,
  ];
}

/**
 * When the licence of an offer nobody has paid yet would run if it were paid now; each time in
 * which it would count beside another licence, which the customer then pays for as well; what comes
 * of a licence by hand that runs past the end of a month (refuseMonthBesideGrant lets it); and what
 * the report would warn of then that it does not warn of today: from which day, and how many
 * screens, the ones added last, would be parked (shared decision 3).
 */
export async function ifPaidNow(
  tx: OrgTx,
  { interval, screens, plan }: Pick<LicenceOfferArgs, 'interval' | 'screens' | 'plan'>,
  place: OfferPlace,
  { licences, now }: Beside,
): Promise<string[]> {
  const period = nextLicence({ ...place, id: null, interval }, licences, now);
  const connected = await connectedScreens(tx);
  const grants = licences.map(grantOf);
  const today = limitWarnings(grants, now, connected);
  const past = pastFirstMonth(licences, period);
  const itsLicence: LicenceRow = {
    licence_number: "this offer's",
    plan,
    screens,
    starts_at: new Date(period.startsAt),
    ends_at: new Date(period.endsAt),
    reason: 'payment',
    offer_id: null,
    request_ref: '',
  };
  return [
    `If this offer is paid now, its licence runs from ${sydneyDateOf(period.startsAt)} to ${lastSydneyDayOf(period.endsAt)} (Sydney).`,
    ...overlapLines([...licences, itsLicence], now)
      .filter((line) => line.includes(itsLicence.licence_number))
      .map((line) => `If this offer is paid now: ${line}`),
    ...(interval === 'month' && past.length > 0
      ? [
          `While licence ${past.map((row) => row.licence_number).join(' or ')} runs beside this offer, ${PARKED_EVERY_MONTH}`,
        ]
      : []),
    ...limitWarnings([...grants, { ...period, screens, trial: false }], now, connected)
      .filter((warning) => !today.includes(warning))
      .map((warning) => `If this offer is paid now, WARNING: ${warning}`),
  ];
}

/**
 * What licence-grant, and licence-end when it makes a licence longer, say of each open offer whose
 * next licence would start before that licence ends, at `endsAt`: the rule of a paid licence counts
 * only the licences that payments wrote (design section 5.3), so it takes no notice of this one. An
 * offer by the month that could not be written again beside another licence by hand is kept.
 */
export const openOfferLines = (
  offers: readonly OfferRow[],
  licences: readonly LicenceRow[],
  endsAt: number,
  now: number,
): string[] =>
  offers.filter(isOpen).flatMap((offer) => {
    const next = nextLicence(termsOf(offer, offers), licences, now);
    if (next.startsAt >= endsAt) return [];
    const everyMonth =
      offer.interval === 'month' && next.endsAt < endsAt
        ? ` While this licence runs beside that offer, ${PARKED_EVERY_MONTH}`
        : '';
    const after = sydneyDateOf(endsAt);
    const again = { id: null, interval: offer.interval, follows: null, notBefore: endsAt };
    const kept = grantInTheWay(again, licences, now);
    const standsIn =
      kept === null
        ? `withdraw the offer and write it again with --from ${after}`
        : `send its next invoice on ${after} and not before, because its licence starts on the day it is paid. Do not withdraw the offer: by the month it cannot be written again beside licence ${kept.inTheWay.licence_number}`;
    return [
      `Open offer ${offer.id}: its next licence does not wait for the end of this one. If this licence stands in for a payment of that offer, ${standsIn}. If it only bridges the time until the payment, end it with licence-end --now once the payment has come.${everyMonth}`,
    ];
  });

/**
 * What licence-end, and licence-grant of a trial, say of each open offer whose next licence starts
 * at another time since the change: no command runs when its payment comes. An offer that follows
 * one with no licence left would start on the day it is paid, or after a running trial, beside
 * whatever runs, which licence-offer refuses to write.
 */
export function movedOfferLines(
  offers: readonly OfferRow[],
  before: readonly LicenceRow[],
  after: readonly LicenceRow[],
  now: number,
): string[] {
  const day = (at: number): string =>
    at > now
      ? `${sydneyDateOf(at)} (Sydney), or the day it is paid when that is later`
      : 'the day it is paid';
  return offers.filter(isOpen).flatMap((offer) => {
    const terms = termsOf(offer, offers);
    const { follows } = terms;
    const was = nextLicence(terms, before, now).startsAt;
    const is = nextLicence(terms, after, now).startsAt;
    if (was === is) return [];
    const nothingToFollow =
      follows !== null &&
      [offer.id, follows.id].every((id) => paidLicences(after, id).length === 0);
    return [
      `Open offer ${offer.id}: the first day of its next licence is now ${day(is)}. Before this change it was ${day(was)}.`,
      ...(nothingToFollow
        ? [
            `Offer ${follows.id}, which it follows, has no licence left to start after. Withdraw offer ${offer.id} with licence-offer-withdraw, void its open invoices in Stripe, and write it again with --from, or with --follows an offer that has one.`,
          ]
        : []),
    ];
  });
}
