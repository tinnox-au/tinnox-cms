import {
  isWayfindingEmergencyKind,
  WAYFINDING_EMERGENCY_CALL,
  WAYFINDING_NEAREST_WORDS,
  WAYFINDING_V2_LIMITS,
  wayfindingRefKey,
  type WayfindingCoordinate,
  type WayfindingNearestKind,
} from '@tinnox/contracts';
import {
  buildWayfindingGraphV2,
  describeWayfindingRouteV2,
  findWayfindingRouteV2,
  nearestWayfindingEmergency,
  type WayfindingNearest,
  WAYFINDING_PLACE_SNAP_M,
  WAYFINDING_V2_ROUTING,
  type CheckedWayfindingMap,
  type WayfindingEndV2,
  type WayfindingGraphV2,
  type WayfindingNoRouteReasonV2,
  type WayfindingProfileV2,
  type WayfindingRouteV2,
  type WayfindingStepV2,
} from '@tinnox/domain';
import type { ShareResult } from '../platform/share.ts';
import {
  closedAt,
  inForce,
  NO_CLOSED,
  sameClosed,
  type ClosedRefs,
  type ClosureWindow,
} from './closures.ts';
import { distanceBetweenM, pointInPolygon, type Rings } from './geometry.ts';
import {
  categoryGroups,
  destinationEntries,
  levelEntries,
  openingLevel,
  placeEntries,
  type CategoryGroup,
  type LevelEntry,
  type PlaceEntry,
} from './places.ts';
import {
  partsText,
  routeNotes,
  routeOnLevel,
  stepOnLevel,
  stepViews,
  type StepView,
  type TextPart,
} from './steps.ts';
import { formatDistance, routeSummary, type RouteSummary } from './summary.ts';

// Every decision of the phone page, with no DOM and no map library: a reducer over the events the
// page sees (map loaded or failed, a start, a destination, a way of travelling, a level or a step
// chosen, position asked for, fix received, position failed, wake lock changed) and a view of the
// state at a moment. src/app.ts feeds the events in and draws the view; everything it shows comes
// from here, so it is all unit-tested.
//
// The page holds only the public part of the map, checked (src/core/site.ts), and routes on it
// alone (wayfinding-checked.ts, guarantee 10). The position never leaves this module's caller:
// routes are worked out on the phone.

/** The thresholds the page decides by. */
export const SESSION_LIMITS = Object.freeze({
  /** The current destination and the places to go to after it. */
  maxStops: 5,
  /** With no fix for this long, the dot greys and the page says "No recent position". */
  staleAfterMs: 10_000,
  /** A fix whose accuracy radius is larger than this is "GPS is weak", and never "arrived". */
  weakAccuracyM: 30,
  /** The furthest place the position is described by. */
  nearPlaceM: 30,
  /**
   * A fix whose accuracy radius is larger than this is too rough to use: no route starts from it
   * and it never says "arrived". With Precise Location off, iOS gives a deliberately blurred
   * point with an accuracy of a kilometre or more.
   */
  roughAccuracyM: 50,
  /** "Arrived": within this of the place, and within this of it by the route. */
  arrivedM: 20,
  /**
   * Once "arrived", the page says so until a fix is further than this from the destination.
   * Twice the arrival distance: a phone standing still wanders by 5 to 10 m, so a truck parked
   * about 20 m out is not told arrived, route, arrived, each announced, as its fixes fall either
   * side of the line.
   */
  leaveArrivalM: 40,
  /**
   * A fix less accurate than the one the page decides by (weak after good, rough after weak)
   * does not replace it until this long after it, by the fixes' own times. One borderline fix
   * then does not flip "GPS is weak", the route or "arrived" back and forth; a run of them for
   * longer than this does count. 5 s is about five fixes, and at 20 km/h about 28 m of road.
   */
  keepBetterFixMs: 5_000,
  /**
   * A fix newer than this, when the nearest of a kind is asked for, is where the person is now:
   * live fixes come about once a second, and in 5 s a person walks about 7 m. An older one may be
   * from before the page was put away.
   */
  freshFixMs: 5_000,
  /** The fixes kept for the trail behind the dot, the current one included. */
  trailLength: 6,
  /**
   * Where no place of a kind could be reached from a position, the route finder is asked again
   * from a fix at least this much younger than the one that answer rests on, and not from every
   * fix. A phone gives a fix a second, and each asking is up to 120 routes: on a map at the
   * format's limits with four of a kind out of reach, a quarter of a second of a slow phone's
   * work. So the page is at most this long behind what the route finder gives.
   */
  noneAgainMs: 5_000,
  /**
   * A step-free route is "much longer" than the way with steps when it is at least this many
   * metres longer and at least this many times as long, both (plan section 8).
   */
  muchLongerM: 50,
  muchLongerTimes: 1.5,
});

/** One position from the phone. `at` is in milliseconds on the same clock as `now`. */
export interface Fix {
  readonly lon: number;
  readonly lat: number;
  /** The radius the device reports (GeolocationCoordinates.accuracy), in metres. */
  readonly accuracyM: number;
  readonly at: number;
  /** Degrees clockwise from north, when the phone is moving and says; otherwise absent or null. */
  readonly headingDeg?: number | null;
}

/** Why the position cannot be had. Only `unavailable` and `timeout` can clear by themselves. */
export type PositionFailure = 'denied' | 'unavailable' | 'timeout' | 'unsupported' | 'insecure';

/** Whether the page has asked for the position, and what came of it. */
export type Tracking =
  | 'off'
  /** Asked for; fixes come, or a failure that clears by itself. */
  | 'on'
  | 'denied'
  | 'unsupported'
  | 'insecure';

export type WakeLockState = 'off' | 'held' | 'released' | 'refused' | 'unsupported';

/** How the person travels: the route finder's profiles. */
export type TravelMode = 'walk' | 'step_free' | 'vehicle';

/** Where the route starts, as asked for: a place, or the phone's position. */
export type StartChoice =
  { readonly kind: 'place'; readonly ref: string } | { readonly kind: 'gps' };

/**
 * Where the route starts, as held. The position is taken to be on one outdoor level, fixed when
 * the position is chosen as the start (`gpsLevel`), never the level being looked at.
 */
export type ChosenStart =
  | { readonly kind: 'place'; readonly ref: string }
  | { readonly kind: 'gps'; readonly levelRef: string };

export interface Site {
  readonly checked: CheckedWayfindingMap;
  readonly graph: WayfindingGraphV2;
  readonly levels: readonly LevelEntry[];
  /** Every place of the map: a start may be any of them. */
  readonly places: readonly PlaceEntry[];
  /** The places a person can ask to go to: all but the kiosks. */
  readonly destinations: readonly PlaceEntry[];
  /** The same list without emergency places, which always take priority. */
  readonly stopChoices: readonly PlaceEntry[];
  readonly categories: readonly CategoryGroup[];
  /** The start when none is chosen: the map's kiosk, when it has exactly one. */
  readonly kiosk: PlaceEntry | null;
  /** The level the map opens on. */
  readonly opening: LevelEntry | null;
  /** True when any path is for walking: a map of roads alone has none. */
  readonly walkable: boolean;
  /**
   * True when any path or connector takes vehicles: only then does the page offer a vehicle's
   * route and say what to do before driving.
   */
  readonly drivable: boolean;
  /** The footprints of the public buildings: a position inside one, or touching one, is indoors. */
  readonly buildings: readonly { readonly ref: string; readonly rings: Rings }[];
  /** The outlines of the outdoor levels, with the level each belongs to. */
  readonly outdoorOutlines: readonly { readonly ref: string; readonly rings: Rings }[];
  readonly placeByKey: ReadonlyMap<string, PlaceEntry>;
  readonly levelByKey: ReadonlyMap<string, LevelEntry>;
}

/** What the route on screen is, and where it starts. */
export type RoutePlan =
  /** No destination yet, or no map. */
  | { readonly kind: 'none' }
  /** A destination, but no start. */
  | { readonly kind: 'needs_start' }
  /** A vehicle's route is asked for with no height: it is never given for an unknown height. */
  | { readonly kind: 'needs_height' }
  /** The start is the position, and there is none to use yet and no start place to use instead. */
  | { readonly kind: 'needs_position' }
  /** The position is inside a building and there is no start place to show the route from. */
  | { readonly kind: 'indoors' }
  | {
      readonly kind: 'route';
      readonly from: 'place' | 'position' | 'kiosk';
      /** True when the route starts at the fallback place because the position cannot be used. */
      readonly offMap: boolean;
      /** True when that is because the position is inside a building. */
      readonly indoors: boolean;
      readonly route: WayfindingRouteV2;
      readonly steps: readonly WayfindingStepV2[];
      /**
       * The length of the way with steps between the same ends, set when this is a step-free
       * route much longer than it (`isMuchLonger`).
       */
      readonly withStepsM?: number;
    }
  | {
      readonly kind: 'no_route';
      readonly from: 'place' | 'position' | 'kiosk';
      readonly offMap: boolean;
      readonly indoors: boolean;
      readonly reason: WayfindingNoRouteReasonV2;
      readonly end: 'from' | 'to' | null;
    }
  /** The position is off every path and there is no single kiosk to start from instead. */
  | { readonly kind: 'off_map' }
  | { readonly kind: 'arrived' };

