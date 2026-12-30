import {
  isWayfindingEmergencyKind,
  WAYFINDING_EMERGENCY_KINDS,
  WAYFINDING_NEAREST_KINDS,
  WAYFINDING_V2_CATEGORIES,
  wayfindingRefKey,
  type ManifestWayfindingItem,
  type WayfindingCategoryV2,
  type WayfindingCoordinate,
  type WayfindingDirectoryRow,
  type WayfindingMapV2,
  type WayfindingNearestKind,
  type WayfindingPlaceKindV2,
  type WayfindingScreen,
  type WayfindingScreenFailure,
  type WayfindingScreenLevel,
  type WayfindingScreenPoint,
  type WayfindingScreenRoute,
  type WayfindingScreenView,
} from '@tinnox/contracts';
import { checkWayfindingMapV2 } from './wayfinding-check-v2.ts';
import { wayfindingMapCentre, type DeepReadonly } from './wayfinding-checked.ts';
import {
  nearestWayfindingEmergencies,
  nearestWayfindingEmergency,
  wayfindingEmergencyPlaces,
  type WayfindingNearest,
} from './wayfinding-emergency.ts';
import { buildWayfindingGraphV2, type WayfindingGraphV2 } from './wayfinding-graph-v2.ts';
import { localFrame, toMetres, type LocalFrame, type Xy } from './wayfinding-metres.ts';
import {
  findWayfindingRouteV2,
  wayfindingClosedV2,
  wayfindingWaysFromV2,
  WAYFINDING_V2_COSTS,
  type WayfindingClosuresV2,
  type WayfindingEndV2,
  type WayfindingNoRouteV2,
  type WayfindingProfileV2,
  type WayfindingRouteV2,
  type WayfindingWayV2,
} from './wayfinding-route-v2.ts';

// What a wayfinding screen shows, worked out on the screen from the map it holds (CMS-117;
// docs/wayfinding-plan.md section 6.5; Michael, 21 December 2026: nothing on the server). The
// player and the portal preview call this, then hand the result to `renderWayfinding` of
// @tinnox/app-render, which imports contracts only and draws (plan section 6.9).
//
// The document goes through the format 2 checker like any map from outside, and the routes are
// the route finder's, on the graph of the checked map. A screen is given the public part of a
// map (the publish derives it), so a document that holds anything hidden is refused rather than
// filtered here: the screen draws what it was given or nothing.
//
// Fails closed: anything the checker refuses, a place that is not there, or a throw from
// anywhere inside gives `{ ok: false }`, which the renderer draws as "cannot be shown". The
// work is bounded by the format's limits (the checker stops at them before it measures) and by
// `WAYFINDING_SCREEN_DIRECTORY_MAX`: two route searches for each row listed, none for the rest.

/** The item's fields this needs. */
export type WayfindingScreenSettingsV2 = Pick<
  ManifestWayfindingItem,
  'hereRef' | 'facingDegrees' | 'categories' | 'code'
>;

/**
 * The most places the directory lists. Each costs two route searches when the screen starts; a
 * directory of 120 rows already takes a dozen pages to go round, so more would not be read.
 * The emergency places come first, then those of the chosen categories, so they are the last to
 * be left out.
 */
export const WAYFINDING_SCREEN_DIRECTORY_MAX = 120;

/**
 * The most emergency places a screen lists, the nearest: a page of a landscape screen, so that a
 * campus with a hundred still shows its other places. The rest are counted in one row.
 */
export const WAYFINDING_SCREEN_EMERGENCY_MAX = 6;

/**
 * The kinds of place the directory lists when a place has no category of its own, in this
 * order: what a visitor asks for first, then rooms and services, then outdoor ones. Lifts,
 * stairs and escalators are left out: a route goes by them, and the map shows them. The
 * emergency places are not here: they stand before all of these, whatever their category
 * (wayfinding-emergency.ts).
 */
export const WAYFINDING_SCREEN_KIND_ORDER: readonly WayfindingPlaceKindV2[] = [
  'information',
  'toilet',
  'accessible_toilet',
  'entrance',
  'gate',
  'room',
  'office',
  'library',
  'food',
  'cafe',
  'shop',
  'kiosk',
  'atm',
  'accessible_parking',
  'parking',
  'dock',
  'weighbridge',
];

