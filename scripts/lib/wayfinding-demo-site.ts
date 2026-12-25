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
// the place (the origin of the invented yard in apps/wayfinding-web/test-site/yard.json, with the
// centre a few hundred metres east of it) are invented.
//
// Everything is laid out in METRES east and north of the origin from the tables below, and
// turned into coordinates in one place (`coordinate`), so a junction written twice is the same
// coordinate twice. Deterministic: no randomness, no clock.
//
// Decisions the format left open:
// - A shop level is laid out as the approved mockup draws it (see `CELLS`): a concourse through
//   the middle, a row of deep shops each side, a cross corridor with the centre court where it
//   crosses the concourse, two anchor tenants as the largest blocks, and a service block (stairs,
//   lifts, toilets) in each row. Every piece of floor is an area; shops are inset a quarter of a
//   metre, so thin white lines show between them. The basement keeps the corridor loop below.
// - Paths run along the concourse and the cross corridor, with a short stub from the concourse to
//   each shop's frontage (to the middle of a major's block) and to each lift and stairs. A shop's
//   place is 1 m inside its frontage, at the middle of it; a major's is at the middle of its block.
// - Outdoors the main entrance is reached from a one-way vehicle loop by a footpath; the car
//   park's footpath reaches the east entrance. The basement is entered by a vehicle-only ramp.
// - The staff door, the service corridor, the plant room and the paths to them are hidden. They
//   lie behind the shop on the ground's north row that fronts the plant room, off the public paths.
// - The exit-only west door has steps outside it ON PURPOSE: with the other two doors closed
//   there is no step-free way out, and the tests hold that.
// - References come from what a thing is and where: a shop's from its level and the cell id fixed
//   in the table (`shop-g-s03`), a path's from its stretch (`g-316_14-336_14`), a bay's or a
//   space's from its position. None is counted, so changing a tenant renumbers nothing.

/** Metres east and north of the origin. */
export type Metres = readonly [east: number, north: number];

/** The invented origin: the one the yard of test-site/yard.json is drawn about. */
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
/** How far off the centre line a place at a door stands. */
const DOOR_OFFSET = 1.5;

const OUTSIDE = 'outside';
const SHOP_LEVELS = ['g', 'l1', 'l2'] as const;
export type ShopLevel = (typeof SHOP_LEVELS)[number];
type LevelRef = 'outside' | 'b1' | ShopLevel;

type ShopKind = 'shop' | 'food' | 'cafe';
/** How a shop's logo is drawn (`logoSvg`): its letters, or one of two plain marks, or none. */
type Mark = 'letters' | 'cross' | 'wave' | 'none';

/** Who trades in a cell of a row. */
export interface Tenant {
  readonly name: string;
  readonly category: WayfindingCategoryV2;
  readonly kind: ShopKind;
  readonly mark: Mark;
}
const tenant = (
  name: string,
  category: WayfindingCategoryV2,
  options: { kind?: ShopKind; mark?: Mark } = {},
): Tenant => ({ name, category, kind: options.kind ?? 'shop', mark: options.mark ?? 'letters' });

/**
 * The floor plan of every shop level, as the approved mockup draws it: a concourse through the
 * middle (y 32 to 48), a row of deep shops on each side of it (south 0 to 32, north 48 to 80),
 * the cross corridor at x = 380 (the main entrance's lobby to the south, an escalator hall to
 * the north) with the centre court where it crosses the concourse, and two anchor tenants (the
 * `major` cells) as the largest blocks, one at each end of a row. The stairs, lifts and
 * toilets are in a service block that is part of a row at each end (`SW_BLOCK`, `NE_BLOCK`).
 * A cell's id is fixed here ("s03": south, third from the west) and its reference and code are
 * made of it, so changing who trades in a cell changes no other reference.
 */
export type CellId =
  's01' | 's02' | 's03' | 's04' | 's05' | 'n01' | 'n02' | 'n03' | 'n04' | 'n05' | 'n06';
