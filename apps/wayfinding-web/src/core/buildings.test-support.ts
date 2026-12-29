// Two invented buildings on either side of a courtyard. The same map for Node and the browser.
import type {
  WayfindingCoordinate,
  WayfindingMapV2,
  WayfindingPlaceKindV2,
} from '@tinnox/contracts';

const point = (x: number, y = 0): WayfindingCoordinate => [135 + x / 100000, -30 + y / 100000];
const outline = (left: number, right: number, bottom: number, top: number) => ({
  type: 'Polygon' as const,
  coordinates: [
    [
      point(left, bottom),
      point(right, bottom),
      point(right, top),
      point(left, top),
      point(left, bottom),
    ],
  ],
});

export function twoBuildings(): WayfindingMapV2 {
  const map: WayfindingMapV2 = {
    format: 2,
    buildings: { type: 'FeatureCollection', features: [] },
    levels: { type: 'FeatureCollection', features: [] },
    areas: { type: 'FeatureCollection', features: [] },
    paths: { type: 'FeatureCollection', features: [] },
    connectors: { type: 'FeatureCollection', features: [] },
    places: { type: 'FeatureCollection', features: [] },
  };
  const walk = { modes: 'walk', step_free: true, max_height_m: null, audience: 'public' } as const;
  function path(level: string, from: number, to: number) {
    map.paths.features.push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: [point(from), point(to)] },
      properties: { ...walk, level, ref: null, name: null, oneway: 'no' },
    });
  }
  function place(level: string, x: number, kind: WayfindingPlaceKindV2, name: string) {
    map.places.features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: point(x) },
      properties: { ref: level + '-' + kind, level, kind, name, code: null, audience: 'public' },
    });
  }
  function join(ref: string, kind: 'lift' | 'entrance', levels: string[], x: number) {
    map.connectors.features.push({
      type: 'Feature',
      geometry: { type: 'MultiPoint', coordinates: levels.map(() => point(x)) },
      properties: { ...walk, ref, kind, levels, name: null, direction: 'both' },
    });
  }

  map.levels.features.push({
    type: 'Feature',
    geometry: outline(-110, 110, -55, 55),
    properties: {
      ref: 'outside',
      name: 'Courtyard',
      short_name: 'Out',
      building: null,
      ordinal: 0,
      outdoor: true,
      audience: 'public',
    },
  });
  path('outside', -20, 20);
  for (const [building, name, side] of [
    ['west', 'West Building', -1],
    ['east', 'East Building', 1],
  ] as const) {
    const geometry = side < 0 ? outline(-100, -20, -32, 32) : outline(20, 100, -32, 32);
    map.buildings.features.push({
      type: 'Feature',
      geometry,
      properties: { ref: building, name, audience: 'public' },
    });
    const ground = building + '-g';
    const levels = [ground, building + '-1'];
    if (building === 'east') levels.push('east-2', 'roof');
    const door = side * 20;
    const lift = side * 60;
    levels.forEach((ref, ordinal) => {
      const roof = ref === 'roof';
      map.levels.features.push({
        type: 'Feature',
        geometry,
        properties: {
          building,
          ref,
          ordinal,
          outdoor: roof,
          audience: 'public',
          name: roof ? 'Roof deck' : ordinal === 0 ? 'Ground' : 'Level ' + ordinal,
          short_name: roof ? 'R' : ordinal === 0 ? 'G' : 'L' + ordinal,
        },
      });
      // The door and the lift meet path ends exactly, including on the courtyard side.
      path(ref, door, lift);
      path(ref, lift, side * 94);
    });
    join(building + '-door', 'entrance', ['outside', ground], door);
    join(building + '-lift', 'lift', levels, lift);
    place(ground, door, 'entrance', 'Entrance');
    place(ground, lift, 'lift', 'Lift');
    place(ground, side * 94, 'library', 'Library');
    place(building + '-1', side * 90, 'toilet', 'Toilets');
  }
  place('east-2', 28, 'office', 'Reception');
  place('roof', 90, 'cafe', 'Sky Café');
  return map;
}