/**
 * "Nearest defibrillator" was pressed: the destination is then worked out here, not chosen.
 *
 * One rule (`withNearest`). An answer rests on three things: what it was worked out from (a place,
 * or a position of the phone), when that position was taken against when the question was last
 * put, both by the phone's clock, and the ways it was worked out for (the way of travelling and
 * what is closed). From these alone:
 * - The place on the page is what the route finder gives from that start for the ways of now.
 *   When the ways change it is worked out again: from a position that can be used now, else from
 *   another start, else from the position of the answer before.
 * - It is sure when it is from a place, or from a good fix taken since the question was last put
 *   (`nearestRests`). From less it may change: the page says so, whatever else it says, and it is
 *   worked out again when a fix comes that says more.
 * - A sure answer stays, whoever moves: a person who walks to one is not sent to another.
 * - With nothing to work it out from, the page names no place and says what it needs.
 * - Where none could be reached from a position, it is worked out again from the fixes that
 *   follow, at most once in `noneAgainMs`: the next position may be past what was in the way.
 * - On foot, the answer says whether the other way (without steps, or with them) leads from the
 *   same start to another place; it is worked out with the answer, and only then.
 *
 * The question is put again when it is pressed, when the position is chosen as the start again,
 * when the position is lost for good, and when the ways change.
 */
export interface NearestAsked {
  readonly kind: WayfindingNearestKind;
  /**
   * A fix dated at or before this, by the phone's clock, is from before the question was last
   * put and does not say where the person is now: the page may have been away for minutes. Null
   * when every fix does. Never compared with the server's time (`fixesCountAfter`).
   */
  readonly after: number | null;
  /**
   * The position the last answer from one was worked out from. Kept while no position can be
   * used, so that the answer can be worked out again for other ways.
   */
  readonly origin: { readonly fix: Fix; readonly levelRef: string } | null;
  /** What the answer on the page was worked out for; null while the page has none. */
  readonly answered: {
    /** The reference of the place it was found from, or null for `origin`. */
    readonly from: string | null;
    readonly travel: string;
    /** None was found, and not all of a great many were tried. */
    readonly cut: boolean;
    /**
     * On foot: from the same start, the nearest by the other way (with steps, or without them)
     * is another place than this one. The page says so, as the kiosk does.
     */
    readonly another: boolean;
  } | null;
}

interface StopEdit {
  readonly message: Parts;
  /** After this edit, focus this place's Remove button, or Add a stop when null. */
  readonly focusRemove: string | null;
  /** Back to one destination: announce the removal without leaving a line above the route. */
  readonly announceOnly?: boolean;
}

export interface SessionState {
  readonly site: Site | null;
  /** True when the map files could not be loaded or have faults: there will be no site. */
  readonly mapFailed: boolean;
  readonly start: ChosenStart | null;
  /**
   * The place a route starts from when the position is the start but cannot be used (none yet,
   * rough, indoors, off every path): the stop just left, the last start place or the one kiosk.
   */
  readonly fallbackRef: string | null;
  /** The destination's reference as the map writes it. */
  readonly destinationRef: string | null;
  /** Stops after the destination, in order. Only the current destination is routed to. */
  readonly laterStopRefs: readonly string[];
  /** The outcome of the last edit to the stops, announced separately from the route. */
  readonly stopEdit: StopEdit | null;
  /** Set while the destination is the nearest of a kind. */
  readonly nearest: NearestAsked | null;
  readonly mode: TravelMode;
  /** The vehicle's height in metres, asked once; null until given. */
  readonly heightM: number | null;
  /** What was wrong with the height when its field was left; null while it is typed. */
  readonly heightFault: HeightFault | null;
  /** The level the map shows, by reference. */
  readonly shownLevel: string | null;
  /** The step highlighted on the map, an index into the route's steps. */
  readonly selectedStep: number | null;
  /** What the shown route was chosen by: when it changes, step 0 and its level are shown. */
  readonly routeKey: string | null;
  /** The start place and the destination of the last route there was (`legOf`): see `canAdvance`. */
  readonly routedLeg: string | null;
  readonly tracking: Tracking;
  /** A failure that may clear by itself (`unavailable`, `timeout`), until the next fix. */
  readonly positionTrouble: 'unavailable' | 'timeout' | null;
  /** The newest fix: the dot, its accuracy circle and its age. */
  readonly fix: Fix | null;
  /** Whether there has been a fix at all: `fix` goes when the permission does. */
  readonly hadFix: boolean;
  /**
   * The fix the route, "arrived" and the accuracy alerts are decided by: the newest, unless it
   * is less accurate than this one and came within `keepBetterFixMs` of it.
   */
  readonly decidingFix: Fix | null;
  /** The last fixes, oldest first, the current one last. */
  readonly trail: readonly Fix[];
  readonly plan: RoutePlan;
  readonly wakeLock: WakeLockState;
  /** The closures the open answer named that have not ended yet (plan 6.4). */
  readonly closures: readonly ClosureWindow[];
  /** What those closures close now: routes go around it. Worked out again as each one ends. */
  readonly closed: ClosedRefs;
}

export type SessionEvent =
  | { readonly type: 'map_loaded'; readonly checked: CheckedWayfindingMap }
  /** The map files could not be read, could not be loaded, or have faults. */
  | { readonly type: 'map_failed' }
  /**
   * `at`, here and below: when it happened by the phone's clock, the one fixes are dated by,
   * where the page knows it. Fixes are judged by it, and never by the server's time.
   */
  | { readonly type: 'start_chosen'; readonly start: StartChoice | null; readonly at?: number }
  | { readonly type: 'destination_chosen'; readonly ref: string | null }
  | { readonly type: 'stop_picker_opened' }
  | { readonly type: 'stop_added'; readonly ref: string }
  | { readonly type: 'stop_removed'; readonly ref: string }
  | { readonly type: 'next_stop'; readonly at: number }
  /** The way to the nearest place of a kind, from the start as it is or will be. */
  | {
      readonly type: 'nearest_chosen';
      readonly kind: WayfindingNearestKind;
      readonly at?: number;
    }
  /** The start and the destination change places (only when `canSwap`). */
  | { readonly type: 'swap_requested' }
  /** `byLink`: the address asked for it, before the visitor saw any other way. */
  | {
      readonly type: 'mode_chosen';
      readonly mode: TravelMode;
      readonly at?: number;
      readonly byLink?: true;
    }
  /** The vehicle's height as typed; null or anything but a usable height clears it. */
  | { readonly type: 'height_set'; readonly heightM: number | null; readonly at?: number }
  /** The height's field was left, with this wrong with what is in it. */
  | { readonly type: 'height_left'; readonly fault: HeightFault | null }
  | { readonly type: 'level_shown'; readonly ref: string }
  | { readonly type: 'step_selected'; readonly index: number | null }
  /** The driver asked for the position (or the page came back and started watching again). */
  | { readonly type: 'tracking_requested' }
  | { readonly type: 'fix_received'; readonly fix: Fix }
  | { readonly type: 'position_failed'; readonly reason: PositionFailure }
  | { readonly type: 'wake_lock_changed'; readonly state: WakeLockState }
  /**
   * The closures in force, from the open answer. `now` is the server's time, which closures are
   * judged by and nothing else is; `at` is the phone's.
   */
  | {
      readonly type: 'closures_set';
      readonly closures: readonly ClosureWindow[];
      readonly now: number;
      readonly at?: number;
    }
  /** Time has passed: a closure whose end has come stops closing its paths. */
  | { readonly type: 'closures_checked'; readonly now: number; readonly at?: number };

export const INITIAL_SESSION: SessionState = Object.freeze<SessionState>({
  site: null,
  mapFailed: false,
  start: null,
  fallbackRef: null,
  destinationRef: null,
  laterStopRefs: [],
  stopEdit: null,
  nearest: null,
  mode: 'walk',
  heightM: null,
  heightFault: null,
  shownLevel: null,
  selectedStep: null,
  routeKey: null,
  routedLeg: null,
  tracking: 'off',
  positionTrouble: null,
  fix: null,
  hadFix: false,
  decidingFix: null,
  trail: [],
  plan: { kind: 'none' },
  wakeLock: 'off',
  closures: [],
  closed: NO_CLOSED,
});

/** The site of a checked public map: its graph, levels, places and categories. */
export function siteOf(checked: CheckedWayfindingMap): Site {
  const levels = levelEntries(checked.map);
  const places = placeEntries(checked.map, levels);
  const kiosks = places.filter((place) => place.kind === 'kiosk');
  const destinations = destinationEntries(places);
  return {
    checked,
    graph: buildWayfindingGraphV2(checked),
    levels,
    places,
    destinations,
    stopChoices: destinations.filter((place) => !isWayfindingEmergencyKind(place.kind)),
    categories: categoryGroups(destinations),
    kiosk: kiosks.length === 1 ? (kiosks[0] ?? null) : null,
    opening: openingLevel(levels),
    walkable: checked.map.paths.features.some(({ properties }) => properties.modes !== 'vehicle'),
    drivable:
      checked.map.paths.features.some(({ properties }) => properties.modes !== 'walk') ||
      checked.map.connectors.features.some(({ properties }) => properties.modes !== 'walk'),
    buildings: checked.map.buildings.features.map(({ geometry, properties }) => ({
      ref: properties.ref,
      rings: geometry.coordinates,
    })),
    outdoorOutlines: checked.map.levels.features.flatMap(({ geometry, properties }) =>
      properties.outdoor ? [{ ref: properties.ref, rings: geometry.coordinates }] : [],
    ),
    placeByKey: new Map(places.map((place) => [wayfindingRefKey(place.ref), place])),
    levelByKey: new Map(levels.map((level) => [wayfindingRefKey(level.ref), level])),
  };
}

/** A place of the site by reference (capitals ignored, as the map compares them), or null. */
export function placeOf(site: Site | null, ref: string | null): PlaceEntry | null {
  return ref === null ? null : (site?.placeByKey.get(wayfindingRefKey(ref)) ?? null);
}

function levelOf(site: Site | null, ref: string | null): LevelEntry | null {
  return ref === null ? null : (site?.levelByKey.get(wayfindingRefKey(ref)) ?? null);
}

/**
 * The level the phone's position is taken to be on, fixed when the position is chosen as the
 * start: the outdoor level of ordinal 0 if there is one, else the lowest outdoor level; never the
 * level being looked at. Null when no level is outdoors.
 */
