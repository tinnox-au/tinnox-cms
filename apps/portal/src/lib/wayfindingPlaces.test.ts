import {
  isWayfindingAreaEdit,
  WayfindingMapV2Schema,
  type WayfindingDrawingEdit,
  type WayfindingPlaceAdd,
  type WayfindingPlaceEdit,
} from '@tinnox/contracts';
import {
  buildWayfindingGraphV2,
  deriveWayfindingPublicMap,
  wayfindingRectangleRing,
  wayfindingRoomsAfter,
  findWayfindingRouteV2,
  type WayfindingGraphV2,
  WAYFINDING_PLACE_EDIT_REFUSALS,
} from '@tinnox/domain';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import {
  inventedMap,
  withRoom,
  wayfindingLink,
  wayfindingVersion,
  WID,
} from '../features/wayfinding/wayfinding.test-support.ts';
import { wayfindingApp } from './mediaLibrary.test-support.ts';
import { changesEmergency, editsOf, readPlaceText } from './placeList.ts';
import {
  checkStoredDocument,
  emergencyPlacesLost,
  lostPlaceLabeller,
  noStartLabel,
  publicChange,
} from './wayfinding.ts';
import {
  changeLines,
  checkDraft as checkHere,
  checkOutline,
  draftAreas,
  editKey,
  editedRows,
  findPlaces,
  newPlaceEdit,
  newPlaceStart,
  newRoomEdit,
  openVersion,
  onFoundSave,
  onVersion,
  outlineNotes,
  pendingEdits,
  placeRows,
  positionRefusal,
  replacedElsewhere,
  roomsReturning,
  roomsShown,
  startingVersions,
  versionLabel,
  roomFixed,
  roomValues,
  roomWaits,
  settledEdits,
  withEdit,
  withNamesCleared,
  withOutline,
  withoutEdits,
  withoutRooms,
  withRoom as withRoomSet,
  withRoomAgain,
  type DraftCheck,
  type OpenedVersion,
  type PlaceRow,
  type RoomsShown,
  type RoomValues,
} from './wayfindingPlaces.ts';
import type { DrawingJob } from './wayfindingDrawing.ts';

// The seam is this module: a stored document and edits in, what the editor shows out. The yard is
// the invented one: a public gate and kiosk on a public path, a hidden plant room at the end of a
// hidden one.

const opened = openVersion(wayfindingVersion(1), 3, inventedMap());
const { map } = opened.check.checked;
const rows = placeRows(map);
const names = (list: readonly { readonly name: string }[]) => list.map(({ name }) => name);
const rename = (ref: string, to: string): WayfindingPlaceEdit => ({ edit: 'name', ref, to });
const NO_USES = { apps: [], links: [] };
/** A rectangle on the invented yard, in metres from its first path's west end. */
const outline = ([west, south, east, north]: readonly [number, number, number, number]) => {
  const saved = (value: number) => Number(value.toFixed(7));
  const lon = (x: number) => saved(135 + x / 96_300);
  const lat = (y: number) => saved(-30 + y / 111_195);
  return wayfindingRectangleRing([lon(west), lat(south)], [lon(east), lat(north)]);
};
/** A free outline through these corners, in metres. */
const traced = (...corners: readonly (readonly [number, number])[]) =>
  [...corners, corners[0]!].map(([east, north]): [number, number] => [
    Number((135 + east / 96_300).toFixed(7)),
    Number((-30 + north / 111_195).toFixed(7)),
  ]);
const drawn = (at: Parameters<typeof outline>[0], ref = 'area-1') =>
  newRoomEdit(ref, 'ground', 'shop', outline(at));

// Every draft this file checks also goes through the module of the worker (step 4 of the drawing
// tools), copied on its way as the browser copies messages: it has to say the same.
const inWorker: { onmessage?: (event: { data: DrawingJob }) => void; said?: unknown } = {};
vi.stubGlobal(
  'self',
  Object.assign(inWorker, {
    postMessage: (said: unknown) => {
      inWorker.said = structuredClone(said);
    },
  }),
);
await import('./wayfindingDrawing.worker.ts');
let held: OpenedVersion | null = null;
const checkDraft: typeof checkHere = (on, edits, uses) => {
  const { version, versionsSeen, check } = on;
  const base = held === on ? null : { version, versionsSeen, document: check.checked.map };
  held = on;
  inWorker.onmessage?.({ data: structuredClone({ base, edits, uses }) });
  const here = checkHere(on, edits, uses);
  // All of it but the map.
  expect(inWorker.said).toEqual({ ...here, checked: undefined });
  return here;
};
/** `edits` with the room of `withRoom` set so. */
const withRoomTo = (
  on: OpenedVersion,
  edits: readonly WayfindingDrawingEdit[],
  to: Partial<RoomValues>,
) => {
  const { checked } = on.check;
  return withRoomSet(checked, edits, 'room', { ...roomValues(checked, edits, 'room')!, ...to });
};
function passed(check: DraftCheck) {
  if (!check.ok) throw new Error(JSON.stringify(check.refusals));
  return check;
}

describe('a check in the worker', () => {
  it('refuses for each reason there is, as the check in the page does', () => {
    type Layer = { features: { properties: object }[] };
    const map = inventedMap() as { format: 2; levels: Layer; places: Layer };
    const [gate] = map.places.features;
    const aed = { ref: 'aed', kind: 'aed', name: 'Defibrillator' };
    map.places.features.push({ ...gate!, properties: { ...gate!.properties, ...aed } });
    const [ground] = map.levels.features;
    const hidden = { ref: 'plant-floor', ordinal: 1, name: 'Plant floor', short_name: 'P' };
    map.levels.features.push({
      ...ground!,
      properties: { ...ground!.properties, ...hidden, audience: 'hidden' },
    });
    const two = openVersion(wayfindingVersion(1), 1, withRoom(map, 'Visitor kiosk'));
    const add = (ref: string, level: string, lat = -30.00001): WayfindingPlaceEdit => ({
      ...newPlaceEdit(level, [135.0001, lat]),
      ref,
    });
    const named = (edit: WayfindingPlaceEdit, audience: 'public' | 'hidden' = 'hidden') =>
      edit.edit === 'add' ? { ...edit, to: { ...edit.to, name: 'New', audience } } : edit;
    const far = -29.99952;
    const [roomEdit] = withRoomTo(two, [], { name: 'Cupboard', audience: 'public' });
    const other = (areas: object) =>
      openVersion(wayfindingVersion(1), 1, { ...two.check.checked.map, areas });
    const { areas } = two.check.checked.map;
    const parking = structuredClone(areas) as unknown as Layer;
    Object.assign(parking.features[0]!.properties, { kind: 'parking' });
    // As many features as a map can hold: tiny rooms in rows.
    const full = structuredClone(areas) as unknown as {
      features: { geometry: object; properties: object }[];
    };
    for (
      let n = 0;
      two.check.checked.map.places.features.length + full.features.length < 19_996;
      n += 1
    ) {
      const [x, y] = [(n % 200) * 0.3 - 40, Math.floor(n / 200) * 0.3 + 12];
      const { to } = drawn([x, y, x + 0.2, y + 0.2]);
      full.features.push({
        ...full.features[0]!,
        geometry: { type: 'Polygon', coordinates: [to.outline] },
        properties: { ...full.features[0]!.properties, ref: `tiny-${String(n)}`, name: null },
      });
    }
    const on: Record<string, OpenedVersion> = { area_fixed: other(parking), map_full: other(full) };
    const drafts: Record<string, readonly WayfindingDrawingEdit[]> = {
      value_refused: [rename('kiosk', '')],
      place_unknown: [rename('nowhere', 'Desk')],
      place_exists: [named(add('kiosk', 'ground'))],
      emergency_place: [{ edit: 'remove', ref: 'aed' }],
      level_unknown: [named(add('new', 'attic'))],
      edited_twice: [rename('kiosk', 'One'), { edit: 'remove', ref: 'kiosk' }],
      level_hidden: [named(add('new', 'plant-floor'), 'public')],
      outside_level: [named(add('new', 'ground', -29.9))],
      far_from_path: [named(add('new', 'ground', far))],
      door_hidden: [{ edit: 'audience', ref: 'plant', to: 'public' }],
      nothing_public: ['kiosk', 'front-gate', 'aed'].map((ref) => ({
        edit: 'audience',
        ref,
        to: 'hidden',
      })),
      map_refused: Array.from({ length: 250 }, (_, n) =>
        named(add(`new-${String(n)}`, 'ground', far)),
      ),
      area_unknown: [{ ...roomEdit!, ref: 'nowhere' }],
      area_fixed: [roomEdit!],
      area_changed: [{ ...roomEdit!, was: 'another' } as WayfindingDrawingEdit],
      area_disagrees: [
        { ...roomEdit!, edit: 'area_audience', to: 'public' } as WayfindingDrawingEdit,
        { edit: 'audience', ref: 'kiosk', to: 'hidden' },
      ],
      area_exists: [drawn([4, 4, 8, 8], 'room')],
      outline_refused: [drawn([4, 4, 4, 8])],
      areas_cross: [drawn([4, 4, 8, 8]), drawn([6, 6, 10, 10], 'area-2')],
      map_full: [drawn([4, 4, 8, 8])],
    };
    expect(Object.keys(drafts)).toEqual([...WAYFINDING_PLACE_EDIT_REFUSALS]);
    for (const [code, edits] of Object.entries(drafts)) {
      const check = checkDraft(on[code] ?? two, edits, NO_USES);
      expect(check.ok ? [] : check.refusals.map((refusal) => refusal.code), code).toContain(code);
    }
  });
});

describe('the places', () => {
  it('lists every place, the hidden ones too, and finds by name, code, level and kind together', () => {
    expect(names(rows)).toEqual(['Front gate', 'Plant room', 'Visitor kiosk']);
    const coded = editedRows(map, [{ edit: 'code', ref: 'plant', to: 'G.07' }]);
    expect(names(findPlaces(coded, 'g.07'))).toEqual(['Plant room']);
    expect(names(findPlaces(coded, 'INFORMATION'))).toEqual(['Visitor kiosk']);
    expect(names(findPlaces(coded, 'room ground'))).toEqual(['Plant room']);
    expect(names(findPlaces(coded, 'ground'))).toHaveLength(3);
    expect(findPlaces(coded, 'gate kiosk')).toEqual([]);
    expect(findPlaces(coded, '  ')).toBe(coded);
  });

  it('sorts the places of a version once, however often they are asked for (13,000 at each key otherwise)', () => {
    expect(placeRows(map)).toBe(rows);
    // Another reading of the same file is another document, with rows of its own.
    const again = openVersion(wayfindingVersion(1), 3, inventedMap()).check.checked.map;
    expect(placeRows(again)).not.toBe(rows);
    expect(placeRows(again)).toEqual(rows);
  });
});

describe('the version an edit starts from', () => {
  const [draft, published, earlier] = [
    wayfindingVersion(3),
    wayfindingVersion(2, { status: 'published' }),
    wayfindingVersion(1, { status: 'earlier' }),
  ];

  it('is named by what became of it', () => {
    expect(
      [draft, published, earlier].map((version) => versionLabel(version).split(',')[0]),
    ).toEqual(['The draft', 'What visitors see now', 'An earlier version']);
  });

  it('is a waiting draft, with what visitors see as the other choice', () => {
    expect(startingVersions([draft, published, earlier])).toEqual({
      start: draft,
      choices: [draft, published],
    });
  });

  it('is what visitors see when no draft is newer, a later version put aside included', () => {
    const old = wayfindingVersion(0);
    expect(startingVersions([published, old])).toEqual({ start: published, choices: [published] });
    expect(startingVersions([earlier, published]).start).toBe(published);
  });

  describe('with nothing published now (a map withdrawn)', () => {
    // Newest import first, as the list gives them. B was imported after A.
    const published = (n: number, at: string) =>
      wayfindingVersion(n, { status: 'earlier', publishedAt: at });

    it('is what visitors saw last, not an older draft: its changes would be lost', () => {
      const [b, a] = [published(2, '2026-12-20T03:00:00.000Z'), wayfindingVersion(1)];
      expect(startingVersions([b, a])).toEqual({ start: b, choices: [b] });
    });

    it('is a draft newer than what visitors saw last, with that as the other choice', () => {
      const [newer, b] = [wayfindingVersion(3), published(2, '2026-12-20T03:00:00.000Z')];
      expect(startingVersions([newer, b, wayfindingVersion(1)])).toEqual({
        start: newer,
        choices: [newer, b],
      });
    });

    it('is the version published last, by when it was, not the newest import of them', () => {
      // The older one was published again after the newer one: it is what visitors saw last.
      const [newer, again] = [
        published(2, '2026-12-20T03:00:00.000Z'),
        published(1, '2026-12-21T03:00:00.000Z'),
      ];
      expect(startingVersions([newer, again])).toEqual({ start: again, choices: [again] });
      // A draft between the two is older than neither's publish, but newer in the list than it.
      const between = wayfindingVersion(5);
      expect(startingVersions([newer, between, again])).toEqual({
        start: between,
        choices: [between, again],
      });
    });
  });

  it('is the newest one when nothing is published and no draft waits, and none without versions', () => {
    expect(startingVersions([earlier])).toEqual({ start: earlier, choices: [earlier] });
    expect(startingVersions([])).toEqual({ start: null, choices: [] });
  });
});

describe('the draft', () => {
  it('holds one edit for each thing of a place, and none that puts it back', () => {
    const once = withEdit(rows, [], rename('kiosk', 'Desk'));
    const twice = withEdit(rows, once, rename('KIOSK', 'Help desk'));
    expect(twice).toEqual([rename('KIOSK', 'Help desk')]);
    expect(withEdit(rows, twice, rename('kiosk', 'Visitor kiosk'))).toEqual([]);
    const moved = withEdit(rows, [], { edit: 'position', ref: 'kiosk', to: [135.0002, -30] });
    expect(moved).toHaveLength(1);
    const back = rows.find(({ ref }) => ref === 'kiosk')?.position ?? [0, 0];
    expect(withEdit(rows, moved, { edit: 'position', ref: 'kiosk', to: back })).toEqual([]);
  });

  it('keeps a space as it is typed, but counts it as no change', () => {
    const typed = withEdit(rows, [], rename('kiosk', 'Visitor kiosk '));
    expect(typed).toHaveLength(1);
    expect(pendingEdits(opened.check.checked, typed)).toEqual([]);
    expect(editedRows(map, typed).some(({ name }) => name === 'Visitor kiosk ')).toBe(true);
  });

  it('says each change in words', () => {
    const gate = rows.find(({ ref }) => ref === 'front-gate')?.position ?? [0, 0];
    const lines = changeLines(map, rows, [
      rename('kiosk', 'Desk'),
      { edit: 'hours', ref: 'kiosk', to: 'Mon to Fri' },
      { edit: 'kind', ref: 'kiosk', to: 'cafe' },
      { edit: 'audience', ref: 'plant', to: 'public' },
      { edit: 'position', ref: 'front-gate', to: [gate[0], gate[1] - 0.00001] },
      rename('gone', 'X'),
    ]);
    expect(lines.map(({ place, what, from, to }) => [place, what, from, to])).toEqual([
      ['Visitor kiosk', 'Name', 'Visitor kiosk', 'Desk'],
      ['Visitor kiosk', 'Opening hours', 'none', 'Mon to Fri'],
      ['Visitor kiosk', 'Kind', 'Information', 'Café'],
      ['Plant room', 'Who sees it', 'Hidden', 'Visitors'],
      ['Front gate', 'Position', null, 'moved 1.1 m south'],
      ['gone', 'Name', null, 'X'],
    ]);
  });

  it('names what somebody else changed meanwhile and the draft would replace', () => {
    const theirs = editedRows(map, [rename('kiosk', 'Welcome'), rename('plant', 'Boiler')]);
    const mine = [rename('kiosk', 'Desk'), rename('plant', 'Boiler'), rename('front-gate', 'Gate')];
    // The kiosk's name is lost by the save; the plant room's is the same; nobody else named the gate.
    expect([...replacedElsewhere(rows, theirs, mine)]).toEqual(['name:kiosk']);
  });
});

