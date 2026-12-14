import type { WayfindingCoordinate, WayfindingMap } from '@tinnox/contracts';
import { circleRing } from './geometry.ts';
import type { SessionView } from './session.ts';

// The map style, written in code: a background, the areas, the roads (casing and fill, one-way
// roads marked with a dashed centre line), the route, the trail and accuracy circle, and the
// places as circles. Nothing in it names a URL: no tiles, no sprite, no glyphs, so MapLibre has
// nothing to fetch. Place names and the position dot are DOM markers (src/ui/map-view.ts), which
// need no glyphs either.
//
// This module does not import maplibre-gl, so it is unit-tested in Node; src/ui/map-view.ts gives
// the style to MapLibre typed as its StyleSpecification.

export type Palette = 'light' | 'dark';

interface Colours {
  readonly background: string;
  readonly building: string;
  readonly yard: string;
  readonly parking: string;
  readonly otherArea: string;
  readonly areaOutline: string;
  readonly roadCasing: string;
  readonly road: string;
  readonly oneway: string;
  readonly routeCasing: string;
  readonly route: string;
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
    otherArea: '#e2e2da',
    areaOutline: '#8d877d',
    roadCasing: '#6b6b6b',
    road: '#ffffff',
    oneway: '#6b6b6b',
    routeCasing: '#ffffff',
    route: '#0047b3',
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
    otherArea: '#202224',
    areaOutline: '#6d6a65',
    roadCasing: '#8a8a8a',
    road: '#45484c',
    oneway: '#c8c8c8',
    routeCasing: '#000000',
    route: '#5ea8ff',
    trail: '#e29cf2',
    accuracy: '#5ea8ff',
    place: '#ff8a80',
    placeStroke: '#000000',
  },
};

/**
 * Line widths in pixels at zoom 14 and zoom 19, interpolated between. The route is wider than a
 * road with its casing at every zoom, so it stands out by width as well as by colour.
 */
export const LINE_WIDTHS = Object.freeze({
  roadCasing: [5, 22] as const,
  road: [3, 18] as const,
  oneway: [1, 2] as const,
  routeCasing: [11, 34] as const,
  route: [7, 28] as const,
  trail: [2, 5] as const,
});

function width([at14, at19]: readonly [number, number]): unknown[] {
  return ['interpolate', ['linear'], ['zoom'], 14, at14, 19, at19];
}

/** The source of what the phone draws over the map: route, trail and accuracy circle. */
export const LIVE_SOURCE = 'live';

/** The GeoJSON the style starts with for LIVE_SOURCE, and the empty value to clear it. */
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
  properties: { role: 'route' | 'trail' | 'accuracy' };
  geometry:
    | { type: 'LineString'; coordinates: WayfindingCoordinate[] }
    | { type: 'Polygon'; coordinates: WayfindingCoordinate[][] };
}

export interface LiveCollection {
  type: 'FeatureCollection';
  features: LiveFeature[];
}

/** The live layer's data for a view: the route, the trail, and the circle around the dot. */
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
  if (view.route !== null) {
    features.push({
      type: 'Feature',
      properties: { role: 'route' },
      geometry: { type: 'LineString', coordinates: [...view.route.coordinates] },
    });
  }
  if (view.trail.length >= 2) {
    features.push({
      type: 'Feature',
      properties: { role: 'trail' },
      geometry: { type: 'LineString', coordinates: [...view.trail] },
    });
  }
  return { type: 'FeatureCollection', features };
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
        c.otherArea,
      ],
    },
    'area-outline': { 'line-color': c.areaOutline, 'line-width': 1 },
    'road-casing': { 'line-color': c.roadCasing, 'line-width': width(LINE_WIDTHS.roadCasing) },
    'road-fill': { 'line-color': c.road, 'line-width': width(LINE_WIDTHS.road) },
    'road-oneway': {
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
    'place-circle': {
      'circle-color': c.place,
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 14, 5, 19, 10],
      'circle-stroke-color': c.placeStroke,
      'circle-stroke-width': 2,
    },
  };
}

const ROUND = { 'line-cap': 'round', 'line-join': 'round' } as const;

/** The whole style for a checked map. Every source is GeoJSON given inline. */
export function wayfindingStyle(map: WayfindingMap, palette: Palette): Record<string, unknown> {
  const paint = layerPaint(palette);
  const layer = (id: string, fields: Record<string, unknown>) => ({
    id,
    ...fields,
    paint: paint[id],
  });
  return {
    version: 8,
    name: 'Wayfinding test',
    sources: {
      areas: { type: 'geojson', data: map.areas },
      roads: { type: 'geojson', data: map.roads },
      places: { type: 'geojson', data: map.places },
      [LIVE_SOURCE]: { type: 'geojson', data: EMPTY_COLLECTION },
    },
    layers: [
      layer('background', { type: 'background' }),
      layer('area-fill', { type: 'fill', source: 'areas' }),
      layer('area-outline', { type: 'line', source: 'areas' }),
      layer('road-casing', { type: 'line', source: 'roads', layout: ROUND }),
      layer('road-fill', { type: 'line', source: 'roads', layout: ROUND }),
      layer('road-oneway', {
        type: 'line',
        source: 'roads',
        filter: ['==', ['get', 'oneway'], true],
      }),
      layer('accuracy-fill', { type: 'fill', source: LIVE_SOURCE, filter: ROLE('accuracy') }),
      layer('accuracy-outline', { type: 'line', source: LIVE_SOURCE, filter: ROLE('accuracy') }),
      layer('route-casing', {
        type: 'line',
        source: LIVE_SOURCE,
        filter: ROLE('route'),
        layout: ROUND,
      }),
      layer('route-line', {
        type: 'line',
        source: LIVE_SOURCE,
        filter: ROLE('route'),
        layout: ROUND,
      }),
      layer('trail-line', {
        type: 'line',
        source: LIVE_SOURCE,
        filter: ROLE('trail'),
        layout: ROUND,
      }),
      layer('place-circle', { type: 'circle', source: 'places' }),
    ],
  };
}