export function gpsLevel(site: Site): LevelEntry | null {
  return (
    site.levels.find((level) => level.outdoor && level.ordinal === 0) ??
    site.levels.find((level) => level.outdoor) ??
    null
  );
}

/**
 * True when the fix's centre lies inside the footprint of a public building (plan 6.4): no
 * margin, so a truck against a wall is still outdoors; accuracy is for the weak and rough rules
 * and the arrival test. The building the position's own level belongs to (an open roof deck that
 * is the only outdoor level) is left out, so GPS works on the deck. A hidden building is not in
 * the public map, so a fix inside one counts as outdoors, by design.
 */
export function isIndoors(site: Site, fix: Fix, levelRef: string | null = null): boolean {
  const own = levelOf(site, levelRef)?.buildingRef ?? null;
  const here: [number, number] = [fix.lon, fix.lat];
  return site.buildings.some(
    (building) =>
      (own === null || wayfindingRefKey(building.ref) !== wayfindingRefKey(own)) &&
      pointInPolygon(here, building.rings),
  );
}

/** How many outdoor levels lie over this point (a roof deck over a yard makes two). */
export function outdoorLevelsUnder(site: Site, lon: number, lat: number): number {
  return site.outdoorOutlines.filter(({ rings }) => pointInPolygon([lon, lat], rings)).length;
}

function isUsableFix(fix: Fix): boolean {
  return (
    Number.isFinite(fix.lon) &&
    Number.isFinite(fix.lat) &&
    Math.abs(fix.lon) <= 180 &&
    Math.abs(fix.lat) <= 90 &&
    Number.isFinite(fix.at) &&
    Number.isFinite(fix.accuracyM) &&
    fix.accuracyM >= 0
  );
}

/** True when the fix is too rough to route from or to arrive by (`roughAccuracyM`). */
export function isRoughFix(fix: Fix): boolean {
  return fix.accuracyM > SESSION_LIMITS.roughAccuracyM;
}

/** 0: good enough to arrive by; 1: weak, routed from; 2: rough, not used. */
function qualityOf(fix: Fix): 0 | 1 | 2 {
  if (isRoughFix(fix)) return 2;
  return fix.accuracyM > SESSION_LIMITS.weakAccuracyM ? 1 : 0;
}

/** The fix to decide by once `fix` has come: see `SessionState.decidingFix`. */
function decidingFixAfter(deciding: Fix | null, fix: Fix): Fix {
  const worse = deciding !== null && qualityOf(fix) > qualityOf(deciding);
  return worse && fix.at - deciding.at <= SESSION_LIMITS.keepBetterFixMs ? deciding : fix;
}

/**
 * Whether the page says "arrived", from the distances of a fix to the destination: `straightM`
 * the straight distance to the place or to its door (its point on the path), whichever is nearer,
 * `byRouteM` the route from the fix. Arriving needs both
 * within `arrivedM` (a place 15 m away through a wall may be 200 m away by the route); staying
 * arrived needs only `straightM` within `leaveArrivalM`.
 */
export function isArrival(
  distances: { readonly straightM: number; readonly byRouteM: () => number },
  wasArrived: boolean,
): boolean {
  if (wasArrived) return distances.straightM <= SESSION_LIMITS.leaveArrivalM;
  return (
    distances.straightM <= SESSION_LIMITS.arrivedM &&
    distances.byRouteM() <= SESSION_LIMITS.arrivedM
  );
}

/** Nothing typed, no number, or a height this map has no routes for. */
export type HeightFault = 'blank' | 'malformed' | 'range';

/** No vehicle is lower than this: a height under it was probably not typed in metres. */
export const MIN_VEHICLE_HEIGHT_M = 1.5;

/** A usable vehicle height: a finite number from `MIN_VEHICLE_HEIGHT_M` up to the format's limit. */
export function usableHeight(heightM: number | null): number | null {
  return heightM !== null &&
    Number.isFinite(heightM) &&
    heightM >= MIN_VEHICLE_HEIGHT_M &&
    heightM <= WAYFINDING_V2_LIMITS.maxHeightM
    ? heightM
    : null;
}

/**
 * A height as typed: "4.2", "4,2" or " 4.20 " in metres, or null for empty text, zero and
 * anything that is not a plain decimal number (no units, no exponent). Whether it is a usable
 * height is for `usableHeight`.
 */
export function parseHeightText(text: string): number | null {
  const plain = text.trim().replace(',', '.');
  if (!/^\d{1,2}(?:\.\d{1,3})?$|^\.\d{1,3}$/.test(plain)) return null;
  const value = Number(plain);
  return value > 0 ? value : null;
}

/** What is wrong with a height as typed; null for one that is used. */
export function heightFault(text: string): HeightFault | null {
  if (text.trim() === '') return 'blank';
  if (usableHeight(parseHeightText(text)) !== null) return null;
  const digits = text.trim().replace(',', '.');
  return /^\d*\.?\d+$/.test(digits) && usableHeight(Number(digits)) === null
    ? 'range'
    : 'malformed';
}

function profileOf(mode: TravelMode, heightM: number | null): WayfindingProfileV2 | null {
  if (mode === 'vehicle') {
    const height = usableHeight(heightM);
    return height === null ? null : { kind: 'vehicle', heightM: height };
  }
  return { kind: mode };
}

/** Whether a step-free route of this length is much longer than the way with steps. */
export function isMuchLonger(stepFreeM: number, withStepsM: number): boolean {
  return (
    stepFreeM - withStepsM >= SESSION_LIMITS.muchLongerM &&
    stepFreeM >= withStepsM * SESSION_LIMITS.muchLongerTimes
  );
}

type Planned = Extract<RoutePlan, { kind: 'route' | 'no_route' }> | 'off_map';

/** Finds the route and, when there is one, its steps; or says why there is none. */
function routeBetween(
  site: Site,
  from: WayfindingEndV2,
  to: PlaceEntry,
  profile: WayfindingProfileV2,
  origin: 'place' | 'position' | 'kiosk',
  flags: { readonly offMap: boolean; readonly indoors: boolean } = {
    offMap: false,
    indoors: false,
  },
  closed: ClosedRefs = NO_CLOSED,
): Planned {
  const find = (by: WayfindingProfileV2) =>
    findWayfindingRouteV2(site.graph, {
      from,
      to: { kind: 'place', ref: to.ref },
      profile: by,
      audience: 'public',
      closed,
    });
  const found = find(profile);
  if (found.kind === 'route') {
    // Without steps: the way with them between the same ends, to say when this is much longer.
    const withSteps = profile.kind === 'step_free' ? find({ kind: 'walk' }) : null;
    return {
      kind: 'route',
      from: origin,
      ...flags,
      route: found,
      steps: describeWayfindingRouteV2(found, site.graph),
      ...(withSteps?.kind === 'route' && isMuchLonger(found.lengthM, withSteps.lengthM)
        ? { withStepsM: withSteps.lengthM }
        : {}),
    };
  }
  if (found.reason === 'off_map' && found.end === 'from') return 'off_map';
  return { kind: 'no_route', from: origin, ...flags, reason: found.reason, end: found.end };
}

const placeEnd = (place: PlaceEntry): WayfindingEndV2 => ({ kind: 'place', ref: place.ref });

/**
 * Works out the route for the state's start, destination, way of travelling and deciding fix. A
 * rough fix is not used: the route starts at the kiosk, or waits for a better fix. A weak fix
 * routes but never arrives. `wasArrived`: the plan before this one, for the same destination,
 * was "arrived".
 */
export function planRoute(
  state: Pick<
    SessionState,
    'site' | 'start' | 'fallbackRef' | 'destinationRef' | 'mode' | 'heightM' | 'decidingFix'
  > & { readonly closed?: ClosedRefs },
  wasArrived = false,
): RoutePlan {
  const { site } = state;
  const closed = state.closed ?? NO_CLOSED;
  const destination = placeOf(site, state.destinationRef);
  if (site === null || destination === null) return { kind: 'none' };
  const profile = profileOf(state.mode, state.heightM);
  if (profile === null) return { kind: 'needs_height' };
  const start = state.start;
  if (start === null) return { kind: 'needs_start' };
  const done = (planned: Planned): RoutePlan =>
    planned === 'off_map' ? { kind: 'off_map' } : planned;

  if (start.kind === 'place') {
    const origin = placeOf(site, start.ref);
    return origin === null
      ? { kind: 'needs_start' }
      : done(
          routeBetween(site, placeEnd(origin), destination, profile, 'place', undefined, closed),
        );
  }

  // The phone's position, on the outdoor level fixed when it was chosen.
  const level = levelOf(site, start.levelRef);
  const fix =
    state.decidingFix !== null && !isRoughFix(state.decidingFix) ? state.decidingFix : null;
  const fallback = placeOf(site, state.fallbackRef);
  const fromFallback = (offMap: boolean, indoors: boolean): RoutePlan | null =>
    fallback === null
      ? null
      : done(
          routeBetween(
            site,
            placeEnd(fallback),
            destination,
            profile,
            'kiosk',
            { offMap, indoors },
            closed,
          ),
        );
  if (fix === null || level === null) {
    return fromFallback(false, false) ?? { kind: 'needs_position' };
  }
  // GPS is no use inside a building: the route is shown from the start place, to follow by steps.
  if (isIndoors(site, fix, level.ref)) return fromFallback(true, true) ?? { kind: 'indoors' };
  const position = positionEnd(fix, level.ref);
  const placeM = distanceBetweenM([fix.lon, fix.lat], [destination.lon, destination.lat]);
  if (
    fix.accuracyM <= SESSION_LIMITS.weakAccuracyM &&
    wayfindingRefKey(destination.levelRef) === wayfindingRefKey(level.ref) &&
    // With two outdoor levels over the place (a roof deck), a position cannot say which it is on.
    outdoorLevelsUnder(site, destination.lon, destination.lat) <= 1 &&
    // The place's door is within the snap distance of it: nearer than this, ask the route finder.
    placeM <= SESSION_LIMITS.leaveArrivalM + WAYFINDING_PLACE_SNAP_M
  ) {
    // By the route from the fix, wherever it is: the fix is near a path the checker put within
    // 50 m of the place.
    const found = findWayfindingRouteV2(site.graph, {
      from: position,
      to: { kind: 'place', ref: destination.ref },
      profile,
      audience: 'public',
      closed,
      offMapM: WAYFINDING_V2_ROUTING.maxOffMapM,
    });
    const route = found.kind === 'route' ? found : null;
    // Near the place itself or near its door (its point on the path), whichever is nearer.
    const straightM = Math.min(
      placeM,
      route === null
        ? Number.POSITIVE_INFINITY
        : distanceBetweenM([fix.lon, fix.lat], route.end.point),
    );
    if (
      isArrival(
        { straightM, byRouteM: () => route?.lengthM ?? Number.POSITIVE_INFINITY },
        wasArrived,
      )
    ) {
      return { kind: 'arrived' };
    }
  }
  const fromPosition = routeBetween(
    site,
    position,
    destination,
    profile,
    'position',
    undefined,
    closed,
  );
  if (fromPosition !== 'off_map') return fromPosition;
  return fromFallback(true, false) ?? { kind: 'off_map' };
}

