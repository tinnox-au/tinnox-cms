// The invented hall of the publish review's tests (./wayfinding-publish-review.ts), shared with the
// route's (apps/api/test/wayfinding-publish-confirms.integration.test.ts).
import type { WayfindingMapV2, WayfindingPlaceV2 } from '@tinnox/contracts';
import {
  box,
  connectorV2,
  levelV2,
  mapV2,
  pathV2,
  placeV2,
  type Metres,
} from './wayfinding-v2.test-support.ts';

export { pathV2, placeV2 };

// An invented hall. From the front door a hall runs east to a fork; two ways go on from there to
// the pool, 'direct' and 'round', and a lift and stairs at the fork go up to the library.
//
//                      ┌──── round ────┐ (y 20)
//   front ──hall── shop ── fork ─direct─ (80) ─end─ Pool (90)
//    (0)           (20)    (40)
//   Level 1:                (40) ──upper── Library (60)
type Paths = WayfindingMapV2['paths']['features'];
export const LINES = {
  hall: [
    [0, 0],
    [40, 0],
  ],
  direct: [
    [40, 0],
    [80, 0],
  ],
  round: [
    [40, 0],
    [40, 20],
    [80, 20],
    [80, 0],
  ],
  end: [
    [80, 0],
    [90, 0],
  ],
} as const satisfies Record<string, readonly Metres[]>;
export type Line = keyof typeof LINES;

export const POOL = placeV2('pool', 'g', 'aed', 'Pool', [90, 1]);
export const FRONT = placeV2('front', 'g', 'entrance', 'Front', [0, 1]);
export const SHOP = placeV2('shop', 'g', 'shop', 'Shop', [20, 1]);
export const LIBRARY = placeV2('library', 'l1', 'library', 'Library', [60, 1]);

interface Hall {
  readonly without?: readonly Line[];
  readonly steps?: readonly Line[];
  readonly places?: readonly WayfindingPlaceV2[];
  readonly also?: Paths;
}
export const hall = ({ without = [], steps = [], places, also = [] }: Hall = {}): WayfindingMapV2 =>
  mapV2({
    levels: [levelV2('g', 0, box(-50, -50, 200, 200)), levelV2('l1', 1, box(-50, -50, 200, 200))],
    places: [...(places ?? [FRONT, SHOP, LIBRARY, POOL])],
    paths: [
      ...(Object.keys(LINES) as Line[])
        .filter((ref) => !without.includes(ref))
        .map((ref) => pathV2('g', LINES[ref], { ref, step_free: !steps.includes(ref) })),
      pathV2(
        'l1',
        [
          [40, 0],
          [60, 0],
        ],
        { ref: 'upper' },
      ),
      ...also,
    ],
    connectors: [
      connectorV2('lift', 'lift', [
        ['g', [40, 0]],
        ['l1', [40, 0]],
      ]),
      connectorV2('stairs', 'stairs', [
        ['g', [40, 0]],
        ['l1', [40, 0]],
      ]),
    ],
  });

/**
 * The hall with a ring of closely meshed walks round 900 shops, each with some 1,500 walks at its
 * door: the checker lets it through, and the ways on it are too many to work out.
 */
export function crowdedHall(): WayfindingMapV2 {
  const [step, south] = [0.6, -60];
  const inRing = (x: number, y: number) => {
    const away = Math.hypot(x, y) * step;
    return away >= 14 && away <= 17;
  };
  const at = (x: number, y: number): [number, number] => [x * step, south + y * step];
  const across = Array.from({ length: 59 }, (_, n) => n - 29);
  const also = across
    .flatMap((x) => across.map((y) => [x, y] as const))
    .filter(([x, y]) => inRing(x, y))
    .flatMap(([x, y]) =>
      (
        [
          [x + 1, y],
          [x, y + 1],
        ] as const
      )
        .filter(([east, north]) => inRing(east, north))
        .map((to) => pathV2('g', [at(x, y), at(...to)], { step_free: false })),
    );
  also.push(pathV2('g', [[0, 0], at(0, 28)], { step_free: false }));
  const shops = Array.from({ length: 900 }, (_, n) =>
    placeV2(`s${String(n)}`, 'g', 'shop', `Shop ${String(n)}`, [(n % 30) / 100, south + n / 3_000]),
  );
  return hall({ places: [FRONT, SHOP, LIBRARY, POOL, ...shops], also });
}
