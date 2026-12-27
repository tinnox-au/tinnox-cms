import type { WayfindingCoordinate } from '@tinnox/contracts';
import type { CheckedWayfindingMap } from './wayfinding-checked.ts';
import { describeWayfindingRouteV2 } from './wayfinding-directions-v2.ts';
import { buildWayfindingGraphV2 } from './wayfinding-graph-v2.ts';
import { findWayfindingRouteV2 } from './wayfinding-route-v2.ts';
import { PLACE_V2, wayfindingV2Fixture } from './wayfinding-v2.test-support.ts';

/** Translate the whole invented site from 135° E to 135° W, keeping east and west the same way round. */
export function westernFixture() {
  const map = wayfindingV2Fixture();
  const shift = (point: WayfindingCoordinate) => {
    point[0] = Math.round((point[0] - 270) * 1e7) / 1e7;
  };
  for (const layer of [map.levels, map.buildings, map.areas]) {
    for (const { geometry } of layer.features) geometry.coordinates.flat().forEach(shift);
  }
  for (const { geometry } of map.places.features) shift(geometry.coordinates);
  for (const layer of [map.paths, map.connectors]) {
    for (const { geometry } of layer.features) geometry.coordinates.forEach(shift);
  }
  return map;
}

/** The walk through the front door and up the stairs, apart from its absolute coordinates. */
export function walkToRoom(checked: CheckedWayfindingMap) {
  const graph = buildWayfindingGraphV2(checked);
  const route = findWayfindingRouteV2(graph, {
    from: { kind: 'place', ref: PLACE_V2.parking },
    to: { kind: 'place', ref: PLACE_V2.room },
    profile: { kind: 'walk' },
  });
  if (route.kind !== 'route') throw new Error(`expected a route, got ${route.reason}`);
  return {
    lengthM: route.lengthM,
    timeS: route.timeS,
    legs: route.legs.map(({ level, pieces }) => ({
      level: level.ref,
      paths: pieces.map(({ path, forward }) => ({ path, forward })),
    })),
    connectors: route.changes.map(({ ref }) => ref),
    directions: describeWayfindingRouteV2(route, graph).map(({ kind, turn, side, text }) => ({
      kind,
      turn,
      side,
      text,
    })),
  };
}
