/// <reference types="node" />
import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import { describe, expect, it } from 'vitest';
import {
  measureWayfindingV2,
  WAYFINDING_V2_LIMITS,
  type WayfindingConnectorV2,
  type WayfindingMapV2,
  type WayfindingPathV2,
  type WayfindingPlaceV2,
} from '@tinnox/contracts';
import { buildWayfindingGraphV2 } from './wayfinding-graph-v2.ts';
import { findWayfindingRouteV2, type WayfindingProfileV2 } from './wayfinding-route-v2.ts';
import {
  checkedForTest,
  connectorV2,
  levelV2,
  mapV2,
  pathV2,
  placeV2,
  type Metres,
} from './wayfinding-v2.test-support.ts';

// The route finder at the limits of a format 2 map (plan section 5.6): exactly 20,000 features
// and 100,000 coordinates. Four levels, each a grid of 50 by 50 junctions 10 m apart, joined by
// 4,900 paths of five coordinates (three bends each); 96 lifts and 4 ramps for vehicles at every
// fifth junction of every fifth row join all four levels; 296 places. Some paths are one-way for
// vehicles, some not step-free, some low: only paths along the columns, so every shop's door
// (on a row) is open to every profile.
//
// The budgets are generous for a CI machine; the times measured on a developer's machine are in
// the step's report. A phone or a Raspberry Pi is measured in plan step 1.7.
//
// What is measured is the time this process spent working (`process.cpuUsage`), never the wall
// clock: on a machine shared with other runs the clock counts their work too, and a graph built
// in 150 ms was once timed at 4.2 s.

const LEVELS = 4;
const SIDE = 50;
const SPACING_M = 10;
const PLACES = 296;

/** The far corner's coordinate, east and north. */
const FAR = (SIDE - 1) * SPACING_M;

const junction = (column: number, row: number): Metres => [column * SPACING_M, row * SPACING_M];

/** The milliseconds this process has worked so far, in its own code and in the system's for it. */
function workedMs(): number {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
}

function gridPath(level: string, a: Metres, b: Metres, n: number): WayfindingPathV2 {
  // Three bends 0.4 m aside at a quarter, a half and three quarters of the way.
  const [dx, dy] = [(b[0] - a[0]) / 4, (b[1] - a[1]) / 4];
  const aside: Metres = dy === 0 ? [0, 0.4] : [0.4, 0];
  const bends = [1, 2, 3].map((f): Metres => [a[0] + f * dx + aside[0], a[1] + f * dy + aside[1]]);
  // On the top level, the two paths at the far corner lead only out of it: nobody gets in.
  const trap = level === `L${LEVELS - 1}` && b[0] === FAR && b[1] === FAR;
  return pathV2(level, trap ? [b, ...bends.reverse(), a] : [a, ...bends, b], {
    ref: `${level}-p${n}`,
    modes: 'both',
    // The rows, where the shops' doors are, are open to all; the columns are mixed.
    oneway: trap ? 'all' : dx === 0 && n % 7 === 0 ? 'vehicles' : 'no',
    step_free: dx !== 0 || n % 11 !== 0,
    max_height_m: dx === 0 && n % 13 === 0 ? 2.2 : null,
  });
}

function limitsMap(): WayfindingMapV2 {
  const levelRefs = Array.from({ length: LEVELS }, (_, n) => `L${n}`);
  const paths: WayfindingPathV2[] = [];
  for (const level of levelRefs) {
    for (let row = 0; row < SIDE; row += 1) {
      for (let column = 0; column < SIDE; column += 1) {
        if (column + 1 < SIDE) {
          paths.push(
            gridPath(level, junction(column, row), junction(column + 1, row), paths.length),
          );
        }
        if (row + 1 < SIDE) {
          paths.push(
            gridPath(level, junction(column, row), junction(column, row + 1), paths.length),
          );
        }
      }
    }
  }
  const connectors: WayfindingConnectorV2[] = [];
  for (let row = 0; row < SIDE; row += 5) {
    for (let column = 0; column < SIDE; column += 5) {
      const ramp = (row === 0 || row === 45) && (column === 0 || column === 45);
      connectors.push(
        connectorV2(
          `${ramp ? 'ramp' : 'lift'}-${column}-${row}`,
          ramp ? 'ramp' : 'lift',
          levelRefs.map((level) => [level, junction(column, row)] as const),
          ramp ? { modes: 'both' } : {},
        ),
      );
    }
  }
  const places: WayfindingPlaceV2[] = Array.from({ length: PLACES }, (_, n) => {
    const level = levelRefs[n % LEVELS] ?? 'L0';
    const spot = Math.floor(n / LEVELS);
    // The last shop is in the trapped corner of the top level.
    if (n === PLACES - 1) return placeV2(`shop-${n}`, level, 'room', `Shop ${n}`, [FAR, FAR]);
    return placeV2(`shop-${n}`, level, 'room', `Shop ${n}`, [
      (spot % SIDE) * SPACING_M + 5,
      Math.floor(spot / SIDE) * 37 + 2,
    ]);
  });
  // The levels' outlines take the coordinates that are left, so the map has exactly the limit.
  const used = paths.length * 5 + connectors.length * LEVELS + places.length;
  const perRing = (WAYFINDING_V2_LIMITS.maxCoordinates - used) / LEVELS;
  const far = FAR + 20;
  const outline = (count: number): Metres[] => {
    const corners: Metres[] = [];
    // `count` coordinates: a box from (-20, -20) to (far, far), its south side cut in steps.
    const steps = count - 4;
    for (let n = 0; n <= steps; n += 1) corners.push([-20 + ((far + 20) * n) / steps, -20]);
    corners.push([far, far], [-20, far]);
    return corners;
  };
  return mapV2({
    levels: levelRefs.map((ref, ordinal) => levelV2(ref, ordinal, outline(perRing))),
    places,
    paths,
    connectors,
  });
}

