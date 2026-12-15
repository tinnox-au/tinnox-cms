import {
  wayfindingRefKey,
  type WayfindingConnectorKind,
  type WayfindingCoordinate,
  type WayfindingPlaceKindV2,
} from '@tinnox/contracts';
import { WayfindingGraphV2, type WayfindingEdgeV2 } from './wayfinding-graph-v2.ts';
import { distanceM, item, localFrame, toMetres, type Xy } from './wayfinding-metres.ts';
import type {
  WayfindingRouteChangeV2,
  WayfindingRouteLegV2,
  WayfindingRouteLevelV2,
  WayfindingRoutePieceV2,
  WayfindingRouteV2,
} from './wayfinding-route-v2.ts';

// Directions as text (plan 5.4, step 1.4): a route of the format 2 route finder as an ordered
// list of steps, each a sentence and the data a page needs to list it, highlight it on the map
// and read it aloud. The phone page and the kiosk (plan 6.9) show the same steps.
//
// A wrong turn is a wrong route (threat T28), and these sentences are what a person using a
// screen reader gets instead of the map. So:
// - every turn comes from the geometry the route travels, measured over `lookM` either side of a
//   bend so that a wobble in the drawing is not a turn, and bends closer together than `foldM`
//   are one turn (a jog of a metre or two gives no "turn left, then turn right in 1 m");
// - a turn is said where it is a decision: at a junction from `straightBelowDeg`, where the path
//   only bends from `slightBelowDeg`; a straight way across a junction is no step, unless another
//   way out leaves within `forkDeg` of it, when it is "keep left" or "keep right";
// - nothing says a compass direction ("head north"): a person indoors cannot use one, and a step
//   must not change when the map is turned. Mirroring the map swaps left and right and nothing
//   else (the property tests hold this);
// - the steps' distances add up to the route's length, and every step's point is on the route.
//
// Names. Under the public audience (the route's own, never a choice here), a hidden place,
// level, building, path or connector is never named: the route finder already keeps them out of
// a public route, and this module checks that again against the graph and picks landmarks only
// among what the public may see. A route that names something the graph says is hidden, or that
// does not match the graph, is refused with a TypeError rather than described.
//
// Text. Names are text from outside the CMS (an imported map). A sentence is built by
// concatenation from a closed set of phrases below, with each name inserted exactly as it is:
// nothing here interprets a name (no template syntax, no `String.replace` patterns, no markup),
// and nothing here builds HTML. The caller must put `text` in a text node (`textContent`), never
// in `innerHTML` or a MapLibre HTML popup. Each step also carries the names it used, in the order
// the sentence uses them (`names`), so a page can style or speak them apart.
//
// English only. Names are inserted without an article ("Take Lift A", "near Toilets"): whether a
// name wants "the" is not something the map says. Unnamed connectors get one ("the lift").

/** The thresholds directions decide by, in metres and degrees. */
export const WAYFINDING_V2_DIRECTIONS = Object.freeze({
  /** A bend's angle is measured between the line this far before it and this far after it. */
  lookM: 5,
  /** Bends whose points are no further apart than this, along the route, are one turn. */
  foldM: 5,
  /** A change of direction below this is straight on. */
  straightBelowDeg: 20,
  /** From `straightBelowDeg` to below this is a slight turn; a bend with no junction is said from here. */
  slightBelowDeg: 50,
  /** From this, a turn is sharp. */
  sharpFromDeg: 130,
  /** From this, the turn is a turn around. */
  aroundFromDeg: 165,
  /** At a junction, another way out within this angle of the route's way makes it "keep left" or "keep right". */
  forkDeg: 30,
  /** A place no further than this from a turn or the arrival, on the same level, may be named beside it. */
  landmarkM: 10,
  /** The destination within this angle of straight on is ahead; within it of straight back, behind. */
  aheadDeg: 30,
  /** A destination point no further than this from the path is where the route ends: no side is said. */
  atPlaceM: 0.5,
  /** An end further than this from its path has that distance said. */
  sayOffPathM: 5,
  /** A stretch shorter than this has no "walk about" of its own. */
  minStretchM: 1,
});

/** What a step is: a closed list. */
export const WAYFINDING_V2_STEP_KINDS = [
  /** The first step: where the route starts, how to reach the path, and the first stretch. */
  'start',
  /** The first stretch on a level reached by a change of level or a door. */
  'continue',
  /** A turn (`turn` says which), and the stretch after it. */
  'turn',
  /** A lift, stairs, an escalator, a ramp or a travelator to another level. */
  'change_level',
  /** An entrance: into or out of a building, or between two. */
  'door',
  /** The last step: which side the destination is on. Also the one step of a route of no length. */
  'arrive',
] as const;
export type WayfindingStepKindV2 = (typeof WAYFINDING_V2_STEP_KINDS)[number];

/** Which way a turn goes: a closed list. Mirroring a map swaps each `left` and `right`. */
export const WAYFINDING_V2_TURNS = [
  'slight_left',
  'left',
  'sharp_left',
  'slight_right',
  'right',
  'sharp_right',
  /** At a fork: the route is the leftmost of the ways out close to straight on. */
  'keep_left',
  'keep_right',
  /** At a fork of three or more close ways: the route is between them. */
  'keep_middle',
  /** Back the way the route came, near enough. */
  'around',
] as const;
export type WayfindingTurnV2 = (typeof WAYFINDING_V2_TURNS)[number];

