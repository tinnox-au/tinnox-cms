// The Directory app's settings (CMS-142; docs/portal-v2/directory-app-plan.md sections 3, 6.1
// and 9): a valid board, every refused form, the limits, the cell paths and the byte limit.
import { describe, expect, it } from 'vitest';
import {
  DIRECTORY_ARROWS,
  DIRECTORY_SETTINGS_MAX_BYTES,
  DIRECTORY_TEXT_SIZE_SHARES,
  DirectorySettingsSchema,
} from './index.ts';

/** Example (b) of the plan: a portrait board of levels and tenants. */
const BOARD = {
  title: 'CARLOW HOUSE | 289 FLINDERS LANE',
  columns: [
    { kind: 'text', header: 'LVL' },
    { kind: 'text', header: 'TENANTS - A to Z' },
  ],
  rows: [
    ['2', 'Acme Pty Ltd'],
    ['12', 'Brightside Legal'],
    ['G', 'Café Nero'],
  ],
  sort: 'a-z',
  textColour: '#ffffff',
  backgroundColour: '#1a2b3c',
  titleBarColour: '#000000',
  titleTextColour: '#ffffff',
  headerRowColour: '#334455',
  headerTextColour: '#ffffff',
  rowStripeColour: '#223344',
  rowSlots: 26,
  textSize: 'auto',
  pageSeconds: 15,
};

/** Example (a): an arrow, a level and a tenant. */
const ARROW_BOARD = {
  ...BOARD,
  columns: [
    { kind: 'arrow', header: '' },
    { kind: 'text', header: 'LVL' },
    { kind: 'text', header: 'TENANTS - A to G' },
  ],
  rows: [
    ['left', '3', 'Acme Pty Ltd'],
    ['right', '7', 'Fern & Co'],
  ],
};

const ok = (value: unknown) => DirectorySettingsSchema.safeParse(value).success;

/** The path of every issue, joined as the API's error details join it. */
function paths(value: unknown): string[] {
  const parsed = DirectorySettingsSchema.safeParse(value);
  return parsed.success ? [] : parsed.error.issues.map((i) => i.path.join('.'));
}

