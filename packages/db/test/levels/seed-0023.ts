// Level 0023, the update alert for a skipped release: the display of 0013's second organisation
// assigned to 0018's channel, with an alert already raised for a release its image could not
// take ("n14"), the one value 0023 lets a row hold that no earlier level did.
import { inOrg, type Seeder, type SqlClient } from './sql.ts';
import { BEFORE_ALERTS_B } from './seed-0013.ts';
import { CHANNEL, PRODUCT } from './seed-0018.ts';

const L = '0023';

/** The claim of the alert check for a skip of release 14; no release row is needed for it. */
export const SKIP_ALERT = { display: BEFORE_ALERTS_B.display, result: 'n14' } as const;

async function seed(client: SqlClient): Promise<void> {
  await inOrg(client, BEFORE_ALERTS_B.org, async () => {
    await client.query(
      `INSERT INTO display_update (display_id, org_id, product, channel, alerted_result, alerted_at)
       VALUES ($1, $2, $3, $4, $5, now())`,
      [SKIP_ALERT.display, BEFORE_ALERTS_B.org, PRODUCT, CHANNEL, SKIP_ALERT.result],
    );
  });
}

export const seeder: Seeder = {
  level: L,
  plants:
    "0013's second display assigned to 0018's channel, with one update alert raised for a skipped release",
  seed,
};
