import type { WayfindingMapV2 } from '@tinnox/contracts';

// The checked map: the one thing a graph is built from and a route is found on.
//
// A format 2 document is only data until the checker has accepted it: a document that parses
// may still have path ends that nearly meet, a lift that touches no path, or a place nowhere
// near the network, and a route worked out on it would be wrong without saying so. So the graph
// and the route finder take a CheckedWayfindingMap and nothing else, on the server, on the phone
// and on a kiosk alike: each of them runs the checker on the document it was given before it
// routes.
//
// How it is held:
// - CheckedWayfindingMap is a class with a private field and a private constructor. No object
//   written by hand, no spread, no `Object.assign`, no JSON round trip and no `structuredClone`
//   has the field, so none of them is one, in the type or when the code runs.
// - A cast (`x as unknown as CheckedWayfindingMap`) satisfies the type and nothing else:
//   `assertCheckedWayfindingMap` throws for it. The graph builder calls that at its entry, so a
//   forged map fails every test that builds a graph from it.
// - `mintCheckedWayfindingMap` is the one way to make one. It is not exported from the package
//   (src/index.ts), and inside the package only two callers may name it: the format 2 checker,
//   wayfinding-check-v2.ts (plan step 1.2), for a document it found no fault in, and
//   `checkedForTest` of wayfinding-v2.test-support.ts, which product code cannot import (lint:
//   "Product code does not import test code"). wayfinding-checked.test.ts reads every product
//   source and fails when any other file names the mint.
// - The document inside is frozen at every depth when it is minted, so it stays the map that
//   was checked. What changes while a map is in use (a closure, a lift out of order, the
//   vehicle's height) is given to the route finder BESIDE the checked map, never by altering it
//   or by minting another.

/**
 * How far a place may lie from the nearest path of its own level, in metres: the checker
 * refuses a place further away (guarantee 7 below), so the route finder, which snaps a place to
 * its nearest path, needs no limit of its own.
 */
export const WAYFINDING_PLACE_SNAP_M = 50;

/**
 * A place's door is the path of its level nearest to it in the whole map, whoever may use that
 * path and whether or not it is hidden. A traveller who cannot use the door path (its modes, a
 * step, a height, or a hidden path under the public audience) may be stood on another path only
 * when that one is no more than this many metres further from the place; otherwise the place
 * has no route for that traveller. One number for the route finder and for the checker's
 * reachability, so that the checker warns of exactly the places the route finder cannot reach.
 */
export const WAYFINDING_PLACE_STAND_IN_M = 3;

/** `T` with every member, at every depth, read-only: arrays and tuples included. */
export type DeepReadonly<T> = T extends object
  ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
  : T;

/** The box that holds every coordinate of a map, in degrees. */
export interface WayfindingMapBounds {
  readonly west: number;
  readonly east: number;
  readonly south: number;
  readonly north: number;
}

/**
 * The bounding box of every coordinate of every layer of a document: levels, buildings, areas,
 * places, paths and connectors. `west` is greater than `east` for a document with none.
 */
export function wayfindingMapBounds(map: DeepReadonly<WayfindingMapV2>): WayfindingMapBounds {
  let [west, east, south, north] = [Infinity, -Infinity, Infinity, -Infinity];
  const take = (point: readonly [number, number]) => {
    if (point[0] < west) west = point[0];
    if (point[0] > east) east = point[0];
    if (point[1] < south) south = point[1];
    if (point[1] > north) north = point[1];
  };
  for (const layer of [map.levels, map.buildings, map.areas]) {
    for (const { geometry } of layer.features) {
      for (const ring of geometry.coordinates) ring.forEach(take);
    }
  }
  for (const { geometry } of map.places.features) take(geometry.coordinates);
  for (const layer of [map.paths, map.connectors]) {
    for (const { geometry } of layer.features) geometry.coordinates.forEach(take);
  }
  return { west, east, south, north };
}

