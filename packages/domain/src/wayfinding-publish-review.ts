import {
  isWayfindingEmergencyKind,
  wayfindingRefKey,
  type WayfindingCoordinate,
  type WayfindingPlaceKindV2,
  type WayfindingPublishConfirms,
} from '@tinnox/contracts';
import { wayfindingMapCentre, type CheckedWayfindingMap } from './wayfinding-checked.ts';
import {
  WAYFINDING_ENTRANCE_KINDS,
  wayfindingClosedPeriods,
  type WayfindingTimedClosure,
} from './wayfinding-closure-effect.ts';
import { buildWayfindingGraphV2, type WayfindingGraphV2 } from './wayfinding-graph-v2.ts';
import { distanceM, item, localFrame, toMetres, type Xy } from './wayfinding-metres.ts';
import {
  wayfindingDoorsV2,
  wayfindingLargestGroupV2,
  wayfindingReachV2,
  wayfindingWaysFromV2,
  type WayfindingClosuresV2,
  type WayfindingDoorsV2,
  type WayfindingNoRouteV2,
  type WayfindingRouteLegV2,
  type WayfindingWayV2,
} from './wayfinding-route-v2.ts';

// What a publish has to ask the member about: what it newly calls free of steps, and what it does
// to the emergency places and to the ways there (docs/wayfinding-map-drawing-design.md, "What the
// server refuses"). The portal shows it before the confirmation and the server refuses the
// publish by it, so both ask this one function of the same two maps.
//
// Everything here is of a map's PUBLIC part. What is closed is left out, but for the last rule:
// closures end, and the map stays.

/** Up to this far a line or a place has not moved: the rounding of a stored position. */
const MOVED_M = 0.02;

/**
 * How much may be compared, in paths and places looked at: well inside the time a check may take
 * (apps/api/src/wayfinding-check.ts). Past it the answer is that nobody could tell, never that
 * nothing changed: past `lines`, each walk left is asked about.
 */
export const WAYFINDING_REVIEW_WORK = {
  ways: 6_000_000,
  closures: 20_000_000,
  lines: 30_000_000,
} as const;
export type WayfindingReviewWork = { readonly [K in keyof typeof WAYFINDING_REVIEW_WORK]: number };

export type WayfindingReviewClosure = WayfindingTimedClosure;

/** A time in which nobody of `profile` can get to a place, though the map shows a way. */
export interface WayfindingCutOff {
  readonly profile: 'walk' | 'step_free';
  /** In milliseconds; null: from the publish. */
  readonly from: number | null;
  readonly until: number;
}

/** An emergency place the member has to be told of, on one of the two maps or on both. */
export interface WayfindingEmergencyNotice {
  /** As visitors will see it, or as they see it now where it goes. */
  readonly ref: string;
  readonly name: string;
  readonly level: string;
  /** Its emergency kind: the next one, or the one it has now where it gets another use or goes. */
  readonly kind: WayfindingPlaceKindV2;
  readonly changes: readonly ('new' | 'gone' | 'use' | 'moved' | 'level' | 'way')[];
  /** Why nobody can say whether its ways changed, or null where they were compared. */
  readonly unsure: 'entrances' | 'too_large' | null;
  /**
   * No way on foot: `lost` with this publish, `never` there for a place that is new or newly an
   * emergency one, or `before` where visitors see it so already. `unsure` on a map with so many
   * walks beside one another that nobody can say. All but `before` are never published.
   */
  readonly noWay: 'lost' | 'never' | 'before' | 'unsure' | null;
  /** A way on foot and none without steps, where it had one (`lost`) or is new (`never`). */
  readonly noSteps: 'lost' | 'never' | null;
  /** With `noSteps`: no place of its kind has a way without steps. */
  readonly lastOfKind: boolean;
  /** From how many of the other public places there is no way to it; null where not counted. */
  readonly without: {
    readonly walk: number;
    readonly stepFree: number;
    readonly of: number;
  } | null;
  /** When every way it has is closed; `unsure` where that could not be worked out. */
  readonly closed: readonly WayfindingCutOff[] | 'unsure';
}

