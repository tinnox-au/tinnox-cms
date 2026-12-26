import { z } from 'zod';
import { ABSOLUTE } from './limits.ts';
import { clearableLabelSchema, labelSchema, WELL_FORMED_TEXT } from './text.ts';

// Wayfinding: what the map format (wayfinding-v2.ts) and the code around it share: the limits of
// a site, a coordinate, the text rules of a label and what two place names are compared by.
//
// This file once held the whole of format 1 (stage 1A: a map as three GeoJSON files of roads,
// places and areas). No customer was ever given such a map; format 1 was removed in December
// 2026 (docs/wayfinding-plan.md section 14.55), and what format 2 had always taken from here
// stayed, under its old names.
//
// Imports only limits and text.

/** Hard ceilings of one wayfinding map. `WAYFINDING_V2_LIMITS` takes these and adds its own. */
export const WAYFINDING_LIMITS = Object.freeze({
  /** A name, after trimming. The contract's name limit. */
  maxNameLength: ABSOLUTE.maxNameLength,
  /** The site's bounding box, on its longer side, in metres. */
  maxSiteSpanM: 20_000,
  /** The largest `max_height_m`; the smallest is anything above 0. */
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
