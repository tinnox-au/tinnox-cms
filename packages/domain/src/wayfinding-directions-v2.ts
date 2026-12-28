import {
  WAYFINDING_CONNECTOR_KINDS,
  wayfindingRefKey,
  type WayfindingConnectorKind,
  type WayfindingCoordinate,
  type WayfindingPlaceKindV2,
} from '@tinnox/contracts';
import { WAYFINDING_V2_CHECKS } from './wayfinding-check-v2.ts';
import { WAYFINDING_PLACE_STAND_IN_M } from './wayfinding-checked.ts';
import {
  WayfindingGraphV2,
  type WayfindingEdgeV2,
  type WayfindingGraphConnectorV2,
  type WayfindingGraphPlaceV2,
} from './wayfinding-graph-v2.ts';
import {
  createMetreGrid,
  distanceM,
  item,
  localFrame,
  nearestOnSegment,
  toMetres,
  type MetreGrid,
  type Xy,
} from './wayfinding-metres.ts';
import {
  WAYFINDING_V2_PROFILES,
  type WayfindingRouteChangeV2,
  type WayfindingRouteLegV2,
  type WayfindingRouteLevelV2,
  type WayfindingRoutePieceV2,
  type WayfindingRouteV2,
} from './wayfinding-route-v2.ts';
import { normaliseWayfindingSearch } from './wayfinding-search.ts';

// Directions as text (plan 5.4, step 1.4): a route of the format 2 route finder as an ordered
// list of steps, each a sentence and the data a page needs to list it, highlight it on the map
// and read it aloud. The phone page and the kiosk (plan 6.9) show the same steps.
//
// A wrong turn is a wrong route (threat T29), and these sentences are what a person using a
// screen reader gets instead of the map. So:
// - Every turn comes from the geometry the route travels. A junction (a point where a path the
//   audience can see leaves besides the ways in and out) is always judged alone: its way in and
//   way out are measured over `lookM`, but no further than the neighbouring junction, said bend
//   or vertex that turns by `straightBelowDeg`, with a floor of `lookFloorM`. Two junctions a few
//   metres apart are two turns, and so are two half a metre apart: only two nearer than the
//   checker's smallest snap distance, which no checked map has (a crossroads drawn as two
//   nodes and a stub), are one. Between junctions, the bends of a path (with no other way to take)
//   chain into one bend while they are within `foldM` of each other and the chain spans no more
//   than `chainMaxM`: a wobble or a jog in the drawing gives no "turn left, then turn right in
//   1 m". A chain turns by its corners' own angles added up, never wrapped past 180 degrees.
// - A junction is said from `straightBelowDeg`; a bend, where there is no choice, from
//   `slightBelowDeg`. A turn off a way that goes on straight is a slight turn; going on near
//   straight is "keep left" or "keep right" when another way out is about as close to straight
//   on (`keepMarginDeg`) or close to the route's own way (`forkDeg`). Where another way on the
//   same side would fit the same word, two are told by shape ("take the sharper left") and three
//   or more counted from straight ahead ("take the second left, counting from straight ahead").
//   "Turn around" is only a reversal at one point; corners of one path that add up to a turn
//   back are said one by one, or "follow the path as it turns back" for a tight curve.
// - A stretch ends where it ends ("walk about 90 metres to a left turn", "to a fork"); the next
//   step gives the order, so an order is never given twice.
// - Nothing says a compass direction ("head north"): a person indoors cannot use one, and a step
//   must not change when the map is turned. Mirroring the map swaps left and right and nothing
//   else (the property tests hold this). The way to set off is said where the route gives it:
//   from a start off the path ("go to the path, then turn left"), from a dead end, or towards
//   something named straight ahead. Elsewhere it is said by one thing within `landmarkM` and the
//   side it is on ("set off with Stairs A on your right", `setOffCue`), and only where that is
//   true of the route's way and false of every other way out; a step that has no such thing has
//   `needsMap`. A door, a lift or an escalator has no facing direction in the format, so nothing
//   is said from the way a person comes out of one.
// - The steps' distances add up to the route's length, and every step's point is on the route.
//
// Names. Under the public audience (the route's own, never a choice here), a hidden place,
// level, building, path or connector is never named: the route finder already keeps them out of
// a public route, `checkRoute` checks that again against the graph, and landmarks are picked
// only among what the public may see. A route that does not match the graph (see `checkRoute`
// for exactly what is compared) is refused with a TypeError rather than described.
//
// Text. Names are text from outside the CMS (an imported map). A sentence is built by
// concatenation from a closed set of phrases below, with each name inserted exactly as it is:
// nothing here interprets a name (no template syntax, no `String.replace` patterns, no markup),
// and nothing here builds HTML. The caller must put `text` in a text node (`textContent`), never
// in `innerHTML` or a MapLibre HTML popup. A name can still read like an instruction ("Lift. Then
// turn right"), so each step also gives its sentence as `parts`, fixed text and names apart, for
// a page to render or speak names distinctly.
//
// English only, written to be read aloud: units in words ("about 40 metres"). Names are inserted
// without an article ("Take Lift A", "near Toilets"): whether a name wants "the" is not something
// the map says. A place is never the subject of "is" ("Your destination, Toilets, is on your
// left"), so a plural name needs no agreement.

