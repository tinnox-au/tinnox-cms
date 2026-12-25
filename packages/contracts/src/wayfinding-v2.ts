import { z } from 'zod';
import { ABSOLUTE } from './limits.ts';
import {
  WAYFINDING_LIMITS,
  WayfindingCoordinateSchema,
  wayfindingLabelSchema,
  wayfindingOptionalLabelSchema,
  type WayfindingCoordinate,
} from './wayfinding.ts';

// Wayfinding, format 2: the map of one site, indoors and outdoors, as ONE document of six
// GeoJSON FeatureCollections in EPSG:4326 (longitude, latitude):
//
//   levels      Polygon      a floor of a building, or the ground outdoors
//   buildings   Polygon      a building's footprint
//   areas       Polygon      what is drawn: rooms, corridors, yards
//   places      Point        where someone can ask to go, or start from
//   paths       LineString   where people walk and vehicles drive: the network routes follow
//   connectors  MultiPoint   what joins levels: a lift, stairs, an entrance
//
// The words for what a thing IS are IMDF's (level, ordinal, building, unit kinds). The path
// network says how to MOVE, which IMDF leaves out. Format 1 (wayfinding.ts) is one outdoor level
// of roads; `convertWayfindingFormat1` of @tinnox/domain turns it into this.
//
// This file holds the NORMALISED document and what makes it one document: every feature carries
// exactly the properties below, references are unique in their layer, and every reference to a
// level or a building names one that is there. It does not hold the checks that need distances
// in metres (snapped ends, a place near a path, a connector on a path end, the site's size) or
// the network as a whole (reachability): those are the checker's, in @tinnox/domain. A document
// is fit to route on only as the checker's output (`CheckedWayfindingMap` there).
//
// Two ways in. Anything from outside (an import, an answer of the API read by a phone or a
// kiosk) goes through `parseWayfindingMapV2`, which stops at a few problems and so costs little
// however hostile the document is. `WayfindingMapV2Schema` is the same rules as a schema, for
// the types and for callers that hold a document of their own making; given a hostile document
// it lists every problem it finds, which can be millions. Neither sees the document's size in
// bytes (`maxDocumentBytes`): whoever holds the text holds that limit, before it is parsed.
//
// Hidden and public. A `hidden` feature stays in the organisation's map; the public document is
// derived from a checked map by leaving the hidden features out. So that what is left is still a
// document: everything on a hidden level is hidden, and a public level's building is public. A
// public connector may still list a hidden level (a lift that also serves a plant floor):
// deriving the public document drops those points, and drops the connector when fewer than two
// public levels remain.
//
// Imports only limits and wayfinding.ts (the coordinate and the name rules both formats share).

/** The `format` member of a format 2 document. A format 1 map has no such member. */
export const WAYFINDING_FORMAT_V2 = 2;

/** Hard ceilings of one format 2 map: a site, not a campus. */
export const WAYFINDING_V2_LIMITS = Object.freeze({
  /** Features in the six layers together. */
  maxFeatures: 20_000,
  /** Coordinates in the six layers together: every vertex, point and polygon ring point. */
  maxCoordinates: 100_000,
  /** The normalised document as JSON text, in bytes. Held where the text is: not by the schema. */
  maxDocumentBytes: 8 * 1024 * 1024,
  maxLevels: 30,
  maxConnectors: 200,
  /** A name, after trimming. The contract's name limit. */
  maxNameLength: ABSOLUTE.maxNameLength,
  /** A level's short name, as a level picker shows it: "G", "L2", "B1". */
  maxShortNameLength: 8,
  /** A place's code, as its door shows it: "3.14". */
  maxCodeLength: 32,
  /** A place's opening hours, as its door shows them, on one line. */
  maxHoursLength: 120,
  maxRefLength: 64,
  /** A level's ordinal. No building has more floors below ground, or above it. */
  minOrdinal: -20,
  maxOrdinal: 200,
  /** The site's bounding box, on its longer side, in metres. Measured by the checker. */
  maxSiteSpanM: WAYFINDING_LIMITS.maxSiteSpanM,
  /**
   * The most the longitudes of one map may differ, in degrees. A site of `maxSiteSpanM` at
   * `maxLatitude` spans 2.1 degrees, so anything wider is not one site; and a site drawn across
   * longitude 180 (its points near +180 and near -180) differs by nearly 360, so it is refused
   * here, where no distance has yet been worked out from the wrong middle.
   */
  maxLongitudeSpanDegrees: 3,
  /** The largest `max_height_m` of a path; the smallest is anything above 0. */
  maxHeightM: WAYFINDING_LIMITS.maxHeightM,
  /** Decimals kept in a coordinate: 7 is about 1 cm. */
  coordinateDecimals: WAYFINDING_LIMITS.coordinateDecimals,
  /** The furthest a coordinate may be from the equator, in degrees (see wayfinding.ts). */
  maxLatitude: WAYFINDING_LIMITS.maxLatitude,
});

/** The six layers of a document, in the order the checker reads them. */
export const WAYFINDING_V2_LAYERS = [
  'levels',
  'buildings',
  'areas',
  'places',
  'paths',
  'connectors',
] as const;
export type WayfindingLayerV2 = (typeof WAYFINDING_V2_LAYERS)[number];

