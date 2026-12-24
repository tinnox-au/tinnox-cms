/**
 * Fixtures of the wayfinding pages' tests (CMS-116, step 2.4). Every map here is INVENTED, around
 * longitude 135, latitude -30, with made-up names: no real map enters the repository.
 */
import type { WayfindingLinkDto, WayfindingMapDto, WayfindingVersionDto } from '@tinnox/contracts';
import { checkPickedFiles, type CheckedHere } from '../../lib/wayfinding.ts';

/** A well-formed id of these fixtures: maps 1xx, versions 2xx, links 3xx. */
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

/** The same yard as a format 1 map (stage 1A): its roads, places and areas files. */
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
