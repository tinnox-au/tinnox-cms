import {
  WAYFINDING_FORMAT_V2,
  type WayfindingAreaKindV2,
  type WayfindingAreaV2,
  type WayfindingCategoryV2,
  type WayfindingConnectorKind,
  type WayfindingConnectorV2,
  type WayfindingCoordinate,
  type WayfindingLevelV2,
  type WayfindingMapV2,
  type WayfindingPathV2,
  type WayfindingPlaceKindV2,
  type WayfindingPlaceV2,
} from '@tinnox/contracts';
import { format, resolveConfig } from 'prettier';

// The demo shopping centre: a made-up building of five levels (a basement car park, three shop
// levels and the ground outside), as a format 2 map, generated so that a change is a change to
// the tables below and is read in review. Nothing here is real: the names, the street plan and
// the place (the origin of the stage 1A synthetic map in apps/wayfinding-web/dev-map, with the
// centre a few hundred metres east of it) are invented.
//
// Everything is laid out in METRES east and north of the origin from the tables below, and
// turned into coordinates in one place (`coordinate`), so a junction written twice is the same
// coordinate twice. Deterministic: no randomness, no clock.
//
// Decisions the format left open:
// - Each level's corridor is a rectangle loop; its junctions are every connector point on it,
//   the corners and the spurs (doors, the service corridor). Shops line the outside of the loop.
// - A shop's place is 1.5 m off the corridor's centre line, at its door; so is every other place
//   on a corridor. A path is straight between two junctions, so each has two points.
// - Outdoors the main entrance is reached from a one-way vehicle loop by a footpath; the car
//   park's footpath reaches the east entrance. The basement is entered by a vehicle-only ramp.
// - The staff door, the service corridor, the plant room and the paths to them are hidden. They
//   lie behind the north shops, off a gap in their row: no hidden path crosses, joins or runs
//   along a public one on a level (outside, the hidden spur ends on the service road), so no
//   public place has a hidden path as its nearest.
// - The exit-only west door has steps outside it ON PURPOSE: with the other two doors closed
//   there is no step-free way out, and the tests hold that.
// - Each shop level has a cross corridor at x = 380, in line with the main entrance and the
//   escalators, so the way across the centre is not round the ring.
// - References come from what a thing is and where: a shop's from its level and the id fixed
//   in the table (`shop-g-s03`), a path's from its stretch (`g-316_14-336_14`), a bay's or a
//   space's from its position. None is counted, so adding a shop or a junction renumbers nothing.
// - The four corners of each shop level are storage rooms, so that every shop's door is on its
//   own frontage and the nearest path to a place is the one in front of it. They are hidden: a
//   room called "Storage" is not one to show visitors (the checker's `sensitive_name_public`).

/** Metres east and north of the origin. */
export type Metres = readonly [east: number, north: number];

/** The invented origin: the one the synthetic map of dev-map is drawn about. */
const ORIGIN = { lon: 135, lat: -30 } as const;
const METRES_PER_LAT = 111_194.93;
const METRES_PER_LON = METRES_PER_LAT * Math.cos((30 * Math.PI) / 180);

const round7 = (value: number): number => Math.round(value * 1e7) / 1e7 + 0;

/** The coordinate of a point in metres, rounded to 7 decimals. */
export function coordinate([east, north]: Metres): WayfindingCoordinate {
  return [round7(ORIGIN.lon + east / METRES_PER_LON), round7(ORIGIN.lat + north / METRES_PER_LAT)];
}

/** The inverse of `coordinate`, for tests that measure in metres. */
export function metresOf(point: readonly [number, number]): Metres {
  return [(point[0] - ORIGIN.lon) * METRES_PER_LON, (point[1] - ORIGIN.lat) * METRES_PER_LAT];
}

// ---------------------------------------------------------------------------------------------
// The tables.

const BUILDING = { west: 300, south: 0, east: 460, north: 80 } as const;
/** The corridor's centre line, a rectangle loop; it is 6 m wide. */
const LOOP = { west: 316, south: 14, east: 444, north: 66 } as const;
const HALF_CORRIDOR = 3;
/** How far off the centre line a place at a door stands. */
const DOOR_OFFSET = 1.5;

const OUTSIDE = 'outside';
const SHOP_LEVELS = ['g', 'l1', 'l2'] as const;
export type ShopLevel = (typeof SHOP_LEVELS)[number];
type LevelRef = 'outside' | 'b1' | ShopLevel;

type ShopKind = 'shop' | 'food' | 'cafe';
type GapKind = 'main' | 'east' | 'exit' | 'service';
/** How a shop's logo is drawn (`logoSvg`): its letters, or one of two plain marks, or none. */
type Mark = 'letters' | 'cross' | 'wave' | 'none';
type Slot =
  | {
      readonly id: string;
      readonly width: number;
      readonly name: string;
      readonly category: WayfindingCategoryV2;
      readonly kind: ShopKind;
      readonly mark: Mark;
    }
  | { readonly width: number; readonly gap: GapKind };