/** The thresholds directions decide by, in metres and degrees. */
export const WAYFINDING_V2_DIRECTIONS = Object.freeze({
  /** A turn's way in and way out are measured over this, or less where a neighbour is nearer. */
  lookM: 5,
  /** ...but a junction's over no less than this, whatever lies nearer. */
  lookFloorM: 1,
  /** Bends of a path (no junction between) no further apart than this are one bend. */
  foldM: 5,
  /** A chain of bends spans no more than this; past it, a new bend starts. */
  chainMaxM: 10,
  /** A change of direction below this is straight on. */
  straightBelowDeg: 20,
  /** From `straightBelowDeg` to below this is a slight turn; a bend with no junction is said from here. */
  slightBelowDeg: 50,
  /** From this, a turn is sharp. */
  sharpFromDeg: 130,
  /** From this, a turn at one point is a turn around. */
  aroundFromDeg: 165,
  /** Another way out within this of the route's own way makes going on "keep left" or "keep right"... */
  forkDeg: 30,
  /** ...and so does one no further from straight on than the route's way plus this. */
  keepMarginDeg: 15,
  /** In a cluster of junctions, a way within this of the route's own is beside it: "take the middle way". */
  keepSameDeg: 5,
  /** A landmark is a place no further than this from the turn or the arrival, on the same level. */
  landmarkM: 5,
  /** Within this, a turn is "at" the landmark; further, "near" it. */
  landmarkAtM: 3,
  /** A landmark more than this past the turn, along the way in, is not named for it. */
  landmarkPastM: 2,
  /** The destination within this angle of straight on is ahead; within it of straight back, behind. */
  aheadDeg: 30,
  /** A destination point no further than this from the path is where the route ends: no side is said. */
  atPlaceM: 0.5,
  /** An end further than this from its path has that distance said. */
  sayOffPathM: 5,
  /**
   * A stretch shorter than this has no "walk about" of its own; a start this far off the path
   * says which way to turn on it.
   */
  minStretchM: 1,
  /** A person sets off by a thing no nearer than this (and within `landmarkM`): nearer, it has no side. */
  setOffFromM: 1,
  /**
   * What is said of the way to set off is true of the route's way by at least this, and false of
   * every other way out by at least this.
   */
  setOffClearDeg: 15,
  /** A thing whose name another thing within this could be meant by is not one to set off by. */
  setOffAloneM: 25,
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
  /** Going on near straight where another way is about as straight: the route is left of it. */
  'keep_left',
  'keep_right',
  /** Between two or more such ways. */
  'keep_middle',
  /** Back the way the route came, at one point. */
  'around',
  /** A path with no junction that curves back on itself: "follow the path as it turns back". */
  'follow_back',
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

/** A piece of a sentence: our own words, or a name from the map. */
export type WayfindingStepPartV2 =
  | { readonly kind: 'text'; readonly text: string }
  | ({ readonly kind: 'name' } & WayfindingStepNameV2);

/** One step of the directions. */
export interface WayfindingStepV2 {
  readonly kind: WayfindingStepKindV2;
  /** The sentence (one or two), plain English text: `parts` joined. Put it in a text node: it is not HTML. */
  readonly text: string;
  /** The sentence in order, our words and the map's names apart. */
  readonly parts: readonly WayfindingStepPartV2[];
  /** The route length this step covers, in metres: the stretch after its point, or a connector's. */
  readonly distanceM: number;
  /** The distance the sentence says ("about 40 metres" is 40), or null when it says none. */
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
  /**
   * For a turn, which way. For a start off the path, which way to turn on reaching it (`left`,
   * `right` or `around`; null for straight on). Otherwise null.
   */
  readonly turn: WayfindingTurnV2 | null;
  /**
   * For a turn told apart from other ways on its side that fit the same word, its number among
   * them from straight ahead outwards (with two, 1 is "the gentler", 2 "the sharper"); otherwise
   * null.
   */
  readonly exit: number | null;
  /** How many ways on its side `exit` counts among, the route's own included; otherwise null. */
  readonly among: number | null;
  /** For the arrival, the destination's side, or null when the route gives no direction to say it from. */
  readonly side: WayfindingSideV2 | null;
  /** For the start and the arrival, the distance off the path when the sentence says it; otherwise null. */
  readonly offPathM: number | null;
  /** On the start of a vehicle's route, the lowest clearance it passes under, as said; otherwise null. */
  readonly clearanceM: number | null;
  /**
   * True when the step sets off on a level (the start, or after a change of level or a door)
   * and the way to set off is not known: the start is not off the path (where the step says
   * which way to turn on reaching it), its first point is not a dead end (a node with one way
   * out), the stretch does not head straight for something it names, and nothing near tells its
   * way from every other (`setOffCue`). A page should show the map for it.
   */
  readonly needsMap: boolean;
  /** The names the sentence uses, in its order. */
  readonly names: readonly WayfindingStepNameV2[];
}

/** A distance as a person says it: the number and the words ("about 40 metres"). */
export interface WayfindingSpokenDistanceV2 {
  /** The rounded distance in metres. */
  readonly metres: number;
  readonly text: string;
}

/**
 * A distance rounded as a person says it: to the metre under 10 m (never 0), to 5 m under 100 m,
 * to 10 m under a kilometre, then to a tenth of a kilometre; in words, for reading aloud.
 */
export function wayfindingSpokenDistanceV2(metres: number): WayfindingSpokenDistanceV2 {
  if (!Number.isFinite(metres) || metres < 0) {
    throw new RangeError('a distance is a finite number of metres');
  }
  const step = metres < 10 ? 1 : metres < 100 ? 5 : metres < 1000 ? 10 : 100;
  const rounded = Math.max(1, Math.round(metres / step) * step);
  if (rounded >= 1000) {
    const km = Math.round(rounded / 100) / 10;
    return {
      // Not `km * 1000`: 16.1 * 1000 is 16100.000000000002.
      metres: rounded,
      text: `about ${String(km)} ${km === 1 ? 'kilometre' : 'kilometres'}`,
    };
  }
  return {
    metres: rounded,
    text: `about ${String(rounded)} ${rounded === 1 ? 'metre' : 'metres'}`,
  };
}

/** A clearance as said: down to the centimetre, so it is never more than the map says. */
function clearanceText(metres: number): { metres: number; text: string } {
  const cm = Math.floor(metres * 100 + 1e-6);
  return { metres: cm / 100, text: `${String(cm / 100)} metres` };
}

// ---------------------------------------------------------------------------------------------
// Sentences. Only these phrases make a sentence; a name goes in through `name` alone.

class Sentence {
  readonly parts: WayfindingStepPartV2[] = [];
  /** What it calls by a word, for want of a name: "the exit". */
  readonly unnamed: WayfindingStepNameV2[] = [];
  say(text: string): this {
    const last = this.parts[this.parts.length - 1];
    if (last?.kind === 'text')
      this.parts[this.parts.length - 1] = { kind: 'text', text: last.text + text };
    else if (text !== '') this.parts.push({ kind: 'text', text });
    return this;
  }
  name(role: WayfindingNameRoleV2, ref: string | null, name: string): this {
    this.parts.push({ kind: 'name', role, ref, name });
    return this;
  }
  /** A name, or the words for it when it has none. */
  nameOr(role: WayfindingNameRoleV2, ref: string | null, name: string | null, words: string): this {
    if (name !== null) return this.name(role, ref, name);
    this.unnamed.push({ role, ref, name: words });
    return this.say(words);
  }
  get names(): WayfindingStepNameV2[] {
    return this.parts.flatMap((part) =>
      part.kind === 'name' ? [{ role: part.role, ref: part.ref, name: part.name }] : [],
    );
  }
  get text(): string {
    return this.parts.map((part) => (part.kind === 'text' ? part.text : part.name)).join('');
  }
}

const CONNECTOR_WORDS: Readonly<Record<WayfindingConnectorKind, string>> = {
  lift: 'the lift',
  stairs: 'the stairs',
  escalator: 'the escalator',
  ramp: 'the ramp',
  travelator: 'the travelator',
  entrance: 'the entrance',
};

const TURN_WORDS: Readonly<Record<WayfindingTurnV2, string>> = {
  slight_left: 'turn slightly left',
  left: 'turn left',
  sharp_left: 'turn sharp left',
  slight_right: 'turn slightly right',
  right: 'turn right',
  sharp_right: 'turn sharp right',
  keep_left: 'keep left',
  keep_right: 'keep right',
  keep_middle: 'take the middle way',
  around: 'turn around',
  follow_back: 'follow the way as it turns back',
};

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'];

/**
 * "Turn left"; of two ways on one side "Take the sharper left" or "Take the gentler left"; of
 * three or more "Take the second left, counting from straight ahead"; "Follow the path as it
 * turns back".
 */
function turnWords(
  turn: {
    readonly turn: WayfindingTurnV2;
    readonly exit: number | null;
    readonly among: number | null;
  },
  pathWord: string,
): string {
  const side = turn.turn.endsWith('left') ? 'left' : 'right';
  if (turn.turn === 'follow_back') return `Follow the ${pathWord} as it turns back`;
  if (turn.exit === null || turn.among === null) return capitalised(TURN_WORDS[turn.turn]);
  if (turn.among === 2) return `Take the ${turn.exit === 2 ? 'sharper' : 'gentler'} ${side}`;
  const ordinal = ORDINALS[turn.exit - 1] ?? `number ${String(turn.exit)}`;
  return `Take the ${ordinal} ${side}, counting from straight ahead`;
}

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

function capitalised(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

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

/** The side something is on, from its angle off straight on (positive left). */
function sideAt(angle: number): WayfindingSideV2 {
  const { aheadDeg } = WAYFINDING_V2_DIRECTIONS;
  const size = Math.abs(angle);
  if (size <= aheadDeg) return 'ahead';
  if (size >= 180 - aheadDeg) return 'behind';
  return angle > 0 ? 'left' : 'right';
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
  const [a, b] = [item(line.xy, low - 1), item(line.xy, low)];
  const [sa, sb] = [item(line.along, low - 1), item(line.along, low)];
  const t = sb === sa ? 0 : (s - sa) / (sb - sa);
  return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
}

/** The point `s` metres along an edge from one of its ends, clipped to the other. */
function pointAlongEdge(edge: WayfindingEdgeV2, forward: boolean, s: number): Xy {
  const total = edge.lengthM;
  const target = forward ? Math.min(s, total) : Math.max(0, total - s);
  let n = 1;
  if (forward) {
    while (n < edge.alongM.length - 1 && item(edge.alongM, n) < target) n += 1;
  } else {
    n = edge.alongM.length - 1;
    while (n > 1 && item(edge.alongM, n - 1) > target) n -= 1;
  }
  const [a, b] = [item(edge.xy, n - 1), item(edge.xy, n)];
  const [sa, sb] = [item(edge.alongM, n - 1), item(edge.alongM, n)];
  const t = sb === sa ? 0 : Math.min(1, Math.max(0, (target - sa) / (sb - sa)));
  return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
}

// ---------------------------------------------------------------------------------------------
// The route's shape, then the route against the graph.

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const isIndex = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0;
const isStringOrNull = (value: unknown) => value === null || typeof value === 'string';
const isCoordinate = (value: unknown) =>
  Array.isArray(value) && value.length === 2 && value.every(isFiniteNumber);
const isLine = (value: unknown, min: number) =>
  Array.isArray(value) && value.length >= min && value.every(isCoordinate);

function isLevel(value: unknown): boolean {
  return (
    isObject(value) &&
    isIndex(value.index) &&
    typeof value.ref === 'string' &&
    typeof value.name === 'string' &&
    typeof value.shortName === 'string' &&
    isFiniteNumber(value.ordinal) &&
    isStringOrNull(value.building) &&
    isStringOrNull(value.buildingName) &&
    typeof value.outdoor === 'boolean'
  );
}

function isEnd(value: unknown): boolean {
  if (!isObject(value)) return false;
  const { place } = value;
  return (
    isLevel(value.level) &&
    isCoordinate(value.asked) &&
    isCoordinate(value.point) &&
    isFiniteNumber(value.offPathM) &&
    value.offPathM >= 0 &&
    (place === null ||
      (isObject(place) &&
        typeof place.ref === 'string' &&
        typeof place.name === 'string' &&
        typeof place.kind === 'string' &&
        isStringOrNull(place.code)))
  );
}

/** Whether `value` has the shape of a route of `findWayfindingRouteV2`, every field this module reads. */
function isRouteShape(value: unknown): value is WayfindingRouteV2 {
  if (!isObject(value) || value.kind !== 'route') return false;
  const { legs, changes } = value;
  return (
    (WAYFINDING_V2_PROFILES as readonly unknown[]).includes(value.profile) &&
    (value.vehicleHeightM === null || isFiniteNumber(value.vehicleHeightM)) &&
    (value.audience === 'public' || value.audience === 'all') &&
    isEnd(value.start) &&
    isEnd(value.end) &&
    isFiniteNumber(value.lengthM) &&
    (value.lowestClearanceM === null || isFiniteNumber(value.lowestClearanceM)) &&
    Array.isArray(legs) &&
    legs.length >= 1 &&
    legs.every(
      (leg) =>
        isObject(leg) &&
        isLevel(leg.level) &&
        isLine(leg.coordinates, 2) &&
        isFiniteNumber(leg.lengthM) &&
        Array.isArray(leg.pieces) &&
        leg.pieces.every(
          (piece) =>
            isObject(piece) &&
            isIndex(piece.path) &&
            isStringOrNull(piece.ref) &&
            isStringOrNull(piece.name) &&
            typeof piece.forward === 'boolean' &&
            isFiniteNumber(piece.lengthM) &&
            isLine(piece.coordinates, 2),
        ),
    ) &&
    Array.isArray(changes) &&
    changes.every(
      (change) =>
        isObject(change) &&
        isIndex(change.connector) &&
        typeof change.ref === 'string' &&
        (WAYFINDING_CONNECTOR_KINDS as readonly unknown[]).includes(change.kind) &&
        isStringOrNull(change.name) &&
        isLevel(change.from) &&
        isLevel(change.to) &&
        isCoordinate(change.fromPoint) &&
        isCoordinate(change.toPoint) &&
        isFiniteNumber(change.ordinalChange) &&
        isFiniteNumber(change.lengthM),
    )
  );
}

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
  /** The references (by key) of the route's own start and end places: never a turn's landmark. */
  readonly endPlaces: ReadonlySet<string>;
  /** Per level, the places worth naming, in a grid; made when first asked for. */
  readonly landmarkGrids: Map<number, MetreGrid>;
  /** Per level, the junctions (nodes with three or more ways the audience sees), in a grid. */
  readonly junctionGrids: Map<number, MetreGrid>;
  /** What is left of `MAX_ROOM_WORK` for these directions. */
  readonly roomWork: { left: number };
}

const sameCoordinate = (a: Readonly<WayfindingCoordinate>, b: Readonly<WayfindingCoordinate>) =>
  a[0] === b[0] && a[1] === b[1];
const CLOSE_M = 1e-3;
/** Junctions nearer each other than this are one: the checker's smallest snap distance. */
const MERGE_BELOW_M = WAYFINDING_V2_CHECKS.indoor.snapM;

/** Checks a level of the route against the graph: its index, reference, names, ordinal, building and audience. */
function checkLevel(ctx: Context, level: WayfindingRouteLevelV2): void {
  const known = ctx.graph.levels[level.index];
  if (
    known === undefined ||
    known.ref !== level.ref ||
    known.name !== level.name ||
    known.shortName !== level.shortName ||
    known.ordinal !== level.ordinal ||
    known.outdoor !== level.outdoor ||
    known.building !== level.building
  ) {
    throw mismatch(`level ${String(level.index)}`);
  }
  if (ctx.publicOnly && known.audience === 'hidden') {
    throw mismatch('a hidden level on a public route');
  }
  const building =
    ctx.publicOnly && known.buildingAudience === 'hidden' ? null : known.buildingName;
  if (level.buildingName !== building) throw mismatch(`the building of level ${level.ref}`);
}

/** Whether a path or connector of these modes admits the route's profile. */
function modesAdmit(ctx: Context, modes: string): boolean {
  return ctx.vehicle ? modes !== 'walk' : modes !== 'vehicle';
}

/**
 * Checks the route against the graph before anything is said from it, and throws a TypeError at
 * the first difference. Compared, for every leg, change and end:
 * - each level: as `checkLevel` (index, reference, name, short name, ordinal, outdoor, building,
 *   building name as the audience may see it), and never hidden on a public route;
 * - each piece: its path's reference and name, its level is the leg's, its profile may use it
 *   (modes; step-free), never hidden on a public route; its ends meet the next piece at the
 *   graph's node (`readLeg`), and the leg's line and length are its pieces' (`readLeg`);
 * - each change: its connector's reference, name and kind, its profile may use it (modes;
 *   step-free, never stairs or an escalator), never hidden on a public route; its two levels are
 *   levels the connector serves, its two points are the connector's points there, and its
 *   ordinal change and length follow from them; the legs either side are on its two levels and
 *   end and start at its two points;
 * - the profile and the vehicle's height; for a vehicle, the lowest clearance of the paths and
 *   connectors used (null for walking), which is above the vehicle's height;
 * - each end: its level is the first or last leg's, its point is the leg's first or last
 *   coordinate, its distance off the path is the distance from what was asked; a place end is
 *   the graph's place by reference, with its name, level and point, never hidden on a public
 *   route; and the route's length is its legs' and changes'.
 */
function checkRoute(ctx: Context): void {
  const { route, graph, publicOnly } = ctx;
  const metres = (point: Readonly<WayfindingCoordinate>) => toMetres(ctx.frame, point[0], point[1]);
  if (route.legs.length !== route.changes.length + 1) throw mismatch('legs and changes');
  if ((route.profile === 'vehicle') !== (route.vehicleHeightM !== null)) {
    throw mismatch('the profile and the vehicle height');
  }
  if (route.vehicleHeightM !== null && !(route.vehicleHeightM > 0))
    throw mismatch('the vehicle height');
  let lowest: number | null = null;
  const clearance = (height: number | null) => {
    if (height !== null && (lowest === null || height < lowest)) lowest = height;
  };
  let total = 0;
  route.legs.forEach((leg, n) => {
    checkLevel(ctx, leg.level);
    total += leg.lengthM;
    for (const piece of leg.pieces) {
      const edge = graph.edges[piece.path];
      if (edge === undefined || edge.ref !== piece.ref || edge.name !== piece.name) {
        throw mismatch(`path ${String(piece.path)}`);
      }
      if (edge.level !== leg.level.index)
        throw mismatch(`path ${String(piece.path)} on another level`);
      if (publicOnly && edge.audience === 'hidden')
        throw mismatch('a hidden path on a public route');
      if (!modesAdmit(ctx, edge.modes) || (route.profile === 'step_free' && !edge.stepFree)) {
        throw mismatch(`path ${String(piece.path)} for this profile`);
      }
      clearance(edge.maxHeightM);
    }
    const change = route.changes[n];
    if (change === undefined) return;
    total += change.lengthM;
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
    if (
      !modesAdmit(ctx, connector.modes) ||
      (route.profile === 'step_free' &&
        (!connector.stepFree || connector.kind === 'stairs' || connector.kind === 'escalator'))
    ) {
      throw mismatch(`connector ${connector.ref} for this profile`);
    }
    clearance(connector.maxHeightM);
    checkLevel(ctx, change.from);
    checkLevel(ctx, change.to);
    const pointOn = (level: number) => {
      const at = connector.points.find((p) => p.level === level);
      if (at === undefined)
        throw mismatch(`connector ${connector.ref} does not serve level ${String(level)}`);
      const node = item(graph.nodes, at.node);
      return [node.lon, node.lat] as const;
    };
    const next = item(route.legs, n + 1);
    if (
      change.from.index === change.to.index ||
      !sameCoordinate(pointOn(change.from.index), change.fromPoint) ||
      !sameCoordinate(pointOn(change.to.index), change.toPoint) ||
      change.ordinalChange !== change.to.ordinal - change.from.ordinal ||
      Math.abs(distanceM(metres(change.fromPoint), metres(change.toPoint)) - change.lengthM) >
        CLOSE_M ||
      leg.level.index !== change.from.index ||
      next.level.index !== change.to.index ||
      !sameCoordinate(item(leg.coordinates, leg.coordinates.length - 1), change.fromPoint) ||
      !sameCoordinate(item(next.coordinates, 0), change.toPoint)
    ) {
      throw mismatch(`change ${String(n)}`);
    }
  });
  if (
    route.profile === 'vehicle'
      ? route.lowestClearanceM !== lowest
      : route.lowestClearanceM !== null
  ) {
    throw mismatch('the lowest clearance');
  }
  // The route finder never sends a vehicle under a clearance no higher than itself; a route that
  // says so was altered, and is not described as a way that vehicle can drive.
  if (route.vehicleHeightM !== null && lowest !== null && !(lowest > route.vehicleHeightM)) {
    throw mismatch('a clearance no higher than the vehicle');
  }
  if (Math.abs(total - route.lengthM) > CLOSE_M) throw mismatch("the route's length");
  const first = item(route.legs, 0);
  const last = item(route.legs, route.legs.length - 1);
  for (const [end, leg, point] of [
    [route.start, first, item(first.coordinates, 0)],
    [route.end, last, item(last.coordinates, last.coordinates.length - 1)],
  ] as const) {
    checkLevel(ctx, end.level);
    if (end.level.index !== leg.level.index || !sameCoordinate(end.point, point)) {
      throw mismatch('an end of the route');
    }
    if (Math.abs(distanceM(metres(end.asked), metres(end.point)) - end.offPathM) > CLOSE_M) {
      throw mismatch('the distance of an end off the path');
    }
    if (end.place === null) continue;
    const index = graph.placeIndex(end.place.ref);
    const place = index === undefined ? undefined : graph.places[index];
    if (
      place === undefined ||
      place.ref !== end.place.ref ||
      place.name !== end.place.name ||
      place.kind !== end.place.kind ||
      place.code !== end.place.code ||
      place.level !== end.level.index ||
      place.lon !== end.asked[0] ||
      place.lat !== end.asked[1]
    ) {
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

/** The leg's line in metres, its joints and its pieces' spans, checked against the leg's own line and length. */
function readLeg(ctx: Context, leg: WayfindingRouteLegV2): ReadLeg {
  const coordinates: WayfindingCoordinate[] = [];
  const joints = new Map<number, Joint>();
  const spans: [number, number][] = [];
  leg.pieces.forEach((piece, k) => {
    const startsAt = Math.max(0, coordinates.length - 1);
    if (
      k > 0 &&
      !sameCoordinate(item(coordinates, coordinates.length - 1), item(piece.coordinates, 0))
    ) {
      throw mismatch('pieces that do not meet');
    }
    for (const point of piece.coordinates) {
      const last = coordinates[coordinates.length - 1];
      if (last === undefined || !sameCoordinate(last, point))
        coordinates.push([point[0], point[1]]);
    }
    spans.push([startsAt, coordinates.length - 1]);
    const next = leg.pieces[k + 1];
    if (next !== undefined) {
      const edge = item(ctx.graph.edges, piece.path);
      const node = piece.forward ? edge.to : edge.from;
      const at = item(ctx.graph.nodes, node);
      const end = item(piece.coordinates, piece.coordinates.length - 1);
      if (at.lon !== end[0] || at.lat !== end[1]) {
        throw mismatch('a piece that ends off a junction');
      }
      joints.set(coordinates.length - 1, { node, arrived: piece, leaving: next });
    }
  });
  if (coordinates.length === 0) coordinates.push([...item(leg.coordinates, 0)]);
  const matches =
    leg.pieces.length === 0
      ? leg.coordinates.every((point) => sameCoordinate(point, item(coordinates, 0)))
      : coordinates.length === leg.coordinates.length &&
        coordinates.every((point, n) => sameCoordinate(point, item(leg.coordinates, n)));
  if (!matches) throw mismatch("a leg's line");
  const xy = coordinates.map((point) => toMetres(ctx.frame, point[0], point[1]));
  const along = [0];
  for (let n = 1; n < xy.length; n += 1) {
    along.push(item(along, n - 1) + distanceM(item(xy, n - 1), item(xy, n)));
  }
  const length = item(along, along.length - 1);
  if (Math.abs(length - leg.lengthM) > CLOSE_M) throw mismatch("a leg's length");
  return { line: { coordinates, xy, along, length }, joints, spans };
}

/** Whether the audience can see a path: any path for the organisation, a public one for the public. */
function pathSeen(ctx: Context, edge: WayfindingEdgeV2): boolean {
  return !(ctx.publicOnly && edge.audience === 'hidden');
}

/**
 * The directions of the other ways out of a joint, from the node, `lookM` along each (or the
 * whole path when shorter). Every path the audience can see counts, whatever its modes: a
 * walker at a road that goes straight on must still be told to keep left.
 */
function otherWays(ctx: Context, joint: Joint, at: Xy): number[] {
  const ways: number[] = [];
  for (const link of item(ctx.graph.links, joint.node)) {
    if (link.kind !== 'path') continue;
    const back = link.edge === joint.arrived.path && link.forward !== joint.arrived.forward;
    const out = link.edge === joint.leaving.path && link.forward === joint.leaving.forward;
    if (back || out) continue;
    const edge = item(ctx.graph.edges, link.edge);
    if (!pathSeen(ctx, edge)) continue;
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

/** A leg's line with its turns and the raw angle at each vertex. */
interface LegShape {
  readonly line: Line;
  readonly turns: LegTurn[];
  readonly raw: number[];
}

/** How a turn is told: its word, and where other ways on its side fit the same word, how. */
interface Told {
  readonly turn: WayfindingTurnV2;
  /** Its number among the ways on its side, from straight ahead outwards; null when not counted. */
  readonly exit: number | null;
  /** How many ways on its side it is counted among, itself included; null when not counted. */
  readonly among: number | null;
}

/** A turn found on a leg, at vertex `vertex` of its line. */
interface LegTurn extends Told {
  readonly vertex: number;
  /** The direction of the way in, for the landmark's "past the turn". */
  readonly inBearing: number;
  /** The junction's nodes (more than one where junctions within `minStretchM` are one); none for a bend. */
  readonly nodes: readonly number[];
}

/**
 * A turn word, counted among the other ways on its side when one of them fits the same word or
 * lies within `forkDeg` of it: counted from straight ahead outwards, so the gentlest is first.
 */
function told(turn: WayfindingTurnV2, route: number, others: readonly number[]): Told {
  const d = WAYFINDING_V2_DIRECTIONS;
  const size = Math.abs(route);
  const sameSide = others.filter(
    (other) =>
      Math.sign(other) === Math.sign(route) &&
      Math.abs(other) >= d.straightBelowDeg &&
      Math.abs(other) < d.aroundFromDeg,
  );
  const alike = sameSide.some(
    (other) => turnOf(other) === turn || Math.abs(turnBetween(other, route)) < d.forkDeg,
  );
  if (!alike) return { turn, exit: null, among: null };
  return {
    turn,
    exit: 1 + sameSide.filter((other) => Math.abs(other) < size).length,
    among: sameSide.length + 1,
  };
}

/**
 * How a junction is said. `route` is the way out's angle from straight on (positive left),
 * `others` the other ways'. Null when it is not said: straight on with no way as straight.
 */
function junctionTurn(route: number, others: readonly number[], cluster: boolean): Told | null {
  const d = WAYFINDING_V2_DIRECTIONS;
  const size = Math.abs(route);
  const turn = turnOf(route);
  if (size < d.slightBelowDeg) {
    // A branch off a way that goes on straight is a slight turn, not a fork.
    const straightOn = others.some((other) => Math.abs(other) < d.straightBelowDeg);
    if (turn !== null && straightOn) return told(turn, route, others);
    // Going on near straight: is another way about as straight, or close beside it?
    const rivals = others.filter(
      (other) =>
        Math.abs(turnBetween(other, route)) < d.forkDeg ||
        Math.abs(other) <= size + d.keepMarginDeg,
    );
    if (rivals.length > 0) {
      // In junctions drawn as two close points, two ways can leave side by side: one within
      // `keepSameDeg` of the route's own is on neither side, and the route is the middle way.
      const beside =
        cluster && rivals.some((other) => Math.abs(turnBetween(other, route)) < d.keepSameDeg);
      const keep: WayfindingTurnV2 = beside
        ? 'keep_middle'
        : rivals.every((other) => route > other)
          ? 'keep_left'
          : rivals.every((other) => route < other)
            ? 'keep_right'
            : 'keep_middle';
      return { turn: keep, exit: null, among: null };
    }
    return turn === null ? null : told(turn, route, others);
  }
  if (turn === null) return null;
  if (turn === 'around') return { turn, exit: null, among: null };
  return told(turn, route, others);
}

/**
 * The turns of a leg, in order, and the raw angle at each vertex (between its two segments).
 *
 * Junctions: joints where a way the audience sees leaves besides the ways in and out. Junctions
 * nearer each other than `MERGE_BELOW_M` (the checker's smallest snap distance, so never on a
 * checked map: a crossroads drawn as two nodes and a stub) are one, measured in before the
 * first and out after the last, while their corners add up to less than 180 degrees either
 * way; never the stub's corners one by one. Each is judged alone: its way
 * in is measured from `lookM` back, but no further than the previous junction, said bend or
 * vertex that turns by `straightBelowDeg` or more, with a floor of `lookFloorM`; its way out
 * likewise.
 *
 * Bends, between junctions: vertices whose angle (measured over `lookM`, up to the junctions
 * either side) is not straight on chain while each is within `foldM` of the last and the chain
 * spans no more than `chainMaxM`. A chain's turn is the sum of its corners' own angles (never
 * the difference of its end bearings, which wraps past 180 degrees), said from `slightBelowDeg`
 * at its sharpest vertex. A chain whose corners add up to `aroundFromDeg` or more is said corner
 * by corner, each measured up to its neighbours; if no corner is a turn of its own (a tight
 * curve), it is one step: "follow the path as it turns back".
 */
function turnsOf(
  ctx: Context,
  line: Line,
  joints: ReadonlyMap<number, Joint>,
): { turns: LegTurn[]; raw: number[] } {
  const count = line.xy.length;
  const raw: number[] = new Array<number>(count).fill(0);
  for (let n = 1; n < count - 1; n += 1) {
    raw[n] = turnBetween(
      bearing(item(line.xy, n - 1), item(line.xy, n)),
      bearing(item(line.xy, n), item(line.xy, n + 1)),
    );
  }
  const { ways, groups } = junctionGroups(ctx, line, joints, raw);
  const inJunction = new Set<number>();
  for (const group of groups) {
    for (let n = item(group, 0); n <= item(group, group.length - 1); n += 1) inJunction.add(n);
  }
  const bends = bendsOf(line, raw, inJunction);
  const turns = [...bends, ...junctionTurns(line, raw, joints, ways, groups, bends)];
  turns.sort((a, b) => a.vertex - b.vertex);
  return { turns, raw };
}

/** The direction a line comes into its vertex `n` by, looking back to `back` metres along it at most. */
function wayIn(line: Line, n: number, back: number): number {
  const reach = Math.max(item(line.along, n) - WAYFINDING_V2_DIRECTIONS.lookM, back);
  return bearing(pointAt(line, reach), item(line.xy, n));
}

/** The direction a line leaves its vertex `n` by, looking on to `ahead` metres along it at most. */
function wayOut(line: Line, n: number, ahead: number): number {
  const reach = Math.min(item(line.along, n) + WAYFINDING_V2_DIRECTIONS.lookM, ahead);
  return bearing(item(line.xy, n), pointAt(line, reach));
}

/**
 * For every vertex of a line, how far along the line the last vertex before it that `marks`
 * (0 with none), and the first after it (the line's length with none).
 */
function marksEitherSide(
  line: Line,
  marks: (vertex: number) => boolean,
): { previous: number[]; next: number[] } {
  const count = line.xy.length;
  const previous: number[] = new Array<number>(count).fill(0);
  const next: number[] = new Array<number>(count).fill(line.length);
  for (let n = 1, last = 0; n < count; n += 1) {
    previous[n] = last;
    if (marks(n)) last = item(line.along, n);
  }
  for (let n = count - 2, first = line.length; n >= 0; n -= 1) {
    next[n] = first;
    if (marks(n)) first = item(line.along, n);
  }
  return { previous, next };
}

/**
 * The junctions of a leg: for each vertex where another way leaves, those ways' directions
 * (`ways`), and the vertices in groups that are each judged as one junction (`groups`).
 */
function junctionGroups(
  ctx: Context,
  line: Line,
  joints: ReadonlyMap<number, Joint>,
  raw: readonly number[],
): { ways: Map<number, number[]>; groups: number[][] } {
  const s = (n: number) => item(line.along, n);
  const ways = new Map<number, number[]>();
  for (const [vertex, joint] of joints) {
    const others = otherWays(ctx, joint, item(line.xy, vertex));
    if (others.length > 0) ways.set(vertex, others);
  }
  // Junctions nearer each other than the checker's smallest snap distance are one. A checked map
  // never has two that close (the checker refuses them as ends that nearly meet), so on every
  // checked map each junction is judged on its own; merging is only a defence for a drawing
  // that was not checked (a crossroads drawn as two points and a stub).
  const groups: number[][] = [];
  for (const vertex of [...ways.keys()].sort((a, b) => a - b)) {
    const group = groups[groups.length - 1];
    const last = group?.[group.length - 1];
    if (group !== undefined && last !== undefined && s(vertex) - s(last) < MERGE_BELOW_M) {
      group.push(vertex);
    } else {
      groups.push([vertex]);
    }
  }
  // A cluster is merged only while its corners, added up without wrapping, lie strictly between
  // -180 and 180 degrees: then its wrapped net turn (in before the first, out after the last)
  // has the same side as that sum, and a merge can never swap left and right. Otherwise (two
  // real sharp turns under 1 m apart, which the checker accepts indoors down to 0.5 m) its
  // junctions are judged one by one, each bounded as any junction is (at its neighbour, so each
  // reads its own corner).
  for (let k = groups.length - 1; k >= 0; k -= 1) {
    const group = item(groups, k);
    let sum = 0;
    for (let n = item(group, 0); n <= item(group, group.length - 1); n += 1) sum += item(raw, n);
    if (group.length > 1 && Math.abs(sum) >= 180) {
      groups.splice(k, 1, ...group.map((vertex) => [vertex]));
    }
  }
  return { ways, groups };
}

/** The bends of a leg, between its junctions (the vertices of `inJunction`): see `turnsOf`. */
function bendsOf(line: Line, raw: readonly number[], inJunction: ReadonlySet<number>): LegTurn[] {
  const d = WAYFINDING_V2_DIRECTIONS;
  const count = line.xy.length;
  const s = (n: number) => item(line.along, n);
  const xy = (n: number) => item(line.xy, n);
  const junction = marksEitherSide(line, (n) => inJunction.has(n));
  const bends: LegTurn[] = [];
  const bend = (vertex: number, turn: WayfindingTurnV2, inBearing: number): LegTurn => ({
    vertex,
    turn,
    exit: null,
    among: null,
    inBearing,
    nodes: [],
  });
  const say = (chain: readonly number[]) => {
    const first = item(chain, 0);
    const last = item(chain, chain.length - 1);
    const inBearing = wayIn(line, first, item(junction.previous, first));
    // The chain's turn is its corners' own angles added up: every vertex from its first to its
    // last, so nothing between is left out and nothing wraps past 180 degrees.
    let sum = 0;
    for (let n = first; n <= last; n += 1) sum += item(raw, n);
    if (Math.abs(sum) >= d.aroundFromDeg && chain.length > 1) {
      // Corners that add up to a turn back are said one by one, each by its own angle.
      let said = false;
      for (let n = first; n <= last; n += 1) {
        const corner = item(raw, n);
        const turn = turnOf(corner);
        if (turn !== null && Math.abs(corner) >= d.slightBelowDeg) {
          bends.push(bend(n, turn, bearing(xy(n - 1), xy(n))));
          said = true;
        }
      }
      if (!said) bends.push(bend(first + ((last - first) >> 1), 'follow_back', inBearing));
      return;
    }
    const turn = turnOf(sum);
    if (turn === null || Math.abs(sum) < d.slightBelowDeg) return;
    // Said at the vertex whose own corner turns furthest the chain's way.
    const vertex = chain.reduce((best, n) =>
      Math.sign(sum) * item(raw, n) > Math.sign(sum) * item(raw, best) ? n : best,
    );
    bends.push(bend(vertex, turn, inBearing));
  };
  let chain: number[] = [];
  for (let n = 1; n < count - 1; n += 1) {
    if (inJunction.has(n)) {
      if (chain.length > 0) say(chain);
      chain = [];
      continue;
    }
    const angle = turnBetween(
      wayIn(line, n, item(junction.previous, n)),
      wayOut(line, n, item(junction.next, n)),
    );
    // A member of a chain: a vertex whose angle over `lookM` is not straight on, or a real
    // corner of its own (`slightBelowDeg`), which a look across its neighbours may hide.
    const member =
      Math.abs(angle) >= d.straightBelowDeg || Math.abs(item(raw, n)) >= d.slightBelowDeg;
    if (!member) continue;
    const previous = chain[chain.length - 1];
    if (
      previous !== undefined &&
      (s(n) - s(previous) > d.foldM || s(n) - s(item(chain, 0)) > d.chainMaxM)
    ) {
      say(chain);
      chain = [];
    }
    chain.push(n);
  }
  if (chain.length > 0) say(chain);
  return bends;
}

/**
 * The turns said at a leg's junctions, each alone, measured up to the junctions, said bends and
 * sharp vertices either side, but over no less than `lookFloorM`: see `turnsOf`.
 */
function junctionTurns(
  line: Line,
  raw: readonly number[],
  joints: ReadonlyMap<number, Joint>,
  ways: ReadonlyMap<number, readonly number[]>,
  groups: readonly (readonly number[])[],
  bends: readonly LegTurn[],
): LegTurn[] {
  const d = WAYFINDING_V2_DIRECTIONS;
  const s = (n: number) => item(line.along, n);
  const sharp = marksEitherSide(line, (n) => Math.abs(item(raw, n)) >= d.straightBelowDeg);
  const marks = [
    ...bends.map((b) => [b.vertex, b.vertex] as const),
    ...groups.map((group) => [item(group, 0), item(group, group.length - 1)] as const),
  ].sort((a, b) => a[0] - b[0]);
  const turns: LegTurn[] = [];
  marks.forEach(([first, last], k) => {
    const group = groups.find((g) => item(g, 0) === first);
    if (group === undefined) return;
    const before = marks[k - 1];
    const after = marks[k + 1];
    // Never past the neighbouring junction or said bend; no further than the nearest vertex that
    // turns by `straightBelowDeg` or more, but over at least `lookFloorM` past such a vertex.
    const back = Math.max(
      before === undefined ? 0 : s(before[1]),
      Math.min(item(sharp.previous, first), s(first) - d.lookFloorM),
    );
    const ahead = Math.min(
      after === undefined ? line.length : s(after[0]),
      Math.max(item(sharp.next, last), s(last) + d.lookFloorM),
    );
    const inBearing = wayIn(line, first, back);
    const others = group.flatMap((vertex) => ways.get(vertex) ?? []);
    const said = junctionTurn(
      turnBetween(inBearing, wayOut(line, last, ahead)),
      others.map((other) => turnBetween(inBearing, other)),
      group.length > 1,
    );
    if (said === null) return;
    const nodes = group.flatMap((vertex) => {
      const joint = joints.get(vertex);
      return joint === undefined ? [] : [joint.node];
    });
    turns.push({ vertex: first, ...said, inBearing, nodes });
  });
  return turns;
}

/** The grid of a level's places worth naming, or of its junctions, made once per level. */
function gridOf(
  grids: Map<number, MetreGrid>,
  level: number,
  fill: (grid: MetreGrid) => void,
): MetreGrid {
  let grid = grids.get(level);
  if (grid === undefined) {
    grid = createMetreGrid(WAYFINDING_V2_DIRECTIONS.landmarkM);
    fill(grid);
    grids.set(level, grid);
  }
  return grid;
}

function landmarkGrid(ctx: Context, level: number): MetreGrid {
  return gridOf(ctx.landmarkGrids, level, (grid) => {
    ctx.graph.places.forEach((place, index) => {
      if (place.level !== level || !LANDMARK_KINDS.has(place.kind)) return;
      if (ctx.publicOnly && place.audience === 'hidden') return;
      grid.addPoint(place.xy, index);
    });
  });
}

function junctionGrid(ctx: Context, level: number): MetreGrid {
  return gridOf(ctx.junctionGrids, level, (grid) => {
    ctx.graph.nodes.forEach((node, index) => {
      if (node.level !== level) return;
      if (pathsSeenAt(ctx, index) >= 3) grid.addPoint(node.xy, index);
    });
  });
}

/** How many paths the audience can see meet at a node. */
function pathsSeenAt(ctx: Context, node: number): number {
  let seen = 0;
  for (const link of item(ctx.graph.links, node)) {
    if (link.kind === 'path' && pathSeen(ctx, item(ctx.graph.edges, link.edge))) seen += 1;
  }
  return seen;
}

/** Distances within this of each other are the same: float noise never picks a place or a junction. */
const SAME_DISTANCE_M = 1e-6;

/** A place being weighed as a landmark. */
interface Candidate {
  readonly index: number;
  readonly distance: number;
  readonly key: string;
}

/** A landmark as said: "at" it within `landmarkAtM`, "near" it further. */
interface Landmark {
  readonly ref: string;
  readonly name: string;
  readonly at: boolean;
}

/** A name compared as a person hears it: trimmed, in lower case. */
const heard = (name: string) => name.trim().toLowerCase();

/**
 * The place to name beside a point of a level: of a kind worth naming, that the audience may
 * see, no further than `landmarkM`; not the route's own start or end place, nor one named as the
 * destination or as anything in `avoid` (heard names); not more than `landmarkPastM` past the
 * point along the way in (`inBearing`), and not nearer to another junction than to this point's
 * own (`nodes`; it would mark that junction instead). The nearest; of two as near, the first by
 * reference.
 */
function landmarkNear(
  ctx: Context,
  level: number,
  at: Xy,
  inBearing: number | null,
  nodes: readonly number[],
  avoid: ReadonlySet<string>,
): Landmark | null {
  const d = WAYFINDING_V2_DIRECTIONS;
  const levelInfo = item(ctx.graph.levels, level);
  if (ctx.publicOnly && levelInfo.audience === 'hidden') return null;
  const destination = ctx.route.end.place === null ? null : heard(ctx.route.end.place.name);
  const junctions = junctionGrid(ctx, level);
  let best: Candidate | null = null;
  landmarkGrid(ctx, level).near(at, 1, (index) => {
    const place = item(ctx.graph.places, index);
    const key = wayfindingRefKey(place.ref);
    const name = heard(place.name);
    if (ctx.endPlaces.has(key) || name === destination || avoid.has(name)) return;
    const distance = distanceM(place.xy, at);
    if (distance > d.landmarkM) return;
    if (
      best !== null &&
      (Math.abs(distance - best.distance) > SAME_DISTANCE_M
        ? distance > best.distance
        : key >= best.key)
    ) {
      return;
    }
    if (inBearing !== null) {
      const radians = (inBearing * Math.PI) / 180;
      const past =
        (place.xy.x - at.x) * Math.cos(radians) + (place.xy.y - at.y) * Math.sin(radians);
      if (past > d.landmarkPastM) return;
    }
    let nearerJunction = false;
    junctions.near(place.xy, 1, (other) => {
      if (
        !nodes.includes(other) &&
        distanceM(item(ctx.graph.nodes, other).xy, place.xy) < distance - SAME_DISTANCE_M
      ) {
        nearerJunction = true;
      }
    });
    if (nearerJunction) return;
    best = { index, distance, key };
  });
  const found = best as Candidate | null;
  if (found === null) return null;
  const place = item(ctx.graph.places, found.index);
  return { ref: place.ref, name: place.name, at: found.distance <= d.landmarkAtM };
}

// ---------------------------------------------------------------------------------------------
// The way to set off.

/** What a person sets off by: a place near them, or the exit, and the side it is on as they set off. */
interface Cue {
  /** Null for the exit. */
  readonly place: { readonly ref: string; readonly name: string } | null;
  /** The connector the place stands at and bears the name of, or the exit's door; null for none. */
  readonly connector: string | null;
  readonly side: WayfindingSideV2;
}

/** A way is read this far from its start on, this far apart, and at every bend between. */
const STRIDE_M = 0.5;
/** More ways out than this within `lookM`, and the way to set off is not said. */
const MAX_WAYS_OUT = 64;
/**
 * How much of rooms one route's directions read: each corner from each point it is judged from,
 * and `ROOM_WORK` for each place whose rooms are looked up. What is left out past it is a way to
 * set off, never a turn. A corner shop at a crossing takes some hundreds.
 */
const MAX_ROOM_WORK = 500_000;
const ROOM_WORK = 25_000;
/** Float noise never moves an angle across a threshold (45 degrees is a common one). */
const SAME_ANGLE_DEG = 1e-6;

/**
 * Where to read a way after `from` metres and up to `to`: every `STRIDE_M`, and at each of its
 * `bends`. Seen from the start, a way leaves one side for the other no further than at a bend.
 */
function readAt(bends: readonly number[], from: number, to: number): number[] {
  const marks = bends.filter((m) => m >= STRIDE_M);
  for (let m = STRIDE_M; m <= to; m += STRIDE_M) marks.push(m);
  marks.sort((a, b) => a - b);
  let last = from;
  return marks.filter((m) => {
    if (m <= last + CLOSE_M || m > to) return false;
    last = m;
    return true;
  });
}

/** The points of a line, as `readAt`, from its start to no further than `to` metres. */
function strides(line: Line, to: number): Xy[] {
  return readAt(line.along, 0, to).map((m) => pointAt(line, m));
}

/** The ways out of a node along the paths the audience can see. */
function pathsFrom(
  ctx: Context,
  node: number,
): { readonly edge: number; readonly forward: boolean }[] {
  return item(ctx.graph.links, node).flatMap((link) =>
    link.kind === 'path' && pathSeen(ctx, item(ctx.graph.edges, link.edge)) ? [link] : [],
  );
}

/**
 * Adds to `found` every way a person can go from `start` metres along an edge, over the first
 * `lookM` and through any junction in them: each as the points it passes, as `readAt`. `gone` is
 * how far they have come, and `points` what they passed, before this edge.
 */
function waysOut(
  ctx: Context,
  way: { readonly edge: number; readonly forward: boolean },
  start: number,
  gone: number,
  points: readonly Xy[],
  found: Xy[][],
): void {
  if (found.length > MAX_WAYS_OUT) return;
  const { lookM } = WAYFINDING_V2_DIRECTIONS;
  const edge = item(ctx.graph.edges, way.edge);
  const end = gone + edge.lengthM - start;
  const bends = edge.alongM.map((m) => gone - start + (way.forward ? m : edge.lengthM - m));
  const passed = [
    ...points,
    ...readAt(bends, gone, Math.min(lookM, end)).map((m) =>
      pointAlongEdge(edge, way.forward, start + m - gone),
    ),
  ];
  if (end < lookM) {
    const next = pathsFrom(ctx, way.forward ? edge.to : edge.from).filter(
      (link) => !(link.edge === way.edge && link.forward !== way.forward),
    );
    for (const link of next) waysOut(ctx, link, 0, end, passed, found);
    if (next.length > 0) return;
  }
  found.push(passed);
}

/** How far along an edge, the way it is taken, a point on it is. */
function goneAlong(edge: WayfindingEdgeV2, forward: boolean, point: Xy): number {
  let nearest = Infinity;
  let along = 0;
  for (let n = 1; n < edge.xy.length; n += 1) {
    const { t, distance } = nearestOnSegment(point, item(edge.xy, n - 1), item(edge.xy, n));
    if (distance >= nearest) continue;
    nearest = distance;
    along = item(edge.alongM, n - 1) + t * (item(edge.alongM, n) - item(edge.alongM, n - 1));
  }
  return forward ? along : edge.lengthM - along;
}

/**
 * The ways out of the start of a leg that are not the route's, as `waysOut`; null for too many.
 * A junction less than `setOffFromM` on is part of where the person stands: its ways count too,
 * though the route goes straight over it.
 */
function otherWaysOut(
  ctx: Context,
  leg: WayfindingRouteLegV2,
  { line, joints }: ReadLeg,
): Xy[][] | null {
  const piece = item(leg.pieces, 0);
  const edge = item(ctx.graph.edges, piece.path);
  const node = piece.forward ? edge.from : edge.to;
  const at = item(ctx.graph.nodes, node);
  const from = item(line.xy, 0);
  const found: Xy[][] = [];
  for (const [vertex, { node: junction, arrived, leaving }] of joints) {
    const along = item(line.along, vertex);
    if (along >= WAYFINDING_V2_DIRECTIONS.setOffFromM) continue;
    for (const link of pathsFrom(ctx, junction)) {
      if (link.edge === arrived.path && link.forward !== arrived.forward) continue;
      if (link.edge === leaving.path && link.forward === leaving.forward) continue;
      waysOut(ctx, link, 0, along, strides(line, along), found);
    }
  }
  if (sameCoordinate([at.lon, at.lat], item(piece.coordinates, 0))) {
    for (const link of pathsFrom(ctx, node)) {
      if (link.edge === piece.path && link.forward === piece.forward) continue;
      waysOut(ctx, link, 0, 0, [], found);
    }
  } else {
    // Part way along a path: the other way is back along it.
    const back = { edge: piece.path, forward: !piece.forward };
    waysOut(ctx, back, edge.lengthM - goneAlong(edge, piece.forward, from), 0, [], found);
  }
  return found.length > MAX_WAYS_OUT ? null : found;
}

/** Whether something at this angle is on `side` beyond doubt: `sideAt`, and `setOffClearDeg` less. */
function isClearly(side: WayfindingSideV2, angle: number): boolean {
  const { aheadDeg, setOffClearDeg } = WAYFINDING_V2_DIRECTIONS;
  const size = Math.abs(angle);
  if (side === 'ahead') return size <= aheadDeg - setOffClearDeg - SAME_ANGLE_DEG;
  if (side === 'behind') return size >= 180 - aheadDeg + setOffClearDeg + SAME_ANGLE_DEG;
  const edge = aheadDeg + setOffClearDeg + SAME_ANGLE_DEG;
  return angle > 0 === (side === 'left') && size >= edge && size <= 180 - edge;
}

/**
 * Whether a person could say that something at this angle is on `side`: `sideAt`, and
 * `setOffClearDeg` more. A wall is at every angle from its one end's to its other's, `sweep` on.
 */
function couldBe(side: WayfindingSideV2, angle: number, sweep = 0): boolean {
  const { aheadDeg, setOffClearDeg } = WAYFINDING_V2_DIRECTIONS;
  const middle = { ahead: 0, left: 90, behind: 180, right: -90 }[side];
  const wide = side === 'ahead' || side === 'behind' ? aheadDeg : 90 - aheadDeg;
  const reach = wide + setOffClearDeg + SAME_ANGLE_DEG;
  const [low, high] = [Math.min(angle, angle + sweep), Math.max(angle, angle + sweep)];
  return [-360, 0, 360].some(
    (turn) => low + turn <= middle + reach && high + turn >= middle - reach,
  );
}

/**
 * Whether all of a room, by the corners of its outline, is on `side` of a person who looks along
 * `look`: on that hand, or no wider than ahead and behind are. No region here turns inwards, so a
 * room whose corners are all in one is in it whole, and the person does not stand inside it.
 */
function isAllOn(side: WayfindingSideV2, look: number, from: Xy, outline: readonly Xy[]): boolean {
  const { aheadDeg } = WAYFINDING_V2_DIRECTIONS;
  return outline.every((corner) => {
    const angle = turnBetween(look, bearing(from, corner));
    const size = Math.abs(angle);
    if (side === 'ahead') return size <= aheadDeg + SAME_ANGLE_DEG;
    if (side === 'behind') return size >= 180 - aheadDeg - SAME_ANGLE_DEG;
    return angle > 0 === (side === 'left') && size > SAME_ANGLE_DEG && size < 180 - SAME_ANGLE_DEG;
  });
}

/** Where a thing is: its point, and the outline of each room it could be. */
interface Shape {
  readonly xy: Xy;
  readonly rooms: readonly (readonly Xy[])[];
}

/**
 * Whether a person at `from` who looks along `look` could say that a thing, or any part of a wall
 * of its rooms, is on `side`. A wall they stand at is on every side.
 */
function couldSee(side: WayfindingSideV2, { xy, rooms }: Shape, look: number, from: Xy): boolean {
  if (couldBe(side, turnBetween(look, bearing(from, xy)))) return true;
  return rooms.some((room) =>
    room.some((corner, n) => {
      const before = room[n - 1];
      if (before === undefined) return false;
      if (nearestOnSegment(from, before, corner).distance < CLOSE_M) return true;
      const first = bearing(from, before);
      return couldBe(side, turnBetween(look, first), turnBetween(first, bearing(from, corner)));
    }),
  );
}

/**
 * Whether a person who goes a way could say that `thing`, or a part of its rooms, is on `side`:
 * as they set off (from any of `origins`, whichever of the first metres they look along), or, for
 * left and right, as they pass it. A thing, or a corner of a room, on the way itself is passed on
 * either side.
 */
function couldSay(
  side: WayfindingSideV2,
  thing: Shape,
  from: Xy,
  origins: readonly Xy[],
  way: readonly Xy[],
): boolean {
  const settingOff = way.some((point) =>
    origins.some((origin) => couldSee(side, thing, bearing(from, point), origin)),
  );
  if (settingOff || side === 'ahead' || side === 'behind') return settingOff;
  const parts = [thing.xy, ...thing.rooms.flat()];
  return way.some((next, n) => {
    const point = way[n - 1] ?? from;
    return (
      parts.some(
        (part) => nearestOnSegment(part, point, next).distance < WAYFINDING_V2_DIRECTIONS.atPlaceM,
      ) || couldSee(side, thing, bearing(point, next), point)
    );
  });
}

const OPPOSITE: Readonly<Record<WayfindingSideV2, WayfindingSideV2>> = {
  left: 'right',
  right: 'left',
  ahead: 'behind',
  behind: 'ahead',
};

/**
 * The words for a door, or for a place at it, that is not for everyone to leave by. The format
 * does not say it in any other way than hiding the door, so a public one says it by its name.
 */
const NOT_FOR_ALL = new RegExp(
  `\\b(${[
    'emergency|fire|evacuation|alarmed|ambulances?',
    'staff|employees?|personnel|crew|team members?|contractors?|trades?|tradespeople|back of house',
    'authori[sz]ed|private|restricted|(?<!\\b(?:exits?|way out) )only',
    'no exit|no entry|do not (?:enter|exit|use|open)',
    'service|deliver(?:y|ies)|loading|goods',
  ].join('|')})\\b`,
);
/** The words of a place that is a way out, whatever kind of place it is. */
const WAY_OUT = /\b(exits?|way out)\b/;

/** The words two names are compared by: "The Terrace" and "Terrace" are one name to a person. */
const wordsOf = (name: string): string => normaliseWayfindingSearch(name).replace(/^the /, '');

/**
 * Whether a person told `name` could take `other` for it: the same words, or among others. "The
 * exit" could be any way out.
 */
function couldMean(name: string, other: string): boolean {
  const words = wordsOf(name);
  const others = normaliseWayfindingSearch(other);
  return ` ${others} `.includes(` ${words} `) || (words === 'exit' && WAY_OUT.test(others));
}

/** A thing near where a person sets off, before its side is judged. */
interface CueThing {
  readonly place: Cue['place'];
  readonly connector: Cue['connector'];
  readonly xy: Xy;
  /** 0 for what the person just came by, 1 for another place, 2 for the exit. */
  readonly rank: number;
  readonly distance: number;
  readonly key: string;
}

/** The connectors that stand on a level, as the audience sees them, and where. */
function connectorsOn(
  ctx: Context,
  level: number,
): { readonly connector: WayfindingGraphConnectorV2; readonly xy: Xy }[] {
  const { graph, publicOnly } = ctx;
  const seen = (audience: 'public' | 'hidden') => !(publicOnly && audience === 'hidden');
  return graph.connectors.flatMap((connector) => {
    // A connector joins only the levels the audience sees, and is none when it joins fewer than two.
    const joined = connector.points.filter((p) => seen(item(graph.levels, p.level).audience));
    const point = joined.find((p) => p.level === level);
    if (point === undefined || joined.length < 2 || !seen(connector.audience)) return [];
    return [{ connector, xy: item(graph.nodes, point.node).xy }];
  });
}

/** Whether a place's name could mean a connector's: by its words, or by its kind when it has none. */
const couldName = (
  place: WayfindingGraphPlaceV2,
  { name, kind }: WayfindingGraphConnectorV2,
): boolean => (name === null ? kind === place.kind : couldMean(place.name, name));

/**
 * The things a person who stands at `from` could set off by, the best first: the place that bears
 * the name of the lift or stairs they just took, then the nearest other place worth naming, then
 * the exit. Only what the audience may see, and nothing whose name another thing near by could be
 * meant by: a lift with no name could be any lift's. Never the route's start or destination, but
 * for what the person just came by: they are at it, so its name cannot send them elsewhere.
 */
function cueThings(ctx: Context, legIndex: number, level: number, from: Xy): CueThing[] {
  const d = WAYFINDING_V2_DIRECTIONS;
  const { route, graph } = ctx;
  const seen = (audience: 'public' | 'hidden') => !(ctx.publicOnly && audience === 'hidden');
  const near = (xy: Xy, within: number) => distanceM(xy, from) <= within;
  const cameBy = route.changes[legIndex - 1]?.name ?? null;
  const ends = [route.start.place, route.end.place];
  const places = graph.places.filter(
    (place) => place.level === level && near(place.xy, d.setOffAloneM) && seen(place.audience),
  );
  const connectors = connectorsOn(ctx, level).filter(({ xy }) => near(xy, d.setOffAloneM));
  const things: CueThing[] = [];
  for (const place of places) {
    const { ref, name, xy } = place;
    if (!LANDMARK_KINDS.has(place.kind) || !near(xy, d.landmarkM)) continue;
    const came = cameBy !== null && heard(cameBy) === heard(name);
    const meant = connectors.filter(({ connector }) => couldName(place, connector));
    if (
      (!came && ends.some((end) => end !== null && couldMean(end.name, name))) ||
      normaliseWayfindingSearch(name) === '' ||
      places.some((other) => other !== place && couldMean(name, other.name)) ||
      meant.length > 1 ||
      meant.some((other) => distanceM(other.xy, xy) > d.landmarkAtM)
    ) {
      continue;
    }
    things.push({
      place: { ref, name },
      connector: meant[0]?.connector.ref ?? null,
      xy,
      rank: came ? 0 : 1,
      distance: distanceM(xy, from),
      key: wayfindingRefKey(ref),
    });
  }
  const [door, ...otherDoors] = connectors.filter(({ connector }) => connector.kind === 'entrance');
  if (door !== undefined && otherDoors.length === 0 && near(door.xy, d.landmarkM)) {
    const { points, direction, modes, stepFree, maxHeightM, audience, name } = door.connector;
    const here = points.findIndex((point) => point.level === level);
    const leads = points.some((p) => p.level !== level && item(graph.levels, p.level).outdoor);
    const leaves = direction === 'both' || (direction === 'forward') === (here === 0);
    // It is for everyone: whoever asks, a door only staff may use is not "the exit".
    const forAll =
      [audience, ...points.map((p) => item(graph.levels, p.level).audience)].every(
        (who) => who === 'public',
      ) &&
      [
        name ?? '',
        ...places.filter((p) => distanceM(p.xy, door.xy) <= d.landmarkAtM).map((p) => p.name),
      ].every((said) => !NOT_FOR_ALL.test(normaliseWayfindingSearch(said)));
    const fits =
      modesAdmit(ctx, modes) &&
      (route.profile !== 'step_free' || stepFree) &&
      (route.vehicleHeightM === null || maxHeightM === null || maxHeightM > route.vehicleHeightM);
    const anotherDoor = places.some(
      (place) =>
        (place.kind === 'entrance' || couldMean('exit', place.name)) &&
        distanceM(place.xy, door.xy) > d.landmarkAtM,
    );
    if (leads && leaves && forAll && fits && !anotherDoor) {
      things.push({
        place: null,
        connector: door.connector.ref,
        xy: door.xy,
        rank: 2,
        distance: distanceM(door.xy, from),
        key: '',
      });
    }
  }
  return things.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    const further = a.distance - b.distance;
    if (Math.abs(further) > SAME_DISTANCE_M) return further;
    return a.key < b.key ? -1 : 1;
  });
}

/** Something the directions call by a name, or by a word; `here` in the sentence the cue is for. */
interface Said extends WayfindingStepNameV2 {
  readonly here: boolean;
}

/**
 * Whether directions that say all of `said` may set a person off by `thing` too. Not when its name
 * could be taken for another thing's that they name, or that one's for it: they would not know
 * which is meant. A path, a level or a building is taken for it only by the very same name: "with
 * the exit behind you and walk along West Exit" sends nobody wrong. The same thing may be named
 * again in another step, but not as what the cue's own sentence leads to ("with the exit on your
 * left and walk about 4 metres to the exit").
 */
function maySay(ctx: Context, thing: CueThing, said: readonly Said[]): boolean {
  const { graph, route } = ctx;
  const cue = thing.place?.name ?? 'exit';
  return said.every(({ role, ref, name, here }) => {
    if (role === 'path' || role === 'level' || role === 'building')
      return wordsOf(name) !== wordsOf(cue);
    if (!couldMean(cue, name) && !couldMean(name, cue)) return true;
    if (role === 'connector') return ref === thing.connector && !here;
    const place = item(graph.places, graph.placeIndex(ref ?? '') ?? -1);
    const same =
      place.ref === thing.place?.ref ||
      (thing.connector !== null &&
        connectorsOn(ctx, place.level).some(
          ({ connector, xy }) =>
            connector.ref === thing.connector &&
            ([place.kind, connector.kind].every((kind) => kind === 'entrance') ||
              couldName(place, connector)) &&
            distanceM(xy, place.xy) <= WAYFINDING_V2_DIRECTIONS.landmarkAtM,
        ));
    return same && (!here || place.ref === route.start.place?.ref);
  });
}

/**
 * Whether a thing is by the paths a person can walk in their first `lookM`, `ways`: they come as
 * near to it as any path does, or no more than `WAYFINDING_PLACE_STAND_IN_M` less near. A shop
 * whose door is on another corridor may be near only through a wall.
 */
function isByWays(ctx: Context, xy: Xy, level: number, from: Xy, ways: readonly Xy[][]): boolean {
  const { graph } = ctx;
  const offLine = (points: readonly Xy[]) => {
    let least = Infinity;
    points.forEach((point, n) => {
      least = Math.min(least, nearestOnSegment(xy, points[n - 1] ?? point, point).distance);
    });
    return least;
  };
  const near =
    Math.min(...ways.map((way) => offLine([from, ...way]))) - WAYFINDING_PLACE_STAND_IN_M;
  return item(graph.levels, level).edges.every((edge) => {
    const path = item(graph.edges, edge);
    return !pathSeen(ctx, path) || offLine(path.xy) >= near;
  });
}

/**
 * The outlines of the rooms a place near `from` could be, each corner to be read `readings`
 * times; null where that is more than is left of `roomWork`. What it takes is counted the same
 * whether the graph has worked it out before or not, so that a route always reads the same.
 */
function roomsToJudge(
  ctx: Context,
  ref: string,
  from: Xy,
  readings: number,
): readonly (readonly Xy[])[] | null {
  const { graph, publicOnly, roomWork } = ctx;
  if (roomWork.left < ROOM_WORK) return null;
  roomWork.left -= ROOM_WORK;
  const rooms = graph.roomOutlines(
    graph.placeIndex(ref) ?? -1,
    publicOnly ? 'public' : 'all',
    from,
    WAYFINDING_V2_DIRECTIONS.setOffAloneM,
  );
  const work = (rooms ?? []).reduce((sum, room) => sum + room.length, 0) * readings;
  if (rooms === null || work > roomWork.left) return null;
  roomWork.left -= work;
  return rooms;
}

/**
 * What to set off by at the start of a leg whose first stretch is `stretchM` long, or null when
 * nothing near tells the route's way from every other. The side must be clear (`isClearly`) from
 * the path and from where the start stands, whichever of the first metres the person looks along,
 * and must not become the opposite one as they walk them, bends and all; and no other way out may
 * make it true (`couldSay`), so a person who took one can tell. Where the map draws rooms the
 * thing could be (`roomsToJudge`), all of that holds for the whole of them all: they can take this
 * thing away, never make it one to set off by. Never by what the person cannot soon walk to
 * (`isByWays`), nor by a name the directions use for something else (`maySay`). Never for a start
 * that is a position: that may be further off than the thing is.
 */
function setOffCue(
  ctx: Context,
  leg: WayfindingRouteLegV2,
  legIndex: number,
  read: ReadLeg,
  stretchM: number,
  said: readonly Said[],
): Cue | null {
  const d = WAYFINDING_V2_DIRECTIONS;
  const { start } = ctx.route;
  if (legIndex === 0 && start.place === null) return null;
  const from = item(read.line.xy, 0);
  const origins =
    legIndex === 0 ? [from, toMetres(ctx.frame, start.asked[0], start.asked[1])] : [from];
  const others = otherWaysOut(ctx, leg, read);
  if (others === null) return null;
  const own = strides(read.line, Math.min(d.lookM, stretchM));
  const level = leg.level.index;
  for (const thing of cueThings(ctx, legIndex, level, from)) {
    const { place, connector, xy } = thing;
    if (origins.some((origin) => distanceM(origin, xy) < d.setOffFromM)) continue;
    const angles = own.flatMap((point) =>
      origins.map((origin) => turnBetween(bearing(from, point), bearing(origin, xy))),
    );
    const side = sideAt(item(angles, 0));
    if (!angles.every((angle) => isClearly(side, angle))) continue;
    const tells = (shape: Shape) =>
      !couldSay(OPPOSITE[side], shape, from, origins, own) &&
      !others.some((way) => couldSay(side, shape, from, origins, way));
    if (!tells({ xy, rooms: [] }) || !maySay(ctx, thing, said)) continue;
    const { path, forward } = item(leg.pieces, 0);
    const ways = [...others];
    const gone = goneAlong(item(ctx.graph.edges, path), forward, from);
    waysOut(ctx, { edge: path, forward }, gone, 0, [], ways);
    if (!isByWays(ctx, xy, level, from, ways)) continue;
    // The point tells the way. The rooms are asked for last: few things come this far.
    const readings = [own, ...others].reduce((sum, way) => sum + way.length, 0);
    const rooms =
      place === null ? [] : roomsToJudge(ctx, place.ref, from, readings * (origins.length + 1));
    if (rooms === null) continue;
    const whole = own.every((point) =>
      origins.every((origin) =>
        rooms.every((room) => isAllOn(side, bearing(from, point), origin, room)),
      ),
    );
    if (!whole || (rooms.length > 0 && !tells({ xy, rooms }))) continue;
    return { place, connector, side };
  }
  return null;
}

const CUE_WORDS: Readonly<Record<WayfindingSideV2, string>> = {
  left: 'on your left',
  right: 'on your right',
  ahead: 'ahead of you',
  behind: 'behind you',
};

/** "Set off with Stairs A on your right and ", before the stretch. */
function saySetOff(s: Sentence, cue: Cue, capital: boolean): void {
  s.say(capital ? 'Set off with ' : 'set off with ');
  if (cue.place === null) s.nameOr('connector', cue.connector, null, 'the exit');
  else s.name('landmark', cue.place.ref, cue.place.name);
  s.say(` ${CUE_WORDS[cue.side]} and `);
}

// ---------------------------------------------------------------------------------------------
// Building the steps.

/** What a stretch of walking or driving goes to: what its sentence ends with. */
type Target =
  | { readonly kind: 'landmark'; readonly landmark: Landmark }
  | { readonly kind: 'place'; readonly ref: string; readonly name: string }
  | { readonly kind: 'connector'; readonly change: WayfindingRouteChangeV2 }
  | null;

/** The route between two of a leg's marks (its start, its turns, its end). */
interface Stretch {
  readonly distanceM: number;
  readonly line: WayfindingCoordinate[];
  /** The path the whole stretch is on, when it is on one named path. */
  readonly path: { readonly ref: string | null; readonly name: string } | null;
  readonly target: Target;
  /** The turn the stretch ends at, when it ends at one. */
  readonly then: LegTurn | null;
  /** No vertex of the stretch turns by `straightBelowDeg` or more: its end can be seen from its start. */
  readonly straight: boolean;
}

const saysStretch = (stretch: Stretch) => stretch.distanceM >= WAYFINDING_V2_DIRECTIONS.minStretchM;

const NUMBER_WORDS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];

/** Where a stretch that heads for nothing named ends: "a left turn", "a fork", "two left turns". */
function turnAhead(turn: LegTurn): string {
  if (turn.turn.startsWith('keep')) return 'a fork';
  if (turn.turn === 'around' || turn.turn === 'follow_back') return 'where the way turns back';
  const side = turn.turn.endsWith('left') ? 'left' : 'right';
  if (turn.among !== null) return `${NUMBER_WORDS[turn.among] ?? String(turn.among)} ${side} turns`;
  const shape = turn.turn.startsWith('slight')
    ? 'slight '
    : turn.turn.startsWith('sharp')
      ? 'sharp '
      : '';
  return `a ${shape}${side} turn`;
}

/**
 * "walk about 40 metres along Main Street to Lift A"; nothing for a stretch too short to say. A
 * stretch that heads for nothing named ends where it ends, not with an order ("walk about 20
 * metres to a left turn"): the next step gives the order. Returns the distance said.
 */
function sayStretch(ctx: Context, s: Sentence, stretch: Stretch, capital: boolean): number | null {
  if (!saysStretch(stretch)) return null;
  const spoken = wayfindingSpokenDistanceV2(stretch.distanceM);
  s.say(`${capital ? capitalised(ctx.verb) : ctx.verb} ${spoken.text}`);
  if (stretch.path !== null) s.say(' along ').name('path', stretch.path.ref, stretch.path.name);
  const { target } = stretch;
  if (target !== null) {
    if (target.kind === 'connector') {
      const { change } = target;
      const words =
        change.kind !== 'entrance'
          ? CONNECTOR_WORDS[change.kind]
          : change.to.outdoor
            ? 'the exit'
            : 'the entrance';
      s.say(' to ').nameOr('connector', change.ref, change.name, words);
    } else if (target.kind === 'landmark') {
      s.say(target.landmark.at ? ' to ' : ' towards ');
      s.name('landmark', target.landmark.ref, target.landmark.name);
    } else {
      s.say(' to ').name('place', target.ref, target.name);
    }
  } else if (stretch.then !== null) {
    s.say(` to ${turnAhead(stretch.then)}`);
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
  exit: number | null;
  among: number | null;
  side: WayfindingSideV2 | null;
  offPathM: number | null;
  clearanceM: number | null;
  needsMap: boolean;
}

/** "Take Lift A up to Level 1.", "Drive down Car Park Ramp to Basement 1.", "Go outside through Side Exit." */
function sayChange(ctx: Context, s: Sentence, change: WayfindingRouteChangeV2): void {
  const { from, to } = change;
  const go = ctx.vehicle ? 'Drive' : 'Go';
  if (change.kind === 'entrance') {
    // An entrance joins two buildings' levels, or a building's and the ground outside (the
    // contract refuses any other), so it leads either outside or into another building.
    if (to.outdoor) {
      s.say(`${go} outside through `).nameOr('connector', change.ref, change.name, 'the exit');
    } else {
      s.say(`${go} through `).nameOr('connector', change.ref, change.name, 'the entrance');
      if (to.buildingName !== null) {
        s.say(' into ').name('building', to.building, to.buildingName);
        s.say(', on ').name('level', to.ref, to.name);
      } else {
        s.say(' to ').name('level', to.ref, to.name);
      }
    }
    s.say('.');
    return;
  }
  const words = CONNECTOR_WORDS[change.kind];
  // A name that already ends with its way ("Escalator A up") is not followed by it again.
  const ends = change.name === null ? '' : (heard(change.name).split(/\s+/).pop() ?? '');
  const way =
    change.ordinalChange > 0 && ends !== 'up'
      ? 'up'
      : change.ordinalChange < 0 && ends !== 'down'
        ? 'down'
        : null;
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

/** Whether a leg starts at a node with one way out that the audience can see: a dead end. */
function deadEndAt(ctx: Context, leg: WayfindingRouteLegV2): boolean {
  const piece = leg.pieces[0];
  if (piece === undefined) return false;
  const edge = item(ctx.graph.edges, piece.path);
  const node = item(ctx.graph.nodes, piece.forward ? edge.from : edge.to);
  const startsThere = sameCoordinate([node.lon, node.lat], item(piece.coordinates, 0));
  return startsThere && pathsSeenAt(ctx, piece.forward ? edge.from : edge.to) === 1;
}

/** Which way to turn on reaching the path from off it: null for straight on. */
function sideOnReaching(angle: number): WayfindingTurnV2 | null {
  const d = WAYFINDING_V2_DIRECTIONS;
  const size = Math.abs(angle);
  if (size < d.aheadDeg) return null;
  if (size > 180 - d.aheadDeg) return 'around';
  return angle > 0 ? 'left' : 'right';
}

/**
 * The first step: where the route starts, how to reach the path and which way to turn there
 * (`onReaching`, when the start is at least `minStretchM` off it), and the first stretch.
 * `known`: whether the way to set off is known without `onReaching` (see `needsMap`); `cue`: what
 * to set off by where it is not.
 */
function startStep(
  ctx: Context,
  stretch: Stretch,
  onReaching: { turn: WayfindingTurnV2 | null } | null,
  known: boolean,
  cue: Cue | null,
  draft: Omit<Draft, 'kind' | 'sentence' | 'saidM' | 'needsMap'>,
): Draft {
  const { start } = ctx.route;
  const d = WAYFINDING_V2_DIRECTIONS;
  const s = new Sentence();
  const far = start.offPathM > d.sayOffPathM;
  const off = wayfindingSpokenDistanceV2(start.offPathM).text;
  const walk = saysStretch(stretch);
  /** ", then turn left and walk about …", or ", then walk about …" when straight on. */
  const thenOnPath = () => {
    if (onReaching === null) return sayStretch(ctx, s, stretch, false);
    if (onReaching.turn !== null) {
      s.say(`, then ${TURN_WORDS[onReaching.turn]}`);
      if (walk) s.say(' and ');
    } else if (walk) {
      s.say(', then ');
    }
    return sayStretch(ctx, s, stretch, false);
  };
  let said: number | null = null;
  if (start.place === null) {
    s.say('You are');
    if (start.level.outdoor) s.say(' outside');
    else sayLevel(s, start.level);
    if (far) {
      s.say(`, ${off} from the nearest ${ctx.pathWord}. Go to it`);
      said = thenOnPath();
    } else if (onReaching !== null) {
      s.say(`. Go to the ${ctx.pathWord}`);
      said = thenOnPath();
    } else if (walk) {
      s.say('. ');
      said = sayStretch(ctx, s, stretch, true);
    }
    s.say('.');
  } else if (far || onReaching !== null || walk) {
    s.say('From ').name('place', start.place.ref, start.place.name);
    if (!start.level.outdoor) sayLevel(s, start.level);
    if (far) {
      s.say(`, go to the ${ctx.pathWord} ${off} away`);
      said = thenOnPath();
    } else if (onReaching !== null) {
      s.say(`, go to the ${ctx.pathWord}`);
      said = thenOnPath();
    } else {
      s.say(', ');
      if (cue !== null) saySetOff(s, cue, false);
      said = sayStretch(ctx, s, stretch, false);
    }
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
    turn: onReaching?.turn ?? null,
    offPathM: far ? start.offPathM : null,
    clearanceM,
    needsMap: walk && onReaching === null && !known && cue === null,
  };
}

/**
 * "Your destination, Room 1.01, is on your left", "…, about 8 metres from the path", "You have
 * arrived at Room 1.01", "Your destination is about 8 metres from the path here". Returns the
 * distance off the path when said.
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
    s.say('Your destination');
    if (end.place !== null) s.say(', ').name('place', end.place.ref, end.place.name).say(',');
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

const draftDefaults = {
  saidM: null,
  toLevel: null,
  change: null,
  turn: null,
  exit: null,
  among: null,
  side: null,
  offPathM: null,
  clearanceM: null,
  needsMap: false,
} as const;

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
    ...draftDefaults,
    kind: 'arrive',
    sentence: s,
    distanceM: 0,
    level: end.level,
    leg: 0,
    point: [end.point[0], end.point[1]],
    line: [[end.point[0], end.point[1]]],
    offPathM,
  };
}

function freezeLevel(level: WayfindingRouteLevelV2): WayfindingRouteLevelV2 {
  const { index, ref, name, shortName, ordinal, building, buildingName, outdoor } = level;
  return Object.freeze({ index, ref, name, shortName, ordinal, building, buildingName, outdoor });
}

function freeze(draft: Draft): WayfindingStepV2 {
  const coordinate = (point: Readonly<WayfindingCoordinate>): WayfindingCoordinate =>
    Object.freeze([point[0], point[1]]) as unknown as WayfindingCoordinate;
  return Object.freeze({
    kind: draft.kind,
    text: draft.sentence.text,
    parts: Object.freeze(draft.sentence.parts.map((part) => Object.freeze({ ...part }))),
    distanceM: draft.distanceM,
    saidM: draft.saidM,
    level: freezeLevel(draft.level),
    toLevel: draft.toLevel === null ? null : freezeLevel(draft.toLevel),
    leg: draft.leg,
    change: draft.change,
    point: coordinate(draft.point),
    line: Object.freeze(draft.line.map(coordinate)),
    turn: draft.turn,
    exit: draft.exit,
    among: draft.among,
    side: draft.side,
    offPathM: draft.offPathM,
    clearanceM: draft.clearanceM,
    needsMap: draft.needsMap,
    names: Object.freeze(draft.sentence.names.map((name) => Object.freeze(name))),
  });
}

/**
 * Names a stretch of leg `legIndex` never walks to and a turn is never "at": the start's own (it
 * is where the route set off) and the connectors either side (taken just now, or named as the
 * target).
 */
function namesToAvoid(route: WayfindingRouteV2, legIndex: number): Set<string> {
  const avoid = new Set<string>();
  if (route.start.place !== null) avoid.add(heard(route.start.place.name));
  for (const near of [route.changes[legIndex - 1], route.changes[legIndex]]) {
    if (near?.name !== null && near?.name !== undefined) avoid.add(heard(near.name));
  }
  return avoid;
}

/** What a leg's last stretch goes to: the connector it leaves by, or the destination. */
function legTarget(
  route: WayfindingRouteV2,
  change: WayfindingRouteChangeV2 | undefined,
  avoid: ReadonlySet<string>,
): Target {
  if (change !== undefined) {
    const startName = route.start.place === null ? null : heard(route.start.place.name);
    return change.name !== null && heard(change.name) === startName
      ? null
      : { kind: 'connector', change };
  }
  const endPlace = route.end.place;
  return endPlace === null || avoid.has(heard(endPlace.name))
    ? null
    : { kind: 'place', ref: endPlace.ref, name: endPlace.name };
}

/**
 * The stretches between a leg's start, its turns and its end; the pieces of each found by
 * walking the pieces once.
 */
function stretchesOf(
  leg: WayfindingRouteLegV2,
  { line, turns, raw }: LegShape,
  spans: ReadLeg['spans'],
  landmarks: readonly (Landmark | null)[],
  target: Target,
): Stretch[] {
  const marks = [0, ...turns.map((turn) => turn.vertex), line.xy.length - 1];
  const stretches: Stretch[] = [];
  let piece = 0;
  for (let k = 0; k + 1 < marks.length; k += 1) {
    const from = item(marks, k);
    const to = item(marks, k + 1);
    const isLast = k + 2 === marks.length;
    const landmark = isLast ? null : (landmarks[k] ?? null);
    // The last stretch takes the leg's own length less the rest, so the lengths add up.
    const distance = (isLast ? leg.lengthM : item(line.along, to)) - item(line.along, from);
    while (piece < spans.length && item(item(spans, piece), 1) <= from) piece += 1;
    let name: string | null | undefined;
    let ref: string | null = null;
    for (let q = piece; q < spans.length && item(item(spans, q), 0) < to; q += 1) {
      const current = item(leg.pieces, q);
      if (name === undefined) {
        name = current.name;
        ref = current.ref;
      } else if (current.name !== name) {
        name = null;
      }
    }
    let straight = true;
    for (let n = from + 1; n < to; n += 1) {
      if (Math.abs(item(raw, n)) >= WAYFINDING_V2_DIRECTIONS.straightBelowDeg) straight = false;
    }
    stretches.push({
      distanceM: Math.max(0, distance),
      line: line.coordinates.slice(from, to + 1).map((point) => [point[0], point[1]]),
      path: name === undefined || name === null ? null : { ref, name },
      target: isLast ? target : landmark === null ? null : { kind: 'landmark', landmark },
      then: isLast ? null : (turns[k] ?? null),
      straight,
    });
  }
  return stretches;
}

/**
 * Which way to turn on reaching the path, for a start at least `minStretchM` off it: from the
 * way the start comes to it, and the way the route sets off (up to its first turn or bend). Null
 * for a start on the path, and for a first leg of no length.
 */
function onReachingOf(
  ctx: Context,
  { line, turns, raw }: LegShape,
): { turn: WayfindingTurnV2 | null } | null {
  const d = WAYFINDING_V2_DIRECTIONS;
  const { start } = ctx.route;
  if (!(start.offPathM >= d.minStretchM && line.length > 0)) return null;
  let firstMark = line.length;
  for (let n = 1; n < line.xy.length - 1; n += 1) {
    if (Math.abs(item(raw, n)) >= d.straightBelowDeg) {
      firstMark = item(line.along, n);
      break;
    }
  }
  const head = turns[0];
  if (head !== undefined) firstMark = Math.min(firstMark, item(line.along, head.vertex));
  const setOff = bearing(item(line.xy, 0), pointAt(line, Math.min(d.lookM, firstMark)));
  const approach = bearing(toMetres(ctx.frame, start.asked[0], start.asked[1]), item(line.xy, 0));
  return { turn: sideOnReaching(turnBetween(approach, setOff)) };
}

/** What every step of one leg starts from. */
type LegDraft = typeof draftDefaults & Pick<Draft, 'level' | 'leg'>;

/** The first stretch on a level reached by a change of level or a door. */
function continueStep(
  ctx: Context,
  base: LegDraft,
  first: Stretch,
  known: boolean,
  cue: Cue | null,
): Draft {
  const s = new Sentence();
  if (cue !== null) saySetOff(s, cue, true);
  const said = sayStretch(ctx, s, first, cue === null);
  s.say('.');
  return {
    ...base,
    kind: 'continue',
    sentence: s,
    distanceM: first.distanceM,
    saidM: said,
    point: item(first.line, 0),
    line: first.line,
    needsMap: !known && cue === null,
  };
}

/** A turn, the landmark beside it, and the stretch after it. */
function turnStep(
  ctx: Context,
  base: LegDraft,
  turn: LegTurn,
  landmark: Landmark | null,
  stretch: Stretch,
): Draft {
  const s = new Sentence().say(turnWords(turn, ctx.pathWord));
  // "Take the third left, counting from straight ahead, and walk …": the clause is closed.
  if (turn.among !== null && turn.among >= 3 && (landmark !== null || saysStretch(stretch))) {
    s.say(',');
  }
  if (landmark !== null) {
    s.say(landmark.at ? ' at ' : ' near ').name('landmark', landmark.ref, landmark.name);
  }
  if (saysStretch(stretch)) s.say(' and ');
  const said = sayStretch(ctx, s, stretch, false);
  s.say('.');
  return {
    ...base,
    kind: 'turn',
    sentence: s,
    distanceM: stretch.distanceM,
    saidM: said,
    point: item(stretch.line, 0),
    line: stretch.line,
    turn: turn.turn,
    exit: turn.exit,
    among: turn.among,
  };
}

/** A change of level or a door, at the end of leg `index`. */
function changeStep(
  ctx: Context,
  base: LegDraft,
  change: WayfindingRouteChangeV2,
  index: number,
): Draft {
  const s = new Sentence();
  sayChange(ctx, s, change);
  return {
    ...base,
    kind: change.kind === 'entrance' ? 'door' : 'change_level',
    sentence: s,
    distanceM: change.lengthM,
    level: change.from,
    toLevel: change.to,
    change: index,
    point: [change.fromPoint[0], change.fromPoint[1]],
    line: [
      [change.fromPoint[0], change.fromPoint[1]],
      [change.toPoint[0], change.toPoint[1]],
    ],
  };
}

/**
 * The side the destination is on, against the way the route comes in: measured back from the
 * end over `lookM`, but never further back than the last turn or the last vertex where the line
 * bends by `straightBelowDeg` or more, so a turn just before the end is not cut across. Null
 * after a change of level straight to the end (there is no direction to say it from), and for a
 * destination on the path itself.
 */
function arrivalSide(ctx: Context, { line, turns, raw }: LegShape): WayfindingSideV2 | null {
  const d = WAYFINDING_V2_DIRECTIONS;
  const { route } = ctx;
  if (!(line.length > 0)) return null;
  let lastMark = 0;
  for (let n = line.xy.length - 2; n >= 1; n -= 1) {
    if (Math.abs(item(raw, n)) >= d.straightBelowDeg) {
      lastMark = item(line.along, n);
      break;
    }
  }
  const tail = turns[turns.length - 1];
  if (tail !== undefined) lastMark = Math.max(lastMark, item(line.along, tail.vertex));
  const end = item(line.xy, line.xy.length - 1);
  const arrivalBearing = bearing(pointAt(line, Math.max(line.length - d.lookM, lastMark)), end);
  if (!(route.end.offPathM >= d.atPlaceM)) return null;
  const asked = toMetres(ctx.frame, route.end.asked[0], route.end.asked[1]);
  return sideAt(turnBetween(arrivalBearing, bearing(end, asked)));
}

/** The last step: where the destination is, and a landmark beside it. */
function arriveStep(ctx: Context, side: WayfindingSideV2 | null): Draft {
  const { end } = ctx.route;
  const s = new Sentence();
  const offPathM = sayArrival(ctx, s, side, 'here');
  const landmark = landmarkNear(
    ctx,
    end.level.index,
    toMetres(ctx.frame, end.point[0], end.point[1]),
    null,
    [],
    new Set(),
  );
  if (landmark !== null) s.say(', near ').name('landmark', landmark.ref, landmark.name);
  s.say('.');
  return {
    ...draftDefaults,
    kind: 'arrive',
    sentence: s,
    distanceM: 0,
    level: end.level,
    leg: ctx.route.legs.length - 1,
    point: [end.point[0], end.point[1]],
    line: [[end.point[0], end.point[1]]],
    side,
    offPathM,
  };
}

/**
 * The directions for a route of `findWayfindingRouteV2`, given the graph it was found on (for
 * junctions and landmarks): an ordered, frozen list of steps. The route's audience decides what
 * may be named. Throws a TypeError for anything that is not a graph or not shaped as a route,
 * and for a route that does not match the graph (`checkRoute`).
 *
 * Each step's `text` is plain text built from fixed phrases and the map's names as they are. The
 * caller must show it as text (a text node, `textContent`), never as HTML; `parts` gives the
 * same sentence with the names apart.
 */
export function describeWayfindingRouteV2(
  route: WayfindingRouteV2,
  graph: WayfindingGraphV2,
): readonly WayfindingStepV2[] {
  if (!WayfindingGraphV2.is(graph)) throw new TypeError('Directions need a wayfinding graph.');
  if (!isRouteShape(route)) {
    throw new TypeError('Directions need a route of findWayfindingRouteV2, whole and unchanged.');
  }
  const endPlaces = new Set<string>();
  for (const end of [route.start, route.end]) {
    if (end.place !== null) endPlaces.add(wayfindingRefKey(end.place.ref));
  }
  const ctx: Context = {
    route,
    graph,
    publicOnly: route.audience !== 'all',
    vehicle: route.profile === 'vehicle',
    frame: localFrame(graph.origin),
    verb: route.profile === 'vehicle' ? 'drive' : route.profile === 'step_free' ? 'go' : 'walk',
    pathWord: route.profile === 'vehicle' ? 'road' : 'path',
    endPlaces,
    landmarkGrids: new Map(),
    junctionGrids: new Map(),
    roomWork: { left: MAX_ROOM_WORK },
  };
  checkRoute(ctx);

  if (route.changes.length === 0 && route.legs.every((leg) => leg.pieces.length === 0)) {
    return Object.freeze([freeze(aloneStep(ctx))]);
  }

  const drafts: Draft[] = [];
  /** The steps that may be set off by a thing: which, and each made with it. */
  const settingOff: {
    readonly step: number;
    readonly cue: (said: readonly Said[]) => Cue | null;
    readonly draft: (cue: Cue) => Draft;
  }[] = [];
  let lastLeg: LegShape | null = null;
  route.legs.forEach((leg, legIndex) => {
    const read = readLeg(ctx, leg);
    const { line, joints, spans } = read;
    const shape: LegShape = { line, ...turnsOf(ctx, line, joints) };
    lastLeg = shape;
    const { turns } = shape;
    const change = route.changes[legIndex];
    const avoid = namesToAvoid(route, legIndex);
    const landmarks = turns.map((turn) =>
      landmarkNear(
        ctx,
        leg.level.index,
        item(line.xy, turn.vertex),
        turn.inBearing,
        turn.nodes,
        avoid,
      ),
    );
    const target = legTarget(route, change, avoid);
    const stretches = stretchesOf(leg, shape, spans, landmarks, target);
    const first = item(stretches, 0);
    const base = { ...draftDefaults, level: leg.level, leg: legIndex };
    // The way to set off is known from a dead end (one way out), or when the first stretch heads
    // straight for something it names.
    const known = deadEndAt(ctx, leg) || (first.target !== null && first.straight);

    const onReaching = legIndex === 0 ? onReachingOf(ctx, shape) : null;
    const setsOff = (draft: (cue: Cue | null) => Draft) => {
      if (!known && onReaching === null && saysStretch(first)) {
        settingOff.push({
          step: drafts.length,
          cue: (said) => setOffCue(ctx, leg, legIndex, read, first.distanceM, said),
          draft,
        });
      }
      drafts.push(draft(null));
    };

    if (legIndex === 0) {
      setsOff((cue) =>
        startStep(ctx, first, onReaching, known, cue, {
          ...base,
          distanceM: first.distanceM,
          point: [route.start.point[0], route.start.point[1]],
          line: first.line,
        }),
      );
    } else if (leg.pieces.length > 0) {
      if (saysStretch(first)) {
        setsOff((cue) => continueStep(ctx, base, first, known, cue));
      } else {
        // Too short to say: the change of level before it carries it.
        const previous = item(drafts, drafts.length - 1);
        previous.distanceM += first.distanceM;
        previous.line.push(...first.line.slice(1));
      }
    }
    turns.forEach((turn, k) => {
      drafts.push(turnStep(ctx, base, turn, landmarks[k] ?? null, item(stretches, k + 1)));
    });
    if (change !== undefined) drafts.push(changeStep(ctx, base, change, legIndex));
  });
  const final = lastLeg as LegShape | null;
  drafts.push(arriveStep(ctx, final === null ? null : arrivalSide(ctx, final)));

  // Last, when all that the directions name is known: each cue is weighed against it.
  for (const { step, cue, draft } of settingOff) {
    const said = drafts.flatMap(({ sentence }, n) =>
      [...sentence.names, ...sentence.unnamed].map((name) => ({ ...name, here: n === step })),
    );
    const found = cue(said);
    if (found !== null) drafts[step] = draft(found);
  }
  return Object.freeze(drafts.map(freeze));
}