export interface WayfindingPublishReview {
  /** Walks newly free of steps, by their index in the next map's paths. */
  readonly walks: readonly number[];
  /** Lifts, ramps, travelators and doors newly free of steps, by their index in the connectors. */
  readonly connectors: readonly number[];
  readonly emergency: readonly WayfindingEmergencyNotice[];
}

/** Whether a notice says more than that its ways are closed for a time. */
export const wayfindingNoticeChanges = (notice: WayfindingEmergencyNotice): boolean =>
  notice.changes.length > 0 ||
  notice.unsure !== null ||
  notice.noWay !== null ||
  notice.noSteps !== null;

/** Whether a version with this on it is never published, whatever the member confirms. */
export const wayfindingNoticeRefuses = ({
  noWay,
}: Pick<WayfindingEmergencyNotice, 'noWay'>): boolean => noWay !== null && noWay !== 'before';

/** The lists a publish has to confirm: what the server asks and what the portal answers. */
export type WayfindingReviewRefs = Omit<WayfindingPublishConfirms, 'compared'>;

/** `review` as the references of `next`, the map it was made of. */
export function wayfindingReviewRefs(
  next: CheckedWayfindingMap,
  review: WayfindingPublishReview,
): WayfindingReviewRefs {
  const walks = review.walks.map((n) => item(next.map.paths.features, n).properties.ref);
  const isCut = ({ closed }: WayfindingEmergencyNotice) => closed === 'unsure' || closed.length > 0;
  return {
    walks: walks.filter((ref) => ref !== null),
    walksWithoutRef: walks.filter((ref) => ref === null).length,
    connectors: review.connectors.map((n) => item(next.map.connectors.features, n).properties.ref),
    emergency: review.emergency.filter((one) => !isCut(one)).map(({ ref }) => ref),
    closedOff: review.emergency.filter(isCut).map(({ ref }) => ref),
  };
}

type Points = readonly Readonly<WayfindingCoordinate>[];
type Place = WayfindingGraphV2['places'][number];
type ToMetres = (at: Readonly<WayfindingCoordinate>) => Xy;
interface Work {
  left: number;
}

/** One of the two maps, as the questions below need it. */
interface Side {
  readonly graph: WayfindingGraphV2;
  /** Null on a map too crowded for them: nothing is asked of its network then. */
  readonly doors: WayfindingDoorsV2 | null;
  /** The index of each place, by the key of its reference. */
  readonly places: ReadonlyMap<string, number>;
  readonly entrances: readonly string[];
}

function sideOf(checked: CheckedWayfindingMap): Side {
  const graph = buildWayfindingGraphV2(checked);
  return {
    graph,
    doors: wayfindingDoorsV2(graph),
    places: new Map(graph.places.map(({ ref }, index) => [wayfindingRefKey(ref), index])),
    entrances: graph.places.flatMap(({ ref, kind }) =>
      WAYFINDING_ENTRANCE_KINDS.includes(kind) ? [ref] : [],
    ),
  };
}

/**
 * What `next`, the public part about to be published, asks of the member against `before`, the one
 * visitors see now or saw last, with `closures` in force and to come at `now`. Null for `before`:
 * there is none, or today's checker does not pass it, and everything is new.
 */
export function wayfindingPublishReview(
  next: CheckedWayfindingMap,
  before: CheckedWayfindingMap | null,
  closures: readonly WayfindingReviewClosure[],
  now: number,
  work: WayfindingReviewWork = WAYFINDING_REVIEW_WORK,
): WayfindingPublishReview {
  const frame = localFrame(wayfindingMapCentre(next.map));
  const metres: ToMetres = ([lon, lat]) => toMetres(frame, lon, lat);
  return {
    walks: walksNewlyStepFree(next, before, metres, { left: work.lines }),
    connectors: connectorsNewlyStepFree(next, before, metres),
    emergency: emergencyNotices(next, before, closures, now, work, metres),
  };
}

// --------------------------------------------------------------------------- lines

/**
 * The part of the segment `a`-`b` within `MOVED_M` of the segment `c`-`d`, from 0 at `a` to 1 at
 * `b`, or null. What lies within a distance of a segment is convex, so it is one stretch: the
 * hull of what lies in the disc about either end and in the strip between them.
 */
