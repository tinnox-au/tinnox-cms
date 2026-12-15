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
import type { WayfindingCoordinate } from '@tinnox/contracts';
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
