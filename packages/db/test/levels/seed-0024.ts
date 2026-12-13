// Level 0024, web pages: 0004's first organisation switched on for web pages, with a web page whose
// fallback image is 0004's image, played by a playlist of its own.
import { id, inOrg, type Seeder, type SqlClient } from './sql.ts';
import { A } from './seed-0004.ts';

const L = '0024';

export const WEB_PAGE = {
  app: id(L, 1),
  playlist: id(L, 2),
  item: id(L, 3),
} as const;

async function seed(client: SqlClient): Promise<void> {
  const q = (text: string, values: unknown[] = []) => client.query(text, values);
  await inOrg(client, A.org, async () => {
    await q('UPDATE organization SET web_pages_enabled = true WHERE id = $1', [A.org]);
    await q(
      `INSERT INTO app (id, org_id, type, name, settings, fallback_media_id)
       VALUES ($1, $2, 'web', 'Level 0024 dashboard', $3, $4)`,
      [
        WEB_PAGE.app,
        A.org,
        JSON.stringify({ url: 'https://dashboard.example.com/level-0024', pageWidthPx: 1920 }),
        A.media,
      ],
    );
    await q(`INSERT INTO playlist (id, org_id, name) VALUES ($1, $2, 'Level 0024 web pages')`, [
      WEB_PAGE.playlist,
      A.org,
    ]);
    await q(
      `INSERT INTO playlist_item (id, org_id, playlist_id, position, app_id, duration_ms)
       VALUES ($1, $2, $3, 0, $4, 60000)`,
      [WEB_PAGE.item, A.org, WEB_PAGE.playlist, WEB_PAGE.app],
    );
  });
}

export const seeder: Seeder = {
  level: L,
  plants:
    "in 0004's first organisation: web pages switched on, a web page whose fallback is 0004's image, and a playlist whose one item is that page for a minute",
  seed,
};
