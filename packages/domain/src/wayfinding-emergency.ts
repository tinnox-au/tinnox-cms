import {
  isWayfindingEmergencyKind,
  WAYFINDING_EMERGENCY_KINDS,
  type WayfindingEmergencyKind,
} from '@tinnox/contracts';
import { wayfindingByName } from './wayfinding-by-name.ts';
import { WAYFINDING_PLACE_SNAP_M, WAYFINDING_PLACE_STAND_IN_M } from './wayfinding-checked.ts';
import type { WayfindingGraphV2 } from './wayfinding-graph-v2.ts';
import { distanceM, localFrame, toMetres } from './wayfinding-metres.ts';
import {
  findWayfindingRouteV2,
  WAYFINDING_V2_COSTS,
  type WayfindingClosuresV2,
  type WayfindingEndV2,
  type WayfindingProfileV2,
} from './wayfinding-route-v2.ts';

// The one rule for the places a person looks for in an emergency (docs/wayfinding-plan.md step
// 5.5, record 14.45), for the phone page, the screen and the kiosk: their order, the words that
// find them, and which is nearest. Which kinds they are, and every word a visitor reads about
// them, is in the contracts (wayfinding-emergency.ts there says why).

/** A kind's place in the order: 0 is first; past the last for a kind that is no emergency one. */
export function wayfindingEmergencyRank(kind: string): number {
  return isWayfindingEmergencyKind(kind)
    ? WAYFINDING_EMERGENCY_KINDS.indexOf(kind)
    : WAYFINDING_EMERGENCY_KINDS.length;
}

/** The emergency places among `places`, in the order every view lists them: by kind, then name. */
export function wayfindingEmergencyPlaces<
  P extends { readonly ref: string; readonly name: string; readonly kind: string },
>(places: readonly P[]): P[] {
  return places
    .filter((place) => isWayfindingEmergencyKind(place.kind))
    .sort(
      (a, b) =>
        wayfindingEmergencyRank(a.kind) - wayfindingEmergencyRank(b.kind) ||
        wayfindingByName.compare(a.name, b.name) ||
        wayfindingByName.compare(a.ref, b.ref),
    );
}

/** What people call each kind, in English, the one language there is; beside a place's own name. */
const CALLED: Readonly<Record<WayfindingEmergencyKind, readonly string[]>> = {
  aed: ['aed', 'defib', 'defibrillator', 'automated external defibrillator', 'emergency'],
  first_aid: ['first aid', 'emergency'],
  assembly_point: ['assembly point', 'muster point', 'evacuation point', 'emergency'],
};
/** Fewer letters than this find by the name alone: "a" is no search for a defibrillator. */
const LEAST_LETTERS = 3;

/**
 * How well a normalised search finds a place of `kind` by what people call it: 0 when it is one
 * of those words, 1 when each word of it begins one or is in `own` (the place's name and code),
 * null when it does not.
 */
export function wayfindingEmergencyMatch(kind: string, own: string, query: string): 0 | 1 | null {
  if (!isWayfindingEmergencyKind(kind)) return null;
  const called = CALLED[kind];
  const together = query.replaceAll(' ', '');
  if (called.some((words) => words.replaceAll(' ', '') === together)) return 0;
  const known = called.flatMap((words) => words.split(' '));
  const begins = (word: string): boolean =>
    word.length >= LEAST_LETTERS &&
    [word, word.replace(/s$/, '')].some((one) => known.some((entry) => entry.startsWith(one)));
  const words = query.split(' ');
  return words.some(begins) && words.every((word) => begins(word) || own.includes(word)) ? 1 : null;
}

/**
 * The most routes one question asks for, as many as the screen's directory lists places
 * (`WAYFINDING_SCREEN_DIRECTORY_MAX`): a map may hold thousands of places of one kind. They are
 * asked nearest first by the straight line, so past it only places further off than 120 others
 * are not weighed.
 */
export const WAYFINDING_NEAREST_MAX_ROUTES = 120;

export interface WayfindingNearestRequest {
  readonly kind: WayfindingEmergencyKind;
  readonly from: WayfindingEndV2;
  readonly profile: WayfindingProfileV2;
  readonly closed?: WayfindingClosuresV2 | undefined;
}

export interface WayfindingNearest {
  /** The place's reference, or null when none of the kind can be reached. */
  readonly ref: string | null;
  /** True when that is because the start itself is on no path the profile may use. */
  readonly offMap: boolean;
}

/**
 * The public place of a kind that takes the least time to reach by the route finder: never the
 * nearest by the straight line, which may be a floor or a wall away.
 */
export function nearestWayfindingEmergency(
  graph: WayfindingGraphV2,
  { kind, from, profile, closed }: WayfindingNearestRequest,
): WayfindingNearest {
  const start =
    from.kind === 'position'
      ? toMetres(localFrame(graph.origin), from.lon, from.lat)
      : graph.places[graph.placeIndex(from.ref) ?? -1]?.xy;
  if (start === undefined) return { ref: null, offMap: false };
  const candidates = wayfindingEmergencyPlaces(
    graph.places.filter((place) => place.kind === kind && place.audience === 'public'),
  )
    .map(({ ref, xy }) => ({ ref, straightM: distanceM(start, xy) }))
    .sort((a, b) => a.straightM - b.straightM)
    .slice(0, WAYFINDING_NEAREST_MAX_ROUTES);
  const pace =
    profile.kind === 'vehicle' ? WAYFINDING_V2_COSTS.vehicleMps : WAYFINDING_V2_COSTS.walkMps;
  let best: { ref: string; timeS: number; offPathM: number } | null = null;
  for (const { ref, straightM } of candidates) {
    if (best !== null) {
      // No way is quicker than the straight line at this pace, less what the two ends are off it.
      const ends = best.offPathM + WAYFINDING_PLACE_SNAP_M + WAYFINDING_PLACE_STAND_IN_M;
      if ((straightM - ends) / pace > best.timeS) break;
    }
    const route = findWayfindingRouteV2(graph, {
      from,
      to: { kind: 'place', ref },
      profile,
      audience: 'public',
      closed,
    });
    if (route.kind === 'route') {
      if (best === null || route.timeS < best.timeS) {
        best = { ref, timeS: route.timeS, offPathM: route.start.offPathM };
      }
    } else if (route.end === 'from') {
      // Of the start alone: the same for every place.
      return { ref: null, offMap: route.reason === 'off_map' };
    }
  }
  return { ref: best?.ref ?? null, offMap: false };
}
