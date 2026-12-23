import type { WayfindingPlaceKindV2 } from '@tinnox/contracts';
import type { WayfindingGraphV2 } from './wayfinding-graph-v2.ts';
import {
  wayfindingReachV2,
  type WayfindingClosuresV2,
  type WayfindingProfileV2,
} from './wayfinding-route-v2.ts';

// What closing paths and connectors does to a published map (plan step 5.2): which places a
// visitor can no longer get to. The portal says it before a closure is saved and the server works
// it out again before it takes one, so both ask this one function.
//
// Visitors are taken to start at the map's entrances and gates and at the places the caller adds
// (where screens stand, where printed codes start). "Closed" is everything closed at the same
// time, the new closure and those already made, and it is compared with the map with nothing
// closed: a second closure that takes away the last way in is then never called harmless.

/** The places visitors come in by. */
const ENTRANCE_KINDS: readonly WayfindingPlaceKindV2[] = ['entrance', 'gate'];

/** The profiles asked about; a vehicle as low as any (the phone page takes none under 1.5 m). */
const PROFILES: readonly WayfindingProfileV2[] = [
  { kind: 'walk' },
  { kind: 'step_free' },
  { kind: 'vehicle', heightM: 1.5 },
];

/**
 * The most starts times (paths + places) that are asked about: about a second's work. An ordinary
 * map is far below it (a shopping centre: a thousand); only a map with hundreds of entrances
 * among thousands of paths is above, and the answer for it is null, "cannot say".
 */
export const WAYFINDING_CLOSURE_EFFECT_WORK = 5_000_000;

export interface WayfindingClosureLoss {
  readonly profile: WayfindingProfileV2['kind'];
  /** The places reached from some start while nothing is closed. */
  readonly served: number;
  /** Those of them reached from no start any more, by reference, in the map's order. */
  readonly cutOff: readonly string[];
  /** The starts that lose any place, by reference, with how many; the most first. */
  readonly from: readonly { readonly start: string; readonly lost: number }[];
}

export interface WayfindingClosureEffect {
  /** The starts asked from, by reference, in the map's order. */
  readonly starts: readonly string[];
  /** One entry for each profile that reaches any place while nothing is closed. */
  readonly losses: readonly WayfindingClosureLoss[];
}

/**
 * What `closed` takes away on `graph`, the graph of a map's PUBLIC part; null when the map has no
 * entrance and no place of `otherStarts`, so nobody can say where visitors start, or has too many
 * starts to ask from (WAYFINDING_CLOSURE_EFFECT_WORK). A place that is itself a start counts
 * when another start reaches it; a kiosk is where people stand, never a place they are sent to,
 * so it is not counted.
 */
export function wayfindingClosureEffect(
  graph: WayfindingGraphV2,
  otherStarts: readonly string[],
  closed: WayfindingClosuresV2,
): WayfindingClosureEffect | null {
  const chosen = new Set(otherStarts.map((ref) => graph.placeIndex(ref)));
  const starts = graph.places.flatMap((place, index) =>
    place.audience === 'public' && (ENTRANCE_KINDS.includes(place.kind) || chosen.has(index))
      ? [{ ref: place.ref, index }]
      : [],
  );
  const work = starts.length * (graph.edges.length + graph.places.length);
  if (starts.length === 0 || work > WAYFINDING_CLOSURE_EFFECT_WORK) return null;
  const from = starts.map((start) => start.ref);
  const losses = PROFILES.flatMap((profile): WayfindingClosureLoss[] => {
    const reached = (request: WayfindingClosuresV2 | undefined) =>
      wayfindingReachV2(graph, { from, profile, closed: request }).map(
        (places, n) =>
          new Set(
            [...places].filter(
              (index) => index !== starts[n]?.index && graph.places[index]?.kind !== 'kiosk',
            ),
          ),
      );
    const before = reached(undefined);
    const after = reached(closed);
    const served = new Set(before.flatMap((places) => [...places]));
    if (served.size === 0) return [];
    const still = new Set(after.flatMap((places) => [...places]));
    return [
      {
        profile: profile.kind,
        served: served.size,
        cutOff: graph.places.flatMap((place, index) =>
          served.has(index) && !still.has(index) ? [place.ref] : [],
        ),
        from: starts
          .map(({ ref }, n) => ({
            start: ref,
            lost: [...(before[n] ?? [])].filter((index) => after[n]?.has(index) !== true).length,
          }))
          .filter(({ lost }) => lost > 0)
          .sort((a, b) => b.lost - a.lost),
      },
    ];
  });
  return { starts: from, losses };
}

/**
 * Whether a closure with this effect needs the member's confirmation: some start loses a place,
 * or nobody could say (null).
 */
export function closureNeedsConfirmation(effect: WayfindingClosureEffect | null): boolean {
  return effect === null || effect.losses.some((loss) => loss.from.length > 0);
}
