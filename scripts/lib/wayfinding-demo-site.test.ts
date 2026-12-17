import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  parseWayfindingMapV2,
  type WayfindingConnectorV2,
  type WayfindingMapV2,
  type WayfindingPathV2,
  type WayfindingPlaceV2,
} from '@tinnox/contracts';
import {
  SHOPS,
  buildWayfindingDemoLogos,
  buildWayfindingDemoSite,
  metresOf,
  renderWayfindingDemoSite,
  type Metres,
} from './wayfinding-demo-site.ts';

const FILE = fileURLToPath(
  new URL('../../apps/wayfinding-web/dev-map-v2/shopping-centre.json', import.meta.url),
);
const LOGO_DIR = fileURLToPath(
  new URL('../../apps/wayfinding-web/dev-map-v2/logos/', import.meta.url),
);
const map = buildWayfindingDemoSite();

const publicPlaces = map.places.features.filter((p) => p.properties.audience === 'public');
const levelOf = (ref: string) => map.places.features.find((p) => p.properties.ref === ref);
const shops = (level: string) =>
  map.areas.features
    .filter((a) => a.properties.kind === 'shop' && a.properties.level === level)
    .map((a) => a.properties.ref ?? '');

// ---------------------------------------------------------------------------------------------
// Geometry, by plain arithmetic.

function pathEnds(path: Pick<WayfindingPathV2, 'geometry'>) {
  const points = path.geometry.coordinates;
  const [first, last] = [points[0], points[points.length - 1]];
  if (first === undefined || last === undefined) throw new Error('empty path');
  return { first, last };
}

