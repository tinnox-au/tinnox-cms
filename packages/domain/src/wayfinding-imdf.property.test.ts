import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { IMDF_IMPORT_LIMITS, completeImdfImport, importImdf } from './wayfinding-imdf.ts';
import {
  IMDF_ID,
  imdfArchive,
  imdfFilesFixture,
  imdfManifestFixture,
  randomImdfArchive,
} from './wayfinding-imdf.test-support.ts';
import { pathV2 } from './wayfinding-v2.test-support.ts';

// A fuzz of damaged archives: the fixture archive with one to six changes at places drawn at
// random anywhere in its tree (a member or an entry replaced by any value, removed, nested a
// thousand deep, made a megabyte long, given a `__proto__` member, or a whole file replaced).
// Every run draws a fresh seed (D11); a counterexample is committed as a plain example test.
//
// What must hold, whatever the damage:
// - the import never throws;
// - a refusal lists 1 to `maxIssues` problems, each message at most 303 characters and each
//   path at most 12 entries, so a refusal is at most about 20 KB whatever the input's size;
// - an accepted draft, with one path on its first level, is a document `parseWayfindingMapV2`
//   accepts (or needs a place, which the report says);
// - each run takes under 2 s, real headroom on a loaded machine for what takes milliseconds
//   alone (the bound for large input is the separate test below), and no member of
//   Object.prototype appears.
//
// Most damaged archives are refused before a feature is read, so a second fuzz draws archives
// of a valid shape (`randomImdfArchive`) with random references, categories, restrictions,
// directions and repeated ids, and judges the result with an audience oracle.

type Tree = Record<string, unknown>;

const damage = fc.oneof(
  fc.anything({ maxDepth: 3, withObjectString: true, withNullPrototype: true }),
  fc.constant(undefined),
  fc.constant(NaN),
  fc.constant(Infinity),
  fc.constant('x'.repeat(1_000_000)),
  fc.constant(JSON.parse('{"__proto__": {"polluted": true}, "en": "Hall"}') as unknown),
  fc.constant(Array.from({ length: 1_000 }).reduce<unknown>((inner) => [inner], [135, -30])),
  fc.constant([135, -30, 12]),
  fc.constant({ type: 'MultiPolygon', coordinates: [[[[0, 0]]]] }),
  fc.constant('00000000-0000-4000-8000-000000000020'),
);

/** Follows `steps` into the tree (each a choice among the members there) and changes the end. */
function mutate(tree: Tree, steps: readonly number[], value: unknown, remove: boolean): void {
  let node: unknown = tree;
  for (const [n, step] of steps.entries()) {
    if (typeof node !== 'object' || node === null) return;
    const keys = Object.keys(node);
    if (keys.length === 0) return;
    const key = keys[step % keys.length] ?? '';
    const child: unknown = (node as Record<string, unknown>)[key];
    const last = n === steps.length - 1 || typeof child !== 'object' || child === null;
    if (last) {
      if (remove && !Array.isArray(node)) delete (node as Record<string, unknown>)[key];
      else (node as Record<string, unknown>)[key] = value;
      return;
    }
    node = child;
  }
}

const change = fc.record({
  steps: fc.array(fc.nat(), { minLength: 1, maxLength: 7 }),
  value: damage,
  remove: fc.boolean(),
});

describe('importImdf: a fuzz of damaged archives', () => {
  it('never throws, and stays within its bounds', () => {
    fc.assert(
      fc.property(fc.array(change, { minLength: 1, maxLength: 6 }), (changes) => {
        const tree: Tree = { manifest: imdfManifestFixture(), files: imdfFilesFixture() };
        for (const { steps, value, remove } of changes) mutate(tree, steps, value, remove);
        const files = tree.files;
        const content =
          typeof files === 'object' && files !== null && !Array.isArray(files)
            ? imdfArchive(files as Tree, tree.manifest)
            : { manifest: tree.manifest, files: files as never };
        const started = performance.now();
        const result = importImdf(content);
        expect(performance.now() - started).toBeLessThan(2_000);
        expect(({} as Tree).polluted).toBeUndefined();
        if (!result.ok) {
          expect(result.issues.length).toBeGreaterThan(0);
          expect(result.issues.length).toBeLessThanOrEqual(IMDF_IMPORT_LIMITS.maxIssues);
          for (const issue of result.issues) {
            expect(issue.message.length).toBeLessThanOrEqual(303);
            expect(issue.path.length).toBeLessThanOrEqual(12);
          }
          return;
        }
        const first = result.draft.levels.features[0];
        const corner = first?.geometry.coordinates[0]?.[0];
        if (first === undefined || corner === undefined) throw new Error('a draft has a level');
        const path = pathV2(first.properties.ref, [
          [0, 0],
          [1, 0],
        ]);
        path.geometry.coordinates = [corner, corner];
        path.properties.audience = first.properties.audience;
        const complete = completeImdfImport(result.draft, [path]);
        expect(complete.ok || result.draft.places.features.length === 0).toBe(true);
      }),
      { numRuns: 300 },
    );
  });
});

