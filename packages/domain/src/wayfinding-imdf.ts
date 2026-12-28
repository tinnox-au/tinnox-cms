import {
  WAYFINDING_FORMAT_V2,
  WAYFINDING_V2_LIMITS,
  parseWayfindingMapV2,
  wayfindingIssueText,
  wayfindingLabelSchema,
  wayfindingOptionalLabelSchema,
  wayfindingRefKey,
  type WayfindingAreaKindV2,
  type WayfindingAreaV2,
  type WayfindingBuildingV2,
  type WayfindingConnectorKind,
  type WayfindingConnectorV2,
  type WayfindingCoordinate,
  type WayfindingLevelV2,
  type WayfindingMapV2,
  type WayfindingMapV2Issue,
  type WayfindingMapV2Parsed,
  type WayfindingPlaceKindV2,
  type WayfindingPlaceV2,
} from '@tinnox/contracts';
import { inPolygon, roundCoordinate } from './wayfinding-metres.ts';

// IMDF (Indoor Mapping Data Format 1.0.0, an OGC Community Standard) to format 2 and back.
//
// Read from the specification's own pages (docs.ogc.org/cs/20-094): Reference (archives,
// FEATURE-ID, LABELS, DOOR, DATE-TIME), Manifest, Categories, and the pages of Venue, Address,
// Building, Footprint, Level, Unit, Opening, Amenity, Anchor, Occupant and Relationship.
//
// Both functions are pure. No archive is unpacked here: the browser unpacks the ZIP and hands
// `importImdf` the parsed `manifest.json` and one parsed value per `<type>.geojson`, and
// `exportImdf` returns the values for the browser to write and pack. Everything the import reads
// is treated as hostile (threat T28): see "Hostile input" below.
//
// IMDF HAS NO PATH NETWORK, and format 2 cannot route without one (its `paths` layer needs at
// least one path). So the import returns a DRAFT: levels, buildings, areas, places and
// connectors, already held to every rule of format 2 that does not concern paths, and a list of
// what a person must still add (`IMDF_IMPORT_NEEDS`). `completeImdfImport(draft, paths)` adds the
// paths and runs `parseWayfindingMapV2`, so the only full document that leaves this module is
// one that parser accepted. The checker (step 1.2) still has to pass it before anything routes.
//
// WHAT THE IMPORT NEVER INVENTS (threat T29: a route trusts what the map says). IMDF does not
// say these, so they are left for a person (`IMDF_IMPORT_NEEDS`) and never guessed:
// - vehicle access: every imported connector is for walking; a vehicle door is dropped;
// - step-free access: only a lift comes in step-free; ramps and moving walkways come in not
//   step-free and are counted for a person to confirm; no entrance is step-free;
// - a direction: an escalator or a moving walkway IMDF gives no direction for is dropped, not
//   made two-way; a lift
//   IMDF gives as directed stays one-way;
// - a join between levels of different ordinals at a door: a principal door joins the outdoor
//   level only when the two share an ordinal.
// And it fails closed on audience (threat T24): whatever IMDF marks restricted, by any rule of
// R14, comes in hidden.
//
// THE MAPPING TABLE. Each row has an id; the tests beside this file are named by it, and a test
// there fails when a row below has no test or a test names no row. "In" is IMDF to format 2,
// "out" is format 2 to IMDF. "Kept" is what a format 2 document exported and imported again
// still holds (the round trip test holds exactly this).
//
// | R01 | manifest.json
// |     | in:  `version` must be "1.0.0"; `language` chooses which entry of every LABELS is read
// |     |      (that tag, else one of its primary language, else the first tag in sorted order).
// |     |      Dropped: `created`, `generated_by`, `extensions` (an extension's members are never
// |     |      read: an unknown member is not trusted).
// |     | out: version "1.0.0", `created` as the caller gives it, `generated_by` "TINNOX CMS",
// |     |      `language` as the caller gives it, `extensions` null.
// | R02 | venue (exactly one; required)
// |     | in:  `restriction` set: everything imported is hidden, connectors included. Its polygon
// |     |      (the largest part) becomes an outdoor level "Outside" (ordinal 0, no building,
// |     |      ref = the venue's id) when no level of the archive is outdoor and outside every
// |     |      building, so that entrances and outdoor paths have a level. A relationship may
// |     |      name the venue as that level; a unit or an opening that does is refused.
// |     |      Dropped: category, name, alt_name, hours, phone, website, display_point, address.
// |     | out: made from the caller's venue name, category and address; its polygon is the box
// |     |      around the EXPORTED levels, its display point that box's centre. A public export
// |     |      of a map with no public level is refused (`IMDF_EXPORT_REFUSED`), not written.
// | R03 | address
// |     | in:  only `unit`, read once per address as the `code` of a place whose anchor names
// |     |      it (a unit longer than four codes is not even parsed). All else is dropped: a
// |     |      postal address is not part of a map.
// |     | out: the caller's venue address; and for each exported business with a `code`, a copy
// |     |      of it whose `unit` is the code. Kept: the code of a business.
// | R04 | building, footprint
// |     | in:  building -> building: ref = id, name, `restriction` -> hidden. Its polygon is its
// |     |      footprint of category ground (else aerial, else subterranean; ties by the lowest
// |     |      id; a MultiPolygon gives its largest part), else the box around its levels: of
// |     |      a public building only the levels that stay public, and with none of those it
// |     |      is hidden; a building with neither is dropped. Dropped: category, alt_name,
// |     |      display_point, address, and every footprint's id, name and other parts.
// |     | out: building (category unspecified, hidden -> restriction "restricted") and one
// |     |      ground footprint. Kept: ref (see R16), name, polygon, audience.
// | R05 | level
// |     | in:  level -> level: ref = id, ordinal, name, short_name (made from the ordinal, "G",
// |     |      "L2", "B1", when missing or over 8 characters), outdoor, building = the first
// |     |      listed building, `restriction` -> hidden; hidden too when ANY building it lists is
// |     |      restricted; everything on a hidden level is hidden, as format 2 requires. A
// |     |      MultiPolygon gives its largest part. Every building it lists must exist. Dropped:
// |     |      category, display_point, address, the second and later buildings it lists.
// |     | out: the same back; category unspecified. Kept: everything but a short name made here.
// | R06 | unit, as an area
// |     | in:  unit -> area: ref = id, level, name, kind by category (`UNIT_AREA_KIND` below:
// |     |      rooms of every sort -> room, walkway/footbridge/ramp/movingwalkway -> corridor,
// |     |      lobby, restroom* -> toilet, stairs/steps -> stairs, elevator -> lift, escalator,
// |     |      foodservice -> shop, parking, unenclosedarea/terrace/vegetation/fieldofplay ->
// |     |      yard, everything else -> other; a room or unspecified unit that holds a business
// |     |      (an occupant's anchor) -> shop). Hidden: a `restriction`, and the back-of-house
// |     |      categories `IMDF_BACK_OF_HOUSE_UNITS` (nonpublic, serverroom, storage, mailroom,
// |     |      privatelounge, kitchen), named or not: a person can make one public, where the
// |     |      reverse mistake publishes a room. A MultiPolygon gives its largest part. Dropped:
// |     |      accessibility (but see R07), alt_name.
// |     | out: area -> unit, kind -> category: room -> room (office, library, firstaid when its
// |     |      label place says so), shop -> room, corridor -> walkway, lobby, toilet ->
// |     |      restroom (restroom.wheelchair), stairs, lift -> elevator, escalator, building ->
// |     |      structure, yard -> unenclosedarea, parking, other -> unspecified. Kept: ref,
// |     |      level, polygon, audience, name, and every kind but building (comes back other)
// |     |      and shop (comes back room unless a business is exported in it).
// |     |      Dropped: category (format 2's list is not IMDF's).
// | R07 | unit, as a place (its label)
// |     | in:  a NAMED unit of a destination category (`UNIT_PLACE_KIND`: rooms, office,
// |     |      library, firstaid, restrooms, elevator, stairs, escalator, parking, foodservice)
// |     |      that holds no business -> also a place: ref = the unit's id, its name, kind by
// |     |      category (a wheelchair restroom or one with accessibility "wheelchair" ->
// |     |      accessible_toilet; parking with "wheelchair" -> accessible_parking), at its
// |     |      display point, else its centroid (worked out about its first corner).
// |     | out: a place inside an area of its level, of a kind that area's unit category can say
// |     |      (`LABEL_KINDS`), becomes that unit's display point (and its name, when the area
// |     |      has none): first the place whose ref is the area's, then the first such place.
// |     |      Kept: kind, level, position, audience; the ref and name become the area's.
// | R08 | occupant, anchor
// |     | in:  occupant -> place at its anchor's point, on its anchor's unit's level: ref = the
// |     |      occupant's id, name, code (R03), kind by category: cafe, coffee, tea... -> cafe;
// |     |      restaurant, fastfood, foodcourt... (`OCCUPANT_FOOD`) -> food; atm -> atm;
// |     |      library -> library; parking -> parking; every other category -> shop. Hidden
// |     |      when its unit is. Dropped: hours, phone, website, validity (a closed business
// |     |      stays; nothing here knows the date), correlation_id, an anchor no occupant names.
// |     | out: shop -> "shopping", food -> "restaurant", cafe -> "cafe", each with an anchor in
// |     |      the smallest exported unit that holds it. Kept: ref, name, kind, code, position.
// |     |      Dropped: category (IMDF's occupant categories are another list), logo (IMDF has
// |     |      none) and hours (ours are the door's own words, IMDF's a notation).
// | R09 | amenity
// |     | in:  amenity -> place on its first unit's level, kind by category (`AMENITY_PLACE_KIND`:
// |     |      entry -> entrance, information*/guestservices/reception.desk -> information,
// |     |      restroom* -> toilet or accessible_toilet, elevator -> lift, stairs, escalator, atm,
// |     |      defibrillator -> aed, firstaid -> first_aid, library, parking* -> parking or
// |     |      accessible_parking, eatingdrinking/foodservice -> food); its name, or one made
// |     |      from the kind ("Toilet"). Hidden when one of its units is. Every other category is
// |     |      dropped, as are hours, phone, website, alt_name, address, correlation_id.
// |     | out: the reverse (accessible kinds carry accessibility ["wheelchair"]), with ONE unit:
// |     |      the smallest exported unit that holds it (a public one before a hidden one).
// |     |      Kept: ref, name, kind, position, audience.
// | R10 | opening
// |     | in:  pedestrian.principal -> a place `entrance` (name, or "Entrance"), and a connector
// |     |      `entrance` joining its level to the outdoor level at the opening's display point
// |     |      (else the middle of its line), only when: the archive has exactly one outdoor
// |     |      level outside every building, the opening's level belongs to a building and has
// |     |      that outdoor level's ordinal, and no traversal (R12) already joins the door.
// |     |      If a one-way or timed ramp, stairs, escalator (R11) or traversal (R12) names the
// |     |      door, it stays a place but gets no automatic entrance, even if the relationship
// |     |      is dropped. Never step-free. Any `access_control` but null or an empty list
// |     |      (a badge reader, or a value of any other shape) hides both. automobile -> dropped
// |     |      (vehicle entrances are drawn by hand). Every other category is dropped (an inside
// |     |      door is part of the path network a person draws), and so are door and alt_name.
// |     | out: none: format 2 keeps no doors.
// | R11 | relationship elevator, stairs, escalator, ramp, movingwalkway
// |     | in:  -> connector lift, stairs, escalator, ramp, travelator: ref = id; its levels are
// |     |      those of the features it names (origin, intermediaries, destination; a unit, an
// |     |      opening or a level), from the lowest ordinal up; one point per level: the
// |     |      point of an opening it names on that level, whatever was named first; else the
// |     |      relationship's MultiPoint when it has one point per level (in the order the
// |     |      levels are first named); else the named unit's display point or centroid.
// |     |      "directed" -> forward when the origin's level comes first, else backward (a
// |     |      directed elevator stays one-way), and dropped when it names no origin or no
// |     |      destination, or both lie on one level (no direction known); "undirected" ->
// |     |      both, except an escalator or a moving walkway, which is dropped (no direction
// |     |      known). A one-way or timed ramp, stairs or escalator also guards each door it
// |     |      names (R10). For walking only, step-free only when it is a lift. Its name is that
// |     |      of the first named unit that has one. Hidden when a unit or opening it names is,
// |     |      when the venue is restricted, or when fewer than two of its levels are public.
// |     |      Dropped: one with `hours` (a direction that changes with the time of day is a
// |     |      closure's job), one whose features lie on fewer than two levels, one that names a
// |     |      feature the archive lacks, one with no point on a level it names.
// |     | out: the reverse, naming on each level the smallest public exported unit that holds
// |     |      the point, else (none, or none found within `IMDF_EXPORT_BUDGET`) the level
// |     |      itself (IMDF's examples name units and openings only; a level is this module's
// |     |      choice), with the points as its MultiPoint geometry. Two
// |     |      ways -> undirected, except an escalator: one directed relationship per direction,
// |     |      as IMDF asks (the second gets a made id, and comes back as a connector of its
// |     |      own). One way -> directed, from where the way starts; for a lift IMDF's examples
// |     |      show undirected, and a one-way lift is written directed all the same, the
// |     |      restrictive reading. Kept: ref, kind, levels, points, direction (a two-way
// |     |      escalator comes back as two one-way ones).
// | R12 | relationship traversal, traversal.path
// |     | in:  a traversal through exactly ONE opening (its intermediary, as IMDF says) whose
// |     |      features lie on exactly two levels of different buildings (or a building and the
// |     |      ground outside) -> connector entrance, as R11, standing at that opening's point
// |     |      on both levels; R10 makes no second connector for that door, and none for a
// |     |      door whose one-way or timed traversal was dropped (it would come in freer than
// |     |      the archive says; it is counted, and joined by hand). IMDF states this
// |     |      join, so one across two ordinals is kept, and counted in the needs for a person to
// |     |      check (`imdfNeedsOrdinalCheck`). Dropped, each with its reason: a traversal with
// |     |      no opening, or with more than one; every other traversal; and every
// |     |      traversal.path (IMDF's "curated path", a hint).
// |     | out: none: IMDF joins a door through an opening, which format 2 does not keep; an
// |     |      entrance connector is left out (`leftOut`).
// | R13 | fixture, section, geofence, kiosk, detail, and any type IMDF 1.0.0 does not define
// |     | in:  not read at all. out: none written.
// | R14 | audience (format 2's `hidden`; IMDF's `restriction`)
// |     | in:  hidden: everything under a restricted venue; a restricted building and its
// |     |      levels; a restricted level, or one listing ANY restricted building, and all on
// |     |      it; a restricted unit, or one of a back-of-house category (R06); a place in a
// |     |      hidden unit or on a hidden level; an opening with access control (R10); a
// |     |      connector naming a hidden unit or opening, or with fewer than two public levels.
// |     |      Nothing is made public that IMDF marked restricted.
// |     | out: a public export (`includeHidden: false`) holds no hidden feature, and its
// |     |      `leftOut` says nothing of hidden ones. A full export writes restriction
// |     |      "restricted" on hidden levels, buildings and units. A place or a connector has
// |     |      nothing in IMDF to say it is restricted, so a hidden place is written only in a
// |     |      unit or on a level that is restricted (and so comes back hidden), and a hidden
// |     |      connector is never written. In a full export, a public area whose ref a hidden
// |     |      place shares gets a made id, so the place its name makes on the way back does
// |     |      not carry that ref; a public export depends on nothing hidden at all: it equals
// |     |      the export of the map with its hidden features removed, `leftOut` included. A
// |     |      public feature can come back hidden (a public place inside a hidden room); a
// |     |      hidden one never comes back public, by name or by ref.
// | R15 | paths
// |     | in:  none: IMDF has no network. The draft needs paths (`IMDF_IMPORT_NEEDS`).
// |     | out: none: IMDF's curated paths are hints, not a network; every path is left out.
// | R16 | ids and refs
// |     | in:  a FEATURE-ID (any UUID, of any version) is the feature's ref, in lower case, so a
// |     |      new delivery of the same archive gives the same refs. A place made from a unit's
// |     |      label (R07) or an opening (R10) shares that feature's id in another layer.
// |     | out: a ref that is a UUID is the feature's id; any other ref gets a UUID made from the
// |     |      caller's `idSeed`, the layer and the ref, the same on every export (IMDF asks
// |     |      that ids stay with a feature across deliveries; these are hash-made, with version
// |     |      4's bits, not random). The venue's and its address's ids are taken first; an id
// |     |      met twice gets a made one, so no two features share an id.
// | R17 | what format 2 has that IMDF lacks a word for
// |     |      area kind `shop` (R06), place kinds `shop` and `food` (R08), `atm` (R08, R09),
// |     |      `escalator` (R06, R09, R11) and `audience` (R14) are mapped above. Left out of an
// |     |      export, and listed in its `leftOut`: places of kind gate, dock, weighbridge,
// |     |      assembly_point and kiosk; a room or office place no area's unit can take as its
// |     |      label; a business or amenity in no exported unit (IMDF places both in a unit);
// |     |      a connector for vehicles only (IMDF's relationships are for people); an entrance
// |     |      connector (R12); a lift that is not step-free (it would come back step-free);
// |     |      a business or amenity whose unit was not settled within the export's work
// |     |      budget (`IMDF_EXPORT_BUDGET`, threat T28); every path. Lost on the way out: a connector's name, modes
// |     |      "both" (comes back walk), step_free (comes back true for a lift only),
// |     |      max_height_m; a path's everything.
//
// HOSTILE INPUT (threat T28), as `parseWayfindingMapV2` does it:
// - Shapes and sizes first: the archive is a Map of at most `maxFiles` entries; each file read is
//   a FeatureCollection of at most `maxFeaturesPerFile` features, all of them together at most
//   `maxFeatures`, the level file at most `maxLevels` (the format's 30, counting the outdoor
//   level the import adds for the venue when the archive has none) and the relationship
//   file at most `maxRelationships`; all of that is looked at before any feature is read.
// - Each feature: at most `maxFeatureValues` values beside its coordinates, counted no deeper
//   than six levels, before anything is read from it; its coordinates counted against one budget
//   for the archive (`maxCoordinates`) BEFORE any is copied, so a geometry of millions of points
//   costs a count, not a copy. A list of ids holds at most `maxIdsPerList`, repeats removed.
// - Members are read only when the object owns them (`Object.hasOwn`), so nothing comes from a
//   prototype; ids, refs and language tags live in Maps, never as keys of plain objects, and a
//   language tag must look like one ("__proto__" and "constructor" do not).
// - Only the eleven feature types listed in `IMDF_READ_TYPES` are read; any other file is
//   counted and left unread. A feature whose `feature_type` is not its file's is refused.
// - The import stops at `maxIssues` problems (50 unless the caller asks), and a message never
//   repeats the input: a message is a fixed sentence, a schema's sentence cut at 300 characters,
//   and a path of member names this module chose and indexes. Even a problem of the finished
//   draft points to the file and index of the feature whose id it kept (R16), or to the archive
//   as a whole for a limit across files.
// - Every name goes through the format's own name rules (`wayfindingLabelSchema`), and the
//   finished draft through `parseWayfindingMapV2` itself. A required name (a level's, an
//   occupant's) that breaks them refuses the archive; an optional one is left out and counted,
//   as if IMDF had given none.
// THE BOUND. The work is linear in the input: every feature is read once; a unit's point, an
// address's code and a level's box are worked out once, whatever names them; a building's box
// joins the boxes of at most 30 levels; a relationship looks at no more than 34 features. With
// the limits above, an archive is refused or imported in well under a second (the tests hold the
// reviewer's four inputs, each of which took seconds to minutes before these limits, to 1 s).