/** Distance in metres from a point to a segment. */
function toSegment(p: Metres, a: Metres, b: Metres): number {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const squared = dx * dx + dy * dy;
  const along = squared === 0 ? 0 : ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / squared;
  const t = Math.max(0, Math.min(1, along));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

const metres = (point: readonly number[]): Metres => metresOf([point[0] ?? 0, point[1] ?? 0]);

/** True when segments a-b and c-d cross at a point inside both. */
function crosses(a: Metres, b: Metres, c: Metres, d: Metres): boolean {
  const side = (p: Metres, q: Metres, r: Metres) =>
    Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

/** The distance of a place from a path of its level, public or hidden. */
function distances(place: WayfindingPlaceV2): { path: WayfindingPathV2; metres: number }[] {
  const at = metres(place.geometry.coordinates);
  return map.paths.features
    .filter((path) => path.properties.level === place.properties.level)
    .map((path) => {
      const { first, last } = pathEnds(path);
      return { path, metres: toSegment(at, metres(first), metres(last)) };
    })
    .sort((a, b) => a.metres - b.metres);
}

const connector = (ref: string): WayfindingConnectorV2 => {
  const found = map.connectors.features.find((c) => c.properties.ref === ref);
  if (found === undefined) throw new Error(`no connector ${ref}`);
  return found;
};

/** The area in square metres of a ring of coordinates. */
function area2(ring: readonly (readonly number[])[]): number {
  return (
    Math.abs(
      ring.reduce((sum, point, k) => {
        const [a, b] = [metres(point), metres(ring[(k + 1) % ring.length] ?? point)];
        return sum + a[0] * b[1] - b[0] * a[1];
      }, 0),
    ) / 2
  );
}

const count = <T>(items: readonly T[], test: (item: T) => boolean) => items.filter(test).length;

/** Every feature's reference, by layer. */
function refsOf(document: WayfindingMapV2): Record<string, Set<string>> {
  const layers = ['levels', 'buildings', 'areas', 'places', 'paths', 'connectors'] as const;
  return Object.fromEntries(
    layers.map((layer) => [
      layer,
      new Set(document[layer].features.map((f) => f.properties.ref ?? '')),
    ]),
  );
}

describe('the demo shopping centre', () => {
  it('is a document that parses', () => {
    const parsed = parseWayfindingMapV2(JSON.parse(JSON.stringify(map)));
    expect(parsed.ok ? [] : parsed.issues).toEqual([]);
  });

  it('is deterministic, and is exactly the committed file', async () => {
    expect(buildWayfindingDemoSite()).toEqual(map);
    expect(readFileSync(FILE, 'utf8')).toBe(await renderWayfindingDemoSite(map, FILE));
  });

  it('holds the levels, shops and connectors of the brief', () => {
    const levels = map.levels.features.map((l) => [l.properties.ref, l.properties.ordinal]);
    expect(levels).toEqual([
      ['outside', 0],
      ['b1', -1],
      ['g', 0],
      ['l1', 1],
      ['l2', 2],
    ]);
    const outside = map.levels.features[0]?.properties;
    expect([outside?.building, outside?.outdoor]).toEqual([null, true]);
    expect(map.buildings.features.map((b) => b.properties.ref)).toEqual(['centre']);

    const all = map.areas.features.filter((a) => a.properties.kind === 'shop');
    // Eleven on each shop level: nine shops and the two anchor tenants.
    expect(all).toHaveLength(33);
    for (const level of ['g', 'l1', 'l2']) {
      expect(shops(level)).toHaveLength(11);
      for (const kind of ['toilet', 'accessible_toilet']) {
        const here = map.places.features.filter(
          (p) => p.properties.level === level && p.properties.kind === kind,
        );
        expect(here).toHaveLength(1);
      }
    }
    // Every shop has a place at its door, and the names are all different.
    for (const s of all) {
      const at = levelOf(s.properties.ref ?? '');
      expect(at?.properties.name).toBe(s.properties.name);
    }
    expect(new Set(all.map((s) => s.properties.name)).size).toBe(33);
    const kinds = (kind: string) => count(map.places.features, (p) => p.properties.kind === kind);
    expect([kinds('information'), kinds('atm'), kinds('aed'), kinds('first_aid')]).toEqual([
      1, 2, 1, 1,
    ]);
    expect(levelOf('food-court')?.properties).toMatchObject({ kind: 'food', level: 'l2' });
    expect(kinds('accessible_parking')).toBeGreaterThanOrEqual(6);

    const connectors = map.connectors.features.map((c) => c.properties);
    const of = (kind: string) => connectors.filter((c) => c.kind === kind);
    expect(of('lift').map((c) => [c.levels, c.step_free])).toEqual([
      [['b1', 'g', 'l1', 'l2'], true],
      [['b1', 'g', 'l1', 'l2'], true],
    ]);
    expect(of('stairs')).toHaveLength(2);
    const escalators = of('escalator');
    expect(escalators.map((c) => c.levels.join('-')).sort()).toEqual([
      'b1-g',
      'b1-g',
      'g-l1',
      'g-l1',
      'l1-l2',
      'l1-l2',
    ]);
    expect(count(escalators, (c) => c.direction === 'forward')).toBe(3);
    expect(count(escalators, (c) => c.direction === 'backward')).toBe(3);
    const doors = of('entrance').filter((c) => c.audience === 'public');
    expect(doors.map((c) => [c.ref, c.direction])).toEqual([
      ['door-main', 'both'],
      ['door-east', 'both'],
      ['door-exit', 'forward'],
    ]);
    expect(connector('door-exit').properties.levels).toEqual(['g', 'outside']);
    expect(connector('ramp-b1').properties).toMatchObject({ modes: 'vehicle', max_height_m: 2.1 });

    // The outdoor network the brief names.
    const named = (name: string) => map.paths.features.filter((p) => p.properties.name === name);
    expect(named('Approach road').every((p) => p.properties.modes === 'both')).toBe(true);
    expect(named('Forecourt loop').every((p) => p.properties.oneway === 'vehicles')).toBe(true);
    expect(named('West exit steps')[0]?.properties.step_free).toBe(false);
    // A concourse and a cross corridor on each shop level.
    for (const name of ['Concourse', 'Cross corridor']) {
      expect(new Set(named(name).map((p) => p.properties.level))).toEqual(
        new Set(['g', 'l1', 'l2']),
      );
    }
  });

  it('fills every shop level with areas: no empty floor, none laid over another', () => {
    const area = area2;
    for (const level of ['g', 'l1', 'l2']) {
      const total = map.areas.features
        .filter((a) => a.properties.level === level)
        .reduce(
          (sum, a) =>
            sum +
            a.geometry.coordinates.reduce((m, ring, k) => m + (k === 0 ? 1 : -1) * area(ring), 0),
          0,
        );
      // 160 m by 80 m, less the thin white gaps between the shops (a quarter of a metre round each).
      expect(total, level).toBeLessThanOrEqual(160 * 80);
      expect(total, level).toBeGreaterThan(160 * 80 * 0.95);
    }
  });

  it('draws each anchor tenant as at least four times the largest ordinary shop', () => {
    const size = (a: (typeof map.areas.features)[number]) => area2(a.geometry.coordinates[0] ?? []);
    for (const level of ['g', 'l1', 'l2']) {
      const here = map.areas.features.filter(
        (a) => a.properties.level === level && a.properties.kind === 'shop',
      );
      const majors = here.filter((a) => a.properties.category === 'major');
      const others = here.filter((a) => a.properties.category !== 'major');
      const biggest = Math.max(...others.map(size));
      for (const major of majors) expect(size(major), level).toBeGreaterThanOrEqual(4 * biggest);
    }
  });

  it('derives every reference from what a thing is: a new tenant renumbers nothing', () => {
    const before = refsOf(map);
    const other = buildWayfindingDemoSite({
      ...SHOPS,
      g: {
        ...SHOPS.g,
        s01: { name: 'Extra Shop', category: 'services', kind: 'shop', mark: 'none' },
      },
    });
    expect(refsOf(other)).toEqual(before);
    // And the cell ids are what a shop's reference and code are made of.
    expect(levelOf('shop-g-n04')?.properties.code).toBe('G.N04');
    expect(levelOf('shop-g-s01')?.properties.name).toBe('Sole Street');
    expect(
      other.places.features.find((p) => p.properties.ref === 'shop-g-s01')?.properties.name,
    ).toBe('Extra Shop');
  });

  it('hides the plant room and the service corridor, and keeps them off the public network', () => {
    const hidden = (items: { properties: { audience: string; ref: string | null } }[]) =>
      items.filter((i) => i.properties.audience === 'hidden').map((i) => i.properties.ref);
    expect(hidden(map.areas.features).sort()).toEqual(
      ['plant-room', 'plant-storage', 'service-corridor'].sort(),
    );
    expect(hidden(map.places.features)).toEqual(['plant-room']);
    expect(hidden(map.connectors.features)).toEqual(['door-staff']);
    expect(map.levels.features.every((l) => l.properties.audience === 'public')).toBe(true);
    // On the ground level no hidden path touches a public one.
    const onG = map.paths.features.filter((p) => p.properties.level === 'g');
    const secret = onG.filter((p) => p.properties.audience === 'hidden');
    expect(secret.length).toBeGreaterThan(0);
    for (const h of secret) {
      const [a, b] = [metres(pathEnds(h).first), metres(pathEnds(h).last)];
      for (const p of onG.filter((q) => q.properties.audience === 'public')) {
        const [c, d] = [metres(pathEnds(p).first), metres(pathEnds(p).last)];
        const nearest = Math.min(
          toSegment(a, c, d),
          toSegment(b, c, d),
          toSegment(c, a, b),
          toSegment(d, a, b),
        );
        expect(nearest, `${h.properties.ref} and ${p.properties.ref}`).toBeGreaterThan(2);
      }
    }
    // And no public place has a hidden path as its nearest.
    for (const place of publicPlaces) {
      const nearest = distances(place)[0];
      expect(nearest?.path.properties.audience, place.properties.ref).toBe('public');
    }
  });

  it('puts every place near a path of its level, and every connector point on a path end', () => {
    for (const p of map.places.features) {
      const [nearest, next] = distances(p);
      expect(nearest?.metres ?? Infinity, p.properties.ref).toBeLessThanOrEqual(2);
      // The door is the nearest path, clearly: no other is within 0.1 m of as near.
      expect((next?.metres ?? Infinity) - (nearest?.metres ?? 0), p.properties.ref).toBeGreaterThan(
        0.1,
      );
    }
    for (const { properties: c, geometry } of map.connectors.features) {
      c.levels.forEach((level, i) => {
        const at = geometry.coordinates[i];
        const onEnd = map.paths.features.some((path) => {
          const { first, last } = pathEnds(path);
          return (
            path.properties.level === level &&
            [first, last].some((end) => end[0] === at?.[0] && end[1] === at?.[1])
          );
        });
        expect(onEnd, `${c.ref} on ${level}`).toBe(true);
      });
    }
  });

  it("puts a shop's place just inside its frontage, mid-way along it, and a major's in its middle", () => {
    for (const level of ['g', 'l1', 'l2']) {
      for (const shop of map.areas.features.filter(
        (a) => a.properties.level === level && a.properties.kind === 'shop',
      )) {
        const place = levelOf(shop.properties.ref ?? '');
        const ring = (shop.geometry.coordinates[0] ?? []).map(metres);
        const [xs, ys] = [ring.map((p) => p[0]), ring.map((p) => p[1])];
        const [west, east] = [Math.min(...xs), Math.max(...xs)];
        const [south, north] = [Math.min(...ys), Math.max(...ys)];
        const [e, n] = metres(place?.geometry.coordinates ?? [0, 0]);
        const label = `${level} ${shop.properties.ref}`;
        expect(e, label).toBeCloseTo((west + east) / 2, 1);
        expect(n > south && n < north, label).toBe(true);
        const front = n > 40 ? south : north;
        if (shop.properties.category === 'major') {
          expect(Math.abs(n - (south + north) / 2), label).toBeLessThanOrEqual(1);
        } else {
          // One metre inside the frontage, on the concourse's side.
          expect(Math.abs(n - front), label).toBeCloseTo(1, 0);
        }
      }
    }
  });

  it('lets the paths of a level meet only at shared ends', () => {
    const ends = (path: WayfindingPathV2) => {
      const { first, last } = pathEnds(path);
      return [metres(first), metres(last)] as const;
    };
    for (const level of map.levels.features.map((l) => l.properties.ref)) {
      const paths = map.paths.features.filter((p) => p.properties.level === level);
      // Straight, two-point paths: their only vertices are their ends.
      expect(paths.every((p) => p.geometry.coordinates.length === 2)).toBe(true);
      expect(paths.every((p) => pathEnds(p).first.join() !== pathEnds(p).last.join())).toBe(true);
      paths.forEach((one, i) => {
        const [a, b] = ends(one);
        for (const other of paths.slice(i + 1)) {
          const [c, d] = ends(other);
          const shared = [a, b].filter((e) =>
            [c, d].some((f) => Math.hypot(e[0] - f[0], e[1] - f[1]) < 0.01),
          );
          const label = `${one.properties.ref} and ${other.properties.ref}`;
          if (shared.length === 0) {
            const touching =
              toSegment(a, c, d) < 0.01 ||
              toSegment(b, c, d) < 0.01 ||
              toSegment(c, a, b) < 0.01 ||
              toSegment(d, a, b) < 0.01;
            expect(touching, label).toBe(false);
            expect(crosses(a, b, c, d), label).toBe(false);
          } else {
            // They may meet at an end, and then at that end only: not along the same line.
            expect(shared, label).toHaveLength(1);
            const meet = shared[0] ?? a;
            const far = (p: Metres, q: Metres) =>
              Math.hypot(p[0] - meet[0], p[1] - meet[1]) < 0.01 ? q : p;
            const [x, y] = [far(a, b), far(c, d)];
            expect(toSegment(x, c, d) > 0.01 && toSegment(y, a, b) > 0.01, label).toBe(true);
          }
        }
      });
    }
  });

  it('gives every shop and its place a category, and each shop level two anchor tenants', () => {
    for (const shop of map.areas.features.filter((a) => a.properties.kind === 'shop')) {
      const place = levelOf(shop.properties.ref ?? '');
      expect(shop.properties.category, shop.properties.name ?? '').toBeDefined();
      expect(place?.properties.category).toBe(shop.properties.category);
    }
    for (const level of ['g', 'l1', 'l2']) {
      const majors = map.areas.features.filter(
        (a) => a.properties.level === level && a.properties.category === 'major',
      );
      expect(majors, level).toHaveLength(2);
    }
    // A feature with none leaves the member out, and the format has no null.
    const corridor = map.areas.features.find((a) => a.properties.ref === 'concourse-g-west');
    expect(corridor?.properties).not.toHaveProperty('category');
    // The mockup's categories are all in use.
    const used = new Set(map.places.features.map((p) => p.properties.category));
    for (const category of [
      'fashion',
      'food',
      'health',
      'services',
      'leisure',
      'home',
      'technology',
    ]) {
      expect(used.has(category as never), category).toBe(true);
    }
  });

  it('uses the invented names of the approved mockup', () => {
    const names = new Set(map.places.features.map((p) => p.properties.name));
    for (const name of ['Harlow & Finch', 'Greenway Market', 'Koto Sushi', 'Bean Theory', 'Loom']) {
      expect(names.has(name), name).toBe(true);
    }
  });
});

describe('the logos of the demo shopping centre', () => {
  const used = new Set(
    map.places.features.flatMap((p) =>
      p.properties.logo === undefined ? [] : [p.properties.logo],
    ),
  );
  const files = readdirSync(LOGO_DIR).sort();

  it('are on most shops and not all, so that the fallback is shown too', () => {
    const shopPlaces = map.places.features.filter(
      (p) => levelOf(p.properties.ref ?? '') && p.properties.code,
    );
    const withLogo = shopPlaces.filter((p) => p.properties.logo !== undefined);
    expect(withLogo.length).toBeGreaterThan(shopPlaces.length / 2);
    expect(withLogo.length).toBeLessThan(shopPlaces.length);
    expect(map.places.features.filter((p) => p.properties.logo === null)).toEqual([]);
  });

  it('each have a file, and every file is used', () => {
    expect(files).toEqual([...used].map((ref) => `${ref}.svg`).sort());
  });

  it('are the files the generator writes', () => {
    const made = buildWayfindingDemoLogos();
    expect([...made.keys()].sort()).toEqual([...used].sort());
    for (const [ref, svg] of made) {
      expect(readFileSync(`${LOGO_DIR}${ref}.svg`, 'utf8'), ref).toBe(svg);
    }
  });

  it.each(files)('%s is a small square mark with nothing active in it', (file) => {
    const svg = readFileSync(`${LOGO_DIR}${file}`, 'utf8');
    expect(Buffer.byteLength(svg)).toBeLessThan(2048);
    expect(svg).toMatch(/^<svg [^>]*viewBox="0 0 64 64"/);
    expect(svg).not.toMatch(/<script/i);
    expect(svg).not.toMatch(/\son[a-z]+\s*=/i);
    expect(svg).not.toMatch(/href/i);
    expect(svg).not.toMatch(/<image/i);
    expect(svg).not.toMatch(/<foreignObject/i);
    expect(svg).not.toMatch(/url\(/i);
    expect(svg).not.toMatch(/<style|@import|@font-face/i);
    // The only address in it is the SVG namespace.
    expect(svg.match(/https?:\/\/[^"\s]*/g)).toEqual(['http://www.w3.org/2000/svg']);
  });
});
