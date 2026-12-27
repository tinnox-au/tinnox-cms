import {
  parseWayfindingMapV2,
  wayfindingRefKey,
  WAYFINDING_V2_LAYERS,
  WAYFINDING_V2_LIMITS,
  wayfindingPlaceNameKey,
  type WayfindingConnectorV2,
  type WayfindingCoordinate,
  type WayfindingLayerV2,
  type WayfindingMapV2,
  type WayfindingPathV2,
} from '@tinnox/contracts';
import {
  mintCheckedWayfindingMap,
  WAYFINDING_PLACE_SNAP_M,
  WAYFINDING_PLACE_STAND_IN_M,
  wayfindingMapBounds,
  type CheckedWayfindingMap,
} from './wayfinding-checked.ts';
import { findSegmentContacts } from './wayfinding-crossings.ts';
import {
  inPolygon,
  coordinateKey,
  localFrame,
  roundCoordinate,
  type LocalFrame,
  type WayfindingLonLat,
} from './wayfinding-metres.ts';
import { wayfindingPublicPart, type WayfindingPublicPart } from './wayfinding-public.ts';
import { WAYFINDING_V2_ROUTING } from './wayfinding-route-v2.ts';

// The format 2 checker: a document from outside goes in, and either a list of faults or a
// CheckedWayfindingMap comes out. It decides what may be published and what a route is found
// on, so it trusts nothing it is given and holds every guarantee listed in wayfinding-checked.ts.
// Pure: the same code runs in the browser before a map is sent, in the API before it is stored,
// and on a phone or a kiosk before a route is found.
//
// HOW IT READS. Only through `parseWayfindingMapV2`, which stops at a few problems however
// hostile the document is. What that accepts is normalised without a word, as stage 1A did:
// coordinates are rounded to 7 decimals, and a coordinate that repeats the one before it is
// dropped. Two ends are the same point only when the document wrote the same digits for both:
// ends that differ there are refused even when they round to one coordinate.
//
// WHAT IT CHECKS, in this order. Each fault names its layer, its feature (by position, counted
// from 1 in messages and from 0 in `featureIndex`, and by reference) and the point to look at,
// and says what to do.
//
// 1. The site is no more than `maxSiteSpanM` across. Nothing is measured until it is: every
//    distance below is in local metres about the site's centre (wayfinding-metres.ts), the
//    centre the graph measures from as well (`wayfindingMapCentre`).
// 2. The paths of each level, a level at a time (a coordinate on one level never joins the same
//    coordinate on another):
//    - on the coordinates themselves: a path that ends where it starts, a path through one
//      point twice, a bend of one path on a bend or an end of another;
//    - exactly, in whole units of 1e-7 degrees (wayfinding-crossings.ts): two paths that cross,
//      an end or a bend of one on the middle of another, two paths along one line, a path that
//      crosses itself or doubles back over itself;
//    - by distance, with a grid: ends that nearly meet, an end near the middle of another path,
//      bends of two paths that nearly touch, two paths within `sameStretchM` of each other for
//      a stretch, a path that returns within that distance of itself, two different paths
//      that run within `besideM` of each other for more than `besideLengthM`, and two paths
//      between the same two junctions that keep within the snap distance of each other all the
//      way (a copy of a path, over it or beside it, would be a second way, and would undo a
//      one-way path).
//    The distances are smaller indoors than outdoors: a floor is drawn from a plan to the
//    centimetre and its doors stand a metre apart, a site from an aerial picture. One fault is
//    told for each pair of paths, the gravest. A map with a hundred such faults found exactly
//    is told with those: the searches by distance, connectors and places wait for the next check.
// 3. Each point of a connector is the end of a path of its level.
// 4. Each place lies within its level's `placeFaultM` of a path of its level; and the path
//    nearest to a public place, its door, is public: the route finder ends a route at the
//    door, and a phone, which holds the public map alone, must find the same door there.
// 5. The public part (wayfinding-public.ts), when the map has anything hidden: it must be a
//    document, and every check above runs again on it, so that a connector left on a path that
//    is hidden, or a place left with hidden paths only, is found. Its findings have the scope
//    `public`.
//
// WARNINGS do not refuse the map. The main one is reachability, per profile (on foot,
// step-free, by vehicle) and by direction, by the route finder's own rules. A place's door is
// the path of its level nearest to it; a traveller who cannot use that path (its modes, a
// step) stands on another no more than `standInM` further away, or has no route; a place whose
// door point is a path's end stands on the junction. Every place a profile can stand at should
// reach, and be reached from, the others. A one-way path, a connector's direction and the
// `modes` of both are followed, so a dock behind a one-way road drawn the wrong way is told;
// step-free never takes stairs or an escalator, whatever their flag. Heights are not followed:
// a clearance under `lowClearanceM` where vehicles go is told for itself, and beyond that
// `max_height_m` depends on the vehicle. A map with a place no route reaches is still
// accepted: "no route" stays a possible answer.
//
// COST. Reading is linear. The exact search is a plane sweep, O(n log n) whatever is drawn. The
// searches by distance use a grid per level, filled only around the points that are searched
// from, and count their work: a map that would take more than `maxProximityWork` steps
// (thousands of paths scribbled over one spot, or run the length of the site side by side) is
// refused as too crowded, never checked for minutes. Every list of findings is cut at
// `maxListedPerCheck` of a kind. Measured on a laptop at the format's limits of 20,000 features
// and 100,000 coordinates (wayfinding-check-v2.test.ts): a street grid in 0.3 s, a hub of
// 19,990 paths from one junction (refused: its paths leave the junction side by side) in
// 0.3 s, and a map that uses up all the work in 0.6 s. A map with something hidden is checked
// twice, whole and in its public part.

/** The distances and limits the checker decides by; distances in metres. */
export const WAYFINDING_V2_CHECKS = Object.freeze({
  /** On a level whose `outdoor` is true. */
  outdoor: Object.freeze({
    /** Closer than this without being the same point is a snapping mistake. */
    snapM: 2,
    /**
     * Two paths that share a junction run close together as they leave it: bends of the two
     * within this distance of the junction are not bends that nearly touch.
     */
    junctionClearanceM: 10,
    /** A dead end this close to a path it does not join gets a warning. */
    deadEndNearM: 10,
    /** A place further than this from every path of its level gets a warning. */
    placeWarnM: 20,
    /** A place further than this from every path of its level is refused. */
    placeFaultM: WAYFINDING_PLACE_SNAP_M,
  }),
  /**
   * On any other level: a floor of a building. A floor is drawn from a plan to the centimetre,
   * its doors stand a metre apart, and a route that ends 20 m from a room ends behind walls.
   * The snap distance of 0.5 m is also the shortest path a floor may have: a link shorter than
   * that between two junctions is refused as two ends that nearly meet, and is drawn as part
   * of the path beside it.
   */
  indoor: Object.freeze({
    snapM: 0.5,
    junctionClearanceM: 2.5,
    deadEndNearM: 2,
    placeWarnM: 5,
    placeFaultM: 15,
  }),
  /**
   * Two paths within this distance of each other for longer than this are drawn over the same
   * stretch. 5 cm: a few times the 1 cm coordinates are rounded to, and far less than the gap
   * between two real paths.
   */
  sameStretchM: 0.05,
  /**
   * A traveller who cannot use the path nearest to a place (its door) is stood on another path
   * no more than this much further from the place, or has no route to it.
   */
  standInM: WAYFINDING_PLACE_STAND_IN_M,
  /**
   * How much the checker keeps on the cautious side of `standInM`: it counts a path as standing
   * in only when it is this much inside the limit, and by the most that two centres of one
   * site can make a distance differ besides (a phone measures from the centre of the public
   * map, the checker from the centre of the map it was given: east to west the two differ by
   * the tangent of the latitude times the site's height in radians, under 0.03% for a site 2 km
   * tall at latitude 60). So a place the checker counts as reachable is reachable on the phone;
   * within the margin it may warn of a place the route finder still reaches.
   */
  standInMarginM: 0.002,
  /**
   * The door of a public place must be public: a public path counts as the door when it is no
   * further from the place than the nearest path of all, to within this.
   */
  doorTieM: 0.001,
  /**
   * A place whose nearest point of a path is within this of the path's end stands on that end,
   * the junction, and may take any path from it: the route finder's own distance.
   */
  nodeSnapM: WAYFINDING_V2_ROUTING.nodeSnapM,
  /**
   * A dead end near a path gets no warning when the paths already join the two a short way
   * round: from the junction the dead-end path hangs off to either end of the other path in no
   * more than this many times the level's `deadEndNearM`. Doors along one corridor are not
   * paths that fail to meet.
   */
  wayRoundFactor: 3,
  /**
   * A clearance under this on a path or connector that takes vehicles gets a warning. Real car
   * parks post 1.8 to 2.0 m; under 1.5 m is a slip of the hand (0.5 for 5.0), or no way for a
   * vehicle at all.
   */
  lowClearanceM: 1.5,
  /**
   * Two different paths that run within `besideM` of each other for longer than
   * `besideLengthM` are one way drawn twice, on a floor and outdoors alike and whatever
   * junctions they end at: a route takes whichever suits it, so a two-way path beside a
   * one-way one undoes it. Half a metre is nearer than two real ways lie; two metres lets two
   * paths leave a junction side by side, as any two do that part at an angle.
   */
  besideM: 0.5,
  besideLengthM: 2,
  /** The points of a lift further apart than this get a warning: its floors are out of line. */
  liftSpanM: 10,
  /** Findings of one kind that are listed; one more says that the rest are not. */
  maxListedPerCheck: 100,
  /**
   * Steps of work that the searches by distance take in one pass over a document before the map
   * is refused as too crowded: a segment compared with a point, or a cell of a grid walked
   * along a segment, or a hundred for each pair of segments measured side by side. A street
   * grid at the format's limits takes one million; paths that run the length of the site by
   * the thousand take tens of millions.
   */
  maxProximityWork: 60_000_000,
});

/**
 * The version of these rules, which the CMS stores with every map version this checker passed
 * (`wayfinding_map_version.checker_version`, migration 0027). Raise it whenever a rule becomes
 * stricter or a new fault is added, so that a later check can tell which stored versions it has
 * not seen; a change that only rewords a message or adds a warning leaves it.
 */
export const WAYFINDING_V2_CHECKER_VERSION = 1;

/** Every fault code, in the order the checks run. A fault refuses the map. */
export const WAYFINDING_V2_FAULT_CODES = [
  'not_a_document',
  'path_too_short',
  'ring_too_few_points',
  'site_too_large',
  'path_is_loop',
  'unsnapped_ends',
  'unsplit_junction',
  'shared_interior_vertex',
  'overlapping_paths',
  'duplicate_path',
  'path_doubles_back',
  'paths_cross',
  'path_crosses_itself',
  'too_crowded_to_check',
  'connector_off_path_end',
  'place_far_from_path',
  'place_door_hidden',
  'nothing_public',
  'more_faults_not_listed',
] as const;
export type WayfindingFaultCodeV2 = (typeof WAYFINDING_V2_FAULT_CODES)[number];

/** Every warning code. A warning is shown and the map is accepted. */
export const WAYFINDING_V2_WARNING_CODES = [
  'paths_nearly_touch',
  'dead_end_near_path',
  'network_in_pieces',
  'connector_step_free_unusual',
  'connector_points_apart',
  'connector_not_published',
  'low_clearance',
  'level_ordinals_skip',
  'place_off_path',
  'sensitive_name_public',
  'hidden_place_room_public',
  'profile_has_no_paths',
  'place_unreachable',
  'more_warnings_not_listed',
] as const;
export type WayfindingWarningCodeV2 = (typeof WAYFINDING_V2_WARNING_CODES)[number];

/**
 * Who a route is for, as the checker reports reachability:
 * - `walk`: paths and connectors whose `modes` are `walk` or `both`; a path whose `oneway` is
 *   `all` only in its drawn direction.
 * - `step_free`: as `walk`, and only where `step_free` is true; never stairs or an escalator,
 *   whatever their flag says.
 * - `vehicle`: paths and connectors whose `modes` are `vehicle` or `both`; a path whose
 *   `oneway` is `vehicles` or `all` only in its drawn direction. Heights are not looked at.
 * A connector's `direction` binds every profile.
 */
export const WAYFINDING_CHECK_PROFILES = ['walk', 'step_free', 'vehicle'] as const;
export type WayfindingCheckProfile = (typeof WAYFINDING_CHECK_PROFILES)[number];

/** What a finding is about: the whole map, or its public part alone. */
export type WayfindingCheckScope = 'map' | 'public';

export interface WayfindingFindingV2<Code extends string> {
  /** Stable: tests and translations key on it. The message may be reworded. */
  readonly code: Code;
  /** `public`: found in the public part alone, the map with its hidden features left out. */
  readonly scope: WayfindingCheckScope;
  /** The layer to open, or null when the finding is about the map as a whole. */
  readonly layer: WayfindingLayerV2 | null;
  /** The feature's position in its layer of the document given, from 0, or null. */
  readonly featureIndex: number | null;
  /** The feature's reference, when it has one and the document could be read. */
  readonly featureRef: string | null;
  /** Where to look on the map, when there is such a point. */
  readonly at: WayfindingLonLat | null;
  /** For a finding of reachability, the profile it is about. */
  readonly profile: WayfindingCheckProfile | null;
  /** Plain English: what is wrong and what to do. */
  readonly message: string;
}
export type WayfindingFaultV2 = WayfindingFindingV2<WayfindingFaultCodeV2>;
export type WayfindingWarningV2 = WayfindingFindingV2<WayfindingWarningCodeV2>;

/** How many places a profile serves, and how many of them reach one another. */
export interface WayfindingReachabilityV2 {
  readonly scope: WayfindingCheckScope;
  readonly profile: WayfindingCheckProfile;
  /** Places the profile can stand at: by their door, or a path within `standInM` more. */
  readonly places: number;
  /** Those of them that reach, and are reached from, the largest group of places. */
  readonly connected: number;
  /** The references of those: between any two of them the route finder finds a route. */
  readonly reached: readonly string[];
  /** The places routes lead to from those, with no route back: the way out is one-way, or missing. */
  readonly arriveOnly: readonly string[];
  /** The places routes lead from to those, with no route to them. */
  readonly leaveOnly: readonly string[];
}

export type WayfindingCheckV2Result =
  | {
      readonly ok: true;
      /** The map, fit to build a graph from. Its public part: `deriveWayfindingPublicMap`. */
      readonly checked: CheckedWayfindingMap;
      readonly warnings: readonly WayfindingWarningV2[];
      /** One entry for each scope and profile: the whole map, then its public part. */
      readonly reachability: readonly WayfindingReachabilityV2[];
    }
  | {
      readonly ok: false;
      readonly faults: readonly WayfindingFaultV2[];
      readonly warnings: readonly WayfindingWarningV2[];
    };

// ---------------------------------------------------------------------------------------------
// Findings

type About = { readonly layer: WayfindingLayerV2; readonly index: number } | null;

interface Listing<Code extends string> {
  readonly found: WayfindingFindingV2<Code>[];
  add(
    code: Code,
    about: About,
    where: WayfindingLonLat | null,
    message: string,
    profile?: WayfindingCheckProfile,
  ): void;
  /** True once `code` has as many findings as are listed: a check may stop looking. */
  full(code: Code): boolean;
  /** Says, once for each kind that was cut short, that more were found. */
  close(): void;
}

/** One pass of the checks over one document: the whole map, or its public part. */
interface Pass {
  readonly scope: WayfindingCheckScope;
  readonly map: WayfindingMapV2;
  /** For the public part, where each feature stood in the whole map. */
  readonly origin: WayfindingPublicPart['origin'] | null;
  readonly faults: Listing<WayfindingFaultCodeV2>;
  readonly warnings: Listing<WayfindingWarningCodeV2>;
}

const NOUN: Record<WayfindingLayerV2, string> = {
  levels: 'level',
  buildings: 'building',
  areas: 'area',
  places: 'place',
  paths: 'path',
  connectors: 'connector',
};

const PUBLIC_PREFIX = 'In the public map, with the hidden features left out: ';

/** The position of a feature of the pass's document in the document that was given. */
function given(pass: Pass, layer: WayfindingLayerV2, index: number): number {
  return pass.origin?.[layer][index] ?? index;
}