/**
 * A stable reference: what a deep link, a kiosk's starting point, a closure or another feature
 * names a feature by, kept the same from one version of the map to the next (a room code from
 * the customer's space system, an IMDF id). Letters, digits, dots, hyphens and underscores,
 * starting with a letter or a digit: it goes into an address and a QR code as it is.
 *
 * Unique within its layer, compared by `wayfindingRefKey`, so a lookup by that key finds one
 * feature or none: a deep link's `from`, `to` and `level` are resolved by key, whatever capitals
 * they were typed in. (Inside a document a reference to a level or a building is written letter
 * for letter.) Keep references in a Map, never as the keys of a plain object: "constructor" is
 * a valid reference.
 */
export const WayfindingRefSchema = z
  .string()
  .regex(
    new RegExp(`^[A-Za-z0-9][A-Za-z0-9._-]{0,${WAYFINDING_V2_LIMITS.maxRefLength - 1}}$`),
    `a reference is 1 to ${WAYFINDING_V2_LIMITS.maxRefLength} letters, digits, dots, hyphens or underscores, and starts with a letter or a digit`,
  );
export type WayfindingRef = z.infer<typeof WayfindingRefSchema>;

/** What two references of one layer are compared by: "B1" and "b1" are the same reference. */
export function wayfindingRefKey(ref: string): string {
  return ref.toLowerCase();
}

/**
 * Who a feature is for. `public` is published; `hidden` stays in the organisation's map and is
 * left out of the public document (a plant room, a path through a restricted area).
 */
export const WAYFINDING_AUDIENCES = ['public', 'hidden'] as const;
export const WayfindingAudienceSchema = z.enum(WAYFINDING_AUDIENCES);
export type WayfindingAudience = z.infer<typeof WayfindingAudienceSchema>;

/** What an area is. A closed list: each surface draws one fill for each. */
export const WAYFINDING_V2_AREA_KINDS = [
  'room',
  'shop',
  'corridor',
  'lobby',
  'toilet',
  'stairs',
  'lift',
  'escalator',
  'building',
  'yard',
  'parking',
  'other',
] as const;
export const WayfindingAreaKindV2Schema = z.enum(WAYFINDING_V2_AREA_KINDS);
export type WayfindingAreaKindV2 = z.infer<typeof WayfindingAreaKindV2Schema>;

/** What a place is. A closed list: each surface draws one symbol for each. */
export const WAYFINDING_V2_PLACE_KINDS = [
  'room',
  'shop',
  'food',
  'cafe',
  'entrance',
  'information',
  'toilet',
  'accessible_toilet',
  'lift',
  'stairs',
  'escalator',
  'atm',
  'aed',
  'first_aid',
  'assembly_point',
  'library',
  'parking',
  'accessible_parking',
  'gate',
  'dock',
  'weighbridge',
  'office',
  'kiosk',
] as const;
export const WayfindingPlaceKindV2Schema = z.enum(WAYFINDING_V2_PLACE_KINDS);
export type WayfindingPlaceKindV2 = z.infer<typeof WayfindingPlaceKindV2Schema>;

/**
 * What a shop or a service trades in. A closed list: each surface draws one fill for each, in
 * colours it chose for contrast, and names each in the visitor's language; a document never
 * carries a colour or a category's name. `major` is an anchor tenant (a department store, a
 * supermarket), drawn as a block of its own.
 */
export const WAYFINDING_V2_CATEGORIES = [
  'fashion',
  'food',
  'health',
  'services',
  'leisure',
  'home',
  'technology',
  'groceries',
  'major',
] as const;
export const WayfindingCategoryV2Schema = z.enum(WAYFINDING_V2_CATEGORIES);
export type WayfindingCategoryV2 = z.infer<typeof WayfindingCategoryV2Schema>;

/** Who may use a path or a connector: people on foot, vehicles, or both. */
export const WAYFINDING_MODES = ['walk', 'vehicle', 'both'] as const;
export const WayfindingModesSchema = z.enum(WAYFINDING_MODES);
export type WayfindingModes = z.infer<typeof WayfindingModesSchema>;

/**
 * Whom the drawn direction of a path binds. `no`: nobody, the path is taken either way.
 * `vehicles`: vehicles travel only in the drawn direction, and a person on foot still walks it
 * either way (a one-way road). `all`: everyone goes only in the drawn direction (a turnstile
 * lane, a moving walkway on one level).
 */
export const WAYFINDING_PATH_ONEWAY = ['no', 'vehicles', 'all'] as const;
export const WayfindingPathOnewaySchema = z.enum(WAYFINDING_PATH_ONEWAY);
export type WayfindingPathOneway = z.infer<typeof WayfindingPathOnewaySchema>;

/**
 * What joins levels. `entrance` is a door between two levels that belong to different buildings
 * (the ground outdoors counts as one): the front door, a door between two wings. Only a `ramp`
 * and an `entrance` may be for vehicles.
 */
export const WAYFINDING_CONNECTOR_KINDS = [
  'lift',
  'stairs',
  'escalator',
  'ramp',
  'travelator',
  'entrance',
] as const;
export const WayfindingConnectorKindSchema = z.enum(WAYFINDING_CONNECTOR_KINDS);
export type WayfindingConnectorKind = z.infer<typeof WayfindingConnectorKindSchema>;
/** The connectors a vehicle can take, when their `modes` say so. */
const VEHICLE_CONNECTOR_KINDS: readonly WayfindingConnectorKind[] = ['ramp', 'entrance'];

/**
 * Which way a connector may be taken, read against the order of its `levels`: `both`; `forward`,
 * only from a level to one listed after it; `backward`, only to one listed before it. Levels are
 * listed from the lowest ordinal up, so `forward` is "up" wherever the ordinals differ; between
 * two levels of one ordinal (a door) it is the order they are listed in.
 */
