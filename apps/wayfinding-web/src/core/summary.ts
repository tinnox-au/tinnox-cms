import {
  WAYFINDING_V2_COSTS,
  type CheckedWayfindingMap,
  type WayfindingRouteV2,
} from '@tinnox/domain';

// The line above the steps: how far, about how long, and whether the route has steps. Every
// number is the route finder's own (`lengthM`, `timeS`): the page never works out a second
// distance or time. No DOM here.

type PublicMap = CheckedWayfindingMap['map'];

/** Connector kinds that are steps, whatever their `step_free` says (as the route finder holds). */
const STEP_KINDS: readonly string[] = ['stairs', 'escalator'];

export interface RouteSummary {
  /** `85 m` under a kilometre, `1.2 km` from one: the route finder's length. */
  readonly distance: string;
  /** `about 3 min`, `about 1 h 5 min`: the route finder's time, rounded to the minute, at least 1. */
  readonly time: string;
  /** The pace the time is worked out at, stated: `walking at 4.3 km/h`, `driving at 15 km/h`. */
  readonly pace: string;
  /**
   * True when no stretch and no change of level of the route has steps; false when one has;
   * null for a vehicle, where steps say nothing.
   */
  readonly stepFree: boolean | null;
}

/** `85 m` under a kilometre; `1.2 km` from one. */
export function formatDistance(metres: number): string {
  const whole = Math.round(metres);
  if (whole < 1000) return `${whole} m`;
  return `${(whole / 1000).toLocaleString('en-AU', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`;
}

/** `about 1 min` for anything up to 90 seconds; `about 1 h 5 min` from an hour. */
export function formatDuration(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `about ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `about ${hours} h` : `about ${hours} h ${rest} min`;
}

/** A speed in metres a second as en-AU says it, in km/h to one decimal at most: `4.3 km/h`. */
function kmh(mps: number): string {
  return `${(mps * 3.6).toLocaleString('en-AU', { maximumFractionDigits: 1 })} km/h`;
}

/**
 * Whether a walking route has no steps: on the step-free profile always (the route finder takes
 * no step there); otherwise when every path it walks is marked step-free and every connector it
 * takes is step-free and neither stairs nor an escalator.
 */
export function routeIsStepFree(route: WayfindingRouteV2, map: PublicMap): boolean {
  if (route.profile === 'step_free') return true;
  const paths = map.paths.features;
  const connectors = map.connectors.features;
  return (
    route.legs.every((leg) =>
      leg.pieces.every((piece) => paths[piece.path]?.properties.step_free === true),
    ) &&
    route.changes.every((change) => {
      const connector = connectors[change.connector]?.properties;
      return connector !== undefined && connector.step_free && !STEP_KINDS.includes(connector.kind);
    })
  );
}

export function routeSummary(route: WayfindingRouteV2, map: PublicMap): RouteSummary {
  const vehicle = route.profile === 'vehicle';
  return {
    distance: formatDistance(route.lengthM),
    time: formatDuration(route.timeS),
    pace: vehicle
      ? `driving at ${kmh(WAYFINDING_V2_COSTS.vehicleMps)}`
      : `walking at ${kmh(WAYFINDING_V2_COSTS.walkMps)}`,
    stepFree: vehicle ? null : routeIsStepFree(route, map),
  };
}
