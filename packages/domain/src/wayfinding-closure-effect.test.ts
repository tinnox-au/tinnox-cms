import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { closureNeedsConfirmation, wayfindingClosureEffect } from './wayfinding-closure-effect.ts';
import { buildWayfindingGraphV2 } from './wayfinding-graph-v2.ts';
import { findWayfindingRouteV2, type WayfindingProfileV2 } from './wayfinding-route-v2.ts';
import {
  box,
  checkedForTest,
  connectorV2,
  levelV2,
  mapV2,
  pathV2,
  placeV2,
  type Metres,
} from './wayfinding-v2.test-support.ts';

// An invented hall of two floors. On the ground, in a row: the front entrance, a junction, the
// cafe, and at the far end the back entrance. The lift and the stairs stand at the junction and
// go up to the library.
//
//   front (0) ---west--- (20) ---mid--- cafe (40) ---east--- back (60)
//                         lift, stairs
//   first floor:         (20) ---upper--- library (40)
const hall = (extra: { kiosk?: boolean; entrances?: boolean } = {}) => {
  const kind = extra.entrances === false ? 'room' : 'entrance';
  return buildWayfindingGraphV2(
    checkedForTest(
      mapV2({
        levels: [levelV2('g', 0, box(-10, -10, 80, 10)), levelV2('l1', 1, box(-10, -10, 80, 10))],
        places: [
          placeV2('front', 'g', kind, 'Front', [0, 1]),
          placeV2('cafe', 'g', 'cafe', 'Cafe', [40, 1]),
          placeV2('back', 'g', kind, 'Back', [60, 1]),
          placeV2('library', 'l1', 'library', 'Library', [40, 1]),
          ...(extra.kiosk === true ? [placeV2('screen', 'l1', 'kiosk', 'Screen', [21, 1])] : []),
        ],
        paths: [
          pathV2(
            'g',
            [
              [0, 0],
              [20, 0],
            ],
            { ref: 'west' },
          ),
          pathV2(
            'g',
            [
              [20, 0],
              [40, 0],
            ],
            { ref: 'mid' },
          ),
          pathV2(
            'g',
            [
              [40, 0],
              [60, 0],
            ],
            { ref: 'east' },
          ),
          pathV2(
            'l1',
            [
              [20, 0],
              [40, 0],
            ],
            { ref: 'upper' },
          ),
        ],
        connectors: [
          connectorV2('lift', 'lift', [
            ['g', [20, 0]],
            ['l1', [20, 0]],
          ]),
          connectorV2('stairs', 'stairs', [
            ['g', [20, 0]],
            ['l1', [20, 0]],
          ]),
        ],
      }),
    ),
  );
};
const loss = (effect: ReturnType<typeof wayfindingClosureEffect>, profile: string) =>
  effect?.losses.find((one) => one.profile === profile);

