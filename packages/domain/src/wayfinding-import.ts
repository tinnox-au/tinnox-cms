import {
  WAYFINDING_AREA_KINDS,
  WAYFINDING_FILES,
  WAYFINDING_LIMITS,
  WAYFINDING_PLACE_KINDS,
  WayfindingOptionalNameSchema,
  wayfindingPlaceNameKey,
  WayfindingPlaceNameSchema,
  type WayfindingArea,
  type WayfindingAreaKind,
  type WayfindingCoordinate,
  type WayfindingFile,
  type WayfindingMap,
  type WayfindingPlace,
  type WayfindingPlaceKind,
  type WayfindingRoad,
} from '@tinnox/contracts';
import {
  coordinateKey,
  createMetreGrid,
  distanceM,
  interpolate,
  item,
  localFrame,
  nearestOnSegment,
  roundCoordinate,
  toMetres,
  type LocalFrame,
  type WayfindingLonLat,
  type Xy,
} from './wayfinding-metres.ts';

// The import checker of a wayfinding map: three GeoJSON files as QGIS or GDAL export them go in,
// and either the normalised map or a list of faults comes out. Pure: the same code checks a map
// in the browser, before it is sent, and on the server, before it is stored.
//
// The reader of a message is someone new to mapping, so each one names the feature, says what
// is wrong and what to do about it in QGIS's words. A message counts features from 1, in file
// order (the row order of the attribute table); `featureIndex` counts from 0.

/** The distances the checker decides by, in metres. */
export const WAYFINDING_CHECKS = Object.freeze({
  /** Closer than this without being the same point is a snapping mistake. */
  snapM: 2,
  /**
   * Two roads that share a junction run close together as they leave it. Bends of the two roads
   * that both lie within this distance of the shared junction are not a "shared bend" fault.
   */
  junctionClearanceM: 10,
  /**
   * Two roads that run within this distance of each other for longer than this are drawn over
   * the same stretch (`overlapping_roads`). 5 cm: a few times the 1 cm the coordinates are
   * rounded to, so a vertex snapped onto the other road still counts, and far less than the gap
   * between any two real lanes.
   */
  sameStretchM: 0.05,
  /** A place further than this from every road gets a warning. */
  placeWarnM: 20,
  /** A place further than this from every road is refused. */
  placeFaultM: 50,
  /** Faults listed for one check of the road network; one more fault says the rest are not listed. */
  maxListedPerCheck: 100,
});

/** Every fault code, in the order the checks run. A fault refuses the import. */
export const WAYFINDING_FAULT_CODES = [
  'not_feature_collection',
  'wrong_crs',
  'too_many_features',
  'bad_feature',
  'null_geometry',
  'wrong_geometry_type',
  'multi_part_geometry',
  'bad_coordinates',
  'third_coordinate',
  'coordinates_not_degrees',
  'swapped_axes',
  'latitude_too_far',
  'road_too_few_points',
  'road_is_loop',
  'ring_not_closed',
  'area_too_few_points',
  'name_not_text',
  'name_too_long',
  'name_has_control_characters',
  'place_name_missing',
  'duplicate_place_name',
  'oneway_not_boolean',
  'bad_max_height',
  'bad_kind',
  'no_roads',
  'no_places',
  'too_many_vertices',
  'crosses_antimeridian',
  'site_too_large',
  'unsnapped_endpoints',
  'unsplit_junction',
  'shared_interior_vertex',
  'overlapping_roads',
  'place_far_from_road',
  'more_faults_not_listed',
] as const;
export type WayfindingFaultCode = (typeof WAYFINDING_FAULT_CODES)[number];

/** Every warning code. A warning is shown and the import is accepted. */
export const WAYFINDING_WARNING_CODES = [
  'place_off_road',
  'network_in_pieces',
  'roads_cross_without_junction',
] as const;
export type WayfindingWarningCode = (typeof WAYFINDING_WARNING_CODES)[number];

export interface WayfindingFinding<Code extends string> {
  /** Stable: tests and translations key on it. The message may be reworded. */
  readonly code: Code;
  /** The file to open, or null when the finding is about the map as a whole. */
  readonly file: WayfindingFile | null;
  /** The feature's position in its file, counted from 0, or null when it is not about one feature. */
  readonly featureIndex: number | null;
  /** The feature's name when it has a usable one. */
  readonly featureName: string | null;
  /** Where to look on the map, when there is such a point. */
  readonly at: WayfindingLonLat | null;
  /** Plain English: what is wrong and what to do. */
  readonly message: string;
}
export type WayfindingFault = WayfindingFinding<WayfindingFaultCode>;
export type WayfindingWarning = WayfindingFinding<WayfindingWarningCode>;

export interface WayfindingImportInput {
  /** Each file as parsed JSON (`JSON.parse` of the .geojson text). */
  readonly roads: unknown;
  readonly places: unknown;
  readonly areas: unknown;
}

export interface WayfindingImportResult {
  /** The normalised map; null exactly when `faults` is not empty. */
  readonly map: WayfindingMap | null;
  readonly faults: readonly WayfindingFault[];
  readonly warnings: readonly WayfindingWarning[];
}

/** Which feature a finding is about. */
interface Ref {
  readonly file: WayfindingFile;
  readonly index: number;
  readonly name: string | null;
}

interface Findings {
  readonly faults: WayfindingFault[];
  readonly warnings: WayfindingWarning[];
}

const NOUN = { roads: 'road', places: 'place', areas: 'area' } as const;
const GEOMETRY = {
  roads: { type: 'LineString', plural: 'lines' },
  places: { type: 'Point', plural: 'points' },
  areas: { type: 'Polygon', plural: 'polygons' },
} as const;

const EXPORT_AGAIN =
  'In QGIS, right-click the layer, choose Export > Save Features As, and set the CRS to EPSG:4326 (WGS 84).';