/** Where the destination is from the end of the route. */
export const WAYFINDING_V2_SIDES = ['left', 'right', 'ahead', 'behind'] as const;
export type WayfindingSideV2 = (typeof WAYFINDING_V2_SIDES)[number];

/** What a name in a step names. */
export const WAYFINDING_V2_NAME_ROLES = [
  /** The place the route starts or ends at. */
  'place',
  /** A place named beside a turn or the arrival, or what a stretch walks to. */
  'landmark',
  'connector',
  'level',
  'building',
  /** A path or road a stretch goes along. */
  'path',
] as const;
export type WayfindingNameRoleV2 = (typeof WAYFINDING_V2_NAME_ROLES)[number];

/** A name a step's sentence uses, exactly as it appears there. */
export interface WayfindingStepNameV2 {
  readonly role: WayfindingNameRoleV2;
  /** The reference of what it names, when that has one. */
  readonly ref: string | null;
  readonly name: string;
}

/** One step of the directions. */
export interface WayfindingStepV2 {
  readonly kind: WayfindingStepKindV2;
  /** The sentence (one or two), plain English text. Put it in a text node: it is not HTML. */
  readonly text: string;
  /** The route length this step covers, in metres: the stretch after its point, or a connector's. */
  readonly distanceM: number;
  /** The distance the sentence says ("about 40 m" is 40), or null when it says none. */
  readonly saidM: number | null;
  /** The level the step happens on: for a change of level or a door, the level it leaves. */
  readonly level: WayfindingRouteLevelV2;
  /** For a change of level or a door, the level it reaches; otherwise null. */
  readonly toLevel: WayfindingRouteLevelV2 | null;
  /** The index of the route's leg the step is on (for a change or a door, the leg it leaves). */
  readonly leg: number;
  /** For a change of level or a door, the index of the route's change; otherwise null. */
  readonly change: number | null;
  /** Where the step happens, on the route: `[lon, lat]`. */
  readonly point: WayfindingCoordinate;
  /** The part of the route the step covers, from `point`; one point when it covers none. */
  readonly line: readonly WayfindingCoordinate[];
  /** For a turn, which way; otherwise null. */
  readonly turn: WayfindingTurnV2 | null;
  /** For the arrival, the destination's side, or null when the route gives no direction to say it from. */
  readonly side: WayfindingSideV2 | null;
  /** For the start and the arrival, the distance off the path when the sentence says it; otherwise null. */
  readonly offPathM: number | null;
  /** On the start of a vehicle's route, the lowest clearance it passes under, as said; otherwise null. */
  readonly clearanceM: number | null;
  /** The names the sentence uses, in its order. */
  readonly names: readonly WayfindingStepNameV2[];
}

/** A distance as a person says it: the number and the words ("about 40 m"). */
export interface WayfindingSpokenDistanceV2 {
  /** The rounded distance in metres. */
  readonly metres: number;
  readonly text: string;
}

/**
 * A distance rounded as a person says it: to the metre under 10 m (never 0), to 5 m under 100 m,
 * to 10 m under a kilometre, then to a tenth of a kilometre.
 */
export function wayfindingSpokenDistanceV2(metres: number): WayfindingSpokenDistanceV2 {
  if (!Number.isFinite(metres) || metres < 0)
    throw new RangeError('a distance is a finite number of metres');
  const step = metres < 10 ? 1 : metres < 100 ? 5 : metres < 1000 ? 10 : 100;
  const rounded = Math.max(1, Math.round(metres / step) * step);
  if (rounded >= 1000) {
    const km = Math.round(rounded / 100) / 10;
    return { metres: km * 1000, text: `about ${String(km)} km` };
  }
  return { metres: rounded, text: `about ${String(rounded)} m` };
}

/** A clearance as said: down to the centimetre, so it is never more than the map says. */
function clearanceText(metres: number): { metres: number; text: string } {
  const cm = Math.floor(metres * 100 + 1e-6);
  return { metres: cm / 100, text: `${String(cm / 100)} m` };
}

// ---------------------------------------------------------------------------------------------
// Sentences. Only these phrases make a sentence; a name goes in through `name` alone.

class Sentence {
  readonly #parts: string[] = [];
  readonly names: WayfindingStepNameV2[] = [];
  say(text: string): this {
    this.#parts.push(text);
    return this;
  }
  name(role: WayfindingNameRoleV2, ref: string | null, name: string): this {
    this.#parts.push(name);
    this.names.push({ role, ref, name });
    return this;
  }
  /** A name, or the words for it when it has none. */
  nameOr(role: WayfindingNameRoleV2, ref: string | null, name: string | null, words: string): this {
    return name === null ? this.say(words) : this.name(role, ref, name);
  }
  get text(): string {
    return this.#parts.join('');
  }
}

const CONNECTOR_WORDS: Readonly<Record<WayfindingConnectorKind, string>> = {
  lift: 'the lift',
  stairs: 'the stairs',
  escalator: 'the escalator',
  ramp: 'the ramp',
  travelator: 'the travelator',
  entrance: 'the door',
};

const TURN_WORDS: Readonly<Record<WayfindingTurnV2, string>> = {
  slight_left: 'Turn slightly left',
  left: 'Turn left',
  sharp_left: 'Turn sharp left',
  slight_right: 'Turn slightly right',
  right: 'Turn right',
  sharp_right: 'Turn sharp right',
  keep_left: 'Keep left',
  keep_right: 'Keep right',
  keep_middle: 'Take the middle way',
  around: 'Turn around',
};

const SIDE_WORDS: Readonly<Record<WayfindingSideV2, string>> = {
  left: 'on your left',
  right: 'on your right',
  ahead: 'ahead',
  behind: 'behind you',
};

