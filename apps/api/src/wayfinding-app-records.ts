/**
 * A Wayfinding app as the push sees it (CMS-117; docs/wayfinding-plan.md section 6.5): what its
 * row names, judged again as its own routes judge it at a save, and either what the push writes
 * into manifest version 7 or the first reason it cannot (`WayfindingAppRecord` of
 * @tinnox/domain).
 *
 * - The organisation's switch first (W16): with it off nothing else is read.
 * - The map: one of the organisation's own, not deleted, with a published version. The push pins
 *   that version: its id, size and SHA-256 go into the manifest, and migration 0030's guard
 *   holds them to the stored document.
 * - The place: one of that version's public part, found by key and written as the document
 *   spells it. A place hidden by a later publish is refused here, so a hidden place's reference
 *   never reaches a screen.
 * - The link, when the app names one: a link of that map that is not revoked. Its token is read
 *   here, and only here, to make the address the screen's code says; it goes into the manifest
 *   and nowhere else: no log line, no issue's message, no audit detail.
 *
 * With `lock` (a push or a publish), the map and the link are locked FOR SHARE until the
 * transaction ends, as the app's rows are: a publish, a withdrawal, a deletion or a revocation,
 * which update those rows, wait for the push, so the version pinned and the link shown are the
 * ones that held when the publication was written.
 */
import {
  WayfindingScreenSettingsSchema,
  wayfindingLinkAddress,
  type WayfindingScreenSettings,
} from '@tinnox/contracts';
import { sql, type OrgReadTx } from '@tinnox/db';
import type { WayfindingAppRecord } from '@tinnox/domain';
import type { LockOn } from './publishing.ts';
import { publicPlaces } from './wayfinding-places.ts';
import { wayfindingSwitchedOn } from './wayfinding-switch.ts';

const FOR_SHARE = sql`FOR SHARE`;
const NO_LOCK = sql``;

type Resolved = WayfindingAppRecord['resolved'];

/**
 * One app judged against what the push read for it, in this order: the published version of its
 * map (none for a map that is deleted, withdrawn or not the organisation's), its place, and its
 * link when it names one (none for a revoked one). The first that fails is its problem.
 */
function resolve(
  settings: WayfindingScreenSettings,
  version: { readonly id: string; readonly bytes: number; readonly sha256: string } | undefined,
  placeOf: (versionId: string, hereRef: string) => string | null,
  link: { readonly map_id: string; readonly token: string } | undefined,
  mapOrigin: string | null,
): Resolved {
  if (version === undefined) return { ok: false, problem: 'map_unavailable' };
  const hereRef = placeOf(version.id, settings.hereRef);
  if (hereRef === null) return { ok: false, problem: 'place_hidden' };
  let code: string | null = null;
  if (settings.linkId !== null) {
    // A link of another map, a revoked one, or an environment with no map host to name.
    if (link === undefined || link.map_id !== settings.mapId || mapOrigin === null) {
      return { ok: false, problem: 'link_unavailable' };
    }
    code = wayfindingLinkAddress(mapOrigin, link.token);
  }
  return {
    ok: true,
    map: { assetId: version.id, bytes: version.bytes, sha256: version.sha256 },
    hereRef,
    facingDegrees: settings.facingDegrees,
    categories: settings.categories,
    code,
    // No key at all with touch off: the item is then what it was before the setting existed.
    ...(settings.touch === null ? {} : { touch: settings.touch }),
  };
}

/**
 * The records of the given app rows of the type `wayfinding`, keyed by id. A row whose stored
 * settings no longer parse is left out, so it surfaces as `app_missing`, as any app's does.
 */
export async function loadWayfindingAppRecords<T extends OrgReadTx>(
  tx: T,
  rows: readonly { readonly id: string; readonly settings: unknown }[],
  lock: LockOn<T>,
  mapOrigin: string | null,
): Promise<WayfindingAppRecord[]> {
  const apps: { id: string; settings: WayfindingScreenSettings }[] = [];
  for (const row of rows) {
    const settings = WayfindingScreenSettingsSchema.safeParse(row.settings);
    if (settings.success) apps.push({ id: row.id, settings: settings.data });
  }
  if (apps.length === 0) return [];
  const record = (id: string, resolved: Resolved): WayfindingAppRecord => ({
    id,
    wayfinding: true,
    resolved,
  });
  if (!(await wayfindingSwitchedOn(tx))) {
    return apps.map((app) => record(app.id, { ok: false, problem: 'not_enabled' }));
  }

  const maps = await tx.query<{ id: string; published_version_id: string | null }>(
    `SELECT id, published_version_id FROM wayfinding_map
     WHERE org_id = app_org_id() AND id = ANY($1::uuid[]) AND deleted_at IS NULL
     ${lock ? FOR_SHARE : NO_LOCK}`,
    [[...new Set(apps.map((app) => app.settings.mapId))]],
  );
  const versionOfMap = new Map(maps.rows.map((map) => [map.id, map.published_version_id]));
  const versionIds = [...new Set(maps.rows.flatMap((m) => m.published_version_id ?? []))];
  const versions = await tx.query<{ id: string; bytes: number; sha256: string }>(
    `SELECT id, public_bytes AS bytes, encode(public_sha256, 'hex') AS sha256
     FROM wayfinding_map_version
     WHERE org_id = app_org_id() AND id = ANY($1::uuid[]) AND published`,
    [versionIds],
  );
  const versionById = new Map(versions.rows.map((version) => [version.id, version]));

  const linkIds = [...new Set(apps.flatMap((app) => app.settings.linkId ?? []))];
  const links =
    linkIds.length === 0
      ? []
      : (
          await tx.query<{ id: string; map_id: string; token: string }>(
            `SELECT id, map_id, token FROM wayfinding_link
             WHERE org_id = app_org_id() AND id = ANY($1::uuid[]) AND revoked_at IS NULL
             ${lock ? FOR_SHARE : NO_LOCK}`,
            [linkIds],
          )
        ).rows;
  const linkById = new Map(links.map((link) => [link.id, link]));

  // The places the apps stand at, one read per version: the public document is parsed in the
  // database once, however many apps stand on that map.
  const wanted = new Map<string, string[]>();
  for (const { settings } of apps) {
    const versionId = versionOfMap.get(settings.mapId) ?? null;
    if (versionId === null || !versionById.has(versionId)) continue;
    wanted.set(versionId, [...(wanted.get(versionId) ?? []), settings.hereRef]);
  }
  const places = new Map<string, (ref: string) => string | null>();
  for (const [versionId, refs] of wanted) {
    places.set(versionId, await publicPlaces(tx, versionId, refs));
  }
  const placeOf = (versionId: string, hereRef: string): string | null =>
    places.get(versionId)?.(hereRef) ?? null;

  return apps.map(({ id, settings }) => {
    const versionId = versionOfMap.get(settings.mapId) ?? null;
    const version = versionId === null ? undefined : versionById.get(versionId);
    const link = settings.linkId === null ? undefined : linkById.get(settings.linkId);
    return record(id, resolve(settings, version, placeOf, link, mapOrigin));
  });
}