describe('removing a place', () => {
  const remove: WayfindingPlaceEdit = { edit: 'remove', ref: 'KIOSK' };
  const other = rename('front-gate', 'West gate');

  it('replaces just its own changes, and undo restores the opened place', () => {
    const edits = withEdit(
      rows,
      [rename('kiosk', 'Desk'), other, { edit: 'code', ref: 'kiosk', to: 'K1' }],
      remove,
    );
    expect(edits).toEqual([other, remove]);
    expect(names(editedRows(map, edits))).toEqual(['West gate', 'Plant room']);
    expect(changeLines(map, rows, edits)[1]).toMatchObject({
      key: 'remove:kiosk',
      place: 'Visitor kiosk',
      level: 'Ground',
    });
    expect(
      editedRows(
        map,
        edits.filter((edit) => edit !== remove),
      ),
    ).toEqual(editedRows(map, [other]));
  });

  it('drops an unsaved add but removes one already in the opened version', () => {
    const added = newPlaceEdit('ground', [135.0002, -30.00001]);
    const add = { ...added, to: { ...added.to, name: 'Studio' } };
    const takeOut: WayfindingPlaceEdit = { edit: 'remove', ref: add.ref };
    expect(withEdit(rows, [other, add], takeOut)).toEqual([other]);
    const saved = passed(checkDraft(opened, [add], NO_USES)).checked.map;
    expect(withEdit(placeRows(saved), [other, add], takeOut)).toEqual([other, takeOut]);
  });

  it('settles an absent place only for a removal, keeping other refusals on their draft lines', () => {
    const fresh = passed(checkDraft(opened, [remove], NO_USES)).checked.map;
    const newest = openVersion(wayfindingVersion(2), 4, fresh);
    expect(pendingEdits(newest.check.checked, [remove, other])).toEqual([other]);
    expect(checkDraft(newest, [remove, rename('kiosk', 'Desk')], NO_USES)).toMatchObject({
      ok: false,
      refusals: [{ index: 1, code: 'place_unknown', ref: 'kiosk' }],
    });
  });

  it('marks a removal when a colleague changed any part of the place, but not another place', () => {
    expect(replacedElsewhere(rows, editedRows(map, [other]), [remove])).toEqual(new Set());
    for (const change of [
      { name: 'Desk' },
      { kind: 'shop' },
      { code: 'K1' },
      { hours: 'Daily' },
      { audience: 'hidden' },
      { category: 'food' },
      { logo: 'logo-1' },
    ]) {
      const document = WayfindingMapV2Schema.parse(inventedMap());
      Object.assign(document.places.features[1]?.properties ?? {}, change);
      expect([...replacedElsewhere(rows, placeRows(document), [remove])]).toEqual(['remove:kiosk']);
    }
    const moved = editedRows(map, [{ edit: 'position', ref: 'kiosk', to: [135.0002, -30] }]);
    expect([...replacedElsewhere(rows, moved, [remove])]).toEqual(['remove:kiosk']);
  });

  const uses = {
    apps: [
      wayfindingApp(1, { name: 'Foyer map', mapId: WID(101), hereRef: 'kiosk' }),
      wayfindingApp(2, {
        name: 'Touch map',
        mapId: WID(101),
        hereRef: 'KIOSK',
        touch: { idleSeconds: 60, panelDiagonalMm: 1092, panelLowerEdgeMm: null },
      }),
      wayfindingApp(3, { name: 'Elsewhere', mapId: WID(102), hereRef: 'kiosk' }),
      wayfindingApp(4, {
        name: 'Gate map',
        mapId: WID(101),
        hereRef: 'front-gate',
        categories: ['food'],
      }),
    ],
    links: [
      wayfindingLink(1, { label: 'East sign', startRef: 'KIOSK' }),
      wayfindingLink(2, {
        label: 'Retired',
        startRef: 'kiosk',
        revokedAt: '2026-12-20T01:00:00.000Z',
      }),
      wayfindingLink(3, { label: 'No start' }),
    ],
  };
  it.each(['public', 'hidden'] as const)(
    'warns before removing a %s place, including its room, apps and active link',
    (audience) => {
      const document = WayfindingMapV2Schema.parse(withRoom(inventedMap(), 'Office'));
      Object.assign(document.places.features[1]?.properties ?? {}, { category: 'food', audience });
      const yard = openVersion(wayfindingVersion(1), 1, document);
      const { effects, checked } = passed(checkDraft(yard, [remove], uses));
      const lines = effects.map(({ message }) => message);
      expect(
        effects.every(({ tone, message }) => tone === 'warning' && message.includes('remove')),
      ).toBe(true);
      expect(lines).toEqual(
        expect.arrayContaining([
          expect.stringContaining(
            '“Foyer map” stands at “Visitor kiosk” (Ground), which you remove',
          ),
          expect.stringContaining(
            '“Touch map” stands at “Visitor kiosk” (Ground), which you remove',
          ),
          expect.stringContaining(
            '“East sign” starts at “Visitor kiosk” (Ground), which you remove',
          ),
        ]),
      );
      expect(lines.join(' ')).not.toMatch(
        /Retired|No start|Elsewhere|which you hide|Showing the place again/,
      );
      const room = lines.find((line) => line.includes('“Office”'));
      expect(room).toContain('“Visitor kiosk”');
      const addresses =
        'Shared addresses and printed codes to it will open the map with no place chosen.';
      if (audience === 'public') {
        expect(lines).toHaveLength(6);
        expect(
          lines.some((line) => line.includes('“Food and drink”') && line.includes('“Gate map”')),
        ).toBe(true);
        expect(lines.join(' ')).toContain(addresses);
        expect(room).toContain(
          'It comes back only when you show it under “Inspect rooms”, with a new map file, an earlier version, or another place shown in it.',
        );
        expect(checked.map.areas.features[0]?.properties.audience).toBe('hidden');
      } else {
        expect(lines).toHaveLength(4);
        expect(lines.join(' ')).not.toMatch(/Shared addresses|Food and drink/);
        expect(room).toContain('stays on the visitors’ map');
        expect(checked.map.areas).toEqual(yard.check.checked.map.areas);
      }
    },
  );

  it('counts the last entry in each directory, including an app showing all categories', () => {
    const document = WayfindingMapV2Schema.parse(inventedMap());
    const [gate, kiosk] = document.places.features;
    if (!gate || !kiosk) throw new Error('incomplete fixture');
    gate.properties.category = 'food';
    kiosk.properties.category = 'food';
    const atGate = { mapId: WID(101), hereRef: 'front-gate' };
    const apps = [
      wayfindingApp(1, { ...atGate, name: 'All' }),
      wayfindingApp(2, { ...atGate, name: 'Selected', categories: ['food'] }),
      wayfindingApp(3, { ...atGate, name: 'Other', categories: ['home'] }),
      wayfindingApp(4, { ...atGate, name: 'At kiosk', hereRef: 'kiosk' }),
    ];
    const yard = openVersion(wayfindingVersion(1), 1, document);
    const { effects } = passed(checkDraft(yard, [remove], { apps, links: [] }));
    const categories = effects.filter(({ key }) => key.startsWith('category:'));
    expect(categories.map(({ message }) => message)).toEqual([
      expect.stringMatching(/remove.*“Food and drink”.*“All”/),
      expect.stringMatching(/remove.*“Food and drink”.*“Selected”/),
    ]);
  });

  it('says that you remove the last place only when what the directory loses is removed', () => {
    const document = WayfindingMapV2Schema.parse(inventedMap());
    const [gate, kiosk] = document.places.features;
    if (!gate || !kiosk) throw new Error('incomplete fixture');
    kiosk.properties.category = 'food';
    document.places.features.push({
      ...kiosk,
      properties: { ...kiosk.properties, ref: 'lost', name: 'Lost property' },
    });
    const said = (hereRef: string, edits: WayfindingPlaceEdit[]) =>
      passed(
        checkDraft(openVersion(wayfindingVersion(1), 1, document), edits, {
          apps: [wayfindingApp(1, { mapId: WID(101), hereRef, categories: ['food'] })],
          links: [],
        }),
      ).effects.find(({ key }) => key.startsWith('category:'))?.message;
    const hide: WayfindingPlaceEdit = { edit: 'audience', ref: 'lost', to: 'hidden' };
    expect(said('kiosk', [remove, hide])).toMatch(/^No place is left under/);
    expect(said('front-gate', [remove, { edit: 'remove', ref: 'lost' }])).toMatch(
      /^You remove the last place under/,
    );
    // An emergency place stands in a group of its own, whatever its category.
    const lost = document.places.features.at(-1);
    if (lost) lost.properties.kind = 'aed';
    expect(said('front-gate', [remove])).toMatch(/^You remove the last place under/);
  });

  it('says why a shared room stays public and never offers to show a removed place again', () => {
    const document = WayfindingMapV2Schema.parse(withRoom(inventedMap(), 'Visitor kiosk'));
    const said = () =>
      passed(
        checkDraft(openVersion(wayfindingVersion(1), 1, document), [remove], NO_USES),
      ).effects.find(({ key }) => key.startsWith('room:'))?.message;
    const [room] = document.areas.features;
    const [gate, kiosk] = document.places.features;
    if (!room || !gate || !kiosk) throw new Error('incomplete fixture');
    room.properties.kind = 'corridor';
    expect(said()).toMatch(/remove.*shared area/);
    room.properties.kind = 'room';
    kiosk.geometry.coordinates = [135.00012, -30.00001];
    expect(said()).toMatch(/remove.*found by its name.*only when you show it.*new map file/);
    expect(said()).not.toContain('Showing the place again');
    gate.geometry.coordinates = [135.00028, -30.00001];
    expect(said()).toMatch(/remove.*“Front gate” is in it/);
    // It stands outside a room of its name, and another place has that name too.
    gate.properties.name = 'Visitor kiosk';
    gate.geometry.coordinates = [135.00005, -30.00001];
    expect(said()).toMatch(/stays on the visitors’ map when you remove “Visitor kiosk”/);
    expect(said()).toContain('the place you remove does not stand in it');
  });

  it('says that a hidden room comes back with another place shown in it', () => {
    const document = WayfindingMapV2Schema.parse(withRoom(inventedMap(), 'Office'));
    const [, kiosk] = document.places.features;
    if (!kiosk) throw new Error('incomplete fixture');
    document.places.features.push({
      ...kiosk,
      properties: { ...kiosk.properties, ref: 'lost', name: 'Lost property', audience: 'hidden' },
    });
    const removal = passed(
      checkDraft(openVersion(wayfindingVersion(1), 1, document), [remove], NO_USES),
    );
    expect(removal.effects.find(({ key }) => key.startsWith('room:'))?.message).toContain(
      'or another place shown in it',
    );
    const next = openVersion(wayfindingVersion(2), 2, removal.checked.map);
    const shown = passed(
      checkDraft(next, [{ edit: 'audience', ref: 'lost', to: 'public' }], NO_USES),
    );
    expect(shown.checked.map.areas.features[0]?.properties.audience).toBe('public');
  });

  it('calls a removed place removed when another place’s hidden room has its name', () => {
    const document = WayfindingMapV2Schema.parse(withRoom(inventedMap(), 'Vault'));
    const [room] = document.areas.features;
    const [, kiosk, plant] = document.places.features;
    if (!room || !kiosk || !plant) throw new Error('incomplete fixture');
    room.properties.audience = 'hidden';
    kiosk.properties.audience = 'hidden';
    plant.properties.name = 'Vault';
    const { effects } = passed(
      checkDraft(
        openVersion(wayfindingVersion(1), 1, document),
        [
          { edit: 'audience', ref: 'kiosk', to: 'public' },
          { edit: 'remove', ref: 'plant' },
        ],
        NO_USES,
      ),
    );
    const said = effects.find(({ key }) => key.startsWith('room:'))?.message;
    expect(said).toContain('it has the name of “Vault”, which you remove');
    expect(said).not.toContain('still hidden');
  });

  it('does not call a warning new because a removal moved its place up the list', () => {
    const document = WayfindingMapV2Schema.parse(inventedMap());
    const [gate, kiosk] = document.places.features;
    if (!gate || !kiosk) throw new Error('incomplete fixture');
    document.places.features.push(
      { ...gate, properties: { ...gate.properties, ref: 'cash', name: 'Cash office' } },
      { ...gate, properties: { ...gate.properties, ref: 'server', name: 'Server room' } },
    );
    const yard = openVersion(wayfindingVersion(1), 1, document);
    expect(yard.check.warnings.filter(({ feature }) => feature === 'cash')).not.toEqual([]);
    expect(passed(checkDraft(yard, [remove], NO_USES)).warnings).toEqual([]);
    const another = passed(checkDraft(yard, [remove, rename('front-gate', 'Safe')], NO_USES));
    expect(another.warnings.map(({ feature }) => feature)).toEqual(['front-gate']);
  });
});

describe('the checks before a save', () => {
  it('gives the edited map, and says nothing where the edits touch nobody', () => {
    const check = passed(checkDraft(opened, [rename('kiosk', 'Desk')], NO_USES));
    expect(names(placeRows(check.checked.map))).toContain('Desk');
    expect(check.effects).toEqual([]);
    expect(check.warnings).toEqual([]);
  });

  it('gives each refusal the position of its edit in the draft', () => {
    const check = checkDraft(
      opened,
      [rename('kiosk', 'Visitor kiosk '), rename('front-gate', ' ')],
      NO_USES,
    );
    expect(check).toMatchObject({ ok: false, refusals: [{ index: 1, code: 'value_refused' }] });
  });

  it('says what hiding a place does to an app that stands there and a link that starts there', () => {
    const uses = {
      apps: [
        wayfindingApp(1, { name: 'Foyer map', mapId: WID(101), hereRef: 'KIOSK' }),
        wayfindingApp(2, { name: 'Other map', mapId: WID(102), hereRef: 'kiosk' }),
      ],
      links: [
        wayfindingLink(1, { label: 'Sign', startRef: 'kiosk' }),
        wayfindingLink(2, {
          label: 'Old',
          startRef: 'kiosk',
          revokedAt: '2026-12-20T01:00:00.000Z',
        }),
      ],
    };
    const { effects } = passed(
      checkDraft(opened, [{ edit: 'audience', ref: 'kiosk', to: 'hidden' }], uses),
    );
    expect(effects.map(({ tone, message }) => [tone, message])).toEqual([
      [
        'warning',
        'The Wayfinding app “Foyer map” stands at “Visitor kiosk” (Ground), which you hide. Once this version is published, no screen can be given the app until it stands at another place.',
      ],
      [
        'warning',
        'The link “Sign” starts at “Visitor kiosk” (Ground), which you hide. This version cannot be published until the link is revoked.',
      ],
    ]);
  });

  it('says that an app’s “You are here” moves with its place, and only for a real move', () => {
    const uses = {
      apps: [wayfindingApp(1, { name: 'Foyer map', mapId: WID(101), hereRef: 'kiosk' })],
      links: [],
    };
    const moved = (edits: WayfindingPlaceEdit[]) =>
      passed(checkDraft(opened, edits, uses)).effects.map(({ message }) => message);
    expect(moved([{ edit: 'position', ref: 'kiosk', to: [135.00025, -30.00001] }])).toEqual([
      'The Wayfinding app “Foyer map” stands at “Visitor kiosk” (Ground), which you move. After this version is published, its “You are here”, arrows and walking times change at the next push.',
    ]);
    expect(moved([{ edit: 'position', ref: 'front-gate', to: [135.00002, -30.00001] }])).toEqual(
      [],
    );
  });

  it('says that a place that becomes a lift, stairs or an escalator leaves the directories', () => {
    const apps = [
      wayfindingApp(1, { name: 'Foyer map', mapId: WID(101), hereRef: 'front-gate' }),
      wayfindingApp(2, { name: 'Desk map', mapId: WID(101), hereRef: 'kiosk' }),
    ];
    const said = (edits: WayfindingPlaceEdit[], from = opened) =>
      passed(checkDraft(from, edits, { apps, links: [] })).effects.map(({ message }) => message);
    // The one that stands there never listed it.
    expect(said([{ edit: 'kind', ref: 'kiosk', to: 'lift' }])).toEqual([
      '“Visitor kiosk” (Ground) is no longer listed in the directory of “Foyer map”: a directory leaves out lifts, stairs and escalators.',
    ]);
    expect(said([{ edit: 'kind', ref: 'kiosk', to: 'office' }])).toEqual([]);
    // An emergency place is listed first of all, so it leaves nothing.
    for (const to of ['first_aid', 'aed', 'assembly_point'] as const) {
      expect(said([{ edit: 'kind', ref: 'kiosk', to }])).toEqual([
        expect.stringMatching(/^“Visitor kiosk” \(Ground\): .*Visitors will see it so/),
      ]);
    }
    // A place with a category is listed under it, whatever its kind.
    const document = inventedMap() as unknown as {
      places: { features: { properties: Record<string, unknown> }[] };
    };
    for (const { properties } of document.places.features) properties['category'] = 'food';
    expect(
      said(
        [{ edit: 'kind', ref: 'kiosk', to: 'lift' }],
        openVersion(wayfindingVersion(1), 1, document),
      ),
    ).toEqual([]);
  });

  it('T24: a room follows the place that is hidden, renamed or shown again, said before the save', () => {
    const yard = openVersion(wayfindingVersion(1), 1, withRoom(inventedMap(), 'Visitor kiosk'));
    const drafted = (edits: WayfindingPlaceEdit[], from = yard) => {
      const check = passed(checkDraft(from, edits, NO_USES));
      // Said once: not again as the checker's own warning.
      expect(check.warnings.filter(({ code }) => code === 'hidden_place_room_public')).toEqual([]);
      return check;
    };
    const said = (edits: WayfindingPlaceEdit[], from = yard) =>
      drafted(edits, from).effects.map(({ tone, message }) => [tone, message]);
    const room = (check: ReturnType<typeof drafted>) =>
      check.checked.map.areas.features.map(({ properties }) => [
        properties.name,
        properties.audience,
      ]);
    const hide: WayfindingPlaceEdit = { edit: 'audience', ref: 'kiosk', to: 'hidden' };

    expect(said([hide])).toEqual([
      ['warning', 'The room “Visitor kiosk” (Ground) is hidden with its place “Visitor kiosk”.'],
    ]);
    // What a save sends has the room as the sentence says.
    expect(room(drafted([hide]))).toEqual([['Visitor kiosk', 'hidden']]);
    expect(said([rename('kiosk', 'Desk')])).toEqual([
      ['warning', 'The room “Visitor kiosk” (Ground) is renamed “Desk” with its place.'],
    ]);
    expect(room(drafted([rename('kiosk', 'Desk')]))).toEqual([['Desk', 'public']]);
    expect(
      said([hide], openVersion(wayfindingVersion(1), 1, withRoom(inventedMap(), null))),
    ).toEqual([
      ['warning', 'The room with no name around “Visitor kiosk” (Ground) is hidden with it.'],
    ]);

    // Shown again from the version that hid both: both come back, and both are named.
    const hid = openVersion(wayfindingVersion(2), 2, drafted([hide]).checked.map);
    const show: WayfindingPlaceEdit = { edit: 'audience', ref: 'kiosk', to: 'public' };
    expect(said([show], hid)).toEqual([
      [
        'public',
        'Visitors will see “Visitor kiosk” (Ground) once this version is published. They do not see it in the version you started from.',
      ],
      [
        'public',
        'The room “Visitor kiosk” (Ground) becomes public with its place “Visitor kiosk”: visitors will see it and its name.',
      ],
    ]);
    expect(room(drafted([show], hid))).toEqual([['Visitor kiosk', 'public']]);
  });

  it('T24: says the room that does not follow, why, and where it can be changed', () => {
    // A version that hid the place and left its room: a map imported so, or an older draft.
    const document = withRoom(inventedMap(), 'Visitor kiosk') as unknown as {
      places: { features: { properties: Record<string, unknown> }[] };
    };
    for (const { properties } of document.places.features) {
      if (properties['ref'] === 'kiosk') properties['audience'] = 'hidden';
    }
    const already = openVersion(wayfindingVersion(2), 2, document);
    const check = passed(
      checkDraft(already, [{ edit: 'hours', ref: 'kiosk', to: 'Mon' }], NO_USES),
    );
    expect(check.effects.map(({ tone, message }) => [tone, message])).toEqual([
      [
        'warning',
        'The room “Visitor kiosk” stays on the visitors’ map (Ground), although its place “Visitor kiosk” is hidden: visitors still see it and its name. The place was hidden before, so its room is not changed now. To change the room, choose it under “Inspect rooms”.',
      ],
    ]);
    expect(check.checked.map.areas).toEqual(already.check.checked.map.areas);
  });

  it('says that an app’s directory loses its last place of a category', () => {
    const document = inventedMap() as unknown as {
      places: { features: { properties: Record<string, unknown> }[] };
    };
    for (const { properties } of document.places.features) {
      if (properties['ref'] === 'kiosk') properties['category'] = 'food';
    }
    const { effects } = passed(
      checkDraft(
        openVersion(wayfindingVersion(1), 1, document),
        [{ edit: 'audience', ref: 'kiosk', to: 'hidden' }],
        {
          apps: [
            wayfindingApp(1, {
              name: 'Foyer map',
              mapId: WID(101),
              hereRef: 'front-gate',
              categories: ['food', 'home'],
            }),
          ],
          links: [],
        },
      ),
    );
    expect(effects.map(({ message }) => message)).toEqual([
      'No place is left under “Food and drink” in the directory of the Wayfinding app “Foyer map”.',
    ]);
  });

  it('says plainly when a place becomes public', () => {
    const plant = rows.find(({ ref }) => ref === 'plant');
    if (plant === undefined) throw new Error('the yard has a plant room');
    // Beside the public path: public, and in reach.
    const { effects } = passed(
      checkDraft(
        opened,
        [
          { edit: 'audience', ref: 'plant', to: 'public' },
          { edit: 'position', ref: 'plant', to: [135.0002, -30.00001] },
        ],
        NO_USES,
      ),
    );
    expect(effects).toEqual([
      {
        key: 'public:plant',
        tone: 'public',
        message:
          'Visitors will see “Plant room” (Ground) once this version is published. They do not see it in the version you started from.',
      },
    ]);
  });

  it('says who can no longer reach a place that moved, once and not again as a warning', () => {
    // The far half of the yard is open to visitors, but over a step.
    const document = inventedMap() as unknown as {
      places: { features: { properties: Record<string, unknown> }[] };
      paths: { features: { properties: Record<string, unknown> }[] };
    };
    const far = document.paths.features[1]?.properties;
    if (far === undefined) throw new Error('the yard has two paths');
    Object.assign(far, { audience: 'public', step_free: false });
    const yard = openVersion(wayfindingVersion(1), 1, document);
    const beside = (ref: string, lon: number): WayfindingPlaceEdit => ({
      edit: 'position',
      ref,
      to: [lon, -30.00001],
    });
    const shown: WayfindingPlaceEdit = { edit: 'audience', ref: 'plant', to: 'public' };
    // Three places on the near half first, so two are left there when the kiosk goes.
    const near = passed(checkDraft(yard, [shown, beside('plant', 135.0001)], NO_USES)).checked.map;
    const check = passed(
      checkDraft(openVersion(wayfindingVersion(2), 2, near), [beside('kiosk', 135.0005)], NO_USES),
    );
    expect(check.effects.map(({ message }) => message)).toEqual([
      '“Visitor kiosk” (Ground) can no longer be reached step-free from the other places.',
    ]);
    expect(check.warnings.filter(({ code }) => code === 'place_unreachable')).toEqual([]);
  });
});