function stretchBeside(a: Xy, b: Xy, c: Xy, d: Xy): [number, number] | null {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const length = Math.hypot(dx, dy);
  let [from, to] = [Infinity, -Infinity];
  const add = (low: number, high: number) => {
    const [start, end] = [Math.max(0, low), Math.min(1, high)];
    if (start <= end) [from, to] = [Math.min(from, start), Math.max(to, end)];
  };
  for (const centre of [c, d]) {
    const [x, y] = [centre.x - a.x, centre.y - a.y];
    if (length === 0) {
      if (Math.hypot(x, y) <= MOVED_M) add(0, 1);
      continue;
    }
    const along = (x * dx + y * dy) / length;
    const half = MOVED_M ** 2 - ((x * dy - y * dx) / length) ** 2;
    if (half >= 0) add((along - Math.sqrt(half)) / length, (along + Math.sqrt(half)) / length);
  }
  const [ex, ey] = [d.x - c.x, d.y - c.y];
  const other = Math.hypot(ex, ey);
  if (other > 0) {
    // Between the ends (0 to `other` along c-d) and beside the line, each a range of t.
    let [low, high] = [0, 1];
    const within = (at: number, step: number, least: number, most: number) => {
      if (step === 0) {
        if (at < least || at > most) high = -1;
        return;
      }
      const [one, two] = [(least - at) / step, (most - at) / step];
      low = Math.max(low, Math.min(one, two));
      high = Math.min(high, Math.max(one, two));
    };
    const [x, y] = [a.x - c.x, a.y - c.y];
    within((x * ex + y * ey) / other, (dx * ex + dy * ey) / other, 0, other);
    within((x * ey - y * ex) / other, (dx * ey - dy * ex) / other, -MOVED_M, MOVED_M);
    if (low <= high) add(low, high);
  }
  return from <= to ? [from, to] : null;
}

/** Whether every point of `line` is within `MOVED_M` of one of the `others`. */
function liesOn(line: readonly Xy[], others: readonly (readonly Xy[])[], work: Work): boolean {
  for (let n = 0; n + 1 < line.length; n += 1) {
    const [a, b] = [item(line, n), item(line, n + 1)];
    const stretches: [number, number][] = [];
    for (const other of others) {
      work.left -= other.length;
      if (work.left < 0) return false;
      for (let m = 0; m + 1 < other.length; m += 1) {
        const stretch = stretchBeside(a, b, item(other, m), item(other, m + 1));
        if (stretch !== null) stretches.push(stretch);
      }
    }
    stretches.sort(([one], [two]) => one - two);
    let covered = 0;
    let any = false;
    for (const [from, to] of stretches) {
      if (from > covered + 1e-9) break;
      any = true;
      covered = Math.max(covered, to);
    }
    if (!any || covered < 1 - 1e-9) return false;
  }
  return true;
}

const sameLine = (one: Points, two: Points): boolean =>
  one.length === two.length && one.every((at, n) => at[0] === two[n]?.[0] && at[1] === two[n]?.[1]);

// ----------------------------------------------------------------- newly free of steps

type Path = CheckedWayfindingMap['map']['paths']['features'][number];
type Connector = CheckedWayfindingMap['map']['connectors']['features'][number];

const takesNoSteps = ({ modes, step_free }: Path['properties'] | Connector['properties']) =>
  step_free && modes !== 'vehicle';

function walksNewlyStepFree(
  next: CheckedWayfindingMap,
  before: CheckedWayfindingMap | null,
  metres: ToMetres,
  work: Work,
): number[] {
  const had = new Map<string, { line: Points; xy: Xy[]; box: ReturnType<typeof boxOf> }[]>();
  const whole = new Set<string>();
  const key = (level: string, line: Points) => `${level} ${JSON.stringify(line)}`;
  for (const { geometry, properties } of before?.map.paths.features ?? []) {
    if (!takesNoSteps(properties)) continue;
    const [level, line] = [wayfindingRefKey(properties.level), geometry.coordinates];
    const xy = line.map(metres);
    const on = had.get(level) ?? [];
    on.push({ line, xy, box: boxOf(xy) });
    had.set(level, on);
    whole.add(key(level, line)).add(key(level, [...line].reverse()));
  }
  return next.map.paths.features.flatMap(({ geometry, properties }, index) => {
    if (!takesNoSteps(properties)) return [];
    const [level, line] = [wayfindingRefKey(properties.level), geometry.coordinates];
    // Most walks of most publishes are as they were.
    if (whole.has(key(level, line))) return [];
    const xy = line.map(metres);
    const box = boxOf(xy);
    const on = had.get(level) ?? [];
    work.left -= on.length;
    const near = on.filter((one) => boxesMeet(one.box, box)).map((one) => one.xy);
    return work.left >= 0 && liesOn(xy, near, work) ? [] : [index];
  });
}

