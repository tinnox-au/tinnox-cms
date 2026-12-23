import type { WayfindingPlaceListMatch } from '@tinnox/domain';
import { WAYFINDING_PLACE_LIST_LIMITS } from '@tinnox/domain';
import { describe, expect, it } from 'vitest';
import { inventedMap, wayfindingVersion } from '../features/wayfinding/wayfinding.test-support.ts';
import {
  editsOf,
  PLACE_LIST_NOT_UTF8,
  PLACE_LIST_TOO_LARGE,
  PLACE_LIST_UNREADABLE,
  placeListSummary,
  readPlaceFile,
  readPlaceText,
  storedMap,
  versionToChange,
} from './placeList.ts';

const BASE = storedMap(inventedMap());
const file = (...parts: BlobPart[]) => new File(parts, 'list.csv');

describe('readPlaceFile', () => {
  it('matches the rows of a UTF-8 file, with a byte order mark or without', async () => {
    for (const mark of ['', '\uFEFF']) {
      const read = await readPlaceFile(
        file(`${mark}Reference;Name;Phone\nkiosk;Café Zoë;0\n`),
        BASE,
      );
      expect(read).toMatchObject({
        ok: true,
        unread: ['Phone'],
        matches: [{ outcome: 'change', row: 2, change: { name: 'Café Zoë' } }],
      });
    }
  });

  it.each([
    ['Windows-1252', new Uint8Array([0x4e, 0x61, 0x6d, 0x65, 0x2c, 0xe9])],
    ['UTF-16 with its mark', new Uint8Array([0xff, 0xfe, 0x4e, 0x00])],
    ['UTF-16 without one', new Uint8Array([0x4e, 0x00, 0x61, 0x00])],
    ['a workbook (a ZIP archive)', new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00])],
  ])('refuses %s with what to do', async (_, bytes) => {
    expect(await readPlaceFile(file(bytes), BASE)).toEqual({
      ok: false,
      message: PLACE_LIST_NOT_UTF8,
    });
  });

  it('refuses a file over the limit without reading it, and one the browser cannot read', async () => {
    const large = file('a'.repeat(WAYFINDING_PLACE_LIST_LIMITS.maxBytes + 1));
    large.arrayBuffer = () => Promise.reject(new Error('it was read'));
    expect(await readPlaceFile(large, BASE)).toEqual({ ok: false, message: PLACE_LIST_TOO_LARGE });
    const gone = file('Reference,Name\n');
    gone.arrayBuffer = () => Promise.reject(new Error('NotReadableError'));
    expect(await readPlaceFile(gone, BASE)).toEqual({ ok: false, message: PLACE_LIST_UNREADABLE });
  });

  it('reads pasted cells, and holds them to the same limit in bytes', () => {
    expect(readPlaceText('Reference\tName\nkiosk\tDesk\n', BASE)).toMatchObject({
      ok: true,
      matches: [{ outcome: 'change', row: 2, change: { name: 'Desk' } }],
    });
    // Fewer characters than the limit, more bytes.
    const wide = 'é'.repeat(WAYFINDING_PLACE_LIST_LIMITS.maxBytes / 2 + 1);
    expect(readPlaceText(wide, BASE)).toEqual({ ok: false, message: PLACE_LIST_TOO_LARGE });
  });

  it('says which row a refusal is about', async () => {
    expect(await readPlaceFile(file('Reference,Name\nkiosk,"Desk\n'), BASE)).toEqual({
      ok: false,
      message:
        'Row 2: A cell of this row opens with a quotation mark that is never closed. Close it or remove it.',
    });
  });
});

const place = (ref: string) => ({ ref, name: ref, kind: 'room', code: null, level: 'G' }) as const;
const MATCHES: readonly WayfindingPlaceListMatch[] = [
  { outcome: 'change', row: 2, place: place('a'), change: { name: 'A', kind: 'shop' }, notes: [] },
  { outcome: 'change', row: 3, place: place('b'), change: { kind: 'office' }, notes: ['x'] },
  { outcome: 'unchanged', row: 4, place: place('c'), change: {}, notes: [] },
  { outcome: 'unmatched', row: 5, label: 'd', message: 'No.' },
  { outcome: 'refused', row: 6, label: 'e', message: 'No.' },
  { outcome: 'refused', row: 7, label: 'f', message: 'No.' },
];

describe('what is saved and said', () => {
  it('makes edits of the kept rows alone', () => {
    expect(editsOf(MATCHES, new Set(['2', '3', '4', '5']))).toEqual([
      { edit: 'name', ref: 'a', to: 'A' },
      { edit: 'kind', ref: 'a', to: 'shop' },
      { edit: 'kind', ref: 'b', to: 'office' },
    ]);
    expect(editsOf(MATCHES, new Set())).toEqual([]);
  });

  it('counts every kind of row, and how many changes are chosen', () => {
    const rest = [
      '1 row fits no one place.',
      '2 rows are refused.',
      '1 row says nothing new.',
      '1 row holds something a list does not change.',
    ];
    expect(placeListSummary(MATCHES, new Set(['2', '3']))).toEqual(['2 places change.', ...rest]);
    expect(placeListSummary(MATCHES, new Set(['2']))).toEqual(['1 of 2 changes chosen.', ...rest]);
    expect(placeListSummary([], new Set())).toEqual(['No row changes a place.']);
  });
});

describe('versionToChange', () => {
  const draft = (n: number, day: string) =>
    wayfindingVersion(n, { importedAt: `2026-12-${day}T00:00:00.000Z` });
  const published = wayfindingVersion(9, {
    status: 'published',
    importedAt: '2026-12-10T00:00:00.000Z',
  });
  const earlier = wayfindingVersion(8, { status: 'earlier' });

  it('is the newest draft unless the published version is newer', () => {
    const [newer, newest, older] = [draft(1, '11'), draft(2, '12'), draft(3, '09')];
    expect(versionToChange([newest, newer, published])).toBe(newest);
    expect(versionToChange([published, older])).toBe(published);
    expect(versionToChange([earlier])).toBe(earlier);
    expect(versionToChange([])).toBeNull();
  });
});