/**
 * The kinds of place worth naming as a landmark: ones a person can see and that are few. Rooms,
 * offices and parking are many and alike, and an AED is a small box on a wall.
 */
const LANDMARK_KINDS: ReadonlySet<WayfindingPlaceKindV2> = new Set<WayfindingPlaceKindV2>([
  'information',
  'kiosk',
  'cafe',
  'food',
  'shop',
  'toilet',
  'accessible_toilet',
  'lift',
  'escalator',
  'stairs',
  'entrance',
  'gate',
  'library',
  'atm',
  'first_aid',
  'assembly_point',
  'dock',
  'weighbridge',
]);

// ---------------------------------------------------------------------------------------------
// Geometry, in the graph's local metres.

/** The direction from `a` to `b`, in degrees counter-clockwise from east. */
function bearing(a: Xy, b: Xy): number {
  return (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
}

/** The turn from direction `from` to direction `to`, in (-180, 180]: positive is to the left. */
function turnBetween(from: number, to: number): number {
  let angle = (to - from) % 360;
  if (angle > 180) angle -= 360;
  if (angle <= -180) angle += 360;
  return angle;
}

/** A leg's line in metres, with the distance along it to each vertex. */
interface Line {
  readonly coordinates: readonly WayfindingCoordinate[];
  readonly xy: readonly Xy[];
  readonly along: readonly number[];
  readonly length: number;
}

/** The point `s` metres along a line, clipped to its ends. */
function pointAt(line: Line, s: number): Xy {
  if (s <= 0) return item(line.xy, 0);
  if (s >= line.length) return item(line.xy, line.xy.length - 1);
  // The first vertex at or past `s`, by halving: a leg may have thousands of vertices.
  let [low, high] = [1, line.along.length - 1];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (item(line.along, middle) < s) low = middle + 1;
    else high = middle;
  }
  const n = low;
  const [a, b] = [item(line.xy, n - 1), item(line.xy, n)];
  const [sa, sb] = [item(line.along, n - 1), item(line.along, n)];
  const t = sb === sa ? 0 : (s - sa) / (sb - sa);
  return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
}

/** The point `s` metres along an edge from one of its ends, clipped to the other. */
function pointAlongEdge(edge: WayfindingEdgeV2, forward: boolean, s: number): Xy {
  const total = edge.lengthM;
  const target = forward ? Math.min(s, total) : Math.max(0, total - s);
  let n = 1;
  while (n < edge.alongM.length - 1 && item(edge.alongM, n) < target) n += 1;
  const [a, b] = [item(edge.xy, n - 1), item(edge.xy, n)];
  const [sa, sb] = [item(edge.alongM, n - 1), item(edge.alongM, n)];
  const t = sb === sa ? 0 : Math.min(1, Math.max(0, (target - sa) / (sb - sa)));
  return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
}

// ---------------------------------------------------------------------------------------------
// Reading the route against the graph.

/** Thrown for a route that does not match the graph it is said to come from. */
function mismatch(what: string): TypeError {
  return new TypeError(`Directions: the route does not match the graph (${what}).`);
}

interface Context {
  readonly route: WayfindingRouteV2;
  readonly graph: WayfindingGraphV2;
  readonly publicOnly: boolean;
  readonly vehicle: boolean;
  readonly frame: ReturnType<typeof localFrame>;
  /** walk, go (step-free) or drive. */
  readonly verb: string;
  /** path, or road for a vehicle. */
  readonly pathWord: string;
}

/** Checks a level of the route against the graph: its reference, names and audience. */
function checkLevel(ctx: Context, level: WayfindingRouteLevelV2): void {
  const known = ctx.graph.levels[level.index];
  if (
    known === undefined ||
    known.ref !== level.ref ||
    known.name !== level.name ||
    known.shortName !== level.shortName ||
    known.outdoor !== level.outdoor ||
    known.building !== level.building
  ) {
    throw mismatch(`level ${String(level.index)}`);
  }
  if (ctx.publicOnly && known.audience === 'hidden')
    throw mismatch('a hidden level on a public route');
  const building =
    ctx.publicOnly && known.buildingAudience === 'hidden' ? null : known.buildingName;
  if (level.buildingName !== building) throw mismatch(`the building of level ${level.ref}`);
}

function checkRoute(ctx: Context): void {
  const { route, graph, publicOnly } = ctx;
  if (route.legs.length !== route.changes.length + 1) throw mismatch('legs and changes');
  checkLevel(ctx, route.start.level);
  checkLevel(ctx, route.end.level);
  for (const leg of route.legs) {
    checkLevel(ctx, leg.level);
    for (const piece of leg.pieces) {
      const edge = graph.edges[piece.path];
      if (edge === undefined || edge.ref !== piece.ref || edge.name !== piece.name) {
        throw mismatch(`path ${String(piece.path)}`);
      }
      if (edge.level !== leg.level.index)
        throw mismatch(`path ${String(piece.path)} on another level`);
      if (publicOnly && edge.audience === 'hidden')
        throw mismatch('a hidden path on a public route');
    }
  }
  for (const change of route.changes) {
    const connector = graph.connectors[change.connector];
    if (
      connector === undefined ||
      connector.ref !== change.ref ||
      connector.name !== change.name ||
      connector.kind !== change.kind
    ) {
      throw mismatch(`connector ${String(change.connector)}`);
    }
    if (publicOnly && connector.audience === 'hidden') {
      throw mismatch('a hidden connector on a public route');
    }
    checkLevel(ctx, change.from);
    checkLevel(ctx, change.to);
  }
  for (const end of [route.start, route.end]) {
    if (end.place === null) continue;
    const index = graph.placeIndex(end.place.ref);
    const place = index === undefined ? undefined : graph.places[index];
    if (place === undefined || place.name !== end.place.name || place.level !== end.level.index) {
      throw mismatch(`place ${end.place.ref}`);
    }
    if (publicOnly && place.audience === 'hidden')
      throw mismatch('a hidden place on a public route');
  }
}