/** How far along the route the arrow looks for the way it sets off, in metres. */
const ARROW_LOOK_M = 10;
/** A first leg shorter than this sets off by the change of level where the screen stands. */
const NO_LENGTH_M = 0.5;

const WALK: WayfindingProfileV2 = { kind: 'walk' };
const STEP_FREE: WayfindingProfileV2 = { kind: 'step_free' };

type Map2 = DeepReadonly<WayfindingMapV2>;

/** Metres, to the centimetre the coordinates are kept to. */
const cm = (value: number): number => Math.round(value * 100) / 100;

function pointOf(
  frame: LocalFrame,
  [lon, lat]: Readonly<WayfindingCoordinate>,
): WayfindingScreenPoint {
  const { x, y } = toMetres(frame, lon, lat);
  return [cm(x), cm(y)];
}

/** True when every feature of every layer is public. */
function allPublic(map: Map2): boolean {
  return [map.levels, map.buildings, map.areas, map.places, map.paths, map.connectors].every(
    (layer) => layer.features.every((feature) => feature.properties.audience === 'public'),
  );
}

function levelsOf(map: Map2, frame: LocalFrame): WayfindingScreenLevel[] {
  const ring = (points: readonly Readonly<WayfindingCoordinate>[]) =>
    points.map((point) => pointOf(frame, point));
  return map.levels.features.map(({ properties, geometry }) => ({
    ref: properties.ref,
    name: properties.name,
    shortName: properties.short_name,
    ordinal: properties.ordinal,
    outline: geometry.coordinates.map(ring),
    areas: map.areas.features
      .filter((area) => area.properties.level === properties.ref)
      .map((area) => ({
        kind: area.properties.kind,
        category: area.properties.category ?? null,
        rings: area.geometry.coordinates.map(ring),
      })),
    paths: map.paths.features
      .filter((path) => path.properties.level === properties.ref)
      .map((path) => ring(path.geometry.coordinates)),
    places: map.places.features
      .filter((place) => place.properties.level === properties.ref)
      .map((place) => ({
        ref: place.properties.ref,
        name: place.properties.name,
        kind: place.properties.kind,
        category: place.properties.category ?? null,
        at: pointOf(frame, place.geometry.coordinates),
      })),
  }));
}

/** Whole minutes, at least one: a screen says "1 min", never "0 min". */
export const wayfindingMinutes = (seconds: number): number => Math.max(1, Math.round(seconds / 60));

/**
 * The way the route sets off: the bearing from its start to the point `ARROW_LOOK_M` along its
 * first leg (or that leg's end), clockwise from the viewer's ahead, to the nearest 45 degrees.
 */
function arrowOf(route: WayfindingRouteV2, frame: LocalFrame, facing: number): number | null {
  const first = route.legs[0];
  if (first === undefined || first.lengthM < NO_LENGTH_M) return null;
  const points: Xy[] = first.coordinates.map(([lon, lat]) => toMetres(frame, lon, lat));
  const start = points[0];
  if (start === undefined) return null;
  let target = start;
  let walked = 0;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1] ?? start;
    const b = points[i] ?? a;
    const step = Math.hypot(b.x - a.x, b.y - a.y);
    if (walked + step >= ARROW_LOOK_M) {
      const t = (ARROW_LOOK_M - walked) / step;
      target = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
      break;
    }
    walked += step;
    target = b;
  }
  if (Math.hypot(target.x - start.x, target.y - start.y) < NO_LENGTH_M) return null;
  const bearing = (Math.atan2(target.x - start.x, target.y - start.y) * 180) / Math.PI;
  const relative = (((bearing - facing) % 360) + 360) % 360;
  return (Math.round(relative / 45) * 45) % 360;
}

/** What is closed on a map, as the route finder numbers it, and the ways that leaves. */
export interface WayfindingScreenClosures {
  readonly paths: ReadonlySet<number>;
  readonly connectors: ReadonlySet<number>;
  /**
   * The ways from the screen. On foot, the one without steps where that is quicker: anybody can
   * walk it. It is when a closure leaves a place's own door a long way round, or none, while a way
   * without steps still comes near enough to stand in for it.
   */
  readonly waysTo: (
    profile: WayfindingProfileV2,
  ) => (to: WayfindingEndV2) => WayfindingWayV2 | WayfindingNoRouteV2;
}

