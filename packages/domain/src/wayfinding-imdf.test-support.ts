// An IMDF archive for tests, as the browser hands it to `importImdf` after unpacking: the parsed
// manifest and one parsed FeatureCollection per type.
//
// The venue is INVENTED, around the fixture origin of wayfinding.test-support.ts (longitude 135,
// latitude -30), with made-up names and a made-up address. No real map may enter the repository.
//
//   level "ground floor" (ordinal 0)              level "level 1" (ordinal 1)
//
//   y=30 +-----------+-------+-------+            +-----------+-------+-------+
//        | shop      |       | comms |            | office    |       |       |
//   y=20 | "Shop 12" +-------+-------+            | "1.01"    +-------+-------+
//        |  * Bean   | wc    | lift  |            |           |       | lift  |
//   y=10 +-----------+-------+-------+            +-----------+-------+-------+
//        | walkway (atm *)           |            | walkway                   |
//   y=0  +----==main entrance==------+            +---------------------------+
//        x=0     10  14      20  30  40
//
// The lift joins the two floors (an elevator relationship), and so does an escalator from the
// ground floor's walkway up to level 1's. The comms room is a server room. The venue reaches
// 100 m around the building; the archive has no outdoor level, so the venue becomes one.
import type { WayfindingCoordinate, WayfindingMapV2 } from '@tinnox/contracts';
import { at } from './wayfinding.test-support.ts';
import type { ImdfArchiveContent } from './wayfinding-imdf.ts';

type Metres = readonly [east: number, north: number];

/** A UUID for a test: `n` in its last group. */
export function uuid(n: number): string {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}

/** The ids of the archive fixture's features. */
export const IMDF_ID = {
  venue: uuid(1),
  venueAddress: uuid(2),
  shopAddress: uuid(3),
  building: uuid(10),
  footprint: uuid(11),
  ground: uuid(20),
  first: uuid(21),
  walkway: uuid(30),
  shop: uuid(31),
  toilets: uuid(32),
  lift: uuid(33),
  comms: uuid(34),
  walkway1: uuid(35),
  lift1: uuid(36),
  office: uuid(37),
  anchor: uuid(40),
  occupant: uuid(41),
  atm: uuid(50),
  babyChange: uuid(51),
  entrance: uuid(60),
  innerDoor: uuid(61),
  liftLink: uuid(70),
  escalator: uuid(71),
  curatedPath: uuid(72),
  timedStairs: uuid(73),
  fixture: uuid(80),
} as const;

const point = ([east, north]: Metres): WayfindingCoordinate => at(east, north);

function box(west: number, south: number, east: number, north: number) {
  return {
    type: 'Polygon' as const,
    coordinates: [
      [
        point([west, south]),
        point([east, south]),
        point([east, north]),
        point([west, north]),
        point([west, south]),
      ],
    ],
  };
}

/** A feature as IMDF writes it. */
export function imdfFeature(
  featureType: string,
  id: string,
  geometry: unknown,
  properties: Record<string, unknown>,
): Record<string, unknown> {
  return { id, type: 'Feature', feature_type: featureType, geometry, properties };
}

const labels = (text: string) => ({ en: text });

function unit(
  id: string,
  level: string,
  category: string,
  where: ReturnType<typeof box>,
  name: string | null,
  extra: Record<string, unknown> = {},
) {
  return imdfFeature('unit', id, where, {
    category,
    restriction: null,
    accessibility: null,
    name: name === null ? null : labels(name),
    alt_name: null,
    display_point: null,
    level_id: level,
    ...extra,
  });
}

function relationship(
  id: string,
  category: string,
  direction: 'directed' | 'undirected',
  origin: unknown,
  destination: unknown,
  extra: Record<string, unknown> = {},
  geometry: unknown = null,
) {
  return imdfFeature('relationship', id, geometry, {
    category,
    direction,
    origin,
    intermediary: null,
    destination,
    hours: null,
    ...extra,
  });
}