describe('DirectorySettingsSchema', () => {
  it('accepts both boards of the plan and trims text', () => {
    expect(DirectorySettingsSchema.parse(BOARD)).toEqual(BOARD);
    expect(DirectorySettingsSchema.parse(ARROW_BOARD)).toEqual(ARROW_BOARD);
    const parsed = DirectorySettingsSchema.parse({
      ...BOARD,
      title: '  Lobby ',
      rows: [[' 2 ', ' Acme  ']],
    });
    expect(parsed.title).toBe('Lobby');
    expect(parsed.rows).toEqual([['2', 'Acme']]);
  });

  it('refuses a missing or an unknown field', () => {
    const { pageSeconds: _, ...missing } = BOARD;
    expect(ok(missing)).toBe(false);
    expect(ok({ ...BOARD, overflow: 'page' })).toBe(false);
  });

  it('takes a title of one line, at most 80 characters, possibly empty', () => {
    expect(ok({ ...BOARD, title: '' })).toBe(true);
    expect(ok({ ...BOARD, title: 'x'.repeat(80) })).toBe(true);
    expect(paths({ ...BOARD, title: 'x'.repeat(81) })).toEqual(['title']);
    expect(paths({ ...BOARD, title: 'a\nb' })).toEqual(['title']);
    expect(paths({ ...BOARD, title: 'a‮b' })).toEqual(['title']);
  });

  it('takes 1 to 3 columns, at least one text and at most one arrow', () => {
    const text = { kind: 'text', header: 'NAME' };
    const arrow = { kind: 'arrow', header: '' };
    const board = (columns: unknown[]) => ({ ...BOARD, columns, rows: [] });
    expect(ok(board([text]))).toBe(true);
    expect(ok(board([text, text, text]))).toBe(true);
    expect(ok(board([arrow, text]))).toBe(true);
    expect(paths(board([]))).toEqual(['columns']);
    expect(paths(board([text, text, text, text]))).toEqual(['columns']);
    expect(paths(board([arrow]))).toEqual(['columns']);
    expect(paths(board([arrow, text, arrow]))).toEqual(['columns']);
    expect(paths(board([{ kind: 'icon', header: '' }]))).toEqual(['columns.0.kind']);
    expect(paths(board([{ kind: 'text', header: 'x'.repeat(41) }]))).toEqual(['columns.0.header']);
    expect(ok(board([{ kind: 'text', header: 'x'.repeat(40) }]))).toBe(true);
    expect(paths(board([{ kind: 'text', header: '', width: 2 }]))).toEqual(['columns.0']);
  });

  it('takes at most 100 rows, each with one cell per column', () => {
    const rows = (n: number) => Array.from({ length: n }, (_, i) => [String(i), `Tenant ${i}`]);
    expect(ok({ ...BOARD, rows: [] })).toBe(true);
    expect(ok({ ...BOARD, rows: rows(100) })).toBe(true);
    expect(paths({ ...BOARD, rows: rows(101) })).toEqual(['rows']);
    expect(paths({ ...BOARD, rows: [...rows(3), ['4']] })).toEqual(['rows.3']);
    expect(paths({ ...BOARD, rows: [...rows(3), ['4', 'Acme', 'extra']] })).toEqual(['rows.3']);
    const four = DirectorySettingsSchema.safeParse({ ...BOARD, rows: [['1', '2', '3', '4']] });
    expect(four.error?.issues).toMatchObject([
      { path: ['rows', 0], message: 'each row needs 2 cells, one per column' },
    ]);
    expect(paths({ ...BOARD, rows: [['1', 2]] })).toEqual(['rows.0.1']);
  });

  it('points at the cell of a refused text cell', () => {
    const at = (cell: string) => paths({ ...BOARD, rows: [...BOARD.rows, ['5', cell]] });
    expect(ok({ ...BOARD, rows: [['', 'x'.repeat(80)]] })).toBe(true);
    expect(at('x'.repeat(81))).toEqual(['rows.3.1']);
    expect(at('Acme\nLegal')).toEqual(['rows.3.1']);
    expect(at('Acme\tLegal')).toEqual(['rows.3.1']);
    expect(at('\ud800')).toEqual(['rows.3.1']);
  });

  it('takes the seven arrows in an arrow cell, and points at any other value', () => {
    expect(DIRECTORY_ARROWS).toEqual([
      'none',
      'left',
      'right',
      'up',
      'down',
      'up-left',
      'up-right',
    ]);
    const rows = DIRECTORY_ARROWS.map((arrow) => [arrow, '1', 'Acme']);
    expect(ok({ ...ARROW_BOARD, rows })).toBe(true);
    for (const bad of ['', 'down-left', 'Left', '←']) {
      expect(paths({ ...ARROW_BOARD, rows: [...rows, [bad, '1', 'Acme']] }), bad).toEqual([
        'rows.7.0',
      ]);
    }
    // A text column takes an arrow's word as text.
    expect(ok({ ...BOARD, rows: [['left', 'up']] })).toBe(true);
  });

  it('takes the three sorts', () => {
    for (const sort of ['manual', 'a-z', 'level']) expect(ok({ ...BOARD, sort })).toBe(true);
    expect(paths({ ...BOARD, sort: 'z-a' })).toEqual(['sort']);
  });

  it('takes the seven colours as lower-case hex', () => {
    const colours = [
      'textColour',
      'backgroundColour',
      'titleBarColour',
      'titleTextColour',
      'headerRowColour',
      'headerTextColour',
      'rowStripeColour',
    ];
    for (const key of colours) {
      expect(paths({ ...BOARD, [key]: '#FFFFFF' }), key).toEqual([key]);
      expect(paths({ ...BOARD, [key]: 'white' }), key).toEqual([key]);
    }
  });

  it('takes auto or 5 to 40 row slots', () => {
    for (const rowSlots of ['auto', 5, 40]) expect(ok({ ...BOARD, rowSlots })).toBe(true);
    for (const rowSlots of [4, 41, 10.5, '10', 'fixed']) {
      expect(paths({ ...BOARD, rowSlots }), String(rowSlots)).toEqual(['rowSlots']);
    }
  });

  it('takes auto or a fixed text size step, each a share of the slot that leaves a gap', () => {
    expect(Object.keys(DIRECTORY_TEXT_SIZE_SHARES)).toEqual(['small', 'medium', 'large']);
    for (const textSize of ['auto', 'small', 'medium', 'large']) {
      expect(ok({ ...BOARD, textSize })).toBe(true);
    }
    for (const textSize of ['huge', 0.5, '']) {
      expect(paths({ ...BOARD, textSize }), String(textSize)).toEqual(['textSize']);
    }
    // At the renderer's line height of 1.15, every step's line fits inside its slot.
    for (const share of Object.values(DIRECTORY_TEXT_SIZE_SHARES)) {
      expect(share * 1.15).toBeLessThan(1);
    }
  });

  it('takes 5 to 60 whole seconds a page', () => {
    for (const pageSeconds of [5, 60]) expect(ok({ ...BOARD, pageSeconds })).toBe(true);
    for (const pageSeconds of [4, 61, 7.5, '10']) {
      expect(paths({ ...BOARD, pageSeconds }), String(pageSeconds)).toEqual(['pageSeconds']);
    }
  });
});