const sameIds = (a: ReadonlySet<number>, b: ReadonlySet<number>): boolean =>
  a.size === b.size && [...a].every((id) => b.has(id));

/**
 * What `closed` closes on this map; undefined when that is nothing, so that every answer is the
 * one a map with no closures gives, and `was` when it is the same. The network is walked here,
 * once for each profile: round a closed lift every place may be far, and a search for each one
 * would walk most of the network each time. Throws, as the route finder does, for what is not
 * lists of references, and for want of a list.
 */
function closuresOn(
  graph: WayfindingGraphV2,
  here: string,
  closed: WayfindingClosuresV2,
  was?: WayfindingScreenClosures,
): WayfindingScreenClosures | undefined {
  if (closed.paths === undefined || closed.connectors === undefined) {
    throw new TypeError('closed must have both lists');
  }
  const { paths, connectors } = wayfindingClosedV2(graph, closed);
  if (paths.size + connectors.size === 0) return undefined;
  if (was !== undefined && sameIds(was.paths, paths) && sameIds(was.connectors, connectors)) {
    return was;
  }
  const from = { kind: 'place', ref: here } as const;
  const walk = wayfindingWaysFromV2(graph, { from, profile: WALK, closed });
  const stepFree = wayfindingWaysFromV2(graph, { from, profile: STEP_FREE, closed });
  const onFoot = (to: WayfindingEndV2) => {
    const [way, other] = [walk(to), stepFree(to)];
    if (other.kind === 'none') return way;
    return way.kind === 'none' || other.timeS < way.timeS - WAYFINDING_V2_COSTS.tieS ? other : way;
  };
  const waysTo = ({ kind }: WayfindingProfileV2) => (kind === 'step_free' ? stepFree : onFoot);
  return { paths, connectors, waysTo };
}

/**
 * What a screen was told is closed: both lists. An answer that lacks one was not understood, and
 * such an answer never opens a path.
 */
export type WayfindingHeardClosures = {
  readonly [L in keyof WayfindingClosuresV2]-?: NonNullable<WayfindingClosuresV2[L]>;
};

/** What a way goes by, as the route finder numbers paths and connectors. */
export interface WayfindingScreenWayParts {
  readonly paths: readonly number[];
  readonly connectors: readonly number[];
}

export const wayfindingWayParts = (route: WayfindingRouteV2): WayfindingScreenWayParts => ({
  paths: route.legs.flatMap(({ pieces }) => pieces.map(({ path }) => path)),
  connectors: route.changes.map(({ connector }) => connector),
});

/** Whether anything a way goes along or through is closed. */
export const wayfindingWayIsClosed = (
  way: WayfindingScreenWayParts,
  closures: WayfindingScreenClosures | undefined,
): boolean =>
  closures !== undefined &&
  (way.paths.some((id) => closures.paths.has(id)) ||
    way.connectors.some((id) => closures.connectors.has(id)));

/** The way from `here` to a place round what is closed; null when there is none. */
export function wayfindingScreenWay(
  graph: WayfindingGraphV2,
  here: string,
  ref: string,
  profile: WayfindingProfileV2,
  closures: WayfindingScreenClosures | undefined,
): Pick<WayfindingWayV2, 'timeS' | 'route'> | null {
  const to = { kind: 'place', ref } as const;
  if (closures !== undefined) {
    const way = closures.waysTo(profile)(to);
    return way.kind === 'route' ? way : null;
  }
  const route = findWayfindingRouteV2(graph, { from: { kind: 'place', ref: here }, to, profile });
  return route.kind === 'route' ? { timeS: route.timeS, route: () => route } : null;
}

/**
 * For each kind a visitor can ask the nearest of, the one nearest to `here` on foot, and the one
 * nearest without steps, which may be another: null when none can be reached. A kind the map has
 * none of is left out, and so is the kind of `here` itself, from which nobody is sent away.
 */