const shop = (
  id: string,
  width: number,
  name: string,
  category: WayfindingCategoryV2,
  options: { kind?: ShopKind; mark?: Mark } = {},
): Slot => ({
  id,
  width,
  name,
  category,
  kind: options.kind ?? 'shop',
  mark: options.mark ?? 'letters',
});
const gap = (width: number, what: GapKind): Slot => ({ width, gap: what });

export interface Sides {
  readonly south: readonly Slot[];
  readonly north: readonly Slot[];
  readonly west: readonly Slot[];
  readonly east: readonly Slot[];
}

/**
 * Along each side: south and north from x = 313 eastward, west and east from y = 11 northward,
 * between the corner rooms. Every shop has an id fixed here ("s03": south, third when written),
 * which its reference and code are made of: inserting a shop or reordering them changes no
 * other shop's reference. The widths of a side add up to the stretch between the corner rooms.
 */
export const SHOPS: Record<ShopLevel, Sides> = {
  g: {
    south: [
      shop('s01', 28, 'Harlow & Finch', 'major'),
      shop('s03', 14, 'Sole Street', 'fashion'),
      shop('s04', 15, 'Bright Pharmacy', 'health', { mark: 'cross' }),
      gap(20, 'main'),
      shop('s05', 14, 'Wren & Willow Books', 'leisure'),
      shop('s06', 15, 'Bean Theory', 'food', { kind: 'cafe' }),
      shop('s07', 14, 'Juniper Optical', 'health'),
      shop('s08', 14, 'Saltbush Sports', 'leisure'),
    ],
    north: [
      shop('n01', 16, 'Volt Mobile', 'technology'),
      shop('n02', 16, 'Ochre Home & Garden', 'home'),
      shop('n03', 15, 'Orbit Toys', 'leisure'),
      shop('n04', 14, 'Quill & Ink Stationery', 'services', { mark: 'none' }),
      shop('n05', 14, 'Koto Sushi', 'food', { kind: 'food' }),
      gap(24, 'service'),
      shop('n08', 35, 'Greenway Market', 'major'),
    ],
    west: [
      shop('w01', 24, 'Tidewater Travel', 'services'),
      gap(10, 'exit'),
      shop('w02', 24, 'Bramble Florist', 'home', { mark: 'none' }),
    ],
    east: [
      shop('e01', 24, 'Cobble Lane Leather', 'fashion'),
      gap(10, 'east'),
      shop('e02', 24, 'Brillox Electronics', 'technology'),
    ],
  },
  l1: {
    south: [
      shop('s01', 16, 'Alder Outfitters', 'fashion'),
      shop('s02', 12, 'Pebble Pets', 'leisure'),
      shop('s03', 18, 'Moss & Cedar Skincare', 'health'),
      shop('s04', 18, 'Orchard Fresh Juice', 'food', { kind: 'food' }),
      shop('s05', 12, 'Ironbark Tools', 'home', { mark: 'none' }),
      shop('s06', 16, 'Linen & Lark', 'home'),
      shop('s07', 16, 'Sparrow Games', 'leisure'),
      shop('s08', 26, 'Quartz Watches', 'fashion'),
    ],
    north: [
      shop('n01', 14, 'Loom', 'fashion'),
      shop('n02', 14, 'Bellbird Baby', 'fashion'),
      shop('n03', 18, 'Rowan Menswear', 'fashion'),
      shop('n04', 16, 'Tansy Tea House', 'food', { kind: 'cafe' }),
      shop('n05', 14, 'Cinder Pizza Bar', 'food', { kind: 'food' }),
      shop('n06', 18, 'Mosaic Crafts', 'leisure'),
      shop('n07', 20, 'Pewter & Plum Homewares', 'home'),
      shop('n08', 20, 'Zephyr Cycles', 'leisure'),
    ],
    west: [
      shop('w01', 31, 'Ashgrove Department Store', 'major'),
      shop('w02', 27, "Gilly's Music", 'leisure'),
    ],
    east: [
      shop('e01', 27, 'Sunfern Beauty', 'health'),
      shop('e02', 31, 'Halcyon Cinemas', 'major'),
    ],
  },
  l2: {
    south: [
      shop('s01', 20, 'Delphine Dresses', 'fashion'),
      shop('s02', 14, 'Kite Hobby Shop', 'leisure'),
      shop('s03', 16, 'Bluegum Outdoors', 'leisure'),
      shop('s04', 16, 'Rivet Denim', 'fashion'),
      shop('s05', 14, 'Lumen Lighting', 'home'),
      shop('s06', 18, 'Gwindle Gifts', 'home'),
      shop('s07', 14, "Poppy's Pretzels", 'food', { kind: 'food' }),
      shop('s08', 22, 'Teal Tea Bar', 'food', { kind: 'cafe' }),
    ],
    north: [
      shop('n01', 14, 'Marigold Maternity', 'fashion'),
      shop('n02', 20, 'Basalt Bags', 'fashion'),
      shop('n03', 16, 'Quorra Spice Kitchen', 'food', { kind: 'food' }),
      shop('n04', 14, 'Opal Gym Wear', 'fashion'),
      shop('n05', 18, 'Skylark Sleep Shop', 'home'),
      shop('n06', 18, 'Gumnut Gifts', 'home', { mark: 'none' }),
      shop('n07', 14, 'Tidal Swim', 'fashion', { mark: 'wave' }),
      shop('n08', 20, 'Parlour Hair Studio', 'services'),
    ],
    west: [
      shop('w01', 24, 'Nook Cushions', 'home', { mark: 'none' }),
      shop('w02', 34, 'Ironwood Fitness', 'major'),
    ],
    east: [
      shop('e01', 34, 'Corvid Electronics Superstore', 'major'),
      shop('e02', 24, 'Mesa Grill', 'food', { kind: 'food' }),
    ],
  },
};

