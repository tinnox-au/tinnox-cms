/// <reference types="node" />
import { readFileSync } from 'node:fs';
import type { WayfindingDirectoryRow, WayfindingScreenView } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { checkWayfindingMapV2 } from './wayfinding-check-v2.ts';
import { deriveWayfindingPublicMap } from './wayfinding-public.ts';
import {
  prepareWayfindingScreenV2,
  WAYFINDING_SCREEN_DIRECTORY_MAX,
  type WayfindingScreenSettingsV2,
} from './wayfinding-screen-v2.ts';
import { box, connectorV2, levelV2, mapV2, pathV2, placeV2 } from './wayfinding-v2.test-support.ts';

// An invented two-level building, laid out so that every time below can be worked out by hand
// (walking 1.2 m/s, stairs 15 s a level, a lift 30 s wait and 6 s a level: plan 5.4, chosen in
// phase 1 and pinned by the route finder's own tests):
//
//   Ground (G):  lift at x 0 ── Café 28 ── Information (here) 100 ── stairs 200 ── 300 ── Shoe Shop 316 ── 400
//                                                                                                           │ steps
//                                                                                              Step Shop at 400,40
//                island path 0..50 at y 50 with the Locked Room at 25, joined to nothing
//   Level 1:     lift at x 0 ──────────────── stairs 200 ── Dentist 236 ── 300
//
// Times from Information (x 100 on G):
//   Shoe Shop  216 m east                                    = 180 s       -> 3 min, ahead when facing east
//   Café        72 m west                                    =  60 s       -> 1 min, behind when facing east
//   Dentist    100 m east + stairs 15 s + 36 m               = 128.3 s     -> 2 min on foot
//              step-free: 100 m west + lift 36 s + 236 m     = 316 s       -> 5 min
//   Step Shop  300 m east + 20 m up the steps                = 266.7 s     -> 4 min; no step-free route
//   Locked Room                                              no route at all
const G = levelV2('g', 0, box(-10, -10, 410, 60), { name: 'Ground', short_name: 'G' });
const L1 = levelV2('l1', 1, box(-10, -10, 410, 60), { name: 'Level 1', short_name: 'L1' });

function buildingMap() {
  return mapV2({
    levels: [G, L1],
    places: [
      placeV2('info', 'g', 'information', 'Information desk', [100, 20]),
      placeV2('cafe', 'g', 'cafe', 'Corner Café', [28, 20], { category: 'food' }),
      placeV2('shoes', 'g', 'shop', 'Shoe Shop', [316, 20], { category: 'fashion' }),
      placeV2('steps', 'g', 'shop', 'Step Shop', [400, 40], { category: 'home' }),
      placeV2('locked', 'g', 'room', 'Locked Room', [25, 50], { category: 'services' }),
      placeV2('wc', 'g', 'toilet', 'Toilets', [150, 22]),
      placeV2('dentist', 'l1', 'room', 'Dentist', [236, 20], { category: 'health' }),
    ],
    paths: [
      pathV2('g', [
        [0, 20],
        [200, 20],
      ]),
      pathV2('g', [
        [200, 20],
        [300, 20],
      ]),
      pathV2('g', [
        [300, 20],
        [400, 20],
      ]),
      pathV2(
        'g',
        [
          [400, 20],
          [400, 40],
        ],
        { step_free: false },
      ),
      pathV2('g', [
        [0, 50],
        [50, 50],
      ]),
      pathV2('l1', [
        [0, 20],
        [200, 20],
      ]),
      pathV2('l1', [
        [200, 20],
        [300, 20],
      ]),
    ],
    connectors: [
      connectorV2('lift', 'lift', [
        ['g', [0, 20]],
        ['l1', [0, 20]],
      ]),
      connectorV2('stairs', 'stairs', [
        ['g', [200, 20]],
        ['l1', [200, 20]],
      ]),
    ],
  });
}

const FACING_EAST: WayfindingScreenSettingsV2 = {
  hereRef: 'info',
  facingDegrees: 90,
  categories: [],
  code: null,
};

function viewOf(document: unknown, settings: WayfindingScreenSettingsV2): WayfindingScreenView {
  const screen = prepareWayfindingScreenV2(document, settings);
  if (!screen.ok) throw new Error(`expected a view, got ${screen.reason}`);
  return screen.view;
}

const row = (view: WayfindingScreenView, ref: string): WayfindingDirectoryRow => {
  const found = view.directory.find((entry) => entry.ref === ref);
  if (found === undefined) throw new Error(`no row ${ref}`);
  return found;
};

