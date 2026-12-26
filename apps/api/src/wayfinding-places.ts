/**
 * The places of a published map version's public part, found by reference (CMS-116, CMS-117):
 * what a link may start at and a screen may stand at. A link's starting place and a screen's
 * place go to visitors as stored, so both must be places the published version shows; the
 * Wayfinding app's routes judge that at a save and the push judges it again. Outside routes/,
 * since they share it (decision D6).
 */
import { wayfindingRefKey } from '@tinnox/contracts';
import type { OrgReadTx } from '@tinnox/db';

/**
 * Finds `refs` among the places of the version's public document, each by its key
 * (`wayfindingRefKey`), and gives the reference as the document spells it, or null for one it
 * does not show: a hidden place, like one that never was. The document is parsed in the
 * database, once for all of them. References are ASCII, so `lower` is `wayfindingRefKey`.
 */
export async function publicPlaces(
  tx: OrgReadTx,
  versionId: string,
  refs: readonly string[],
): Promise<(ref: string) => string | null> {
  const { rows } = await tx.query<{ ref: string }>(
    `SELECT f -> 'properties' ->> 'ref' AS ref
     FROM wayfinding_map_version v
     CROSS JOIN LATERAL jsonb_array_elements(
       convert_from(v.public_document, 'UTF8')::jsonb -> 'places' -> 'features') f
     WHERE v.id = $1 AND v.org_id = app_org_id()
       AND lower(f -> 'properties' ->> 'ref') = ANY($2::text[])`,
    [versionId, refs.map(wayfindingRefKey)],
  );
  const shown = new Map(rows.map(({ ref }) => [wayfindingRefKey(ref), ref]));
  return (ref) => shown.get(wayfindingRefKey(ref)) ?? null;
}
