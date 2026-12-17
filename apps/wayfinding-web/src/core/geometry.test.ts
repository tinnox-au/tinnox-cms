import { describe, expect, it } from 'vitest';
import {
  boundsOf,
  circleRing,
  distanceBetweenM,
  levelBounds,
  mapBounds,
  recentreBounds,
} from './geometry.ts';
import { at, devChecked, shoppingCentre } from './site.test-support.ts';

/** Metres between two nearby coordinates, by the test's own flat-earth sum. */
function metres(a: readonly [number, number], b: readonly [number, number]): number {
  const perLat = 111_194.93;
  const perLon = perLat * Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
  return Math.hypot((a[0] - b[0]) * perLon, (a[1] - b[1]) * perLat);
}

describe('boundsOf and mapBounds', () => {
  it('gives the west-south and east-north corners', () => {
    expect(boundsOf([at(10, -5), at(-20, 30), at(0, 0)])).toEqual([
      [at(-20, 0)[0], at(0, -5)[1]],
      [at(10, 0)[0], at(0, 30)[1]],
    ]);
  });

  it('is null with no points', () => {
    expect(boundsOf([])).toBeNull();
  });

  it('recentres on the route, or the whole map without one, and the dot with either', () => {
    const whole = boundsOf([at(0, 0), at(200, 100)]);
    const route = [at(10, 0), at(50, 0)];
    expect(recentreBounds(route, null, whole)).toEqual(boundsOf(route));
    expect(recentreBounds(null, null, whole)).toEqual(whole);
    // A dot off the map, with no route (off the map, arrived, waiting) and with one.
    expect(recentreBounds(null, at(-500, 300), whole)).toEqual(
      boundsOf([at(-500, 0), at(200, 300)]),
    );
    expect(recentreBounds(route, at(30, -40), whole)).toEqual(boundsOf([...route, at(30, -40)]));
    expect(recentreBounds(null, null, null)).toBeNull();
  });

  it('holds every path and place of the development map', () => {
    const map = devChecked().map;
    const bounds = mapBounds(map);
    if (bounds === null) throw new Error('expected bounds');
    const [[west, south], [east, north]] = bounds;
    const points = [
      ...map.paths.features.flatMap((path) => path.geometry.coordinates),
      ...map.places.features.map((place) => place.geometry.coordinates),
    ];
    for (const [lon, lat] of points) {
      expect(lon).toBeGreaterThanOrEqual(west);
      expect(lon).toBeLessThanOrEqual(east);
      expect(lat).toBeGreaterThanOrEqual(south);
      expect(lat).toBeLessThanOrEqual(north);
    }
    // The invented site, about 300 m across, around longitude 135, latitude -30.
    expect(metres([west, south], [east, north])).toBeLessThan(1000);
    expect(Math.abs(west - 135)).toBeLessThan(0.01);
    expect(Math.abs(south + 30)).toBeLessThan(0.01);
  });

  it('fits one level to what is on it, not to its outline', () => {
    const map = shoppingCentre().map;
    const ground = levelBounds(map, 'g');
    const whole = mapBounds(map);
    if (ground === null || whole === null) throw new Error('expected bounds');
    // The ground floor lies within the box of the whole site.
    expect(ground[0][0]).toBeGreaterThanOrEqual(whole[0][0]);
    expect(ground[1][1]).toBeLessThanOrEqual(whole[1][1]);
    // References compare as the map compares them, and a level with nothing on it has none.
    expect(levelBounds(map, 'G')).toEqual(ground);
    expect(levelBounds(map, 'no-such-level')).toBeNull();
  });
});

describe('distanceBetweenM', () => {
  it('is the flat-earth distance between two nearby coordinates', () => {
    expect(distanceBetweenM(at(0, 0), at(30, 40))).toBeCloseTo(50, 0);
    expect(distanceBetweenM(at(0, 0), at(0, 0))).toBe(0);
    expect(distanceBetweenM(at(-10, 5), at(10, 5))).toBeCloseTo(20, 0);
  });
});

describe('circleRing', () => {
  it('is a closed ring whose points lie the radius away from the centre', () => {
    const centre = at(0, 0);
    const ring = circleRing(centre, 25, 36);
    expect(ring).toHaveLength(37);
    expect(ring[36]).toEqual(ring[0]);
    for (const point of ring) expect(metres(centre, point)).toBeCloseTo(25, 0);
  });

  it('collapses to the centre for a radius that is not a positive number', () => {
    for (const radius of [0, -3, Number.NaN, Number.POSITIVE_INFINITY]) {
      for (const point of circleRing(at(0, 0), radius, 8)) expect(point).toEqual(at(0, 0));
    }
  });
});