/**
 * What a route is chosen by: the start as chosen, the destination and the way of travelling. When
 * it changes, the first step and its level are shown; a fix coming or going, or a height typed,
 * does not move the map from the level the person chose.
 */
function routeKeyOf(state: SessionState): string {
  const start = state.start?.kind === 'place' ? state.start.ref : 'gps';
  return [start, state.destinationRef, state.mode].join('|');
}

/**
 * The state after a plan: a route that was not the one on screen shows its first step, on that
 * step's level; the selected step stays within the steps; a plan with no route selects none.
 */
function settle(state: SessionState): SessionState {
  const plan = state.plan;
  if (plan.kind !== 'route') {
    return state.selectedStep === null ? state : { ...state, selectedStep: null };
  }
  const key = routeKeyOf(state);
  if (key !== state.routeKey) {
    const first = plan.steps[0]?.level.ref ?? plan.route.legs[0]?.level.ref ?? state.shownLevel;
    return {
      ...state,
      routeKey: key,
      selectedStep: plan.steps.length > 0 ? 0 : null,
      shownLevel: first,
    };
  }
  const last = plan.steps.length - 1;
  return state.selectedStep !== null && state.selectedStep > last
    ? { ...state, selectedStep: last < 0 ? null : last }
    : state;
}

/** The phone's position as a start, on the level it was taken to be on. */
const positionEnd = (fix: Fix, levelRef: string): WayfindingEndV2 => ({
  kind: 'position',
  level: levelRef,
  lon: fix.lon,
  lat: fix.lat,
  accuracyM: fix.accuracyM,
  headingDeg: fix.headingDeg ?? null,
});

/**
 * What an answer from a position rests on, least sure first: a fix from before the question was
 * last put, a weak fix since, or a good fix since, which is where the person is.
 */
export type NearestRests = 'earlier' | 'weak' | 'good';
const RESTS_ORDER: readonly NearestRests[] = ['earlier', 'weak', 'good'];

function restsOn(fix: Fix, after: number | null): NearestRests {
  if (after !== null && fix.at <= after) return 'earlier';
  return qualityOf(fix) === 0 ? 'good' : 'weak';
}

/**
 * What the answer on the page rests on, when it is from a position; null when it is from a place
 * or the page has none. The one place that says how sure an answer is.
 */
export function nearestRests(nearest: NearestAsked | null): NearestRests | null {
  if (nearest === null || nearest.answered?.from !== null || nearest.origin === null) return null;
  return restsOn(nearest.origin.fix, nearest.after);
}

/**
 * `NearestAsked.after` for a question put at `at`, by the phone's clock: a fix of the last
 * `freshFixMs` before it counts as where the person is. Where the time is not known, no fix that
 * is here already counts. A fix dated after `at` is from a clock that was set back since: it is
 * not fresh for that, and none up to its time counts.
 */
function fixesCountAfter(state: SessionState, at: number | undefined): number | null {
  const newest = Math.max(state.fix?.at ?? -Infinity, state.nearest?.origin?.fix.at ?? -Infinity);
  if (at === undefined || newest > at) return Number.isFinite(newest) ? newest : null;
  return at - SESSION_LIMITS.freshFixMs;
}

/** The way of travelling and what is closed, as one text: what an answer is worked out for. */
const waysOf = (state: Pick<SessionState, 'mode' | 'heightM' | 'closed'>): string =>
  JSON.stringify([profileOf(state.mode, state.heightM), state.closed]);

/**
 * `changed` after an event at `at` (the phone's clock) that may have changed the ways: when it
 * did, the question of the nearest is put again, so its answer for the new ways is sure only
 * from a fix from then on.
 */
function withWaysOf(changed: SessionState, before: SessionState, at: number | undefined) {
  return changed.nearest === null || waysOf(changed) === waysOf(before)
    ? changed
    : { ...changed, nearest: { ...changed.nearest, after: fixesCountAfter(before, at) } };
}

/** The state with the nearest place asked for as its destination: the rule of `NearestAsked`. */
function withNearest(state: SessionState): SessionState {
  const { site, nearest, start } = state;
  if (site === null || nearest === null) return state;
  const { kind, after, origin, answered } = nearest;
  const profile = profileOf(state.mode, state.heightM);
  const travel = waysOf(state);
  // No place is named. The position of the answer before is kept for the ways to come.
  const none = { ...state, destinationRef: null, nearest: { ...nearest, answered: null } };
  if (start === null || profile === null) return none;
  const find = (from: WayfindingEndV2, by: WayfindingProfileV2 = profile) =>
    nearestWayfindingEmergency(site.graph, { kind, from, profile: by, closed: state.closed });
  /** On foot, the way that is not this one: without steps, or with them. */
  const otherWay: WayfindingProfileV2 | null =
    profile.kind === 'vehicle' ? null : { kind: profile.kind === 'walk' ? 'step_free' : 'walk' };
  const found = (
    end: WayfindingEndV2,
    { ref, cut }: WayfindingNearest,
    from: string | null,
    position: NearestAsked['origin'],
  ): SessionState => {
    const other = ref === null || otherWay === null ? null : find(end, otherWay).ref;
    const another = other !== null && other !== ref;
    return {
      ...state,
      destinationRef: ref,
      nearest: {
        kind,
        after,
        origin: position,
        answered: { from, travel, cut: cut === true, another },
      },
    };
  };
  /** The answer from a position, for the ways of now; null where no path is near it. */
  const fromPosition = (position: NonNullable<NearestAsked['origin']>): SessionState | null => {
    const end = positionEnd(position.fix, position.levelRef);
    const nearestThere = find(end);
    return nearestThere.offMap ? null : found(end, nearestThere, null, position);
  };
  if (start.kind === 'gps') {
    // The answer on the page is from a position, for the ways of now.
    const stands = answered?.from === null && answered.travel === travel && origin !== null;
    // A place found from a position stays until a fix says more than the one it rests on: the
    // next fix, a rough one or none changes nothing. Where none could be reached, the next
    // position may be past what was in the way.
    const have =
      stands && state.destinationRef !== null
        ? RESTS_ORDER.indexOf(restsOn(origin.fix, after))
        : -1;
    const fix = state.decidingFix;
    if (fix !== null && !isRoughFix(fix) && !isIndoors(site, fix, start.levelRef)) {
      // Where none could be reached, the next position may be past what was in the way: it is
      // asked again, but not with every fix (one a second, each asking up to 120 routes). The
      // answer stands for `noneAgainMs` after the fix it rests on, by the phone's clock, and
      // never by how near the new fix is: nine metres can be the other side of a closed door.
      if (
        stands &&
        state.destinationRef === null &&
        fix.at >= origin.fix.at &&
        fix.at - origin.fix.at < SESSION_LIMITS.noneAgainMs
      ) {
        return state;
      }
      if (RESTS_ORDER.indexOf(restsOn(fix, after)) > have) {
        const here = fromPosition({ fix, levelRef: start.levelRef });
        if (here !== null) return here;
      }
    }
    if (stands && state.destinationRef !== null) return state;
  }
  // Another start: the place chosen, or with a position that cannot be used the start before it.
  const place = placeOf(site, start.kind === 'place' ? start.ref : state.fallbackRef);
  if (place !== null) {
    if (answered?.from === place.ref && answered.travel === travel) return state;
    const end = placeEnd(place);
    return found(end, find(end), place.ref, start.kind === 'place' ? null : origin);
  }
  // Nothing else to start from: the position of the answer before, for the ways of now. Where
  // that fix is from before the question was last put, the page says that it may change.
  return (origin === null ? null : fromPosition(origin)) ?? none;
}

/**
 * Whether the person has said where they want to go: a place, or the nearest of a kind that is
 * still to be found. False once it is known that none can be reached.
 */
export function destinationAsked(state: Pick<SessionState, 'destinationRef' | 'nearest'>): boolean {
  return state.destinationRef !== null || state.nearest?.answered === null;
}

/** The trip to the current stop, from the last place known as its start, by any way of travelling. */
const legOf = ({ fallbackRef, destinationRef }: SessionState): string =>
  `${fallbackRef ?? ''}|${destinationRef ?? ''}`;

/** The state with its plan worked out again; "arrived" holds only for the same destination. */
function withPlan(changed: SessionState, before: SessionState): SessionState {
  const state = withNearest(changed);
  const wasArrived =
    before.plan.kind === 'arrived' && before.destinationRef === state.destinationRef;
  const plan = planRoute(state, wasArrived);
  const routed = plan.kind === 'route' || plan.kind === 'arrived';
  return settle({ ...state, plan, routedLeg: routed ? legOf(state) : state.routedLeg });
}

