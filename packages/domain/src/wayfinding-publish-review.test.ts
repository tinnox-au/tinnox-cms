import type { WayfindingMapV2, WayfindingPlaceV2 } from '@tinnox/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildWayfindingGraphV2 } from './wayfinding-graph-v2.ts';
import { findWayfindingRouteV2 } from './wayfinding-route-v2.ts';
import {
  wayfindingNoticeRefuses,
  wayfindingPublishReview,
  wayfindingReviewRefs,
  type WayfindingReviewClosure,
} from './wayfinding-publish-review.ts';
import {
  FRONT,
  hall,
  LIBRARY,
  LINES,
  POOL,
  SHOP,
  type Line,
} from './wayfinding-publish-review.test-support.ts';
import { gridSiteAtTheLimits } from './wayfinding-check-v2.test-support.ts';
import {
  box,
  buildingV2,
  checkedForTest,
  connectorV2,
  levelV2,
  mapV2,
  pathV2,
  placeV2,
  type Metres,
} from './wayfinding-v2.test-support.ts';
import { WORKED_TEST_TIMEOUT_MS, workedMs } from './worked-ms.test-support.ts';

const NO_WORK = { ways: 0, closures: 0, lines: 0 };
const NOW = Date.parse('2027-01-01T00:00:00Z');
const day = (n: number) => NOW + n * 86_400_000;
const closing = (from: number, until: number, ...pathRefs: Line[]): WayfindingReviewClosure => ({
  startsAt: day(from),
  endsAt: day(until),
  pathRefs,
  connectorRefs: [],
});
const review = (
  next: WayfindingMapV2,
  before: WayfindingMapV2 | null,
  closures: readonly WayfindingReviewClosure[] = [],
) => {
  const nextMap = checkedForTest(next);
  const found = wayfindingPublishReview(
    nextMap,
    before === null ? null : checkedForTest(before),
    closures,
    NOW,
  );
  return {
    ...found,
    walks: found.walks.map((n) => nextMap.map.paths.features[n]?.properties.ref),
    connectors: found.connectors.map((n) => nextMap.map.connectors.features[n]?.properties.ref),
    pool: found.emergency.find(({ ref }) => ref === 'pool'),
  };
};
const path = (map: WayfindingMapV2, ref: string) => {
  const found = map.paths.features.find(({ properties }) => properties.ref === ref);
  if (found === undefined) throw new Error(`no path ${ref}`);
  return found;
};
const connector = (map: WayfindingMapV2, ref: string) => {
  const found = map.connectors.features.find(({ properties }) => properties.ref === ref);
  if (found === undefined) throw new Error(`no connector ${ref}`);
  return found;
};