export const WAYFINDING_CONNECTOR_DIRECTIONS = ['both', 'forward', 'backward'] as const;
export const WayfindingConnectorDirectionSchema = z.enum(WAYFINDING_CONNECTOR_DIRECTIONS);
export type WayfindingConnectorDirection = z.infer<typeof WayfindingConnectorDirectionSchema>;

const requiredName = (what: string) =>
  wayfindingLabelSchema(WAYFINDING_V2_LIMITS.maxNameLength, what);
const optionalName = (what: string) =>
  wayfindingOptionalLabelSchema(WAYFINDING_V2_LIMITS.maxNameLength, what);

/** A closed ring: at least a triangle, and its last coordinate repeats its first. */
const ring = z
  .array(WayfindingCoordinateSchema)
  .min(4)
  .max(WAYFINDING_V2_LIMITS.maxCoordinates)
  .refine(
    (points) => {
      const [first, last] = [points[0], points[points.length - 1]];
      return (
        first !== undefined && last !== undefined && first[0] === last[0] && first[1] === last[1]
      );
    },
    { message: 'a ring must end on its first coordinate' },
  );

/** The outer ring, then any holes. */
const polygon = z
  .object({
    type: z.literal('Polygon'),
    coordinates: z.array(ring).min(1).max(WAYFINDING_V2_LIMITS.maxCoordinates),
  })
  .strict();

/** A GeoJSON feature with exactly `type`, `geometry` and `properties`: no `id`, no `bbox`. */
function feature<Geometry extends z.ZodType, Properties extends z.ZodType>(
  geometry: Geometry,
  properties: Properties,
) {
  return z.object({ type: z.literal('Feature'), geometry, properties }).strict();
}

/**
 * A floor of a building, or the ground outdoors; its polygon is the floor's outline. `ordinal`
 * follows IMDF: 0 is the lowest level with access from the ground, 1 the one above it, -1 the
 * first wholly below ground. `building` is the building the floor belongs to, or null for a
 * level that belongs to none (the ground of the site). `outdoor` says whether a phone's GPS can
 * be believed there. Every area, place and path lies on exactly one level.
 */
export const WayfindingLevelV2Schema = feature(
  polygon,
  z
    .object({
      ref: WayfindingRefSchema,
      ordinal: z
        .number()
        .int()
        .min(WAYFINDING_V2_LIMITS.minOrdinal)
        .max(WAYFINDING_V2_LIMITS.maxOrdinal),
      name: requiredName('level name'),
      short_name: wayfindingLabelSchema(
        WAYFINDING_V2_LIMITS.maxShortNameLength,
        'level short name',
      ),
      building: WayfindingRefSchema.nullable(),
      outdoor: z.boolean(),
      audience: WayfindingAudienceSchema,
    })
    .strict(),
);
export type WayfindingLevelV2 = z.infer<typeof WayfindingLevelV2Schema>;

/** A building's footprint. Drawn outdoors, and named by the levels that belong to it. */
export const WayfindingBuildingV2Schema = feature(
  polygon,
  z
    .object({
      ref: WayfindingRefSchema,
      name: optionalName('building name'),
      audience: WayfindingAudienceSchema,
    })
    .strict(),
);
export type WayfindingBuildingV2 = z.infer<typeof WayfindingBuildingV2Schema>;

/**
 * A shape that is drawn on its level: a room, a corridor, a yard. Never routed on. `category`
 * is left out when the area has none (see `WayfindingPlaceV2Schema` on why it is not null).
 */
export const WayfindingAreaV2Schema = feature(
  polygon,
  z
    .object({
      ref: WayfindingRefSchema,
      level: WayfindingRefSchema,
      kind: WayfindingAreaKindV2Schema,
      name: optionalName('area name'),
      audience: WayfindingAudienceSchema,
      category: WayfindingCategoryV2Schema.optional(),
    })
    .strict(),
);
export type WayfindingAreaV2 = z.infer<typeof WayfindingAreaV2Schema>;

/** A place's name, and its code and opening hours with null for none: the values an edit sets. */
export const WayfindingPlaceNameV2Schema = requiredName('place name');
export const WayfindingPlaceCodeV2Schema = wayfindingOptionalLabelSchema(
  WAYFINDING_V2_LIMITS.maxCodeLength,
  'place code',
);
export const WayfindingPlaceHoursV2Schema = wayfindingOptionalLabelSchema(
  WAYFINDING_V2_LIMITS.maxHoursLength,
  'opening hours',
);

/**
 * Somewhere a person can ask to go, or start from. A place is found by its reference; its name
 * need not be unique (every level may have its "Toilets"), so a list of places shows the level
 * beside the name. `code` is what the door shows, when it shows something ("3.14").
 *
 * `category` and `logo` came after the first format 2 maps, so a place with none leaves the
 * member out (null is refused): every earlier document is still a document, unchanged.
 * `logo` names an image the map's publisher keeps beside the document. It is a reference and
 * never an address: whoever shows the map decides where a logo is fetched from, and shows the
 * place without one when it has none by that name.
 *
 * `hours` came later still (step 5.1): the opening hours as the door shows them, one line of
 * text, left out when there are none. It stays in the organisation's document: the public part
 * leaves it out (wayfinding-public.ts of @tinnox/domain), because a player released before it
 * reads a map strictly and would refuse one that holds a member it does not know.
 */