/** `road 5 "North Road"`, or `road 5` when it has no usable name. */
function label(ref: Ref): string {
  const noun = `${NOUN[ref.file]} ${ref.index + 1}`;
  return ref.name === null ? noun : `${noun} "${ref.name}"`;
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function lonLat(point: WayfindingCoordinate): WayfindingLonLat {
  return { lon: point[0], lat: point[1] };
}

function addFault(
  out: Findings,
  code: WayfindingFaultCode,
  about: Ref | WayfindingFile | null,
  at: WayfindingLonLat | null,
  message: string,
): void {
  out.faults.push(finding(code, about, at, message));
}

function finding<Code extends string>(
  code: Code,
  about: Ref | WayfindingFile | null,
  at: WayfindingLonLat | null,
  message: string,
): WayfindingFinding<Code> {
  if (about === null || typeof about === 'string') {
    return { code, file: about, featureIndex: null, featureName: null, at, message };
  }
  return {
    code,
    file: about.file,
    featureIndex: about.index,
    featureName: about.name,
    at,
    message,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isList(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

/**
 * A string from a file, fit to quote in a message: control characters, text-direction and other
 * invisible format characters, line and paragraph separators and lone surrogates are removed,
 * and it is cut to `max` characters. Every raw value a finding quotes goes through this; a name
 * is quoted only once the text rules have accepted it.
 */
function fileText(raw: string, max: number): string {
  const characters = [...raw.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, '')];
  const kept = characters.slice(0, max).join('');
  return characters.length > max ? `${kept}…` : kept;
}

/** A number as a message shows it: at most three decimals. */
function shown(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

/** A short distance, to the centimetre. */
function gapText(metres: number): string {
  return metres < 0.005 ? 'less than 0.01 m' : `${metres.toFixed(2)} m`;
}

// ---------------------------------------------------------------------------------------------
// Reading one file

/** The `crs` member old exports carry. Longitude and latitude go by either of these names. */
const DEGREES_CRS = /(?:CRS84|EPSG:{1,2}4326)$/i;

/** The name inside a `crs` member, or a few words about a member that has none. */
function crsName(crs: unknown): string {
  if (isRecord(crs) && isRecord(crs.properties) && typeof crs.properties.name === 'string') {
    return crs.properties.name;
  }
  return 'an unrecognised one';
}

/** The features of a file, or null (and a fault) when the file cannot be read as a whole. */
function readCollection(file: WayfindingFile, raw: unknown, out: Findings): unknown[] | null {
  if (!isRecord(raw) || raw.type !== 'FeatureCollection' || !isList(raw.features)) {
    addFault(
      out,
      'not_feature_collection',
      file,
      null,
      `The ${file} file is not a GeoJSON FeatureCollection. Export the ${NOUN[file]} layer from QGIS with Export > Save Features As and the format GeoJSON, and choose that file.`,
    );
    return null;
  }
  if (raw.crs !== undefined && raw.crs !== null) {
    const name = crsName(raw.crs);
    if (!DEGREES_CRS.test(name)) {
      addFault(
        out,
        'wrong_crs',
        file,
        null,
        `The ${file} file says its coordinate system is ${fileText(name, 80)}, not longitude and latitude. ${EXPORT_AGAIN}`,
      );
      return null;
    }
  }
  if (raw.features.length > WAYFINDING_LIMITS.maxFeaturesPerFile) {
    addFault(
      out,
      'too_many_features',
      file,
      null,
      `The ${file} file has ${raw.features.length} features; a map takes at most ${WAYFINDING_LIMITS.maxFeaturesPerFile} in one file. Export only the ${file} of this one site (select them and tick "Save only selected features").`,
    );
    return null;
  }
  return raw.features;
}

/** What went wrong with the coordinates of one file, told once for the file. */
interface CoordinateTally {
  outOfRange: number;
  firstOutOfRange: { ref: Ref; lon: number; lat: number } | null;
  swapped: number;
  firstSwapped: { ref: Ref; lon: number; lat: number } | null;
  /** In range, but further from the equator than a map may lie. */
  polar: number;
  firstPolar: { ref: Ref; lon: number; lat: number } | null;
  /** Coordinates that carry more than two numbers: a height, a measure. */
  extra: number;
  firstExtra: { ref: Ref; lon: number; lat: number } | null;
}

/** The reading of one feature's geometry. */
interface Reading {
  readonly ref: Ref;
  readonly tally: CoordinateTally;
  /** A coordinate that is not a pair of numbers: told once for the feature. */
  malformed: boolean;
  /** A coordinate out of range: told once for the file. */
  outside: boolean;
}

/**
 * One `[lon, lat]` rounded to 7 decimals; null when it is unusable. A third number is counted,
 * for the fault that refuses the file: dropped without a word, it would join two points drawn
 * one above the other on different floors. The pair is still read, so the other checks run.
 */
function readPosition(raw: unknown, reading: Reading): WayfindingCoordinate | null {
  if (!isList(raw) || raw.length < 2) {
    reading.malformed = true;
    return null;
  }
  const [lon, lat] = raw;
  if (
    typeof lon !== 'number' ||
    typeof lat !== 'number' ||
    !Number.isFinite(lon) ||
    !Number.isFinite(lat)
  ) {
    reading.malformed = true;
    return null;
  }
  if (Math.abs(lon) > 180 || Math.abs(lat) > 90) {
    reading.outside = true;
    const tally = reading.tally;
    // Latitude out of range while the pair read the other way round is valid: the axes are swapped.
    if (Math.abs(lon) <= 90 && Math.abs(lat) <= 180) {
      tally.swapped += 1;
      tally.firstSwapped ??= { ref: reading.ref, lon, lat };
    } else {
      tally.outOfRange += 1;
      tally.firstOutOfRange ??= { ref: reading.ref, lon, lat };
    }
    return null;
  }
  if (Math.abs(lat) > WAYFINDING_LIMITS.maxLatitude) {
    reading.outside = true;
    reading.tally.polar += 1;
    reading.tally.firstPolar ??= { ref: reading.ref, lon, lat };
    return null;
  }
  if (raw.length > 2) {
    reading.tally.extra += 1;
    reading.tally.firstExtra ??= { ref: reading.ref, lon, lat };
  }
  return [roundCoordinate(lon), roundCoordinate(lat)];
}

/** A run of coordinates with repeats of the previous one dropped; null when one is unusable. */
function readPositions(raw: unknown, reading: Reading): WayfindingCoordinate[] | null {
  if (!isList(raw)) {
    reading.malformed = true;
    return null;
  }
  const points: WayfindingCoordinate[] = [];
  let usable = true;
  for (const entry of raw) {
    const point = readPosition(entry, reading);
    if (point === null) {
      usable = false;
      continue;
    }
    const last = points[points.length - 1];
    if (last === undefined || last[0] !== point[0] || last[1] !== point[1]) points.push(point);
  }
  return usable ? points : null;
}

/**
 * The coordinates member of a feature's geometry, a one-part multi geometry unwrapped; null
 * (and a fault) when the geometry is missing, of the wrong type or in several parts.
 */
function readGeometry(ref: Ref, raw: unknown, out: Findings): { coordinates: unknown } | null {
  const expected = GEOMETRY[ref.file];
  if (raw === null || raw === undefined) {
    addFault(
      out,
      'null_geometry',
      ref,
      null,
      `${capital(label(ref))} has no geometry: it is a row in the attribute table with nothing drawn. Delete the row in QGIS, or draw the ${NOUN[ref.file]}, and export again.`,
    );
    return null;
  }
  if (!isRecord(raw) || typeof raw.type !== 'string') {
    addFault(
      out,
      'bad_feature',
      ref,
      null,
      `${capital(label(ref))} has a geometry that is not GeoJSON. Export the layer again from QGIS as GeoJSON.`,
    );
    return null;
  }
  if (raw.type === expected.type) return { coordinates: raw.coordinates };
  if (raw.type === `Multi${expected.type}`) {
    const parts = raw.coordinates;
    if (isList(parts) && parts.length === 1) return { coordinates: parts[0] };
    if (isList(parts) && parts.length === 0) {
      addFault(
        out,
        'null_geometry',
        ref,
        null,
        `${capital(label(ref))} has an empty geometry: nothing is drawn for it. Delete it in QGIS, or draw it, and export again.`,
      );
      return null;
    }
    if (isList(parts)) {
      addFault(
        out,
        'multi_part_geometry',
        ref,
        null,
        `${capital(label(ref))} is one feature made of ${parts.length} separate parts. Each ${NOUN[ref.file]} must be one part: in QGIS run Vector > Geometry Tools > Multipart to Singleparts on the layer, then export again.`,
      );
      return null;
    }
    return { coordinates: parts };
  }
  addFault(
    out,
    'wrong_geometry_type',
    ref,
    null,
    `${capital(label(ref))} is a ${fileText(raw.type, 40)}, but the ${ref.file} file must hold only ${expected.plural} (${expected.type}). Check that you chose the right layer for the ${ref.file} file.`,
  );
  return null;
}

/** A name the text rules accept, or the fault that says why not. */
function readName(
  ref: Ref,
  raw: unknown,
  required: boolean,
  out: Findings,
): { name: string | null } | null {
  const what = `${NOUN[ref.file]} ${ref.index + 1}`;
  if (raw === undefined || raw === null) {
    if (!required) return { name: null };
    addFault(
      out,
      'place_name_missing',
      ref,
      null,
      `${capital(what)} has no name. A driver picks a destination by its name: fill in the "name" field in the attribute table.`,
    );
    return null;
  }
  if (typeof raw !== 'string') {
    addFault(
      out,
      'name_not_text',
      ref,
      null,
      `The name of ${what} is not text. In QGIS the "name" field must be of type Text (string).`,
    );
    return null;
  }
  const parsed = (required ? WayfindingPlaceNameSchema : WayfindingOptionalNameSchema).safeParse(
    raw,
  );
  if (parsed.success) return { name: parsed.data };
  const reasons = parsed.error.issues.map((issue) => issue.code);
  if (reasons.includes('too_small')) {
    addFault(
      out,
      'place_name_missing',
      ref,
      null,
      `${capital(what)} has a blank name. A driver picks a destination by its name: fill in the "name" field in the attribute table.`,
    );
  } else if (reasons.includes('too_big')) {
    addFault(
      out,
      'name_too_long',
      ref,
      null,
      `The name of ${what} is ${raw.trim().length} characters long; the limit is ${WAYFINDING_LIMITS.maxNameLength}. Shorten it in the attribute table.`,
    );
  } else {
    addFault(
      out,
      'name_has_control_characters',
      ref,
      null,
      `The name of ${what} contains invisible characters (a line break, a tab or a text-direction mark), often from pasting. Type the name again by hand in the attribute table.`,
    );
  }
  return null;
}

/** The kind of a place or an area, or null (and a fault) when it is not in the list. */
function readKind<Kind extends string>(
  ref: Ref,
  raw: unknown,
  kinds: readonly Kind[],
  out: Findings,
): Kind | null {
  const kind = kinds.find((candidate) => candidate === raw);
  if (kind !== undefined) return kind;
  const given =
    typeof raw === 'string' ? `"${fileText(raw, 40)}"` : raw === undefined ? 'missing' : 'not text';
  addFault(
    out,
    'bad_kind',
    ref,
    null,
    `The kind of ${label(ref)} is ${given}. It must be one of: ${kinds.join(', ')} (lower case, spelled exactly). Correct the "kind" field in the attribute table.`,
  );
  return null;
}

/** One feature as read: its geometry when that is usable, and the whole feature when nothing is wrong with it. */
interface Read<Feature, Shape> {
  readonly ref: Ref;
  readonly shape: Shape | null;
  readonly feature: Feature | null;
}

interface FileReading<Feature, Shape> {
  /** False when the file could not be read as a whole: it has a fault of its own. */
  readonly read: boolean;
  /** False when a coordinate of the file is not longitude and latitude: nothing can be measured. */
  readonly inDegrees: boolean;
  readonly features: readonly Read<Feature, Shape>[];
}

/**
 * The coordinates a feature's geometry holds, counted without reading or copying them: every
 * innermost list (a position, usable or not) at most four deep, as in a MultiPolygon.
 */
function countPositions(value: unknown, depth = 0): number {
  if (!isList(value) || value.length === 0 || depth > 3) return 0;
  if (!isList(value[0])) return 1;
  let count = 0;
  for (const entry of value) count += countPositions(entry, depth + 1);
  return count;
}

/** The coordinates of every feature of a file, counted before any is read. */
function countFileVertices(entries: readonly unknown[] | null): number {
  let count = 0;
  for (const entry of entries ?? []) {
    if (isRecord(entry) && isRecord(entry.geometry)) {
      count += countPositions(entry.geometry.coordinates);
    }
  }
  return count;
}

/** Reads the features of one file with `readOne`, then tells the coordinate faults once. */
function readFeatures<Feature, Shape>(
  file: WayfindingFile,
  entries: readonly unknown[] | null,
  out: Findings,
  readOne: (
    ref: Ref,
    properties: Record<string, unknown>,
    geometry: unknown,
    reading: Reading,
  ) => { shape: Shape | null; feature: Feature | null },
): FileReading<Feature, Shape> {
  if (entries === null) return { read: false, inDegrees: true, features: [] };
  const tally: CoordinateTally = {
    outOfRange: 0,
    firstOutOfRange: null,
    swapped: 0,
    firstSwapped: null,
    polar: 0,
    firstPolar: null,
    extra: 0,
    firstExtra: null,
  };
  const features: Read<Feature, Shape>[] = [];
  entries.forEach((entry, index) => {
    const bare: Ref = { file, index, name: null };
    const properties = isRecord(entry) ? (entry.properties ?? {}) : null;
    if (!isRecord(entry) || entry.type !== 'Feature' || !isRecord(properties)) {
      addFault(
        out,
        'bad_feature',
        bare,
        null,
        `${capital(label(bare))} is not a GeoJSON feature. Export the layer again from QGIS as GeoJSON; do not edit the file by hand.`,
      );
      features.push({ ref: bare, shape: null, feature: null });
      return;
    }
    // The name goes into messages only once the text rules have accepted it.
    const named =
      typeof properties.name === 'string'
        ? WayfindingOptionalNameSchema.safeParse(properties.name)
        : null;
    const ref: Ref = { file, index, name: named?.success === true ? named.data : null };
    const reading: Reading = { ref, tally, malformed: false, outside: false };
    const read = readOne(ref, properties, entry.geometry, reading);
    if (reading.malformed) {
      addFault(
        out,
        'bad_coordinates',
        ref,
        null,
        `${capital(label(ref))} has coordinates that are not pairs of numbers. Export the layer again from QGIS as GeoJSON; do not edit the file by hand.`,
      );
    }
    const broken = reading.malformed || reading.outside;
    features.push({
      ref,
      shape: broken ? null : read.shape,
      feature: broken ? null : read.feature,
    });
  });
  if (tally.firstExtra !== null) {
    const { ref, lon, lat } = tally.firstExtra;
    addFault(
      out,
      'third_coordinate',
      ref,
      { lon, lat },
      `${tally.extra} coordinates in the ${file} file carry a third number, a height (${label(ref)} is the first). A map keeps no heights, and two points drawn one above the other would be joined into one. Export the layer again without them: in QGIS's "Save Vector Layer as" dialog, under Geometry, untick "Include z-dimension".`,
    );
  }
  if (tally.firstSwapped !== null) {
    const { ref, lon, lat } = tally.firstSwapped;
    addFault(
      out,
      'swapped_axes',
      ref,
      { lon: lat, lat: lon },
      `${tally.swapped} coordinates in the ${file} file look like latitude then longitude (${label(ref)} has ${shown(lon)}, ${shown(lat)}). GeoJSON needs longitude first. Do not edit the numbers by hand. ${EXPORT_AGAIN}`,
    );
  }
  if (tally.firstOutOfRange !== null) {
    const { ref, lon, lat } = tally.firstOutOfRange;
    addFault(
      out,
      'coordinates_not_degrees',
      ref,
      null,
      `${tally.outOfRange} coordinates in the ${file} file are not longitude and latitude in degrees (${label(ref)} has ${shown(lon)}, ${shown(lat)}). These look like metres in a projected coordinate system. ${EXPORT_AGAIN}`,
    );
  }
  if (tally.firstPolar !== null) {
    const { ref, lon, lat } = tally.firstPolar;
    addFault(
      out,
      'latitude_too_far',
      ref,
      null,
      `${tally.polar} coordinates in the ${file} file are further than ${WAYFINDING_LIMITS.maxLatitude} degrees from the equator (${label(ref)} has ${shown(lon)}, ${shown(lat)}). A map cannot be measured or drawn that close to a pole. If the site is not there, the numbers are latitude then longitude, or in another coordinate system. ${EXPORT_AGAIN}`,
    );
  }
  return {
    read: true,
    inDegrees:
      tally.firstSwapped === null && tally.firstOutOfRange === null && tally.firstPolar === null,
    features,
  };
}

/** `[lon, lat]` exactly as the file wrote it, before rounding. */
type RawPair = readonly [number, number];

/** A road's usable geometry: its coordinates as the map keeps them, and its ends as written. */
interface RoadShape {
  readonly points: WayfindingCoordinate[];
  readonly rawEnds: readonly [RawPair, RawPair];
  /** True only when the file says `oneway: true`. */
  readonly oneway: boolean;
}

/** The first two numbers of a coordinate that `readPosition` accepted. */
function rawPair(entry: unknown): RawPair {
  const [lon, lat] = isList(entry) ? entry : [];
  return typeof lon === 'number' && typeof lat === 'number' ? [lon, lat] : [Number.NaN, Number.NaN];
}

function readRoads(
  entries: readonly unknown[] | null,
  out: Findings,
): FileReading<WayfindingRoad, RoadShape> {
  return readFeatures('roads', entries, out, (ref, properties, rawGeometry, reading) => {
    const before = out.faults.length;
    const geometry = readGeometry(ref, rawGeometry, out);
    const points = geometry === null ? null : readPositions(geometry.coordinates, reading);
    let line = points;
    if (points !== null && points.length < 2) {
      line = null;
      addFault(
        out,
        'road_too_few_points',
        ref,
        points[0] === undefined ? null : lonLat(points[0]),
        `${capital(label(ref))} has fewer than two different points, so it has no length. Delete it in QGIS, or draw it again from one junction to the next.`,
      );
    } else if (points !== null) {
      const [first, last] = [item(points, 0), item(points, points.length - 1)];
      if (coordinateKey(first) === coordinateKey(last)) {
        addFault(
          out,
          'road_is_loop',
          ref,
          lonLat(first),
          `${capital(label(ref))} starts and ends at the same point (a closed loop). Split it into two or more separate roads with the Split Features tool, so that each road runs from one junction to a different one.`,
        );
      }
    }

    const name = readName(ref, properties.name, false, out);
    const oneway = properties.oneway ?? false;
    if (typeof oneway !== 'boolean') {
      addFault(
        out,
        'oneway_not_boolean',
        ref,
        null,
        `The "oneway" field of ${label(ref)} is not true or false. In QGIS the field must be of type Boolean (not a number or text): true for a road driven only in the direction it was drawn, false or empty otherwise.`,
      );
    }
    const height = properties.max_height_m ?? null;
    const heightOk =
      height === null ||
      (typeof height === 'number' && height > 0 && height <= WAYFINDING_LIMITS.maxHeightM);
    if (!heightOk) {
      addFault(
        out,
        'bad_max_height',
        ref,
        null,
        `The "max_height_m" field of ${label(ref)} must be a number of metres above 0 and at most ${WAYFINDING_LIMITS.maxHeightM}, or empty when nothing is over the road. In QGIS the field must be of type Decimal number.`,
      );
    }
    const written = geometry !== null && isList(geometry.coordinates) ? geometry.coordinates : [];
    const shape: RoadShape | null =
      line === null
        ? null
        : {
            points: line,
            rawEnds: [rawPair(written[0]), rawPair(written[written.length - 1])],
            oneway: oneway === true,
          };
    if (
      out.faults.length > before ||
      line === null ||
      name === null ||
      typeof oneway !== 'boolean' ||
      (height !== null && typeof height !== 'number')
    ) {
      return { shape, feature: null };
    }
    return {
      shape,
      feature: {
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: line },
        properties: { name: name.name, oneway, max_height_m: height },
      },
    };
  });
}

function readPlaces(
  entries: readonly unknown[] | null,
  out: Findings,
): FileReading<WayfindingPlace, WayfindingCoordinate> {
  // By wayfindingPlaceNameKey: names that differ only in capitals, spaces or invisible
  // characters look the same in the destination list.
  const firstUse = new Map<string, { index: number; name: string }>();
  return readFeatures('places', entries, out, (ref, properties, rawGeometry, reading) => {
    const before = out.faults.length;
    const geometry = readGeometry(ref, rawGeometry, out);
    const point = geometry === null ? null : readPosition(geometry.coordinates, reading);
    const name = readName(ref, properties.name, true, out);
    const kind = readKind<WayfindingPlaceKind>(ref, properties.kind, WAYFINDING_PLACE_KINDS, out);
    if (name !== null && name.name !== null) {
      const key = wayfindingPlaceNameKey(name.name);
      const earlier = firstUse.get(key);
      if (earlier === undefined) firstUse.set(key, { index: ref.index, name: name.name });
      else {
        const same =
          earlier.name === name.name
            ? `Place ${ref.index + 1} and place ${earlier.index + 1} are both named "${name.name}"`
            : `Place ${ref.index + 1} "${name.name}" and place ${earlier.index + 1} "${earlier.name}" look the same in the destination list: the names differ only in capitals, spaces or invisible characters`;
        addFault(
          out,
          'duplicate_place_name',
          ref,
          point === null ? null : lonLat(point),
          `${same}. A driver picks a destination by its name, so each place needs its own: rename one of them (for example "${name.name} 2").`,
        );
      }
    }
    if (
      out.faults.length > before ||
      point === null ||
      name === null ||
      name.name === null ||
      kind === null
    ) {
      return { shape: point, feature: null };
    }
    return {
      shape: point,
      feature: {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: point },
        properties: { name: name.name, kind },
      },
    };
  });
}

function readAreas(
  entries: readonly unknown[] | null,
  out: Findings,
): FileReading<WayfindingArea, WayfindingCoordinate[][]> {
  return readFeatures('areas', entries, out, (ref, properties, rawGeometry, reading) => {
    const before = out.faults.length;
    const geometry = readGeometry(ref, rawGeometry, out);
    let rings: WayfindingCoordinate[][] | null = null;
    if (geometry !== null) {
      if (!isList(geometry.coordinates) || geometry.coordinates.length === 0) {
        reading.malformed = true;
      } else {
        const read = geometry.coordinates.map((points) => readPositions(points, reading));
        rings = read.every((points) => points !== null) ? read : null;
      }
    }
    // One fault for the area, about its first ring that is wrong.
    const wrong = (rings ?? []).find(
      (points) =>
        points.length < 4 ||
        coordinateKey(item(points, 0)) !== coordinateKey(item(points, points.length - 1)),
    );
    const [first, last] = [wrong?.[0], wrong?.[wrong.length - 1]];
    if (wrong !== undefined) rings = null;
    if (first === undefined || last === undefined) {
      // An empty ring is not a run of coordinates at all.
      if (wrong !== undefined) reading.malformed = true;
    } else if (coordinateKey(first) !== coordinateKey(last)) {
      addFault(
        out,
        'ring_not_closed',
        ref,
        lonLat(last),
        `The outline of ${label(ref)} is not closed: it does not end on the point it starts from. Export the layer again from QGIS as GeoJSON (QGIS closes every polygon); do not edit the file by hand.`,
      );
    } else {
      addFault(
        out,
        'area_too_few_points',
        ref,
        lonLat(first),
        `The outline of ${label(ref)} has fewer than three different corners, so it encloses nothing. Delete it in QGIS or draw it again.`,
      );
    }
    const name = readName(ref, properties.name, false, out);
    const kind = readKind<WayfindingAreaKind>(ref, properties.kind, WAYFINDING_AREA_KINDS, out);
    if (out.faults.length > before || rings === null || name === null || kind === null) {
      return { shape: rings, feature: null };
    }
    return {
      shape: rings,
      feature: {
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: rings },
        properties: { name: name.name, kind },
      },
    };
  });
}

// ---------------------------------------------------------------------------------------------
// The checks in metres

/** A road as the network checks see it: its vertices in degrees and in local metres. */
interface Line {
  readonly ref: Ref;
  readonly points: readonly WayfindingCoordinate[];
  readonly xy: readonly Xy[];
  readonly startKey: string;
  readonly endKey: string;
  /** The ends as the file wrote them, before rounding. */
  readonly rawEnds: readonly [RawPair, RawPair];
  readonly oneway: boolean;
}

/** Faults of one check, listed up to the limit; `close` then says that more were found. */
function listed(out: Findings, plural: string) {
  let count = 0;
  let full = false;
  return {
    /** True once a fault was found beyond the limit: the check may stop looking. */
    isFull: () => full,
    add(code: WayfindingFaultCode, ref: Ref, at: WayfindingLonLat | null, message: string): void {
      if (count >= WAYFINDING_CHECKS.maxListedPerCheck) {
        full = true;
        return;
      }
      count += 1;
      addFault(out, code, ref, at, message);
    },
    close(): void {
      if (!full) return;
      addFault(
        out,
        'more_faults_not_listed',
        'roads',
        null,
        `More than ${WAYFINDING_CHECKS.maxListedPerCheck} ${plural} were found; only the first ${WAYFINDING_CHECKS.maxListedPerCheck} are listed. Fix those and import again.`,
      );
    },
  };
}

/** An end of a road: `end` 0 is where it was drawn from. */
interface End {
  readonly line: Line;
  readonly road: number;
  readonly xy: Xy;
  readonly point: WayfindingCoordinate;
  readonly key: string;
  /** The key of the same road's other end. */
  readonly otherKey: string;
  readonly raw: RawPair;
}

function endsOf(lines: readonly Line[]): End[] {
  return lines.flatMap((line, road) => {
    const last = line.points.length - 1;
    return [
      {
        line,
        road,
        xy: item(line.xy, 0),
        point: item(line.points, 0),
        key: line.startKey,
        otherKey: line.endKey,
        raw: line.rawEnds[0],
      },
      {
        line,
        road,
        xy: item(line.xy, last),
        point: item(line.points, last),
        key: line.endKey,
        otherKey: line.startKey,
        raw: line.rawEnds[1],
      },
    ];
  });
}

/**
 * UNSNAPPED ENDPOINTS: two road ends within the snap distance that are not the same point. The
 * same point is the same digits in the file: ends that differ there are refused even when they
 * round to one coordinate, so that a gap of a few millimetres is not joined or refused by where
 * the rounding falls. QGIS writes a snapped vertex with identical digits in every feature.
 */
function checkUnsnappedEnds(ends: readonly End[], out: Findings): void {
  const { snapM } = WAYFINDING_CHECKS;
  const faults = listed(out, 'road ends that nearly meet');
  const grid = createMetreGrid(snapM);
  ends.forEach((end, id) => grid.addPoint(end.xy, id));
  for (const [id, end] of ends.entries()) {
    if (faults.isFull()) break;
    grid.near(end.xy, 1, (otherId) => {
      if (otherId <= id) return;
      const other = item(ends, otherId);
      if (other.key === end.key) {
        const written = other.raw[0] === end.raw[0] && other.raw[1] === end.raw[1];
        // The two ends of one road on one point: that is road_is_loop.
        if (written || other.road === end.road) return;
      }
      const gap = distanceM(end.xy, other.xy);
      if (gap > snapM) return;
      if (other.road === end.road) {
        faults.add(
          'unsnapped_endpoints',
          end.line.ref,
          lonLat(end.point),
          `The two ends of ${label(end.line.ref)} are only ${gapText(gap)} apart. Ends closer than ${snapM} m are read as a snapping mistake: if this is a real short link, merge it into the road next to it; if it is meant to be a loop, split it into separate roads that run from one junction to a different one.`,
        );
        return;
      }
      // A road shorter than the snap distance is told once, above, not once per neighbour.
      if (other.key === end.otherKey || end.key === other.otherKey) return;
      faults.add(
        'unsnapped_endpoints',
        end.line.ref,
        lonLat(end.point),
        `${capital(label(end.line.ref))} and ${label(other.line.ref)} end ${gapText(gap)} apart without joining, so a route cannot pass from one to the other. If they should meet, turn snapping on in QGIS (Project > Snapping Options) and move one end onto the other with the Vertex Tool; if they should not, move the ends at least ${snapM} m apart.`,
      );
    });
  }
  faults.close();
}

/**
 * The segments of `line` that an end at `end` is compared with, as a first and a last index
 * (none when first > last). A road that ends on the very same point is joined there, so its run
 * from that end until it leaves the snap distance is left out; so is the run of `end`'s own road
 * next to it. A road with an end that nearly meets `end` is left out whole: that is the
 * unsnapped-ends fault.
 */
function comparedSegments(end: End, line: Line): { first: number; last: number } {
  const { snapM } = WAYFINDING_CHECKS;
  const NONE = { first: 1, last: 0 };
  const lastVertex = line.xy.length - 1;
  const nearlyMeets = (key: string, xy: Xy) => key !== end.key && distanceM(xy, end.xy) <= snapM;
  if (
    nearlyMeets(line.startKey, item(line.xy, 0)) ||
    nearlyMeets(line.endKey, item(line.xy, lastVertex))
  ) {
    return NONE;
  }
  let first = 0;
  let last = lastVertex - 1;
  if (line.startKey === end.key) {
    const outside = line.xy.findIndex((xy) => distanceM(xy, end.xy) > snapM);
    if (outside === -1) return NONE;
    first = outside;
  }
  if (line.endKey === end.key) {
    const outside = line.xy.findLastIndex((xy) => distanceM(xy, end.xy) > snapM);
    if (outside === -1) return NONE;
    last = outside - 1;
  }
  return { first, last };
}

/**
 * UNSPLIT JUNCTION: a road end within the snap distance of another road's interior, or of its
 * own road's interior away from that end (a turning loop drawn as one road that comes back onto
 * its own lane).
 */
function checkUnsplitJunctions(lines: readonly Line[], ends: readonly End[], out: Findings): void {
  const { snapM } = WAYFINDING_CHECKS;
  const faults = listed(out, 'road ends that touch the middle of a road');
  const segments = lines.flatMap((line, road) =>
    line.xy.slice(1).map((b, index) => ({ road, index, a: item(line.xy, index), b })),
  );
  const total = segments.reduce((sum, segment) => sum + distanceM(segment.a, segment.b), 0);
  // Cells of the snap distance, grown on a map with very long roads so that the index stays small.
  const grid = createMetreGrid(Math.max(snapM, total / 20_000));
  segments.forEach((segment, id) => grid.addSegment(segment.a, segment.b, id));
  const seenBy = new Int32Array(segments.length).fill(-1);

  for (const [id, end] of ends.entries()) {
    if (faults.isFull()) break;
    const compared = new Map<number, { first: number; last: number }>();
    const nearest = new Map<number, { distance: number; point: WayfindingCoordinate }>();
    grid.near(end.xy, 2, (segmentId) => {
      if (seenBy[segmentId] === id) return;
      seenBy[segmentId] = id;
      const segment = item(segments, segmentId);
      const line = item(lines, segment.road);
      let range = compared.get(segment.road);
      if (range === undefined) {
        range = comparedSegments(end, line);
        compared.set(segment.road, range);
      }
      if (segment.index < range.first || segment.index > range.last) return;
      const hit = nearestOnSegment(end.xy, segment.a, segment.b);
      if (hit.distance > snapM) return;
      const best = nearest.get(segment.road);
      if (best !== undefined && best.distance <= hit.distance) return;
      const [a, b] = [item(line.points, segment.index), item(line.points, segment.index + 1)];
      nearest.set(segment.road, { distance: hit.distance, point: interpolate(a, b, hit.t) });
    });
    for (const [road, hit] of nearest) {
      const through = item(lines, road).ref;
      const at = { lon: roundCoordinate(hit.point[0]), lat: roundCoordinate(hit.point[1]) };
      if (road === end.road) {
        const where =
          hit.distance < 0.005
            ? 'on its own middle'
            : `${gapText(hit.distance)} from its own middle`;
        faults.add(
          'unsplit_junction',
          through,
          at,
          `${capital(label(through))} ends ${where}, so a route cannot turn there from its end onto the rest of it. Split ${label(through)} at this point with the Split Features tool (snapping on), so that the pieces and the end meet on the same point; a loop must be at least two roads.`,
        );
        continue;
      }
      const how =
        hit.distance < 0.005
          ? `${capital(label(end.line.ref))} ends on ${label(through)}, but ${label(through)} is not split there`
          : `${capital(label(end.line.ref))} ends ${gapText(hit.distance)} from the middle of ${label(through)} without joining it`;
      faults.add(
        'unsplit_junction',
        through,
        at,
        `${how}, so a route cannot turn from one onto the other. Split ${label(through)} here with the Split Features tool (snapping on), so that it becomes two roads that end at this point, and make sure the end of ${label(end.line.ref)} is snapped to the same point.`,
      );
    }
  }
  faults.close();
}

/** SHARED INTERIOR VERTEX: a bend of one road on, or within the snap distance of, a bend of another. */
function checkSharedBends(lines: readonly Line[], out: Findings): void {
  const { snapM, junctionClearanceM } = WAYFINDING_CHECKS;
  const faults = listed(out, 'bends shared by two roads');
  const bends = lines.flatMap((line, road) =>
    line.xy.slice(1, -1).map((xy, n) => {
      const point = item(line.points, n + 1);
      return { line, road, xy, point, key: coordinateKey(point) };
    }),
  );
  const grid = createMetreGrid(snapM);
  bends.forEach((bend, id) => grid.addPoint(bend.xy, id));

  /** True when the two roads share an end and both bends are close to it: they are leaving a junction. */
  const leavingJunction = (a: (typeof bends)[number], b: (typeof bends)[number]): boolean => {
    const endsOfA = [
      { key: a.line.startKey, xy: item(a.line.xy, 0) },
      { key: a.line.endKey, xy: item(a.line.xy, a.line.xy.length - 1) },
    ];
    return endsOfA.some(
      (end) =>
        (end.key === b.line.startKey || end.key === b.line.endKey) &&
        distanceM(a.xy, end.xy) <= junctionClearanceM &&
        distanceM(b.xy, end.xy) <= junctionClearanceM,
    );
  };

  // The nearest bend of each later road, kept in arrays: a crowded cell is the slow case.
  const gapTo = new Float64Array(lines.length).fill(Infinity);
  const bendOf = new Int32Array(lines.length);
  const touched: number[] = [];
  for (const bend of bends) {
    if (faults.isFull()) break;
    grid.near(bend.xy, 1, (otherId) => {
      const other = item(bends, otherId);
      if (other.road <= bend.road) return;
      const same = other.key === bend.key;
      const gap = same ? 0 : distanceM(bend.xy, other.xy);
      if (gap > snapM || (!same && leavingJunction(bend, other))) return;
      const best = gapTo[other.road] ?? Infinity;
      if (best === Infinity) touched.push(other.road);
      if (gap < best) {
        gapTo[other.road] = gap;
        bendOf[other.road] = otherId;
      }
    });
    for (const road of touched) {
      const gap = gapTo[road] ?? 0;
      const other = item(bends, bendOf[road] ?? 0);
      gapTo[road] = Infinity;
      const how =
        other.key === bend.key
          ? 'share a bend point here'
          : `have bend points ${gapText(gap)} apart here`;
      faults.add(
        'shared_interior_vertex',
        bend.line.ref,
        lonLat(bend.point),
        `${capital(label(bend.line.ref))} and ${label(other.line.ref)} ${how}, but neither road ends there, so a route cannot turn from one onto the other. If they join here, split both roads at this point with the Split Features tool so that all the pieces end on the same point; if they do not join, move the bends at least ${snapM} m apart.`,
      );
    }
    touched.length = 0;
  }
  faults.close();
}

/** A segment of a road as the overlap check sees it: its length and direction worked out once. */
interface Run {
  readonly road: number;
  readonly index: number;
  readonly a: Xy;
  readonly lengthM: number;
  /** The unit vector from `a` towards the segment's other end. */
  readonly ux: number;
  readonly uy: number;
  readonly west: number;
  readonly east: number;
  readonly south: number;
  readonly north: number;
}

/**
 * The stretch of a shorter segment that lies alongside a longer one, measured along the longer
 * from its start: its length, and its middle (0 to 1 along the longer). The shorter starts at
 * (`ax`, `ay`) from the longer's start and runs by (`dx`, `dy`); the longer runs along the unit
 * vector (`ux`, `uy`) for `length` metres. Zero length when the shorter is not within
 * `sameStretchM` of the longer over all of that stretch, or the stretch is no longer than
 * `sameStretchM`. Plain numbers in and one reused object out: it runs for up to a few million
 * pairs of segments on a crowded map.
 */
const stretchFound = { lengthM: 0, middle: 0 };
function alongside(
  ax: number,
  ay: number,
  dx: number,
  dy: number,
  ux: number,
  uy: number,
  length: number,
): typeof stretchFound {
  const { sameStretchM } = WAYFINDING_CHECKS;
  stretchFound.lengthM = 0;
  if (length <= sameStretchM) return stretchFound;
  // One end of the stretch alongside is always an end of the shorter: were both cut by the ends
  // of the longer, the shorter would reach past both ends of a segment longer than itself. So
  // an end of the shorter must lie within `sameStretchM` of the longer's line: most pairs fail
  // that (the caller makes this test first, for speed), and it changes nothing that is found.
  const sideA = ax * uy - ay * ux;
  const sideB = sideA + dx * uy - dy * ux;
  if (Math.min(Math.abs(sideA), Math.abs(sideB)) > sameStretchM) return stretchFound;
  const alongA = ax * ux + ay * uy;
  const alongB = alongA + dx * ux + dy * uy;
  const aFirst = alongA <= alongB;
  const lowAlong = aFirst ? alongA : alongB;
  const highAlong = aFirst ? alongB : alongA;
  const lowSide = aFirst ? sideA : sideB;
  const highSide = aFirst ? sideB : sideA;
  const from = Math.max(0, lowAlong);
  const to = Math.min(length, highAlong);
  if (to - from <= sameStretchM) return stretchFound;
  // The shorter is a straight line, so its distance to the side is linear along it: checking
  // the two ends of its stretch alongside the longer checks all of it.
  const span = highAlong - lowAlong;
  const slope = span === 0 ? 0 : (highSide - lowSide) / span;
  const sideFrom = lowSide + (from - lowAlong) * slope;
  const sideTo = lowSide + (to - lowAlong) * slope;
  if (Math.abs(sideFrom) > sameStretchM || Math.abs(sideTo) > sameStretchM) return stretchFound;
  stretchFound.lengthM = to - from;
  stretchFound.middle = (from + to) / 2 / length;
  return stretchFound;
}

/**
 * OVERLAPPING ROADS: two roads drawn over the same stretch, whole or in part, in the same
 * direction or the opposite one. A copy of a road is a second way between its junctions: a
 * route may take either, and a two-way copy undoes a one-way road. A partial overlap (two roads
 * that run along one line for a while, whatever their ends) is the same mistake and is refused
 * the same way, when it is longer than `sameStretchM` and within `sameStretchM` all along. Two
 * different roads between the same two junctions (a loop) do not run along each other and pass.
 * A road that doubles back over itself is not looked for. One fault for each pair of roads.
 */
function checkOverlaps(lines: readonly Line[], out: Findings): void {
  const { sameStretchM } = WAYFINDING_CHECKS;
  const faults = listed(out, 'roads drawn over each other');
  const segments: Run[] = lines.flatMap((line, road) =>
    line.xy.slice(1).map((b, index) => {
      const a = item(line.xy, index);
      const lengthM = distanceM(a, b);
      return {
        road,
        index,
        a,
        lengthM,
        ux: lengthM === 0 ? 0 : (b.x - a.x) / lengthM,
        uy: lengthM === 0 ? 0 : (b.y - a.y) / lengthM,
        west: Math.min(a.x, b.x) - sameStretchM,
        east: Math.max(a.x, b.x) + sameStretchM,
        south: Math.min(a.y, b.y) - sameStretchM,
        north: Math.max(a.y, b.y) + sameStretchM,
      };
    }),
  );
  // Sorted west to east for the sweep: a pair is compared when its boxes overlap, some ten
  // million pairs on a crowded map. What the loop reads is in flat arrays, and `alongside`'s
  // first test is made here, so that the pairs it rejects (nearly all) cost a few
  // multiplications and no call or allocation.
  segments.sort((p, q) => p.west - q.west);
  const count = segments.length;
  const field = (of: (segment: Run) => number) => Float64Array.from(segments, of);
  const [westOf, eastOf, southOf, northOf] = [
    field((segment) => segment.west),
    field((segment) => segment.east),
    field((segment) => segment.south),
    field((segment) => segment.north),
  ];
  const [startX, startY, unitX, unitY, lengthOf] = [
    field((segment) => segment.a.x),
    field((segment) => segment.a.y),
    field((segment) => segment.ux),
    field((segment) => segment.uy),
    field((segment) => segment.lengthM),
  ];
  const roadOf = Int32Array.from(segments, (segment) => segment.road);
  // For each pair of roads (`low` * roads + `high`): the length found alongside, and where the
  // first stretch was found (the longer segment, and how far along it), in flat arrays: a
  // crowded map has tens of thousands of such pairs.
  const roads = lines.length;
  const pairLength = new Float64Array(roads * roads);
  const pairSegment = new Int32Array(roads * roads).fill(-1);
  const pairMiddle = new Float64Array(roads * roads);
  for (let n = 0; n < count; n += 1) {
    const east = eastOf[n] ?? 0;
    const south = southOf[n] ?? 0;
    const north = northOf[n] ?? 0;
    const length = lengthOf[n] ?? 0;
    const road = roadOf[n] ?? -1;
    for (let next = n + 1; next < count; next += 1) {
      if ((westOf[next] ?? 0) > east) break;
      if (roadOf[next] === road || (southOf[next] ?? 0) > north || (northOf[next] ?? 0) < south) {
        continue;
      }
      // Measured along the longer segment, so a short one is not the yardstick of a long one.
      const nLonger = length >= (lengthOf[next] ?? 0);
      const l = nLonger ? n : next;
      const m = nLonger ? next : n;
      const shortLength = lengthOf[m] ?? 0;
      const ax = (startX[m] ?? 0) - (startX[l] ?? 0);
      const ay = (startY[m] ?? 0) - (startY[l] ?? 0);
      const dx = (unitX[m] ?? 0) * shortLength;
      const dy = (unitY[m] ?? 0) * shortLength;
      const ux = unitX[l] ?? 0;
      const uy = unitY[l] ?? 0;
      const sideA = ax * uy - ay * ux;
      const sideB = sideA + dx * uy - dy * ux;
      if (Math.min(Math.abs(sideA), Math.abs(sideB)) > sameStretchM) continue;
      const stretch = alongside(ax, ay, dx, dy, ux, uy, lengthOf[l] ?? 0);
      if (stretch.lengthM === 0) continue;
      const other = roadOf[next] ?? -1;
      const key = road < other ? road * roads + other : other * roads + road;
      pairLength[key] = (pairLength[key] ?? 0) + stretch.lengthM;
      if (pairSegment[key] === -1) {
        pairSegment[key] = l;
        pairMiddle[key] = stretch.middle;
      }
    }
  }
  // In the order of the roads' indexes, as the other checks list theirs.
  for (let key = 0; key < roads * roads && !faults.isFull(); key += 1) {
    const segment = pairSegment[key] ?? -1;
    if (segment === -1) continue;
    const [low, high] = [Math.floor(key / roads), key % roads];
    const long = item(segments, segment);
    const points = item(lines, long.road).points;
    const middle = interpolate(
      item(points, long.index),
      item(points, long.index + 1),
      pairMiddle[key] ?? 0,
    );
    const point: WayfindingCoordinate = [roundCoordinate(middle[0]), roundCoordinate(middle[1])];
    const lengthM = pairLength[key] ?? 0;
    const [first, copy] = [item(lines, low), item(lines, high)];
    const oneway = [first, copy].some((line) => line.oneway);
    faults.add(
      'overlapping_roads',
      copy.ref,
      lonLat(point),
      `${capital(label(copy.ref))} and ${label(first.ref)} are drawn over the same stretch of road here (${lengthM.toFixed(1)} m of it), so a route may take either line${oneway ? ', and a road marked one-way can then be driven against its direction along the other line' : ''}. Draw each stretch once. If one is a copy, delete it in QGIS. If they share only part of their length, split them where they part with the Split Features tool (snapping on) and delete the piece drawn twice. If they are two lanes, draw them apart, as they are on the ground.`,
    );
  }
  faults.close();
}

/** Where two roads, or one road with itself, meet away from a junction; `low` <= `high`. */
interface Crossing {
  readonly low: number;
  readonly high: number;
  /** True: the roads cross. False: a bend of one lies on, or within the snap distance of, the other. */
  readonly crosses: boolean;
  readonly point: WayfindingCoordinate;
}

/** Twice the signed area of the triangle `o`, `p`, `q`: its sign says which side of `o`-`p` `q` is on. */
function turn(o: Xy, p: Xy, q: Xy): number {
  return (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);
}

/**
 * ROADS CROSS WITHOUT JUNCTION, a warning: two roads that cross, or a bend of one within the snap
 * distance of the middle of a segment of another away from a junction they share, or a road that
 * crosses itself. A route cannot turn there, so a crossroads drawn as two crossing lines makes
 * every route detour. Not a fault: a bridge is legitimate. One finding for each pair of roads.
 *
 * Run only on a network with no fault of its own: an end near a road and a bend near a bend are
 * the faults above. Every pair of segments whose boxes overlap is compared, in order from west to
 * east: at most 5,000 segments.
 */
function checkCrossings(lines: readonly Line[], out: Findings): void {
  const { snapM, junctionClearanceM, maxListedPerCheck } = WAYFINDING_CHECKS;
  const segments = lines.flatMap((line, road) =>
    line.xy.slice(1).map((b, index) => {
      const a = item(line.xy, index);
      return {
        road,
        index,
        a,
        b,
        west: Math.min(a.x, b.x) - snapM,
        east: Math.max(a.x, b.x) + snapM,
        south: Math.min(a.y, b.y) - snapM,
        north: Math.max(a.y, b.y) + snapM,
      };
    }),
  );
  type Segment = (typeof segments)[number];
  segments.sort((p, q) => p.west - q.west);
  const found = new Map<number, Crossing>();
  const pairKey = (low: number, high: number) =>
    low * (WAYFINDING_LIMITS.maxFeaturesPerFile + 1) + high;

  /** True when roads `r` and `q` share an end within the junction clearance of `xy`. */
  const nearSharedJunction = (r: number, q: number, xy: Xy): boolean => {
    const [one, other] = [item(lines, r), item(lines, q)];
    return [
      { key: one.startKey, xy: item(one.xy, 0) },
      { key: one.endKey, xy: item(one.xy, one.xy.length - 1) },
    ].some(
      (end) =>
        (end.key === other.startKey || end.key === other.endKey) &&
        distanceM(xy, end.xy) <= junctionClearanceM,
    );
  };

  /** A bend of `s` (one of its two vertices) within the snap distance of the middle of `t`. */
  const bendOn = (s: Segment, t: Segment): WayfindingCoordinate | null => {
    const line = item(lines, s.road);
    for (const n of [s.index, s.index + 1]) {
      if (n === 0 || n === line.xy.length - 1) continue;
      const bend = item(line.xy, n);
      const hit = nearestOnSegment(bend, t.a, t.b);
      if (hit.distance > snapM || hit.t <= 0 || hit.t >= 1) continue;
      if (s.road !== t.road && nearSharedJunction(s.road, t.road, bend)) continue;
      return item(line.points, n);
    }
    return null;
  };

  /** The point where the middles of `s` and `t` cross, or null. */
  const crossingOf = (s: Segment, t: Segment): WayfindingCoordinate | null => {
    const [fromA, fromB] = [turn(t.a, t.b, s.a), turn(t.a, t.b, s.b)];
    const [toA, toB] = [turn(s.a, s.b, t.a), turn(s.a, s.b, t.b)];
    const apart = (p: number, q: number) => (p > 0 && q < 0) || (p < 0 && q > 0);
    if (!apart(fromA, fromB) || !apart(toA, toB)) return null;
    const points = item(lines, s.road).points;
    const [a, b] = [item(points, s.index), item(points, s.index + 1)];
    const point = interpolate(a, b, fromA / (fromA - fromB));
    return [roundCoordinate(point[0]), roundCoordinate(point[1])];
  };

  for (const [n, s] of segments.entries()) {
    for (let next = n + 1; next < segments.length; next += 1) {
      const t = item(segments, next);
      if (t.west > s.east) break;
      if (t.south > s.north || t.north < s.south) continue;
      if (s.road === t.road && Math.abs(s.index - t.index) <= 1) continue;
      const [low, high] = s.road <= t.road ? [s.road, t.road] : [t.road, s.road];
      const key = pairKey(low, high);
      if (found.has(key)) continue;
      const crossing = crossingOf(s, t);
      const bend = crossing === null ? (bendOn(s, t) ?? bendOn(t, s)) : null;
      const point = crossing ?? bend;
      if (point !== null) found.set(key, { low, high, crosses: crossing !== null, point });
    }
  }
  // A road drawn through one bend point twice: a figure of eight on a shared bend.
  for (const [road, line] of lines.entries()) {
    const seen = new Set<string>();
    for (const point of line.points.slice(1, -1)) {
      const key = coordinateKey(point);
      if (seen.has(key) && !found.has(pairKey(road, road))) {
        found.set(pairKey(road, road), { low: road, high: road, crosses: true, point });
      }
      seen.add(key);
    }
  }

  const crossings = [...found.values()].sort((p, q) => p.low - q.low || p.high - q.high);
  for (const { low, high, crosses, point } of crossings.slice(0, maxListedPerCheck)) {
    const [one, other] = [item(lines, low).ref, item(lines, high).ref];
    const message =
      low === high
        ? `${capital(label(one))} crosses itself here without a junction, so a route cannot turn at this point. If drivers can turn here, split the road at this point with the Split Features tool (snapping on), so that the pieces end on the same point; if it passes over itself, as on a bridge, leave it as it is.`
        : `${capital(label(one))} and ${label(other)} ${crosses ? 'cross' : 'touch'} here without a junction${crosses ? '' : ` (a bend of one is within ${snapM} m of the other)`}, so a route cannot turn from one onto the other. If drivers can turn here, split both roads at this point with the Split Features tool (snapping on), so that all the pieces end on the same point; if one passes over the other, as on a bridge, leave them as they are.`;
    out.warnings.push(finding('roads_cross_without_junction', one, lonLat(point), message));
  }
  if (crossings.length > maxListedPerCheck) {
    out.warnings.push(
      finding(
        'roads_cross_without_junction',
        'roads',
        null,
        `More than ${maxListedPerCheck} places where roads cross without a junction were found; only the first ${maxListedPerCheck} are listed.`,
      ),
    );
  }
}

/** The nearest point of any road to `at`. Every segment is tried: at most 500 places times 5,000 segments. */
function nearestRoad(lines: readonly Line[], at: Xy): { distance: number; ref: Ref } | null {
  let best: { distance: number; ref: Ref } | null = null;
  for (const line of lines) {
    for (let n = 1; n < line.xy.length; n += 1) {
      const hit = nearestOnSegment(at, item(line.xy, n - 1), item(line.xy, n));
      if (best === null || hit.distance < best.distance) {
        best = { distance: hit.distance, ref: line.ref };
      }
    }
  }
  return best;
}

/** A place more than 50 m from the nearest road is a fault; one 20 to 50 m away is a warning. */
function checkPlaces(
  lines: readonly Line[],
  places: readonly Read<WayfindingPlace, WayfindingCoordinate>[],
  frame: LocalFrame,
  out: Findings,
): void {
  const { placeWarnM, placeFaultM } = WAYFINDING_CHECKS;
  for (const place of places) {
    if (place.shape === null) continue;
    const road = nearestRoad(lines, toMetres(frame, place.shape[0], place.shape[1]));
    if (road === null || road.distance <= placeWarnM) continue;
    const far = `${capital(label(place.ref))} is ${Math.round(road.distance)} m from the nearest road (${label(road.ref)})`;
    if (road.distance > placeFaultM) {
      addFault(
        out,
        'place_far_from_road',
        place.ref,
        lonLat(place.shape),
        `${far}. A route ends on the road nearest to the place, so a place more than ${placeFaultM} m from every road cannot be reached: draw the road that leads to it, or move the place next to a road.`,
      );
    } else {
      out.warnings.push(
        finding(
          'place_off_road',
          place.ref,
          lonLat(place.shape),
          `${far}. The route will end on that road, ${Math.round(road.distance)} m short of the place. Check that this is the road a driver should arrive by; if not, draw the road that leads to the place.`,
        ),
      );
    }
  }
}

/** A warning when the roads do not all join up, one-way or not. */
function checkPieces(lines: readonly Line[], out: Findings): void {
  const parent = new Map<string, string>();
  const root = (key: string): string => {
    let at = key;
    for (let next = parent.get(at); next !== undefined && next !== at; next = parent.get(at)) {
      at = next;
    }
    parent.set(key, at);
    return at;
  };
  for (const line of lines) {
    for (const key of [line.startKey, line.endKey]) if (!parent.has(key)) parent.set(key, key);
    parent.set(root(line.startKey), root(line.endKey));
  }
  const pieces = new Map<string, Line[]>();
  for (const line of lines) {
    const piece = root(line.startKey);
    pieces.set(piece, [...(pieces.get(piece) ?? []), line]);
  }
  if (pieces.size <= 1) return;
  const smallest = [...pieces.values()].reduce((a, b) => (b.length < a.length ? b : a));
  const example = item(smallest, 0);
  out.warnings.push(
    finding(
      'network_in_pieces',
      example.ref,
      lonLat(item(example.points, 0)),
      `The road network is in ${pieces.size} separate pieces that do not join, so a route cannot go from one piece to another. The smallest piece has ${smallest.length} ${smallest.length === 1 ? 'road' : 'roads'}, ${label(example.ref)} among them. If the pieces should join, check that the ends of the roads are snapped onto the roads they meet.`,
    ),
  );
}

/** A coordinate and the feature it belongs to. */
interface Located {
  readonly ref: Ref;
  readonly point: WayfindingCoordinate;
}

function median(values: number[]): number {
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)] ?? 0;
}