interface LevelSpec {
  readonly ref: LevelRef;
  readonly ordinal: number;
  readonly name: string;
  readonly short: string;
}
const LEVELS: readonly LevelSpec[] = [
  { ref: 'outside', ordinal: 0, name: 'Outside', short: 'Out' },
  { ref: 'b1', ordinal: -1, name: 'Car park', short: 'B1' },
  { ref: 'g', ordinal: 0, name: 'Ground', short: 'G' },
  { ref: 'l1', ordinal: 1, name: 'Level 1', short: 'L1' },
  { ref: 'l2', ordinal: 2, name: 'Level 2', short: 'L2' },
];

type Join = readonly [LevelRef, Metres];
interface ConnectorSpec {
  readonly ref: string;
  readonly kind: WayfindingConnectorKind;
  readonly name: string;
  /** From the lowest ordinal up. */
  readonly joins: readonly Join[];
  readonly props?: Partial<WayfindingConnectorV2['properties']>;
}

const stack = (levels: readonly LevelRef[], at: Metres): Join[] =>
  levels.map((level): Join => [level, at]);
const ALL_INDOOR: readonly LevelRef[] = ['b1', 'g', 'l1', 'l2'];
/**
 * Escalator pairs: up, and down 8 m along, between neighbouring levels. Named plainly, by a
 * letter and their way ("Escalator A up"): directions add the level they reach, so a name that
 * held it read twice ("Take Escalator down to Ground down to Ground").
 */
const ESCALATORS = [
  ['esc-bg', 'A', 'b1', 'g', 350],
  ['esc-gl1', 'B', 'g', 'l1', 380],
  ['esc-l1l2', 'C', 'l1', 'l2', 410],
] as const;

/** Vertical connectors sit on the corridor loop at the same spot on every level they serve. */
const CONNECTORS: readonly ConnectorSpec[] = [
  { ref: 'lift-a', kind: 'lift', name: 'Lift A', joins: stack(ALL_INDOOR, [336, 14]) },
  { ref: 'lift-b', kind: 'lift', name: 'Lift B', joins: stack(ALL_INDOOR, [436, 66]) },
  {
    ref: 'stairs-a',
    kind: 'stairs',
    name: 'Stairs A',
    joins: stack(ALL_INDOOR, [316, 25]),
    props: { step_free: false },
  },
  {
    ref: 'stairs-b',
    kind: 'stairs',
    name: 'Stairs B',
    joins: stack(ALL_INDOOR, [444, 55]),
    props: { step_free: false },
  },
  ...ESCALATORS.flatMap(([ref, letter, lower, upper, east]): ConnectorSpec[] => [
    {
      ref: `${ref}-up`,
      kind: 'escalator',
      name: `Escalator ${letter} up`,
      joins: stack([lower, upper], [east, 66]),
      props: { step_free: false, direction: 'forward' },
    },
    {
      ref: `${ref}-down`,
      kind: 'escalator',
      name: `Escalator ${letter} down`,
      joins: stack([lower, upper], [east + 8, 66]),
      props: { step_free: false, direction: 'backward' },
    },
  ]),
  {
    ref: 'door-main',
    kind: 'entrance',
    name: 'Main entrance',
    joins: [
      ['outside', [380, 0]],
      ['g', [380, 0]],
    ],
  },
  {
    ref: 'door-east',
    kind: 'entrance',
    name: 'East entrance',
    joins: [
      ['outside', [460, 40]],
      ['g', [460, 40]],
    ],
  },
  {
    // Exit only: listed from the ground to the outside, so `forward` is "out".
    ref: 'door-exit',
    kind: 'entrance',
    name: 'West exit (exit only)',
    joins: [
      ['g', [300, 40]],
      ['outside', [300, 40]],
    ],
    props: { direction: 'forward' },
  },
  {
    ref: 'ramp-b1',
    kind: 'ramp',
    name: 'Car park ramp',
    joins: [
      ['b1', [460, 25]],
      ['outside', [470, 25]],
    ],
    props: { modes: 'vehicle', max_height_m: 2.1 },
  },
  {
    ref: 'door-staff',
    kind: 'entrance',
    name: 'Staff door',
    joins: [
      ['outside', [400, 80]],
      ['g', [400, 80]],
    ],
    props: { audience: 'hidden' },
  },
];

/** Extra junctions on a level's loop, beside the connector points on it. */
const LOOP_JUNCTIONS: Partial<Record<LevelRef, readonly Metres[]>> = {
  g: [
    [444, 40],
    [316, 40],
  ],
  b1: [
    [316, 40],
    [444, 40],
    [444, 25],
  ],
};