export const WayfindingPlaceV2Schema = feature(
  z.object({ type: z.literal('Point'), coordinates: WayfindingCoordinateSchema }).strict(),
  z
    .object({
      ref: WayfindingRefSchema,
      level: WayfindingRefSchema,
      kind: WayfindingPlaceKindV2Schema,
      name: WayfindingPlaceNameV2Schema,
      code: WayfindingPlaceCodeV2Schema,
      audience: WayfindingAudienceSchema,
      category: WayfindingCategoryV2Schema.optional(),
      logo: WayfindingRefSchema.optional(),
      hours: wayfindingLabelSchema(WAYFINDING_V2_LIMITS.maxHoursLength, 'opening hours').optional(),
    })
    .strict(),
);
export type WayfindingPlaceV2 = z.infer<typeof WayfindingPlaceV2Schema>;

/**
 * One stretch of the network between two junctions, on one level. Paths of a level that meet
 * end on the identical coordinate, and cross nowhere else (the checker holds both).
 *
 * - `ref` is null unless a closure or a deep link has to name the path.
 * - `modes` says who may use it.
 * - `step_free` is true when a wheelchair can take the whole path: no step, kerb or stair on it.
 * - `oneway` says whom the drawn direction binds (`WAYFINDING_PATH_ONEWAY`). A path for walking
 *   only is `no` or `all`; a path for vehicles only is `no` or `vehicles`; a path for both may
 *   be any of the three.
 * - `max_height_m` is the clearance of the lowest thing over the path, or null when nothing is
 *   over it. It binds vehicles alone.
 */
export const WayfindingPathV2Schema = feature(
  z
    .object({
      type: z.literal('LineString'),
      coordinates: z
        .array(WayfindingCoordinateSchema)
        .min(2)
        .max(WAYFINDING_V2_LIMITS.maxCoordinates),
    })
    .strict(),
  z
    .object({
      ref: WayfindingRefSchema.nullable(),
      level: WayfindingRefSchema,
      name: optionalName('path name'),
      modes: WayfindingModesSchema,
      step_free: z.boolean(),
      oneway: WayfindingPathOnewaySchema,
      max_height_m: z.number().gt(0).max(WAYFINDING_V2_LIMITS.maxHeightM).nullable(),
      audience: WayfindingAudienceSchema,
    })
    .strict()
    .refine((path) => !(path.modes === 'walk' && path.oneway === 'vehicles'), {
      path: ['oneway'],
      message: 'a path for walking only is one-way for all or for nobody: no vehicle uses it',
    })
    .refine((path) => !(path.modes === 'vehicle' && path.oneway === 'all'), {
      path: ['oneway'],
      message: 'a path for vehicles only is one-way for vehicles or for nobody: nobody walks it',
    }),
);
export type WayfindingPathV2 = z.infer<typeof WayfindingPathV2Schema>;

/**
 * What joins levels: one point for each level it joins, and `levels` naming those levels in the
 * same order, from the lowest ordinal up (levels of one ordinal in either order). Each point is
 * the end of a path of its level (the checker holds that), so a route changes level only here.
 *
 * - `modes` says who may take it. A lift, stairs, an escalator and a travelator are for walking;
 *   a ramp or an entrance may also be for vehicles, or for vehicles only (a car park ramp, a
 *   roller door). A vehicle changes level only by a connector whose modes allow it.
 * - `step_free` is true when a wheelchair can take it: a lift, a ramp.
 * - `direction` (`WAYFINDING_CONNECTOR_DIRECTIONS`) binds everyone who may take it: an
 *   escalator, an exit-only door, a one-way ramp.
 * - `max_height_m` is the clearance of the lowest thing over it, or null. It binds vehicles
 *   alone.
 */
export const WayfindingConnectorV2Schema = feature(
  z
    .object({
      type: z.literal('MultiPoint'),
      coordinates: z.array(WayfindingCoordinateSchema).min(2).max(WAYFINDING_V2_LIMITS.maxLevels),
    })
    .strict(),
  z
    .object({
      ref: WayfindingRefSchema,
      kind: WayfindingConnectorKindSchema,
      name: optionalName('connector name'),
      levels: z.array(WayfindingRefSchema).min(2).max(WAYFINDING_V2_LIMITS.maxLevels),
      modes: WayfindingModesSchema,
      step_free: z.boolean(),
      direction: WayfindingConnectorDirectionSchema,
      max_height_m: z.number().gt(0).max(WAYFINDING_V2_LIMITS.maxHeightM).nullable(),
      audience: WayfindingAudienceSchema,
    })
    .strict(),
).superRefine((connector, ctx) => {
  const { kind, levels, modes } = connector.properties;
  if (levels.length !== connector.geometry.coordinates.length) {
    ctx.addIssue({
      code: 'custom',
      path: ['properties', 'levels'],
      message: `a connector has one point for each level it joins: ${connector.geometry.coordinates.length} points, ${levels.length} levels`,
    });
  }
  if (new Set(levels.map(wayfindingRefKey)).size !== levels.length) {
    ctx.addIssue({
      code: 'custom',
      path: ['properties', 'levels'],
      message: 'a connector joins each level once',
    });
  }
  if (modes !== 'walk' && !VEHICLE_CONNECTOR_KINDS.includes(kind)) {
    ctx.addIssue({
      code: 'custom',
      path: ['properties', 'modes'],
      message: `a ${kind} is for walking: only a ramp or an entrance takes vehicles`,
    });
  }
});
export type WayfindingConnectorV2 = z.infer<typeof WayfindingConnectorV2Schema>;