/**
 * The centre of a map: the origin of the local metres every distance of it is measured in
 * (wayfinding-metres.ts). ONE function for the checker and for the graph the route finder
 * works on, so that both measure the same distance between the same two points of the same
 * document, to the last digit: a place 3.000 m further from one path than from another is so
 * for both. (The public part of a map is a document of its own, with a centre of its own: see
 * `standInMarginM` of the checker.)
 */
export function wayfindingMapCentre(map: DeepReadonly<WayfindingMapV2>): {
  readonly lon: number;
  readonly lat: number;
} {
  const { west, east, south, north } = wayfindingMapBounds(map);
  return west > east ? { lon: 0, lat: 0 } : { lon: (west + east) / 2, lat: (south + north) / 2 };
}

/**
 * Freezes `value` and everything in it. Not recursive: a document holds 100,000 coordinates.
 * It looks inside an object that is frozen already: frozen says nothing of what it holds.
 */
function deepFreeze(value: object): void {
  const seen = new Set<object>();
  const pending: object[] = [value];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (seen.has(next)) continue;
    seen.add(next);
    Object.freeze(next);
    const members: unknown[] = Object.values(next);
    for (const member of members) {
      if (typeof member === 'object' && member !== null) pending.push(member);
    }
  }
}

/**
 * What the constructor asks for. Not exported, so nothing outside this module has it: the
 * constructor is private to the type checker, and this keeps it private when the code runs
 * (`Reflect.construct`, a subclass, a cast to call `new`).
 */
const MINT = Symbol('mintCheckedWayfindingMap');

/** The constructor, handed out of the class once so that only this module can call it. */
let construct: (map: DeepReadonly<WayfindingMapV2>) => CheckedWayfindingMap;

/**
 * A format 2 map the checker accepted. Read it through `map`.
 *
 * What the checker has held, and the graph and the route finder may rely on without looking:
 *
 * 1. The document parses (`parseWayfindingMapV2`): every feature has exactly its properties,
 *    references are unique in their layer, every `level`, connector level and `building` names
 *    a feature that is there, a connector has one point per level in rising ordinal order, two
 *    levels of one building never share an ordinal, and every coordinate is a pair within the
 *    latitude limit.
 * 2. Coordinates are rounded to `coordinateDecimals`, a path never repeats a coordinate twice
 *    in a row, and the document as it is held still parses: a path has two points or more.
 * 3. The site is no more than `maxSiteSpanM` across, so local metres about its centre are good.
 * 4. On each level, paths that meet end on the identical coordinate: a junction is found by
 *    comparing coordinates of one level, and nothing has to be snapped. A coordinate on one
 *    level never joins the same coordinate on another. Path ends of a level that are not the
 *    same point are further apart than the level's snap distance (2 m outdoors, 0.5 m indoors).
 * 5. The paths of a level touch nowhere but where both END on the identical coordinate. So the
 *    junctions of guarantee 4 are every place where a route passes from one path to another:
 *    - no path's end lies on the middle of another path, or within the snap distance of the
 *      middle of a path that does not itself end there (a T-junction is drawn by splitting the
 *      path that runs through, never by ending on it);
 *    - no two paths cross, and no bend of one lies on another path or on its bend;
 *    - no path starts and ends on the same coordinate, passes through one coordinate twice,
 *      crosses or touches itself, or doubles back over its own line;
 *    - no path is drawn over another, whole or in part: no segment of one lies along a segment
 *      of another, within 5 cm of it all the way they run side by side and for longer than
 *      5 cm. (Two paths that part at a fine angle are not drawn over each other.)
 *    - no path is a copy of another drawn beside it. No two different paths of a level run
 *      within 0.5 m of each other for more than 2 m, on a floor and outdoors alike and
 *      whatever junctions they end at (two paths may leave a junction side by side for those
 *      2 m and no further). And of two paths that join the same two junctions, some vertex of
 *      one lies further than the level's snap distance from the other. So two paths between
 *      the same two junctions are two different ways, and a copy of a one-way path, drawn
 *      over it or beside it, cannot undo it.
 *    The first three are exact, decided on the stored coordinates; the last two by distance.
 *    NOT held: that two paths further than 0.5 m apart are two ways on the ground. A path
 *    drawn 0.6 m beside a one-way path, from end to end, is a way of its own to the route
 *    finder, unless the two join the same two junctions outdoors (where the snap distance is
 *    2 m).
 * 6. Each point of a connector is the end of at least one path of that point's level.
 * 7. Every place lies within `WAYFINDING_PLACE_SNAP_M` of a path of its own level (within
 *    15 m on a floor of a building): of some path, whoever may use it. That nearest path is
 *    the place's door. A traveller who cannot use it may stand in on a path no more than
 *    `WAYFINDING_PLACE_STAND_IN_M` further away; with none, the place is out of that
 *    traveller's reach, and the checker has warned.
 * 8. Hidden and public agree: everything on a hidden level is hidden, and so is every level of
 *    a hidden building. A public connector may list a hidden level; the public document drops
 *    that point, and the connector when fewer than two public levels remain.
 * 9. The public part of the map (`deriveWayfindingPublicMap`) is a map the checker accepts:
 *    it has a level, a place and a path, and guarantees 1 to 7 hold for it alone, so every
 *    point of a public connector is the end of a public path and every public place lies
 *    within the distance of a public path.
 * 10. The door of a public place is public: the path of its level nearest to it in the whole
 *    map is public, or a public path is as near to within a millimetre. So the public document
 *    alone gives every public place a door that is its door in the whole map, or as near as
 *    that.
 *    NOT held: that a route for the public is the same route on the two documents. The whole
 *    map and its public part are measured from different centres, so a distance differs
 *    between them by a hair (east to west, by the tangent of the latitude times the distance
 *    between the centres in radians), and a path that stands in for a door at exactly
 *    `WAYFINDING_PLACE_STAND_IN_M` further may do so in one and not in the other.
 *    THE RULE that leaves nothing to that hair: everything that routes for the public routes
 *    on the derived public map (`deriveWayfindingPublicMap`), checked and built into a graph
 *    of its own, never on the whole map with the public audience. A phone and a kiosk hold
 *    only the public map; a portal preview of what the public gets derives it first.
 *
 * What it has NOT held: that every place can be reached. A map with a place no route reaches is
 * accepted with a warning, so "no route" stays a possible answer.
 */
