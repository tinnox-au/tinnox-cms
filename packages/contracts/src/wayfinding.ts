import { z } from 'zod';
import { ABSOLUTE } from './limits.ts';
import { clearableLabelSchema, labelSchema, WELL_FORMED_TEXT } from './text.ts';

// Wayfinding: the map of one site that a driver's phone draws and routes on. The map is three
// GeoJSON FeatureCollections in EPSG:4326 (longitude, latitude), as QGIS or GDAL export them:
// roads (lines), places (points) and areas (polygons).
//
// This file holds the NORMALISED document: what `checkWayfindingImport` of @tinnox/domain
// returns for an import it accepts. The schemas say what such a document looks like; they do not
// repeat the checks of the road network (snapped ends, split junctions, places near a road),
// which need distances in metres and live in the checker. A document is fit to route on only
// as the checker's output.
//
// Imports only limits and text.

/** Hard ceilings of one wayfinding map. */
export const WAYFINDING_LIMITS = Object.freeze({
  /** Features in one of the three files. */
  maxFeaturesPerFile: 500,
  /** Coordinates in the three files together: road vertices, places and polygon ring points. */
  maxVertices: 5_000,
  /** A road, place or area name, after trimming. The contract's name limit. */
  maxNameLength: ABSOLUTE.maxNameLength,
  /** The site's bounding box, on its longer side, in metres. */
  maxSiteSpanM: 20_000,
  /** The largest `max_height_m` of a road; the smallest is anything above 0. */
  maxHeightM: 10,
  /** Decimals kept in a coordinate: 7 is about 1 cm. */
  coordinateDecimals: 7,
  /**
   * The furthest a coordinate may be from the equator, in degrees. Past it the map library's
   * projection ends (Web Mercator stops near 85.05) and a degree of longitude is too short to
   * measure in: a site there is refused, never drawn or measured wrongly.
   */
  maxLatitude: 85,
});

/** The three files of a map, in the order the checker reads them. */
export const WAYFINDING_FILES = ['roads', 'places', 'areas'] as const;
export type WayfindingFile = (typeof WAYFINDING_FILES)[number];

/** What a place is. A closed list: the phone page draws one symbol for each. */
export const WAYFINDING_PLACE_KINDS = [
  'gate',
  'dock',
  'parking',
  'kiosk',
  'weighbridge',
  'office',
] as const;
export const WayfindingPlaceKindSchema = z.enum(WAYFINDING_PLACE_KINDS);
export type WayfindingPlaceKind = z.infer<typeof WayfindingPlaceKindSchema>;

/** What an area is. A closed list: the phone page draws one fill for each. */
export const WAYFINDING_AREA_KINDS = ['building', 'yard', 'parking', 'other'] as const;
export const WayfindingAreaKindSchema = z.enum(WAYFINDING_AREA_KINDS);
export type WayfindingAreaKind = z.infer<typeof WayfindingAreaKindSchema>;

/**
 * `[longitude, latitude]` in degrees (EPSG:4326, the GeoJSON order), no further than
 * `maxLatitude` from the equator. Never a third number: a height is not kept, so a file that
 * carries one is refused by the checker instead of having two points on different floors joined.
 */
export const WayfindingCoordinateSchema = z.tuple([
  z.number().min(-180).max(180),
  z.number().min(-WAYFINDING_LIMITS.maxLatitude).max(WAYFINDING_LIMITS.maxLatitude),
]);
export type WayfindingCoordinate = z.infer<typeof WayfindingCoordinateSchema>;

/**
 * Characters that draw nothing and are not white space: control and format characters (the
 * zero-width ones, the soft hyphen, the tag characters), half of a surrogate pair, the code
 * points Unicode says to show as nothing (the Hangul fillers, the variation selectors) and the
 * braille blank, which is a symbol to Unicode and an empty cell on the screen.
 */
const DRAWS_NOTHING = /[\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}\u2800]/gu;

/**
 * What two place names are compared by when each must be unique: names that differ only in
 * capitals, in runs of spaces (HTML shows two as one), in a no-break space, in a composed or
 * decomposed accent or in any character that draws nothing (a zero-width space, a soft hyphen,
 * a tag character, a filler) look the same in the destination list. Every run of white space
 * one space; the characters that draw nothing removed, before NFKC (a joiner between a letter
 * and its accent would keep them from composing) and after it (it turns one filler into
 * another); lower case; and the spaces they stood between joined. Letters of two scripts that
 * look alike (a Cyrillic and a Latin "a") are still two names. The name is stored as typed.
 */
