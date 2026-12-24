import type { WayfindingMapV2 } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import {
  inventedMap,
  inventedPreview,
  wayfindingLink,
  WID,
} from '../features/wayfinding/wayfinding.test-support.ts';
import { wayfindingApp } from './mediaLibrary.test-support.ts';
import { publishEffects, storedMap, versionDifference } from './wayfindingHistory.ts';

type Edit = (map: {
  places: { features: { properties: Record<string, unknown> }[] };
  paths: { features: { properties: Record<string, unknown> }[] };
}) => void;

function edited(edit: Edit): WayfindingMapV2 {
  const map = inventedMap();
  edit(map as unknown as Parameters<Edit>[0]);
  return storedMap(map);
}

describe('what a version has that the published one has not', () => {
  it('is said in counts, layer by layer, and never with a name', () => {
    const published = edited(() => undefined);
    const version = edited((map) => {
      const [gate, kiosk, plant] = map.places.features;
      gate!.properties['name'] = 'North gate';
      kiosk!.properties['audience'] = 'hidden';
      plant!.properties['ref'] = 'boiler';
      map.paths.features[0]!.properties['name'] = 'Main walk';
    });
    const lines = versionDifference(published, version);
    expect(lines).toEqual([
      { layer: 'Places', changes: ['1 added', '1 removed', '1 renamed', '1 now hidden'] },
      { layer: 'Paths', changes: ['1 renamed'] },
    ]);
    expect(JSON.stringify(lines)).not.toMatch(/gate|kiosk|plant|boiler|walk/i);
  });

  it('is nothing for the same map', () => {
    expect(versionDifference(storedMap(inventedMap()), storedMap(inventedMap()))).toEqual([]);
  });

  it('is not worked out from something that is not a map', () => {
    expect(() => storedMap({ format: 2 })).toThrow('This version could not be read as a map.');
  });
});

describe('what a publish means for links, Wayfinding apps and addresses', () => {
  const places = inventedPreview().preview.places;
  const older = places.filter((place) => place.ref !== 'kiosk');

  it('names the active links and the apps of this map whose place the version lacks', () => {
    const effects = publishEffects({
      mapId: WID(101),
      places: older,
      publishedPlaces: places,
      links: [
        wayfindingLink(1, { label: 'Kiosk sign', startRef: 'KIOSK' }),
        wayfindingLink(2, { label: 'Gate sign', startRef: 'Front-Gate' }),
        wayfindingLink(3, { label: 'Any start', startRef: null }),
        wayfindingLink(4, {
          label: 'Old kiosk sign',
          startRef: 'kiosk',
          revokedAt: '2026-12-19T04:00:00.000Z',
        }),
      ],
      apps: [
        wayfindingApp(1, { name: 'Kiosk screen', mapId: WID(101), hereRef: 'Kiosk' }),
        wayfindingApp(2, { name: 'Gate screen', mapId: WID(101), hereRef: 'front-gate' }),
        wayfindingApp(3, { name: 'Another map', mapId: WID(102), hereRef: 'kiosk' }),
      ],
    });
    expect(effects.links.map((link) => link.label)).toEqual(['Kiosk sign']);
    expect(effects.apps.map((app) => app.name)).toEqual(['Kiosk screen']);
    expect(effects.lostPlaces.map((place) => place.name)).toEqual(['Visitor kiosk']);
  });

  it('is nothing when the version has every place of the published one', () => {
    expect(
      publishEffects({
        mapId: WID(101),
        places,
        publishedPlaces: older,
        links: [wayfindingLink(1, { startRef: 'kiosk' })],
        apps: [wayfindingApp(1, { mapId: WID(101), hereRef: 'kiosk' })],
      }),
    ).toEqual({ links: [], apps: [], lostPlaces: [] });
  });
});
