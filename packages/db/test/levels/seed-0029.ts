// Level 0029, licence trials: the trial TINNOX staff could have granted by then. In 0011's first
// organisation, which has no licence (try-out): a 7-day trial of 3 screens granted two days ago.
import { id, inOrg, type Seeder, type SqlClient } from './sql.ts';
import { UPGRADE_A } from './seed-0011.ts';

const L = '0029';

export const TRIAL = {
  id: id(L, 1),
  org: UPGRADE_A.org,
  number: 'TNX-0029-TR1A',
  plan: 'professional',
  screens: 3,
  /** SQL intervals from the seeding moment to the start and to the end. */
  startsIn: '-2 days',
  endsIn: '6 days',
  reason: 'trial',
  requestRef: 'LEVEL-0029/trial',
} as const;

export const CREATED_BY = 'level.seeder';

async function seed(client: SqlClient): Promise<void> {
  // As the staff tool writes it: as the migrator, inside the trial's organisation.
  await inOrg(client, TRIAL.org, async () => {
    await client.query(
      `INSERT INTO licence_grant
         (id, org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref,
          created_by)
       VALUES ($1, $2, $3, $4, $5, now() + $6::interval, now() + $7::interval, $8, $9, $10)`,
      [
        TRIAL.id,
        TRIAL.org,
        TRIAL.number,
        TRIAL.plan,
        TRIAL.screens,
        TRIAL.startsIn,
        TRIAL.endsIn,
        TRIAL.reason,
        TRIAL.requestRef,
        CREATED_BY,
      ],
    );
  });
}

export const seeder: Seeder = {
  level: L,
  plants: "in 0011's first organisation, which has no licence: a 7-day trial of 3 screens",
  seed,
};
