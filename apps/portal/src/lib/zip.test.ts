import { describe, expect, it } from 'vitest';
import { storedZip } from './zip.ts';

const bytes = (text: string) => new TextEncoder().encode(text);
const hex = (value: Uint8Array) =>
  [...value].map((byte) => byte.toString(16).padStart(2, '0')).join('');

describe('storedZip', () => {
  it('writes byte for byte what Python’s zipfile writes for the same files, stored', () => {
    // zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0)), create_system 3, ZIP_STORED.
    const golden =
      '504b030414000000000000002100ee921a0d13000000130000000d0000006d616e69666573742e6a736f6e7b22' +
      '76657273696f6e223a22312e302e30227d504b030414000000000000002100ca73929a10000000100000000c00' +
      '0000756e69742e67656f6a736f6e7b226e616d65223a22436166c3a9227d504b01021403140000000000000021' +
      '00ee921a0d13000000130000000d00000000000000000000008001000000006d616e69666573742e6a736f6e50' +
      '4b0102140314000000000000002100ca73929a10000000100000000c000000000000000000000080013e000000' +
      '756e69742e67656f6a736f6e504b0506000000000200020075000000780000000000';
    expect(
      hex(
        storedZip([
          { name: 'manifest.json', data: bytes('{"version":"1.0.0"}') },
          { name: 'unit.geojson', data: bytes('{"name":"Café"}') },
        ]),
      ),
    ).toBe(golden);
  });

  it.each([
    '../unit.geojson',
    '/unit.geojson',
    'a/unit.geojson',
    'a\\unit.geojson',
    'C:unit.geojson',
    '=unit.geojson',
    'unit.html',
    'unit.geojson\n',
    'Unit.geojson',
    '..',
    '',
  ])('refuses the name %j, which is no file of a map archive', (name) => {
    expect(() => storedZip([{ name, data: bytes('{}') }])).toThrow(RangeError);
  });

  it('refuses one name twice', () => {
    const file = { name: 'unit.geojson', data: bytes('{}') };
    expect(() => storedZip([file, file])).toThrow(RangeError);
  });
});