/** The feature types of IMDF 1.0.0, as `feature_type` and as the file name before `.geojson`. */
export const IMDF_FEATURE_TYPES = [
  'address',
  'amenity',
  'anchor',
  'building',
  'detail',
  'fixture',
  'footprint',
  'geofence',
  'kiosk',
  'level',
  'occupant',
  'opening',
  'relationship',
  'section',
  'unit',
  'venue',
] as const;
export type ImdfFeatureType = (typeof IMDF_FEATURE_TYPES)[number];

/** The types the import reads (R13: the others are not read). */
export const IMDF_READ_TYPES = [
  'venue',
  'address',
  'building',
  'footprint',
  'level',
  'unit',
  'opening',
  'amenity',
  'anchor',
  'occupant',
  'relationship',
] as const satisfies readonly ImdfFeatureType[];
type ReadType = (typeof IMDF_READ_TYPES)[number];

/** The rows of the mapping table above; the tests check that each has a test. */
export const IMDF_MAPPING_ROWS = [
  'R01',
  'R02',
  'R03',
  'R04',
  'R05',
  'R06',
  'R07',
  'R08',
  'R09',
  'R10',
  'R11',
  'R12',
  'R13',
  'R14',
  'R15',
  'R16',
  'R17',
] as const;

/** What the import stops at. */
export const IMDF_IMPORT_LIMITS = Object.freeze({
  /** Entries in the archive's Map: sixteen types, with room for an extension's few. */
  maxFiles: 32,
  /** Features in one file. */
  maxFeaturesPerFile: WAYFINDING_V2_LIMITS.maxFeatures,
  /**
   * Features in the files read, together: more than a map holds, because occupants, anchors,
   * addresses and openings become fewer features (or none).
   */
  maxFeatures: 3 * WAYFINDING_V2_LIMITS.maxFeatures,
  /** Coordinates in the files read, together; parts of a MultiPolygon beyond the first count. */
  maxCoordinates: 4 * WAYFINDING_V2_LIMITS.maxCoordinates,
  /**
   * Values in one feature beside its coordinates, at any depth. An elevator relationship that
   * names thirty units has about a hundred; a feature with more is refused unread.
   */
  maxFeatureValues: 200,
  /** Levels in the level file: the format's own limit, applied before any feature is read. */
  maxLevels: WAYFINDING_V2_LIMITS.maxLevels,
  /**
   * Relationships in their file, before any is read: five times the format's connectors,
   * because curated paths, traversals on one level and timed ones are dropped.
   */
  maxRelationships: 5 * WAYFINDING_V2_LIMITS.maxConnectors,
  /** Ids in one list (`building_ids`, `unit_ids`, `intermediary`), after repeats are removed. */
  maxIdsPerList: 32,
  /** Problems listed before the import stops, unless the caller asks for another number. */
  maxIssues: 50,
});

/** What the person must still do before the draft is a document (R15). */
export const IMDF_IMPORT_NEEDS = Object.freeze([
  'Draw the path network on every level: IMDF has none, and a format 2 map needs at least one path.',
  'End a path at each point of every connector, so that a lift, stairs or an entrance joins the paths of its levels.',
  'Draw vehicle entrances, vehicle connectors and their clearances by hand: every imported connector is for walking only.',
  'Check that each entrance joins the levels it says: a principal door is joined only to an outdoor level of its own ordinal.',
  'Confirm which connectors are step-free: only lifts come in step-free.',
] as const);
/** Added to the needs when a traversal joins levels of different ordinals at a door (R12). */
export function imdfNeedsOrdinalCheck(count: number): string {
  return `${count} entrances join levels of different ordinals at a door, as IMDF states: check each.`;
}
/** Added to the needs when ramps or moving walkways came in, not step-free until confirmed. */
export function imdfNeedsStepFreeCheck(count: number): string {
  return `${count} ramps or moving walkways came in as not step-free: confirm each one a wheelchair can take.`;
}
/** Added to the needs when the import found nothing a person could ask to go to. */
export const IMDF_IMPORT_NEEDS_PLACE =
  'Add at least one place: the archive named no destination format 2 can hold.';

type Collection<Feature> = { type: 'FeatureCollection'; features: Feature[] };

/** Everything of a format 2 document but its paths. */
export interface WayfindingImdfDraft {
  readonly levels: Collection<WayfindingLevelV2>;
  readonly buildings: Collection<WayfindingBuildingV2>;
  readonly areas: Collection<WayfindingAreaV2>;
  readonly places: Collection<WayfindingPlaceV2>;
  readonly connectors: Collection<WayfindingConnectorV2>;
}

/** What the import left behind, by reason, and what the person must still add. */
export interface ImdfImportReport {
  readonly needs: readonly string[];
  /** Each reason a feature or a property was not carried over, with how many times it was met. */
  readonly dropped: readonly { readonly reason: string; readonly count: number }[];
}

export type ImdfImported =
  | { readonly ok: true; readonly draft: WayfindingImdfDraft; readonly report: ImdfImportReport }
  | {
      readonly ok: false;
      /** At most `maxIssues` problems, in the order they were found. */
      readonly issues: readonly WayfindingMapV2Issue[];
      /** True when the list is full: the import stopped there. */
      readonly truncated: boolean;
    };

/** The parsed content of an IMDF archive: what the browser hands over after unpacking it. */
export interface ImdfArchiveContent {
  /** The parsed `manifest.json`. */
  readonly manifest: unknown;
  /** The parsed `<type>.geojson` of each file, keyed by the type: `unit`, `level`. */
  readonly files: ReadonlyMap<string, unknown>;
}

// ---------------------------------------------------------------------------------------------
// Category tables.

const ROOM_UNITS = [
  'room',
  'auditorium',
  'classroom',
  'conferenceroom',
  'huddleroom',
  'laboratory',
  'kitchen',
  'mailroom',
  'mothersroom',
  'fitnessroom',
  'lounge',
  'privatelounge',
  'movietheater',
  'theater',
  'phoneroom',
  'recreation',
  'shower',
  'smokingarea',
  'waitingroom',
  'storage',
  'serverroom',
  'nonpublic',
  'office',
  'library',
  'firstaid',
] as const;

/** R06: a unit's category as an area kind. Anything not here is `other`. */
const UNIT_AREA_KIND: ReadonlyMap<string, WayfindingAreaKindV2> = new Map<
  string,
  WayfindingAreaKindV2
>([
  ...ROOM_UNITS.map((category) => [category, 'room'] as const),
  ['walkway', 'corridor'],
  ['walkway.island', 'corridor'],
  ['footbridge', 'corridor'],
  ['ramp', 'corridor'],
  ['movingwalkway', 'corridor'],
  ['lobby', 'lobby'],
  ['stairs', 'stairs'],
  ['steps', 'stairs'],
  ['elevator', 'lift'],
  ['escalator', 'escalator'],
  ['foodservice', 'shop'],
  ['parking', 'parking'],
  ['unenclosedarea', 'yard'],
  ['terrace', 'yard'],
  ['vegetation', 'yard'],
  ['fieldofplay', 'yard'],
]);

/**
 * R06, R14: back-of-house unit categories, hidden whatever their restriction says. A person can
 * make one public afterwards; the reverse mistake would publish a room.
 */
export const IMDF_BACK_OF_HOUSE_UNITS: readonly string[] = Object.freeze([
  'nonpublic',
  'serverroom',
  'storage',
  'mailroom',
  'privatelounge',
  'kitchen',
]);
const HIDDEN_UNITS: ReadonlySet<string> = new Set(IMDF_BACK_OF_HOUSE_UNITS);

/** R07: a named unit of these categories is also a place, of this kind. */
const UNIT_PLACE_KIND: ReadonlyMap<string, WayfindingPlaceKindV2> = new Map<
  string,
  WayfindingPlaceKindV2
>([
  ...ROOM_UNITS.map((category) => [category, 'room'] as const),
  ['office', 'office'],
  ['library', 'library'],
  ['firstaid', 'first_aid'],
  ['elevator', 'lift'],
  ['stairs', 'stairs'],
  ['steps', 'stairs'],
  ['escalator', 'escalator'],
  ['parking', 'parking'],
  ['foodservice', 'food'],
]);

/** R09: an amenity's category as a place kind. Anything not here is dropped. */
const AMENITY_PLACE_KIND: ReadonlyMap<string, WayfindingPlaceKindV2> = new Map<
  string,
  WayfindingPlaceKindV2
>([
  ['entry', 'entrance'],
  ['information', 'information'],
  ['guestservices', 'information'],
  ['reception.desk', 'information'],
  ['elevator', 'lift'],
  ['stairs', 'stairs'],
  ['escalator', 'escalator'],
  ['atm', 'atm'],
  ['defibrillator', 'aed'],
  ['firstaid', 'first_aid'],
  ['library', 'library'],
  ['parking', 'parking'],
  ['eatingdrinking', 'food'],
  ['foodservice', 'food'],
]);

/** R08: occupant categories that are a cafe. */
const OCCUPANT_CAFE: ReadonlySet<string> = new Set([
  'cafe',
  'coffee',
  'coffee.tea',
  'coffeeroaster',
  'tea',
  'bubbletea',
  'themedcafe',
  'hongkong.cafe',
]);

/**
 * R08: occupant categories that are food. IMDF has hundreds of cuisines; this is the general
 * words and the commonest kinds of shop. A cuisine not listed ("thai") comes in as a shop.
 */
const OCCUPANT_FOOD: ReadonlySet<string> = new Set([
  'restaurant',
  'fastfood',
  'foodcourt',
  'foodstand',
  'foodtruck',
  'kiosk.food',
  'cafeteria',
  'canteen',
  'diner',
  'bistro',
  'buffet',
  'bakedgoods',
  'bagels',
  'burgers',
  'pizza',
  'sushi',
  'sandwiches',
  'delicatessen',
  'icecream',
  'gelato',
  'desserts',
  'donuts',
  'juicebar',
  'noodles',
  'salad',
  'seafood',
  'steak',
  'bar',
  'pub',
  'familyrestaurant',
]);

/** R08: other occupant categories that are a place kind of their own. Else `shop`. */
const OCCUPANT_PLACE_KIND: ReadonlyMap<string, WayfindingPlaceKindV2> = new Map<
  string,
  WayfindingPlaceKindV2
>([
  ['atm', 'atm'],
  ['atm.cryptocurrency', 'atm'],
  ['library', 'library'],
  ['publiclibrary', 'library'],
  ['parking', 'parking'],
]);

/** R11, R12: relationship categories as connector kinds. */
const RELATIONSHIP_KIND: ReadonlyMap<string, WayfindingConnectorKind> = new Map<
  string,
  WayfindingConnectorKind
>([
  ['elevator', 'lift'],
  ['stairs', 'stairs'],
  ['escalator', 'escalator'],
  ['ramp', 'ramp'],
  ['movingwalkway', 'travelator'],
  ['traversal', 'entrance'],
]);

