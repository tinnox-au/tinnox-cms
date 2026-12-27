import { describe, expect, it } from 'vitest';
import { CATEGORY_COLOURS } from './categories.ts';
import { contrast } from './contrast.test-support.ts';
import {
  destinationArea,
  EMPTY_COLLECTION,
  layerPaint,
  LEVEL_SOURCES,
  levelFeatures,
  LINE_WIDTHS,
  LIVE_SOURCE,
  liveFeatures,
  ROUTE_ARROW_IMAGE,
  routeColours,
  STEP_ARROW_IMAGE,
  wayfindingStyle,
} from './map-style.ts';
import { INITIAL_SESSION, reduceSession, viewSession, type SessionEvent } from './session.ts';
import {
  at,
  devChecked,
  fixAt,
  refOf,
  shoppingCentre,
  shoppingCentreDocument,
} from './site.test-support.ts';
import { checkSite } from './site.ts';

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
      level: { type: 'geojson', data: EMPTY_COLLECTION },
      areas: { type: 'geojson', data: EMPTY_COLLECTION },
      paths: { type: 'geojson', data: EMPTY_COLLECTION },
      [LIVE_SOURCE]: { type: 'geojson', data: EMPTY_COLLECTION },
    });
  });

  it('draws background, floor, areas, path casing and fill, the route and the step above them, and no place circles', () => {
    const layers = wayfindingStyle('light').layers as { id: string; type: string }[];
    const ids = layers.map((layer) => layer.id);
    expect(ids[0]).toBe('background');
    expect(ids.indexOf('path-casing')).toBeLessThan(ids.indexOf('path-fill'));
    expect(ids.indexOf('path-fill')).toBeLessThan(ids.indexOf('route-casing'));
    expect(ids.indexOf('route-casing')).toBeLessThan(ids.indexOf('route-line'));
    expect(ids.indexOf('route-line')).toBeLessThan(ids.indexOf('step-casing'));
    expect(ids.indexOf('step-casing')).toBeLessThan(ids.indexOf('step-line'));
    expect(ids.indexOf('background')).toBeLessThan(ids.indexOf('level-fill'));
    expect(ids.indexOf('level-fill')).toBeLessThan(ids.indexOf('area-fill'));
    expect(ids.indexOf('area-outline')).toBeLessThan(ids.indexOf('level-outline'));
    // Every place is a DOM marker (a badge or a symbol): no layer draws places.
    expect(layers.filter((layer) => layer.type === 'circle').map((layer) => layer.id)).toEqual([
      'route-start',
      'change-circle',
      'step-point',
    ]);
    expect(layers.find((layer) => layer.id === 'area-fill')?.type).toBe('fill');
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
  it('holds only the areas of that level, with nothing but a kind or a category', () => {
    const ground = levelFeatures(CENTRE.map, 'g');
    for (const name of LEVEL_SOURCES) expect(ground[name].type).toBe('FeatureCollection');
    expect(ground.areas.features).toHaveLength(
      CENTRE.map.areas.features.filter(({ properties }) => properties.level === 'g').length,
    );
    // Names are never map text: the drawn features carry no name, ref or code.
    for (const name of LEVEL_SOURCES) {
      for (const feature of ground[name].features as { properties: object }[]) {
        expect(Object.keys(feature.properties).sort()).not.toContain('name');
        expect(Object.keys(feature.properties).sort()).not.toContain('ref');
      }
    }
    expect(levelFeatures(CENTRE.map, 'no-such-level').areas.features).toEqual([]);
    expect(levelFeatures(CENTRE.map, 'no-such-level').level.features).toEqual([]);
  });

  it('draws an indoor level as its floor, and outdoors the buildings', () => {
    const ground = levelFeatures(CENTRE.map, 'L2');
    const outline = CENTRE.map.levels.features.find(({ properties }) => properties.ref === 'l2');
    expect(ground.level.features).toEqual([
      {
        type: 'Feature',
        properties: { role: 'floor' },
        geometry: { type: 'Polygon', coordinates: outline?.geometry.coordinates },
      },
    ]);
    const outside = levelFeatures(CENTRE.map, 'outside');
    expect(outside.level.features).toHaveLength(CENTRE.map.buildings.features.length);
    for (const feature of outside.level.features as { properties: object }[]) {
      expect(feature.properties).toEqual({ role: 'building' });
    }
  });

  it('draws no walking path indoors: the corridors are the floor', () => {
    const count = (level: string, keep: (modes: string) => boolean) =>
      CENTRE.map.paths.features.filter(
        ({ properties }) => properties.level === level && keep(properties.modes),
      ).length;
    // Ground has walking paths only; the car park's lanes are taken by vehicles too.
    expect(count('g', () => true)).toBeGreaterThan(0);
    expect(levelFeatures(CENTRE.map, 'g').paths.features).toEqual([]);
    expect(levelFeatures(CENTRE.map, 'b1').paths.features).toHaveLength(
      count('b1', (modes) => modes !== 'walk'),
    );
    expect(count('b1', () => true)).toBeGreaterThan(0);
    // Outdoors every path is a street or a footpath, and drawn.
    expect(levelFeatures(CENTRE.map, 'outside').paths.features).toHaveLength(
      count('outside', () => true),
    );
    expect(count('outside', (modes) => modes === 'walk')).toBeGreaterThan(0);
  });

  it('draws every path of a vehicle site', () => {
    const site = levelFeatures(MAP.map, MAP.map.levels.features[0]?.properties.ref ?? '');
    expect(site.paths.features).toHaveLength(MAP.map.paths.features.length);
    expect(site.paths.features.length).toBeGreaterThan(0);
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

/**
 * The shopping centre with categories on a few of its ground-floor shops, as a publisher writes
 * them (the committed demo has none yet).
 */
function categorised() {
  const document = shoppingCentreDocument() as {
    areas: { features: { properties: Record<string, unknown> }[] };
    places: { features: { properties: Record<string, unknown> }[] };
  };
  const set: Record<string, string> = {
    'shop-g-s01': 'fashion',
    'shop-g-s06': 'food',
    'shop-g-n02': 'major',
  };
  for (const collection of [document.areas, document.places]) {
    for (const { properties } of collection.features) {
      const category = set[String(properties.ref)];
      if (category !== undefined) properties.category = category;
    }
  }
  const checked = checkSite({ kind: 'v2', document });
  if (!checked.ok) throw new Error('the categorised shopping centre no longer passes the checker');
  return checked.checked;
}

/**
 * What a MapLibre expression gives for a feature's properties: only the operators this style's
 * fills and outlines use, enough to read the colour an area is drawn in.
 */
function evaluate(expression: unknown, properties: Record<string, unknown>): unknown {
  if (!Array.isArray(expression)) return expression;
  const [op, ...args] = expression as [string, ...unknown[]];
  const value = (item: unknown) => evaluate(item, properties);
  switch (op) {
    case 'get':
      return properties[String(args[0])] ?? null;
    case 'coalesce':
      return args.map(value).find((item) => item !== null) ?? null;
    case '==':
      return value(args[0]) === value(args[1]);
    case 'case': {
      for (let i = 0; i + 1 < args.length; i += 2)
        if (value(args[i]) === true) return value(args[i + 1]);
      return value(args[args.length - 1]);
    }
    case 'literal':
      return args[0];
    case 'in': {
      const list = value(args[1]);
      return Array.isArray(list) && list.includes(value(args[0]));
    }
    // Read at the last stop: the widest a line is drawn.
    case 'interpolate':
      return value(args[args.length - 1]);
    case 'match': {
      const input = value(args[0]);
      for (let i = 1; i + 1 < args.length - 1; i += 2) {
        const label = args[i];
        if (Array.isArray(label) ? label.includes(input) : label === input)
          return value(args[i + 1]);
      }
      return value(args[args.length - 1]);
    }
    default:
      throw new Error(`the test cannot evaluate ${op}`);
  }
}

describe('the look: shops by category', () => {
  const CATEGORISED = categorised();

  it.each(['light', 'dark'] as const)(
    "%s: fills an area with its category's colour, and one with none by its kind",
    (palette) => {
      const fill = layerPaint(palette)['area-fill']?.['fill-color'];
      for (const [category, colours] of Object.entries(CATEGORY_COLOURS[palette])) {
        expect(evaluate(fill, { kind: 'shop', category }), category).toBe(colours.fill);
      }
      const plain = evaluate(fill, { kind: 'shop' });
      expect(Object.values(CATEGORY_COLOURS[palette]).map((c) => c.fill)).not.toContain(plain);
      expect(evaluate(fill, { kind: 'corridor' })).not.toBe(plain);
      expect(evaluate(fill, { kind: 'toilet' })).not.toBe(plain);
      // An anchor tenant is the dark block.
      expect(evaluate(fill, { kind: 'shop', category: 'major' })).toBe(
        CATEGORY_COLOURS[palette].major.fill,
      );
    },
  );

  it.each(['light', 'dark'] as const)(
    '%s: draws a gap between shops in a colour of its own, and the building its outline',
    (palette) => {
      const outline = layerPaint(palette)['area-outline']?.['line-color'];
      const gap = evaluate(outline, { kind: 'shop' });
      expect(evaluate(outline, { kind: 'corridor' })).toBe(gap);
      expect(evaluate(outline, { kind: 'building' })).not.toBe(gap);
      expect(gap).not.toBe(
        evaluate(layerPaint(palette)['area-fill']?.['fill-color'], { kind: 'shop' }),
      );
    },
  );

  it.each(['light', 'dark'] as const)(
    '%s: draws the edge of a shop that can be tapped at 3:1 or more from the shop and the floor',
    (palette) => {
      const paint = layerPaint(palette);
      const [outline, fill] = [
        paint['area-outline']?.['line-color'],
        paint['area-fill']?.['fill-color'],
      ];
      const floor = evaluate(fill, { kind: 'corridor' }) as string;
      const kinds = [...Object.keys(CATEGORY_COLOURS[palette]), undefined];
      for (const category of kinds) {
        const shop = { kind: 'shop', tap: true, ...(category === undefined ? {} : { category }) };
        const [edge, inside] = [evaluate(outline, shop), evaluate(fill, shop)] as [string, string];
        expect(contrast(edge, inside), category).toBeGreaterThanOrEqual(3);
        // An anchor tenant is a dark block on a light floor: its own colour is its edge.
        const seen = Math.max(contrast(edge, floor), contrast(inside, floor));
        expect(seen, category).toBeGreaterThanOrEqual(3);
      }
      const gap = evaluate(outline, { kind: 'shop' });
      expect(evaluate(outline, { kind: 'shop', tap: true })).not.toBe(gap);
    },
  );

  it('marks the areas that can be tapped, and no other', () => {
    const [shop, other] = CATEGORISED.map.areas.features.filter(
      ({ properties }) => properties.level === 'g' && properties.kind === 'shop',
    );
    const areas = levelFeatures(CATEGORISED.map, 'g', new Set([shop])).areas.features as {
      properties: Record<string, unknown>;
      geometry: { coordinates: unknown };
    }[];
    expect(other).toBeDefined();
    const tapped = areas.filter(({ properties }) => 'tap' in properties);
    expect(tapped.map(({ geometry }) => geometry.coordinates)).toEqual([
      shop?.geometry.coordinates,
    ]);
  });

  it('draws no line between pieces of floor, and a gap round every shop', () => {
    const lineWidth = layerPaint('light')['area-outline']?.['line-width'];
    expect(evaluate(lineWidth, { kind: 'corridor' })).toBe(0);
    expect(evaluate(lineWidth, { kind: 'lobby' })).toBe(0);
    expect(evaluate(lineWidth, { kind: 'shop' })).toBeGreaterThan(0);
    expect(evaluate(lineWidth, { kind: 'toilet' })).toBeGreaterThan(0);
  });

  it('gives an area its category only when it has one, and never a name or a logo', () => {
    const ground = levelFeatures(CATEGORISED.map, 'g');
    const props = (ground.areas.features as { properties: Record<string, unknown> }[]).map(
      (feature) => feature.properties,
    );
    expect(
      props
        .filter((p) => 'category' in p)
        .map((p) => p.category)
        .sort(),
    ).toEqual(['fashion', 'food', 'major']);
    for (const p of props) expect(Object.keys(p).sort()).not.toContain('name');
    for (const p of props) expect(Object.keys(p)).not.toContain('logo');
  });
});

describe('the look: the route', () => {
  const CATEGORISED = categorised();
  const routeTo = (destination: string, start = 'Information Desk') =>
    viewSession(
      (
        [
          { type: 'map_loaded', checked: CATEGORISED },
          { type: 'start_chosen', start: { kind: 'place', ref: refOf(CATEGORISED, start) } },
          { type: 'destination_chosen', ref: refOf(CATEGORISED, destination) },
        ] satisfies SessionEvent[]
      ).reduce(reduceSession, INITIAL_SESSION),
      0,
    );

  it("outlines the destination's shop, found from its place at the door", () => {
    const view = routeTo('Marlow Threads');
    expect(view.shownLevelRef).toBe('g');
    expect(destinationArea(CATEGORISED.map, view)?.properties.ref).toBe('shop-g-s01');
    const live = liveFeatures(view, CATEGORISED.map);
    const outline = live.features.find((f) => f.properties.role === 'destination-area');
    const shop = CATEGORISED.map.areas.features.find((f) => f.properties.ref === 'shop-g-s01');
    expect(outline?.geometry).toEqual({ type: 'Polygon', coordinates: shop?.geometry.coordinates });
  });

  it('rings the start on its level, and outlines nothing for a destination in no shop', () => {
    const view = routeTo('Main Entrance');
    const roles = liveFeatures(view, CATEGORISED.map).features.map((f) => f.properties.role);
    expect(roles).toContain('start');
    expect(roles).not.toContain('destination-area');
    const start = liveFeatures(view, CATEGORISED.map).features.find(
      (f) => f.properties.role === 'start',
    );
    const desk = CATEGORISED.map.places.features.find(
      (f) => f.properties.ref === refOf(CATEGORISED, 'Information Desk'),
    );
    expect(start?.geometry).toEqual({ type: 'Point', coordinates: desk?.geometry.coordinates });
  });

  it('outlines nothing and rings nothing when the destination and start are on another level', () => {
    const view = routeTo('Delphine Dresses');
    // The route starts on the ground floor, so the level on screen is that one.
    expect(view.shownLevelRef).toBe('g');
    const roles = liveFeatures(view, CATEGORISED.map).features.map((f) => f.properties.role);
    expect(roles).not.toContain('destination-area');
    expect(liveFeatures(view).features.map((f) => f.properties.role)).not.toContain('start');
  });

  it('draws arrows along the route from an image the page adds, with no text and no sprite', () => {
    const layers = wayfindingStyle('light').layers as {
      id: string;
      type: string;
      layout?: Record<string, unknown>;
    }[];
    const arrows = layers.find((layer) => layer.id === 'route-arrows');
    expect(arrows?.type).toBe('symbol');
    expect(arrows?.layout?.['icon-image']).toBe(ROUTE_ARROW_IMAGE);
    expect(arrows?.layout?.['symbol-placement']).toBe('line');
    for (const layer of layers) expect(Object.keys(layer.layout ?? {})).not.toContain('text-field');
    const ids = layers.map((layer) => layer.id);
    expect(ids.indexOf('route-line')).toBeLessThan(ids.indexOf('route-arrows'));
    expect(ids.indexOf('area-outline')).toBeLessThan(ids.indexOf('destination-outline'));
    expect(ids.indexOf('destination-outline')).toBeLessThan(ids.indexOf('path-casing'));
  });

  it('draws the arrows of the chosen step over it, and those of the route under it', () => {
    const layers = wayfindingStyle('dark').layers as {
      id: string;
      type: string;
      layout?: Record<string, unknown>;
    }[];
    const ids = layers.map((layer) => layer.id);
    expect(ids.indexOf('route-arrows')).toBeLessThan(ids.indexOf('step-casing'));
    expect(ids.indexOf('step-line')).toBeLessThan(ids.indexOf('step-arrows'));
    const [route, step] = ['route-arrows', 'step-arrows'].map(
      (id) => layers.find((layer) => layer.id === id)?.layout,
    );
    expect(step).toEqual({ ...route, 'icon-image': STEP_ARROW_IMAGE });
  });

  it.each(['light', 'dark'] as const)('%s: draws arrows that stand out from their line', (p) => {
    const colours = routeColours(p);
    expect(contrast(colours.casing, colours.route)).toBeGreaterThanOrEqual(3);
    const step = layerPaint(p)['step-line']?.['line-color'] as string;
    expect(contrast(colours.stepArrow, step)).toBeGreaterThanOrEqual(3);
  });

  it('draws the route in blue in a white casing, in both palettes', () => {
    for (const palette of ['light', 'dark'] as const) {
      const colours = routeColours(palette);
      expect(colours.casing).toBe('#ffffff');
      expect(colours.route).toMatch(/^#[0-9a-f]{6}$/);
      expect(layerPaint(palette)['route-line']?.['line-color']).toBe(colours.route);
    }
  });
});
