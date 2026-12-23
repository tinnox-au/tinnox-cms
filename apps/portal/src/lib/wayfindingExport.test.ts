import type { WayfindingMapV2 } from '@tinnox/contracts';
import { completeImdfImport, importImdf } from '@tinnox/domain';
import { describe, expect, it } from 'vitest';
import { inventedMap, wayfindingVersion } from '../features/wayfinding/wayfinding.test-support.ts';
import { checkPickedFiles } from './wayfinding.ts';
import {
  EMPTY_VENUE,
  exportFileName,
  geojsonFile,
  imdfFile,
  venueErrors,
  type VenueDraft,
} from './wayfindingExport.ts';
import { storedMap } from './wayfindingHistory.ts';

const VENUE: VenueDraft = {
  category: 'university',
  address: '1 Made Up Street',
  locality: 'Nowhere',
  country: 'au',
  province: 'au-sa',
  postalCode: '5000',
};

/** The invented map with a room round its kiosk, so that IMDF has a unit to place it in. */
function mapWithArea(): WayfindingMapV2 {
  const map = inventedMap();
  (map['areas'] as { features: unknown[] }).features.push({
    type: 'Feature',
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [135.0002, -30.0001],
          [135.0004, -30.0001],
          [135.0004, -29.9999],
          [135.0002, -29.9999],
          [135.0002, -30.0001],
        ],
      ],
    },
    properties: {
      ref: 'hall',
      level: 'ground',
      kind: 'lobby',
      name: '=HYPERLINK("http://x.test")<script>',
      audience: 'public',
    },
  });
  return storedMap(map);
}

/** The files of a ZIP that stores them, read by its local headers: what an unzip tool reads. */
function unzip(zip: Uint8Array): Map<string, unknown> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const text = new TextDecoder();
  const files = new Map<string, unknown>();
  let at = 0;
  while (view.getUint32(at, true) === 0x04034b50) {
    const size = view.getUint32(at + 18, true);
    const name = at + 30;
    const data = name + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
    files.set(
      text.decode(zip.subarray(name, data)),
      JSON.parse(text.decode(zip.subarray(data, data + size))),
    );
    at = data + size;
  }
  return files;
}

const options = { mapId: 'm-1', title: 'Invented Campus', created: '2026-12-23T01:02:03.000Z' };

describe('the GeoJSON file', () => {
  it('is one FeatureCollection of the whole map, hidden places included, each feature with its layer', () => {
    const document = inventedMap();
    const file = JSON.parse(geojsonFile(storedMap(document))) as {
      type: string;
      features: { type: string; geometry: object; properties: { layer: string; ref: unknown } }[];
    };
    expect(file.type).toBe('FeatureCollection');
    for (const feature of file.features) {
      expect(Object.keys(feature).sort()).toEqual(['geometry', 'properties', 'type']);
      expect(feature.type).toBe('Feature');
    }
    expect(file.features.map(({ properties }) => [properties.layer, properties.ref])).toEqual([
      ['levels', 'ground'],
      ['places', 'front-gate'],
      ['places', 'kiosk'],
      ['places', 'plant'],
      ['paths', null],
      ['paths', null],
    ]);
  });

  it('imports again as the very document it was made from', () => {
    const document = inventedMap();
    const text = geojsonFile(storedMap(document));
    const check = checkPickedFiles([{ name: 'map.geojson', text }]);
    if (!check.ok) throw new Error('the file was refused');
    expect(JSON.stringify(check.checked.map)).toBe(JSON.stringify(storedMap(document)));
  });
});

