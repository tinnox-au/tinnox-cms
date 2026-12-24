import { describe, expect, it } from 'vitest';
import {
  boundsOf,
  boxCentre,
  circleRing,
  distanceBetweenM,
  heightNorthSouthM,
  levelBounds,
  levelOutlineBounds,
  mapBounds,
  pointInPolygon,
  recentreBounds,
  smallestAreaAt,
  widthEastWestM,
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

  it('leaves the dot out when fitting it would shrink the site to a speck', () => {
    const whole = boundsOf([at(0, 0), at(200, 100)]);
    // A visitor who opens the link in another suburb, 100 km away: the map stays on the site.
    expect(recentreBounds(null, at(100_000, 0), whole)).toEqual(whole);
    const route = [at(10, 0), at(50, 0)];
    expect(recentreBounds(route, at(100_000, 0), whole)).toEqual(boundsOf(route));
    // Ten times the size is the most: just inside is fitted, just outside is not.
    expect(recentreBounds(null, at(-1_900, 0), whole)).toEqual(
      boundsOf([at(-1_900, 0), at(200, 100)]),
    );
    expect(recentreBounds(null, at(-2_100, 0), whole)).toEqual(whole);
    // A route of a few metres counts as 50 m, so a dot a street away still comes into view.
    const short = [at(0, 0), at(5, 0)];
    expect(recentreBounds(short, at(300, 0), whole)).toEqual(boundsOf([...short, at(300, 0)]));
    expect(recentreBounds(short, at(600, 0), whole)).toEqual(boundsOf(short));
    // With nothing else to fit, the dot alone.
    expect(recentreBounds(null, at(100_000, 0), null)).toEqual(boundsOf([at(100_000, 0)]));
  });

  it('keeps a dot that is on the site, however short the route', () => {
    // A campus 2 km across, a route of 40 m between two chosen places, the visitor 660 m away
    // on the same campus: Recentre still brings the dot into view.
    const site = boundsOf([at(0, 0), at(2_000, 2_000)]);
    const route = [at(1_000, 1_000), at(1_040, 1_000)];
    const dot = at(1_700, 1_000);
    expect(recentreBounds(route, dot, site, site)).toEqual(boundsOf([...route, dot]));
    // The same when what is fitted without a route is one level's outline, smaller than the site.
    const level = boundsOf([at(900, 900), at(1_100, 1_100)]);
    expect(recentreBounds(route, dot, level, site)).toEqual(boundsOf([...route, dot]));
    // Off the site, the limit holds as before.
    expect(recentreBounds(route, at(1_000, 2_700), level, site)).toEqual(boundsOf(route));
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

describe('pointInPolygon', () => {
  const square = [at(0, 0), at(10, 0), at(10, 10), at(0, 10), at(0, 0)];
  const hole = [at(4, 4), at(6, 4), at(6, 6), at(4, 6), at(4, 4)];

  it('is true inside a ring and false outside it', () => {
    expect(pointInPolygon(at(5, 5), [square])).toBe(true);
    expect(pointInPolygon(at(0.1, 9.9), [square])).toBe(true);
    expect(pointInPolygon(at(11, 5), [square])).toBe(false);
    expect(pointInPolygon(at(5, -0.1), [square])).toBe(false);
  });

  it('counts a point in a hole as outside, and one between the hole and the edge as inside', () => {
    expect(pointInPolygon(at(5, 5), [square, hole])).toBe(false);
    expect(pointInPolygon(at(2, 5), [square, hole])).toBe(true);
  });

  it('takes a concave ring: a point in the notch of an L is outside', () => {
    const ell = [at(0, 0), at(10, 0), at(10, 4), at(4, 4), at(4, 10), at(0, 10), at(0, 0)];
    expect(pointInPolygon(at(2, 8), [ell])).toBe(true);
    expect(pointInPolygon(at(8, 8), [ell])).toBe(false);
  });

  it('is false for an empty polygon', () => {
    expect(pointInPolygon(at(0, 0), [])).toBe(false);
    expect(pointInPolygon(at(0, 0), [[]])).toBe(false);
  });
});

describe('the area a place lies in', () => {
  const centre = shoppingCentre();
  const placeOf = (ref: string) => {
    const found = centre.map.places.features.find(({ properties }) => properties.ref === ref);
    if (found === undefined) throw new Error(ref);
    return found;
  };

  const door = placeOf('shop-g-s01').geometry.coordinates;
  const notShops = new Set(['corridor', 'lobby', 'building']);

  it('finds the smallest area a point lies in, leaving out the kinds it is told to', () => {
    // The shop's place is its door, on the corridor.
    expect(smallestAreaAt(centre.map, 'g', door)?.properties.kind).toBe('corridor');
    const inside = boxCentre(
      centre.map.areas.features.find(({ properties }) => properties.ref === 'shop-g-s01')?.geometry
        .coordinates ?? [],
    );
    if (inside === null) throw new Error('no box');
    expect(smallestAreaAt(centre.map, 'g', inside, notShops)?.properties.ref).toBe('shop-g-s01');
  });

  it('takes the nearest area within a few metres when the point lies in none of the rest', () => {
    expect(smallestAreaAt(centre.map, 'g', door, notShops)).toBeNull();
    expect(smallestAreaAt(centre.map, 'g', door, notShops, 3)?.properties.ref).toBe('shop-g-s01');
    expect(smallestAreaAt(centre.map, 'g', door, notShops, 0.5)).toBeNull();
  });

  it('looks on the level it is given only', () => {
    expect(smallestAreaAt(centre.map, 'l2', door, notShops, 3)?.properties.level).toBe('l2');
    expect(smallestAreaAt(centre.map, 'no-such-level', door, notShops, 3)).toBeNull();
  });

  it('measures a polygon east to west in metres', () => {
    const square = [at(0, 0), at(14, 0), at(14, 9), at(0, 9), at(0, 0)];
    expect(widthEastWestM([square])).toBeCloseTo(14, 1);
    expect(widthEastWestM([])).toBe(0);
  });
});

describe("a level's outline", () => {
  const centre = shoppingCentre();

  it('is the box of the outline, reaching past what the level holds', () => {
    const outline = levelOutlineBounds(centre.map, 'G');
    const contents = levelBounds(centre.map, 'g');
    const level = centre.map.levels.features.find(({ properties }) => properties.ref === 'g');
    expect(outline).toEqual(boundsOf(level?.geometry.coordinates[0] ?? []));
    if (outline === null || contents === null) throw new Error('no box');
    expect(outline[0][0]).toBeLessThanOrEqual(contents[0][0]);
    expect(outline[1][0]).toBeGreaterThanOrEqual(contents[1][0]);
    expect(levelOutlineBounds(centre.map, 'no-such-level')).toBeNull();
  });

  it('measures a polygon south to north in metres', () => {
    expect(heightNorthSouthM([[at(0, 0), at(14, 0), at(14, 9), at(0, 9), at(0, 0)]])).toBeCloseTo(
      9,
      1,
    );
  });
});
