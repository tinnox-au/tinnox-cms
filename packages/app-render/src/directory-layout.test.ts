// The Directory app's layout arithmetic (docs/portal-v2/directory-app-plan.md sections 4.1 to
// 4.3), against a fake measure: every character is half an em wide.
import { describe, expect, it } from 'vitest';
import { directoryPage, layoutDirectory, type DirectoryInput } from './directory-layout.ts';

const measure = (texts: readonly string[], sizes: readonly number[]): number[] =>
  texts.map((text, i) => text.length * 0.5 * (sizes[i] ?? 0));

/** The fake measure, with each call's texts and sizes kept. */
function recorder() {
  const calls: { texts: readonly string[]; sizes: readonly number[] }[] = [];
  const record = (texts: readonly string[], sizes: readonly number[]): number[] => {
    calls.push({ texts, sizes });
    return measure(texts, sizes);
  };
  return { calls, record };
}

const LEVELS: DirectoryInput['columns'] = [
  { kind: 'text', header: 'LVL' },
  { kind: 'text', header: 'TENANTS' },
];

function directory(over: Partial<DirectoryInput> = {}): DirectoryInput {
  return {
    title: '',
    columns: LEVELS,
    rows: [
      ['1', 'Acme'],
      ['2', 'Birch'],
      ['12', 'Cedar'],
    ],
    rowSlots: 'auto',
    textSize: 'auto',
    ...over,
  };
}

const rows = (count: number): string[][] =>
  Array.from({ length: count }, (_, i) => [String(i + 1), 'Tenant']);

// The boxes inside the root's padding of 4% of its short side.
const SQUARE = { width: 920, height: 920, short: 1000 }; // root 1000 x 1000, floor 25 px
const WIDE = { width: 3920, height: 920, short: 1000 }; // root 4000 x 1000
const TALL = { width: 920, height: 1920, short: 1000 }; // root 1000 x 2000
const PORTRAIT = { width: 994, height: 1834, short: 1080 }; // root 1080 x 1920, floor 27 px

describe('layoutDirectory: the boxes (section 4.1)', () => {
  it('shares the height evenly between the header and the row slots', () => {
    const layout = layoutDirectory(directory(), TALL, measure);
    expect(layout.title).toBeNull();
    // 1920 px over the header and three rows.
    expect(layout.slotHeight).toBe(480);
    expect(layout.slotCount).toBe(3);
  });

  it('gives a title a bar of its own', () => {
    const layout = layoutDirectory(directory({ title: 'CARLOW' }), TALL, measure);
    expect(layout.slotHeight).toBe(384); // 1920 / 5
    expect(layout.title).not.toBeNull();
  });

  it('draws the fixed number of slots, the empty ones included, and does not page', () => {
    const layout = layoutDirectory(
      directory({ title: 'CARLOW', rowSlots: 26, rows: rows(21) }),
      PORTRAIT,
      measure,
    );
    expect(layout.slotCount).toBe(26);
    expect(layout.slotHeight).toBeCloseTo(1834 / 28, 9);
    expect(layout.pageCount).toBe(1);
    expect(layout.rows).toHaveLength(21);
    expect(layout.overflow).toBe(false);
  });

  it('draws one empty slot for no rows', () => {
    const layout = layoutDirectory(directory({ rows: [] }), SQUARE, measure);
    expect(layout.slotCount).toBe(1);
    expect(layout.slotHeight).toBe(460);
    expect(layout.pageCount).toBe(1);
    expect(layout.rows).toEqual([]);
    expect(layout.size).toBeGreaterThan(0);
    expect(layout.overflow).toBe(false);
  });

  it('gives rows of empty cells their slots, sized by the headers alone', () => {
    const empty = [
      ['', ''],
      ['', ''],
    ];
    const layout = layoutDirectory(directory({ rows: empty }), SQUARE, measure);
    expect(layout.slotCount).toBe(2);
    expect(layout.pageCount).toBe(1);
    // As the three named rows: 'LVL' and 'TENANTS' with 2 em of padding in 920 px.
    expect(layout.size).toBeLessThanOrEqual(920 / 7);
    expect(layout.size).toBeGreaterThan(920 / 7 - 0.3);
    expect(layout.rows).toEqual([
      { size: layout.size, cut: false },
      { size: layout.size, cut: false },
    ]);
    expect(layout.overflow).toBe(false);

    // No header text either: the text is as tall as a slot allows (three bands of 920 / 3 px).
    const bare = layoutDirectory(
      directory({ rows: empty, columns: LEVELS.map((c) => ({ ...c, header: '' })) }),
      SQUARE,
      measure,
    );
    expect(bare.size).toBeCloseTo(920 / 3 / 1.15, 9);
    expect(bare.overflow).toBe(false);
  });
});

