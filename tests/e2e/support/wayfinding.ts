/**
 * Wayfinding maps in end-to-end runs (CMS-116): an INVENTED map (around longitude 135, latitude
 * -30, made-up names; no real map enters the repository) and a map made through the API for the
 * specs that only need one to exist.
 */
import { wayfindingConfirms } from '../../support/wayfinding-confirms.ts';
import { expect, type Locator } from '@playwright/test';
import type { OperatorApi } from './operator.ts';

/** An invented format 2 map: two public places on a public path, a hidden room on a hidden one. */
export function inventedMap(): unknown {
  const fc = (features: unknown[]) => ({ type: 'FeatureCollection', features });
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

/** Ticks all that a first publish asks by name (DEC-63): every walk and lift free of steps. */
export async function tickNamed(dialog: Locator): Promise<void> {
  const named = dialog.getByTestId('wayfinding-publish-confirms');
  await expect(named).toBeVisible();
  for (const box of await named.getByRole('checkbox').all()) await box.check();
}

/**
 * A map with the invented file imported and published, and one link: what the accessibility scans
 * open. `api` must hold map.publish (an Admin or Owner). Returns the map's id.
 */
export async function publishedMap(api: OperatorApi, name: string): Promise<string> {
  const created = await api.post('/api/wayfinding/maps', {
    name,
    publicTitle: name,
    siteId: null,
  });
  expect(created.status(), await created.text()).toBe(201);
  const mapId = ((await created.json()) as { id: string }).id;
  const imported = await api.post(`/api/wayfinding/maps/${mapId}/versions`, inventedMap());
  expect(imported.status(), await imported.text()).toBe(201);
  const versionId = ((await imported.json()) as { id: string }).id;
  const published = await api.post(`/api/wayfinding/maps/${mapId}/publish`, {
    versionId,
    replacesVersionId: null,
    confirmation: 'public_and_safe_1',
    confirms: wayfindingConfirms(inventedMap()),
  });
  expect(published.status(), await published.text()).toBe(200);
  const link = await api.post(`/api/wayfinding/maps/${mapId}/links`, {
    label: `${name} sign`,
    startRef: 'front-gate',
  });
  expect(link.status(), await link.text()).toBe(201);
  return mapId;
}
