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
  readonly fix: Fix | null;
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
      };
    case 'no_route':
      return { kind: 'no_route', from: origin, offMap };
    case 'off_map':
      return 'off_map';
  }
}

/**
 * Works out the route for the state's map, destination and latest fix. A rough fix is not used:
 * the route starts at the kiosk, or waits for a better fix. A weak fix routes but never arrives.
 */
export function planRoute(
  site: Site | null,
  destination: WayfindingPlace | null,
  latest: Fix | null,
): RoutePlan {
  if (site === null || destination === null) return { kind: 'none' };
  const fix = latest !== null && !isRoughFix(latest) ? latest : null;
  if (fix !== null) {
    const distance = distanceToDestination(site.graph, fix, destination);
    if (
      fix.accuracyM <= SESSION_LIMITS.weakAccuracyM &&
      Math.min(distance.roadPointM, distance.placeM) <= WAYFINDING_ROUTING.arrivedM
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

function withPlan(state: SessionState): SessionState {
  return { ...state, plan: planRoute(state.site, state.destination, state.fix) };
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
      return withPlan({ ...state, tracking: reason, positionTrouble: null, fix: null, trail: [] });
  }
}

export function reduceSession(state: SessionState, event: SessionEvent): SessionState {
  switch (event.type) {
    case 'map_loaded':
      return withPlan({ ...state, site: siteOf(event.map), mapFailed: false, destination: null });
    case 'map_failed':
      return state.site === null ? { ...state, mapFailed: true } : state;
    case 'destination_chosen': {
      const chosen = state.site?.destinations
        .flatMap((group) => group.places)
        .find((place) => place.properties.name === event.name);
      return chosen === undefined ? state : withPlan({ ...state, destination: chosen });
    }
    case 'tracking_requested':
      return { ...state, tracking: 'on', positionTrouble: null };
    case 'fix_received': {
      if (!isUsableFix(event.fix)) return state;
      const trail = [...state.trail, event.fix].slice(-SESSION_LIMITS.trailLength);
      return withPlan({
        ...state,
        tracking: 'on',
        positionTrouble: null,
        fix: event.fix,
        trail,
      });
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
  if (now - fix.at > SESSION_LIMITS.staleAfterMs) {
    return { alert: 'No recent position', detail: `Last fix ${age}, ${accuracy}` };
  }
  if (isRoughFix(fix)) {
    return {
      alert: `Your position is too rough (± ${formatMetres(fix.accuracyM)}) to route from. On an iPhone: Settings > Privacy & Security > Location Services > Safari Websites, turn on Precise Location, then reload this page.`,
      detail: `Accuracy ${formatMetres(fix.accuracyM)} · last fix ${age}`,
    };
  }
  return {
    alert: fix.accuracyM > SESSION_LIMITS.weakAccuracyM ? 'GPS is weak' : null,
    detail: `Accuracy ${formatMetres(fix.accuracyM)} · last fix ${age}`,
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

function statusLines(state: SessionState): { status: string; detail: string | null } {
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
  const rough = state.tracking === 'on' && state.fix !== null && isRoughFix(state.fix);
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
      if (plan.offMap) {
        return {
          status: 'You are not on a mapped road',
          detail: `Showing the route from ${kiosk} to ${name}: ${length}.`,
        };
      }
      if (plan.from === 'kiosk') {
        return {
          status: `Route to ${name}`,
          detail: rough
            ? `From ${kiosk}. Waiting for a more precise position.`
            : waiting
              ? `From ${kiosk}. Waiting for your position.`
              : `From ${kiosk}. Tap ${SHOW_POSITION} to follow it from where you are.`,
        };
      }
      return { status: `Route to ${name}`, detail: null };
    }
  }
}

export function viewSession(state: SessionState, now: number): SessionView {
  const { status, detail } = statusLines(state);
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
            stale: now - fix.at > SESSION_LIMITS.staleAfterMs,
          },
    trail:
      fix === null || state.trail.length < 2
        ? []
        : state.trail.map((point): WayfindingCoordinate => [point.lon, point.lat]),
    arrived: state.plan.kind === 'arrived',
  };
}