describe('layoutDirectory: one text size (section 4.2)', () => {
  it('is as tall as a slot allows when the columns have room', () => {
    // Four bands of 230 px, so 200 px text at the line height of 1.15.
    const layout = layoutDirectory(directory(), WIDE, measure);
    expect(layout.size).toBeCloseTo(200, 9);
    // 'LVL' is 300 px wide at 200 px, plus half an em each side; the last text column takes the rest.
    expect(layout.columns[0]).toBeCloseTo(500, 9);
    expect(layout.columns[1]).toBeCloseTo(3420, 9);
    expect(layout.rows).toEqual([
      { size: layout.size, cut: false },
      { size: layout.size, cut: false },
      { size: layout.size, cut: false },
    ]);
    expect(layout.overflow).toBe(false);
  });

  it('is as wide as the longest cell of every column allows', () => {
    // 'LVL' and 'TENANTS' are the longest: (3 + 7) / 2 em of text and 2 em of padding in 920 px.
    const layout = layoutDirectory(directory(), SQUARE, measure);
    expect(layout.size).toBeLessThanOrEqual(920 / 7);
    expect(layout.size).toBeGreaterThan(920 / 7 - 0.2);
    expect(layout.columns[0]! + layout.columns[1]!).toBeCloseTo(920, 9);
    expect(layout.overflow).toBe(false);
  });

  it('counts a row cell longer than its header', () => {
    const layout = layoutDirectory(
      directory({ rows: [['1', 'A much longer tenant name']] }),
      SQUARE,
      measure,
    );
    // 3 and 25 characters: 14 em of text and 2 em of padding. The search's step from 400 px is 0.37 px.
    expect(layout.size).toBeLessThanOrEqual(920 / 16);
    expect(layout.size).toBeGreaterThan(920 / 16 - 0.4);
  });

  it('gives an arrow column one em, and measures none of its cells', () => {
    const layout = layoutDirectory(
      directory({
        columns: [{ kind: 'arrow', header: '' }, ...LEVELS],
        rows: [['up-right', '1', 'Acme']],
      }),
      WIDE,
      measure,
    );
    // Two bands of 460 px: 400 px text. The arrow is 1 em and the padding 1 em.
    expect(layout.size).toBeCloseTo(400, 9);
    expect(layout.columns[0]).toBeCloseTo(800, 9);
    expect(layout.columns[1]).toBeCloseTo(1000, 9);
    expect(layout.columns[2]).toBeCloseTo(2120, 9);
  });

  it('measures each text once per size, and a long name alone at the sizes of its own search', () => {
    const { calls, record } = recorder();
    const long = 'x'.repeat(60);
    const layout = layoutDirectory(
      directory({
        textSize: 0.5,
        rows: [
          ['1', 'Acme'],
          ['2', long],
          ['3', 'Birch'],
        ],
      }),
      SQUARE,
      record,
    );
    expect(layout.rows[1]!.size).toBeLessThan(layout.size);
    const pairs = calls.flatMap(({ texts, sizes }) =>
      texts.map((text, i) => `${String(sizes[i])} ${text}`),
    );
    expect(new Set(pairs).size).toBe(pairs.length);
    // After the first size, the name's own search measures nothing else.
    const after = calls.filter(
      (call) => !call.sizes.includes(layout.size) && call.texts.includes(long),
    );
    expect(after.length).toBeGreaterThan(0);
    for (const call of after) expect(call.texts).toEqual([long]);
  });

  it('measures every text the table needs in one call per size, and no arrow', () => {
    const { calls, record } = recorder();
    layoutDirectory(
      directory({
        title: 'CARLOW',
        columns: [{ kind: 'arrow', header: '' }, ...LEVELS],
        rows: [
          ['left', '1', 'Acme'],
          ['right', '1', 'Birch'],
        ],
      }),
      SQUARE,
      record,
    );
    // The table's search: every text at each size, in one call; the title's own search: the title.
    const table = calls.filter((call) => call.texts.length > 1);
    expect(table.length).toBeGreaterThan(0);
    expect(new Set(table.map((call) => call.sizes[0])).size).toBe(table.length);
    for (const { texts, sizes } of table) {
      expect(new Set(sizes).size).toBe(1);
      expect([...texts].sort()).toEqual(
        ['', '1 / 1', '1', 'Acme', 'Birch', 'CARLOW', 'LVL', 'TENANTS'].sort(),
      );
    }
    for (const { texts } of calls.filter((call) => call.texts.length === 1)) {
      expect(texts).toEqual(['CARLOW']);
    }
  });

  it('takes a fixed text size as a share of the slot height, with no search', () => {
    const layout = layoutDirectory(directory({ textSize: 0.5 }), SQUARE, measure);
    expect(layout.size).toBe(115); // half of a 230 px slot
    expect(layout.columns[0]).toBeCloseTo(287.5, 9);
    expect(layout.columns[1]).toBeCloseTo(632.5, 9);
    expect(layout.overflow).toBe(false);
  });

  it('shrinks a name too long for a fixed size on its own, to the floor, then cuts it', () => {
    const layout = layoutDirectory(
      directory({
        textSize: 0.5,
        rows: [
          ['1', 'Acme'],
          ['2', 'x'.repeat(20)],
          ['3', 'x'.repeat(50)],
        ],
      }),
      SQUARE,
      measure,
    );
    expect(layout.size).toBe(115);
    expect(layout.rows[0]).toEqual({ size: 115, cut: false });
    // The wide column holds 632.5 - 115 = 517.5 px of text: 20 characters at 51.75 px.
    expect(layout.rows[1]!.cut).toBe(false);
    expect(layout.rows[1]!.size).toBeLessThanOrEqual(51.75);
    expect(layout.rows[1]!.size).toBeGreaterThan(51.6);
    // 50 characters would need 20.7 px, under the floor.
    // At the floor 41 characters fit in 517.5 px: 40 and the ellipsis.
    expect(layout.rows[2]).toEqual({ size: 25, cut: true, text: `${'x'.repeat(40)}…` });
    expect(layout.overflow).toBe(true);
  });

  it('shrinks the wide header too long for a fixed size on its own, then cuts it', () => {
    const headed = (header: string): DirectoryInput =>
      directory({
        textSize: 0.5,
        columns: [
          { kind: 'text', header: 'LVL' },
          { kind: 'text', header },
        ],
      });
    const fits = layoutDirectory(headed('TENANTS'), SQUARE, measure);
    expect(fits.header).toEqual({ size: 115, cut: false });
    // The wide column holds 517.5 px of text: 16 characters at 64.7 px.
    const shrunk = layoutDirectory(headed('TENANTS - A to Z'), SQUARE, measure);
    expect(shrunk.header.cut).toBe(false);
    expect(shrunk.header.size).toBeLessThanOrEqual(517.5 / 8);
    expect(shrunk.header.size).toBeGreaterThan(517.5 / 8 - 0.1);
    expect(shrunk.overflow).toBe(false);
    // 40 characters at the floor of 25 px need 500 px, 42 need 525.
    expect(layoutDirectory(headed('x'.repeat(40)), SQUARE, measure).header.cut).toBe(false);
    const cut = layoutDirectory(headed('x'.repeat(42)), SQUARE, measure);
    expect(cut.header).toEqual({ size: 25, cut: true, text: `${'x'.repeat(40)}…` });
    expect(cut.overflow).toBe(true);
  });

  it('reports a wide header cut when the search stops at the floor', () => {
    // 1.5 + 1 em for 'LVL' and 20 + 1 em for the header: 587.5 px at the floor, in 500 px.
    const layout = layoutDirectory(
      directory({ columns: [LEVELS[0]!, { kind: 'text', header: 'x'.repeat(40) }] }),
      { width: 500, height: 920, short: 1000 },
      measure,
    );
    expect(layout.size).toBe(25);
    // 437.5 px of column less 1 em of padding hold 33 characters: 32 and the ellipsis.
    expect(layout.header).toEqual({ size: 25, cut: true, text: `${'x'.repeat(32)}…` });
    expect(layout.rows.every((row) => !row.cut)).toBe(true);
    expect(layout.overflow).toBe(true);
  });

  it('fits the title to its bar on its own', () => {
    const layout = layoutDirectory(
      directory({ title: 'CARLOW HOUSE | 289 FLINDERS LANE' }),
      SQUARE,
      measure,
    );
    // 32 characters and 1 em of padding in 920 px.
    expect(layout.title!.cut).toBe(false);
    expect(layout.title!.size).toBeLessThanOrEqual(920 / 17);
    expect(layout.title!.size).toBeGreaterThan(920 / 17 - 0.2);
    expect(layout.overflow).toBe(false);

    const long = layoutDirectory(directory({ title: 'x'.repeat(80) }), SQUARE, measure);
    // 895 px hold 71 characters: 70 and the ellipsis.
    expect(long.title).toEqual({ size: 25, cut: true, text: `${'x'.repeat(70)}…` });
    expect(long.overflow).toBe(true);
  });
});

