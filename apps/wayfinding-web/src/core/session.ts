import {
  WAYFINDING_PLACE_KINDS,
  type WayfindingCoordinate,
  type WayfindingMap,
  type WayfindingPlace,
  type WayfindingPlaceKind,
} from '@tinnox/contracts';
import {
  buildWayfindingGraph,
  distanceToDestination,
  findRoute,
  WAYFINDING_ROUTING,
  type WayfindingGraph,
} from '@tinnox/domain';

// Every decision of the phone page, with no DOM and no map library: a reducer over the events the
// page sees (map loaded or failed, destination chosen, position asked for, fix received, position
// failed, wake lock changed) and a view of the state at a moment. src/app.ts feeds the events in and draws
// the view; everything it shows comes from here, so it is all unit-tested.
//
// The position never leaves this module's caller: routes are worked out on the phone.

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
  /**
   * Once "arrived", the page says so until a fix is further than this from the destination (its
   * place or its point on the road). Twice the arrival distance: a phone standing still wanders
   * by 5 to 10 m, so a truck parked about 20 m out is not told arrived, route, arrived, each
   * announced, as its fixes fall either side of the line.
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

export interface DestinationGroup {
  readonly kind: WayfindingPlaceKind;
  readonly heading: string;
  readonly places: readonly WayfindingPlace[];
}

export interface Site {
  readonly map: WayfindingMap;
  readonly graph: WayfindingGraph;
  /** The start when there is no position: the map's kiosk, when it has exactly one. */
  readonly kiosk: WayfindingPlace | null;
  readonly destinations: readonly DestinationGroup[];
}

/** What the route on screen is, and where it starts. */
export type RoutePlan =
  /** No destination yet, or no map. */
  | { readonly kind: 'none' }
  /** A destination, but nowhere to start: no position and not exactly one kiosk. */
  | { readonly kind: 'needs_position' }
  | {
      readonly kind: 'route';
      readonly from: 'position' | 'kiosk';
      /** True when the route starts at the kiosk because the position is off every road. */
      readonly offMap: boolean;
      readonly coordinates: readonly WayfindingCoordinate[];
      readonly lengthM: number;
      /** The lowest `max_height_m` on the route, or null; told to the driver, not avoided. */
      readonly lowestClearanceM: number | null;
    }
  | { readonly kind: 'no_route'; readonly from: 'position' | 'kiosk'; readonly offMap: boolean }
  /** The position is off every road and there is no single kiosk to start from instead. */
  | { readonly kind: 'off_map' }
  | { readonly kind: 'arrived' };