describe('DirectorySettingsSchema: the byte limit', () => {
  const LIMIT = DIRECTORY_SETTINGS_MAX_BYTES;
  const twoColumns = [
    { kind: 'text', header: '' },
    { kind: 'text', header: '' },
  ];

  it('leaves 2 KiB of the database check of 32 KiB for jsonb overhead', () => {
    expect(LIMIT).toBe(32768 - 2048);
  });

  it('accepts the largest board in ASCII', () => {
    const board = {
      ...ARROW_BOARD,
      title: 't'.repeat(80),
      columns: ARROW_BOARD.columns.map((c) => ({ ...c, header: 'h'.repeat(40) })),
      rows: Array.from({ length: 100 }, () => ['up-right', 'x'.repeat(80), 'y'.repeat(80)]),
    };
    expect(ok(board)).toBe(true);
  });

  it('counts the UTF-8 bytes of the text, not its characters', () => {
    // 100 rows of two cells of 80 '€' (one UTF-16 unit, three bytes): 16,000 units but 48,000
    // bytes. Of 40 '😀' (two units, four bytes): 16,000 units but 32,000 bytes.
    for (const cell of ['€'.repeat(80), '😀'.repeat(40)]) {
      const rows = Array.from({ length: 100 }, () => [cell, cell]);
      expect(paths({ ...BOARD, columns: twoColumns, rows }), cell[0]).toEqual(['rows']);
    }
  });

  // Each fill takes 80 UTF-16 units a cell, in `n` rows of two cells, 28,800 bytes of text in all:
  // 'é' is one unit and two bytes, '€' one unit and three bytes, '😀' two units and four bytes.
  it.each([
    ['é', 2, 90],
    ['€', 3, 60],
    ['😀', 2, 90],
  ])(
    'accepts settings of exactly the limit and refuses one byte more, with %s',
    (fill, perUnit, n) => {
      // The fill's rows, then rows of ASCII and then the title fill the rest.
      const cell = fill.repeat(80 / fill.length);
      const board = (title: string, ascii: string[][]) => ({
        ...BOARD,
        title,
        columns: twoColumns,
        rows: [...Array.from({ length: n }, () => [cell, cell]), ...ascii],
      });
      // The JSON's length plus the bytes of each unit of the fill beyond its first.
      const size = (b: object) => JSON.stringify(b).length + n * 2 * 80 * (perUnit - 1);
      const full = ['x'.repeat(80), 'y'.repeat(80)];
      const ascii: string[][] = [];
      while (size(board('', [...ascii, full])) <= LIMIT) ascii.push(full);
      let room = LIMIT - size(board('', ascii));
      // A row of two empty cells adds 8 bytes: ,["",""]
      if (room >= 8) {
        const n = room - 8;
        ascii.push(['x'.repeat(Math.min(80, n)), 'y'.repeat(Math.max(0, n - 80))]);
        room = 0;
      }
      const exact = board('t'.repeat(room), ascii);
      expect(size(exact)).toBe(LIMIT);
      expect(ok(exact)).toBe(true);
      expect(paths(board('t'.repeat(room + 1), ascii))).toEqual(['rows']);
    },
  );
});
