/**
 * What `GET /player/closures` answers (CMS-168; docs/wayfinding-kiosk-closures-design.md sections
 * 3, 4 and 8; docs/player-protocol-v1.md section 14): the references closed now on the maps one
 * screen was given. The read starts at the screen's own row, under row-level security, so it
 * reaches no map of another screen. A closure's reason, times and member stay here, and so does
 * the map's own id.
 */
import { PLAYER_CLOSURES_MAX_BYTES, type PlayerClosuresResponse } from '@tinnox/contracts';
import type { OrgReadTx } from '@tinnox/db';
import { HttpError } from './errors.ts';
import { createInFlightLimit } from './in-flight.ts';

/**
 * Questions worked at once in one API process, and for one organisation. Each holds one of the
 * pool's 15 connections, which all organisations share, and with the most content allowed for
 * about half a second: a rate for each credential does not bound how many run at one moment.
 */
const CLOSURES_AT_ONCE = 4;
const CLOSURES_AT_ONCE_PER_ORG = 2;
const CLOSURES_BUSY_RETRY_SECONDS = 2;

/**
 * Takes one of these places for a question of the organisation `orgId`, or throws 429 with a
 * short Retry-After. The caller gives it back when the read has ended, however it ended.
 */
export function closuresTurns(): (orgId: string) => () => void {
  const [all, ofOrg] = [
    createInFlightLimit(CLOSURES_AT_ONCE),
    createInFlightLimit(CLOSURES_AT_ONCE_PER_ORG),
  ];
  return (orgId) => {
    const releaseOrg = ofOrg.acquire(orgId);
    const release = releaseOrg === null ? null : all.acquire('all');
    if (releaseOrg === null || release === null) {
      releaseOrg?.();
      throw new HttpError('rate_limited', 'Other screens are asking. Try again in a moment.', {
        headers: { 'retry-after': String(CLOSURES_BUSY_RETRY_SECONDS) },
      });
    }
    return () => {
      release();
      releaseOrg();
    };
  };
}

interface GivenMap {
  readonly asset_id: string;
  readonly map_id: string;
  readonly kept: boolean;
  /** The map's closures in force. */
  readonly closure_ids: readonly string[];
  /** What their references take in the answer. */
  readonly ref_bytes: number;
}

/** Closures `c`, with a row `r` for each reference. */
const CLOSURE_REFS = `wayfinding_closure c
  CROSS JOIN LATERAL (
    SELECT 'paths', unnest(c.path_refs) UNION ALL SELECT 'connectors', unnest(c.connector_refs)
  ) AS r (layer, ref)`;

/**
 * The closure `c` of the map `m` is in force, by the database's clock, as for a phone
 * (routes/map.ts). Nobody can end a closure of a deleted map, so one that had not started at the
 * deletion never starts. `deleted_at` is when the deletion began: it may then have waited for the
 * map while a member closed something from now, and that one had started when it was made.
 */
const IN_FORCE = `c.map_id = m.id AND c.org_id = app_org_id()
  AND c.cleared_at IS NULL AND c.starts_at <= now() AND now() < c.ends_at
  AND (m.deleted_at IS NULL OR c.starts_at <= greatest(m.deleted_at, c.created_at))`;

/**
 * The map versions of three publications of the screen, each once, in the order they are given
 * room: what it plays, what it downloaded, what it was last pushed. display_delivery's foreign
 * keys hold all three to this screen. The closures of a map are read once, however many of its
 * versions are among them. OFFSET 0 holds the prepared plan to reading a version and a map by
 * their ids, and not all of the organisation's (packages/db/src/prepared.ts).
 *
 * References are ASCII (wayfinding_closure_path_refs_shape), so a length is a size: each goes out
 * with two quotes and a comma.
 */