/** The cross corridor of each shop level joins the loop here, in line with the main entrance. */
const CROSS_X = 380;
const CROSS_ENDS: readonly Metres[] = [
  [CROSS_X, LOOP.south],
  [CROSS_X, LOOP.north],
];

const BAY_SPACING_M = 10;

// ---------------------------------------------------------------------------------------------
// Builders.

type Corners = readonly Metres[];
type PathProps = Partial<WayfindingPathV2['properties']>;
const box = (west: number, south: number, east: number, north: number): Corners => [
  [west, south],
  [east, south],
  [east, north],
  [west, north],
];
const ringOf = (corners: Corners): WayfindingCoordinate[] => {
  const first = corners[0];
  if (first === undefined) throw new Error('a polygon needs corners');
  return [...corners, first].map(coordinate);
};
const pad = (n: number): string => String(n).padStart(2, '0');

/** The connector points on a level: what they are, and where they stand. */
function onLevel(level: LevelRef): { spec: ConnectorSpec; at: Metres }[] {
  return CONNECTORS.flatMap((spec) =>
    spec.joins.filter(([ref]) => ref === level).map(([, at]) => ({ spec, at })),
  );
}

class Builder {
  readonly areas: WayfindingAreaV2[] = [];
  readonly places: WayfindingPlaceV2[] = [];
  readonly paths: WayfindingPathV2[] = [];

  area(
    ref: string,
    level: LevelRef,
    kind: WayfindingAreaKindV2,
    name: string | null,
    rings: readonly Corners[],
    audience: 'public' | 'hidden' = 'public',
    category?: WayfindingCategoryV2,
  ): void {
    this.areas.push({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: rings.map(ringOf) },
      // A feature with no category leaves the member out: the format refuses null.
      properties: { ref, level, kind, name, audience, ...(category && { category }) },
    });
  }

  place(
    ref: string,
    level: LevelRef,
    kind: WayfindingPlaceKindV2,
    name: string,
    at: Metres,
    extra: {
      code?: string;
      audience?: 'public' | 'hidden';
      category?: WayfindingCategoryV2;
      logo?: string;
    } = {},
  ): void {
    this.places.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: coordinate(at) },
      properties: {
        ref,
        level,
        kind,
        name,
        code: extra.code ?? null,
        audience: extra.audience ?? 'public',
        ...(extra.category && { category: extra.category }),
        ...(extra.logo && { logo: extra.logo }),
      },
    });
  }

  /**
   * A path between two junctions. Its reference is its stretch: the level and the two ends in
   * metres, `g-316_14-336_14` (a minus sign is `m`, a decimal point `p`), so no other path's
   * reference changes when a junction or a shop is added.
   */
  path(level: LevelRef, from: Metres, to: Metres, props: PathProps = {}): void {
    const end = ([x, y]: Metres) => `${x}_${y}`.replaceAll('-', 'm').replaceAll('.', 'p');
    this.paths.push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: [coordinate(from), coordinate(to)] },
      properties: {
        ref: `${level}-${end(from)}-${end(to)}`,
        level,
        name: null,
        modes: 'walk',
        step_free: true,
        oneway: 'no',
        max_height_m: null,
        audience: 'public',
        ...props,
      },
    });
  }

  /** A chain of paths through `stops`, cut at every stop. */
  chain(level: LevelRef, stops: readonly Metres[], props: PathProps = {}): void {
    stops.forEach((from, i) => {
      const to = stops[i + 1];
      if (to !== undefined) this.path(level, from, to, props);
    });
  }

  /** The corridor loop, cut at the corners and at every junction given on it. */
  loop(level: LevelRef, junctions: readonly Metres[], props: PathProps): void {
    const { west, south, east, north } = LOOP;
    const sides: {
      from: Metres;
      to: Metres;
      on: (p: Metres) => boolean;
      along: 0 | 1;
    }[] = [
      { from: [west, south], to: [east, south], on: ([, y]) => y === south, along: 0 },
      { from: [east, south], to: [east, north], on: ([x]) => x === east, along: 1 },
      { from: [east, north], to: [west, north], on: ([, y]) => y === north, along: 0 },
      { from: [west, north], to: [west, south], on: ([x]) => x === west, along: 1 },
    ];
    for (const side of sides) {
      const [a, z] = [side.from[side.along], side.to[side.along]];
      const seen = new Set<string>();
      const inner = junctions
        .filter((p) => !seen.has(String(p)) && seen.add(String(p)))
        .filter(
          (p) => side.on(p) && p[side.along] > Math.min(a, z) && p[side.along] < Math.max(a, z),
        )
        .sort((p, q) => (p[side.along] - q[side.along]) * Math.sign(z - a));
      this.chain(level, [side.from, ...inner, side.to], props);
    }
  }
}

/**
 * Where a vertical connector's area and place lie, inside the loop, from its point on it. The
 * place is 1 m along from the junction, so that one path is nearest to it and not two.
 */