describe('prepareWayfindingScreenV2: the directory', () => {
  it('lists the places that have a category by category then name, then the others by kind', () => {
    const view = viewOf(buildingMap(), FACING_EAST);
    // fashion, food, health, services, home: the order of WAYFINDING_V2_CATEGORIES; then the
    // toilets, which have none. The screen's own place (Information) is not listed.
    expect(view.directory.map((entry) => entry.name)).toEqual([
      'Shoe Shop',
      'Corner Café',
      'Dentist',
      'Locked Room',
      'Step Shop',
      'Toilets',
    ]);
    expect(view.directory.at(-1)).toMatchObject({ kind: 'toilet', category: null });
    expect(view.directoryNotListed).toBe(0);
  });

  it('lists every named place under its kind on a map with no category at all', () => {
    const map = buildingMap();
    for (const place of map.places.features) delete place.properties.category;
    const view = viewOf(map, FACING_EAST);
    // Toilets, rooms, cafés, shops: the order of the kinds (WAYFINDING_SCREEN_KIND_ORDER), each
    // by name. Times and arrows as worked out above; the toilets are 50 m east: 42 s, 1 min.
    expect(
      view.directory.map(({ name, kind, category, walkMinutes, stepFreeMinutes, arrowDegrees }) => [
        name,
        kind,
        category,
        walkMinutes,
        stepFreeMinutes,
        arrowDegrees,
      ]),
    ).toEqual([
      ['Toilets', 'toilet', null, 1, 1, 0],
      ['Dentist', 'room', null, 2, 5, 0],
      ['Locked Room', 'room', null, null, null, null],
      ['Corner Café', 'cafe', null, 1, 1, 180],
      ['Shoe Shop', 'shop', null, 3, 3, 0],
      ['Step Shop', 'shop', null, 4, null, 0],
    ]);
  });

  it('leaves out lifts, stairs and escalators: a route goes by them, nobody looks for one', () => {
    const map = buildingMap();
    map.places.features.push(placeV2('lift-g', 'g', 'lift', 'Lift', [0, 21]));
    const view = viewOf(map, FACING_EAST);
    expect(view.directory.map((entry) => entry.ref)).not.toContain('lift-g');
  });

  it('gives each row its level, walking time and the way to set off, from where the screen stands', () => {
    const view = viewOf(buildingMap(), FACING_EAST);
    expect(row(view, 'shoes')).toEqual({
      ref: 'shoes',
      name: 'Shoe Shop',
      kind: 'shop',
      category: 'fashion',
      level: 'g',
      walkMinutes: 3,
      stepFreeMinutes: 3,
      arrowDegrees: 0,
    });
    expect(row(view, 'cafe')).toMatchObject({ level: 'g', walkMinutes: 1, arrowDegrees: 180 });
    // Upstairs: on foot by the stairs to the east; step-free by the lift to the west, longer.
    expect(row(view, 'dentist')).toMatchObject({
      level: 'l1',
      walkMinutes: 2,
      stepFreeMinutes: 5,
      arrowDegrees: 0,
    });
  });

  it('says when there is no step-free route, and when there is no route at all, and never guesses', () => {
    const view = viewOf(buildingMap(), FACING_EAST);
    expect(row(view, 'steps')).toMatchObject({
      walkMinutes: 4,
      stepFreeMinutes: null,
      arrowDegrees: 0,
    });
    expect(row(view, 'locked')).toMatchObject({
      walkMinutes: null,
      stepFreeMinutes: null,
      arrowDegrees: null,
    });
  });

  it('turns the arrows with the way the viewer faces', () => {
    const north = viewOf(buildingMap(), { ...FACING_EAST, facingDegrees: 0 });
    expect(row(north, 'shoes').arrowDegrees).toBe(90);
    expect(row(north, 'cafe').arrowDegrees).toBe(270);
    // Facing 100 degrees, east is 10 degrees to the left of ahead: the nearest of 8 is ahead.
    const almost = viewOf(buildingMap(), { ...FACING_EAST, facingDegrees: 100 });
    expect(row(almost, 'shoes').arrowDegrees).toBe(0);
    // Facing 200, east is 110 degrees to the left: 250 clockwise, nearest 270 (left).
    const back = viewOf(buildingMap(), { ...FACING_EAST, facingDegrees: 200 });
    expect(row(back, 'shoes').arrowDegrees).toBe(270);
  });

  it('lists only the chosen categories', () => {
    const view = viewOf(buildingMap(), { ...FACING_EAST, categories: ['food', 'health'] });
    // The setting narrows the places with a category; those with none are listed as before.
    expect(view.directory.map((entry) => entry.ref)).toEqual(['cafe', 'dentist', 'wc']);
  });

  it('lists at most WAYFINDING_SCREEN_DIRECTORY_MAX places and counts the rest', () => {
    const extra = WAYFINDING_SCREEN_DIRECTORY_MAX + 3;
    const map = buildingMap();
    for (let n = 0; n < extra; n += 1) {
      const x = 210 + (80 * n) / extra;
      map.places.features.push(
        placeV2(`s${String(n)}`, 'l1', 'shop', `Stall ${String(n).padStart(4, '0')}`, [x, 21], {
          category: 'groceries',
        }),
      );
    }
    const view = viewOf(map, FACING_EAST);
    expect(view.directory).toHaveLength(WAYFINDING_SCREEN_DIRECTORY_MAX);
    // 6 of the building's own and `extra` stalls, less what is listed.
    expect(view.directoryNotListed).toBe(6 + extra - WAYFINDING_SCREEN_DIRECTORY_MAX);
  });
});