/** `path 5 "north-walk"`, or `path 5` when it has no reference. References are plain text. */
function label(pass: Pass, layer: WayfindingLayerV2, index: number): string {
  const ref = pass.map[layer].features[index]?.properties.ref ?? null;
  const noun = `${NOUN[layer]} ${given(pass, layer, index) + 1}`;
  return ref === null ? noun : `${noun} "${ref}"`;
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function listing<Code extends string>(
  scope: WayfindingCheckScope,
  resolve: (
    about: About,
  ) => Pick<WayfindingFindingV2<Code>, 'layer' | 'featureIndex' | 'featureRef'>,
  more: Code,
  what: string,
): Listing<Code> {
  const { maxListedPerCheck } = WAYFINDING_V2_CHECKS;
  const found: WayfindingFindingV2<Code>[] = [];
  const counts = new Map<Code, number>();
  const cut = new Set<Code>();
  const finding = (
    code: Code,
    about: About,
    where: WayfindingLonLat | null,
    message: string,
    profile: WayfindingCheckProfile | null,
  ): WayfindingFindingV2<Code> => ({
    code,
    scope,
    ...resolve(about),
    at: where,
    profile,
    message: scope === 'public' ? PUBLIC_PREFIX + message : message,
  });
  return {
    found,
    add(code, about, where, message, profile) {
      const count = counts.get(code) ?? 0;
      if (count >= maxListedPerCheck) {
        cut.add(code);
        return;
      }
      counts.set(code, count + 1);
      found.push(finding(code, about, where, message, profile ?? null));
    },
    full: (code) => (counts.get(code) ?? 0) >= maxListedPerCheck,
    close() {
      for (const code of cut) {
        found.push(
          finding(
            more,
            null,
            null,
            `More than ${maxListedPerCheck} ${what} of the kind "${code}" were found; only the first ${maxListedPerCheck} are listed. Fix those and check the map again.`,
            null,
          ),
        );
      }
      cut.clear();
    },
  };
}

function newPass(
  scope: WayfindingCheckScope,
  map: WayfindingMapV2,
  origin: WayfindingPublicPart['origin'] | null,
): Pass {
  const resolve = (about: About) =>
    about === null
      ? { layer: null, featureIndex: null, featureRef: null }
      : {
          layer: about.layer,
          featureIndex: origin?.[about.layer][about.index] ?? about.index,
          featureRef: map[about.layer].features[about.index]?.properties.ref ?? null,
        };
  return {
    scope,
    map,
    origin,
    faults: listing<WayfindingFaultCodeV2>(scope, resolve, 'more_faults_not_listed', 'faults'),
    warnings: listing<WayfindingWarningCodeV2>(
      scope,
      resolve,
      'more_warnings_not_listed',
      'warnings',
    ),
  };
}

/**
 * Text from outside, fit to show in a message: control characters, text-direction and other
 * invisible format characters, line and paragraph separators and lone surrogates are removed,
 * and it is cut to `max` characters.
 */
function shownText(raw: string, max: number): string {
  const characters = [...raw.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, '')];
  const kept = characters.slice(0, max).join('');
  return characters.length > max ? `${kept}…` : kept;
}

/** A short distance, to the centimetre. */
function gapText(metres: number): string {
  return metres < 0.005 ? 'less than 0.01 m' : `${metres.toFixed(2)} m`;
}

/** The length of a step of `dx` and `dy`. (`Math.hypot` is many times slower.) */
function span(dx: number, dy: number): number {
  return Math.sqrt(dx * dx + dy * dy);
}

// A number of a list at an index taken from that list's own length. One function for each kind
// of list, so that each reads one kind and the engine can compile it down to the read.
function int(list: Int32Array, index: number): number {
  return list[index] ?? 0;
}
function real(list: Float64Array, index: number): number {
  return list[index] ?? 0;
}
function bit(list: Uint8Array, index: number): number {
  return list[index] ?? 0;
}
function at(list: readonly number[], index: number): number {
  return list[index] ?? 0;
}

// ---------------------------------------------------------------------------------------------
// Reading and normalising

/** Coordinates as the document wrote them, before rounding: what "the same point" is read by. */
interface WrittenDigits {
  /** Each path's two ends: longitude and latitude of its first point, then of its last. */
  readonly pathEnds: Float64Array;
  /** Each connector's points, longitude then latitude; `connectorFirst` finds a connector's. */
  readonly connectorPoints: Float64Array;
  readonly connectorFirst: Int32Array;
}

/** The faults of a document `parseWayfindingMapV2` refused. */
function parseFaults(
  issues: readonly { readonly path: readonly (string | number)[]; readonly message: string }[],
  truncated: boolean,
): WayfindingFaultV2[] {
  const faults = issues.map(({ path, message }): WayfindingFaultV2 => {
    const [first, second, third] = path;
    const layer = WAYFINDING_V2_LAYERS.find((name) => name === first) ?? null;
    const index =
      layer !== null && second === 'features' && typeof third === 'number' ? third : null;
    const where =
      layer !== null && index !== null
        ? `${NOUN[layer]} ${index + 1}`
        : layer !== null
          ? `the ${layer} layer`
          : 'the map';
    const member = path
      .slice(index === null ? (layer === null ? 0 : 1) : 3)
      .map((part) => shownText(String(part), 40))
      .join('.');
    return {
      code: 'not_a_document',
      scope: 'map',
      layer,
      featureIndex: index,
      // A reference is quoted only once the document has been read as one.
      featureRef: null,
      at: null,
      profile: null,
      message: `This is not a format 2 map: in ${where}${member === '' ? '' : ` (${member})`}, ${shownText(message, 300)}. Export the map again from the tool that made it; do not edit the file by hand.`,
    };
  });
  if (truncated) {
    faults.push({
      code: 'more_faults_not_listed',
      scope: 'map',
      layer: null,
      featureIndex: null,
      featureRef: null,
      at: null,
      profile: null,
      message: `The map was read no further than these ${issues.length} problems: it may have more. Fix those and check the map again.`,
    });
  }
  return faults;
}

/** A run of coordinates rounded, with each repeat of the one before it dropped. */
function roundedRun(points: readonly WayfindingCoordinate[]): WayfindingCoordinate[] {
  const kept: WayfindingCoordinate[] = [];
  for (const point of points) {
    const [lon, lat] = [roundCoordinate(point[0]), roundCoordinate(point[1])];
    const last = kept[kept.length - 1];
    if (last === undefined || last[0] !== lon || last[1] !== lat) kept.push([lon, lat]);
  }
  return kept;
}

/**
 * Rounds every coordinate of the pass's document in place and drops repeats, and lists a path
 * or a ring that is left with too few points. Returns the digits the document was written with
 * where the same point is read by them.
 */
function normalise(pass: Pass): WrittenDigits {
  const { map, faults } = pass;
  const pathEnds = new Float64Array(4 * map.paths.features.length);
  map.paths.features.forEach((path, n) => {
    const written = path.geometry.coordinates;
    const [first, last] = [written[0], written[written.length - 1]];
    if (first !== undefined && last !== undefined) pathEnds.set([...first, ...last], 4 * n);
    const points = roundedRun(written);
    path.geometry.coordinates = points;
    if (points.length < 2) {
      const only = points[0];
      faults.add(
        'path_too_short',
        { layer: 'paths', index: n },
        only === undefined ? null : { lon: only[0], lat: only[1] },
        `${capital(label(pass, 'paths', n))} has fewer than two different points, so it has no length. Delete it, or draw it again from one junction to the next.`,
      );
    }
  });
  for (const layer of ['levels', 'buildings', 'areas'] as const) {
    map[layer].features.forEach((feature, n) => {
      const rings = feature.geometry.coordinates.map(roundedRun);
      feature.geometry.coordinates = rings;
      const short = rings.find((ring) => ring.length < 4);
      const corner = short?.[0];
      if (short !== undefined) {
        faults.add(
          'ring_too_few_points',
          { layer, index: n },
          corner === undefined ? null : { lon: corner[0], lat: corner[1] },
          `The outline of ${label(pass, layer, n)} has fewer than three different corners, so it encloses nothing. Delete it or draw it again.`,
        );
      }
    });
  }
  for (const place of map.places.features) {
    const point = place.geometry.coordinates;
    place.geometry.coordinates = [roundCoordinate(point[0]), roundCoordinate(point[1])];
  }
  const connectorFirst = new Int32Array(map.connectors.features.length + 1);
  map.connectors.features.forEach((connector, n) => {
    connectorFirst[n + 1] = int(connectorFirst, n) + connector.geometry.coordinates.length;
  });
  const connectorPoints = new Float64Array(2 * int(connectorFirst, map.connectors.features.length));
  map.connectors.features.forEach((connector, n) => {
    const from = int(connectorFirst, n);
    connector.geometry.coordinates = connector.geometry.coordinates.map((point, entry) => {
      connectorPoints.set(point, 2 * (from + entry));
      return [roundCoordinate(point[0]), roundCoordinate(point[1])];
    });
  });
  return { pathEnds, connectorPoints, connectorFirst };
}

// ---------------------------------------------------------------------------------------------
// The site

/** Whole units of a coordinate: 1e-7 degrees, the unit coordinates are rounded to. */
const UNITS = 10 ** WAYFINDING_V2_LIMITS.coordinateDecimals;
const whole = (degrees: number) => Math.round(degrees * UNITS);

/** The frame all distances are measured in, and the corner whole units are counted from. */
interface Site {
  readonly frame: LocalFrame;
  /** The site's western and southern edges, in whole units. */
  readonly west: number;
  readonly south: number;
  /**
   * The most a distance of this site can differ, as a ratio, between two frames whose centres
   * both lie in it: the tangent of its furthest latitude times its height in radians.
   */
  readonly slack: number;
}

/** Calls `visit` with every coordinate of the document and the feature it belongs to. */
function eachCoordinate(
  map: WayfindingMapV2,
  visit: (layer: WayfindingLayerV2, index: number, point: WayfindingCoordinate) => void,
): void {
  for (const layer of ['levels', 'buildings', 'areas'] as const) {
    map[layer].features.forEach((feature, n) => {
      for (const ring of feature.geometry.coordinates) {
        for (const point of ring) visit(layer, n, point);
      }
    });
  }
  map.places.features.forEach((place, n) => {
    visit('places', n, place.geometry.coordinates);
  });
  for (const layer of ['paths', 'connectors'] as const) {
    map[layer].features.forEach((feature, n) => {
      for (const point of feature.geometry.coordinates) visit(layer, n, point);
    });
  }
}

function median(values: number[]): number {
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)] ?? 0;
}

/**
 * The frame of the site, about the centre of its bounding box; null (and a fault) when the box
 * is more than `maxSiteSpanM` on its longer side. The fault points at the coordinate furthest
 * from the middle of the others, which is the stray one when a single feature is misplaced.
 * (A site across longitude 180 never comes this far: the format refuses it.)
 */
function siteOf(pass: Pass): Site | null {
  const { map } = pass;
  // The centre the graph measures from as well (wayfinding-checked.ts).
  const { west, east, south, north } = wayfindingMapBounds(map);
  const frame = localFrame({ lon: (west + east) / 2, lat: (south + north) / 2 });
  const width = (east - west) * frame.metresPerLon;
  const height = (north - south) * frame.metresPerLat;
  if (Math.max(width, height) <= WAYFINDING_V2_LIMITS.maxSiteSpanM) {
    const radians = Math.PI / 180;
    const furthest = Math.max(Math.abs(south), Math.abs(north)) * radians;
    return {
      frame,
      west: whole(west),
      south: whole(south),
      slack: Math.tan(furthest) * (north - south) * radians,
    };
  }
  const [lons, lats]: [number[], number[]] = [[], []];
  eachCoordinate(map, (_layer, _index, point) => {
    lons.push(point[0]);
    lats.push(point[1]);
  });
  const middle = localFrame({ lon: median(lons), lat: median(lats) });
  const stray: {
    found: { layer: WayfindingLayerV2; index: number; point: WayfindingCoordinate } | null;
  } = { found: null };
  let furthest = -1;
  eachCoordinate(map, (layer, index, point) => {
    const away = span(
      (point[0] - middle.origin.lon) * middle.metresPerLon,
      (point[1] - middle.origin.lat) * middle.metresPerLat,
    );
    if (away > furthest) {
      furthest = away;
      stray.found = { layer, index, point };
    }
  });
  const { found } = stray;
  const km = (metres: number) => (metres / 1000).toFixed(1);
  pass.faults.add(
    'site_too_large',
    found === null ? null : { layer: found.layer, index: found.index },
    found === null ? null : { lon: found.point[0], lat: found.point[1] },
    `The map is ${km(width)} km wide and ${km(height)} km tall; one site is at most ${WAYFINDING_V2_LIMITS.maxSiteSpanM / 1000} km across.${found === null ? '' : ` The point furthest from the rest belongs to ${label(pass, found.layer, found.index)}: if it was drawn there by mistake, delete or move it.`} Otherwise keep only the features of this one site. Nothing else was checked.`,
  );
  return null;
}

// ---------------------------------------------------------------------------------------------
// The network: the paths of the document in flat arrays

interface LevelRules {
  readonly snapM: number;
  readonly junctionClearanceM: number;
  readonly deadEndNearM: number;
  readonly placeWarnM: number;
  readonly placeFaultM: number;
}

/** Cells of all the grids of one document together: what keeps the index small. */
const MAX_GRID_CELLS = 2_000_000;
/** Entries of one level's grid: with more, the level's cells are made larger. */
const MAX_GRID_ENTRIES = 4_000_000;
/** Whole units of latitude a point's key keeps apart: 2^22, more than 20 km of them. */
const KEY_STRIDE = 4_194_304;

/**
 * A uniform grid over the segments of one level, in local metres: `items` from `start[cell]` to
 * `start[cell + 1]` are the segments that pass through `cell`, for every cell a search looks at
 * (`buildGrid`). So a segment within one cell's width of a point of a path is in the three by
 * three cells around the point's own.
 */
interface Grid {
  readonly cell: number;
  readonly ox: number;
  readonly oy: number;
  readonly nx: number;
  readonly ny: number;
  readonly start: Int32Array;
  readonly items: Int32Array;
}

/**
 * The paths of a document, level by level. A vertex is a coordinate of a path, numbered through
 * all paths in order; a segment is named by its first vertex. A point is a coordinate of one
 * level that at least one path passes through: every vertex on it has it as its point, so two
 * path ends join exactly when their points are equal.
 */
interface Network {
  readonly levels: number;
  readonly levelOf: ReadonlyMap<string, number>;
  readonly rules: readonly LevelRules[];
  readonly paths: number;
  /** `first[p]` is the first vertex of path `p`; `first[p + 1] - 1` its last. */
  readonly first: Int32Array;
  readonly pathLevel: Int32Array;
  readonly levelPaths: readonly (readonly number[])[];
  /** Per vertex: degrees, local metres, whole units from the site's corner, its path. */
  readonly lon: Float64Array;
  readonly lat: Float64Array;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly gx: Float64Array;
  readonly gy: Float64Array;
  readonly pathOf: Int32Array;
  readonly pointOf: Int32Array;
  /** The points of level `l` are `pointBase[l]` up to `pointBase[l + 1]`. */
  readonly pointBase: Int32Array;
  readonly points: number;
  /** For each level, the point at each coordinate, by `pointKey`. */
  readonly pointAt: readonly ReadonlyMap<number, number>[];
  /** Per point: path ends and bends on it, a vertex on it, its first bend and ending path. */
  readonly ends: Int32Array;
  readonly bends: Int32Array;
  readonly vertexAt: Int32Array;
  readonly bendAt: Int32Array;
  readonly endingPath: Int32Array;
  /** Per point: 1 when a connector has a point there. */
  readonly connectorAt: Uint8Array;
  /** Per point: the other end of a path shorter than the snap distance that ends here, or -1. */
  readonly shortPartner: Int32Array;
  readonly startPoint: Int32Array;
  readonly endPoint: Int32Array;
  /**
   * Per path: the first vertex further than the snap distance from its start, and the last
   * one further than it from its end. The segments before the one and from the other on are the
   * path's run next to its own end.
   */
  readonly clearStart: Int32Array;
  readonly clearEnd: Int32Array;
  /** Per vertex: how far along its path it is, in metres; the last vertex has the length. */
  readonly along: Float64Array;
  /**
   * The paths as ways between points, either way: the ways from point `n` are `linkTo` and
   * `linkM` (the other end, and the path's length) from `linkStart[n]` to `linkStart[n + 1]`.
   */
  readonly linkStart: Int32Array;
  readonly linkTo: Int32Array;
  readonly linkM: Float64Array;
  /**
   * The path ends on each point: the segments from `endStart[n]` to `endStart[n + 1]` of
   * `endSegment` are the first or last segment of each path that ends on point `n`.
   */
  readonly endStart: Int32Array;
  readonly endSegment: Int32Array;
  /** Per path, once asked for: what a tie between two paths is broken on (`pathKey`). */
  readonly keys: (string | undefined)[];
  readonly map: WayfindingMapV2;
  readonly grids: (Grid | null)[];
  /** Per segment: the search that last looked at it. */
  readonly seen: Int32Array;
  search: number;
  readonly site: Site;
}

/** The comparisons the searches by distance may still make. */
interface Work {
  left: number;
}

/** The kinds of fault that are about a pair of paths, or one path and itself. */
type ContactCode =
  | 'unsnapped_ends'
  | 'unsplit_junction'
  | 'shared_interior_vertex'
  | 'overlapping_paths'
  | 'duplicate_path'
  | 'path_doubles_back'
  | 'paths_cross'
  | 'path_crosses_itself';

/** Of two findings about one pair of paths, the one of the higher rank is told. */
const CONTACT_RANK: Record<ContactCode, number> = {
  overlapping_paths: 7,
  path_doubles_back: 7,
  duplicate_path: 6,
  unsnapped_ends: 5,
  unsplit_junction: 4,
  shared_interior_vertex: 3,
  paths_cross: 2,
  path_crosses_itself: 2,
};

type ContactHow =
  | 'apart'
  | 'digits'
  | 'own'
  | 'on'
  | 'near'
  | 'own-on'
  | 'own-near'
  | 'same'
  | 'cross'
  | 'touch'
  | 'through'
  | 'beside';

interface Contact {
  readonly code: ContactCode;
  readonly how: ContactHow;
  /** The path the fault is listed under, and the other one (the same for a path and itself). */
  readonly subject: number;
  readonly other: number;
  readonly lon: number;
  readonly lat: number;
  /** A gap or a length in metres, as the message needs. */
  readonly value: number;
}