const boxOf = (line: readonly Xy[]) =>
  line.reduce(
    (box, { x, y }) => ({
      west: Math.min(box.west, x),
      east: Math.max(box.east, x),
      south: Math.min(box.south, y),
      north: Math.max(box.north, y),
    }),
    { west: Infinity, east: -Infinity, south: Infinity, north: -Infinity },
  );
type Box = ReturnType<typeof boxOf>;
const boxesMeet = (one: Box, two: Box): boolean =>
  one.west <= two.east + MOVED_M &&
  two.west <= one.east + MOVED_M &&
  one.south <= two.north + MOVED_M &&
  two.south <= one.north + MOVED_M;

/** Stairs and escalators are never taken by a route without steps, whatever their mark. */
const joinsWithoutSteps = ({ properties }: Connector) =>
  takesNoSteps(properties) && properties.kind !== 'stairs' && properties.kind !== 'escalator';

function connectorsNewlyStepFree(
  next: CheckedWayfindingMap,
  before: CheckedWayfindingMap | null,
  metres: ToMetres,
): number[] {
  const kindOf = ({ properties: { kind, direction, levels } }: Connector) =>
    JSON.stringify([kind, direction, levels.map(wayfindingRefKey)]);
  const whole = (one: Connector) => `${kindOf(one)} ${JSON.stringify(one.geometry.coordinates)}`;
  const had = (before?.map.connectors.features ?? []).filter(joinsWithoutSteps).map((one) => ({
    kind: kindOf(one),
    points: one.geometry.coordinates.map(metres),
  }));
  const same = new Set(before?.map.connectors.features.filter(joinsWithoutSteps).map(whole));
  return next.map.connectors.features.flatMap((one, index) => {
    if (!joinsWithoutSteps(one) || same.has(whole(one))) return [];
    const [kind, points] = [kindOf(one), one.geometry.coordinates.map(metres)];
    return had.some(
      (other) =>
        other.kind === kind &&
        other.points.every((at, n) => distanceM(at, item(points, n)) <= MOVED_M),
    )
      ? []
      : [index];
  });
}

// ----------------------------------------------------------------------- emergency places

/** The places, by index, that people who come in can get to, on foot and without steps. */
interface Served {
  readonly walk: ReadonlySet<number>;
  readonly step_free: ReadonlySet<number>;
}

/**
 * From the public entrances and gates, or on a map that shows none from the largest group of
 * places that reach one another on foot; never from an emergency place.
 */
function served({ graph, doors, entrances }: Known, closed?: WayfindingClosuresV2): Served {
  const starts =
    entrances.length > 0
      ? entrances
      : wayfindingLargestGroupV2(graph, {
          profile: { kind: 'walk' },
          closed,
          doors,
          counts: ({ kind }) => !isWayfindingEmergencyKind(kind),
        });
  const reached = (kind: 'walk' | 'step_free') =>
    item(wayfindingReachV2(graph, { from: [starts], profile: { kind }, closed, doors }), 0);
  return { walk: reached('walk'), step_free: reached('step_free') };
}

const NOTHING: Served = { walk: new Set(), step_free: new Set() };
const PROFILES = ['walk', 'step_free'] as const;

/** A side with its doors: what a walk of its network needs, and what each then costs. */
type Known = Side & { readonly doors: WayfindingDoorsV2 };
const isKnown = (side: Side): side is Known => side.doors !== null;

/** What following every path and every ride of a lift costs of the counted work. */
const networkCost = ({ graph }: Known): number =>
  graph.edges.length + graph.connectors.reduce((sum, { points }) => sum + points.length ** 2, 0);
/** What one walk of the network to every place costs. */
const walkCost = (side: Known): number =>
  networkCost(side) + side.graph.places.length + side.doors.kept;

