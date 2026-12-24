/**
 * A map's history in the portal (CMS-155; docs/wayfinding-plan.md section 9, step 5.3): what a
 * version has that the published one has not, in counts, and what publishing it means for links,
 * Wayfinding apps and shared addresses. Pure functions, no DOM.
 */
import {
  parseWayfindingMapV2,
  WAYFINDING_V2_LAYERS,
  wayfindingRefKey,
  type WayfindingAppDto,
  type WayfindingLinkDto,
  type WayfindingMapV2,
} from '@tinnox/contracts';
import { compareWayfindingMaps, type WayfindingLayerDifference } from '@tinnox/domain';
import { LAYER_LABELS, type PublicPlace } from './wayfinding.ts';

/**
 * A stored document as a map. Read by the format's own parse, not by the checker: a version an
 * older checker passed can still be compared and downloaded.
 */
export function storedMap(value: unknown): WayfindingMapV2 {
  const parsed = parseWayfindingMapV2(value, { maxIssues: 1 });
  if (!parsed.ok) throw new Error('This version could not be read as a map.');
  return parsed.map;
}

/** One layer that differs: "Places", with "3 added", "1 now hidden" and so on. */
export interface LayerChanges {
  readonly layer: string;
  readonly changes: readonly string[];
}

const CHANGE_WORDS: readonly (readonly [keyof WayfindingLayerDifference, string])[] = [
  ['added', 'added'],
  ['removed', 'removed'],
  ['renamed', 'renamed'],
  ['nowHidden', 'now hidden'],
  ['nowPublic', 'now public'],
  ['changed', 'changed in another way'],
];

/** What `version` has added, lost and changed against `published`; empty for the same map. */
export function versionDifference(
  published: WayfindingMapV2,
  version: WayfindingMapV2,
): LayerChanges[] {
  const difference = compareWayfindingMaps(published, version);
  return WAYFINDING_V2_LAYERS.map((layer) => ({
    layer: LAYER_LABELS[layer],
    changes: CHANGE_WORDS.filter(([kind]) => difference[layer][kind] > 0).map(
      ([kind, words]) => `${String(difference[layer][kind])} ${words}`,
    ),
  })).filter((line) => line.changes.length > 0);
}

/** What a publish leaves without the place it names. */
export interface PublishEffects {
  /** Active links that start at a place the version does not show: the publish is refused. */
  readonly links: readonly WayfindingLinkDto[];
  /** Wayfinding apps of the map that stand at such a place: their next push is refused. */
  readonly apps: readonly WayfindingAppDto[];
  /** Places visitors can find now and could not on the version. */
  readonly lostPlaces: readonly PublicPlace[];
}

export function publishEffects({
  mapId,
  places,
  publishedPlaces,
  links,
  apps,
}: {
  readonly mapId: string;
  /** The places visitors see on the version. */
  readonly places: readonly PublicPlace[];
  /** The places visitors see now; empty while nothing is published. */
  readonly publishedPlaces: readonly PublicPlace[];
  readonly links: readonly WayfindingLinkDto[];
  readonly apps: readonly WayfindingAppDto[];
}): PublishEffects {
  const shown = new Set(places.map((place) => wayfindingRefKey(place.ref)));
  const lacks = (ref: string): boolean => !shown.has(wayfindingRefKey(ref));
  return {
    links: links.filter(
      (link) => link.revokedAt === null && link.startRef !== null && lacks(link.startRef),
    ),
    apps: apps.filter((app) => app.mapId === mapId && lacks(app.hereRef)),
    lostPlaces: publishedPlaces.filter((place) => lacks(place.ref)),
  };
}
