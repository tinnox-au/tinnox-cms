import { describe, expect, it } from 'vitest';
import { closureNeedsConfirmation, wayfindingClosureEffect } from './wayfinding-closure-effect.ts';
import { buildWayfindingGraphV2 } from './wayfinding-graph-v2.ts';
import {
  box,
  checkedForTest,
  connectorV2,
  levelV2,
  mapV2,
  pathV2,
  placeV2,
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

  it('leaves out a way of travelling the map does not serve', () => {
    const effect = wayfindingClosureEffect(hall(), [], { paths: ['mid'] });
    expect(effect?.losses.map((one) => one.profile)).toEqual(['walk', 'step_free']);
  });
});