function insideLoop(at: Metres): { area: Corners; door: Metres } {
  const [x, y] = at;
  if (y === LOOP.south) return { area: box(x - 2, 17, x + 2, 21), door: [x + 1, y + DOOR_OFFSET] };
  if (y === LOOP.north) return { area: box(x - 2, 59, x + 2, 63), door: [x + 1, y - DOOR_OFFSET] };
  if (x === LOOP.west) return { area: box(319, y - 2, 323, y + 2), door: [x + DOOR_OFFSET, y + 1] };
  return { area: box(437, y - 2, 441, y + 2), door: [x - DOOR_OFFSET, y + 1] };
}

const AREA_KIND: Partial<Record<WayfindingConnectorKind, WayfindingAreaKindV2>> = {
  lift: 'lift',
  stairs: 'stairs',
  escalator: 'escalator',
};
const PLACE_KIND: Partial<Record<WayfindingConnectorKind, WayfindingPlaceKindV2>> = {
  lift: 'lift',
  stairs: 'stairs',
};
const GAP_NAME: Record<Exclude<GapKind, 'service'>, string> = {
  main: 'Main entrance lobby',
  east: 'East entrance lobby',
  exit: 'West exit lobby',
};

/** One band of shops along a side of the corridor. */
interface Band {
  readonly slots: readonly Slot[];
  readonly start: number;
  readonly rect: (from: number, to: number) => Corners;
  readonly door: (middle: number) => Metres;
}

/** The shops and the gaps of one shop level, side by side along the corridor. */
function shopsOf(b: Builder, level: ShopLevel, shops: Record<ShopLevel, Sides>): void {
  const code = level.toUpperCase();
  const south = LOOP.south - HALF_CORRIDOR;
  const north = LOOP.north + HALF_CORRIDOR;
  const west = LOOP.west - HALF_CORRIDOR;
  const east = LOOP.east + HALF_CORRIDOR;
  const bands: Band[] = [
    {
      slots: shops[level].south,
      start: west,
      rect: (a, z) => box(a, BUILDING.south, z, south),
      door: (m) => [m, LOOP.south - DOOR_OFFSET],
    },
    {
      slots: shops[level].north,
      start: west,
      rect: (a, z) => box(a, north, z, BUILDING.north),
      door: (m) => [m, LOOP.north + DOOR_OFFSET],
    },
    {
      slots: shops[level].west,
      start: south,
      rect: (a, z) => box(BUILDING.west, a, west, z),
      door: (m) => [LOOP.west - DOOR_OFFSET, m],
    },
    {
      slots: shops[level].east,
      start: south,
      rect: (a, z) => box(east, a, BUILDING.east, z),
      door: (m) => [LOOP.east + DOOR_OFFSET, m],
    },
  ];
  // The four corner rooms, where the bands of shops do not reach the corridor.
  const corners = {
    sw: box(BUILDING.west, BUILDING.south, west, south),
    se: box(east, BUILDING.south, BUILDING.east, south),
    nw: box(BUILDING.west, north, west, BUILDING.north),
    ne: box(east, north, BUILDING.east, BUILDING.north),
  };
  for (const [where, rect] of Object.entries(corners)) {
    b.area(`corner-${level}-${where}`, level, 'room', 'Storage', [rect], 'hidden');
  }
  for (const band of bands) {
    let cursor = band.start;
    for (const slot of band.slots) {
      const [from, to] = [cursor, cursor + slot.width];
      cursor = to;
      if ('gap' in slot) {
        if (slot.gap === 'service') {
          // The plant room and the way to it, behind the shops and off the public corridor.
          b.area(
            'plant-room',
            level,
            'room',
            'Plant room',
            [box(from, north, to, north + 7)],
            'hidden',
          );
          const middle = (from + to) / 2;
          b.area(
            'service-corridor',
            level,
            'corridor',
            'Service corridor',
            [box(middle - 2, north + 7, middle + 2, BUILDING.north)],
            'hidden',
          );
          b.place('plant-room', level, 'room', 'Plant Room', [middle, north + 4.5], {
            audience: 'hidden',
          });
        } else {
          b.area(`lobby-${slot.gap}`, level, 'lobby', GAP_NAME[slot.gap], [band.rect(from, to)]);
        }
        continue;
      }
      const ref = `shop-${level}-${slot.id}`;
      b.area(ref, level, 'shop', slot.name, [band.rect(from, to)], 'public', slot.category);
      b.place(ref, level, slot.kind, slot.name, band.door((from + to) / 2), {
        code: `${code}.${slot.id.toUpperCase()}`,
        category: slot.category,
        ...(slot.mark !== 'none' && { logo: logoRef(slot.name) }),
      });
    }
  }
}

