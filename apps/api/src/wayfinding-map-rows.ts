/**
 * What the routes that write to a wayfinding map share (routes/wayfinding.ts and
 * routes/wayfinding-closures.ts): the lock of a map that is not deleted, and the read before a
 * check in a worker. Outside routes/, since no route file imports another (decision D6).
 */
import type { OrgReadTx, OrgTx } from '@tinnox/db';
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

/**
 * The read before a check: the read-only rule, the switch and the map, in that order, on a read
 * of their own before any worker starts, so a request the write would refuse first is refused
 * here first, with the same answer for every id. The write repeats all three.
 */
export async function preCheck(ctx: AppContext, tx: OrgReadTx, mapId: string): Promise<void> {
  await assertLicenceAllows(tx, 'active', ctx.now());
  await requireSwitchedOn(tx);
  const map = await tx.query(
    'SELECT 1 FROM wayfinding_map WHERE id = $1 AND org_id = app_org_id() AND deleted_at IS NULL',
    [mapId],
  );
  if (map.rowCount !== 1) throw notFound(MAP);
}
