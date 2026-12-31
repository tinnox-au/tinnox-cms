import type { WayfindingPlaceKindV2 } from '@tinnox/contracts';
import type { WayfindingGraphV2 } from './wayfinding-graph-v2.ts';
import {
  WAYFINDING_V2_PROFILES,
  wayfindingDoorsV2,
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
//
// On foot and without steps one visitor is asked about. Vehicles are asked about at every height
// that makes a difference on the map, and what any of them loses is said under the one `vehicle`:
// the lowest car is the one a closure hurts least, since it alone may still go under a bar.

/** The places visitors come in by. */
export const WAYFINDING_ENTRANCE_KINDS: readonly WayfindingPlaceKindV2[] = ['entrance', 'gate'];

/** The lowest vehicle asked about: the phone page takes none under 1.5 m. */
const LOWEST_VEHICLE_M = 1.5;

/**
 * The vehicles asked about, one for each class of height the map tells apart. The route finder
 * lets a vehicle under a clearance only when the clearance is above its height, so two vehicles
 * go the same ways unless a clearance of a path or connector for vehicles lies above one and not
 * above the other. The lowest vehicle stands for all under the lowest clearance, and a vehicle
 * exactly as tall as a clearance for all from there up to the next: it is too tall for that one
 * and fits the next. The one as tall as the highest clearance stands for all taller, which the
 * phone page takes up to the format's limit, as high as a clearance may be.
 */
function vehicleHeights(graph: WayfindingGraphV2): number[] {
  const clearances = [...graph.edges, ...graph.connectors].flatMap(({ modes, maxHeightM }) =>
    modes !== 'walk' && maxHeightM !== null && maxHeightM > LOWEST_VEHICLE_M ? [maxHeightM] : [],
  );
  return [...new Set([LOWEST_VEHICLE_M, ...clearances])];
}

/**
 * The most steps that are asked about: about a second's work. A walk of the network from a start
 * takes a step for each path and place, for every profile and every height of vehicle, in and
 * out, with and without the closures, and one for each path beside each place; finding the doors
 * of the places takes two for each place with each path. An ordinary map is far below it (a
 * shopping centre: a thousand of each, and a few clearances); only one with hundreds of entrances
 * among thousands of paths, with hundreds of clearances that all differ, or with thousands of
 * places and of paths, is above, and the answer for it is null, "cannot say", which the member
 * may confirm: a hazard can be closed on any map.
 */
export const WAYFINDING_CLOSURE_EFFECT_WORK = 60_000_000;

/**
 * What one way of travelling loses. `vehicle` is vehicles of every height together: `served`
 * counts the places a vehicle of some height reaches, and a place or an end is lost when a
 * vehicle of some height that had the way no longer has it, though a lower one may.
 */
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
 * starts or too many clearances to ask about (WAYFINDING_CLOSURE_EFFECT_WORK), or is too crowded
 * to find the doors of its places (`wayfindingDoorsV2`). A place that is
 * itself a start counts when another start reaches it; a kiosk is where people stand, never a
 * place they are sent to, so it is not counted. For the ways out it is: whoever stands there
 * wants to leave.
 */
export function wayfindingClosureEffect(
  graph: WayfindingGraphV2,
  otherStarts: readonly string[],
  closed: WayfindingClosuresV2,
): WayfindingClosureEffect | null {
  const chosen = new Set(otherStarts.map((ref) => graph.placeIndex(ref)));
  const isEntrance = (index: number) =>
    WAYFINDING_ENTRANCE_KINDS.some((kind) => kind === graph.places[index]?.kind);
  const starts = graph.places.flatMap((place, index) =>
    place.audience === 'public' && (isEntrance(index) || chosen.has(index))
      ? [{ ref: place.ref, index }]
      : [],
  );
  const entrances = starts.filter(({ index }) => isEntrance(index));
  const exits = entrances.length > 0 ? entrances : starts;
  const [paths, places] = [graph.edges.length, graph.places.length];
  const heights = vehicleHeights(graph);
  const asked = (kind: WayfindingProfileV2['kind']): WayfindingProfileV2[] =>
    kind === 'vehicle' ? heights.map((heightM) => ({ kind, heightM })) : [{ kind }];
  const profiles = WAYFINDING_V2_PROFILES.flatMap(asked).length;
  const walks = profiles * 2 * (starts.length + exits.length);
  const work = walks * (paths + places) + 2 * places * paths;
  if (starts.length === 0 || work > WAYFINDING_CLOSURE_EFFECT_WORK) return null;
  const doors = wayfindingDoorsV2(graph);
  // In and out, with and without the closures: every path beside every place, each time.
  if (doors === null || work + 4 * profiles * doors.kept > WAYFINDING_CLOSURE_EFFECT_WORK) {
    return null;
  }
  const from = starts.map((start) => start.ref);
  const out = exits.map((exit) => exit.ref);
  const isExit = new Set(exits.map((exit) => exit.index));
  const losses = WAYFINDING_V2_PROFILES.flatMap((kind): WayfindingClosureLoss[] => {
    const [ways, waysOut] = [lossFrom(starts), lossFrom(exits)];
    // One height at a time: each vehicle is compared with itself, and only its places are held.
    for (const profile of asked(kind)) {
      const reached = (request: WayfindingClosuresV2 | undefined) =>
        wayfindingReachV2(graph, { from, profile, closed: request, doors }).map(
          (places, n) =>
            new Set(
              [...places].filter(
                (index) => index !== starts[n]?.index && graph.places[index]?.kind !== 'kiosk',
              ),
            ),
        );
      const leaving = (request: WayfindingClosuresV2 | undefined) =>
        wayfindingReachV2(graph, { from: out, profile, closed: request, towards: true, doors }).map(
          (places) => new Set([...places].filter((index) => !isExit.has(index))),
        );
      addLoss(ways, reached(undefined), reached(closed));
      addLoss(waysOut, leaving(undefined), leaving(closed));
    }
    if (ways.had.size + waysOut.had.size === 0) return [];
    const gone = (loss: Loss) =>
      graph.places.flatMap((place, index) => (loss.gone.has(index) ? [place.ref] : []));
    const by = (loss: Loss) =>
      loss.by
        .map(({ ref, lost }) => ({ ref, lost: lost.size }))
        .filter(({ lost }) => lost > 0)
        .sort((a, b) => b.lost - a.lost);
    return [
      {
        profile: kind,
        served: ways.had.size,
        cutOff: gone(ways),
        from: by(ways).map(({ ref, lost }) => ({ start: ref, lost })),
        noWayOut: gone(waysOut),
        outBy: by(waysOut).map(({ ref, lost }) => ({ exit: ref, lost })),
      },
    ];
  });
  return { starts: from, losses };
}

/** What the closures take from the places joined to some ends, as indexes of the map's places. */
interface Loss {
  /** The places joined to any end while nothing is closed. */
  readonly had: Set<number>;
  /** Those of them that some profile asked about finds joined to no end any more. */
  readonly gone: Set<number>;
  /** For each end, the places some profile finds it no longer joined to. */
  readonly by: readonly { readonly ref: string; readonly lost: Set<number> }[];
}

function lossFrom(ends: readonly { readonly ref: string }[]): Loss {
  return { had: new Set(), gone: new Set(), by: ends.map(({ ref }) => ({ ref, lost: new Set() })) };
}

/** Adds what one profile loses: its places for each end, `before` the closures and `after`. */
function addLoss(
  loss: Loss,
  before: readonly ReadonlySet<number>[],
  after: readonly ReadonlySet<number>[],
): void {
  const still = new Set(after.flatMap((places) => [...places]));
  before.forEach((places, n) => {
    for (const index of places) {
      loss.had.add(index);
      if (!still.has(index)) loss.gone.add(index);
      if (after[n]?.has(index) !== true) loss.by[n]?.lost.add(index);
    }
  });
}

/**
 * Whether a closure with this effect needs the member's confirmation: some start loses a place,
 * some place loses a way out, or nobody could say (null).
 */
export function closureNeedsConfirmation(effect: WayfindingClosureEffect | null): boolean {
  return effect === null || effect.losses.some((loss) => loss.from.length + loss.outBy.length > 0);
}

/** A closure in force or to come, its times in milliseconds. */
export interface WayfindingTimedClosure {
  readonly startsAt: number;
  readonly endsAt: number;
  readonly pathRefs: readonly string[];
  readonly connectorRefs: readonly string[];
}

/**
 * The time from `now` to the last end, cut at each start and end: every period in which something
 * is closed, with what is closed in it together. Two closures that never overlap share none.
 */
export function wayfindingClosedPeriods(
  closures: readonly WayfindingTimedClosure[],
  now: number,
): { readonly from: number; readonly until: number; readonly closed: WayfindingClosuresV2 }[] {
  const open = closures.filter(({ endsAt }) => endsAt > now);
  const cuts = [
    ...new Set(open.flatMap(({ startsAt, endsAt }) => [Math.max(startsAt, now), endsAt])),
  ].sort((a, b) => a - b);
  return cuts.flatMap((from, n) => {
    const until = cuts[n + 1];
    const during = open.filter(({ startsAt, endsAt }) => startsAt <= from && endsAt > from);
    if (until === undefined || during.length === 0) return [];
    return [
      {
        from,
        until,
        closed: {
          paths: during.flatMap(({ pathRefs }) => pathRefs),
          connectors: during.flatMap(({ connectorRefs }) => connectorRefs),
        },
      },
    ];
  });
}