describe('layoutDirectory: the cut text', () => {
  const cutRow = (name: string, m = measure) =>
    layoutDirectory(directory({ textSize: 0.5, rowSlots: 3, rows: [['1', name]] }), SQUARE, m)
      .rows[0]!;
  const cutText = (name: string, m = measure): string | null => {
    const fit = cutRow(name, m);
    return fit.cut ? fit.text : null;
  };

  it('is the longest start that fits with an ellipsis, without the spaces before it', () => {
    // 517.5 px at the floor of 25 px hold 41 characters.
    expect(cutText(`${'x'.repeat(39)} ${'y'.repeat(20)}`)).toBe(`${'x'.repeat(39)}…`);
  });

  it('cuts whole graphemes', () => {
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
    const graphemeMeasure = (texts: readonly string[], sizes: readonly number[]): number[] =>
      texts.map(
        (text, i) => [...new Intl.Segmenter().segment(text)].length * 0.5 * (sizes[i] ?? 0),
      );
    expect(cutText(`${'x'.repeat(40)}${family.repeat(5)}`, graphemeMeasure)).toBe(
      `${'x'.repeat(40)}…`,
    );
    expect(cutText(`${'x'.repeat(39)}${family.repeat(5)}`, graphemeMeasure)).toBe(
      `${'x'.repeat(39)}${family}…`,
    );
  });

  it('cuts by code point where there is no Intl.Segmenter', () => {
    const segmenter = Intl.Segmenter;
    Reflect.deleteProperty(Intl, 'Segmenter');
    try {
      expect(cutText('x'.repeat(50))).toBe(`${'x'.repeat(40)}…`);
    } finally {
      Object.defineProperty(Intl, 'Segmenter', {
        value: segmenter,
        writable: true,
        configurable: true,
      });
    }
  });

  it('gets an ellipsis when it is too long by under a pixel', () => {
    // 41 characters are 512.5 px; 0.3 px more than the 517.5 px of room for this name alone.
    const name = 'x'.repeat(42);
    const row = cutRow(name, (texts, sizes) =>
      texts.map((text, i) =>
        text === name && sizes[i] === 25 ? 517.8 : text.length * 0.5 * (sizes[i] ?? 0),
      ),
    );
    expect(row).toEqual({ size: 25, cut: true, text: `${'x'.repeat(40)}…` });
  });

  it('searches every cut text together, one measure call per step', () => {
    const { calls, record } = recorder();
    const names = Array.from(
      { length: 100 },
      (_, i) => `${String(i).padStart(3, '0')}${'x'.repeat(77)}`,
    );
    const layout = layoutDirectory(
      directory({ textSize: 0.5, rowSlots: 10, rows: names.map((name, i) => [String(i), name]) }),
      SQUARE,
      record,
    );
    expect(layout.rows.every((row) => row.cut)).toBe(true);
    const cutting = calls.filter((call) => call.texts.some((text) => text.endsWith('…')));
    // 80 graphemes: at most 7 halvings, each one call with every row still being searched.
    expect(cutting.length).toBeLessThanOrEqual(7);
    expect(cutting[0]!.texts).toHaveLength(100);
  });

  it('shrinks every long name in one search, one measure call per step', () => {
    const { calls, record } = recorder();
    // 23 to 37 characters: each shrinks to its own size, all above the floor.
    const names = Array.from(
      { length: 100 },
      (_, i) => `${String(i).padStart(3, '0')}${'x'.repeat(20 + (i % 15))}`,
    );
    const layout = layoutDirectory(
      directory({
        textSize: 0.5,
        rowSlots: 3,
        // No wide header: the page marker leaves it no room.
        columns: [LEVELS[0]!, { kind: 'text', header: '' }],
        rows: names.map((name, i) => [String(i), name]),
      }),
      SQUARE,
      record,
    );
    expect(layout.rows.every((row) => !row.cut && row.size < layout.size)).toBe(true);
    // The table at its one size, then ten halvings with every name: not ten calls a name.
    expect(calls).toHaveLength(11);
    for (const call of calls.slice(1)) expect(call.texts).toHaveLength(100);
  });

  it('never cuts an empty name or header, however little room the wide column has', () => {
    // 'LVL' cells of 13 characters take 862.5 of 920 px at 115 px: 57.5 px, under 1 em of
    // padding, are left for the wide column.
    const layout = layoutDirectory(
      directory({
        textSize: 0.5,
        rowSlots: 3,
        columns: [LEVELS[0]!, { kind: 'text', header: '' }],
        rows: [
          ['x'.repeat(13), ''],
          ['1', '   '],
        ],
      }),
      SQUARE,
      measure,
    );
    expect(layout.size).toBe(115);
    // Spaces alone are empty too.
    expect(layout.rows).toEqual([
      { size: 115, cut: false },
      { size: 115, cut: false },
    ]);
    expect(layout.header).toEqual({ size: 115, cut: false });
    expect(layout.overflow).toBe(false);

    // Beside a page marker wider than the column, too; the marker itself does not fit.
    const paged = layoutDirectory(
      directory({
        textSize: 0.5,
        rowSlots: 1,
        columns: [LEVELS[0]!, { kind: 'text', header: '' }],
        rows: [
          ['1', 'Acme'],
          ['2', 'Birch'],
        ],
      }),
      SQUARE,
      measure,
    );
    expect(paged.marker).toBeGreaterThan(paged.columns[1]!);
    expect(paged.header.cut).toBe(false);
    expect(paged.overflow).toBe(true);
  });
});