/** Corridor, shops, services and paths of one of the three shop levels. */
function shopLevel(b: Builder, level: ShopLevel, shops: Record<ShopLevel, Sides>): void {
  const h = HALF_CORRIDOR;
  b.area(`corridor-${level}`, level, 'corridor', 'Corridor', [
    box(LOOP.west - h, LOOP.south - h, LOOP.east + h, LOOP.north + h),
    box(LOOP.west + h, LOOP.south + h, LOOP.east - h, LOOP.north - h),
  ]);
  shopsOf(b, level, shops);

  const services = { category: 'services' } as const;
  b.area(
    `toilets-${level}`,
    level,
    'toilet',
    'Toilets',
    [box(350, 17, 362, 27)],
    'public',
    'services',
  );
  b.place(`toilets-${level}`, level, 'toilet', 'Toilets', [356, 15.5], services);
  b.area(
    `toilets-acc-${level}`,
    level,
    'toilet',
    'Accessible toilet',
    [box(364, 17, 372, 27)],
    'public',
    'services',
  );
  b.place(
    `toilets-acc-${level}`,
    level,
    'accessible_toilet',
    'Accessible Toilet',
    [368, 15.5],
    services,
  );

  if (level === 'g') {
    b.place('info-g', 'g', 'information', 'Information Desk', [381.5, 8], services);
    b.place('atm-g-1', 'g', 'atm', 'ATM 1', [394, 15.5], services);
    b.place('atm-g-2', 'g', 'atm', 'ATM 2', [402, 15.5], services);
    b.place('aed-g', 'g', 'aed', 'Defibrillator (AED)', [420, 15.5]);
    b.place('first-aid-g', 'g', 'first_aid', 'First Aid', [428, 15.5], { category: 'health' });
    b.place('entrance-main', 'g', 'entrance', 'Main Entrance', [380, 1.5]);
    b.place('entrance-east', 'g', 'entrance', 'East Entrance', [458.5, 40]);
    b.place('entrance-exit', 'g', 'entrance', 'West Exit', [301.5, 40]);
  }
  if (level === 'l2') {
    b.area('food-court', 'l2', 'other', 'Food Court', [box(384, 17, 430, 45)], 'public', 'food');
    b.place('food-court', 'l2', 'food', 'Food Court', [400, 15.5], { category: 'food' });
  }

  // The cross corridor, in line with the main entrance; the loop is cut where it joins.
  b.area(`cross-${level}`, level, 'corridor', 'Cross corridor', [
    box(
      CROSS_X - HALF_CORRIDOR,
      LOOP.south + HALF_CORRIDOR,
      CROSS_X + HALF_CORRIDOR,
      LOOP.north - HALF_CORRIDOR,
    ),
  ]);
  const junctions = [
    ...onLevel(level).map((c) => c.at),
    ...CROSS_ENDS,
    ...(LOOP_JUNCTIONS[level] ?? []),
  ];
  b.loop(level, junctions, {});
  const [crossFrom, crossTo] = CROSS_ENDS;
  if (crossFrom !== undefined && crossTo !== undefined) {
    b.path(level, crossFrom, crossTo, { name: 'Cross corridor' });
  }
  // On the ground level, the spurs to the doors and the hidden way to the plant room.
  if (level === 'g') {
    b.path('g', [380, 14], [380, 0], { name: 'Main entrance' });
    b.path('g', [444, 40], [460, 40], { name: 'East entrance' });
    b.path('g', [316, 40], [300, 40], { name: 'West exit' });
    b.path('g', [400, 80], [400, 75], { name: 'Service corridor', audience: 'hidden' });
  }
}

/** The basement car park: a loop of aisles, a middle aisle and bays along it. */
function basement(b: Builder): void {
  b.area('car-park-b1', 'b1', 'parking', 'Car park B1', [box(302, 2, 458, 78)]);
  const aisle: PathProps = { modes: 'both', max_height_m: 2.4 };
  b.loop('b1', [...onLevel('b1').map((c) => c.at), ...(LOOP_JUNCTIONS.b1 ?? [])], aisle);
  b.path('b1', [316, 40], [444, 40], aisle);
  b.path('b1', [444, 25], [460, 25], { ...aisle, name: 'Ramp aisle' });
  let bay = 0;
  for (let x = 330; x <= 430; x += BAY_SPACING_M) {
    for (const y of [38.5, 41.5]) {
      bay += 1;
      b.place(`bay-b1-${x}${y < 40 ? 'a' : 'b'}`, 'b1', 'parking', `Bay B1-${pad(bay)}`, [x, y]);
    }
  }
  [322, 326, 330].forEach((x, i) => {
    const name = `Accessible bay B1-A${i + 1}`;
    b.place(`bay-b1-acc-${x}`, 'b1', 'accessible_parking', name, [x, 15.5]);
  });
}

