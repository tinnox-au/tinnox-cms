/**
 * The rows of a wayfinding map and what the routes that write to one share
 * (routes/wayfinding.ts, its publish in ./wayfinding-publish.ts and
 * routes/wayfinding-closures.ts): how a map, a version and a link are read and answered, the lock
 * of a map that is not deleted, its closures and whether a version opens them, and the read
 * before a check in a worker. Outside routes/, since no route file imports another (decision D6).
 */
import {
  WayfindingPublishConfirmationSchema,
  WayfindingVersionStatusSchema,
  wayfindingLinkAddress,
  wayfindingRefKey,
  type WayfindingLinkDto,
  type WayfindingMapDto,
  type WayfindingVersionDto,
} from '@tinnox/contracts';
import type { OrgReadTx, OrgTx } from '@tinnox/db';
import type { WayfindingSameWays } from '@tinnox/domain';
import { assertLicenceAllows } from './auth/permissions.ts';
import type { AppContext } from './context.ts';
import { bigintToNumber, iso, isoOrNull } from './db-helpers.ts';
import { found, notFound } from './errors.ts';
import { requireSwitchedOn } from './wayfinding-switch.ts';

const MAP = 'The map';

export interface MapRow {
  id: string;
  name: string;
  public_title: string;
  site_id: string | null;
  published_version_id: string | null;
  created_at: Date;
  updated_at: Date;
  version_count: number;
  active_link_count: number;
}

/** Select list for `wayfinding_map m`. */
export const MAP_COLUMNS = `m.id, m.name, m.public_title, m.site_id, m.published_version_id,
  m.created_at, m.updated_at,
  (SELECT count(*)::int FROM wayfinding_map_version v
   WHERE v.map_id = m.id AND v.org_id = m.org_id) AS version_count,
  (SELECT count(*)::int FROM wayfinding_link l
   WHERE l.map_id = m.id AND l.org_id = m.org_id AND l.revoked_at IS NULL) AS active_link_count`;

