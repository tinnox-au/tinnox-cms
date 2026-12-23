import type { WayfindingPlaceKindV2 } from '@tinnox/contracts';
import type { WayfindingGraphV2 } from './wayfinding-graph-v2.ts';
import {
  wayfindingReachV2,
  type WayfindingClosuresV2,
  type WayfindingProfileV2,
} from './wayfinding-route-v2.ts';

// What closing paths and connectors does to a published map (plan step 5.2): which places a
// visitor can no longer get to, and from which they can no longer get out. The portal says it before a closure is saved and the server works
// it out again before it takes one, so both ask this one function.
//
// Visitors are taken to start at the map's entrances and gates and at the places the caller adds
// (where screens stand, where printed codes start). "Closed" is everything closed at the same
// time, the new closure and those already made, and it is compared with the map with nothing
// closed: a second closure that takes away the last way in is then never called harmless.
//
// The way out is an entrance or a gate, never a screen's place: a screen upstairs gets nobody
// down. Only a map that shows no entrance is asked about the ways back to its other starts.

/** The places visitors come in by. */
const ENTRANCE_KINDS: readonly WayfindingPlaceKindV2[] = ['entrance', 'gate'];

/** The profiles asked about; a vehicle as low as any (the phone page takes none under 1.5 m). */
const PROFILES: readonly WayfindingProfileV2[] = [
  { kind: 'walk' },
  { kind: 'step_free' },
  { kind: 'vehicle', heightM: 1.5 },
];

/**
 * The most steps that are asked about: about a second's work. A walk of the network from a start
 * takes a step for each path and place, for every profile, in and out, with and without the
 * closures; finding the doors of the places takes two for each place with each path. An ordinary
 * map is far below it (a shopping centre: a thousand of each); only one with hundreds of entrances
 * among thousands of paths, or with thousands of places and of paths, is above, and the answer for
 * it is null, "cannot say", which the member may confirm: a hazard can be closed on any map.
 */
export const WAYFINDING_CLOSURE_EFFECT_WORK = 60_000_000;

export interface WayfindingClosureLoss {
  readonly profile: WayfindingProfileV2['kind'];
  /** The places reached from some start while nothing is closed. */
  readonly served: number;
  /** Those of them reached from no start any more, by reference, in the map's order. */
  readonly cutOff: readonly string[];
  /** The starts that lose any place, by reference, with how many; the most first. */
  readonly from: readonly { readonly start: string; readonly lost: number }[];
  /** The places with a way out while nothing is closed and none any more, in the map's order. */
  readonly noWayOut: readonly string[];
  /** The ways out that places lose, by reference, with how many places; the most first. */
  readonly outBy: readonly { readonly exit: string; readonly lost: number }[];
}

export interface WayfindingClosureEffect {
  /** The starts asked from, by reference, in the map's order. */
  readonly starts: readonly string[];
  /** One entry for each profile that gets to or out of any place while nothing is closed. */
  readonly losses: readonly WayfindingClosureLoss[];
}

/**
 * What `closed` takes away on `graph`, the graph of a map's PUBLIC part; null when the map has no
 * entrance and no place of `otherStarts`, so nobody can say where visitors start, or has too many
 * starts to ask from (WAYFINDING_CLOSURE_EFFECT_WORK). A place that is itself a start counts
 * when another start reaches it; a kiosk is where people stand, never a place they are sent to,
 * so it is not counted. For the ways out it is: whoever stands there wants to leave.
 */
export function wayfindingClosureEffect(
  graph: WayfindingGraphV2,
  otherStarts: readonly string[],
  closed: WayfindingClosuresV2,
): WayfindingClosureEffect | null {
  const chosen = new Set(otherStarts.map((ref) => graph.placeIndex(ref)));
  const isEntrance = (index: number) =>
    ENTRANCE_KINDS.some((kind) => kind === graph.places[index]?.kind);
  const starts = graph.places.flatMap((place, index) =>
    place.audience === 'public' && (isEntrance(index) || chosen.has(index))
      ? [{ ref: place.ref, index }]
      : [],
  );
  const entrances = starts.filter(({ index }) => isEntrance(index));
  const exits = entrances.length > 0 ? entrances : starts;
  const [paths, places] = [graph.edges.length, graph.places.length];
  const walks = PROFILES.length * 2 * (starts.length + exits.length);
  const work = walks * (paths + places) + 2 * places * paths;
  if (starts.length === 0 || work > WAYFINDING_CLOSURE_EFFECT_WORK) return null;
  const from = starts.map((start) => start.ref);
  const out = exits.map((exit) => exit.ref);
  const isExit = new Set(exits.map((exit) => exit.index));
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
    const leaving = (request: WayfindingClosuresV2 | undefined) =>
      wayfindingReachV2(graph, { from: out, profile, closed: request, towards: true }).map(
        (places) => new Set([...places].filter((index) => !isExit.has(index))),
      );
    const [ways, waysOut] = [
      lossOf(graph, starts, reached(undefined), reached(closed)),
      lossOf(graph, exits, leaving(undefined), leaving(closed)),
    ];
    if (ways.had + waysOut.had === 0) return [];
    return [
      {
        profile: profile.kind,
        served: ways.had,
        cutOff: ways.gone,
        from: ways.by.map(({ ref, lost }) => ({ start: ref, lost })),
        noWayOut: waysOut.gone,
        outBy: waysOut.by.map(({ ref, lost }) => ({ exit: ref, lost })),
      },
    ];
  });
  return { starts: from, losses };
}

/** What the closures take from the places joined to `ends`, in all and for each end. */
function lossOf(
  graph: WayfindingGraphV2,
  ends: readonly { readonly ref: string }[],
  before: readonly ReadonlySet<number>[],
  after: readonly ReadonlySet<number>[],
) {
  const had = new Set(before.flatMap((places) => [...places]));
  const still = new Set(after.flatMap((places) => [...places]));
  return {
    had: had.size,
    gone: graph.places.flatMap((place, index) =>
      had.has(index) && !still.has(index) ? [place.ref] : [],
    ),
    by: ends
      .map(({ ref }, n) => ({
        ref,
        lost: [...(before[n] ?? [])].filter((index) => after[n]?.has(index) !== true).length,
      }))
      .filter(({ lost }) => lost > 0)
      .sort((a, b) => b.lost - a.lost),
  };
}

/**
 * Whether a closure with this effect needs the member's confirmation: some start loses a place,
 * some place loses a way out, or nobody could say (null).
 */
export function closureNeedsConfirmation(effect: WayfindingClosureEffect | null): boolean {
  return effect === null || effect.losses.some((loss) => loss.from.length + loss.outBy.length > 0);
}
