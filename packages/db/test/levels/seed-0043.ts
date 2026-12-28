// Level 0043, paid licences: what the staff tool and one paid Stripe invoice could have written by
// then. In 0004's first organisation, which has a licence that counts (seed-0026): its Stripe
// customer, an offer of two more screens by the month, and the licence its first invoice paid for.
import { id, inOrg, type Seeder, type SqlClient } from './sql.ts';
import { A } from './seed-0004.ts';

const L = '0043';

export const ACCOUNT = { org: A.org, customer: 'cus_Level0043' } as const;

export const OFFER = {
  id: id(L, 1),
  org: A.org,
  plan: 'professional',
  screens: 2,
  interval: 'month',
  amountCents: 8800,
  requestRef: 'LEVEL-0043/offer',
  createdBy: 'level.seeder',
} as const;

/** The licence as sec.licence_grant_paid writes it: the offer's terms, the invoice's number. */
export const PAID = {
  id: id(L, 2),
  org: A.org,
  number: 'TNX-0043-PA1D',
  plan: OFFER.plan,
  screens: OFFER.screens,
  /** SQL intervals from the seeding moment to the start and to the end. */
  startsIn: '-3 days',
  endsIn: '28 days',
  reason: 'payment',
  requestRef: 'LEVEL39-0001',
  createdBy: 'stripe',
  invoice: 'in_Level0043',
} as const;

async function seed(client: SqlClient): Promise<void> {
  // As the staff tool writes the first two: as the migrator, inside the organisation.
  await inOrg(client, A.org, async () => {
    await client.query('INSERT INTO billing_account (org_id, stripe_customer_id) VALUES ($1, $2)', [
      ACCOUNT.org,
      ACCOUNT.customer,
    ]);
    await client.query(
      `INSERT INTO licence_offer
         (id, org_id, plan, screens, interval, amount_cents, currency, bank_transfer, request_ref,
          created_by)
       VALUES ($1, $2, $3, $4, $5, $6, 'aud', false, $7, $8)`,
      [
        OFFER.id,
        OFFER.org,
        OFFER.plan,
        OFFER.screens,
        OFFER.interval,
        OFFER.amountCents,
        OFFER.requestRef,
        OFFER.createdBy,
      ],
    );
    await client.query(
      `INSERT INTO licence_grant
         (id, org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref,
          created_by, offer_id, stripe_invoice_id)
       VALUES ($1, $2, $3, $4, $5, now() + $6::interval, now() + $7::interval, $8, $9, $10, $11,
               $12)`,
      [
        PAID.id,
        PAID.org,
        PAID.number,
        PAID.plan,
        PAID.screens,
        PAID.startsIn,
        PAID.endsIn,
        PAID.reason,
        PAID.requestRef,
        PAID.createdBy,
        OFFER.id,
        PAID.invoice,
      ],
    );
  });
}

export const seeder: Seeder = {
  level: L,
  plants:
    "in 0004's first organisation: its Stripe customer, an offer of two screens by the month, and the licence that offer's first invoice paid for, which counts now",
  seed,
};