/** The archive's files as plain values, keyed by type, so a test can change one first. */
export function imdfFilesFixture(): Record<string, Record<string, unknown>[]> {
  const I = IMDF_ID;
  return {
    venue: [
      imdfFeature('venue', I.venue, box(-100, -100, 140, 130), {
        category: 'shoppingcenter',
        restriction: null,
        name: labels('Invented Plaza'),
        alt_name: null,
        hours: null,
        phone: null,
        website: null,
        display_point: { type: 'Point', coordinates: point([20, 15]) },
        address_id: I.venueAddress,
      }),
    ],
    address: [
      imdfFeature('address', I.venueAddress, null, {
        address: '1 Made Up Street',
        unit: null,
        locality: 'Nowhere',
        province: null,
        country: 'AU',
        postal_code: null,
      }),
      imdfFeature('address', I.shopAddress, null, {
        address: '1 Made Up Street',
        unit: 'G.12',
        locality: 'Nowhere',
        province: null,
        country: 'AU',
        postal_code: null,
      }),
    ],
    building: [
      imdfFeature('building', I.building, null, {
        category: 'unspecified',
        restriction: null,
        name: labels('Main Building'),
        alt_name: null,
        display_point: null,
        address_id: null,
      }),
    ],
    footprint: [
      imdfFeature('footprint', I.footprint, box(0, 0, 40, 30), {
        category: 'ground',
        name: null,
        building_ids: [I.building],
      }),
    ],
    level: [
      imdfFeature('level', I.ground, box(0, 0, 40, 30), {
        category: 'unspecified',
        restriction: null,
        outdoor: false,
        ordinal: 0,
        name: labels('Ground Floor'),
        short_name: labels('GF'),
        display_point: null,
        address_id: null,
        building_ids: [I.building],
      }),
      imdfFeature('level', I.first, box(0, 0, 40, 30), {
        category: 'unspecified',
        restriction: null,
        outdoor: false,
        ordinal: 1,
        name: labels('Level 1'),
        short_name: labels('1'),
        display_point: null,
        address_id: null,
        building_ids: [I.building],
      }),
    ],
    unit: [
      unit(I.walkway, I.ground, 'walkway', box(0, 0, 40, 10), null),
      unit(I.shop, I.ground, 'room', box(0, 10, 20, 30), 'Shop 12'),
      unit(I.toilets, I.ground, 'restroom.female', box(20, 10, 30, 20), 'Toilets'),
      unit(I.lift, I.ground, 'elevator', box(30, 10, 40, 20), 'Lift A', {
        display_point: { type: 'Point', coordinates: point([35, 15]) },
      }),
      unit(I.comms, I.ground, 'serverroom', box(30, 20, 40, 30), 'Comms'),
      unit(I.walkway1, I.first, 'walkway', box(0, 0, 40, 10), null),
      unit(I.lift1, I.first, 'elevator', box(30, 10, 40, 20), 'Lift A', {
        display_point: { type: 'Point', coordinates: point([35, 15]) },
      }),
      unit(I.office, I.first, 'office', box(0, 10, 20, 30), 'Office 1.01'),
    ],
    anchor: [
      imdfFeature(
        'anchor',
        I.anchor,
        { type: 'Point', coordinates: point([10, 20]) },
        {
          address_id: I.shopAddress,
          unit_id: I.shop,
        },
      ),
    ],
    occupant: [
      imdfFeature('occupant', I.occupant, null, {
        name: labels('Bean There'),
        category: 'coffee',
        anchor_id: I.anchor,
        hours: 'Mo-Fr 08:00-17:00',
        phone: null,
        website: null,
        validity: null,
        correlation_id: null,
      }),
    ],
    amenity: [
      imdfFeature(
        'amenity',
        I.atm,
        { type: 'Point', coordinates: point([5, 5]) },
        {
          category: 'atm',
          accessibility: null,
          name: null,
          alt_name: null,
          hours: null,
          phone: null,
          website: null,
          unit_ids: [I.walkway],
          address_id: null,
          correlation_id: null,
        },
      ),
      imdfFeature(
        'amenity',
        I.babyChange,
        { type: 'Point', coordinates: point([25, 15]) },
        {
          category: 'babychanging',
          accessibility: null,
          name: null,
          alt_name: null,
          hours: null,
          phone: null,
          website: null,
          unit_ids: [I.toilets],
          address_id: null,
          correlation_id: null,
        },
      ),
    ],
    opening: [
      imdfFeature(
        'opening',
        I.entrance,
        { type: 'LineString', coordinates: [point([10, 0]), point([14, 0])] },
        {
          category: 'pedestrian.principal',
          accessibility: ['wheelchair'],
          access_control: null,
          door: { type: 'sliding', automatic: true, material: 'glass' },
          name: labels('Main Entrance'),
          alt_name: null,
          display_point: null,
          level_id: I.ground,
        },
      ),
      imdfFeature(
        'opening',
        I.innerDoor,
        { type: 'LineString', coordinates: [point([20, 12]), point([20, 14])] },
        {
          category: 'pedestrian',
          accessibility: null,
          access_control: null,
          door: null,
          name: null,
          alt_name: null,
          display_point: null,
          level_id: I.ground,
        },
      ),
    ],
    relationship: [
      relationship(
        I.liftLink,
        'elevator',
        'undirected',
        { id: I.lift, feature_type: 'unit' },
        { id: I.lift1, feature_type: 'unit' },
      ),
      relationship(
        I.escalator,
        'escalator',
        'directed',
        { id: I.walkway, feature_type: 'unit' },
        { id: I.walkway1, feature_type: 'unit' },
        {},
        // The escalator's foot and head, one per level, in the order the levels are named.
        { type: 'MultiPoint', coordinates: [point([2, 5]), point([8, 5])] },
      ),
      relationship(
        I.curatedPath,
        'traversal.path',
        'undirected',
        { id: I.walkway, feature_type: 'unit' },
        { id: I.shop, feature_type: 'unit' },
      ),
      relationship(
        I.timedStairs,
        'stairs',
        'undirected',
        { id: I.walkway, feature_type: 'unit' },
        { id: I.walkway1, feature_type: 'unit' },
        { hours: 'Mo-Fr 08:00-17:00' },
      ),
    ],
    fixture: [
      imdfFeature('fixture', I.fixture, box(1, 1, 2, 2), {
        category: 'furniture',
        name: null,
        alt_name: null,
        anchor_id: null,
        display_point: null,
        level_id: I.ground,
      }),
    ],
  };
}

