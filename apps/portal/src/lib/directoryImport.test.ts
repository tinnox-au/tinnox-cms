import { describe, expect, it } from 'vitest';
import type { DirectoryTable } from './directory.ts';
import {
  arrowFromText,
  importTable,
  parseTable,
  readTableFile,
  type ImportOptions,
  type Separator,
} from './directoryImport.ts';

const TAB: Separator = '\t';
const COMMA: Separator = ',';

describe('parseTable', () => {
  it.each([
    {
      name: 'tab-separated with LF',
      separator: TAB,
      text: 'G01\tAcme\nG02\tBeta',
      rows: [
        ['G01', 'Acme'],
        ['G02', 'Beta'],
      ],
    },
    {
      name: 'tab-separated with CRLF and a final line break (Excel)',
      separator: TAB,
      text: 'G01\tAcme\r\nG02\tBeta\r\n',
      rows: [
        ['G01', 'Acme'],
        ['G02', 'Beta'],
      ],
    },
    {
      name: 'comma-separated',
      separator: COMMA,
      text: 'G01,Acme\nG02,Beta',
      rows: [
        ['G01', 'Acme'],
        ['G02', 'Beta'],
      ],
    },
    {
      name: 'tab-separated keeps commas in the cell',
      separator: TAB,
      text: 'G01\tAcme, Pty Ltd',
      rows: [['G01', 'Acme, Pty Ltd']],
    },
    {
      name: 'one pasted column with a comma stays one cell',
      separator: TAB,
      text: 'Smith, Jones & Co\nBeta',
      rows: [['Smith, Jones & Co'], ['Beta']],
    },
    {
      name: 'a tab inside a quoted CSV cell does not split it',
      separator: COMMA,
      text: '"a\tb",c',
      rows: [['a\tb', 'c']],
    },
    {
      name: 'a tab in comma-separated text is not a separator',
      separator: COMMA,
      text: 'a\tb,c',
      rows: [['a\tb', 'c']],
    },
    {
      name: 'quoted field with a comma',
      separator: COMMA,
      text: '1,"Smith, Jones & Co"',
      rows: [['1', 'Smith, Jones & Co']],
    },
    {
      name: 'spaces before an opening quote',
      separator: COMMA,
      text: '1, "Smith, Jones" ,2',
      rows: [['1', 'Smith, Jones', '2']],
    },
    {
      name: 'escaped quotes',
      separator: COMMA,
      text: '"The ""Best"" Foods",2',
      rows: [['The "Best" Foods', '2']],
    },
    {
      name: 'a line break inside quotes stays in one cell, as a space',
      separator: COMMA,
      text: '"Level 3\nSuite 2",x\ny,z',
      rows: [
        ['Level 3 Suite 2', 'x'],
        ['y', 'z'],
      ],
    },
    {
      name: 'a quoted cell in tab-separated text (Excel quotes a cell with a line break)',
      separator: TAB,
      text: '"Two\r\nlines"\tB',
      rows: [['Two lines', 'B']],
    },
    {
      name: 'a quote inside an unquoted field is kept',
      separator: COMMA,
      text: '5" screen,a',
      rows: [['5" screen', 'a']],
    },
    {
      name: 'quotes that do not hold the whole field are kept',
      separator: TAB,
      text: '"A" Block\tx',
      rows: [['"A" Block', 'x']],
    },
    {
      name: 'text right after a closing quote keeps the quotes',
      separator: COMMA,
      text: '"A"B,c',
      rows: [['"A"B', 'c']],
    },
    {
      name: 'an empty quoted cell is an empty cell',
      separator: COMMA,
      text: '"",x\na,""',
      rows: [
        ['', 'x'],
        ['a', ''],
      ],
    },
    {
      name: 'a byte order mark before a quote still opens it',
      separator: COMMA,
      text: '\uFEFF"a,b",c',
      rows: [['a,b', 'c']],
    },
    {
      name: 'cells are trimmed',
      separator: TAB,
      text: '  G01 \t  Acme  ',
      rows: [['G01', 'Acme']],
    },
    {
      name: 'leading and trailing blank lines are dropped, a blank line between rows is kept',
      separator: TAB,
      text: '\n \t \nA\n\nB\n\t\n\n',
      rows: [['A'], [''], ['B']],
    },
    {
      name: 'a byte order mark is dropped',
      separator: COMMA,
      text: '\uFEFFA,B',
      rows: [['A', 'B']],
    },
    { name: 'a lone CR ends a row', separator: COMMA, text: 'A\rB', rows: [['A'], ['B']] },
    { name: 'empty and blank text give no rows', separator: TAB, text: ' \r\n\t\n', rows: [] },
    {
      name: 'empty fields are kept',
      separator: COMMA,
      text: 'a,,c\n,b,',
      rows: [
        ['a', '', 'c'],
        ['', 'b', ''],
      ],
    },
    {
      name: 'an unclosed quote runs to the end',
      separator: COMMA,
      text: '"open,a\nb',
      rows: [['open,a b']],
    },
    {
      name: 'a semicolon-separated file lands in one column',
      separator: COMMA,
      text: 'G01;Acme',
      rows: [['G01;Acme']],
    },
  ] as const)('$name', ({ text, separator, rows }) => {
    expect(parseTable(text, separator)).toEqual(rows);
  });

  it('takes the separator it is given', () => {
    expect(parseTable('Smith, Jones & Co', '\t')).toEqual([['Smith, Jones & Co']]);
    expect(parseTable('a\tb,c', ',')).toEqual([['a\tb', 'c']]);
  });

  it.each([
    { name: 'a long run of spaces in a cell', text: `a${' '.repeat(100_000)}b` },
    {
      name: 'a long run of spaces around a quoted line break',
      text: `"a${' '.repeat(100_000)}\n${' '.repeat(100_000)}b"`,
    },
  ])('reads $name in linear time', ({ text }) => {
    const start = performance.now();
    expect(parseTable(text, TAB)).toHaveLength(1);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe('a stray quotation mark in what is imported', () => {
  const grid = {
    columns: [
      { header: 'Room', kind: 'text' },
      { header: 'Name', kind: 'text' },
    ],
    rows: [['1', 'Acme']],
    sort: null,
  } as unknown as Parameters<typeof importTable>[0];
  const take = (text: string, separator: Separator) =>
    importTable(grid, text, { at: { row: 1, column: 0 }, firstRowIsHeaders: false, separator });

  it.each([
    ['a file, closed by a later row', COMMA, 'G1,A\nG2,"The Gate\nG3,The "Pit"\n'],
    ['a paste, closed by a later row', TAB, 'G1\tA\nG2\t"The Gate\nG3\tThe "Pit"\n'],
    ['a paste, never closed', TAB, 'G1\tA\nG2\t"The Gate\nG3\tPit\n'],
  ])('refuses %s, with its row, and loses no row in silence', (_, separator, text) => {
    expect(take(text, separator)).toEqual({
      ok: false,
      message:
        'Row 2 has a cell that opens with a quotation mark that is not closed in the same cell. Close it or remove it.',
    });
  });

  it('takes quotes that hold a part of a cell, and a line break in a quoted cell', () => {
    const taken = take('G1\t"A" Block\nG2\t"Two\nlines"\n', TAB);
    expect(taken.ok && taken.rows.slice(1)).toEqual([
      ['G1', '"A" Block'],
      ['G2', 'Two lines'],
    ]);
  });
});

describe('arrowFromText', () => {
  it.each([
    ['L', 'left'],
    ['left', 'left'],
    [' LEFT ', 'left'],
    ['←', 'left'],
    ['r', 'right'],
    ['Right', 'right'],
    ['→', 'right'],
    ['U', 'up'],
    ['Up', 'up'],
    ['↑', 'up'],
    ['D', 'down'],
    ['down', 'down'],
    ['↓', 'down'],
    ['Up left', 'up-left'],
    ['up-left', 'up-left'],
    ['Up and left', 'up-left'],
    ['↖', 'up-left'],
    ['UR', 'up-right'],
    ['Up and right', 'up-right'],
    ['↗', 'up-right'],
    ['none', 'none'],
    ['', 'none'],
  ] as const)('%j is %s', (text, arrow) => {
    expect(arrowFromText(text)).toBe(arrow);
  });

  it.each(['Lift', 'west', '<-', 'left right', '↙'])('%j is not an arrow', (text) => {
    expect(arrowFromText(text)).toBeNull();
  });
});

const TWO_TEXT: DirectoryTable = {
  sort: 'manual',
  columns: [
    { kind: 'text', header: 'Level' },
    { kind: 'text', header: 'Tenant' },
  ],
  rows: [
    ['G', 'Acme'],
    ['1', 'Beta'],
  ],
};

const WITH_ARROW: DirectoryTable = {
  sort: 'manual',
  columns: [
    { kind: 'text', header: 'Tenant' },
    { kind: 'arrow', header: '' },
  ],
  rows: [['Acme', 'left']],
};

const paste = (row: number, column: number, firstRowIsHeaders = false): ImportOptions => ({
  at: { row, column },
  firstRowIsHeaders,
  separator: TAB,
});

const AT_START = paste(0, 0);

describe('importTable', () => {
  it.each([
    {
      name: 'fills down from the first cell, replacing then adding rows',
      grid: TWO_TEXT,
      text: '2\tGamma\n3\tDelta\n4\tEpsilon',
      options: AT_START,
      rows: [
        ['2', 'Gamma'],
        ['3', 'Delta'],
        ['4', 'Epsilon'],
      ],
      added: 1,
      replaced: 2,
    },
    {
      name: 'fills from a given cell, leaving the cells before it',
      grid: TWO_TEXT,
      text: 'Gamma\nDelta',
      options: paste(1, 1),
      rows: [
        ['G', 'Acme'],
        ['1', 'Gamma'],
        ['', 'Delta'],
      ],
      added: 1,
      replaced: 1,
    },
    {
      name: 'appends below the last row, from a CSV file',
      grid: TWO_TEXT,
      text: '2,Gamma',
      options: { ...paste(2, 0), separator: COMMA },
      rows: [
        ['G', 'Acme'],
        ['1', 'Beta'],
        ['2', 'Gamma'],
      ],
      added: 1,
      replaced: 0,
    },
    {
      name: 'a short pasted row leaves the cells it does not reach',
      grid: TWO_TEXT,
      text: 'X\tY\nZ',
      options: AT_START,
      rows: [
        ['X', 'Y'],
        ['Z', 'Beta'],
      ],
      added: 0,
      replaced: 2,
    },
    {
      name: 'the first row as headers is not written to the grid',
      grid: TWO_TEXT,
      text: 'Level\tTenant\n5\tZeta',
      options: paste(0, 0, true),
      rows: [
        ['5', 'Zeta'],
        ['1', 'Beta'],
      ],
      added: 0,
      replaced: 1,
    },
  ])('$name', ({ grid, text, options, rows, added, replaced }) => {
    const result = importTable(grid, text, options);
    expect(result.ok && result.rows).toEqual(rows);
    expect(result.ok && [result.summary.added, result.summary.replaced]).toEqual([added, replaced]);
  });

  it('returns the header row separately, trimmed', () => {
    const result = importTable(TWO_TEXT, ' Level \t Tenant\n5\tZeta', paste(0, 0, true));
    expect(result.ok && result.headers).toEqual(['Level', 'Tenant']);
    expect(importTable(TWO_TEXT, 'a', AT_START)).toMatchObject({ ok: true, headers: null });
  });

  it('reports headers over 40 characters by place', () => {
    const result = importTable(
      TWO_TEXT,
      `${'h'.repeat(40)}\t${'h'.repeat(41)}\nx`,
      paste(0, 0, true),
    );
    expect(result.ok && result.summary.longHeaders).toEqual([{ index: 1, length: 41 }]);
  });

  it('does not change the grid it is given', () => {
    const before = structuredClone(TWO_TEXT);
    importTable(TWO_TEXT, 'x\ty\nz\tw\nv\tu', AT_START);
    expect(TWO_TEXT).toEqual(before);
  });

  it('maps an arrow column and counts the text it could not read', () => {
    const result = importTable(WITH_ARROW, 'Acme\tL\nBeta\t→\nGamma\tnorth\nDelta\t', AT_START);
    expect(result.ok && result.rows).toEqual([
      ['Acme', 'left'],
      ['Beta', 'right'],
      ['Gamma', 'none'],
      ['Delta', 'none'],
    ]);
    expect(result.ok && result.summary.unreadArrows).toBe(1);
  });

  it('gives a new row an empty text cell and no arrow', () => {
    const result = importTable(WITH_ARROW, 'Beta', paste(1, 0));
    expect(result.ok && result.rows).toEqual([
      ['Acme', 'left'],
      ['Beta', 'none'],
    ]);
  });

  it.each([
    {
      name: 'pasted columns past the last one',
      grid: TWO_TEXT,
      text: 'a\tb\tc\td\ne',
      column: 1,
      leftOut: 3,
    },
    {
      name: 'empty cells past the last column',
      grid: WITH_ARROW,
      text: 'a\tleft\t\t\t',
      column: 0,
      leftOut: 0,
    },
    {
      name: 'text after empty cells past the last column',
      grid: WITH_ARROW,
      text: 'a\tleft\t\tx',
      column: 0,
      leftOut: 2,
    },
  ])('counts $name as left out: $leftOut', ({ grid, text, column, leftOut }) => {
    const result = importTable(grid, text, paste(0, column));
    expect(result.ok && result.summary.columnsLeftOut).toBe(leftOut);
  });

  it('leaves out the cells past the last column', () => {
    const result = importTable(TWO_TEXT, 'a\tb\tc\td\ne', paste(0, 1));
    expect(result.ok && result.rows).toEqual([
      ['G', 'a'],
      ['1', 'e'],
    ]);
  });

  it('reports cells over 80 characters by place and keeps them whole', () => {
    const long = 'x'.repeat(81);
    const result = importTable(TWO_TEXT, `${'y'.repeat(80)}\t${long}`, paste(1, 0));
    expect(result.ok && result.rows[1]).toEqual(['y'.repeat(80), long]);
    expect(result.ok && result.summary.longCells).toEqual([{ row: 1, column: 1, length: 81 }]);
  });

  it.each([
    { name: 'a tab from a quoted CSV cell', text: '"a\tb",ok', bad: true },
    { name: 'a NUL', text: 'a\u0000b,ok', bad: true },
    { name: 'a left-to-right mark', text: 'a\u200Eb,ok', bad: true },
    { name: 'a line separator', text: 'a\u2028b,ok', bad: true },
    { name: 'a lone surrogate', text: 'a\uD800b,ok', bad: true },
    { name: 'accents and emoji', text: 'Café 🏢,ok', bad: false },
  ])('reports a cell holding $name: $bad', ({ text, bad }) => {
    const result = importTable(TWO_TEXT, text, { ...paste(0, 0), separator: COMMA });
    expect(result.ok && result.summary.badCharacterCells).toEqual(
      bad ? [{ row: 0, column: 0 }] : [],
    );
  });

  it.each([
    { name: 'past 100 rows in total', rowsBefore: 90, at: 80, pasted: 21, total: 101 },
    { name: 'exactly 100 rows in total', rowsBefore: 90, at: 80, pasted: 20, total: null },
    { name: '101 pasted rows into an empty grid', rowsBefore: 0, at: 0, pasted: 101, total: 101 },
    { name: 'a grid already over 100 rows', rowsBefore: 103, at: 0, pasted: 1, total: 103 },
  ])('$name', ({ rowsBefore, at, pasted, total }) => {
    const grid: DirectoryTable = {
      sort: 'manual',
      columns: [{ kind: 'text', header: '' }],
      rows: Array.from({ length: rowsBefore }, () => ['a']),
    };
    const text = Array.from({ length: pasted }, (_, index) => `n${index}`).join('\n');
    const result = importTable(grid, text, paste(at, 0));
    expect(result.ok ? null : result.message).toBe(
      total === null ? null : `That would make ${total} rows. A directory holds at most 100.`,
    );
  });

  it.each([
    { name: 'a negative row', row: -1, column: 0 },
    { name: 'a row past the one below the last', row: 3, column: 0 },
    { name: 'a fractional row', row: 0.5, column: 0 },
    { name: 'NaN', row: Number.NaN, column: 0 },
    { name: 'a negative column', row: 0, column: -1 },
    { name: 'a column past the last', row: 0, column: 2 },
  ])('refuses to start at $name', ({ row, column }) => {
    const text = Array.from({ length: 200 }, () => 'x').join('\n');
    expect(importTable(TWO_TEXT, text, paste(row, column))).toEqual({
      ok: false,
      message: 'Choose a cell in the grid to start from.',
    });
  });

  it('fills a short existing row without padding the cells it does not reach', () => {
    const grid: DirectoryTable = { ...TWO_TEXT, rows: [['G'], ['1']] };
    const result = importTable(grid, 'Z', AT_START);
    expect(result.ok && result.rows).toEqual([['Z'], ['1']]);
    const second = importTable(grid, 'x', paste(0, 1));
    expect(second.ok && second.rows).toEqual([['G', 'x'], ['1']]);
  });

  it('starts right of an arrow column and gives a new row its "none"', () => {
    const grid: DirectoryTable = {
      sort: 'manual',
      columns: [
        { kind: 'arrow', header: '' },
        { kind: 'text', header: 'Tenant' },
      ],
      rows: [['left', 'A']],
    };
    const result = importTable(grid, 'B', paste(1, 1));
    expect(result.ok && result.rows).toEqual([
      ['left', 'A'],
      ['none', 'B'],
    ]);
  });

  it('reads the header row from the paste when it starts right of column 0', () => {
    const result = importTable(TWO_TEXT, 'Tenant\nZeta', paste(0, 1, true));
    expect(result.ok && result.headers).toEqual(['Tenant']);
    expect(result.ok && result.rows).toEqual([
      ['G', 'Zeta'],
      ['1', 'Beta'],
    ]);
  });

  it('refuses text with no rows in it', () => {
    expect(importTable(TWO_TEXT, '\n  \n', AT_START)).toEqual({
      ok: false,
      message: 'There are no rows to add.',
    });
    expect(importTable(TWO_TEXT, 'Level\tTenant\n', paste(0, 0, true))).toEqual({
      ok: false,
      message: 'There are no rows to add.',
    });
  });
});

describe('readTableFile', () => {
  // "Café,Renée" as Excel on Windows saves it, in Windows-1252 (é is 0xE9). Bytes 0x80 to 0x9F
  // (’ is 0x92) are left out: Node's decoder reads them as Latin-1, where browsers follow the
  // Encoding Standard.
  const windows1252 = new Uint8Array([0x43, 0x61, 0x66, 0xe9, 0x2c, 0x52, 0x65, 0x6e, 0xe9, 0x65]);
  it.each([
    {
      name: 'a .csv file is comma-separated',
      file: new File(['a\tb,c'], 'list.csv'),
      result: { ok: true, text: 'a\tb,c', separator: ',' },
    },
    {
      name: 'a .tsv file is tab-separated',
      file: new File(['Smith, Jones'], 'LIST.TSV'),
      result: { ok: true, text: 'Smith, Jones', separator: '\t' },
    },
    {
      name: 'a UTF-8 file is read as UTF-8',
      file: new File(['O’Brien,Café'], 'utf8.csv'),
      result: { ok: true, text: 'O’Brien,Café', separator: ',' },
    },
    {
      name: 'a Windows-1252 file is read as Windows-1252',
      file: new File([windows1252], 'excel.csv'),
      result: { ok: true, text: 'Café,Renée', separator: ',' },
    },
    {
      name: 'any other file is refused',
      file: new File(['a'], 'list.xlsx'),
      result: { ok: false, message: 'Choose a .csv or .tsv file.' },
    },
    {
      name: 'a file of exactly 1 MB is read',
      file: new File(['a'.repeat(1_048_576)], 'edge.csv'),
      result: { ok: true, text: 'a'.repeat(1_048_576), separator: ',' },
    },
    {
      name: 'a name with no extension is refused',
      file: new File(['a'], 'list'),
      result: { ok: false, message: 'Choose a .csv or .tsv file.' },
    },
    {
      name: 'a name that is only the extension without a dot is refused',
      file: new File(['a'], 'csv'),
      result: { ok: false, message: 'Choose a .csv or .tsv file.' },
    },
    {
      name: 'a file that cannot be read says so',
      file: Object.assign(new File(['a'], 'gone.csv'), {
        arrayBuffer: () => Promise.reject(new Error('NotReadableError')),
      }),
      result: { ok: false, message: 'That file could not be read. Choose it again.' },
    },
    {
      name: 'a file over 1 MB is refused unread',
      file: new File(['a'.repeat(1_048_577)], 'big.csv'),
      result: { ok: false, message: 'That file is over 1 MB, too large for a directory.' },
    },
  ])('$name', async ({ file, result }) => {
    expect(await readTableFile(file)).toEqual(result);
  });
});
