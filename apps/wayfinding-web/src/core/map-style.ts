import { wayfindingRefKey, type WayfindingCoordinate } from '@tinnox/contracts';
import type { CheckedWayfindingMap } from '@tinnox/domain';
import { CATEGORY_COLOURS } from './categories.ts';
import { circleRing, smallestAreaAt } from './geometry.ts';
import type { SessionView } from './session.ts';

// The map style, written in code: a background, the level's floor inside its outline (on an
// indoor level) or the buildings' footprints (outdoors), the areas (a shop filled by its
// category, with a gap between shops, an anchor tenant as a dark block), the paths that are
// streets (casing and fill, one-way paths marked with a dashed centre line; walking paths indoors
// are not drawn: the corridors are the floor), the route (a blue line in a white casing, with
// arrows along it, and a ring at its start), the chosen step, the trail and accuracy circle, and
// the outline of the destination's shop. Places are DOM markers only, never circles. The map
// shows one level at a time: the sources start empty and `levelFeatures` fills them with the
// level on screen. Nothing in the style names a URL: no tiles, no sprite, no glyphs, so MapLibre
// has nothing to fetch. The arrow is an image src/ui/map-view.ts draws in code and adds by the
// name ROUTE_ARROW_IMAGE. Shop badges and names, amenity symbols, the destination pin and the
// position dot are DOM markers (src/ui/map-view.ts), which need no glyphs either.
//
// This module does not import maplibre-gl, so it is unit-tested in Node; src/ui/map-view.ts gives
// the style to MapLibre typed as its StyleSpecification.

export type Palette = 'light' | 'dark';

interface Colours {
  readonly background: string;
  readonly floor: string;
  readonly building: string;
  readonly yard: string;
  readonly parking: string;
  readonly room: string;
  readonly amenityArea: string;
  readonly corridor: string;
  readonly otherArea: string;
  readonly areaOutline: string;
  readonly gap: string;
  /** The edge of a shop that can be tapped: 3:1 or more from its fill and from the floor. */
  readonly shopEdge: string;
  readonly destination: string;
  readonly roadCasing: string;
  readonly road: string;
  readonly oneway: string;
  readonly routeCasing: string;
  readonly route: string;
  readonly step: string;
  readonly stepCasing: string;
  readonly trail: string;
  readonly accuracy: string;
}

const COLOURS: Readonly<Record<Palette, Colours>> = {
  light: {
    background: '#e3e6e2',
    floor: '#f8f6f1',
    building: '#d3cfc6',
    yard: '#dcdccf',
    parking: '#d6dbe3',
    room: '#e7e0d2',
    amenityArea: '#d9dce2',
    corridor: '#f8f6f1',
    otherArea: '#e2e2da',
    areaOutline: '#9aa0ab',
    gap: '#ffffff',
    shopEdge: '#4a5262',
    destination: '#d81b60',
    roadCasing: '#6b6b6b',
    road: '#ffffff',
    oneway: '#6b6b6b',
    routeCasing: '#ffffff',
    route: '#1f5eff',
    step: '#c2410c',
    stepCasing: '#ffffff',
    trail: '#7a2e8e',
    accuracy: '#0047b3',
  },
  dark: {
    background: '#101214',
    floor: '#232528',
    building: '#34363a',
    yard: '#25272a',
    parking: '#232a33',
    room: '#2f2c27',
    amenityArea: '#33373e',
    corridor: '#232528',
    otherArea: '#202224',
    areaOutline: '#6d6a65',
    gap: '#0b0c0e',
    shopEdge: '#b4bac6',
    destination: '#ff5c9a',
    roadCasing: '#8a8a8a',
    road: '#45484c',
    oneway: '#c8c8c8',
    routeCasing: '#ffffff',
    route: '#4d8bff',
    step: '#ffb35c',
    stepCasing: '#000000',
    trail: '#e29cf2',
    accuracy: '#5ea8ff',
  },
};

/**
 * Line widths in pixels at zoom 14 and zoom 19, interpolated between. The route is wider than a
 * path with its casing at every zoom, so it stands out by width as well as by colour; the chosen
 * step is wider still. Zoomed in on a floor a pixel is about a quarter of a metre, so the widest
 * line stays under a corridor's width and never covers the shops' doors.
 */
