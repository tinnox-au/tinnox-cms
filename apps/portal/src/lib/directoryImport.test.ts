import { describe, expect, it } from 'vitest';
import {
  arrowFromText,
  importTable,
  parseTable,
  readTableFile,
  type DirectoryGrid,
  type ImportOptions,
} from './directoryImport.ts';

describe('parseTable', () => {
  it.each([
    {
      name: 'tab-separated with LF',
      text: 'G01\tAcme\nG02\tBeta',
      rows: [
        ['G01', 'Acme'],
        ['G02', 'Beta'],
      ],
    },
    {
      name: 'tab-separated with CRLF and a final line break (Excel)',
      text: 'G01\tAcme\r\nG02\tBeta\r\n',
      rows: [
        ['G01', 'Acme'],
        ['G02', 'Beta'],
      ],
    },
    {
      name: 'comma-separated',
      text: 'G01,Acme\nG02,Beta',
      rows: [
        ['G01', 'Acme'],
        ['G02', 'Beta'],
      ],
    },
    {
      name: 'a tab anywhere makes it tab-separated, so commas stay in the cell',
      text: 'G01\tAcme, Pty Ltd',
      rows: [['G01', 'Acme, Pty Ltd']],
    },
    {
      name: 'quoted field with a comma',
      text: '1,"Smith, Jones & Co"',
      rows: [['1', 'Smith, Jones & Co']],
    },
    {
      name: 'spaces before an opening quote',
      text: '1, "Smith, Jones" ,2',
      rows: [['1', 'Smith, Jones', '2']],
    },
    { name: 'escaped quotes', text: '"The ""Best"" Foods",2', rows: [['The "Best" Foods', '2']] },
    {
      name: 'a line break inside quotes stays in one cell, as a space',
      text: '"Level 3\nSuite 2",x\ny,z',
      rows: [
        ['Level 3 Suite 2', 'x'],
        ['y', 'z'],
      ],
    },
    {
      name: 'a quoted cell in tab-separated text (Excel quotes a cell with a line break)',
      text: '"Two\r\nlines"\tB',
      rows: [['Two lines', 'B']],
    },
    {
      name: 'a quote inside an unquoted field is kept',
      text: '5" screen,a',
      rows: [['5" screen', 'a']],
    },
    { name: 'cells are trimmed', text: '  G01 \t  Acme  ', rows: [['G01', 'Acme']] },
    {
      name: 'leading and trailing blank lines are dropped, a blank line between rows is kept',
      text: '\n \t \nA\n\nB\n\t\n\n',
      rows: [['A'], [''], ['B']],
    },
    { name: 'a byte order mark is dropped', text: '﻿A,B', rows: [['A', 'B']] },
    { name: 'a lone CR ends a row', text: 'A\rB', rows: [['A'], ['B']] },
    { name: 'empty and blank text give no rows', text: ' \r\n\t\n', rows: [] },
    {
      name: 'empty fields are kept',
      text: 'a,,c\n,b,',
      rows: [
        ['a', '', 'c'],
        ['', 'b', ''],
      ],
    },
    { name: 'an unclosed quote runs to the end', text: '"open,a\nb', rows: [['open,a b']] },
  ])('$name', ({ text, rows }) => {
    expect(parseTable(text)).toEqual(rows);
  });

  it('takes the separator it is given instead of guessing', () => {
    expect(parseTable('Smith, Jones & Co', '\t')).toEqual([['Smith, Jones & Co']]);
    expect(parseTable('a\tb,c', ',')).toEqual([['a\tb', 'c']]);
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

const TWO_TEXT: DirectoryGrid = {
  columns: [
    { kind: 'text', header: 'Level' },
    { kind: 'text', header: 'Tenant' },
  ],
  rows: [
    ['G', 'Acme'],
    ['1', 'Beta'],
  ],
};

const WITH_ARROW: DirectoryGrid = {
  columns: [
    { kind: 'text', header: 'Tenant' },
    { kind: 'arrow', header: '' },
  ],
  rows: [['Acme', 'left']],
};

const AT_START: ImportOptions = { at: { row: 0, column: 0 }, firstRowIsHeaders: false };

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
      options: { at: { row: 1, column: 1 }, firstRowIsHeaders: false },
      rows: [
        ['G', 'Acme'],
        ['1', 'Gamma'],
        ['', 'Delta'],
      ],
      added: 1,
      replaced: 1,
    },
    {
      name: 'appends below the last row',
      grid: TWO_TEXT,
      text: '2,Gamma',
      options: { at: { row: 2, column: 0 }, firstRowIsHeaders: false },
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
      options: { at: { row: 0, column: 0 }, firstRowIsHeaders: true },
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
    const result = importTable(TWO_TEXT, ' Level \t Tenant\n5\tZeta', {
      at: { row: 0, column: 0 },
      firstRowIsHeaders: true,
    });
    expect(result.ok && result.headers).toEqual(['Level', 'Tenant']);
    expect(importTable(TWO_TEXT, 'a', AT_START)).toMatchObject({ ok: true, headers: null });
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
    const result = importTable(WITH_ARROW, 'Beta', {
      at: { row: 1, column: 0 },
      firstRowIsHeaders: false,
    });
    expect(result.ok && result.rows).toEqual([
      ['Acme', 'left'],
      ['Beta', 'none'],
    ]);
  });

  it('counts the pasted columns past the last column, and leaves them out', () => {
    const result = importTable(TWO_TEXT, 'a\tb\tc\td\ne', {
      at: { row: 0, column: 1 },
      firstRowIsHeaders: false,
    });
    expect(result.ok && result.rows).toEqual([
      ['G', 'a'],
      ['1', 'e'],
    ]);
    expect(result.ok && result.summary.columnsLeftOut).toBe(3);
  });

  it('reports cells over 80 characters by place and keeps them whole', () => {
    const long = 'x'.repeat(81);
    const result = importTable(TWO_TEXT, `${'y'.repeat(80)}\t${long}`, {
      at: { row: 1, column: 0 },
      firstRowIsHeaders: false,
    });
    expect(result.ok && result.rows[1]).toEqual(['y'.repeat(80), long]);
    expect(result.ok && result.summary.longCells).toEqual([{ row: 1, column: 1, length: 81 }]);
  });

  it.each([
    { name: 'past 100 rows in total', rowsBefore: 90, at: 80, pasted: 21, ok: false },
    { name: 'exactly 100 rows in total', rowsBefore: 90, at: 80, pasted: 20, ok: true },
    { name: '101 pasted rows into an empty grid', rowsBefore: 0, at: 0, pasted: 101, ok: false },
  ])('$name: ok is $ok', ({ rowsBefore, at, pasted, ok }) => {
    const grid: DirectoryGrid = {
      columns: [{ kind: 'text', header: '' }],
      rows: Array.from({ length: rowsBefore }, () => ['a']),
    };
    const text = Array.from({ length: pasted }, (_, index) => `n${index}`).join('\n');
    const result = importTable(grid, text, {
      at: { row: at, column: 0 },
      firstRowIsHeaders: false,
    });
    expect(result.ok).toBe(ok);
    if (!result.ok)
      expect(result.message).toBe(
        `That would make ${at + pasted} rows. A directory holds at most 100.`,
      );
  });

  it('refuses text with no rows in it', () => {
    expect(importTable(TWO_TEXT, '\n  \n', AT_START)).toEqual({
      ok: false,
      message: 'There are no rows to add.',
    });
    expect(
      importTable(TWO_TEXT, 'Level\tTenant\n', {
        at: { row: 0, column: 0 },
        firstRowIsHeaders: true,
      }),
    ).toEqual({
      ok: false,
      message: 'There are no rows to add.',
    });
  });
});

describe('readTableFile', () => {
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
      name: 'any other file is refused',
      file: new File(['a'], 'list.xlsx'),
      result: { ok: false, message: 'Choose a .csv or .tsv file.' },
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
