import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseWayfindingMapV2 } from '@tinnox/contracts';
import {
  buildWayfindingGraphV2,
  findWayfindingRouteV2,
  type WayfindingProfileV2,
  type WayfindingRouteRequestV2,
} from './index.ts';
import { checkedForTest } from './wayfinding-v2.test-support.ts';

// The demo shopping centre (scripts/lib/wayfinding-demo-site.ts) routed by the real engine. The
// committed file is read as it stands (a test beside the generator holds that it is exactly the
// generator's output): scripts/lib is closed to packages, and a checked map is made here by the
// test support until the checker is merged.
const parsed = parseWayfindingMapV2(
  JSON.parse(
    readFileSync(
      new URL('../../../apps/wayfinding-web/dev-map-v2/shopping-centre.json', import.meta.url),
      'utf8',
    ),
  ),
);
if (!parsed.ok) throw new Error(`the demo map does not parse: ${JSON.stringify(parsed.issues)}`);
const map = parsed.map;
const graph = buildWayfindingGraphV2(checkedForTest(map));

const WALK: WayfindingProfileV2 = { kind: 'walk' };
const STEP_FREE: WayfindingProfileV2 = { kind: 'step_free' };
const car = (heightM: number): WayfindingProfileV2 => ({ kind: 'vehicle', heightM });

function route(
  from: string,
  to: string,
  profile: WayfindingProfileV2,
  more: Partial<WayfindingRouteRequestV2> = {},
) {
  return findWayfindingRouteV2(graph, {
    from: { kind: 'place', ref: from },
    to: { kind: 'place', ref: to },
    profile,
    ...more,
  });
}

const reason = (result: ReturnType<typeof route>) =>
  result.kind === 'none' ? result.reason : 'route';

const publicPlaces = map.places.features.filter((p) => p.properties.audience === 'public');
const shops = (level: string) =>
  map.areas.features
    .filter((a) => a.properties.kind === 'shop' && a.properties.level === level)
    .map((a) => a.properties.ref ?? '');

describe('the demo shopping centre, routed', () => {
  it('lets everything public be reached from the main entrance, on foot and step-free', () => {
    for (const profile of [WALK, STEP_FREE]) {
      const missed = publicPlaces
        .filter((p) => p.properties.ref !== 'entrance-main')
        .filter((p) => reason(route('entrance-main', p.properties.ref, profile)) !== 'route')
        .map((p) => p.properties.ref);
      expect(missed).toEqual([]);
    }
  });

  it('takes the cross corridor: across the centre is not round the ring', () => {
    const across = route('entrance-main', 'shop-g-n04', WALK);
    expect(across.kind).toBe('route');
    // Straight over the atrium is 14 + 52 m and a few more to the door; the ring was 180 m.
    expect(across.kind === 'route' ? across.lengthM : Infinity).toBeLessThan(90);
  });

  it('takes an escalator between shop levels, in its direction only', () => {
    const [g, l1, l2] = ['g', 'l1', 'l2'].map((level) => shops(level));
    const pairs: [string, string][] = [];
    for (const [from, to] of [
      [g, l1],
      [l1, l2],
      [g, l2],
      [l1, g],
      [l2, l1],
      [l2, g],
    ] as const) {
      from?.forEach((one, i) => {
        const other = to?.[(i * 7) % (to?.length ?? 1)];
        if (other !== undefined) pairs.push([one, other]);
      });
    }
    const rides: string[] = [];
    for (const [from, to] of pairs) {
      const result = route(from, to, WALK);
      expect(result.kind).toBe('route');
      if (result.kind !== 'route') continue;
      for (const change of result.changes) {
        if (change.kind !== 'escalator') continue;
        rides.push(change.ref);
        expect(change.ordinalChange > 0, change.ref).toBe(change.ref.endsWith('-up'));
      }
    }
    expect(rides.length).toBeGreaterThan(0);
    // A step-free traveller never takes one.
    const free = route('shop-g-s01', 'shop-l2-s01', STEP_FREE);
    expect(free.kind === 'route' ? free.changes.map((c) => c.kind) : []).toEqual(['lift']);
  });

  it('keeps vehicles to the roads, the dock and the basement, under 2.1 m', () => {
    const ok = car(1.8);
    for (const to of ['bay-b1-330a', 'space-acc-493', 'space-494s', 'dock']) {
      expect(reason(route('gate', to, ok)), to).toBe('route');
    }
    const basement = route('gate', 'bay-b1-330a', ok);
    expect(basement.kind === 'route' ? basement.lowestClearanceM : null).toBe(2.1);
    for (const level of ['g', 'l1', 'l2']) {
      for (const p of publicPlaces.filter((q) => q.properties.level === level)) {
        expect(reason(route('gate', p.properties.ref, ok)), p.properties.ref).toBe('no_route');
      }
    }
    // The ramp's clearance is 2.1 m, strictly above the height: 2.1 m itself is refused.
    expect(reason(route('gate', 'bay-b1-330a', car(2.1)))).toBe('no_route');
    expect(reason(route('gate', 'bay-b1-330a', car(2.5)))).toBe('no_route');
    expect(reason(route('gate', 'dock', car(2.5)))).toBe('route');
  });

  it('lets nobody in through the exit-only door, and everybody out', () => {
    const closed = { connectors: ['door-main', 'door-east'] };
    for (const to of ['toilets-g', 'shop-g-s01', 'lift-a-b1', 'shop-l2-s01']) {
      expect(reason(route('gate', to, WALK, { closed })), to).toBe('no_route');
    }
    const out = route('toilets-g', 'gate', WALK, { closed });
    expect(out.kind === 'route' ? out.changes.map((c) => c.ref) : []).toEqual(['door-exit']);
    // The door has steps outside it on purpose: no step-free way out with the others shut.
    expect(reason(route('toilets-g', 'gate', STEP_FREE, { closed }))).toBe('no_route');
    expect(reason(route('toilets-g', 'gate', STEP_FREE))).toBe('route');
  });

  it('shows the plant room to the organisation and never to the public', () => {
    expect(reason(route('gate', 'plant-room', WALK))).toBe('unknown_place');
    const own = route('gate', 'plant-room', WALK, { audience: 'all' });
    expect(own.kind === 'route' ? own.changes.map((c) => c.ref) : []).toEqual(['door-staff']);
  });
});