export const LINE_WIDTHS = Object.freeze({
  pathCasing: [5, 14] as const,
  path: [3, 11] as const,
  oneway: [1, 2] as const,
  routeCasing: [11, 20] as const,
  route: [7, 15] as const,
  stepCasing: [9, 17] as const,
  step: [5, 12] as const,
  trail: [2, 5] as const,
});

function width([at14, at19]: readonly [number, number]): unknown[] {
  return ['interpolate', ['linear'], ['zoom'], 14, at14, 19, at19];
}

/** The sources of the level on screen, filled by `levelFeatures`. */
export const LEVEL_SOURCES = ['level', 'areas', 'paths'] as const;

/** The source of what the phone draws over the map: route, step, trail and accuracy circle. */
export const LIVE_SOURCE = 'live';

/** The GeoJSON the style starts with for every source, and the empty value to clear one. */
export const EMPTY_COLLECTION = Object.freeze({
  type: 'FeatureCollection',
  features: [],
});

/**
 * One feature of LIVE_SOURCE; `role` picks the layer that draws it. Plain GeoJSON with mutable
 * arrays, so MapLibre's GeoJSONSource.setData takes it as it is.
 */
interface LiveFeature {
  type: 'Feature';
  properties: {
    role:
      | 'route'
      | 'trail'
      | 'accuracy'
      | 'step-line'
      | 'step-point'
      | 'change'
      | 'start'
      | 'destination-area';
  };
  geometry:
    | { type: 'LineString'; coordinates: WayfindingCoordinate[] }
    | { type: 'Point'; coordinates: WayfindingCoordinate }
    | { type: 'Polygon'; coordinates: WayfindingCoordinate[][] };
}

export interface LiveCollection {
  type: 'FeatureCollection';
  features: LiveFeature[];
}

const pointCopy = (point: Readonly<WayfindingCoordinate>): WayfindingCoordinate => [
  point[0],
  point[1],
];

type PublicMap = CheckedWayfindingMap['map'];

/** Areas that are never a destination's shop: what a shop stands in, or beside. */
export const NOT_A_SHOP: ReadonlySet<string> = new Set([
  'building',
  'yard',
  'parking',
  'corridor',
  'lobby',
]);

/**
 * How far a place may stand outside its shop and still be the shop's: a shop's place is often its
 * door, on the corridor.
 */
export const SHOP_DOOR_M = 3;

/** The place of `ref` when it is on the level on screen, else null. */
function placeOnLevel(map: PublicMap, ref: string | null, levelRef: string | null) {
  if (ref === null || levelRef === null) return null;
  const key = wayfindingRefKey(ref);
  const level = wayfindingRefKey(levelRef);
  return (
    map.places.features.find(
      ({ properties }) =>
        wayfindingRefKey(properties.ref) === key && wayfindingRefKey(properties.level) === level,
    ) ?? null
  );
}

/**
 * The destination's shop on the level on screen, outlined on the map: the area its place lies in,
 * or touches within SHOP_DOOR_M. Null when the destination is elsewhere, or in no area but a
 * corridor, a lobby, a yard, a car park or a building.
 */
export function destinationArea(map: PublicMap, view: SessionView) {
  const place = placeOnLevel(map, view.destinationRef, view.shownLevelRef);
  if (place === null) return null;
  return smallestAreaAt(
    map,
    place.properties.level,
    place.geometry.coordinates,
    NOT_A_SHOP,
    SHOP_DOOR_M,
  );
}

/**
 * The live layer's data for a view: the route and the chosen step on the level on screen, where
 * the route changes level, the trail, and the circle around the dot. With the map, also the
 * outline of the destination's shop and the ring at the start, when they are on that level and
 * there is a route.
 */