export function wayfindingPlaceNameKey(name: string): string {
  return name
    .replace(/\s+/g, ' ')
    .replace(DRAWS_NOTHING, '')
    .normalize('NFKC')
    .replace(DRAWS_NOTHING, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** True when a name would show as something: its key holds a character that draws. */
function hasVisibleCharacter(name: string): boolean {
  return wayfindingPlaceNameKey(name) !== '';
}

/**
 * A required label of a map: single-line, the text rules of every other name (text.ts), no half
 * of a surrogate pair, and at least one character a person can see. The rules of text.ts alone
 * take a name made only of invisible characters (a zero-width space, a Hangul filler, a braille
 * blank, tag characters), which would be a blank button in the destination list. An empty name
 * is left to the rule before this one, so it is reported once. `what` starts the messages.
 *
 * Half a surrogate pair is refused anywhere in a name, not only where it is the whole of it: a
 * map's labels are stored inside its document as JSON text, where JSON.stringify writes such a
 * half as an escape that the database's document rule refuses (migration 0027,
 * wayfinding_map_version_document_json), so an import would otherwise fail in the database
 * instead of being refused here with a message.
 *
 * A name over `max` is left to the length rule too: the name is from outside and may be megabytes
 * long, and looking for a visible character normalises it, which makes it up to 18 times longer
 * (threat T28).
 */
export function wayfindingLabelSchema(max: number, what: string) {
  return labelSchema(max, what)
    .regex(WELL_FORMED_TEXT, `${what} contains a broken character`)
    .refine((name) => name === '' || name.length > max || hasVisibleCharacter(name), {
      message: `${what} must contain a visible character`,
    });
}

/**
 * An optional label of a map: the same text rules, and null for no name. A blank name is stored
 * as null, and so is one that shows nothing (only invisible characters): it would otherwise be
 * kept as a name and drawn as an empty label.
 */
export function wayfindingOptionalLabelSchema(max: number, what: string) {
  return clearableLabelSchema(max, what)
    .refine((name) => name === null || WELL_FORMED_TEXT.test(name), {
      message: `${what} contains a broken character`,
    })
    .transform((name) => (name !== null && hasVisibleCharacter(name) ? name : null));
}

/** A place's name: required, with at least one character a driver can see. */
export const WayfindingPlaceNameSchema = wayfindingLabelSchema(
  WAYFINDING_LIMITS.maxNameLength,
  'place name',
);
/** A road's or an area's name: optional. Blank, or showing nothing, is stored as null. */
export const WayfindingOptionalNameSchema = wayfindingOptionalLabelSchema(
  WAYFINDING_LIMITS.maxNameLength,
  'name',
);

/**
 * One stretch of road between two junctions. Roads that meet end on the identical coordinate.
 * `oneway` true means travel only in the drawn direction. `max_height_m` is the clearance of
 * the lowest thing over the road, or null when nothing is over it.
 */
export const WayfindingRoadSchema = z
  .object({
    type: z.literal('Feature'),
    geometry: z
      .object({
        type: z.literal('LineString'),
        coordinates: z.array(WayfindingCoordinateSchema).min(2).max(WAYFINDING_LIMITS.maxVertices),
      })
      .strict(),
    properties: z
      .object({
        name: WayfindingOptionalNameSchema,
        oneway: z.boolean(),
        max_height_m: z.number().gt(0).max(WAYFINDING_LIMITS.maxHeightM).nullable(),
      })
      .strict(),
  })
  .strict();
export type WayfindingRoad = z.infer<typeof WayfindingRoadSchema>;

/**
 * Somewhere a driver can ask to go, or start from. Its name is unique in the map, compared by
 * `wayfindingPlaceNameKey`.
 */
export const WayfindingPlaceSchema = z
  .object({
    type: z.literal('Feature'),
    geometry: z
      .object({ type: z.literal('Point'), coordinates: WayfindingCoordinateSchema })
      .strict(),
    properties: z
      .object({ name: WayfindingPlaceNameSchema, kind: WayfindingPlaceKindSchema })
      .strict(),
  })
  .strict();
export type WayfindingPlace = z.infer<typeof WayfindingPlaceSchema>;

/** A closed ring: at least a triangle, and its last coordinate repeats its first. */
const ring = z
  .array(WayfindingCoordinateSchema)
  .min(4)
  .max(WAYFINDING_LIMITS.maxVertices)
  .refine(
    (points) => {
      const [first, last] = [points[0], points[points.length - 1]];
      return (
        first !== undefined && last !== undefined && first[0] === last[0] && first[1] === last[1]
      );
    },
    { message: 'a ring must end on its first coordinate' },
  );

/** Background only: a building, a yard, a parking area. Drawn, never routed on. */
export const WayfindingAreaSchema = z
  .object({
    type: z.literal('Feature'),
    geometry: z
      .object({
        type: z.literal('Polygon'),
        /** The outer ring, then any holes. */
        coordinates: z.array(ring).min(1).max(WAYFINDING_LIMITS.maxVertices),
      })
      .strict(),
    properties: z
      .object({ name: WayfindingOptionalNameSchema, kind: WayfindingAreaKindSchema })
      .strict(),
  })
  .strict();
export type WayfindingArea = z.infer<typeof WayfindingAreaSchema>;

/** A FeatureCollection of `feature`, with no `crs`, `name` or other member. */
function collection<T extends z.ZodType>(feature: T, min: number) {
  return z
    .object({
      type: z.literal('FeatureCollection'),
      features: z.array(feature).min(min).max(WAYFINDING_LIMITS.maxFeaturesPerFile),
    })
    .strict();
}

export const WayfindingRoadsSchema = collection(WayfindingRoadSchema, 1);
export type WayfindingRoads = z.infer<typeof WayfindingRoadsSchema>;

export const WayfindingPlacesSchema = collection(WayfindingPlaceSchema, 1).superRefine(
  (places, ctx) => {
    const seen = new Set<string>();
    places.features.forEach((place, n) => {
      // A name over the limit is refused by its length; its key would normalise it (threat T28).
      if (place.properties.name.length > WAYFINDING_LIMITS.maxNameLength) return;
      const key = wayfindingPlaceNameKey(place.properties.name);
      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['features', n, 'properties', 'name'],
          message: 'a place name must be unique in the map',
        });
      }
      seen.add(key);
    });
  },
);
export type WayfindingPlaces = z.infer<typeof WayfindingPlacesSchema>;

