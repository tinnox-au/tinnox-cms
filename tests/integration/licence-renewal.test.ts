/**
 * What the invoice words promise, held to what a payment does (docs/licence-stripe-design.md
 * sections 5.3 and 8.2). They tell a customer that paying an invoice renews the licence whenever
 * renewalByInvoice says a month or a year. Here each such invoice is paid at that moment through
 * sec.licence_grant_paid. While a licence counts, the one it writes starts exactly where the cover
 * ends, so nobody who follows those words pays twice for the same days or has a day without a
 * licence. During a trial it starts by the trial's end, and locked it starts at once.
 *
 * Each story is an organisation around the database's own clock, and is undone when it is told, in
 * one transaction that never commits. D11: every run draws a fresh seed.
 */
import { randomUUID } from 'node:crypto';
import { LICENCE_INTERVALS } from '@tinnox/contracts';
import {
  licenceStateOf,
  renewalByInvoice,
  trialCoverOf,
  type RenewalLicence,
  type RenewalOffer,
} from '@tinnox/domain';
import fc from 'fast-check';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixtureLicenceNumber, migratorUrl } from './support.ts';

const DAY = 24 * 60 * 60_000;

/** An organisation with one open offer, whose invoice is paid. */
interface Story {
  readonly open: RenewalOffer;
  /** The offer it may follow, which staff withdrew. */
  readonly withdrawn: RenewalOffer;
  readonly licences: readonly RenewalLicence[];
}

let client: pg.Client;
/** The database's clock when the file began. */
let now: number;
const org = randomUUID();
const customer = `cus_${org.replaceAll('-', '')}`;
beforeAll(async () => {
  client = new pg.Client({ connectionString: migratorUrl() });
  await client.connect();
  await client.query('BEGIN');
  const { rows } = await client.query<{ now: Date }>('SELECT clock_timestamp() AS now');
  now = rows[0]?.now.getTime() ?? Number.NaN;
  await client.query("SELECT set_config('app.org_id', $1, true)", [org]);
  await client.query("INSERT INTO organization (id, name) VALUES ($1, 'Renewal by invoice')", [
    org,
  ]);
  await client.query('INSERT INTO billing_account (org_id, stripe_customer_id) VALUES ($1, $2)', [
    org,
    customer,
  ]);
});
afterAll(async () => {
  await client.query('ROLLBACK');
  await client.end();
});

const instant = (t: number | null): Date | null => (t === null ? null : new Date(t));

async function writeOffer(offer: RenewalOffer): Promise<void> {
  await client.query(
    `INSERT INTO licence_offer (org_id, plan, screens, amount_cents, currency, bank_transfer,
                                created_by, request_ref, id, interval, not_before,
                                follows_offer_id, created_at, withdrawn_at)
     VALUES (app_org_id(), 'custom', 5, 5000, 'aud', false, 'api-test', $1, $2, $3, $4, $5, $6, $7)`,
    [
      `Q-${offer.id}`,
      offer.id,
      offer.interval,
      instant(offer.notBefore),
      offer.followsOfferId,
      instant(offer.createdAt),
      instant(offer.withdrawnAt),
    ],
  );
}

