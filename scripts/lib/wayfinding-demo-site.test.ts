import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  parseWayfindingMapV2,
  type WayfindingConnectorV2,
  type WayfindingPathV2,
  type WayfindingPlaceV2,
} from '@tinnox/contracts';
import {
  buildWayfindingDemoSite,
  metresOf,
  renderWayfindingDemoSite,
  type Metres,
} from './wayfinding-demo-site.ts';

const FILE = fileURLToPath(
  new URL('../../apps/wayfinding-web/dev-map-v2/shopping-centre.json', import.meta.url),
);
const map = buildWayfindingDemoSite();

// ---------------------------------------------------------------------------------------------
// A plain breadth-first search over paths and connectors, written here and not borrowed from the
// route finder: it knows `modes`, `oneway`, connector `direction`, `step_free` and heights, and
// looks at public features only, as the public document does.

const key = (level: string, point: readonly number[]) => `${level}|${point[0]},${point[1]}`;

interface Traveller {
  readonly vehicle?: boolean;
  readonly stepFree?: boolean;
  /** A vehicle's height in metres. */
  readonly height?: number;
  /** Connectors that are shut. */
  readonly shut?: readonly string[];
}

const allows = (
  modes: 'walk' | 'vehicle' | 'both',
  step_free: boolean,
  max: number | null,
  who: Traveller,
): boolean =>
  (who.vehicle === true ? modes !== 'walk' : modes !== 'vehicle') &&
  (who.stepFree !== true || step_free) &&
  !(who.vehicle === true && max !== null && (who.height ?? 0) > max);

function pathEnds(path: Pick<WayfindingPathV2, 'geometry'>) {
  const points = path.geometry.coordinates;
  const [first, last] = [points[0], points[points.length - 1]];
  if (first === undefined || last === undefined) throw new Error('empty path');
  return { first, last };
}

function reach(from: { level: string; at: readonly number[] }, who: Traveller): Set<string> {
  const edges = new Map<string, string[]>();
  const link = (a: string, b: string) => edges.set(a, [...(edges.get(a) ?? []), b]);
  for (const { properties: p, geometry } of map.paths.features) {
    if (p.audience !== 'public' || !allows(p.modes, p.step_free, p.max_height_m, who)) continue;
    const { first, last } = pathEnds({ geometry });
    const [a, b] = [key(p.level, first), key(p.level, last)];
    link(a, b);
    // Drawn direction binds everyone on `all`, and vehicles only on `vehicles`.
    const bound = p.oneway === 'all' || (p.oneway === 'vehicles' && who.vehicle === true);
    if (!bound) link(b, a);
  }
  for (const { properties: c, geometry } of map.connectors.features) {
    if (c.audience !== 'public' || (who.shut ?? []).includes(c.ref)) continue;
    if (!allows(c.modes, c.step_free, c.max_height_m, who)) continue;
    c.levels.forEach((levelA, i) =>
      c.levels.forEach((levelB, j) => {
        const way = c.direction === 'both' || (c.direction === 'forward' ? i < j : i > j);
        const [a, b] = [geometry.coordinates[i], geometry.coordinates[j]];
        if (i !== j && way && a !== undefined && b !== undefined)
          link(key(levelA, a), key(levelB, b));
      }),
    );
  }
  const start = key(from.level, from.at);
  const seen = new Set([start]);
  for (const node of seen) for (const next of edges.get(node) ?? []) seen.add(next);
  return seen;
}

/** Distance in metres from a point to a segment. */
function toSegment(p: Metres, a: Metres, b: Metres): number {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const squared = dx * dx + dy * dy;
  const t =
    squared === 0
      ? 0
      : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / squared));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

const metres = (point: readonly number[]): Metres => metresOf([point[0] ?? 0, point[1] ?? 0]);

