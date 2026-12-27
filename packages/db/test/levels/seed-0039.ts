// Level 0039, the sound of a screen: a screen in 0013's first organisation with its sound on, at a
// volume of its own. Every other screen keeps the defaults, so the later levels hold both.
import { id, inOrg, type Seeder, type SqlClient } from './sql.ts';
import { BEFORE_ALERTS_A } from './seed-0013.ts';

const L = '0039';

export const SOUND_DISPLAY = id(L, 1);

async function seed(client: SqlClient): Promise<void> {
  await inOrg(client, BEFORE_ALERTS_A.org, async () => {
    await client.query(
      `INSERT INTO display (id, org_id, site_id, name, canvas_width, canvas_height, sound_muted, sound_volume)
       VALUES ($1, $2, $3, 'Level 0039 with sound', 1920, 1080, false, 80)`,
      [SOUND_DISPLAY, BEFORE_ALERTS_A.org, BEFORE_ALERTS_A.site],
    );
  });
}

export const seeder: Seeder = {
  level: L,
  plants: "a screen with its sound on at volume 80, in 0013's first organisation",
  seed,
};