function nearestTo(map: Map2, graph: WayfindingGraphV2, here: string): NearestPlaces {
  const kinds = new Set(map.places.features.map(({ properties }) => properties.kind));
  const own = graph.places[graph.placeIndex(here) ?? -1]?.kind;
  const from = { kind: 'place', ref: here } as const;
  return WAYFINDING_NEAREST_KINDS.filter((kind) => kinds.has(kind) && kind !== own).map((kind) => {
    const { ref, cut = false } = nearestWayfindingEmergency(graph, { kind, from, profile: WALK });
    // With no way on foot there is none without steps either.
    const stepFree =
      ref === null ? null : nearestWayfindingEmergency(graph, { kind, from, profile: STEP_FREE });
    return {
      kind,
      ref,
      cut,
      stepFreeRef: stepFree?.ref ?? null,
      stepFreeCut: stepFree?.cut === true,
    };
  });
}
type NearestPlaces = readonly {
  readonly kind: WayfindingNearestKind;
  readonly ref: string | null;
  /** None was found, and not all were asked. */
  readonly cut: boolean;
  readonly stepFreeRef: string | null;
  readonly stepFreeCut: boolean;
}[];

/**
 * The same round what is closed: the ones to lead to now. The nearest with nothing closed gives
 * its place to the quickest now only when its own way goes by something closed, or it has none
 * left. A closure can also make another place quicker, whose door then moves to a nearer path:
 * that says nothing of the nearest, which stays.
 */
function nearestNow(
  graph: WayfindingGraphV2,
  here: string,
  nearest: NearestPlaces,
  closures: WayfindingScreenClosures,
): NearestPlaces {
  const from = { kind: 'place', ref: here } as const;
  return nearest.map((first) => {
    const now = (
      profile: WayfindingProfileV2,
      ref: string | null,
    ): Pick<WayfindingNearest, 'ref' | 'cut'> => {
      const own = ref === null ? null : wayfindingScreenWay(graph, here, ref, profile, undefined);
      const holds =
        ref !== null &&
        own !== null &&
        !wayfindingWayIsClosed(wayfindingWayParts(own.route()), closures) &&
        wayfindingScreenWay(graph, here, ref, profile, closures) !== null;
      if (holds) return { ref };
      const asked = { kind: first.kind, from, profile, wayTo: closures.waysTo(profile) };
      return nearestWayfindingEmergency(graph, asked);
    };
    const { ref, cut = false } = now(WALK, first.ref);
    const stepFree = now(STEP_FREE, first.stepFreeRef);
    return {
      kind: first.kind,
      ref,
      cut,
      stepFreeRef: stepFree.ref,
      stepFreeCut: stepFree.cut === true,
    };
  });
}

/**
 * The emergency places a screen lists: `directoryOf` puts the nearest first, and this order holds
 * for those as near, and for those with no way. The nearest defibrillator and the nearest first
 * aid lead, then the nearest of each without steps where that is another: a screen cannot be asked
 * for them, as the phone page and the kiosk can. The others follow in every view's order
 * (wayfindingEmergencyPlaces). Past `WAYFINDING_SCREEN_EMERGENCY_MAX`, those that stay are these
 * leads and the nearest of each kind in turn.
 *
 * With paths closed there are two nearest on foot: `now`, and `nearest` with nothing closed, which
 * always stays because "nearest" means that one. The leads can then be one too many: the nearest
 * assembly point stays before those without steps.
 */
function emergencyRowsOf<P extends { ref: string; name: string; kind: WayfindingPlaceKindV2 }>(
  places: readonly P[],
  graph: WayfindingGraphV2,
  here: string,
  nearest: NearestPlaces,
  now: NearestPlaces,
  closures: WayfindingScreenClosures | undefined,
): { listed: readonly P[]; notListed: number } {
  const all = wayfindingEmergencyPlaces(places);
  const placeOf = new Map(all.map((place) => [place.ref, place]));
  const known = (refs: readonly (string | null)[]): P[] =>
    refs.flatMap((ref) => placeOf.get(ref ?? '') ?? []);
  const onFoot = WAYFINDING_NEAREST_KINDS.flatMap((kind) => {
    const found = known([now, nearest].map((of) => of.find((it) => it.kind === kind)?.ref ?? null));
    return found.length > 0 ? found : all.filter((place) => place.kind === kind).slice(0, 1);
  });
  const stepFree = known(now.map(({ stepFreeRef }) => stepFreeRef));
  const leads = [...onFoot, ...stepFree];
  const max = WAYFINDING_SCREEN_EMERGENCY_MAX;
  if (all.length <= max) return { listed: [...new Set([...leads, ...all])], notListed: 0 };
  const from = { kind: 'place', ref: here } as const;
  const byKind = WAYFINDING_EMERGENCY_KINDS.map((kind) => {
    const asked = { kind, from, profile: WALK, wayTo: closures?.waysTo(WALK) };
    const { refs } = nearestWayfindingEmergencies(graph, asked, max);
    return [...new Set([...known(refs), ...all.filter((place) => place.kind === kind)])];
  });
  const inTurn = Array.from({ length: max }, (_, turn) =>
    byKind.flatMap((ordered) => ordered[turn] ?? []),
  ).flat();
  const assembly = inTurn.filter(({ kind }) => kind === 'assembly_point').slice(0, 1);
  const kept = new Set(
    [...new Set([...onFoot, ...assembly, ...stepFree, ...inTurn])].slice(0, max),
  );
  const listed = [...new Set([...leads, ...byKind.flat()])].filter((place) => kept.has(place));
  return { listed, notListed: all.length - max };
}