/** One fault for each pair of paths: the findings of every check of the network meet here. */
interface Contacts {
  note(
    code: ContactCode,
    how: ContactHow,
    subject: number,
    other: number,
    lon: number,
    lat: number,
    value: number,
  ): void;
  has(one: number, other: number): boolean;
  /** How many more pairs are taken; at 0 the checks stop looking. */
  room(): number;
  list(): Contact[];
}

function newContacts(paths: number): Contacts {
  // Pairs kept: enough to fill the list of every kind, and no more however much is wrong.
  const most = 4 * WAYFINDING_V2_CHECKS.maxListedPerCheck;
  const found = new Map<number, Contact>();
  const keyOf = (one: number, other: number) =>
    Math.min(one, other) * (paths + 1) + Math.max(one, other);
  return {
    note(code, how, subject, other, lon, lat, value) {
      const key = keyOf(subject, other);
      const had = found.get(key);
      if (had === undefined && found.size >= most) return;
      if (had !== undefined) {
        const [rank, hadRank] = [CONTACT_RANK[code], CONTACT_RANK[had.code]];
        // Of two findings of one kind, the one with the smaller gap (or the longer stretch).
        const better =
          code === 'overlapping_paths' || code === 'path_doubles_back'
            ? value > had.value
            : value < had.value;
        if (rank < hadRank || (rank === hadRank && !(code === had.code && better))) return;
      }
      found.set(key, { code, how, subject, other, lon, lat, value });
    },
    has: (one, other) => found.has(keyOf(one, other)),
    room: () => most - found.size,
    list: () => [...found.entries()].sort(([p], [q]) => p - q).map(([, contact]) => contact),
  };
}

/**
 * Reads the paths of the pass's document into a network, and judges every coordinate that more
 * than one vertex of a level lies on: path ends may share one, and nothing else may.
 */
function buildNetwork(
  pass: Pass,
  site: Site,
  digits: WrittenDigits | null,
  contacts: Contacts,
): Network {
  const { map } = pass;
  const levelOf = new Map<string, number>();
  map.levels.features.forEach((level, n) => levelOf.set(level.properties.ref, n));
  const levels = map.levels.features.length;
  const rules = map.levels.features.map(({ properties }) =>
    properties.outdoor ? WAYFINDING_V2_CHECKS.outdoor : WAYFINDING_V2_CHECKS.indoor,
  );
  const paths = map.paths.features.length;
  const first = new Int32Array(paths + 1);
  const pathLevel = new Int32Array(paths);
  const levelPaths: number[][] = Array.from({ length: levels }, () => []);
  map.paths.features.forEach((path, p) => {
    first[p + 1] = int(first, p) + path.geometry.coordinates.length;
    const level = levelOf.get(path.properties.level) ?? 0;
    pathLevel[p] = level;
    levelPaths[level]?.push(p);
  });
  const total = int(first, paths);
  const [lon, lat] = [new Float64Array(total), new Float64Array(total)];
  const [x, y] = [new Float64Array(total), new Float64Array(total)];
  const [gx, gy] = [new Float64Array(total), new Float64Array(total)];
  const pathOf = new Int32Array(total);
  const along = new Float64Array(total);
  const { frame } = site;
  map.paths.features.forEach((path, p) => {
    let vertex = int(first, p);
    for (const point of path.geometry.coordinates) {
      lon[vertex] = point[0];
      lat[vertex] = point[1];
      x[vertex] = (point[0] - frame.origin.lon) * frame.metresPerLon;
      y[vertex] = (point[1] - frame.origin.lat) * frame.metresPerLat;
      if (vertex > int(first, p)) {
        along[vertex] =
          real(along, vertex - 1) +
          span(real(x, vertex) - real(x, vertex - 1), real(y, vertex) - real(y, vertex - 1));
      }
      gx[vertex] = whole(point[0]) - site.west;
      gy[vertex] = whole(point[1]) - site.south;
      pathOf[vertex] = p;
      vertex += 1;
    }
  });

  const pointOf = new Int32Array(total);
  const pointBase = new Int32Array(levels + 1);
  const pointAt: Map<number, number>[] = [];
  const ends = new Int32Array(total);
  const bends = new Int32Array(total);
  const vertexAt = new Int32Array(total);
  const bendAt = new Int32Array(total).fill(-1);
  const endingPath = new Int32Array(total).fill(-1);
  const lastPath = new Int32Array(total).fill(-1);
  const loops: number[] = [];
  let points = 0;
  for (let level = 0; level < levels; level += 1) {
    pointBase[level] = points;
    const here = new Map<number, number>();
    pointAt.push(here);
    for (const p of levelPaths[level] ?? []) {
      const [start, last] = [int(first, p), int(first, p + 1) - 1];
      for (let vertex = start; vertex <= last; vertex += 1) {
        const key = real(gx, vertex) * KEY_STRIDE + real(gy, vertex);
        const isEnd = vertex === start || vertex === last;
        let point = here.get(key);
        if (point === undefined) {
          point = points;
          points += 1;
          here.set(key, point);
          vertexAt[point] = vertex;
        } else if (int(lastPath, point) === p) {
          // The path was on this coordinate before.
          const onStart = int(pointOf, start) === point;
          if (isEnd && onStart) loops.push(p);
          else if (isEnd || onStart) {
            contacts.note(
              'unsplit_junction',
              'own-on',
              p,
              p,
              real(lon, vertex),
              real(lat, vertex),
              0,
            );
          } else {
            contacts.note(
              'path_crosses_itself',
              'through',
              p,
              p,
              real(lon, vertex),
              real(lat, vertex),
              0,
            );
          }
        } else if (!isEnd) {
          // A bend where another path already has a bend or an end.
          const bend = int(bendAt, point);
          if (bend !== -1) {
            contacts.note(
              'shared_interior_vertex',
              'same',
              p,
              int(pathOf, bend),
              real(lon, vertex),
              real(lat, vertex),
              0,
            );
          } else {
            contacts.note(
              'unsplit_junction',
              'on',
              p,
              int(endingPath, point),
              real(lon, vertex),
              real(lat, vertex),
              0,
            );
          }
        } else if (int(bendAt, point) !== -1) {
          // An end on a bend of another path.
          contacts.note(
            'unsplit_junction',
            'on',
            int(pathOf, int(bendAt, point)),
            p,
            real(lon, vertex),
            real(lat, vertex),
            0,
          );
        }
        if (isEnd) {
          const earlier = int(endingPath, point);
          if (digits !== null && earlier !== -1 && earlier !== p) {
            // The same coordinate once rounded: the same point only if written with the same digits.
            const mine = 4 * p + (vertex === start ? 0 : 2);
            const theirs = 4 * earlier + (int(pointOf, int(first, earlier)) === point ? 0 : 2);
            const [dLon, dLat] = [
              real(digits.pathEnds, mine) - real(digits.pathEnds, theirs),
              real(digits.pathEnds, mine + 1) - real(digits.pathEnds, theirs + 1),
            ];
            if (dLon !== 0 || dLat !== 0) {
              contacts.note(
                'unsnapped_ends',
                'digits',
                p,
                earlier,
                real(lon, vertex),
                real(lat, vertex),
                span(dLon * frame.metresPerLon, dLat * frame.metresPerLat),
              );
            }
          }
          ends[point] = int(ends, point) + 1;
          if (earlier === -1) endingPath[point] = p;
        } else {
          bends[point] = int(bends, point) + 1;
          if (int(bendAt, point) === -1) bendAt[point] = vertex;
        }
        lastPath[point] = p;
        pointOf[vertex] = point;
      }
    }
  }
  pointBase[levels] = points;
  for (const p of loops) {
    const start = int(first, p);
    pass.faults.add(
      'path_is_loop',
      { layer: 'paths', index: p },
      { lon: real(lon, start), lat: real(lat, start) },
      `${capital(label(pass, 'paths', p))} starts and ends at the same point (a closed loop). Split it into two or more paths, so that each runs from one junction to a different one.`,
    );
  }

  const startPoint = new Int32Array(paths);
  const endPoint = new Int32Array(paths);
  const clearStart = new Int32Array(paths);
  const clearEnd = new Int32Array(paths);
  const shortPartner = new Int32Array(points).fill(-1);
  for (let p = 0; p < paths; p += 1) {
    const [start, last] = [int(first, p), int(first, p + 1) - 1];
    const [from, to] = [int(pointOf, start), int(pointOf, last)];
    startPoint[p] = from;
    endPoint[p] = to;
    const snap = rules[int(pathLevel, p)]?.snapM ?? 0;
    const far = (vertex: number, end: number) =>
      span(real(x, vertex) - real(x, end), real(y, vertex) - real(y, end)) > snap;
    let clear = start;
    while (clear <= last && !far(clear, start)) clear += 1;
    clearStart[p] = clear;
    clear = last;
    while (clear >= start && !far(clear, last)) clear -= 1;
    clearEnd[p] = clear;
    if (from !== to && !far(start, last)) {
      const gap = span(real(x, start) - real(x, last), real(y, start) - real(y, last));
      contacts.note('unsnapped_ends', 'own', p, p, real(lon, start), real(lat, start), gap);
      if (int(shortPartner, from) === -1) shortPartner[from] = to;
      if (int(shortPartner, to) === -1) shortPartner[to] = from;
    }
  }

  // The ways between points: each path from either of its ends.
  const linkStart = new Int32Array(points + 1);
  for (let p = 0; p < paths; p += 1) {
    linkStart[int(startPoint, p) + 1] = int(linkStart, int(startPoint, p) + 1) + 1;
    linkStart[int(endPoint, p) + 1] = int(linkStart, int(endPoint, p) + 1) + 1;
  }
  for (let n = 0; n < points; n += 1) linkStart[n + 1] = int(linkStart, n + 1) + int(linkStart, n);
  const linkTo = new Int32Array(2 * paths);
  const linkM = new Float64Array(2 * paths);
  const linkNext = linkStart.slice(0, points);
  for (let p = 0; p < paths; p += 1) {
    const [from, to] = [int(startPoint, p), int(endPoint, p)];
    const length = real(along, int(first, p + 1) - 1);
    for (const [here, there] of [
      [from, to],
      [to, from],
    ] as const) {
      const slot = int(linkNext, here);
      linkTo[slot] = there;
      linkM[slot] = length;
      linkNext[here] = slot + 1;
    }
  }

  // The segments that end on each point: a path's first, at its start, and its last, at its end.
  const endStart = linkStart.slice();
  const endSegment = new Int32Array(2 * paths);
  const endNext = endStart.slice(0, points);
  for (let p = 0; p < paths; p += 1) {
    for (const [point, segment] of [
      [int(startPoint, p), int(first, p)],
      [int(endPoint, p), int(first, p + 1) - 2],
    ] as const) {
      endSegment[int(endNext, point)] = segment;
      endNext[point] = int(endNext, point) + 1;
    }
  }

  return {
    endStart,
    endSegment,
    along,
    linkStart,
    linkTo,
    linkM,
    keys: [],
    map,
    levels,
    levelOf,
    rules,
    paths,
    first,
    pathLevel,
    levelPaths,
    lon,
    lat,
    x,
    y,
    gx,
    gy,
    pathOf,
    pointOf,
    pointBase,
    points,
    pointAt,
    ends,
    bends,
    vertexAt,
    bendAt,
    endingPath,
    connectorAt: new Uint8Array(points),
    shortPartner,
    startPoint,
    endPoint,
    clearStart,
    clearEnd,
    grids: Array.from({ length: levels }, () => null),
    seen: new Int32Array(total).fill(-1),
    search: 0,
    site,
  };
}

/** Float slack for the rows a segment is put in: far more than the arithmetic loses. */
const GRID_SLACK_M = 1e-6;

/**
 * The grid of one level's segments; null for a level with no path. `spots` are the places and
 * the connector points of the level, as x then y: what is looked for from further away than a
 * path's own points are. `cells` is the most cells the grid may have.
 *
 * Only the cells a search can look at are filled: the three by three around each point a path
 * passes through, and those within `placeFaultM` of a spot. So a path 10 km long is listed
 * where something is near it and nowhere else, and the cells can stay as small as the searches
 * are short, whatever the length of the paths. Walking a segment's cells counts as work.
 */
function buildGrid(
  net: Network,
  level: number,
  spots: readonly number[],
  cells: number,
  work: Work,
): Grid | null {
  const paths = net.levelPaths[level] ?? [];
  if (paths.length === 0) return null;
  const { x, y, first, vertexAt } = net;
  let [west, east, south, north] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const p of paths) {
    for (let vertex = int(first, p); vertex < int(first, p + 1); vertex += 1) {
      const [vx, vy] = [real(x, vertex), real(y, vertex)];
      if (vx < west) west = vx;
      if (vx > east) east = vx;
      if (vy < south) south = vy;
      if (vy > north) north = vy;
    }
  }
  const rules = net.rules[level] ?? WAYFINDING_V2_CHECKS.outdoor;
  // No smaller than the furthest a search around a path's point looks, so that three by three
  // cells hold all it can find; larger where the level is wide.
  let cell = Math.max(
    rules.snapM,
    rules.deadEndNearM,
    Math.sqrt(((east - west) * (north - south)) / cells),
  );
  for (;;) {
    const nx = Math.floor((east - west) / cell) + 1;
    const ny = Math.floor((north - south) / cell) + 1;
    const shape = { cell, ox: west, oy: south, nx, ny };
    const active = new Uint8Array(nx * ny);
    const mark = (px: number, py: number, rings: number) => {
      const [cx, cy] = [Math.floor((px - west) / cell), Math.floor((py - south) / cell)];
      for (let r = Math.max(0, cy - rings); r <= Math.min(ny - 1, cy + rings); r += 1) {
        active.fill(1, r * nx + Math.max(0, cx - rings), r * nx + Math.min(nx - 1, cx + rings) + 1);
      }
    };
    for (let point = int(net.pointBase, level); point < int(net.pointBase, level + 1); point += 1) {
      mark(real(x, int(vertexAt, point)), real(y, int(vertexAt, point)), 1);
    }
    // A place is looked for as far as its level lets it lie, and its stand-in a little further.
    const rings = Math.floor((rules.placeFaultM + WAYFINDING_V2_CHECKS.standInM) / cell) + 1;
    for (let n = 0; n + 1 < spots.length; n += 2) mark(at(spots, n), at(spots, n + 1), rings);

    // Each segment is walked once: the cells it passes through are kept, then sorted by cell.
    const start = new Int32Array(nx * ny + 1);
    const crossed = new Int32Array(4 * nx + ny + 8);
    let cellOf = new Int32Array(65_536);
    let segmentOf = new Int32Array(65_536);
    let entries = 0;
    for (const p of paths) {
      if (work.left <= 0 || entries > MAX_GRID_ENTRIES) break;
      for (let vertex = int(first, p); vertex < int(first, p + 1) - 1; vertex += 1) {
        const hits = cover(shape, active, crossed, vertex, x, y);
        work.left -= walked.cells;
        if (entries + hits > cellOf.length) {
          const room = 2 * (entries + hits);
          const [cellsNow, segmentsNow] = [cellOf, segmentOf];
          cellOf = new Int32Array(room);
          segmentOf = new Int32Array(room);
          cellOf.set(cellsNow);
          segmentOf.set(segmentsNow);
        }
        for (let n = 0; n < hits; n += 1) {
          const c = int(crossed, n);
          cellOf[entries + n] = c;
          segmentOf[entries + n] = vertex;
          start[c + 1] = int(start, c + 1) + 1;
        }
        entries += hits;
      }
    }
    // The work ran out: the map is refused as too crowded, and nothing is looked up.
    if (work.left <= 0) {
      return { ...shape, start: new Int32Array(nx * ny + 1), items: new Int32Array(0) };
    }
    if (entries > MAX_GRID_ENTRIES && nx * ny > 1) {
      cell *= 2;
      continue;
    }
    for (let c = 0; c < nx * ny; c += 1) start[c + 1] = int(start, c + 1) + int(start, c);
    const items = new Int32Array(entries);
    const next = start.slice(0, nx * ny);
    for (let n = 0; n < entries; n += 1) {
      const c = int(cellOf, n);
      items[int(next, c)] = int(segmentOf, n);
      next[c] = int(next, c) + 1;
    }
    return { ...shape, start, items };
  }
}

/** How many cells the last call of `cover` walked through, marked or not. */
const walked = { cells: 0 };

/**
 * Writes into `crossed` every cell marked in `active` that segment `segment` passes through,
 * and returns how many there are.
 */
function cover(
  grid: Pick<Grid, 'cell' | 'ox' | 'oy' | 'nx' | 'ny'>,
  active: Uint8Array,
  crossed: Int32Array,
  segment: number,
  x: Float64Array,
  y: Float64Array,
): number {
  const { cell, ox, oy, nx, ny } = grid;
  const [ax, ay, bx, by] = [
    real(x, segment),
    real(y, segment),
    real(x, segment + 1),
    real(y, segment + 1),
  ];
  const forward = ax <= bx;
  const x0 = forward ? ax : bx;
  const y0 = forward ? ay : by;
  const x1 = forward ? bx : ax;
  const y1 = forward ? by : ay;
  const c0 = Math.min(nx - 1, Math.max(0, Math.floor((x0 - ox) / cell)));
  const c1 = Math.min(nx - 1, Math.max(0, Math.floor((x1 - ox) / cell)));
  const slope = x1 === x0 ? 0 : (y1 - y0) / (x1 - x0);
  let hits = 0;
  let cells = 0;
  for (let c = c0; c <= c1; c += 1) {
    // The part of the segment in this column, and the rows it passes through there.
    const from = c0 === c1 ? y0 : y0 + (Math.max(x0, ox + c * cell) - x0) * slope;
    const to = c0 === c1 ? y1 : y0 + (Math.min(x1, ox + (c + 1) * cell) - x0) * slope;
    const south = (from < to ? from : to) - GRID_SLACK_M;
    const north = (from < to ? to : from) + GRID_SLACK_M;
    const r0 = Math.min(ny - 1, Math.max(0, Math.floor((south - oy) / cell)));
    const r1 = Math.min(ny - 1, Math.max(0, Math.floor((north - oy) / cell)));
    cells += r1 - r0 + 1;
    for (let r = r0; r <= r1; r += 1) {
      const index = r * nx + c;
      if (active[index] === 1 && hits < crossed.length) {
        crossed[hits] = index;
        hits += 1;
      }
    }
  }
  walked.cells = cells;
  return hits;
}

