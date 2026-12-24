import {
  WAYFINDING_FORMAT_V2,
  type WayfindingCoordinate,
  type WayfindingLayerV2,
  type WayfindingMapV2,
} from '@tinnox/contracts';
import {
  assertCheckedWayfindingMap,
  type CheckedWayfindingMap,
  type DeepReadonly,
} from './wayfinding-checked.ts';

// The public part of a map: what a visitor's phone and a kiosk are given.
//
// An organisation's map holds features that must never be published (`audience: hidden`): a
// plant room, a cash office, a path through a restricted area. The public document is the map
// with those left out, and nothing else changed but a place's opening hours:
//
// - every hidden level, building, area, place, path and connector is left out;
// - a public connector loses the levels that are hidden, each with its point, and is left out
//   itself when fewer than two public levels remain (a lift between the public ground floor and
//   a hidden plant floor joins nothing a visitor may see);
// - a place loses its `hours`: a player released before the format had them (step 5.1) reads a
//   map strictly and would show none that holds them. Showing them is a decision of its own;
// - what is kept is copied, in the order it was in, with the references it had.
//
// Nothing of a hidden feature is in the result: not its reference, its name or its coordinates.
// The format's own rules (wayfinding-v2.ts) see to it that what is kept names only what is
// kept: everything on a hidden level is hidden, and a public level's building is public.
//
// ONE implementation. The format 2 checker (wayfinding-check-v2.ts) calls
// `wayfindingPublicPart` on every map it checks and runs every check again on the result, so a
// map is accepted only when its public part is itself a map the checker accepts. Publishing
// (phase 2) calls `deriveWayfindingPublicMap` on the checked map and gets the very document
// that was checked.

/** The public part of a document, and where each of its features stood in the document. */
export interface WayfindingPublicPart {
  readonly map: WayfindingMapV2;
  /** For each layer, the index in the whole document of each feature kept, in order. */
  readonly origin: Readonly<Record<WayfindingLayerV2, readonly number[]>>;
}

const pointCopy = (point: Readonly<WayfindingCoordinate>): WayfindingCoordinate => [
  point[0],
  point[1],
];
const ringsCopy = (rings: DeepReadonly<WayfindingCoordinate[][]>): WayfindingCoordinate[][] =>
  rings.map((ring) => ring.map(pointCopy));

/**
 * The public part of `map`, as a document of its own that shares nothing with `map`; null when
 * no document is left, because the map has no public level, no public place or no public path.
 *
 * `map` is a document that parses (`parseWayfindingMapV2`). Pure, and linear in its size.
 */
export function wayfindingPublicPart(
  map: DeepReadonly<WayfindingMapV2>,
): WayfindingPublicPart | null {
  const origin: Record<WayfindingLayerV2, number[]> = {
    levels: [],
    buildings: [],
    areas: [],
    places: [],
    paths: [],
    connectors: [],
  };
  const publicLevels = new Set<string>();
  const levels = map.levels.features.flatMap(({ geometry, properties }, n) => {
    if (properties.audience !== 'public') return [];
    publicLevels.add(properties.ref);
    origin.levels.push(n);
    return [
      {
        type: 'Feature' as const,
        geometry: { type: 'Polygon' as const, coordinates: ringsCopy(geometry.coordinates) },
        properties: { ...properties },
      },
    ];
  });
  const buildings = map.buildings.features.flatMap(({ geometry, properties }, n) => {
    if (properties.audience !== 'public') return [];
    origin.buildings.push(n);
    return [
      {
        type: 'Feature' as const,
        geometry: { type: 'Polygon' as const, coordinates: ringsCopy(geometry.coordinates) },
        properties: { ...properties },
      },
    ];
  });
  // The format puts nothing public on a hidden level; the level is asked all the same, so that
  // nothing on a hidden level leaves this function whatever it was given.
  const kept = (properties: { readonly audience: string; readonly level: string }) =>
    properties.audience === 'public' && publicLevels.has(properties.level);
  const areas = map.areas.features.flatMap(({ geometry, properties }, n) => {
    if (!kept(properties)) return [];
    origin.areas.push(n);
    return [
      {
        type: 'Feature' as const,
        geometry: { type: 'Polygon' as const, coordinates: ringsCopy(geometry.coordinates) },
        properties: { ...properties },
      },
    ];
  });
  const places = map.places.features.flatMap(({ geometry, properties }, n) => {
    if (!kept(properties)) return [];
    origin.places.push(n);
    const { hours: _hours, ...shown } = properties;
    return [
      {
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: pointCopy(geometry.coordinates) },
        properties: shown,
      },
    ];
  });
  const paths = map.paths.features.flatMap(({ geometry, properties }, n) => {
    if (!kept(properties)) return [];
    origin.paths.push(n);
    return [
      {
        type: 'Feature' as const,
        geometry: {
          type: 'LineString' as const,
          coordinates: geometry.coordinates.map(pointCopy),
        },
        properties: { ...properties },
      },
    ];
  });
  const connectors = map.connectors.features.flatMap(({ geometry, properties }, n) => {
    if (properties.audience !== 'public') return [];
    const joined = properties.levels.flatMap((level, entry) => {
      const point = geometry.coordinates[entry];
      return publicLevels.has(level) && point !== undefined ? [{ level, point }] : [];
    });
    if (joined.length < 2) return [];
    origin.connectors.push(n);
    return [
      {
        type: 'Feature' as const,
        geometry: {
          type: 'MultiPoint' as const,
          coordinates: joined.map(({ point }) => pointCopy(point)),
        },
        properties: { ...properties, levels: joined.map(({ level }) => level) },
      },
    ];
  });
  if (levels.length === 0 || places.length === 0 || paths.length === 0) return null;
  const collection = <Feature>(features: Feature[]) => ({
    type: 'FeatureCollection' as const,
    features,
  });
  return {
    map: {
      format: WAYFINDING_FORMAT_V2,
      levels: collection(levels),
      buildings: collection(buildings),
      areas: collection(areas),
      places: collection(places),
      paths: collection(paths),
      connectors: collection(connectors),
    },
    origin,
  };
}

/**
 * The public document of a checked map: the document to publish. It is a document of its own
 * (not frozen, sharing nothing with the checked map), and it passes the checker: the checker
 * accepted `checked` only after checking this very document.
 *
 * Pure. A map with nothing hidden gives a copy of itself, without its places' opening hours.
 */
export function deriveWayfindingPublicMap(checked: CheckedWayfindingMap): WayfindingMapV2 {
  assertCheckedWayfindingMap(checked);
  const part = wayfindingPublicPart(checked.map);
  if (part === null) {
    // The checker refuses a map with no public part (`nothing_public`).
    throw new Error('unreachable: a checked wayfinding map has a public part');
  }
  return part.map;
}
