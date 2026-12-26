// The kiosk's layout as arithmetic (CMS-118; docs/wayfinding-kiosk-design.md section 7), at every
// panel of the note's tables. The expected figures are the note's own, or worked out by hand from
// them in the comment beside them.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  KIOSK,
  kioskLayout,
  placeCode,
  stepPages,
  wayfindingKioskFits,
  type KioskBox,
  type KioskLayout,
  type KioskRect,
} from './wayfinding-kiosk-layout.ts';

/** A 16:9 panel that the map fills: its diagonal in inches and its pixels across the long side. */
function panel(inches: number, pixels: number, portrait: boolean): KioskBox {
  const long = (inches * 25.4 * 16) / Math.hypot(16, 9);
  const short = (long * 9) / 16;
  const [widthMm, heightMm] = portrait ? [short, long] : [long, short];
  return { widthMm, heightMm, pxPerMm: pixels / long, panelHeightMm: heightMm, boxAboveEdgeMm: 0 };
}

function laid(box: KioskBox): KioskLayout {
  const layout = kioskLayout(box);
  if (layout === null) throw new Error('no session fits');
  return layout;
}

const SUPPORTED: readonly [name: string, box: KioskBox][] = [
  ['15.6 in portrait', panel(15.6, 1920, true)],
  ['21.5 in portrait', panel(21.5, 1920, true)],
  ['24 in portrait', panel(24, 1920, true)],
  ['32 in portrait, 1080', panel(32, 1920, true)],
  ['32 in portrait, 2160', panel(32, 3840, true)],
  ['43 in portrait', panel(43, 1920, true)],
  ['55 in portrait', panel(55, 3840, true)],
  ['21.5 in landscape', panel(21.5, 1920, false)],
  ['24 in landscape', panel(24, 1920, false)],
  ['32 in landscape, 1080', panel(32, 1920, false)],
  ['32 in landscape, 2160', panel(32, 3840, false)],
  ['43 in landscape', panel(43, 1920, false)],
  ['55 in landscape', panel(55, 3840, false)],
];