/**
 * A failure that may clear by itself is shown until the next fix. One that cannot (permission
 * denied, no geolocation, not a secure page) ends tracking and forgets the fixes, so the route
 * goes back to the kiosk start, if there is one, instead of following a position that is gone.
 * The nearest of a kind is then asked again: from that start, else from its last position.
 */
function positionFailed(state: SessionState, reason: PositionFailure): SessionState {
  switch (reason) {
    case 'unavailable':
    case 'timeout':
      return { ...state, positionTrouble: reason };
    case 'denied':
    case 'unsupported':
    case 'insecure':
      return withPlan(
        {
          ...state,
          tracking: reason,
          positionTrouble: null,
          fix: null,
          decidingFix: null,
          trail: [],
          // The question is put again: no fix from before this counts as where the person is.
          nearest:
            state.nearest === null
              ? null
              : { ...state.nearest, after: fixesCountAfter(state, undefined), answered: null },
        },
        state,
      );
  }
}

/**
 * Whether the start and the destination can change places: there is a map, at least one of them
 * is chosen, the start is a place and not the position (a route never ends at the position), and
 * that place is one a person can ask to go to (a kiosk is a start only).
 */
export function canSwap(state: SessionState): boolean {
  if (state.site === null || state.laterStopRefs.length > 0) return false;
  if (state.start?.kind === 'gps') return false;
  if (state.start === null) return state.destinationRef !== null;
  const startKey = wayfindingRefKey(state.start.ref);
  return state.site.destinations.some((place) => wayfindingRefKey(place.ref) === startKey);
}

function canAddStop(state: SessionState): boolean {
  const current = placeOf(state.site, state.destinationRef);
  return (
    current !== null &&
    !isWayfindingEmergencyKind(current.kind) &&
    state.laterStopRefs.length + 1 < SESSION_LIMITS.maxStops
  );
}

/**
 * Whether the visitor may be at the current stop, so that the next leg can start there: there is a
 * route to it, or there was one from this start before the way of travelling or a fix took it
 * away; or the phone's position is the start, has come at least once and cannot be used now.
 */
function canAdvance(state: SessionState): boolean {
  if (state.laterStopRefs.length === 0) return false;
  switch (state.plan.kind) {
    case 'route':
    case 'arrived':
    case 'indoors':
    case 'off_map':
      return true;
    case 'needs_position':
      return state.hadFix;
    case 'no_route':
      return state.routedLeg === legOf(state);
    case 'none':
    case 'needs_start':
    case 'needs_height':
      return false;
  }
}

export function reduceSession(state: SessionState, event: SessionEvent): SessionState {
  switch (event.type) {
    case 'map_loaded': {
      const site = siteOf(event.checked);
      const start: ChosenStart | null =
        site.kiosk === null ? null : { kind: 'place', ref: site.kiosk.ref };
      return withPlan(
        {
          ...state,
          site,
          mapFailed: false,
          start,
          fallbackRef: site.kiosk?.ref ?? null,
          destinationRef: null,
          laterStopRefs: [],
          stopEdit: null,
          nearest: null,
          heightFault: null,
          // A map of roads alone has no path to walk: it opens on the vehicle's route.
          mode: site.walkable ? 'walk' : 'vehicle',
          shownLevel: site.opening?.ref ?? null,
          selectedStep: null,
          routeKey: null,
          routedLeg: null,
        },
        state,
      );
    }
    case 'map_failed':
      return state.site === null ? { ...state, mapFailed: true } : state;
    case 'start_chosen': {
      if (state.site === null) return state;
      if (event.start === null) return withPlan({ ...state, start: null }, state);
      if (event.start.kind === 'gps') {
        // Only a map with an outdoor level has a position to start from; the position is taken
        // to be on that level, whichever level is looked at afterwards.
        const level = gpsLevel(state.site);
        if (level === null) return state;
        // The map shows the level the position is on: the map opens indoors (openingLevel),
        // where the dot is never drawn.
        // The nearest of a kind is asked again, and waits for a fix from now on to stay.
        const nearest =
          state.nearest === null
            ? null
            : { ...state.nearest, after: fixesCountAfter(state, event.at), answered: null };
        return withPlan(
          {
            ...state,
            start: { kind: 'gps', levelRef: level.ref },
            shownLevel: level.ref,
            nearest,
          },
          state,
        );
      }
      const origin = placeOf(state.site, event.start.ref);
      return origin === null
        ? state
        : withPlan(
            { ...state, start: { kind: 'place', ref: origin.ref }, fallbackRef: origin.ref },
            state,
          );
    }
    case 'stop_picker_opened':
      // The same refusal on a second attempt must be heard again.
      return state.stopEdit === null ? state : { ...state, stopEdit: null };
    case 'stop_added':
    case 'destination_chosen': {
      if (event.ref === null)
        return withPlan(
          { ...state, destinationRef: null, nearest: null, laterStopRefs: [], stopEdit: null },
          state,
        );
      const chosen = placeOf(state.site, event.ref);
      if (chosen === null || chosen.kind === 'kiosk') return state;
      const emergency = isWayfindingEmergencyKind(chosen.kind);
      // A tap on an emergency place always goes there, even while adding a stop.
      if (event.type === 'stop_added' && !emergency) {
        if (!canAddStop(state)) return state;
        if (chosen.ref === state.destinationRef || state.laterStopRefs.includes(chosen.ref))
          return {
            ...state,
            stopEdit: { message: P(N(chosen.name), ' is already a stop.'), focusRemove: null },
          };
        const laterStopRefs = [...state.laterStopRefs, chosen.ref];
        return {
          ...state,
          laterStopRefs,
          stopEdit: {
            message: P('Added ', N(chosen.name), '.'),
            focusRemove: laterStopRefs.length + 1 === SESSION_LIMITS.maxStops ? chosen.ref : null,
          },
        };
      }
      return withPlan(
        {
          ...state,
          destinationRef: chosen.ref,
          nearest: null,
          laterStopRefs: emergency ? [] : state.laterStopRefs.filter((ref) => ref !== chosen.ref),
          stopEdit: null,
        },
        state,
      );
    }
    case 'stop_removed': {
      const removed = placeOf(state.site, event.ref);
      const [next, ...rest] = state.laterStopRefs;
      if (next === undefined || removed === null) return state;
      const index = [state.destinationRef, ...state.laterStopRefs].indexOf(removed.ref);
      if (index === -1) return state;
      const stopEdit = {
        message: P('Removed ', N(removed.name), '.'),
        focusRemove: rest.length === 0 ? null : (state.laterStopRefs[index] ?? null),
        announceOnly: rest.length === 0,
      };
      if (removed.ref === state.destinationRef)
        return withPlan({ ...state, destinationRef: next, laterStopRefs: rest, stopEdit }, state);
      return {
        ...state,
        laterStopRefs: state.laterStopRefs.filter((ref) => ref !== removed.ref),
        stopEdit,
      };
    }
    case 'next_stop': {
      const left = state.destinationRef;
      const [next, ...rest] = state.laterStopRefs;
      if (left === null || next === undefined || !canAdvance(state)) return state;
      // GPS may have stopped at the entrance. Keep watching on the same level, but start at
      // the stop just left until a usable fix comes.
      const stale = state.fix !== null && isStale(state.fix, event.at);
      return withPlan(
        {
          ...state,
          start: state.start?.kind === 'place' ? { kind: 'place', ref: left } : state.start,
          fallbackRef: left,
          ...(stale ? { fix: null, decidingFix: null, trail: [] } : {}),
          destinationRef: next,
          laterStopRefs: rest,
          stopEdit: null,
        },
        state,
      );
    }
    case 'nearest_chosen':
      return withPlan(
        {
          ...state,
          laterStopRefs: [],
          stopEdit: null,
          // A place chosen by its name is no answer to it; the last position is still a start.
          nearest: {
            kind: event.kind,
            after: fixesCountAfter(state, event.at),
            origin: state.nearest?.origin ?? null,
            answered: null,
          },
          // On foot, wherever the map has a path to walk; "Avoid steps" stays on.
          mode: state.mode === 'vehicle' && state.site?.walkable === true ? 'walk' : state.mode,
        },
        state,
      );
    case 'swap_requested': {
      if (!canSwap(state)) return state;
      const from = state.start?.kind === 'place' ? state.start.ref : null;
      const to = state.destinationRef;
      return withPlan(
        {
          ...state,
          start: to === null ? null : { kind: 'place', ref: to },
          fallbackRef: to ?? state.fallbackRef,
          destinationRef: from,
          stopEdit: null,
          nearest: null,
        },
        state,
      );
    }
    case 'mode_chosen': {
      if (event.mode === state.mode) return state;
      const routedLeg = event.byLink === true ? null : state.routedLeg;
      // A route that comes with the change shows its first step, also when it was there before.
      const changed = withPlan(
        withWaysOf({ ...state, mode: event.mode, routedLeg, routeKey: null }, state, event.at),
        state,
      );
      // None came: a fix that brings the same one back later does not move the map.
      return changed.plan.kind === 'route' ? changed : { ...changed, routeKey: state.routeKey };
    }
    case 'height_left':
      return { ...state, heightFault: event.fault };
    case 'height_set': {
      const heightM = usableHeight(event.heightM);
      return heightM === state.heightM && state.heightFault === null
        ? state
        : withPlan(withWaysOf({ ...state, heightM, heightFault: null }, state, event.at), state);
    }
    case 'level_shown': {
      const level = levelOf(state.site, event.ref);
      if (level === null || level.ref === state.shownLevel) return state;
      // Looking at another level changes what is drawn, not where the position is taken to be.
      return { ...state, shownLevel: level.ref };
    }
    case 'step_selected': {
      const plan = state.plan;
      if (plan.kind !== 'route') return state;
      if (event.index === null) return { ...state, selectedStep: null };
      const step = plan.steps[event.index];
      if (step === undefined) return state;
      return { ...state, selectedStep: event.index, shownLevel: step.level.ref };
    }
    case 'tracking_requested': {
      // Asked for the first time with no route on screen, the map moves to the level the
      // position is drawn on. Asked again (the page coming back) or with a route shown, the
      // level stays where the person or the route put it.
      const level =
        state.tracking !== 'on' && state.plan.kind !== 'route' && state.site !== null
          ? gpsLevel(state.site)
          : null;
      return {
        ...state,
        tracking: 'on',
        positionTrouble: null,
        shownLevel: level?.ref ?? state.shownLevel,
      };
    }
    case 'fix_received': {
      if (!isUsableFix(event.fix)) return state;
      // A fix older than the newest one came late (or from a clock that went back): dropped.
      if (state.fix !== null && event.fix.at < state.fix.at) return state;
      const trail = [...state.trail, event.fix].slice(-SESSION_LIMITS.trailLength);
      return withPlan(
        {
          ...state,
          tracking: 'on',
          positionTrouble: null,
          fix: event.fix,
          hadFix: true,
          decidingFix: decidingFixAfter(state.decidingFix, event.fix),
          trail,
        },
        state,
      );
    }
    case 'position_failed':
      return positionFailed(state, event.reason);
    case 'wake_lock_changed':
      return { ...state, wakeLock: event.state };
    case 'closures_set':
      return withClosures(state, event.closures, event.now, event.at);
    case 'closures_checked':
      return withClosures(state, state.closures, event.now, event.at);
  }
}

