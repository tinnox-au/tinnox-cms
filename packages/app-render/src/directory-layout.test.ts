// The Directory app's layout arithmetic (docs/portal-v2/directory-app-plan.md sections 4.1 to
// 4.3), against a fake measure: every character is half an em wide.
import { describe, expect, it } from 'vitest';
import { directoryPage, layoutDirectory, type DirectoryInput } from './directory-layout.ts';

const measure = (text: string, px: number): number => text.length * 0.5 * px;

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

const SQUARE = { width: 1000, height: 1000 }; // inner box 920 x 920, floor 25 px
const WIDE = { width: 4000, height: 1000 }; // inner box 3920 x 920
const PORTRAIT = { width: 1080, height: 1920 }; // inner box 994 x 1834, floor 27 px

describe('layoutDirectory: the boxes (section 4.1)', () => {
  it('pads by 4% of the short side, then header and row slots share the height evenly', () => {
    const layout = layoutDirectory(directory(), { width: 1000, height: 2000 }, measure);
    expect(layout.padding).toBe(40);
    expect(layout.width).toBe(920);
    expect(layout.title).toBeNull();
    // 1920 px over the header and three rows.
    expect(layout.slotHeight).toBe(480);
    expect(layout.slotCount).toBe(3);
  });

  it('gives a title a bar of its own', () => {
    const layout = layoutDirectory(
      directory({ title: 'CARLOW' }),
      { width: 1000, height: 2000 },
      measure,
    );
    expect(layout.slotHeight).toBe(384); // 1920 / 5
    expect(layout.title).not.toBeNull();
  });

  it('draws the fixed number of slots, the empty ones included, and does not page', () => {
    const layout = layoutDirectory(
      directory({ title: 'CARLOW', rowSlots: 26, rows: rows(21) }),
      PORTRAIT,
      measure,
    );
    expect(layout.padding).toBe(43);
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
    expect(layout.rows[2]).toEqual({ size: 25, cut: true });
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
    expect(long.title).toEqual({ size: 25, cut: true });
    expect(long.overflow).toBe(true);
  });
});

describe('layoutDirectory: the floor and the pages (decisions Q5 a and Q6 a)', () => {
  it('never goes under one fortieth of the short side', () => {
    const layout = layoutDirectory(directory({ rows: [['1', 'x'.repeat(80)]] }), PORTRAIT, measure);
    expect(layout.size).toBe(27);
    expect(layout.rows).toEqual([{ size: 27, cut: true }]);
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