/** The manifest as IMDF writes it. */
export function imdfManifestFixture(): Record<string, unknown> {
  return {
    version: '1.0.0',
    created: '2026-12-15T09:00:00+10:30',
    generated_by: 'a test',
    language: 'en',
    extensions: null,
  };
}

/** An archive's content: the manifest and the files, as the browser hands them over. */
export function imdfArchive(
  files: Record<string, unknown> = imdfFilesFixture(),
  manifest: unknown = imdfManifestFixture(),
): ImdfArchiveContent {
  return {
    manifest,
    files: new Map(
      Object.entries(files).map(([type, features]) => [
        type,
        { type: 'FeatureCollection', features },
      ]),
    ),
  };
}

export { point as imdfPoint, box as imdfBox };

// ---------------------------------------------------------------------------------------------
// Random archives of a valid shape, for the fuzz: every feature reads, but references,
// categories, restrictions, directions and repeated ids are drawn at random, so the import's
// joining work is what gets exercised, not only its first shape check.

/** A small seeded generator (mulberry32): the same seed, the same archive. */
function generator(seed: number) {
  let state = seed | 0;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (below: number) => Math.floor(next() * below);
  const pick = <T>(list: readonly T[]): T => {
    const value = list[int(list.length)];
    if (value === undefined) throw new Error('pick from an empty list');
    return value;
  };
  return { chance: (p: number) => next() < p, int, pick };
}

const UNIT_CATEGORIES = [
  'room',
  'unspecified',
  'walkway',
  'lobby',
  'restroom.female',
  'restroom.wheelchair',
  'elevator',
  'stairs',
  'escalator',
  'parking',
  'office',
  'nonpublic',
  'serverroom',
  'storage',
  'mailroom',
  'privatelounge',
  'kitchen',
  'opentobelow',
] as const;
const BACK_OF_HOUSE = [
  'nonpublic',
  'serverroom',
  'storage',
  'mailroom',
  'privatelounge',
  'kitchen',
];
const RELATIONSHIP_CATEGORIES = [
  'elevator',
  'stairs',
  'escalator',
  'ramp',
  'movingwalkway',
  'traversal',
  'traversal.path',
] as const;
const CONTROLS: readonly unknown[] = [null, [], ['badgereader'], 'badgereader', 1, true, {}];