export function toMapDto(row: MapRow): WayfindingMapDto {
  return {
    id: row.id,
    name: row.name,
    publicTitle: row.public_title,
    siteId: row.site_id,
    publishedVersionId: row.published_version_id,
    versionCount: row.version_count,
    activeLinkCount: row.active_link_count,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

/** One map that is not deleted, or null (another organisation's reads as never issued). */
export async function loadMap(tx: OrgReadTx, id: string): Promise<WayfindingMapDto | null> {
  const { rows } = await tx.query<MapRow>(
    `SELECT ${MAP_COLUMNS} FROM wayfinding_map m
     WHERE m.id = $1 AND m.org_id = app_org_id() AND m.deleted_at IS NULL`,
    [id],
  );
  const row = rows[0];
  return row === undefined ? null : toMapDto(row);
}

export interface VersionRow {
  id: string;
  map_id: string;
  status: string;
  checker_version: number;
  warning_codes: string[];
  document_sha256: string;
  document_bytes: number;
  imported_at: Date;
  imported_by: string;
  published_at: Date | null;
  published_by: string | null;
  publish_confirmation: string | null;
  public_sha256: string | null;
  public_bytes: number | null;
}

/**
 * Select list for `wayfinding_map_version v` joined to its map `m`: every column but the two
 * documents, which no list reads.
 */
export const VERSION_COLUMNS = `v.id, v.map_id,
  CASE WHEN v.published_at IS NULL THEN 'draft'
       WHEN v.id = m.published_version_id THEN 'published'
       ELSE 'earlier' END AS status,
  v.checker_version, v.warning_codes, encode(v.document_sha256, 'hex') AS document_sha256,
  v.document_bytes, v.imported_at, v.imported_by, v.published_at, v.published_by,
  v.publish_confirmation, encode(v.public_sha256, 'hex') AS public_sha256, v.public_bytes`;

interface LastPublish {
  readonly occurred_at: Date;
  readonly actor_id: string;
}

/**
 * The last successful publish of each version of a map, by the version's id. A version's row
 * keeps its first publish and never changes (0027), so the last is read from the audit row each
 * publish commits with. A version whose row retention has removed is not in the answer: its own
 * columns are what is left.
 */
export async function lastPublishes(
  tx: OrgReadTx,
  mapId: string,
): Promise<Map<string, LastPublish>> {
  const { rows } = await tx.query<LastPublish & { readonly version_id: string }>(
    `SELECT DISTINCT ON (detail ->> 'versionId')
            detail ->> 'versionId' AS version_id, occurred_at, actor_id
     FROM audit_event
     WHERE org_id = app_org_id() AND category = 'wayfinding'
       AND action = 'wayfinding.publish' AND result = 'success' AND object_id = $1::text
     ORDER BY detail ->> 'versionId', id DESC`,
    [mapId],
  );
  return new Map(rows.map((row) => [row.version_id, row]));
}

/** A version visitors saw, and when it was published last. */
export interface SeenVersion {
  readonly versionId: string;
  readonly publishedAt: Date;
}

/**
 * The version a publish is compared with: the published one, or while the map is withdrawn the one
 * published last; null when none ever was. The portal finds it the same way, in the versions list.
 */
export async function seenVersion(
  tx: OrgReadTx,
  mapId: string,
  publishedVersionId: string | null,
): Promise<SeenVersion | null> {
  const { rows } = await tx.query<{ id: string; published_at: Date }>(
    `SELECT id, published_at FROM wayfinding_map_version
     WHERE map_id = $1 AND org_id = app_org_id() AND published_at IS NOT NULL
       AND ($2::uuid IS NULL OR id = $2)`,
    [mapId, publishedVersionId],
  );
  const last = await lastPublishes(tx, mapId);
  return rows
    .map(({ id, published_at }) => ({
      versionId: id,
      publishedAt: last.get(id)?.occurred_at ?? published_at,
    }))
    .reduce<SeenVersion | null>(
      (latest, one) => (latest === null || one.publishedAt > latest.publishedAt ? one : latest),
      null,
    );
}

export function toVersionDto(row: VersionRow): WayfindingVersionDto {
  return {
    id: row.id,
    mapId: row.map_id,
    status: WayfindingVersionStatusSchema.parse(row.status),
    checkerVersion: row.checker_version,
    warningCodes: row.warning_codes,
    documentSha256: row.document_sha256,
    documentBytes: row.document_bytes,
    importedAt: iso(row.imported_at),
    importedBy: row.imported_by,
    publishedAt: isoOrNull(row.published_at),
    publishedBy: row.published_by,
    publishConfirmation:
      row.publish_confirmation === null
        ? null
        : WayfindingPublishConfirmationSchema.parse(row.publish_confirmation),
    publicSha256: row.public_sha256,
    publicBytes: row.public_bytes,
  };
}

export interface LinkRow {
  id: string;
  map_id: string;
  label: string;
  start_ref: string | null;
  token: string;
  created_at: Date;
  created_by: string;
  revoked_at: Date | null;
  revoked_by: string | null;
  opens: string;
}

/**
 * Select list for `wayfinding_link l`. The opens of the last 30 days by the database's calendar;
 * the counting job keeps each day by the map's site (step 2.3), so a day at either end may be cut.
 */
export const LINK_COLUMNS = `l.id, l.map_id, l.label, l.start_ref, l.token, l.created_at, l.created_by,
  l.revoked_at, l.revoked_by,
  (SELECT coalesce(sum(d.opens), 0)::bigint FROM wayfinding_link_day d
   WHERE d.org_id = l.org_id AND d.link_id = l.id AND d.day > current_date - 30) AS opens`;

export function toLinkDto(ctx: AppContext, row: LinkRow): WayfindingLinkDto {
  const { mapOrigin } = ctx.config;
  return {
    id: row.id,
    mapId: row.map_id,
    label: row.label,
    startRef: row.start_ref,
    token: row.token,
    address: mapOrigin === null ? null : wayfindingLinkAddress(mapOrigin, row.token),
    createdAt: iso(row.created_at),
    createdBy: row.created_by,
    revokedAt: isoOrNull(row.revoked_at),
    revokedBy: row.revoked_by,
    opensLast30Days: bigintToNumber(row.opens),
  };
}

export async function loadLink(
  ctx: AppContext,
  tx: OrgReadTx,
  id: string,
): Promise<WayfindingLinkDto> {
  const { rows } = await tx.query<LinkRow>(
    `SELECT ${LINK_COLUMNS} FROM wayfinding_link l WHERE l.id = $1 AND l.org_id = app_org_id()`,
    [id],
  );
  const row = rows[0];
  if (row === undefined) throw new Error('a link just written is not visible');
  return toLinkDto(ctx, row);
}

/**
 * Locks a map that is not deleted until the transaction ends, or answers 404. `FOR SHARE` for a
 * write that adds a version or a link (a deletion, which updates the row, waits for it, so
 * nothing is added to a map deleted meanwhile); `FOR UPDATE` for a write of the map itself.
 */
export async function lockLiveMap(
  tx: OrgTx,
  id: string,
  mode: 'share' | 'update',
): Promise<{ published_version_id: string | null }> {
  const { rows } = await tx.query<{ published_version_id: string | null }>(
    mode === 'share'
      ? `SELECT published_version_id FROM wayfinding_map
         WHERE id = $1 AND org_id = app_org_id() AND deleted_at IS NULL FOR SHARE`
      : `SELECT published_version_id FROM wayfinding_map
         WHERE id = $1 AND org_id = app_org_id() AND deleted_at IS NULL FOR UPDATE`,
    [id],
  );
  return found(rows[0], MAP);
}

/** The closures `c` that are in force or still to come, by the database's clock. */
export const IS_OPEN_CLOSURE = 'c.cleared_at IS NULL AND c.ends_at > now()';

/**
 * The map's closures in force or to come, and whether each closes something that does not stand
 * unchanged on its next public part (`same`): published, the closure would close nothing there, or
 * not all it did. Decided by a publish under the map's update lock, which excludes every add.
 */
export async function openClosures(
  tx: OrgReadTx,
  mapId: string,
  same: WayfindingSameWays,
): Promise<{ readonly id: string; readonly reopened: boolean }[]> {
  const { rows } = await tx.query<{ id: string; path_refs: string[]; connector_refs: string[] }>(
    `SELECT c.id, c.path_refs, c.connector_refs FROM wayfinding_closure c
     WHERE c.map_id = $1 AND c.org_id = app_org_id() AND ${IS_OPEN_CLOSURE}
     ORDER BY c.starts_at, c.id`,
    [mapId],
  );
  const changed = (refs: readonly string[], keys: readonly string[]) => {
    const kept = new Set(keys);
    return refs.some((ref) => !kept.has(wayfindingRefKey(ref)));
  };
  return rows.map((row) => ({
    id: row.id,
    reopened: changed(row.path_refs, same.paths) || changed(row.connector_refs, same.connectors),
  }));
}

/**
 * The read before a check: the read-only rule, the switch and the map, in that order, on a read
 * of their own before any worker starts, so a request the write would refuse first is refused
 * here first, with the same answer for every id. The write repeats all three.
 */
export async function preCheck(
  ctx: AppContext,
  tx: OrgReadTx,
  mapId: string,
  licence: 'active' | 'always' = 'active',
): Promise<void> {
  await assertLicenceAllows(tx, licence, ctx.now());
  await requireSwitchedOn(tx);
  const map = await tx.query(
    'SELECT 1 FROM wayfinding_map WHERE id = $1 AND org_id = app_org_id() AND deleted_at IS NULL',
    [mapId],
  );
  if (map.rowCount !== 1) throw notFound(MAP);
}