/** A FeatureCollection of `item`, with no `crs`, `name` or other member. */
function collection<Item extends z.ZodType>(item: Item, min: number, max: number) {
  return z
    .object({
      type: z.literal('FeatureCollection'),
      features: z.array(item).min(min).max(max),
    })
    .strict();
}

const WayfindingMapV2Shape = z
  .object({
    format: z.literal(WAYFINDING_FORMAT_V2),
    levels: collection(WayfindingLevelV2Schema, 1, WAYFINDING_V2_LIMITS.maxLevels),
    buildings: collection(WayfindingBuildingV2Schema, 0, WAYFINDING_V2_LIMITS.maxFeatures),
    areas: collection(WayfindingAreaV2Schema, 0, WAYFINDING_V2_LIMITS.maxFeatures),
    places: collection(WayfindingPlaceV2Schema, 1, WAYFINDING_V2_LIMITS.maxFeatures),
    paths: collection(WayfindingPathV2Schema, 1, WAYFINDING_V2_LIMITS.maxFeatures),
    connectors: collection(WayfindingConnectorV2Schema, 0, WAYFINDING_V2_LIMITS.maxConnectors),
  })
  .strict();

/** The size of a document, and the longitudes it lies between. */
export interface WayfindingV2Size {
  /** Features in the six layers together. */
  readonly features: number;
  /** Every vertex, point and polygon ring point. */
  readonly coordinates: number;
  /** The least and the greatest longitude; `west` is greater than `east` when there is none. */
  readonly west: number;
  readonly east: number;
}

/** Counts a document's features and coordinates in one pass. */
export function measureWayfindingV2(map: z.infer<typeof WayfindingMapV2Shape>): WayfindingV2Size {
  let [coordinates, west, east] = [0, Infinity, -Infinity];
  const take = (point: WayfindingCoordinate) => {
    coordinates += 1;
    if (point[0] < west) west = point[0];
    if (point[0] > east) east = point[0];
  };
  for (const layer of [map.levels, map.buildings, map.areas]) {
    for (const { geometry } of layer.features) {
      for (const points of geometry.coordinates) points.forEach(take);
    }
  }
  for (const { geometry } of map.places.features) take(geometry.coordinates);
  for (const { geometry } of map.paths.features) geometry.coordinates.forEach(take);
  for (const { geometry } of map.connectors.features) geometry.coordinates.forEach(take);
  const features = WAYFINDING_V2_LAYERS.reduce((sum, layer) => sum + map[layer].features.length, 0);
  return { features, coordinates, west, east };
}

type WayfindingMapV2Document = z.infer<typeof WayfindingMapV2Shape>;

/**
 * What makes six layers one document, beyond each feature's own shape. Both ways in run these:
 * the schema below and `parseWayfindingMapV2`. Linear in the document's size.
 */
function reportDocumentProblems(
  map: WayfindingMapV2Document,
  problem: (path: (string | number)[], message: string) => void,
): void {
  const size = measureWayfindingV2(map);
  if (size.features > WAYFINDING_V2_LIMITS.maxFeatures) {
    problem(
      [],
      `a map holds at most ${WAYFINDING_V2_LIMITS.maxFeatures} features, this one has ${size.features}`,
    );
  }
  if (size.coordinates > WAYFINDING_V2_LIMITS.maxCoordinates) {
    problem(
      [],
      `a map holds at most ${WAYFINDING_V2_LIMITS.maxCoordinates} coordinates, this one has ${size.coordinates}`,
    );
  }
  if (size.east - size.west > WAYFINDING_V2_LIMITS.maxLongitudeSpanDegrees) {
    problem(
      [],
      `the longitudes of a map lie within ${WAYFINDING_V2_LIMITS.maxLongitudeSpanDegrees} degrees of each other, these run from ${size.west} to ${size.east}; a site across longitude 180 is not supported`,
    );
  }

  for (const layer of WAYFINDING_V2_LAYERS) {
    const seen = new Set<string>();
    map[layer].features.forEach(({ properties }, n) => {
      if (properties.ref === null) return;
      const key = wayfindingRefKey(properties.ref);
      if (seen.has(key)) {
        problem(
          [layer, 'features', n, 'properties', 'ref'],
          `a reference must be unique among the ${layer}`,
        );
      }
      seen.add(key);
    });
  }

  const hiddenBuildings = new Set<string>();
  const buildings = new Set<string>();
  for (const { properties } of map.buildings.features) {
    buildings.add(properties.ref);
    if (properties.audience === 'hidden') hiddenBuildings.add(properties.ref);
  }
  const levelOf = new Map(
    map.levels.features.map(({ properties }) => [properties.ref, properties]),
  );
  const ordinalsOf = new Map<string, Set<number>>();
  map.levels.features.forEach(({ properties }, n) => {
    const at = ['levels', 'features', n, 'properties'];
    const { building } = properties;
    if (building === null) return;
    if (!buildings.has(building)) {
      problem([...at, 'building'], 'no building has this reference');
      return;
    }
    if (properties.audience === 'public' && hiddenBuildings.has(building)) {
      problem([...at, 'audience'], 'a level of a hidden building is hidden');
    }
    const ordinals = ordinalsOf.get(building) ?? new Set<number>();
    ordinalsOf.set(building, ordinals);
    if (ordinals.has(properties.ordinal)) {
      problem([...at, 'ordinal'], 'two levels of one building never share an ordinal');
    }
    ordinals.add(properties.ordinal);
  });
  for (const layer of ['areas', 'places', 'paths'] as const) {
    map[layer].features.forEach(({ properties }, n) => {
      const at = [layer, 'features', n, 'properties'];
      const level = levelOf.get(properties.level);
      if (level === undefined) {
        problem([...at, 'level'], 'no level has this reference');
      } else if (level.audience === 'hidden' && properties.audience === 'public') {
        problem([...at, 'audience'], 'everything on a hidden level is hidden');
      }
    });
  }
  map.connectors.features.forEach(({ properties }, n) => {
    const at = ['connectors', 'features', n, 'properties'];
    const joined: NonNullable<ReturnType<typeof levelOf.get>>[] = [];
    properties.levels.forEach((ref, entry) => {
      const level = levelOf.get(ref);
      if (level === undefined) problem([...at, 'levels', entry], 'no level has this reference');
      else joined.push(level);
    });
    if (joined.length !== properties.levels.length) return;
    const rising = joined.every(
      ({ ordinal }, entry) => entry === 0 || ordinal >= (joined[entry - 1]?.ordinal ?? ordinal),
    );
    if (!rising) {
      problem([...at, 'levels'], "a connector's levels are listed from the lowest ordinal up");
    }
    if (properties.kind === 'entrance') {
      const [one, other] = joined;
      if (joined.length !== 2 || one === undefined || other === undefined) {
        problem([...at, 'levels'], 'an entrance joins exactly two levels');
      } else if (one.building === other.building) {
        problem(
          [...at, 'levels'],
          'an entrance joins levels of different buildings, or a building and the ground outside',
        );
      }
    }
  });
}

