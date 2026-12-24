/// <reference types="node" />
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { WayfindingKioskAction, WayfindingMapV2 } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { prepareWayfindingKioskV2 } from './wayfinding-kiosk.ts';
import { twoLevelMap } from './wayfinding-maps.test-support.ts';
import { prepareWayfindingScreenV2 } from './wayfinding-screen-v2.ts';
import { wayfindingPlaceSearch } from './wayfinding-search.ts';

// Plan step 5.5: a map with no emergency place is unchanged in every view. The digests are of what
// the code gave before the step (commit 2a0e13a3), over the repository's own invented maps with
// their emergency places taken out. A change here is a change for every customer without one; if
// it is meant, and not the step's, record the digests again from the code before it.

const EMERGENCY = ['aed', 'first_aid', 'assembly_point'];
const WORDS = ['a', 'shoe', 'to', 'lift', 'level 2', '1', 'aed', 'defib', 'first aid', 'emergency'];

const site = (path: string): WayfindingMapV2 => {
  const map = JSON.parse(
    readFileSync(new URL(`../../../apps/wayfinding-web/${path}`, import.meta.url), 'utf8'),
  ) as WayfindingMapV2;
  for (const layer of [map.levels, map.buildings, map.areas, map.places, map.paths]) {
    const features: { properties: { audience: string } }[] = layer.features;
    layer.features = features.filter((f) => f.properties.audience === 'public') as never;
  }
  map.connectors.features = map.connectors.features.filter(
    (f) => f.properties.audience === 'public',
  );
  map.places.features = map.places.features.filter((f) => !EMERGENCY.includes(f.properties.kind));
  return map;
};

const digest = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

function everyView(map: WayfindingMapV2, hereRef: string, categories: 'all' | 'food') {
  const settings = {
    hereRef,
    facingDegrees: 90,
    categories: categories === 'all' ? [] : (['food'] as const).slice(),
    code: null,
  };
  const screen = prepareWayfindingScreenV2(map, settings);
  const made = prepareWayfindingKioskV2(map, { ...settings, idleSeconds: 60 });
  if (!screen.ok || !made.ok) throw new Error('expected a map that can be shown');
  const { kiosk } = made;
  const after = (...actions: WayfindingKioskAction[]) => {
    const state = actions.reduce(
      (now, action) => kiosk.step(now, { kind: 'act', action, atMs: 0 }),
      kiosk.rest,
    );
    const { map: _map, ...shown } = kiosk.view(state);
    return shown;
  };
  const find = after({ kind: 'open' });
  if (find.screen !== 'find' || find.list.of !== 'groups') throw new Error('expected the groups');
  const places = map.places.features.map((f) => f.properties);
  return {
    screen: digest(screen),
    kiosk: digest([
      find,
      ...find.list.rows.map((row) => after({ kind: 'open' }, row.action)),
      ...WORDS.map((word) =>
        after(
          { kind: 'open' },
          ...Array.from(
            word.toUpperCase(),
            (key) => ({ kind: 'key', key }) as WayfindingKioskAction,
          ),
        ),
      ),
    ]),
    search: digest(WORDS.map((word) => wayfindingPlaceSearch(places)(word))),
  };
}

describe('a map with no emergency place is what it was', () => {
  it.each([
    [
      'the two-level map',
      twoLevelMap(),
      'info',
      {
        all: { kiosk: 'eea1e1357d3d365b', screen: '5930e91ffa47782a', search: '5847c862a58d0b06' },
        food: { kiosk: 'e568c1a1bd46e165', screen: 'c844363902d336ff', search: '5847c862a58d0b06' },
      },
    ],
    [
      'the demo shopping centre',
      site('dev-map-v2/shopping-centre.json'),
      'info-g',
      {
        all: { kiosk: 'bf95170cbff0b382', screen: 'caa88cee01524302', search: '406761e26ea16ac1' },
        food: { kiosk: '1dece003691898a5', screen: '7114bc5abc9e6b52', search: '406761e26ea16ac1' },
      },
    ],
    [
      'the test shopping centre',
      site('test-site/shopping-centre.json'),
      'info-g',
      {
        all: { kiosk: '43493c5855a3a0ae', screen: '29dd2d7d23fae931', search: '23612f4423e1717a' },
        food: { kiosk: '43493c5855a3a0ae', screen: '29dd2d7d23fae931', search: '23612f4423e1717a' },
      },
    ],
  ])('on the screen, on the kiosk and in the search: %s', (_name, map, here, digests) => {
    expect({ all: everyView(map, here, 'all'), food: everyView(map, here, 'food') }).toEqual(
      digests,
    );
  });
});
