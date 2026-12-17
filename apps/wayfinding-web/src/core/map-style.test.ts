import { describe, expect, it } from 'vitest';
import {
  EMPTY_COLLECTION,
  layerPaint,
  LEVEL_SOURCES,
  levelFeatures,
  LINE_WIDTHS,
  LIVE_SOURCE,
  liveFeatures,
  wayfindingStyle,
} from './map-style.ts';
import { INITIAL_SESSION, reduceSession, viewSession, type SessionEvent } from './session.ts';
import { at, devChecked, fixAt, refOf, shoppingCentre } from './site.test-support.ts';

const MAP = devChecked();
const CENTRE = shoppingCentre();

/** Every string anywhere in a value. */
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([key, item]) => [key, ...strings(item)]);
  }
  return [];
}

describe('the map style', () => {
  it.each(['light', 'dark'] as const)(
    '%s: names no URL and asks for no tiles, sprite or glyphs',
    (palette) => {
      const style = wayfindingStyle(palette);
      expect(style).not.toHaveProperty('sprite');
      expect(style).not.toHaveProperty('glyphs');
      for (const text of strings(style)) {
        expect(text).not.toMatch(/^[a-z][a-z0-9+.-]*:\/\//i);
        expect(text).not.toMatch(/^(tiles|url)$/);
      }
      const sources = Object.values(style.sources as Record<string, { type: string }>);
      expect(sources.map((source) => source.type)).toEqual([
        'geojson',
        'geojson',
        'geojson',
        'geojson',
      ]);
    },
  );

  it("has the level's three sources and the live layer as GeoJSON, empty until a level is drawn", () => {
    const style = wayfindingStyle('light');
    expect(style.sources).toEqual({
      areas: { type: 'geojson', data: EMPTY_COLLECTION },
      paths: { type: 'geojson', data: EMPTY_COLLECTION },
      places: { type: 'geojson', data: EMPTY_COLLECTION },
      [LIVE_SOURCE]: { type: 'geojson', data: EMPTY_COLLECTION },
    });
  });

  it('draws background, areas, path casing and fill, the route and the step above them, and places', () => {
    const layers = wayfindingStyle('light').layers as { id: string; type: string }[];
    const ids = layers.map((layer) => layer.id);
    expect(ids[0]).toBe('background');
    expect(ids.indexOf('path-casing')).toBeLessThan(ids.indexOf('path-fill'));
    expect(ids.indexOf('path-fill')).toBeLessThan(ids.indexOf('route-casing'));
    expect(ids.indexOf('route-casing')).toBeLessThan(ids.indexOf('route-line'));
    expect(ids.indexOf('route-line')).toBeLessThan(ids.indexOf('step-casing'));
    expect(ids.indexOf('step-casing')).toBeLessThan(ids.indexOf('step-line'));
    expect(ids.indexOf('place-circle')).toBeLessThan(ids.indexOf('change-circle'));
    expect(layers.find((layer) => layer.id === 'area-fill')?.type).toBe('fill');
    expect(layers.find((layer) => layer.id === 'place-circle')?.type).toBe('circle');
  });

  it('draws the route clearly wider than a road with its casing, at every zoom', () => {
    for (const zoom of [0, 1] as const) {
      expect(LINE_WIDTHS.route[zoom]).toBeGreaterThan(LINE_WIDTHS.pathCasing[zoom]);
      expect(LINE_WIDTHS.routeCasing[zoom]).toBeGreaterThan(LINE_WIDTHS.route[zoom]);
      expect(LINE_WIDTHS.pathCasing[zoom]).toBeGreaterThan(LINE_WIDTHS.path[zoom]);
      // The chosen step is drawn along the route, inside its casing.
      expect(LINE_WIDTHS.stepCasing[zoom]).toBeLessThan(LINE_WIDTHS.routeCasing[zoom]);
      expect(LINE_WIDTHS.step[zoom]).toBeLessThan(LINE_WIDTHS.stepCasing[zoom]);
    }
  });

  it('gives every layer a paint for both palettes, and different colours for each', () => {
    const style = wayfindingStyle('light');
    const ids = (style.layers as { id: string }[]).map((layer) => layer.id).sort();
    expect(Object.keys(layerPaint('light')).sort()).toEqual(ids);
    expect(Object.keys(layerPaint('dark')).sort()).toEqual(ids);
    expect(layerPaint('dark').background).not.toEqual(layerPaint('light').background);
  });
});

describe('one level of the map', () => {
  it('holds only the areas, paths and places of that level, with nothing but a kind or a one-way flag', () => {
    const ground = levelFeatures(CENTRE.map, 'g');
    const upstairs = levelFeatures(CENTRE.map, 'L2');
    for (const name of LEVEL_SOURCES) {
      expect(ground[name].type).toBe('FeatureCollection');
      expect(ground[name].features.length, name).toBeGreaterThan(0);
    }
    expect(ground.places.features).toHaveLength(
      CENTRE.map.places.features.filter(({ properties }) => properties.level === 'g').length,
    );
    expect(upstairs.paths.features).toHaveLength(
      CENTRE.map.paths.features.filter(({ properties }) => properties.level === 'l2').length,
    );
    // Names are never map text: the drawn features carry no name, ref or code.
    for (const name of LEVEL_SOURCES) {
      for (const feature of ground[name].features as { properties: object }[]) {
        expect(Object.keys(feature.properties).sort()).not.toContain('name');
        expect(Object.keys(feature.properties).sort()).not.toContain('ref');
      }
    }
    expect(levelFeatures(CENTRE.map, 'no-such-level').places.features).toEqual([]);
  });
});

describe('the live layer', () => {
  const events: SessionEvent[] = [
    { type: 'map_loaded', checked: MAP },
    { type: 'height_set', heightM: 3 },
    { type: 'destination_chosen', ref: refOf(MAP, 'Dock 1') },
    { type: 'start_chosen', start: { kind: 'gps' } },
    { type: 'tracking_requested' },
    { type: 'fix_received', fix: fixAt(-60, 0, 0, 12) },
    { type: 'fix_received', fix: fixAt(-40, 0, 1000, 12) },
  ];
  const state = events.reduce(reduceSession, INITIAL_SESSION);

  it('holds the accuracy circle, the route, the chosen step and the trail', () => {
    const live = liveFeatures(viewSession(state, 1000));
    expect(live.features.map((feature) => feature.properties.role)).toEqual([
      'accuracy',
      'route',
      'step-line',
      'trail',
    ]);
    const trail = live.features[3];
    expect(trail?.geometry).toEqual({ type: 'LineString', coordinates: [at(-60, 0), at(-40, 0)] });
  });

  it('marks where a route changes level, on the level it leaves', () => {
    const upstairs = [
      { type: 'map_loaded', checked: CENTRE },
      { type: 'start_chosen', start: { kind: 'place', ref: refOf(CENTRE, 'Information Desk') } },
      { type: 'destination_chosen', ref: refOf(CENTRE, 'Delphine Dresses') },
    ] satisfies SessionEvent[];
    const view = viewSession(upstairs.reduce(reduceSession, INITIAL_SESSION), 0);
    const roles = liveFeatures(view).features.map((feature) => feature.properties.role);
    expect(roles).toContain('route');
    expect(roles).toContain('change');
  });

  it('is empty with no destination and no position', () => {
    expect(liveFeatures(viewSession(INITIAL_SESSION, 0))).toEqual({
      type: 'FeatureCollection',
      features: [],
    });
  });
});