describe('what a closure cuts off', () => {
  it('a closed lift cuts the upper floor off without steps, and nothing on foot', () => {
    const effect = wayfindingClosureEffect(hall(), [], { connectors: ['lift'] });
    expect(effect?.starts).toEqual(['front', 'back']);
    expect(loss(effect, 'walk')).toEqual({
      profile: 'walk',
      served: 4,
      cutOff: [],
      from: [],
      noWayOut: [],
      outBy: [],
    });
    expect(loss(effect, 'step_free')).toEqual({
      profile: 'step_free',
      served: 4,
      cutOff: ['library'],
      from: [
        { start: 'front', lost: 1 },
        { start: 'back', lost: 1 },
      ],
      noWayOut: ['library'],
      outBy: [
        { exit: 'front', lost: 1 },
        { exit: 'back', lost: 1 },
      ],
    });
    expect(closureNeedsConfirmation(effect)).toBe(true);
  });

  it('counts what is closed together: the stairs after the lift take the last way up', () => {
    const both = wayfindingClosureEffect(hall(), [], { connectors: ['lift', 'stairs'] });
    expect(loss(both, 'walk')?.cutOff).toEqual(['library']);
  });

  it('says which start loses places when another still reaches them all', () => {
    const effect = wayfindingClosureEffect(hall(), [], { paths: ['east'] });
    // The back entrance stands on the closed path, so from there nothing is reached; the front
    // reaches all but the back entrance itself, and nobody else is left to reach the front.
    expect(loss(effect, 'walk')).toEqual({
      profile: 'walk',
      served: 4,
      cutOff: ['front', 'back'],
      from: [
        { start: 'back', lost: 3 },
        { start: 'front', lost: 1 },
      ],
      // Whoever stands at an entrance is at a way out, so none is counted among the places.
      noWayOut: [],
      outBy: [{ exit: 'back', lost: 2 }],
    });
  });

  // One entrance; the library above is reached by an escalator up and left by another down.
  const escalators = (screen = false) =>
    buildWayfindingGraphV2(
      checkedForTest(
        mapV2({
          levels: [levelV2('g', 0, box(-10, -10, 80, 10)), levelV2('l1', 1, box(-10, -10, 80, 10))],
          places: [
            placeV2('front', 'g', 'entrance', 'Front', [0, 1]),
            placeV2('library', 'l1', 'library', 'Library', [40, 1]),
            ...(screen ? [placeV2('screen', 'l1', 'kiosk', 'Screen', [30, 1])] : []),
          ],
          paths: [
            pathV2(
              'g',
              [
                [0, 0],
                [20, 0],
              ],
              { ref: 'west' },
            ),
            pathV2(
              'l1',
              [
                [20, 0],
                [40, 0],
              ],
              { ref: 'upper' },
            ),
          ],
          connectors: [
            connectorV2(
              'up',
              'escalator',
              [
                ['g', [20, 0]],
                ['l1', [20, 0]],
              ],
              { direction: 'forward' },
            ),
            connectorV2(
              'down',
              'escalator',
              [
                ['g', [20, 0]],
                ['l1', [20, 0]],
              ],
              { direction: 'backward' },
            ),
          ],
        }),
      ),
    );

  it('counts the ways back too: with the only way down closed, nobody upstairs gets out', () => {
    const effect = wayfindingClosureEffect(escalators(), [], { connectors: ['down'] });
    expect(loss(effect, 'walk')).toEqual({
      profile: 'walk',
      served: 1,
      cutOff: [],
      from: [],
      noWayOut: ['library'],
      outBy: [{ exit: 'front', lost: 1 }],
    });
    expect(closureNeedsConfirmation(effect)).toBe(true);
    // The way up alone: nobody new gets there, and whoever is there can leave.
    const up = loss(wayfindingClosureEffect(escalators(), [], { connectors: ['up'] }), 'walk');
    expect(up).toMatchObject({ cutOff: ['library'], noWayOut: [] });
  });

  it('takes an entrance for a way out, never a screen that stands upstairs', () => {
    const effect = wayfindingClosureEffect(escalators(true), ['screen'], { connectors: ['down'] });
    // Whoever stands at the screen has no way out either.
    expect(loss(effect, 'walk')?.noWayOut).toEqual(['library', 'screen']);
  });

  it('needs the confirmation when places are lost from one start only', () => {
    // The screen upstairs still reaches the library; the entrance does not.
    const effect = wayfindingClosureEffect(escalators(true), ['screen'], { connectors: ['up'] });
    expect(loss(effect, 'walk')).toMatchObject({
      cutOff: [],
      from: [{ start: 'front', lost: 1 }],
      noWayOut: [],
    });
    expect(closureNeedsConfirmation(effect)).toBe(true);
  });

  it('counts vehicles: a closed driveway cuts the car park off for them alone', () => {
    const graph = buildWayfindingGraphV2(
      checkedForTest(
        mapV2({
          levels: [levelV2('g', 0, box(-10, -30, 80, 30))],
          places: [
            placeV2('gate', 'g', 'gate', 'Gate', [0, 1]),
            placeV2('cars', 'g', 'parking', 'Car park', [40, 1]),
          ],
          paths: [
            pathV2(
              'g',
              [
                [0, 0],
                [40, 0],
              ],
              { ref: 'drive', modes: 'vehicle', step_free: false },
            ),
            pathV2(
              'g',
              [
                [0, 0],
                [20, 20],
                [40, 0],
              ],
              { ref: 'walkway' },
            ),
          ],
        }),
      ),
    );
    const effect = wayfindingClosureEffect(graph, [], { paths: ['drive'] });
    expect(loss(effect, 'walk')).toMatchObject({ cutOff: [], from: [], noWayOut: [] });
    expect(loss(effect, 'vehicle')).toMatchObject({ served: 1, cutOff: ['cars'] });
    expect(closureNeedsConfirmation(effect)).toBe(true);
  });

  // A gate and a dock with driveways between them, each under a bar of its own height (null: none).
  //
  //   in --- gate (0) ===== one driveway for each bar ===== dock (100) --- out
  const driveways = (bars: Readonly<Record<string, number | null>>) => {
    const drive = (ref: string, points: readonly Metres[], bar: number | null = null) =>
      pathV2('g', points, { ref, modes: 'vehicle', max_height_m: bar });
    return buildWayfindingGraphV2(
      checkedForTest(
        mapV2({
          levels: [levelV2('g', 0, box(-20, -80, 120, 80), { outdoor: true })],
          places: [
            placeV2('gate', 'g', 'gate', 'Gate', [0, 1]),
            placeV2('dock', 'g', 'dock', 'Dock', [100, 1]),
          ],
          paths: [
            drive('in', [
              [-10, 0],
              [0, 0],
            ]),
            ...Object.entries(bars).map(([ref, bar], n) =>
              drive(
                ref,
                [
                  [0, 0],
                  [50, n % 2 === 0 ? 30 + 10 * n : -30 - 10 * n],
                  [100, 0],
                ],
                bar,
              ),
            ),
            drive('out', [
              [100, 0],
              [110, 0],
            ]),
          ],
        }),
      ),
    );
  };
  const dockLost = {
    profile: 'vehicle',
    served: 1,
    cutOff: ['dock'],
    from: [{ start: 'gate', lost: 1 }],
    noWayOut: ['dock'],
    outBy: [{ exit: 'gate', lost: 1 }],
  };

  it('[B27.9] asks about vehicles of every height: a truck loses the dock while a car goes under the bar', () => {
    const graph = driveways({ high: null, low: 2 });
    const truck = (paths: string[]) =>
      findWayfindingRouteV2(graph, {
        from: { kind: 'place', ref: 'gate' },
        to: { kind: 'place', ref: 'dock' },
        profile: { kind: 'vehicle', heightM: 3 },
        closed: { paths },
      }).kind;
    expect([truck([]), truck(['high'])]).toEqual(['route', 'none']);
    const effect = wayfindingClosureEffect(graph, [], { paths: ['high'] });
    expect(effect?.losses).toEqual([dockLost]);
    expect(closureNeedsConfirmation(effect)).toBe(true);
    // With the low driveway closed instead, everything that came in still has the high one.
    expect(closureNeedsConfirmation(wayfindingClosureEffect(graph, [], { paths: ['low'] }))).toBe(
      false,
    );
  });

  it('asks about the heights between two bars, and takes a vehicle as tall as a bar for too tall', () => {
    // A car goes under the 2 m bar and nothing of 3.5 m or more ever came in: only a van between
    // the two loses the dock.
    const graph = driveways({ low: 2, mid: 3.5 });
    expect(wayfindingClosureEffect(graph, [], { paths: ['mid'] })?.losses).toEqual([dockLost]);
    // Whatever went under the 2 m bar goes under the other, so that closure takes nothing.
    expect(wayfindingClosureEffect(graph, [], { paths: ['low'] })?.losses).toEqual([
      { ...dockLost, cutOff: [], from: [], noWayOut: [], outBy: [] },
    ]);
    // A bar at the lowest vehicle's own height stops it: nothing gets in, so nothing is lost.
    const shut = driveways({ only: 1.5 });
    expect(wayfindingClosureEffect(shut, [], { paths: ['only'] })?.losses).toEqual([]);
  });

  it('starts from the screens’ places too, and never counts a kiosk as a place to go', () => {
    const effect = wayfindingClosureEffect(hall({ kiosk: true }), ['SCREEN', 'gone'], {
      paths: ['upper'],
    });
    expect(effect?.starts).toEqual(['front', 'back', 'screen']);
    expect(loss(effect, 'walk')).toMatchObject({ served: 4, cutOff: ['library'] });
  });

  it('needs no confirmation when nothing is lost, and always when nobody can say', () => {
    expect(
      closureNeedsConfirmation(wayfindingClosureEffect(hall(), [], { connectors: ['stairs'] })),
    ).toBe(false);
    const unknown = wayfindingClosureEffect(hall({ entrances: false }), [], { paths: ['mid'] });
    expect(unknown).toBeNull();
    expect(closureNeedsConfirmation(unknown)).toBe(true);
  });

  it('says it cannot say for a map with too many starts, instead of working for minutes', () => {
    const many = Array.from({ length: 2300 }, (_, n) =>
      placeV2(`e${n}`, 'g', 'entrance', `Entrance ${n}`, [(n % 60) + 0.01 * Math.floor(n / 60), 1]),
    );
    const graph = buildWayfindingGraphV2(
      checkedForTest(
        mapV2({
          levels: [levelV2('g', 0, box(-10, -10, 80, 10))],
          places: many,
          paths: [
            pathV2(
              'g',
              [
                [0, 0],
                [60, 0],
              ],
              { ref: 'only' },
            ),
          ],
        }),
      ),
    );
    expect(wayfindingClosureEffect(graph, [], { paths: ['only'] })).toBeNull();
  });

  it('says it cannot say for a map of very many places and paths, however few its entrances', () => {
    // 9,000 places beside 9,000 paths: finding each place's door is what takes the time there.
    const graph = buildWayfindingGraphV2(
      checkedForTest(
        mapV2({
          levels: [levelV2('g', 0, box(-10, -10, 420, 460))],
          places: Array.from({ length: 9000 }, (_, n) =>
            placeV2(`p${n}`, 'g', n === 0 ? 'entrance' : 'room', `Room ${n}`, [
              (n % 400) + 0.5,
              Math.floor(n / 400) + 0.5,
            ]),
          ),
          paths: Array.from({ length: 9000 }, (_, n) => {
            const [x, y] = [(n % 100) * 4, Math.floor(n / 100) * 5];
            return pathV2(
              'g',
              [
                [x, y],
                [x + 4, y],
              ],
              { ref: `w${n}` },
            );
          }),
        }),
      ),
    );
    const began = performance.now();
    expect(wayfindingClosureEffect(graph, [], { paths: ['w1'] })).toBeNull();
    expect(performance.now() - began).toBeLessThan(500);
  });

  it.each([
    // Kept: 1,001 paths of 2 m beside each of 1,000 places.
    ['paths beside every place', 1000, 1001, 2],
    // Measured: one path of 95,000 points beside each of 640 places.
    ['points of a path beside every place', 640, 1, 95_000],
  ])(
    'says it cannot say for a map crowded with %s',
    (_, places, paths, points) => {
      const graph = buildWayfindingGraphV2(
        checkedForTest(
          mapV2({
            levels: [levelV2('g', 0, box(-10, -10, 20, 20))],
            places: Array.from({ length: places }, (_none, n) =>
              placeV2(`p${n}`, 'g', n === 0 ? 'entrance' : 'room', `Room ${n}`, [1, 0.5]),
            ),
            paths: Array.from({ length: paths }, (_none, n) =>
              pathV2(
                'g',
                Array.from({ length: points }, (_point, at) => [
                  (2 * at) / (points - 1),
                  n / paths + (at % 2) * 0.01,
                ]),
                { ref: `w${n}` },
              ),
            ),
          }),
        ),
      );
      expect(wayfindingClosureEffect(graph, [], { paths: ['w0'] })).toBeNull();
    },
    30_000,
  );

  it('says it cannot say for many heights of bar where many paths are beside every place', () => {
    // Each of 302 ways of travelling looks four times at the 300 paths beside each of 400 places.
    const graph = buildWayfindingGraphV2(
      checkedForTest(
        mapV2({
          levels: [levelV2('g', 0, box(-10, -10, 20, 20))],
          places: Array.from({ length: 400 }, (_, n) =>
            placeV2(`p${n}`, 'g', n === 0 ? 'entrance' : 'room', `Room ${n}`, [1, 0.5]),
          ),
          paths: Array.from({ length: 300 }, (_, n) =>
            pathV2(
              'g',
              [
                [0, n / 300],
                [2, n / 300],
              ],
              { ref: `w${n}`, modes: 'both', max_height_m: 1.6 + n / 100 },
            ),
          ),
        }),
      ),
    );
    expect(wayfindingClosureEffect(graph, [], { paths: ['w0'] })).toBeNull();
  });

  it('says it cannot say for a map of very many heights of bar: each is a vehicle to ask about', () => {
    // 3,000 driveways from three gates. Under one height of bar they are four ways of travelling
    // to ask about; under a bar each of its own height, three thousand.
    const yard = (bar: (n: number) => number) =>
      buildWayfindingGraphV2(
        checkedForTest(
          mapV2({
            levels: [levelV2('g', 0, box(-10, -10, 420, 160), { outdoor: true })],
            places: [0, 1, 2].map((n) => placeV2(`gate${n}`, 'g', 'gate', `Gate ${n}`, [n, 1])),
            paths: Array.from({ length: 3000 }, (_, n) => {
              const [x, y] = [(n % 100) * 4, Math.floor(n / 100) * 5];
              return pathV2(
                'g',
                [
                  [x, y],
                  [x + 4, y],
                ],
                { ref: `w${n}`, modes: 'vehicle', max_height_m: bar(n) },
              );
            }),
          }),
        ),
      );
    const [one, many] = [yard(() => 2), yard((n) => 2 + n * 0.002)];
    expect(wayfindingClosureEffect(one, [], { paths: ['w1'] })).not.toBeNull();
    const began = performance.now();
    expect(wayfindingClosureEffect(many, [], { paths: ['w1'] })).toBeNull();
    expect(performance.now() - began).toBeLessThan(500);
  });

  it('leaves out a way of travelling the map does not serve', () => {
    const effect = wayfindingClosureEffect(hall(), [], { paths: ['mid'] });
    expect(effect?.losses.map((one) => one.profile)).toEqual(['walk', 'step_free']);
  });
});