describe('what a publish makes newly free of steps', () => {
  it('asks nothing of the same map again, however its features are listed or named', () => {
    const next = hall();
    next.paths.features.reverse();
    path(next, 'direct').geometry.coordinates.reverse();
    path(next, 'end').properties.ref = 'other';
    path(next, 'hall').properties.name = 'Main hall';
    expect(review(next, hall())).toMatchObject({ walks: [], connectors: [], emergency: [] });
  });

  it('asks nothing of a split walk, and asks of one that leaves the line it had', () => {
    const split = hall({
      without: ['direct'],
      also: [
        pathV2(
          'g',
          [
            [40, 0],
            [55, 0],
          ],
          { ref: 'direct' },
        ),
        pathV2(
          'g',
          [
            [55, 0],
            [80, 0],
          ],
          { ref: null },
        ),
      ],
    });
    expect(review(split, hall()).walks).toEqual([]);
    const bent = hall({
      without: ['direct'],
      also: [
        pathV2(
          'g',
          [
            [40, 0],
            [60, 1],
            [80, 0],
          ],
          { ref: 'direct' },
        ),
      ],
    });
    expect(review(bent, hall()).walks).toEqual(['direct']);
  });

  it('takes 2 cm for the rounding of a stored position, and 3 cm for a move', () => {
    const bent = (north: number) =>
      hall({
        without: ['direct'],
        also: [
          pathV2(
            'g',
            [
              [40, 0],
              [60, north],
              [80, 0],
            ],
            { ref: 'direct' },
          ),
        ],
      });
    expect(review(bent(0.01), hall()).walks).toEqual([]);
    expect(review(bent(0.03), hall()).walks).toEqual(['direct']);
  });

  it('asks of a mark just set, of a walk newly shown and of one without a reference', () => {
    expect(review(hall(), hall({ steps: ['direct'] })).walks).toEqual(['direct']);
    expect(review(hall(), hall({ without: ['round'] })).walks).toEqual(['round']);
    const also = pathV2('g', [
      [0, 0],
      [0, -20],
    ]);
    expect(review(hall({ also: [also] }), hall()).walks).toEqual([null]);
  });

  it('asks of a door that is newly free of steps', () => {
    const withDoor = (stepFree: boolean) => {
      const map = hall();
      map.buildings.features.push(buildingV2('house', box(-50, -50, 200, 200)));
      for (const { properties } of map.levels.features) properties.building = 'house';
      map.levels.features.push(levelV2('yard', 0, box(-50, -50, 200, 200), { outdoor: true }));
      map.paths.features.push(pathV2('yard', LINES.hall, { ref: 'yard-walk' }));
      map.connectors.features.push(
        connectorV2(
          'door',
          'entrance',
          [
            ['g', [0, 0]],
            ['yard', [0, 0]],
          ],
          { step_free: stepFree },
        ),
      );
      return map;
    };
    expect(review(withDoor(true), withDoor(false))).toMatchObject({
      walks: [],
      connectors: ['door'],
    });
    expect(review(withDoor(true), withDoor(true)).connectors).toEqual([]);
  });

  it('asks of a walk opened to people that only vehicles had, and never of one not step-free', () => {
    const before = hall();
    path(before, 'round').properties.modes = 'vehicle';
    expect(review(hall(), before).walks).toEqual(['round']);
    expect(review(hall({ steps: ['round'] }), hall({ without: ['round'] })).walks).toEqual([]);
  });

  it('does not take a walk on another level for the same one', () => {
    const next = hall({ also: [pathV2('l1', LINES.direct, { ref: 'above' })] });
    expect(review(next, hall()).walks).toEqual(['above']);
  });

  it('asks of all that is step-free on a first publish', () => {
    expect(review(hall(), null)).toMatchObject({
      walks: ['hall', 'direct', 'round', 'end', 'upper'],
      connectors: ['lift'],
    });
  });

  it.each([
    ['its mark', (map: WayfindingMapV2) => (connector(map, 'lift').properties.step_free = false)],
    ['its kind', (map: WayfindingMapV2) => (connector(map, 'lift').properties.kind = 'ramp')],
    [
      'its direction',
      (map: WayfindingMapV2) => (connector(map, 'lift').properties.direction = 'forward'),
    ],
    [
      'a point',
      (map: WayfindingMapV2) => {
        connector(map, 'lift').geometry.coordinates = path(map, 'end').geometry.coordinates;
      },
    ],
  ])('asks of a lift that visitors had with another value of %s', (_what, change) => {
    const before = hall();
    change(before);
    expect(review(hall(), before).connectors).toEqual(['lift']);
  });

  it('asks of a ramp opened to people that only vehicles had', () => {
    const ramp = (modes: 'both' | 'vehicle') => {
      const map = hall();
      map.connectors.features.push(
        connectorV2(
          'side',
          'ramp',
          [
            ['g', [80, 0]],
            ['l1', [80, 0]],
          ],
          { modes },
        ),
      );
      return map;
    };
    expect(review(ramp('both'), ramp('vehicle')).connectors).toEqual(['side']);
    expect(review(ramp('vehicle'), hall()).connectors).toEqual([]);
  });

  it('never asks of stairs or an escalator, which no step-free route takes, whatever the mark', () => {
    const next = hall();
    connector(next, 'stairs').properties.step_free = true;
    expect(review(next, hall()).connectors).toEqual([]);
  });

  it('asks nothing of a lift that only has another reference', () => {
    const next = hall();
    connector(next, 'lift').properties.ref = 'lift-2';
    expect(review(next, hall()).connectors).toEqual([]);
  });
});