/** The name a place gets when IMDF gives it none (R09, R10). */
const DEFAULT_PLACE_NAME: Readonly<Record<WayfindingPlaceKindV2, string>> = {
  room: 'Room',
  shop: 'Shop',
  food: 'Food',
  cafe: 'Cafe',
  entrance: 'Entrance',
  information: 'Information',
  toilet: 'Toilet',
  accessible_toilet: 'Accessible toilet',
  lift: 'Lift',
  stairs: 'Stairs',
  escalator: 'Escalator',
  atm: 'ATM',
  aed: 'Defibrillator',
  first_aid: 'First aid',
  assembly_point: 'Assembly point',
  library: 'Library',
  parking: 'Parking',
  accessible_parking: 'Accessible parking',
  gate: 'Gate',
  dock: 'Dock',
  weighbridge: 'Weighbridge',
  office: 'Office',
  kiosk: 'Kiosk',
};

/** The reasons of `ImdfImportReport.dropped`. Fixed sentences: none repeats the input. */
export const IMDF_DROPPED = Object.freeze({
  unreadType: 'a file of a type this import does not read (R13)',
  extension: 'the extensions the manifest lists (R01)',
  multiPolygonPart: 'a part of a MultiPolygon beyond the largest (R04, R05, R06)',
  emptyBuilding: 'a building with no footprint and no level (R04)',
  optionalName: 'an optional name that breaks the name rules (R04, R06, R09, R10)',
  extraBuilding: 'a second or later building of a level (R05)',
  shortName: 'a level short name missing or over 8 characters, made from the ordinal (R05)',
  amenityCategory: 'an amenity of a category format 2 has no place for (R09)',
  amenityNoUnit: 'an amenity in no unit of the archive (R09)',
  anchorNoOccupant: 'an anchor no occupant names (R08)',
  occupantNoAnchor: 'an occupant whose anchor or unit is not in the archive (R08)',
  code: 'an address unit too long or not a valid code (R03)',
  opening: 'an opening other than a principal entrance (R10)',
  vehicleOpening: 'a vehicle door: vehicle entrances are drawn by hand (R10)',
  entranceNoOutside: 'an entrance with no single outdoor level to join (R10)',
  entranceOrdinal: "an entrance on a level whose ordinal is not the outdoor level's (R10)",
  entranceOfDroppedTraversal:
    'a door named by a one-way or timed relationship gets no automatic entrance (R10, R11, R12)',
  relationshipHours: 'a relationship with hours (R11)',
  escalatorUndirected: 'an escalator relationship with no direction (R11)',
  walkwayUndirected: 'a moving walkway relationship with no direction (R11)',
  directedNoEnds:
    'a directed relationship with no origin or no destination, or with both on one level (R11)',
  traversalNoDoor: 'a traversal with no opening as its intermediary (R12)',
  traversalDoors: 'a traversal with more than one opening as its intermediary (R12)',
  relationshipNoPoint: 'a relationship with no point on a level it names (R11)',
  relationshipCategory: 'a traversal.path or a relationship of an unknown category (R12)',
  relationshipOneLevel: 'a relationship whose features lie on fewer than two levels (R11, R12)',
  relationshipMissing: 'a relationship that names a feature not in the archive (R11)',
  traversal: 'a traversal that is not between two buildings or a building and outside (R12)',
});

// ---------------------------------------------------------------------------------------------
// Reading hostile values.

/** Stops the import: the list of problems is full, or a budget is spent. */
class Stop extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A member the object owns; never one it inherits. */
function own(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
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

const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
/** RFC 5646 in outline: a primary language of 2 to 8 letters, then subtags. */
const LANGUAGE_TAG = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8}){0,8}$/;
/** An IMDF category: lower-case words and digits, joined by dots. */
const CATEGORY = /^[a-z0-9]+(?:\.[a-z0-9]+){0,4}$/;

/** The shape of a position: two finite numbers in range. Never a third (a height). */
function isPosition(value: unknown): value is [number, number] {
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

const position = (value: [number, number]): WayfindingCoordinate => [
  roundCoordinate(value[0]),
  roundCoordinate(value[1]),
];

type Ring = WayfindingCoordinate[];
type Rings = Ring[];
type Path = (string | number)[];

// ---------------------------------------------------------------------------------------------
// Plane geometry in degrees: enough to pick the largest part and to say what holds a point.

/** Twice the signed area of a ring, in square degrees. */
function ringArea(ring: Ring): number {
  const [x0, y0] = ring[0] ?? [0, 0];
  let sum = 0;
  for (let n = 0; n + 1 < ring.length; n += 1) {
    const [a, b] = [ring[n], ring[n + 1]];
    if (a !== undefined && b !== undefined) {
      sum += (a[0] - x0) * (b[1] - y0) - (b[0] - x0) * (a[1] - y0);
    }
  }
  return sum;
}

interface Box {
  west: number;
  south: number;
  east: number;
  north: number;
}

function boxOf(points: Iterable<WayfindingCoordinate>): Box {
  const box = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity };
  for (const [lon, lat] of points) {
    box.west = Math.min(box.west, lon);
    box.east = Math.max(box.east, lon);
    box.south = Math.min(box.south, lat);
    box.north = Math.max(box.north, lat);
  }
  return box;
}

function inBox(point: WayfindingCoordinate, box: Box): boolean {
  return (
    point[0] >= box.west && point[0] <= box.east && point[1] >= box.south && point[1] <= box.north
  );
}

/** The box as a polygon, counter-clockwise from the south-west. */
function boxRings(box: Box): Rings {
  return [
    [
      [box.west, box.south],
      [box.east, box.south],
      [box.east, box.north],
      [box.west, box.north],
      [box.west, box.south],
    ],
  ];
}

/**
 * A point to stand for a polygon: its centroid when that lies inside it, else the middle of its
 * box when that does, else its first corner.
 */
function pointIn(rings: Rings): WayfindingCoordinate {
  const outer = rings[0] ?? [];
  const first = outer[0] ?? [0, 0];
  // Summed about the first corner: on raw degrees (135, -30) the products cancel to nothing
  // and a 20 m room's centroid came out 52 m away.
  let [area, cx, cy] = [0, 0, 0];
  for (let n = 0; n + 1 < outer.length; n += 1) {
    const [a, b] = [outer[n], outer[n + 1]];
    if (a === undefined || b === undefined) continue;
    const [ax, ay, bx, by] = [a[0] - first[0], a[1] - first[1], b[0] - first[0], b[1] - first[1]];
    const cross = ax * by - bx * ay;
    area += cross;
    cx += (ax + bx) * cross;
    cy += (ay + by) * cross;
  }
  if (area !== 0) {
    const centroid: WayfindingCoordinate = [
      roundCoordinate(first[0] + cx / (3 * area)),
      roundCoordinate(first[1] + cy / (3 * area)),
    ];
    if (inPolygon(centroid, rings)) return centroid;
  }
  const box = boxOf(outer);
  const middle: WayfindingCoordinate = [
    roundCoordinate((box.west + box.east) / 2),
    roundCoordinate((box.south + box.north) / 2),
  ];
  return inPolygon(middle, rings) ? middle : first;
}

// ---------------------------------------------------------------------------------------------
// What is read from each feature.

interface Label {
  readonly text: string;
}
interface Code {
  readonly code: string | null;
  readonly bad: boolean;
}
interface Ref {
  readonly id: string;
  /** `unit`, `opening` or `level` are followed; any other type drops the relationship. */
  readonly type: string;
}
interface ImdfLevel {
  id: string;
  rings: Rings;
  ordinal: number;
  name: string;
  shortName: string | null;
  outdoor: boolean;
  buildingIds: string[];
  restricted: boolean;
}
interface ImdfBuilding {
  id: string;
  name: string | null;
  restricted: boolean;
}
interface ImdfFootprint {
  id: string;
  category: string;
  rings: Rings;
  buildingIds: string[];
}
interface ImdfUnit {
  id: string;
  category: string;
  rings: Rings;
  name: string | null;
  levelId: string;
  restricted: boolean;
  wheelchair: boolean;
  displayPoint: WayfindingCoordinate | null;
}
interface ImdfOpening {
  id: string;
  category: string;
  line: WayfindingCoordinate[];
  levelId: string;
  name: string | null;
  wheelchair: boolean;
  controlled: boolean;
  displayPoint: WayfindingCoordinate | null;
}
interface ImdfAmenity {
  id: string;
  category: string;
  point: WayfindingCoordinate;
  name: string | null;
  unitIds: string[];
  wheelchair: boolean;
}
interface ImdfAnchor {
  id: string;
  point: WayfindingCoordinate;
  unitId: string;
  addressId: string | null;
}
interface ImdfOccupant {
  id: string;
  name: string;
  category: string;
  anchorId: string;
}
interface ImdfRelationship {
  id: string;
  category: string;
  directed: boolean;
  timed: boolean;
  origin: Ref | null;
  intermediary: Ref[];
  destination: Ref | null;
  points: WayfindingCoordinate[] | null;
}
interface ImdfVenue {
  id: string;
  rings: Rings;
  restricted: boolean;
}

const NAME_MAX = WAYFINDING_V2_LIMITS.maxNameLength;
const requiredName = wayfindingLabelSchema(NAME_MAX, 'name');
const optionalName = wayfindingOptionalLabelSchema(NAME_MAX, 'name');
const shortNameRule = wayfindingLabelSchema(WAYFINDING_V2_LIMITS.maxShortNameLength, 'short name');
const codeRule = wayfindingOptionalLabelSchema(WAYFINDING_V2_LIMITS.maxCodeLength, 'code');

/** A schema's sentence as a message: never longer than 300 characters. */
function cut(message: string): string {
  return message.length > 300 ? `${message.slice(0, 300)}...` : message;
}

/**
 * IMDF to format 2 (the mapping table's "in"), for the parsed content of an archive. Returns a
 * draft with no paths and what is still needed, or the first problems. Never throws.
 */
export function importImdf(
  content: ImdfArchiveContent,
  options: { readonly maxIssues?: number } = {},
): ImdfImported {
  const asked = options.maxIssues;
  const maxIssues =
    asked !== undefined && Number.isFinite(asked)
      ? Math.max(1, Math.floor(asked))
      : IMDF_IMPORT_LIMITS.maxIssues;
  const issues: WayfindingMapV2Issue[] = [];
  let stopped = false;
  const sound = () => issues.length === 0;
  const problem = (path: Path, message: string): void => {
    issues.push({ path, message: cut(message) });
    if (issues.length >= maxIssues) throw new Stop();
  };
  const refused = (): ImdfImported => ({
    ok: false,
    issues,
    truncated: stopped || issues.length >= maxIssues,
  });
  try {
    const result = readArchive(content, problem, sound, () => {
      stopped = true;
    });
    return issues.length > 0 || result === null ? refused() : result;
  } catch (error) {
    if (error instanceof Stop) return refused();
    throw error;
  }
}

/**
 * The draft with the paths a person drew, as a format 2 document: exactly what
 * `parseWayfindingMapV2` makes of it. `paths` is read as hostile as any import.
 */
export function completeImdfImport(
  draft: WayfindingImdfDraft,
  paths: unknown,
  options: { readonly maxIssues?: number } = {},
): WayfindingMapV2Parsed {
  return parseWayfindingMapV2(
    {
      format: WAYFINDING_FORMAT_V2,
      levels: draft.levels,
      buildings: draft.buildings,
      areas: draft.areas,
      places: draft.places,
      paths: { type: 'FeatureCollection', features: paths },
      connectors: draft.connectors,
    },
    options,
  );
}

function readArchive(
  content: ImdfArchiveContent,
  problem: (path: Path, message: string) => void,
  sound: () => boolean,
  stop: () => void,
): ImdfImported | null {
  const dropped = new Map<string, number>();
  const drop = (reason: string, count = 1) => {
    dropped.set(reason, (dropped.get(reason) ?? 0) + count);
  };

  // -- Shapes and sizes, before any feature is read.
  if (!isRecord(content) || !(own(content, 'files') instanceof Map)) {
    problem([], 'an archive is a manifest and a Map of parsed files');
    return null;
  }
  const files: ReadonlyMap<unknown, unknown> = content.files;
  if (files.size > IMDF_IMPORT_LIMITS.maxFiles) {
    problem(['files'], `an archive holds at most ${IMDF_IMPORT_LIMITS.maxFiles} files`);
    return null;
  }
  const manifest = own(content, 'manifest');
  let language = '';
  if (!isRecord(manifest) || countValues(manifest, 50) > 50) {
    problem(['manifest'], 'the manifest is an object of a few members');
  } else {
    if (own(manifest, 'version') !== '1.0.0') {
      problem(['manifest', 'version'], 'this import reads IMDF version 1.0.0');
    }
    const tag = own(manifest, 'language');
    if (typeof tag !== 'string' || !LANGUAGE_TAG.test(tag)) {
      problem(['manifest', 'language'], 'the manifest names its language with a language tag');
    } else {
      language = tag.toLowerCase();
    }
    const extensions = own(manifest, 'extensions');
    if (Array.isArray(extensions) && extensions.length > 0) drop(IMDF_DROPPED.extension);
  }

  const lists = new Map<ReadType, unknown[]>();
  let total = 0;
  for (const [key, value] of files) {
    const type = IMDF_READ_TYPES.find((read) => read === key);
    if (type === undefined) {
      drop(IMDF_DROPPED.unreadType);
      continue;
    }
    const features: unknown = isRecord(value) ? own(value, 'features') : undefined;
    if (
      !isRecord(value) ||
      own(value, 'type') !== 'FeatureCollection' ||
      !Array.isArray(features)
    ) {
      problem([type], 'a file is a GeoJSON FeatureCollection');
      continue;
    }
    if (features.length > IMDF_IMPORT_LIMITS.maxFeaturesPerFile) {
      problem(
        [type, 'features'],
        `a file holds at most ${IMDF_IMPORT_LIMITS.maxFeaturesPerFile} features`,
      );
      continue;
    }
    total += features.length;
    lists.set(type, features);
  }
  if (total > IMDF_IMPORT_LIMITS.maxFeatures) {
    problem([], `the files read hold at most ${IMDF_IMPORT_LIMITS.maxFeatures} features together`);
  }
  const levelList = lists.get('level') ?? [];
  if (levelList.length > IMDF_IMPORT_LIMITS.maxLevels) {
    problem(['level', 'features'], `a map has at most ${IMDF_IMPORT_LIMITS.maxLevels} levels`);
  } else if (levelList.length === IMDF_IMPORT_LIMITS.maxLevels && !levelList.some(looksOutside)) {
    // The import adds the venue as the ground outside (R02): that would be one level too many.
    problem(
      ['level', 'features'],
      `a map has at most ${IMDF_IMPORT_LIMITS.maxLevels} levels, and with no outdoor level among these ${IMDF_IMPORT_LIMITS.maxLevels} the import would add one for the venue`,
    );
  }
  if ((lists.get('relationship')?.length ?? 0) > IMDF_IMPORT_LIMITS.maxRelationships) {
    problem(
      ['relationship', 'features'],
      `an archive holds at most ${IMDF_IMPORT_LIMITS.maxRelationships} relationships`,
    );
  }
  if ((lists.get('venue')?.length ?? 0) !== 1) {
    problem(['venue'], 'an archive has exactly one venue');
  }
  if (lists.get('level') === undefined || lists.get('level')?.length === 0) {
    problem(['level'], 'an archive for a map has at least one level');
  }
  // The shape or the size is wrong: no feature is read.
  return sound() ? readFeatures(lists, language, problem, sound, stop, drop, dropped) : null;
}

