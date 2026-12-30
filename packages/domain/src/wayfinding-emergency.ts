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
  type WayfindingNoRouteV2,
  type WayfindingProfileV2,
  type WayfindingWayV2,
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

/**
 * What people call each kind, in English, the one language there is; beside a place's own name.
 * `called` are whole searches; `words` may stand in one with others; and a search may stop in the
 * middle of one of `begun`. A closed list.
 */
const CALLED: Readonly<
  Record<WayfindingEmergencyKind, Readonly<Record<'called' | 'words' | 'begun', readonly string[]>>>
> = {
  aed: { called: ['aed', 'emergency'], words: ['aed', 'emergency'], begun: ['defib', 'emergency'] },
  first_aid: {
    called: ['first aid', '1st aid', 'aid', 'emergency'],
    words: ['first', '1st', 'aid', 'aider', 'emergency'],
    begun: ['first', 'emergency'],
  },
  assembly_point: {
    // "meeting" is no word by itself: it stands in "meeting room".
    called: ['assembly point', 'muster point', 'meeting point', 'evacuation point', 'emergency'],
    words: ['assembly', 'muster', 'evacuation', 'emergency'],
    begun: ['emergency'],
  },
};
/** How a word for a defibrillator begins, spelt right or as it is often misspelt. */
const DEFIBRILLATOR = /^(?:defib|deffib|defrib|difib|defilib|defillib)/;
/** Words that say nothing of the place, and find none by themselves. */
const BESIDE = new Set(
  (
    'a an the is are where find my me to for of in near nearest nearby closest ' +
    'automated automatic external machine device kit box cabinet room station point post'
  ).split(' '),
);
/** Fewer letters than this find by the name alone: "a" is no search for a defibrillator. */
const LEAST_LETTERS = 3;

const singular = (word: string): string => word.replace(/s$/, '');

/** The one word that finds every kind and names none of them. */
const ANY_KIND = 'emergency';

/**
 * Whether a normalised search says only "emergency", or begins it: it finds every emergency place
 * by its kind and says which of them no more than it says "Emergency Department".
 */
export function wayfindingEmergencyNamesNoKind(query: string): boolean {
  const said = query.split(' ').filter((word) => !BESIDE.has(singular(word)) && !BESIDE.has(word));
  return (
    said.length > 0 &&
    said.every(
      (word) =>
        singular(word) === ANY_KIND || (word.length >= LEAST_LETTERS && ANY_KIND.startsWith(word)),
    )
  );
}

/**
 * How well a normalised search finds a place of `kind` by what people call it: 0 when it is what
 * people call one; 2 when it only begins that or holds more, each other word being in `own` (the
 * place's name and code), so that a name which begins with the same letters comes first; null when
 * it does not find it.
 */
export function wayfindingEmergencyMatch(kind: string, own: string, query: string): 0 | 2 | null {
  if (!isWayfindingEmergencyKind(kind)) return null;
  const { called, words, begun } = CALLED[kind];
  const isWord = (word: string): boolean =>
    words.includes(word) ||
    words.includes(singular(word)) ||
    (kind === 'aed' && DEFIBRILLATOR.test(word));
  const wholly = (search: readonly string[]): boolean =>
    called.some((entry) => entry.replaceAll(' ', '') === singular(search.join(''))) ||
    (kind === 'aed' && search.length === 1 && DEFIBRILLATOR.test(search[0] ?? ''));
  const all = query.split(' ');
  const said = all.filter((word) => !BESIDE.has(singular(word)) && !BESIDE.has(word));
  if (wholly(all) || wholly(said)) return 0;
  const begins = (word: string): boolean =>
    word.length >= LEAST_LETTERS && begun.some((entry) => entry.startsWith(word));
  const known = (word: string): boolean => isWord(word) || begins(word);
  return said.some(known) && said.every((word) => known(word) || own.includes(word)) ? 2 : null;
}

/**
 * The most routes one question asks for, as many as the screen's directory lists places
 * (`WAYFINDING_SCREEN_DIRECTORY_MAX`): a map may hold thousands of places of one kind. They are
 * asked nearest first by the straight line, so past it only places further off than 120 others
 * are not weighed, and an answer of none says so (`cut`).
 */
