import {
  WAYFINDING_V2_LIMITS,
  wayfindingRefKey,
  type WayfindingCoordinate,
} from '@tinnox/contracts';
import {
  buildWayfindingGraphV2,
  describeWayfindingRouteV2,
  findWayfindingRouteV2,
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
import { distanceBetweenM } from './geometry.ts';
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
  routeNotes,
  routeOnLevel,
  stepOnLevel,
  stepViews,
  type StepView,
  type TextPart,
} from './steps.ts';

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
  /** With no fix for this long, the dot greys and the page says "No recent position". */
  staleAfterMs: 10_000,
  /** A fix whose accuracy radius is larger than this is "GPS is weak", and never "arrived". */
  weakAccuracyM: 30,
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
  /** The fixes kept for the trail behind the dot, the current one included. */
  trailLength: 6,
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

/** Where the route starts: a place, or the phone's position. */
export type StartChoice =
  { readonly kind: 'place'; readonly ref: string } | { readonly kind: 'gps' };

export interface Site {
  readonly checked: CheckedWayfindingMap;
  readonly graph: WayfindingGraphV2;
  readonly levels: readonly LevelEntry[];
  /** Every place of the map: a start may be any of them. */
  readonly places: readonly PlaceEntry[];
  /** The places a person can ask to go to: all but the kiosks. */
  readonly destinations: readonly PlaceEntry[];
  readonly categories: readonly CategoryGroup[];
  /** The start when none is chosen: the map's kiosk, when it has exactly one. */
  readonly kiosk: PlaceEntry | null;
  /** The level the map opens on. */
  readonly opening: LevelEntry | null;
  /** True when any path is for walking: a map of roads alone (format 1) has none. */
  readonly walkable: boolean;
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
  /** The start is the position, and there is none to use yet and no single kiosk to start from. */
  | { readonly kind: 'needs_position' }
  | {
      readonly kind: 'route';
      readonly from: 'place' | 'position' | 'kiosk';
      /** True when the route starts at the kiosk because the position is off every path. */
      readonly offMap: boolean;
      readonly route: WayfindingRouteV2;
      readonly steps: readonly WayfindingStepV2[];
    }
  | {
      readonly kind: 'no_route';
      readonly from: 'place' | 'position' | 'kiosk';
      readonly offMap: boolean;
      readonly reason: WayfindingNoRouteReasonV2;
      readonly end: 'from' | 'to' | null;
    }
  /** The position is off every path and there is no single kiosk to start from instead. */
  | { readonly kind: 'off_map' }
  | { readonly kind: 'arrived' };

export interface SessionState {
  readonly site: Site | null;
  /** True when the map files could not be loaded or have faults: there will be no site. */
  readonly mapFailed: boolean;
  readonly start: StartChoice | null;
  /** The destination's reference as the map writes it. */
  readonly destinationRef: string | null;
  readonly mode: TravelMode;
  /** The vehicle's height in metres, asked once; null until given. */
  readonly heightM: number | null;
  /** The level the map shows, by reference. */
  readonly shownLevel: string | null;
  /** The step highlighted on the map, an index into the route's steps. */
  readonly selectedStep: number | null;
  /** What the shown route was chosen by: when it changes, step 0 and its level are shown. */
  readonly routeKey: string | null;
  readonly tracking: Tracking;
  /** A failure that may clear by itself (`unavailable`, `timeout`), until the next fix. */
  readonly positionTrouble: 'unavailable' | 'timeout' | null;
  /** The newest fix: the dot, its accuracy circle and its age. */
  readonly fix: Fix | null;
  /**
   * The fix the route, "arrived" and the accuracy alerts are decided by: the newest, unless it
   * is less accurate than this one and came within `keepBetterFixMs` of it.
   */
  readonly decidingFix: Fix | null;
  /** The last fixes, oldest first, the current one last. */
  readonly trail: readonly Fix[];
  readonly plan: RoutePlan;
  readonly wakeLock: WakeLockState;
}

export type SessionEvent =
  | { readonly type: 'map_loaded'; readonly checked: CheckedWayfindingMap }
  /** The map files could not be read, could not be loaded, or have faults. */
  | { readonly type: 'map_failed' }
  | { readonly type: 'start_chosen'; readonly start: StartChoice | null }
  | { readonly type: 'destination_chosen'; readonly ref: string | null }
  | { readonly type: 'mode_chosen'; readonly mode: TravelMode }
  /** The vehicle's height as typed; null or anything but a usable height clears it. */
  | { readonly type: 'height_set'; readonly heightM: number | null }
  | { readonly type: 'level_shown'; readonly ref: string }
  | { readonly type: 'step_selected'; readonly index: number | null }
  /** The driver asked for the position (or the page came back and started watching again). */
  | { readonly type: 'tracking_requested' }
  | { readonly type: 'fix_received'; readonly fix: Fix }
  | { readonly type: 'position_failed'; readonly reason: PositionFailure }
  | { readonly type: 'wake_lock_changed'; readonly state: WakeLockState };

export const INITIAL_SESSION: SessionState = Object.freeze<SessionState>({
  site: null,
  mapFailed: false,
  start: null,
  destinationRef: null,
  mode: 'walk',
  heightM: null,
  shownLevel: null,
  selectedStep: null,
  routeKey: null,
  tracking: 'off',
  positionTrouble: null,
  fix: null,
  decidingFix: null,
  trail: [],
  plan: { kind: 'none' },
  wakeLock: 'off',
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
    categories: categoryGroups(destinations),
    kiosk: kiosks.length === 1 ? (kiosks[0] ?? null) : null,
    opening: openingLevel(levels),
    walkable: checked.map.paths.features.some(({ properties }) => properties.modes !== 'vehicle'),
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

/** The level the phone's position is taken to be on: the shown one if outdoors, else the lowest outdoor one. */
export function gpsLevel(site: Site, shownLevel: string | null): LevelEntry | null {
  const shown = levelOf(site, shownLevel);
  if (shown !== null && shown.outdoor) return shown;
  return site.levels.find((level) => level.outdoor) ?? null;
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

/** A usable vehicle height: a finite number above 0 and within the format's limit. */
export function usableHeight(heightM: number | null): number | null {
  return heightM !== null &&
    Number.isFinite(heightM) &&
    heightM > 0 &&
    heightM <= WAYFINDING_V2_LIMITS.maxHeightM
    ? heightM
    : null;
}

/**
 * A height as typed: "4.2", "4,2" or " 4.20 " in metres, or null for empty text, anything that is
 * not a plain decimal number (no units, no exponent), and anything `usableHeight` refuses.
 */
export function parseHeightText(text: string): number | null {
  const plain = text.trim().replace(',', '.');
  return /^\d{1,2}(?:\.\d{1,3})?$|^\.\d{1,3}$/.test(plain) ? usableHeight(Number(plain)) : null;
}

function profileOf(mode: TravelMode, heightM: number | null): WayfindingProfileV2 | null {
  if (mode === 'vehicle') {
    const height = usableHeight(heightM);
    return height === null ? null : { kind: 'vehicle', heightM: height };
  }
  return { kind: mode };
}

type Planned = Extract<RoutePlan, { kind: 'route' | 'no_route' }> | 'off_map';

/** Finds the route and, when there is one, its steps; or says why there is none. */
function routeBetween(
  site: Site,
  from: WayfindingEndV2,
  to: PlaceEntry,
  profile: WayfindingProfileV2,
  origin: 'place' | 'position' | 'kiosk',
  offMap: boolean,
  offMapM?: number,
): Planned {
  const found = findWayfindingRouteV2(site.graph, {
    from,
    to: { kind: 'place', ref: to.ref },
    profile,
    audience: 'public',
    ...(offMapM === undefined ? {} : { offMapM }),
  });
  if (found.kind === 'route') {
    return {
      kind: 'route',
      from: origin,
      offMap,
      route: found,
      steps: describeWayfindingRouteV2(found, site.graph),
    };
  }
  if (found.reason === 'off_map' && found.end === 'from') return 'off_map';
  return { kind: 'no_route', from: origin, offMap, reason: found.reason, end: found.end };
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
    'site' | 'start' | 'destinationRef' | 'mode' | 'heightM' | 'shownLevel' | 'decidingFix'
  >,
  wasArrived = false,
): RoutePlan {
  const { site } = state;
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
      : done(routeBetween(site, placeEnd(origin), destination, profile, 'place', false));
  }

  // The phone's position, on the outdoor level.
  const level = gpsLevel(site, state.shownLevel);
  const fix =
    state.decidingFix !== null && !isRoughFix(state.decidingFix) ? state.decidingFix : null;
  const kiosk = site.kiosk;
  const fromKiosk = (offMap: boolean): RoutePlan | null =>
    kiosk === null
      ? null
      : done(routeBetween(site, placeEnd(kiosk), destination, profile, 'kiosk', offMap));
  if (fix === null || level === null) {
    return fromKiosk(false) ?? { kind: 'needs_position' };
  }
  const position: WayfindingEndV2 = {
    kind: 'position',
    level: level.ref,
    lon: fix.lon,
    lat: fix.lat,
    accuracyM: fix.accuracyM,
    headingDeg: fix.headingDeg ?? null,
  };
  const placeM = distanceBetweenM([fix.lon, fix.lat], [destination.lon, destination.lat]);
  if (
    fix.accuracyM <= SESSION_LIMITS.weakAccuracyM &&
    wayfindingRefKey(destination.levelRef) === wayfindingRefKey(level.ref) &&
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
  const fromPosition = routeBetween(site, position, destination, profile, 'position', false);
  if (fromPosition !== 'off_map') return fromPosition;
  return fromKiosk(true) ?? { kind: 'off_map' };
}

/** What a route is chosen by, so a new one (not a new fix) shows its first step. */
function routeKeyOf(state: SessionState, plan: RoutePlan & { kind: 'route' }): string {
  const start = state.start?.kind === 'place' ? state.start.ref : 'gps';
  return [start, state.destinationRef, state.mode, state.heightM, plan.from].join('|');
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
  const key = routeKeyOf(state, plan);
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

/** The state with its plan worked out again; "arrived" holds only for the same destination. */
function withPlan(state: SessionState, before: SessionState): SessionState {
  const wasArrived =
    before.plan.kind === 'arrived' && before.destinationRef === state.destinationRef;
  return settle({ ...state, plan: planRoute(state, wasArrived) });
}

/**
 * A failure that may clear by itself is shown until the next fix. One that cannot (permission
 * denied, no geolocation, not a secure page) ends tracking and forgets the fixes, so the route
 * goes back to the kiosk start, if there is one, instead of following a position that is gone.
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
        },
        state,
      );
  }
}

export function reduceSession(state: SessionState, event: SessionEvent): SessionState {
  switch (event.type) {
    case 'map_loaded': {
      const site = siteOf(event.checked);
      const start: StartChoice | null =
        site.kiosk === null ? null : { kind: 'place', ref: site.kiosk.ref };
      return withPlan(
        {
          ...state,
          site,
          mapFailed: false,
          start,
          destinationRef: null,
          // A map of roads alone has no path to walk: it opens on the vehicle's route.
          mode: site.walkable ? 'walk' : 'vehicle',
          shownLevel: site.opening?.ref ?? null,
          selectedStep: null,
          routeKey: null,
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
        // Only a map with an outdoor level has a position to start from.
        if (gpsLevel(state.site, state.shownLevel) === null) return state;
        return withPlan({ ...state, start: { kind: 'gps' } }, state);
      }
      const origin = placeOf(state.site, event.start.ref);
      return origin === null
        ? state
        : withPlan({ ...state, start: { kind: 'place', ref: origin.ref } }, state);
    }
    case 'destination_chosen': {
      if (event.ref === null) return withPlan({ ...state, destinationRef: null }, state);
      const chosen = state.site?.destinations.find(
        (place) => wayfindingRefKey(place.ref) === wayfindingRefKey(event.ref ?? ''),
      );
      return chosen === undefined
        ? state
        : withPlan({ ...state, destinationRef: chosen.ref }, state);
    }
    case 'mode_chosen':
      return event.mode === state.mode ? state : withPlan({ ...state, mode: event.mode }, state);
    case 'height_set': {
      const heightM = usableHeight(event.heightM);
      return heightM === state.heightM ? state : withPlan({ ...state, heightM }, state);
    }
    case 'level_shown': {
      const level = levelOf(state.site, event.ref);
      if (level === null || level.ref === state.shownLevel) return state;
      const moved = { ...state, shownLevel: level.ref };
      // The position is taken to be on the outdoor level shown, so a new level may be a new start.
      return state.start?.kind === 'gps' ? withPlan(moved, state) : moved;
    }
    case 'step_selected': {
      const plan = state.plan;
      if (plan.kind !== 'route') return state;
      if (event.index === null) return { ...state, selectedStep: null };
      const step = plan.steps[event.index];
      if (step === undefined) return state;
      return { ...state, selectedStep: event.index, shownLevel: step.level.ref };
    }
    case 'tracking_requested':
      return { ...state, tracking: 'on', positionTrouble: null };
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
  }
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
  /** A second line under it, announced with it; null when there is nothing to add. */
  readonly statusDetail: string | null;
  /**
   * The length of the route on screen, `152 m`, or null. Not announced: it changes with almost
   * every fix, and would drown out the position alerts.
   */
  readonly routeLength: string | null;
  /** A problem with the position, announced when it changes; null when there is none. */
  readonly positionAlert: string | null;
  /** Accuracy and age of the last fix. Not announced: it changes every second. */
  readonly positionDetail: string | null;
  /** What the wake lock means for the screen, once the position is asked for. */
  readonly wakeLockNote: string | null;
  readonly startRef: string | null;
  /** What the start is called: a place's name, or "your position". */
  readonly startName: string | null;
  readonly destinationRef: string | null;
  readonly destinationName: string | null;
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

const SHOW_POSITION = '“Show my position”';

/** No fix for `staleAfterMs`. */
function isStale(fix: Fix, now: number): boolean {
  return now - fix.at > SESSION_LIMITS.staleAfterMs;
}

/** `4.2 m`: to the centimetre, rounded down, so a clearance is never shown higher than it is. */
export function formatClearance(metres: number): string {
  return `${Math.floor(metres * 100 + 1e-6) / 100} m`;
}

/** The route's detail line, with the lowest clearance on it when it has one. */
function withClearance(detail: string | null, clearanceM: number | null): string | null {
  if (clearanceM === null) return detail;
  const clearance = `Lowest clearance on this route: ${formatClearance(clearanceM)}.`;
  return detail === null ? clearance : `${detail} ${clearance}`;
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

const DENIED =
  'Location is blocked for this page. On an iPhone: Settings > Privacy & Security > Location Services must be on, Safari Websites set to "While Using the App", and Precise Location on. Then reload this page and tap ' +
  SHOW_POSITION +
  ' again.';
const INSECURE =
  'Location only works on a secure page. Open the test link that starts with https://, not http://.';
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
      alert: `Your position is too rough (± ${formatMetres(deciding.accuracyM)}) to route from. On an iPhone: Settings > Privacy & Security > Location Services > Safari Websites, turn on Precise Location, then reload this page.`,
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
    case 'refused':
      return 'The screen may turn off. Tap ' + SHOW_POSITION + ' to keep it on.';
    case 'unsupported':
      return 'This browser cannot keep the screen on. Set Auto-Lock to Never while testing.';
    case 'off':
      return null;
  }
}

/**
 * Why there is no route, in plain words, from the route finder's reason. `end` says which end it
 * is about (`from`, `to`, or null for the two not being joined).
 */
export function noRouteWords(
  reason: WayfindingNoRouteReasonV2,
  end: 'from' | 'to' | null,
  context: {
    readonly mode: TravelMode;
    readonly heightM: number | null;
    readonly from: string;
    readonly to: string;
  },
): string {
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
      return 'Enter the height of your vehicle in metres.';
    case 'invalid_position':
      return 'Your position could not be used.';
    case 'unknown_place':
      return 'That place is not on the map.';
    case 'unknown_level':
      return 'That level is not on the map.';
    case 'off_map':
      return 'You are not on a path of the map.';
    case 'no_route':
      if (end === 'from') return `${context.from} is not on ${usable}.${hint}`;
      if (end === 'to') return `${context.to} is not on ${usable}.${hint}`;
      return `There is no ${between} between ${context.from} and ${context.to}.${hint}`;
  }
}

function statusLines(state: SessionState, now: number): { status: string; detail: string | null } {
  const site = state.site;
  if (site === null) {
    return state.mapFailed
      ? { status: 'The map cannot be shown.', detail: 'See the list below.' }
      : { status: 'Loading the map…', detail: null };
  }
  const destination = placeOf(site, state.destinationRef);
  if (destination === null) {
    return {
      status:
        state.start === null
          ? 'Choose where you are, then where you are going.'
          : 'Choose where you are going.',
      detail: null,
    };
  }
  const name = destination.name;
  const kiosk = site.kiosk?.name ?? 'the kiosk';
  const waiting = state.tracking === 'on' && state.fix === null;
  const rough =
    state.tracking === 'on' && state.decidingFix !== null && isRoughFix(state.decidingFix);
  const plan = state.plan;
  switch (plan.kind) {
    case 'none':
      return { status: 'Choose where you are going.', detail: null };
    case 'needs_start':
      return { status: `Route to ${name}`, detail: 'Choose where you are.' };
    case 'needs_height':
      return {
        status: `Route to ${name}`,
        detail: 'Enter the height of your vehicle in metres, to find roads it fits under.',
      };
    case 'needs_position':
      return {
        status: `Route to ${name}`,
        detail: rough
          ? 'Waiting for a more precise position.'
          : waiting
            ? 'Waiting for your position.'
            : `Tap ${SHOW_POSITION} to start the route from where you are.`,
      };
    case 'arrived':
      // Never on a stale fix: the truck may have left since.
      if (state.fix === null || isStale(state.fix, now)) {
        return { status: `Route to ${name}`, detail: 'Waiting for a recent position.' };
      }
      return { status: `You have arrived: ${name}`, detail: null };
    case 'off_map':
      return { status: 'You are not on a mapped path', detail: `No route to ${name} from here.` };
    case 'no_route': {
      const from =
        plan.from === 'kiosk'
          ? kiosk
          : plan.from === 'position'
            ? 'Your position'
            : (placeOf(site, state.start?.kind === 'place' ? state.start.ref : null)?.name ??
              'The start');
      const why = noRouteWords(plan.reason, plan.end, {
        mode: state.mode,
        heightM: state.heightM,
        from,
        to: name,
      });
      if (plan.offMap) {
        return { status: 'You are not on a mapped path', detail: `No route to ${name}. ${why}` };
      }
      return { status: `No route to ${name}`, detail: why };
    }
    case 'route': {
      const length = formatMetres(plan.route.lengthM);
      const clearance = plan.route.lowestClearanceM;
      const origin =
        plan.from === 'kiosk'
          ? kiosk
          : (placeOf(site, state.start?.kind === 'place' ? state.start.ref : null)?.name ?? null);
      if (plan.offMap) {
        return {
          status: 'You are not on a mapped path',
          detail: withClearance(
            `Showing the route from ${kiosk} to ${name}: ${length}.`,
            clearance,
          ),
        };
      }
      if (plan.from === 'kiosk') {
        return {
          status: `Route to ${name}`,
          detail: withClearance(
            rough
              ? `From ${kiosk}. Waiting for a more precise position.`
              : waiting
                ? `From ${kiosk}. Waiting for your position.`
                : `From ${kiosk}. Tap ${SHOW_POSITION} to follow it from where you are.`,
            clearance,
          ),
        };
      }
      if (plan.from === 'place') {
        return {
          status: `Route to ${name}`,
          detail: withClearance(origin === null ? null : `From ${origin}.`, clearance),
        };
      }
      return { status: `Route to ${name}`, detail: withClearance(null, clearance) };
    }
  }
}

const NO_DRAWING: LevelDrawing = Object.freeze({ routeLines: [], changePoints: [], step: null });

export function viewSession(state: SessionState, now: number): SessionView {
  const { status, detail } = statusLines(state, now);
  const position = positionLines(state, now);
  const site = state.site;
  const plan = state.plan;
  const shown = levelOf(site, state.shownLevel);
  const labelOf = (ref: string) => levelOf(site, ref)?.label ?? null;
  const destination = placeOf(site, state.destinationRef);
  const start = state.start;
  const startPlace = start?.kind === 'place' ? placeOf(site, start.ref) : null;
  const fix = state.tracking === 'on' && shown?.outdoor === true ? state.fix : null;
  const route = plan.kind === 'route' ? plan : null;
  return {
    status,
    statusDetail: detail,
    routeLength: route !== null && !route.offMap ? formatMetres(route.route.lengthM) : null,
    positionAlert: position.alert,
    positionDetail: position.detail,
    wakeLockNote: wakeLockNote(state),
    startRef: startPlace?.ref ?? null,
    startName: start?.kind === 'gps' ? 'Your position' : (startPlace?.name ?? null),
    destinationRef: destination?.ref ?? null,
    destinationName: destination?.name ?? null,
    shownLevelRef: shown?.ref ?? null,
    shownLevelLabel: shown?.label ?? null,
    levelNotes: route === null || shown === null ? [] : routeNotes(route.route, shown.ref, labelOf),
    steps: route === null ? [] : stepViews(route.steps, state.selectedStep, labelOf),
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
    marker:
      fix === null
        ? null
        : {
            lon: fix.lon,
            lat: fix.lat,
            accuracyM: fix.accuracyM,
            stale: isStale(fix, now),
          },
    trail:
      fix === null || state.trail.length < 2
        ? []
        : state.trail.map((point): WayfindingCoordinate => [point.lon, point.lat]),
    arrived: plan.kind === 'arrived' && state.fix !== null && !isStale(state.fix, now),
  };
}
