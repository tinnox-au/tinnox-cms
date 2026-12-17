import { wayfindingRefKey, type WayfindingCoordinate } from '@tinnox/contracts';
import type { CheckedWayfindingMap } from '@tinnox/domain';
import { circleRing } from './geometry.ts';
import type { SessionView } from './session.ts';

// The map style, written in code: a background, the areas, the paths (casing and fill, one-way
// paths marked with a dashed centre line), the route, the chosen step, the trail and accuracy
// circle, and the places as circles. The map shows one level at a time: the sources start empty
// and `levelFeatures` fills them with the level on screen. Nothing in the style names a URL: no
// tiles, no sprite, no glyphs, so MapLibre has nothing to fetch. Place names and the position
// dot are DOM markers (src/ui/map-view.ts), which need no glyphs either.
//
// This module does not import maplibre-gl, so it is unit-tested in Node; src/ui/map-view.ts gives
// the style to MapLibre typed as its StyleSpecification.

export type Palette = 'light' | 'dark';

interface Colours {
  readonly background: string;
  readonly building: string;
  readonly yard: string;
  readonly parking: string;
  readonly room: string;
  readonly corridor: string;
  readonly otherArea: string;
  readonly areaOutline: string;
  readonly roadCasing: string;
  readonly road: string;
  readonly oneway: string;
  readonly routeCasing: string;
  readonly route: string;
  readonly step: string;
  readonly stepCasing: string;
  readonly trail: string;
  readonly accuracy: string;
  readonly place: string;
  readonly placeStroke: string;
}

const COLOURS: Readonly<Record<Palette, Colours>> = {
  light: {
    background: '#eef0e8',
    building: '#c9c4bc',
    yard: '#dcdccf',
    parking: '#d6dbe3',
    room: '#e7e0d2',
    corridor: '#f6f4ee',
    otherArea: '#e2e2da',
    areaOutline: '#8d877d',
    roadCasing: '#6b6b6b',
    road: '#ffffff',
    oneway: '#6b6b6b',
    routeCasing: '#ffffff',
    route: '#0047b3',
    step: '#c2410c',
    stepCasing: '#ffffff',
    trail: '#7a2e8e',
    accuracy: '#0047b3',
    place: '#b3261e',
    placeStroke: '#ffffff',
  },
  dark: {
    background: '#151719',
    building: '#3a3835',
    yard: '#25272a',
    parking: '#232a33',
    room: '#2f2c27',
    corridor: '#1d1f21',
    otherArea: '#202224',
    areaOutline: '#6d6a65',
    roadCasing: '#8a8a8a',
    road: '#45484c',
    oneway: '#c8c8c8',
    routeCasing: '#000000',
    route: '#5ea8ff',
    step: '#ffb35c',
    stepCasing: '#000000',
    trail: '#e29cf2',
    accuracy: '#5ea8ff',
    place: '#ff8a80',
    placeStroke: '#000000',
  },
};

/**
 * Line widths in pixels at zoom 14 and zoom 19, interpolated between. The route is wider than a
 * path with its casing at every zoom, so it stands out by width as well as by colour; the chosen
 * step is wider still.
 */
export const LINE_WIDTHS = Object.freeze({
  pathCasing: [5, 22] as const,
  path: [3, 18] as const,
  oneway: [1, 2] as const,
  routeCasing: [11, 34] as const,
  route: [7, 28] as const,
  stepCasing: [9, 30] as const,
  step: [5, 22] as const,
  trail: [2, 5] as const,
});

function width([at14, at19]: readonly [number, number]): unknown[] {
  return ['interpolate', ['linear'], ['zoom'], 14, at14, 19, at19];
}

/** The sources of the level on screen, filled by `levelFeatures`. */
export const LEVEL_SOURCES = ['areas', 'paths', 'places'] as const;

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
  properties: { role: 'route' | 'trail' | 'accuracy' | 'step-line' | 'step-point' | 'change' };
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

/**
 * The live layer's data for a view: the route and the chosen step on the level on screen, where
 * the route changes level, the trail, and the circle around the dot.
 */