function emergencyNotices(
  nextMap: CheckedWayfindingMap,
  beforeMap: CheckedWayfindingMap | null,
  closures: readonly WayfindingReviewClosure[],
  now: number,
  work: WayfindingReviewWork,
  metres: ToMetres,
): WayfindingEmergencyNotice[] {
  const none = [nextMap, beforeMap].every(
    (one) =>
      one === null ||
      !one.map.places.features.some(({ properties }) => isWayfindingEmergencyKind(properties.kind)),
  );
  if (none) return [];
  const next = sideOf(nextMap);
  const before = beforeMap === null ? null : sideOf(beforeMap);
  const isEmergency = (place: Place | null): place is Place =>
    place !== null && isWayfindingEmergencyKind(place.kind);
  const placeOn = (side: Side | null, key: string) => {
    const index = side?.places.get(key);
    return side === null || index === undefined ? null : item(side.graph.places, index);
  };
  /** Every place that is an emergency one on either map: in the next map's order, then what goes. */
  const asked = [...new Set([...next.places.keys(), ...(before?.places.keys() ?? [])])]
    .map((key) => ({
      key,
      place: placeOn(next, key),
      was: placeOn(before, key),
      at: next.places.get(key) ?? -1,
      wasAt: before?.places.get(key) ?? -1,
    }))
    .filter(({ place, was }) => isEmergency(place) || isEmergency(was));
  const known = (side: Side, { ref, name, level, kind }: Place) => ({
    ref,
    name,
    level: item(side.graph.levels, level).ref,
    kind,
  });
  const only = { changes: [], unsure: null, noSteps: null, lastOfKind: false, without: null };
  const goes = (was: Place | null): WayfindingEmergencyNotice[] =>
    was === null || before === null
      ? []
      : [{ ...known(before, was), ...only, changes: ['gone'], noWay: null, closed: [] }];
  if (!isKnown(next)) {
    return asked.flatMap(({ place, was }): WayfindingEmergencyNotice[] => {
      if (place === null) return goes(was);
      const { kind } = isEmergency(place) || was === null ? place : was;
      return [{ ...known(next, place), ...only, kind, noWay: 'unsure', closed: [] }];
    });
  }

  // Always worked out, on the largest map too: it decides what is never published. Of a map before
  // that is too crowded to ask, every place counts as one people got to.
  const serves = served(next);
  const all = new Set(before?.places.values());
  const served0 =
    before === null ? NOTHING : isKnown(before) ? served(before) : { walk: all, step_free: all };
  const stepFreeKinds = new Set(
    [...serves.step_free].map((index) => item(next.graph.places, index).kind),
  );

  // Each has the whole of it: a map too large to compare still says from where there is no way.
  const [left, counting]: [Work, Work] = [{ left: work.ways }, { left: work.ways }];
  const both = asked.filter(({ place, was }) => place !== null && was !== null);
  let unsure: WayfindingEmergencyNotice['unsure'] = null;
  let otherWay: ReadonlySet<string> = new Set<string>();
  if (before !== null && !sameNetwork(nextMap, beforeMap)) {
    if (startsDiffer(next, before)) unsure = 'entrances';
    else {
      const found = !isKnown(before)
        ? null
        : waysChanged(
            next,
            before,
            both.map(({ key }) => key),
            metres,
            left,
          );
      if (found === null) unsure = 'too_large';
      else otherWay = found;
    }
  }
  const cutOff = closedTimes(next, before, serves, closures, now, work.closures);

  return asked.flatMap(({ key, place, was, at, wasAt }): WayfindingEmergencyNotice[] => {
    if (place === null) return goes(was);
    const wasEmergency = isEmergency(was);
    const said = isEmergency(place) || was === null ? place : was;
    const levelRef = (on: Side | null, index: number) =>
      on === null ? null : wayfindingRefKey(item(on.graph.levels, index).ref);
    const changes: WayfindingEmergencyNotice['changes'][number][] =
      was === null
        ? ['new']
        : [
            ...(was.kind === place.kind ? [] : (['use'] as const)),
            ...(levelRef(next, place.level) === levelRef(before, was.level)
              ? []
              : (['level'] as const)),
            ...(distanceM(metres([place.lon, place.lat]), metres([was.lon, was.lat])) > MOVED_M
              ? (['moved'] as const)
              : []),
            ...(otherWay.has(key) ? (['way'] as const) : []),
          ];
    const [hadWay, hadNoSteps] = [served0.walk.has(wasAt), served0.step_free.has(wasAt)];
    const noWay = serves.walk.has(at)
      ? null
      : wasEmergency && !hadWay
        ? 'before'
        : hadWay
          ? 'lost'
          : 'never';
    const noSteps =
      noWay !== null || serves.step_free.has(at)
        ? null
        : wasEmergency
          ? hadNoSteps
            ? 'lost'
            : null
          : 'never';
    const cut = cutOff === null ? 'unsure' : cutOff(at, wasEmergency ? wasAt : null);
    const notice: WayfindingEmergencyNotice = {
      ...known(next, place),
      kind: said.kind,
      changes,
      unsure: was === null ? null : unsure,
      noWay,
      noSteps,
      lastOfKind: noSteps !== null && !stepFreeKinds.has(said.kind),
      without: null,
      closed: cut,
    };
    if (!wayfindingNoticeChanges(notice) && cut !== 'unsure' && cut.length === 0) return [];
    return [{ ...notice, without: placesWithout(next, place, counting) }];
  });
}

