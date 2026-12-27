// Level 0037, dates on the events of a schedule: a second event in 0009's schedule, below its
// weekly one, that runs from a first to a last day.
import { inOrg, type Seeder, type SqlClient } from './sql.ts';
import { A as A4 } from './seed-0004.ts';
import { A as A9, WEEKDAYS } from './seed-0009.ts';

async function seed(client: SqlClient): Promise<void> {
  await inOrg(client, A4.org, async () => {
    await client.query(
      `INSERT INTO schedule_event
         (schedule_id, position, org_id, playlist_id, days, start_time, end_time, start_date, end_date)
       VALUES ($1, 1, $2, $3, $4, '18:00', '21:00', '2026-12-01', '2026-12-24')`,
      [A9.schedule, A4.org, A4.playlist2, WEEKDAYS],
    );
  });
}

export const seeder: Seeder = {
  level: '0037',
  plants: "in 0009's schedule: a second event, with a first and a last day",
  seed,
};