describe('layoutDirectory: the floor and the pages (decisions Q5 a and Q6 a)', () => {
  it('never goes under one fortieth of the short side', () => {
    const layout = layoutDirectory(directory({ rows: [['1', 'x'.repeat(80)]] }), PORTRAIT, measure);
    expect(layout.size).toBe(27);
    // 994 - 67.5 px of column less 1 em hold 66 characters at 27 px: 65 and the ellipsis.
    expect(layout.rows).toEqual([{ size: 27, cut: true, text: `${'x'.repeat(65)}…` }]);
    expect(layout.overflow).toBe(true);
  });

  it('keeps one page while the rows fit at the floor', () => {
    // 1834 px hold 59 lines of 27 px x 1.15: the header and 58 rows.
    const layout = layoutDirectory(directory({ rows: rows(58) }), PORTRAIT, measure);
    expect(layout.pageCount).toBe(1);
    expect(layout.slotCount).toBe(58);
    expect(layout.size).toBeGreaterThanOrEqual(27);
    expect(layout.overflow).toBe(false);
  });

  it('splits the rows into pages of as many as fit at the floor', () => {
    const layout = layoutDirectory(directory({ rows: rows(59) }), PORTRAIT, measure);
    expect(layout.slotCount).toBe(58);
    expect(layout.pageCount).toBe(2);
    expect(layout.rows).toHaveLength(59);
    expect(layout.size).toBeGreaterThanOrEqual(27);
    expect(layout.overflow).toBe(false);
  });

  it('keeps room for the page marker beside the wide header', () => {
    expect(layoutDirectory(directory(), SQUARE, measure).marker).toBe(0);
    // Three pages of five rows in six bands of 920 / 6 px. '3 / 3' is 2.5 em, and 1 em of padding.
    const paged = directory({ rowSlots: 5, rows: rows(12) });
    const auto = layoutDirectory(paged, SQUARE, measure);
    // 1.5 + 1 em for 'LVL', and 3.5 + 3.5 + 1 em for 'TENANTS' with the marker: 10.5 em in 920 px.
    expect(auto.size).toBeLessThanOrEqual(920 / 10.5);
    expect(auto.size).toBeGreaterThan(920 / 10.5 - 0.2);
    expect(auto.marker).toBeCloseTo(3.5 * auto.size, 9);
    expect(auto.header).toEqual({ size: auto.size, cut: false });

    // Fixed at 0.3 of the slot, 46 px: the marker takes 161 px of the wide column's 759 px of
    // text, so a 28-character header (644 px) no longer fits at that size.
    const fixed = layoutDirectory(
      { ...paged, textSize: 0.3, columns: [LEVELS[0]!, { kind: 'text', header: 'x'.repeat(28) }] },
      SQUARE,
      measure,
    );
    expect(fixed.size).toBeCloseTo(46, 9);
    expect(fixed.marker).toBeCloseTo(161, 9);
    expect(fixed.header.cut).toBe(false);
    expect(fixed.header.size).toBeLessThanOrEqual(598 / 14);
    expect(fixed.header.size).toBeGreaterThan(598 / 14 - 0.1);
  });

  it('leaves room for the title bar when it pages', () => {
    const layout = layoutDirectory(
      directory({ title: 'CARLOW', rows: rows(120) }),
      PORTRAIT,
      measure,
    );
    expect(layout.slotCount).toBe(57);
    expect(layout.pageCount).toBe(3);
  });

  it('pages a fixed slot count only when there are more rows than slots', () => {
    const more = layoutDirectory(directory({ rowSlots: 5, rows: rows(12) }), SQUARE, measure);
    expect(more.slotCount).toBe(5);
    expect(more.pageCount).toBe(3);
    // 40 slots of 22 px cannot hold the floor's 28.75 px line: reported, not paged.
    const small = layoutDirectory(directory({ rowSlots: 40 }), SQUARE, measure);
    expect(small.slotCount).toBe(40);
    expect(small.pageCount).toBe(1);
    expect(small.size).toBe(25);
    expect(small.overflow).toBe(true);
  });
});

describe('directoryPage', () => {
  it('takes the page from the clock, so two zones turn together and a new turn carries on', () => {
    expect(directoryPage(3, 10, 0)).toBe(0);
    expect(directoryPage(3, 10, 9_999)).toBe(0);
    expect(directoryPage(3, 10, 10_000)).toBe(1);
    expect(directoryPage(3, 10, 25_000)).toBe(2);
    expect(directoryPage(3, 10, 30_000)).toBe(0);
    // A present-day clock: 179,807,040 whole periods of 10 s, a multiple of 3.
    expect(directoryPage(3, 10, 1_798_070_407_000)).toBe(0);
    expect(directoryPage(3, 10, 1_798_070_417_000)).toBe(1);
  });

  it('shows the first page when there is only one', () => {
    expect(directoryPage(1, 10, 123_456)).toBe(0);
  });

  it("shows the preview's chosen page, or the last one when it is past the end", () => {
    expect(directoryPage(3, 10, 0, 2)).toBe(2);
    expect(directoryPage(3, 10, 10_000, 0)).toBe(0);
    expect(directoryPage(2, 10, 0, 5)).toBe(1);
  });
});