/** From how many of the other places there is no way to `place`; null once the work is spent. */
function placesWithout(
  side: Known,
  place: Place,
  left: Work,
): WayfindingEmergencyNotice['without'] {
  left.left -= 2 * walkCost(side);
  if (left.left < 0) return null;
  const { graph, doors } = side;
  const of = graph.places.length - 1;
  const none = (kind: 'walk' | 'step_free') => {
    const to = wayfindingReachV2(graph, {
      from: [place.ref],
      profile: { kind },
      towards: true,
      doors,
    });
    const own = graph.placeIndex(place.ref);
    return of - [...item(to, 0)].filter((index) => index !== own).length;
  };
  return { walk: none('walk'), stepFree: none('step_free'), of };
}

/**
 * Whether both maps give every walker the same ways, as far as their documents say: the same
 * floors, places, paths and connectors under the same references. No route is then compared, on a
 * map too large for that as well.
 */
function sameNetwork(next: CheckedWayfindingMap, before: CheckedWayfindingMap | null): boolean {
  const network = (checked: CheckedWayfindingMap) => {
    const { levels, places, paths, connectors } = checked.map;
    return JSON.stringify([
      levels.features.map(({ properties: { ref, ordinal } }) => [ref, ordinal]).sort(),
      places.features
        .map(({ geometry, properties: { ref, level, kind } }) =>
          JSON.stringify([
            ref,
            level,
            WAYFINDING_ENTRANCE_KINDS.includes(kind),
            geometry.coordinates,
          ]),
        )
        .sort(),
      paths.features
        .map(({ geometry, properties: { ref, level, modes, step_free, oneway } }) =>
          JSON.stringify([ref, level, modes, step_free, oneway, geometry.coordinates]),
        )
        .sort(),
      connectors.features
        .map(({ geometry, properties: { ref, kind, levels: on, modes, step_free, direction } }) =>
          JSON.stringify([ref, kind, on, modes, step_free, direction, geometry.coordinates]),
        )
        .sort(),
    ]);
  };
  return before !== null && network(next) === network(before);
}

/** Whether an entrance is on one map only, or no place is on both: a way has no start to compare. */
function startsDiffer(next: Side, before: Side): boolean {
  const [now, was] = [next, before].map(
    ({ entrances }) => new Set(entrances.map((ref) => wayfindingRefKey(ref))),
  ) as [Set<string>, Set<string>];
  return (
    now.size !== was.size ||
    [...now].some((key) => !was.has(key)) ||
    ![...next.places].some(
      ([key, index]) =>
        before.places.has(key) && !isWayfindingEmergencyKind(item(next.graph.places, index).kind),
    )
  );
}

/**
 * Which of the places `asked` have another way from some place on both maps, on foot or without
 * steps: it comes or goes, its line moves, or it takes another kind of lift or stairs. Null once
 * the work is spent.
 */