/** What `randomImdfArchive` drew, and what the audience oracle needs to judge the import. */
export interface RandomImdfArchive {
  readonly files: Record<string, Record<string, unknown>[]>;
  /** True when the venue itself is restricted: everything must come in hidden. */
  readonly venueRestricted: boolean;
  /** Ids of buildings, levels, units and openings restricted by any rule of R14. */
  readonly restricted: ReadonlySet<string>;
  /** The features each amenity, occupant and relationship hangs on. */
  readonly dependsOn: ReadonlyMap<string, readonly string[]>;
  /** The levels' ids: a connector may list a hidden level and stay public (format 2). */
  readonly levelIds: ReadonlySet<string>;
  /** Where an L-shaped unit with no display point must stand as a place: its centroid. */
  readonly ellCentroids: ReadonlyMap<string, WayfindingCoordinate>;
  /** Each opening's level and the point the import must stand a connector at. */
  readonly openings: ReadonlyMap<string, { level: string; point: WayfindingCoordinate }>;
}

/** A random archive of a valid shape, with the ids of every feature IMDF marks restricted. */
export function randomImdfArchive(seed: number): RandomImdfArchive {
  const g = generator(seed);
  let n = 0;
  const id = () => uuid(900_000 + (n += 1));
  const restricted = new Set<string>();
  const dependsOn = new Map<string, string[]>();
  const restriction = () => (g.chance(0.25) ? g.pick(['restricted', 'employeesonly']) : null);
  const venueRestricted = g.chance(0.1);
  const buildings = Array.from({ length: g.int(3) }, () => ({
    id: id(),
    restriction: restriction(),
  }));
  for (const building of buildings) {
    if (building.restriction !== null) restricted.add(building.id);
  }
  const levels = Array.from({ length: 1 + g.int(4) }, (_, k) => {
    // Repeats in the list are drawn on purpose.
    const listed =
      buildings.length > 0 && g.chance(0.8)
        ? Array.from({ length: 1 + g.int(3) }, () => g.pick(buildings).id)
        : [];
    const level = {
      id: id(),
      ordinal: g.chance(0.8) ? k : g.int(3),
      outdoor: listed.length === 0,
      buildings: listed,
      restriction: restriction(),
    };
    if (level.restriction !== null || listed.some((b) => restricted.has(b))) {
      restricted.add(level.id);
    }
    return level;
  });
  const units = Array.from({ length: g.int(9) }, () => {
    const level = g.pick(levels);
    const category = g.pick(UNIT_CATEGORIES);
    const unit = {
      id: id(),
      level: level.id,
      category,
      restriction: restriction(),
      name: g.chance(0.7) ? `Unit ${n}` : null,
      x: g.int(30),
      y: g.int(30),
      size: 2 + g.int(20),
      shape: g.pick(['box', 'hole', 'multi', 'ell'] as const),
      display: g.chance(0.3),
      wheelchair: g.chance(0.2),
    };
    if (unit.restriction !== null || restricted.has(level.id) || BACK_OF_HOUSE.includes(category)) {
      restricted.add(unit.id);
    }
    return unit;
  });
  const openings = Array.from({ length: g.int(4) }, () => {
    const level = g.pick(levels);
    const control = g.pick(CONTROLS);
    const opening = {
      id: id(),
      level: level.id,
      category: g.pick(['pedestrian', 'pedestrian.principal', 'automobile', 'service']),
      control,
      x: g.int(40),
    };
    const open = control === null || (Array.isArray(control) && control.length === 0);
    if (!open || restricted.has(level.id)) restricted.add(opening.id);
    return opening;
  });
  const someUnits = () =>
    units.length === 0 ? [] : Array.from({ length: 1 + g.int(3) }, () => g.pick(units).id);
  const amenities = Array.from({ length: g.int(5) }, () => {
    const amenity = {
      id: id(),
      units: someUnits(),
      category: g.pick(['atm', 'restroom', 'entry', 'babychanging', 'parking']),
    };
    dependsOn.set(amenity.id, amenity.units);
    return amenity;
  });
  // Addresses whose unit is a code, a code too long, or none.
  const addresses = Array.from({ length: g.int(3) }, () => ({
    id: id(),
    unit: g.pick(['G.1', 'x'.repeat(40), null]),
  }));
  const anchors =
    units.length === 0
      ? []
      : Array.from({ length: g.int(4) }, () => ({
          id: id(),
          unit: g.pick(units).id,
          address: addresses.length > 0 && g.chance(0.7) ? g.pick(addresses).id : null,
        }));
  const occupants = anchors.map((anchor) => {
    const occupant = { id: id(), anchor: anchor.id };
    dependsOn.set(occupant.id, [anchor.unit]);
    return occupant;
  });
  const referable = [
    ...units.map((unit) => ({ id: unit.id, feature_type: 'unit' })),
    ...openings.map((opening) => ({ id: opening.id, feature_type: 'opening' })),
    ...levels.map((level) => ({ id: level.id, feature_type: 'level' })),
    { id: uuid(999_999), feature_type: 'unit' },
  ];
  const notOpenings = referable.filter((ref) => ref.feature_type !== 'opening');
  const doors = referable.filter((ref) => ref.feature_type === 'opening');
  const relationships = Array.from({ length: g.int(6) }, () => {
    const category = g.pick(RELATIONSHIP_CATEGORIES);
    // A traversal mostly as IMDF draws one: a space, one door, a space.
    const named =
      category === 'traversal' && doors.length > 0 && g.chance(0.7)
        ? [g.pick(notOpenings), g.pick(doors), g.pick(notOpenings)]
        : Array.from({ length: 2 + g.int(4) }, () => g.pick(referable));
    const relationship = {
      id: id(),
      category,
      direction: g.pick(['directed', 'undirected']),
      named,
      hours: g.chance(0.1) ? 'Mo-Fr 08:00-17:00' : null,
      points: g.chance(0.3),
    };
    dependsOn.set(
      relationship.id,
      named.map((ref) => ref.id),
    );
    return relationship;
  });

  const shapeOf = (unit: (typeof units)[number]) => {
    const { x, y, size } = unit;
    const outer = box(x, y, x + size, y + size);
    if (unit.shape === 'hole') {
      const hole = box(x + size / 4, y + size / 4, x + (3 * size) / 4, y + (3 * size) / 4);
      return { type: 'Polygon', coordinates: [outer.coordinates[0], hole.coordinates[0]] };
    }
    if (unit.shape === 'ell') {
      // A bar the full width and half the height, and a foot on its west half above it.
      const corners: [number, number][] = [
        [x, y],
        [x + size, y],
        [x + size, y + size / 2],
        [x + size / 2, y + size / 2],
        [x + size / 2, y + size],
        [x, y + size],
        [x, y],
      ];
      return { type: 'Polygon', coordinates: [corners.map((corner) => point(corner))] };
    }
    if (unit.shape === 'multi') {
      return {
        type: 'MultiPolygon',
        coordinates: [outer.coordinates, box(x + 30, y + 30, x + 31, y + 31).coordinates],
      };
    }
    return outer;
  };
  const middle = (a: WayfindingCoordinate, b: WayfindingCoordinate): WayfindingCoordinate => [
    Math.round(((a[0] + b[0]) / 2) * 1e7) / 1e7 + 0,
    Math.round(((a[1] + b[1]) / 2) * 1e7) / 1e7 + 0,
  ];
  const openingPoints = new Map(
    openings.map((opening) => [
      opening.id,
      { level: opening.level, point: middle(point([opening.x, 0]), point([opening.x + 2, 0])) },
    ]),
  );
  const files: Record<string, Record<string, unknown>[]> = {
    venue: [
      imdfFeature('venue', id(), box(-100, -100, 140, 130), {
        category: 'shoppingcenter',
        restriction: venueRestricted ? 'restricted' : null,
        name: labels('Random Venue'),
        address_id: null,
      }),
    ],
    address: addresses.map((address) =>
      imdfFeature('address', address.id, null, {
        address: '1 Made Up Street',
        unit: address.unit,
        locality: 'Nowhere',
        country: 'AU',
      }),
    ),
    building: buildings.map((building) =>
      imdfFeature('building', building.id, null, {
        category: 'unspecified',
        restriction: building.restriction,
        name: g.chance(0.5) ? labels('A Building') : null,
      }),
    ),
    footprint: buildings
      .filter(() => g.chance(0.7))
      .map((building) =>
        imdfFeature('footprint', id(), box(0, 0, 40, 40), {
          category: 'ground',
          name: null,
          building_ids: [building.id],
        }),
      ),
    level: levels.map((level) =>
      imdfFeature('level', level.id, box(0, 0, 40, 40), {
        restriction: level.restriction,
        outdoor: level.outdoor,
        ordinal: level.ordinal,
        name: labels(`Level ${level.ordinal}`),
        short_name: labels(`${level.ordinal}`),
        building_ids: level.buildings.length === 0 ? null : level.buildings,
      }),
    ),
    unit: units.map((unit) =>
      imdfFeature('unit', unit.id, shapeOf(unit), {
        category: unit.category,
        restriction: unit.restriction,
        accessibility: unit.wheelchair ? ['wheelchair'] : null,
        name: unit.name === null ? null : labels(unit.name),
        // Inside the outer ring, and outside the hole.
        display_point: unit.display
          ? { type: 'Point', coordinates: point([unit.x + unit.size / 8, unit.y + unit.size / 8]) }
          : null,
        level_id: unit.level,
      }),
    ),
    opening: openings.map((opening) =>
      imdfFeature(
        'opening',
        opening.id,
        { type: 'LineString', coordinates: [point([opening.x, 0]), point([opening.x + 2, 0])] },
        {
          category: opening.category,
          access_control: opening.control,
          accessibility: g.chance(0.5) ? ['wheelchair'] : null,
          name: g.chance(0.5) ? labels('Door') : null,
          level_id: opening.level,
        },
      ),
    ),
    amenity: amenities.map((amenity) =>
      imdfFeature(
        'amenity',
        amenity.id,
        { type: 'Point', coordinates: point([4, 4]) },
        {
          category: amenity.category,
          name: null,
          unit_ids: amenity.units,
          accessibility: g.chance(0.3) ? ['wheelchair'] : null,
        },
      ),
    ),
    anchor: anchors.map((anchor) =>
      imdfFeature(
        'anchor',
        anchor.id,
        { type: 'Point', coordinates: point([4, 4]) },
        { unit_id: anchor.unit, address_id: anchor.address },
      ),
    ),
    occupant: occupants.map((occupant) =>
      imdfFeature('occupant', occupant.id, null, {
        name: labels('Shop'),
        category: g.pick(['shopping', 'cafe', 'restaurant', 'thai']),
        anchor_id: occupant.anchor,
      }),
    ),
    relationship: relationships.map((relationship) => {
      const [origin, ...rest] = relationship.named;
      const destination = rest.pop();
      return imdfFeature(
        'relationship',
        relationship.id,
        relationship.points
          ? { type: 'MultiPoint', coordinates: relationship.named.map((_, k) => point([k, k])) }
          : null,
        {
          category: relationship.category,
          direction: relationship.direction,
          origin: origin ?? null,
          intermediary: rest.length === 0 ? null : rest,
          destination: destination ?? null,
          hours: relationship.hours,
        },
      );
    }),
  };
  return {
    files,
    venueRestricted,
    restricted,
    dependsOn,
    levelIds: new Set(levels.map((level) => level.id)),
    openings: openingPoints,
    // The L's centroid is (5/12, 5/12) of its size from its south-west corner.
    ellCentroids: new Map(
      units
        .filter((unit) => unit.shape === 'ell' && !unit.display)
        .map((unit) => [
          unit.id,
          point([unit.x + (5 * unit.size) / 12, unit.y + (5 * unit.size) / 12]),
        ]),
    ),
  };
}

/** The map with every hidden feature removed: what a public export may depend on (N5). */
export function withoutHidden(map: WayfindingMapV2): WayfindingMapV2 {
  const open = <Feature extends { properties: { audience: string } }>(features: Feature[]) =>
    features.filter((feature) => feature.properties.audience === 'public');
  return {
    format: map.format,
    levels: { type: 'FeatureCollection', features: open(map.levels.features) },
    buildings: { type: 'FeatureCollection', features: open(map.buildings.features) },
    areas: { type: 'FeatureCollection', features: open(map.areas.features) },
    places: { type: 'FeatureCollection', features: open(map.places.features) },
    paths: { type: 'FeatureCollection', features: open(map.paths.features) },
    connectors: { type: 'FeatureCollection', features: open(map.connectors.features) },
  };
}
