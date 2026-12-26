// Level 0030, maps on screens: in 0013's first organisation, which 0027 switched on for
// wayfinding, a Wayfinding app of the campus map in a playlist of its own, and a version 7
// publication of that playlist on the organisation's display with its map asset row.
import { id, inOrg, type Seeder, type SqlClient } from './sql.ts';
import { BEFORE_ALERTS_A } from './seed-0013.ts';
import { MAPS, VERSIONS } from './seed-0027.ts';

const L = '0030';

export const WAYFINDING_SCREEN = {
  app: id(L, 1),
  playlist: id(L, 2),
  item: id(L, 3),
  publication: id(L, 4),
  /** The version the publication pins: the one the campus map showed at the push. */
  version: VERSIONS.current.id,
} as const;

async function seed(client: SqlClient): Promise<void> {
  const q = (text: string, values: unknown[] = []) => client.query(text, values);
  const o = BEFORE_ALERTS_A;
  await inOrg(client, o.org, async () => {
    await q(
      `INSERT INTO app (id, org_id, type, name, settings)
       VALUES ($1, $2, 'wayfinding', 'Level 0030 lobby map', $3)`,
      [
        WAYFINDING_SCREEN.app,
        o.org,
        JSON.stringify({
          mapId: MAPS.campus.id,
          hereRef: 'gate-3',
          facingDegrees: 90,
          categories: [],
          // No link: the publication below shows no code.
          linkId: null,
        }),
      ],
    );
    await q(`INSERT INTO playlist (id, org_id, name) VALUES ($1, $2, 'Level 0030 maps')`, [
      WAYFINDING_SCREEN.playlist,
      o.org,
    ]);
    await q(
      `INSERT INTO playlist_item (id, org_id, playlist_id, position, app_id, duration_ms)
       VALUES ($1, $2, $3, 0, $4, 60000)`,
      [WAYFINDING_SCREEN.item, o.org, WAYFINDING_SCREEN.playlist, WAYFINDING_SCREEN.app],
    );
    // The manifest as the push writes it: the map's size and hash are the stored document's.
    await q(
      `INSERT INTO publication (id, org_id, display_id, playlist_id, manifest, idempotency_key, created_by)
       SELECT $1::uuid, $2, $3::uuid, $4,
              jsonb_build_object(
                'schemaVersion', 7, 'publicationId', $1::uuid::text,
                'displayId', $3::uuid::text,
                'createdAt', '2026-12-21T00:00:00.000Z',
                'canvas', jsonb_build_object('width', 1920, 'height', 1080),
                'contentRect', NULL, 'muted', true, 'timeZone', 'Australia/Melbourne',
                'transition', 'cut', 'shuffle', false, 'rotation', 0, 'workingHours', NULL,
                'assets', jsonb_build_array(jsonb_build_object(
                  'kind', 'wayfinding', 'appId', $5::uuid::text, 'durationMs', 60000,
                  'map', jsonb_build_object(
                    'assetId', v.id::text, 'bytes', v.public_bytes,
                    'sha256', encode(v.public_sha256, 'hex')),
                  'hereRef', 'gate-3', 'facingDegrees', 90, 'categories', '[]'::jsonb,
                  'code', NULL))),
              'level-0030-publication', $6
       FROM wayfinding_map_version v WHERE v.id = $7`,
      [
        WAYFINDING_SCREEN.publication,
        o.org,
        o.display,
        WAYFINDING_SCREEN.playlist,
        WAYFINDING_SCREEN.app,
        o.owner,
        WAYFINDING_SCREEN.version,
      ],
    );
    await q(
      `INSERT INTO publication_map_asset (publication_id, position, org_id, map_version_id)
       VALUES ($1, 0, $2, $3)`,
      [WAYFINDING_SCREEN.publication, o.org, WAYFINDING_SCREEN.version],
    );
  });
}

export const seeder: Seeder = {
  level: L,
  plants:
    "in 0013's first organisation: a Wayfinding app of 0027's campus map with no link, a playlist whose one item is that app, and a version 7 publication of it on the organisation's display with its map asset row",
  seed,
};
