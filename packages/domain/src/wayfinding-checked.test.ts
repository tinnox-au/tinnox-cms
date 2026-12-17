/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { WayfindingMapV2 } from '@tinnox/contracts';
import * as domain from './index.ts';
import {
  assertCheckedWayfindingMap,
  CheckedWayfindingMap,
  mintCheckedWayfindingMap,
} from './wayfinding-checked.ts';
import { checkedForTest, wayfindingV2Fixture } from './wayfinding-v2.test-support.ts';

// Part of this file is read by `npm run typecheck`: an unused @ts-expect-error fails it, so each
// one below is a proof that the line under it does not compile.

/** Stands for the graph builder: it takes a checked map, and looks before it reads. */
function pathCount(checked: CheckedWayfindingMap): number {
  assertCheckedWayfindingMap(checked);
  return checked.map.paths.features.length;
}

/** Runs `attempt`, and says whether it threw a TypeError. */
function refusedAtRunTime(attempt: () => void): boolean {
  try {
    attempt();
    return false;
  } catch (error) {
    return error instanceof TypeError;
  }
}

describe('the checked map', () => {
  it('holds the document it was made from, read through `map`', () => {
    const checked = checkedForTest(wayfindingV2Fixture());
    expect(checked.map).toEqual(wayfindingV2Fixture());
    expect(pathCount(checked)).toBe(14);
    expect(CheckedWayfindingMap.is(checked)).toBe(true);
  });

  it('is not a document, nor an object written to look like one', () => {
    const document: WayfindingMapV2 = wayfindingV2Fixture();
    // @ts-expect-error a document that has not been through the checker is not a checked map
    const unchecked: CheckedWayfindingMap = document;
    // @ts-expect-error nor is an object with a `map` member written out by hand
    const written: CheckedWayfindingMap = { map: document };
    expectTypeOf<WayfindingMapV2>().not.toExtend<CheckedWayfindingMap>();
    expectTypeOf<{ map: WayfindingMapV2 }>().not.toExtend<CheckedWayfindingMap>();
    expect(CheckedWayfindingMap.is(unchecked)).toBe(false);
    expect(CheckedWayfindingMap.is(written)).toBe(false);
  });

  it('is not what a copy, a spread, a JSON round trip or a cast of one gives', () => {
    const checked = checkedForTest(wayfindingV2Fixture());
    const forgeries: [string, unknown][] = [
      ['a spread', { ...checked }],
      ['Object.assign', Object.assign({}, checked)],
      ['a JSON round trip', JSON.parse(JSON.stringify(checked))],
      ['structuredClone', structuredClone(checked)],
      [
        'an object of the class without its constructor',
        Object.create(CheckedWayfindingMap.prototype),
      ],
      ['a proxy of one', new Proxy(checked, {})],
      ['the document itself', checked.map],
      ['null', null],
      ['a string', 'checked'],
    ];
    for (const [what, forged] of forgeries) {
      expect(CheckedWayfindingMap.is(forged), what).toBe(false);
      expect(() => {
        assertCheckedWayfindingMap(forged);
      }, what).toThrow(/Not a checked wayfinding map/);
    }
    // A cast satisfies the type checker and nothing else: the graph builder refuses it.
    const cast = { map: wayfindingV2Fixture() } as unknown as CheckedWayfindingMap;
    expect(() => pathCount(cast)).toThrow(TypeError);
    expect(pathCount(checked)).toBe(14);
  });

  it('cannot be constructed, with or without the type checker', () => {
    const document = wayfindingV2Fixture();
    expect(() => {
      // @ts-expect-error the constructor is private
      void new CheckedWayfindingMap(document);
    }).toThrow(/never constructed/);
    expect(() => {
      Reflect.construct(CheckedWayfindingMap, [Symbol('mintCheckedWayfindingMap'), document]);
    }).toThrow(/never constructed/);
  });

  it('cannot be changed after it was checked: the type refuses, and so does the object', () => {
    const checked = checkedForTest(wayfindingV2Fixture());
    const [path] = checked.map.paths.features;
    if (path === undefined) throw new Error('the fixture has paths');
    const attempts = [
      () => {
        // @ts-expect-error a checked map is read-only: a path's flags
        path.properties.oneway = 'all';
      },
      () => {
        // @ts-expect-error a checked map is read-only: a path's coordinates
        path.geometry.coordinates[0] = [0, 0];
      },
      () => {
        // @ts-expect-error a checked map is read-only: a coordinate
        path.geometry.coordinates[0][0] = 0;
      },
      () => {
        // @ts-expect-error a checked map is read-only: a layer's features
        checked.map.paths.features[0] = path;
      },
      () => {
        // @ts-expect-error a checked map is read-only: the length of a layer
        checked.map.paths.features.length = 0;
      },
      () => {
        // @ts-expect-error a checked map is read-only: a layer
        checked.map.connectors = { type: 'FeatureCollection', features: [] };
      },
      () => {
        // @ts-expect-error a checked map is read-only: the document it holds
        checked.map = wayfindingV2Fixture();
      },
    ];
    expect(attempts.map(refusedAtRunTime)).toEqual(attempts.map(() => true));
    expect(checked.map).toEqual(wayfindingV2Fixture());
    expectTypeOf<CheckedWayfindingMap['map']['paths']['features']>().not.toExtend<unknown[]>();
  });

  it('is made, in a test, only from a document that parses, and leaves that document alone', () => {
    const broken = wayfindingV2Fixture();
    broken.paths.features.forEach((path) => {
      path.properties.level = 'nowhere';
    });
    expect(() => checkedForTest(broken)).toThrow(/no level has this reference/);
    const document = wayfindingV2Fixture();
    const checked = checkedForTest(document);
    expect(checked.map).not.toBe(document);
    expect(Object.isFrozen(document)).toBe(false);
    expect(Object.isFrozen(document.paths.features)).toBe(false);
  });

  it('freezes in place the document the mint is given, at every depth', () => {
    const document = wayfindingV2Fixture();
    const checked = mintCheckedWayfindingMap(document);
    expect(checked.map).toBe(document);
    const [connector] = document.connectors.features;
    for (const part of [
      document,
      document.paths,
      document.paths.features,
      document.paths.features[0],
      document.paths.features[0]?.geometry.coordinates[0],
      connector?.properties,
      connector?.properties.levels,
      document.levels.features[0]?.geometry.coordinates[0]?.[0],
    ]) {
      expect(Object.isFrozen(part)).toBe(true);
    }
    expect(Object.isFrozen(checked)).toBe(true);
  });

  it('freezes what a part that was frozen already holds', () => {
    const document = wayfindingV2Fixture();
    Object.freeze(document);
    Object.freeze(document.paths);
    const checked = mintCheckedWayfindingMap(document);
    const path = checked.map.paths.features[0];
    expect(Object.isFrozen(checked.map.paths.features)).toBe(true);
    expect(Object.isFrozen(path?.properties)).toBe(true);
    expect(Object.isFrozen(path?.geometry.coordinates[0])).toBe(true);
  });
});