export interface SessionState {
  readonly site: Site | null;
  /** True when the map files could not be loaded or have faults: there will be no site. */
  readonly mapFailed: boolean;
  readonly destination: WayfindingPlace | null;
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
  | { readonly type: 'map_loaded'; readonly map: WayfindingMap }
  /** The map files could not be read, could not be loaded, or have faults. */
  | { readonly type: 'map_failed' }
  | { readonly type: 'destination_chosen'; readonly name: string }
  /** The driver tapped "Show my position" (or the page came back and started watching again). */
  | { readonly type: 'tracking_requested' }
  | { readonly type: 'fix_received'; readonly fix: Fix }
  | { readonly type: 'position_failed'; readonly reason: PositionFailure }
  | { readonly type: 'wake_lock_changed'; readonly state: WakeLockState };

export const INITIAL_SESSION: SessionState = Object.freeze<SessionState>({
  site: null,
  mapFailed: false,
  destination: null,
  tracking: 'off',
  positionTrouble: null,
  fix: null,
  decidingFix: null,
  trail: [],
  plan: { kind: 'none' },
  wakeLock: 'off',
});

const KIND_HEADINGS: Readonly<Record<WayfindingPlaceKind, string>> = {
  gate: 'Gates',
  dock: 'Docks',
  parking: 'Parking',
  kiosk: 'Kiosks',
  weighbridge: 'Weighbridges',
  office: 'Offices',
};

/** "Dock 2" before "Dock 10". */
const byName = new Intl.Collator('en-AU', { numeric: true, sensitivity: 'base' });

/**
 * The places a driver can choose: every place but the kiosks, grouped by kind in the order of
 * WAYFINDING_PLACE_KINDS, sorted by name in each group. A kind with no place has no group.
 */
export function destinationGroups(map: WayfindingMap): DestinationGroup[] {
  return WAYFINDING_PLACE_KINDS.filter((kind) => kind !== 'kiosk').flatMap((kind) => {
    const places = map.places.features
      .filter((place) => place.properties.kind === kind)
      .sort((a, b) => byName.compare(a.properties.name, b.properties.name));
    return places.length === 0 ? [] : [{ kind, heading: KIND_HEADINGS[kind], places }];
  });
}

export function siteOf(map: WayfindingMap): Site {
  const kiosks = map.places.features.filter((place) => place.properties.kind === 'kiosk');
  return {
    map,
    graph: buildWayfindingGraph(map),
    kiosk: kiosks.length === 1 ? (kiosks[0] ?? null) : null,
    destinations: destinationGroups(map),
  };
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
 * the nearer of the place and its point on the road, `byRoadM` the route from the fix. Arriving
 * needs both within `WAYFINDING_ROUTING.arrivedM` (a public road 15 m from the dock may be
 * 800 m away by road); staying arrived needs only `straightM` within `leaveArrivalM`.
 */
export function isArrival(
  distances: { readonly straightM: number; readonly byRoadM: () => number },
  wasArrived: boolean,
): boolean {
  if (wasArrived) return distances.straightM <= SESSION_LIMITS.leaveArrivalM;
  return (
    distances.straightM <= WAYFINDING_ROUTING.arrivedM &&
    distances.byRoadM() <= WAYFINDING_ROUTING.arrivedM
  );
}

function routeFrom(
  site: Site,
  from: Fix | WayfindingPlace,
  to: WayfindingPlace,
  offMap: boolean,
): RoutePlan | 'off_map' {
  const start = 'type' in from ? from : { lon: from.lon, lat: from.lat, accuracyM: from.accuracyM };
  const found = findRoute(site.graph, start, to);
  const origin = 'type' in from ? 'kiosk' : 'position';
  switch (found.kind) {
    case 'route':
      return {
        kind: 'route',
        from: origin,
        offMap,
        coordinates: found.coordinates,
        lengthM: found.lengthM,
        lowestClearanceM: found.lowestClearanceM,
      };
    case 'no_route':
      return { kind: 'no_route', from: origin, offMap };
    case 'off_map':
      return 'off_map';
  }
}

/**
 * Works out the route for the state's map, destination and deciding fix. A rough fix is not
 * used: the route starts at the kiosk, or waits for a better fix. A weak fix routes but never
 * arrives. `wasArrived`: the plan before this one, for the same destination, was "arrived".
 */
export function planRoute(
  site: Site | null,
  destination: WayfindingPlace | null,
  deciding: Fix | null,
  wasArrived = false,
): RoutePlan {
  if (site === null || destination === null) return { kind: 'none' };
  const fix = deciding !== null && !isRoughFix(deciding) ? deciding : null;
  if (fix !== null) {
    const distance = distanceToDestination(site.graph, fix, destination);
    // By road from the fix, wherever it is: only asked for within the arrival distance of the
    // place, so the fix is near a road the checker put within 50 m of it.
    const byRoadM = () => {
      const route = findRoute(site.graph, fix, destination, { offMapM: Number.POSITIVE_INFINITY });
      return route.kind === 'route' ? route.lengthM : Number.POSITIVE_INFINITY;
    };
    if (
      fix.accuracyM <= SESSION_LIMITS.weakAccuracyM &&
      isArrival({ straightM: Math.min(distance.roadPointM, distance.placeM), byRoadM }, wasArrived)
    ) {
      return { kind: 'arrived' };
    }
    const fromPosition = routeFrom(site, fix, destination, false);
    if (fromPosition !== 'off_map') return fromPosition;
    if (site.kiosk === null) return { kind: 'off_map' };
    const fromKiosk = routeFrom(site, site.kiosk, destination, true);
    return fromKiosk === 'off_map' ? { kind: 'off_map' } : fromKiosk;
  }
  if (site.kiosk === null) return { kind: 'needs_position' };
  const fromKiosk = routeFrom(site, site.kiosk, destination, false);
  return fromKiosk === 'off_map' ? { kind: 'needs_position' } : fromKiosk;
}

/** The state with its plan worked out again; "arrived" holds only for the same destination. */
function withPlan(state: SessionState, before: SessionState): SessionState {
  const wasArrived = before.plan.kind === 'arrived' && before.destination === state.destination;
  return {
    ...state,
    plan: planRoute(state.site, state.destination, state.decidingFix, wasArrived),
  };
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
    case 'map_loaded':
      return withPlan(
        { ...state, site: siteOf(event.map), mapFailed: false, destination: null },
        state,
      );
    case 'map_failed':
      return state.site === null ? { ...state, mapFailed: true } : state;
    case 'destination_chosen': {
      const chosen = state.site?.destinations
        .flatMap((group) => group.places)
        .find((place) => place.properties.name === event.name);
      return chosen === undefined ? state : withPlan({ ...state, destination: chosen }, state);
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
  readonly destinationName: string | null;
  readonly route: { readonly coordinates: readonly WayfindingCoordinate[] } | null;
  readonly marker: MarkerView | null;
  /** The last fixes as a line, oldest first; empty with fewer than two. */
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

function statusLines(state: SessionState, now: number): { status: string; detail: string | null } {
  if (state.site === null) {
    return state.mapFailed
      ? { status: 'The map cannot be shown.', detail: 'See the list below.' }
      : { status: 'Loading the map…', detail: null };
  }
  const destination = state.destination;
  if (destination === null) return { status: 'Choose a destination below the map.', detail: null };
  const name = destination.properties.name;
  const kiosk = state.site.kiosk?.properties.name ?? 'the kiosk';
  const waiting = state.tracking === 'on' && state.fix === null;
  const rough =
    state.tracking === 'on' && state.decidingFix !== null && isRoughFix(state.decidingFix);
  const plan = state.plan;
  switch (plan.kind) {
    case 'none':
      return { status: 'Choose a destination below the map.', detail: null };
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
      return { status: 'You are not on a mapped road', detail: `No route to ${name} from here.` };
    case 'no_route':
      if (plan.offMap) {
        return { status: 'You are not on a mapped road', detail: `No route to ${name}` };
      }
      return {
        status: `No route to ${name}`,
        detail: plan.from === 'kiosk' ? `There is no way by road from ${kiosk}.` : null,
      };
    case 'route': {
      const length = formatMetres(plan.lengthM);
      const clearance = plan.lowestClearanceM;
      if (plan.offMap) {
        return {
          status: 'You are not on a mapped road',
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
      return { status: `Route to ${name}`, detail: withClearance(null, clearance) };
    }
  }
}

export function viewSession(state: SessionState, now: number): SessionView {
  const { status, detail } = statusLines(state, now);
  const position = positionLines(state, now);
  const fix = state.tracking === 'on' ? state.fix : null;
  const plan = state.plan;
  return {
    status,
    statusDetail: detail,
    routeLength: plan.kind === 'route' && !plan.offMap ? formatMetres(plan.lengthM) : null,
    positionAlert: position.alert,
    positionDetail: position.detail,
    wakeLockNote: wakeLockNote(state),
    destinationName: state.destination?.properties.name ?? null,
    route: state.plan.kind === 'route' ? { coordinates: state.plan.coordinates } : null,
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
    arrived: state.plan.kind === 'arrived' && state.fix !== null && !isStale(state.fix, now),
  };
}