/**
 * The state with the closures still in force at `now` (an ended one is dropped), and its route
 * worked out again when what they close has changed.
 */
function withClosures(
  state: SessionState,
  closures: readonly ClosureWindow[],
  now: number,
  at: number | undefined,
): SessionState {
  const live = inForce(closures, now);
  const closed = closedAt(live, now);
  if (live.length === state.closures.length && sameClosed(closed, state.closed)) {
    return live.every((window, index) => window === state.closures[index])
      ? state
      : { ...state, closures: live };
  }
  // `now` is the server's time: fixes are judged by the phone's, `at`.
  return withPlan(withWaysOf({ ...state, closures: live, closed }, state, at), state);
}

// ---------------------------------------------------------------------------------------------
// The view: what the page shows at the moment `now`.

/** The position dot. */
export interface MarkerView {
  readonly lon: number;
  readonly lat: number;
  readonly accuracyM: number;
  /** No fix for `staleAfterMs`: the dot is grey. */
  readonly stale: boolean;
  /** Inside a building, or touching one: the dot is grey, the position is not used. */
  readonly indoors: boolean;
}

/** What the map draws of the route and the chosen step, on the level it shows. */
export interface LevelDrawing {
  /** The route's legs on this level. */
  readonly routeLines: readonly (readonly WayfindingCoordinate[])[];
  /** Where the route leaves or reaches this level by a lift, stairs and so on. */
  readonly changePoints: readonly WayfindingCoordinate[];
  /** The selected step's line (one point for a step that covers no line), when it is on this level. */
  readonly step: {
    readonly line: readonly WayfindingCoordinate[];
    readonly point: WayfindingCoordinate;
  } | null;
}

export interface SessionView {
  /** The main line, announced to screen readers when it changes. */
  readonly status: string;
  /** The same line as parts, our words and the map's names apart; the page shows these. */
  readonly statusParts: readonly TextPart[];
  /** A second line under it, announced with it; null when there is nothing to add. */
  readonly statusDetail: string | null;
  readonly statusDetailParts: readonly TextPart[] | null;
  /**
   * The length of the route on screen, `152 m`, or null. Not announced: it changes with almost
   * every fix, and would drown out the position alerts.
   */
  readonly routeLength: string | null;
  /** How far, about how long and whether there are steps, for the same route; null with none. */
  readonly summary: RouteSummary | null;
  /**
   * Under the summary of a step-free route much longer than the way with steps, that way's
   * length: `With steps it is 26 m.`; null otherwise. Not announced, as the route's length is not.
   */
  readonly withSteps: string | null;
  /** True when the start and the destination can change places. */
  readonly canSwap: boolean;
  readonly canAddStop: boolean;
  readonly canAdvance: boolean;
  /** The numbered list, empty for a single destination. */
  readonly stops: readonly { ref: string; name: string; current: boolean }[];
  /** How many follow. Kept out of the live region that announces the route. */
  readonly stopNote: string | null;
  readonly stopEdit: StopEdit | null;
  /** A problem with the position, announced when it changes; null when there is none. */
  readonly positionAlert: string | null;
  /** Accuracy and age of the last fix. Not announced: it changes every second. */
  readonly positionDetail: string | null;
  /** What is wrong with the vehicle's height, for its field; null when nothing is. */
  readonly heightError: string | null;
  /**
   * Where the dot is, by the nearest place of the level on screen, as parts; null with no dot, a
   * poor position or no place near. Not announced: it changes as the visitor walks.
   */
  readonly positionNear: readonly TextPart[] | null;
  /** What the wake lock means for the screen, once the position is asked for. */
  readonly wakeLockNote: string | null;
  readonly startRef: string | null;
  /** What the start is called: a place's name, or "your position". */
  readonly startName: string | null;
  readonly destinationRef: string | null;
  /** Its name, or what was asked for ("Nearest defibrillator") while there is no place yet. */
  readonly destinationName: string | null;
  /** The number to call, while the way to an emergency place is asked for; null otherwise. */
  readonly emergencyCall: string | null;
  /** The reference of the level on the map, and the label the picker gives it. */
  readonly shownLevelRef: string | null;
  readonly shownLevelLabel: string | null;
  /** Sentences about where the route meets the level on screen: parts, names apart. */
  readonly levelNotes: readonly (readonly TextPart[])[];
  /** The route as a list of steps; empty with no route. */
  readonly steps: readonly StepView[];
  readonly drawing: LevelDrawing;
  /** The position dot, when the level on screen is outdoors. */
  readonly marker: MarkerView | null;
  /** The last fixes as a line, oldest first; empty with fewer than two or off an outdoor level. */
  readonly trail: readonly WayfindingCoordinate[];
  readonly arrived: boolean;
}

const INDOORS = 'You are indoors: follow the steps';

const SHOW_POSITION = '“Show my position”';

/** What the page says after "Share this route"; the phone's own share sheet says the rest. */
const SHARE_NOTES: Readonly<Record<ShareResult, string | null>> = {
  shared: null,
  closed: null,
  copied: 'The address of this route is copied. Paste it into a message to share the route.',
  failed:
    'This browser could not share or copy the route. Open the map in your phone’s main browser and try again.',
};

/** The same where the route starts at the phone's position, which no address holds. */
const SHARE_NOTES_NO_START: typeof SHARE_NOTES = {
  ...SHARE_NOTES,
  shared: 'The address you shared holds your destination, not where you are.',
  copied: 'The address is copied. It holds your destination, not where you are.',
};

/** A shared address always ends at the current stop, even when more are listed. */
export function shareNote(state: SessionState, result: ShareResult): string | null {
  const notes = state.start?.kind === 'gps' ? SHARE_NOTES_NO_START : SHARE_NOTES;
  const note = notes[result];
  if (state.laterStopRefs.length === 0 || (result !== 'shared' && result !== 'copied')) return note;
  return note === null
    ? 'You shared only the route to this stop.'
    : `${note} The address includes only the route to this stop.`;
}

/** No fix for `staleAfterMs`. */
function isStale(fix: Fix, now: number): boolean {
  return now - fix.at > SESSION_LIMITS.staleAfterMs;
}

/** `4.2 m`: to the centimetre, rounded down, so a clearance is never shown higher than it is. */
export function formatClearance(metres: number): string {
  return `${Math.floor(metres * 100 + 1e-6) / 100} m`;
}

type Parts = readonly TextPart[];

/** A name from the map, for a sentence made of parts. */
const N = (name: string): TextPart => ({ kind: 'name', text: name });

/** A sentence from words and names: a string is our own words, a `N` is a name from the map. */
function P(...items: readonly (string | TextPart)[]): Parts {
  return items.map((item) => (typeof item === 'string' ? { kind: 'text', text: item } : item));
}

/** The route's detail line, with the lowest clearance on it when it has one. */
function withClearance(detail: Parts | null, clearanceM: number | null): Parts | null {
  if (clearanceM === null) return detail;
  const clearance = `Lowest clearance on this route: ${formatClearance(clearanceM)}.`;
  return detail === null ? P(clearance) : [...detail, ...P(` ${clearance}`)];
}

/** `243 m`, `1,240 m`: whole metres, grouped as en-AU writes them. */
export function formatMetres(metres: number): string {
  return `${Math.round(metres).toLocaleString('en-AU')} m`;
}

/** `4 s ago`, `2 min ago`. */
export function formatAge(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return seconds < 120 ? `${seconds} s ago` : `${Math.floor(seconds / 60)} min ago`;
}

// For a visitor on any phone; where the setting is on an iPhone, whose path is the hardest to find.
const IPHONE_LOCATION = 'Settings > Privacy & Security > Location Services > Safari Websites';
const DENIED =
  `Location is blocked for this page. Allow it for this browser in your phone’s settings (on an iPhone: ${IPHONE_LOCATION}), then reload this page and tap ` +
  SHOW_POSITION +
  ' again.';
const INSECURE = 'Location only works on a secure page. Open the link that starts with https://.';
const UNSUPPORTED = 'This browser cannot share its location.';

