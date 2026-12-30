import { WayfindingMapV2Schema } from '@tinnox/contracts';
import * as domain from '@tinnox/domain';
import type { WayfindingPlaceListMatch } from '@tinnox/domain';
import {
  applyWayfindingPlaceEdits,
  WAYFINDING_PLACE_LIST_LIMITS,
  writeWayfindingPlaceList,
} from '@tinnox/domain';
import { describe, expect, it, vi } from 'vitest';
import { inventedMap, withRoom } from '../features/wayfinding/wayfinding.test-support.ts';
import {
  changesEmergency,
  editsOf,
  PLACE_LIST_NOT_UTF8,
  PLACE_LIST_TOO_LARGE,
  PLACE_LIST_UNREADABLE,
  placeListKey,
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

describe('new places in a list', () => {
  const text = [
    'Reference,Code,Name,Use,Latitude,Longitude,Audience,Category,Hours',
    ',Q-5,Studio,room,-30.00001,135.00020,public,food,9 am',
    ',,Counter,reception,-30.00001,135.00005,public,food,9 am',
    'kiosk,,Desk,shop,-30.00002,135.00002,hidden,food,9 am',
  ].join('\n');
  const read = (input = text, base = BASE) => {
    const list = readPlaceText(input, base);
    if (!list.ok) throw new Error('the list must read');
    return list.matches;
  };
  const all = new Set(['2', '3', '4', '5']);

  it('adds only kept rows, with fresh random references and no extra columns', () => {
    const matches = read();
    const edits = editsOf(matches, new Set(['2', '4']));
    expect(edits).toMatchObject([
      {
        edit: 'add',
        to: {
          name: 'Studio',
          code: 'Q-5',
          audience: 'hidden',
          kind: 'room',
          level: 'ground',
          position: [135.0002, -30.00001],
          category: null,
          hours: null,
        },
      },
      { edit: 'name', ref: 'kiosk', to: 'Desk' },
      { edit: 'kind', ref: 'kiosk', to: 'shop' },
    ]);
    const refs = [edits[0], ...editsOf(read(), all).slice(0, 2)].map((edit) => edit?.ref);
    for (const ref of refs)
      expect(ref).toMatch(
        /^place-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
      );
    expect(new Set(refs).size).toBe(3);
  });

  it('adds nothing twice, by code or by position, and a download then upload changes nothing', () => {
    const result = applyWayfindingPlaceEdits(BASE, editsOf(read(), all));
    if (!result.ok) throw new Error('a valid list should save');
    expect(result.checked.map.places.features).toHaveLength(5);
    const again = read(text, result.checked);
    expect(again.map(({ outcome }) => outcome)).toEqual(['unchanged', 'refused', 'unchanged']);
    expect(editsOf(again, all)).toEqual([]);
    const downloaded = writeWayfindingPlaceList(result.checked.map);
    expect(downloaded.split('\r\n')[0]).toBe(
      '"Reference","Building","Level","Room code","Name","Use","Audience"',
    );
    const uploaded = read(downloaded, result.checked);
    expect(uploaded.map(({ outcome }) => outcome)).toEqual(Array(5).fill('unchanged'));
    expect(editsOf(uploaded, new Set(['2', '3', '4', '5', '6']))).toEqual([]);
  });

  it('keeps the row’s reference from preview to Save, even when an earlier row is unticked', () => {
    const matches = read();
    const preview = editsOf(matches, all);
    const kept = editsOf(matches, new Set(['3', '4']));
    expect(kept[0]?.ref).toBe(preview[1]?.ref);
    const result = applyWayfindingPlaceEdits(BASE, kept);
    if (!result.ok) throw new Error('a valid list should save');
    const faults = refusedPlaces(
      ['places.features.3', 'places.features.3.geometry.coordinates'].map((path) => ({
        path,
        message: 'No. (some_code)',
      })),
      result.checked.map,
      matches,
    );
    expect(faults).toMatchObject([
      { where: 'Row 3', feature: 'Counter' },
      { where: 'Row 3', feature: 'Counter' },
    ]);
  });

  it('counts additions and changes independently when taking out rows', () => {
    const matches = read();
    expect(placeListSummary(matches, all).join(' ')).toContain('2 new places. 1 place changes.');
    expect(placeListSummary(matches, new Set(['3'])).join(' ')).toContain(
      '1 of 2 new places chosen. 0 of 1 change chosen.',
    );
    expect(
      placeListSummary(read('Name,Use,Lat,Lon\nRoom,office,-30.00001,135.00001'), all),
    ).toEqual(['1 new place.']);
  });

  it('says when a kept row makes a place an emergency place, or stops it being one', () => {
    const map = WayfindingMapV2Schema.parse(inventedMap());
    const gate = map.places.features.find(({ properties }) => properties.ref === 'front-gate');
    if (gate === undefined) throw new Error('the invented map has a front gate');
    gate.properties.kind = 'aed';
    const list = read(
      'Ref,Name,Use\nkiosk,Desk,first aid\nfront-gate,Gate,gate',
      checkForEditing(map).checked,
    );
    expect(list.map(changesEmergency)).toEqual([true, true]);
    expect(placeListSummary(list, all).join(' ')).toContain(
      '2 changes make places a defibrillator',
    );
    expect(placeListSummary(list, new Set(['3'])).join(' ')).toContain(
      '1 change makes a place a defibrillator',
    );
    expect(placeListSummary(list, new Set()).join(' ')).not.toContain('defibrillator');
    expect(read().some(changesEmergency)).toBe(false);
  });

  it('gives a new row a key of its own values, not of its row or message', () => {
    type Add = Extract<WayfindingPlaceListMatch, { outcome: 'add' }>;
    const toilet: Add = {
      outcome: 'add',
      row: 2,
      level: 'Ground',
      message: 'a',
      to: {
        level: 'ground',
        position: [135, -30],
        name: 'Toilet',
        code: null,
        kind: 'room',
        audience: 'hidden',
        hours: null,
        category: null,
      },
    };
    const others: Partial<Add['to']>[] = [{ level: 'l1' }, { kind: 'office' }, { code: 'Q-7' }];
    for (const other of others) {
      expect(placeListKey({ ...toilet, to: { ...toilet.to, ...other } })).not.toBe(
        placeListKey(toilet),
      );
    }
    expect(placeListKey({ ...toilet, row: 9, message: 'b' })).toBe(placeListKey(toilet));
  });

  it('reads a list without checking the whole map or logging anything', () => {
    const check = vi.spyOn(domain, 'applyWayfindingPlaceEdits');
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => undefined),
    );
    try {
      expect(editsOf(read(), all)).toHaveLength(4);
      expect(check).not.toHaveBeenCalled();
      for (const log of logs) expect(log).not.toHaveBeenCalled();
    } finally {
      for (const spy of [check, ...logs]) spy.mockRestore();
    }
  });

  it('previews a name shared with a hidden addition exactly as at Save', () => {
    // The room is found only by its name, away from the kiosk.
    const base = checkForEditing(withRoom(inventedMap(), 'Front gate')).checked;
    const list = read(
      'Ref,Name,Use,Lat,Lon\nfront-gate,West,gate,,\n,Front gate,room,-30.00001,135.00016',
      base,
    );
    const kept = new Set(['2', '3']);
    const result = applyWayfindingPlaceEdits(base, editsOf(list, kept));
    expect(result.ok && result.rooms.map(({ does }) => does)).toEqual(['left']);
    expect(roomsOfList(base.map, list, kept).map(({ does }) => does)).toEqual(['left']);
    expect(roomsOfList(base.map, list, new Set(['2'])).map(({ does }) => does)).toEqual([
      'renamed',
    ]);
    expect(roomsOfList(base.map, list, new Set(['3']))).toEqual([]);
  });
});