/** Problems of one document listed before the rest are only counted. */
const MAX_LISTED_PROBLEMS = 50;

/**
 * The normalised format 2 map of one site, as a schema: for the types, and for a document the
 * caller made itself. Anything from outside goes through `parseWayfindingMapV2` instead.
 *
 * Beyond each feature's own shape, a document holds together:
 * - at most `maxFeatures` features and `maxCoordinates` coordinates, and longitudes no more than
 *   `maxLongitudeSpanDegrees` apart (so never a site across longitude 180);
 * - references unique within each layer, compared by `wayfindingRefKey`;
 * - every `level` and every entry of a connector's `levels` names a level, and a level's
 *   `building` a building, letter for letter;
 * - two levels of one building never share an ordinal;
 * - a connector's levels listed from the lowest ordinal up, and an `entrance` joining exactly
 *   two levels that belong to different buildings (no building, the ground outside, counts as
 *   one);
 * - everything on a hidden level is hidden, and so is every level of a hidden building.
 *
 * Each layer is still plain GeoJSON, so a map library takes it as it is.
 */
export const WayfindingMapV2Schema = WayfindingMapV2Shape.superRefine((map, ctx) => {
  let problems = 0;
  reportDocumentProblems(map, (path, message) => {
    problems += 1;
    if (problems <= MAX_LISTED_PROBLEMS) ctx.addIssue({ code: 'custom', path, message });
  });
  if (problems > MAX_LISTED_PROBLEMS) {
    ctx.addIssue({
      code: 'custom',
      path: [],
      message: `${problems - MAX_LISTED_PROBLEMS} more problems of this kind are not listed`,
    });
  }
});
export type WayfindingMapV2 = z.infer<typeof WayfindingMapV2Schema>;

// ---------------------------------------------------------------------------------------------
// The bounded way in, for a document from outside.

/** One problem of a document: where (the path of members from the top) and what. */
export interface WayfindingMapV2Issue {
  readonly path: readonly (string | number)[];
  readonly message: string;
}

export type WayfindingMapV2Parsed =
  | { readonly ok: true; readonly map: WayfindingMapV2 }
  | {
      readonly ok: false;
      /** At most `maxIssues` problems, in the order they were found. */
      readonly issues: readonly WayfindingMapV2Issue[];
      /** True when the list is full: the parse stopped there, and the document may have more. */
      readonly truncated: boolean;
    };

/** What `parseWayfindingMapV2` stops at. */
export const WAYFINDING_V2_PARSE = Object.freeze({
  /** Problems listed before the parse stops, unless the caller asks for another number. */
  maxIssues: 50,
  /**
   * Values in one feature beside its coordinates (members, array entries, at any depth). The
   * largest real feature, a connector that joins 30 levels, has under 50; a feature with more is
   * refused unread, so that no list inside one can make the parse list a problem per entry.
   */
  maxFeatureValues: 100,
});

/** The fewest and the most features of each layer, as the schema has them. */
const LAYER_COUNTS: Record<WayfindingLayerV2, readonly [min: number, max: number]> = {
  levels: [1, WAYFINDING_V2_LIMITS.maxLevels],
  buildings: [0, WAYFINDING_V2_LIMITS.maxFeatures],
  areas: [0, WAYFINDING_V2_LIMITS.maxFeatures],
  places: [1, WAYFINDING_V2_LIMITS.maxFeatures],
  paths: [1, WAYFINDING_V2_LIMITS.maxFeatures],
  connectors: [0, WAYFINDING_V2_LIMITS.maxConnectors],
};

