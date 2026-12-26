import type { WayfindingMapV2 } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { compareWayfindingMaps, type WayfindingLayerDifference } from './wayfinding-difference.ts';
import { PATH_V2, pathV2, placeV2, wayfindingV2Fixture } from './wayfinding-v2.test-support.ts';

const NONE: WayfindingLayerDifference = {
  added: 0,
  removed: 0,
  renamed: 0,
  nowHidden: 0,
  nowPublic: 0,
  changed: 0,
};

/** The fixture and a copy of it with `change` made. */
function pair(change: (map: WayfindingMapV2) => void): [WayfindingMapV2, WayfindingMapV2] {
  const after = wayfindingV2Fixture();
  change(after);
  return [wayfindingV2Fixture(), after];
}
const place = (map: WayfindingMapV2, ref: string) => {
  const found = map.places.features.find((feature) => feature.properties.ref === ref);
  if (found === undefined) throw new Error(`no place ${ref}`);
  return found;
};

describe('compareWayfindingMaps', () => {
  it('finds no difference between a map and its copy, in whatever order its features come', () => {
    const difference = compareWayfindingMaps(
      ...pair((map) => {
        map.places.features.reverse();
        map.paths.features.reverse();
      }),
    );
    expect(difference).toEqual({
      levels: NONE,
      buildings: NONE,
      areas: NONE,
      places: NONE,
      paths: NONE,
      connectors: NONE,
    });
  });

  it('finds no difference when the members of a feature come in another order', () => {
    const difference = compareWayfindingMaps(
      ...pair((map) => {
        for (const layer of [map.places, map.paths, map.levels]) {
          for (const feature of layer.features) {
            const members = Object.entries(feature.properties).reverse();
            feature.properties = Object.fromEntries(members) as never;
          }
        }
      }),
    );
    expect([difference.places, difference.paths, difference.levels]).toEqual([NONE, NONE, NONE]);
  });

  it('counts places added, removed, renamed, now hidden and now public, by their reference', () => {
    const { places } = compareWayfindingMaps(
      ...pair((map) => {
        map.places.features = map.places.features.filter((p) => p.properties.ref !== 'main-gate');
        map.places.features.push(
          placeV2('cafe', 'g', 'cafe', 'Cafe', [5, 3]),
          placeV2('atm', 'g', 'atm', 'Cash', [6, 3]),
        );
        place(map, 'reception').properties.name = 'Front desk';
        place(map, 'wc-g').properties.audience = 'hidden';
        place(map, 'plant-room').properties.audience = 'public';
      }),
    );
    expect(places).toEqual({
      added: 2,
      removed: 1,
      renamed: 1,
      nowHidden: 1,
      nowPublic: 1,
      changed: 0,
    });
  });

  it('counts a place both renamed and hidden in each, and any other change of it as changed', () => {
    const { places } = compareWayfindingMaps(
      ...pair((map) => {
        place(map, 'reception').properties.name = 'Security desk';
        place(map, 'reception').properties.audience = 'hidden';
        place(map, 'wc-1').geometry.coordinates = [135.00001, -30.00001];
        place(map, '1.01').properties.code = '1.02';
      }),
    );
    expect(places).toEqual({ ...NONE, renamed: 1, nowHidden: 1, changed: 2 });
  });

  it('takes references that differ in capitals alone as one, as the format does', () => {
    const { places } = compareWayfindingMaps(
      ...pair((map) => {
        place(map, 'wc-g').properties.ref = 'WC-G';
      }),
    );
    expect(places).toEqual(NONE);
  });

  it('counts a level added with what is on it, and a level renamed', () => {
    const [before, after] = pair((map) => {
      map.levels.features[2]!.properties.name = 'First floor';
    });
    before.levels.features = before.levels.features.filter((l) => l.properties.ref !== 'b1');
    before.places.features = before.places.features.filter((p) => p.properties.level !== 'b1');
    const difference = compareWayfindingMaps(before, after);
    expect(difference.levels).toEqual({ ...NONE, added: 1, renamed: 1 });
    expect(difference.places).toEqual({ ...NONE, added: 1 });
  });

  it('knows a path with no reference by where it runs, and says when its rules changed', () => {
    const { paths } = compareWayfindingMaps(
      ...pair((map) => {
        map.paths.features[PATH_V2.footpath]!.properties.step_free = false;
        map.paths.features[PATH_V2.firstHallToEnd]!.properties.audience = 'hidden';
        map.paths.features.splice(PATH_V2.sideExitToRoad, 1);
        map.paths.features.push(
          pathV2('g', [
            [1, 1],
            [2, 2],
          ]),
          pathV2('g', [
            [2, 2],
            [3, 3],
          ]),
        );
      }),
    );
    expect(paths).toEqual({ ...NONE, added: 2, removed: 1, nowHidden: 1, changed: 1 });
  });

  it('counts two paths of no reference along the same line as two', () => {
    const line = () =>
      pathV2('g', [
        [1, 1],
        [2, 2],
      ]);
    const [before, after] = pair((map) => {
      map.paths.features.push(line(), line());
    });
    before.paths.features.push(line());
    expect(compareWayfindingMaps(before, after).paths).toEqual({ ...NONE, added: 1 });
  });

  it('counts as many paths of no reference along one line as a map may hold, in no time', () => {
    const [before, after] = pair((map) => {
      const line = pathV2('g', [
        [1, 1],
        [2, 2],
      ]);
      map.paths.features.push(...Array.from({ length: 19_000 }, () => line));
    });
    const started = performance.now();
    expect(compareWayfindingMaps(before, after).paths).toEqual({ ...NONE, added: 19_000 });
    // 0.1 s; a search from the first for each took 82 s. 3 s for a loaded machine.
    expect(performance.now() - started).toBeLessThan(3_000);
  });

  it('answers counts alone: no name or reference of either map', () => {
    const difference = compareWayfindingMaps(
      ...pair((map) => {
        place(map, 'plant-room').properties.name = 'Server room';
      }),
    );
    for (const layer of Object.values(difference)) {
      for (const count of Object.values(layer as object)) expect(typeof count).toBe('number');
    }
  });
});