/**
 * The frame of the site, about the centre of its bounding box; null (and a fault) when the box
 * is more than 20 km on its longer side. The fault points at the coordinate furthest from the
 * middle of the others, which is the stray one when a single feature is misplaced.
 */
function siteFrame(located: readonly Located[], out: Findings): LocalFrame | null {
  let [west, east, south, north] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const { point } of located) {
    west = Math.min(west, point[0]);
    east = Math.max(east, point[0]);
    south = Math.min(south, point[1]);
    north = Math.max(north, point[1]);
  }
  const frame = localFrame({ lon: (west + east) / 2, lat: (south + north) / 2 });
  const width = (east - west) * frame.metresPerLon;
  const height = (north - south) * frame.metresPerLat;
  if (Math.max(width, height) <= WAYFINDING_LIMITS.maxSiteSpanM) return frame;

  // One site drawn across longitude 180 has points near +180 and near -180: half the globe
  // apart by their numbers, and a site's width apart once the western ones are counted on from
  // 180. Its middle by the numbers is on the far side of the Earth, so nothing is measured.
  if (east - west > 180) {
    const wrap = (lon: number) => (lon < 0 ? lon + 360 : lon);
    let [wrappedWest, wrappedEast] = [Infinity, -Infinity];
    for (const { point } of located) {
      wrappedWest = Math.min(wrappedWest, wrap(point[0]));
      wrappedEast = Math.max(wrappedEast, wrap(point[0]));
    }
    if ((wrappedEast - wrappedWest) * frame.metresPerLon <= WAYFINDING_LIMITS.maxSiteSpanM) {
      addFault(
        out,
        'crosses_antimeridian',
        null,
        null,
        `The map lies across longitude 180, the line where east meets west: it has points from longitude ${shown(wrappedWest)} east to 180 and from -180 east to ${shown(wrappedEast - 360)}. A site across that line cannot be measured or drawn. The road network was not checked.`,
      );
      return null;
    }
  }

  const middle = localFrame({
    lon: median(located.map(({ point }) => point[0])),
    lat: median(located.map(({ point }) => point[1])),
  });
  let stray: Located | null = null;
  let furthest = -1;
  for (const entry of located) {
    const { x, y } = toMetres(middle, entry.point[0], entry.point[1]);
    if (Math.hypot(x, y) > furthest) {
      furthest = Math.hypot(x, y);
      stray = entry;
    }
  }
  const km = (metres: number) => (metres / 1000).toFixed(1);
  addFault(
    out,
    'site_too_large',
    stray?.ref ?? null,
    stray === null ? null : lonLat(stray.point),
    `The map is ${km(width)} km wide and ${km(height)} km tall; one site is at most ${WAYFINDING_LIMITS.maxSiteSpanM / 1000} km across.${stray === null ? '' : ` The point furthest from the rest belongs to ${label(stray.ref)}: if it was drawn there by mistake, delete or move it.`} Otherwise export only the features of this one site. The road network was not checked.`,
  );
  return null;
}