describe('the emergency places a publish names', () => {
  it('names one that is new, goes, gets another use, moves or changes its floor', () => {
    const at = (place: WayfindingPlaceV2) => hall({ places: [FRONT, SHOP, LIBRARY, place] });
    const none = hall({ places: [FRONT, SHOP, LIBRARY] });
    const changes = (next: WayfindingMapV2, before: WayfindingMapV2 | null) =>
      review(next, before).pool?.changes;
    expect(changes(hall(), none)).toEqual(['new']);
    expect(changes(hall(), null)).toEqual(['new']);
    expect(changes(none, hall())).toEqual(['gone']);
    expect(changes(at(placeV2('pool', 'g', 'first_aid', 'Pool', [90, 1])), hall())).toEqual([
      'use',
    ]);
    expect(changes(at(placeV2('pool', 'g', 'shop', 'Pool', [90, 1])), hall())).toEqual(['use']);
    expect(changes(hall(), at(placeV2('pool', 'g', 'shop', 'Pool', [90, 1])))).toEqual(['use']);
    // Across its corridor: the way still ends at the same point.
    expect(changes(at(placeV2('pool', 'g', 'aed', 'Pool', [90, -1])), hall())).toEqual(['moved']);
    expect(changes(at(placeV2('pool', 'l1', 'aed', 'Pool', [60, 1])), hall())).toContain('level');
  });

  it('names one when a way to it comes, goes or moves, and not when it only is cut in two', () => {
    expect(review(hall({ without: ['direct'] }), hall()).pool?.changes).toEqual(['way']);
    expect(review(hall(), hall({ without: ['direct'] })).pool?.changes).toEqual(['way']);
    // Nobody's quickest way goes round.
    expect(review(hall({ without: ['round'] }), hall()).emergency).toEqual([]);
    const split = hall({
      without: ['hall'],
      also: [
        pathV2(
          'g',
          [
            [0, 0],
            [30, 0],
          ],
          { ref: 'hall' },
        ),
        pathV2('g', [
          [30, 0],
          [40, 0],
        ]),
      ],
    });
    expect(review(split, hall()).emergency).toEqual([]);
  });

  it('names one when only the way without steps changes, or it takes another kind of lift', () => {
    expect(review(hall({ steps: ['direct'] }), hall()).pool?.changes).toEqual(['way']);
    const ramp = hall();
    connector(ramp, 'lift').properties.kind = 'ramp';
    expect(review(ramp, hall()).pool?.changes).toEqual(['way']);
  });

  it('names every one when the entrances differ, or no place is on both maps', () => {
    const side = placeV2('side', 'g', 'gate', 'Side', [40, 1]);
    const more = hall({ places: [FRONT, SHOP, LIBRARY, POOL, side] });
    expect(review(more, hall()).pool?.unsure).toBe('entrances');
    expect(review(hall(), more).pool?.unsure).toBe('entrances');
    const others = hall({
      places: [
        placeV2('shop2', 'g', 'shop', 'Shop', [20, 1]),
        placeV2('pool', 'g', 'aed', 'Pool', [90, 1]),
      ],
    });
    const shops = hall({ places: [SHOP, POOL] });
    expect(review(others, shops).pool?.unsure).toBe('entrances');
  });

  it('counts the places without a way to it, on foot and without steps', () => {
    const next = hall({ steps: ['end'] });
    path(next, 'hall').properties.oneway = 'all';
    path(next, 'end').properties.oneway = 'all';
    path(next, 'end').geometry.coordinates.reverse();
    next.places.features.push(placeV2('desk', 'g', 'information', 'Desk', [89.9, 1]));
    expect(review(next, hall()).pool?.without).toEqual({ walk: 4, stepFree: 4, of: 4 });
    expect(review(hall({ steps: ['end'] }), hall()).pool?.without).toEqual({
      walk: 0,
      stepFree: 3,
      of: 3,
    });
  });
});

