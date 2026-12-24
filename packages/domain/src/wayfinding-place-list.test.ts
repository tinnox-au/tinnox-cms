import { describe, expect, it } from 'vitest';
import { WAYFINDING_V2_PLACE_KINDS } from '@tinnox/contracts';
import {
  matchWayfindingPlaceList,
  readWayfindingPlaceList,
  WAYFINDING_PLACE_LIST_LIMITS,
  writeWayfindingPlaceList,
} from './wayfinding-place-list.ts';
import { levelV2, box, placeV2, wayfindingV2Fixture } from './wayfinding-v2.test-support.ts';

/** The rows of a list that reads, as [row number, cells that say something]. */
function read(text: string) {
  const list = readWayfindingPlaceList(text);
  if (!list.ok) throw new Error(`refused: ${list.message}`);
  return list.rows.map(({ row, cells }) => [
    row,
    Object.fromEntries(Object.entries(cells).filter(([, cell]) => cell !== '')),
  ]);
}

/** What a list does to the fixture map, or to `map`. */
function match(text: string, map = wayfindingV2Fixture()) {
  const list = readWayfindingPlaceList(text);
  if (!list.ok) throw new Error(`refused: ${list.message}`);
  return matchWayfindingPlaceList(map, list.rows);
}

describe('reading a place list', () => {
  it.each([
    ['commas', 'Room code,Name\r\n1.01,Tutorial Room\r\n'],
    ['semicolons, as Excel saves in some regions', 'Room code;Name\n1.01;Tutorial Room'],
    ['tabs', 'Room code\tName\n1.01\tTutorial Room\n'],
    ['a byte order mark', '\uFEFFRoom code,Name\r1.01,Tutorial Room'],
    ['quotes', '"Room code","Name"\n"1.01","Tutorial Room"'],
  ])('reads %s', (_, text) => {
    expect(read(text)).toEqual([[2, { code: '1.01', name: 'Tutorial Room' }]]);
  });

  it('finds the columns in any order, by their common words, and says which it does not read', () => {
    const list = readWayfindingPlaceList(
      'Phone,TYPE,Room_Number,Floor,Block,Place name:,Ref\n0000,cafe,1.01,L1,Main,Cafe One,r1\n',
    );
    expect(list).toEqual({
      ok: true,
      unread: ['Phone'],
      rows: [
        {
          row: 2,
          refusal: null,
          cells: {
            reference: 'r1',
            building: 'Main',
            level: 'L1',
            code: '1.01',
            name: 'Cafe One',
            use: 'cafe',
          },
        },
      ],
    });
  });

  it('keeps commas, quotes and line breaks of a quoted cell, and the spreadsheet’s row numbers', () => {
    expect(read('\nCode,Name\n1,"Smith, ""Jones""\nand Co"\n,\n\n2,Beta\n')).toEqual([
      [3, { code: '1', name: 'Smith, "Jones" and Co' }],
      [6, { code: '2', name: 'Beta' }],
    ]);
  });

  it('keeps quotes that hold a part of a cell on one line', () => {
    expect(read('Code,Name\n1,"A" Block\n2,"A, B" Block\n3,The "Pit"\n')).toEqual([
      [2, { code: '1', name: '"A" Block' }],
      [3, { code: '2', name: '"A, B" Block' }],
      [4, { code: '3', name: 'The "Pit"' }],
    ]);
  });

  it('takes a formula as text', () => {
    expect(read('Code,Name\n1,"=HYPERLINK(""http://x.test"")"\n2,@SUM(A1)\n')).toEqual([
      [2, { code: '1', name: '=HYPERLINK("http://x.test")' }],
      [3, { code: '2', name: '@SUM(A1)' }],
    ]);
  });

  it.each([
    ['an empty file', '', null, /empty/],
    ['a file with no header row', '1.01,Tutorial Room\n', 1, /must name the columns/],
    ['a list with nothing to find a place by', 'Name,Use\nHall,room\n', 1, /must name the columns/],
    ['a list with nothing to change', 'Code,Level\n1,L1\n', 1, /must name the columns/],
    ['a header row alone', 'Code,Name\n\n', null, /no rows/],
    ['two columns of one meaning', 'Room,Code,Name\n1,2,x\n', 1, /“Room” and “Code”/],
    ['a quote that is never closed', 'Code,Name\n1,Hall\n2,"Lab\n3,Cafe\n', 3, /not closed/],
    [
      'a stray quote that a quote of a later row closes',
      'Reference,Name,Use\nfront-gate,"The Gate,gate\nkiosk,Desk,room\nplant,The "Pit",office\n',
      2,
      /quotation mark that is not closed in the same cell/,
    ],
    [
      'too many columns',
      `Code,Name${','.repeat(WAYFINDING_PLACE_LIST_LIMITS.maxColumns)}\n1,x\n`,
      1,
      /102 columns/,
    ],
    [
      'too many rows',
      `Code,Name\n${'1,x\n'.repeat(WAYFINDING_PLACE_LIST_LIMITS.maxRows + 1)}`,
      null,
      /more than 5000 rows/,
    ],
  ])('refuses %s', (_, text, row, message) => {
    const list = readWayfindingPlaceList(text);
    expect(list).toMatchObject({ ok: false, row });
    expect(list.ok ? '' : list.message).toMatch(message);
  });

  it('takes as many rows as the limit says', () => {
    const text = `Code,Name\n${'1,x\n'.repeat(WAYFINDING_PLACE_LIST_LIMITS.maxRows)}`;
    expect(read(text)).toHaveLength(WAYFINDING_PLACE_LIST_LIMITS.maxRows);
  });

  it('refuses one row that runs past the header or is too long, and reads the others', () => {
    const long = 'x'.repeat(WAYFINDING_PLACE_LIST_LIMITS.maxCellLength + 1);
    const list = readWayfindingPlaceList(`Code,Name\n1,Smith, Jones\n2,${long}\n3,Hall,,\n`);
    expect(list.ok && list.rows.map(({ row, refusal }) => [row, refusal])).toEqual([
      [2, expect.stringMatching(/more cells than the header/)],
      [3, 'Its Name is over 500 characters long.'],
      [4, null],
    ]);
  });
});