/** A vertex of a leg's line where pieces meet: the graph node, and the ways in and out. */
interface Joint {
  readonly node: number;
  readonly arrived: WayfindingRoutePieceV2;
  readonly leaving: WayfindingRoutePieceV2;
}

/** A leg read against the graph. */
interface ReadLeg {
  readonly line: Line;
  /** The joints, by vertex of the line. */
  readonly joints: ReadonlyMap<number, Joint>;
  /** For each piece, the vertices of the line it starts and ends at. */
  readonly spans: readonly (readonly [number, number])[];
}

/** The leg's line in metres, its joints and its pieces' spans, checked against the leg's own line. */
function readLeg(ctx: Context, leg: WayfindingRouteLegV2): ReadLeg {
  const coordinates: WayfindingCoordinate[] = [];
  const joints = new Map<number, Joint>();
  const spans: [number, number][] = [];
  const same = (a: Readonly<WayfindingCoordinate>, b: Readonly<WayfindingCoordinate>) =>
    a[0] === b[0] && a[1] === b[1];
  leg.pieces.forEach((piece, k) => {
    const startsAt = Math.max(0, coordinates.length - 1);
    for (const point of piece.coordinates) {
      const last = coordinates[coordinates.length - 1];
      if (last === undefined || !same(last, point)) coordinates.push([point[0], point[1]]);
    }
    spans.push([startsAt, coordinates.length - 1]);
    const next = leg.pieces[k + 1];
    if (next !== undefined) {
      const edge = item(ctx.graph.edges, piece.path);
      const node = piece.forward ? edge.to : edge.from;
      const at = item(ctx.graph.nodes, node);
      const end = item(piece.coordinates, piece.coordinates.length - 1);
      if (at.lon !== end[0] || at.lat !== end[1])
        throw mismatch('a piece that ends off a junction');
      joints.set(coordinates.length - 1, { node, arrived: piece, leaving: next });
    }
  });
  if (coordinates.length === 0) coordinates.push([...item(leg.coordinates, 0)]);
  const matches =
    leg.pieces.length === 0
      ? leg.coordinates.every((point) => same(point, item(coordinates, 0)))
      : coordinates.length === leg.coordinates.length &&
        coordinates.every((point, n) => same(point, item(leg.coordinates, n)));
  if (!matches) throw mismatch("a leg's line");
  const xy = coordinates.map((point) => toMetres(ctx.frame, point[0], point[1]));
  const along = [0];
  for (let n = 1; n < xy.length; n += 1) {
    along.push(item(along, n - 1) + distanceM(item(xy, n - 1), item(xy, n)));
  }
  return {
    line: { coordinates, xy, along, length: item(along, along.length - 1) },
    joints,
    spans,
  };
}

/** Whether the profile counts a path as a way out of a junction it can see. */
function wayCounts(ctx: Context, edge: WayfindingEdgeV2): boolean {
  if (ctx.publicOnly && edge.audience === 'hidden') return false;
  return ctx.vehicle ? edge.modes !== 'walk' : edge.modes !== 'vehicle';
}

/** The directions of the other ways out of a joint, from the node, `lookM` along each. */
function otherWays(ctx: Context, joint: Joint, at: Xy): number[] {
  const ways: number[] = [];
  for (const link of item(ctx.graph.links, joint.node)) {
    if (link.kind !== 'path') continue;
    const back = link.edge === joint.arrived.path && link.forward !== joint.arrived.forward;
    const out = link.edge === joint.leaving.path && link.forward === joint.leaving.forward;
    if (back || out) continue;
    const edge = item(ctx.graph.edges, link.edge);
    if (!wayCounts(ctx, edge)) continue;
    ways.push(bearing(at, pointAlongEdge(edge, link.forward, WAYFINDING_V2_DIRECTIONS.lookM)));
  }
  return ways;
}

/** A turn's class from its angle (positive left), or null for straight on. */
function turnOf(angle: number): WayfindingTurnV2 | null {
  const d = WAYFINDING_V2_DIRECTIONS;
  const size = Math.abs(angle);
  if (size < d.straightBelowDeg) return null;
  if (size >= d.aroundFromDeg) return 'around';
  const left = angle > 0;
  if (size < d.slightBelowDeg) return left ? 'slight_left' : 'slight_right';
  if (size < d.sharpFromDeg) return left ? 'left' : 'right';
  return left ? 'sharp_left' : 'sharp_right';
}

/** A turn found on a leg, at vertex `vertex` of its line. */
interface Turn {
  readonly vertex: number;
  readonly turn: WayfindingTurnV2;
}

/**
 * The turns of a leg, in order. Each interior vertex's angle is measured between the line
 * `lookM` before it and `lookM` after it. Vertices whose angle is not straight on chain into one
 * bend while they are no more than `foldM` apart; the bend's angle is measured from `lookM`
 * before its first vertex to `lookM` after its last, and it happens at its junction with the
 * largest angle, or at its vertex with the largest angle when it has no junction. A junction
 * straight on, on no bend, is looked at alone, for a fork.
 */