describe('an emergency place without a way', () => {
  const cut = hall({
    without: ['end'],
    also: [
      pathV2(
        'g',
        [
          [85, 0],
          [90, 0],
        ],
        { ref: 'stub' },
      ),
    ],
  });

  it('says whether the way is lost, never was, or was missing before', () => {
    expect(review(cut, hall()).pool?.noWay).toBe('lost');
    expect(review(cut, null).pool?.noWay).toBe('never');
    expect(review(cut, cut).pool).toMatchObject({ noWay: 'before', changes: [] });
    expect(review(hall(), cut).pool?.noWay).toBeNull();
  });

  it('is not stuck when its use is corrected, and is when another use takes its way along', () => {
    const as = (kind: 'first_aid' | 'shop', map: WayfindingMapV2) => {
      const next = structuredClone(map);
      const pool = next.places.features.find(({ properties }) => properties.ref === 'pool');
      if (pool !== undefined) pool.properties.kind = kind;
      return next;
    };
    expect(review(as('first_aid', cut), cut).pool?.noWay).toBe('before');
    expect(review(as('shop', cut), cut).pool?.noWay).toBe('before');
    expect(review(as('shop', cut), hall()).pool?.noWay).toBe('lost');
    // A shop that becomes a defibrillator counts as new.
    expect(review(cut, as('shop', cut)).pool?.noWay).toBe('never');
    expect(review(cut, as('shop', hall())).pool?.noWay).toBe('lost');
  });

  it('is judged from the entrances, and never from another emergency place', () => {
    const beside = hall({
      without: ['end'],
      also: [
        pathV2(
          'g',
          [
            [85, 0],
            [90, 0],
          ],
          { ref: 'stub' },
        ),
      ],
      places: [
        FRONT,
        SHOP,
        POOL,
        placeV2('kit', 'g', 'first_aid', 'Kit', [86, 1]),
        placeV2('cafe', 'g', 'cafe', 'Cafe', [87, 1]),
      ],
    });
    expect(review(beside, hall()).pool?.noWay).toBe('lost');
  });

  it('without any entrance is judged from the largest group of other places', () => {
    const shops = [SHOP, placeV2('shop2', 'g', 'shop', 'Shop 2', [10, 1]), POOL];
    const kits = [86, 87, 88].map((x, n) =>
      placeV2(`kit${String(n)}`, 'g', 'first_aid', `Kit ${String(n)}`, [x, 1]),
    );
    const next = hall({
      without: ['end'],
      also: [
        pathV2(
          'g',
          [
            [85, 0],
            [90, 0],
          ],
          { ref: 'stub' },
        ),
      ],
      places: [...shops, ...kits],
    });
    expect(review(next, hall({ places: shops })).pool?.noWay).toBe('lost');
    expect(review(hall({ places: shops }), hall({ places: shops })).emergency).toEqual([]);
  });
});

describe('an emergency place without a way free of steps', () => {
  it('says it is lost, or was never there for one that is new, and whether it is the last', () => {
    const steps = hall({ steps: ['end'] });
    expect(review(steps, hall()).pool).toMatchObject({ noSteps: 'lost', lastOfKind: true });
    expect(review(steps, null).pool).toMatchObject({ noSteps: 'never', lastOfKind: true });
    // Visitors know it so: nothing to name.
    expect(review(steps, steps).emergency).toEqual([]);
    const other = placeV2('gym', 'g', 'aed', 'Gym', [30, 1]);
    const two = (map: WayfindingMapV2) => {
      map.places.features.push(other);
      return map;
    };
    expect(review(two(hall({ steps: ['end'] })), two(hall())).pool).toMatchObject({
      noSteps: 'lost',
      lastOfKind: false,
    });
  });

  it('is judged from the entrance: a shop that still has one does not count', () => {
    expect(review(hall({ steps: ['hall'] }), hall()).pool).toMatchObject({
      noWay: null,
      noSteps: 'lost',
    });
  });
});

describe('an emergency place whose every way is closed', () => {
  const oneWay = hall({ without: ['direct'] });
  const closed = (
    next: WayfindingMapV2,
    before: WayfindingMapV2 | null,
    ...closures: WayfindingReviewClosure[]
  ) => {
    const found = review(next, before, closures).pool?.closed ?? [];
    if (found === 'unsure') return found;
    return found.map(({ profile, from, until }) => [
      profile,
      from === null ? null : (from - NOW) / 86_400_000,
      (until - NOW) / 86_400_000,
    ]);
  };

  it('names it from the publish to the end of the closure, or for the time planned', () => {
    expect(closed(oneWay, hall(), closing(-1, 8, 'round'))).toEqual([['walk', null, 8]]);
    expect(closed(oneWay, hall(), closing(4, 8, 'round'))).toEqual([['walk', 4, 8]]);
    // The other way is still open.
    expect(closed(hall(), hall(), closing(-1, 8, 'round'))).toEqual([]);
    expect(closed(oneWay, hall(), closing(-3, -1, 'round'))).toEqual([]);
  });

  it('counts two closures together only while both are in force', () => {
    const [a, b] = [closing(1, 5, 'direct'), closing(3, 8, 'round')];
    // Today's map is cut off by the same two: nothing new.
    expect(closed(hall(), hall(), a, b)).toEqual([]);
    expect(closed(hall(), null, a, b)).toEqual([['walk', 3, 5]]);
    expect(closed(hall(), null, closing(1, 3, 'direct'), closing(3, 8, 'round'))).toEqual([]);
  });

  it('gives one line for periods that follow each other, and two for a gap', () => {
    const [first, second] = [closing(-1, 3, 'round'), closing(2, 6, 'round')];
    expect(closed(oneWay, hall(), first, second)).toEqual([['walk', null, 6]]);
    expect(closed(oneWay, hall(), closing(-1, 3, 'round'), closing(5, 6, 'round'))).toEqual([
      ['walk', null, 3],
      ['walk', 5, 6],
    ]);
  });

  it('leaves out what the closures cut off already, and a way that is gone for good', () => {
    expect(closed(oneWay, hall(), closing(-1, 8, 'end'))).toEqual([]);
    const gone = hall({
      without: ['end'],
      also: [
        pathV2(
          'g',
          [
            [85, 0],
            [90, 0],
          ],
          { ref: 'stub' },
        ),
      ],
    });
    expect(closed(gone, hall(), closing(-1, 8, 'round'))).toEqual([]);
  });

  it('is asked without steps as well, and once where nobody can walk there', () => {
    const steps = hall({ steps: ['direct'] });
    expect(closed(steps, hall(), closing(-1, 8, 'round'))).toEqual([['step_free', null, 8]]);
    expect(closed(oneWay, null, closing(-1, 8, 'round'))).toEqual([['walk', null, 8]]);
  });
});

