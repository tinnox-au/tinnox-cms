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
} from './wayfinding-emergency.ts';
import { buildWayfindingGraphV2, type WayfindingGraphV2 } from './wayfinding-graph-v2.ts';
import { localFrame, toMetres, type LocalFrame, type Xy } from './wayfinding-metres.ts';
import {
  findWayfindingRouteV2,
  type WayfindingProfileV2,
  type WayfindingRouteV2,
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

/**
 * For each kind a visitor can ask the nearest of, the one nearest to `here` on foot, and the one
 * nearest without steps, which may be another: null when none can be reached. A kind the map has none of is left out, and so is the kind of `here`
 * itself, from which nobody is sent away.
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
    return { kind, ref, stepFreeRef: stepFree?.ref ?? null, cut };
  });
}
type NearestPlaces = readonly {
  readonly kind: WayfindingNearestKind;
  readonly ref: string | null;
  readonly stepFreeRef: string | null;
  /** None was found, and not all were asked. */
  readonly cut: boolean;
}[];

/**
 * The emergency places a screen lists: `directoryOf` puts the nearest first, and this order holds
 * for those as near, and for those with no way. The nearest defibrillator and the nearest first
 * aid lead, then the nearest of each without steps where that is another: a screen cannot be asked
 * for them, as the phone page and the kiosk can. The others follow in every view's order
 * (wayfindingEmergencyPlaces). Past `WAYFINDING_SCREEN_EMERGENCY_MAX`, those that stay are these
 * leads and the nearest of each kind in turn.
 */
function emergencyRowsOf<P extends { ref: string; name: string; kind: WayfindingPlaceKindV2 }>(
  places: readonly P[],
  graph: WayfindingGraphV2,
  here: string,
  nearest: NearestPlaces,
): { listed: readonly P[]; notListed: number } {
  const all = wayfindingEmergencyPlaces(places);
  const placeOf = new Map(all.map((place) => [place.ref, place]));
  const known = (refs: readonly (string | null)[]): P[] =>
    refs.flatMap((ref) => placeOf.get(ref ?? '') ?? []);
  const leads = [
    ...WAYFINDING_NEAREST_KINDS.flatMap((kind) => {
      const [found] = known([nearest.find((entry) => entry.kind === kind)?.ref ?? null]);
      return found ?? all.find((place) => place.kind === kind) ?? [];
    }),
    ...known(nearest.map(({ stepFreeRef }) => stepFreeRef)),
  ];
  const max = WAYFINDING_SCREEN_EMERGENCY_MAX;
  if (all.length <= max) return { listed: [...new Set([...leads, ...all])], notListed: 0 };
  const from = { kind: 'place', ref: here } as const;
  const byKind = WAYFINDING_EMERGENCY_KINDS.map((kind) => {
    const { refs } = nearestWayfindingEmergencies(graph, { kind, from, profile: WALK }, max);
    return [...new Set([...known(refs), ...all.filter((place) => place.kind === kind)])];
  });
  const inTurn = Array.from({ length: max }, (_, turn) =>
    byKind.flatMap((ordered) => ordered[turn] ?? []),
  ).flat();
  const kept = new Set([...new Set([...leads, ...inTurn])].slice(0, max));
  const rest = byKind.flat().filter((place) => kept.has(place));
  return { listed: [...new Set([...leads, ...rest])], notListed: all.length - max };
}

function directoryOf(
  map: Map2,
  graph: WayfindingGraphV2,
  frame: LocalFrame,
  settings: WayfindingScreenSettingsV2,
  here: string,
  nearest: NearestPlaces,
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
  const emergency = emergencyRowsOf(places, graph, here, nearest);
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
  const from = { kind: 'place', ref: here } as const;
  const ways = listed.map((place) => {
    const to = { kind: 'place', ref: place.ref } as const;
    const walk = findWayfindingRouteV2(graph, { from, to, profile: WALK });
    const stepFree = findWayfindingRouteV2(graph, { from, to, profile: STEP_FREE });
    const row: WayfindingDirectoryRow = {
      ref: place.ref,
      name: place.name,
      kind: place.kind,
      category: place.category ?? null,
      level: place.level,
      walkMinutes: walk.kind === 'route' ? wayfindingMinutes(walk.timeS) : null,
      stepFreeMinutes: stepFree.kind === 'route' ? wayfindingMinutes(stepFree.timeS) : null,
      arrowDegrees: walk.kind === 'route' ? arrowOf(walk, frame, settings.facingDegrees) : null,
    };
    return { row, walkS: walk.kind === 'route' ? walk.timeS : Number.MAX_VALUE };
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
  readonly nearest: NearestPlaces;
}

/**
 * `prepareWayfindingScreenV2`, with the checked map and its graph kept for a kiosk
 * (wayfinding-kiosk.ts). Not exported from the package. Never throws.
 */
export function readyWayfindingScreen(
  document: unknown,
  settings: WayfindingScreenSettingsV2,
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
    const view: WayfindingScreenView = {
      facingDegrees: settings.facingDegrees,
      here: {
        ref: here.properties.ref,
        name: here.properties.name,
        level: here.properties.level,
        at: pointOf(frame, here.geometry.coordinates),
      },
      levels: levelsOf(map, frame),
      ...directoryOf(map, graph, frame, settings, hereRef, nearest),
      code: settings.code,
    };
    return { ok: true, ready: { view, map, graph, frame, nearest } };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

/**
 * What a screen shows for a map's public document (the parsed JSON: the text's size is the
 * holder's limit, as for `checkWayfindingMapV2`) and the item's settings; or why it cannot be
 * shown. Never throws.
 */
export function prepareWayfindingScreenV2(
  document: unknown,
  settings: WayfindingScreenSettingsV2,
): WayfindingScreen {
  const screen = readyWayfindingScreen(document, settings);
  return screen.ok ? { ok: true, view: screen.ready.view } : screen;
}
