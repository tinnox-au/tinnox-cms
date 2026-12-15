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

/** `T` with every member, at every depth, read-only: arrays and tuples included. */
export type DeepReadonly<T> = T extends object
  ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
  : T;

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
 * 2. Coordinates are rounded to `coordinateDecimals`, and a path never repeats a coordinate
 *    twice in a row.
 * 3. The site is no more than `maxSiteSpanM` across, so local metres about its centre are good.
 * 4. On each level, paths that meet end on the identical coordinate: a junction is found by
 *    comparing coordinates of one level, and nothing has to be snapped. A coordinate on one
 *    level never joins the same coordinate on another.
 * 5. Paths of a level cross only at a shared end: no path runs over another without a junction.
 *    No path starts and ends on the same coordinate, and no two paths of a level are drawn over
 *    the same stretch, so two paths between the same two junctions are two different ways.
 * 6. Each point of a connector is the end of at least one path of that point's level.
 * 7. Every place lies within the checker's distance of a path of its own level.
 * 8. Hidden and public agree: everything on a hidden level is hidden, and so is every level of
 *    a hidden building. A public connector may list a hidden level; the public document drops
 *    that point, and the connector when fewer than two public levels remain.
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