describe('the route finder at the limits', () => {
  const map = limitsMap();

  it('is given a map of exactly 20,000 features and 100,000 coordinates', () => {
    const size = measureWayfindingV2(map);
    expect(size.features).toBe(WAYFINDING_V2_LIMITS.maxFeatures);
    expect(size.coordinates).toBe(WAYFINDING_V2_LIMITS.maxCoordinates);
    expect(map.connectors.features.length).toBeLessThanOrEqual(WAYFINDING_V2_LIMITS.maxConnectors);
  });

  it('builds the graph in under a second and routes across it in under half a second each', () => {
    const checked = checkedForTest(map);
    const heapBefore = process.memoryUsage().heapUsed;
    let started = workedMs();
    const graph = buildWayfindingGraphV2(checked);
    const buildMs = workedMs() - started;
    // Approximate: no collection is forced, so this is what building added at most, and more.
    const heapMb = (process.memoryUsage().heapUsed - heapBefore) / 1e6;
    expect(graph.nodes).toHaveLength(LEVELS * SIDE * SIDE);

    const profiles: WayfindingProfileV2[] = [
      { kind: 'walk' },
      { kind: 'step_free' },
      { kind: 'vehicle', heightM: 2.5 },
    ];
    const times: Record<string, number> = {};
    for (const profile of profiles) {
      // From the first shop on the ground floor to one on the top floor, three levels up.
      started = workedMs();
      const result = findWayfindingRouteV2(graph, {
        from: { kind: 'place', ref: 'shop-0' },
        to: { kind: 'place', ref: `shop-${PLACES - 5}` },
        profile,
        closed: { paths: ['L0-p1', 'L3-p100'], connectors: ['lift-5-0'] },
      });
      times[profile.kind] = workedMs() - started;
      expect(result.kind, profile.kind).toBe('route');
      if (result.kind === 'route') {
        expect(result.legs.at(-1)?.level.ref).toBe('L3');
        expect(result.changes.length).toBeGreaterThanOrEqual(1);
      }
    }
    // No route into the trapped corner: the search settles every node it can reach, all four
    // levels, before it says so. The slowest answer.
    started = workedMs();
    const none = findWayfindingRouteV2(graph, {
      from: { kind: 'place', ref: 'shop-0' },
      to: { kind: 'place', ref: `shop-${PLACES - 1}` },
      profile: { kind: 'walk' },
    });
    times['none'] = workedMs() - started;
    expect(none).toMatchObject({ kind: 'none', reason: 'no_route' });

    console.info(
      `wayfinding limits: graph ${buildMs.toFixed(0)} ms, heap +${heapMb.toFixed(0)} MB; routes ${Object.entries(
        times,
      )
        .map(([kind, ms]) => `${kind} ${ms.toFixed(0)} ms`)
        .join(', ')}`,
    );
    expect(buildMs).toBeLessThan(1_000);
    for (const ms of Object.values(times)) expect(ms).toBeLessThan(500);
    // The budgets above are of work done; the test's own limit is the clock's, so it is wide.
  }, 30_000);
});

it('finds a route along one path of 99,000 points with 600 KB of stack', async () => {
  // In a worker, because the stack of a thread is set when it starts: a call with a point an
  // argument (Math.min(...xs)) needs about 800 KB.
  const url = (file: string) => JSON.stringify(new URL(file, import.meta.url).href);
  const worker = new Worker(
    `(async () => {
      const { buildWayfindingGraphV2 } = await import(${url('./wayfinding-graph-v2.ts')});
      const { findWayfindingRouteV2 } = await import(${url('./wayfinding-route-v2.ts')});
      const t = await import(${url('./wayfinding-v2.test-support.ts')});
      const line = Array.from({ length: 99000 }, (_, n) => [n / 5, (n % 2) / 20]);
      const graph = buildWayfindingGraphV2(t.checkedForTest(t.mapV2({
        levels: [t.levelV2('g', 0, t.box(-50, -50, 20000, 50))],
        places: [t.placeV2('a', 'g', 'room', 'A', [0, 1]), t.placeV2('b', 'g', 'room', 'B', [19000, 1])],
        paths: [t.pathV2('g', line)],
      })));
      const [from, to] = ['a', 'b'].map((ref) => ({ kind: 'place', ref }));
      const found = findWayfindingRouteV2(graph, { from, to, profile: { kind: 'walk' } });
      require('node:worker_threads').parentPort.postMessage(found.kind);
    })()`,
    { eval: true, resourceLimits: { stackSizeMb: 0.6 } },
  );
  expect(await once(worker, 'message')).toEqual(['route']);
  await worker.terminate();
}, 30_000);