/** How many lists deep a position lies in a layer's `coordinates`; a Point's is the position. */
const POSITION_DEPTH: Record<WayfindingLayerV2, number> = {
  levels: 2,
  buildings: 2,
  areas: 2,
  places: 0,
  paths: 1,
  connectors: 1,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** True for exactly what `WayfindingCoordinateSchema` accepts. */
function isPosition(value: unknown): boolean {
  if (!Array.isArray(value) || value.length !== 2) return false;
  const pair: unknown[] = value;
  const [lon, lat] = pair;
  return (
    typeof lon === 'number' &&
    typeof lat === 'number' &&
    Number.isFinite(lon) &&
    Number.isFinite(lat) &&
    Math.abs(lon) <= 180 &&
    Math.abs(lat) <= WAYFINDING_V2_LIMITS.maxLatitude
  );
}

/**
 * Walks a feature's `coordinates` to the depth its layer has them at. Returns the number of
 * positions, and the path of the first entry that is not a list where a list belongs or not a
 * position where a position belongs; the walk stops there, and once `budget` positions are
 * passed. It never goes deeper than the layer's depth, whatever is nested in the value.
 */
function walkCoordinates(
  value: unknown,
  depth: number,
  budget: number,
): { positions: number; bad: (string | number)[] | null } {
  let positions = 0;
  const walk = (
    entry: unknown,
    left: number,
    path: (string | number)[],
  ): (string | number)[] | null => {
    if (left === 0) {
      positions += 1;
      return isPosition(entry) ? null : path;
    }
    if (!Array.isArray(entry)) return path;
    const list: unknown[] = entry;
    for (let n = 0; n < list.length; n += 1) {
      const bad = walk(list[n], left - 1, [...path, n]);
      if (bad !== null) return bad;
      if (positions > budget) return null;
    }
    return null;
  };
  const bad = walk(value, depth, []);
  return { positions, bad };
}

/** The number of values in `value`, counted no further than `budget + 1` and no deeper than 6. */
function countValues(value: unknown, budget: number): number {
  let count = 0;
  const walk = (entry: unknown, depth: number): void => {
    count += 1;
    if (count > budget || typeof entry !== 'object' || entry === null) return;
    if (depth === 6) {
      count = budget + 1;
      return;
    }
    const members: unknown[] = Array.isArray(entry) ? entry : Object.values(entry);
    for (const member of members) {
      walk(member, depth + 1);
      if (count > budget) return;
    }
  };
  walk(value, 0);
  return count;
}

/**
 * A member name as a message may show it: without control characters, text-direction and other
 * invisible format characters, line separators and halves of a surrogate pair (a name with a
 * right-to-left override would otherwise turn the rest of the message round), cut short, and
 * quoted so that none of it reads as text.
 */
function shownKey(key: string): string {
  const shown = [...key.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, '')];
  return JSON.stringify(shown.length > 40 ? `${shown.slice(0, 40).join('')}...` : shown.join(''));
}

/**
 * What a problem the schema found says in the list. The schema's own sentence, except where
 * that sentence repeats the document: a member the feature should not have is named by the
 * schema in full, so a name of megabytes would come back in the message. Here at most three
 * are named, each cut short, and any sentence is cut at 300 characters. A text over its length
 * has no sentence of the schema's (the label rules of text.ts give that limit none), so it is
 * said here and not in the schema library's words.
 */
export function wayfindingIssueText(issue: z.core.$ZodIssue): string {
  if (issue.code === 'unrecognized_keys') {
    const named = issue.keys.slice(0, 3).map(shownKey).join(', ');
    const more = issue.keys.length > 3 ? ` and ${issue.keys.length - 3} more` : '';
    return `a feature has no member ${named}${more}`;
  }
  if (issue.code === 'too_big' && issue.origin === 'string') {
    return `text here can be at most ${String(issue.maximum)} characters`;
  }
  return issue.message.length > 300 ? `${issue.message.slice(0, 300)}...` : issue.message;
}

/**
 * Reads a format 2 document from outside: an import, or what the API answered. Returns the
 * normalised document (names trimmed, a blank optional name null), or the first problems.
 *
 * It holds a document to exactly the rules of `WayfindingMapV2Schema`, and differs in what a
 * bad document costs. It looks at the top-level shape and the size of each layer first, reads
 * the features one at a time, and stops at `maxIssues` problems (50 unless asked otherwise): a
 * document of a million bad coordinates is refused after the first few, where the schema would
 * list them all. A feature whose coordinates are not coordinates is told once and read no
 * further; one with more values than any real feature is refused unread. The rules that make
 * the layers one document (references, hidden and public) are looked at only when every feature
 * is sound.
 *
 * Not held here: the size of the text. `maxDocumentBytes` is the limit of whoever holds the
 * text, before `JSON.parse`.
 */