function positionLines(
  state: SessionState,
  now: number,
): { alert: string | null; detail: string | null } {
  switch (state.tracking) {
    case 'off':
      return { alert: null, detail: null };
    case 'denied':
      return { alert: DENIED, detail: null };
    case 'insecure':
      return { alert: INSECURE, detail: null };
    case 'unsupported':
      return { alert: UNSUPPORTED, detail: null };
    case 'on':
      break;
  }
  const fix = state.fix;
  if (fix === null) {
    return {
      alert:
        state.positionTrouble === null
          ? 'Finding your position…'
          : 'Your position is not available yet. Stay in the open and wait.',
      detail: null,
    };
  }
  const age = formatAge(now - fix.at);
  const accuracy = `accuracy ${formatMetres(fix.accuracyM)}`;
  if (isStale(fix, now)) {
    return { alert: 'No recent position', detail: `Last fix ${age}, ${accuracy}` };
  }
  // The alert follows the deciding fix, so one borderline fix does not flip it; the detail
  // (not announced) is the newest fix's.
  const deciding = state.decidingFix ?? fix;
  const detail = `Accuracy ${formatMetres(fix.accuracyM)} · last fix ${age}`;
  if (isRoughFix(deciding)) {
    return {
      alert: `Your position is too rough (± ${formatMetres(deciding.accuracyM)}) to route from. Turn on precise location for this browser in your phone’s settings (on an iPhone: ${IPHONE_LOCATION} > Precise Location), then reload this page.`,
      detail,
    };
  }
  return {
    alert: deciding.accuracyM > SESSION_LIMITS.weakAccuracyM ? 'GPS is weak' : null,
    detail,
  };
}

function wakeLockNote(state: SessionState): string | null {
  if (state.tracking !== 'on') return null;
  switch (state.wakeLock) {
    case 'held':
      return 'The screen stays on while this page is open.';
    case 'released':
      return 'The screen may turn off. Tap ' + SHOW_POSITION + ' to keep it on.';
    case 'refused':
      // Asked again it would be refused again (a low battery does that): no advice to tap.
      return 'The screen may turn off: this phone did not let the page keep it on.';
    case 'unsupported':
      return 'The screen may turn off: this browser cannot keep it on.';
    case 'off':
      return null;
  }
}

/** What is said when no road or path the person may use is near the position. */
const NOTHING_NEAR = 'No road or path you can use is near you.';

/**
 * Why there is no route, in plain words, from the route finder's reason, as parts: the names of
 * the places are names. `end` says which end it is about (`from`, `to`, or null for the two not
 * being joined).
 */
export function noRouteParts(
  reason: WayfindingNoRouteReasonV2,
  end: 'from' | 'to' | null,
  context: {
    readonly mode: TravelMode;
    readonly heightM: number | null;
    readonly from: string;
    readonly to: string;
    /** True while any closure is in force: a way may be shut, which the words then say. */
    readonly closed?: boolean;
  },
): Parts {
  const height = context.heightM === null ? '' : ` ${context.heightM} m`;
  const usable =
    context.mode === 'step_free'
      ? 'a step-free path'
      : context.mode === 'vehicle'
        ? `a road a vehicle${height} high can use`
        : 'a path for walking';
  const between =
    context.mode === 'step_free'
      ? 'step-free way'
      : context.mode === 'vehicle'
        ? `way for a vehicle${height} high`
        : 'way on foot';
  const hint =
    context.mode === 'step_free'
      ? ' Choose Walking to allow steps.'
      : context.mode === 'vehicle'
        ? ' Check the height, or choose Walking.'
        : '';
  switch (reason) {
    case 'invalid_profile':
    case 'invalid_vehicle_height':
      return P('Enter the height of your vehicle in metres.');
    case 'invalid_position':
      return P('Your position could not be used.');
    case 'unknown_place':
      return P('That place is not on the map.');
    case 'unknown_level':
      return P('That level is not on the map.');
    case 'off_map':
      // Also when the only path near is one this way of travelling may not use.
      return P(NOTHING_NEAR);
    case 'no_route': {
      const closed = context.closed === true ? ' Some paths are closed for now.' : '';
      if (end === 'from') return P(N(context.from), ` is not on ${usable}.${hint}${closed}`);
      if (end === 'to') return P(N(context.to), ` is not on ${usable}.${hint}${closed}`);
      return P(
        `There is no ${between} between `,
        N(context.from),
        ' and ',
        N(context.to),
        `.${hint}${closed}`,
      );
    }
  }
}

/** The same, as one plain string (for tests and for text that has no place for parts). */
export function noRouteWords(
  reason: WayfindingNoRouteReasonV2,
  end: 'from' | 'to' | null,
  context: Parameters<typeof noRouteParts>[2],
): string {
  return partsText(noRouteParts(reason, end, context));
}

/** Said while a vehicle's height is needed. What is wrong with one is said at its field, once. */
const HEIGHT_ASKED = 'Enter the height of your vehicle in metres, to find roads it fits under.';
/** Said at the field. Never that another height would do: a route for it would be a wrong one. */
const HEIGHT_FAULTS: Readonly<Record<HeightFault, string>> = {
  blank: 'Enter the height of your vehicle in metres, for example 4.2.',
  malformed: 'That is not a height in metres. Write only a number, for example 4.2.',
  range: `This map has routes only for vehicles from ${MIN_VEHICLE_HEIGHT_M} to ${WAYFINDING_V2_LIMITS.maxHeightM} m high. Check that the height is in metres. For any other vehicle, ask the staff before you drive.`,
};

/** Said where the nearest of a kind cannot be worked out from the phone's position. */
const POSITION_NOT_USED = 'Your position could not be used. Choose where you are.';

/**
 * What the page adds to an answer of the nearest that may still change, whatever else it says of
 * it; null for a sure one, and where the page names no place.
 */
function nearestCaveat(state: SessionState): string | null {
  if (state.destinationRef === null) return null;
  const rests = nearestRests(state.nearest);
  if (rests === null || rests === 'good') return null;
  return rests === 'weak'
    ? 'GPS is weak, so this may change.'
    : 'This is from your last position and may change.';
}

/** What the status says of the nearest asked for, while there is none to go to. */
function nearestParts(
  state: SessionState,
  { kind, answered, origin }: NearestAsked,
): { status: Parts; detail: Parts | null } {
  const words = WAYFINDING_NEAREST_WORDS[kind];
  if (answered === null) {
    const rough = state.decidingFix !== null && isRoughFix(state.decidingFix);
    const detail =
      state.start === null
        ? 'Choose where you are.'
        : profileOf(state.mode, state.heightM) === null
          ? HEIGHT_ASKED
          : origin !== null
            ? // A place was named from a position, and none can be for these ways: not a wait.
              POSITION_NOT_USED
            : state.tracking !== 'on'
              ? `Tap ${SHOW_POSITION} to start the route from where you are.`
              : rough
                ? 'Waiting for a more precise position.'
                : state.fix === null
                  ? 'Waiting for your position.'
                  : POSITION_NOT_USED;
    return { status: P(words.ask), detail: P(detail) };
  }
  const hints = [
    ...(state.mode === 'step_free' ? ['Choose Walking to allow steps.'] : []),
    ...(state.mode === 'vehicle' ? ['Check the height, or choose Walking.'] : []),
    ...(state.closed.paths.length + state.closed.connectors.length > 0
      ? ['Some paths are closed for now.']
      : []),
  ];
  return {
    status: P(answered.cut ? words.unsure : words.none),
    detail: hints.length === 0 ? null : P(hints.join(' ')),
  };
}

/**
 * Said of a step-free route much longer than the way with steps. It holds no length: one from
 * a position changes with every fix, and this line is announced (`SessionView.withSteps` has it).
 */
const MUCH_LONGER = 'Avoiding steps makes this route much longer.';

/**
 * The length of the way with steps, where the page says that the step-free route is much longer;
 * else null. Not of a route shown from another start than asked for: that has no summary.
 */
const withStepsM = (plan: RoutePlan): number | null =>
  plan.kind === 'route' && !plan.offMap ? (plan.withStepsM ?? null) : null;

/** Said of the nearest of a kind where the other way on foot leads to another one; else null. */
function anotherNearest(state: SessionState): string | null {
  const { nearest, destinationRef, mode } = state;
  if (nearest?.answered?.another !== true || destinationRef === null) return null;
  const words = WAYFINDING_NEAREST_WORDS[nearest.kind];
  return mode === 'step_free' ? words.isAnother : words.another;
}

/**
 * What the status says: of the plan, that a step-free route is much longer, that the nearest by
 * the other way on foot is another one, and of an answer of the nearest that may still change.
 */
function statusParts(state: SessionState, now: number): { status: Parts; detail: Parts | null } {
  const { status, detail } = planParts(state, now);
  const more = [
    withStepsM(state.plan) === null ? null : MUCH_LONGER,
    anotherNearest(state),
    nearestCaveat(state),
  ].filter((sentence) => sentence !== null);
  if (more.length === 0) return { status, detail };
  const added = more.join(' ');
  return { status, detail: detail === null ? P(added) : [...detail, ...P(` ${added}`)] };
}