function directoryOf(
  map: Map2,
  graph: WayfindingGraphV2,
  frame: LocalFrame,
  settings: WayfindingScreenSettingsV2,
  here: string,
  nearest: NearestPlaces,
  now: NearestPlaces,
  closures: WayfindingScreenClosures | undefined,
): Pick<WayfindingScreenView, 'directory' | 'directoryNotListed' | 'emergencyNotListed'> {
  const wanted = settings.categories.length === 0 ? WAYFINDING_V2_CATEGORIES : settings.categories;
  // A group's place in the order: the categories first, in the format's order, then the kinds.
  const group = (place: { kind: WayfindingPlaceKindV2; category?: WayfindingCategoryV2 }) =>
    place.category === undefined
      ? WAYFINDING_V2_CATEGORIES.length + WAYFINDING_SCREEN_KIND_ORDER.indexOf(place.kind)
      : WAYFINDING_V2_CATEGORIES.indexOf(place.category);
  const places = map.places.features
    .map(({ properties }) => properties)
    .filter((place) => wayfindingRefKey(place.ref) !== wayfindingRefKey(here));
  // The emergency places first, whatever categories are chosen.
  const emergency = emergencyRowsOf(places, graph, here, nearest, now, closures);
  const others = places
    .filter(
      (place) =>
        !isWayfindingEmergencyKind(place.kind) &&
        (place.category === undefined
          ? WAYFINDING_SCREEN_KIND_ORDER.includes(place.kind)
          : wanted.includes(place.category)),
    )
    .sort(
      (a, b) =>
        group(a) - group(b) ||
        a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) ||
        (wayfindingRefKey(a.ref) < wayfindingRefKey(b.ref) ? -1 : 1),
    );
  const candidates = [...emergency.listed, ...others];
  const listed = candidates.slice(0, WAYFINDING_SCREEN_DIRECTORY_MAX);
  const ways = listed.map((place) => {
    const walk = wayfindingScreenWay(graph, here, place.ref, WALK, closures);
    const stepFree = wayfindingScreenWay(graph, here, place.ref, STEP_FREE, closures);
    const row: WayfindingDirectoryRow = {
      ref: place.ref,
      name: place.name,
      kind: place.kind,
      category: place.category ?? null,
      level: place.level,
      walkMinutes: walk === null ? null : wayfindingMinutes(walk.timeS),
      stepFreeMinutes: stepFree === null ? null : wayfindingMinutes(stepFree.timeS),
      arrowDegrees: walk === null ? null : arrowOf(walk.route(), frame, settings.facingDegrees),
    };
    return { row, walkS: walk?.timeS ?? Number.MAX_VALUE };
  });
  // The nearest emergency place first, by the rule of `nearestWayfindingEmergency`: the least
  // time on foot by the route finder. Those with no way come last.
  const nearestFirst = ways
    .slice(0, emergency.listed.length)
    .sort((a, b) => a.walkS - b.walkS)
    .concat(ways.slice(emergency.listed.length));
  return {
    directory: nearestFirst.map(({ row }) => row),
    ...(emergency.notListed === 0 ? {} : { emergencyNotListed: emergency.notListed }),
    directoryNotListed: candidates.length - listed.length,
  };
}

/** A route as the screen's map draws it: its line on each level, in the view's metres. */
export function wayfindingScreenRoute(
  route: WayfindingRouteV2,
  frame: LocalFrame,
): WayfindingScreenRoute {
  return {
    legs: route.legs.map((leg) => ({
      level: leg.level.ref,
      points: leg.coordinates.map((point) => pointOf(frame, point)),
    })),
  };
}

