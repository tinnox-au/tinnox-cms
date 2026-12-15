// Maps for the tests of the format 2 checker: the sites at the format's limits, and the
// helpers that count a document. All of them INVENTED, in metres around the fixture origin of
// wayfinding.test-support.ts; no real map may enter the repository.
//
// A test-support file, so product code cannot import it.
import {
  measureWayfindingV2,
  type WayfindingMapV2,
  type WayfindingPathV2,
} from '@tinnox/contracts';
import { box, levelV2, mapV2, pathV2, placeV2, type Metres } from './wayfinding-v2.test-support.ts';

/** The features and coordinates of a document. */
export function sizeOf(map: WayfindingMapV2): { features: number; coordinates: number } {
  const { features, coordinates } = measureWayfindingV2(map);
  return { features, coordinates };
}

/** A sequence that looks random and is the same on every run (mulberry32). */
export function scatter(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** One outdoor level 20 km across, and one place at `place`, around `paths`. */
function siteOf(paths: WayfindingPathV2[], place: Metres): WayfindingMapV2 {
  return mapV2({
    levels: [
      levelV2('ground', 0, box(-9_950, -9_950, 9_950, 9_950), {
        name: 'Ground',
        short_name: 'G',
        outdoor: true,
      }),
    ],
    places: [placeV2('gate', 'ground', 'office', 'Gate Office', place)],
    paths,
  });
}

/**
 * A valid site at both limits of the format: exactly 20,000 features and 100,000 coordinates.
 * A street grid of 98 by 98 junctions 40 m apart on one outdoor level, every street between
 * two junctions a path of its own with three or four bends, for people and vehicles, and 987
 * places, each 3 m from a junction.
 */
export function gridSiteAtTheLimits(): WayfindingMapV2 {
  const [size, spacing, places] = [98, 40, 987];
  const corner = -(size - 1) * spacing * 0.5;
  const junction = (column: number, row: number): Metres => [
    corner + column * spacing,
    corner + row * spacing,
  ];
  const paths: WayfindingPathV2[] = [];
  // 19,012 streets; the first 3,948 have a fourth bend, which brings the coordinates to 100,000.
  const street = (from: Metres, to: Metres) => {
    const bends = paths.length < 3_948 ? 4 : 3;
    const points: Metres[] = [from];
    for (let bend = 1; bend <= bends; bend += 1) {
      const along = bend / (bends + 1);
      points.push([from[0] + along * (to[0] - from[0]), from[1] + along * (to[1] - from[1])]);
    }
    points.push(to);
    paths.push(pathV2('ground', points, { modes: 'both' }));
  };
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      if (column + 1 < size) street(junction(column, row), junction(column + 1, row));
      if (row + 1 < size) street(junction(column, row), junction(column, row + 1));
    }
  }
  const map = siteOf(paths, [corner + 3, corner + 3]);
  for (let n = 1; n < places; n += 1) {
    const [x, y] = junction(n % size, Math.floor(n / size) * 9);
    map.places.features.push(
      placeV2(`place-${n}`, 'ground', 'office', `Office ${n}`, [x + 3, y + 3]),
    );
  }
  return map;
}

/**
 * A hub: `spokes` paths that all start at one junction and run 7 to 9.8 km out, each with
 * three bends. A valid map: at 7 km the spokes of 19,990 are 2.2 m apart, further than the snap
 * distance, and nearer the hub nothing of them but the hub is a vertex. Stage 1A took 6.7 s for
 * a hub of its own size.
 */
export function hubSite(spokes: number): WayfindingMapV2 {
  const radii = [0, 7_000, 7_900, 8_800, 9_800];
  const paths = Array.from({ length: spokes }, (_, n) => {
    const angle = (2 * Math.PI * n) / spokes;
    return pathV2(
      'ground',
      radii.map((radius): Metres => [radius * Math.cos(angle), radius * Math.sin(angle)]),
    );
  });
  return siteOf(paths, [5_000, 1]);
}

/**
 * A hostile map: `count` paths of five vertices each, every vertex somewhere in a square
 * `spread` metres wide. With 1 m every vertex is within a metre of every other; with 19 km
 * every path crosses the whole site.
 */
export function scribbleSite(count: number, spread: number): WayfindingMapV2 {
  const next = scatter(20_261_215);
  const paths = Array.from({ length: count }, () =>
    pathV2(
      'ground',
      Array.from({ length: 5 }, (): Metres => [(next() - 0.5) * spread, (next() - 0.5) * spread]),
    ),
  );
  return siteOf(paths, [0, 0]);
}

/**
 * A map too crowded to check: 19,998 paths that each run the width of the site three times,
 * 0.9 m apart. No two of them touch, so nothing is wrong with it that is cheap to find; its
 * ends lie closer than the snap distance, which only the searches by distance would tell, and
 * those would have to walk over a million km of path to do it.
 */
export function crowdedSite(): WayfindingMapV2 {
  const paths = Array.from({ length: 19_998 }, (_, n) => {
    const south = -9_000 + n * 0.9;
    return pathV2(
      'ground',
      Array.from({ length: 4 }, (_unused, turn): Metres => [
        turn % 2 === 0 ? -9_500 : 9_500,
        south + turn * 0.1,
      ]),
    );
  });
  return siteOf(paths, [0, -9_000]);
}