/** The ground outside: roads, the car park, footpaths, the service road and the dock. */
function outside(b: Builder): void {
  const both: PathProps = { modes: 'both' };
  b.area('car-park', OUTSIDE, 'parking', 'Car park', [box(480, -115, 620, -60)]);
  b.area('forecourt', OUTSIDE, 'yard', 'Forecourt', [box(320, -45, 440, -15)]);
  b.area('service-yard', OUTSIDE, 'yard', 'Service yard', [box(390, 85, 570, 105)]);

  b.place('gate', OUTSIDE, 'gate', 'Main Gate', [240, -40]);
  b.chain(
    OUTSIDE,
    [
      [240, -40],
      [280, -40],
      [330, -40],
    ],
    { ...both, name: 'Approach road' },
  );
  // The one-way loop past the main entrance, drawn anticlockwise; a footpath joins it to the door.
  const loop: Metres[] = [
    [330, -40],
    [430, -40],
    [430, -20],
    [380, -20],
    [330, -20],
    [330, -40],
  ];
  b.chain(OUTSIDE, loop, { ...both, oneway: 'vehicles', name: 'Forecourt loop' });
  b.path(OUTSIDE, [380, -20], [380, 0], { name: 'Main entrance path' });
  // The ring road to the car park and the service road, the ramp's road and the footpaths.
  b.chain(
    OUTSIDE,
    [
      [430, -40],
      [470, -40],
      [490, -40],
      [520, -40],
      [560, -40],
    ],
    {
      ...both,
      name: 'Ring road',
    },
  );
  b.path(OUTSIDE, [470, -40], [470, 25], { modes: 'vehicle', name: 'Car park ramp road' });
  b.path(OUTSIDE, [520, -40], [520, -85], { ...both, name: 'Car park entry' });
  b.chain(
    OUTSIDE,
    [
      [490, -85],
      [520, -85],
      [610, -85],
    ],
    { ...both, name: 'Car park aisle' },
  );
  b.chain(
    OUTSIDE,
    [
      [490, -85],
      [490, -40],
      [490, 40],
    ],
    { name: 'Car park footpath' },
  );
  b.path(OUTSIDE, [490, 40], [460, 40], { name: 'East entrance path' });
  // The exit-only door's path: steps down to a footpath, then level to the approach road.
  b.path(OUTSIDE, [300, 40], [280, 40], { name: 'West exit steps', step_free: false });
  b.path(OUTSIDE, [280, 40], [280, -40], { name: 'West exit path' });
  b.chain(
    OUTSIDE,
    [
      [560, -40],
      [560, 95],
      [400, 95],
    ],
    { ...both, name: 'Service road' },
  );
  b.path(OUTSIDE, [400, 95], [400, 80], { name: 'Staff door path', audience: 'hidden' });

  b.place('dock', OUTSIDE, 'dock', 'Loading Dock', [401.5, 96.5]);
  // Accessible spaces by the footpath, then ordinary ones along both sides of the aisle.
  for (let i = 0; i < 6; i += 1) {
    const name = `Accessible space ${i + 1}`;
    b.place(`space-acc-${493 + 4 * i}`, OUTSIDE, 'accessible_parking', name, [493 + 4 * i, -83.5]);
  }
  for (let i = 0; i < 12; i += 1) {
    b.place(`space-${494 + 8 * i}s`, OUTSIDE, 'parking', `Space ${pad(i + 1)}`, [
      494 + 8 * i,
      -86.5,
    ]);
  }
  for (let i = 0; i < 11; i += 1) {
    const n = pad(i + 13);
    b.place(`space-${524 + 8 * i}n`, OUTSIDE, 'parking', `Space ${n}`, [524 + 8 * i, -83.5]);
  }
}

function connectorFeature(spec: ConnectorSpec): WayfindingConnectorV2 {
  return {
    type: 'Feature',
    geometry: { type: 'MultiPoint', coordinates: spec.joins.map(([, at]) => coordinate(at)) },
    properties: {
      ref: spec.ref,
      kind: spec.kind,
      name: spec.name,
      levels: spec.joins.map(([level]) => level),
      modes: 'walk',
      step_free: spec.kind === 'lift' || spec.kind === 'ramp' || spec.kind === 'entrance',
      direction: 'both',
      max_height_m: null,
      audience: 'public',
      ...spec.props,
    },
  };
}