export function parseWayfindingMapV2(
  value: unknown,
  options: { readonly maxIssues?: number } = {},
): WayfindingMapV2Parsed {
  const asked = options.maxIssues;
  const maxIssues =
    asked !== undefined && Number.isFinite(asked)
      ? Math.max(1, Math.floor(asked))
      : WAYFINDING_V2_PARSE.maxIssues;
  const issues: WayfindingMapV2Issue[] = [];
  /** Lists a problem. False once the list is full: the caller stops. */
  const problem = (path: (string | number)[], message: string): boolean => {
    if (issues.length < maxIssues) issues.push({ path, message });
    return issues.length < maxIssues;
  };
  /** True once the parse stopped with part of the document unread. */
  let stopped = false;
  const refused = (): WayfindingMapV2Parsed => ({
    ok: false,
    issues,
    truncated: stopped || issues.length >= maxIssues,
  });

  if (!isRecord(value)) {
    problem([], 'a map is an object with a format and six layers');
    return refused();
  }
  for (const key of Object.keys(value)) {
    if (key === 'format' || (WAYFINDING_V2_LAYERS as readonly string[]).includes(key)) continue;
    if (!problem([], `a map has no member ${shownKey(key)}`)) return refused();
  }
  if (value.format !== WAYFINDING_FORMAT_V2) {
    if (!problem(['format'], `the format of this kind of map is ${WAYFINDING_FORMAT_V2}`)) {
      return refused();
    }
  }
  const lists = new Map<WayfindingLayerV2, unknown[]>();
  let total = 0;
  for (const layer of WAYFINDING_V2_LAYERS) {
    const collection = value[layer];
    const features: unknown = isRecord(collection) ? collection.features : undefined;
    if (
      !isRecord(collection) ||
      collection.type !== 'FeatureCollection' ||
      !Array.isArray(features) ||
      Object.keys(collection).length !== 2
    ) {
      if (!problem([layer], 'a layer is a FeatureCollection with features and nothing else')) {
        return refused();
      }
      continue;
    }
    const [min, max] = LAYER_COUNTS[layer];
    if (features.length < min || features.length > max) {
      const allowed = min === max ? `${min}` : `${min} to ${max}`;
      if (
        !problem(
          [layer, 'features'],
          `a map has ${allowed} ${layer}, this one has ${features.length}`,
        )
      ) {
        return refused();
      }
      continue;
    }
    total += features.length;
    lists.set(layer, features);
  }
  if (total > WAYFINDING_V2_LIMITS.maxFeatures) {
    problem(
      [],
      `a map holds at most ${WAYFINDING_V2_LIMITS.maxFeatures} features, this one has ${total}`,
    );
  }
  // The shape or the size is wrong: no feature is read.
  if (issues.length > 0) return refused();

  const collection = <Feature>(features: Feature[]) => ({
    type: 'FeatureCollection' as const,
    features,
  });
  const read = {
    levels: [] as WayfindingLevelV2[],
    buildings: [] as WayfindingBuildingV2[],
    areas: [] as WayfindingAreaV2[],
    places: [] as WayfindingPlaceV2[],
    paths: [] as WayfindingPathV2[],
    connectors: [] as WayfindingConnectorV2[],
  };
  let positions = 0;
  /** Reads the features of one layer into `into`. False when the parse must stop. */
  const readLayer = <Feature>(
    layer: WayfindingLayerV2,
    schema: z.ZodType<Feature>,
    into: Feature[],
  ): boolean => {
    const features = lists.get(layer) ?? [];
    for (let n = 0; n < features.length; n += 1) {
      const raw = features[n];
      const at = [layer, 'features', n];
      const geometry = isRecord(raw) ? raw.geometry : undefined;
      if (isRecord(raw) && isRecord(geometry)) {
        const budget = WAYFINDING_V2_LIMITS.maxCoordinates - positions;
        const walked = walkCoordinates(geometry.coordinates, POSITION_DEPTH[layer], budget);
        positions += walked.positions;
        if (positions > WAYFINDING_V2_LIMITS.maxCoordinates) {
          problem(
            [],
            `a map holds at most ${WAYFINDING_V2_LIMITS.maxCoordinates} coordinates, this one has more`,
          );
          stopped = true;
          return false;
        }
        if (walked.bad !== null) {
          const where = [...at, 'geometry', 'coordinates', ...walked.bad];
          const message = `a coordinate is longitude then latitude in degrees, two numbers, no further than ${WAYFINDING_V2_LIMITS.maxLatitude} degrees from the equator; the rest of this feature was not read`;
          if (!problem(where, message)) return false;
          continue;
        }
        const others = { ...raw, geometry: { ...geometry, coordinates: null } };
        if (
          countValues(others, WAYFINDING_V2_PARSE.maxFeatureValues) >
          WAYFINDING_V2_PARSE.maxFeatureValues
        ) {
          if (
            !problem(at, 'a feature holds more than any feature of a map does; it was not read')
          ) {
            return false;
          }
          continue;
        }
      } else if (
        countValues(raw, WAYFINDING_V2_PARSE.maxFeatureValues) >
        WAYFINDING_V2_PARSE.maxFeatureValues
      ) {
        if (!problem(at, 'a feature holds more than any feature of a map does; it was not read')) {
          return false;
        }
        continue;
      }
      const parsed = schema.safeParse(raw);
      if (parsed.success) {
        into.push(parsed.data);
        continue;
      }
      for (const issue of parsed.error.issues) {
        const rest = issue.path.map((part) => (typeof part === 'number' ? part : String(part)));
        if (!problem([...at, ...rest], wayfindingIssueText(issue))) return false;
      }
    }
    return true;
  };
  const complete =
    readLayer('levels', WayfindingLevelV2Schema, read.levels) &&
    readLayer('buildings', WayfindingBuildingV2Schema, read.buildings) &&
    readLayer('areas', WayfindingAreaV2Schema, read.areas) &&
    readLayer('places', WayfindingPlaceV2Schema, read.places) &&
    readLayer('paths', WayfindingPathV2Schema, read.paths) &&
    readLayer('connectors', WayfindingConnectorV2Schema, read.connectors);
  if (!complete || issues.length > 0) return refused();

  const map: WayfindingMapV2 = {
    format: WAYFINDING_FORMAT_V2,
    levels: collection(read.levels),
    buildings: collection(read.buildings),
    areas: collection(read.areas),
    places: collection(read.places),
    paths: collection(read.paths),
    connectors: collection(read.connectors),
  };
  reportDocumentProblems(map, problem);
  return issues.length > 0 ? refused() : { ok: true, map };
}