// Yards drawn at random, to hold the effect to the route finder asked one pair of places at a
// time. Five junctions at the corners of a pentagon on one outdoor level; the paths are its sides
// and two diagonals from one corner, so none crosses another, each drawn or not, either way
// round, with its own modes, one-way rule, step_free and bar. A place of one of five kinds may
// stand beside each corner, and any of them may be a start the caller adds. A document has a
// path and a place at least.
const CORNERS: readonly Metres[] = [
  [0, 0],
  [100, 0],
  [130, 90],
  [50, 150],
  [-30, 90],
];
const SIDES = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [4, 0],
  [0, 2],
  [0, 3],
] as const;
const BARS = [null, null, 1.2, 2, 2.2, 3.5, 10] as const;
/** Vehicles chosen without looking at a map: under, as tall as, between and over the bars above. */
const HEIGHTS = [1.5, 1.9, 2, 2.1, 2.3, 3, 3.5, 4, 10] as const;

const yardArb = fc
  .record({
    paths: fc.array(
      fc.option(
        fc.record({
          modes: fc.constantFrom('vehicle', 'vehicle', 'both', 'walk'),
          oneway: fc.boolean(),
          turned: fc.boolean(),
          stepFree: fc.boolean(),
          bar: fc.constantFrom(...BARS),
        }),
        { nil: null, freq: 5 },
      ),
      { minLength: SIDES.length, maxLength: SIDES.length },
    ),
    places: fc.array(
      fc.option(
        fc.record({
          kind: fc.constantFrom('gate', 'entrance', 'dock', 'parking', 'kiosk'),
          added: fc.boolean(),
        }),
        { nil: null, freq: 4 },
      ),
      { minLength: CORNERS.length, maxLength: CORNERS.length },
    ),
    closed: fc.subarray(SIDES.map((_, n) => `p${n}`)),
  })
  .filter(
    ({ paths, places }) =>
      paths.some((path) => path !== null) && places.some((place) => place !== null),
  );

