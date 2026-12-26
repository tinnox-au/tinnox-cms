// Level 0033, zone names: in 0004's first organisation, a second layout of two zones, the main one
// with a name and the other with none, as the layout routes write them from this level on.
import { id, inOrg, type Seeder, type SqlClient } from './sql.ts';
import { A } from './seed-0004.ts';

const L = '0033';

export const NAMED_LAYOUT = id(L, 1);

async function seed(client: SqlClient): Promise<void> {
  await inOrg(client, A.org, async () => {
    await client.query(
      "INSERT INTO layout (id, org_id, name) VALUES ($1, $2, 'Level 0033 layout')",
      [NAMED_LAYOUT, A.org],
    );
    await client.query(
      `INSERT INTO layout_zone (layout_id, position, org_id, playlist_id, name, x_bp, y_bp, width_bp, height_bp)
       VALUES ($1, 0, $2, $3, 'Menu board', 0, 0, 7000, 10000), ($1, 1, $2, $4, NULL, 7000, 0, 3000, 10000)`,
      [NAMED_LAYOUT, A.org, A.playlist1, A.playlist2],
    );
  });
}

export const seeder: Seeder = {
  level: L,
  plants:
    "a layout of two zones in 0004's first organisation, its main zone with a name and the other with none",
  seed,
};
