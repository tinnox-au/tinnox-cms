import type { LicenceInterval } from '@tinnox/contracts';
import { paidPeriodOf } from './licence-payment.ts';
import { counts, isVoid, licenceStateOf, trialCoverOf, type LicenceGrant } from './licence.ts';

// Who reads that an invoice renews the licence (docs/licence-stripe-design.md section 8.2): a
// customer for whom paying one now continues or restarts it, with no day in between, or gives it its
// first licence. Everybody else reads that TINNOX renews it, which is true for every customer, so
// each doubt below is settled for those words. Pure: the clock is always a parameter, and instants
// are epoch milliseconds.

/** One licence of the organisation, void or not. */
export interface RenewalLicence extends LicenceGrant {
  /** When it was written (epoch milliseconds). */
  readonly createdAt: number;
  /** The offer whose payment wrote it; null for one that staff wrote. */
  readonly offerId: string | null;
}

/** One offer of the organisation, withdrawn or not. */
export interface RenewalOffer {
  readonly id: string;
  readonly interval: LicenceInterval;
  /** The offer's `not_before` (epoch milliseconds), or null when it names no first day. */
  readonly notBefore: number | null;
  /** The offer it follows, or null. */
  readonly followsOfferId: string | null;
  /** When it was written (epoch milliseconds). */
  readonly createdAt: number;
  /** When staff withdrew it (epoch milliseconds), or null while it is open. */
  readonly withdrawnAt: number | null;
}

/** Every licence and every offer of the organisation. The order of the lists does not matter. */
export interface RenewalFacts {
  readonly licences: readonly RenewalLicence[];
  readonly offers: readonly RenewalOffer[];
}

/** The licences that payments of the offer `offerId` wrote, void ones too. */
const paidThrough = (
  offerId: string | null,
  licences: readonly RenewalLicence[],
): readonly RenewalLicence[] =>
  licences.filter((licence) => offerId !== null && licence.offerId === offerId);

/** Whether a payment of the offer at `now` writes a licence, and is not too far ahead (paidPeriodOf). */
function isTaken(offer: RenewalOffer, licences: readonly RenewalLicence[], now: number): boolean {
  const period = paidPeriodOf(
    {
      interval: offer.interval,
      notBefore: offer.notBefore,
      own: paidThrough(offer.id, licences),
      followed: paidThrough(offer.followsOfferId, licences),
      trials: licences.filter((licence) => licence.trial),
    },
    now,
  );
  return !('refused' in period);
}

/**
 * The first instant at which the offer's next licence may start, as far as the offer says it: the
 * latest of its first day and the ends of its own licences and those of the offer it follows. Null
 * when it says none. The payment, and a trial that runs then, can only move the start later
 * (paidPeriodOf).
 */
function nextStartOf(offer: RenewalOffer, licences: readonly RenewalLicence[]): number | null {
  const starts = [offer.id, offer.followsOfferId]
    .flatMap((offerId) => paidThrough(offerId, licences))
    .filter((licence) => !isVoid(licence))
    .map((licence) => licence.endsAt);
  if (offer.notBefore !== null) starts.push(offer.notBefore);
  return starts.length === 0 ? null : Math.max(...starts);
}

/**
 * Whether the offer was written with nothing beside it: no licence but a trial that ended later,
 * and no other open offer. That an offer adds screens is not stored, but staff can write one with
 * no start option beside either only by saying that it does (design section 9), so an offer written
 * beside one is for extra screens.
 *
 * A void licence written before the offer counts as one that ran: when it became void is not
 * stored. So does a licence or an offer written in the same millisecond, because an instant holds
 * no finer part here and which came first is not known.
 */
function writtenAlone(offer: RenewalOffer, { licences, offers }: RenewalFacts): boolean {
  const { id, createdAt } = offer;
  const licenceBeside = licences.some(
    (licence) =>
      !licence.trial &&
      licence.createdAt <= createdAt &&
      (isVoid(licence) || licence.endsAt > createdAt),
  );
  const offerBeside = offers.some(
    (other) =>
      other.id !== id &&
      other.createdAt <= createdAt &&
      (other.withdrawnAt === null || other.withdrawnAt > createdAt),
  );
  return !licenceBeside && !offerBeside;
}

/**
 * Whether a licence that staff wrote before the offer counts at `now` and ends before the cover
 * does. The offer's licences then run on past it, as extra screens beside a licence on paper may:
 * paying the offer renews those, and not the licence on paper.
 */
function besideOneOnPaper(
  offer: RenewalOffer,
  licences: readonly RenewalLicence[],
  coverEnd: number,
  now: number,
): boolean {
  return licences.some(
    (licence) =>
      !licence.trial &&
      licence.offerId === null &&
      licence.createdAt <= offer.createdAt &&
      counts(licence, now) &&
      licence.endsAt < coverEnd,
  );
}

/**
 * What the next invoice buys, a month or a year, when paying it now continues or restarts the
 * licence; null when no open offer does that. It is the interval of the offer that renews, and an
 * open offer renews once a payment of it is taken (section 5.3), and:
 * - always in a try-out: no licence has started, so none is continued or restarted late;
 * - while a trial alone counts, when its next licence starts by the end of the cover, or it says no
 *   start; once a trial is all that has ended, when that licence starts at the payment;
 * - while a licence counts, when its next licence starts where the cover ends, and no licence on
 *   paper that it runs beside ends sooner;
 * - locked, when its next licence would have started since the cover ended, so it starts at the
 *   payment, or when it says no start and was written with nothing beside it.
 * Of several, the one whose next licence starts last, then the one written last.
 *
 * It leaves out, on purpose, an offer whose first day leaves days without a licence, extra screens
 * beside a licence on paper, and an offer whose customer staff bridged by hand past the end of what
 * it paid for.
 *
 * Throws a RangeError on an instant that is not a whole number of milliseconds and on a licence
 * that licenceStateOf refuses, so a badly mapped row is refused rather than read as no offer.
 */
export function renewalByInvoice(facts: RenewalFacts, now: number): LicenceInterval | null {
  const { licences, offers } = facts;
  const instants = [
    ...licences.map((licence) => licence.createdAt),
    ...offers.flatMap((offer) => [offer.createdAt, offer.notBefore, offer.withdrawnAt]),
  ];
  for (const t of instants) {
    if (t !== null && !Number.isInteger(t)) {
      throw new RangeError(`expected an instant, got ${String(t)}`);
    }
  }
  const { state, activeUntil, lockedSince } = licenceStateOf(licences, now);
  const coverEnd = activeUntil ?? lockedSince;
  const trialAlone = trialCoverOf(licences, now);
  const renews = (offer: RenewalOffer): boolean => {
    if (offer.withdrawnAt !== null || !isTaken(offer, licences, now)) return false;
    if (coverEnd === null) return true;
    const next = nextStartOf(offer, licences);
    if (next === null) return trialAlone || (state === 'locked' && writtenAlone(offer, facts));
    if (next > (activeUntil ?? now)) return false;
    return trialAlone || (next >= coverEnd && !besideOneOnPaper(offer, licences, coverEnd, now));
  };
  // An offer that says no start comes after every one that does.
  const nextStart = (offer: RenewalOffer): number => nextStartOf(offer, licences) ?? 0;
  const [last] = offers
    .filter(renews)
    .sort(
      (a, b) => nextStart(b) - nextStart(a) || b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1),
    );
  return last?.interval ?? null;
}
