import {
  WAYFINDING_FORMAT_V2,
  WAYFINDING_V2_LIMITS,
  wayfindingPlaceNameKey,
  type WayfindingCoordinate,
  type WayfindingMap,
  type WayfindingMapV2,
} from '@tinnox/contracts';
import { localFrame, roundCoordinate } from './wayfinding-metres.ts';

// Format 1 to format 2. A format 1 map (stage 1A) is one outdoor site of roads, places and
// areas; in format 2 that is one outdoor level whose paths are for vehicles. Nothing is lost:
// every road, place and area is there with its geometry, name and flags, in the same order.
//
// The result is a format 2 document and no more: it has not been through the format 2 checker,
// and nothing routes on it until it has (wayfinding-checked.ts).

/** The one level a format 1 map becomes, and how its features are referred to. */
export const WAYFINDING_FORMAT1_LEVEL = Object.freeze({
  ref: 'ground',
  name: 'Ground',
  shortName: 'G',
  /** IMDF's ordinal of the lowest level with access from the ground. */
  ordinal: 0,
  /**
   * How far the level's outline reaches past the outermost coordinate of the map, in metres;
   * less where the map is so large that the outline would pass the site's size limit.
   */
  marginM: 50,
});

/** The longest reference made from a name, before a hash or a number is added. */
const MAX_REF_FROM_NAME = 48;

/** A name as a reference: "Dock 1" is `dock-1`, "Café Élan" is `cafe-elan`. Empty for no letters. */
function refFromName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_REF_FROM_NAME)
    .replace(/-+$/, '');
}

/**
 * Eight characters of 0-9 and a-z that depend on `text` alone (41 bits of the cyrb53 hash): the
 * same text gives the same characters on every device, and two texts almost never the same.
 */