export function liveFeatures(view: SessionView): LiveCollection {
  const features: LiveFeature[] = [];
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
  if (view.trail.length >= 2) {
    features.push({
      type: 'Feature',
      properties: { role: 'trail' },
      geometry: { type: 'LineString', coordinates: view.trail.map(pointCopy) },
    });
  }
  return { type: 'FeatureCollection', features };
}

type PublicMap = CheckedWayfindingMap['map'];

export interface LevelCollection {
  type: 'FeatureCollection';
  features: unknown[];
}

/**
 * One level's areas, paths and places as GeoJSON for the three sources, with only what is drawn
 * (a kind, whether a path is one-way): names are DOM markers, never map text.
 */
export function levelFeatures(
  map: PublicMap,
  levelRef: string,
): Record<(typeof LEVEL_SOURCES)[number], LevelCollection> {
  const key = wayfindingRefKey(levelRef);
  const here = (level: string) => wayfindingRefKey(level) === key;
  return {
    areas: {
      type: 'FeatureCollection',
      features: map.areas.features
        .filter(({ properties }) => here(properties.level))
        .map(({ geometry, properties }) => ({
          type: 'Feature',
          properties: { kind: properties.kind },
          geometry: {
            type: 'Polygon',
            coordinates: geometry.coordinates.map((ring) => ring.map(pointCopy)),
          },
        })),
    },
    paths: {
      type: 'FeatureCollection',
      features: map.paths.features
        .filter(({ properties }) => here(properties.level))
        .map(({ geometry, properties }) => ({
          type: 'Feature',
          properties: { oneway: properties.oneway },
          geometry: { type: 'LineString', coordinates: geometry.coordinates.map(pointCopy) },
        })),
    },
    places: {
      type: 'FeatureCollection',
      features: map.places.features
        .filter(({ properties }) => here(properties.level))
        .map(({ geometry, properties }) => ({
          type: 'Feature',
          properties: { kind: properties.kind },
          geometry: { type: 'Point', coordinates: pointCopy(geometry.coordinates) },
        })),
    },
  };
}

const ROLE = (role: LiveFeature['properties']['role']) => ['==', ['get', 'role'], role];

/** The paint of every layer for a palette, keyed by layer id (also used to switch palettes). */
export function layerPaint(palette: Palette): Record<string, Record<string, unknown>> {
  const c = COLOURS[palette];
  return {
    background: { 'background-color': c.background },
    'area-fill': {
      'fill-color': [
        'match',
        ['get', 'kind'],
        'building',
        c.building,
        'yard',
        c.yard,
        'parking',
        c.parking,
        ['room', 'shop', 'toilet', 'stairs', 'lift', 'escalator'],
        c.room,
        ['corridor', 'lobby'],
        c.corridor,
        c.otherArea,
      ],
    },
    'area-outline': { 'line-color': c.areaOutline, 'line-width': 1 },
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
    'step-casing': { 'line-color': c.stepCasing, 'line-width': width(LINE_WIDTHS.stepCasing) },
    'step-line': { 'line-color': c.step, 'line-width': width(LINE_WIDTHS.step) },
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
    'place-circle': {
      'circle-color': c.place,
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 14, 5, 19, 10],
      'circle-stroke-color': c.placeStroke,
      'circle-stroke-width': 2,
    },
  };
}

const ROUND = { 'line-cap': 'round', 'line-join': 'round' } as const;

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
      areas: { type: 'geojson', data: EMPTY_COLLECTION },
      paths: { type: 'geojson', data: EMPTY_COLLECTION },
      places: { type: 'geojson', data: EMPTY_COLLECTION },
      [LIVE_SOURCE]: { type: 'geojson', data: EMPTY_COLLECTION },
    },
    layers: [
      layer('background', { type: 'background' }),
      layer('area-fill', { type: 'fill', source: 'areas' }),
      layer('area-outline', { type: 'line', source: 'areas' }),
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
      live('step-casing', 'line', 'step-line', ROUND),
      live('step-line', 'line', 'step-line', ROUND),
      live('trail-line', 'line', 'trail', ROUND),
      layer('place-circle', { type: 'circle', source: 'places' }),
      live('change-circle', 'circle', 'change'),
      live('step-point', 'circle', 'step-point'),
    ],
  };
}
