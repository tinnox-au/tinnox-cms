// An invented floor for what closures do to a screen and a kiosk (CMS-168), laid out so that every
// time can be worked out by hand: 72 m on foot is one minute (1.2 m/s), stairs take 15 s a level
// and a lift 36 s for one level. Every path has a reference, so every one can be closed.
//
//                 'long' 108 up, 144 along, 108 down = 360 m
//                 ┌───────────────────────────┐
//   'west' 144 m  │      'hall' 144 m, steps  │  'shop' 72 m
//   Gym ───────── Kiosk ───────────────────── ┼ ───────────── Shop, Desk; lift and stairs
//                 │                           │                    Level 1: 'upper' 72 m ── Office
//                 └───────────────────────────┘
//                 'back' 180 down, 144 along, 180 up = 504 m         Island: 'island', joined to nothing
//
// From the Kiosk, on foot and without steps ('hall' has steps in it):
//   Shop    hall + shop 216 m = 3 min               long + shop 432 m = 6 min; by 'back' 576 m = 8 min
//   Gym     144 m = 2 min                           the same
//   Office  180 s + stairs 15 s + 60 s = 4 min      360 s + lift 36 s + 60 s = 8 min
//   Middle  72 m along 'hall' = 1 min               no way: its door is on 'hall'
import type { WayfindingMapV2 } from '@tinnox/contracts';
import {
  box,
  connectorV2,
  levelV2,
  mapV2,
  pathV2,
  placeV2,
  type Metres,
} from './wayfinding-v2.test-support.ts';

type Place = WayfindingMapV2['places']['features'][number];

/** Defibrillators and the rest a test may put on the floor. */
export const MIDDLE = placeV2('middle', 'g', 'aed', 'Middle', [72, 2]);
export const GYM = placeV2('gym', 'g', 'aed', 'Gym', [-144, 2]);
export const DESK = placeV2('desk', 'g', 'aed', 'Desk', [216, -2]);
export const ISLAND = placeV2('island', 'g', 'aed', 'Island', [320, 100]);

export function closuresMap(...places: Place[]): WayfindingMapV2 {
  const outline = box(-200, -220, 420, 160);
  return mapV2({
    levels: [
      levelV2('g', 0, outline, { name: 'Ground', short_name: 'G' }),
      levelV2('l1', 1, outline, { name: 'Level 1', short_name: 'L1' }),
    ],
    places: [
      placeV2('kiosk', 'g', 'kiosk', 'Kiosk', [0, 0]),
      placeV2('shop', 'g', 'shop', 'Shop', [216, 2]),
      placeV2('office', 'l1', 'office', 'Office', [288, 2]),
      ...places,
    ],
    paths: [
      pathV2(
        'g',
        [
          [0, 0],
          [144, 0],
        ],
        { ref: 'hall', step_free: false },
      ),
      pathV2(
        'g',
        [
          [0, 0],
          [0, 108],
          [144, 108],
          [144, 0],
        ],
        { ref: 'long' },
      ),
      pathV2(
        'g',
        [
          [0, 0],
          [0, -180],
          [144, -180],
          [144, 0],
        ],
        { ref: 'back' },
      ),
      pathV2(
        'g',
        [
          [144, 0],
          [216, 0],
        ],
        { ref: 'shop' },
      ),
      pathV2(
        'g',
        [
          [0, 0],
          [-144, 0],
        ],
        { ref: 'west' },
      ),
      pathV2(
        'g',
        [
          [300, 100],
          [340, 100],
        ],
        { ref: 'island' },
      ),
      pathV2(
        'l1',
        [
          [216, 0],
          [288, 0],
        ],
        { ref: 'upper' },
      ),
    ],
    connectors: [
      connectorV2('lift', 'lift', [
        ['g', [216, 0]],
        ['l1', [216, 0]],
      ]),
      connectorV2('stairs', 'stairs', [
        ['g', [216, 0]],
        ['l1', [216, 0]],
      ]),
    ],
  });
}

/** The three defibrillators, and a way round to the Gym without steps: 541 m, 8 min. */
export function detourMap(): WayfindingMapV2 {
  const map = closuresMap(MIDDLE, GYM, DESK);
  const round = [
    [0, 0],
    [-60, -60],
    [-60, -190],
    [-190, -190],
    [-144, 0],
  ] as const;
  map.paths.features.push(pathV2('g', round, { ref: 'round' }));
  return map;
}

type Line = readonly [ref: string, step_free: boolean, points: readonly Metres[]];
const floor = (places: Place[], paths: readonly Line[]): WayfindingMapV2 =>
  mapV2({
    levels: [levelV2('g', 0, box(-200, -200, 200, 200), { name: 'Ground', short_name: 'G' })],
    places: [placeV2('kiosk', 'g', 'kiosk', 'Kiosk', [0, 0]), ...places],
    paths: paths.map(([ref, step_free, points]) => pathV2('g', points, { ref, step_free })),
  });

/**
 * A stair in three parts with a ramp beside it, 4 m to the north, that joins its top by a loop of
 * 300 m. The Landing's door is on the middle part, 25 s up the stair, and the ramp passes 2.5 m
 * from it, 26 s off. With 'up' closed the way to its own door goes round by the top: 340 s. The
 * Gym, where a test adds it, is 120 s off by 'west'.
 */
export const landingMap = (...places: Place[]): WayfindingMapV2 =>
  floor(
    [placeV2('landing', 'g', 'aed', 'Landing', [30, 1.5]), ...places],
    [
      [
        'west',
        true,
        [
          [0, 0],
          [-144, 0],
        ],
      ],
      [
        'up',
        false,
        [
          [0, 0],
          [20, 0],
        ],
      ],
      [
        'landing',
        false,
        [
          [20, 0],
          [40, 0],
        ],
      ],
      [
        'on',
        false,
        [
          [40, 0],
          [60, 0],
        ],
      ],
      [
        'ramp',
        true,
        [
          [0, 0],
          [4, 4],
          [56, 4],
          [60, 4],
          [60, 150],
          [70, 150],
          [70, 0],
          [60, 0],
        ],
      ],
    ],
  );

/**
 * The Gym is 144 m off by 'west', 120 s. The Study's door is at the end of 'corridor', 166 m or
 * 138 s; 'footpath' goes by 3 m from it, and stands in once the corridor is closed: 50 m, 42 s.
 */
export const studyMap = (): WayfindingMapV2 =>
  floor(
    [GYM, placeV2('study', 'g', 'aed', 'Study', [3, 50])],
    [
      [
        'west',
        true,
        [
          [0, 0],
          [-144, 0],
        ],
      ],
      [
        'footpath',
        true,
        [
          [0, 0],
          [0, 60],
        ],
      ],
      [
        'corridor',
        true,
        [
          [0, 0],
          [60, 0],
          [60, 50],
          [4, 50],
        ],
      ],
    ],
  );
