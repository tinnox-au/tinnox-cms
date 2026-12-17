import { describe, expect, it } from 'vitest';
import {
  EMPTY_COLLECTION,
  layerPaint,
  LINE_WIDTHS,
  LIVE_SOURCE,
  liveFeatures,
  wayfindingStyle,
} from './map-style.ts';
import { INITIAL_SESSION, reduceSession, viewSession, type SessionEvent } from './session.ts';
import { at, devMap, fixAt } from './site.test-support.ts';

const MAP = devMap();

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
      const style = wayfindingStyle(MAP, palette);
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

  it('has the three map files and the live layer as GeoJSON sources, given inline', () => {
    const style = wayfindingStyle(MAP, 'light');
    expect(style.sources).toEqual({
      areas: { type: 'geojson', data: MAP.areas },
      roads: { type: 'geojson', data: MAP.roads },
      places: { type: 'geojson', data: MAP.places },
      [LIVE_SOURCE]: { type: 'geojson', data: EMPTY_COLLECTION },
    });
  });

  it('draws background, areas, road casing and fill, the route above them, and places on top', () => {
    const layers = wayfindingStyle(MAP, 'light').layers as { id: string; type: string }[];
    const ids = layers.map((layer) => layer.id);
    expect(ids[0]).toBe('background');
    expect(ids.at(-1)).toBe('place-circle');
    expect(ids.indexOf('road-casing')).toBeLessThan(ids.indexOf('road-fill'));
    expect(ids.indexOf('road-fill')).toBeLessThan(ids.indexOf('route-casing'));
    expect(ids.indexOf('route-casing')).toBeLessThan(ids.indexOf('route-line'));
    expect(layers.find((layer) => layer.id === 'area-fill')?.type).toBe('fill');
    expect(layers.find((layer) => layer.id === 'place-circle')?.type).toBe('circle');
  });

  it('draws the route clearly wider than a road with its casing, at every zoom', () => {
    for (const zoom of [0, 1] as const) {
      expect(LINE_WIDTHS.route[zoom]).toBeGreaterThan(LINE_WIDTHS.roadCasing[zoom]);
      expect(LINE_WIDTHS.routeCasing[zoom]).toBeGreaterThan(LINE_WIDTHS.route[zoom]);
      expect(LINE_WIDTHS.roadCasing[zoom]).toBeGreaterThan(LINE_WIDTHS.road[zoom]);
    }
  });

  it('gives every layer a paint for both palettes, and different colours for each', () => {
    const style = wayfindingStyle(MAP, 'light');
    const ids = (style.layers as { id: string }[]).map((layer) => layer.id).sort();
    expect(Object.keys(layerPaint('light')).sort()).toEqual(ids);
    expect(Object.keys(layerPaint('dark')).sort()).toEqual(ids);
    expect(layerPaint('dark').background).not.toEqual(layerPaint('light').background);
  });
});

describe('the live layer', () => {
  const events: SessionEvent[] = [
    { type: 'map_loaded', map: MAP },
    { type: 'destination_chosen', name: 'Dock 1' },
    { type: 'tracking_requested' },
    { type: 'fix_received', fix: fixAt(-60, 0, 0, 12) },
    { type: 'fix_received', fix: fixAt(-40, 0, 1000, 12) },
  ];
  const state = events.reduce(reduceSession, INITIAL_SESSION);

  it('holds the accuracy circle, the route and the trail', () => {
    const live = liveFeatures(viewSession(state, 1000));
    expect(live.features.map((feature) => feature.properties.role)).toEqual([
      'accuracy',
      'route',
      'trail',
    ]);
    const trail = live.features[2];
    expect(trail?.geometry).toEqual({ type: 'LineString', coordinates: [at(-60, 0), at(-40, 0)] });
  });

  it('is empty with no destination and no position', () => {
    expect(liveFeatures(viewSession(INITIAL_SESSION, 0))).toEqual({
      type: 'FeatureCollection',
      features: [],
    });
  });
});
