import type { WayfindingPlaceAdd, WayfindingPlaceEdit } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import {
  inventedMap,
  withRoom,
  wayfindingLink,
  wayfindingVersion,
  WID,
} from '../features/wayfinding/wayfinding.test-support.ts';
import { wayfindingApp } from './mediaLibrary.test-support.ts';
import { checkStoredDocument, publicChange } from './wayfinding.ts';
import {
  changeLines,
  checkDraft,
  editedRows,
  findPlaces,
  newPlaceEdit,
  openVersion,
  pendingEdits,
  pathStart,
  placeRows,
  positionRefusal,
  replacedElsewhere,
  startingVersions,
  versionLabel,
  withEdit,
  type DraftCheck,
} from './wayfindingPlaces.ts';

// The seam is this module: a stored document and edits in, what the editor shows out. The yard is
// the invented one: a public gate and kiosk on a public path, a hidden plant room at the end of a
// hidden one.

const opened = openVersion(wayfindingVersion(1), 3, inventedMap());
const { map } = opened.check.checked;
const rows = placeRows(map);
const names = (list: readonly { readonly name: string }[]) => list.map(({ name }) => name);
const rename = (ref: string, to: string): WayfindingPlaceEdit => ({ edit: 'name', ref, to });
const NO_USES = { apps: [], links: [] };
function passed(check: DraftCheck) {
  if (!check.ok) throw new Error(JSON.stringify(check.refusals));
  return check;
}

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
    expect(pendingEdits(rows, typed)).toEqual([]);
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
      expect(said([{ edit: 'kind', ref: 'kiosk', to }])).toEqual([]);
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
        'The room “Visitor kiosk” stays on the visitors’ map (Ground), although its place “Visitor kiosk” is hidden: visitors still see it and its name. The place was hidden before, so its room is not changed now. To change the room, change it in the map file, then import the map again.',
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
    expect(pendingEdits(rows, [add])).toEqual([add]);
    expect(pendingEdits(placeRows(saved), [add])).toEqual([]);
    // Saved, the answer lost, and then changed here: said, and not dropped without a word.
    const since = withEdit(placeRows(saved), [add], { edit: 'name', ref: add.ref, to: 'Koto' });
    expect(pendingEdits(placeRows(saved), since)).toEqual(since);
    const again = checkDraft(openVersion(wayfindingVersion(2), 2, saved), since, NO_USES);
    expect(again).toMatchObject({ ok: false, refusals: [{ index: 0, code: 'place_exists' }] });
    // It replaces nothing of somebody else's.
    expect(replacedElsewhere(rows, placeRows(saved), since)).toEqual(new Set());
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

  it('can start on a path of its level: a public one first, and none where the level has none', () => {
    expect(pathStart(map, 'ground')).toEqual([135, -30]);
    expect(pathStart(map, 'roof')).toBeNull();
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
      'The room “Archive” (Ground) stays hidden: adding “Koto Sushi” does not show the room it stands in. To change the room, change it in the map file, then import the map again.',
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