describe('kioskLayout: the panels of the note', () => {
  it.each(SUPPORTED)('%s: every control at its size, low enough, beside a map', (_, box) => {
    const layout = laid(box);
    const { controls, map, sizes } = layout;
    expect(sizes.key).toBeGreaterThanOrEqual(15);
    expect(sizes.key * box.pxPerMm).toBeGreaterThanOrEqual(44 - 1e-9);
    expect(sizes.control).toBeGreaterThanOrEqual(20);
    expect(controls.w).toBeLessThanOrEqual(600);
    // Ten keys and nine gaps of 3.2 mm fit across, with an edge left over.
    expect(10 * sizes.key + 9 * 3.2).toBeLessThan(controls.w);
    // The lowest 300 mm of the panel, or 250 of a panel under 350 mm tall (section 6.3).
    const top = box.heightMm - controls.y;
    expect(top).toBeLessThanOrEqual(box.heightMm < 350 ? 250 : 300);
    // 230 mm with small keys, 246 with large ones (section 7.6). On the 43 inch panel at 1920
    // pixels the least of 44 pixels adds 2.8 mm to each row of keys and 1.8 to two controls.
    expect(controls.h).toBeGreaterThanOrEqual(229.6 - 1e-9);
    expect(controls.h).toBeLessThanOrEqual(260.6);
    // The map keeps its room and shares none with the controls.
    expect(map.w).toBeGreaterThanOrEqual(190);
    expect(map.h).toBeGreaterThanOrEqual(110);
    expect(map.x + map.w <= controls.x + 1e-9 || map.y + map.h <= controls.y + 1e-9).toBe(true);
  });

  it('has small keys on the 15.6 inch panel alone, and 44 pixels as the least', () => {
    const keys = SUPPORTED.map(([, box]) => Math.round(laid(box).sizes.key * 10) / 10);
    // 43 in at 1920 pixels has 2.02 of them in a millimetre: 44 are 21.8 mm.
    expect(keys).toEqual([15, 19, 19, 19, 19, 21.8, 19, 19, 19, 19, 19, 21.8, 19]);
  });

  it.each(SUPPORTED)('%s: a capital is 7.5 mm in whole pixels, and not a pixel more', (_, box) => {
    // Linux draws a letter's height in whole pixels: 7.5 mm are 20.3 on 32 inches at 1920 pixels,
    // and 20 of them only 7.38 mm. Liberation Sans's capitals are 1409 of the font's 2048 units.
    const pixels = (laid(box).sizes.font * box.pxPerMm * 1409) / 2048;
    expect(Math.round(pixels) / box.pxPerMm).toBeGreaterThanOrEqual(7.5);
    expect((pixels - 1) / box.pxPerMm).toBeLessThan(7.5);
  });

  it('puts the map above the controls in portrait and beside them in landscape', () => {
    for (const [name, box] of SUPPORTED) {
      const { controls, map } = laid(box);
      if (name.includes('portrait')) {
        expect(map.w, name).toBe(box.widthMm);
        expect(controls.x + controls.w / 2, name).toBeCloseTo(box.widthMm / 2);
      } else {
        expect(map.h, name).toBe(box.heightMm);
        expect(controls.x + controls.w, name).toBeCloseTo(box.widthMm);
      }
    }
  });

  it('starts the controls 45 mm above the lower edge from a panel of 350 mm, lower when tall ones need it', () => {
    const lift = ([, box]: (typeof SUPPORTED)[number]) => {
      const { controls } = laid(box);
      return Math.round(box.heightMm - controls.y - controls.h);
    };
    // 43 in: the keys of 44 pixels make the controls 260.5 mm tall, so 40 is what 300 leaves.
    expect(SUPPORTED.map(lift)).toEqual([0, 45, 45, 45, 45, 40, 45, 0, 0, 45, 45, 40, 45]);
  });

  it('lists in two columns where the controls are at least 390 mm wide', () => {
    const columns = Object.fromEntries(SUPPORTED.map(([name, box]) => [name, laid(box).columns]));
    expect(columns).toMatchObject({
      '15.6 in portrait': 1,
      '24 in portrait': 1,
      '32 in portrait, 1080': 2,
      '55 in portrait': 2,
      '24 in landscape': 1,
      '55 in landscape': 2,
    });
  });
});

describe('wayfindingKioskFits: where a session can be', () => {
  const box = (widthMm: number, heightMm: number, more: Partial<KioskBox> = {}): KioskBox => ({
    widthMm,
    heightMm,
    pxPerMm: 4,
    panelHeightMm: 700,
    boxAboveEdgeMm: 0,
    ...more,
  });
  const fits = (b: KioskBox): boolean =>
    wayfindingKioskFits({ width: b.widthMm * b.pxPerMm, height: b.heightMm * b.pxPerMm }, b);

  it('takes the smallest boxes the note names, 190 by 340 and 380 by 230, and none smaller', () => {
    expect(fits(box(190, 340))).toBe(true);
    expect(fits(box(380, 230))).toBe(true);
    expect(fits(box(189, 340))).toBe(false);
    expect(fits(box(190, 338))).toBe(false);
    expect(fits(box(378, 230))).toBe(false);
    expect(fits(box(380, 229))).toBe(false);
  });

  it('refuses a panel the note does not support: 15.6 inches in landscape', () => {
    const small = panel(15.6, 1920, false);
    expect(kioskLayout(small)).toBeNull();
  });

  it('refuses a box that sits too high on the panel', () => {
    expect(fits(box(400, 400, { boxAboveEdgeMm: 50 }))).toBe(true);
    // 230 mm of controls from 71 mm up end at 301.
    expect(fits(box(400, 400, { boxAboveEdgeMm: 71 }))).toBe(false);
    expect(fits(box(400, 240, { panelHeightMm: 300, boxAboveEdgeMm: 21 }))).toBe(false);
  });

  it('refuses sizes that are not sizes', () => {
    for (const pxPerMm of [0, -1, Number.NaN, Infinity]) {
      expect(kioskLayout(box(400, 700, { pxPerMm }))).toBeNull();
    }
    expect(kioskLayout(box(Number.NaN, 700))).toBeNull();
  });
});