/** The paths of the place's level, within 2 m of it, that this traveller can use. */
function pathsNear(place: WayfindingPlaceV2, who: Traveller): WayfindingPathV2[] {
  const at = metres(place.geometry.coordinates);
  return map.paths.features.filter((path) => {
    const p = path.properties;
    if (p.level !== place.properties.level || p.audience !== 'public') return false;
    if (!allows(p.modes, p.step_free, p.max_height_m, who)) return false;
    const { first, last } = pathEnds(path);
    return toSegment(at, metres(first), metres(last)) <= 2;
  });
}

/** A place is reached when an end of a path it lies on is: it lies on straight, two-point paths. */
function reached(place: WayfindingPlaceV2, seen: Set<string>, who: Traveller): boolean {
  return pathsNear(place, who).some((path) => {
    const { first, last } = pathEnds(path);
    return (
      seen.has(key(path.properties.level, first)) || seen.has(key(path.properties.level, last))
    );
  });
}

const publicPlaces = map.places.features.filter((p) => p.properties.audience === 'public');
const connector = (ref: string): WayfindingConnectorV2 => {
  const found = map.connectors.features.find((c) => c.properties.ref === ref);
  if (found === undefined) throw new Error(`no connector ${ref}`);
  return found;
};
const pointOf = (ref: string, level: string) => {
  const c = connector(ref);
  const at = c.geometry.coordinates[c.properties.levels.indexOf(level)];
  if (at === undefined) throw new Error(`${ref} has no point on ${level}`);
  return { level, at };
};
const place = (ref: string): WayfindingPlaceV2 => {
  const found = map.places.features.find((p) => p.properties.ref === ref);
  if (found === undefined) throw new Error(`no place ${ref}`);
  return found;
};
const startOf = (ref: string) => ({
  level: place(ref).properties.level,
  at: place(ref).geometry.coordinates,
});
const count = <T>(items: readonly T[], test: (item: T) => boolean) => items.filter(test).length;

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

    const shops = map.areas.features.filter((a) => a.properties.kind === 'shop');
    expect(shops).toHaveLength(60);
    for (const level of ['g', 'l1', 'l2']) {
      expect(count(shops, (s) => s.properties.level === level)).toBe(20);
      for (const kind of ['toilet', 'accessible_toilet']) {
        expect(
          count(
            map.places.features,
            (p) => p.properties.level === level && p.properties.kind === kind,
          ),
        ).toBe(1);
      }
    }
    // Every shop has a place at its door, and the names are all different.
    for (const s of shops)
      expect(place(s.properties.ref ?? '').properties.name).toBe(s.properties.name);
    expect(new Set(shops.map((s) => s.properties.name)).size).toBe(60);
    const kinds = (kind: string) => count(map.places.features, (p) => p.properties.kind === kind);
    expect([kinds('information'), kinds('atm'), kinds('aed'), kinds('first_aid')]).toEqual([
      1, 2, 1, 1,
    ]);
    expect(place('food-court').properties).toMatchObject({ kind: 'food', level: 'l2' });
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
  });

  it('hides the plant room and the service corridor, and what touches them', () => {
    const hidden = (items: { properties: { audience: string; ref: string | null } }[]) =>
      items.filter((i) => i.properties.audience === 'hidden').map((i) => i.properties.ref);
    expect(hidden(map.areas.features)).toEqual(
      expect.arrayContaining(['plant-room', 'service-corridor', 'service-entry']),
    );
    expect(hidden(map.places.features)).toEqual(['plant-room']);
    expect(hidden(map.connectors.features)).toEqual(['door-staff']);
    expect(hidden(map.paths.features).length).toBeGreaterThanOrEqual(3);
    expect(map.levels.features.every((l) => l.properties.audience === 'public')).toBe(true);
  });

  it('lets everything public be reached on foot from the main entrance, and step-free', () => {
    const entrance = pointOf('door-main', 'outside');
    for (const who of [{}, { stepFree: true }]) {
      const seen = reach(entrance, who);
      const missed = publicPlaces
        .filter((p) => !reached(p, seen, who))
        .map((p) => p.properties.ref);
      expect(missed).toEqual([]);
    }
  });

  it('keeps vehicles to the roads, the dock and the basement', () => {
    const gate = startOf('gate');
    const car: Traveller = { vehicle: true, height: 1.9 };
    const seen = reach(gate, car);
    const by = (level: string) => publicPlaces.filter((p) => p.properties.level === level);
    for (const p of [...by('outside'), ...by('b1')]) {
      const vehiclePlace = ['parking', 'accessible_parking', 'dock', 'gate'].includes(
        p.properties.kind,
      );
      expect(reached(p, seen, car) || !vehiclePlace).toBe(true);
    }
    expect(reached(place('dock'), seen, car)).toBe(true);
    expect(reached(place('space-acc-1'), seen, car)).toBe(true);
    expect(reached(place('bay-b1-01'), seen, car)).toBe(true);
    for (const level of ['g', 'l1', 'l2']) {
      for (const p of by(level)) expect(reached(p, seen, car)).toBe(false);
    }
    // Under 2.1 m only: a taller vehicle keeps to the ground outside.
    const tall: Traveller = { vehicle: true, height: 2.3 };
    const tallSeen = reach(gate, tall);
    expect(reached(place('dock'), tallSeen, tall)).toBe(true);
    expect(reached(place('bay-b1-01'), tallSeen, tall)).toBe(false);
  });

  it('lets nobody in through the exit-only door, and everybody out', () => {
    const shut = ['door-main', 'door-east'];
    const outsideStart = startOf('gate');
    for (const who of [{ shut }, { shut, stepFree: true }]) {
      const seen = reach(outsideStart, who);
      expect(
        publicPlaces.filter((p) => p.properties.level !== 'outside' && reached(p, seen, who)),
      ).toEqual([]);
    }
    // From inside, with the other doors shut, the exit leads out to the gate.
    const out = reach(pointOf('lift-a', 'g'), { shut });
    expect(out.has(key('outside', pointOf('door-exit', 'outside').at))).toBe(true);
    expect(reached(place('gate'), out, { shut })).toBe(true);
  });

  it('puts every place near a path of its level, and every connector point on a path end', () => {
    for (const p of map.places.features) {
      const near = map.paths.features.filter((path) => {
        const { first, last } = pathEnds(path);
        return (
          path.properties.level === p.properties.level &&
          toSegment(metres(p.geometry.coordinates), metres(first), metres(last)) <= 2
        );
      });
      expect(near.length, p.properties.ref).toBeGreaterThan(0);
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
          // An end of one lying on the other's body, or any other meeting, is a fault.
          const touching =
            toSegment(a, c, d) < 0.01 ||
            toSegment(b, c, d) < 0.01 ||
            toSegment(c, a, b) < 0.01 ||
            toSegment(d, a, b) < 0.01;
          if (shared.length === 0) {
            expect(touching, `${one.properties.ref} and ${other.properties.ref}`).toBe(false);
            expect(crosses(a, b, c, d), `${one.properties.ref} x ${other.properties.ref}`).toBe(
              false,
            );
          } else {
            // They may meet at an end, and then at that end only: not along the same line.
            expect(shared, `${one.properties.ref} and ${other.properties.ref}`).toHaveLength(1);
            const [meet] = shared;
            const far = (p: Metres, q: Metres) =>
              Math.hypot(p[0] - (meet?.[0] ?? 0), p[1] - (meet?.[1] ?? 0)) < 0.01 ? q : p;
            const [x, y] = [far(a, b), far(c, d)];
            expect(
              toSegment(x, c, d) > 0.01 && toSegment(y, a, b) > 0.01,
              `${one.properties.ref} overlaps ${other.properties.ref}`,
            ).toBe(true);
          }
        }
      });
    }
  });
});

/** True when segments a-b and c-d cross at a point inside both. */
function crosses(a: Metres, b: Metres, c: Metres, d: Metres): boolean {
  const side = (p: Metres, q: Metres, r: Metres) =>
    Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}