function shortHash(text: string): string {
  let [h1, h2] = [0xdeadbeef, 0x41c6ce57];
  for (let n = 0; n < text.length; n += 1) {
    const code = text.charCodeAt(n);
    h1 = Math.imul(h1 ^ code, 2_654_435_761);
    h2 = Math.imul(h2 ^ code, 1_597_334_677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2_246_822_507) ^ Math.imul(h2 ^ (h2 >>> 13), 3_266_489_909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2_246_822_507) ^ Math.imul(h1 ^ (h1 >>> 13), 3_266_489_909);
  const value = 4_294_967_296 * (2_097_151 & h2) + (h1 >>> 0);
  return (value % 36 ** 8).toString(36).padStart(8, '0');
}

/** What a reference is made from: a feature's name, and its coordinates as text. */
interface Referred {
  readonly name: string | null;
  readonly shape: string;
}

function tally(values: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
}

/**
 * A reference for each feature of one layer, made from the feature itself and never from its
 * position in the file, so that adding, removing or reordering other features leaves it alone:
 *
 * - a name no other feature's name reduces to the same letters as: the name as a reference
 *   (`dock-1`);
 * - a name that shares its letters with another's, or has none a reference can hold: those
 *   letters (or `fallback`) and a hash of the name as names are compared;
 * - no name: `fallback` and a hash of the coordinates;
 * - the same name twice (two areas called "Shed"): the name's letters and a hash of the name
 *   and the coordinates together.
 *
 * What still moves a reference: a feature added later whose name reduces to the same letters
 * turns the earlier one's plain reference into the hashed form (`dock-1` into `dock-1-k3x09a2m`),
 * and a second feature of the same name turns the first one's hash into the one with its
 * coordinates. Renaming a feature, or moving an unnamed one, changes its own reference.
 *
 * Two features alike in name and coordinates cannot be told apart at all: only there, and where
 * a made-up reference happens to equal another feature's, a number is added in file order.
 */
function mintRefs(features: readonly Referred[], fallback: string): string[] {
  const letters = features.map(({ name }) => (name === null ? '' : refFromName(name)));
  const sharing = tally(letters);
  const byName = features.map(({ name, shape }, n) => {
    const own = letters[n] ?? '';
    if (name === null) return `${fallback}-${shortHash(shape)}`;
    if (own !== '' && sharing.get(own) === 1) return own;
    return `${own === '' ? fallback : own}-${shortHash(wayfindingPlaceNameKey(name))}`;
  });
  const sameName = tally(byName);
  const byShape = byName.map((ref, n) => {
    const feature = features[n];
    if (sameName.get(ref) === 1 || feature === undefined || feature.name === null) return ref;
    const own = letters[n] ?? '';
    const told = shortHash(`${wayfindingPlaceNameKey(feature.name)}\n${feature.shape}`);
    return `${own === '' ? fallback : own}-${told}`;
  });
  const taken = new Set<string>();
  return byShape.map((ref) => {
    let unique = ref;
    for (let n = 2; taken.has(unique); n += 1) unique = `${ref}-${n}`;
    taken.add(unique);
    return unique;
  });
}

/** The outline of the level: the box around every coordinate of the map, and a margin. */
function outline(map: WayfindingMap): WayfindingCoordinate[] {
  let [west, east, south, north] = [Infinity, -Infinity, Infinity, -Infinity];
  const take = (point: WayfindingCoordinate) => {
    west = Math.min(west, point[0]);
    east = Math.max(east, point[0]);
    south = Math.min(south, point[1]);
    north = Math.max(north, point[1]);
  };
  for (const road of map.roads.features) road.geometry.coordinates.forEach(take);
  for (const place of map.places.features) take(place.geometry.coordinates);
  for (const area of map.areas.features) {
    for (const points of area.geometry.coordinates) points.forEach(take);
  }
  const frame = localFrame({ lon: (west + east) / 2, lat: (south + north) / 2 });
  // The outline is part of the map, so it counts towards the site's size: on a map close to the
  // limit the margin is what is left of the limit, less half a metre for the rounding.
  const marginM = (spanM: number) =>
    Math.max(
      0,
      Math.min(
        WAYFINDING_FORMAT1_LEVEL.marginM,
        (WAYFINDING_V2_LIMITS.maxSiteSpanM - spanM) / 2 - 0.5,
      ),
    );
  const lonMargin = marginM((east - west) * frame.metresPerLon) / frame.metresPerLon;
  const latMargin = marginM((north - south) * frame.metresPerLat) / frame.metresPerLat;
  const lon = (value: number) => roundCoordinate(Math.min(180, Math.max(-180, value)));
  const lat = (value: number) =>
    roundCoordinate(
      Math.min(
        WAYFINDING_V2_LIMITS.maxLatitude,
        Math.max(-WAYFINDING_V2_LIMITS.maxLatitude, value),
      ),
    );
  const [w, e] = [lon(west - lonMargin), lon(east + lonMargin)];
  const [s, n] = [lat(south - latMargin), lat(north + latMargin)];
  // Counter-clockwise, as RFC 7946 asks of an outer ring.
  return [
    [w, s],
    [e, s],
    [e, n],
    [w, n],
    [w, s],
  ];
}

/**
 * The format 2 document of a format 1 map that `checkWayfindingImport` returned.
 *
 * - One level, `ground`: outdoors, ordinal 0, belonging to no building. Its outline is the box
 *   around the whole map with a margin of `marginM`, less where the site's size limit is near.
 * - Each road is a path for vehicles on that level, with its name and `max_height_m`; a one-way
 *   road is one-way for `vehicles`. It has no reference: a road of format 1 has nothing stable
 *   to be called by, and a closure must never land on another road because the file's order
 *   changed.
 * - Each place and each area keeps its name and kind, and gets a reference made from itself
 *   (`mintRefs`), never from its position in the file.
 * - Everything is `public`: format 1 has nothing hidden. No buildings and no connectors.
 */
export function convertWayfindingFormat1(map: WayfindingMap): WayfindingMapV2 {
  const level = WAYFINDING_FORMAT1_LEVEL.ref;
  const referred = (feature: {
    properties: { name: string | null };
    geometry: { coordinates: unknown };
  }): Referred => ({
    name: feature.properties.name,
    shape: JSON.stringify(feature.geometry.coordinates),
  });
  const placeRefs = mintRefs(map.places.features.map(referred), 'place');
  const areaRefs = mintRefs(map.areas.features.map(referred), 'area');
  return {
    format: WAYFINDING_FORMAT_V2,
    levels: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Polygon', coordinates: [outline(map)] },
          properties: {
            ref: level,
            ordinal: WAYFINDING_FORMAT1_LEVEL.ordinal,
            name: WAYFINDING_FORMAT1_LEVEL.name,
            short_name: WAYFINDING_FORMAT1_LEVEL.shortName,
            building: null,
            outdoor: true,
            audience: 'public',
          },
        },
      ],
    },
    buildings: { type: 'FeatureCollection', features: [] },
    areas: {
      type: 'FeatureCollection',
      features: map.areas.features.map((area, n) => ({
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: area.geometry.coordinates.map((points) =>
            points.map(([lon, lat]): WayfindingCoordinate => [lon, lat]),
          ),
        },
        properties: {
          ref: areaRefs[n] ?? 'area',
          level,
          kind: area.properties.kind,
          name: area.properties.name,
          audience: 'public',
        },
      })),
    },
    places: {
      type: 'FeatureCollection',
      features: map.places.features.map((place, n) => {
        const [lon, lat] = place.geometry.coordinates;
        return {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [lon, lat] },
          properties: {
            ref: placeRefs[n] ?? 'place',
            level,
            kind: place.properties.kind,
            name: place.properties.name,
            code: null,
            audience: 'public',
          },
        };
      }),
    },
    paths: {
      type: 'FeatureCollection',
      features: map.roads.features.map((road) => ({
        type: 'Feature',
        geometry: {
          type: 'LineString',
          coordinates: road.geometry.coordinates.map(([lon, lat]): WayfindingCoordinate => [
            lon,
            lat,
          ]),
        },
        properties: {
          ref: null,
          level,
          name: road.properties.name,
          modes: 'vehicle',
          // A road has no step. The flag is read for walking only, and this path is not for it.
          step_free: true,
          oneway: road.properties.oneway ? 'vehicles' : 'no',
          max_height_m: road.properties.max_height_m,
          audience: 'public',
        },
      })),
    },
    connectors: { type: 'FeatureCollection', features: [] },
  };
}