export const WAYFINDING_NEAREST_MAX_ROUTES = 120;

export interface WayfindingNearestRequest {
  readonly kind: WayfindingEmergencyKind;
  readonly from: WayfindingEndV2;
  readonly profile: WayfindingProfileV2;
  readonly closed?: WayfindingClosuresV2 | undefined;
  /**
   * Gives the way to a place from `from`, as `wayfindingWaysFromV2` does: each then costs so
   * little that all are asked for, and none is searched for by `profile` and `closed`.
   */
  readonly wayTo?: ((to: WayfindingEndV2) => WayfindingWayV2 | WayfindingNoRouteV2) | undefined;
}

export interface WayfindingNearest {
  /** The place's reference, or null when none of the kind can be reached. */
  readonly ref: string | null;
  /** True when that is because the start itself is on no path the profile may use. */
  readonly offMap: boolean;
  /** Set when none was found and more were left unasked: one of those may be reached. */
  readonly cut?: true;
}

/**
 * The public place of a kind that takes the least time to reach by the route finder: never the
 * nearest by the straight line, which may be a floor or a wall away.
 */
export function nearestWayfindingEmergency(
  graph: WayfindingGraphV2,
  request: WayfindingNearestRequest,
): WayfindingNearest {
  const { refs, offMap, cut } = nearestWayfindingEmergencies(graph, request, 1);
  return { ref: refs[0] ?? null, offMap, ...(refs.length === 0 && cut ? { cut: true } : {}) };
}

/** The `count` nearest of a kind that can be reached, nearest first; as `nearestWayfindingEmergency`. */
export function nearestWayfindingEmergencies(
  graph: WayfindingGraphV2,
  { kind, from, profile, closed, wayTo }: WayfindingNearestRequest,
  count: number,
): { readonly refs: readonly string[]; readonly offMap: boolean; readonly cut: boolean } {
  const start =
    from.kind === 'position'
      ? toMetres(localFrame(graph.origin), from.lon, from.lat)
      : graph.places[graph.placeIndex(from.ref) ?? -1]?.xy;
  if (start === undefined) return { refs: [], offMap: false, cut: false };
  const all = wayfindingEmergencyPlaces(
    graph.places.filter((place) => place.kind === kind && place.audience === 'public'),
  )
    .map(({ ref, xy }) => ({ ref, straightM: distanceM(start, xy) }))
    .sort((a, b) => a.straightM - b.straightM);
  const pace =
    profile.kind === 'vehicle' ? WAYFINDING_V2_COSTS.vehicleMps : WAYFINDING_V2_COSTS.walkMps;
  const asked = wayTo === undefined ? all.slice(0, WAYFINDING_NEAREST_MAX_ROUTES) : all;
  // Of the ways given, one without steps may set off from a path that stands in for the start's.
  const aside = wayTo === undefined ? 0 : WAYFINDING_PLACE_STAND_IN_M;
  const best: { ref: string; timeS: number; offPathM: number }[] = [];
  for (const { ref, straightM } of asked) {
    const last = best[count - 1];
    if (last !== undefined) {
      // No way is quicker than the straight line at this pace, less what the two ends are off it.
      const ends = last.offPathM + aside + WAYFINDING_PLACE_SNAP_M + WAYFINDING_PLACE_STAND_IN_M;
      if ((straightM - ends) / pace > last.timeS) break;
    }
    const to = { kind: 'place', ref } as const;
    const route =
      wayTo === undefined
        ? findWayfindingRouteV2(graph, { from, to, profile, audience: 'public', closed })
        : wayTo(to);
    if (route.kind === 'route') {
      best.push({ ref, timeS: route.timeS, offPathM: route.start.offPathM });
      // Stable: of two as near, the one asked first stays first.
      best.sort((a, b) => a.timeS - b.timeS).splice(count);
    } else if (route.end === 'from') {
      // Of the start alone: the same for every place.
      return { refs: [], offMap: route.reason === 'off_map', cut: false };
    }
  }
  return {
    refs: best.map(({ ref }) => ref),
    offMap: false,
    cut: all.length > asked.length,
  };
}