describe('a place that is added', () => {
  const beside: [number, number] = [135.0002, -30.00001];
  const made = (to: Partial<WayfindingPlaceAdd['to']> = {}): WayfindingPlaceAdd => {
    const edit = newPlaceEdit('ground', beside);
    return { ...edit, to: { ...edit.to, name: 'Koto Sushi', kind: 'shop', ...to } };
  };

  it('starts hidden, with no name, under a reference no version of the map can have used', () => {
    const edits = Array.from({ length: 50 }, () => newPlaceEdit('ground', beside));
    expect(new Set(edits.map(({ ref }) => ref)).size).toBe(50);
    // A version-4 UUID: a place that a file import dropped, and a link still names, is never met.
    expect(edits[0]?.ref).toMatch(/^place-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f-]{17}$/);
    expect(edits[0]?.to).toMatchObject({ level: 'ground', name: '', audience: 'hidden' });
  });

  it('stays one change while it is filled in, and is found like any other place', () => {
    const add = newPlaceEdit('ground', beside);
    const { ref } = add;
    let edits = withEdit(rows, [rename('kiosk', 'Desk')], add);
    edits = withEdit(rows, edits, { edit: 'name', ref, to: 'Koto Sushi' });
    edits = withEdit(rows, edits, { edit: 'kind', ref, to: 'food' });
    edits = withEdit(rows, edits, { edit: 'code', ref, to: 'G.12' });
    edits = withEdit(rows, edits, { edit: 'audience', ref, to: 'public' });
    edits = withEdit(rows, edits, { edit: 'position', ref, to: [135.0001, -30.00001] });
    expect(edits).toHaveLength(2);
    expect(edits[1]).toEqual({
      ...add,
      to: {
        ...add.to,
        name: 'Koto Sushi',
        kind: 'food',
        code: 'G.12',
        audience: 'public',
        position: [135.0001, -30.00001],
      },
    });
    const shown = editedRows(map, edits);
    expect(shown).toHaveLength(4);
    expect(findPlaces(shown, 'koto g.12 ground food')).toMatchObject([{ ref, level: 'Ground' }]);
    expect(changeLines(map, rows, edits)[1]).toMatchObject({
      place: 'Koto Sushi',
      level: 'Ground',
      what: 'New place',
      from: null,
      to: 'Food, code G.12, Visitors',
    });
    expect(changeLines(map, rows, [add])[0]).toMatchObject({
      place: 'No name',
      to: 'Room, Hidden',
    });
  });

  it('is settled once a version holds it, and never added twice', () => {
    const add = made({ code: 'G.12', category: 'food', hours: ' Daily ' });
    const saved = passed(checkDraft(opened, [add], NO_USES)).checked.map;
    expect(pendingEdits(opened.check.checked, [add])).toEqual([add]);
    expect(pendingEdits(openVersion(wayfindingVersion(2), 2, saved).check.checked, [add])).toEqual(
      [],
    );
    // Saved, the answer lost, and then changed here: from now on it is a place like any other.
    const since = withEdit(placeRows(saved), [add], { edit: 'name', ref: add.ref, to: 'Koto' });
    expect(since).toEqual([rename(add.ref, 'Koto')]);
    const reopened = openVersion(wayfindingVersion(2), 2, saved);
    const { checked } = passed(checkDraft(reopened, since, NO_USES));
    expect(names(placeRows(checked.map))).toContain('Koto');
    // Back to what was saved: nothing is left to undo.
    expect(withEdit(placeRows(saved), since, rename(add.ref, 'Koto Sushi'))).toEqual([]);
  });

  it('is refused, not dropped without a word, when the version holds it otherwise', () => {
    const add = made();
    const saved = passed(checkDraft(opened, [add], NO_USES)).checked.map;
    // Changed here before the lost answer was read, or by somebody else since.
    const other: WayfindingPlaceAdd = { ...add, to: { ...add.to, name: 'Koto' } };
    const reopened = openVersion(wayfindingVersion(2), 2, saved);
    for (const edits of [
      [other],
      withEdit(placeRows(saved), [other], { edit: 'code', ref: add.ref, to: 'G.12' }),
    ]) {
      expect(pendingEdits(reopened.check.checked, edits)).toEqual(edits);
      expect(checkDraft(reopened, edits, NO_USES)).toMatchObject({
        ok: false,
        refusals: [{ index: 0, code: 'place_exists' }],
      });
      // It replaces nothing of somebody else's.
      expect(replacedElsewhere(rows, placeRows(saved), edits)).toEqual(new Set());
    }
  });

  it('says at once that it cannot stand somewhere, also while it has no name', () => {
    const at = (position: [number, number]) => {
      const add = newPlaceEdit('ground', position);
      return positionRefusal(opened, [rename('kiosk', ''), add], add.ref);
    };
    expect(at(beside)).toBeNull();
    expect(at([135.01, -30])).toMatch(/^“New place” would be outside Ground/);
    expect(at([135.0009, -29.9996])).toMatch(
      /^“New place” would be more than \d+ m from every path/,
    );
  });

  describe('where it can start without a pointer', () => {
    /** The yard with its paths as given: from and to by longitude, and who may use each. */
    const start = (
      lines: readonly (readonly [from: number, to: number, audience: string])[],
      chosen: PlaceRow | null = null,
    ) => {
      const document = inventedMap() as unknown as {
        paths: { features: { geometry: unknown; properties: Record<string, unknown> }[] };
      };
      const [path] = document.paths.features;
      document.paths.features = lines.map(([from, to, audience]) => ({
        ...path,
        geometry: {
          type: 'LineString',
          coordinates: [
            [from, -30],
            [to, -30],
          ],
        },
        properties: { ...path?.properties, audience },
      }));
      const yard = openVersion(wayfindingVersion(1), 1, document);
      const found = newPlaceStart(yard.check.checked.map, 'ground', chosen);
      if (found !== null && found !== 'picture') {
        const add = newPlaceEdit('ground', found.position);
        expect(positionRefusal(yard, [add], add.ref)).toBeNull();
      }
      return found;
    };

    it('is a path of its level, one visitors use before a hidden one', () => {
      expect(
        start([
          [135.0006, 135.0003, 'hidden'],
          [135.0003, 135, 'public'],
        ]),
      ).toEqual({ at: 'path', position: [135.0003, -30] });
    });

    it('is a point of the path inside the level’s outline, which a path may leave', () => {
      const hidden = [135.0003, 135.0006, 'hidden'] as const;
      expect(start([[134.999, 135.0003, 'public'], hidden])).toEqual({
        at: 'path',
        position: [135.0003, -30],
      });
      // Both ends outside: there is a path, and the picture or the list says where.
      expect(start([[134.999, 135.0015, 'public']])).toBe('picture');
    });

    it('is the place chosen when it stands on this level, and nowhere on a level with no path', () => {
      const kiosk = rows.find(({ ref }) => ref === 'kiosk') ?? null;
      expect(newPlaceStart(map, 'ground', kiosk)).toMatchObject({ at: { ref: 'kiosk' } });
      const outside = kiosk && { ...kiosk, position: [135.01, -30] as [number, number] };
      expect(newPlaceStart(map, 'ground', outside)).toEqual({ at: 'path', position: [135, -30] });
      expect(newPlaceStart(map, 'roof', kiosk)).toBeNull();
    });
  });

  it('T24: is named as newly public before the save and at the publish, and only when it is shown', () => {
    const hidden = passed(checkDraft(opened, [made()], NO_USES));
    expect(hidden.effects).toEqual([]);
    const add = made({ audience: 'public' });
    const { checked, effects } = passed(checkDraft(opened, [add], NO_USES));
    expect(effects).toEqual([
      {
        key: `public:${add.ref}`,
        tone: 'public',
        message:
          'Visitors will see “Koto Sushi” (Ground) once this version is published. They do not see it in the version you started from.',
      },
    ]);
    const next = (document: unknown) => checkStoredDocument(document).preview;
    expect(publicChange(next(checked.map), next(map)).places).toMatchObject([
      { ref: add.ref, name: 'Koto Sushi' },
    ]);
    expect(publicChange(next(hidden.checked.map), next(map)).places).toEqual([]);
  });

  it('T24: says that a hidden room it stands in stays hidden', () => {
    const document = withRoom(inventedMap(), 'Archive') as unknown as {
      areas: { features: { properties: Record<string, unknown> }[] };
    };
    Object.assign(document.areas.features[0]?.properties ?? {}, { audience: 'hidden' });
    const yard = openVersion(wayfindingVersion(1), 1, document);
    const add = made({ audience: 'public', position: [135.00028, -30.00001] });
    expect(passed(checkDraft(yard, [add], NO_USES)).effects.map(({ message }) => message)).toEqual([
      expect.stringMatching(/^Visitors will see “Koto Sushi”/),
      'The room “Archive” (Ground) stays hidden: adding “Koto Sushi” does not show the room it stands in. To change the room, choose it under “Inspect rooms”.',
    ]);
  });

  it('keeps a category in an app’s directory that hiding its last other place would empty', () => {
    const document = inventedMap() as unknown as {
      places: { features: { properties: Record<string, unknown> }[] };
    };
    Object.assign(document.places.features[1]?.properties ?? {}, { category: 'food' });
    const app = wayfindingApp(1, { mapId: WID(101), hereRef: 'front-gate', categories: ['food'] });
    const { effects } = passed(
      checkDraft(
        openVersion(wayfindingVersion(1), 1, document),
        [
          { edit: 'audience', ref: 'kiosk', to: 'hidden' },
          made({ audience: 'public', category: 'food' }),
        ],
        { apps: [app], links: [] },
      ),
    );
    expect(effects.filter(({ key }) => key.startsWith('category:'))).toEqual([]);
  });
});

describe('T24: a place of an emergency kind', () => {
  const become = (ref: string, to: 'aed' | 'first_aid'): WayfindingPlaceEdit => ({
    edit: 'kind',
    ref,
    to,
  });
  const said = (edits: readonly WayfindingPlaceEdit[], from = opened) =>
    passed(checkDraft(from, edits, NO_USES)).effects.map(({ tone, message }) => [tone, message]);

  it('is named with its kind before the save when visitors will see it', () => {
    expect(said([become('plant', 'aed')])).toEqual([
      ['emergency', '“Plant room” (Ground): Defibrillator (AED). It is hidden from visitors.'],
    ]);
    expect(said([become('kiosk', 'first_aid')])).toEqual([
      [
        'emergency',
        '“Visitor kiosk” (Ground): First aid. Visitors will see it so once this version is published.',
      ],
    ]);
  });

  it('is named with its kind when it becomes public, once, and at the publish', () => {
    // A room added, saved, and only then made a defibrillator and shown.
    const add = newPlaceEdit('ground', [135.0002, -30.00001]);
    const saved = passed(
      checkDraft(opened, [{ ...add, to: { ...add.to, name: 'North foyer' } }], NO_USES),
    ).checked.map;
    const edits: WayfindingPlaceEdit[] = [
      become(add.ref, 'aed'),
      { edit: 'audience', ref: add.ref, to: 'public' },
    ];
    const reopened = openVersion(wayfindingVersion(2), 2, saved);
    expect(said(edits, reopened)).toEqual([
      [
        'public',
        'Visitors will see “North foyer” (Ground), Defibrillator (AED), once this version is published. They do not see it in the version you started from.',
      ],
    ]);
  });

  it('is named with its kind whatever else of it changes, and not when nothing does', () => {
    const document = inventedMap() as unknown as {
      places: { features: { properties: Record<string, unknown> }[] };
    };
    Object.assign(document.places.features[1]?.properties ?? {}, { kind: 'aed' });
    const yard = openVersion(wayfindingVersion(1), 1, document);
    expect(said([rename('front-gate', 'North gate')], yard)).toEqual([]);
    expect(said([rename('kiosk', 'Foyer')], yard)).toEqual([
      [
        'emergency',
        '“Foyer” (Ground): Defibrillator (AED). Visitors will see it so once this version is published.',
      ],
    ]);
  });
});

/** A yard of places on public paths, each path by its west and east end in metres. */
type Spot = readonly [ref: string, name: string, kind: string, east: number, more?: object];
function spots(places: readonly Spot[], paths: readonly (readonly [number, number])[]) {
  const degrees = (metres: number) => 135 + metres / 96_486;
  const document = inventedMap() as unknown as Record<
    'places' | 'paths',
    { features: { geometry: unknown; properties: Record<string, unknown> }[] }
  >;
  const [place] = document.places.features;
  const [path] = document.paths.features;
  document.places.features = places.map(([ref, name, kind, east, more]) => ({
    ...place,
    geometry: { type: 'Point', coordinates: [degrees(east), -30.00001] },
    properties: { ...place?.properties, ref, name, kind, ...more },
  }));
  document.paths.features = paths.map(([west, east]) => ({
    ...path,
    geometry: {
      type: 'LineString',
      coordinates: [
        [degrees(west), -30],
        [degrees(east), -30],
      ],
    },
    properties: { ...path?.properties },
  }));
  return {
    at: (east: number): [number, number] => [degrees(east), -30.00001],
    opened: openVersion(wayfindingVersion(1), 1, document),
  };
}
const hide = (ref: string): WayfindingPlaceEdit => ({ edit: 'audience', ref, to: 'hidden' });
const removal = (ref: string): WayfindingPlaceEdit => ({ edit: 'remove', ref });
const messages = (check: DraftCheck) => passed(check).effects.map(({ message }) => message);

describe('T24: an emergency place that stops being one (CMS-262)', () => {
  const yard = (more = {}) =>
    spots(
      [
        ['gate', 'Front gate', 'gate', 2],
        ['zone', 'Zone 4', 'aed', 20, more],
      ],
      [[0, 60]],
    ).opened;
  const to = (kind: 'room' | 'first_aid'): WayfindingPlaceEdit => ({
    edit: 'kind',
    ref: 'zone',
    to: kind,
  });
  const said = (opened: OpenedVersion, edits: readonly WayfindingPlaceEdit[]) =>
    passed(checkDraft(opened, edits, NO_USES))
      .effects.filter(({ tone }) => tone === 'emergency')
      .map(({ message }) => message);

  it('is said before the save, with what it was and what it becomes', () => {
    expect(said(yard(), [to('room')])).toEqual([
      '“Zone 4” (Ground): Room, no longer Defibrillator (AED). Visitors will see it so once this version is published.',
    ]);
    expect(said(yard(), [to('first_aid')])).toEqual([
      '“Zone 4” (Ground): First aid, no longer Defibrillator (AED). Visitors will see it so once this version is published.',
    ]);
    expect(said(yard(), [to('room'), hide('zone')])).toEqual([
      '“Zone 4” (Ground): Room, no longer Defibrillator (AED). It is hidden from visitors.',
    ]);
    // Hidden in the version opened, and shown as a room in the same save.
    const shown: WayfindingPlaceEdit = { edit: 'audience', ref: 'zone', to: 'public' };
    expect(said(yard({ audience: 'hidden' }), [to('room'), shown])).toEqual([
      '“Zone 4” (Ground): Room, no longer Defibrillator (AED). Visitors will see it so once this version is published.',
    ]);
  });

  it('is known by its reference in any capitals, as the map format compares them', () => {
    const { places } = checkStoredDocument(yard().check.checked.map).preview;
    const capitals = places.map((place) => ({ ...place, ref: place.ref.toUpperCase() }));
    expect(emergencyPlacesLost(capitals, places)).toEqual([]);
  });

  it('is told apart from one that stays and takes its name', () => {
    const { opened } = spots(
      [
        ['gate', 'Front gate', 'gate', 2],
        ['north', 'AED north', 'aed', 10],
        ['south', 'AED south', 'aed', 30],
      ],
      [[0, 60]],
    );
    const label = (edits: readonly WayfindingPlaceEdit[]) => {
      const [now, then] = [
        passed(checkDraft(opened, edits, NO_USES)).checked,
        opened.check.checked,
      ].map(({ map }) => checkStoredDocument(map).preview.places);
      const [lost] = emergencyPlacesLost(now ?? [], then ?? []);
      return lost && lostPlaceLabeller(now ?? [], then ?? [])(lost.place);
    };
    expect(label([hide('north'), rename('south', 'AED north')])).toBe('AED north (Ground), north');
    expect(label([hide('north'), rename('south', 'AED yard')])).toBe('AED north (Ground)');
    expect(label([hide('north')])).toBe('AED north (Ground)');
  });

  it('is the rule of the list window too', () => {
    const base = yard().check.checked;
    const changes = (use: string) => {
      const read = readPlaceText(`Reference,Use\nzone,${use}`, base);
      if (!read.ok) throw new Error(read.message);
      return read.matches.map(changesEmergency);
    };
    expect(changes('room')).toEqual([true]);
    expect(changes('first_aid')).toEqual([true]);
    expect(changes('aed')).toEqual([false]);
  });

  it('is named at the publish in one save or several, by the editor or a list', () => {
    const published = checkStoredDocument(yard().check.checked.map).preview;
    let versions = 1;
    const save = (from: OpenedVersion, edits: readonly WayfindingPlaceEdit[]) =>
      openVersion(
        wayfindingVersion((versions += 1)),
        versions,
        passed(checkDraft(from, edits, NO_USES)).checked.map,
      );
    const lost = (version: OpenedVersion) =>
      emergencyPlacesLost(
        checkStoredDocument(version.check.checked.map).preview.places,
        published.places,
      ).map(({ place, now }) => [place.name, place.kind, now]);
    const listed = (from: OpenedVersion) => {
      const read = readPlaceText('Reference,Name,Use\nzone,Store,room', from.check.checked);
      if (!read.ok) throw new Error(read.message);
      return save(from, editsOf(read.matches, new Set(['2'])));
    };
    expect(lost(yard())).toEqual([]);
    expect(lost(save(yard(), [rename('zone', 'Zone 5')]))).toEqual([]);
    expect(lost(save(yard(), [hide('zone')]))).toEqual([['Zone 4', 'aed', null]]);
    expect(lost(save(yard(), [to('room')]))).toEqual([['Zone 4', 'aed', 'room']]);
    expect(lost(save(yard(), [to('first_aid')]))).toEqual([['Zone 4', 'aed', 'first_aid']]);
    for (const first of [listed(yard()), save(yard(), [to('room'), rename('zone', 'Store')])]) {
      expect(lost(first)).toEqual([['Zone 4', 'aed', 'room']]);
      expect(lost(save(first, [removal('zone')]))).toEqual([['Zone 4', 'aed', null]]);
      expect(lost(save(first, [hide('zone')]))).toEqual([['Zone 4', 'aed', null]]);
      const back: WayfindingPlaceEdit = { edit: 'kind', ref: 'zone', to: 'aed' };
      expect(lost(save(first, [back]))).toEqual([]);
    }
  });

  it('is named by the published map alone, over random saves', () => {
    const KINDS = ['aed', 'first_aid', 'assembly_point', 'room', 'shop'] as const;
    const EMERGENCY = ['aed', 'first_aid', 'assembly_point'];
    const refs = ['p0', 'p1', 'p2', 'p3'];
    const edit = fc.oneof(
      fc.record({
        edit: fc.constant('kind' as const),
        ref: fc.constantFrom(...refs),
        to: fc.constantFrom(...KINDS),
      }),
      fc.record({
        edit: fc.constant('audience' as const),
        ref: fc.constantFrom(...refs),
        to: fc.constantFrom('public' as const, 'hidden' as const),
      }),
      fc.record({ edit: fc.constant('remove' as const), ref: fc.constantFrom(...refs) }),
    );
    let lostOnes = 0;
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.constantFrom(...KINDS), fc.boolean()), { minLength: 4, maxLength: 4 }),
        fc.array(fc.array(edit, { minLength: 1, maxLength: 3 }), { minLength: 1, maxLength: 4 }),
        (places, saves) => {
          const first = spots(
            [
              ['gate', 'Front gate', 'gate', 2],
              ...places.map(([kind, seen], n): Spot => [
                `p${String(n)}`,
                `Place ${String(n)}`,
                kind,
                10 + n * 5,
                { audience: seen ? 'public' : 'hidden' },
              ]),
            ],
            [[0, 60]],
          ).opened;
          const model = new Map(places.map(([kind, seen], n) => [refs[n], { kind, seen }]));
          let version = first;
          for (const [n, wanted] of saves.entries()) {
            const before = placeRows(version.check.checked.map);
            let edits: readonly WayfindingDrawingEdit[] = [];
            for (const one of wanted) {
              if (before.some(({ ref }) => ref === one.ref)) edits = withEdit(before, edits, one);
            }
            const check = checkDraft(version, edits, NO_USES);
            if (!check.ok) continue;
            version = openVersion(wayfindingVersion(n + 2), n + 2, check.checked.map);
            for (const one of edits) {
              const held = model.get(one.ref);
              if (held === undefined) continue;
              if (one.edit === 'remove') model.delete(one.ref);
              else if (one.edit === 'kind')
                model.set(one.ref, { ...held, kind: one.to as (typeof KINDS)[number] });
              else if (one.edit === 'audience')
                model.set(one.ref, { ...held, seen: one.to === 'public' });
            }
          }
          const expected = places.flatMap(([kind, seen], n) => {
            const held = model.get(refs[n]);
            const now = held?.seen === true ? held.kind : null;
            return seen && EMERGENCY.includes(kind) && now !== kind ? [[refs[n], now]] : [];
          });
          lostOnes += expected.length;
          expect(
            emergencyPlacesLost(
              checkStoredDocument(version.check.checked.map).preview.places,
              checkStoredDocument(first.check.checked.map).preview.places,
            ).map(({ place, now }) => [place.ref, now]),
          ).toEqual(expected);
        },
      ),
      { numRuns: 150 },
    );
    expect(lostOnes).toBeGreaterThan(20);
  }, 30_000);
});

describe('a kiosk that comes or goes (CMS-262)', () => {
  const yard = (kiosks: readonly string[]) =>
    spots(
      [
        ['shop', 'Corner shop', 'shop', 2],
        ...kiosks.map((name, n): Spot => [name.toLowerCase(), name, 'kiosk', 10 + n * 10]),
      ],
      [[0, 60]],
    ).opened;
  const starts = (opened: OpenedVersion, edits: readonly WayfindingDrawingEdit[]) =>
    passed(checkDraft(opened, edits, NO_USES))
      .effects.filter(({ key }) => key === 'start')
      .map(({ message }) => message);

  it('says once where links and codes with no start begin from then on', () => {
    const atRear =
      'When neither a code nor its link names a starting place that visitors can see, the map will start at the kiosk “Rear” (Ground) once this version is published. In the version you started from, it asks visitors where they are.';
    expect(starts(yard(['Foyer', 'Rear']), [removal('foyer')])).toEqual([atRear]);
    expect(starts(yard(['Foyer', 'Rear']), [hide('foyer')])).toEqual([atRear]);
    expect(starts(yard(['Foyer', 'Mid', 'Rear']), [hide('foyer'), removal('mid')])).toEqual([
      atRear,
    ]);
    const asks =
      'When neither a code nor its link names a starting place that visitors can see, the map will ask visitors where they are once this version is published. In the version you started from, it starts at the kiosk “Foyer” (Ground).';
    expect(starts(yard(['Foyer']), [removal('foyer')])).toEqual([asks]);
    expect(starts(yard(['Foyer']), [hide('foyer')])).toEqual([asks]);
    // Nothing changes: two are left, none was, or both of two go.
    expect(starts(yard(['Foyer', 'Mid', 'Rear']), [hide('foyer')])).toEqual([]);
    expect(starts(yard(['Foyer', 'Rear']), [hide('foyer'), hide('rear')])).toEqual([]);
    expect(starts(yard(['Foyer']), [rename('foyer', 'Lobby')])).toEqual([]);
  });

  it('says it exactly when the start of a link with none changes', () => {
    const kiosks = ['Foyer', 'Mid', 'Rear'];
    fc.assert(
      fc.property(
        fc.subarray(kiosks),
        fc.array(fc.tuple(fc.constantFrom(...kiosks), fc.constantFrom('hide', 'remove', 'room'))),
        (there, acts) => {
          const opened = yard(there);
          let edits: readonly WayfindingDrawingEdit[] = [];
          for (const [name, act] of acts) {
            const ref = name.toLowerCase();
            // A place that is removed takes no other change: it has left the list.
            if (!there.includes(name) || edits.some((e) => e.edit === 'remove' && e.ref === ref))
              continue;
            edits = withEdit(
              placeRows(opened.check.checked.map),
              edits,
              act === 'hide'
                ? hide(ref)
                : act === 'remove'
                  ? removal(ref)
                  : { edit: 'kind', ref, to: 'room' },
            );
          }
          const label = (document: unknown) =>
            noStartLabel(checkStoredDocument(document).preview.places);
          const { checked } = passed(checkDraft(opened, edits, NO_USES));
          expect(starts(opened, edits)).toHaveLength(
            label(opened.check.checked.map) === label(checked.map) ? 0 : 1,
          );
        },
      ),
      { numRuns: 80 },
    );
  });

  it('says where codes that start at a removed place begin', () => {
    const removed = (opened: OpenedVersion, ref: string) =>
      messages(checkDraft(opened, [removal(ref)], NO_USES)).find((one) => one.startsWith('You'));
    // A kiosk is never a destination.
    expect(removed(yard(['Foyer', 'Rear']), 'foyer')).toBe(
      'You remove “Foyer” (Ground). Shared addresses and printed codes that start at it will start at their link’s own place, else at the kiosk “Rear” (Ground).',
    );
    expect(removed(yard(['Foyer']), 'foyer')).toBe(
      'You remove “Foyer” (Ground). Shared addresses and printed codes that start at it will start at their link’s own place, else ask visitors where they are.',
    );
    expect(removed(yard(['Foyer']), 'shop')).toBe(
      'You remove “Corner shop” (Ground). Shared addresses and printed codes to it will open the map with no place chosen. Those that start at it will start at their link’s own place, else at the kiosk “Foyer” (Ground).',
    );
  });
});