describe('what a closure cuts off, held to the route finder', () => {
  it('is, for each way of travelling and a vehicle of any height, what the routes between its places lose', () => {
    fc.assert(
      fc.property(yardArb, (yard) => {
        const places = yard.places.flatMap((place, n) =>
          place === null ? [] : [{ ...place, ref: `q${n}`, at: CORNERS[n] ?? [0, 0] }],
        );
        const graph = buildWayfindingGraphV2(
          checkedForTest(
            mapV2({
              levels: [levelV2('g', 0, box(-50, -20, 150, 170), { outdoor: true })],
              places: places.map(({ ref, kind, at: [x, y] }) =>
                placeV2(ref, 'g', kind, ref, [x, y + 1]),
              ),
              paths: yard.paths.flatMap((path, n) => {
                const [a, b] = SIDES[n] ?? [0, 1];
                const ends = [CORNERS[a] ?? [0, 0], CORNERS[b] ?? [0, 0]];
                return path === null
                  ? []
                  : [
                      pathV2('g', path.turned ? ends.reverse() : ends, {
                        ref: `p${n}`,
                        modes: path.modes,
                        oneway: !path.oneway ? 'no' : path.modes === 'walk' ? 'all' : 'vehicles',
                        step_free: path.stepFree,
                        max_height_m: path.bar,
                      }),
                    ];
              }),
            }),
          ),
        );
        const closed = { paths: yard.closed };
        const effect = wayfindingClosureEffect(
          graph,
          places.filter((place) => place.added).map((place) => place.ref),
          closed,
        );
        type Place = (typeof places)[number];
        const isEntrance = ({ kind }: Place) => kind === 'gate' || kind === 'entrance';
        const starts = places.filter((place) => isEntrance(place) || place.added);
        if (starts.length === 0) {
          expect(effect).toBeNull();
          return;
        }
        const entrances = starts.filter(isEntrance);
        const exits = entrances.length > 0 ? entrances : starts;
        const goals = places.filter((place) => place.kind !== 'kiosk');
        const leavers = places.filter((place) => !exits.includes(place));
        const asked = new Map<string, boolean>();
        const routed = (profile: WayfindingProfileV2, from: Place, to: Place, shut: boolean) => {
          const key = JSON.stringify([profile, from.ref, to.ref, shut]);
          const known = asked.get(key);
          if (known !== undefined) return known;
          const found =
            findWayfindingRouteV2(graph, {
              from: { kind: 'place', ref: from.ref },
              to: { kind: 'place', ref: to.ref },
              profile,
              closed: shut ? closed : undefined,
            }).kind === 'route';
          asked.set(key, found);
          return found;
        };
        const most = <T extends { lost: number }>(counts: T[]) =>
          counts.filter(({ lost }) => lost > 0).sort((a, b) => b.lost - a.lost);
        const losses = (['walk', 'step_free', 'vehicle'] as const).flatMap((kind) => {
          const profiles: WayfindingProfileV2[] =
            kind === 'vehicle' ? HEIGHTS.map((heightM) => ({ kind, heightM })) : [{ kind }];
          // Some one of the profiles: the same vehicle before the closure and after it.
          const some = (holds: (profile: WayfindingProfileV2) => boolean) => profiles.some(holds);
          const reached = (profile: WayfindingProfileV2, to: Place, shut: boolean) =>
            starts.some((from) => from !== to && routed(profile, from, to, shut));
          const leaves = (profile: WayfindingProfileV2, from: Place, shut: boolean) =>
            exits.some((exit) => routed(profile, from, exit, shut));
          const served = goals.filter((to) => some((profile) => reached(profile, to, false)));
          const hadOut = leavers.filter((from) => some((profile) => leaves(profile, from, false)));
          if (served.length + hadOut.length === 0) return [];
          const lostTo = (from: Place, to: Place) =>
            some((profile) => routed(profile, from, to, false) && !routed(profile, from, to, true));
          return [
            {
              profile: kind,
              served: served.length,
              cutOff: served
                .filter((to) =>
                  some((profile) => reached(profile, to, false) && !reached(profile, to, true)),
                )
                .map((place) => place.ref),
              from: most(
                starts.map((start) => ({
                  start: start.ref,
                  lost: goals.filter((to) => to !== start && lostTo(start, to)).length,
                })),
              ),
              noWayOut: hadOut
                .filter((from) =>
                  some((profile) => leaves(profile, from, false) && !leaves(profile, from, true)),
                )
                .map((place) => place.ref),
              outBy: most(
                exits.map((exit) => ({
                  exit: exit.ref,
                  lost: leavers.filter((from) => lostTo(from, exit)).length,
                })),
              ),
            },
          ];
        });
        expect(effect).toEqual({ starts: starts.map((start) => start.ref), losses });
      }),
      { numRuns: 1000 },
    );
  });
});
