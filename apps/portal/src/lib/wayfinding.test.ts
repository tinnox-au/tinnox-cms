import { WAYFINDING_V2_LIMITS } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import {
  inventedFormat1,
  inventedMap,
  withRoom,
} from '../features/wayfinding/wayfinding.test-support.ts';
import {
  checkPickedFiles,
  checkStoredDocument,
  filesTooLarge,
  findingsFromApi,
  hiddenLines,
  IMDF_NOT_YET,
  linkLabelError,
  mapErrorsFromApi,
  mapFieldErrors,
  newlyPublic,
  newlyPublicRest,
  placesByLevel,
  previewLine,
  reachLine,
  relabelled,
  shortHost,
  type MapFileCheck,
  type PublicPlace,
} from './wayfinding.ts';

const file = (name: string, value: unknown) => ({ name, text: JSON.stringify(value) });

function passed(check: MapFileCheck): Extract<MapFileCheck, { ok: true }> {
  if (!check.ok) throw new Error(`refused: ${JSON.stringify(check.faults)}`);
  return check;
}

describe('the import check in the browser (plan 6.2)', () => {
  it('passes a format 2 map and previews its public part, with what is left out', () => {
    const check = passed(checkPickedFiles([file('yard.json', inventedMap())]));
    expect(check.format).toBe(2);
    expect(check.preview.shown).toMatchObject({ levels: 1, places: 2, paths: 1 });
    expect(check.preview.hidden).toMatchObject({ levels: 0, places: 1, paths: 1 });
    expect(previewLine(check.preview)).toBe('2 places on 1 level, 1 path');
    expect(hiddenLines(check.preview)).toEqual(['Places: 1 hidden', 'Paths: 1 hidden']);
    // The places a link may start at: only the public ones, by level and name.
    expect(check.preview.places.map((place) => place.ref)).toEqual(['front-gate', 'kiosk']);
    expect(check.preview.places[1]).toEqual({
      ref: 'kiosk',
      name: 'Visitor kiosk',
      level: 'Ground',
      levelRef: 'ground',
      code: null,
    });
    // The reachability of the public part, one line per profile that serves a place.
    expect(check.preview.reach.map(reachLine)).toContain('On foot: all 2 places reach each other');
  });

  it('converts a format 1 map of three files, told apart by their names, and checks it as format 2', () => {
    const { roads, places, areas } = inventedFormat1();
    const check = passed(
      checkPickedFiles([
        file('Yard places.geojson', places),
        file('Yard roads.geojson', roads),
        file('Yard areas.geojson', areas),
      ]),
    );
    expect(check.format).toBe(1);
    expect(check.preview.shown.places).toBe(2);
    expect(check.preview.hidden.places).toBe(0);
    // Without an areas file: a format 1 map may have none.
    expect(
      checkPickedFiles([file('roads.geojson', roads), file('places.geojson', places)]).ok,
    ).toBe(true);
  });

  it('lists a fault with its layer, its feature, its reference and what to do', () => {
    const map = inventedMap();
    // A place far from every path: the checker refuses it (place_far_from_path).
    (
      map['places'] as { features: { geometry: { coordinates: number[] } }[] }
    ).features[1]!.geometry.coordinates = [135.0009, -29.9996];
    const check = checkPickedFiles([file('yard.json', map)]);
    expect(check.ok).toBe(false);
    if (check.ok) return;
    const fault = check.faults.find((item) => item.code === 'place_far_from_path');
    expect(fault).toMatchObject({ where: 'Places, feature 2', feature: 'kiosk' });
    expect(fault?.message.length).toBeGreaterThan(20);
  });

  it('refuses a downloaded map with a feature that names no layer of it, and judges the rest', () => {
    const gate = { type: 'Feature', geometry: null, properties: { layer: 'places' } };
    const read = (features: unknown, format: unknown = 2) => {
      const map = { type: 'FeatureCollection', format, features };
      const check = checkPickedFiles([file('map.geojson', map)]);
      return check.ok ? [] : check.faults;
    };
    for (const properties of [{ layer: 'rooms' }, { layer: '__proto__' }, {}, null]) {
      const [fault] = read([gate, { ...gate, properties }]);
      expect(fault?.message).toMatch(/^Feature 2 of this file does not say which layer/);
      expect(fault?.where).toBe('map.geojson');
    }
    expect(read([null])[0]?.message).toMatch(/^Feature 1 of this file/);
    // What the layers hold is the checker's to judge, as for a document.
    expect(read([gate])[0]?.message).not.toMatch(/of this file/);
    expect(read([], 3)[0]?.where).toBe('The whole map');
  });

  it('says what to do with what it cannot read', () => {
    const one = (name: string, text: string) => checkPickedFiles([{ name, text }]);
    const faultOf = (check: MapFileCheck) => (check.ok ? null : check.faults[0]);
    expect(faultOf(one('yard.json', '{ not json'))?.message).toMatch(/^This file is not JSON/);
    expect(faultOf(one('yard.json', '{}'))?.where).toBe('The whole map');
    // One layer of a format 1 map alone.
    expect(faultOf(one('roads.geojson', JSON.stringify(inventedFormat1().roads)))?.message).toMatch(
      /three files/,
    );
    expect(faultOf(checkPickedFiles([]))?.message).toBe('Choose the map file to import.');
    // An IMDF archive, not read in this step.
    expect(faultOf(one('venue.zip', 'PK'))?.message).toBe(IMDF_NOT_YET);
    // Format 1 files that are not named after their layer, or a missing roads file.
    const { places } = inventedFormat1();
    const unnamed = checkPickedFiles([file('a.geojson', places), file('b.geojson', places)]);
    expect(unnamed.ok ? [] : unnamed.faults.map((f) => f.where)).toEqual([
      'a.geojson',
      'b.geojson',
    ]);
    const missing = checkPickedFiles([file('places.geojson', places), file('areas.json', places)]);
    expect(missing.ok ? [] : missing.faults.map((f) => f.message)).toEqual([
      'The roads file is missing. Choose it together with the others.',
    ]);
  });

  it('refuses files larger than any map before reading them', () => {
    // The largest document, downloaded as GeoJSON: 21 bytes more for each of 20,000 features.
    const largest = WAYFINDING_V2_LIMITS.maxDocumentBytes + 420_000;
    expect(filesTooLarge([largest])).toBe(false);
    expect(filesTooLarge([largest, 1])).toBe(true);
  });
});