/**
 * What a tie between two paths is broken on, as the graph has it (`WayfindingEdgeV2.key`): the
 * reference's key for a path that has one (these come first), else the level's reference and
 * the path's first, second and last coordinates.
 */
function pathKey(net: Network, path: number): string {
  const known = net.keys[path];
  if (known !== undefined) return known;
  const feature = net.map.paths.features[path];
  let key = '';
  if (feature !== undefined) {
    const { ref, level } = feature.properties;
    const points = feature.geometry.coordinates;
    const shape = [0, 1, points.length - 1]
      .map((n) => coordinateKey(points[n] ?? [0, 0]))
      .join(';');
    key = ref === null ? `1|${wayfindingRefKey(level)}|${shape}` : `0|${wayfindingRefKey(ref)}`;
  }
  net.keys[path] = key;
  return key;
}

/** Distances within this are equal, as the route finder has it: the tie goes to the path's key. */
const SAME_DISTANCE_M = 1e-6;

/** The answer of `nearestSegment`: one object, reused. `segment` is -1 when there is none. */
const nearest = { segment: -1, gap: Infinity, along: 0 };

/** A segment that may be the answer, while the nearest of all is still looked for. */
interface NearSegment {
  readonly segment: number;
  readonly gap: number;
  readonly along: number;
}

/**
 * The segment of a level nearest to a point, no further than `reach`, among the paths `usable`
 * marks (all when null). Looks ring by ring outwards from the point's cell and stops once
 * nothing nearer can lie further out. The route finder's choice (its `nearestPath`): of the
 * paths no more than `SAME_DISTANCE_M` further than the nearest of all, the first by its key;
 * and on it the first segment no more than that further than the path's own nearest.
 */
function nearestSegment(
  net: Network,
  grid: Grid,
  px: number,
  py: number,
  reach: number,
  usable: Uint8Array | null,
  work: Work,
): typeof nearest {
  nearest.segment = -1;
  nearest.gap = Infinity;
  nearest.along = 0;
  // Every segment within two ties of the least gap so far: the second for a path's own.
  let least = Infinity;
  let near: NearSegment[] = [];
  const { cell, ox, oy, nx, ny, start, items } = grid;
  const { x, y, pathOf, seen } = net;
  net.search += 1;
  const search = net.search;
  const [cx, cy] = [Math.floor((px - ox) / cell), Math.floor((py - oy) / cell)];
  // A cell `ring` cells away holds nothing nearer than `ring - 1` cells' widths.
  for (let ring = 0; (ring - 1) * cell <= Math.min(reach, least) + 2 * SAME_DISTANCE_M; ring += 1) {
    if (work.left <= 0) break;
    const [r0, r1] = [Math.max(0, cy - ring), Math.min(ny - 1, cy + ring)];
    for (let r = r0; r <= r1; r += 1) {
      const edge = r === cy - ring || r === cy + ring;
      const step = edge || ring === 0 ? 1 : 2 * ring;
      for (let c = cx - ring; c <= cx + ring; c += step) {
        if (c < 0 || c >= nx) continue;
        const cellIndex = r * nx + c;
        for (let n = int(start, cellIndex); n < int(start, cellIndex + 1); n += 1) {
          work.left -= 1;
          const segment = int(items, n);
          if (int(seen, segment) === search) continue;
          seen[segment] = search;
          if (usable !== null && bit(usable, int(pathOf, segment)) === 0) continue;
          const [ax, ay] = [real(x, segment), real(y, segment)];
          const [dx, dy] = [real(x, segment + 1) - ax, real(y, segment + 1) - ay];
          const squared = dx * dx + dy * dy;
          const raw = squared === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / squared;
          const along = raw <= 0 ? 0 : raw >= 1 ? 1 : raw;
          const gap = span(px - (ax + along * dx), py - (ay + along * dy));
          if (gap > Math.min(reach, least) + 2 * SAME_DISTANCE_M) continue;
          if (gap < least) {
            least = gap;
            near = near.filter((other) => other.gap <= least + 2 * SAME_DISTANCE_M);
          }
          near.push({ segment, gap, along });
        }
      }
    }
  }
  if (least > reach) return nearest;
  const gaps = new Map<number, number>();
  for (const { segment, gap } of near) {
    const path = int(pathOf, segment);
    gaps.set(path, Math.min(gap, gaps.get(path) ?? Infinity));
  }
  let chosen = -1;
  for (const [path, gap] of gaps) {
    if (gap > least + SAME_DISTANCE_M) continue;
    if (chosen === -1 || pathKey(net, path) < pathKey(net, chosen)) chosen = path;
  }
  const limit = (gaps.get(chosen) ?? Infinity) + SAME_DISTANCE_M;
  for (const { segment, gap, along } of near) {
    if (int(pathOf, segment) !== chosen || gap > limit) continue;
    if (nearest.segment !== -1 && segment > nearest.segment) continue;
    nearest.segment = segment;
    nearest.gap = gap;
    nearest.along = along;
  }
  return nearest;
}

/** The point `along` segment `segment`, in degrees as the map stores them. */
function pointOn(net: Network, segment: number, along: number): WayfindingLonLat {
  const [lon, lat] = [real(net.lon, segment), real(net.lat, segment)];
  return {
    lon: roundCoordinate(lon + along * (real(net.lon, segment + 1) - lon)),
    lat: roundCoordinate(lat + along * (real(net.lat, segment + 1) - lat)),
  };
}

// ---------------------------------------------------------------------------------------------
// The paths of a level: exactly

/** The answer of `sharedStretch`: one object, reused. */
const stretch = { lengthM: 0, segment: 0, along: 0 };

/**
 * The stretch over which two segments run within `sameStretchM` of each other: its length (0
 * when they do not, or for no longer than that distance), and its middle as a point of the
 * longer segment. Measured along the longer, so that a short segment is not the yardstick of a
 * long one. The shorter is a straight line, so its distance to the longer's line is linear
 * along it: checking the two ends of the stretch checks all of it.
 */
function sharedStretch(net: Network, one: number, other: number): typeof stretch {
  const { sameStretchM } = WAYFINDING_V2_CHECKS;
  const { x, y } = net;
  stretch.lengthM = 0;
  const lengthOf = (segment: number) =>
    span(real(x, segment + 1) - real(x, segment), real(y, segment + 1) - real(y, segment));
  const [oneLength, otherLength] = [lengthOf(one), lengthOf(other)];
  const [long, short] = oneLength >= otherLength ? [one, other] : [other, one];
  const length = Math.max(oneLength, otherLength);
  if (length <= sameStretchM) return stretch;
  const [ux, uy] = [
    (real(x, long + 1) - real(x, long)) / length,
    (real(y, long + 1) - real(y, long)) / length,
  ];
  const [ax, ay] = [real(x, short) - real(x, long), real(y, short) - real(y, long)];
  const [dx, dy] = [real(x, short + 1) - real(x, short), real(y, short + 1) - real(y, short)];
  const sideA = ax * uy - ay * ux;
  const sideB = sideA + dx * uy - dy * ux;
  if (Math.min(Math.abs(sideA), Math.abs(sideB)) > sameStretchM) return stretch;
  const alongA = ax * ux + ay * uy;
  const alongB = alongA + dx * ux + dy * uy;
  const aFirst = alongA <= alongB;
  const [lowAlong, highAlong] = aFirst ? [alongA, alongB] : [alongB, alongA];
  const [lowSide, highSide] = aFirst ? [sideA, sideB] : [sideB, sideA];
  const from = Math.max(0, lowAlong);
  const to = Math.min(length, highAlong);
  if (to - from <= sameStretchM) return stretch;
  const run = highAlong - lowAlong;
  const slope = run === 0 ? 0 : (highSide - lowSide) / run;
  const sideFrom = lowSide + (from - lowAlong) * slope;
  const sideTo = lowSide + (to - lowAlong) * slope;
  if (Math.abs(sideFrom) > sameStretchM || Math.abs(sideTo) > sameStretchM) return stretch;
  stretch.lengthM = to - from;
  stretch.segment = long;
  stretch.along = (from + to) / 2 / length;
  return stretch;
}

/**
 * Every contact of the level's segments that is not a shared coordinate (those are judged as
 * the network is read): paths that cross, an end or a bend on the middle of a path, paths along
 * one line. Exact, and O(n log n) whatever is drawn.
 */