export function liveFeatures(view: SessionView, map?: PublicMap): LiveCollection {
  const features: LiveFeature[] = [];
  const routed = view.drawing.routeLines.length > 0;
  const shop =
    map === undefined || view.destinationRef === null ? null : destinationArea(map, view);
  if (shop !== null) {
    features.push({
      type: 'Feature',
      properties: { role: 'destination-area' },
      geometry: {
        type: 'Polygon',
        coordinates: shop.geometry.coordinates.map((ring) => ring.map(pointCopy)),
      },
    });
  }
  if (view.marker !== null && view.marker.accuracyM > 0) {
    features.push({
      type: 'Feature',
      properties: { role: 'accuracy' },
      geometry: {
        type: 'Polygon',
        coordinates: [circleRing([view.marker.lon, view.marker.lat], view.marker.accuracyM)],
      },
    });
  }
  for (const line of view.drawing.routeLines) {
    features.push({
      type: 'Feature',
      properties: { role: 'route' },
      geometry: { type: 'LineString', coordinates: line.map(pointCopy) },
    });
  }
  const step = view.drawing.step;
  if (step !== null) {
    features.push(
      step.line.length >= 2
        ? {
            type: 'Feature',
            properties: { role: 'step-line' },
            geometry: { type: 'LineString', coordinates: step.line.map(pointCopy) },
          }
        : {
            type: 'Feature',
            properties: { role: 'step-point' },
            geometry: { type: 'Point', coordinates: pointCopy(step.point) },
          },
    );
  }
  for (const point of view.drawing.changePoints) {
    features.push({
      type: 'Feature',
      properties: { role: 'change' },
      geometry: { type: 'Point', coordinates: pointCopy(point) },
    });
  }
  const start =
    map === undefined || !routed ? null : placeOnLevel(map, view.startRef, view.shownLevelRef);
  if (start !== null) {
    features.push({
      type: 'Feature',
      properties: { role: 'start' },
      geometry: { type: 'Point', coordinates: pointCopy(start.geometry.coordinates) },
    });
  }
  if (view.trail.length >= 2) {
    features.push({
      type: 'Feature',
      properties: { role: 'trail' },
      geometry: { type: 'LineString', coordinates: view.trail.map(pointCopy) },
    });
  }
  return { type: 'FeatureCollection', features };
}

export interface LevelCollection {
  type: 'FeatureCollection';
  features: unknown[];
}

/**
 * One level as GeoJSON for the three sources, with only what is drawn (a role, a kind, an area's
 * category, whether a path is one-way): names are DOM markers, never map text.
 *
 * - `level`: on an indoor level its outline, as the floor; outdoors, the buildings' footprints.
 * - `paths`: outdoors every path; indoors only those vehicles take (a car park's lanes and
 *   ramps). A walking path indoors runs along a corridor, which is drawn as floor already.
 *
 * `tappable` holds the areas a tap chooses a place in, which are drawn with an edge that is seen.
 */
export function levelFeatures(
  map: PublicMap,
  levelRef: string,
  tappable: { has(area: unknown): boolean } = new Set(),
): Record<(typeof LEVEL_SOURCES)[number], LevelCollection> {
  const key = wayfindingRefKey(levelRef);
  const here = (level: string) => wayfindingRefKey(level) === key;
  const level = map.levels.features.find(({ properties }) => here(properties.ref));
  const outdoor = level?.properties.outdoor ?? true;
  const polygon = (rings: readonly (readonly Readonly<WayfindingCoordinate>[])[]) => ({
    type: 'Polygon',
    coordinates: rings.map((ring) => ring.map(pointCopy)),
  });
  return {
    level: {
      type: 'FeatureCollection',
      features:
        level === undefined
          ? []
          : outdoor
            ? map.buildings.features.map(({ geometry }) => ({
                type: 'Feature',
                properties: { role: 'building' },
                geometry: polygon(geometry.coordinates),
              }))
            : [
                {
                  type: 'Feature',
                  properties: { role: 'floor' },
                  geometry: polygon(level.geometry.coordinates),
                },
              ],
    },
    areas: {
      type: 'FeatureCollection',
      features: map.areas.features
        .filter(({ properties }) => here(properties.level))
        .map((area) => ({
          type: 'Feature',
          properties: {
            kind: area.properties.kind,
            ...(area.properties.category === undefined
              ? {}
              : { category: area.properties.category }),
            ...(tappable.has(area) ? { tap: true } : {}),
          },
          geometry: polygon(area.geometry.coordinates),
        })),
    },
    paths: {
      type: 'FeatureCollection',
      features: map.paths.features
        .filter(
          ({ properties }) => here(properties.level) && (outdoor || properties.modes !== 'walk'),
        )
        .map(({ geometry, properties }) => ({
          type: 'Feature',
          properties: { oneway: properties.oneway },
          geometry: { type: 'LineString', coordinates: geometry.coordinates.map(pointCopy) },
        })),
    },
  };
}

const ROLE = (role: LiveFeature['properties']['role']) => ['==', ['get', 'role'], role];

/** The name of the arrow image src/ui/map-view.ts adds to the map, drawn along the route. */
export const ROUTE_ARROW_IMAGE = 'route-arrow';