async function writeLicence(licence: RenewalLicence, n: number): Promise<void> {
  const { trial, offerId } = licence;
  await client.query(
    `INSERT INTO licence_grant (org_id, plan, screens, created_by, licence_number, request_ref,
                                starts_at, ends_at, created_at, reason, offer_id,
                                stripe_invoice_id)
     VALUES (app_org_id(), 'custom', 5, 'api-test', $1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      fixtureLicenceNumber(),
      `REQ-${String(n)}`,
      instant(licence.startsAt),
      instant(licence.endsAt),
      instant(licence.createdAt),
      trial ? 'trial' : offerId === null ? 'contract' : 'payment',
      offerId,
      offerId === null ? null : `in_${String(n)}`,
    ],
  );
}

/** What the database answers to a payment of the story's open offer now, and undoes it all. */
async function paidNow({ open, withdrawn, licences }: Story): Promise<{
  readonly startsAt: number | null;
  readonly refusal: string | null;
}> {
  await client.query('SAVEPOINT story');
  try {
    await writeOffer(withdrawn);
    await writeOffer(open);
    for (const [n, licence] of licences.entries()) await writeLicence(licence, n);
    // tinnox_migrator, which wrote these rows, may not call the function; its owner may.
    await client.query('SET LOCAL ROLE tinnox_definer');
    const { rows } = await client.query<{ starts_at: Date | null; refusal: string | null }>(
      `SELECT starts_at, refusal
       FROM sec.licence_grant_paid($1, $2, 'in_paid', 'INV-1', 5000, 'aud', 'card', $3)`,
      [open.id, customer, fixtureLicenceNumber()],
    );
    const [answer] = rows;
    if (answer === undefined) throw new Error('the function answered no row');
    return { startsAt: answer.starts_at?.getTime() ?? null, refusal: answer.refusal };
  } finally {
    await client.query('ROLLBACK TO SAVEPOINT story');
  }
}

/**
 * A story whose every instant is one of a few within 60 days of now, so licences often touch and
 * overlap and a first day often meets an end. None is within half an hour of now, so none passes
 * while the test runs. It keeps to what the database allows: no licence ends before it starts (more
 * than half are void), and an organisation has at most one trial, of at most 32 days.
 */
const storyArb = (): fc.Arbitrary<Story> =>
  fc.array(fc.integer({ min: -60, max: 60 }), { minLength: 2, maxLength: 6 }).chain((days) => {
    const instantArb = fc.constantFrom(...days.map((day) => now + day * DAY + DAY / 48));
    const writtenArb = instantArb.map((t) => Math.min(t, now));
    const [open, withdrawn] = [randomUUID(), randomUUID()];
    const offerArb = fc.record({
      interval: fc.constantFrom(...LICENCE_INTERVALS),
      notBefore: fc.option(instantArb, { freq: 2 }),
      createdAt: writtenArb,
    });
    const licenceArb = (trial: boolean): fc.Arbitrary<RenewalLicence> =>
      fc
        .record({
          startsAt: instantArb,
          end: instantArb,
          createdAt: writtenArb,
          offerId: trial ? fc.constant(null) : fc.constantFrom(null, open, withdrawn),
        })
        .map(({ end, ...licence }) => {
          const latest = trial ? Math.min(end, licence.startsAt + 32 * DAY) : end;
          return {
            ...licence,
            endsAt: Math.max(licence.startsAt, latest),
            trial,
            screens: 5,
          };
        });
    return fc
      .record({
        open: offerArb,
        follows: fc.constantFrom(null, withdrawn),
        withdrawn: offerArb,
        withdrawnAt: writtenArb,
        licences: fc.array(licenceArb(false), { maxLength: 4 }),
        trials: fc.array(licenceArb(true), { maxLength: 1 }),
      })
      .map((drawn) => ({
        open: { ...drawn.open, id: open, followsOfferId: drawn.follows, withdrawnAt: null },
        withdrawn: {
          ...drawn.withdrawn,
          id: withdrawn,
          followsOfferId: null,
          withdrawnAt: drawn.withdrawnAt,
        },
        licences: [...drawn.licences, ...drawn.trials],
      }));
  });

describe('an invoice that renewalByInvoice says renews the licence, paid at that moment', () => {
  it('writes a licence that starts where the cover ends, by the end of a trial, or at once', async () => {
    const written = { licence: 0, trial: 0, locked: 0 };
    await fc.assert(
      fc.asyncProperty(storyArb(), async (story) => {
        const { open, withdrawn, licences } = story;
        const answer = renewalByInvoice({ licences, offers: [open, withdrawn] }, now);
        const { state, activeUntil } = licenceStateOf(licences, now);
        // A try-out is left out: no licence has started, so the words promise no day.
        if (answer === null || state === 'tryout') return;
        const { startsAt, refusal } = await paidNow(story);
        expect(refusal).toBeNull();
        if (startsAt === null) throw new Error('neither a licence nor a refusal');
        if (activeUntil === null) {
          written.locked += 1;
          // At the payment, which is within half an hour of `now` (storyArb).
          expect(startsAt).toBeGreaterThanOrEqual(now);
          expect(startsAt).toBeLessThan(now + DAY / 48);
        } else if (trialCoverOf(licences, now)) {
          written.trial += 1;
          expect(startsAt).toBeLessThanOrEqual(activeUntil);
        } else {
          written.licence += 1;
          expect(startsAt).toBe(activeUntil);
        }
      }),
      { numRuns: 1_000 },
    );
    // The draws met each case, and did not only pass it over.
    expect(Math.min(...Object.values(written)), JSON.stringify(written)).toBeGreaterThan(5);
  });
});