describe('the server refusal, listed the same way', () => {
  it('reads the layer, the feature and the code from each detail', () => {
    expect(
      findingsFromApi([
        {
          path: 'paths.features.3',
          message: 'Two paths cross without a junction. Split them. (paths_cross)',
        },
        { path: 'map', message: 'Nothing is public. (nothing_public)' },
        { path: 'document', message: 'The file is not JSON.' },
      ]),
    ).toEqual([
      {
        key: '0:paths.features.3',
        where: 'Paths, feature 4',
        feature: null,
        message: 'Two paths cross without a junction. Split them.',
        code: 'paths_cross',
      },
      {
        key: '1:map',
        where: 'The whole map',
        feature: null,
        message: 'Nothing is public.',
        code: 'nothing_public',
      },
      {
        key: '2:document',
        where: 'The whole map',
        feature: null,
        message: 'The file is not JSON.',
        code: null,
      },
    ]);
  });
});

describe('the forms', () => {
  it('judges a map name and public title as the API does', () => {
    expect(mapFieldErrors({ name: 'Campus', publicTitle: 'Campus map', siteId: '' })).toEqual({});
    expect(mapFieldErrors({ name: '  ', publicTitle: '', siteId: '' })).toEqual({
      name: 'Enter a name.',
      publicTitle: 'Enter the title visitors see.',
    });
    expect(mapFieldErrors({ name: 'a', publicTitle: 'x'.repeat(81), siteId: '' })).toEqual({
      publicTitle: 'The public title can be at most 80 characters.',
    });
    expect(mapFieldErrors({ name: 'a\u0007b', publicTitle: 'ok', siteId: '' })).toEqual({
      name: 'The name must be one line of plain text.',
    });
    expect(linkLabelError('')).toBe('Enter where the code will be shown.');
    expect(linkLabelError('Gate 3 screen')).toBeUndefined();
  });

  it('puts the server field details on their fields', () => {
    expect(
      mapErrorsFromApi([
        { path: 'siteId', message: 'The site was not found.' },
        { path: 'other', message: 'ignored' },
      ]),
    ).toEqual({ siteId: 'The site was not found.' });
  });

  it('writes the host of an address under its code (threat T27)', () => {
    expect(shortHost('https://map.tinnox-one.com.au/#t=abc')).toBe('map.tinnox-one.com.au');
    expect(shortHost('http://localhost:5175/#t=abc')).toBe('localhost:5175');
    expect(shortHost('not an address')).toBeNull();
  });
});