function turnsOf(ctx: Context, line: Line, joints: ReadonlyMap<number, Joint>): Turn[] {
  const d = WAYFINDING_V2_DIRECTIONS;
  const count = line.xy.length;
  const angles: number[] = [];
  for (let n = 1; n < count - 1; n += 1) {
    const s = item(line.along, n);
    const at = item(line.xy, n);
    angles[n] = turnBetween(
      bearing(pointAt(line, s - d.lookM), at),
      bearing(at, pointAt(line, s + d.lookM)),
    );
  }
  const angle = (n: number) => angles[n] ?? 0;
  const groups: number[][] = [];
  let current: number[] = [];
  for (let n = 1; n < count - 1; n += 1) {
    if (Math.abs(angle(n)) < d.straightBelowDeg) continue;
    const previous = current[current.length - 1];
    if (previous !== undefined && item(line.along, n) - item(line.along, previous) > d.foldM) {
      groups.push(current);
      current = [];
    }
    current.push(n);
  }
  if (current.length > 0) groups.push(current);
  const inGroup = new Set(groups.flat());
  for (const vertex of joints.keys()) {
    if (!inGroup.has(vertex)) groups.push([vertex]);
  }
  groups.sort((a, b) => item(a, 0) - item(b, 0));

  const turns: Turn[] = [];
  for (const group of groups) {
    const first = item(group, 0);
    const last = item(group, group.length - 1);
    const net = turnBetween(
      bearing(pointAt(line, item(line.along, first) - d.lookM), item(line.xy, first)),
      bearing(item(line.xy, last), pointAt(line, item(line.along, last) + d.lookM)),
    );
    const biggest = (candidates: number[]) =>
      candidates.reduce((best, n) => (Math.abs(angle(n)) > Math.abs(angle(best)) ? n : best));
    const atJoints = group.filter((n) => joints.has(n));
    const vertex = atJoints.length > 0 ? biggest(atJoints) : biggest(group);
    const joint = joints.get(vertex);
    const turn = turnOf(net);
    if (joint === undefined) {
      // A bend of one path: there is no choice, so only a real corner is said.
      if (turn !== null && Math.abs(net) >= d.slightBelowDeg) turns.push({ vertex, turn });
      continue;
    }
    const at = item(line.xy, vertex);
    const ways = otherWays(ctx, joint, at);
    if (ways.length === 0) {
      // Two paths end to end: no choice either.
      if (turn !== null && Math.abs(net) >= d.slightBelowDeg) turns.push({ vertex, turn });
      continue;
    }
    const out = bearing(at, pointAt(line, item(line.along, vertex) + d.lookM));
    const close = ways.map((way) => turnBetween(way, out)).filter((a) => Math.abs(a) < d.forkDeg);
    if (close.length > 0 && Math.abs(net) < d.slightBelowDeg) {
      const keep = close.every((a) => a > 0)
        ? 'keep_left'
        : close.every((a) => a < 0)
          ? 'keep_right'
          : 'keep_middle';
      turns.push({ vertex, turn: keep });
    } else if (turn !== null) {
      turns.push({ vertex, turn });
    }
  }
  return turns;
}

/** The place of a level worth naming nearest to a point, within `landmarkM`; ties on the reference. */
function landmarkNear(
  ctx: Context,
  level: number,
  at: Xy,
  exclude: { ref: string; name: string } | null,
): { ref: string; name: string } | null {
  const levelInfo = item(ctx.graph.levels, level);
  if (ctx.publicOnly && levelInfo.audience === 'hidden') return null;
  let best: { ref: string; name: string; distance: number; key: string } | null = null;
  for (const place of ctx.graph.places) {
    if (place.level !== level || !LANDMARK_KINDS.has(place.kind)) continue;
    if (ctx.publicOnly && place.audience === 'hidden') continue;
    if (
      exclude !== null &&
      (wayfindingRefKey(place.ref) === wayfindingRefKey(exclude.ref) ||
        place.name.trim().toLowerCase() === exclude.name.trim().toLowerCase())
    ) {
      continue;
    }
    const distance = distanceM(place.xy, at);
    if (distance > WAYFINDING_V2_DIRECTIONS.landmarkM) continue;
    const key = wayfindingRefKey(place.ref);
    if (
      best === null ||
      distance < best.distance ||
      (distance === best.distance && key < best.key)
    ) {
      best = { ref: place.ref, name: place.name, distance, key };
    }
  }
  return best === null ? null : { ref: best.ref, name: best.name };
}

// ---------------------------------------------------------------------------------------------
// Building the steps.

/** What a stretch of walking or driving goes to: what its sentence ends with. */
type Target =
  | { readonly kind: 'landmark' | 'place'; readonly ref: string; readonly name: string }
  | { readonly kind: 'connector'; readonly change: WayfindingRouteChangeV2 }
  | null;

/** The route between two of a leg's marks (its start, its turns, its end). */
interface Stretch {
  readonly distanceM: number;
  readonly line: WayfindingCoordinate[];
  /** The path the whole stretch is on, when it is on one named path. */
  readonly path: { readonly ref: string | null; readonly name: string } | null;
  readonly target: Target;
}

const saysStretch = (stretch: Stretch) => stretch.distanceM >= WAYFINDING_V2_DIRECTIONS.minStretchM;