/** The same for the arrows along the chosen step, whose line has another colour. */
export const STEP_ARROW_IMAGE = 'step-arrow';

/** The colours src/ui/map-view.ts gives what it draws itself: the arrows, the pin and the ring. */
export function routeColours(palette: Palette): {
  readonly route: string;
  readonly casing: string;
  readonly stepArrow: string;
  readonly destination: string;
} {
  const c = COLOURS[palette];
  return {
    route: c.route,
    casing: c.routeCasing,
    stepArrow: c.stepCasing,
    destination: c.destination,
  };
}

/**
 * The fill of an area: its category's colour (src/core/categories.ts, the same table as the
 * panel's swatches) when it has one, else the colour of its kind.
 */
function areaFill(palette: Palette): unknown[] {
  const c = COLOURS[palette];
  const byKind = [
    'match',
    ['get', 'kind'],
    'building',
    c.building,
    'yard',
    c.yard,
    'parking',
    c.parking,
    ['room', 'shop'],
    c.room,
    ['toilet', 'stairs', 'lift', 'escalator'],
    c.amenityArea,
    ['corridor', 'lobby'],
    c.corridor,
    c.otherArea,
  ];
  const byCategory = Object.entries(CATEGORY_COLOURS[palette]).flatMap(([category, colours]) => [
    category,
    colours.fill,
  ]);
  return ['match', ['coalesce', ['get', 'category'], ''], ...byCategory, byKind];
}

/** Whether an area is one that a tap chooses a place in (`levelFeatures`). */
const TAPPED = ['==', ['get', 'tap'], true];

/** Gap between shops in pixels at zoom 16 and zoom 20, interpolated between. */
export const GAP_WIDTHS = Object.freeze([0.5, 4] as const);

/** The paint of every layer for a palette, keyed by layer id (also used to switch palettes). */
export function layerPaint(palette: Palette): Record<string, Record<string, unknown>> {
  const c = COLOURS[palette];
  const isBuilding = ['==', ['get', 'kind'], 'building'];
  const isFloor = ['in', ['get', 'kind'], ['literal', ['corridor', 'lobby']]];
  // An anchor tenant is a dark block on a light floor: its colour is its edge, and it keeps the gap.
  const shopEdge =
    palette === 'dark'
      ? c.shopEdge
      : ['match', ['coalesce', ['get', 'category'], ''], 'major', c.gap, c.shopEdge];
  return {
    background: { 'background-color': c.background },
    'level-fill': {
      'fill-color': ['match', ['get', 'role'], 'floor', c.floor, c.building],
    },
    // The building's edge, as in the mockup: over the shops' gaps where they meet it.
    'level-outline': {
      'line-color': c.areaOutline,
      'line-width': ['interpolate', ['linear'], ['zoom'], 16, 1.5, 20, 3],
    },
    'area-fill': { 'fill-color': areaFill(palette) },
    // A building's outline, and a gap between everything inside it, as in the mockup.
    'area-outline': {
      'line-color': ['case', isBuilding, c.areaOutline, TAPPED, shopEdge, c.gap],
      // None between pieces of floor: a corridor meets a lobby with no line, as in the mockup.
      'line-width': [
        'interpolate',
        ['linear'],
        ['zoom'],
        16,
        ['case', isBuilding, 1.5, isFloor, 0, GAP_WIDTHS[0]],
        20,
        ['case', isBuilding, 3, isFloor, 0, GAP_WIDTHS[1]],
      ],
    },
    'destination-outline': {
      'line-color': c.destination,
      'line-width': ['interpolate', ['linear'], ['zoom'], 16, 2, 20, 4],
    },
    'path-casing': { 'line-color': c.roadCasing, 'line-width': width(LINE_WIDTHS.pathCasing) },
    'path-fill': { 'line-color': c.road, 'line-width': width(LINE_WIDTHS.path) },
    'path-oneway': {
      'line-color': c.oneway,
      'line-width': width(LINE_WIDTHS.oneway),
      'line-dasharray': [2, 2],
    },
    'accuracy-fill': { 'fill-color': c.accuracy, 'fill-opacity': 0.12 },
    'accuracy-outline': { 'line-color': c.accuracy, 'line-width': 1.5, 'line-opacity': 0.6 },
    'trail-line': {
      'line-color': c.trail,
      'line-width': width(LINE_WIDTHS.trail),
      'line-dasharray': [1, 1.5],
    },
    'route-casing': { 'line-color': c.routeCasing, 'line-width': width(LINE_WIDTHS.routeCasing) },
    'route-line': { 'line-color': c.route, 'line-width': width(LINE_WIDTHS.route) },
    'route-arrows': { 'icon-opacity': 1 },
    'route-start': {
      'circle-color': c.routeCasing,
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 14, 6, 19, 12],
      'circle-stroke-color': c.route,
      'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 14, 3, 19, 5],
    },
    'step-casing': { 'line-color': c.stepCasing, 'line-width': width(LINE_WIDTHS.stepCasing) },
    'step-line': { 'line-color': c.step, 'line-width': width(LINE_WIDTHS.step) },
    'step-arrows': { 'icon-opacity': 1 },
    'step-point': {
      'circle-color': c.step,
      'circle-radius': 12,
      'circle-stroke-color': c.stepCasing,
      'circle-stroke-width': 3,
    },
    'change-circle': {
      'circle-color': c.route,
      'circle-radius': 9,
      'circle-stroke-color': c.routeCasing,
      'circle-stroke-width': 3,
    },
  };
}