describe('the mint of a checked map', () => {
  // Every product source of the repository: what ships, not what tests it.
  const ROOT = new URL('../../../', import.meta.url);
  const SOURCE = /\.[cm]?[jt]sx?$/;
  const TEST = /\.test(-support)?\.[cm]?[jt]sx?$/;
  function productSources(folder: string): string[] {
    const found: string[] = [];
    for (const entry of readdirSync(new URL(folder, ROOT), { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      if (entry.isDirectory()) found.push(...productSources(`${folder}${entry.name}/`));
      else if (SOURCE.test(entry.name) && !TEST.test(entry.name)) found.push(folder + entry.name);
    }
    return found;
  }
  const sourceFolders = ['packages/', 'apps/'].flatMap((group) =>
    readdirSync(new URL(group, ROOT), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => `${group}${entry.name}/src/`)
      .filter((folder) => {
        try {
          return readdirSync(new URL(folder, ROOT)).length > 0;
        } catch {
          return false;
        }
      }),
  );

  it('is named by no product source but its own file and the format 2 checker', () => {
    const allowed = new Set([
      'packages/domain/src/wayfinding-checked.ts',
      // Plan step 1.2 creates it: the one caller in product code.
      'packages/domain/src/wayfinding-check-v2.ts',
    ]);
    const sources = sourceFolders.flatMap(productSources);
    const naming = sources.filter((file) =>
      readFileSync(new URL(file, ROOT), 'utf8').includes('mintCheckedWayfindingMap'),
    );
    // The scan reads real files: it finds the mint where it is, and many sources beside it.
    expect(naming).toContain('packages/domain/src/wayfinding-checked.ts');
    expect(sources.length).toBeGreaterThan(200);
    expect(sources).toContain('apps/wayfinding-web/src/app.ts');
    expect(naming.filter((file) => !allowed.has(file))).toEqual([]);
  });

  it('is not exported from the package, where the class and the check are', () => {
    expect(Object.keys(domain)).not.toContain('mintCheckedWayfindingMap');
    expect(domain.CheckedWayfindingMap).toBe(CheckedWayfindingMap);
    expect(domain.assertCheckedWayfindingMap).toBe(assertCheckedWayfindingMap);
  });
});