/** What the status says about a plan that came from the fallback place or the position. */
function planParts(state: SessionState, now: number): { status: Parts; detail: Parts | null } {
  const site = state.site;
  if (site === null) {
    return state.mapFailed
      ? { status: P('The map cannot be shown.'), detail: P('See the list below.') }
      : { status: P('Loading the map…'), detail: null };
  }
  const destination = placeOf(site, state.destinationRef);
  if (destination === null && state.nearest !== null) return nearestParts(state, state.nearest);
  if (destination === null) {
    return {
      status: P(
        state.start === null
          ? 'Choose where you are, then where you are going.'
          : 'Choose where you are going.',
      ),
      detail: null,
    };
  }
  const to = N(destination.name);
  const fallbackName = placeOf(site, state.fallbackRef)?.name ?? null;
  const fallback = fallbackName === null ? 'the start' : fallbackName;
  const fromFallback = fallbackName === null ? P('the start') : P(N(fallbackName));
  const waiting = state.tracking === 'on' && state.fix === null;
  const rough =
    state.tracking === 'on' && state.decidingFix !== null && isRoughFix(state.decidingFix);
  const plan = state.plan;
  const routeTo =
    state.nearest === null
      ? P('Route to ', to)
      : P(`${WAYFINDING_NEAREST_WORDS[state.nearest.kind].ask}: `, to);
  switch (plan.kind) {
    case 'none':
      return { status: P('Choose where you are going.'), detail: null };
    case 'needs_start':
      return { status: routeTo, detail: P('Choose where you are.') };
    case 'needs_height':
      return {
        status: routeTo,
        detail: P(HEIGHT_ASKED),
      };
    case 'needs_position':
      return {
        status: routeTo,
        detail: P(
          rough
            ? 'Waiting for a more precise position.'
            : waiting
              ? 'Waiting for your position.'
              : `Tap ${SHOW_POSITION} to start the route from where you are.`,
        ),
      };
    case 'indoors':
      return {
        status: P(INDOORS),
        detail: P('GPS is not reliable inside a building. Choose where you are, to see the route.'),
      };
    case 'arrived':
      // Never on a stale fix: the truck may have left since.
      if (state.fix === null || isStale(state.fix, now)) {
        return { status: routeTo, detail: P('Waiting for a recent position.') };
      }
      return { status: P('You have arrived: ', to), detail: null };
    case 'off_map':
      return {
        status: P(NOTHING_NEAR),
        detail: P(
          'No route to ',
          to,
          // The nearest of a kind has no start to fall back on here: the person gives one.
          state.nearest === null ? ' from here.' : ' from here. Choose where you are.',
        ),
      };
    case 'no_route': {
      const from =
        plan.from === 'kiosk'
          ? fallback
          : plan.from === 'position'
            ? 'Your position'
            : (placeOf(site, state.start?.kind === 'place' ? state.start.ref : null)?.name ??
              'The start');
      const why = noRouteParts(plan.reason, plan.end, {
        mode: state.mode,
        heightM: state.heightM,
        from,
        to: destination.name,
        closed: state.closed.paths.length + state.closed.connectors.length > 0,
      });
      if (plan.indoors) {
        return { status: P(INDOORS), detail: P('No route to ', to, '. ', ...why) };
      }
      if (plan.offMap) {
        return { status: P(NOTHING_NEAR), detail: P('No route to ', to, '. ', ...why) };
      }
      return { status: P('No route to ', to), detail: why };
    }
    case 'route': {
      const length = formatMetres(plan.route.lengthM);
      const clearance = plan.route.lowestClearanceM;
      const origin = placeOf(site, state.start?.kind === 'place' ? state.start.ref : null)?.name;
      if (plan.indoors) {
        return {
          status: P(INDOORS),
          detail: withClearance(
            P('Showing the route from ', ...fromFallback, ' to ', to, `: ${length}.`),
            clearance,
          ),
        };
      }
      if (plan.offMap) {
        return {
          status: P(NOTHING_NEAR),
          detail: withClearance(
            P('Showing the route from ', ...fromFallback, ' to ', to, `: ${length}.`),
            clearance,
          ),
        };
      }
      if (plan.from === 'kiosk') {
        return {
          status: routeTo,
          detail: withClearance(
            P(
              'From ',
              ...fromFallback,
              rough
                ? '. Waiting for a more precise position.'
                : waiting
                  ? '. Waiting for your position.'
                  : `. Tap ${SHOW_POSITION} to follow it from where you are.`,
            ),
            clearance,
          ),
        };
      }
      if (plan.from === 'place') {
        return {
          status: routeTo,
          detail: withClearance(
            origin === undefined ? null : P('From ', N(origin), '.'),
            clearance,
          ),
        };
      }
      return { status: routeTo, detail: withClearance(null, clearance) };
    }
  }
}

/**
 * The dot in words, for who does not see it. Only a distance: a way there is the route's to say. By
 * the deciding fix, so that one borderline fix does not take the words away; nothing when either
 * it or the newest is old or indoors.
 */
function nearWords(
  site: Site,
  { fix: newest, decidingFix }: SessionState,
  level: LevelEntry,
  now: number,
): Parts | null {
  if (newest === null) return null;
  const fix = decidingFix ?? newest;
  if ([fix, newest].some((one) => isStale(one, now) || isIndoors(site, one, level.ref)))
    return null;
  if (fix.accuracyM > SESSION_LIMITS.weakAccuracyM) return null;
  const key = wayfindingRefKey(level.ref);
  const [nearest] = site.places
    .filter((place) => wayfindingRefKey(place.levelRef) === key)
    .map(({ name, lon, lat }) => ({
      name,
      awayM: distanceBetweenM([lon, lat], [fix.lon, fix.lat]),
    }))
    .sort((a, b) => a.awayM - b.awayM);
  if (nearest === undefined || nearest.awayM > SESSION_LIMITS.nearPlaceM) return null;
  return P(
    nearest.awayM <= fix.accuracyM
      ? 'Your position is at or near '
      : `Your position is about ${formatMetres(nearest.awayM)} from `,
    N(nearest.name),
    `, give or take ${formatMetres(fix.accuracyM)}.`,
    ...(site.levels.length > 1 ? [' GPS does not show which level you are on.'] : []),
  );
}

const NO_DRAWING: LevelDrawing = Object.freeze({ routeLines: [], changePoints: [], step: null });

/** `mapDrawn` is false where the page has no map: no level is then on screen, and no dot. */
export function viewSession(state: SessionState, now: number, mapDrawn = true): SessionView {
  const { status, detail } = statusParts(state, now);
  const position = positionLines(state, now);
  const site = state.site;
  const plan = state.plan;
  const shown = levelOf(site, state.shownLevel);
  const labelOf = (ref: string) => levelOf(site, ref)?.label ?? null;
  const destination = placeOf(site, state.destinationRef);
  const start = state.start;
  const startPlace = start?.kind === 'place' ? placeOf(site, start.ref) : null;
  // The dot and trail are drawn on the level the position is taken to be on, and only there.
  const positionLevel = start?.kind === 'gps' ? start.levelRef : (site && gpsLevel(site))?.ref;
  const fix =
    state.tracking === 'on' &&
    shown !== null &&
    positionLevel !== undefined &&
    wayfindingRefKey(shown.ref) === wayfindingRefKey(positionLevel)
      ? state.fix
      : null;
  const wordsLevel = mapDrawn && fix === null ? null : levelOf(site, positionLevel ?? null);
  const indoors =
    site !== null && state.fix !== null && isIndoors(site, state.fix, positionLevel ?? null);
  const marker: MarkerView | null =
    fix === null
      ? null
      : {
          lon: fix.lon,
          lat: fix.lat,
          accuracyM: fix.accuracyM,
          stale: isStale(fix, now),
          indoors: site !== null && isIndoors(site, fix, positionLevel ?? null),
        };
  const route = plan.kind === 'route' ? plan : null;
  const longer = withStepsM(plan);
  const later = state.laterStopRefs.length;
  return {
    status: partsText(status),
    statusParts: status,
    statusDetail: detail === null ? null : partsText(detail),
    statusDetailParts: detail,
    routeLength: route !== null && !route.offMap ? formatMetres(route.route.lengthM) : null,
    summary:
      route !== null && !route.offMap && site !== null
        ? routeSummary(route.route, site.checked.map)
        : null,
    withSteps: longer === null ? null : `With steps it is ${formatDistance(longer)}.`,
    canSwap: canSwap(state),
    canAddStop: canAddStop(state),
    canAdvance: canAdvance(state),
    stops:
      later === 0
        ? []
        : [state.destinationRef, ...state.laterStopRefs].flatMap((ref) => {
            const place = placeOf(site, ref);
            return place === null
              ? []
              : [{ ref: place.ref, name: place.name, current: ref === state.destinationRef }];
          }),
    stopNote:
      later === 0
        ? null
        : `${later} stop${later === 1 ? '' : 's'} after this one.` +
          (route === null ? '' : ' Distance and time are for this stop only.'),
    stopEdit: state.stopEdit,
    positionAlert:
      position.alert ??
      (state.tracking === 'on' && indoors && state.fix !== null && !isStale(state.fix, now)
        ? 'You are indoors. GPS is not reliable inside a building.'
        : null),
    heightError: state.heightFault === null ? null : HEIGHT_FAULTS[state.heightFault],
    positionDetail: position.detail,
    positionNear:
      site === null || wordsLevel === null || state.tracking !== 'on'
        ? null
        : nearWords(site, state, wordsLevel, now),
    wakeLockNote: wakeLockNote(state),
    startRef: startPlace?.ref ?? null,
    startName: start?.kind === 'gps' ? 'Your position' : (startPlace?.name ?? null),
    destinationRef: destination?.ref ?? null,
    destinationName:
      destination?.name ??
      (state.nearest === null ? null : WAYFINDING_NEAREST_WORDS[state.nearest.kind].ask),
    emergencyCall:
      state.nearest !== null ||
      (destination !== null && isWayfindingEmergencyKind(destination.kind))
        ? WAYFINDING_EMERGENCY_CALL
        : null,
    shownLevelRef: shown?.ref ?? null,
    shownLevelLabel: shown?.label ?? null,
    levelNotes: route === null || shown === null ? [] : routeNotes(route.route, shown.ref, labelOf),
    steps:
      route === null
        ? []
        : stepViews(route.steps, state.selectedStep, labelOf, route.route.changes),
    drawing:
      route === null || shown === null
        ? NO_DRAWING
        : {
            routeLines: routeOnLevel(route.route, shown.ref).lines,
            changePoints: routeOnLevel(route.route, shown.ref).changes,
            step:
              state.selectedStep === null
                ? null
                : stepOnLevel(route.steps[state.selectedStep], shown.ref),
          },
    marker,
    trail:
      fix === null || state.trail.length < 2
        ? []
        : state.trail.map((point): WayfindingCoordinate => [point.lon, point.lat]),
    arrived: plan.kind === 'arrived' && state.fix !== null && !isStale(state.fix, now),
  };
}