describe('prepareWayfindingScreenV2: the map', () => {
  it('puts "You are here" at its place and on its level, found whatever the capitals', () => {
    const view = viewOf(buildingMap(), { ...FACING_EAST, hereRef: 'INFO' });
    expect(view.here.ref).toBe('info');
    expect(view.here.name).toBe('Information desk');
    expect(view.here.level).toBe('g');
    // The map's centre is the middle of its bounding box, the levels' (-10..410, -10..60): 200, 25.
    expect(view.here.at[0]).toBeCloseTo(-100, 1);
    expect(view.here.at[1]).toBeCloseTo(-5, 1);
    expect(view.facingDegrees).toBe(90);
  });

  it('gives every level with its places, paths and outline, in metres', () => {
    const view = viewOf(buildingMap(), FACING_EAST);
    expect(view.levels.map((level) => [level.ref, level.name, level.shortName])).toEqual([
      ['g', 'Ground', 'G'],
      ['l1', 'Level 1', 'L1'],
    ]);
    const ground = view.levels[0];
    expect(ground?.paths).toHaveLength(5);
    expect(ground?.places.map((place) => place.ref)).toEqual([
      'info',
      'cafe',
      'shoes',
      'steps',
      'locked',
      'wc',
    ]);
    const shoes = ground?.places.find((place) => place.ref === 'shoes');
    expect(shoes?.at[0]).toBeCloseTo(116, 1);
    expect(shoes?.at[1]).toBeCloseTo(-5, 1);
    // The outline's corner at -10, -10 is 210 m west and 35 m south of the centre.
    expect(ground?.outline[0]?.[0]?.[0]).toBeCloseTo(-210, 1);
    expect(ground?.outline[0]?.[0]?.[1]).toBeCloseTo(-35, 1);
  });

  it('passes the code through as it was given', () => {
    const code = 'https://map.example.test/#t=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
    expect(viewOf(buildingMap(), { ...FACING_EAST, code }).code).toBe(code);
    expect(viewOf(buildingMap(), FACING_EAST).code).toBeNull();
  });
});

describe('prepareWayfindingScreenV2: what a publish gives a screen', () => {
  // The phone page's invented shopping centre: a whole map, with hidden features.
  const whole = (): unknown =>
    JSON.parse(
      readFileSync(
        new URL('../../../apps/wayfinding-web/dev-map-v2/shopping-centre.json', import.meta.url),
        'utf8',
      ),
    );
  const AT_INFO: WayfindingScreenSettingsV2 = { ...FACING_EAST, hereRef: 'info-g' };

  it('refuses the whole map, which holds hidden features', () => {
    expect(prepareWayfindingScreenV2(whole(), AT_INFO)).toEqual({
      ok: false,
      reason: 'not_public',
    });
  });

  it('shows the public part the publish derives from it, as JSON', () => {
    const checked = checkWayfindingMapV2(whole());
    if (!checked.ok) throw new Error('the invented shopping centre no longer checks');
    const published: unknown = JSON.parse(
      JSON.stringify(deriveWayfindingPublicMap(checked.checked)),
    );
    const view = viewOf(published, AT_INFO);
    expect(view.here.ref).toBe('info-g');
    expect(view.levels.map((level) => level.ref)).toEqual(['outside', 'b1', 'g', 'l1', 'l2']);
    expect(view.directory.length).toBeGreaterThan(50);
    expect(view.directory.every((entry) => entry.walkMinutes !== null)).toBe(true);
  });
});

describe('prepareWayfindingScreenV2: fails closed', () => {
  it('refuses what is not a map', () => {
    for (const document of [null, 'map', 42, {}, [], { format: 2 }]) {
      expect(prepareWayfindingScreenV2(document, FACING_EAST)).toEqual({
        ok: false,
        reason: 'map_refused',
      });
    }
  });

  it('refuses a place that is not in the map', () => {
    expect(prepareWayfindingScreenV2(buildingMap(), { ...FACING_EAST, hereRef: 'gone' })).toEqual({
      ok: false,
      reason: 'here_unknown',
    });
  });

  it('refuses a document that holds anything hidden: a screen is given the public part only', () => {
    const map = buildingMap();
    map.places.features.push(
      placeV2('safe', 'g', 'room', 'Cash office', [180, 21], { audience: 'hidden' }),
    );
    expect(prepareWayfindingScreenV2(map, FACING_EAST)).toEqual({
      ok: false,
      reason: 'not_public',
    });
  });

  it('never throws, whatever it is given', () => {
    const hostile = {
      format: 2,
      get levels(): never {
        throw new Error('a getter that throws');
      },
    };
    const result = prepareWayfindingScreenV2(hostile, FACING_EAST);
    expect(result.ok).toBe(false);
  });

  it('refuses a document over the format’s feature limit quickly', () => {
    const map = buildingMap();
    const place = map.places.features[1];
    if (place === undefined) throw new Error('fixture');
    for (let n = 0; n < 20_001; n += 1) map.places.features.push(place);
    const started = performance.now();
    expect(prepareWayfindingScreenV2(map, FACING_EAST)).toEqual({
      ok: false,
      reason: 'map_refused',
    });
    expect(performance.now() - started).toBeLessThan(2000);
  });
});