/**
 * A glance at a level before it is read, bounded by the level limit: outdoor, and in no
 * building. Only for counting the level the import would add (R02); the level is read later.
 */
function looksOutside(feature: unknown): boolean {
  const properties = isRecord(feature) ? own(feature, 'properties') : undefined;
  if (!isRecord(properties) || own(properties, 'outdoor') !== true) return false;
  const buildings = own(properties, 'building_ids');
  return (
    buildings === null ||
    buildings === undefined ||
    (Array.isArray(buildings) && buildings.length === 0)
  );
}

function readFeatures(
  lists: ReadonlyMap<ReadType, unknown[]>,
  language: string,
  problem: (path: Path, message: string) => void,
  sound: () => boolean,
  stop: () => void,
  drop: (reason: string, count?: number) => void,
  dropped: ReadonlyMap<string, number>,
): ImdfImported | null {
  let coordinates = 0;
  // R16: a draft feature keeps its source id even when earlier features were dropped.
  const seen = new Map<string, Path>();

  /** Counts the positions `depth` lists deep in `value`, stopping past the budget. */
  const countPositions = (value: unknown, depth: number): number | null => {
    let count = 0;
    const walk = (entry: unknown, left: number): boolean => {
      if (left === 0) {
        count += 1;
        return isPosition(entry);
      }
      if (!Array.isArray(entry)) return false;
      const list: unknown[] = entry;
      for (const member of list) {
        if (!walk(member, left - 1)) return false;
        if (coordinates + count > IMDF_IMPORT_LIMITS.maxCoordinates) return true;
      }
      return true;
    };
    return walk(value, depth) ? count : null;
  };
  /** Takes `count` positions from the budget; stops the import when it is spent. */
  const spend = (count: number) => {
    coordinates += count;
    if (coordinates > IMDF_IMPORT_LIMITS.maxCoordinates) {
      stop();
      problem(
        [],
        `the files read hold at most ${IMDF_IMPORT_LIMITS.maxCoordinates} coordinates together`,
      );
      throw new Stop();
    }
  };
  const eachPosition = 'each two numbers: a longitude then a latitude, in degrees';
  const needsPolygon = 'the geometry here is a Polygon or a MultiPolygon';
  const badPositions = `the coordinates of a polygon are rings of positions, ${eachPosition}`;
  const needsPoint =
    'the geometry here is a Point: two numbers, a longitude then a latitude, in degrees';
  const badRing =
    'a polygon ring is at least four positions of longitude then latitude, and ends where it starts';

  /** A Polygon, or the largest part of a MultiPolygon. Null after a problem. */
  const readPolygonal = (geometry: unknown, at: Path): Rings | null => {
    const type = isRecord(geometry) ? own(geometry, 'type') : undefined;
    const depth = type === 'Polygon' ? 2 : type === 'MultiPolygon' ? 3 : 0;
    if (!isRecord(geometry) || depth === 0) {
      problem(at, needsPolygon);
      return null;
    }
    const raw = own(geometry, 'coordinates');
    const count = countPositions(raw, depth);
    if (count === null || !Array.isArray(raw)) {
      problem([...at, 'coordinates'], badPositions);
      return null;
    }
    spend(count);
    const parts: unknown[] = type === 'Polygon' ? [raw] : raw;
    if (parts.length === 0) {
      problem([...at, 'coordinates'], badRing);
      return null;
    }
    let best: Rings | null = null;
    let bestArea = -1;
    for (const part of parts) {
      if (!Array.isArray(part) || part.length === 0) {
        problem([...at, 'coordinates'], badRing);
        return null;
      }
      const rings: Rings = [];
      for (const ring of part as unknown[]) {
        const points = (ring as [number, number][]).map(position);
        const [first, last] = [points[0], points[points.length - 1]];
        if (
          points.length < 4 ||
          first === undefined ||
          last === undefined ||
          first[0] !== last[0] ||
          first[1] !== last[1]
        ) {
          problem([...at, 'coordinates'], badRing);
          return null;
        }
        rings.push(points);
      }
      const area = Math.abs(ringArea(rings[0] ?? []));
      if (area > bestArea) [best, bestArea] = [rings, area];
    }
    if (parts.length > 1) drop(IMDF_DROPPED.multiPolygonPart, parts.length - 1);
    return best;
  };
  const readPoint = (geometry: unknown, at: Path): WayfindingCoordinate | null => {
    const raw = isRecord(geometry) ? own(geometry, 'coordinates') : undefined;
    if (!isRecord(geometry) || own(geometry, 'type') !== 'Point' || !isPosition(raw)) {
      problem(at, needsPoint);
      return null;
    }
    spend(1);
    return position(raw);
  };
  const readPoints = (
    geometry: unknown,
    type: 'LineString' | 'MultiPoint',
    at: Path,
  ): WayfindingCoordinate[] | null => {
    const raw = isRecord(geometry) ? own(geometry, 'coordinates') : undefined;
    const count = countPositions(raw, 1);
    if (!isRecord(geometry) || own(geometry, 'type') !== type || count === null || count < 1) {
      problem(at, `the geometry here is a ${type} of positions, ${eachPosition}`);
      return null;
    }
    spend(count);
    return (raw as [number, number][]).map(position);
  };
  const readDisplayPoint = (
    properties: Record<string, unknown>,
    at: Path,
  ): WayfindingCoordinate | null => {
    const value = own(properties, 'display_point');
    return value === undefined || value === null
      ? null
      : readPoint(value, [...at, 'display_point']);
  };

  /** A LABELS value: the entry in the manifest's language, or the next best. */
  const readLabel = (value: unknown, at: Path): Label | null | undefined => {
    if (value === undefined || value === null) return null;
    if (!isRecord(value)) {
      problem(at, 'a label is an object of language tags and texts');
      return undefined;
    }
    // Sorted, so that which of two fitting tags is read never depends on the order they were
    // written in.
    const tags = Object.keys(value).sort();
    if (tags.length === 0 || !tags.every((tag) => LANGUAGE_TAG.test(tag))) {
      problem(at, 'a label is an object of language tags and texts');
      return undefined;
    }
    const primary = language.split('-')[0] ?? '';
    const lower = tags.map((tag) => tag.toLowerCase());
    let index = lower.indexOf(language);
    if (index < 0) index = lower.findIndex((tag) => tag.split('-')[0] === primary);
    if (index < 0) index = lower.indexOf([...lower].sort()[0] ?? '');
    const text = own(value, tags[index] ?? '');
    if (typeof text !== 'string') {
      problem(at, 'a label is an object of language tags and texts');
      return undefined;
    }
    return { text };
  };
  /** A required name under the format's name rules. Undefined after a problem. */
  const readName = (value: unknown, at: Path): string | undefined => {
    const label = readLabel(value, at);
    if (label === undefined) return undefined;
    if (label === null) {
      problem(at, 'this feature needs a name');
      return undefined;
    }
    const parsed = requiredName.safeParse(label.text);
    if (!parsed.success) {
      const [issue] = parsed.error.issues;
      problem(
        at,
        issue === undefined ? 'a name breaks the name rules' : wayfindingIssueText(issue),
      );
      return undefined;
    }
    return parsed.data;
  };
  /**
   * An optional name: null for none, and for one that breaks the name rules, which is counted
   * and never refuses the archive. Undefined after a problem (it is no label at all).
   */
  const readOptionalName = (value: unknown, at: Path): string | null | undefined => {
    const label = readLabel(value, at);
    if (label === undefined) return undefined;
    if (label === null) return null;
    // Far too long to be a name: not even parsed, since no limit of problems stops these.
    if (label.text.length <= 4 * NAME_MAX) {
      const parsed = optionalName.safeParse(label.text);
      if (parsed.success) return parsed.data;
    }
    drop(IMDF_DROPPED.optionalName);
    return null;
  };
  const readCategory = (value: unknown, at: Path): string | undefined => {
    if (typeof value !== 'string' || !CATEGORY.test(value) || value.length > 64) {
      problem(at, 'a category is one of the words of IMDF');
      return undefined;
    }
    return value;
  };
  const readId = (value: unknown, at: Path): string | undefined => {
    if (typeof value !== 'string' || !UUID.test(value)) {
      problem(at, 'an id is a UUID');
      return undefined;
    }
    return value.toLowerCase();
  };
  const readIds = (value: unknown, at: Path, nullable: boolean): string[] | undefined => {
    if (nullable && (value === null || value === undefined)) return [];
    if (!Array.isArray(value)) {
      problem(at, 'a list of ids is an array of UUIDs');
      return undefined;
    }
    const ids = new Set<string>();
    for (const [n, entry] of (value as unknown[]).entries()) {
      const id = readId(entry, [...at, n]);
      if (id === undefined) return undefined;
      ids.add(id);
    }
    if (ids.size > IMDF_IMPORT_LIMITS.maxIdsPerList) {
      problem(at, `a list holds at most ${IMDF_IMPORT_LIMITS.maxIdsPerList} ids`);
      return undefined;
    }
    return [...ids];
  };
  const readRestricted = (properties: Record<string, unknown>, at: Path): boolean | undefined => {
    const value = own(properties, 'restriction');
    if (value === undefined || value === null) return false;
    if (value === 'employeesonly' || value === 'restricted') return true;
    problem([...at, 'restriction'], 'a restriction is employeesonly, restricted or null');
    return undefined;
  };
  const readWheelchair = (properties: Record<string, unknown>, at: Path): boolean | undefined => {
    const value = own(properties, 'accessibility');
    if (value === undefined || value === null) return false;
    if (
      !Array.isArray(value) ||
      !(value as unknown[]).every((entry) => typeof entry === 'string')
    ) {
      problem([...at, 'accessibility'], 'accessibility is a list of IMDF words, or null');
      return undefined;
    }
    return (value as unknown[]).includes('wheelchair');
  };
  const readRef = (value: unknown, at: Path): Ref | null | undefined => {
    if (value === null || value === undefined) return null;
    if (!isRecord(value)) {
      problem(at, 'a feature reference is an id and a feature type');
      return undefined;
    }
    const id = readId(own(value, 'id'), [...at, 'id']);
    const type = own(value, 'feature_type');
    if (id === undefined) return undefined;
    if (typeof type !== 'string' || !CATEGORY.test(type) || type.length > 32) {
      problem([...at, 'feature_type'], 'a feature reference names a feature type');
      return undefined;
    }
    return { id, type };
  };

  /**
   * Reads each feature of a file: the envelope (`id`, `feature_type`, size) here, the rest by
   * `read`, which returns undefined after a problem.
   */
  const each = <Read>(
    type: ReadType,
    read: (
      feature: Record<string, unknown>,
      properties: Record<string, unknown>,
      id: string,
      at: Path,
    ) => Read | undefined,
  ): Read[] => {
    const out: Read[] = [];
    for (const [n, raw] of (lists.get(type) ?? []).entries()) {
      const at: Path = [type, 'features', n];
      if (!isRecord(raw)) {
        problem(at, 'a feature is a GeoJSON Feature');
        continue;
      }
      const geometry = own(raw, 'geometry');
      const rest = isRecord(geometry)
        ? { ...raw, geometry: { ...geometry, coordinates: null } }
        : raw;
      if (
        countValues(rest, IMDF_IMPORT_LIMITS.maxFeatureValues) > IMDF_IMPORT_LIMITS.maxFeatureValues
      ) {
        problem(at, 'a feature holds more than any feature of a map does; it was not read');
        continue;
      }
      const properties = own(raw, 'properties');
      if (own(raw, 'type') !== 'Feature' || !isRecord(properties)) {
        problem(at, 'a feature is a GeoJSON Feature with properties');
        continue;
      }
      if (own(raw, 'feature_type') !== type) {
        problem([...at, 'feature_type'], 'a feature is of the type of its file');
        continue;
      }
      const id = readId(own(raw, 'id'), [...at, 'id']);
      if (id === undefined) continue;
      if (seen.has(id)) {
        problem([...at, 'id'], 'an id is used once in an archive');
        continue;
      }
      seen.set(id, at);
      const value = read(raw, properties, id, [...at, 'properties']);
      if (value !== undefined) out.push(value);
    }
    return out;
  };

  const ordinalOf = (value: unknown, at: Path): number | undefined => {
    if (
      typeof value !== 'number' ||
      !Number.isInteger(value) ||
      value < WAYFINDING_V2_LIMITS.minOrdinal ||
      value > WAYFINDING_V2_LIMITS.maxOrdinal
    ) {
      problem(
        at,
        `an ordinal is a whole number from ${WAYFINDING_V2_LIMITS.minOrdinal} to ${WAYFINDING_V2_LIMITS.maxOrdinal}`,
      );
      return undefined;
    }
    return value;
  };

  const venues = each<ImdfVenue>('venue', (feature, properties, id, at) => {
    const rings = readPolygonal(own(feature, 'geometry'), [...at.slice(0, -1), 'geometry']);
    const restricted = readRestricted(properties, at);
    return rings === null || restricted === undefined ? undefined : { id, rings, restricted };
  });
  /** Each address's unit, as a place's code: read once here, and `bad` when it is not one. */
  const addresses = new Map<string, Code>();
  each('address', (_feature, properties, id, at) => {
    const unit = own(properties, 'unit');
    if (unit !== undefined && unit !== null && typeof unit !== 'string') {
      problem([...at, 'unit'], 'an address unit is text or null');
      return undefined;
    }
    if (typeof unit !== 'string') {
      addresses.set(id, { code: null, bad: false });
    } else if (unit.length > 4 * WAYFINDING_V2_LIMITS.maxCodeLength) {
      // Far too long to be a code: not even parsed.
      addresses.set(id, { code: null, bad: true });
    } else {
      const parsed = codeRule.safeParse(unit);
      addresses.set(
        id,
        parsed.success ? { code: parsed.data, bad: false } : { code: null, bad: true },
      );
    }
    return id;
  });
  const buildings = each<ImdfBuilding>('building', (_feature, properties, id, at) => {
    const name = readOptionalName(own(properties, 'name'), [...at, 'name']);
    const restricted = readRestricted(properties, at);
    return name === undefined || restricted === undefined ? undefined : { id, name, restricted };
  });
  const footprints = each<ImdfFootprint>('footprint', (feature, properties, id, at) => {
    const rings = readPolygonal(own(feature, 'geometry'), [...at.slice(0, -1), 'geometry']);
    const category = readCategory(own(properties, 'category'), [...at, 'category']);
    const buildingIds = readIds(own(properties, 'building_ids'), [...at, 'building_ids'], false);
    return rings === null || category === undefined || buildingIds === undefined
      ? undefined
      : { id, rings, category, buildingIds };
  });
  const levels = each<ImdfLevel>('level', (feature, properties, id, at) => {
    const rings = readPolygonal(own(feature, 'geometry'), [...at.slice(0, -1), 'geometry']);
    const ordinal = ordinalOf(own(properties, 'ordinal'), [...at, 'ordinal']);
    const name = readName(own(properties, 'name'), [...at, 'name']);
    const short = readLabel(own(properties, 'short_name'), [...at, 'short_name']);
    const outdoor = own(properties, 'outdoor');
    if (typeof outdoor !== 'boolean') problem([...at, 'outdoor'], 'outdoor is true or false');
    const buildingIds = readIds(own(properties, 'building_ids'), [...at, 'building_ids'], true);
    const restricted = readRestricted(properties, at);
    if (
      rings === null ||
      ordinal === undefined ||
      name === undefined ||
      short === undefined ||
      typeof outdoor !== 'boolean' ||
      buildingIds === undefined ||
      restricted === undefined
    ) {
      return undefined;
    }
    const shortName = short === null ? null : shortNameRule.safeParse(short.text);
    return {
      id,
      rings,
      ordinal,
      name,
      shortName: shortName?.success === true ? shortName.data : null,
      outdoor,
      buildingIds,
      restricted,
    };
  });
  const units = each<ImdfUnit>('unit', (feature, properties, id, at) => {
    const rings = readPolygonal(own(feature, 'geometry'), [...at.slice(0, -1), 'geometry']);
    const category = readCategory(own(properties, 'category'), [...at, 'category']);
    const name = readOptionalName(own(properties, 'name'), [...at, 'name']);
    const levelId = readId(own(properties, 'level_id'), [...at, 'level_id']);
    const restricted = readRestricted(properties, at);
    const wheelchair = readWheelchair(properties, at);
    const displayPoint = readDisplayPoint(properties, at);
    if (
      rings === null ||
      category === undefined ||
      name === undefined ||
      levelId === undefined ||
      restricted === undefined ||
      wheelchair === undefined
    ) {
      return undefined;
    }
    return { id, rings, category, name, levelId, restricted, wheelchair, displayPoint };
  });
  const openings = each<ImdfOpening>('opening', (feature, properties, id, at) => {
    const line = readPoints(own(feature, 'geometry'), 'LineString', [
      ...at.slice(0, -1),
      'geometry',
    ]);
    const category = readCategory(own(properties, 'category'), [...at, 'category']);
    const name = readOptionalName(own(properties, 'name'), [...at, 'name']);
    const levelId = readId(own(properties, 'level_id'), [...at, 'level_id']);
    const wheelchair = readWheelchair(properties, at);
    const control = own(properties, 'access_control');
    const displayPoint = readDisplayPoint(properties, at);
    if (
      line === null ||
      category === undefined ||
      name === undefined ||
      levelId === undefined ||
      wheelchair === undefined
    ) {
      return undefined;
    }
    // Fail closed (R14): anything but null or an empty list is access control.
    const controlled = !(
      control === undefined ||
      control === null ||
      (Array.isArray(control) && control.length === 0)
    );
    return { id, line, category, name, levelId, wheelchair, controlled, displayPoint };
  });
  const amenities = each<ImdfAmenity>('amenity', (feature, properties, id, at) => {
    const point = readPoint(own(feature, 'geometry'), [...at.slice(0, -1), 'geometry']);
    const category = readCategory(own(properties, 'category'), [...at, 'category']);
    const name = readOptionalName(own(properties, 'name'), [...at, 'name']);
    const unitIds = readIds(own(properties, 'unit_ids'), [...at, 'unit_ids'], false);
    const wheelchair = readWheelchair(properties, at);
    if (
      point === null ||
      category === undefined ||
      name === undefined ||
      unitIds === undefined ||
      wheelchair === undefined
    ) {
      return undefined;
    }
    return { id, point, category, name, unitIds, wheelchair };
  });
  const anchors = each<ImdfAnchor>('anchor', (feature, properties, id, at) => {
    const point = readPoint(own(feature, 'geometry'), [...at.slice(0, -1), 'geometry']);
    const unitId = readId(own(properties, 'unit_id'), [...at, 'unit_id']);
    const address = own(properties, 'address_id');
    const addressId =
      address === null || address === undefined ? null : readId(address, [...at, 'address_id']);
    if (point === null || unitId === undefined || addressId === undefined) return undefined;
    return { id, point, unitId, addressId };
  });
  const occupants = each<ImdfOccupant>('occupant', (_feature, properties, id, at) => {
    const name = readName(own(properties, 'name'), [...at, 'name']);
    const category = readCategory(own(properties, 'category'), [...at, 'category']);
    const anchorId = readId(own(properties, 'anchor_id'), [...at, 'anchor_id']);
    if (name === undefined || category === undefined || anchorId === undefined) return undefined;
    return { id, name, category, anchorId };
  });
  const relationships = each<ImdfRelationship>('relationship', (feature, properties, id, at) => {
    const category = readCategory(own(properties, 'category'), [...at, 'category']);
    const direction = own(properties, 'direction');
    if (direction !== 'directed' && direction !== 'undirected') {
      problem([...at, 'direction'], 'a direction is directed or undirected');
    }
    const origin = readRef(own(properties, 'origin'), [...at, 'origin']);
    const destination = readRef(own(properties, 'destination'), [...at, 'destination']);
    const rawMiddle = own(properties, 'intermediary');
    const intermediary: Ref[] = [];
    if (rawMiddle !== null && rawMiddle !== undefined && !Array.isArray(rawMiddle)) {
      problem([...at, 'intermediary'], 'intermediary is a list of feature references, or null');
      return undefined;
    }
    if (Array.isArray(rawMiddle) && rawMiddle.length > IMDF_IMPORT_LIMITS.maxIdsPerList) {
      problem(
        [...at, 'intermediary'],
        `a list holds at most ${IMDF_IMPORT_LIMITS.maxIdsPerList} ids`,
      );
      return undefined;
    }
    for (const [n, entry] of ((rawMiddle ?? []) as unknown[]).entries()) {
      const ref = readRef(entry, [...at, 'intermediary', n]);
      if (ref === undefined) return undefined;
      if (ref !== null) intermediary.push(ref);
    }
    const hours = own(properties, 'hours');
    const geometry = own(feature, 'geometry');
    const points =
      isRecord(geometry) && own(geometry, 'type') === 'MultiPoint'
        ? readPoints(geometry, 'MultiPoint', [...at.slice(0, -1), 'geometry'])
        : null;
    if (
      category === undefined ||
      (direction !== 'directed' && direction !== 'undirected') ||
      origin === undefined ||
      destination === undefined
    ) {
      return undefined;
    }
    return {
      id,
      category,
      directed: direction === 'directed',
      timed: hours !== undefined && hours !== null,
      origin,
      intermediary,
      destination,
      points,
    };
  });

  // Every feature is read: a problem so far refuses the archive.
  if (!sound()) return null;
  return assemble({
    sourceOf: seen,
    venue: venues[0],
    addresses,
    buildings,
    footprints,
    levels,
    units,
    openings,
    amenities,
    anchors,
    occupants,
    relationships,
    problem,
    drop,
    dropped,
  });
}