function checkContacts(net: Network, level: number, contacts: Contacts): void {
  const { first, pathOf, gx, gy } = net;
  const paths = net.levelPaths[level] ?? [];
  let count = 0;
  for (const p of paths) count += int(first, p + 1) - int(first, p) - 1;
  const segments = new Int32Array(count);
  let n = 0;
  for (const p of paths) {
    for (let vertex = int(first, p); vertex < int(first, p + 1) - 1; vertex += 1) {
      segments[n] = vertex;
      n += 1;
    }
  }
  for (const contact of findSegmentContacts(gx, gy, segments, contacts.room())) {
    const [one, other] = [int(pathOf, contact.first), int(pathOf, contact.second)];
    const lon = roundCoordinate((contact.x + net.site.west) / UNITS);
    const lat = roundCoordinate((contact.y + net.site.south) / UNITS);
    if (contact.kind === 'overlap') {
      const { lengthM } = sharedStretch(net, contact.first, contact.second);
      if (one === other) contacts.note('path_doubles_back', 'on', one, one, lon, lat, lengthM);
      else
        contacts.note(
          'overlapping_paths',
          'on',
          Math.max(one, other),
          Math.min(one, other),
          lon,
          lat,
          lengthM,
        );
    } else if (contact.kind === 'cross') {
      if (one === other) contacts.note('path_crosses_itself', 'cross', one, one, lon, lat, 0);
      else
        contacts.note(
          'paths_cross',
          'cross',
          Math.min(one, other),
          Math.max(one, other),
          lon,
          lat,
          0,
        );
    } else {
      // A vertex of one path on the middle of a segment of the other, or of its own.
      const ofFirst = contact.vertex === contact.first || contact.vertex === contact.first + 1;
      const [touching, touched] = ofFirst ? [one, other] : [other, one];
      const isEnd =
        contact.vertex === int(first, touching) || contact.vertex === int(first, touching + 1) - 1;
      if (touching === touched) {
        if (isEnd) contacts.note('unsplit_junction', 'own-on', touching, touching, lon, lat, 0);
        else contacts.note('path_crosses_itself', 'touch', touching, touching, lon, lat, 0);
      } else if (isEnd) {
        contacts.note('unsplit_junction', 'on', touched, touching, lon, lat, 0);
      } else {
        contacts.note('paths_cross', 'touch', touching, touched, lon, lat, 0);
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The paths of a level: by distance

/** A bend of one path within the snap distance of the middle of another: a warning. */
interface NearlyTouching {
  readonly path: number;
  readonly other: number;
  readonly at: WayfindingLonLat;
  readonly gap: number;
}

/** A dead end a few metres short of a path it does not join: a warning. */
interface DeadEnd {
  readonly path: number;
  readonly other: number;
  readonly at: WayfindingLonLat;
  readonly gap: number;
}

/**
 * Where paths run beside each other: for each path and each other path, in that order, the
 * stretches of the first (as metres along it, from and to) that lie within `besideM` of the
 * second.
 */
interface Beside {
  readonly stretches: Map<number, number[]>;
  /** The pairs of segments already measured, in order. */
  readonly measured: Set<number>;
}

/** The answer of `stretchWithin`: one object, reused. */
const within = { from: 0, to: 0 };

/**
 * The stretch of segment `one` that lies within `limit` of segment `other`, as fractions of
 * `one`; false when none of it does. The distance from a point of a straight line to a segment
 * is convex along the line, so the stretch is one piece: its nearest point is searched for,
 * then its two edges.
 */
function stretchWithin(net: Network, one: number, other: number, limit: number): boolean {
  const { x, y } = net;
  const [ax, ay] = [real(x, one), real(y, one)];
  const [bx, by] = [real(x, one + 1) - ax, real(y, one + 1) - ay];
  const [cx, cy] = [real(x, other), real(y, other)];
  const [dx, dy] = [real(x, other + 1) - cx, real(y, other + 1) - cy];
  const squared = dx * dx + dy * dy;
  const gap = (u: number): number => {
    const [px, py] = [ax + u * bx - cx, ay + u * by - cy];
    const raw = squared === 0 ? 0 : (px * dx + py * dy) / squared;
    const along = raw <= 0 ? 0 : raw >= 1 ? 1 : raw;
    return span(px - along * dx, py - along * dy);
  };
  let [low, high] = [0, 1];
  for (let n = 0; n < 48; n += 1) {
    const [first, second] = [low + (high - low) / 3, high - (high - low) / 3];
    if (gap(first) <= gap(second)) high = second;
    else low = first;
  }
  const nearestAt = (low + high) / 2;
  if (gap(nearestAt) > limit) return false;
  const edge = (outside: number): number => {
    if (gap(outside) <= limit) return outside;
    let [out, inside] = [outside, nearestAt];
    for (let n = 0; n < 48; n += 1) {
      const middle = (out + inside) / 2;
      if (gap(middle) > limit) out = middle;
      else inside = middle;
    }
    return inside;
  };
  within.from = edge(0);
  within.to = edge(1);
  return true;
}

/** Measures how segment `one` runs beside segment `other` of another path, and keeps it. */
function measureBeside(net: Network, found: Beside, one: number, other: number, work: Work): void {
  const [path, beside] = [int(net.pathOf, one), int(net.pathOf, other)];
  if (path === beside) return;
  const pair = one * net.pathOf.length + other;
  if (found.measured.has(pair)) return;
  found.measured.add(pair);
  work.left -= 100;
  if (!stretchWithin(net, one, other, WAYFINDING_V2_CHECKS.besideM)) return;
  const start = real(net.along, one);
  const length = real(net.along, one + 1) - start;
  if ((within.to - within.from) * length <= 0) return;
  const key = path * (net.paths + 1) + beside;
  const stretches = found.stretches.get(key);
  const [from, to] = [start + within.from * length, start + within.to * length];
  if (stretches === undefined) found.stretches.set(key, [from, to]);
  else stretches.push(from, to);
}

/**
 * Paths that leave one junction side by side: around each point, each path end against the
 * ones next to it by direction. A junction of thousands of paths is sorted once, and each path
 * compared with its nearest few; whatever its paths do further on is met by the search around
 * their bends (`checkNearby`).
 */
function checkForks(net: Network, found: Beside, work: Work): void {
  const { x, y, pointOf, endStart, endSegment } = net;
  // Two paths that part at a wider angle than this are within `besideM` for a metre at most.
  const widest = Math.PI / 6;
  for (let point = 0; point < net.points; point += 1) {
    const count = int(endStart, point + 1) - int(endStart, point);
    if (count < 2) continue;
    if (work.left <= 0) return;
    const ends: { segment: number; angle: number }[] = [];
    for (let n = int(endStart, point); n < int(endStart, point + 1); n += 1) {
      const segment = int(endSegment, n);
      const [here, there] =
        int(pointOf, segment) === point ? [segment, segment + 1] : [segment + 1, segment];
      ends.push({
        segment,
        angle: Math.atan2(real(y, there) - real(y, here), real(x, there) - real(x, here)),
      });
    }
    ends.sort((a, b) => a.angle - b.angle || a.segment - b.segment);
    // Nearest neighbours first, and no more pairs than one for each path end and a few more: a
    // junction whose paths part widely enough has at most two within this angle of each.
    let pairs = count + 64;
    for (let offset = 1; offset < count && pairs > 0; offset += 1) {
      let any = false;
      for (let n = 0; n < count && pairs > 0; n += 1) {
        const [one, other] = [ends[n], ends[(n + offset) % count]];
        if (one === undefined || other === undefined) continue;
        const turn = Math.abs(other.angle - one.angle);
        if (Math.min(turn, 2 * Math.PI - turn) > widest) continue;
        any = true;
        pairs -= 1;
        measureBeside(net, found, one.segment, other.segment, work);
        measureBeside(net, found, other.segment, one.segment, work);
      }
      if (!any) break;
    }
  }
}

/** DUPLICATE PATH, beside: the pairs of paths with a stretch side by side longer than allowed. */
function tellBeside(net: Network, found: Beside, contacts: Contacts): void {
  const { besideLengthM } = WAYFINDING_V2_CHECKS;
  for (const [key, stretches] of found.stretches) {
    if (contacts.room() <= 0) return;
    const pieces: [number, number][] = [];
    for (let n = 0; n + 1 < stretches.length; n += 2) {
      pieces.push([stretches[n] ?? 0, stretches[n + 1] ?? 0]);
    }
    pieces.sort((a, b) => a[0] - b[0]);
    // Pieces that touch are one stretch: the path passes from one segment of the other to the next.
    let [from, to] = pieces[0] ?? [0, 0];
    let [longest, middle] = [0, 0];
    for (const [start, end] of [...pieces.slice(1), [Infinity, Infinity] as const]) {
      if (start <= to + 1e-6) {
        to = Math.max(to, end);
        continue;
      }
      if (to - from > longest) [longest, middle] = [to - from, (from + to) / 2];
      [from, to] = [start, end];
    }
    if (longest <= besideLengthM) continue;
    const [path, other] = [Math.floor(key / (net.paths + 1)), key % (net.paths + 1)];
    // The point of the path at the middle of the stretch.
    let segment = int(net.first, path);
    while (segment < int(net.first, path + 1) - 2 && real(net.along, segment + 1) < middle) {
      segment += 1;
    }
    const length = real(net.along, segment + 1) - real(net.along, segment);
    const at = pointOn(
      net,
      segment,
      length === 0 ? 0 : (middle - real(net.along, segment)) / length,
    );
    contacts.note(
      'duplicate_path',
      'beside',
      Math.max(path, other),
      Math.min(path, other),
      at.lon,
      at.lat,
      longest,
    );
  }
}

interface Nearby {
  readonly beside: Beside;
  readonly nearly: Map<number, NearlyTouching>;
  readonly deadEnds: DeadEnd[];
  /** The pairs of paths a dead end was told for: two dead ends that face each other tell once. */
  readonly deadPairs: Set<number>;
}

/**
 * True when the paths lead from point `from` to an end of `path` within `limitM`: the two are
 * joined already, a short way round. Looks no further than the limit, and at no more than a
 * few dozen points.
 */
function joinedNearby(
  net: Network,
  from: number,
  path: number,
  limitM: number,
  work: Work,
): boolean {
  const [one, other] = [int(net.startPoint, path), int(net.endPoint, path)];
  const reached = new Map<number, number>([[from, 0]]);
  const settled = new Set<number>();
  while (settled.size < 48) {
    let [next, nearestM] = [-1, Infinity];
    for (const [point, metres] of reached) {
      if (!settled.has(point) && metres < nearestM) [next, nearestM] = [point, metres];
    }
    work.left -= reached.size;
    if (next === -1) return false;
    if (next === one || next === other) return true;
    settled.add(next);
    for (let n = int(net.linkStart, next); n < int(net.linkStart, next + 1); n += 1) {
      const metres = nearestM + real(net.linkM, n);
      const to = int(net.linkTo, n);
      if (metres <= limitM && metres < (reached.get(to) ?? Infinity)) reached.set(to, metres);
    }
  }
  return false;
}

/**
 * What lies near each point of the level without being on it. Around every coordinate that a
 * path passes through, the segments within the level's distances are looked at, the point's
 * own aside:
 *
 * - around a path end: another path's end (`unsnapped_ends`), or the middle of a path
 *   (`unsplit_junction`), within the snap distance. A path that ends on the same point is
 *   joined there, so its run from that end until it leaves the snap distance is left out;
 * - around a dead end, a little further: a path it does not join (a warning);
 * - around a bend: a bend of another path within the snap distance (`shared_interior_vertex`),
 *   unless both paths are leaving a junction they share; the middle of another path within it
 *   (a warning, with the same exception);
 * - around any of them: a segment within `sameStretchM` that runs alongside one of the point's
 *   own (`overlapping_paths`, or `path_doubles_back` when the path is the same). Any two
 *   segments that run that close for a stretch have a vertex of one that close to the other,
 *   so every such pair is met here.
 */
function checkNearby(
  net: Network,
  level: number,
  grid: Grid,
  contacts: Contacts,
  found: Nearby,
  work: Work,
): void {
  const { sameStretchM, besideM, maxListedPerCheck } = WAYFINDING_V2_CHECKS;
  const rules = net.rules[level] ?? WAYFINDING_V2_CHECKS.outdoor;
  const { snapM, junctionClearanceM, deadEndNearM } = rules;
  const { x, y, first, pathOf, pointOf, startPoint, endPoint, vertexAt, seen } = net;
  const { cell, ox, oy, nx, ny, start, items } = grid;
  const pairKey = (one: number, other: number) =>
    Math.min(one, other) * (net.paths + 1) + Math.max(one, other);
  const endsAt = (path: number, point: number) =>
    int(startPoint, path) === point || int(endPoint, path) === point;
  const sharesNode = (one: number, other: number) =>
    endsAt(other, int(startPoint, one)) || endsAt(other, int(endPoint, one));
  /** True when `one` and `other` share a junction within the clearance of every point given. */
  const leavingJunction = (one: number, other: number, ...points: number[]): boolean =>
    [int(startPoint, one), int(endPoint, one)].some((junction) => {
      if (!endsAt(other, junction)) return false;
      const j = int(vertexAt, junction);
      return points.every((point) => {
        const v = int(vertexAt, point);
        return span(real(x, v) - real(x, j), real(y, v) - real(y, j)) <= junctionClearanceM;
      });
    });

  for (let point = int(net.pointBase, level); point < int(net.pointBase, level + 1); point += 1) {
    if (contacts.room() <= 0 || work.left <= 0) return;
    const own = int(vertexAt, point);
    const [px, py] = [real(x, own), real(y, own)];
    const isEnd = int(net.ends, point) > 0;
    const isDeadEnd =
      isEnd &&
      int(net.ends, point) === 1 &&
      int(net.bends, point) === 0 &&
      bit(net.connectorAt, point) === 0;
    const reach = isDeadEnd ? Math.max(snapM, deadEndNearM) : snapM;
    // The path the point is told by: one that ends here, or the one that bends here.
    const mine = isEnd ? int(net.endingPath, point) : int(pathOf, int(net.bendAt, point));
    // The paths a dead end stops short of, nearest first when they are told.
    const shortOf: { path: number; gap: number }[] = [];
    net.search += 1;
    const search = net.search;
    const [cx, cy] = [
      Math.min(nx - 1, Math.max(0, Math.floor((px - ox) / cell))),
      Math.min(ny - 1, Math.max(0, Math.floor((py - oy) / cell))),
    ];
    for (let r = Math.max(0, cy - 1); r <= Math.min(ny - 1, cy + 1); r += 1) {
      for (let c = Math.max(0, cx - 1); c <= Math.min(nx - 1, cx + 1); c += 1) {
        const cellIndex = r * nx + c;
        for (let n = int(start, cellIndex); n < int(start, cellIndex + 1); n += 1) {
          work.left -= 1;
          const segment = int(items, n);
          if (int(seen, segment) === search) continue;
          seen[segment] = search;
          if (int(pointOf, segment) === point || int(pointOf, segment + 1) === point) continue;
          const [ax, ay] = [real(x, segment), real(y, segment)];
          const [dx, dy] = [real(x, segment + 1) - ax, real(y, segment + 1) - ay];
          const squared = dx * dx + dy * dy;
          const raw = squared === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / squared;
          const along = raw <= 0 ? 0 : raw >= 1 ? 1 : raw;
          const gap = span(px - (ax + along * dx), py - (ay + along * dy));
          if (gap > reach) continue;

          const path = int(pathOf, segment);
          const [pathStart, pathLast] = [int(first, path), int(first, path + 1) - 1];
          // Beside one of the segments that meet at this point? Measured both ways.
          if (gap <= besideM) {
            if (isEnd) {
              const last = Math.min(int(net.endStart, point + 1), int(net.endStart, point) + 32);
              for (let n = int(net.endStart, point); n < last; n += 1) {
                measureBeside(net, found.beside, int(net.endSegment, n), segment, work);
                measureBeside(net, found.beside, segment, int(net.endSegment, n), work);
              }
            } else {
              for (const own of [int(net.bendAt, point) - 1, int(net.bendAt, point)]) {
                measureBeside(net, found.beside, own, segment, work);
                measureBeside(net, found.beside, segment, own, work);
              }
            }
          }
          // The vertex of the segment that is nearest, when one of its two is.
          const vertex = along === 0 ? segment : along === 1 ? segment + 1 : -1;
          const here = pointOn(net, segment, along);

          // Alongside one of the point's own segments?
          if (gap <= sameStretchM) {
            const mineStart = int(first, mine);
            const mineLast = int(first, mine + 1) - 1;
            const beside: number[] = [];
            if (isEnd) {
              beside.push(int(pointOf, mineStart) === point ? mineStart : mineLast - 1);
            } else {
              beside.push(int(net.bendAt, point) - 1, int(net.bendAt, point));
            }
            let alongside = 0;
            let middle = here;
            for (const candidate of beside) {
              if (candidate === segment) continue;
              const shared = sharedStretch(net, segment, candidate);
              if (shared.lengthM > alongside) {
                alongside = shared.lengthM;
                middle = pointOn(net, shared.segment, shared.along);
              }
            }
            if (alongside > 0) {
              if (path === mine) {
                contacts.note(
                  'path_doubles_back',
                  'near',
                  mine,
                  mine,
                  middle.lon,
                  middle.lat,
                  alongside,
                );
              } else {
                contacts.note(
                  'overlapping_paths',
                  'near',
                  Math.max(mine, path),
                  Math.min(mine, path),
                  middle.lon,
                  middle.lat,
                  alongside,
                );
              }
              continue;
            }
          }

          if (isEnd) {
            if (endsAt(path, point)) {
              // A path that ends here: its run next to this end is joined here, not near here.
              if (int(startPoint, path) === point && segment < int(net.clearStart, path)) continue;
              if (int(endPoint, path) === point && segment >= int(net.clearEnd, path)) continue;
              // Its other end near this one is told as the two ends of one path.
              if (gap > snapM || vertex === pathStart || vertex === pathLast) continue;
              contacts.note(
                'unsplit_junction',
                gap < 0.005 ? 'own-on' : 'own-near',
                path,
                path,
                here.lon,
                here.lat,
                gap,
              );
            } else if (gap <= snapM) {
              if (vertex === pathStart || vertex === pathLast) {
                const theirs = int(pointOf, vertex);
                // The two ends of one short path are told once, not once for each neighbour.
                if (
                  int(net.shortPartner, point) === theirs ||
                  int(net.shortPartner, theirs) === point
                ) {
                  continue;
                }
                contacts.note(
                  'unsnapped_ends',
                  'apart',
                  mine,
                  path,
                  real(net.lon, own),
                  real(net.lat, own),
                  gap,
                );
              } else {
                contacts.note(
                  'unsplit_junction',
                  gap < 0.005 ? 'on' : 'near',
                  path,
                  mine,
                  here.lon,
                  here.lat,
                  gap,
                );
              }
            } else if (isDeadEnd && path !== mine && !sharesNode(mine, path)) {
              shortOf.push({ path, gap });
            }
            continue;
          }

          // Around a bend. Its own path away from the bend is the exact search's.
          if (path === mine) continue;
          // An end of the other path near this bend is told from that end.
          if (vertex === pathStart || vertex === pathLast) continue;
          if (vertex !== -1) {
            if (leavingJunction(mine, path, point, int(pointOf, vertex))) continue;
            contacts.note(
              'shared_interior_vertex',
              'near',
              Math.min(mine, path),
              Math.max(mine, path),
              real(net.lon, own),
              real(net.lat, own),
              gap,
            );
          } else if (!leavingJunction(mine, path, point)) {
            const key = pairKey(mine, path);
            const had = found.nearly.get(key);
            if (had === undefined ? found.nearly.size <= maxListedPerCheck : gap < had.gap) {
              found.nearly.set(key, {
                path: mine,
                other: path,
                at: { lon: real(net.lon, own), lat: real(net.lat, own) },
                gap,
              });
            }
          }
        }
      }
    }
    if (shortOf.length > 0 && found.deadEnds.length <= maxListedPerCheck) {
      // The nearest path that the paths do not already join to this one a short way round:
      // doors along one corridor stop short of each other, and are joined by the corridor.
      const joinedEnd =
        int(startPoint, mine) === point ? int(endPoint, mine) : int(startPoint, mine);
      const limitM = WAYFINDING_V2_CHECKS.wayRoundFactor * deadEndNearM;
      shortOf.sort((a, b) => a.gap - b.gap || a.path - b.path);
      const told = new Set<number>();
      for (const { path, gap } of shortOf.slice(0, 8)) {
        if (told.has(path)) continue;
        told.add(path);
        if (joinedNearby(net, joinedEnd, path, limitM, work)) continue;
        const pair = pairKey(mine, path);
        if (!found.deadPairs.has(pair)) {
          found.deadPairs.add(pair);
          found.deadEnds.push({
            path: mine,
            other: path,
            at: { lon: real(net.lon, own), lat: real(net.lat, own) },
            gap,
          });
        }
        break;
      }
    }
  }
}

/**
 * A path whose next segment turns back along the one before it: within `sameStretchM` of it
 * for a stretch. (A path that turns back exactly along its own line is found by the exact
 * search; this is the one a hand drew a hair to the side.)
 */
function checkTurningBack(net: Network, contacts: Contacts): void {
  const { first } = net;
  for (let p = 0; p < net.paths; p += 1) {
    for (let bend = int(first, p) + 1; bend < int(first, p + 1) - 1; bend += 1) {
      const shared = sharedStretch(net, bend - 1, bend);
      if (shared.lengthM === 0) continue;
      const middle = pointOn(net, shared.segment, shared.along);
      contacts.note('path_doubles_back', 'near', p, p, middle.lon, middle.lat, shared.lengthM);
    }
  }
}

/**
 * DUPLICATE PATH: two paths that join the same two junctions and keep within the level's snap
 * distance of each other all the way, every vertex of each. Drawn 5 cm apart or more they are
 * not "over the same stretch", and yet a route takes whichever suits it: a two-way copy beside
 * a one-way path lets everyone through against the arrow. Whatever their `oneway`: two real
 * ways between two junctions part by more than the snap distance somewhere.
 */
function checkDuplicates(net: Network, contacts: Contacts, work: Work): void {
  const { x, y, first, startPoint, endPoint } = net;
  const between = new Map<number, number[]>();
  for (let p = 0; p < net.paths; p += 1) {
    const [a, b] = [int(startPoint, p), int(endPoint, p)];
    if (a === b) continue;
    const key = Math.min(a, b) * (net.points + 1) + Math.max(a, b);
    const group = between.get(key);
    if (group === undefined) between.set(key, [p]);
    else group.push(p);
  }
  /** How far the vertex of `path` furthest from `other` is from it; Infinity past `limit`. */
  const furthest = (path: number, other: number, limit: number): number => {
    let most = 0;
    for (let vertex = int(first, path); vertex < int(first, path + 1); vertex += 1) {
      const [px, py] = [real(x, vertex), real(y, vertex)];
      let least = Infinity;
      for (let segment = int(first, other); segment < int(first, other + 1) - 1; segment += 1) {
        work.left -= 1;
        const [ax, ay] = [real(x, segment), real(y, segment)];
        const [dx, dy] = [real(x, segment + 1) - ax, real(y, segment + 1) - ay];
        const squared = dx * dx + dy * dy;
        const raw = squared === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / squared;
        const along = raw <= 0 ? 0 : raw >= 1 ? 1 : raw;
        least = Math.min(least, span(px - (ax + along * dx), py - (ay + along * dy)));
        if (least === 0) break;
      }
      if (least > limit) return Infinity;
      most = Math.max(most, least);
    }
    return most;
  };
  for (const group of between.values()) {
    if (group.length < 2) continue;
    const snapM = net.rules[int(net.pathLevel, group[0] ?? 0)]?.snapM ?? 0;
    // Each path's box; a copy's box is the same to within the snap distance on every side.
    const boxes = group.map((path) => {
      let [west, east, south, north] = [Infinity, -Infinity, Infinity, -Infinity];
      for (let vertex = int(first, path); vertex < int(first, path + 1); vertex += 1) {
        west = Math.min(west, real(x, vertex));
        east = Math.max(east, real(x, vertex));
        south = Math.min(south, real(y, vertex));
        north = Math.max(north, real(y, vertex));
      }
      return { path, west, east, south, north };
    });
    boxes.sort((a, b) => a.west - b.west || a.path - b.path);
    for (const [n, one] of boxes.entries()) {
      for (let m = n + 1; m < boxes.length; m += 1) {
        const other = boxes[m];
        if (other === undefined || other.west - one.west > snapM) break;
        work.left -= 1;
        if (work.left <= 0 || contacts.room() <= 0) return;
        if (
          Math.abs(other.east - one.east) > snapM ||
          Math.abs(other.south - one.south) > snapM ||
          Math.abs(other.north - one.north) > snapM
        ) {
          continue;
        }
        const apart = Math.max(
          furthest(one.path, other.path, snapM),
          furthest(other.path, one.path, snapM),
        );
        if (apart === Infinity) continue;
        const [subject, earlier] = [Math.max(one.path, other.path), Math.min(one.path, other.path)];
        // Told at the middle vertex of the later path.
        const middle = (int(first, subject) + int(first, subject + 1) - 1) >> 1;
        contacts.note(
          'duplicate_path',
          'near',
          subject,
          earlier,
          real(net.lon, middle),
          real(net.lat, middle),
          apart,
        );
      }
    }
  }
}

/** The fault a pair of paths is told with. */
function tellContact(pass: Pass, net: Network, contact: Contact): void {
  const { code, how, subject, other, value } = contact;
  const one = label(pass, 'paths', subject);
  const two = label(pass, 'paths', other);
  const level = pass.map.levels.features[int(net.pathLevel, subject)]?.properties.ref ?? '';
  const snapM = net.rules[int(net.pathLevel, subject)]?.snapM ?? 0;
  const noTurn = 'so a route cannot turn from one onto the other';
  let message: string;
  if (code === 'unsnapped_ends') {
    message =
      how === 'own'
        ? `The two ends of ${one} are only ${gapText(value)} apart. Ends closer than ${snapM} m on this level are read as a snapping mistake: if this is a real short link, merge it into the path next to it; if it is meant to be a loop, split it into paths that each run from one junction to a different one.`
        : how === 'digits'
          ? `${capital(one)} and ${two} end ${gapText(value)} apart: their end coordinates round to the same point but were written with different digits, so they were never snapped together. Move one end onto the other with snapping on, so that both are written with the same coordinate.`
          : `${capital(one)} and ${two} end ${gapText(value)} apart on level "${level}" without joining, so a route cannot pass from one to the other. If they should meet, move one end onto the other with snapping on, so that both have the same coordinate; if they should not, move the ends at least ${snapM} m apart.`;
  } else if (code === 'unsplit_junction') {
    if (how === 'own-on' || how === 'own-near') {
      const where =
        how === 'own-on' ? 'on its own middle' : `${gapText(value)} from its own middle`;
      message = `${capital(one)} ends ${where}, so a route cannot turn there from its end onto the rest of it. Split ${one} at this point, so that the pieces and the end meet on the same coordinate; a loop must be at least two paths.`;
    } else {
      const meets =
        how === 'on'
          ? `${capital(two)} ends on ${one}, but ${one} is not split there`
          : `${capital(two)} ends ${gapText(value)} from the middle of ${one} without joining it`;
      message = `${meets}, ${noTurn}: paths join only where both end on the same coordinate. Split ${one} here, so that it becomes two paths that end at this point, and snap the end of ${two} to the same point.`;
    }
  } else if (code === 'shared_interior_vertex') {
    const meet =
      how === 'same' ? 'share a bend point here' : `have bend points ${gapText(value)} apart here`;
    message = `${capital(one)} and ${two} ${meet}, but neither path ends there, ${noTurn}. If they join here, split both paths at this point so that all the pieces end on the same coordinate; if they do not join, move the bends at least ${snapM} m apart.`;
  } else if (code === 'overlapping_paths') {
    const paths = pass.map.paths.features;
    const oneway = [paths[subject], paths[other]].some(
      (path) => path !== undefined && path.properties.oneway !== 'no',
    );
    const much = value > 0 ? ` (${value.toFixed(1)} m of it)` : '';
    message = `${capital(one)} and ${two} are drawn over the same stretch here${much}, so a route may take either line${oneway ? ', and a path marked one-way can then be taken against its direction along the other line' : ''}. Draw each stretch once. If one is a copy, delete it. If they share only part of their length, split them where they part and delete the piece drawn twice. If they are two lanes, draw them apart, as they are on the ground.`;
  } else if (code === 'duplicate_path') {
    const paths = pass.map.paths.features;
    const oneway = [paths[subject], paths[other]].some(
      (path) => path !== undefined && path.properties.oneway !== 'no',
    );
    const { besideM, besideLengthM } = WAYFINDING_V2_CHECKS;
    const either = `so a route may take either${oneway ? ', and a path marked one-way can then be taken against its direction along the other' : ''}`;
    message =
      how === 'beside'
        ? `${capital(one)} and ${two} run within ${besideM} m of each other for ${value.toFixed(1)} m here, ${either}. Two paths are two ways only where they are apart. If one is a copy of the other, delete it. If they are two real ways, draw them where they are on the ground, more than ${besideM} m apart, and let them meet at a junction: two paths may leave a junction side by side for ${besideLengthM} m and no further.`
        : `${capital(one)} and ${two} join the same two junctions and run side by side, never more than ${gapText(value)} apart (the snap distance of this level is ${snapM} m), ${either}. If one is a copy of the other, delete it. If they are two real ways, draw them where they are on the ground: more than ${snapM} m apart somewhere along the way.`;
  } else if (code === 'path_doubles_back') {
    const much = value > 0 ? ` (${value.toFixed(1)} m of it)` : '';
    message = `${capital(one)} doubles back over itself here${much}: it is drawn along the same stretch twice, so its length is wrong and a route along it turns round in the middle. Delete the points that run back over the line, or draw the path again from one junction to the next.`;
  } else if (code === 'paths_cross') {
    const meet = how === 'cross' ? 'cross' : 'touch';
    const detail = how === 'cross' ? '' : ` (a bend of ${one} lies on ${two})`;
    message = `${capital(one)} and ${two} ${meet} here without a junction${detail}, ${noTurn}: paths join only where both end on the same coordinate. If people can turn here, split both paths at this point so that all the pieces end on the same coordinate. If one passes over the other, as on a bridge, it belongs on a level of its own, joined to this one by connectors.`;
  } else {
    const meet =
      how === 'cross'
        ? 'crosses itself'
        : how === 'touch'
          ? 'touches itself'
          : 'passes through one point twice';
    message = `${capital(one)} ${meet} here without a junction, so a route cannot turn at this point. Split the path at this point, so that the pieces end on the same coordinate; a loop must be at least two paths.`;
  }
  pass.faults.add(
    code,
    { layer: 'paths', index: subject },
    { lon: contact.lon, lat: contact.lat },
    message,
  );
}

// ---------------------------------------------------------------------------------------------
// Connectors and places

/** The point of the network each connector point lies on, or -1; one list for each connector. */
type ConnectorPoints = readonly Int32Array[];

/** Finds the path end each connector point lies on, and marks those ends. No fault is told. */
function placeConnectors(pass: Pass, net: Network, digits: WrittenDigits | null): ConnectorPoints {
  return pass.map.connectors.features.map((connector, n) => {
    const joined = new Int32Array(connector.geometry.coordinates.length).fill(-1);
    connector.geometry.coordinates.forEach((coordinate, entry) => {
      const level = net.levelOf.get(connector.properties.levels[entry] ?? '');
      if (level === undefined) return;
      const key =
        (whole(coordinate[0]) - net.site.west) * KEY_STRIDE +
        (whole(coordinate[1]) - net.site.south);
      const point = net.pointAt[level]?.get(key);
      if (point === undefined || int(net.ends, point) === 0) return;
      if (digits !== null) {
        // The same point as the path end only when written with the same digits.
        const path = int(net.endingPath, point);
        const end = 4 * path + (int(net.startPoint, path) === point ? 0 : 2);
        const written = 2 * (int(digits.connectorFirst, n) + entry);
        if (
          real(digits.connectorPoints, written) !== real(digits.pathEnds, end) ||
          real(digits.connectorPoints, written + 1) !== real(digits.pathEnds, end + 1)
        ) {
          return;
        }
      }
      joined[entry] = point;
      net.connectorAt[point] = 1;
    });
    return joined;
  });
}

/** CONNECTOR OFF PATH END: a point of a connector that is not the end of a path of its level. */
function checkConnectors(pass: Pass, net: Network, joined: ConnectorPoints, work: Work): void {
  pass.map.connectors.features.forEach((connector, n) => {
    connector.geometry.coordinates.forEach((coordinate, entry) => {
      if (joined[n]?.[entry] !== -1 || pass.faults.full('connector_off_path_end')) return;
      const ref = connector.properties.levels[entry] ?? '';
      const level = net.levelOf.get(ref);
      if (level === undefined) return;
      const about = `The point of ${label(pass, 'connectors', n)} on level "${ref}"`;
      const fix = `A route changes level only where a path ends on the connector's point: end a path of level "${ref}" on this point with snapping on, so that both have the same coordinate, or move the point onto the end of a path.`;
      const grid = net.grids[level] ?? null;
      const { frame } = net.site;
      const { placeFaultM } = net.rules[level] ?? WAYFINDING_V2_CHECKS.outdoor;
      const near =
        grid === null
          ? null
          : nearestSegment(
              net,
              grid,
              (coordinate[0] - frame.origin.lon) * frame.metresPerLon,
              (coordinate[1] - frame.origin.lat) * frame.metresPerLat,
              placeFaultM,
              null,
              work,
            );
      let how: string;
      if (near === null || near.segment === -1) {
        how = `has no path of that level within ${placeFaultM} m`;
      } else {
        const path = int(net.pathOf, near.segment);
        const which = label(pass, 'paths', path);
        const vertex = near.along === 0 ? near.segment : near.along === 1 ? near.segment + 1 : -1;
        const onEnd = vertex === int(net.first, path) || vertex === int(net.first, path + 1) - 1;
        how =
          near.gap >= 0.005
            ? `is ${gapText(near.gap)} from ${which}, the nearest path of that level, and on no path's end`
            : onEnd
              ? `rounds to the end of ${which} but was written with different digits, so the two were never snapped together`
              : `lies on the middle of ${which}, not on its end: split ${which} there`;
      }
      pass.faults.add(
        'connector_off_path_end',
        { layer: 'connectors', index: n },
        { lon: coordinate[0], lat: coordinate[1] },
        `${about} ${how}. ${fix}`,
      );
    });
  });
}

/** Where each place stands on the network: at its door, the nearest point of the nearest path. */
interface PlaceStands {
  /** The segment the door is on, or -1 when the place has none. */
  readonly segment: Int32Array;
  /** How far along that segment the door is, from 0 to 1. */
  readonly along: Float64Array;
  /** How far the place is from its door. Infinity when it has none. */
  readonly gap: Float64Array;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly level: Int32Array;
}

/**
 * PLACE FAR FROM PATH: a place more than the level's `placeFaultM` from every path of its level
 * is a fault; one more than its `placeWarnM` away a warning.
 *
 * PLACE DOOR HIDDEN: the door of a public place, the path nearest to it, must be public (or a
 * public path as near, to within `doorTieM`). The route finder ends a route at the door. With a
 * hidden door the public has no route to the place on the whole map, and on a phone, which
 * holds the public map alone, another path is the nearest and the route stops short of the
 * place: two answers for one question. So the map is refused until the place stands at a door
 * the public may use.
 */
function checkPlaces(pass: Pass, net: Network, work: Work): PlaceStands {
  const { doorTieM } = WAYFINDING_V2_CHECKS;
  const places = pass.map.places.features;
  const stands: PlaceStands = {
    segment: new Int32Array(places.length).fill(-1),
    along: new Float64Array(places.length),
    gap: new Float64Array(places.length).fill(Infinity),
    x: new Float64Array(places.length),
    y: new Float64Array(places.length),
    level: new Int32Array(places.length),
  };
  // The paths the public sees.
  const shown = new Uint8Array(net.paths);
  pass.map.paths.features.forEach(({ properties }, p) => {
    if (properties.audience === 'public') shown[p] = 1;
  });
  const { frame } = net.site;
  places.forEach((place, n) => {
    const [lon, lat] = place.geometry.coordinates;
    const level = net.levelOf.get(place.properties.level) ?? 0;
    const { placeWarnM, placeFaultM } = net.rules[level] ?? WAYFINDING_V2_CHECKS.outdoor;
    const px = (lon - frame.origin.lon) * frame.metresPerLon;
    const py = (lat - frame.origin.lat) * frame.metresPerLat;
    stands.x[n] = px;
    stands.y[n] = py;
    stands.level[n] = level;
    if (work.left <= 0) return;
    const grid = net.grids[level] ?? null;
    const near = grid === null ? null : nearestSegment(net, grid, px, py, placeFaultM, null, work);
    const which = label(pass, 'places', n);
    const about: About = { layer: 'places', index: n };
    if (grid === null || near === null || near.segment === -1) {
      if (work.left <= 0) return;
      const why =
        grid === null
          ? `is on level "${place.properties.level}", which has no path`
          : `is more than ${placeFaultM} m from every path of its level, "${place.properties.level}"`;
      pass.faults.add(
        'place_far_from_path',
        about,
        { lon, lat },
        `${capital(which)} ${why}. A route starts and ends on the path nearest to the place, so a place with no path within ${placeFaultM} m ${placeFaultM < WAYFINDING_PLACE_SNAP_M ? 'on a floor of a building ' : ''}cannot be reached: draw the path that leads to it, or move the place next to a path.`,
      );
      return;
    }
    // The answer is one object, used again by the next search: its numbers are taken now.
    const [door, doorGap] = [near.segment, near.gap];
    const doorPath = int(net.pathOf, door);
    stands.segment[n] = door;
    stands.along[n] = near.along;
    stands.gap[n] = doorGap;
    if (doorGap > placeWarnM) {
      pass.warnings.add(
        'place_off_path',
        about,
        { lon, lat },
        `${capital(which)} is ${Math.round(doorGap)} m from the nearest path (${label(pass, 'paths', doorPath)}). A route will end on that path, ${Math.round(doorGap)} m short of the place. Check that this is the path to arrive by; if not, draw the path that leads to the place.`,
      );
    }
    if (place.properties.audience !== 'public' || bit(shown, doorPath) === 1) return;
    // A public place at a hidden door: unless a public path is as near.
    if (nearestSegment(net, grid, px, py, doorGap + doorTieM, shown, work).segment !== -1) return;
    if (work.left <= 0) return;
    const open = nearestSegment(net, grid, px, py, placeFaultM, shown, work);
    const nearestPublic =
      open.segment === -1
        ? `no public path lies within ${placeFaultM} m of the place`
        : `the nearest public path (${label(pass, 'paths', int(net.pathOf, open.segment))}) is ${gapText(open.gap)} from the place, ${gapText(open.gap - doorGap)} further`;
    pass.faults.add(
      'place_door_hidden',
      about,
      { lon, lat },
      `${capital(which)} is public, but the path nearest to it (${label(pass, 'paths', doorPath)}, ${gapText(doorGap)} away) is hidden; ${nearestPublic}. A route ends at the path nearest to a place, its door: with a hidden door the public gets no route to this place on the whole map, and a phone, which holds only the public map, would end the route at another path, short of the place. Move the place to its public door, beside the public path visitors arrive by, or hide the place.`,
    );
  });
  return stands;
}

// ---------------------------------------------------------------------------------------------
// Reachability

type PathProperties = WayfindingPathV2['properties'];
type ConnectorProperties = WayfindingConnectorV2['properties'];

/**
 * True when the profile may use a path, or a connector of `kind`, with these `modes` and this
 * `step_free`. Step-free never takes stairs or an escalator, whatever their flag says.
 */
function usableBy(
  profile: WayfindingCheckProfile,
  { modes, step_free: stepFree }: Pick<PathProperties, 'modes' | 'step_free'>,
  kind?: ConnectorProperties['kind'],
): boolean {
  if (profile === 'vehicle') return modes !== 'walk';
  if (modes === 'vehicle') return false;
  return profile === 'walk' || (stepFree && kind !== 'stairs' && kind !== 'escalator');
}

/** True when the profile may take the path only in its drawn direction. */
function boundBy(profile: WayfindingCheckProfile, { oneway }: PathProperties): boolean {
  return profile === 'vehicle' ? oneway !== 'no' : oneway === 'all';
}

/** A directed graph over the points of the network: each node's edges, forwards or backwards. */
interface Edges {
  readonly start: Int32Array;
  readonly to: Int32Array;
}

function edgesOf(nodes: number, from: readonly number[], to: readonly number[]): Edges {
  const start = new Int32Array(nodes + 1);
  for (const node of from) start[node + 1] = int(start, node + 1) + 1;
  for (let node = 0; node < nodes; node += 1)
    start[node + 1] = int(start, node + 1) + int(start, node);
  const next = start.slice(0, nodes);
  const targets = new Int32Array(from.length);
  from.forEach((node, n) => {
    targets[int(next, node)] = at(to, n);
    next[node] = int(next, node) + 1;
  });
  return { start, to: targets };
}

/**
 * The group of each node: two nodes are in one group exactly when each reaches the other
 * (Tarjan's strongly connected components, without recursion: a network is 40,000 ends deep).
 */
function groupsOf(nodes: number, edges: Edges): Int32Array {
  const group = new Int32Array(nodes).fill(-1);
  const order = new Int32Array(nodes).fill(-1);
  const lowest = new Int32Array(nodes);
  const cursor = new Int32Array(nodes);
  const waiting = new Int32Array(nodes);
  const isWaiting = new Uint8Array(nodes);
  const calls = new Int32Array(nodes);
  let [visited, waitingCount, groups] = [0, 0, 0];
  for (let root = 0; root < nodes; root += 1) {
    if (int(order, root) !== -1) continue;
    let depth = 0;
    const enter = (node: number) => {
      order[node] = visited;
      lowest[node] = visited;
      visited += 1;
      cursor[node] = int(edges.start, node);
      waiting[waitingCount] = node;
      waitingCount += 1;
      isWaiting[node] = 1;
      calls[depth] = node;
      depth += 1;
    };
    enter(root);
    while (depth > 0) {
      const node = int(calls, depth - 1);
      const edge = int(cursor, node);
      if (edge < int(edges.start, node + 1)) {
        cursor[node] = edge + 1;
        const next = int(edges.to, edge);
        if (int(order, next) === -1) enter(next);
        else if (bit(isWaiting, next) === 1)
          lowest[node] = Math.min(int(lowest, node), int(order, next));
        continue;
      }
      depth -= 1;
      if (depth > 0) {
        const caller = int(calls, depth - 1);
        lowest[caller] = Math.min(int(lowest, caller), int(lowest, node));
      }
      if (int(lowest, node) !== int(order, node)) continue;
      for (;;) {
        waitingCount -= 1;
        const member = int(waiting, waitingCount);
        isWaiting[member] = 0;
        group[member] = groups;
        if (member === node) break;
      }
      groups += 1;
    }
  }
  return group;
}

/** The nodes that `from` reaches along `edges`, itself included. */
function reachedFrom(nodes: number, edges: Edges, from: number): Uint8Array {
  const reached = new Uint8Array(nodes);
  const pending = new Int32Array(nodes);
  let count = 1;
  pending[0] = from;
  reached[from] = 1;
  while (count > 0) {
    count -= 1;
    const node = int(pending, count);
    for (let edge = int(edges.start, node); edge < int(edges.start, node + 1); edge += 1) {
      const next = int(edges.to, edge);
      if (bit(reached, next) === 1) continue;
      reached[next] = 1;
      pending[count] = next;
      count += 1;
    }
  }
  return reached;
}

/** Places a vehicle goes to and nobody is expected to walk to. */
const VEHICLE_PLACE_KINDS: readonly string[] = ['gate', 'dock', 'weighbridge'];
/** Places only a vehicle goes to: one with no route for a vehicle is told. */
const VEHICLE_ONLY_KINDS: readonly string[] = ['dock', 'weighbridge'];
/** Places a vehicle may go to: a map with one of these and no path for vehicles is told. */
const VEHICLE_KINDS: readonly string[] = [...VEHICLE_PLACE_KINDS, 'parking', 'accessible_parking'];

const PROFILE_WORDS: Record<
  WayfindingCheckProfile,
  { route: string; paths: string; none: string; fix: string }
> = {
  walk: {
    route: 'route on foot',
    paths: 'for walking',
    none: 'No path of the map can be walked: every path is for vehicles only',
    fix: 'If people walk here, set the "modes" of the paths they take to "walk" or "both".',
  },
  step_free: {
    route: 'step-free route',
    paths: 'that is step-free',
    none: 'No path of the map is step-free',
    fix: 'Set "step_free" to true on the paths a wheelchair can take.',
  },
  vehicle: {
    route: 'route for a vehicle',
    paths: 'for vehicles',
    none: 'No path of the map takes vehicles, though the map has a place vehicles go to',
    fix: 'Set the "modes" of the roads to "vehicle" or "both".',
  },
};

/** What the whole map's pass found, for the pass over its public part. */
interface WholeMap {
  /** For each profile, the places (by position in the whole map) that reach the others. */
  readonly fine: ReadonlyMap<WayfindingCheckProfile, ReadonlySet<number>>;
}

/**
 * REACHABILITY, for each profile, by the route finder's rules (wayfinding-route-v2.ts).
 *
 * Where a place stands. Its DOOR is the path of its level nearest to it. A profile that may use
 * that path stands the place there; one that may not stands it on the nearest path it may use,
 * if that is no more than `standInM` further from the place (less the margin of
 * `standInMarginM`); with no such path the place has no route for that profile. A place whose
 * point on its path is within `nodeSnapM` of the path's end stands on that end, the junction,
 * and may take any path from it; otherwise it leaves along its path, one way only when the
 * path binds the profile to its direction. In the public part the door is a public path: the
 * checker has refused a public place whose door is hidden (`place_door_hidden`).
 *
 * Every place a profile can stand at should reach, and be reached from, the others. The largest
 * group of places that all reach one another is the yardstick: a place that cannot reach it, or
 * cannot be reached from it, gets a warning.
 *
 * Told, as `place_unreachable` with the profile: on foot, every place that cannot be stood at
 * (unless the place is a gate, a dock or a weighbridge) and every place that is cut off.
 * Step-free, the same for the places that are fine on foot. By vehicle, a dock or a weighbridge
 * that cannot be stood at, and the places that are cut off; a gate may be the way in only, or
 * out only. A profile that may use no path of the map at all is told once
 * (`profile_has_no_paths`) when the map has a place it would go to: for the vehicle a gate, a
 * dock, a weighbridge or parking, for the two on foot any other place. `whole`
 * is given to the pass over the public part, so that it tells only what the hidden features
 * took away.
 */
function checkReachability(
  pass: Pass,
  net: Network,
  joined: ConnectorPoints,
  stands: PlaceStands,
  work: Work,
  whole: WholeMap | null,
): { reports: WayfindingReachabilityV2[]; fine: Map<WayfindingCheckProfile, Set<number>> } {
  const { standInM, standInMarginM, nodeSnapM } = WAYFINDING_V2_CHECKS;
  const { slack } = net.site;
  const { map } = pass;
  const paths = map.paths.features;
  const places = map.places.features;
  const reports: WayfindingReachabilityV2[] = [];
  const fine = new Map<WayfindingCheckProfile, Set<number>>();
  const hiddenWay =
    pass.scope === 'public'
      ? ' The whole map has such a route: it runs through hidden paths or connectors. Make them public, or hide the place.'
      : '';

  for (const profile of WAYFINDING_CHECK_PROFILES) {
    const words = PROFILE_WORDS[profile];
    const usable = new Uint8Array(net.paths);
    const bound = new Uint8Array(net.paths);
    const levelHasUsable = new Uint8Array(net.levels);
    let usablePaths = 0;
    paths.forEach((path, p) => {
      if (!usableBy(profile, path.properties)) return;
      usable[p] = 1;
      usablePaths += 1;
      levelHasUsable[int(net.pathLevel, p)] = 1;
      if (boundBy(profile, path.properties)) bound[p] = 1;
    });
    const passed = new Set<number>();
    fine.set(profile, passed);
    if (usablePaths === 0) {
      reports.push({
        scope: pass.scope,
        profile,
        places: 0,
        connected: 0,
        reached: [],
        arriveOnly: [],
        leaveOnly: [],
      });
      // Told when the map has somewhere this profile would go: a place vehicles go to, for the
      // vehicle; a place that is not one of those, for the two on foot. A depot of gates, docks
      // and parking has no footpath and needs none.
      const wanted = places.some(
        ({ properties }) => VEHICLE_KINDS.includes(properties.kind) === (profile === 'vehicle'),
      );
      if (wanted) {
        pass.warnings.add(
          'profile_has_no_paths',
          null,
          null,
          `${words.none}, so no ${words.route} is given to any place. ${words.fix}`,
          profile,
        );
      }
      continue;
    }

    // Where each place stands for this profile: the path, how far along it, and the junction
    // when it stands on one.
    const standsOn = new Int32Array(places.length).fill(-1);
    const standsAt = new Int32Array(places.length).fill(-1);
    const standsM = new Float64Array(places.length);
    places.forEach((_place, n) => {
      const door = int(stands.segment, n);
      if (door === -1) return;
      let [segment, along] = [door, real(stands.along, n)];
      if (bit(usable, int(net.pathOf, door)) === 0) {
        // The door is not this profile's to use: the nearest path that is, if it is near enough.
        const level = int(stands.level, n);
        const grid = net.grids[level] ?? null;
        if (grid === null || bit(levelHasUsable, level) === 0 || work.left <= 0) return;
        const doorGap = real(stands.gap, n);
        const near = nearestSegment(
          net,
          grid,
          real(stands.x, n),
          real(stands.y, n),
          doorGap + standInM,
          usable,
          work,
        );
        if (near.segment === -1) return;
        // On the cautious side of the limit, in any frame of this site.
        const limit = doorGap * (1 - slack) + standInM - standInMarginM;
        if (near.gap * (1 + slack) > limit) return;
        [segment, along] = [near.segment, near.along];
      }
      const path = int(net.pathOf, segment);
      standsOn[n] = path;
      const metres =
        real(net.along, segment) +
        along * (real(net.along, segment + 1) - real(net.along, segment));
      const length = real(net.along, int(net.first, path + 1) - 1);
      standsM[n] = metres;
      if (metres <= nodeSnapM) standsAt[n] = int(net.startPoint, path);
      else if (length - metres <= nodeSnapM) standsAt[n] = int(net.endPoint, path);
    });

    // The graph the route finder searches, for this profile: the junctions, and each place that
    // stands along a path as a point of its own that cuts the path in two, as the route finder
    // cuts it. Places at one point of a path are one point; a path taken one way only is so
    // in each of its pieces.
    const [from, to]: [number[], number[]] = [[], []];
    const link = (one: number, other: number, eitherWay: boolean) => {
      from.push(one);
      to.push(other);
      if (eitherWay) {
        from.push(other);
        to.push(one);
      }
    };
    const placeNode = new Int32Array(places.length).fill(-1);
    const midway: number[] = [];
    const cut = new Uint8Array(net.paths);
    for (let n = 0; n < places.length; n += 1) {
      const path = int(standsOn, n);
      if (path === -1) continue;
      if (int(standsAt, n) !== -1) placeNode[n] = int(standsAt, n);
      else {
        midway.push(n);
        cut[path] = 1;
      }
    }
    for (let path = 0; path < net.paths; path += 1) {
      if (bit(usable, path) === 1 && bit(cut, path) === 0) {
        link(int(net.startPoint, path), int(net.endPoint, path), bit(bound, path) === 0);
      }
    }
    midway.sort(
      (a, b) => int(standsOn, a) - int(standsOn, b) || real(standsM, a) - real(standsM, b) || a - b,
    );
    let nodes = net.points;
    for (let n = 0; n < midway.length;) {
      const path = int(standsOn, midway[n] ?? 0);
      const eitherWay = bit(bound, path) === 0;
      let [before, beforeM] = [int(net.startPoint, path), -1];
      for (; n < midway.length && int(standsOn, midway[n] ?? 0) === path; n += 1) {
        const place = midway[n] ?? 0;
        if (real(standsM, place) !== beforeM) {
          link(before, nodes, eitherWay);
          [before, beforeM] = [nodes, real(standsM, place)];
          nodes += 1;
        }
        placeNode[place] = before;
      }
      link(before, int(net.endPoint, path), eitherWay);
    }
    map.connectors.features.forEach((connector, n) => {
      const properties: ConnectorProperties = connector.properties;
      if (!usableBy(profile, properties, properties.kind)) return;
      const points = joined[n] ?? new Int32Array(0);
      for (let entry = 0; entry + 1 < points.length; entry += 1) {
        const [lower, upper] = [int(points, entry), int(points, entry + 1)];
        if (lower === -1 || upper === -1) continue;
        if (properties.direction !== 'backward') link(lower, upper, false);
        if (properties.direction !== 'forward') link(upper, lower, false);
      }
    });
    const forwards = edgesOf(nodes, from, to);
    const backwards = edgesOf(nodes, to, from);
    const group = groupsOf(nodes, forwards);

    // The largest group of places that all reach one another. Of two groups with as many
    // places, the one with more points (the body of the network, not a gate at its edge), then
    // the one whose first place comes first in the layer.
    const members = new Int32Array(nodes);
    for (let node = 0; node < nodes; node += 1) {
      members[int(group, node)] = int(members, int(group, node)) + 1;
    }
    const sizes = new Map<number, { node: number; places: number; points: number }>();
    for (let n = 0; n < places.length; n += 1) {
      const node = int(placeNode, n);
      if (node === -1) continue;
      const size = sizes.get(int(group, node));
      if (size === undefined) {
        sizes.set(int(group, node), { node, places: 1, points: int(members, int(group, node)) });
      } else size.places += 1;
    }
    let main = -1;
    let [most, widest] = [0, 0];
    for (const size of sizes.values()) {
      if (size.places > most || (size.places === most && size.points > widest)) {
        [main, most, widest] = [size.node, size.places, size.points];
      }
    }
    const reachedRefs: string[] = [];
    const [arriveOnly, leaveOnly]: [string[], string[]] = [[], []];
    let served = 0;
    const reached = main === -1 ? null : reachedFrom(nodes, forwards, main);
    const reaching = main === -1 ? null : reachedFrom(nodes, backwards, main);

    places.forEach((place, n) => {
      const { properties } = place;
      const about: About = { layer: 'places', index: n };
      const where = { lon: place.geometry.coordinates[0], lat: place.geometry.coordinates[1] };
      const levelName = map.levels.features[int(stands.level, n)]?.properties.name ?? '';
      const named = `"${properties.name}", ${levelName} (${label(pass, 'places', n)})`;
      // Step-free tells only the places that are fine on foot, and the public pass only what
      // was fine in the whole map: the rest has been told already.
      const original = given(pass, 'places', n);
      const told =
        (profile === 'step_free' && fine.get('walk')?.has(original) !== true) ||
        (whole !== null && whole.fine.get(profile)?.has(original) !== true);
      if (int(standsOn, n) === -1 || reached === null || reaching === null) {
        const door = int(stands.segment, n);
        if (told || door === -1) return;
        if (profile === 'walk' && VEHICLE_PLACE_KINDS.includes(properties.kind)) return;
        if (profile === 'vehicle' && !VEHICLE_ONLY_KINDS.includes(properties.kind)) return;
        // Why the door is not this profile's: its modes first, then its steps.
        const doorPath = int(net.pathOf, door);
        const { modes } = (paths[doorPath] ?? paths[0])?.properties ?? { modes: 'both' };
        const not =
          profile === 'vehicle'
            ? 'is for walking only'
            : modes === 'vehicle'
              ? 'is for vehicles only'
              : 'is not step-free';
        pass.warnings.add(
          'place_unreachable',
          about,
          where,
          `No ${words.route} reaches ${named}: the path nearest to it (${label(pass, 'paths', doorPath)}) ${not}, and no path ${words.paths} lies within ${standInM} m more of it. A route ends at the path nearest to a place: correct the "modes" and "step_free" of that path, draw the path that leads to the place, or move the place beside it.`,
          profile,
        );
        return;
      }
      served += 1;
      const node = int(placeNode, n);
      const [isEntered, isLeft] = [bit(reached, node) === 1, bit(reaching, node) === 1];
      if (isEntered && isLeft) {
        reachedRefs.push(properties.ref);
        passed.add(original);
        return;
      }
      if (isEntered) arriveOnly.push(properties.ref);
      else if (isLeft) leaveOnly.push(properties.ref);
      if (told) return;
      // A gate is where vehicles come in or go out: one way is enough.
      if (profile === 'vehicle' && properties.kind === 'gate' && (isEntered || isLeft)) return;
      const which = isEntered
        ? `No ${words.route} leads away from ${named} to the other places, though routes reach it`
        : isLeft
          ? `No ${words.route} leads to ${named} from the other places, though routes lead away from it`
          : `No ${words.route} joins ${named} to the other places`;
      const check =
        isEntered || isLeft
          ? 'Check the direction of the one-way paths and of the connectors around it.'
          : `Check that the paths around it end on the same coordinates as the paths they meet, and the "modes"${profile === 'step_free' ? ', "step_free"' : ''} and direction of the paths and connectors on the way.`;
      pass.warnings.add(
        'place_unreachable',
        about,
        where,
        `${which}. ${check}${hiddenWay}`,
        profile,
      );
    });
    reports.push({
      scope: pass.scope,
      profile,
      places: served,
      connected: reachedRefs.length,
      reached: reachedRefs,
      arriveOnly,
      leaveOnly,
    });
  }
  return { reports, fine };
}

// ---------------------------------------------------------------------------------------------
// Warnings about the map as drawn

/** NETWORK IN PIECES: the paths and connectors do not all join up, whatever their direction. */
function checkPieces(pass: Pass, net: Network, joined: ConnectorPoints): void {
  const parent = Int32Array.from({ length: net.points }, (_, n) => n);
  const root = (point: number): number => {
    let top = point;
    while (int(parent, top) !== top) top = int(parent, top);
    for (let on = point; on !== top;) {
      const next = int(parent, on);
      parent[on] = top;
      on = next;
    }
    return top;
  };
  for (let p = 0; p < net.paths; p += 1) {
    parent[root(int(net.startPoint, p))] = root(int(net.endPoint, p));
  }
  for (const points of joined) {
    for (let entry = 0; entry + 1 < points.length; entry += 1) {
      const [one, other] = [int(points, entry), int(points, entry + 1)];
      if (one !== -1 && other !== -1) parent[root(one)] = root(other);
    }
  }
  const pieces = new Map<number, number[]>();
  for (let p = 0; p < net.paths; p += 1) {
    const piece = root(int(net.startPoint, p));
    const members = pieces.get(piece);
    if (members === undefined) pieces.set(piece, [p]);
    else members.push(p);
  }
  if (pieces.size <= 1) return;
  const smallest = [...pieces.values()].reduce((a, b) => (b.length < a.length ? b : a));
  const example = smallest[0] ?? 0;
  const start = int(net.first, example);
  pass.warnings.add(
    'network_in_pieces',
    { layer: 'paths', index: example },
    { lon: real(net.lon, start), lat: real(net.lat, start) },
    `The paths are in ${pieces.size} separate pieces that no path or connector joins, so a route cannot go from one piece to another. The smallest piece has ${smallest.length} ${smallest.length === 1 ? 'path' : 'paths'}, ${label(pass, 'paths', example)} among them. If the pieces should join, check that the ends of the paths are snapped onto the paths they meet, and that each floor has a connector.`,
  );
}

/** What a connector of each kind is expected to be for a wheelchair; none for the others. */
const USUALLY_STEP_FREE: Partial<Record<ConnectorProperties['kind'], boolean>> = {
  lift: true,
  ramp: true,
  stairs: false,
  escalator: false,
};

function checkConnectorFlags(pass: Pass, net: Network): void {
  const { liftSpanM } = WAYFINDING_V2_CHECKS;
  const { frame } = net.site;
  const publicLevels = new Set(
    pass.map.levels.features
      .filter(({ properties }) => properties.audience === 'public')
      .map(({ properties }) => properties.ref),
  );
  pass.map.connectors.features.forEach((connector, n) => {
    const { kind, step_free: stepFree, levels, audience } = connector.properties;
    const which = label(pass, 'connectors', n);
    const about: About = { layer: 'connectors', index: n };
    const [first] = connector.geometry.coordinates;
    const where = first === undefined ? null : { lon: first[0], lat: first[1] };
    const usual = USUALLY_STEP_FREE[kind];
    if (usual !== undefined && usual !== stepFree) {
      pass.warnings.add(
        'connector_step_free_unusual',
        about,
        where,
        stepFree
          ? `${capital(which)} is ${kind === 'stairs' ? 'stairs' : 'an escalator'} marked step-free. No step-free route takes stairs or an escalator, whatever this says: set "step_free" to false, or, if a wheelchair really can take it, change its kind to a ramp or a lift.`
          : `${capital(which)} is a ${kind} marked not step-free, so no step-free route takes it. Set "step_free" to true unless a wheelchair really cannot take it.`,
      );
    }
    if (kind === 'lift') {
      let widest = 0;
      for (const one of connector.geometry.coordinates) {
        for (const other of connector.geometry.coordinates) {
          widest = Math.max(
            widest,
            span(
              (one[0] - other[0]) * frame.metresPerLon,
              (one[1] - other[1]) * frame.metresPerLat,
            ),
          );
        }
      }
      if (widest > liftSpanM) {
        pass.warnings.add(
          'connector_points_apart',
          about,
          where,
          `The points of ${which}, a lift, lie ${Math.round(widest)} m apart on its levels; a lift goes straight up. Check that its floors are drawn in line with each other, and that each point is on the right floor.`,
        );
      }
    }
    if (pass.scope === 'map' && audience === 'public') {
      const shown = levels.filter((level) => publicLevels.has(level)).length;
      if (shown < 2) {
        pass.warnings.add(
          'connector_not_published',
          about,
          where,
          `${capital(which)} is public but joins ${shown === 0 ? 'no public level' : 'only one public level'}, so it is left out of the public map. Mark it hidden, or make the levels it joins public.`,
        );
      }
    }
  });
}

/**
 * LOW CLEARANCE: a path or a connector that takes vehicles under a clearance lower than
 * `lowClearanceM`. No vehicle as tall is routed under it, so a slip of the hand (0.5 for 5.0)
 * cuts a dock off from every truck without a word from reachability, which looks at no height.
 */
function checkClearances(pass: Pass): void {
  const { lowClearanceM } = WAYFINDING_V2_CHECKS;
  for (const layer of ['paths', 'connectors'] as const) {
    pass.map[layer].features.forEach(({ geometry, properties }, n) => {
      const clearance = properties.max_height_m;
      if (clearance === null || clearance >= lowClearanceM || properties.modes === 'walk') return;
      const [point] = geometry.coordinates;
      pass.warnings.add(
        'low_clearance',
        { layer, index: n },
        point === undefined ? null : { lon: point[0], lat: point[1] },
        `${capital(label(pass, layer, n))} takes vehicles under a clearance of ${clearance} m: no vehicle that tall or taller is routed that way, which is nearly every vehicle. If the number is a slip, correct "max_height_m" (in metres); if nothing is over it, leave it empty; if it really is that low, set its "modes" to "walk".`,
      );
    });
  }
}

/** LEVEL ORDINALS SKIP: the ordinals of one building's levels are not consecutive. */
function checkOrdinals(pass: Pass): void {
  const ofBuilding = new Map<string, { ordinal: number; index: number }[]>();
  pass.map.levels.features.forEach(({ properties }, index) => {
    if (properties.building === null) return;
    const levels = ofBuilding.get(properties.building) ?? [];
    ofBuilding.set(properties.building, levels);
    levels.push({ ordinal: properties.ordinal, index });
  });
  for (const [building, levels] of ofBuilding) {
    levels.sort((a, b) => a.ordinal - b.ordinal);
    const after = levels.find(
      (level, n) => n > 0 && level.ordinal !== (levels[n - 1]?.ordinal ?? level.ordinal) + 1,
    );
    if (after === undefined) continue;
    pass.warnings.add(
      'level_ordinals_skip',
      { layer: 'levels', index: after.index },
      null,
      `The levels of building "${building}" have the ordinals ${levels.map(({ ordinal }) => ordinal).join(', ')}: a number is skipped before ${label(pass, 'levels', after.index)}. Ordinals count floors one by one (0 is the ground floor, 1 the floor above it, -1 the first below ground), whatever the floors are called. Correct the ordinal, or add the level that is missing.`,
    );
  }
}

/** Words that suggest a room the public should not be shown. A nudge, never a rule. */
const SENSITIVE_WORDS: ReadonlySet<string> = new Set([
  'server',
  'servers',
  'comms',
  'communications',
  'security',
  'cctv',
  'cash',
  'safe',
  'plant',
  'switchroom',
  'switchboard',
  'store',
  'stores',
  'storeroom',
  'storage',
]);
/** Kinds that are shops: "Plant Shop" and "The Book Store" are names, not rooms to hide. */
const TRADING_KINDS: readonly string[] = ['shop', 'food', 'cafe'];

/** The word of `name` that suggests a sensitive room, or null. */
function sensitiveWord(name: string): string | null {
  const words = wayfindingPlaceNameKey(name)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '');
  for (const [n, word] of words.entries()) {
    if (SENSITIVE_WORDS.has(word)) return word;
    if (word === 'switch' && words[n + 1] === 'room') return 'switch room';
  }
  return null;
}

/**
 * SENSITIVE NAME PUBLIC: a public feature of any layer whose name suggests a room to keep
 * hidden. A path "Server Room Corridor" or a level "Plant Level" gives away as much as the
 * room's own name.
 */
function checkSensitiveNames(pass: Pass): void {
  for (const layer of WAYFINDING_V2_LAYERS) {
    pass.map[layer].features.forEach((feature, n) => {
      const { properties, geometry } = feature;
      const { name, audience } = properties;
      if (audience !== 'public' || name === null) return;
      if ('kind' in properties && TRADING_KINDS.includes(properties.kind)) return;
      const word = sensitiveWord(name);
      if (word === null) return;
      const point = geometry.type === 'Point' ? geometry.coordinates : null;
      pass.warnings.add(
        'sensitive_name_public',
        { layer, index: n },
        point === null ? null : { lon: point[0], lat: point[1] },
        `${capital(label(pass, layer, n))} is named "${name}" and is public: the word "${word}" suggests a room that visitors should not be shown. If it should stay private, set its "audience" to "hidden", with the paths that lead only to it.`,
      );
    });
  }
}

/**
 * HIDDEN PLACE, ROOM PUBLIC: a public area with the name of a hidden place of its level, which
 * stands in it or is the only one of that name there. The place is left out of the public part,
 * but the room drawn for it still says the name and where it is. One hidden place is looked at
 * for each name of a level, so the work stays in step with the map's size.
 */
function checkHiddenPlaceRooms(pass: Pass): void {
  const key = (level: string, name: string) => `${level} ${wayfindingPlaceNameKey(name)}`;
  const hidden = new Map<string, number>();
  const shown = new Set<string>();
  pass.map.places.features.forEach(({ properties: { audience, level, name } }, n) => {
    if (audience === 'public') shown.add(key(level, name));
    else hidden.set(key(level, name), n);
  });
  pass.map.areas.features.forEach(({ geometry, properties }, n) => {
    const { name, audience, level } = properties;
    if (audience !== 'public' || name === null) return;
    const at = hidden.get(key(level, name));
    const place = at === undefined ? undefined : pass.map.places.features[at];
    if (at === undefined || place === undefined) return;
    if (
      shown.has(key(level, name)) &&
      !inPolygon(place.geometry.coordinates, geometry.coordinates)
    ) {
      return;
    }
    pass.warnings.add(
      'hidden_place_room_public',
      { layer: 'areas', index: n },
      null,
      `${capital(label(pass, 'areas', n))} is named "${name}" and is public, but ${label(pass, 'places', at)} of the same name on its level is hidden, so visitors still see the room and its name. If the room should stay private too, set its "audience" to "hidden".`,
    );
  });
}

// ---------------------------------------------------------------------------------------------
// One pass, and the checker

interface PassResult extends WholeMap {
  readonly reports: WayfindingReachabilityV2[];
}

/**
 * Every check of one document: the whole map, or its public part. The document parses and its
 * coordinates are rounded. Findings go to the pass; the reachability reports are returned when
 * the pass found no fault.
 */
function checkDocument(
  pass: Pass,
  digits: WrittenDigits | null,
  whole: WholeMap | null,
): PassResult | null {
  const site = siteOf(pass);
  if (site === null) return null;
  const contacts = newContacts(pass.map.paths.features.length);
  const net = buildNetwork(pass, site, digits, contacts);
  const joined = placeConnectors(pass, net, digits);
  const work: Work = { left: WAYFINDING_V2_CHECKS.maxProximityWork };
  const nearby: Nearby = {
    beside: { stretches: new Map(), measured: new Set() },
    nearly: new Map(),
    deadEnds: [],
    deadPairs: new Set(),
  };
  // Exactly, first: it needs no grid, and a map that is all crossings is told with those alone.
  for (let level = 0; level < net.levels; level += 1) {
    if (contacts.room() > 0) checkContacts(net, level, contacts);
  }
  const tooMany = () => {
    pass.faults.add(
      'more_faults_not_listed',
      null,
      null,
      'More places where paths touch, cross or nearly meet were found than were looked at; connectors and places were not checked. Fix those listed and check the map again.',
    );
  };
  /** True, with the faults told, once a hundred pairs of paths are at fault: the rest waits. */
  const enough = (): boolean => {
    if (contacts.list().length < WAYFINDING_V2_CHECKS.maxListedPerCheck) return false;
    for (const contact of contacts.list()) tellContact(pass, net, contact);
    tooMany();
    return true;
  };
  if (enough()) return null;
  // Then the paths that leave a junction side by side, which needs no grid either: a hub of
  // thousands of paths is told with these.
  checkForks(net, nearby.beside, work);
  tellBeside(net, nearby.beside, contacts);
  if (enough()) return null;
  // The places and the connector points of each level: what the grids are searched from.
  const spots: number[][] = Array.from({ length: net.levels }, () => []);
  const spot = (level: number | undefined, [lon, lat]: WayfindingCoordinate) => {
    if (level === undefined) return;
    spots[level]?.push(
      (lon - site.frame.origin.lon) * site.frame.metresPerLon,
      (lat - site.frame.origin.lat) * site.frame.metresPerLat,
    );
  };
  for (const { geometry, properties } of pass.map.places.features) {
    spot(net.levelOf.get(properties.level), geometry.coordinates);
  }
  for (const { geometry, properties } of pass.map.connectors.features) {
    geometry.coordinates.forEach((point, entry) => {
      spot(net.levelOf.get(properties.levels[entry] ?? ''), point);
    });
  }
  const withPaths = net.levelPaths.filter((paths) => paths.length > 0).length;
  for (let level = 0; level < net.levels; level += 1) {
    const cells = MAX_GRID_CELLS / Math.max(1, withPaths);
    const grid = buildGrid(net, level, spots[level] ?? [], cells, work);
    net.grids[level] = grid;
    if (grid !== null) checkNearby(net, level, grid, contacts, nearby, work);
  }
  checkTurningBack(net, contacts);
  checkDuplicates(net, contacts, work);
  tellBeside(net, nearby.beside, contacts);
  for (const contact of contacts.list()) tellContact(pass, net, contact);
  if (contacts.room() <= 0) {
    tooMany();
    return null;
  }
  checkConnectors(pass, net, joined, work);
  const stands = checkPlaces(pass, net, work);
  const crowded = () => {
    pass.faults.add(
      'too_crowded_to_check',
      null,
      null,
      'The map has too many paths drawn close together to be checked: thousands of segments lie within a few metres of the same points. Delete the paths drawn over each other or scribbled in one spot, and check the map again.',
    );
  };
  if (work.left <= 0) crowded();
  if (pass.faults.found.length > 0) return null;

  for (const { path, other, at: where, gap } of nearby.nearly.values()) {
    if (contacts.has(path, other)) continue;
    const snapM = net.rules[int(net.pathLevel, path)]?.snapM ?? 0;
    pass.warnings.add(
      'paths_nearly_touch',
      { layer: 'paths', index: path },
      where,
      `A bend of ${label(pass, 'paths', path)} lies ${gapText(gap)} from ${label(pass, 'paths', other)} without touching it (within ${snapM} m), and a route cannot turn from one onto the other there. If the paths join here, split both at this point so that all the pieces end on the same coordinate; if they only pass each other, leave them as they are.`,
    );
  }
  for (const { path, other, at: where, gap } of nearby.deadEnds) {
    pass.warnings.add(
      'dead_end_near_path',
      { layer: 'paths', index: path },
      where,
      `${capital(label(pass, 'paths', path))} stops ${gapText(gap)} short of ${label(pass, 'paths', other)} and joins nothing there, so a route cannot pass from one to the other. If they should meet, extend the path and split ${label(pass, 'paths', other)} where it arrives, so that both end on the same coordinate; if it is a real dead end, leave it as it is.`,
    );
  }
  if (pass.scope === 'map') {
    checkPieces(pass, net, joined);
    checkClearances(pass);
    checkOrdinals(pass);
    checkSensitiveNames(pass);
    checkHiddenPlaceRooms(pass);
  }
  checkConnectorFlags(pass, net);
  const reach = checkReachability(pass, net, joined, stands, work, whole);
  if (work.left <= 0) {
    crowded();
    return null;
  }
  return reach;
}

/** True when a public map would differ from the map: something is hidden. */
function hasHidden(map: WayfindingMapV2): boolean {
  return WAYFINDING_V2_LAYERS.some((layer) =>
    map[layer].features.some(({ properties }) => properties.audience === 'hidden'),
  );
}

/** The warnings of the public pass that say something the whole map's did not. */
const PUBLIC_WARNINGS: readonly WayfindingWarningCodeV2[] = [
  'place_off_path',
  'profile_has_no_paths',
  'place_unreachable',
  'more_warnings_not_listed',
];

/**
 * Checks a format 2 map from outside: an import, a document the API stored, the answer a phone
 * or a kiosk was given. Returns the faults, or the checked map with its warnings.
 *
 * `value` is the parsed JSON, never text: the size of the text (`maxDocumentBytes`) is the
 * limit of whoever holds it. It is read only through `parseWayfindingMapV2` and is not changed.
 * The checked map holds the normalised document: coordinates rounded to 7 decimals, repeats of
 * a coordinate dropped, names trimmed.
 *
 * The faults of a map are not all told at once: a document that does not parse is told with
 * that alone; nothing is measured while the site is too large; and the public part is looked at
 * once the map as a whole has no fault. Fix the faults listed and check again to see the rest.
 *
 * This is the one place that makes a checked map (wayfinding-checked.ts).
 */
export function checkWayfindingMapV2(value: unknown): WayfindingCheckV2Result {
  const parsed = parseWayfindingMapV2(value);
  if (!parsed.ok) {
    return { ok: false, faults: parseFaults(parsed.issues, parsed.truncated), warnings: [] };
  }
  const { map } = parsed;
  const all = newPass('map', map, null);
  const refused = (): WayfindingCheckV2Result => {
    all.faults.close();
    all.warnings.close();
    return { ok: false, faults: all.faults.found, warnings: all.warnings.found };
  };
  const digits = normalise(all);
  if (all.faults.found.length > 0) return refused();
  const result = checkDocument(all, digits, null);
  if (result === null || all.faults.found.length > 0) return refused();

  const reachability = [...result.reports];
  if (!hasHidden(map)) {
    // Nothing is hidden: the public part is the map.
    reachability.push(...result.reports.map((report) => ({ ...report, scope: 'public' as const })));
  } else {
    const part = wayfindingPublicPart(map);
    if (part === null) {
      all.faults.add(
        'nothing_public',
        null,
        null,
        'The map has no public level, no public place or no public path, so nothing of it could be published. Set the "audience" of what visitors should see to "public": at least one level, one place and one path.',
      );
      return refused();
    }
    const shown = newPass('public', part.map, part.origin);
    const publicResult = checkDocument(shown, null, result);
    shown.faults.close();
    shown.warnings.close();
    // Only what the whole map was not told already: the same warning about the same feature
    // says nothing new of the public part.
    const key = ({ code, layer, featureIndex, profile }: WayfindingWarningV2) =>
      `${code} ${layer} ${featureIndex} ${profile}`;
    const toldAlready = new Set(all.warnings.found.map(key));
    all.warnings.found.push(
      ...shown.warnings.found.filter(
        (warning) => PUBLIC_WARNINGS.includes(warning.code) && !toldAlready.has(key(warning)),
      ),
    );
    if (publicResult === null || shown.faults.found.length > 0) {
      all.faults.found.push(...shown.faults.found);
      return refused();
    }
    reachability.push(...publicResult.reports);
  }
  all.warnings.close();
  return {
    ok: true,
    checked: mintCheckedWayfindingMap(map),
    warnings: all.warnings.found,
    reachability,
  };
}
