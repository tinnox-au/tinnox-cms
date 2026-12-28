// Level 0042, the reported sound: the display of 0013's first organisation, whose last report
// seed-0020 planted in version 2, now has one of version 4 that says its sound is on. The emergency
// message it names stays. Every other delivery row has none.
import { inOrg, type Seeder, type SqlClient } from './sql.ts';
import { BEFORE_ALERTS_A } from './seed-0013.ts';

async function seed(client: SqlClient): Promise<void> {
  const { org, display } = BEFORE_ALERTS_A;
  await inOrg(client, org, async () => {
    await client.query(
      `UPDATE display_delivery SET reported_schema_version = 4, reported_sound = 'on'
       WHERE display_id = $1`,
      [display],
    );
  });
}

export const seeder: Seeder = {
  level: '0042',
  plants:
    "on the display of 0013's first organisation: a report of version 4 that says sound is on",
  seed,
};