describe('a review that would take too long', () => {
  it('names every emergency place, with what it could not tell, and still finds one without a way', () => {
    const before = checkedForTest(hall());
    const next = checkedForTest(hall({ without: ['round'] }));
    const asked = wayfindingPublishReview(next, before, [closing(-1, 8, 'round')], NOW, NO_WORK);
    // What the closures do could not be told: it is confirmed as one that may be cut off.
    expect(wayfindingReviewRefs(next, asked)).toMatchObject({ emergency: [], closedOff: ['pool'] });
    expect(asked.emergency).toEqual([
      expect.objectContaining({
        ref: 'pool',
        unsure: 'too_large',
        without: null,
        closed: 'unsure',
      }),
    ]);
    const cut = checkedForTest(
      hall({
        without: ['end'],
        also: [
          pathV2('g', [
            [85, 0],
            [90, 0],
          ]),
        ],
      }),
    );
    expect(wayfindingPublishReview(cut, before, [], NOW, NO_WORK).emergency[0]?.noWay).toBe('lost');
  });

  it('asks about each walk whose line it could not look at, and still knows one left as it was', () => {
    const next = hall();
    path(next, 'direct').geometry.coordinates.splice(1, 0, [
      ...path(next, 'round').geometry.coordinates[0]!,
    ]);
    const [now, before] = [checkedForTest(next), checkedForTest(hall())];
    expect(wayfindingPublishReview(now, before, [], NOW).walks).toEqual([]);
    const { walks } = wayfindingPublishReview(now, before, [], NOW, NO_WORK);
    expect(walks.map((n) => next.paths.features[n]?.properties.ref)).toEqual(['direct']);
  });

  /**
   * What a review may work. It is there to catch one that takes minutes: at most 5 seconds alone on
   * a Mac, twice that beside other tests, and up to about 16 on GitHub's machines.
   */
  const IN_TIME_MS = 30_000;
  // Maps a member may import on which the ways took minutes: none is among the largest.
  const site = (places: number, entrance: boolean, at: (n: number) => Metres, paths: Paths) =>
    mapV2({
      levels: [levelV2('g', 0, box(-9950, -9950, 9950, 9950), { outdoor: true })],
      places: Array.from({ length: places }, (_, n) =>
        placeV2(
          `p${String(n)}`,
          'g',
          n === 0 && entrance ? 'entrance' : n >= places - 20 ? 'aed' : 'shop',
          'Place',
          at(n),
        ),
      ),
      paths,
    });
  const line = (points: number, from: number, to: number, bend = 0) =>
    Array.from({ length: points }, (_, n): Metres => {
      const inside = n > 0 && n < points - 1;
      return [from + ((to - from) * n) / (points - 1), inside ? 0.2 * (n % 2) + bend : 0];
    });
  type Paths = WayfindingMapV2['paths']['features'];
  const SLOW: Record<string, (bend: number) => WayfindingMapV2> = {
    'a hall in 1,500 pieces of 60 points, listed from the entrance on': (bend) =>
      site(
        1_500,
        true,
        (n) => [n * 3 + 1.5, 3],
        Array.from({ length: 1_500 }, (_, n) => [
          pathV2('g', line(60, n * 3, n * 3 + 3, n === 7 ? bend : 0), { ref: `h${String(n)}` }),
          pathV2('g', [
            [n * 3, 0],
            [n * 3 + 1.5, 2.5],
          ]),
        ]).flat(),
      ),
    '7,200 one-way walks in a row, and no entrance': (bend) =>
      site(
        7_200,
        false,
        (n) => [n * 2.6 - 9_400, 1],
        Array.from({ length: 7_200 }, (_, n) =>
          pathV2('g', line(3, n * 2.6 - 9_401, n * 2.6 - 9_398.4, n === 7 ? bend : 0), {
            ref: `w${String(n)}`,
            oneway: 'all',
          }),
        ),
      ),
    'one walk of 80,000 points beside 9,000 places': (bend) =>
      site(9_000, true, (n) => [n * 2 - 9_000, 3], [
        pathV2('g', line(80_000, -9_100, 9_100, bend), { ref: 'long' }),
      ]),
    'twenty of 1,000 places beside one winding walk of 48,000 points': (bend) =>
      site(
        1_000,
        true,
        (n) => (n < 980 ? [-1 - n * 0.9, 1] : [1 + (n % 10) * 0.02, 0.3 + (n - 980) * 0.02]),
        [
          pathV2('g', line(2, -900, 0, 0), { ref: 'hall' }),
          pathV2(
            'g',
            Array.from({ length: 48_000 }, (_, n): Metres => {
              const [row, along] = [Math.floor(n / 120), n % 120];
              return n === 0
                ? [0, 0]
                : [2 + (row % 2 === 0 ? along : 119 - along) * 0.015, row * 0.015 - 0.8];
            }),
            { ref: 'coil' },
          ),
          pathV2('g', [
            [-900, 0],
            [-900, bend - 50],
          ]),
        ],
      ),
    'a hall of 90,000 points, a lift that changes its kind, and 1,300 places above it': (bend) =>
      mapV2({
        levels: [
          levelV2('g', 0, box(-9_950, -100, 9_950, 100)),
          levelV2('l1', 1, box(-9_950, -100, 9_950, 100)),
        ],
        places: [
          placeV2('front', 'g', 'entrance', 'Front', [-4_500, 1]),
          ...Array.from({ length: 1_300 }, (_, n) =>
            placeV2(`p${String(n)}`, 'l1', 'aed', 'P', [4_501 + (n % 400) * 0.1, 1 + n / 8_000]),
          ),
        ],
        paths: [
          pathV2('g', line(90_000, -4_500, 4_500), { ref: 'hall' }),
          pathV2('l1', line(2, 4_500, 4_550), { ref: 'up' }),
        ],
        connectors: [
          connectorV2('c', bend === 0 ? 'lift' : 'escalator', [
            ['g', [4_500, 0]],
            ['l1', [4_500, 0]],
          ]),
        ],
      }),
    '200 lifts of 30 floors, and no entrance': (bend) => {
      const floors = Array.from({ length: 30 }, (_, n) => `l${String(n)}`);
      return mapV2({
        levels: floors.map((ref, n) => levelV2(ref, n, box(-50, -50, 2_000, 50))),
        places: Array.from({ length: 42 }, (_, n) =>
          placeV2(`p${String(n)}`, floors[n % 30]!, n < 40 ? 'aed' : 'shop', 'P', [n * 8 + 1, 1]),
        ),
        paths: floors.flatMap((ref, floor) =>
          Array.from({ length: 199 }, (_, n) =>
            pathV2(ref, line(2, n * 8, n * 8 + 8), { ref: `w${String(floor)}-${String(n)}` }),
          ),
        ),
        connectors: Array.from({ length: 200 }, (_, n) =>
          connectorV2(
            `c${String(n)}`,
            n === 0 && bend !== 0 ? 'ramp' : 'lift',
            floors.map((ref) => [ref, [n * 8, 0]]),
          ),
        ),
      });
    },
  };
  it.each(Object.entries(SLOW))(
    'ends in time on %s, and finds a way to every place',
    (_, map) => {
      const [one, two] = [checkedForTest(map(0.5)), checkedForTest(map(0))];
      const started = workedMs();
      const closures = Array.from({ length: 50 }, (_, n) => ({
        startsAt: day(n),
        endsAt: day(100 + n),
        pathRefs: [`w0-${String(n)}`, `h${String(n)}`],
        connectorRefs: [],
      }));
      const { emergency } = wayfindingPublishReview(one, two, closures, NOW);
      expect(workedMs() - started).toBeLessThan(IN_TIME_MS);
      expect(emergency.every(({ noWay }) => noWay === null)).toBe(true);
    },
    4 * WORKED_TEST_TIMEOUT_MS,
  );

  it(
    'on a map with too many walks beside one another says at once that it cannot tell',
    () => {
      const crowded = (walks: number) =>
        checkedForTest(
          site(
            1_100,
            true,
            (n) => [(n % 100) / 100, 1 + n / 1_100],
            Array.from({ length: walks }, (_, n) =>
              pathV2('g', [
                [-5, n / 1_000],
                [5, n / 1_000],
              ]),
            ),
          ),
        );
      const [many, few] = [crowded(1_000), crowded(1)];
      for (const before of [null, few]) {
        const { emergency } = wayfindingPublishReview(many, before, [closing(-1, 8)], NOW);
        expect(emergency.map(({ noWay }) => noWay)).toEqual(Array(20).fill('unsure'));
        expect(emergency.every(wayfindingNoticeRefuses)).toBe(true);
      }
      // Such a map before: a place with a way is compared with nothing, one without has lost it.
      const cut = structuredClone(few.map) as WayfindingMapV2;
      const [last, apart] = [cut.places.features.at(-1)!, pathV2('g', line(2, 500, 510))];
      last.geometry.coordinates = apart.geometry.coordinates[0]!;
      cut.paths.features.push(apart);
      const after = wayfindingPublishReview(
        checkedForTest(cut),
        many,
        [closing(-1, 8)],
        NOW,
      ).emergency;
      expect(after.map(({ unsure }) => unsure)).toEqual(Array(20).fill('too_large'));
      expect(after.map(({ noWay }) => noWay)).toEqual([...Array<null>(19).fill(null), 'lost']);
      expect(after.map(({ closed }) => closed)).toEqual(Array(20).fill('unsure'));
      // One that goes is asked about, and one of another use refused like the rest, on such a map too.
      const [gone, shop] = [
        structuredClone(many.map),
        structuredClone(many.map),
      ] as WayfindingMapV2[];
      for (const map of [gone!, shop!]) {
        const { features } = map.places;
        map.places.features = features.filter(({ properties: { kind } }) => kind !== 'aed');
      }
      const those = (many.map as WayfindingMapV2).places.features.filter(
        ({ properties: { kind } }) => kind === 'aed',
      );
      shop!.places.features.push(...structuredClone(those));
      for (const { properties } of shop!.places.features.slice(-20)) properties.kind = 'shop';
      for (const before of [few, many]) {
        const of = (map: WayfindingMapV2) =>
          wayfindingPublishReview(checkedForTest(map), before, [closing(-1, 8)], NOW).emergency;
        expect(of(gone!).map(({ changes }) => changes)).toEqual(Array(20).fill(['gone']));
        expect(of(gone!).some(wayfindingNoticeRefuses)).toBe(false);
        expect(of(shop!).map(({ kind, noWay }) => [kind, noWay])).toEqual(
          Array(20).fill(['aed', 'unsure']),
        );
      }
    },
    WORKED_TEST_TIMEOUT_MS,
  );

  // The whole check in the API's worker may take 20 seconds; the rest of it takes about 3.
  it(
    'ends in time on the largest map, with every place an emergency one and 50 closures',
    () => {
      const largest = () => {
        const map = gridSiteAtTheLimits();
        map.places.features.forEach(({ properties }, n) => {
          properties.kind = n === 0 ? 'entrance' : 'aed';
        });
        map.paths.features.forEach(({ properties }, n) => {
          properties.ref = `p${String(n)}`;
        });
        return map;
      };
      const next = largest();
      next.paths.features.splice(10_000, 1);
      const [one, two] = [checkedForTest(next), checkedForTest(largest())];
      const closures = Array.from({ length: 50 }, (_, n) => ({
        startsAt: day(n),
        endsAt: day(100 + n),
        pathRefs: [`p${String(n * 7)}`, `p${String(n * 7 + 1)}`],
        connectorRefs: [],
      }));
      const started = workedMs();
      const { emergency } = wayfindingPublishReview(one, two, closures, NOW);
      expect(workedMs() - started).toBeLessThan(IN_TIME_MS);
      // Too large to compare: every one is named, and that is said.
      expect(emergency).toHaveLength(986);
      expect(new Set(emergency.map(({ unsure }) => unsure))).toEqual(new Set(['too_large']));
    },
    4 * WORKED_TEST_TIMEOUT_MS,
  );

  it('compares nothing where the ways of both maps are the same, on a map of any size', () => {
    const [next, before] = [hall(), checkedForTest(hall())];
    path(next, 'hall').properties.name = 'Main hall';
    expect(
      wayfindingPublishReview(checkedForTest(next), before, [], NOW, NO_WORK).emergency,
    ).toEqual([]);
  });
});

