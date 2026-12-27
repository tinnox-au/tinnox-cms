// Level 0036, manifest version 8: in 0004's first organisation, what a push of 0009's schedule to
// its screen writes once an event has dates (the column pair is the next level's): a version 8
// publication, with the asset row of the image each of its two playlists holds.
import { id, inOrg, type Seeder, type SqlClient } from './sql.ts';
import { A, manifestOf } from './seed-0004.ts';
import { WEEKDAYS } from './seed-0009.ts';

const L = '0036';

export const DATED_PUBLICATION = id(L, 1);

/** Its manifest (ManifestV8Schema): 0004's image in both playlists, and one event with both days. */
export function datedManifest(): Record<string, unknown> {
  const v1 = JSON.parse(manifestOf(DATED_PUBLICATION, A.neverPublished)) as { assets: object[] };
  const image = { ...v1.assets[0], availableFrom: null, availableUntil: null };
  const loop = { count: 1, transition: 'cut', shuffle: false };
  return {
    ...v1,
    schemaVersion: 8,
    timeZone: 'Australia/Melbourne',
    transition: 'cut',
    shuffle: false,
    rotation: 0,
    workingHours: null,
    assets: [image, image],
    schedule: {
      playlists: [loop, loop],
      events: [
        {
          playlist: 1,
          days: WEEKDAYS,
          start: '09:00',
          end: '17:00',
          startDate: '2026-12-01',
          endDate: '2026-12-24',
        },
      ],
    },
  };
}

async function seed(client: SqlClient): Promise<void> {
  await inOrg(client, A.org, async () => {
    await client.query(
      `INSERT INTO publication (id, org_id, display_id, playlist_id, manifest, idempotency_key, created_by)
       VALUES ($1, $2, $3, $4, $5, 'level-0036-publication', $6)`,
      [
        DATED_PUBLICATION,
        A.org,
        A.neverPublished,
        A.playlist1,
        JSON.stringify(datedManifest()),
        A.owner,
      ],
    );
    await client.query(
      `INSERT INTO publication_asset (publication_id, position, org_id, media_id)
       VALUES ($1, 0, $2, $3), ($1, 1, $2, $3)`,
      [DATED_PUBLICATION, A.org, A.media],
    );
  });
}

export const seeder: Seeder = {
  level: L,
  plants:
    "in 0004's first organisation: a version 8 publication of 0009's schedule, its event with a first and a last day, on the display that has the schedule, with its two asset rows",
  seed,
};