/** A map made ready for a screen: what it shows, and what the kiosk works its sessions out from. */
export interface ReadyWayfindingScreen {
  readonly view: WayfindingScreenView;
  readonly map: Map2;
  readonly graph: WayfindingGraphV2;
  readonly frame: LocalFrame;
  /** The nearest round what is closed. */
  readonly nearest: NearestPlaces;
  /** Absent when nothing on this map is closed. */
  readonly closures?: WayfindingScreenClosures;
}

/**
 * `prepareWayfindingScreenV2`, with the checked map and its graph kept for a kiosk
 * (wayfinding-kiosk.ts). Not exported from the package. Never throws.
 */
export function readyWayfindingScreen(
  document: unknown,
  settings: WayfindingScreenSettingsV2,
  closed?: WayfindingClosuresV2,
):
  | { readonly ok: true; readonly ready: ReadyWayfindingScreen }
  | { readonly ok: false; readonly reason: WayfindingScreenFailure } {
  try {
    const checked = checkWayfindingMapV2(document);
    if (!checked.ok) return { ok: false, reason: 'map_refused' };
    const { map } = checked.checked;
    if (!allPublic(map)) return { ok: false, reason: 'not_public' };
    const key = wayfindingRefKey(settings.hereRef);
    const here = map.places.features.find(
      (place) => wayfindingRefKey(place.properties.ref) === key,
    );
    if (here === undefined) return { ok: false, reason: 'here_unknown' };
    const frame = localFrame(wayfindingMapCentre(map));
    const graph = buildWayfindingGraphV2(checked.checked);
    const { ref: hereRef } = here.properties;
    const nearest = nearestTo(map, graph, hereRef);
    const closures = closed === undefined ? undefined : closuresOn(graph, hereRef, closed);
    const now = closures ? nearestNow(graph, hereRef, nearest, closures) : nearest;
    const view: WayfindingScreenView = {
      facingDegrees: settings.facingDegrees,
      here: {
        ref: here.properties.ref,
        name: here.properties.name,
        level: here.properties.level,
        at: pointOf(frame, here.geometry.coordinates),
      },
      levels: levelsOf(map, frame),
      ...directoryOf(map, graph, frame, settings, hereRef, nearest, now, closures),
      code: settings.code,
    };
    const held = closures === undefined ? {} : { closures };
    return { ok: true, ready: { view, map, graph, frame, nearest: now, ...held } };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

/**
 * The same screen round what is closed: another directory and other nearest places, and all else
 * the same objects. `ready` is one with nothing closed, and is given back when nothing is; `was`
 * is the one until now, and is given back when the same is closed. A drawing tells by the view's
 * identity that nothing changed, so the same rows are the same view. Throws for closures that are
 * not both lists of references. Not exported from the package.
 */
export function closedWayfindingScreen(
  ready: ReadyWayfindingScreen,
  was: ReadyWayfindingScreen,
  settings: WayfindingScreenSettingsV2,
  closed: WayfindingClosuresV2,
): ReadyWayfindingScreen {
  const { view, map, graph, frame, nearest } = ready;
  const { ref: here } = view.here;
  const closures = closuresOn(graph, here, closed, was.closures);
  if (closures === was.closures) return was;
  if (closures === undefined) return ready;
  const now = nearestNow(graph, here, nearest, closures);
  const directory = directoryOf(map, graph, frame, settings, here, nearest, now, closures);
  // How many rows there are, and how many are not listed, no closure changes.
  const rows = JSON.stringify(directory.directory);
  const same = [view, was.view].find((each) => JSON.stringify(each.directory) === rows);
  return { ...ready, view: same ?? { ...view, ...directory }, nearest: now, closures };
}

/**
 * What a screen shows for a map's public document (the parsed JSON: the text's size is the
 * holder's limit, as for `checkWayfindingMapV2`) and the item's settings; or why it cannot be
 * shown. With `closed`, the directory is worked out round it; a reference this map does not have
 * closes nothing, and what is not both lists of references is `failed`. Never throws.
 */
export function prepareWayfindingScreenV2(
  document: unknown,
  settings: WayfindingScreenSettingsV2,
  closed?: WayfindingHeardClosures,
): WayfindingScreen {
  const screen = readyWayfindingScreen(document, settings, closed);
  return screen.ok ? { ok: true, view: screen.ready.view } : screen;
}