interface Read {
  sourceOf: ReadonlyMap<string, Path>;
  venue: ImdfVenue | undefined;
  addresses: ReadonlyMap<string, Code>;
  buildings: ImdfBuilding[];
  footprints: ImdfFootprint[];
  levels: ImdfLevel[];
  units: ImdfUnit[];
  openings: ImdfOpening[];
  amenities: ImdfAmenity[];
  anchors: ImdfAnchor[];
  occupants: ImdfOccupant[];
  relationships: ImdfRelationship[];
  problem: (path: Path, message: string) => void;
  drop: (reason: string, count?: number) => void;
  dropped: ReadonlyMap<string, number>;
}

/** A level's short name made from its ordinal: "G", "L2", "B1". */
function shortNameOf(ordinal: number): string {
  if (ordinal === 0) return 'G';
  return ordinal > 0 ? `L${ordinal}` : `B${-ordinal}`;
}

function polygon(rings: Rings) {
  return { type: 'Polygon' as const, coordinates: rings };
}

/** Joins what was read into the draft (the mapping table's "in"). Linear in what was read. */
function assemble(read: Read): ImdfImported | null {
  const { venue, problem, drop } = read;
  if (venue === undefined) return null;
  const venueHidden = venue.restricted;

  // -- Buildings and levels (R04, R05). Each level's box once; ids are unique per list.
  const levelBox = new Map(read.levels.map((level) => [level.id, boxOf(level.rings[0] ?? [])]));
  const levelsOfBuilding = new Map<string, string[]>();
  for (const level of read.levels) {
    for (const id of level.buildingIds) {
      const list = levelsOfBuilding.get(id) ?? [];
      levelsOfBuilding.set(id, list);
      list.push(level.id);
    }
  }
  const footprintOf = new Map<string, ImdfFootprint>();
  const rank = (category: string) =>
    category === 'ground' ? 0 : category === 'aerial' ? 1 : category === 'subterranean' ? 2 : 3;
  for (const footprint of read.footprints) {
    for (const id of footprint.buildingIds) {
      const held = footprintOf.get(id);
      if (
        held === undefined ||
        rank(footprint.category) < rank(held.category) ||
        (rank(footprint.category) === rank(held.category) && footprint.id < held.id)
      ) {
        footprintOf.set(id, footprint);
      }
    }
  }
  // A level is hidden when it or ANY of its buildings is restricted, not only the first (R14).
  const restrictedBuildings = new Set(
    read.buildings.filter((building) => building.restricted).map((building) => building.id),
  );
  const hiddenLevels = new Set(
    read.levels
      .filter(
        (level) =>
          venueHidden ||
          level.restricted ||
          level.buildingIds.some((id) => restrictedBuildings.has(id)),
      )
      .map((level) => level.id),
  );
  const buildings: WayfindingBuildingV2[] = [];
  const buildingHidden = new Map<string, boolean>();
  for (const building of read.buildings) {
    const levelIds = levelsOfBuilding.get(building.id) ?? [];
    const footprint = footprintOf.get(building.id);
    let hidden = venueHidden || building.restricted;
    let rings = footprint?.rings ?? null;
    if (rings === null && levelIds.length > 0) {
      // No footprint: the box around its levels. A public building takes only the levels that
      // stay public, so no hidden level's extent is in a public shape (threat T24); when none
      // stays public it has no shape the public may see, and is hidden.
      const shown = hidden ? [] : levelIds.filter((id) => !hiddenLevels.has(id));
      if (shown.length === 0) hidden = true;
      const boxed = shown.length > 0 ? shown : levelIds;
      rings = boxRings(unionBox(boxed.map((id) => levelBox.get(id))));
    }
    if (rings === null) {
      drop(IMDF_DROPPED.emptyBuilding);
      continue;
    }
    buildingHidden.set(building.id, hidden);
    buildings.push({
      type: 'Feature',
      geometry: polygon(rings),
      properties: { ref: building.id, name: building.name, audience: hidden ? 'hidden' : 'public' },
    });
  }

  const levels: WayfindingLevelV2[] = [];
  const levelOf = new Map<string, { building: string | null; hidden: boolean; ordinal: number }>();
  read.levels.forEach((level, n) => {
    if (level.buildingIds.some((id) => !buildingHidden.has(id))) {
      problem(['level', 'features', n, 'properties', 'building_ids'], 'no building has this id');
      return;
    }
    const building = level.buildingIds[0] ?? null;
    if (level.buildingIds.length > 1)
      drop(IMDF_DROPPED.extraBuilding, level.buildingIds.length - 1);
    if (level.shortName === null) drop(IMDF_DROPPED.shortName);
    const hidden = hiddenLevels.has(level.id);
    levelOf.set(level.id, { building, hidden, ordinal: level.ordinal });
    levels.push({
      type: 'Feature',
      geometry: polygon(level.rings),
      properties: {
        ref: level.id,
        ordinal: level.ordinal,
        name: level.name,
        short_name: level.shortName ?? shortNameOf(level.ordinal),
        building,
        outdoor: level.outdoor,
        audience: hidden ? 'hidden' : 'public',
      },
    });
  });
  // R02: the venue as the ground outside, when the archive has none.
  const outsides = read.levels
    .filter((level) => level.outdoor && levelOf.get(level.id)?.building === null)
    .map((level) => level.id);
  if (outsides.length === 0) {
    levelOf.set(venue.id, { building: null, hidden: venueHidden, ordinal: 0 });
    levels.push({
      type: 'Feature',
      geometry: polygon(venue.rings),
      properties: {
        ref: venue.id,
        ordinal: 0,
        name: 'Outside',
        short_name: 'OUT',
        building: null,
        outdoor: true,
        audience: venueHidden ? 'hidden' : 'public',
      },
    });
    outsides.push(venue.id);
  }
  const outside = outsides.length === 1 ? outsides[0] : undefined;
  /** How many of these levels are public: a connector with fewer than two is hidden (R14). */
  const publicLevels = (refs: readonly string[]) =>
    refs.filter((ref) => levelOf.get(ref)?.hidden === false).length;

  /**
   * The level a unit or an opening says it is on, or undefined after a problem. The venue is
   * not one, though it may stand in as the ground outside (R02): only a relationship may name it.
   */
  const levelNamed = (id: string, at: Path) => {
    const level = id === venue.id ? undefined : levelOf.get(id);
    if (level === undefined) {
      problem(
        at,
        id === venue.id
          ? 'this is the id of the venue: name one of the levels of the archive'
          : 'no level has this id',
      );
    }
    return level;
  };

  // -- Areas (R06). A unit's point is worked out once, whatever names it.
  type Unit = ImdfUnit & { hidden: boolean; point: () => WayfindingCoordinate };
  const unitOf = new Map<string, Unit>();
  const occupied = new Set<string>();
  const anchorOf = new Map(read.anchors.map((anchor) => [anchor.id, anchor]));
  const named = new Set(read.occupants.map((occupant) => occupant.anchorId));
  for (const anchor of read.anchors) {
    if (!named.has(anchor.id)) drop(IMDF_DROPPED.anchorNoOccupant);
  }
  for (const occupant of read.occupants) {
    const anchor = anchorOf.get(occupant.anchorId);
    if (anchor !== undefined) occupied.add(anchor.unitId);
  }
  const areas: WayfindingAreaV2[] = [];
  read.units.forEach((unit, n) => {
    const level = levelNamed(unit.levelId, ['unit', 'features', n, 'properties', 'level_id']);
    if (level === undefined) return;
    const hidden = level.hidden || unit.restricted || HIDDEN_UNITS.has(unit.category);
    let point: WayfindingCoordinate | null = unit.displayPoint;
    unitOf.set(unit.id, {
      ...unit,
      hidden,
      point: () => (point ??= pointIn(unit.rings)),
    });
    const kind =
      occupied.has(unit.id) && (unit.category === 'room' || unit.category === 'unspecified')
        ? 'shop'
        : isRestroom(unit.category)
          ? 'toilet'
          : (UNIT_AREA_KIND.get(unit.category) ?? 'other');
    areas.push({
      type: 'Feature',
      geometry: polygon(unit.rings),
      properties: {
        ref: unit.id,
        level: unit.levelId,
        kind,
        name: unit.name,
        audience: hidden ? 'hidden' : 'public',
      },
    });
  });

  // -- Places (R07 to R09).
  const places: WayfindingPlaceV2[] = [];
  const place = (
    ref: string,
    level: string,
    kind: WayfindingPlaceKindV2,
    name: string,
    point: WayfindingCoordinate,
    hidden: boolean,
    code: string | null = null,
  ) =>
    places.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: point },
      properties: { ref, level, kind, name, code, audience: hidden ? 'hidden' : 'public' },
    });
  for (const unit of unitOf.values()) {
    const kind: WayfindingPlaceKindV2 | undefined = isRestroom(unit.category)
      ? unit.category.endsWith('wheelchair') || unit.wheelchair
        ? 'accessible_toilet'
        : 'toilet'
      : UNIT_PLACE_KIND.get(unit.category);
    if (unit.name === null || kind === undefined || occupied.has(unit.id)) continue;
    place(
      unit.id,
      unit.levelId,
      kind === 'parking' && unit.wheelchair ? 'accessible_parking' : kind,
      unit.name,
      unit.point(),
      unit.hidden,
    );
  }
  for (const occupant of read.occupants) {
    const anchor = anchorOf.get(occupant.anchorId);
    const unit = anchor === undefined ? undefined : unitOf.get(anchor.unitId);
    if (anchor === undefined || unit === undefined) {
      drop(IMDF_DROPPED.occupantNoAnchor);
      continue;
    }
    const kind: WayfindingPlaceKindV2 = OCCUPANT_CAFE.has(occupant.category)
      ? 'cafe'
      : OCCUPANT_FOOD.has(occupant.category)
        ? 'food'
        : (OCCUPANT_PLACE_KIND.get(occupant.category) ?? 'shop');
    const address = anchor.addressId === null ? undefined : read.addresses.get(anchor.addressId);
    if (address?.bad === true) drop(IMDF_DROPPED.code);
    place(
      occupant.id,
      unit.levelId,
      kind,
      occupant.name,
      anchor.point,
      unit.hidden,
      address?.code ?? null,
    );
  }
  for (const amenity of read.amenities) {
    const unit = amenity.unitIds.map((id) => unitOf.get(id)).find((found) => found !== undefined);
    const base = AMENITY_PLACE_KIND.get(amenity.category);
    const parking = amenity.category === 'parking' || amenity.category.startsWith('parking.');
    const kind: WayfindingPlaceKindV2 | undefined = isRestroom(amenity.category)
      ? amenity.category.endsWith('wheelchair') || amenity.wheelchair
        ? 'accessible_toilet'
        : 'toilet'
      : parking
        ? amenity.wheelchair
          ? 'accessible_parking'
          : 'parking'
        : amenity.category.startsWith('information.')
          ? 'information'
          : base;
    if (kind === undefined) {
      drop(IMDF_DROPPED.amenityCategory);
      continue;
    }
    if (unit === undefined) {
      drop(IMDF_DROPPED.amenityNoUnit);
      continue;
    }
    const hidden = amenity.unitIds.some((id) => unitOf.get(id)?.hidden === true);
    place(
      amenity.id,
      unit.levelId,
      kind,
      amenity.name ?? DEFAULT_PLACE_NAME[kind],
      amenity.point,
      hidden,
    );
  }

  // -- Openings, read before the relationships that name them.
  type Opening = ImdfOpening & { hidden: boolean; point: WayfindingCoordinate };
  const openingOf = new Map<string, Opening>();
  read.openings.forEach((opening, n) => {
    const level = levelNamed(opening.levelId, ['opening', 'features', n, 'properties', 'level_id']);
    if (level === undefined) return;
    openingOf.set(opening.id, {
      ...opening,
      hidden: level.hidden || opening.controlled,
      point: opening.displayPoint ?? middleOf(opening.line),
    });
  });

  // -- Relationships: connectors (R11, R12).
  const connectors: WayfindingConnectorV2[] = [];
  /** Doors a traversal already joins: R10 makes no second connector for them. */
  const joinedDoors = new Set<string>();
  /**
   * A one-way or timed ramp, stairs, escalator or traversal rules out a plain two-way entrance
   * (T29). Match the door by id alone, wherever it is named and whatever type the reference
   * gives it. Only opening ids can suppress a connector, never a relationship's own id.
   */
  const guardedDoors = new Set<string>();
  const guardedByTraversal = new Set<string>();
  let notStepFree = 0;
  let acrossOrdinals = 0;
  for (const relationship of read.relationships) {
    const kind = RELATIONSHIP_KIND.get(relationship.category);
    // A traversal.path too: it is never imported, and one-way or timed it says the same.
    const traversal =
      relationship.category === 'traversal' || relationship.category.startsWith('traversal.');
    const rampOrSteps = kind === 'ramp' || kind === 'stairs' || kind === 'escalator';
    if ((traversal || rampOrSteps) && (relationship.directed || relationship.timed)) {
      for (const ref of [
        relationship.origin,
        ...relationship.intermediary,
        relationship.destination,
      ]) {
        if (ref === null || !openingOf.has(ref.id)) continue;
        guardedDoors.add(ref.id);
        if (traversal) guardedByTraversal.add(ref.id);
      }
    }
    if (kind === undefined) {
      drop(IMDF_DROPPED.relationshipCategory);
      continue;
    }
    if (relationship.timed) {
      drop(IMDF_DROPPED.relationshipHours);
      continue;
    }
    // No direction known: an escalator or a moving walkway is never imported two-way.
    if ((kind === 'escalator' || kind === 'travelator') && !relationship.directed) {
      drop(
        kind === 'escalator' ? IMDF_DROPPED.escalatorUndirected : IMDF_DROPPED.walkwayUndirected,
      );
      continue;
    }
    // IMDF's traversal goes through ONE opening, its intermediary: none, or several, is not a
    // door this import can stand a connector at.
    const doors = relationship.intermediary.filter((ref) => ref.type === 'opening').length;
    if (kind === 'entrance' && doors === 0) {
      drop(IMDF_DROPPED.traversalNoDoor);
      continue;
    }
    if (kind === 'entrance' && doors > 1) {
      drop(IMDF_DROPPED.traversalDoors);
      continue;
    }
    const named = [relationship.origin, ...relationship.intermediary, relationship.destination];
    const stops: {
      level: string;
      point: WayfindingCoordinate | null;
      atOpening: boolean;
    }[] = [];
    let missing = false;
    let hidden = venueHidden;
    let name: string | null = null;
    let door: Opening | undefined;
    // The levels of the origin and of the destination themselves: a direction is theirs alone.
    let originLevel: string | undefined;
    let destinationLevel: string | undefined;
    for (const [n, ref] of named.entries()) {
      if (ref === null) continue;
      let level: string | undefined;
      let point: WayfindingCoordinate | null = null;
      let atOpening = false;
      if (ref.type === 'unit') {
        const unit = unitOf.get(ref.id);
        level = unit?.levelId;
        if (unit !== undefined) {
          point = unit.point();
          hidden ||= unit.hidden;
          name ??= unit.name;
        }
      } else if (ref.type === 'opening') {
        const opening = openingOf.get(ref.id);
        level = opening?.levelId;
        if (opening !== undefined) {
          point = opening.point;
          atOpening = true;
          hidden ||= opening.hidden;
          door ??= opening;
        }
      } else if (ref.type === 'level') {
        level = levelOf.has(ref.id) ? ref.id : undefined;
      }
      if (level === undefined) {
        missing = true;
        break;
      }
      if (n === 0) originLevel = level;
      if (n === named.length - 1) destinationLevel = level;
      const stop = stops.find((entry) => entry.level === level);
      if (stop === undefined) {
        stops.push({ level, point, atOpening });
      } else if (atOpening && !stop.atOpening) {
        // An opening's point wins over a unit's, whichever was named first.
        stop.point = point;
        stop.atOpening = true;
      } else {
        stop.point ??= point;
      }
    }
    if (missing) {
      drop(IMDF_DROPPED.relationshipMissing);
      continue;
    }
    if (stops.length < 2) {
      drop(IMDF_DROPPED.relationshipOneLevel);
      continue;
    }
    // One way, but from where to where is not said: the order of what lies between is no
    // direction, and a guess could send people the wrong way (threat T29).
    if (
      relationship.directed &&
      (originLevel === undefined ||
        destinationLevel === undefined ||
        originLevel === destinationLevel)
    ) {
      drop(IMDF_DROPPED.directedNoEnds);
      continue;
    }
    if (kind === 'entrance') {
      const [one, other] = stops.map((stop) => levelOf.get(stop.level)?.building);
      if (stops.length !== 2 || one === other) {
        drop(IMDF_DROPPED.traversal);
        continue;
      }
    }
    if (kind === 'entrance' && door !== undefined) {
      // Through a door: the connector stands at the door on both levels.
      const at = door.point;
      for (const stop of stops) stop.point = at;
    } else if (relationship.points !== null && relationship.points.length === stops.length) {
      // The relationship's own points, except where an opening is named: the opening's wins.
      relationship.points.forEach((point, n) => {
        const stop = stops[n];
        if (stop !== undefined && !stop.atOpening) stop.point = point;
      });
    }
    if (stops.some((stop) => stop.point === null)) {
      drop(IMDF_DROPPED.relationshipNoPoint);
      continue;
    }
    if (kind === 'entrance' && door !== undefined) {
      joinedDoors.add(door.id);
      const [one, other] = stops.map((stop) => levelOf.get(stop.level)?.ordinal);
      // IMDF states this join, so it is kept; a person checks it.
      if (one !== other) acrossOrdinals += 1;
    }
    const sorted = stops
      .map((stop, n) => ({ ...stop, n, ordinal: levelOf.get(stop.level)?.ordinal ?? 0 }))
      .sort((a, b) => a.ordinal - b.ordinal || a.n - b.n);
    const at = (level: string | undefined) => sorted.findIndex((stop) => stop.level === level);
    const direction = !relationship.directed
      ? 'both'
      : at(originLevel) < at(destinationLevel)
        ? 'forward'
        : 'backward';
    if (kind === 'ramp' || kind === 'travelator') notStepFree += 1;
    const levelRefs = sorted.map((stop) => stop.level);
    connectors.push({
      type: 'Feature',
      geometry: {
        type: 'MultiPoint',
        coordinates: sorted.map((stop) => stop.point ?? [0, 0]),
      },
      properties: {
        ref: relationship.id,
        kind,
        name,
        levels: levelRefs,
        modes: 'walk',
        // Only a lift is taken as step-free: a person confirms the rest.
        step_free: kind === 'lift',
        direction,
        max_height_m: null,
        audience: hidden || publicLevels(levelRefs) < 2 ? 'hidden' : 'public',
      },
    });
  }

  // -- Openings: entrances (R10).
  for (const opening of openingOf.values()) {
    if (opening.category === 'automobile') {
      drop(IMDF_DROPPED.vehicleOpening);
      continue;
    }
    if (opening.category !== 'pedestrian.principal') {
      drop(IMDF_DROPPED.opening);
      continue;
    }
    place(
      opening.id,
      opening.levelId,
      'entrance',
      opening.name ?? DEFAULT_PLACE_NAME.entrance,
      opening.point,
      opening.hidden,
    );
    if (joinedDoors.has(opening.id)) continue;
    if (guardedByTraversal.has(opening.id)) {
      drop(IMDF_DROPPED.entranceOfDroppedTraversal);
      continue;
    }
    const level = levelOf.get(opening.levelId);
    const ground = outside === undefined ? undefined : levelOf.get(outside);
    if (
      outside === undefined ||
      ground === undefined ||
      level === undefined ||
      level.building === null
    ) {
      drop(IMDF_DROPPED.entranceNoOutside);
      continue;
    }
    // A door joins the outside at its own ordinal only: never invented across floors.
    if (ground.ordinal !== level.ordinal) {
      drop(IMDF_DROPPED.entranceOrdinal);
      continue;
    }
    // R12 already excluded its guarded doors above. An entrance newly guarded by R11 still
    // counts towards the format limits, so report it here and remove it only after the check.
    if (guardedDoors.has(opening.id)) drop(IMDF_DROPPED.entranceOfDroppedTraversal);
    const levelRefs = [outside, opening.levelId];
    connectors.push({
      type: 'Feature',
      geometry: { type: 'MultiPoint', coordinates: [opening.point, opening.point] },
      properties: {
        ref: opening.id,
        kind: 'entrance',
        name: opening.name,
        levels: levelRefs,
        modes: 'walk',
        step_free: false,
        direction: 'both',
        max_height_m: null,
        audience:
          opening.hidden || venueHidden || publicLevels(levelRefs) < 2 ? 'hidden' : 'public',
      },
    });
  }

  // -- Held to the format: everything but paths (and, when none was found, a place).
  const needs = [
    ...(notStepFree > 0 ? [imdfNeedsStepFreeCheck(notStepFree)] : []),
    ...(acrossOrdinals > 0 ? [imdfNeedsOrdinalCheck(acrossOrdinals)] : []),
  ];
  return finish({ levels, buildings, areas, places, connectors }, read, needs, guardedDoors);
}