const ROUND = { 'line-cap': 'round', 'line-join': 'round' } as const;

const arrowsAlong = (image: string) => ({
  'symbol-placement': 'line',
  'symbol-spacing': ['interpolate', ['linear'], ['zoom'], 16, 60, 20, 90],
  'icon-image': image,
  'icon-size': ['interpolate', ['linear'], ['zoom'], 14, 0.4, 19, 1],
  'icon-rotation-alignment': 'map',
  'icon-allow-overlap': true,
  'icon-ignore-placement': true,
});

/** The whole style, with every source empty: `levelFeatures` fills them for the level on screen. */
export function wayfindingStyle(palette: Palette): Record<string, unknown> {
  const paint = layerPaint(palette);
  const layer = (id: string, fields: Record<string, unknown>) => ({
    id,
    ...fields,
    paint: paint[id],
  });
  const live = (
    id: string,
    type: string,
    role: LiveFeature['properties']['role'],
    layout?: unknown,
  ) =>
    layer(id, {
      type,
      source: LIVE_SOURCE,
      filter: ROLE(role),
      ...(layout === undefined ? {} : { layout }),
    });
  return {
    version: 8,
    name: 'Wayfinding',
    sources: {
      level: { type: 'geojson', data: EMPTY_COLLECTION },
      areas: { type: 'geojson', data: EMPTY_COLLECTION },
      paths: { type: 'geojson', data: EMPTY_COLLECTION },
      [LIVE_SOURCE]: { type: 'geojson', data: EMPTY_COLLECTION },
    },
    layers: [
      layer('background', { type: 'background' }),
      layer('level-fill', { type: 'fill', source: 'level' }),
      layer('area-fill', { type: 'fill', source: 'areas' }),
      layer('area-outline', {
        type: 'line',
        source: 'areas',
        // Over the gap of a neighbour that no tap chooses.
        layout: { ...ROUND, 'line-sort-key': ['case', TAPPED, 1, 0] },
      }),
      layer('level-outline', { type: 'line', source: 'level', layout: ROUND }),
      live('destination-outline', 'line', 'destination-area', ROUND),
      layer('path-casing', { type: 'line', source: 'paths', layout: ROUND }),
      layer('path-fill', { type: 'line', source: 'paths', layout: ROUND }),
      layer('path-oneway', {
        type: 'line',
        source: 'paths',
        filter: ['!=', ['get', 'oneway'], 'no'],
      }),
      live('accuracy-fill', 'fill', 'accuracy'),
      live('accuracy-outline', 'line', 'accuracy'),
      live('route-casing', 'line', 'route', ROUND),
      live('route-line', 'line', 'route', ROUND),
      live('route-arrows', 'symbol', 'route', arrowsAlong(ROUTE_ARROW_IMAGE)),
      live('step-casing', 'line', 'step-line', ROUND),
      live('step-line', 'line', 'step-line', ROUND),
      live('step-arrows', 'symbol', 'step-line', arrowsAlong(STEP_ARROW_IMAGE)),
      live('trail-line', 'line', 'trail', ROUND),
      live('route-start', 'circle', 'start'),
      live('change-circle', 'circle', 'change'),
      live('step-point', 'circle', 'step-point'),
    ],
  };
}
