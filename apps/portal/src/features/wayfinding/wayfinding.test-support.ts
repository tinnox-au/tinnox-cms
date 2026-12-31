/**
 * Fixtures of the wayfinding pages' tests (CMS-116, step 2.4). Every map here is INVENTED, around
 * longitude 135, latitude -30, with made-up names: no real map enters the repository.
 */
import type {
  WayfindingClosureDto,
  WayfindingLinkDto,
  WayfindingMapDto,
  WayfindingVersionDto,
} from '@tinnox/contracts';
import { checkPickedFiles, type CheckedHere } from '../../lib/wayfinding.ts';

/** A well-formed id of these fixtures: maps 1xx, versions 2xx, links 3xx, closures 4xx. */
export const WID = (n: number): string =>
  `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;

const T = '2026-12-19T01:00:00.000Z';
const fc = (features: unknown[]) => ({ type: 'FeatureCollection', features });

/**
 * A format 2 map the checker accepts: one outdoor level, two public places on a public path and
 * a hidden plant room at the end of a hidden one, so its public part leaves two features out.
 * Built afresh on every call.
 */
export function inventedMap(): { format: 2; [layer: string]: unknown } {
  const place = (ref: string, kind: string, name: string, lon: number, audience: string) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [lon, -30.00001] },
    properties: { ref, level: 'ground', kind, name, code: null, audience },
  });
  const path = (from: number, to: number, audience: string) => ({
    type: 'Feature',
    geometry: {
      type: 'LineString',
      coordinates: [
        [from, -30],
        [to, -30],
      ],
    },
    properties: {
      ref: null,
      level: 'ground',
      name: null,
      modes: 'walk',
      step_free: true,
      oneway: 'no',
      max_height_m: null,
      audience,
    },
  });
  return {
    format: 2,
    levels: fc([
      {
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [134.9995, -30.0005],
              [135.0011, -30.0005],
              [135.0011, -29.9995],
              [134.9995, -29.9995],
              [134.9995, -30.0005],
            ],
          ],
        },
        properties: {
          ref: 'ground',
          ordinal: 0,
          name: 'Ground',
          short_name: 'G',
          building: null,
          outdoor: true,
          audience: 'public',
        },
      },
    ]),
    buildings: fc([]),
    areas: fc([]),
    places: fc([
      place('front-gate', 'gate', 'Front gate', 135.00001, 'public'),
      place('kiosk', 'information', 'Visitor kiosk', 135.00029, 'public'),
      place('plant', 'room', 'Plant room', 135.00059, 'hidden'),
    ]),
    paths: fc([path(135, 135.0003, 'public'), path(135.0003, 135.0006, 'hidden')]),
    connectors: fc([]),
  };
}

/** `map` with a public room drawn round the visitor kiosk, under this name. */
export function withRoom(map: { format: 2; [layer: string]: unknown }, name: string | null) {
  const [west, east, south, north] = [135.00024, 135.00034, -30.00004, -30.000003];
  map['areas'] = fc([
    {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [west, south],
            [east, south],
            [east, north],
            [west, north],
            [west, south],
          ],
        ],
      },
      properties: { ref: 'room', level: 'ground', kind: 'room', name, audience: 'public' },
    },
  ]);
  return map;
}

/**
 * A hall of two floors for closures (step 5.2), its paths with references: the entrance and the
 * cafe on the ground, the library above, joined by the north lift and by stairs with no name; a
 * hidden store room at the end of a hidden path, and one public path with no reference.
 */
export function inventedHall(): { format: 2; [layer: string]: unknown } {
  const feature = (type: string, coordinates: unknown, properties: object) => ({
    type: 'Feature',
    geometry: { type, coordinates },
    properties: { audience: 'public', ...properties },
  });
  const level = (ref: string, ordinal: number, name: string) =>
    feature(
      'Polygon',
      [
        [
          [134.9995, -30.0005],
          [135.0011, -30.0005],
          [135.0011, -29.9995],
          [134.9995, -29.9995],
          [134.9995, -30.0005],
        ],
      ],
      { ref, ordinal, name, short_name: ref, building: null, outdoor: true },
    );
  const place = (ref: string, on: string, kind: string, name: string, lon: number, more = {}) =>
    feature('Point', [lon, -30.00001], { ref, level: on, kind, name, code: null, ...more });
  const path = (ref: string | null, on: string, from: number, to: number, more = {}) =>
    feature(
      'LineString',
      [
        [from, -30],
        [to, -30],
      ],
      {
        ref,
        level: on,
        name: null,
        modes: 'walk',
        step_free: true,
        oneway: 'no',
        max_height_m: null,
        ...more,
      },
    );
  const connector = (ref: string, kind: string, name: string | null) =>
    feature(
      'MultiPoint',
      [
        [135.0002, -30],
        [135.0002, -30],
      ],
      {
        ref,
        kind,
        name,
        levels: ['G', '1'],
        modes: 'walk',
        step_free: kind === 'lift',
        direction: 'both',
        max_height_m: null,
      },
    );
  const hidden = { audience: 'hidden' };
  return {
    format: 2,
    levels: fc([level('G', 0, 'Ground'), level('1', 1, 'Level 1')]),
    buildings: fc([]),
    areas: fc([]),
    places: fc([
      place('entrance', 'G', 'entrance', 'Main entrance', 135),
      place('cafe', 'G', 'cafe', 'Cafe', 135.0004),
      place('library', '1', 'library', 'Library', 135.0004),
      place('store', 'G', 'room', 'Store room', 135.0008, hidden),
    ]),
    paths: fc([
      path('west', 'G', 135, 135.0002),
      path('east', 'G', 135.0002, 135.0004, { name: 'Long hall' }),
      path(null, 'G', 135.0004, 135.0005),
      path('upper', '1', 135.0002, 135.0004),
      path('back', 'G', 135.0005, 135.0008, hidden),
    ]),
    connectors: fc([connector('lift', 'lift', 'North lift'), connector('stairs', 'stairs', null)]),
  };
}

interface PoolHall {
  /** Its paths to leave out, or to have with steps. */
  readonly without?: readonly string[];
  readonly steps?: readonly string[];
  /** So many short walks more on the ground, each with a reference. */
  readonly stubs?: number;
  /** The use of the pool: a defibrillator unless said. */
  readonly pool?: 'aed' | 'shop';
}

/**
 * The hall with a defibrillator, "Pool", past the cafe, and a second and longer way, west-b,
 * beside the first part of the way there.
 */
export function hallWithPool({ without = [], steps = [], stubs = 0, pool = 'aed' }: PoolHall = {}) {
  const map = inventedHall();
  const places = map['places'] as { features: Record<string, unknown>[] };
  const paths = map['paths'] as {
    features: { geometry: unknown; properties: Record<string, unknown> }[];
  };
  places.features.push({
    ...places.features[0],
    geometry: { type: 'Point', coordinates: [135.0005, -30.00001] },
    properties: {
      ref: 'pool',
      level: 'G',
      kind: pool,
      name: 'Pool',
      code: null,
      audience: 'public',
    },
  });
  const [west] = paths.features;
  if (west === undefined) throw new Error('the hall has a path');
  const line = (ref: string, coordinates: number[][]) => ({
    ...west,
    geometry: { type: 'LineString', coordinates },
    properties: { ...west.properties, ref },
  });
  paths.features.push(
    line('west-b', [
      [135, -30],
      [135.0001, -29.9999],
      [135.0002, -30],
    ]),
    ...Array.from({ length: stubs }, (_, n) =>
      line(`stub-${String(n)}`, [
        [135.0007, -30.0001 - n * 0.00003],
        [135.0009, -30.0001 - n * 0.00003],
      ]),
    ),
  );
  paths.features = paths.features
    .filter(({ properties }) => !without.includes(String(properties['ref'])))
    .map((path) =>
      steps.includes(String(path.properties['ref']))
        ? { ...path, properties: { ...path.properties, step_free: false } }
        : path,
    );
  return map;
}

export function wayfindingClosure(
  n: number,
  overrides: Partial<WayfindingClosureDto> = {},
): WayfindingClosureDto {
  return {
    id: WID(400 + n),
    mapId: WID(101),
    state: 'current',
    pathRefs: [],
    connectorRefs: ['lift'],
    reason: 'lift_out_of_service',
    startsAt: T,
    endsAt: '2099-12-20T01:00:00.000Z',
    createdAt: T,
    createdBy: WID(1),
    clearedAt: null,
    clearedBy: null,
    ...overrides,
  };
}

/**
 * The same yard as a map of the older kind (format 1, stage 1A): its roads, places and areas
 * files. The import refuses them now; the tests of that refusal choose them.
 */
export function inventedFormat1(): { roads: unknown; places: unknown; areas: unknown } {
  const road = (from: number, to: number) => ({
    type: 'Feature',
    geometry: {
      type: 'LineString',
      coordinates: [
        [from, -30],
        [to, -30],
      ],
    },
    properties: { name: null, oneway: false, max_height_m: null },
  });
  const place = (name: string, kind: string, lon: number) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [lon, -30.00001] },
    properties: { name, kind },
  });
  return {
    roads: fc([road(135, 135.0003), road(135.0003, 135.0006)]),
    places: fc([place('Front gate', 'gate', 135.00001), place('Dock 4', 'dock', 135.00059)]),
    areas: fc([]),
  };
}

export function wayfindingMap(
  n: number,
  overrides: Partial<WayfindingMapDto> = {},
): WayfindingMapDto {
  return {
    id: WID(100 + n),
    name: `Map ${String(n)}`,
    publicTitle: `Campus ${String(n)}`,
    siteId: null,
    publishedVersionId: null,
    versionCount: 0,
    activeLinkCount: 0,
    createdAt: T,
    updatedAt: T,
    ...overrides,
  };
}

export function wayfindingVersion(
  n: number,
  overrides: Partial<WayfindingVersionDto> = {},
): WayfindingVersionDto {
  return {
    id: WID(200 + n),
    mapId: WID(101),
    status: 'draft',
    checkerVersion: 1,
    warningCodes: [],
    documentSha256: 'ab'.repeat(32),
    documentBytes: 2048,
    importedAt: T,
    importedBy: WID(1),
    publishedAt: null,
    publishedBy: null,
    publishConfirmation: null,
    publicSha256: null,
    publicBytes: null,
    ...overrides,
  };
}

/** A token of the link pattern (43 base64url characters), plainly not a secret. */
export const LINK_TOKEN = 'T'.repeat(43);

export function wayfindingLink(
  n: number,
  overrides: Partial<WayfindingLinkDto> = {},
): WayfindingLinkDto {
  return {
    id: WID(300 + n),
    mapId: WID(101),
    label: `Sign ${String(n)}`,
    startRef: null,
    token: LINK_TOKEN,
    address: `https://map.example.test/#t=${LINK_TOKEN}`,
    createdAt: T,
    createdBy: WID(1),
    revokedAt: null,
    revokedBy: null,
    opensLast30Days: 0,
    ...overrides,
  };
}

/** What the browser's check of `inventedMap` gives: the publish dialog's preview and warnings. */
export function inventedPreview(): CheckedHere {
  const check = checkPickedFiles([{ name: 'yard.json', text: JSON.stringify(inventedMap()) }]);
  if (!check.ok) throw new Error('the invented map no longer passes the checker');
  return { preview: check.preview, warnings: check.warnings };
}

/**
 * Drags files from the computer onto an element of the page and, by default, lets them go. As in a
 * browser, only a page that takes the drag over it (`dragover` prevented) is given the drop.
 */
export function dragFiles(onto: Element, files: readonly File[], letGo = true): DragEvent {
  const dataTransfer = new DataTransfer();
  for (const file of files) dataTransfer.items.add(file);
  const send = (type: string): DragEvent => {
    const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer });
    onto.dispatchEvent(event);
    return event;
  };
  send('dragenter');
  const over = send('dragover');
  return letGo && over.defaultPrevented ? send('drop') : over;
}