describe('who can no longer be reached (CMS-262)', () => {
  const NAMES = ['Bakery', 'Florist', 'Books', 'Shoes', 'Bags', 'Hats'];
  /** Two networks that do not join; the second has one more path, so it is the checker's largest. */
  const two = () =>
    spots(
      NAMES.map((name, n): Spot => [
        name.toLowerCase(),
        name,
        'shop',
        [2, 8, 14, 42, 48, 54][n] ?? 0,
      ]),
      [
        [0, 20],
        [40, 50],
        [50, 60],
      ],
    );
  const reach = (check: DraftCheck) =>
    passed(check)
      .effects.filter(({ key }) => key.startsWith('reach:'))
      .map(({ message }) => message);

  it('is nobody when a place of another network goes, and no old warning is called new', () => {
    for (const edit of [removal('shoes'), hide('shoes')]) {
      const check = passed(checkDraft(two().opened, [edit], NO_USES));
      expect(reach(check)).toEqual([]);
      expect(check.warnings).toEqual([]);
    }
  });

  it('is the place that moved to another network, not those it left', () => {
    const { opened, at } = two();
    const move: WayfindingPlaceEdit = { edit: 'position', ref: 'books', to: at(45) };
    expect(reach(checkDraft(opened, [move], NO_USES))).toEqual([
      '“Books” (Ground) can no longer be reached on foot, step-free from some of the other places.',
    ]);
  });

  const show = (ref: string): WayfindingPlaceEdit => ({ edit: 'audience', ref, to: 'public' });
  /** Bakery and Florist on one network; places on another that does not join, some hidden. */
  const islands = (others: readonly Spot[]) =>
    spots(
      [['bakery', 'Bakery', 'shop', 2], ['florist', 'Florist', 'shop', 8], ...others],
      [
        [0, 20],
        [40, 50],
        [50, 60],
      ],
    );

  describe('of places that become public', () => {
    const hidden = { audience: 'hidden' };
    type Way = readonly [west: number, east: number, more?: object];
    /** `spots` with something of its own on each path. */
    const ways = (places: readonly Spot[], paths: readonly Way[]) => {
      const document = structuredClone(
        spots(
          places,
          paths.map(([west, east]) => [west, east] as const),
        ).opened.check.checked.map,
      ) as unknown as { paths: { features: { properties: object }[] } };
      paths.forEach(([, , more], n) => {
        Object.assign(document.paths.features[n]?.properties ?? {}, more);
      });
      return openVersion(wayfindingVersion(1), 1, document);
    };
    const shown = (opened: OpenedVersion, more: readonly WayfindingPlaceEdit[] = []) => {
      const edits = placeRows(opened.check.checked.map)
        .filter(({ audience }) => audience === 'hidden')
        .map(({ ref }) => show(ref));
      const check = checkDraft(opened, [...edits, ...more], NO_USES);
      return [reach(check), [...new Set(passed(check).warnings.map(({ feature }) => feature))]];
    };
    const three = (kind: string, east: number): Spot[] =>
      ['x', 'y', 'z'].map((ref, n) => [ref, ref.toUpperCase(), kind, east + n * 5, hidden]);
    const apart = (words: string) =>
      ['X', 'Y', 'Z'].map(
        (name) =>
          `“${name}” (Ground) is not joined to all the other places ${words}: between some of them visitors get no route there and back.`,
      );
    const AB: Spot[] = [
      ['a', 'A', 'shop', 2],
      ['b', 'B', 'shop', 8],
    ];

    it('says that they join nothing, though they are the larger part', () => {
      expect(
        shown(
          ways(
            [...AB, ...three('shop', 42)],
            [
              [0, 20],
              [40, 60],
            ],
          ),
        ),
      ).toEqual([apart('on foot, step-free'), []]);
    });

    it('says it where the way there is one-way, or has steps', () => {
      const oneWay = { oneway: 'all' };
      expect(
        shown(
          ways(
            [...AB, ...three('shop', 42)],
            [
              [0, 20],
              [20, 40, oneWay],
              [40, 60],
            ],
          ),
        ),
      ).toEqual([apart('on foot, step-free'), []]);
      const steps = { step_free: false };
      expect(
        shown(
          ways(
            [...AB, ...three('shop', 42)],
            [
              [0, 20],
              [20, 40, steps],
              [40, 60],
            ],
          ),
        ),
      ).toEqual([apart('step-free'), []]);
    });

    it('speaks of a depot by vehicle, and says nothing of a dock on the same road', () => {
      const road = { modes: 'vehicle' };
      const depot = (docks: readonly Spot[]) =>
        ways(
          [['gate', 'Gate', 'gate', 2], ['d1', 'Dock 1', 'dock', 20], ...docks],
          [
            [0, 40, road],
            [80, 120, road],
          ],
        );
      expect(shown(depot([['d2', 'Dock 2', 'dock', 30, hidden]]))).toEqual([[], []]);
      expect(shown(depot([['d2', 'Dock 2', 'dock', 90, hidden]]))).toEqual([[], ['d2']]);
      expect(shown(depot(three('dock', 90)))).toEqual([apart('by vehicle'), []]);
    });

    it('keeps the warning of a place that is added or moved and stays hidden', () => {
      const X: Spot = ['x', 'X', 'shop', 14, hidden];
      const paths: Way[] = [
        [0, 20],
        [40, 60],
      ];
      const warned = (edit: WayfindingPlaceEdit, opened: OpenedVersion) =>
        passed(checkDraft(opened, [edit], NO_USES)).warnings.map(({ feature }) => feature);
      const { at } = spots(AB, [[0, 20]]);
      expect(warned({ edit: 'position', ref: 'x', to: at(45) }, ways([...AB, X], paths))).toContain(
        'x',
      );
      const opened = ways(AB, paths);
      const level = String(placeRows(opened.check.checked.map)[0]?.levelRef);
      const added = newPlaceEdit(level, at(45));
      const named = { ...added, to: { ...added.to, name: 'X', kind: 'shop' as const } };
      expect(warned(named, opened)).toContain(added.ref);
    });

    const add = (
      ref: string,
      east: number,
      audience: 'public' | 'hidden',
    ): WayfindingPlaceEdit => ({
      edit: 'add',
      ref,
      to: {
        level: String(placeRows(ways(AB, [[0, 20]]).check.checked.map)[0]?.levelRef),
        position: spots(AB, [[0, 20]]).at(east),
        kind: 'shop',
        name: ref.toUpperCase(),
        code: null,
        hours: null,
        audience,
        category: null,
      },
    });
    const TWO: Way[] = [
      [0, 20],
      [40, 60],
    ];

    it('says nothing of a place joined to every other public one, whatever hidden ones are apart', () => {
      const staff = [42, 47, 52, 57].map((east, n): Spot => [
        `h${String(n)}`,
        `Store ${String(n)}`,
        'room',
        east,
        hidden,
      ]);
      const X: Spot = ['x', 'X', 'shop', 14, hidden];
      const checks = [
        checkDraft(ways([...AB, X, ...staff], TWO), [show('x')], NO_USES),
        checkDraft(ways([...AB, ...staff], TWO), [add('x', 14, 'public')], NO_USES),
      ];
      for (const check of checks) expect([reach(check), passed(check).warnings]).toEqual([[], []]);
    });

    it('keeps the warning of a new place that joins none, as the only public one on a road', () => {
      const road = { modes: 'vehicle' };
      const opened = ways(
        [
          ['a', 'A', 'shop', 2],
          ['d1', 'Dock 1', 'dock', 42, hidden],
          ['d2', 'Dock 2', 'dock', 47, hidden],
        ],
        [
          [0, 20, { modes: 'walk' }],
          [40, 60, road],
          [80, 90, road],
        ],
      );
      const { warnings } = passed(checkDraft(opened, [add('x', 82, 'public')], NO_USES));
      expect(warnings.map(({ message }) => message.split(',')[0])).toContain(
        'No route for a vehicle joins "X"',
      );
    });

    it('keeps the checker’s warnings when hidden places are put on a network apart', () => {
      const warned = (opened: OpenedVersion, edits: readonly WayfindingPlaceEdit[]) =>
        new Set(passed(checkDraft(opened, edits, NO_USES)).warnings.map(({ feature }) => feature));
      const added = [add('x', 42, 'hidden'), add('y', 47, 'hidden'), add('z', 52, 'hidden')];
      expect(warned(ways(AB, TWO), added)).toEqual(new Set(['a', 'b']));
      const places: Spot[] = [
        ...AB,
        ['h', 'H', 'shop', 14, hidden],
        ['k', 'K', 'shop', 42, hidden],
        ['l', 'L', 'shop', 47, hidden],
      ];
      const move: WayfindingPlaceEdit = {
        edit: 'position',
        ref: 'h',
        to: spots(AB, [[0, 20]]).at(52),
      };
      expect(warned(ways(places, TWO), [move])).toEqual(new Set(['a', 'b']));
    });

    describe('a store that becomes a dock on a footpath', () => {
      const opened = ways(
        [
          ['a', 'A', 'shop', 2],
          ['b', 'B', 'shop', 12],
          ['g', 'Gate', 'gate', 72],
          ['g2', 'Gate 2', 'gate', 78],
          ['s', 'Store', 'room', 48],
          ['c', 'C', 'shop', 45],
        ],
        [...TWO, [70, 90, { modes: 'vehicle' }]],
      );
      const dock: WayfindingPlaceEdit = { edit: 'kind', ref: 's', to: 'dock' };
      const vehicle = (edits: readonly WayfindingPlaceEdit[]) =>
        passed(checkDraft(opened, edits, NO_USES))
          .warnings.filter(({ feature }) => feature === 's')
          .map(({ message }) => message.split(' reaches')[0]);

      it('keeps the warning that no vehicle reaches it', () => {
        expect(vehicle([dock])).toEqual(['No route for a vehicle']);
      });

      it('keeps it too when its move loses a route on foot, which is said once', () => {
        const move: WayfindingPlaceEdit = {
          edit: 'position',
          ref: 's',
          to: spots(AB, [[0, 20]]).at(8),
        };
        expect(reach(checkDraft(opened, [dock, move], NO_USES))).toHaveLength(1);
        expect(vehicle([dock, move])).toEqual(['No route for a vehicle']);
      });
    });

    it('names a new place once, though the whole map has another largest part', () => {
      const B: Spot = ['b', 'B', 'shop', 8, hidden];
      const X: Spot = ['x', 'X', 'shop', 42, hidden];
      const opened = ways(
        [['a', 'A', 'shop', 2], B, X],
        [
          [0, 20],
          [40, 50],
          [50, 60],
        ],
      );
      const check = passed(checkDraft(opened, [show('x')], NO_USES));
      expect(check.effects.filter(({ key }) => key === 'reach:x')).toHaveLength(1);
      expect(check.warnings).toEqual([]);
    });

    it('says what is true of a shop that takes the place of another', () => {
      const old: Spot = ['old', 'Old', 'shop', 45];
      const opened = ways(
        [...AB, old, ['new', 'New', 'shop', 45, hidden]],
        [
          [0, 20],
          [40, 60],
        ],
      );
      expect(shown(opened, [removal('old')])).toEqual([[], ['new']]);
    });
  });

  it('warns of an untouched place that the move of its only neighbour cuts off', () => {
    const { opened, at } = islands([
      ['clock', 'Clock', 'shop', 42],
      ['hats', 'Hats', 'shop', 54],
    ]);
    const move: WayfindingPlaceEdit = { edit: 'position', ref: 'hats', to: at(14) };
    const check = passed(checkDraft(opened, [move], NO_USES));
    expect(check.warnings.map(({ feature }) => feature)).toContain('clock');
  });

  it('does not call an old warning new because its place was renamed', () => {
    const { opened } = two();
    const check = passed(
      checkDraft(opened, [removal('shoes'), removal('bags'), rename('hats', 'Caps')], NO_USES),
    );
    expect(check.warnings).toEqual([]);
  });

  it('says “some” when a place shown in the same draft still reaches the one that moved', () => {
    const { opened, at } = islands([['cafe', 'Cafe', 'cafe', 42, { audience: 'hidden' }]]);
    const move: WayfindingPlaceEdit = { edit: 'position', ref: 'florist', to: at(48) };
    expect(reach(checkDraft(opened, [move, show('cafe')], NO_USES))).toEqual([
      '“Florist” (Ground) can no longer be reached on foot, step-free from some of the other places.',
      '“Cafe” (Ground) is not joined to all the other places on foot, step-free: between some of them visitors get no route there and back.',
    ]);
    expect(reach(checkDraft(opened, [move], NO_USES))).toEqual([
      '“Florist” (Ground) can no longer be reached on foot, step-free from the other places.',
    ]);
  });

  it('says the way out too when more is lost there than on the way in', () => {
    // Along the one-way path from the gate, then both ways; the shop moves back along it.
    const made = spots(
      [
        ['shed', 'Shed', 'shop', 32],
        ['office', 'Office', 'shop', 50],
        ['shop', 'Shop', 'shop', 40],
      ],
      [
        [30, 60],
        [60, 80],
      ],
    );
    const document = structuredClone(made.opened.check.checked.map) as unknown as {
      paths: { features: { properties: Record<string, unknown> }[] };
    };
    Object.assign(document.paths.features[1]?.properties ?? {}, { oneway: 'all' });
    const opened = openVersion(wayfindingVersion(1), 1, document);
    const move: WayfindingPlaceEdit = { edit: 'position', ref: 'shop', to: made.at(75) };
    // It is still reached from both, and nobody gets back.
    expect(reach(checkDraft(opened, [move], NO_USES))).toEqual([
      '“Shop” (Ground) no longer has a route on foot, step-free to the other places.',
    ]);
  });

  it('says both ways when some still reach it and it leads nowhere', () => {
    const made = spots(
      [
        ['hall', 'Hall', 'shop', 30],
        ['yard', 'Yard', 'shop', 75],
        ['shop', 'Shop', 'shop', 65],
      ],
      [
        [20, 0],
        [20, 40],
        [40, 60],
        [60, 80],
      ],
    );
    const document = structuredClone(made.opened.check.checked.map) as unknown as {
      paths: { features: { properties: Record<string, unknown> }[] };
    };
    for (const n of [0, 2]) {
      Object.assign(document.paths.features[n]?.properties ?? {}, { oneway: 'all' });
    }
    const opened = openVersion(wayfindingVersion(1), 1, document);
    const move: WayfindingPlaceEdit = { edit: 'position', ref: 'shop', to: made.at(5) };
    expect(reach(checkDraft(opened, [move], NO_USES))).toEqual([
      '“Shop” (Ground) can no longer be reached on foot, step-free from some of the other places, and no longer has a route on foot, step-free to the other places.',
    ]);
  });

  it('says it by vehicle', () => {
    const made = two();
    const document = structuredClone(made.opened.check.checked.map) as unknown as {
      paths: { features: { properties: Record<string, unknown> }[] };
    };
    for (const { properties } of document.paths.features) properties['modes'] = 'both';
    const opened = openVersion(wayfindingVersion(1), 1, document);
    const move: WayfindingPlaceEdit = { edit: 'position', ref: 'books', to: made.at(45) };
    expect(reach(checkDraft(opened, [move], NO_USES))).toEqual([
      '“Books” (Ground) can no longer be reached on foot, step-free, by vehicle from some of the other places.',
    ]);
  });

  it('is said exactly for the places that lose a route to one that stays, by the route finder', () => {
    const spot = fc.integer({ min: 0, max: 60 });
    let told = 0;
    fc.assert(
      fc.property(
        fc.array(spot, { minLength: 3, maxLength: 5 }),
        fc.array(
          fc.record({
            n: fc.nat(4),
            act: fc.constantFrom('hide', 'remove', 'move', 'move'),
            to: spot,
          }),
          { minLength: 1, maxLength: 3 },
        ),
        fc.constantFrom('no', 'all'),
        (places, acts, oneway) => {
          const made = spots(
            places.map((east, n): Spot => [`p${String(n)}`, `Place ${String(n)}`, 'shop', east]),
            [
              [0, 20],
              [20, 34],
              [40, 60],
            ],
          );
          const document = structuredClone(made.opened.check.checked.map) as unknown as {
            paths: { features: { properties: Record<string, unknown> }[] };
          };
          Object.assign(document.paths.features[1]?.properties ?? {}, { oneway });
          const opened = openVersion(wayfindingVersion(1), 1, document);
          const before = placeRows(opened.check.checked.map);
          let edits: readonly WayfindingDrawingEdit[] = [];
          for (const { n, act, to } of acts) {
            const ref = `p${String(n % places.length)}`;
            edits = withEdit(
              before,
              edits,
              act === 'hide'
                ? hide(ref)
                : act === 'remove'
                  ? removal(ref)
                  : { edit: 'position', ref, to: made.at(to) },
            );
          }
          const check = checkDraft(opened, edits, NO_USES);
          if (!check.ok) return;
          const graphs = [opened.check.checked, check.checked].map(buildWayfindingGraphV2);
          const stay = placeRows(check.checked.map).filter(({ audience }) => audience === 'public');
          const route = (graph: WayfindingGraphV2 | undefined, from: string, to: string) =>
            graph !== undefined &&
            findWayfindingRouteV2(graph, {
              from: { kind: 'place', ref: from },
              to: { kind: 'place', ref: to },
              profile: { kind: 'walk' },
            }).kind === 'route';
          const lost = (from: string, to: string) =>
            route(graphs[0], from, to) && !route(graphs[1], from, to);
          const said = new Map(
            check.effects
              .filter(({ key }) => key.startsWith('reach:'))
              .map(({ key, message }) => [key.slice(6), message]),
          );
          for (const { ref } of stay) {
            const others = stay.filter((other) => other.ref !== ref);
            const loses = others.some((other) => lost(other.ref, ref) || lost(ref, other.ref));
            // Of two that lose each other, one moved: it is the one that is named.
            const at = (from: OpenedVersion['check']['checked']) =>
              String(placeRows(from.map).find((row) => row.ref === ref)?.position);
            const moved = at(opened.check.checked) !== at(check.checked);
            expect([ref, said.has(ref)]).toEqual([ref, loses && moved]);
            if (loses) expect(moved || others.some((other) => said.has(other.ref))).toBe(true);
            if (said.has(ref)) told += 1;
          }
        },
      ),
      {
        numRuns: 200,
        // Moved to where it stands already: not a move, so the other one is named.
        examples: [
          [
            [0, 0, 18, 0],
            [
              { n: 0, act: 'move', to: 38 },
              { n: 2, act: 'move', to: 18 },
            ],
            'no',
          ],
        ],
      },
    );
    expect(told).toBeGreaterThan(20);
  }, 60_000);
});

describe('two places of one name on a level (CMS-262)', () => {
  const yard = (first: object, second: object, on = 'Toilet') =>
    spots(
      [
        ['gate', 'Front gate', 'gate', 2],
        ['wc-1', 'Toilet', 'toilet', 10, first],
        ['wc-2', on, 'toilet', 20, second],
      ],
      [[0, 60]],
    ).opened;
  const said = (opened: OpenedVersion) => {
    const { map } = opened.check.checked;
    return [
      changeLines(map, placeRows(map), [removal('wc-1')])[0]?.place,
      messages(checkDraft(opened, [removal('wc-1')], NO_USES))[0]?.split('. ')[0],
    ];
  };

  it('are told apart by code, else category, and never by a reference', () => {
    expect(said(yard({ code: 'T1' }, { code: 'T2' }))).toEqual([
      'Toilet T1',
      'You remove “Toilet T1” (Ground)',
    ]);
    expect(said(yard({ category: 'services' }, { category: 'food' }))).toEqual([
      'Toilet, Services',
      'You remove “Toilet, Services” (Ground)',
    ]);
    expect(said(yard({}, {}))).toEqual(['Toilet', 'You remove “Toilet” (Ground)']);
    // One of its name: as before, with or without a code.
    expect(said(yard({ code: 'T1' }, { code: 'T2' }, 'Shower'))).toEqual([
      'Toilet',
      'You remove “Toilet” (Ground)',
    ]);
  });

  it('are told apart by category too where only a third has another code', () => {
    const { opened } = spots(
      [
        ['gate', 'Front gate', 'gate', 2],
        ['a', 'Toilet', 'toilet', 10, { code: 'T1', category: 'services' }],
        ['b', 'Toilet', 'toilet', 20, { code: 'T1', category: 'food' }],
        ['c', 'Toilet', 'toilet', 30, { code: 'T2' }],
      ],
      [[0, 60]],
    );
    const { map } = opened.check.checked;
    const lines = changeLines(map, placeRows(map), [removal('a'), removal('b'), removal('c')]);
    expect(lines.map(({ place }) => place)).toEqual([
      'Toilet T1, Services',
      'Toilet T1, Food and drink',
      'Toilet T2',
    ]);
  });

  it('are told apart in the list of changes from the name another one gets there', () => {
    const { map } = yard({ code: 'T1' }, { code: 'T2' }, 'Washroom').check.checked;
    const edits = [rename('wc-2', 'Toilet'), removal('wc-1')];
    expect(changeLines(map, placeRows(map), edits)[1]?.place).toBe('Toilet T1');
  });

  it('are told apart in capitals and spaces that look the same, and when both go', () => {
    const opened = yard({ code: 'T1' }, { code: 'T2' }, 'toilet ');
    const lines = messages(checkDraft(opened, [removal('wc-1'), removal('wc-2')], NO_USES));
    expect(lines.slice(0, 2).join(' ')).toMatch(/“toilet\s+T2”.*“Toilet T1”/);
  });
});