export class CheckedWayfindingMap {
  /** What makes an object a checked map: only the constructor below can give it one. */
  readonly #checked = true;

  /** The document the checker accepted, frozen at every depth. */
  readonly map: DeepReadonly<WayfindingMapV2>;

  private constructor(token: typeof MINT, map: DeepReadonly<WayfindingMapV2>) {
    if (token !== MINT) {
      throw new TypeError('A checked wayfinding map is made by the checker, never constructed.');
    }
    this.map = map;
    Object.freeze(this);
  }

  /** True only for an object `mintCheckedWayfindingMap` made: never for a copy or a cast. */
  static is(value: unknown): value is CheckedWayfindingMap {
    return typeof value === 'object' && value !== null && #checked in value && value.#checked;
  }

  static {
    construct = (map) => new CheckedWayfindingMap(MINT, map);
  }
}

/**
 * Throws unless `value` is a checked map. The graph builder calls this before it reads
 * anything, so a map that reached it by a cast is refused where it would have been used.
 */
export function assertCheckedWayfindingMap(value: unknown): asserts value is CheckedWayfindingMap {
  if (!CheckedWayfindingMap.is(value)) {
    throw new TypeError(
      'Not a checked wayfinding map: a route is found only on a map the checker returned.',
    );
  }
}

/**
 * Makes the checked map of a document the checker found no fault in. The document is frozen in
 * place: the caller's own reference to it is read-only from here on.
 *
 * Only the format 2 checker (wayfinding-check-v2.ts) and `checkedForTest` call this; see above.
 */
export function mintCheckedWayfindingMap(document: WayfindingMapV2): CheckedWayfindingMap {
  deepFreeze(document);
  return construct(document);
}