const GIVEN_MAPS_SQL = `
  WITH version AS (
    SELECT v.id, v.map_id, given.place
    FROM (
      SELECT a.map_version_id, min(ARRAY[p.turn, a.position]) AS place
      FROM display_delivery dd
      CROSS JOIN LATERAL unnest(ARRAY[
        dd.active_publication_id, dd.downloaded_publication_id, dd.desired_publication_id
      ]) WITH ORDINALITY AS p (id, turn)
      JOIN publication_map_asset a ON a.publication_id = p.id AND a.org_id = dd.org_id
      WHERE dd.display_id = $1 AND dd.org_id = app_org_id()
      GROUP BY a.map_version_id
    ) given
    CROSS JOIN LATERAL (
      SELECT id, map_id FROM wayfinding_map_version
      WHERE id = given.map_version_id AND org_id = app_org_id() OFFSET 0
    ) v
  ), map AS MATERIALIZED (
    SELECT m.id, m.published_version_id, m.deleted_at, closed.ids AS closure_ids, size.ref_bytes
    FROM (SELECT DISTINCT map_id AS id FROM version) asked
    CROSS JOIN LATERAL (
      SELECT id, published_version_id, deleted_at FROM wayfinding_map
      WHERE id = asked.id AND org_id = app_org_id() OFFSET 0
    ) m
    CROSS JOIN LATERAL (
      SELECT COALESCE(array_agg(c.id), '{}') AS ids FROM wayfinding_closure c WHERE ${IN_FORCE}
    ) closed
    CROSS JOIN LATERAL (
      SELECT COALESCE(sum(length(once.key) + 3), 0)::int AS ref_bytes
      FROM (
        SELECT DISTINCT r.layer, lower(r.ref) AS key FROM ${CLOSURE_REFS} WHERE ${IN_FORCE}
      ) once
    ) size
  )
  SELECT version.id AS asset_id, map.id AS map_id,
         COALESCE(map.published_version_id = version.id, false)
           AND map.deleted_at IS NULL AND o.wayfinding_enabled AS kept,
         map.closure_ids, map.ref_bytes
  FROM version
  JOIN map ON map.id = version.map_id
  JOIN organization o ON o.id = app_org_id()
  ORDER BY version.place`;

/** The references of these closures, by map: each once in its layer, whatever its capitals. */
const CLOSED_REFS_SQL = `
  SELECT once.map_id,
         COALESCE(array_agg(once.ref ORDER BY once.key) FILTER (WHERE once.layer = 'paths'), '{}')
           AS paths,
         COALESCE(
           array_agg(once.ref ORDER BY once.key) FILTER (WHERE once.layer = 'connectors'), '{}'
         ) AS connectors
  FROM (
    SELECT c.map_id, r.layer, lower(r.ref) AS key, min(r.ref) AS ref FROM ${CLOSURE_REFS}
    WHERE c.id = ANY($1) AND c.org_id = app_org_id()
    GROUP BY c.map_id, r.layer, lower(r.ref)
  ) once
  GROUP BY once.map_id`;

/**
 * The answer for the screen `displayId` of the transaction's organisation. A map that would take
 * the body over PLAYER_CLOSURES_MAX_BYTES is left out, and a smaller one after it still goes in.
 * The sizes are read first, so the database never sends references that do not fit.
 */
export async function readClosuresFor(
  tx: OrgReadTx,
  displayId: string,
): Promise<PlayerClosuresResponse> {
  const given = await tx.query<GivenMap>(GIVEN_MAPS_SQL, [displayId], { prepared: true });
  const sent: GivenMap[] = [];
  let left = PLAYER_CLOSURES_MAX_BYTES - JSON.stringify({ maps: [] }).length;
  for (const map of given.rows) {
    const empty = { assetId: map.asset_id, kept: map.kept, paths: [], connectors: [] };
    const bytes = JSON.stringify(empty).length + 1 + map.ref_bytes;
    if (bytes > left) continue;
    left -= bytes;
    sent.push(map);
  }
  const closures = sent.flatMap((map) => map.closure_ids);
  // By their ids, and a closure's references never change: one added since the first statement
  // cannot take the body over the ceiling.
  const { rows } =
    closures.length === 0
      ? { rows: [] }
      : await tx.query<{ map_id: string; paths: string[]; connectors: string[] }>(
          CLOSED_REFS_SQL,
          [closures],
          { prepared: true },
        );
  const refs = new Map(rows.map((row) => [row.map_id, row]));
  return {
    maps: sent.map(({ asset_id: assetId, map_id: mapId, kept }) => ({
      assetId,
      kept,
      paths: refs.get(mapId)?.paths ?? [],
      connectors: refs.get(mapId)?.connectors ?? [],
    })),
  };
}