function waysChanged(
  next: Known,
  before: Known,
  asked: readonly string[],
  metres: ToMetres,
  left: Work,
): ReadonlySet<string> | null {
  const changed = new Set<string>();
  const networks = networkCost(next) + networkCost(before);
  for (const [from, index] of next.places) {
    if (!before.places.has(from)) continue;
    for (const kind of PROFILES) {
      const open = asked.filter((key) => key !== from && !changed.has(key));
      if (open.length === 0) break;
      // One walk of either map, and a look at the paths beside each place asked about.
      left.left -= networks + asked.length;
      for (const { doors, places } of [next, before]) {
        for (const key of open) left.left -= 1 + (doors.paths[places.get(key) ?? -1]?.length ?? 0);
      }
      if (left.left < 0) return null;
      const waysOn = ({ graph, doors }: Known, ref: string) =>
        wayfindingWaysFromV2(graph, { from: { kind: 'place', ref }, profile: { kind }, doors });
      const [ways, had] = [waysOn(next, item(next.graph.places, index).ref), waysOn(before, from)];
      for (const key of open) {
        const to = { kind: 'place', ref: key } as const;
        if (!sameWay(ways(to), had(to), next, before, metres, left)) changed.add(key);
        // A line given up on is not a line that moved.
        if (left.left < 0) return null;
      }
    }
  }
  return changed;
}

type Way = WayfindingWayV2 | WayfindingNoRouteV2;

function sameWay(
  one: Way,
  two: Way,
  next: Side,
  before: Side,
  metres: ToMetres,
  left: Work,
): boolean {
  if (one.kind === 'none' || two.kind === 'none') return one.kind === two.kind;
  const [now, was] = [one.route(), two.route()];
  // Every point of both was looked at to put them together, whatever is compared of them.
  for (const { legs } of [now, was]) {
    for (const { coordinates } of legs) left.left -= coordinates.length / 2;
  }
  const levelKey = ({ graph }: Side, leg: WayfindingRouteLegV2) =>
    wayfindingRefKey(item(graph.levels, leg.level.index).ref);
  return (
    now.legs.length === was.legs.length &&
    now.changes.every(({ kind }, n) => kind === was.changes[n]?.kind) &&
    now.legs.every((leg, n) => {
      const old = item(was.legs, n);
      if (levelKey(next, leg) !== levelKey(before, old)) return false;
      if (sameLine(leg.coordinates, old.coordinates)) return true;
      const [line, had] = [leg.coordinates.map(metres), old.coordinates.map(metres)];
      return liesOn(line, [had], left) && liesOn(had, [line], left);
    })
  );
}

/**
 * For a place, when every way it has on `next` is closed though visitors have one open now, or do
 * not know the place as an emergency one: asked for its index on both maps (null: not one before).
 * A way that is gone for good is not closed. Null when that takes too much work.
 */
function closedTimes(
  next: Known,
  before: Side | null,
  serves: Served,
  closures: readonly WayfindingReviewClosure[],
  now: number,
  work: number,
): ((at: number, wasAt: number | null) => WayfindingCutOff[]) | null {
  const periods = wayfindingClosedPeriods(closures, now);
  if (periods.length === 0) return () => [];
  if (before !== null && !isKnown(before)) return null;
  const left: Work = { left: work };
  const during = (side: Known, closed: WayfindingClosuresV2): Served | null => {
    // On foot and without steps, and as much again to find the largest group.
    left.left -= (side.entrances.length > 0 ? 2 : 4) * walkCost(side);
    return left.left < 0 ? null : served(side, closed);
  };
  const times: { from: number; until: number; now: Served; was: Served }[] = [];
  for (const { from, until, closed } of periods) {
    const open = during(next, closed);
    const was = before === null ? NOTHING : during(before, closed);
    if (open === null || was === null) return null;
    times.push({ from, until, now: open, was });
  }
  return (at, wasAt) => {
    const runs: { profile: WayfindingCutOff['profile']; from: number; until: number }[] = [];
    for (const time of times) {
      const profile = PROFILES.find(
        (kind) =>
          serves[kind].has(at) &&
          !time.now[kind].has(at) &&
          (wasAt === null || time.was[kind].has(wasAt)),
      );
      if (profile === undefined) continue;
      const last = runs.findLast((run) => run.profile === profile);
      if (last?.until === time.from) last.until = time.until;
      else runs.push({ profile, from: time.from, until: time.until });
    }
    return runs.map((run) => ({ ...run, from: run.from === now ? null : run.from }));
  };
}
