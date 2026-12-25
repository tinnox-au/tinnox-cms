import type { WayfindingPlaceListMatch } from '@tinnox/domain';
import { WAYFINDING_PLACE_LIST_LIMITS } from '@tinnox/domain';
import { describe, expect, it } from 'vitest';
import { inventedMap, withRoom } from '../features/wayfinding/wayfinding.test-support.ts';
import {
  editsOf,
  PLACE_LIST_NOT_UTF8,
  PLACE_LIST_TOO_LARGE,
  PLACE_LIST_UNREADABLE,
  placeListSummary,
  readPlaceFile,
  readPlaceText,
  refusedPlaces,
  roomsOfList,
} from './placeList.ts';
import { checkForEditing } from './wayfinding.ts';
import { PLACE_KIND_LABELS } from './wayfindingPlaces.ts';

const BASE = checkForEditing(inventedMap()).checked;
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

  it('knows every use by the word the portal shows for it', () => {
    for (const [kind, label] of Object.entries(PLACE_KIND_LABELS)) {
      const read = readPlaceText(`Reference,Use\nfront-gate,${label}\n`, BASE);
      expect(read, label).toMatchObject({
        ok: true,
        matches: [kind === 'gate' ? { outcome: 'unchanged' } : { change: { kind } }],
      });
    }
  });

  it('says which row a refusal is about', async () => {
    expect(await readPlaceFile(file('Reference,Name\nkiosk,"Desk\n'), BASE)).toEqual({
      ok: false,
      message:
        'Row 2: A cell of this row opens with a quotation mark that is not closed in the same cell. Close it or remove it.',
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

describe('roomsOfList (T24)', () => {
  const lines = (text: string, kept: readonly string[], room = 'Visitor kiosk', hidden = false) => {
    const document = withRoom(inventedMap(), room) as unknown as {
      places: { features: { properties: Record<string, unknown> }[] };
    };
    for (const { properties } of document.places.features) {
      if (hidden && properties['ref'] === 'kiosk') properties['audience'] = 'hidden';
    }
    const base = checkForEditing(document).checked;
    const list = readPlaceText(text, base);
    return roomsOfList(base.map, list.ok ? list.matches : [], new Set(kept)).map(
      ({ does, message }) => [does, message],
    );
  };

  it('names the room that a kept rename renames, and none of a row taken out or a room with the new name', () => {
    const rename = 'Reference,Name\nkiosk,Desk\n';
    expect(lines(rename, ['2'])).toEqual([
      ['renamed', 'The room “Visitor kiosk” (Ground) is renamed “Desk” with its place.'],
    ]);
    expect(lines(rename, [])).toEqual([]);
    expect(lines(rename, ['2'], 'Desk')).toEqual([]);
    expect(lines('Reference,Use\nkiosk,cafe\n', ['2'])).toEqual([]);
    // A room of another name is left, and said as before.
    expect(lines(rename, ['2'], 'Store')).toEqual([
      [
        'left',
        'The room “Store” keeps its name on the visitors’ map (Ground), although its place is now “Desk”.',
      ],
    ]);
  });

  it('hides no room: a list cannot hide a place, so the room of a hidden one is left', () => {
    const left = [
      [
        'left',
        'The room “Visitor kiosk” stays on the visitors’ map (Ground), although its place “Desk” is hidden: visitors still see it and its name. The place was hidden before, so its room is not changed now.',
      ],
    ];
    expect(lines('Reference,Name\nkiosk,Desk\n', ['2'], 'Visitor kiosk', true)).toEqual(left);
    // Its use alone is a change of the place too.
    expect(lines('Reference,Use\nkiosk,cafe\n', ['2'], 'Visitor kiosk', true)).toEqual([
      [
        'left',
        'The room “Visitor kiosk” stays on the visitors’ map (Ground), although its place “Visitor kiosk” is hidden: visitors still see it and its name. The place was hidden before, so its room is not changed now.',
      ],
    ]);
  });
});

describe('refusedPlaces', () => {
  it('gives a fault at a place its row and name, and leaves the others as they are', () => {
    const list = readPlaceText('Reference,Name\nkiosk,Desk\n', BASE);
    const matches = list.ok ? list.matches : [];
    const detail = (path: string) => ({ path, message: 'No. (some_code)' });
    expect(
      refusedPlaces(
        ['places.features.1', 'places.features.0', 'places.features.99', 'paths.features.1'].map(
          detail,
        ),
        BASE.map,
        matches,
      ).map(({ where, feature, code }) => [where, feature, code]),
    ).toEqual([
      ['Row 2', 'Visitor kiosk', 'some_code'],
      ['Places', 'Front gate', 'some_code'],
      ['Places, feature 100', null, 'some_code'],
      ['Paths, feature 2', null, 'some_code'],
    ]);
  });
});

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