it('says for an app that shows all categories what hiding or a new use empties (CMS-262)', () => {
  const { opened } = spots(
    [
      ['gate', 'Front gate', 'gate', 2],
      ['bar', 'Juice bar', 'cafe', 10, { category: 'food' }],
    ],
    [[0, 60]],
  );
  const apps = [wayfindingApp(1, { name: 'All', mapId: WID(101), hereRef: 'gate' })];
  const said = (edit: WayfindingPlaceEdit) =>
    passed(checkDraft(opened, [edit], { apps, links: [] }))
      .effects.filter(({ key }) => key.startsWith('category:'))
      .map(({ message }) => message);
  const none =
    'No place is left under “Food and drink” in the directory of the Wayfinding app “All”.';
  expect(said(hide('bar'))).toEqual([none]);
  expect(said({ edit: 'kind', ref: 'bar', to: 'aed' })).toEqual([none]);
  expect(said(removal('bar'))).toEqual([
    none.replace('No place is left', 'You remove the last place'),
  ]);
});

it('speaks of the version opened when a removed place was hidden in a public room (CMS-262)', () => {
  const document = WayfindingMapV2Schema.parse(withRoom(inventedMap(), 'Server room'));
  const [, kiosk] = document.places.features;
  if (!kiosk) throw new Error('incomplete fixture');
  Object.assign(kiosk.properties, { name: 'Server room', audience: 'hidden' });
  const [said] = messages(
    checkDraft(openVersion(wayfindingVersion(1), 1, document), [removal('kiosk')], NO_USES),
  );
  expect(said).toContain(
    'In the version you started from, the room is public although the place is hidden.',
  );
  expect(said).not.toMatch(/already see/);
});

describe('a hidden room that would come back with its place', () => {
  type Loose = Record<
    'places' | 'areas',
    { features: { geometry: { coordinates: unknown }; properties: Record<string, unknown> }[] }
  >;
  /** The yard with its kiosk hidden, called “Collection”, in a hidden room called `room`. */
  const yard = (room: string | null, change: (map: Loose) => void = () => undefined) => {
    const document = withRoom(inventedMap(), room) as unknown as Loose;
    document.areas.features[0]!.properties['audience'] = 'hidden';
    const kiosk = document.places.features.find(({ properties }) => properties['ref'] === 'kiosk')!;
    Object.assign(kiosk.properties, { name: 'Collection', audience: 'hidden' });
    change(document);
    return openVersion(wayfindingVersion(1), 1, document);
  };
  const show: WayfindingPlaceEdit = { edit: 'audience', ref: 'kiosk', to: 'public' };
  type DraftOn = Parameters<typeof roomsShown>[0];
  /** What the editor asks before it takes `next`, with all that `now` shows accepted. */
  const said = (next: DraftOn, now: DraftOn) => {
    const accepted = roomsShown(now, new Map());
    return roomsReturning(roomsShown(next, accepted), accepted).map(({ message }) => message);
  };
  const CUPBOARD =
    'Visitors would also see the room “Key cupboard” (Ground), which “Collection” stands in.';

  it('names the room before the place is shown, and not again once that was accepted', () => {
    const opened = yard('Key cupboard');
    expect(said({ opened, edits: [show] }, { opened, edits: [] })).toEqual([CUPBOARD]);
    expect(said({ opened, edits: [show] }, { opened, edits: [show] })).toEqual([]);
    expect(said({ opened, edits: [] }, { opened, edits: [show] })).toEqual([]);
    // Another change of the place says nothing new of the room.
    const kind: WayfindingPlaceEdit = { edit: 'kind', ref: 'kiosk', to: 'shop' };
    expect(said({ opened, edits: [show, kind] }, { opened, edits: [show] })).toEqual([]);
  });

  it('says that a room with no name would be seen', () => {
    const opened = yard(null);
    expect(said({ opened, edits: [show] }, { opened, edits: [] })).toEqual([
      'Visitors would also see that a room is around “Collection” (Ground). It has no name.',
    ]);
  });

  it('asks once while the room has the name of its place, however often that is typed', () => {
    const opened = yard('Collection');
    const typed = (to: string) => ({ opened, edits: [show, rename('kiosk', to)] });
    expect(said({ opened, edits: [show] }, { opened, edits: [] })).toHaveLength(1);
    expect(said(typed('Pick'), { opened, edits: [show] })).toEqual([]);
    expect(said(typed('Pick up'), typed('Pick'))).toEqual([]);
    expect(said({ opened, edits: [show] }, typed('Pick up'))).toEqual([]);
    expect(said(typed('Pick up'), { opened, edits: [] })).toEqual([
      'Visitors would also see the room “Pick up” (Ground), which “Pick up” stands in.',
    ]);
    // On the way to a longer name the place may have the room’s name: it was accepted by it.
    const own = yard('Key cupboard');
    const as = (to: string) => ({ opened: own, edits: [show, rename('kiosk', to)] });
    expect(said(as('Key cupboard'), as('Key cupboar'))).toEqual([]);
    expect(said(as('Key cupboard 2'), as('Key cupboard'))).toEqual([]);
  });

  it('asks again on a newer version where the room and its place both have another name', () => {
    const theirs = yard('Staff safe', ({ places }) => {
      const kiosk = places.features.find(({ properties }) => properties['ref'] === 'kiosk')!;
      kiosk.properties['name'] = 'Staff safe';
    });
    const accepted = { opened: yard('Collection'), edits: [show] };
    expect(said({ opened: theirs, edits: [show] }, accepted)).toEqual([
      'Visitors would also see the room “Staff safe” (Ground), which “Staff safe” stands in.',
    ]);
    // A yes to the name typed here is none to the room’s old name, which a rename of theirs frees.
    const typed = [show, rename('kiosk', 'Pick up')];
    const freed = yard('Collection', ({ places }) => {
      const kiosk = places.features.find(({ properties }) => properties['ref'] === 'kiosk')!;
      kiosk.properties['name'] = 'Desk';
    });
    expect(
      said({ opened: freed, edits: typed }, { opened: yard('Collection'), edits: typed }),
    ).toEqual([
      'Visitors would also see the room “Collection” (Ground), which “Pick up” stands in.',
    ]);
    // Nor when the name was undone meanwhile, which asks nothing: no question named it so.
    const before = yard('Collection');
    const yes = roomsShown({ opened: before, edits: typed }, new Map());
    const undone = roomsShown({ opened: before, edits: [show] }, yes);
    expect(roomsReturning(undone, yes)).toEqual([]);
    const theirsNow = roomsShown({ opened: freed, edits: [show] }, undone);
    expect(roomsReturning(theirsNow, undone).map(({ name }) => name)).toEqual(['Collection']);
  });

  it('asks again on a newer version where the room has another name, floor or outline', () => {
    const [before, renamed] = [yard('Key cupboard'), yard('Safe')];
    const accepted = { opened: before, edits: [show] };
    expect(said({ opened: yard('Key cupboard'), edits: [show] }, accepted)).toEqual([]);
    expect(said({ opened: renamed, edits: [show] }, accepted)).toHaveLength(1);
    const wider = yard('Key cupboard', ({ areas }) => {
      const [ring] = areas.features[0]!.geometry.coordinates as number[][][];
      for (const at of ring!) if (at[0]! > 135.0003) at[0]! += 0.00001;
    });
    expect(said({ opened: wider, edits: [show] }, accepted)).toHaveLength(1);
    const hollow = yard('Key cupboard', ({ areas }) => {
      const [west, east, south, north] = [135.00025, 135.00026, -30.00003, -30.00002];
      (areas.features[0]!.geometry.coordinates as number[][][]).push([
        [west, south],
        [west, north],
        [east, north],
        [east, south],
        [west, south],
      ]);
    });
    expect(said({ opened: hollow, edits: [show] }, accepted)).toHaveLength(1);
    const upstairs = yard('Key cupboard', (map) => {
      const { levels } = map as unknown as Record<'levels', Loose['places']>;
      levels.features[0]!.properties['name'] = 'Level 1';
    });
    expect(said({ opened: upstairs, edits: [show] }, accepted)).toHaveLength(1);
  });

  it('asks when a shown place is moved into a hidden room', () => {
    const opened = yard('Key cupboard', ({ places }) => {
      const kiosk = places.features.find(({ properties }) => properties['ref'] === 'kiosk')!;
      kiosk.geometry.coordinates = [135.0004, -30.00001];
    });
    const move: WayfindingPlaceEdit = {
      edit: 'position',
      ref: 'kiosk',
      to: [135.0003, -30.00001],
    };
    expect(said({ opened, edits: [show] }, { opened, edits: [] })).toEqual([]);
    expect(said({ opened, edits: [show, move] }, { opened, edits: [show] })).toEqual([CUPBOARD]);
  });

  it('says nothing of a shared area, or of a room that has the name of a place that stays hidden', () => {
    const lobby = yard('Lobby', ({ areas }) => {
      areas.features[0]!.properties['kind'] = 'lobby';
    });
    expect(said({ opened: lobby, edits: [show] }, { opened: lobby, edits: [] })).toEqual([]);
    const vault = yard('Vault', ({ places }) => {
      const twin = structuredClone(places.features[0]!);
      Object.assign(twin.properties, { ref: 'vault', name: 'Vault', audience: 'hidden' });
      places.features.push(twin);
    });
    expect(said({ opened: vault, edits: [show] }, { opened: vault, edits: [] })).toEqual([]);
  });

  it('says the room while something else keeps the draft from being saved', () => {
    const opened = yard('Key cupboard');
    const unnamed = newPlaceEdit('ground', [135.0001, -30.00001]);
    expect(said({ opened, edits: [unnamed, show] }, { opened, edits: [unnamed] })).toEqual([
      CUPBOARD,
    ]);
    const named = { ...unnamed, to: { ...unnamed.to, name: 'P' } };
    expect(said({ opened, edits: [named, show] }, { opened, edits: [unnamed, show] })).toEqual([]);
  });

  /** A second hidden place, “Returns”, at this longitude. */
  const twinAt =
    (lon: number) =>
    ({ places }: Loose) => {
      const kiosk = places.features.find(({ properties }) => properties['ref'] === 'kiosk')!;
      const other = structuredClone(kiosk);
      Object.assign(other.properties, { ref: 'twin', name: 'Returns' });
      other.geometry.coordinates = [lon, -30.00001];
      places.features.push(other);
    };
  const showTwin: WayfindingPlaceEdit = { edit: 'audience', ref: 'twin', to: 'public' };

  it('keeps what was accepted while the place itself is refused, and forgets it once hidden', () => {
    const opened = yard('Key cupboard', twinAt(135.0001));
    const accepted = roomsShown({ opened, edits: [show] }, new Map());
    expect(accepted.size).toBe(1);
    const blank = rename('kiosk', '');
    expect(roomsShown({ opened, edits: [show, blank] }, accepted)).toEqual(accepted);
    expect(roomsShown({ opened, edits: [show, blank] }, new Map()).size).toBe(0);
    expect(roomsShown({ opened, edits: [blank, showTwin] }, accepted).size).toBe(0);
  });

  it('keeps the yes to a room while another place in it is refused', () => {
    const opened = yard('Key cupboard', twinAt(135.000245));
    const blank = rename('twin', '');
    // The place further west is the one the rule names for the room.
    const yes = roomsShown({ opened, edits: [show] }, new Map());
    const waits = roomsShown({ opened, edits: [show, showTwin, blank] }, yes);
    expect([yes.size, waits.size]).toEqual([1, 1]);
    const named = roomsShown({ opened, edits: [show, showTwin, rename('twin', 'D')] }, waits);
    expect(roomsReturning(named, waits)).toEqual([]);
  });

  it('asks once for a room with two places, in either order, and not when one of them goes', () => {
    const twins = (lon: number) => yard('Key cupboard', twinAt(lon));
    const other = showTwin;
    for (const opened of [twins(135.000245), twins(135.000299)]) {
      for (const one of [show, other]) {
        expect(said({ opened, edits: [one] }, { opened, edits: [] })).toHaveLength(1);
        expect(said({ opened, edits: [show, other] }, { opened, edits: [one] })).toEqual([]);
        expect(said({ opened, edits: [one] }, { opened, edits: [show, other] })).toEqual([]);
      }
    }
  });

  it('takes out every show edit that brings an unaccepted room back, and no other edit', () => {
    // Two places in one room: with the first one left out the second would still show it.
    const opened = yard('Key cupboard', twinAt(135.000245));
    const draft = { opened, edits: [show, rename('kiosk', 'Pick up'), showTwin] };
    expect(roomsShown(draft, new Map()).size).toBe(1);
    expect(withoutRooms(draft, new Map())).toEqual([rename('kiosk', 'Pick up')]);
    expect(withoutRooms(draft, roomsShown(draft, new Map()))).toEqual(draft.edits);
  });

  it('leaves the show of a place at the same spot on another floor', () => {
    const opened = yard('Key cupboard', (map) => {
      twinAt(135.00029)(map);
      map.places.features.at(-1)!.properties['level'] = 'upper';
      const { levels, paths } = map as unknown as Record<'levels' | 'paths', Loose['places']>;
      const [ground, path] = structuredClone([levels.features[0]!, paths.features[0]!]);
      const upper = { ref: 'upper', ordinal: 1, name: 'Level 1', short_name: '1' };
      Object.assign(ground.properties, upper);
      Object.assign(path.properties, { level: 'upper' });
      levels.features.push(ground);
      paths.features.push(path);
    });
    expect(withoutRooms({ opened, edits: [show, showTwin] }, new Map())).toEqual([showTwin]);
  });

  it('looks again once a place is left out: a room round two of them may then have its old name', () => {
    // “Collection” is shown as “Pick up” with its place. Without that place, “Returns” shows it as
    // “Collection”, which nobody accepted.
    const edits = [show, rename('kiosk', 'Pick up'), showTwin];
    const accepted = roomsShown(
      { opened: yard('Collection', twinAt(135.000245)), edits },
      new Map(),
    );
    expect([...accepted.values()].map(({ name }) => name)).toEqual(['Pick up']);
    const opened = yard('Collection', (map) => {
      twinAt(135.000245)(map);
      const safe = structuredClone(map.areas.features[0]!);
      Object.assign(safe.properties, { ref: 'safe', name: 'Safe' });
      const [ring] = safe.geometry.coordinates as number[][][];
      for (const at of ring!) at[0] = at[0]! > 135.0003 ? 135.000295 : 135.000285;
      map.areas.features.push(safe);
    });
    expect(withoutRooms({ opened, edits }, accepted)).toEqual([rename('kiosk', 'Pick up')]);
  });
});