function isRestroom(category: string): boolean {
  return category === 'restroom' || category.startsWith('restroom.');
}

function unionBox(boxes: readonly (Box | undefined)[]): Box {
  const box = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity };
  for (const one of boxes) {
    if (one === undefined) continue;
    box.west = Math.min(box.west, one.west);
    box.south = Math.min(box.south, one.south);
    box.east = Math.max(box.east, one.east);
    box.north = Math.max(box.north, one.north);
  }
  return box;
}

function middleOf(line: readonly WayfindingCoordinate[]): WayfindingCoordinate {
  const first = line[0] ?? [0, 0];
  const last = line[line.length - 1] ?? first;
  return [roundCoordinate((first[0] + last[0]) / 2), roundCoordinate((first[1] + last[1]) / 2)];
}

/**
 * Runs the draft through `parseWayfindingMapV2` with a stand-in path (and a stand-in place when
 * none was found) on its first level, so that every rule of the format but those about paths is
 * held here. Remove the stand-ins and newly guarded automatic entrances only after the check.
 */
function finish(
  layers: {
    levels: WayfindingLevelV2[];
    buildings: WayfindingBuildingV2[];
    areas: WayfindingAreaV2[];
    places: WayfindingPlaceV2[];
    connectors: WayfindingConnectorV2[];
  },
  { problem, dropped, sourceOf }: Read,
  needs: readonly string[],
  guardedDoors: ReadonlySet<string>,
): ImdfImported | null {
  const first = layers.levels[0];
  const corner = first?.geometry.coordinates[0]?.[0];
  if (first === undefined || corner === undefined) return null;
  const level = first.properties.ref;
  const standInPlace = layers.places.length === 0;
  const parsed = parseWayfindingMapV2({
    format: WAYFINDING_FORMAT_V2,
    levels: { type: 'FeatureCollection', features: layers.levels },
    buildings: { type: 'FeatureCollection', features: layers.buildings },
    areas: { type: 'FeatureCollection', features: layers.areas },
    places: {
      type: 'FeatureCollection',
      features: standInPlace
        ? [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: corner },
              properties: {
                ref: 'stand-in',
                level,
                kind: 'room',
                name: 'Stand-in',
                code: null,
                audience: first.properties.audience,
              },
            },
          ]
        : layers.places,
    },
    paths: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: [corner, corner] },
          properties: {
            ref: null,
            level,
            name: null,
            modes: 'walk',
            step_free: true,
            oneway: 'no',
            max_height_m: null,
            audience: first.properties.audience,
          },
        },
      ],
    },
    connectors: { type: 'FeatureCollection', features: layers.connectors },
  });
  if (!parsed.ok) {
    const byLayer = new Map(Object.entries(layers));
    for (const { path, message } of parsed.issues) {
      const [layer, , index, ...field] = path;
      const feature =
        typeof layer === 'string' && typeof index === 'number'
          ? byLayer.get(layer)?.[index]
          : undefined;
      const source = feature && sourceOf.get(feature.properties.ref);
      // A stand-in or a limit across files has no single source feature.
      problem(source === undefined ? [] : [...source, ...field], message);
    }
    return null;
  }
  const { map } = parsed;
  map.connectors.features = map.connectors.features.filter(
    ({ properties }) => !guardedDoors.has(properties.ref),
  );
  return {
    ok: true,
    draft: {
      levels: map.levels,
      buildings: map.buildings,
      areas: map.areas,
      places: standInPlace ? { type: 'FeatureCollection', features: [] } : map.places,
      connectors: map.connectors,
    },
    report: {
      needs: [...IMDF_IMPORT_NEEDS, ...needs, ...(standInPlace ? [IMDF_IMPORT_NEEDS_PLACE] : [])],
      dropped: [...dropped].map(([reason, count]) => ({ reason, count })),
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Export: format 2 to IMDF (the mapping table's "out").

export type ImdfGeometry =
  | { readonly type: 'Point'; readonly coordinates: WayfindingCoordinate }
  | { readonly type: 'MultiPoint'; readonly coordinates: WayfindingCoordinate[] }
  | { readonly type: 'Polygon'; readonly coordinates: WayfindingCoordinate[][] };

export interface ImdfFeature {
  readonly id: string;
  readonly type: 'Feature';
  readonly feature_type: ImdfFeatureType;
  readonly geometry: ImdfGeometry | null;
  readonly properties: Readonly<Record<string, unknown>>;
}

export interface ImdfFeatureCollection {
  readonly type: 'FeatureCollection';
  readonly features: ImdfFeature[];
}

export interface ImdfManifest {
  readonly version: '1.0.0';
  readonly created: string;
  readonly generated_by: string;
  readonly language: string;
  readonly extensions: null;
}

/** The postal address IMDF requires of a venue; format 2 holds none, so the caller gives it. */
export interface ImdfAddressInput {
  readonly address: string;
  readonly locality: string;
  /** ISO 3166 country code: "AU". */
  readonly country: string;
  /** ISO 3166-2 subdivision: "AU-SA". */
  readonly province: string | null;
  readonly postalCode: string | null;
}

export interface ImdfExportOptions {
  /** True for the organisation's own export; false for a public one, which holds no hidden feature. */
  readonly includeHidden: boolean;
  /** What made ids depend on besides the layer and the ref: the same for every export of a map. */
  readonly idSeed: string;
  /** The manifest's `created`: an ISO 8601 date-time with an offset. The caller's clock. */
  readonly created: string;
  /** The language tag of every label. */
  readonly language: string;
  readonly venue: {
    readonly name: string;
    /** One of IMDF's VENUE-CATEGORY words: "shoppingcenter", "university". */
    readonly category: string;
    readonly address: ImdfAddressInput;
  };
}

/** A feature the export left out, and why (R14, R15, R17). */
export interface ImdfLeftOut {
  readonly layer: 'places' | 'paths' | 'connectors';
  readonly ref: string | null;
  readonly reason: string;
}

export interface ImdfExport {
  readonly manifest: ImdfManifest;
  /** One FeatureCollection per type written, keyed by the type (`unit` is `unit.geojson`). */
  readonly files: ReadonlyMap<ImdfFeatureType, ImdfFeatureCollection>;
  readonly leftOut: readonly ImdfLeftOut[];
}

/** An export, or why there is none: a public export of a map with no public level. */
export type ImdfExported =
  ({ readonly ok: true } & ImdfExport) | { readonly ok: false; readonly reason: string };

/** Why `exportImdf` wrote nothing. */
export const IMDF_EXPORT_REFUSED = Object.freeze({
  nothingPublic: 'no level of this map is public, so a public export would hold nothing (R02, R14)',
});

/** IMDF's VENUE-CATEGORY. */
export const IMDF_VENUE_CATEGORIES = [
  'airport',
  'airport.intl',
  'aquarium',
  'businesscampus',
  'casino',
  'communitycenter',
  'conventioncenter',
  'governmentfacility',
  'healthcarefacility',
  'hotel',
  'museum',
  'parkingfacility',
  'resort',
  'retailstore',
  'shoppingcenter',
  'stadium',
  'stripmall',
  'theater',
  'themepark',
  'trainstation',
  'transitstation',
  'university',
] as const;

/** The reasons of `ImdfExport.leftOut`. */
export const IMDF_LEFT_OUT = Object.freeze({
  path: 'IMDF has no path network (R15)',
  noWord: 'IMDF has no word for this kind of place (R17)',
  noLabel:
    'a room or an office is written as the label of the room area that holds it, and none does (R07, R17)',
  noUnit: 'IMDF places a business or an amenity in a unit, and no exported area holds it (R17)',
  hiddenPlace: 'IMDF cannot mark a place restricted outside a restricted unit or level (R14)',
  hiddenConnector: 'IMDF cannot mark a relationship restricted (R14)',
  vehicle: "IMDF's relationships are for people, and this connector is for vehicles only (R17)",
  /** Says nothing of what else the map holds. */
  notInExport: 'not part of this export (R14)',
  budget:
    "which unit holds it was not settled within the export's work budget (IMDF_EXPORT_BUDGET)",
  entrance:
    'IMDF joins a door through an opening, and format 2 keeps no door to write as one (R12)',
  liftSteps:
    'IMDF cannot say a lift is not step-free, and an imported lift is taken as step-free (R11)',
});

/** R06: an area kind as a unit category, before its label place refines it. */
const AREA_UNIT_CATEGORY: Readonly<Record<WayfindingAreaKindV2, string>> = {
  room: 'room',
  shop: 'room',
  corridor: 'walkway',
  lobby: 'lobby',
  toilet: 'restroom',
  stairs: 'stairs',
  lift: 'elevator',
  escalator: 'escalator',
  building: 'structure',
  yard: 'unenclosedarea',
  parking: 'parking',
  other: 'unspecified',
};

/** R07: the place kinds an area's unit can take as its label, and the category each gives. */
const LABEL_KINDS: Readonly<
  Partial<Record<WayfindingAreaKindV2, Partial<Record<WayfindingPlaceKindV2, string>>>>
> = {
  room: { room: 'room', office: 'office', library: 'library', first_aid: 'firstaid' },
  toilet: { toilet: 'restroom', accessible_toilet: 'restroom.wheelchair' },
  lift: { lift: 'elevator' },
  stairs: { stairs: 'stairs' },
  escalator: { escalator: 'escalator' },
  parking: { parking: 'parking', accessible_parking: 'parking' },
};

/** R09: place kinds written as amenities. */
const PLACE_AMENITY_CATEGORY: Readonly<Partial<Record<WayfindingPlaceKindV2, string>>> = {
  entrance: 'entry',
  information: 'information',
  toilet: 'restroom',
  accessible_toilet: 'restroom.wheelchair',
  lift: 'elevator',
  stairs: 'stairs',
  escalator: 'escalator',
  atm: 'atm',
  aed: 'defibrillator',
  first_aid: 'firstaid',
  library: 'library',
  parking: 'parking',
  accessible_parking: 'parking',
};

/** R08: place kinds written as occupants. */
const PLACE_OCCUPANT_CATEGORY: Readonly<Partial<Record<WayfindingPlaceKindV2, string>>> = {
  shop: 'shopping',
  food: 'restaurant',
  cafe: 'cafe',
};

/** R11, R12: connector kinds as relationship categories. */
const CONNECTOR_RELATIONSHIP: Readonly<Record<WayfindingConnectorKind, string>> = {
  lift: 'elevator',
  stairs: 'stairs',
  escalator: 'escalator',
  ramp: 'ramp',
  travelator: 'movingwalkway',
  entrance: 'traversal',
};

/** 32 bits of `text` under `seed` (FNV-1a, then murmur3's finaliser). */
function hash32(text: string, seed: number): number {
  let h = (0x811c9dc5 ^ seed) >>> 0;
  for (let n = 0; n < text.length; n += 1) h = Math.imul(h ^ text.charCodeAt(n), 0x01000193);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** A UUID made from `text` alone, with the version 4 and variant bits set (R16). */
function madeUuid(text: string): string {
  const hex = [0x9e3779b9, 0x85ebca6b, 0xc2b2ae35, 0x27d4eb2f]
    .map((seed) => hash32(text, seed).toString(16).padStart(8, '0'))
    .join('')
    .split('');
  hex[12] = '4';
  hex[16] = '89ab'[parseInt(hex[16] ?? '0', 16) & 3] ?? '8';
  const s = hex.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

/** An area of a level, with what finds the points inside it. */
interface Holder {
  readonly id: string;
  readonly index: number;
  readonly area: WayfindingAreaV2;
  readonly box: Box;
  readonly size: number;
  /** Positions in its rings: what one test of a point against it costs. */
  readonly vertices: number;
  readonly hidden: boolean;
  label: WayfindingPlaceV2 | null;
}

/** A holder in a finder, with its place in the finder's order kept as a number. */
interface Entry {
  readonly holder: Holder;
  readonly rank: number;
}

/**
 * The export's work on "which area holds this point" (T28: a map from outside can be made of
 * areas whose boxes hold a point their polygons do not). Areas visited for one point, and
 * polygon positions tested for the whole export. A point not settled within them is left out
 * of the export (`IMDF_LEFT_OUT.budget`), never guessed.
 */
export const IMDF_EXPORT_BUDGET = Object.freeze({
  visitsPerPoint: 256,
  positionsTested: 20_000_000,
});

/** Cells per side of a level's grid; an area over more than `LARGE_CELLS` cells is kept apart. */
const GRID_CELLS = 128;
const LARGE_CELLS = 64;

/**
 * The areas of one level in a grid of its extent: a point's candidates are the areas of its
 * cell, and the few areas too large for the grid. Each area goes into at most `LARGE_CELLS`
 * cells, so building it is linear in the areas. Areas are visited in the order given.
 */
function holderIndex(
  given: readonly Holder[],
): (point: WayfindingCoordinate, visit: (holder: Holder) => boolean) => void {
  // An area of no extent holds no point: it is never a candidate.
  const holders = given.filter((holder) => holder.size > 0);
  const extent = unionBox(holders.map((holder) => holder.box));
  const lonCell = Math.max((extent.east - extent.west) / GRID_CELLS, 1e-9);
  const latCell = Math.max((extent.north - extent.south) / GRID_CELLS, 1e-9);
  const cellX = (lon: number) => Math.floor((lon - extent.west) / lonCell);
  const cellY = (lat: number) => Math.floor((lat - extent.south) / latCell);
  const cells = new Map<number, Entry[]>();
  const large: Entry[] = [];
  for (const [rank, holder] of holders.entries()) {
    const entry = { holder, rank };
    const [x0, x1, y0, y1] = [
      cellX(holder.box.west),
      cellX(holder.box.east),
      cellY(holder.box.south),
      cellY(holder.box.north),
    ];
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > LARGE_CELLS) {
      large.push(entry);
      continue;
    }
    for (let x = x0; x <= x1; x += 1) {
      for (let y = y0; y <= y1; y += 1) {
        const key = x * (GRID_CELLS + 1) + y;
        const cell = cells.get(key) ?? [];
        cells.set(key, cell);
        cell.push(entry);
      }
    }
  }
  // Visits the areas whose box holds the point, in the order given, until `visit` says stop.
  // Both lists are in that order: merged, not sorted, and nothing is kept.
  return (point, visit) => {
    const cell = cells.get(cellX(point[0]) * (GRID_CELLS + 1) + cellY(point[1])) ?? [];
    let [c, l] = [0, 0];
    while (c < cell.length || l < large.length) {
      const [one, other] = [cell[c], large[l]];
      const next =
        one !== undefined && (other === undefined || one.rank < other.rank) ? one : other;
      if (next === one) c += 1;
      else l += 1;
      if (next !== undefined && inBox(point, next.holder.box) && visit(next.holder)) return;
    }
  };
}

/**
 * Format 2 to IMDF (the mapping table's "out"), for the feature types the table covers. Pure:
 * the caller gives the time (`created`) and what the venue needs that the map does not hold.
 * Throws a RangeError when an option breaks IMDF's rules; for the map, returns a refusal only
 * when a public export would hold nothing.
 *
 * Each place, connector point and label looks only at the areas of its level whose box holds it,
 * found through a grid (`holderIndex`) that leaves out areas of no extent, and writes ONE unit
 * for an amenity (the smallest that holds it, found by visiting the areas smallest first), so
 * the export grows with the map. The work is bounded by `IMDF_EXPORT_BUDGET`: at most 256 areas
 * visited for a point, and 20 million polygon positions tested in all; a place not settled
 * within it is left out (`IMDF_LEFT_OUT.budget`). Measured alone: 9,000 overlapping areas and
 * 10,000 places, 0.05 s; 9,000 areas of no extent and 10,000 places on their point, 0.03 s;
 * 800 C-shaped areas of 99 positions around 19,000 places they do not hold, 0.14 s; 9,000
 * hidden overlapping areas and 10,000 public places, 0.08 s (tested at 3 s for a loaded machine).
 */
export function exportImdf(map: WayfindingMapV2, options: ImdfExportOptions): ImdfExported {
  const language = options.language;
  if (!LANGUAGE_TAG.test(language)) throw new RangeError('the language is a language tag');
  if (!(IMDF_VENUE_CATEGORIES as readonly string[]).includes(options.venue.category)) {
    throw new RangeError("the venue's category is one of IMDF_VENUE_CATEGORIES");
  }
  const venueName = requiredName.safeParse(options.venue.name);
  if (!venueName.success) throw new RangeError("the venue's name breaks the name rules");
  const text = wayfindingLabelSchema(200, 'address');
  const maybe = wayfindingOptionalLabelSchema(200, 'address');
  const address = options.venue.address;
  const parts = [address.address, address.locality, address.country].map((part) =>
    text.safeParse(part),
  );
  const optional = [address.province, address.postalCode].map((part) => maybe.safeParse(part));
  if (!parts.every((part) => part.success) || !optional.every((part) => part.success)) {
    throw new RangeError("the venue's address breaks the text rules");
  }
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(options.created)
  ) {
    throw new RangeError('created is an ISO 8601 date-time with an offset');
  }
  const shown = <Feature extends { properties: { audience: string } }>(features: Feature[]) =>
    options.includeHidden ? features : features.filter((f) => f.properties.audience === 'public');
  const exportedLevels = shown(map.levels.features);
  if (exportedLevels.length === 0) return { ok: false, reason: IMDF_EXPORT_REFUSED.nothingPublic };

  const label = (name: string) => ({ [language]: name });
  // The venue's and its address's ids first, so that no feature's id can repeat them.
  const venueId = madeUuid(`${options.idSeed}\nvenue`);
  const venueAddressId = madeUuid(`${options.idSeed}\naddress\nvenue`);
  const used = new Set<string>([venueId, venueAddressId]);
  /** The ref as the id when it is a UUID and free; else a made one (`made` forces that). */
  const idOf = (layer: string, ref: string, made = false): string => {
    const lower = ref.toLowerCase();
    let id =
      !made && UUID.test(ref) && !used.has(lower)
        ? lower
        : madeUuid(`${options.idSeed}\n${layer}\n${wayfindingRefKey(ref)}`);
    for (let n = 2; used.has(id); n += 1) {
      id = madeUuid(`${options.idSeed}\n${layer}\n${wayfindingRefKey(ref)}\n${n}`);
    }
    used.add(id);
    return id;
  };
  const leftOut: ImdfLeftOut[] = [];

  // -- Levels and buildings (R04, R05).
  const files = new Map<ImdfFeatureType, ImdfFeature[]>();
  const add = (type: ImdfFeatureType, feature: Omit<ImdfFeature, 'type' | 'feature_type'>) => {
    const list = files.get(type) ?? [];
    files.set(type, list);
    list.push({
      id: feature.id,
      type: 'Feature',
      feature_type: type,
      geometry: feature.geometry,
      properties: feature.properties,
    });
  };
  const buildingId = new Map<string, string>();
  for (const building of shown(map.buildings.features)) {
    const id = idOf('buildings', building.properties.ref);
    buildingId.set(building.properties.ref, id);
    add('building', {
      id,
      geometry: null,
      properties: {
        category: 'unspecified',
        restriction: building.properties.audience === 'hidden' ? 'restricted' : null,
        name: building.properties.name === null ? null : label(building.properties.name),
        alt_name: null,
        display_point: null,
        address_id: null,
      },
    });
    add('footprint', {
      id: idOf('footprints', building.properties.ref),
      geometry: { type: 'Polygon', coordinates: building.geometry.coordinates },
      properties: { category: 'ground', name: null, building_ids: [id] },
    });
  }
  const levelId = new Map<string, string>();
  const levelHidden = new Map<string, boolean>();
  for (const level of exportedLevels) {
    const { properties } = level;
    const id = idOf('levels', properties.ref);
    levelId.set(properties.ref, id);
    levelHidden.set(properties.ref, properties.audience === 'hidden');
    const building = properties.building === null ? undefined : buildingId.get(properties.building);
    add('level', {
      id,
      geometry: { type: 'Polygon', coordinates: level.geometry.coordinates },
      properties: {
        category: 'unspecified',
        restriction: properties.audience === 'hidden' ? 'restricted' : null,
        outdoor: properties.outdoor,
        ordinal: properties.ordinal,
        name: label(properties.name),
        short_name: label(properties.short_name),
        display_point: null,
        address_id: null,
        building_ids: building === undefined ? null : [building],
      },
    });
  }

  // -- Areas and what holds a point (R06, R07).
  // A public area whose ref a hidden place shares gets a made id: its unit, named, comes back
  // as a public place, which must not carry the hidden place's ref (R14).
  // Only in a full export: a public export depends on nothing hidden (T24), and holds no
  // hidden place to come back.
  const hiddenPlaceRefs = new Set(
    options.includeHidden
      ? map.places.features
          .filter((place) => place.properties.audience === 'hidden')
          .map((place) => wayfindingRefKey(place.properties.ref))
      : [],
  );
  const holdersOfLevel = new Map<string, Holder[]>();
  let index = 0;
  for (const area of shown(map.areas.features)) {
    const { properties } = area;
    if (!levelId.has(properties.level)) continue;
    const hidden = properties.audience === 'hidden' || levelHidden.get(properties.level) === true;
    const box = boxOf(area.geometry.coordinates[0] ?? []);
    const list = holdersOfLevel.get(properties.level) ?? [];
    holdersOfLevel.set(properties.level, list);
    list.push({
      id: idOf(
        'areas',
        properties.ref,
        !hidden && hiddenPlaceRefs.has(wayfindingRefKey(properties.ref)),
      ),
      index: (index += 1),
      area,
      box,
      size: (box.east - box.west) * (box.north - box.south),
      vertices: area.geometry.coordinates.reduce((sum, points) => sum + points.length, 0),
      hidden,
      label: null,
    });
  }
  // Only areas whose unit can take a label are searched for one, and an area of the place's
  // own ref is found by its ref, not by a search.
  const labelFinders = new Map(
    [...holdersOfLevel].map(([level, holders]) => [
      level,
      holderIndex(holders.filter((holder) => LABEL_KINDS[holder.area.properties.kind])),
    ]),
  );
  // For an amenity's or a business's unit: the smallest first, so the first that holds it wins.
  const smallFinders = new Map(
    [...holdersOfLevel].map(([level, holders]) => [
      level,
      holderIndex([...holders].sort((a, b) => a.size - b.size || a.index - b.index)),
    ]),
  );
  const holderByRef = new Map(
    [...holdersOfLevel.values()]
      .flat()
      .map((holder) => [wayfindingRefKey(holder.area.properties.ref), holder]),
  );
  let positionsLeft = IMDF_EXPORT_BUDGET.positionsTested;
  const holds = (holder: Holder, point: WayfindingCoordinate) => {
    positionsLeft -= holder.vertices;
    return inPolygon(point, holder.area.geometry.coordinates);
  };
  /**
   * The first area a finder gives, in its order, that `test` takes and whose polygon holds the
   * point; `settled` is false when the budget ran out first (and the answer is not known).
   */
  const search = (
    finder: ReturnType<typeof holderIndex> | undefined,
    point: WayfindingCoordinate,
    test: (holder: Holder) => boolean,
  ): { holder: Holder | undefined; settled: boolean } => {
    let holder: Holder | undefined;
    let settled = true;
    let visits = 0;
    finder?.(point, (candidate) => {
      visits += 1;
      if (visits > IMDF_EXPORT_BUDGET.visitsPerPoint || positionsLeft <= 0) {
        settled = false;
        return true;
      }
      if (test(candidate) && holds(candidate, point)) holder = candidate;
      return holder !== undefined;
    });
    return { holder, settled };
  };

  const places = shown(map.places.features).filter((place) => levelId.has(place.properties.level));
  const labelled = new Set<WayfindingPlaceV2>();
  const labelKinds = new Set(
    Object.values(LABEL_KINDS).flatMap((kinds) => Object.keys(kinds ?? {})),
  );
  const takes = (holder: Holder, place: WayfindingPlaceV2) =>
    holder.label === null &&
    LABEL_KINDS[holder.area.properties.kind]?.[place.properties.kind] !== undefined &&
    (place.properties.audience === 'public' || holder.hidden);
  // A place whose ref is its area's first, then the rest in order.
  const setLabel = (place: WayfindingPlaceV2, holder: Holder) => {
    holder.label = place;
    labelled.add(place);
  };
  for (const place of places) {
    const own = holderByRef.get(wayfindingRefKey(place.properties.ref));
    if (
      own !== undefined &&
      own.area.properties.level === place.properties.level &&
      own.size > 0 &&
      takes(own, place) &&
      positionsLeft > 0 &&
      holds(own, place.geometry.coordinates)
    ) {
      setLabel(place, own);
    }
  }
  for (const place of places) {
    if (labelled.has(place) || !labelKinds.has(place.properties.kind)) continue;
    // Not settled: no label, and the place is written as an amenity or left out below.
    const { holder } = search(
      labelFinders.get(place.properties.level),
      place.geometry.coordinates,
      (candidate) => takes(candidate, place),
    );
    if (holder !== undefined) setLabel(place, holder);
  }
  for (const list of holdersOfLevel.values()) {
    for (const holder of list) {
      const { properties } = holder.area;
      const placed = holder.label;
      const category =
        placed === null
          ? AREA_UNIT_CATEGORY[properties.kind]
          : (LABEL_KINDS[properties.kind]?.[placed.properties.kind] ??
            AREA_UNIT_CATEGORY[properties.kind]);
      const name = properties.name ?? placed?.properties.name ?? null;
      add('unit', {
        id: holder.id,
        geometry: { type: 'Polygon', coordinates: holder.area.geometry.coordinates },
        properties: {
          category,
          restriction: properties.audience === 'hidden' ? 'restricted' : null,
          accessibility: placed?.properties.kind === 'accessible_parking' ? ['wheelchair'] : null,
          name: name === null ? null : label(name),
          alt_name: null,
          display_point:
            placed === null ? null : { type: 'Point', coordinates: placed.geometry.coordinates },
          level_id: levelId.get(properties.level),
        },
      });
    }
  }

  // -- Places that are not a unit's label (R08, R09, R17).
  for (const place of places) {
    if (labelled.has(place)) continue;
    const { properties } = place;
    const point = place.geometry.coordinates;
    const occupant = PLACE_OCCUPANT_CATEGORY[properties.kind];
    const amenity = PLACE_AMENITY_CATEGORY[properties.kind];
    if (occupant === undefined && amenity === undefined) {
      const reason =
        properties.kind === 'room' || properties.kind === 'office'
          ? IMDF_LEFT_OUT.noLabel
          : IMDF_LEFT_OUT.noWord;
      leftOut.push({ layer: 'places', ref: properties.ref, reason });
      continue;
    }
    // The smallest unit that holds it: for a hidden place, a hidden one, so that it comes back
    // hidden (R14); for a public place, a public one before a hidden one.
    const hiddenPlace = properties.audience === 'hidden';
    const finder = smallFinders.get(properties.level);
    let unsettled = false;
    const smallestWhere = (test: (holder: Holder) => boolean): Holder | undefined => {
      const found = search(finder, point, test);
      unsettled ||= !found.settled;
      return found.holder;
    };
    const smallest = hiddenPlace
      ? smallestWhere((holder) => holder.hidden)
      : (smallestWhere((holder) => !holder.hidden) ?? smallestWhere(() => true));
    if (smallest === undefined) {
      const inAny = hiddenPlace && smallestWhere(() => true) !== undefined;
      leftOut.push({
        layer: 'places',
        ref: properties.ref,
        reason: unsettled
          ? IMDF_LEFT_OUT.budget
          : inAny
            ? IMDF_LEFT_OUT.hiddenPlace
            : IMDF_LEFT_OUT.noUnit,
      });
      continue;
    }
    if (occupant !== undefined) {
      // Made, always: the reference is the occupant's id, which the import reads back (R08).
      const anchor = idOf('anchors', properties.ref, true);
      let addressId: string | null = null;
      if (properties.code !== null) {
        addressId = idOf('addresses', properties.ref, true);
        add('address', {
          id: addressId,
          geometry: null,
          properties: addressProperties(address, properties.code),
        });
      }
      add('anchor', {
        id: anchor,
        geometry: { type: 'Point', coordinates: point },
        properties: { address_id: addressId, unit_id: smallest.id },
      });
      add('occupant', {
        id: idOf('places', properties.ref),
        geometry: null,
        properties: {
          name: label(properties.name),
          category: occupant,
          anchor_id: anchor,
          hours: null,
          phone: null,
          website: null,
          validity: null,
          correlation_id: null,
        },
      });
      continue;
    }
    add('amenity', {
      id: idOf('places', properties.ref),
      geometry: { type: 'Point', coordinates: point },
      properties: {
        category: amenity,
        accessibility:
          properties.kind === 'accessible_toilet' || properties.kind === 'accessible_parking'
            ? ['wheelchair']
            : null,
        name: label(properties.name),
        alt_name: null,
        hours: null,
        phone: null,
        website: null,
        unit_ids: [smallest.id],
        address_id: null,
        correlation_id: null,
      },
    });
  }

  // -- Connectors (R11, R12, R14, R17).
  for (const connector of map.connectors.features) {
    const { properties } = connector;
    if (properties.audience === 'hidden') {
      if (options.includeHidden) {
        leftOut.push({
          layer: 'connectors',
          ref: properties.ref,
          reason: IMDF_LEFT_OUT.hiddenConnector,
        });
      }
      continue;
    }
    if (properties.modes === 'vehicle') {
      leftOut.push({ layer: 'connectors', ref: properties.ref, reason: IMDF_LEFT_OUT.vehicle });
      continue;
    }
    if (properties.kind === 'entrance') {
      leftOut.push({ layer: 'connectors', ref: properties.ref, reason: IMDF_LEFT_OUT.entrance });
      continue;
    }
    // A lift comes back step-free (R11): one that is not would come back as one that is.
    if (properties.kind === 'lift' && !properties.step_free) {
      leftOut.push({ layer: 'connectors', ref: properties.ref, reason: IMDF_LEFT_OUT.liftSteps });
      continue;
    }
    const stops = properties.levels
      .map((level, n) => ({ level, point: connector.geometry.coordinates[n] }))
      .filter(
        (stop): stop is { level: string; point: WayfindingCoordinate } =>
          stop.point !== undefined && levelId.has(stop.level),
      );
    if (stops.length < 2) {
      leftOut.push({
        layer: 'connectors',
        ref: properties.ref,
        reason: IMDF_LEFT_OUT.notInExport,
      });
      continue;
    }
    // The smallest public unit that holds the point, never a hidden one: the connector would
    // come back hidden (R14). Not settled within the budget: the level is named instead.
    const refOf = (stop: { level: string; point: WayfindingCoordinate }) => {
      const { holder } = search(
        smallFinders.get(stop.level),
        stop.point,
        (candidate) => !candidate.hidden,
      );
      return holder === undefined
        ? { id: levelId.get(stop.level), feature_type: 'level' }
        : { id: holder.id, feature_type: 'unit' };
    };
    const write = (id: string, order: typeof stops, directed: boolean) => {
      const refs = order.map(refOf);
      add('relationship', {
        id,
        geometry: { type: 'MultiPoint', coordinates: order.map((stop) => stop.point) },
        properties: {
          category: CONNECTOR_RELATIONSHIP[properties.kind],
          direction: directed ? 'directed' : 'undirected',
          origin: refs[0],
          intermediary: refs.length > 2 ? refs.slice(1, -1) : null,
          destination: refs[refs.length - 1],
          hours: null,
        },
      });
    };
    const reversed = [...stops].reverse();
    if (properties.kind === 'escalator' && properties.direction === 'both') {
      // IMDF: one directed relationship per direction of an escalator.
      write(idOf('connectors', properties.ref), stops, true);
      write(idOf('connectors-down', properties.ref, true), reversed, true);
    } else if (properties.direction === 'both') {
      write(idOf('connectors', properties.ref), stops, false);
    } else {
      // One way: the origin is where the way starts (the restrictive reading of a one-way lift).
      write(
        idOf('connectors', properties.ref),
        properties.direction === 'forward' ? stops : reversed,
        true,
      );
    }
  }
  for (const path of map.paths.features) {
    if (options.includeHidden || path.properties.audience === 'public') {
      leftOut.push({ layer: 'paths', ref: path.properties.ref, reason: IMDF_LEFT_OUT.path });
    }
  }

  // -- The venue and its address (R02, R03): around the exported levels only.
  const box = boxOf(exportedLevels.flatMap((level) => level.geometry.coordinates[0] ?? []));
  add('address', {
    id: venueAddressId,
    geometry: null,
    properties: addressProperties(address, null),
  });
  add('venue', {
    id: venueId,
    geometry: { type: 'Polygon', coordinates: boxRings(box) },
    properties: {
      category: options.venue.category,
      restriction: null,
      name: label(venueName.data),
      alt_name: null,
      hours: null,
      phone: null,
      website: null,
      display_point: {
        type: 'Point',
        coordinates: [
          roundCoordinate((box.west + box.east) / 2),
          roundCoordinate((box.south + box.north) / 2),
        ],
      },
      address_id: venueAddressId,
    },
  });

  return {
    ok: true,
    manifest: {
      version: '1.0.0',
      created: options.created,
      generated_by: 'TINNOX CMS',
      language,
      extensions: null,
    },
    files: new Map(
      [...files].map(([type, features]) => [type, { type: 'FeatureCollection', features }]),
    ),
    leftOut,
  };
}

function addressProperties(address: ImdfAddressInput, unit: string | null) {
  return {
    address: address.address.trim(),
    unit,
    locality: address.locality.trim(),
    province: blankToNull(address.province),
    country: address.country.trim(),
    postal_code: blankToNull(address.postalCode),
    postal_code_ext: null,
    postal_code_vanity: null,
  };
}

function blankToNull(value: string | null): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}
