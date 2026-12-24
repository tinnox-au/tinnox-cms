/**
 * What the routes that write to a wayfinding map share (routes/wayfinding.ts and
 * routes/wayfinding-closures.ts): the lock of a map that is not deleted, its closures and
 * whether a version opens them, and the read before a check in a worker. Outside routes/, since no route file imports another (decision D6).
 */
import { wayfindingRefKey } from '@tinnox/contracts';
import type { OrgReadTx, OrgTx } from '@tinnox/db';
import type { WayfindingSameWays } from '@tinnox/domain';
import { assertLicenceAllows } from './auth/permissions.ts';
import type { AppContext } from './context.ts';
import { found, notFound } from './errors.ts';
import { requireSwitchedOn } from './wayfinding-switch.ts';

const MAP = 'The map';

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