// ---------------------------------------------------------------------------------------------

/**
 * Checks a wayfinding import and normalises it.
 *
 * Normalised without a word: unknown properties and feature ids are dropped, coordinates are
 * rounded to 7 decimals (about 1 cm), a coordinate that repeats the one before it is dropped, a
 * one-part MultiLineString, MultiPoint or MultiPolygon is unwrapped, a missing or null `oneway`
 * becomes false, a missing `max_height_m` becomes null, names are trimmed, and a road's or an
 * area's name that is blank or shows nothing (only invisible characters) becomes null.
 *
 * Refused, not normalised: a coordinate with a third number (`third_coordinate`).
 *
 * All distances are in local metres about the centre of the map (wayfinding-metres.ts), never
 * in degrees. Nothing can be measured until every coordinate is in degrees and the map is within
 * its limits, so the checks of the road network are left out while a fault says otherwise; the
 * checks that need every road (places near a road, the network in one piece) are left out while
 * a road has no usable geometry, and roads that cross without a junction are looked for only
 * once the road network has no fault. Fix the faults listed and import again to see the rest.
 *
 * Coordinates are rounded only after the road ends are read: two ends join only when the file
 * wrote the same digits for both.
 */
export function checkWayfindingImport(input: WayfindingImportInput): WayfindingImportResult {
  const out: Findings = { faults: [], warnings: [] };
  // A file's own fault is listed just before the faults of its features, as each file is read.
  const fileFaults = (): Findings => ({ faults: [], warnings: [] });
  const ofFile = { roads: fileFaults(), places: fileFaults(), areas: fileFaults() };
  const entries = {
    roads: readCollection('roads', input.roads, ofFile.roads),
    places: readCollection('places', input.places, ofFile.places),
    areas: readCollection('areas', input.areas, ofFile.areas),
  };
  const take = (file: WayfindingFile) => out.faults.push(...ofFile[file].faults);
  // Counted before any coordinate is read or copied: a file past the limit is refused unread.
  const counted = {
    roads: countFileVertices(entries.roads),
    places: countFileVertices(entries.places),
    areas: countFileVertices(entries.areas),
  };
  const total = counted.roads + counted.places + counted.areas;
  if (total > WAYFINDING_LIMITS.maxVertices) {
    WAYFINDING_FILES.forEach(take);
    addFault(
      out,
      'too_many_vertices',
      null,
      null,
      `The map has ${total} points in all (roads ${counted.roads}, places ${counted.places}, areas ${counted.areas}); the limit is ${WAYFINDING_LIMITS.maxVertices}. Simplify the layers with the most points in QGIS (Vector > Geometry Tools > Simplify, with a tolerance of about 0.5 m) and export again. Nothing else was checked.`,
    );
    return { map: null, faults: out.faults, warnings: out.warnings };
  }
  take('roads');
  const roads = readRoads(entries.roads, out);
  take('places');
  const places = readPlaces(entries.places, out);
  take('areas');
  const areas = readAreas(entries.areas, out);

  if (roads.read && roads.features.length === 0) {
    addFault(
      out,
      'no_roads',
      'roads',
      null,
      'The roads file has no roads. A route follows roads: draw at least one, or check that you chose the roads layer for this file.',
    );
  }
  if (places.read && places.features.length === 0) {
    addFault(
      out,
      'no_places',
      'places',
      null,
      'The places file has no places. A driver needs at least one destination: add a point for each gate, dock or other place, or check that you chose the places layer for this file.',
    );
  }

  if (roads.inDegrees && places.inDegrees && areas.inDegrees) {
    const located: Located[] = [
      ...roads.features.flatMap(({ ref, shape }) =>
        (shape?.points ?? []).map((point) => ({ ref, point })),
      ),
      ...places.features.flatMap(({ ref, shape }) =>
        shape === null ? [] : [{ ref, point: shape }],
      ),
      ...areas.features.flatMap(({ ref, shape }) =>
        (shape ?? []).flatMap((points) => points.map((point) => ({ ref, point }))),
      ),
    ];
    const frame = located.length === 0 ? null : siteFrame(located, out);
    const lines: Line[] = roads.features.flatMap(({ ref, shape }) => {
      if (shape === null || frame === null) return [];
      const { points, rawEnds, oneway } = shape;
      return [
        {
          ref,
          points,
          xy: points.map((point) => toMetres(frame, point[0], point[1])),
          startKey: coordinateKey(item(points, 0)),
          endKey: coordinateKey(item(points, points.length - 1)),
          rawEnds,
          oneway,
        },
      ];
    });
    if (frame !== null && lines.length > 0) {
      const ends = endsOf(lines);
      const before = out.faults.length;
      checkUnsnappedEnds(ends, out);
      checkUnsplitJunctions(lines, ends, out);
      checkSharedBends(lines, out);
      checkOverlaps(lines, out);
      const networkFaults = out.faults.length - before;
      if (lines.length === roads.features.length) {
        checkPlaces(lines, places.features, frame, out);
        checkPieces(lines, out);
        if (networkFaults === 0) checkCrossings(lines, out);
      }
    }
  }

  if (out.faults.length > 0) return { map: null, faults: out.faults, warnings: out.warnings };
  const whole = <Feature>(features: readonly Read<Feature, unknown>[]): Feature[] =>
    features.flatMap(({ feature }) => (feature === null ? [] : [feature]));
  return {
    map: {
      roads: { type: 'FeatureCollection', features: whole(roads.features) },
      places: { type: 'FeatureCollection', features: whole(places.features) },
      areas: { type: 'FeatureCollection', features: whole(areas.features) },
    },
    faults: [],
    warnings: out.warnings,
  };
}
