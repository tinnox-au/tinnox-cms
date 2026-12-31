// Maps for the player's tests (CMS-117, step 3.3). The yard is INVENTED, around longitude 135,
// latitude -30, with made-up names: no real map enters the repository. It is a public document
// as a publish stores one (every feature public), so a screen can draw it as it stands.
import { isMediaItem } from '@tinnox/contracts';
import type {
  ManifestAppItem,
  ManifestItem,
  ManifestV7,
  ManifestWayfindingItem,
  ManifestWayfindingMap,
} from '@tinnox/contracts';
import { makeManifestV3, sha256Of } from './fakes.test-support.ts';

const fc = (features: unknown[]) => ({ type: 'FeatureCollection', features });

/**
 * One outdoor level, "Ground", with three public places on one public path: the Front gate (a
 * gate), the Visitor kiosk (information, where the screen stands in these tests) and the Yard
 * café (a café in the category Food), 0.0003 degrees of longitude (about 29 m) apart.
 */
export function inventedMapDocument(): Record<string, unknown> {
  const place = (
    ref: string,
    kind: string,
    name: string,
    lon: number,
    category: string | null,
  ) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [lon, -30.00001] },
    properties: {
      ref,
      level: 'ground',
      kind,
      name,
      code: null,
      audience: 'public',
      ...(category === null ? {} : { category }),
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
      place('front-gate', 'gate', 'Front gate', 135.00001, null),
      place('kiosk', 'information', 'Visitor kiosk', 135.00031, null),
      place('cafe', 'cafe', 'Yard café', 135.00061, 'food'),
    ]),
    paths: fc([
      {
        type: 'Feature',
        geometry: {
          type: 'LineString',
          coordinates: [
            [135, -30],
            [135.0003, -30],
            [135.0006, -30],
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
          audience: 'public',
        },
      },
    ]),
    connectors: fc([]),
  };
}

/** The yard with two ways from the kiosk to the café: `short`, 29 m, and `long`, round it. */
export function twoWaysMapDocument(): Record<string, unknown> {
  const document = inventedMapDocument();
  const { features } = document['paths'] as { features: [Record<string, object>] };
  const [path] = features;
  const along = (ref: string, coordinates: number[][]) => ({
    ...path,
    geometry: { type: 'LineString', coordinates },
    properties: { ...path['properties'], ref },
  });
  const [from, to] = [135.0003, 135.0006];
  return {
    ...document,
    paths: fc([
      along('short', [
        [from, -30],
        [to, -30],
      ]),
      along('long', [
        [from, -30],
        [from, -30.0004],
        [to, -30.0004],
        [to, -30],
      ]),
    ]),
  };
}

/** A map's bytes as the server would serve them, and the `map` a manifest names them by. */
export interface TestMap {
  readonly data: Uint8Array<ArrayBuffer>;
  readonly map: ManifestWayfindingMap;
}

/** The document as JSON bytes, with its size and SHA-256 worked out from those bytes. */
export function makeMap(document: unknown = inventedMapDocument()): Promise<TestMap> {
  return makeMapOfBytes(new TextEncoder().encode(JSON.stringify(document)));
}

/** Any bytes as a map's file, with their size and SHA-256. */
export async function makeMapOfBytes(data: Uint8Array<ArrayBuffer>): Promise<TestMap> {
  return {
    data,
    map: { assetId: crypto.randomUUID(), bytes: data.byteLength, sha256: await sha256Of(data) },
  };
}

/** A wayfinding item that draws `map`, standing at the Visitor kiosk, facing north, no code. */
export function makeWayfindingItem(
  map: ManifestWayfindingMap,
  overrides: Partial<ManifestWayfindingItem> = {},
): ManifestWayfindingItem {
  return {
    kind: 'wayfinding',
    appId: crypto.randomUUID(),
    durationMs: 30_000,
    map,
    hereRef: 'kiosk',
    facingDegrees: 0,
    categories: [],
    code: null,
    ...overrides,
  };
}

/** A Directory app (CMS-142), which only manifest version 7 carries. */
export function makeDirectoryItem(durationMs = 20_000): ManifestAppItem {
  return {
    kind: 'app',
    appId: crypto.randomUUID(),
    durationMs,
    content: {
      type: 'directory',
      settings: {
        title: 'Level 1',
        columns: [{ kind: 'text', header: 'Tenant' }],
        rows: [['Reception'], ['Plant hire']],
        sort: 'manual',
        titleBarColour: '#000000',
        titleTextColour: '#ffffff',
        headerRowColour: '#222222',
        headerTextColour: '#ffffff',
        rowStripeColour: '#111111',
        rowSlots: 'auto',
        textSize: 'auto',
        pageSeconds: 10,
        textColour: '#ffffff',
        backgroundColour: '#000000',
      },
    },
  };
}

/** A v7 manifest of these items in one playlist (v3 defaults); media items get no windows. */
export function makeManifestV7(
  items: readonly ManifestItem[],
  overrides: Partial<ManifestV7> = {},
): ManifestV7 {
  const { schemaVersion: _version, assets: _assets, ...base } = makeManifestV3([]);
  return {
    ...base,
    schemaVersion: 7,
    assets: items.map((item): ManifestV7['assets'][number] =>
      isMediaItem(item) ? { availableFrom: null, availableUntil: null, ...item } : item,
    ),
    ...overrides,
  };
}