describe('importImdf: a fuzz of valid-shaped archives, with an audience oracle', () => {
  it('never throws, never invents, and nothing IMDF marked restricted comes in public', () => {
    fc.assert(
      fc.property(fc.integer(), (seed) => {
        const drawn = randomImdfArchive(seed);
        const started = performance.now();
        const result = importImdf(imdfArchive(drawn.files));
        expect(performance.now() - started).toBeLessThan(2_000);
        if (!result.ok) {
          expect(result.issues.length).toBeGreaterThan(0);
          return;
        }
        const { draft } = result;
        const restricted = (id: string | null) => id !== null && drawn.restricted.has(id);
        const hangsOnRestricted = (id: string | null) =>
          (drawn.dependsOn.get(id ?? '') ?? []).some(
            (on) => drawn.restricted.has(on) && !drawn.levelIds.has(on),
          );
        for (const layer of ['levels', 'buildings', 'areas', 'places', 'connectors'] as const) {
          for (const feature of draft[layer].features) {
            const { ref, audience } = feature.properties;
            if (drawn.venueRestricted || restricted(ref) || hangsOnRestricted(ref)) {
              expect({ layer, ref, audience }).toEqual({ layer, ref, audience: 'hidden' });
            }
          }
        }
        for (const connector of draft.connectors.features) {
          const { kind, step_free: stepFree, modes, direction } = connector.properties;
          expect(modes).toBe('walk');
          expect(stepFree).toBe(kind === 'lift');
          if (kind === 'escalator') expect(direction).not.toBe('both');
          if (connector.properties.audience === 'public') {
            const publicLevels = connector.properties.levels.filter(
              (level) => find(draft.levels.features, level)?.properties.audience === 'public',
            );
            expect(publicLevels.length).toBeGreaterThanOrEqual(2);
          }
        }
      }),
      { numRuns: 500 },
    );
  });
});

function find<Feature extends { properties: { ref: string | null } }>(
  features: readonly Feature[],
  ref: string,
): Feature | undefined {
  return features.find((feature) => feature.properties.ref === ref);
}

describe('importImdf: the bounds on large hostile input', () => {
  // Time: each of these under 2 s on a developer's machine (they take tens of milliseconds).
  // Memory: the import copies no coordinate before the archive's whole budget is counted, so a
  // geometry over the budget costs a count; the heap grows by less than 64 MB here, where the
  // input itself is hundreds of megabytes of arrays.
  it('a level of three million points, and a thousand units of a megabyte name each', () => {
    const files = imdfFilesFixture();
    const level = files.level?.[0];
    if (level === undefined) throw new Error('no level');
    level.geometry = {
      type: 'Polygon',
      coordinates: [new Array<readonly [number, number]>(3_000_000).fill([135, -30])],
    };
    const name = 'n'.repeat(1_000_000);
    files.unit = Array.from({ length: 1_000 }, (_, n) => ({
      ...files.unit?.[0],
      id: `00000000-0000-4000-8000-1${n.toString(16).padStart(11, '0')}`,
      properties: { category: 'room', name: { en: name }, level_id: IMDF_ID.ground },
    }));
    const before = process.memoryUsage().heapUsed;
    const started = performance.now();
    const result = importImdf(imdfArchive(files));
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(64 * 1024 * 1024);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(JSON.stringify(result).length).toBeLessThan(20_000);
  });

  it('a file of twenty thousand features, each of the most values a feature may hold', () => {
    const files = imdfFilesFixture();
    files.amenity = Array.from({ length: 20_000 }, (_, n) => ({
      id: `00000000-0000-4000-8000-2${n.toString(16).padStart(11, '0')}`,
      type: 'Feature',
      feature_type: 'amenity',
      geometry: { type: 'Point', coordinates: [135, -30] },
      properties: {
        category: 'babychanging',
        unit_ids: new Array<string>(150).fill(IMDF_ID.walkway),
      },
    }));
    const started = performance.now();
    const result = importImdf(imdfArchive(files));
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(result.ok).toBe(true);
  });
});
