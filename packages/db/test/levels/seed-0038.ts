// Level 0038, manifest version 9: in 0004's first organisation, what a push of a schedule writes
// once one of its events shows a layout (the column is a later level's): a version 9 publication,
// with the asset row of the image each of its two playlists holds.
import { id, inOrg, type Seeder, type SqlClient } from './sql.ts';
import { A, manifestOf } from './seed-0004.ts';
import { WEEKDAYS } from './seed-0009.ts';

const L = '0038';

export const LAYOUT_PUBLICATION = id(L, 1);

/**
 * Its manifest (ManifestV9Schema): 0004's image in both playlists, and one event that shows a
 * layout of two zones, the default's playlist above the other.
 */
export function layoutManifest(): Record<string, unknown> {
  const v1 = JSON.parse(manifestOf(LAYOUT_PUBLICATION, A.neverPublished)) as { assets: object[] };
  const image = { ...v1.assets[0], availableFrom: null, availableUntil: null };
  const loop = { count: 1, transition: 'cut', shuffle: false };
  return {
    ...v1,
    schemaVersion: 9,
    timeZone: 'Australia/Melbourne',
    transition: 'cut',
    shuffle: false,
    rotation: 0,
    workingHours: null,
    assets: [image, image],
    schedule: {
      playlists: [loop, loop],
      layouts: [
        {
          zones: [
            { rect: { x: 0, y: 0, width: 640, height: 300 }, playlist: 0 },
            { rect: { x: 0, y: 300, width: 640, height: 60 }, playlist: 1 },
          ],
        },
      ],
      events: [
        {
          layout: 0,
          days: WEEKDAYS,
          start: '09:00',
          end: '17:00',
          startDate: null,
          endDate: null,
        },
      ],
    },
  };
}

async function seed(client: SqlClient): Promise<void> {
  await inOrg(client, A.org, async () => {
    await client.query(
      `INSERT INTO publication (id, org_id, display_id, playlist_id, manifest, idempotency_key, created_by)
       VALUES ($1, $2, $3, $4, $5, 'level-0038-publication', $6)`,
      [
        LAYOUT_PUBLICATION,
        A.org,
        A.neverPublished,
        A.playlist1,
        JSON.stringify(layoutManifest()),
        A.owner,
      ],
    );
    await client.query(
      `INSERT INTO publication_asset (publication_id, position, org_id, media_id)
       VALUES ($1, 0, $2, $3), ($1, 1, $2, $3)`,
      [LAYOUT_PUBLICATION, A.org, A.media],
    );
  });
}

export const seeder: Seeder = {
  level: L,
  plants:
    "in 0004's first organisation: a version 9 publication of a schedule whose event shows a layout, on the display that has 0009's schedule, with its two asset rows",
  seed,
};