function capitalised(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * "walk about 40 m along Main Street to Lift A"; nothing for a stretch too short to say.
 * Returns the distance said.
 */
function sayStretch(ctx: Context, s: Sentence, stretch: Stretch, capital: boolean): number | null {
  if (!saysStretch(stretch)) return null;
  const spoken = wayfindingSpokenDistanceV2(stretch.distanceM);
  s.say(`${capital ? capitalised(ctx.verb) : ctx.verb} ${spoken.text}`);
  if (stretch.path !== null) s.say(' along ').name('path', stretch.path.ref, stretch.path.name);
  const { target } = stretch;
  if (target !== null) {
    s.say(' to ');
    if (target.kind === 'connector') {
      const { change } = target;
      const words =
        change.kind !== 'entrance'
          ? CONNECTOR_WORDS[change.kind]
          : change.to.outdoor
            ? 'the exit'
            : 'the entrance';
      s.nameOr('connector', change.ref, change.name, words);
    } else {
      s.name(target.kind, target.ref, target.name);
    }
  }
  return spoken.metres;
}

/** " on Level 1 of Main Building". */
function sayLevel(s: Sentence, level: WayfindingRouteLevelV2): void {
  s.say(' on ').name('level', level.ref, level.name);
  if (level.buildingName !== null) {
    s.say(' of ').name('building', level.building, level.buildingName);
  }
}

/** A step being built. */
interface Draft {
  kind: WayfindingStepKindV2;
  sentence: Sentence;
  distanceM: number;
  saidM: number | null;
  level: WayfindingRouteLevelV2;
  toLevel: WayfindingRouteLevelV2 | null;
  leg: number;
  change: number | null;
  point: WayfindingCoordinate;
  line: WayfindingCoordinate[];
  turn: WayfindingTurnV2 | null;
  side: WayfindingSideV2 | null;
  offPathM: number | null;
  clearanceM: number | null;
}

/** "Take Lift A up to Level 1.", "Drive down Car Park Ramp to Basement 1.", "Go outside through Side Exit." */
function sayChange(ctx: Context, s: Sentence, change: WayfindingRouteChangeV2): void {
  const { from, to } = change;
  const words = CONNECTOR_WORDS[change.kind];
  const go = ctx.vehicle ? 'Drive' : 'Go';
  if (change.kind === 'entrance') {
    // An entrance joins two buildings' levels, or a building's and the ground outside (the
    // contract refuses any other), so it leads either outside or into another building.
    if (to.outdoor) {
      s.say(`${go} outside through `).nameOr('connector', change.ref, change.name, words);
    } else {
      s.say(`${go} through `).nameOr('connector', change.ref, change.name, words);
      s.say(' into ').nameOr('building', to.building, to.buildingName, 'the building');
      s.say(', on ').name('level', to.ref, to.name);
    }
    s.say('.');
    return;
  }
  const way = change.ordinalChange > 0 ? 'up' : change.ordinalChange < 0 ? 'down' : null;
  if (ctx.vehicle) {
    s.say(way === null ? 'Drive ' : `Drive ${way} `);
    s.nameOr('connector', change.ref, change.name, words);
    s.say(' to ');
  } else {
    s.say('Take ').nameOr('connector', change.ref, change.name, words);
    s.say(way === null ? ' to ' : ` ${way} to `);
  }
  s.name('level', to.ref, to.name);
  if (!to.outdoor && to.building !== from.building && to.buildingName !== null) {
    s.say(' in ').name('building', to.building, to.buildingName);
  }
  s.say('.');
}

/** The first step: where the route starts, how to reach the path, and the first stretch. */
function startStep(
  ctx: Context,
  stretch: Stretch,
  draft: Omit<Draft, 'kind' | 'sentence' | 'saidM'>,
): Draft {
  const { start } = ctx.route;
  const d = WAYFINDING_V2_DIRECTIONS;
  const s = new Sentence();
  const far = start.offPathM > d.sayOffPathM;
  const off = wayfindingSpokenDistanceV2(start.offPathM).text;
  let said: number | null = null;
  if (start.place === null) {
    s.say('You are');
    if (start.level.outdoor) s.say(' outside');
    else sayLevel(s, start.level);
    if (far) {
      s.say(`, ${off} from the nearest ${ctx.pathWord}. Go to it`);
      if (saysStretch(stretch)) s.say(', then ');
      said = sayStretch(ctx, s, stretch, false);
      s.say('.');
    } else {
      s.say('.');
      if (saysStretch(stretch)) s.say(' ');
      said = sayStretch(ctx, s, stretch, true);
      if (said !== null) s.say('.');
    }
  } else if (far || saysStretch(stretch)) {
    s.say('From ').name('place', start.place.ref, start.place.name);
    if (!start.level.outdoor) sayLevel(s, start.level);
    if (far) {
      s.say(`, go to the ${ctx.pathWord} ${off} away`);
      if (saysStretch(stretch)) s.say(', then ');
    } else {
      s.say(', ');
    }
    said = sayStretch(ctx, s, stretch, false);
    s.say('.');
  } else {
    s.say('Start at ').name('place', start.place.ref, start.place.name);
    if (!start.level.outdoor) sayLevel(s, start.level);
    s.say('.');
  }
  let clearanceM: number | null = null;
  if (ctx.vehicle && ctx.route.lowestClearanceM !== null) {
    const clearance = clearanceText(ctx.route.lowestClearanceM);
    clearanceM = clearance.metres;
    s.say(` The lowest clearance on this route is ${clearance.text}.`);
  }
  return {
    ...draft,
    kind: 'start',
    sentence: s,
    saidM: said,
    offPathM: far ? start.offPathM : null,
    clearanceM,
  };
}

/**
 * "Room 1.01 is on your left", "…, about 8 m from the path", "You have arrived at Room 1.01",
 * "Room 1.01 is about 8 m from the path here". Returns the distance off the path when said.
 */
function sayArrival(
  ctx: Context,
  s: Sentence,
  side: WayfindingSideV2 | null,
  here: 'here' | 'there',
): number | null {
  const { end } = ctx.route;
  const far = end.offPathM > WAYFINDING_V2_DIRECTIONS.sayOffPathM;
  const off = wayfindingSpokenDistanceV2(end.offPathM).text;
  const destination = () => {
    if (end.place === null) s.say('Your destination');
    else s.name('place', end.place.ref, end.place.name);
  };
  if (side === null) {
    if (!far && here === 'here') {
      s.say('You have arrived');
      if (end.place !== null) s.say(' at ').name('place', end.place.ref, end.place.name);
      return null;
    }
    destination();
    s.say(far ? ` is ${off} from the ${ctx.pathWord} ${here}` : ` is ${here}`);
    return far ? end.offPathM : null;
  }
  destination();
  s.say(` is ${SIDE_WORDS[side]}`);
  if (far) s.say(`, ${off} from the ${ctx.pathWord}`);
  return far ? end.offPathM : null;
}

/** The one step of a route of no length. */
function aloneStep(ctx: Context): Draft {
  const { start, end } = ctx.route;
  const s = new Sentence();
  const samePlace =
    start.place !== null && end.place !== null
      ? wayfindingRefKey(start.place.ref) === wayfindingRefKey(end.place.ref)
      : start.place === null && end.place === null;
  let offPathM: number | null = null;
  if (samePlace) {
    s.say('You are already at ');
    if (end.place === null) s.say('your destination');
    else s.name('place', end.place.ref, end.place.name);
  } else if (start.offPathM > WAYFINDING_V2_DIRECTIONS.sayOffPathM) {
    const off = wayfindingSpokenDistanceV2(start.offPathM).text;
    s.say(`Go to the nearest ${ctx.pathWord}, ${off} from you. `);
    offPathM = sayArrival(ctx, s, null, 'there');
  } else {
    offPathM = sayArrival(ctx, s, null, 'here');
  }
  s.say('.');
  return {
    kind: 'arrive',
    sentence: s,
    distanceM: 0,
    saidM: null,
    level: end.level,
    toLevel: null,
    leg: 0,
    change: null,
    point: [end.point[0], end.point[1]],
    line: [[end.point[0], end.point[1]]],
    turn: null,
    side: null,
    offPathM,
    clearanceM: null,
  };
}

function freeze(draft: Draft): WayfindingStepV2 {
  const coordinate = (point: Readonly<WayfindingCoordinate>): WayfindingCoordinate =>
    Object.freeze([point[0], point[1]]) as unknown as WayfindingCoordinate;
  return Object.freeze({
    kind: draft.kind,
    text: draft.sentence.text,
    distanceM: draft.distanceM,
    saidM: draft.saidM,
    level: draft.level,
    toLevel: draft.toLevel,
    leg: draft.leg,
    change: draft.change,
    point: coordinate(draft.point),
    line: Object.freeze(draft.line.map(coordinate)),
    turn: draft.turn,
    side: draft.side,
    offPathM: draft.offPathM,
    clearanceM: draft.clearanceM,
    names: Object.freeze(draft.sentence.names.map((name) => Object.freeze({ ...name }))),
  });
}

/**
 * The directions for a route of `findWayfindingRouteV2`, given the graph it was found on (for
 * junctions and landmarks): an ordered, frozen list of steps. The route's audience decides what
 * may be named. Throws a TypeError for anything that is not a route or a graph, and for a route
 * that does not match the graph.
 *
 * Each step's `text` is plain text built from fixed phrases and the map's names as they are. The
 * caller must show it as text (a text node, `textContent`), never as HTML.
 */
export function describeWayfindingRouteV2(
  route: WayfindingRouteV2,
  graph: WayfindingGraphV2,
): readonly WayfindingStepV2[] {
  if (!WayfindingGraphV2.is(graph)) throw new TypeError('Directions need a wayfinding graph.');
  const value: unknown = route;
  if (typeof value !== 'object' || value === null || !('kind' in value) || value.kind !== 'route') {
    throw new TypeError('Directions need a route.');
  }
  const ctx: Context = {
    route,
    graph,
    publicOnly: route.audience !== 'all',
    vehicle: route.profile === 'vehicle',
    frame: localFrame(graph.origin),
    verb: route.profile === 'vehicle' ? 'drive' : route.profile === 'step_free' ? 'go' : 'walk',
    pathWord: route.profile === 'vehicle' ? 'road' : 'path',
  };
  checkRoute(ctx);
  const d = WAYFINDING_V2_DIRECTIONS;
  const metres = (point: Readonly<WayfindingCoordinate>) => toMetres(ctx.frame, point[0], point[1]);
  const endPlace = route.end.place;

  if (route.changes.length === 0 && route.legs.every((leg) => leg.pieces.length === 0)) {
    return Object.freeze([freeze(aloneStep(ctx))]);
  }

  const drafts: Draft[] = [];
  const lines: Line[] = [];
  route.legs.forEach((leg, legIndex) => {
    const { line, joints, spans } = readLeg(ctx, leg);
    lines.push(line);
    const turns = turnsOf(ctx, line, joints);
    const landmarks = turns.map((turn) =>
      landmarkNear(ctx, leg.level.index, item(line.xy, turn.vertex), null),
    );
    const change = route.changes[legIndex];
    const legTarget: Target =
      change !== undefined
        ? { kind: 'connector', change }
        : endPlace === null
          ? null
          : { kind: 'place', ref: endPlace.ref, name: endPlace.name };

    // The stretches between the leg's start, its turns and its end.
    const marks = [0, ...turns.map((turn) => turn.vertex), line.xy.length - 1];
    const stretches: Stretch[] = [];
    for (let k = 0; k + 1 < marks.length; k += 1) {
      const from = item(marks, k);
      const to = item(marks, k + 1);
      const isLast = k + 2 === marks.length;
      const landmark = isLast ? null : (landmarks[k] ?? null);
      const target: Target = isLast
        ? legTarget
        : landmark === null
          ? null
          : { kind: 'landmark', ref: landmark.ref, name: landmark.name };
      // The last stretch takes the leg's own length less the rest, so the lengths add up.
      const distance = (isLast ? leg.lengthM : item(line.along, to)) - item(line.along, from);
      const pieces = leg.pieces.filter((_, n) => {
        const [a, b] = item(spans, n);
        return a < to && b > from;
      });
      const name = pieces[0]?.name ?? null;
      const onePath = name !== null && pieces.every((piece) => piece.name === name);
      stretches.push({
        distanceM: Math.max(0, distance),
        line: line.coordinates.slice(from, to + 1).map((point) => [point[0], point[1]]),
        path: onePath ? { ref: pieces[0]?.ref ?? null, name } : null,
        target,
      });
    }
    const first = item(stretches, 0);
    const base = {
      level: leg.level,
      toLevel: null,
      leg: legIndex,
      change: null,
      turn: null,
      side: null,
      offPathM: null,
      clearanceM: null,
    };

    if (legIndex === 0) {
      drafts.push(
        startStep(ctx, first, {
          ...base,
          distanceM: first.distanceM,
          point: [route.start.point[0], route.start.point[1]],
          line: first.line,
        }),
      );
    } else if (leg.pieces.length > 0) {
      if (saysStretch(first)) {
        const s = new Sentence();
        const said = sayStretch(ctx, s, first, true);
        s.say('.');
        drafts.push({
          ...base,
          kind: 'continue',
          sentence: s,
          distanceM: first.distanceM,
          saidM: said,
          point: item(first.line, 0),
          line: first.line,
        });
      } else {
        // Too short to say: the change of level before it carries it.
        const previous = item(drafts, drafts.length - 1);
        previous.distanceM += first.distanceM;
        previous.line.push(...first.line.slice(1));
      }
    }
    turns.forEach((turn, k) => {
      const stretch = item(stretches, k + 1);
      const s = new Sentence().say(TURN_WORDS[turn.turn]);
      const landmark = landmarks[k] ?? null;
      if (landmark !== null) s.say(' at ').name('landmark', landmark.ref, landmark.name);
      if (saysStretch(stretch)) s.say(' and ');
      const said = sayStretch(ctx, s, stretch, false);
      s.say('.');
      drafts.push({
        ...base,
        kind: 'turn',
        sentence: s,
        distanceM: stretch.distanceM,
        saidM: said,
        point: item(stretch.line, 0),
        line: stretch.line,
        turn: turn.turn,
      });
    });
    if (change !== undefined) {
      const s = new Sentence();
      sayChange(ctx, s, change);
      drafts.push({
        ...base,
        kind: change.kind === 'entrance' ? 'door' : 'change_level',
        sentence: s,
        distanceM: change.lengthM,
        saidM: null,
        level: change.from,
        toLevel: change.to,
        change: legIndex,
        point: [change.fromPoint[0], change.fromPoint[1]],
        line: [
          [change.fromPoint[0], change.fromPoint[1]],
          [change.toPoint[0], change.toPoint[1]],
        ],
      });
    }
  });

  // The arrival: its side from the direction of the last `lookM` of the last leg, when that has
  // any length; after a change of level straight to the end, there is no direction to say it from.
  const line = item(lines, lines.length - 1);
  let side: WayfindingSideV2 | null = null;
  if (line.length > 0 && route.end.offPathM >= d.atPlaceM) {
    const end = item(line.xy, line.xy.length - 1);
    const heading = bearing(pointAt(line, line.length - d.lookM), end);
    const angle = turnBetween(heading, bearing(end, metres(route.end.asked)));
    const size = Math.abs(angle);
    side =
      size <= d.aheadDeg
        ? 'ahead'
        : size >= 180 - d.aheadDeg
          ? 'behind'
          : angle > 0
            ? 'left'
            : 'right';
  }
  const s = new Sentence();
  const offPathM = sayArrival(ctx, s, side, 'here');
  const landmark = landmarkNear(
    ctx,
    route.end.level.index,
    metres(route.end.point),
    endPlace === null ? null : { ref: endPlace.ref, name: endPlace.name },
  );
  if (landmark !== null) s.say(', near ').name('landmark', landmark.ref, landmark.name);
  s.say('.');
  drafts.push({
    kind: 'arrive',
    sentence: s,
    distanceM: 0,
    saidM: null,
    level: route.end.level,
    toLevel: null,
    leg: route.legs.length - 1,
    change: null,
    point: [route.end.point[0], route.end.point[1]],
    line: [[route.end.point[0], route.end.point[1]]],
    turn: null,
    side,
    offPathM,
    clearanceM: null,
  });
  return Object.freeze(drafts.map(freeze));
}
