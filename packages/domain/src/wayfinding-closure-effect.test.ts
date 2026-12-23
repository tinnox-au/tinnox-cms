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
    expect(loss(effect, 'walk')).toEqual({ profile: 'walk', served: 4, cutOff: [], from: [] });
    expect(loss(effect, 'step_free')).toEqual({
      profile: 'step_free',
      served: 4,
      cutOff: ['library'],
      from: [
        { start: 'front', lost: 1 },
        { start: 'back', lost: 1 },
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
    });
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

  it('leaves out a way of travelling the map does not serve', () => {
    const effect = wayfindingClosureEffect(hall(), [], { paths: ['mid'] });
    expect(effect?.losses.map((one) => one.profile)).toEqual(['walk', 'step_free']);
  });
});