describe('placeCode: the code in a corner of the map', () => {
  // The words take one line of 175 mm (section 7.5's sentence in Liberation Sans).
  const lines = (width: number): number => Math.ceil(175 / width);
  // How large a map of a shape is drawn in a room.
  const asSquare = ({ w, h }: KioskRect): number => Math.min(w, h);
  const asWide = ({ w, h }: KioskRect): number => Math.min(w / 3, h);
  it('leaves the map the shape of room it needs', () => {
    // 24 inches in portrait: 299 mm wide, about 285 mm over the controls.
    const box = panel(24, 1920, true);
    const layout = laid(box);
    // A wide building keeps the whole width, with the code under it.
    const wide = placeCode(layout, 45, box.pxPerMm, lines, asWide);
    expect(wide.map.w).toBe(layout.map.w);
    // A square one is drawn 215 mm or more beside the code, and 200 mm at most over it.
    const even = placeCode(layout, 45, box.pxPerMm, lines, asSquare);
    expect(even.map.w).toBeGreaterThan(210);
    expect(even.map.w).toBeLessThan(layout.map.w);
  });

  it('is at least 60 mm of pattern with modules of at least 1 mm, in whole pixels', () => {
    // 45 modules are the route's address as a rule, 61 at the most (section 7.5).
    for (const modules of [37, 45, 61]) {
      for (const [name, box] of SUPPORTED) {
        const { square } = placeCode(laid(box), modules, box.pxPerMm, lines, asSquare);
        const module = square.w / (modules + 8);
        expect(module, name).toBeGreaterThanOrEqual(1);
        expect(module * modules, name).toBeGreaterThanOrEqual(60 - 1e-9);
        expect(module * box.pxPerMm, name).toBeCloseTo(Math.round(module * box.pxPerMm));
      }
    }
  });

  it('never covers the map or a control, and stays in the box', () => {
    for (const [name, box] of SUPPORTED) {
      const layout = laid(box);
      const { square, words, map } = placeCode(layout, 61, box.pxPerMm, lines, asSquare);
      const inside = (r: { x: number; y: number; w: number; h: number }) =>
        r.x >= 0 && r.y >= 0 && r.x + r.w <= box.widthMm + 1e-6 && r.y + r.h <= box.heightMm + 1e-6;
      const all = [square, words, map, layout.controls];
      expect(all.every(inside), name).toBe(true);
      const apart = (a: KioskRect, b: KioskRect) =>
        a.x + a.w <= b.x + 1e-6 ||
        b.x + b.w <= a.x + 1e-6 ||
        a.y + a.h <= b.y + 1e-6 ||
        b.y + b.h <= a.y + 1e-6;
      all.forEach((a, n) => {
        for (const b of all.slice(n + 1)) expect(apart(a, b), name).toBe(true);
      });
      // What is left is still a map: at least 100 by 80 mm, on the smallest panel.
      expect(map.w, name).toBeGreaterThan(100);
      expect(map.h, name).toBeGreaterThan(80);
    }
  });
});

describe('stepPages: the steps cut into pages', () => {
  const page = (...parts: [step: number, from: number, lines: number][]) =>
    parts.map(([step, from, lines]) => ({ step, from, lines }));

  it('fills a page with whole steps, counting the space between them', () => {
    // Lines of 10 and gaps of 5 in 60: 20 + 5 + 30 = 55, and the third step does not fit.
    expect(stepPages([2, 3, 1], { room: 60, line: 10, gap: 5 })).toEqual([
      page([0, 0, 2], [1, 0, 3]),
      page([2, 0, 1]),
    ]);
  });

  it('goes on to the next page with a step longer than a page, and loses no line', () => {
    expect(stepPages([1, 7, 1], { room: 30, line: 10, gap: 5 })).toEqual([
      page([0, 0, 1]),
      page([1, 0, 3]),
      page([1, 3, 3]),
      page([1, 6, 1], [2, 0, 1]),
    ]);
  });

  it('has one empty page for no steps, and ends however little room there is', () => {
    expect(stepPages([], { room: 60, line: 10, gap: 5 })).toEqual([[]]);
    expect(stepPages([2], { room: 3, line: 10, gap: 5 })).toEqual([
      page([0, 0, 1]),
      page([0, 1, 1]),
    ]);
  });
});