describe('matching a row to a place', () => {
  it('finds a place by its reference, whatever its capitals, and says what changes', () => {
    expect(match('Reference,Name,Use\nRECEPTION,Front Desk,office\n')).toEqual([
      {
        outcome: 'change',
        row: 2,
        place: {
          ref: 'reception',
          name: 'Reception',
          kind: 'information',
          code: null,
          level: 'Ground Floor',
        },
        change: { name: 'Front Desk', kind: 'office' },
        notes: [],
      },
    ]);
  });

  it.each([
    ['its level’s name', 'Level,Code,Name\nlevel  1,1.01,Lab\n'],
    ['its level’s short name', 'Level,Code,Name\nL1,1.01,Lab\n'],
    ['its building and level', 'Building,Level,Code,Name\nMain Building,Level 1,1.01,Lab\n'],
    ['the references of both', 'Building,Level,Code,Name\nmain,l1,1.01,Lab\n'],
  ])('finds a place by its code within %s', (_, text) => {
    expect(match(text)).toMatchObject([
      { outcome: 'change', place: { ref: '1.01' }, change: { name: 'Lab' } },
    ]);
  });

  it.each([
    [
      'a reference the map does not have',
      'Reference,Code,Level,Name\nnope,1.01,L1,Lab\n',
      /“nope”/,
    ],
    [
      'a code that is on another level',
      'Code,Level,Name\n1.01,GF,Lab\n',
      /No place on Ground Floor/,
    ],
    ['a level the map does not have', 'Code,Level,Name\n1.01,L9,Lab\n', /no level “L9”/],
    [
      'a building the map does not have',
      'Code,Building,Name\n1.01,West,Lab\n',
      /no building “West”/,
    ],
    [
      'a level in the wrong building',
      'Code,Building,Level,Name\n1.01,West,L1,Lab\n',
      /no level “L1” in a building “West”/,
    ],
    ['no level at all', 'Code,Level,Name\n1.01,,Lab\n', /does not say which level/],
    ['a name alone', 'Code,Name\n,Reception\n', /never found by its name alone/],
  ])('does not match %s', (_, text, message) => {
    const [row] = match(text);
    expect(row).toMatchObject({ outcome: 'unmatched', row: 2 });
    expect(row?.outcome === 'unmatched' ? row.message : '').toMatch(message);
  });

  it('does not choose between two levels of one name, or two places of one code', () => {
    const map = wayfindingV2Fixture();
    map.levels.features.push(levelV2('w1', 1, box(100, 0, 120, 20), { short_name: 'L1' }));
    map.places.features.push(
      placeV2('lab-a', 'g', 'room', 'Lab A', [10, 3], { code: '7a' }),
      placeV2('lab-b', 'g', 'room', 'Lab B', [12, 3], { code: '7A' }),
    );
    expect(match('Level,Code,Name\nLevel 1,1.01,Lab\nGF,7A,Lab\n', map)).toMatchObject([
      {
        outcome: 'unmatched',
        message: expect.stringMatching(/more than one level “Level 1”/) as string,
      },
      {
        outcome: 'unmatched',
        message: expect.stringMatching(/^2 places on Ground Floor/) as string,
      },
    ]);
  });

  it.each([
    ['3.1', '3.10', '3.1'],
    ['3.10', '3.1', '3.10'],
    ['7', '007', '7'],
    ['100000', '1E5', '1.00E+05'],
  ])('does not match %s beside %s, which a spreadsheet may write alike', (one, other, cell) => {
    const map = wayfindingV2Fixture();
    map.places.features = [
      placeV2(one, 'g', 'shop', 'One', [10, 3]),
      placeV2(other, 'g', 'shop', 'Other', [12, 3]),
      placeV2('a', 'g', 'shop', 'A', [10, 3], { code: one }),
      placeV2('b', 'g', 'shop', 'B', [12, 3], { code: other }),
      placeV2('c', 'l1', 'shop', 'C', [12, 3], { code: '3.1' }),
    ];
    const [byRef, byCode] = match(
      `Reference,Level,Code,Name\n${cell},,,Lab\n,Ground Floor,${cell},Lab\n`,
      map,
    );
    expect(byRef).toMatchObject({ outcome: 'unmatched', row: 2 });
    expect(byRef).toHaveProperty(
      'message',
      `A spreadsheet may have shortened the reference “${cell}”: the map has “${one}” and “${other}”. Change this place with Edit places.`,
    );
    expect(byCode).toMatchObject({ outcome: 'unmatched', row: 3 });
    expect(byCode).toHaveProperty(
      'message',
      `A spreadsheet may have shortened the room code “${cell}”: Ground Floor has “${one}” and “${other}”. Use the reference.`,
    );
  });

  it.each([
    ['3.10', '3.1'],
    ['007', '7'],
    ['100000', '1.00E+05'],
  ])(
    'keeps the name %s where the list has %s, the same number written another way',
    (name, cell) => {
      const map = wayfindingV2Fixture();
      map.places.features = [placeV2('a', 'g', 'shop', name, [10, 3])];
      const [row] = match(`Reference,Name,Use\na,${cell},Café\n`, map);
      expect(row).toMatchObject({
        outcome: 'change',
        change: { kind: 'cafe' },
        notes: [
          `A spreadsheet may have shortened the name: “${cell}” and “${name}” are the same number, so the map keeps “${name}”. Change a name like this with Edit places.`,
        ],
      });
      expect(row).not.toHaveProperty('change.name');
      // Another number, or a name that is no number, is a new name.
      for (const other of ['3.2', 'Room 3.1']) {
        expect(match(`Reference,Name\na,${other}\n`, map)[0]).toMatchObject({
          change: { name: other },
          notes: [],
        });
      }
    },
  );

  it('refuses a row whose cell holds a line break: a quotation mark may have joined two rows', () => {
    const joined =
      'A cell of this row holds a line break, which no reference, building, level, room code, name or use has. A quotation mark may have joined two rows: check this row and the ones after it.';
    // The mark before Smith is closed by the one after 6, so row b is inside a's name.
    const stray = match('Reference,Name\nreception,"Smith\nwc-g,Pipe 6"\nplant-room,Boiler\n');
    expect(stray).toMatchObject([
      { outcome: 'refused', row: 2, message: joined },
      { outcome: 'change', row: 3, change: { name: 'Boiler' } },
    ]);
    expect(match('Reference,Level,Code,Name\n,"Ground\nFloor",1.01,Lab\n')).toMatchObject([
      { outcome: 'refused', message: joined },
    ]);
    // A column a list does not read may hold what it likes.
    expect(match('Reference,Name,Notes\nreception,Depot,"two\nlines"\n')).toMatchObject([
      { outcome: 'change', change: { name: 'Depot' }, notes: [] },
    ]);
  });

  it.each([
    [',', 'a comma'],
    [';', 'a semicolon'],
    ['\t', 'a tab'],
  ])(
    'refuses a row whose unread cell holds a line break and %j: rows may be inside it',
    (by, word) => {
      // The mark before "see" is closed after "ok", so the rows of wc-g and wc-1 are inside Notes.
      const text = [
        ['Reference', 'Name', 'Notes'],
        ['reception', 'Cafe', '"see below'],
        ['wc-g', 'Shop', 'x'],
        ['wc-1', 'Bar', 'ok"'],
        ['plant-room', 'Deli', ''],
      ]
        .map((cells) => cells.join(by))
        .join('\n');
      expect(match(text)).toMatchObject([
        {
          outcome: 'refused',
          row: 2,
          message: `A cell of this row, in a column the list does not read, holds a line break and ${word}. A quotation mark may have joined two rows: check this row and the ones after it.`,
        },
        // The third row, as a spreadsheet numbers them: the cell holds three lines.
        { outcome: 'change', row: 3, change: { name: 'Deli' } },
      ]);
    },
  );

  it('names the place a shortened number may mean, and matches a number that means one place', () => {
    const map = wayfindingV2Fixture();
    map.places.features = [
      placeV2('3.10', 'g', 'shop', 'Ten', [10, 3]),
      placeV2('12', 'g', 'shop', 'Twelve', [12, 3], { code: '3.1' }),
      placeV2('up', 'l1', 'shop', 'Up', [12, 3], { code: '3.10' }),
    ];
    const rows = match('Reference,Level,Code,Name\n3.1,,,Lab\n12,,,Lab\n,L1,3.10,Lab\n', map);
    expect(rows).toMatchObject([
      { outcome: 'unmatched', message: expect.stringContaining('the map has “3.10”.') as string },
      { outcome: 'change', place: { ref: '12' } },
      { outcome: 'change', place: { ref: 'up' } },
    ]);
  });

  it.each([
    ['1.1', '1.10', '1.1'],
    ['1.10', '1.1', '1.10'],
    ['7', '007', '7'],
    ['100000', '1E5', '1.00E+05'],
  ])(
    'does not match a room on level %s beside %s, which a spreadsheet may write alike',
    (one, other, cell) => {
      const corners = box(100, 0, 120, 20);
      const message = `A spreadsheet may have shortened the level “${cell}”: the map has “${one}” and “${other}”. Use the reference.`;
      // The number is the first level's name, and the other's name, short name or reference.
      for (const second of [
        levelV2('second', 6, corners, { name: other }),
        levelV2('second', 6, corners, { short_name: other }),
        levelV2(other, 6, corners),
      ]) {
        const map = wayfindingV2Fixture();
        map.levels.features.push(levelV2('first', 5, corners, { name: one }), second);
        map.places.features.push(
          placeV2('shop-a', 'first', 'shop', 'A', [110, 3], { code: '12' }),
          placeV2('shop-b', second.properties.ref, 'shop', 'B', [110, 3], { code: '12' }),
        );
        expect(match(`Level,Code,Name\n${cell},12,Lab\n`, map)).toEqual([
          { outcome: 'unmatched', row: 2, label: 'Lab', message },
        ]);
      }
    },
  );

  it('matches a level that is no number, and a number that only one level has', () => {
    const map = wayfindingV2Fixture();
    const corners = box(100, 0, 120, 20);
    map.levels.features.push(
      levelV2('two', 2, corners, { name: '2.10', short_name: '2.1' }),
      levelV2('three', 3, corners, { name: '3' }),
      levelV2('a', 4, corners, { name: '1.1a' }),
      levelV2('b', 5, corners, { name: '1.10a' }),
    );
    map.places.features.push(
      ...['two', 'three', 'a', 'b'].map((level) =>
        placeV2(`shop-${level}`, level, 'shop', 'Shop', [110, 3], { code: '12' }),
      ),
    );
    const rows = match(
      'Level,Code,Name\n2.1,12,Lab\n3,12,Lab\n1.1a,12,Lab\n1.10a,12,Lab\n03,12,Lab\n',
      map,
    );
    expect(rows).toMatchObject([
      { outcome: 'change', place: { ref: 'shop-two' } },
      { outcome: 'change', place: { ref: 'shop-three' } },
      { outcome: 'change', place: { ref: 'shop-a' } },
      { outcome: 'change', place: { ref: 'shop-b' } },
      { outcome: 'unmatched', message: 'The map has no level “03”.' },
    ]);
  });

  it('refuses every row of a place that is in the list twice, however each found it', () => {
    const text = 'Reference,Level,Code,Name\n1.01,,,Lab\nreception,,,Desk\n,L1,1.01,Studio\n';
    expect(match(text)).toMatchObject([
      {
        outcome: 'refused',
        message: expect.stringMatching(
          /^Rows 2, 4 all name the place Room 1\.01\. Check which/,
        ) as string,
      },
      { outcome: 'change' },
      {
        outcome: 'refused',
        message: expect.stringMatching(
          /^Rows 2, 4 all name the place Room 1\.01\. Check which/,
        ) as string,
      },
    ]);
  });

  it('counts a row whose name cannot be used, and not one that could not be read', () => {
    const long = 'x'.repeat(121);
    const both = match(`Reference,Name\nreception,Desk\nreception,${long}\n`);
    expect(both.map(({ outcome }) => outcome)).toEqual(['refused', 'refused']);
    const moved = match('Reference,Name\nreception,Desk\nreception,Smith, Jones\n');
    expect(moved.map(({ outcome }) => outcome)).toEqual(['change', 'refused']);
  });

  it('leaves what a blank cell does not say, and calls a row that says nothing new unchanged', () => {
    expect(
      match('Reference,Name,Use\nreception,,office\nwc-g,Toilets,WC\nmain-gate,,\n'),
    ).toMatchObject([
      { outcome: 'change', change: { kind: 'office' } },
      { outcome: 'unchanged', change: {}, notes: [] },
      { outcome: 'unchanged', change: {}, notes: [] },
    ]);
  });

  it('says what it does not take: an unknown use, another code, another level', () => {
    expect(
      match('Reference,Level,Code,Name,Use\n1.01,GF,1.1,Lab,Teaching\nreception,GF,G1,Desk,\n'),
    ).toMatchObject([
      {
        outcome: 'change',
        change: { name: 'Lab' },
        notes: [
          '“Teaching” is not a use the map knows, so the use stays as it is.',
          'A list does not change room codes: the map keeps 1.01.',
          'A list does not move places: the map keeps this one on Level 1.',
        ],
      },
      { notes: ['A list does not change room codes: the map has none for this place.'] },
    ]);
  });

  it.each([
    ['too long', 'x'.repeat(121), /121 characters long/],
    ['a text-direction character', 'Lab\u202Egpj', /text-direction/],
    ['nothing to see', '\u200B', /visible character/],
  ])('refuses a name with %s', (_, name, message) => {
    const [row] = match(`Reference,Name\nreception,${name}\n`);
    expect(row).toMatchObject({ outcome: 'refused' });
    expect(row?.outcome === 'refused' ? row.message : '').toMatch(message);
  });

  it('cuts the file’s text short in a sentence, without its invisible characters', () => {
    const [row] = match(`Reference,Name\n${'\u202E'}${'z'.repeat(400)},Lab\n`);
    expect(row?.outcome === 'unmatched' ? row.message : '').toBe(
      `The map has no place with the reference “${'z'.repeat(60)}…”.`,
    );
  });

  it('answers for a hidden place without a word on who sees it, and reads no such column', () => {
    const text = 'Reference,Name,Audience\nplant-room,Pump Room,public\n';
    expect(readWayfindingPlaceList(text)).toMatchObject({ unread: ['Audience'] });
    expect(match(text)).toMatchObject([{ outcome: 'change', change: { name: 'Pump Room' } }]);
  });
});