describe('what a publish changes of the places visitors see now (T24)', () => {
  const place = (ref: string, name: string, more: Partial<PublicPlace> = {}): PublicPlace => ({
    ref,
    name,
    level: 'Ground',
    levelRef: 'g',
    code: null,
    ...more,
  });

  it('lists a place with another name, code or level, and leaves out the same and the new', () => {
    const now = [place('A', 'Store'), place('b', 'Desk'), place('c', 'Lab'), place('d', 'Gate')];
    const next = [
      place('a', 'Cash office'),
      place('b', 'Desk', { code: 'G.1' }),
      place('c', 'Lab', { level: 'First', levelRef: 'l1' }),
      place('d', 'Gate'),
      place('e', 'New'),
    ];
    expect(relabelled(next, now)).toEqual([
      { ref: 'a', from: 'Store (Ground)', to: 'Cash office (Ground)' },
      { ref: 'b', from: 'Desk (Ground)', to: 'Desk G.1 (Ground)' },
      { ref: 'c', from: 'Lab (Ground)', to: 'Lab (First)' },
    ]);
    expect(newlyPublic(next, now).map(({ ref }) => ref)).toEqual(['e']);
  });
});

describe('what a publish shows of rooms and paths that visitors do not see now (T24)', () => {
  /** The yard with a room named Store, and its second path, each hidden or public. */
  const yard = (room: 'public' | 'hidden', path: 'public' | 'hidden') => {
    const map = withRoom(inventedMap(), 'Store') as unknown as Record<
      'areas' | 'paths',
      { features: { properties: Record<string, unknown> }[] }
    >;
    Object.assign(map.areas.features[0]?.properties ?? {}, { audience: room });
    Object.assign(map.paths.features[1]?.properties ?? {}, { audience: path });
    return checkStoredDocument(map).preview.map;
  };

  it('names a room that was hidden, counts a path that was, and says nothing of what was public', () => {
    expect(newlyPublicRest(yard('public', 'public'), yard('hidden', 'hidden'))).toEqual({
      areas: [{ ref: 'room', label: '“Store” (Ground)' }],
      paths: 1,
      connectors: 0,
    });
    const same = { areas: [], paths: 0, connectors: 0 };
    expect(newlyPublicRest(yard('public', 'public'), yard('public', 'public'))).toEqual(same);
    // What a version hides is said elsewhere, as what it takes away.
    expect(newlyPublicRest(yard('hidden', 'hidden'), yard('public', 'public'))).toEqual(same);
  });

  it('names a room with no name by what it is', () => {
    const next = yard('public', 'hidden');
    const [room] = next.areas.features;
    const unnamed = {
      ...next,
      areas: {
        ...next.areas,
        features:
          room === undefined ? [] : [{ ...room, properties: { ...room.properties, name: null } }],
      },
    };
    expect(newlyPublicRest(unnamed, yard('hidden', 'hidden')).areas).toEqual([
      { ref: 'room', label: 'A room with no name (Ground)' },
    ]);
  });
});

describe('the public places under their levels (the publish preview)', () => {
  const place = (ref: string, name: string, levelRef: string, level: string) => ({
    ref,
    name,
    level,
    levelRef,
    code: null,
  });

  it('keeps two levels of one name apart, each with its own places in the order they came', () => {
    const atrium = place('atrium', 'Atrium', 'east-ground', 'Ground');
    const cafe = place('cafe', 'Café', 'west-ground', 'Ground');
    const desk = place('desk', 'Desk', 'east-ground', 'Ground');
    const lab = place('lab', 'Lab', 'east-1', 'Level 1');
    expect(placesByLevel([atrium, cafe, desk, lab])).toEqual([
      { ref: 'east-ground', name: 'Ground', places: [atrium, desk] },
      { ref: 'west-ground', name: 'Ground', places: [cafe] },
      { ref: 'east-1', name: 'Level 1', places: [lab] },
    ]);
  });

  it('gives each place of the invented yard the reference of its level', () => {
    const { preview } = passed(checkPickedFiles([file('yard.json', inventedMap())]));
    expect(placesByLevel(preview.places)).toEqual([
      {
        ref: 'ground',
        name: 'Ground',
        places: [
          {
            ref: 'front-gate',
            name: 'Front gate',
            level: 'Ground',
            levelRef: 'ground',
            code: null,
          },
          { ref: 'kiosk', name: 'Visitor kiosk', level: 'Ground', levelRef: 'ground', code: null },
        ],
      },
    ]);
  });
});