// The installation page gives a third mounting height (Michael, 24 December 2026;
// docs/wayfinding-plan.md 14.46, L10). Its lengths are read from the page and held against the
// layout here, so that a change of the layout cannot leave the page wrong.
describe('the installation page’s mounting height for an upright panel that gets less lift', () => {
  const page = readFileSync(
    new URL('../../../docs/wayfinding-kiosk-installation.md', import.meta.url),
    'utf8',
  );
  const number = (found: RegExpExecArray | null, at: number): number => {
    const text = found?.[at];
    if (text === undefined) throw new Error('the installation page no longer has this sentence');
    return Number(text.replace(',', ''));
  };
  const row = /\| Upright, (\d+) mm to under (\d+) mm tall \| \*\*(\d+) mm\*\* \|/.exec(page);
  const [from, under, mount] = [number(row, 1), number(row, 2), number(row, 3)];
  const said =
    /top row of keys starts ([\d,]+) mm above the floor or higher, and "Done" ends at ([\d,]+) mm or lower/.exec(
      page,
    );
  const [keysFrom, doneUpTo] = [number(said, 1), number(said, 2)];

  /** An upright 16:9 panel of this height that the map fills, and where its controls come. */
  function upright(heightMm: number) {
    const box = {
      widthMm: (heightMm * 9) / 16,
      heightMm,
      pxPerMm: 1920 / heightMm,
      panelHeightMm: heightMm,
      boxAboveEdgeMm: 0,
    };
    const { controls, sizes } = laid(box);
    const lift = heightMm - controls.y - controls.h;
    return {
      lift,
      // The keyboard's four rows end the controls: the top one has three under it.
      keysFrom: lift + KIOSK.edge + 3 * (sizes.key + KIOSK.gap),
      // "Done" is in the first row, inside the block's edge.
      doneUpTo: lift + controls.h - KIOSK.edge,
    };
  }

  it('names exactly the heights that get less than the whole lift', () => {
    expect(from).toBe(KIOSK.tall);
    // Under it a panel is short: no lift, and the page's 850 mm.
    expect(upright(from - 0.5).lift).toBe(0);
    for (let height = from; height < under - 0.5; height += 0.5) {
      const { lift } = upright(height);
      expect(lift, String(height)).toBeGreaterThan(0);
      expect(lift, String(height)).toBeLessThan(KIOSK.lift);
    }
    // From there on the lift is whole, and the page's 800 mm holds.
    expect(upright(under).lift).toBeCloseTo(KIOSK.lift, 6);
    expect(upright(under + 40).lift).toBeCloseTo(KIOSK.lift, 6);
  });

  it('says where the keys and "Done" then are above the floor', () => {
    let [lowest, highest] = [Infinity, -Infinity];
    for (let height = from; height < under; height += 0.1) {
      const at = upright(height);
      lowest = Math.min(lowest, mount + at.keysFrom);
      highest = Math.max(highest, mount + at.doneUpTo);
    }
    expect(lowest).toBeGreaterThanOrEqual(keysFrom);
    expect(highest).toBeLessThanOrEqual(doneUpTo);
    // And the page's figures are the layout's, to the millimetre: not looser than it is.
    expect(Math.floor(lowest)).toBe(keysFrom);
    expect(Math.ceil(highest)).toBe(doneUpTo);
    // Within a millimetre of the 900 to 1,100 mm that the design note wants (7.3).
    expect(keysFrom).toBeGreaterThanOrEqual(899);
    expect(doneUpTo).toBeLessThanOrEqual(1101);
  });
});