export interface Cell {
  readonly id: CellId;
  readonly row: 'south' | 'north';
  readonly from: number;
  readonly to: number;
  readonly major?: true;
}
export const CELLS: readonly Cell[] = [
  { id: 's01', row: 'south', from: 350, to: 362 },
  { id: 's02', row: 'south', from: 362, to: 374 },
  { id: 's03', row: 'south', from: 386, to: 398 },
  { id: 's04', row: 'south', from: 398, to: 410 },
  { id: 's05', row: 'south', from: 410, to: 460, major: true },
  { id: 'n01', row: 'north', from: 300, to: 350, major: true },
  { id: 'n02', row: 'north', from: 350, to: 362 },
  { id: 'n03', row: 'north', from: 362, to: 374 },
  { id: 'n04', row: 'north', from: 386, to: 398 },
  { id: 'n05', row: 'north', from: 398, to: 410 },
  { id: 'n06', row: 'north', from: 410, to: 422 },
];
export type Tenants = Record<ShopLevel, Record<CellId, Tenant>>;

export const SHOPS: Tenants = {
  g: {
    s01: tenant('Sole Street', 'fashion'),
    s02: tenant('Bright Pharmacy', 'health', { mark: 'cross' }),
    s03: tenant('Wren & Willow Books', 'leisure'),
    s04: tenant('Bean Theory', 'food', { kind: 'cafe' }),
    s05: tenant('Greenway Market', 'major'),
    n01: tenant('Harlow & Finch', 'major'),
    n02: tenant('Volt Mobile', 'technology'),
    n03: tenant('Orbit Toys', 'leisure'),
    n04: tenant('Koto Sushi', 'food', { kind: 'food' }),
    n05: tenant('Quill & Ink Stationery', 'services', { mark: 'none' }),
    n06: tenant('Juniper Optical', 'health'),
  },
  l1: {
    s01: tenant('Alder Outfitters', 'fashion'),
    s02: tenant('Moss & Cedar Skincare', 'health'),
    s03: tenant('Sparrow Games', 'leisure'),
    s04: tenant('Orchard Fresh Juice', 'food', { kind: 'food' }),
    s05: tenant('Halcyon Cinemas', 'major'),
    n01: tenant('Ashgrove Department Store', 'major'),
    n02: tenant('Loom', 'fashion'),
    n03: tenant('Rowan Menswear', 'fashion'),
    n04: tenant('Tansy Tea House', 'food', { kind: 'cafe' }),
    n05: tenant('Pewter & Plum Homewares', 'home'),
    n06: tenant("Gilly's Music", 'leisure'),
  },
  l2: {
    s01: tenant('Delphine Dresses', 'fashion'),
    s02: tenant('Kite Hobby Shop', 'leisure'),
    s03: tenant('Teal Tea Bar', 'food', { kind: 'cafe' }),
    s04: tenant("Poppy's Pretzels", 'food', { kind: 'food' }),
    s05: tenant('Corvid Electronics Superstore', 'major'),
    n01: tenant('Ironwood Fitness', 'major'),
    n02: tenant('Tidal Swim', 'fashion', { mark: 'wave' }),
    n03: tenant('Gwindle Gifts', 'home'),
    n04: tenant('Mesa Grill', 'food', { kind: 'food' }),
    n05: tenant('Gumnut Gifts', 'home', { mark: 'none' }),
    n06: tenant('Parlour Hair Studio', 'services'),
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
 * Escalator pairs: up at the first point, down at the second, 6 m along, between neighbouring
 * levels. Named plainly, by a letter and their way ("Escalator A up"): directions add the level
 * they reach, so a name that held it read twice ("Take Escalator down to Ground down to Ground").
 * A sits in the main entrance's lobby, B and C in the escalator hall north of the centre court.
 */
const ESCALATORS = [
  ['esc-bg', 'A', 'b1', 'g', [377, 14], [383, 14]],
  ['esc-gl1', 'B', 'g', 'l1', [377, 54], [383, 54]],
  ['esc-l1l2', 'C', 'l1', 'l2', [377, 62], [383, 62]],
] as const;

/** Vertical connectors stand at the same spot on every level they serve. */
const CONNECTORS: readonly ConnectorSpec[] = [
  { ref: 'lift-a', kind: 'lift', name: 'Lift A', joins: stack(ALL_INDOOR, [336, 14]) },
  { ref: 'lift-b', kind: 'lift', name: 'Lift B', joins: stack(ALL_INDOOR, [432, 66]) },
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
  ...ESCALATORS.flatMap(([ref, letter, lower, upper, upAt, downAt]): ConnectorSpec[] => [
    {
      ref: `${ref}-up`,
      kind: 'escalator',
      name: `Escalator ${letter} up`,
      joins: stack([lower, upper], upAt),
      props: { step_free: false, direction: 'forward' },
    },
    {
      ref: `${ref}-down`,
      kind: 'escalator',
      name: `Escalator ${letter} down`,
      joins: stack([lower, upper], downAt),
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
  b1: [
    [316, 40],
    [444, 40],
    [444, 25],
  ],
};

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
/** The gap left white between neighbouring shops, and between a shop and the outer wall. */
const SHOP_GAP = 0.25;
const inset = (west: number, south: number, east: number, north: number): Corners =>
  box(west + SHOP_GAP, south + SHOP_GAP, east - SHOP_GAP, north - SHOP_GAP);

/** The concourse's centre line, the row depths either side of it, and the cross corridor. */
const MID = 40;
const SOUTH_FRONT = 32;
const NORTH_FRONT = 48;
const CROSS_X = 380;
const COURT = { west: 366, east: 394 } as const;

/** The footprint of a vertical connector on a shop level: it stands in its stub's last metres. */
function connectorBox(kind: WayfindingConnectorKind, [x, y]: Metres): Corners {
  if (kind === 'escalator') return box(x - 2, y - 2, x + 2, y + 2);
  if (kind === 'lift') return box(x - 4, y - 4, x + 4, y + 4);
  return box(x - 4, y - 3, x + 4, y + 3);
}

/** A shop level's connectors that stand in the service block `inside` (x from, x to). */
function blockConnectors(level: ShopLevel, from: number, to: number) {
  return onLevel(level).filter(
    ({ spec, at }) => spec.kind !== 'escalator' && at[0] > from && at[0] < to,
  );
}

/** The stairs, lifts and escalators of a shop level: an area each, and a place for lift and stairs. */
function connectorsOf(b: Builder, level: ShopLevel): void {
  for (const { spec, at } of onLevel(level)) {
    const kind = AREA_KIND[spec.kind];
    if (kind === undefined) continue;
    b.area(
      `${spec.ref}-${level}`,
      level,
      kind,
      spec.name,
      [connectorBox(spec.kind, at)],
      'public',
      'services',
    );
    const placeKind = PLACE_KIND[spec.kind];
    if (placeKind !== undefined) {
      // 1.5 m beside the stub that reaches it, 2 m back from its end.
      const at2: Metres = [at[0] + 1.5, at[1] + 2 * Math.sign(MID - at[1])];
      b.place(`${spec.ref}-${level}`, level, placeKind, spec.name, at2, { category: 'services' });
    }
  }
}

/** A hall: one area of public floor with the rooms and shafts standing in it cut out. */
function hall(
  b: Builder,
  ref: string,
  level: ShopLevel,
  kind: WayfindingAreaKindV2,
  name: string,
  outer: Corners,
  holes: readonly Corners[],
): void {
  b.area(ref, level, kind, name, [outer, ...holes]);
}

/** The shops, halls, concourse and paths of one of the three shop levels. */
function shopLevel(b: Builder, level: ShopLevel, tenants: Tenants): void {
  const code = level.toUpperCase();
  const services = { category: 'services' } as const;
  const here = onLevel(level);
  const escalatorYs = [
    ...new Set(
      here.filter((c) => c.spec.kind === 'escalator' && c.at[0] === 377).map((c) => c.at[1]),
    ),
  ];
  const northYs = escalatorYs.filter((y) => y > MID).sort((p, q) => p - q);
  const stubs: number[] = [];

  // The concourse, and the centre court where the cross corridor crosses it.
  b.area(`concourse-${level}-west`, level, 'corridor', 'Concourse', [
    box(300, SOUTH_FRONT, COURT.west, NORTH_FRONT),
  ]);
  b.area(`concourse-${level}-east`, level, 'corridor', 'Concourse', [
    box(COURT.east, SOUTH_FRONT, 460, NORTH_FRONT),
  ]);
  const court = level === 'l2' ? 'food-court' : `court-${level}`;
  b.area(
    court,
    level,
    level === 'l2' ? 'other' : 'lobby',
    level === 'l2' ? 'Food Court' : 'Centre Court',
    [box(COURT.west, SOUTH_FRONT, COURT.east, NORTH_FRONT)],
    'public',
    level === 'l2' ? 'food' : undefined,
  );
  if (level === 'l2') {
    b.place('food-court', 'l2', 'food', 'Food Court', [381.5, 43], { category: 'food' });
  }

  // The shops and the two majors: a door stub from the concourse to each, a place inside.
  for (const cell of CELLS) {
    const t = tenants[level][cell.id];
    const ref = `shop-${level}-${cell.id}`;
    const south = cell.row === 'south';
    const plant = level === 'g' && cell.id === 'n05';
    const [from, to] = south ? [0, SOUTH_FRONT] : [NORTH_FRONT, plant ? 69 : 80];
    b.area(ref, level, 'shop', t.name, [inset(cell.from, from, cell.to, to)], 'public', t.category);
    const mid = (cell.from + cell.to) / 2;
    const centre = (from + to) / 2;
    let end: Metres = [mid, south ? SOUTH_FRONT : NORTH_FRONT];
    let at: Metres = [mid, south ? SOUTH_FRONT - 1 : NORTH_FRONT + 1];
    if (cell.major) {
      end = [mid, south ? centre + 2 : centre - 2];
      at = [mid, south ? centre + 0.5 : centre - 0.5];
    }
    b.path(level, [mid, MID], end);
    stubs.push(mid);
    b.place(ref, level, t.kind, t.name, at, {
      code: `${code}.${cell.id.toUpperCase()}`,
      category: t.category,
      ...(t.mark !== 'none' && { logo: logoRef(t.name) }),
    });
  }
  if (level === 'g') {
    // Behind the shop that fronts the plant room: the room, its corridor and the storage beside it.
    b.area('plant-room', 'g', 'room', 'Plant room', [box(398, 69, 410, 76)], 'hidden');
    b.area(
      'service-corridor',
      'g',
      'corridor',
      'Service corridor',
      [box(398, 76, 402, 80)],
      'hidden',
    );
    b.area('plant-storage', 'g', 'room', 'Storage', [box(402, 76, 410, 80)], 'hidden');
    b.place('plant-room', 'g', 'room', 'Plant Room', [401.5, 74], { audience: 'hidden' });
  }

  // The service blocks at the two ends: stairs, lifts and toilets, in a row.
  const southWest = blockConnectors(level, 300, 350).map(({ spec, at }) =>
    connectorBox(spec.kind, at),
  );
  hall(
    b,
    `hall-${level}-sw`,
    level,
    'lobby',
    'Lifts and toilets',
    inset(300, 0, 350, SOUTH_FRONT),
    [...southWest, box(324, 20, 335, 30), box(337, 20, 348, 30)],
  );
  b.area(
    `toilets-${level}`,
    level,
    'toilet',
    'Toilets',
    [box(337, 20, 348, 30)],
    'public',
    'services',
  );
  b.place(`toilets-${level}`, level, 'toilet', 'Toilets', [337.5, 25], services);
  b.area(
    `toilets-acc-${level}`,
    level,
    'toilet',
    'Accessible toilet',
    [box(324, 20, 335, 30)],
    'public',
    'services',
  );
  b.place(
    `toilets-acc-${level}`,
    level,
    'accessible_toilet',
    'Accessible Toilet',
    [334.5, 25],
    services,
  );
  const northEast = blockConnectors(level, 422, 460).map(({ spec, at }) =>
    connectorBox(spec.kind, at),
  );
  hall(
    b,
    `hall-${level}-ne`,
    level,
    'lobby',
    'Lifts and stairs',
    inset(422, NORTH_FRONT, 460, 80),
    northEast,
  );

  // The cross corridor: the main entrance's lobby (the atrium on the floors above) to the south,
  // the escalator hall to the north.
  const arm = (ys: readonly number[]): Corners[] =>
    ys.flatMap((y) => [box(375, y - 2, 379, y + 2), box(381, y - 2, 385, y + 2)]);
  if (level === 'g') {
    b.area('lobby-main', 'g', 'lobby', 'Main entrance lobby', [
      inset(374, 0, 386, SOUTH_FRONT),
      ...arm([14]),
    ]);
  } else {
    b.area(`atrium-${level}`, level, 'other', 'Atrium', [inset(374, 0, 386, SOUTH_FRONT)]);
  }
  b.area(`cross-${level}`, level, 'corridor', 'Escalator hall', [
    inset(374, NORTH_FRONT, 386, 80),
    ...arm(northYs),
  ]);

  // Ground: the information desk at the court, and the services along the concourse.
  if (level === 'g') {
    b.place('info-g', 'g', 'information', 'Information Desk', [384, 41.2], services);
    b.place('atm-g-1', 'g', 'atm', 'ATM 1', [398, 41.5], services);
    b.place('atm-g-2', 'g', 'atm', 'ATM 2', [410, 41.5], services);
    b.place('aed-g', 'g', 'aed', 'Defibrillator (AED)', [422, 41.5]);
    b.place('first-aid-g', 'g', 'first_aid', 'First Aid', [426, 41.5], { category: 'health' });
    b.place('entrance-main', 'g', 'entrance', 'Main Entrance', [380, 1.5]);
    b.place('entrance-east', 'g', 'entrance', 'East Entrance', [458.5, 40]);
    b.place('entrance-exit', 'g', 'entrance', 'West Exit', [301.5, 40]);
  }

  // Paths: the concourse, cut at every stub; the cross corridor; the stubs to the connectors.
  const stubAt = (x: number): number => {
    stubs.push(x);
    return x;
  };
  for (const { spec, at } of here) {
    if (spec.kind === 'lift' || spec.kind === 'stairs') {
      b.path(level, [stubAt(at[0]), MID], at);
    }
  }
  const spine: number[] = [MID, ...northYs];
  b.chain(
    level,
    spine.map((y): Metres => [CROSS_X, y]),
    { name: 'Cross corridor' },
  );
  for (const y of escalatorYs) {
    b.path(level, [CROSS_X, y], [377, y]);
    b.path(level, [CROSS_X, y], [383, y]);
  }
  if (level === 'g') {
    b.path('g', [CROSS_X, 0], [CROSS_X, 14], { name: 'Main entrance' });
    b.path('g', [CROSS_X, 14], [CROSS_X, MID], { name: 'Cross corridor' });
    b.path('g', [444, MID], [460, MID], { name: 'East entrance' });
    b.path('g', [316, MID], [300, MID], { name: 'West exit' });
    b.path('g', [400, 80], [400, 75], { name: 'Service corridor', audience: 'hidden' });
  }
  const along = [...new Set([316, 444, CROSS_X, ...stubs])].sort((p, q) => p - q);
  b.chain(
    level,
    along.map((x): Metres => [x, MID]),
    { name: 'Concourse' },
  );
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
export function buildWayfindingDemoLogos(shops: Tenants = SHOPS): ReadonlyMap<string, string> {
  const logos = new Map<string, string>();
  for (const cells of Object.values(shops)) {
    for (const t of Object.values(cells)) {
      if (t.mark !== 'none') logos.set(logoRef(t.name), logoSvg(t.name, t.mark));
    }
  }
  return logos;
}

/** The demo shopping centre as a format 2 document. */
export function buildWayfindingDemoSite(shops: Tenants = SHOPS): WayfindingMapV2 {
  const b = new Builder();
  outside(b);
  basement(b);
  for (const level of SHOP_LEVELS) shopLevel(b, level, shops);

  // Lifts, stairs and escalators are drawn on each level they serve: on the shop levels where
  // the floor plan puts them, in the basement inside its loop.
  for (const level of SHOP_LEVELS) connectorsOf(b, level);
  for (const level of ['b1'] as const) {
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