describe('the IMDF file', () => {
  it('holds one file per type under a fixed name, whatever the map’s own text says', () => {
    const { zip } = imdfFile(mapWithArea(), VENUE, options);
    const files = unzip(zip);
    expect([...files.keys()]).toEqual([
      'manifest.json',
      'address.geojson',
      'amenity.geojson',
      'level.geojson',
      'unit.geojson',
      'venue.geojson',
    ]);
    expect(files.get('manifest.json')).toEqual({
      version: '1.0.0',
      created: '2026-12-23T01:02:03.000Z',
      generated_by: 'TINNOX CMS',
      language: 'en-AU',
      extensions: null,
    });
    expect(JSON.stringify(files.get('address.geojson'))).toContain('"AU-SA"');
    expect(JSON.stringify(files.get('venue.geojson'))).toContain('"Invented Campus"');
  });

  it('comes back as the map it was made from, and exports the same file again', () => {
    const read = (zip: Uint8Array) => {
      const files = unzip(zip);
      const manifest = files.get('manifest.json');
      files.delete('manifest.json');
      const imported = importImdf({
        manifest,
        files: new Map([...files].map(([name, file]) => [name.replace('.geojson', ''), file])),
      });
      if (!imported.ok) throw new Error('the archive was refused');
      return imported.draft;
    };
    const first = read(imdfFile(mapWithArea(), VENUE, options).zip);
    expect(first.places.features.map((place) => place.properties.name)).toContain('Visitor kiosk');
    const [ground] = first.levels.features;
    // IMDF has no paths (R15): a person draws them again.
    const complete = completeImdfImport(
      first,
      mapWithArea().paths.features.map((path) => ({
        ...path,
        properties: { ...path.properties, level: ground?.properties.ref ?? '' },
      })),
    );
    if (!complete.ok) throw new Error('not a map');
    const second = imdfFile(complete.map, VENUE, options);
    expect(read(second.zip)).toEqual(first);
  });

  it('gives every feature the same id in two files made at different times', () => {
    const [early, late] = [options.created, '2027-03-01T00:00:00.000Z'].map((created) => {
      const files = unzip(imdfFile(mapWithArea(), VENUE, { ...options, created }).zip);
      files.delete('manifest.json');
      return files;
    });
    expect(late).toEqual(early);
    // And another map, with the same references, has ids of its own.
    const other = unzip(imdfFile(mapWithArea(), VENUE, { ...options, mapId: 'm-2' }).zip);
    expect(other.get('level.geojson')).not.toEqual(early?.get('level.geojson'));
  });

  it('counts what IMDF cannot hold, by layer, and names nothing', () => {
    const { leftOut } = imdfFile(mapWithArea(), VENUE, options);
    expect(leftOut).toEqual(['Places: 2', 'Paths: 2']);
  });
});

describe('the venue’s fields', () => {
  it('need a kind of venue, an address, a town and a country code', () => {
    expect(venueErrors(EMPTY_VENUE)).toEqual({
      category: 'Choose the kind of venue.',
      address: 'Enter the street address.',
      locality: 'Enter the town or suburb.',
    });
    expect(venueErrors(VENUE)).toEqual({});
  });

  it('refuse text that shows nothing, at its field', () => {
    const blank = '\u3164\u2800';
    expect(venueErrors({ ...VENUE, address: blank, locality: blank, postalCode: blank })).toEqual({
      address: 'The address must be one line of readable text, at most 200 characters.',
      locality: 'The town or suburb must be one line of readable text, at most 200 characters.',
      postalCode: 'The postcode must be one line of readable text, at most 200 characters.',
    });
  });

  it('refuse a country or a state that is not a code, and text of more than one line', () => {
    expect(
      venueErrors({ ...VENUE, country: 'Australia', province: 'SA', address: 'a\nb' }),
    ).toEqual({
      address: 'The address must be one line of readable text, at most 200 characters.',
      country: 'Enter the two letters of the country, such as AU.',
      province: 'Enter the state with its country, such as AU-SA, or leave it empty.',
    });
    expect(venueErrors({ ...VENUE, country: 'NZ', province: 'AU-SA' }).province).toBe(
      'Enter the state with its country, such as AU-SA, or leave it empty.',
    );
  });
});

describe('the file’s name', () => {
  it('is made of the import’s day and the version’s id, never of the map’s text', () => {
    const version = wayfindingVersion(1);
    expect(exportFileName(version, 'geojson')).toBe('wayfinding-map-2026-12-19-00000201.geojson');
    expect(exportFileName(version, 'imdf')).toBe('wayfinding-map-2026-12-19-00000201-imdf.zip');
  });
});
