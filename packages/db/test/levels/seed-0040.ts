// Level 0040, layouts in a schedule: a third event in 0009's schedule, below the other two, that
// shows 0011's layout instead of a playlist.
import { inOrg, type Seeder, type SqlClient } from './sql.ts';
import { A as A4 } from './seed-0004.ts';
import { A as A9, WEEKDAYS } from './seed-0009.ts';
import { LAYOUT } from './seed-0011.ts';

async function seed(client: SqlClient): Promise<void> {
  await inOrg(client, A4.org, async () => {
    await client.query(
      `INSERT INTO schedule_event
         (schedule_id, position, org_id, layout_id, days, start_time, end_time)
       VALUES ($1, 2, $2, $3, $4, '21:00', '23:00')`,
      [A9.schedule, A4.org, LAYOUT, WEEKDAYS],
    );
  });
}

export const seeder: Seeder = {
  level: '0040',
  plants: "in 0009's schedule: a third event, which shows 0011's layout and no playlist",
  seed,
};