// Held to the route finder, one question at a time, on halls with any of the walks missing, with
// steps, one way or closed, with and without an entrance.
describe('the review, held to the route finder', () => {
  const lines = Object.keys(LINES) as Line[];
  const drawn = fc.record({
    without: fc.subarray(lines, { maxLength: 2 }),
    steps: fc.subarray(lines),
    oneway: fc.subarray(lines, { maxLength: 1 }),
    entrance: fc.boolean(),
    pool: fc.constantFrom('aed' as const, 'shop' as const, null),
  });
  const mapOf = (one: typeof drawn extends fc.Arbitrary<infer T> ? T : never) => {
    const map = hall({
      without: one.without,
      steps: one.steps,
      places: [
        ...(one.entrance ? [FRONT] : []),
        SHOP,
        LIBRARY,
        ...(one.pool === null ? [] : [placeV2('pool', 'g', one.pool, 'Pool', [90, 1])]),
      ],
      // The pool stands beside a path of its own when 'end' is not there.
      also: one.without.includes('end')
        ? [
            pathV2(
              'g',
              [
                [85, 0],
                [90, 0],
              ],
              { ref: 'stub' },
            ),
          ]
        : [],
    });
    for (const ref of one.oneway) {
      const found = map.paths.features.find(({ properties }) => properties.ref === ref);
      if (found !== undefined) found.properties.oneway = 'all';
    }
    return map;
  };
  const closure = fc
    .tuple(fc.integer({ min: -2, max: 4 }), fc.integer({ min: 1, max: 4 }), fc.subarray(lines))
    .map(([from, length, refs]) => closing(from, from + length, ...refs));

  it('says there is no way, no way without steps and a time without a way where it finds none', () => {
    fc.assert(
      fc.property(drawn, drawn, fc.array(closure, { maxLength: 3 }), (one, two, closures) => {
        fc.pre(one.entrance && two.entrance);
        const [next, before] = [mapOf(one), mapOf(two)];
        const [graph, old] = [next, before].map((map) =>
          buildWayfindingGraphV2(checkedForTest(map)),
        ) as [ReturnType<typeof buildWayfindingGraphV2>, ReturnType<typeof buildWayfindingGraphV2>];
        const goes = (on: typeof graph, kind: 'walk' | 'step_free', at?: number) => {
          const refs = closures
            .filter(({ startsAt, endsAt }) => at !== undefined && startsAt <= at && endsAt > at)
            .flatMap(({ pathRefs }) => pathRefs);
          return (
            findWayfindingRouteV2(on, {
              from: { kind: 'place', ref: 'front' },
              to: { kind: 'place', ref: 'pool' },
              profile: { kind },
              closed: { paths: refs },
            }).kind === 'route'
          );
        };
        const { pool } = review(next, before, closures);
        const known = two.pool === 'aed';
        if (one.pool === null || (one.pool === 'shop' && !known)) {
          expect(pool?.changes ?? ['gone']).toEqual(['gone']);
          return;
        }
        const wayNow = goes(old, 'walk');
        const expected = goes(graph, 'walk') ? null : wayNow ? 'lost' : known ? 'before' : 'never';
        expect(pool?.noWay ?? null).toBe(expected);
        const stepped = goes(graph, 'walk') && !goes(graph, 'step_free');
        expect(pool?.noSteps ?? null).toBe(
          !stepped || (known && !goes(old, 'step_free')) ? null : known ? 'lost' : 'never',
        );
        // Day by day, in the middle of each.
        const cut = pool?.closed ?? [];
        for (let n = 0; n < 9; n += 1) {
          const at = day(n) + 1;
          const said = (kind: 'walk' | 'step_free') =>
            cut !== 'unsure' &&
            cut.some((run) => run.profile === kind && (run.from ?? NOW) <= at && run.until > at);
          const lost = (kind: 'walk' | 'step_free') =>
            goes(graph, kind) && !goes(graph, kind, at) && (!known || goes(old, kind, at));
          expect(said('walk')).toBe(lost('walk'));
          expect(said('step_free')).toBe(lost('step_free') && !lost('walk'));
        }
      }),
      { numRuns: 500 },
    );
  });
});