describe('a room that the draft changes itself', () => {
  type Loose = Record<
    'places' | 'areas',
    { features: { geometry: { coordinates: unknown }; properties: Record<string, unknown> }[] }
  >;
  const SECRET = 'Zq7 key cupboard';
  /** The yard with its kiosk, called “Collection”, in a room: both with these audiences. */
  const yard = (
    room: { name: string | null; audience: 'public' | 'hidden' },
    kiosk: 'public' | 'hidden',
    change: (map: Loose) => void = () => undefined,
  ) => {
    const document = withRoom(inventedMap(), room.name) as unknown as Loose;
    document.areas.features[0]!.properties['audience'] = room.audience;
    const place = document.places.features.find(({ properties }) => properties['ref'] === 'kiosk')!;
    Object.assign(place.properties, { name: 'Collection', audience: kiosk });
    change(document);
    return openVersion(wayfindingVersion(1), 1, document);
  };
  const closed = yard({ name: SECRET, audience: 'hidden' }, 'hidden');
  const shop = yard({ name: 'Collection', audience: 'public' }, 'public');
  const see = (to: 'public' | 'hidden', ref = 'kiosk'): WayfindingPlaceEdit => ({
    edit: 'audience',
    ref,
    to,
  });
  type Draft = readonly WayfindingDrawingEdit[];
  const asked = (opened: OpenedVersion, edits: Draft, accepted: RoomsShown = new Map()) =>
    roomsReturning(roomsShown({ opened, edits }, accepted), accepted).map(({ message }) => message);
  const lines = (opened: OpenedVersion, edits: Draft) => {
    const { map } = opened.check.checked;
    return changeLines(map, placeRows(map), edits).map(
      ({ place, what, from, to, undoneWith }) =>
        `${place}: ${what}: ${String(from)} > ${String(to)}${undoneWith === undefined ? '' : ` with ${undoneWith}`}`,
    );
  };
  const effects = (opened: OpenedVersion, edits: Draft) =>
    passed(checkDraft(opened, edits, NO_USES)).effects.map(({ tone, message }) => [tone, message]);
  const savedRoom = (opened: OpenedVersion, edits: Draft) =>
    passed(checkDraft(opened, edits, NO_USES)).checked.map.areas.features[0]!.properties;

  it('is one change for each thing that differs, and none when it is put back', () => {
    const both = withRoomTo(shop, [], { name: 'Finch', audience: 'hidden' });
    expect(lines(shop, both)).toEqual([
      'Room “Collection”: Room name: Collection > Finch',
      'Room “Collection”: Who sees this room: Visitors > Hidden',
    ]);
    expect(pendingEdits(shop.check.checked, both)).toEqual(both);
    expect(roomValues(shop.check.checked, both, 'ROOM')).toEqual({
      name: 'Finch',
      audience: 'hidden',
    });
    const named = withRoomTo(shop, both, { audience: 'public' });
    expect(lines(shop, named)).toEqual(['Room “Collection”: Room name: Collection > Finch']);
    expect(withRoomTo(shop, named, { name: 'Collection' })).toEqual([]);
    expect(savedRoom(shop, both)).toMatchObject({ name: 'Finch', audience: 'hidden' });
  });

  it('is listed with its reference where another room of the level has its name', () => {
    const two = yard({ name: 'Store', audience: 'public' }, 'public', ({ areas }) => {
      const other = structuredClone(areas.features[0]!);
      Object.assign(other.properties, { ref: 'room-2', name: 'STORE' });
      areas.features.push(other);
    });
    expect(lines(two, withRoomTo(two, [], { name: null }))).toEqual([
      'Room “Store”, room: Room name: Store > none',
    ]);
  });

  it('is never taken for a change of the place that has its reference', () => {
    const same = yard({ name: 'Collection', audience: 'public' }, 'public', ({ areas }) => {
      areas.features[0]!.properties['ref'] = 'kiosk';
    });
    const { checked } = same.check;
    const edits = withRoomSet(checked, [], 'kiosk', { name: 'Finch', audience: 'hidden' });
    const rows = placeRows(checked.map);
    expect(editedRows(checked.map, edits)).toEqual(rows);
    expect(replacedElsewhere(rows, [], edits)).toEqual(new Set());
    // Removing the place replaces what was said of it, not of the room.
    const removed = withEdit(rows, edits, { edit: 'remove', ref: 'kiosk' });
    expect(removed.map(({ edit }) => edit)).toEqual(['area_name', 'area_audience', 'remove']);
    expect(positionRefusal(same, edits, 'kiosk')).toBeNull();
    // Nor is anything said of an emergency place that nobody changed.
    const box = yard({ name: 'Safe', audience: 'public' }, 'public', ({ areas, places }) => {
      areas.features[0]!.properties['ref'] = 'kit';
      const kit = structuredClone(places.features[0]!);
      Object.assign(kit.properties, { ref: 'kit', kind: 'first_aid', name: 'First aid' });
      places.features.push(kit);
    });
    const to = { name: null, audience: 'public' } as const;
    expect(effects(box, withRoomSet(box.check.checked, [], 'kit', to))).toEqual([]);
  });

  it('T24: is shown, or gets another name visitors see, only after a question with that name', () => {
    const shows = withRoomTo(closed, [], { audience: 'public' });
    expect(asked(closed, shows)).toEqual([`Visitors would see the room “${SECRET}” (Ground).`]);
    expect(asked(closed, withRoomTo(closed, shows, { name: null }))).toEqual([
      'Visitors would see that a room is there (Ground). It has no name.',
    ]);
    const named = withRoomTo(shop, [], { name: 'Finch' });
    expect(asked(shop, named)).toEqual([
      'Visitors would see the name “Finch” on the room “Collection” (Ground).',
    ]);
    // A yes is to that name alone.
    const yes = roomsShown({ opened: shop, edits: named }, new Map());
    expect(asked(shop, named, yes)).toEqual([]);
    expect(asked(shop, withRoomTo(shop, named, { name: 'Kite' }), yes)).toHaveLength(1);
    // What shows nothing new asks nothing.
    for (const [on, to] of [
      [shop, { name: null }],
      [shop, { audience: 'hidden' }],
      [closed, { name: 'Finch' }],
      [shop, { name: 'Finch', audience: 'hidden' }],
    ] as const) {
      expect(asked(on, withRoomTo(on, [], to)), JSON.stringify(to)).toEqual([]);
    }
  });

  it('T24: says when a place that stays hidden has the name too, on any floor', () => {
    const plant = rows.find(({ ref }) => ref === 'plant')!.name;
    expect(asked(shop, withRoomTo(shop, [], { name: plant.toUpperCase() }))).toEqual([
      `Visitors would see the name “${plant.toUpperCase()}” on the room “Collection” (Ground). A place that stays hidden has this name too.`,
    ]);
  });

  describe('T24: with its name cleared as its place is shown', () => {
    const [shown] = roomsShown({ opened: closed, edits: [see('public')] }, new Map()).values();
    const both = withNamesCleared(closed.check.checked, [see('public')], [shown!]);

    it('is saved with no name, and visitors get the old one nowhere', () => {
      expect(savedRoom(closed, both)).toMatchObject({ name: null, audience: 'public' });
      const { checked } = passed(checkDraft(closed, both, NO_USES));
      expect(JSON.stringify(deriveWayfindingPublicMap(checked))).not.toContain(SECRET);
      const kept = passed(checkDraft(closed, [see('public')], NO_USES)).checked;
      expect(JSON.stringify(deriveWayfindingPublicMap(kept))).toContain(SECRET);
      // Nor in what is said of the draft before it is saved, but as the room’s own old name.
      expect(effects(closed, both).filter(([, message]) => message?.includes(SECRET))).toEqual([]);
      expect(asked(closed, both)).toEqual([
        'Visitors would see that a room is there (Ground). It has no name.',
      ]);
    });

    it('is undone with the place, by any way that hides the place again', () => {
      expect(lines(closed, both)).toEqual([
        'Collection: Who sees it: Hidden > Visitors',
        `Room “${SECRET}”: Room name: ${SECRET} > none with Collection`,
      ]);
      const { map } = closed.check.checked;
      expect(withoutEdits(both, new Set(['audience:kiosk']))).toEqual([]);
      expect(withEdit(placeRows(map), both, see('hidden'))).toEqual([]);
      const removed: WayfindingPlaceEdit = { edit: 'remove', ref: 'kiosk' };
      expect(withEdit(placeRows(map), both, removed)).toEqual([removed]);
      expect(withoutRooms({ opened: closed, edits: both }, new Map())).toEqual([]);
      // Another name of the room is the member’s own change, and stays.
      const own = withRoomTo(closed, both, { name: 'Finch' });
      expect(withoutEdits(own, new Set(['audience:kiosk']))).toHaveLength(1);
    });
  });

  it('T24: stays hidden, or keeps the name given to it, whatever its place does', () => {
    const apart = withRoomTo(closed, [see('public')], { audience: 'hidden' });
    expect(lines(closed, apart)).toEqual([
      'Collection: Who sees it: Hidden > Visitors',
      `Room “${SECRET}”: Who sees this room: null > Hidden`,
    ]);
    expect(savedRoom(closed, apart).audience).toBe('hidden');
    expect(asked(closed, apart)).toEqual([]);
    // Shown with its place after all, it follows it again: an Undo hides both.
    expect(withRoomTo(closed, apart, { audience: 'public' })).toEqual([see('public')]);
    // Without the place’s change it says nothing any more, and it is back with it.
    const alone = apart.filter(isWayfindingAreaEdit);
    expect(pendingEdits(closed.check.checked, alone)).toEqual([]);
    expect(pendingEdits(closed.check.checked, [...alone, see('public')])).toHaveLength(2);
    const named = [...withRoomTo(shop, [], { name: 'Finch' }), rename('kiosk', 'Kite')];
    expect(savedRoom(shop, named).name).toBe('Finch');
    // What the room takes over from its place is no change of its own.
    const followed = withRoomTo(shop, [rename('kiosk', 'Kite')], { audience: 'hidden' });
    expect(followed.map(({ edit }) => edit)).toEqual(['name', 'area_audience']);
  });

  it('T24: stays hidden while the draft hides its place, until the member chooses again', () => {
    const shows = withRoomTo(shop, [], { name: 'Finch' });
    const apart = yard({ name: 'Collection', audience: 'hidden' }, 'public');
    for (const [on, first] of [
      [apart, withRoomTo(apart, [], { audience: 'public' })],
      [apart, withRoomTo(apart, [], { audience: 'public', name: 'Finch' })],
    ] as const) {
      const yes = roomsShown({ opened: on, edits: first }, new Map());
      expect(yes.size).toBe(1);
      const waits = [...first, see('hidden')];
      const check = checkDraft(on, waits, NO_USES);
      expect(check.ok ? [] : check.refusals.map(({ code }) => code)).toEqual(['area_disagrees']);
      // Nothing is shown, so nothing is asked, and the yes to it is gone.
      expect(roomsShown({ opened: on, edits: waits }, yes).size).toBe(0);
      const again = withRoomAgain(on.check.checked, waits, 'room');
      expect(asked(on, again, yes)).toEqual([
        `Visitors would see the room “${first.length === 2 ? 'Finch' : 'Collection'}” (Ground). Its place “Collection” would not be shown.`,
      ]);
      expect(savedRoom(on, again).audience).toBe('public');
      expect(effects(on, again)).toContainEqual([
        'public',
        `Visitors will see the room “${first.length === 2 ? 'Finch' : 'Collection'}” (Ground) once this version is published, without its place “Collection”. They do not see it in the version you started from.`,
      ]);
    }
    // One that only gets another name follows its place as ever.
    expect(savedRoom(shop, [...shows, see('hidden')])).toMatchObject({
      name: 'Finch',
      audience: 'hidden',
    });
    // Chosen while the place is hidden already, both effects are in the one question.
    const stays = withRoomTo(shop, [see('hidden')], { audience: 'public' });
    expect(asked(shop, stays)).toEqual([
      'Visitors would still see the room “Collection” (Ground). Its place “Collection” would not be shown.',
    ]);
    // That is more than another name for it.
    for (const [to, renames] of [
      [stays, false],
      [withRoomTo(shop, stays, { name: 'Finch' }), false],
      [withRoomTo(shop, [], { name: 'Finch' }), true],
    ] as const) {
      const [one] = roomsShown({ opened: shop, edits: to }, new Map()).values();
      expect(one?.renames).toBe(renames);
    }
    expect(savedRoom(shop, stays).audience).toBe('public');
    expect(withoutRooms({ opened: shop, edits: stays }, new Map())).toEqual([see('hidden')]);
  });

  it('waits for a choice on a newer version where the room is another, and only there', () => {
    const mine = withRoomTo(shop, [], { name: 'Finch' });
    const yes = roomsShown({ opened: shop, edits: mine }, new Map());
    const hours = yard({ name: 'Collection', audience: 'public' }, 'public', ({ places }) => {
      places.features[0]!.properties['name'] = 'North gate';
    });
    expect(savedRoom(hours, mine).name).toBe('Finch');
    expect(asked(hours, mine, yes)).toEqual([]);
    const theirs = yard({ name: 'Safe', audience: 'public' }, 'public');
    const check = checkDraft(theirs, mine, NO_USES);
    expect(check.ok ? [] : check.refusals.map(({ code, message }) => [code, message])).toEqual([
      [
        'area_changed',
        'In this version the room “Safe” (Ground) is not as it was when you changed it. Undo your change to leave it so, or choose “Keep my change”.',
      ],
    ]);
    expect(asked(theirs, mine, yes)).toEqual([]);
    const again = withRoomAgain(theirs.check.checked, mine, 'room');
    expect(asked(theirs, again, yes)).toEqual([
      'Visitors would see the name “Finch” on the room “Safe” (Ground).',
    ]);
    expect(savedRoom(theirs, again).name).toBe('Finch');
    // The one a save of ours made, its answer lost, holds the change: nothing is left to save.
    const saved = yard({ name: 'Finch', audience: 'public' }, 'public');
    expect(pendingEdits(saved.check.checked, mine)).toEqual([]);
    // A room that went is said, never made again.
    const gone = yard({ name: 'Collection', audience: 'public' }, 'public', ({ areas }) => {
      areas.features = [];
    });
    expect(withRoomAgain(gone.check.checked, mine, 'room')).toBe(mine);
    const none = checkDraft(gone, mine, NO_USES);
    expect(none.ok ? [] : none.refusals.map(({ code }) => code)).toEqual(['area_unknown']);
  });

  it('says before the save what visitors will see of it, and what they will not', () => {
    expect(effects(shop, withRoomTo(shop, [], { name: 'Finch' }))).toEqual([
      ['public', 'Visitors will see the name “Finch” on the room “Collection” (Ground).'],
    ]);
    expect(effects(closed, withRoomTo(closed, [], { audience: 'public', name: null }))).toEqual([
      [
        'public',
        'Visitors will see the room with no name (Ground) once this version is published. They do not see it in the version you started from.',
      ],
    ]);
    expect(effects(shop, withRoomTo(shop, [], { audience: 'hidden' }))).toEqual([
      [
        'warning',
        'Visitors will no longer see the room “Collection” (Ground). The places in it are not hidden with it, so visitors still see a place of that name.',
      ],
    ]);
    const plain = yard({ name: 'Safe', audience: 'public' }, 'public');
    expect(effects(plain, withRoomTo(plain, [], { audience: 'hidden' }))).toEqual([
      [
        'warning',
        'Visitors will no longer see the room “Safe” (Ground). The places in it are not hidden with it.',
      ],
    ]);
    // Named and hidden in one draft: no visitor ever saw a room of that name.
    const bare = yard({ name: null, audience: 'public' }, 'public');
    expect(effects(bare, withRoomTo(bare, [], { name: 'Collection', audience: 'hidden' }))).toEqual(
      [
        [
          'warning',
          'Visitors will no longer see the room with no name (Ground). The places in it are not hidden with it.',
        ],
      ],
    );
    // Hidden with its place and renamed: said once, as what follows the place.
    expect(effects(shop, withRoomTo(shop, [see('hidden')], { name: 'Finch' }))).toEqual([
      ['warning', 'The room “Collection” (Ground) is hidden with its place “Collection”.'],
    ]);
  });

  it('says why another kind of area, or one with a hole, can only be looked at', () => {
    const as = (change: (area: Loose['areas']['features'][number]) => void) =>
      yard({ name: 'Collection', audience: 'public' }, 'public', ({ areas }) => {
        change(areas.features[0]!);
      }).check.checked;
    expect(roomFixed(shop.check.checked, 'room')).toBeNull();
    const depot = as(({ properties }) => {
      properties['kind'] = 'parking';
    });
    expect(roomFixed(depot, 'room')).toMatch(/^Only rooms, shops/);
    // The advice under a room that does not follow says the same.
    const left = (on: OpenedVersion) => effects(on, [see('hidden')])[0]?.[1];
    const parked = openVersion(wayfindingVersion(1), 1, depot.map);
    expect(left(parked)).toMatch(/shared area\. To change the room, change it in the map file/);
  });

  it('T24: keeps the member’s own hide of a room, whatever is applied or undone after it', () => {
    const own = [...withRoomTo(shop, [], { audience: 'hidden' }), see('hidden')];
    for (const to of [{}, { name: null }, { name: 'Finch' }] as const) {
      const next = withRoomTo(shop, own, to);
      expect(lines(shop, next)).toContain(
        'Room “Collection”: Who sees this room: Visitors > Hidden',
      );
      const undone = withoutEdits(next, new Set(['audience:kiosk']));
      expect(savedRoom(shop, undone).audience, JSON.stringify(to)).toBe('hidden');
    }
    // Also when “Visitors” was chosen in between.
    const between = withRoomTo(shop, own, { audience: 'public' });
    const last = withRoomTo(shop, between, { audience: 'hidden' });
    expect(savedRoom(shop, withoutEdits(last, new Set(['audience:kiosk']))).audience).toBe(
      'hidden',
    );
    // And when a version that hides the room itself was looked at meanwhile.
    const already = yard({ name: 'Collection', audience: 'hidden' }, 'public');
    const mine = withRoomTo(shop, [], { audience: 'hidden' });
    expect(pendingEdits(already.check.checked, mine)).toEqual([]);
    expect(settledEdits(already.check.checked, mine)).toEqual(mine);
    // Chosen again on a newer version, too.
    const theirs = yard({ name: 'Safe', audience: 'public' }, 'public');
    const again = withRoomAgain(theirs.check.checked, own, 'room');
    expect(savedRoom(theirs, withoutEdits(again, new Set(['audience:kiosk']))).audience).toBe(
      'hidden',
    );
    // What only followed the place is no change of the room, though it was applied.
    expect(withRoomTo(shop, [see('hidden')], {})).toEqual([see('hidden')]);
  });

  it('forgets a choice about a room once its place no longer calls for one', () => {
    const { checked } = shop.check;
    const stays = withRoomTo(shop, [see('hidden')], { audience: 'public' });
    expect(settledEdits(checked, stays)).toEqual(stays);
    const undone = settledEdits(checked, withoutEdits(stays, new Set(['audience:kiosk'])));
    expect(undone).toEqual([]);
    expect(asked(shop, [...undone, see('hidden')])).toEqual([]);
    // A name is typed letter by letter, and may pass the old one on its way.
    const kept = withRoomTo(shop, [rename('kiosk', 'Kite')], { name: 'Collection' });
    const passing = withEdit(placeRows(checked.map), kept, rename('kiosk', 'Collection'));
    const both = withRoomTo(shop, kept, { audience: 'hidden' });
    for (const [draft, left] of [
      [passing, ['area_name']],
      [
        withEdit(placeRows(checked.map), both, rename('kiosk', 'Collection')),
        ['area_name', 'area_audience'],
      ],
    ] as const) {
      expect(settledEdits(checked, draft).map(({ edit }) => edit)).toEqual(left);
    }
    expect(effects(shop, kept)).toEqual([
      ['public', 'Visitors will still see the room “Collection” (Ground).'],
    ]);
  });

  it('T24: a cleared name can be undone by itself, and then the old one is asked about', () => {
    const both = withNamesCleared(
      closed.check.checked,
      [see('public')],
      [...roomsShown({ opened: closed, edits: [see('public')] }, new Map()).values()],
    );
    const yes = roomsShown({ opened: closed, edits: both }, new Map());
    const back = withoutEdits(both, new Set(['area_name:room']));
    expect(back).toEqual([see('public')]);
    expect(asked(closed, back, yes)).toHaveLength(1);
    // Where the place is shown already, the line does not speak of a change that is not there.
    const newer = yard({ name: SECRET, audience: 'hidden' }, 'public');
    expect(lines(newer, pendingEdits(newer.check.checked, both))).toEqual([
      `Room “${SECRET}”: Room name: ${SECRET} > none`,
    ]);
    // Applied again as it is, it still goes with its place.
    expect(withRoomTo(closed, both, {})).toEqual(both);
  });

  it('T24: leaves a room to its other public place, renamed or with its name cleared', () => {
    const till = (kiosk: 'public' | 'hidden', room: 'public' | 'hidden') =>
      yard({ name: 'Collection', audience: room }, kiosk, ({ places }) => {
        const one = structuredClone(
          places.features.find(({ properties }) => properties['ref'] === 'kiosk')!,
        );
        Object.assign(one.properties, { ref: 'till', name: 'Till', audience: 'public' });
        places.features.push(one);
      });
    const busy = till('public', 'public');
    const edits = [...withRoomTo(busy, [], { name: 'Finch' }), see('hidden')];
    expect(savedRoom(busy, edits)).toMatchObject({ name: 'Finch', audience: 'public' });
    expect(effects(busy, edits)).toEqual([
      [
        'warning',
        'The room “Collection” (Ground) stays on the visitors’ map: “Till” is in it. To change the room, choose it under “Inspect rooms”.',
      ],
      ['public', 'Visitors will see the name “Finch” on the room “Collection” (Ground).'],
    ]);
    // The room comes back with one place while the draft hides the other.
    const shut = till('hidden', 'hidden');
    const shows = [see('public'), see('hidden', 'till')];
    const cleared = withNamesCleared(shut.check.checked, shows, [
      ...roomsShown({ opened: shut, edits: shows }, new Map()).values(),
    ]);
    expect(savedRoom(shut, cleared)).toMatchObject({ name: null, audience: 'public' });
  });

  it('takes a name of nothing but invisible characters as no name', () => {
    const edits = withRoomTo(shop, [], { name: '\u200b \u200b' });
    expect(lines(shop, edits)).toEqual(['Room “Collection”: Room name: Collection > none']);
  });

  const NEW = 'area-new';
  /** Who sees each room of a version, by its reference. */
  const refsOf = ({ map }: OpenedVersion['check']['checked']): Readonly<Record<string, string>> =>
    Object.fromEntries(
      map.areas.features.map(({ properties: { ref, audience } }) => [ref, audience]),
    );
  it('T24: never shows a room that was set to Hidden, and every line can be undone, in any order', () => {
    const steps = fc.array(
      fc.oneof(
        fc.record({ act: fc.constant('place' as const), to: fc.constantFrom('public', 'hidden') }),
        fc.record({ act: fc.constant('call' as const), to: fc.constantFrom('Collection', 'Kite') }),
        ...(['room', 'new'] as const).map((act) => ({
          weight: act === 'room' ? 4 : 2,
          arbitrary: fc.record({
            act: fc.constant(act),
            to: fc.record(
              {
                name: fc.constantFrom(null, 'Collection', 'Finch'),
                audience: fc.constantFrom('public', 'hidden'),
              },
              { requiredKeys: [] },
            ),
          }),
        })),
        // The new room is drawn, or it or the other one is drawn again.
        {
          weight: 2,
          arbitrary: fc.record({
            act: fc.constantFrom('draw' as const, 'redraw' as const),
            to: fc.nat(2),
          }),
        },
        fc.record({ act: fc.constant('undo' as const), to: fc.nat(7) }),
        fc.record({ act: fc.constant('keep' as const), to: fc.constantFrom('room', NEW) }),
        fc.record({ act: fc.constant('clear' as const), to: fc.constant(0) }),
        // Another version, with a no or a yes to the question about its rooms.
        {
          weight: 2,
          arbitrary: fc.record({
            act: fc.constantFrom('open' as const, 'accept' as const),
            to: fc.nat(6),
          }),
        },
        // A save whose answer is lost. It is found at once, or comes late. Or the newest version is
        // another member's then: made after it, or before it, so that it was refused.
        {
          weight: 3,
          arbitrary: fc.record({
            act: fc.constant('lose' as const),
            to: fc.constantFrom('found', 'late', 'overtaken', 'redrawn', 'refused'),
          }),
        },
      ),
      { maxLength: 10 },
    );
    const store = yard({ name: 'Store 7', audience: 'hidden' }, 'public');
    const shapes = {
      new: [
        outline([4, 2, 12, 10]),
        // An L, and a room at an angle round the place.
        traced([4, 2], [14, 2], [14, 5], [7, 5], [7, 10], [4, 10]),
        outline([4, 2, 12, 12]),
      ],
      room: [
        outline([23, -5, 33, 1]),
        traced([20, -6], [35, -4], [34.2, 2], [19.2, 0]),
        outline([31, -5, 36, 2]),
      ],
    };
    const versions = [
      shop,
      closed,
      yard({ name: 'Safe', audience: 'public' }, 'hidden'),
      yard({ name: null, audience: 'public' }, 'public'),
      store,
    ];
    const isName = ({ edit, ref }: WayfindingDrawingEdit) => edit === 'area_name' && ref === 'room';
    const recorded = (edits: Draft, edit: 'area_name' | 'area_audience', ref = 'room') =>
      edits.some(
        (one) =>
          one.edit === edit &&
          one.ref === ref &&
          one.undoneWith === null &&
          [null, 'hidden'].includes(one.to),
      );
    let [drawnNew, shownNew] = [0, 0];
    fc.assert(
      fc.property(fc.constantFrom(...versions), steps, (first, acts) => {
        let opened = first;
        let edits: Draft = [];
        let hidden = false;
        // The version it began on is the likeliest to be opened again.
        const server = [first, ...versions];
        let seen = server.length;
        let late: OpenedVersion | null = null;
        let lost = false;
        for (const { act, to } of acts) {
          const before = edits;
          if (act === 'lose') {
            const check = checkDraft(opened, pendingEdits(opened.check.checked, edits), NO_USES);
            if (!check.ok || seen !== server.length) continue;
            const version = (name?: string, redrawn = false) => {
              const map = structuredClone(check.checked.map) as unknown as Loose;
              if (name !== undefined) map.areas.features[0]!.properties['name'] = name;
              for (const { geometry, properties } of redrawn ? map.areas.features : []) {
                const its = properties['ref'] === NEW ? shapes.new : shapes.room;
                geometry.coordinates = [its[2]];
              }
              return openVersion(wayfindingVersion(1), 1, map);
            };
            if (to === 'late') late = version();
            if (to === 'found') {
              opened = version();
              seen = server.push(opened);
              edits = onFoundSave(opened.check.checked, edits);
            }
            if (to === 'overtaken') server.push(version(), version('Store 7'));
            if (to === 'redrawn') server.push(version(), version(undefined, true));
            if (to === 'refused') server.push(store);
            lost = to !== 'found';
          }
          if (act === 'open' || act === 'accept' || seen !== server.length) {
            if (late !== null && seen === server.length) server.push(late);
            late = null;
            const another = seen !== server.length;
            opened = server[another ? server.length - 1 : Number(to) % server.length]!;
            seen = server.length;
            if (lost && another) edits = onFoundSave(opened.check.checked, edits);
            if (another) lost = false;
            if (act !== 'accept') edits = withoutRooms({ opened, edits }, new Map());
          }
          const { checked } = opened.check;
          const rows = placeRows(checked.map);
          if (act === 'place') edits = withEdit(rows, edits, see(to));
          if (act === 'call') edits = withEdit(rows, edits, rename('kiosk', to));
          if (act === 'room') {
            // Set to Hidden by the member: not what the room does with its place already.
            const chose =
              roomValues(checked, edits, 'room')!.audience === 'public' ||
              edits.some((one) => one.edit === 'area_audience' && one.ref === 'room');
            edits = withRoomTo(opened, edits, to);
            const seen = checked.map.areas.features[0]!.properties.audience === 'public';
            if (to.audience === 'public') hidden = false;
            else if (to.audience === 'hidden' && seen && chose) hidden = true;
          }
          if (act === 'draw' || act === 'redraw') {
            const added = edits.some((one) => one.edit === 'area_add');
            const its = act === 'draw' ? shapes.new : shapes.room;
            const there =
              added || checked.map.areas.features.some((one) => one.properties.ref === NEW);
            edits =
              act === 'draw' && !there
                ? [...edits, newRoomEdit(NEW, 'ground', 'shop', its[to]!)]
                : withOutline(checked, edits, act === 'draw' ? NEW : 'room', its[to]!);
          }
          if (act === 'new') {
            const values = roomValues(checked, edits, NEW);
            if (values !== null) edits = withRoomSet(checked, edits, NEW, { ...values, ...to });
          }
          if (act === 'keep') edits = withRoomAgain(checked, edits, to);
          if (act === 'clear') {
            const rooms = [...roomsShown({ opened, edits }, new Map()).values()];
            edits = withNamesCleared(
              checked,
              edits,
              rooms.filter(({ place }) => place !== null),
            );
          }
          const now = changeLines(checked.map, rows, pendingEdits(checked, edits));
          let undone = '';
          if (act === 'undo' && now.length > 0) {
            const { key } = now[to % now.length]!;
            undone = key;
            edits = withoutEdits(edits, new Set([key]));
            if (key === 'area_audience:room') hidden = false;
          }
          edits = settledEdits(checked, edits);
          // What takes something from visitors goes only by its own undo or by another choice.
          if (undone !== 'area_audience:room' && !(act === 'room' && to.audience === 'public')) {
            if (recorded(before, 'area_audience'))
              expect(recorded(edits, 'area_audience')).toBe(true);
          }
          if (undone !== `area_audience:${NEW}` && !(act === 'new' && to.audience === 'public')) {
            if (recorded(before, 'area_audience', NEW))
              expect(recorded(edits, 'area_audience', NEW)).toBe(true);
          }
          const bare = act === 'room' && to.name === null;
          const named = act === 'room' && typeof to.name === 'string';
          if (undone !== 'area_name:room' && !named && act !== 'clear') {
            // Also a name typed in between is taken away with it.
            if (recorded(before, 'area_name') || (bare && before.some(isName))) {
              expect(edits.some((one) => isName(one) && one.to === null)).toBe(true);
            }
          }
          for (const { key } of changeLines(checked.map, rows, pendingEdits(checked, edits))) {
            const left = withoutEdits(edits, new Set([key]));
            expect(left.length).toBeLessThan(edits.length);
          }
          const { areas } = wayfindingRoomsAfter(checked, pendingEdits(checked, edits));
          // A new room is seen only after a question with its name and its outline.
          const made = areas.features.find(({ properties }) => properties.ref === NEW);
          const was = refsOf(checked)[NEW];
          drawnNew += Number(made !== undefined && was === undefined);
          if (made?.properties.audience === 'public' && was !== 'public') {
            shownNew += 1;
            const questions = [...roomsShown({ opened, edits }, new Map())].filter(
              ([, { room }]) => room.properties.ref === NEW,
            );
            expect(questions.map(([, { name }]) => name)).toEqual([made.properties.name]);
            expect(questions[0]?.[0]).toContain(JSON.stringify(made.geometry.coordinates));
          }
          if (!hidden) continue;
          expect(edits.map(({ edit }) => edit)).toContain('area_audience');
          if (!roomWaits(checked, edits, 'room')) {
            expect(areas.features[0]!.properties.audience).toBe('hidden');
          }
        }
      }),
      { numRuns: 4_000 },
    );
    expect(drawnNew).toBeGreaterThan(500);
    expect(shownNew).toBeGreaterThan(100);
  }, 30_000);

  describe('T24: on a version where somebody else changed the room', () => {
    // The place and its room shown, then the room set to Hidden and called otherwise.
    const mine = withRoomTo(closed, [see('public')], { name: 'My name', audience: 'hidden' });
    const store = { name: 'Store 7', audience: 'hidden' } as const;
    const theirs = yard(store, 'hidden');
    const undone = (edits: Draft) => withoutEdits(edits, new Set(['audience:kiosk']));
    const kinds = (edits: Draft) => edits.map(({ edit }) => edit);

    it('asks nothing of a room set to Hidden, though that waits to be chosen again', () => {
      const check = checkDraft(theirs, mine, NO_USES);
      expect(check.ok ? [] : check.refusals.map(({ code }) => code)).toEqual([
        'area_changed',
        'area_changed',
      ]);
      expect(asked(theirs, mine)).toEqual([]);
      expect(roomWaits(theirs.check.checked, mine, 'room')).toBe(true);
      expect(roomWaits(closed.check.checked, mine, 'room')).toBe(false);
      // Also where the room is hidden with its place anyway.
      const both = [...withRoomTo(shop, [], { audience: 'hidden' }), see('hidden')];
      expect(roomWaits(shop.check.checked, both, 'room')).toBe(false);
      const renamed = yard({ name: 'Store 7', audience: 'public' }, 'public');
      expect(roomWaits(renamed.check.checked, both, 'room')).toBe(true);
      // Undone, the hide holds the room back no more.
      expect(asked(theirs, withoutEdits(mine, new Set(['area_audience:room'])))).toHaveLength(1);
      const again = withRoomAgain(theirs.check.checked, mine, 'room');
      expect(savedRoom(theirs, again)).toMatchObject({ name: 'My name', audience: 'hidden' });
      expect(kinds(undone(again))).toEqual(['area_name', 'area_audience']);
    });

    it('leaves out neither the hide nor a name typed for a room that stays hidden', () => {
      const two = yard(store, 'hidden', ({ areas }) => {
        const safe = structuredClone(areas.features[0]!);
        Object.assign(safe.properties, { ref: 'safe', name: 'Safe' });
        areas.features.push(safe);
      });
      expect(asked(two, mine)).toEqual([expect.stringContaining('the room “Safe”')]);
      expect(kinds(withoutRooms({ opened: two, edits: mine }, new Map()))).toEqual([
        'area_name',
        'area_audience',
      ]);
      const named = withRoomTo(closed, [see('public')], { name: 'My name' });
      expect(kinds(withoutRooms({ opened: theirs, edits: named }, new Map()))).toEqual([
        'area_name',
      ]);
      // On a room that visitors see, the name is what shows it.
      const seen = yard({ name: SECRET, audience: 'public' }, 'public');
      const other = withRoomTo(seen, [], { name: 'My name' });
      expect(withoutRooms({ opened: seen, edits: other }, new Map())).toEqual([]);
    });

    it('never ties a hide to a place, and always a show made for one', () => {
      const rooms = [...roomsShown({ opened: closed, edits: [see('public')] }, new Map()).values()];
      const { checked } = closed.check;
      expect(kinds(undone(withNamesCleared(checked, mine, rooms)))).toEqual(['area_audience']);
      const shown = withRoomTo(closed, [see('public')], {});
      const own = withRoomTo(closed, [], { audience: 'public' });
      expect(kinds(undone(withNamesCleared(checked, [...shown, ...own], rooms)))).toEqual([]);
    });

    it('keeps a hide that the version opened has as well, whatever is applied', () => {
      const hide = withRoomTo(shop, [], { audience: 'hidden' });
      const already = yard({ name: 'Collection', audience: 'hidden' }, 'public').check.checked;
      for (const next of [
        withRoomSet(already, hide, 'room', roomValues(already, hide, 'room')!),
        withRoomAgain(already, hide, 'room'),
      ]) {
        expect(kinds(next)).toEqual(['area_audience']);
        expect(pendingEdits(already, next)).toEqual([]);
      }
    });
  });

  it('T24: takes what a lost save may have made as saved, and keeps a hide all the same', () => {
    const mine = [
      ...withRoomTo(closed, [see('public')], { name: 'Finch', audience: 'public' }),
      rename('kiosk', 'Kite'),
    ];
    const found = yard({ name: 'Finch', audience: 'public' }, 'public');
    // The place's changes hold no version: they stay as they were made.
    expect(onFoundSave(found.check.checked, mine)).toEqual([see('public'), mine.at(-1)]);
    const own = withRoomTo(shop, [], { name: 'Finch', audience: 'hidden' });
    const hid = yard({ name: 'Finch', audience: 'hidden' }, 'hidden');
    const kept = onFoundSave(hid.check.checked, own);
    expect(kept.map(({ edit }) => edit)).toEqual(['area_audience']);
    // It is a hide of the room as it is there, so that a shown place waits for nothing.
    expect(savedRoom(hid, [...kept, see('public')]).audience).toBe('hidden');
    // A colleague's version that hides the room too: back on the first one the hide is said.
    expect(roomWaits(shop.check.checked, kept, 'room')).toBe(true);
    expect(onFoundSave(shop.check.checked, own)).toEqual(own);
  });

  it('T24: takes a room as saved only where the version holds all that the draft says of it', () => {
    const own = withRoomTo(shop, [], { name: 'Finch', audience: 'hidden' });
    const theirs = yard({ name: 'Store 7', audience: 'hidden' }, 'public');
    expect(onFoundSave(theirs.check.checked, own)).toEqual(own);
    // Back on the version from before, nothing is asked and a cancel would take nothing.
    expect(asked(shop, own)).toEqual([]);
    expect(savedRoom(shop, own)).toMatchObject({ name: 'Finch', audience: 'hidden' });
  });

  it('T24: asks nothing of the name of a room whose hide waits, and a cancel leaves both', () => {
    const elsewhere = yard({ name: 'Store 7', audience: 'public' }, 'public');
    const split = [
      ...withRoomTo(shop, [], { name: 'Finch' }),
      ...withRoomTo(elsewhere, [], { audience: 'hidden' }),
    ];
    expect(asked(shop, split)).toEqual([]);
    expect(withoutRooms({ opened: shop, edits: split }, new Map())).toEqual(split);
  });

  it('T24: keeps that a name was taken away, where a found save has none either', () => {
    const seen = yard({ name: SECRET, audience: 'public' }, 'public');
    const own = withRoomTo(seen, [], { name: null });
    const bare = yard({ name: null, audience: 'public' }, 'public');
    const found = bare.check.checked;
    const kept = onFoundSave(found, own);
    expect(kept.map(({ edit }) => edit)).toEqual(['area_name']);
    expect(pendingEdits(found, kept)).toEqual([]);
    // On the version from before it waits, so the old name is not saved again unsaid.
    expect(roomWaits(seen.check.checked, kept, 'room')).toBe(true);
    const again = withRoomAgain(seen.check.checked, kept, 'room');
    expect(savedRoom(seen, again).name).toBeNull();
    // Another name typed there and taken away once more is taken away all the same.
    const twice = withRoomTo(bare, withRoomTo(bare, kept, { name: 'Finch' }), { name: null });
    expect(pendingEdits(found, twice)).toEqual([]);
    expect(roomWaits(seen.check.checked, twice, 'room')).toBe(true);
  });

  it('says of the room asked about alone whether its change waits', () => {
    const two = (name: string) =>
      yard({ name, audience: 'public' }, 'public', ({ areas }) => {
        const other = structuredClone(areas.features[0]!);
        Object.assign(other.properties, { ref: 'other', name: 'Other' });
        areas.features.push(other);
      });
    const mine = withRoomTo(two('Finch'), [], { audience: 'hidden' });
    const { checked } = two('Store 7').check;
    expect(['room', 'other'].map((ref) => roomWaits(checked, mine, ref))).toEqual([true, false]);
  });

  it('T24: a yes to no name is none to the name of the place', () => {
    const opened = yard({ name: 'Collection', audience: 'hidden' }, 'hidden');
    const first = roomsShown({ opened, edits: [see('public')] }, new Map());
    expect(roomsReturning(first, new Map())).toHaveLength(1);
    const cleared = withNamesCleared(opened.check.checked, [see('public')], [...first.values()]);
    const yes = roomsShown({ opened, edits: cleared }, first);
    expect(asked(opened, cleared, yes)).toEqual([]);
    for (const back of [
      withoutEdits(cleared, new Set(['area_name:room'])),
      withRoomTo(opened, cleared, { name: 'Collection' }),
    ]) {
      expect(asked(opened, back, yes)).toEqual([expect.stringContaining('the room “Collection”')]);
    }
    // A yes to the name goes on, whatever the place is called.
    expect(asked(opened, [see('public'), rename('kiosk', 'Pick up')], first)).toEqual([]);
  });

  it('T24: says that a room which never had a name would be seen', () => {
    const none = yard({ name: null, audience: 'hidden' }, 'hidden');
    expect(asked(none, withRoomTo(none, [], { audience: 'public' }))).toEqual([
      'Visitors would see that a room is there (Ground). It has no name.',
    ]);
  });

  it('T24: leaves a room without its place where that is removed, once chosen again', () => {
    const apart = yard({ name: SECRET, audience: 'hidden' }, 'public');
    const edits = [...withRoomTo(apart, [], { audience: 'public' }), removal('kiosk')];
    const check = checkDraft(apart, edits, NO_USES);
    expect(check.ok ? [] : check.refusals.map(({ code }) => code)).toEqual(['area_disagrees']);
    const again = withRoomAgain(apart.check.checked, edits, 'room');
    expect(asked(apart, again)).toEqual([
      `Visitors would see the room “${SECRET}” (Ground). Its place “Collection” would not be shown.`,
    ]);
    expect(savedRoom(apart, again)).toMatchObject({ name: SECRET, audience: 'public' });
  });

  describe('its outline, and a room that is new', () => {
    /** Beside the room of the kiosk, which is from 23.1 m to 32.7 m east. */
    const plum = drawn([4, 2, 12, 10], 'area-plum');
    const of = (on: OpenedVersion, edits: Draft, to: Partial<RoomValues>, ref = plum.ref) => {
      const { checked } = on.check;
      return withRoomSet(checked, edits, ref, { ...roomValues(checked, edits, ref)!, ...to });
    };
    const area = (on: OpenedVersion, edits: Draft, ref: string) =>
      passed(checkDraft(on, edits, NO_USES)).checked.map.areas.features.find(
        ({ properties }) => properties.ref === ref,
      )!;
    const after = (on: OpenedVersion, edits: Draft) =>
      openVersion(
        wayfindingVersion(1),
        1,
        structuredClone(
          passed(checkDraft(on, pendingEdits(on.check.checked, edits), NO_USES)).checked.map,
        ),
      );
    const wide = outline([20, -5, 36, 2]);
    /** The room beside the kiosk, not round it. */
    const far = yard({ name: 'Store', audience: 'public' }, 'public', ({ areas }) => {
      areas.features[0]!.geometry.coordinates = [outline([31, -5, 36, 2])];
    });
    const resized = withOutline(shop.check.checked, [], 'room', wide);
    const refusals = (on: OpenedVersion, edits: Draft) => {
      const check = checkDraft(on, edits, NO_USES);
      return check.ok ? [] : check.refusals.map(({ code }) => code);
    };

    it('is one line each, and a new room is resized in the edit that adds it', () => {
      const named = of(shop, [plum], { name: 'Plum' });
      expect(lines(shop, named)).toEqual([
        'Shop “Plum”: New room: null > 8.0 m wide, 8.0 m deep',
        'Shop “Plum”: Room name: none > Plum',
      ]);
      const larger = withOutline(shop.check.checked, named, 'AREA-PLUM', outline([4, 2, 14, 10]));
      expect(larger.map(({ edit }) => edit)).toEqual(['area_add', 'area_name']);
      expect(lines(shop, larger)[0]).toContain('10.0 m wide, 8.0 m deep');
      expect(area(shop, larger, plum.ref).properties).toMatchObject({
        name: 'Plum',
        audience: 'hidden',
      });
      expect(lines(shop, resized)).toEqual([
        'Room “Collection”: Outline: 9.6 m wide, 4.1 m deep > 16.0 m wide, 7.0 m deep',
      ]);
      // Back where it was, up to 2 cm, is no change.
      const ring = shop.check.checked.map.areas.features[0]!.geometry.coordinates[0]!;
      const back = ring.map(([lon, lat]): [number, number] => [lon + 1e-7, lat]).toReversed();
      expect(withOutline(shop.check.checked, resized, 'room', back)).toEqual([]);
      expect(withOutline(shop.check.checked, [], 'nowhere', wide)).toEqual([]);
    });

    it('takes what was said of a new room along when adding it is undone', () => {
      const all = of(shop, [plum], { name: 'Plum', audience: 'public' });
      const undone = withoutEdits(all, new Set(['area_add:area-plum']));
      expect(undone).toEqual([]);
      expect(withoutEdits([...resized, ...all], new Set(['area_outline:room']))).toEqual(all);
    });

    it('T24: a new room is hidden, asked about by name when it is shown, and again when redrawn', () => {
      expect(asked(shop, [plum])).toEqual([]);
      expect(effects(shop, [plum])).toEqual([]);
      const shows = of(shop, [plum], { name: 'Plum', audience: 'public' });
      const question = 'Visitors would see the shop “Plum” (Ground).';
      expect(asked(shop, shows)).toEqual([question]);
      const yes = roomsShown({ opened: shop, edits: shows }, new Map());
      expect(asked(shop, shows, yes)).toEqual([]);
      const redrawn = withOutline(shop.check.checked, shows, plum.ref, outline([4, 2, 14, 10]));
      expect(asked(shop, redrawn, yes)).toEqual([question]);
      expect(withoutRooms({ opened: shop, edits: redrawn }, yes).map(({ edit }) => edit)).toEqual([
        'area_add',
        'area_name',
      ]);
      // So is a room that is there and comes back with its place.
      const back = [see('public')];
      const seen = roomsShown({ opened: closed, edits: back }, new Map());
      const other = withOutline(closed.check.checked, back, 'room', wide);
      expect(asked(closed, other, seen)).toHaveLength(1);
      expect(withoutRooms({ opened: closed, edits: other }, seen).map(({ edit }) => edit)).toEqual([
        'area_outline',
      ]);
    });

    it('T24: a place that is shown brings a new room with it only once the room is saved', () => {
      // Round the plant room, a hidden place.
      const round = drawn([50, -5, 62, 3], 'area-plant');
      const map = inventedMap() as unknown as Loose;
      const paths = (map as unknown as { paths: Loose['places'] }).paths.features;
      paths[1]!.properties['audience'] = 'public';
      const yard = openVersion(wayfindingVersion(1), 1, map);
      const show = see('public', 'plant');
      const both = [round, show];
      expect(asked(yard, both)).toEqual([]);
      expect(area(yard, both, round.ref).properties.audience).toBe('hidden');
      const named = of(yard, [round], { name: 'Boiler' }, round.ref);
      const saved = after(yard, named);
      expect(asked(saved, [show])).toEqual([
        'Visitors would also see the room “Boiler” (Ground), which “Plant room” stands in.',
      ]);
    });

    it('tells of another outline of a room visitors see, and shows it in the publish window', () => {
      expect(effects(shop, resized)).toEqual([
        [
          'warning',
          'Visitors will see the room “Collection” (Ground) with another outline once this version is published.',
        ],
      ]);
      expect(asked(shop, resized)).toEqual([]);
      const preview = (on: OpenedVersion) => checkStoredDocument(on.check.checked.map).preview;
      const change = (edits: Draft) => publicChange(preview(after(shop, edits)), preview(shop));
      expect(change(resized)).toMatchObject({ redrawnAreas: [{ label: '“Collection” (Ground)' }] });
      expect(change([plum])).toEqual(change([]));
      const shows = of(shop, [plum], { name: 'Plum', audience: 'public' });
      expect(JSON.stringify(change(shows).areas)).toContain('Plum');
      // One that visitors do not see says nothing of it.
      const hidden = withOutline(closed.check.checked, [], 'room', wide);
      expect(effects(closed, hidden)).toEqual([]);
    });

    it('T24: drawn round a place that goes, it waits, and stays only by a choice made for it', () => {
      const { checked } = far.check;
      const mine = [...withOutline(checked, [], 'room', wide), see('hidden')];
      expect(refusals(far, mine)).toEqual(['area_disagrees']);
      expect(roomWaits(checked, mine, 'room')).toBe(true);
      // Applied from the panel all the same: the choice is under "Before you save".
      expect(checkOutline(checked, mine, 'room').refusals).toEqual([]);
      const said = outlineNotes(far, [see('hidden')], mine, 'room');
      expect(said[0]).toContain('The room stays hidden until you choose');
      expect(said.join(' ')).not.toMatch(/[Oo]nce visitors see|and visitors see the room/);
      const kept = withRoomAgain(checked, mine, 'room');
      expect(area(far, kept, 'room').properties.audience).toBe('public');
      expect(effects(far, kept).map(([, message]) => message)).toContain(
        'Visitors will see the room “Store” (Ground) with another outline once this version is published, without its place “Collection”.',
      );
      // Another outline is another choice. So is one that somebody else changed meanwhile.
      expect(refusals(far, withOutline(checked, kept, 'room', outline([20, -5, 38, 2])))).toEqual([
        'area_disagrees',
      ]);
      const theirs = after(far, withOutline(checked, [], 'room', outline([33, -5, 38, 2])));
      expect(refusals(theirs, kept)).toEqual(['area_changed']);
      expect(refusals(theirs, withRoomAgain(theirs.check.checked, kept, 'room'))).toEqual([
        'area_disagrees',
      ]);
    });

    it('T24: kept without a place that goes, a room that comes back with another says so', () => {
      const on = yard({ name: 'Store', audience: 'hidden' }, 'public', ({ areas, places }) => {
        areas.features[0]!.geometry.coordinates = [outline([8, -5, 16, 2])];
        const till = structuredClone(places.features[0]!);
        Object.assign(till.properties, { ref: 'till', name: 'Till', audience: 'hidden' });
        Object.assign(till, {
          geometry: { type: 'Point', coordinates: [135 + 12 / 96_300, -30.00001] },
        });
        places.features.push(till);
      });
      const { checked } = on.check;
      const drawn = withOutline(checked, [], 'room', outline([20, -5, 36, 2]));
      const draft = [...drawn, see('public', 'till'), see('hidden')];
      expect(refusals(on, draft)).toEqual(['area_disagrees']);
      expect(effects(on, withRoomAgain(checked, draft, 'room')).map(([, said]) => said)).toContain(
        'Visitors will see the room “Store” (Ground) with another outline once this version is published, without its place “Collection”.',
      );
    });

    it('T24: a place that comes back is not said to stand in a room drawn away from it', () => {
      const away = withOutline(closed.check.checked, [], 'room', outline([31, -5, 36, 2]));
      expect(asked(closed, [...away, see('public')])).toEqual([
        `Visitors would also see the room “${SECRET}” (Ground), whose old outline has “Collection” in it.`,
      ]);
      const bare = yard({ name: null, audience: 'hidden' }, 'hidden');
      const drew = withOutline(bare.check.checked, [], 'room', outline([31, -5, 36, 2]));
      expect(asked(bare, [...drew, see('public')])).toEqual([
        'Visitors would also see that a room is there (Ground), whose old outline has “Collection” in it. It has no name.',
      ]);
    });

    it('gives no reason by the outline that a room had', () => {
      const till = (east: number) =>
        yard({ name: 'Store', audience: 'public' }, 'public', ({ places }) => {
          const one = structuredClone(places.features[0]!);
          Object.assign(one.properties, { ref: 'till', name: 'Till' });
          Object.assign(one, {
            geometry: { type: 'Point', coordinates: [135 + east / 96_300, -30.00001] },
          });
          places.features.push(one);
        });
      const said = (on: OpenedVersion, edits: Draft) =>
        effects(on, edits).flatMap(([, message]) => (/The room/.test(message!) ? [message] : []));
      const without = withOutline(till(24).check.checked, [], 'room', outline([28.3, -5, 36, 2]));
      expect(said(till(24), [see('hidden')])).toEqual([
        expect.stringContaining('stays on the visitors’ map: “Till” is in it. '),
      ]);
      expect(said(till(24), [...without, see('hidden')])).toEqual([
        expect.stringContaining('stays on the visitors’ map: “Till” is in its old outline. '),
      ]);
      expect(said(till(28.7), [...without, see('hidden')])).toEqual([
        expect.stringContaining('“Till” is in it. '),
      ]);
    });

    it('T24: a shown place in a room that is not saved yet stays when the room is refused', () => {
      const map = inventedMap() as unknown as Loose;
      (map as unknown as { paths: Loose['places'] }).paths.features[1]!.properties['audience'] =
        'public';
      const on = openVersion(wayfindingVersion(1), 1, map);
      const round = drawn([50, -5, 62, 3], 'area-plant');
      const show = see('public', 'plant');
      const mine = of(on, [round, show], { name: 'Boiler', audience: 'public' }, round.ref);
      expect(withoutRooms({ opened: on, edits: mine }, new Map()).map(({ edit }) => edit)).toEqual([
        'area_add',
        'audience',
        'area_name',
      ]);
    });

    it('says once of a room that is shown and drawn otherwise that visitors will see it', () => {
      const none = yard({ name: 'Store', audience: 'hidden' }, 'public');
      const both = [
        ...withOutline(none.check.checked, [], 'room', wide),
        ...withRoomTo(none, [], { audience: 'public' }),
      ];
      expect(effects(none, both).filter(([, message]) => /Store/.test(message!))).toHaveLength(1);
    });

    it('T24: follows its place as ever while only its outline is drawn', () => {
      const both = [...resized, rename('kiosk', 'Kite')];
      expect(asked(shop, both)).toEqual([]);
      expect(area(shop, both, 'room').properties.name).toBe('Kite');
      expect(effects(shop, both)).toEqual([
        ['warning', 'The room “Collection” (Ground) is renamed “Kite” with its place.'],
        [
          'warning',
          'Visitors will see the room “Kite” (Ground) with another outline once this version is published.',
        ],
      ]);
      // By the outline it had, and hidden with it nothing is said of the new one.
      const away = withOutline(shop.check.checked, [], 'room', outline([31, -5, 36, 2]));
      expect(effects(shop, [...away, see('hidden')])).toEqual([
        [
          'warning',
          'The room “Collection” (Ground) is hidden with its place “Collection”. Showing the place again will not bring this room back.',
        ],
      ]);
      expect(withoutRooms({ opened: closed, edits: [see('public'), ...away] }, new Map())).toEqual(
        away,
      );
    });

    it('waits on a newer version with another outline, until it is chosen again', () => {
      const theirs = after(
        shop,
        withOutline(shop.check.checked, [], 'room', outline([22, -5, 34, 2])),
      );
      expect(refusals(theirs, resized)).toEqual(['area_changed']);
      expect(roomWaits(theirs.check.checked, resized, 'room')).toBe(true);
      const again = withRoomAgain(theirs.check.checked, resized, 'room');
      expect(area(theirs, again, 'room').geometry.coordinates).toEqual([wide]);
      // Where somebody else drew the same, up to 2 cm, there is nothing to do.
      expect(pendingEdits(after(shop, resized).check.checked, resized)).toEqual([]);
    });

    it('T24: a lost save counts for a new room only when nothing of it is left to do', () => {
      const mine = of(shop, [plum], { name: 'Plum', audience: 'public' });
      const saved = after(shop, mine);
      expect(pendingEdits(saved.check.checked, mine)).toEqual([]);
      expect(onFoundSave(saved.check.checked, mine)).toEqual([]);
      // Drawn otherwise by somebody meanwhile.
      const theirs = after(
        saved,
        withOutline(saved.check.checked, [], plum.ref, outline([4, 2, 9, 9])),
      );
      const kept = onFoundSave(theirs.check.checked, mine);
      expect(kept).toEqual(mine);
      expect(refusals(theirs, kept)).toContain('area_exists');
      const again = withRoomAgain(theirs.check.checked, kept, plum.ref);
      expect(pendingEdits(theirs.check.checked, again).map(({ edit }) => edit)).toEqual([
        'area_outline',
      ]);
      expect(area(theirs, again, plum.ref)).toEqual(area(shop, mine, plum.ref));
      // Without mine theirs stays; a hide of it goes only by its own undo.
      const undo = new Set(['area_add:area-plum']);
      expect(withoutEdits(kept, undo)).toEqual([]);
      const hid = of(shop, mine, { audience: 'hidden' });
      expect(hid.map(({ edit }) => edit)).toContain('area_audience');
      expect(withoutEdits(hid, undo).map(({ edit }) => edit)).toEqual(['area_audience']);
      // On the version from before all of it is still to do.
      expect(pendingEdits(shop.check.checked, kept)).toEqual(mine);
    });

    it('has one outline, also after a late save, a resize on its version and an older version', () => {
      const mine = of(shop, [plum], { name: 'Plum' });
      // Saved after all, and given another name by somebody: the draft keeps all it says of it.
      const late = after(shop, mine);
      const theirs = after(late, of(late, [], { name: 'Pear' }, plum.ref));
      const kept = onVersion(theirs.check.checked, onFoundSave(theirs.check.checked, mine));
      expect(kept).toEqual(mine);
      const larger = outline([4, 2, 14, 10]);
      const both = withOutline(theirs.check.checked, kept, plum.ref, larger);
      expect(both.map(({ edit }) => edit)).toEqual(['area_add', 'area_name', 'area_outline']);
      const older = onVersion(shop.check.checked, both);
      expect(older.map(({ edit }) => edit)).toEqual(['area_add', 'area_name']);
      expect(refusals(shop, older)).toEqual([]);
      expect(area(shop, older, plum.ref)).toMatchObject({
        geometry: { coordinates: [larger] },
        properties: { name: 'Plum', audience: 'hidden' },
      });
      // Nothing else of a draft is touched.
      const other = [...resized, see('hidden')];
      expect(onVersion(shop.check.checked, other)).toBe(other);
    });

    it('has one outline whatever the order of saves, versions, resizes and undos', () => {
      const sides = [9, 10, 12, 14];
      const step = fc.oneof(
        fc.record({ does: fc.constant('resize' as const), to: fc.constantFrom(...sides) }),
        fc.record({ does: fc.constant('open' as const), to: fc.nat(9) }),
        fc.record({ does: fc.constant('save' as const), to: fc.boolean() }),
        fc.record({ does: fc.constant('again' as const), to: fc.constant(0) }),
        fc.record({ does: fc.constant('name' as const), to: fc.constantFrom('Plum', 'Pear') }),
        fc.record({ does: fc.constant('undo' as const), to: fc.nat(3) }),
      );
      let twice = 0;
      fc.assert(
        fc.property(fc.boolean(), fc.array(step, { maxLength: 12 }), (late, its) => {
          // Half of them begin with a save whose answer was lost and a resize on its version.
          const steps = [
            ...(late
              ? ([
                  { does: 'save', to: false },
                  { does: 'open', to: 1 },
                  { does: 'resize', to: 9 },
                ] as const)
              : []),
            ...its,
          ];
          const versions = [shop];
          let on = shop;
          let edits: Draft = [plum];
          for (const { does, to } of steps) {
            const { checked } = on.check;
            if (does === 'resize') {
              edits = withOutline(checked, edits, plum.ref, outline([4, 2, Number(to), 10]));
            }
            if (does === 'name') {
              if (roomValues(checked, edits, plum.ref) !== null) {
                edits = of(on, edits, { name: String(to) });
              }
            }
            if (does === 'again') edits = withRoomAgain(checked, edits, plum.ref);
            if (does === 'undo') {
              const line = lines(on, edits).length === 0 ? undefined : edits[Number(to)];
              if (line !== undefined) edits = withoutEdits(edits, new Set([editKey(line)]));
            }
            if (does === 'save' && checkDraft(on, edits, NO_USES).ok) {
              // The answer is lost: the draft stays, and the version is there.
              versions.push(after(on, edits));
              if (to === true) {
                on = versions.at(-1)!;
                edits = onVersion(on.check.checked, onFoundSave(on.check.checked, edits));
              }
            }
            if (does === 'open') {
              on = versions[Number(to) % versions.length]!;
              const given = edits;
              edits = onVersion(on.check.checked, edits);
              twice += Number(given !== edits);
            }
            expect(refusals(on, edits)).not.toContain('edited_twice');
            const drawn = draftAreas(on.check.checked.map.areas, edits).features.filter(
              ({ properties }) => properties.ref === plum.ref,
            );
            expect(drawn.length).toBeLessThanOrEqual(1);
          }
        }),
        { numRuns: 150 },
      );
      expect(twice).toBeGreaterThan(5);
    }, 30_000);

    it('is drawn as the draft has it, and says at once what is wrong with it', () => {
      const { checked } = shop.check;
      const { areas } = checked.map;
      expect(draftAreas(areas, [])).toBe(areas);
      expect(
        draftAreas(areas, [...resized, plum]).features.map(({ geometry }) => geometry.coordinates),
      ).toEqual([[wide], [expect.any(Array)]]);
      const fine = checkOutline(checked, [plum], plum.ref);
      expect([fine.refusals, fine.left.features]).toEqual([[], 19_992]);
      const kite = drawn([8, 4, 20, 8], 'area-kite');
      for (const ref of [plum.ref, kite.ref]) {
        for (const draft of [
          [plum, kite],
          [kite, plum],
        ]) {
          expect(checkOutline(checked, draft, ref).refusals).toEqual([
            expect.stringMatching(/cut across each other on Ground/),
          ]);
        }
      }
      expect(checkOutline(checked, [plum, kite, ...resized], 'room').refusals).toEqual([]);
      const out = drawn([-60, 2, 4, 10], 'area-out');
      expect(checkOutline(checked, [out], out.ref).refusals).toEqual([
        'A new shop would leave Ground: its north, south and west walls do. Keep all of it inside.',
      ]);
    });

    it('says that a room moved only of a rectangle of the same size, and else that it is drawn otherwise', () => {
      const said = (on: OpenedVersion, ring: ReturnType<typeof outline>) => {
        const { checked } = on.check;
        const edits = withOutline(checked, [], 'room', ring);
        return changeLines(checked.map, placeRows(checked.map), edits).map(({ to }) => to);
      };
      const box = (on: OpenedVersion, ring: ReturnType<typeof outline>) =>
        after(on, withOutline(on.check.checked, [], 'room', ring));
      const seven = box(shop, outline([20, -5, 30, 2]));
      expect(said(seven, outline([21, -5, 31, 2]))).toEqual([
        '10.0 m wide, 7.0 m deep, in another position',
      ]);
      const corners = [
        [20, -5],
        [30, -5],
        [30, 0],
        [26, 0],
        [26, 2],
        [20, 2],
      ] as const;
      const ell = box(shop, traced(...corners));
      expect(said(ell, traced(corners[0], [31, -5], ...corners.slice(2)))).toEqual([
        '6 corners, drawn otherwise',
      ]);
    });

    it('T24: says what it does to places, taps, names and the next hide', () => {
      const notes = (edits: Draft, next: Draft, ref: string) => {
        const here = outlineNotes(shop, edits, next, ref);
        // The worker says the same.
        const { version, versionsSeen, check } = shop;
        const base = { version, versionsSeen, document: check.checked.map };
        inWorker.onmessage?.({ data: structuredClone({ base, edits, next, ref }) });
        held = null;
        expect(inWorker.said).toEqual(here);
        return here;
      };
      // Round the gate, an entrance for the phone: no shop of its own.
      const round = drawn([-1, -4, 6, 2], 'area-gate');
      expect(notes([], [round], round.ref)).toEqual([
        'Places that would then stand in it: “Front gate”.',
        'Once this is saved and visitors see the room, hiding one of these places would hide the room with it: “Front gate”.',
        'Once visitors see it, a tap in it on a phone opens nothing.',
        'Once visitors see it, directions that start near it, or come to this level near it, may use other words than before.',
      ]);
      const away = withOutline(shop.check.checked, [], 'room', outline([29, -5, 36, 2]));
      expect(notes([], away, 'room')).toEqual([
        'Places that would no longer stand in it: “Collection”. They stay where they are.',
        // It is at its door still, and a symbol of its own on the phone.
        'A tap in it on a phone opens nothing.',
        'Directions that start near it, or come to this level near it, may use other words than before.',
      ]);
      // The rest of the draft is no change of this outline: the room beside it has another name.
      const beside = of(shop, [], { name: 'Kite' }, 'room');
      expect(notes(beside, [...beside, plum], plum.ref)).toEqual([
        'Once visitors see it, a tap in it on a phone opens nothing: no place that visitors see is in it or at its door.',
      ]);
      expect(notes([], [plum], 'nowhere')).toEqual([]);
      // A store round a cafe: what changes in the cafe, and its name, are of the store's outline as well.
      const cafe = yard({ name: 'Cafe', audience: 'public' }, 'public', ({ places }) => {
        for (const one of places.features) one.properties['kind'] = 'shop';
        const till = structuredClone(places.features[0]!);
        Object.assign(till.properties, { ref: 'till', name: 'Till' });
        Object.assign(till, {
          geometry: { type: 'Point', coordinates: [135 + 21 / 96_300, -30.00001] },
        });
        places.features.push(till);
      });
      const store = drawn([20, -5, 36, 2], 'area-store');
      const hidden = outlineNotes(cafe, [], [store], store.ref);
      expect(hidden).toContain('Once visitors see it, a tap in it on a phone opens “Till”.');
      expect(hidden).toContain(
        'Once visitors see it, a tap in the room “Cafe” still opens “Collection”.',
      );
      expect(hidden).toContain('Once visitors see it, the name “Till” stands in the middle of it.');
      expect(hidden).toContain(
        'Once visitors see it, the name “Collection” stands in it as well: that is the middle of the room “Cafe”.',
      );
      // Of one that they see already it is so with the next publish.
      const seen = after(cafe, of(cafe, [store], { audience: 'public' }, store.ref));
      const wider = withOutline(seen.check.checked, [], store.ref, outline([19, -5, 36, 2]));
      expect(outlineNotes(seen, [], wider, store.ref)).toEqual([
        'It goes all round the room “Cafe”.',
        'A tap in it on a phone opens “Till”.',
        'A tap in the room “Cafe” still opens “Collection”.',
        'The name “Till” stands in the middle of it.',
        'The name “Collection” stands in it as well: that is the middle of the room “Cafe”.',
        'Directions that start near it, or come to this level near it, may use other words than before.',
      ]);
      // An L round the cafe: its name stands in the corner it leaves open, in the cafe.
      const ell = traced([19, -12], [37, -12], [37, -9], [20, -9], [20, 6], [19, 6]);
      expect(
        outlineNotes(seen, [], withOutline(seen.check.checked, [], store.ref, ell), store.ref),
      ).toContainEqual(
        expect.stringMatching(
          /^The name “Till” stands outside it, in the room “Cafe”, halfway between its furthest walls\.$/,
        ),
      );
      // Two places of one name: told apart where the map does, and never "this, not this".
      const twins = (codes: readonly [string, string] | null) =>
        yard({ name: 'Cafe', audience: 'public' }, 'public', ({ places }) => {
          const one = places.features[1]!;
          one.properties['kind'] = 'shop';
          const other = structuredClone(one);
          other.properties['ref'] = 'twin';
          if (codes !== null) [one.properties['code'], other.properties['code']] = codes;
          Object.assign(other, {
            geometry: { type: 'Point', coordinates: [135 + 25 / 96_300, -30.00001] },
          });
          places.features.push(other);
        });
      const corner = drawn([27, -4, 31, 0.5], 'area-two');
      expect(outlineNotes(twins(null), [], [corner], corner.ref)).toContain(
        'Once visitors see it, a tap in the room “Cafe” opens “Collection”, another one than before this change.',
      );
      expect(outlineNotes(twins(['A1', 'B2']), [], [corner], corner.ref)).toContain(
        'Once visitors see it, a tap in the room “Cafe” opens “Collection B2”, not “Collection A1”.',
      );
      const all = withOutline(twins(null).check.checked, [], 'room', outline([20, -5, 36, 2]));
      expect(outlineNotes(twins(null), [], all, 'room')).toContain(
        'The names “Collection”, “Collection” stand in the middle of it.',
      );
      // A place comes to the door of the shop beside it, which opens nothing before.
      const shops = yard({ name: 'Cafe', audience: 'public' }, 'public', ({ places, areas }) => {
        const one = places.features[1]!;
        one.properties['kind'] = 'shop';
        Object.assign(one, {
          geometry: { type: 'Point', coordinates: [135 + 24 / 96_300, -30.00001] },
        });
        const next = structuredClone(areas.features[0]!);
        Object.assign(next.properties, { ref: 'next', name: 'Next' });
        next.geometry.coordinates = [outline([18, -5, 23, 1])];
        areas.features.push(next);
      });
      const less = withOutline(shops.check.checked, [], 'room', outline([26, -5, 33, 1]));
      expect(outlineNotes(shops, [], less, 'room')).toContain(
        'A tap in the room “Next” opens “Collection”. Before this change it opens nothing.',
      );
      // A kiosk is where a visitor starts, never where one goes to.
      const start = yard({ name: 'Store', audience: 'public' }, 'public', ({ places }) => {
        places.features[1]!.properties['kind'] = 'kiosk';
      });
      expect(outlineNotes(start, [], resized, 'room')).toContain(
        'A tap in it on a phone chooses “Collection” only as the start of a way.',
      );
      // At the door of the store it is the store's for a phone, and no room's for a screen.
      const door = withOutline(start.check.checked, [], 'room', outline([29, -5, 38, 2]));
      expect(outlineNotes(start, [], door, 'room')).toContain(
        'A screen in the building takes “Collection” for no room, and a phone for the room “Store”.',
      );
      // Nothing of a place that is neither its own before nor after: another room beside it is drawn.
      const other = of(
        start,
        withOutline(start.check.checked, [], 'room', outline([29, -5, 38, 2])),
        { audience: 'public' },
        'room',
      );
      const near = drawn([18, 3, 27, 8], 'area-near');
      expect(outlineNotes(start, other, [...other, near], near.ref).join(' ')).not.toMatch(
        /A screen in the building/i,
      );
      // No visitor taps on a level that none sees.
      const map = structuredClone(shop.check.checked.map) as unknown as Loose;
      const { features } = (map as unknown as { levels: Loose['places'] }).levels;
      const plant = { ref: 'plant-floor', ordinal: 1, name: 'Plant floor', short_name: 'P' };
      features.push({
        ...features[0]!,
        properties: { ...features[0]!.properties, ...plant, audience: 'hidden' },
      });
      const deep = { ...round, to: { ...round.to, level: 'plant-floor' } };
      const unseen = openVersion(wayfindingVersion(1), 1, map);
      expect(outlineNotes(unseen, [], [deep], deep.ref)).toEqual([]);
    });
  });
});