/** May be empty: a map needs roads and places, not areas. */
export const WayfindingAreasSchema = collection(WayfindingAreaSchema, 0);
export type WayfindingAreas = z.infer<typeof WayfindingAreasSchema>;

/** The coordinates of a map: every road vertex, every place and every polygon ring point. */
export function countWayfindingVertices(map: {
  roads: { features: readonly { geometry: { coordinates: readonly unknown[] } }[] };
  places: { features: readonly unknown[] };
  areas: { features: readonly { geometry: { coordinates: readonly (readonly unknown[])[] } }[] };
}): number {
  let count = map.places.features.length;
  for (const road of map.roads.features) count += road.geometry.coordinates.length;
  for (const area of map.areas.features) {
    for (const points of area.geometry.coordinates) count += points.length;
  }
  return count;
}

/**
 * The normalised map of one site: three FeatureCollections whose features carry only the
 * properties above and two-dimensional coordinates. Each collection is still plain GeoJSON, so
 * a map library takes it as it is.
 */
export const WayfindingMapSchema = z
  .object({
    roads: WayfindingRoadsSchema,
    places: WayfindingPlacesSchema,
    areas: WayfindingAreasSchema,
  })
  .strict()
  .superRefine((map, ctx) => {
    const vertices = countWayfindingVertices(map);
    if (vertices > WAYFINDING_LIMITS.maxVertices) {
      ctx.addIssue({
        code: 'custom',
        path: [],
        message: `a map holds at most ${WAYFINDING_LIMITS.maxVertices} coordinates, this one has ${vertices}`,
      });
    }
  });
export type WayfindingMap = z.infer<typeof WayfindingMapSchema>;
