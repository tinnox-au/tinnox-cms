// Level 0026, staff-approved licences: the licences TINNOX staff could have written by then. In
// 0004's first organisation, whose published display has a paired player: a licence that counts
// now, one that has ended, and a void one (its end is its start). In 0013's second organisation:
// one that starts next month. Every other organisation has none, as an organisation in try-out.
import { id, inOrg, type Seeder, type SqlClient } from './sql.ts';
import { A } from './seed-0004.ts';
import { BEFORE_ALERTS_B } from './seed-0013.ts';

const L = '0026';

export interface LevelLicence {
  readonly id: string;
  readonly org: string;
  readonly number: string;
  readonly plan: string;
  readonly screens: number;
  /** SQL intervals from the seeding moment to the start and to the end. */
  readonly startsIn: string;
  readonly endsIn: string;
  readonly reason: string;
  readonly requestRef: string;
}

export const LICENCES = {
  current: {
    id: id(L, 1),
    org: A.org,
    number: 'TNX-0026-CRNT',
    plan: 'professional',
    screens: 5,
    startsIn: '-1 year',
    endsIn: '1 year',
    reason: 'contract',
    requestRef: 'LEVEL-0026/current',
  },
  ended: {
    id: id(L, 2),
    org: A.org,
    number: 'TNX-0026-ENDD',
    plan: 'essential',
    screens: 2,
    startsIn: '-90 days',
    endsIn: '-30 days',
    reason: 'pilot',
    requestRef: 'LEVEL-0026/ended',
  },
  void: {
    id: id(L, 3),
    org: A.org,
    number: 'TNX-0026-V01D',
    plan: 'custom',
    screens: 10000,
    startsIn: '-7 days',
    endsIn: '-7 days',
    reason: 'staff_exception',
    requestRef: 'LEVEL-0026/void',
  },
  upcoming: {
    id: id(L, 4),
    org: BEFORE_ALERTS_B.org,
    number: 'TNX-0026-NEXT',
    plan: 'essential',
    screens: 1,
    startsIn: '1 month',
    endsIn: '13 months',
    reason: 'demo',
    // The same reference as an organisation above: it is unique in one organisation only.
    requestRef: 'LEVEL-0026/current',
  },
} as const satisfies Record<string, LevelLicence>;

export const CREATED_BY = 'level.seeder';

async function seed(client: SqlClient): Promise<void> {
  const q = (text: string, values: unknown[] = []) => client.query(text, values);
  // As the staff tool writes them: as the migrator, inside the licence's organisation.
  for (const licence of Object.values(LICENCES)) {
    await inOrg(client, licence.org, async () => {
      await q(
        `INSERT INTO licence_grant
           (id, org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref,
            created_by)
         VALUES ($1, $2, $3, $4, $5, now() + $6::interval, now() + $7::interval, $8, $9, $10)`,
        [
          licence.id,
          licence.org,
          licence.number,
          licence.plan,
          licence.screens,
          licence.startsIn,
          licence.endsIn,
          licence.reason,
          licence.requestRef,
          CREATED_BY,
        ],
      );
    });
  }
}

export const seeder: Seeder = {
  level: L,
  plants:
    "in 0004's first organisation: a licence that counts now, an ended one and a void one; in 0013's second organisation: one that starts next month",
  seed,
};