describe('writing a place list', () => {
  it('writes every place, and reads back as no change at all', () => {
    const map = wayfindingV2Fixture();
    const text = writeWayfindingPlaceList(map);
    expect(text.split('\r\n').slice(0, 2)).toEqual([
      '"Reference","Building","Level","Room code","Name","Use","Audience"',
      '"main-gate","","Ground","","Main Gate","gate","public"',
    ]);
    // Who the file is passed on to can tell which places visitors do not see; the reader cannot.
    expect(text).toMatch(/^"plant-room",.*,"hidden"\r$/mu);
    expect(readWayfindingPlaceList(text)).toMatchObject({ ok: true, unread: ['Audience'] });
    const matches = match(text, map);
    expect(matches).toHaveLength(map.places.features.length);
    for (const row of matches) expect(row).toMatchObject({ outcome: 'unchanged', notes: [] });
  });

  it('knows every kind by the word it writes for it', () => {
    const map = wayfindingV2Fixture();
    map.places.features = WAYFINDING_V2_PLACE_KINDS.map((kind) =>
      placeV2(kind, 'g', kind, kind, [10, 3]),
    );
    for (const row of match(writeWayfindingPlaceList(map), map)) {
      expect(row).toMatchObject({ outcome: 'unchanged', notes: [] });
    }
  });

  it.each(['=1+1', '+61 desk', '-1 Car Park', '@home', "'-1", '＝1', "'tis"])(
    'writes %s so that no spreadsheet runs it, and reads back the same name',
    (name) => {
      const map = wayfindingV2Fixture();
      map.places.features = [placeV2('a', 'g', 'room', name, [10, 3])];
      const text = writeWayfindingPlaceList(map);
      expect(text).not.toMatch(/"[=+\-@＝]/u);
      expect(match(text, map)).toMatchObject([{ outcome: 'unchanged' }]);
    },
  );
});