function levelFeature(spec: LevelSpec): WayfindingLevelV2 {
  const outdoor = spec.ref === OUTSIDE;
  let corners = box(BUILDING.west, BUILDING.south, BUILDING.east, BUILDING.north);
  if (outdoor) corners = box(230, -140, 660, 120);
  if (spec.ref === 'b1') corners = box(300, 0, 475, 80);
  return {
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [ringOf(corners)] },
    properties: {
      ref: spec.ref,
      ordinal: spec.ordinal,
      name: spec.name,
      short_name: spec.short,
      building: outdoor ? null : 'centre',
      outdoor,
      audience: 'public',
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Logos: one small invented mark per shop, drawn here from its name, so that the tables above stay
// the only place a shop is written down. A logo is a square SVG of shapes and at most two letters
// of plain text, with no script, link, image, font file or style sheet: it is shown in an <img>.

/** The reference of a shop's logo: its name in lower case, in letters, digits and hyphens. */
export function logoRef(name: string): string {
  return name
    .toLowerCase()
    .replaceAll("'", '')
    .replaceAll('&', ' and ')
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-|-$/g, '');
}

/** Dark enough to hold white letters at 30 px. */
const LOGO_COLOURS = [
  '#5b3fc4',
  '#b4430c',
  '#0f766e',
  '#1d4ed8',
  '#be123c',
  '#4d7c0f',
  '#a16207',
  '#334155',
  '#0e7490',
  '#9d174d',
] as const;

/** One or two letters: the first two of a one-word name, else the first of the first two words. */
function lettersOf(name: string): string {
  const words = name.split(/[^A-Za-z0-9]+/).filter((w) => w !== '' && w !== 'Co');
  const [first = '?', second] = words;
  return second === undefined
    ? first.slice(0, 2)
    : `${first.slice(0, 1)}${second.slice(0, 1)}`.toUpperCase();
}

/** The SVG of one logo: a coloured shape and its letters, or a plain mark. */
export function logoSvg(name: string, mark: Exclude<Mark, 'none'> = 'letters'): string {
  const seed = [...name].reduce((sum, c) => sum + c.charCodeAt(0), 0);
  const colour = LOGO_COLOURS[seed % LOGO_COLOURS.length] ?? '#334155';
  const shapes = ['circle', 'square', 'diamond', 'hexagon', 'tab'] as const;
  // The plain marks fill a circle; letters sit in any shape.
  const shape = mark === 'letters' ? shapes[seed % shapes.length] : 'circle';
  const body = {
    circle: `<circle cx="32" cy="32" r="30" fill="${colour}"/>`,
    square: `<rect x="3" y="3" width="58" height="58" rx="12" fill="${colour}"/>`,
    diamond: `<polygon points="32,2 62,32 32,62 2,32" fill="${colour}"/>`,
    hexagon: `<polygon points="32,3 58,17.5 58,46.5 32,61 6,46.5 6,17.5" fill="${colour}"/>`,
    tab: `<rect x="3" y="12" width="58" height="40" rx="20" fill="${colour}"/>`,
  }[shape ?? 'circle'];
  let inside: string;
  if (mark === 'cross') {
    inside = '<path d="M26 14h12v12h12v12H38v12H26V38H14V26h12z" fill="#fff"/>';
  } else if (mark === 'wave') {
    inside =
      '<path d="M12 28q5-8 10 0t10 0t10 0t10 0M12 40q5-8 10 0t10 0t10 0t10 0" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"/>';
  } else {
    const letters = lettersOf(name);
    const size = letters.length > 1 ? 24 : 30;
    inside = `<text x="32" y="${32 + size * 0.36}" font-family="Helvetica,Arial,sans-serif" font-size="${size}" font-weight="700" text-anchor="middle" fill="#fff">${letters}</text>`;
  }
  const colourOf = mark === 'cross' ? '#0f766e' : mark === 'wave' ? '#1d4ed8' : colour;
  const filled = body.replace(colour, colourOf);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${filled}${inside}</svg>\n`;
}

/** Every logo of the shops, by reference: the files of dev-map-v2/logos. */
export function buildWayfindingDemoLogos(
  shops: Record<ShopLevel, Sides> = SHOPS,
): ReadonlyMap<string, string> {
  const logos = new Map<string, string>();
  for (const sides of Object.values(shops)) {
    for (const slot of [...sides.south, ...sides.north, ...sides.west, ...sides.east]) {
      if ('gap' in slot || slot.mark === 'none') continue;
      logos.set(logoRef(slot.name), logoSvg(slot.name, slot.mark));
    }
  }
  return logos;
}

/** The demo shopping centre as a format 2 document. */
export function buildWayfindingDemoSite(shops: Record<ShopLevel, Sides> = SHOPS): WayfindingMapV2 {
  const b = new Builder();
  outside(b);
  basement(b);
  for (const level of SHOP_LEVELS) shopLevel(b, level, shops);

  // Lifts, stairs and escalators are drawn on each level they serve.
  for (const level of ALL_INDOOR) {
    for (const { spec, at } of onLevel(level)) {
      const kind = AREA_KIND[spec.kind];
      if (kind === undefined) continue;
      const { area, door } = insideLoop(at);
      b.area(`${spec.ref}-${level}`, level, kind, spec.name, [area], 'public', 'services');
      const placeKind = PLACE_KIND[spec.kind];
      if (placeKind !== undefined) {
        b.place(`${spec.ref}-${level}`, level, placeKind, spec.name, door, {
          category: 'services',
        });
      }
    }
  }

  return {
    format: WAYFINDING_FORMAT_V2,
    levels: { type: 'FeatureCollection', features: LEVELS.map(levelFeature) },
    buildings: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: {
            type: 'Polygon',
            coordinates: [
              ringOf(box(BUILDING.west, BUILDING.south, BUILDING.east, BUILDING.north)),
            ],
          },
          properties: { ref: 'centre', name: 'Demo Shopping Centre', audience: 'public' },
        },
      ],
    },
    areas: { type: 'FeatureCollection', features: b.areas },
    places: { type: 'FeatureCollection', features: b.places },
    paths: { type: 'FeatureCollection', features: b.paths },
    connectors: { type: 'FeatureCollection', features: CONNECTORS.map(connectorFeature) },
  };
}

/**
 * The document as the committed file holds it: JSON through prettier with the repository's own
 * configuration for `file`, so that `npm run format:check` passes on what the script writes.
 */
export async function renderWayfindingDemoSite(
  map: WayfindingMapV2,
  file: string,
): Promise<string> {
  const options = (await resolveConfig(file)) ?? {};
  return format(JSON.stringify(map, null, 2), { ...options, parser: 'json', filepath: file });
}
