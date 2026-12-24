import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ManifestV5Schema,
  manifestV2Facts,
  manifestZones,
  type Manifest,
  type Rotation,
} from '@tinnox/contracts';
import {
  canvasToViewport,
  effectiveContentRect,
  stageTransform,
  type FloatRect,
  type Size,
} from '@tinnox/domain';
import { makeAppItem, makeManifestV5 } from './fakes.test-support.ts';
import { canvasZone, layoutBoxes, type StageLayout } from './layout-boxes.ts';
import { handoverArb, publicationArbOf, stageArb } from './layout-boxes.test-support.ts';

// LYX-01 (docs/reviews/2026-11-18-layouts-round-4): a zone's box is laid out in the scale of the
// canvas its own view was planned for. D11: every run draws a fresh seed, and a failure prints
// the seed and the shrunk counterexample; a counterexample is committed below as a plain example
// test with its fix, never as a seed or path.

/** Where a rectangle of the turned frame lands in the window, as the CSS transform of `stageTransform` puts it. */
function toStage(rotation: Rotation, stage: Size, r: FloatRect): FloatRect {
  switch (rotation) {
    case 0:
      return r;
    case 90:
      return { x: stage.width - r.y - r.height, y: r.x, width: r.height, height: r.width };
    case 180:
      return {
        x: stage.width - r.x - r.width,
        y: stage.height - r.y - r.height,
        width: r.width,
        height: r.height,
      };
    case 270:
      return { x: r.y, y: stage.height - r.x - r.width, width: r.height, height: r.width };
  }
}

/** The oracle: where a zone's planned rectangle belongs in the window, by its own view's canvas and rotation. */
function planned(view: Manifest, stage: Size): FloatRect {
  const { rotation } = manifestV2Facts(view);
  const fit = canvasToViewport(view.canvas, stageTransform(rotation, stage).viewport);
  const r = effectiveContentRect(view.canvas, view.contentRect);
  return toStage(rotation, stage, {
    x: fit.offsetX + r.x * fit.scale,
    y: fit.offsetY + r.y * fit.scale,
    width: r.width * fit.scale,
    height: r.height * fit.scale,
  });
}

/** Where `layoutBoxes` puts a zone's box in the window. */
function placed(layout: StageLayout, stage: Size, box: FloatRect): FloatRect {
  return toStage(layout.rotation, stage, {
    x: layout.canvas.x + box.x,
    y: layout.canvas.y + box.y,
    width: box.width,
    height: box.height,
  });
}

/** An edge is rounded to the nearest whole pixel, and a size lies between two of them. */
const TOLERANCE = { x: 0.5 + 1e-9, y: 0.5 + 1e-9, width: 1 + 1e-9, height: 1 + 1e-9 };

function expectNear(actual: FloatRect, expected: FloatRect, what: string): void {
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    expect(Math.abs(actual[key] - expected[key]), `${what}: ${key}`).toBeLessThanOrEqual(
      TOLERANCE[key],
    );
  }
}

function sameStage(a: Manifest, b: Manifest): boolean {
  return (
    a.canvas.width === b.canvas.width &&
    a.canvas.height === b.canvas.height &&
    manifestV2Facts(a).rotation === manifestV2Facts(b).rotation
  );
}

describe('layout-boxes generators: self-checks', () => {
  it('publications parse with ManifestV5Schema and have two to four zones', () => {
    fc.assert(
      fc.property(publicationArbOf(), ({ manifest, views }) => {
        expect(ManifestV5Schema.safeParse(manifest).error?.issues ?? []).toEqual([]);
        expect(views.length).toBeGreaterThanOrEqual(2);
        expect(views.length).toBeLessThanOrEqual(4);
      }),
    );
  });

  it('handovers draw both an unchanged and a changed canvas, and zones on either side of it', () => {
    // Direct arms, not a rate: the screens of the second publication include the first one turned
    // and the first one with its sides swapped (nextScreenArb), and each band draws its old view.
    const cases = fc.sample(handoverArb, 400);
    const mixed = cases.filter(({ frame, views }) =>
      [...views.values()].some((view) => !sameStage(view, frame)),
    );
    const plain = cases.filter(({ frame, views }) =>
      [...views.values()].every((view) => sameStage(view, frame)),
    );
    expect(mixed.length).toBeGreaterThan(0);
    expect(plain.length).toBeGreaterThan(0);
  });
});

/** The zones' views of a version 5 publication with one app per zone. */
function viewsOf(
  canvas: { width: number; height: number },
  rotation: Rotation,
  rects: readonly { x: number; y: number; width: number; height: number }[],
): Manifest[] {
  return manifestZones(
    makeManifestV5(
      rects.map((rect) => ({ rect, items: [makeAppItem()] })),
      { canvas, contentRect: null, rotation },
    ),
  );
}

describe('layoutBoxes: counterexamples of LYX-01', () => {
  // Each failed the first property before the fix, which laid every view out in the frame's
  // scale and turn. The first two are the shrunk counterexamples the property printed.
  it('LYX-01: a band still on the previous rotation gets no box (the shrunk counterexample)', () => {
    const before = viewsOf({ width: 16, height: 144 }, 270, [
      { x: 0, y: 0, width: 16, height: 16 },
      { x: 0, y: 16, width: 16, height: 16 },
      { x: 0, y: 32, width: 16, height: 112 },
    ]);
    const after = viewsOf({ width: 16, height: 144 }, 0, [
      { x: 0, y: 0, width: 16, height: 16 },
      { x: 0, y: 16, width: 16, height: 128 },
    ]);
    const [frame] = after;
    if (frame === undefined || before[1] === undefined) throw new Error('no views');
    // Before the fix the band was placed a third of a pixel off, turned the frame's way.
    const layout = layoutBoxes(frame, new Map([[1, before[1]]]), { width: 1, height: 1 }, null);
    expect(layout?.boxes).toEqual(new Map());
  });

  it('LYX-01: a band already on the next rotation gets no box while the canvas follows the previous one', () => {
    const before = viewsOf({ width: 16, height: 32 }, 0, [
      { x: 0, y: 0, width: 16, height: 16 },
      { x: 0, y: 16, width: 16, height: 16 },
    ]);
    const after = viewsOf({ width: 16, height: 32 }, 270, [
      { x: 0, y: 0, width: 16, height: 16 },
      { x: 0, y: 16, width: 16, height: 16 },
    ]);
    const [frame] = before;
    if (frame === undefined || after[1] === undefined) throw new Error('no views');
    const layout = layoutBoxes(
      frame,
      new Map([
        [0, frame],
        [1, after[1]],
      ]),
      { width: 1, height: 1 },
      null,
    );
    expect([...(layout?.boxes.keys() ?? [])]).toEqual([0]);
  });

  it('LYX-01: the review case: a 1920x1080 band inside a video is hidden once the main zone shows 1080x1920', () => {
    // docs/reviews/2026-11-18-layouts-round-4/README.md: before the fix this band was laid out
    // 720 px wide on a canvas 405 px wide, over the bottom of the new main zone.
    const landscape = viewsOf({ width: 1920, height: 1080 }, 0, [
      { x: 0, y: 0, width: 1920, height: 918 },
      { x: 0, y: 918, width: 1920, height: 162 },
    ]);
    const portrait = viewsOf({ width: 1080, height: 1920 }, 0, [
      { x: 0, y: 0, width: 1080, height: 1632 },
      { x: 0, y: 1632, width: 1080, height: 288 },
    ]);
    const [main] = portrait;
    if (main === undefined || landscape[1] === undefined || portrait[1] === undefined) {
      throw new Error('no views');
    }
    const stage = { width: 1280, height: 720 };
    const mixed = layoutBoxes(
      main,
      new Map([
        [0, main],
        [1, landscape[1]],
      ]),
      stage,
      null,
    );
    expect(mixed).toEqual({
      rotation: 0,
      placement: { kind: 'fitted' },
      prefix: '',
      // 437.5 to 842.5, each rounded.
      canvas: { x: 438, y: 0, width: 405, height: 720 },
      label: '1080x1920',
      boxes: new Map([[0, { x: 0, y: 0, width: 405, height: 612 }]]),
    });
    // Once the band adopts the new publication it is laid out again, under the main zone.
    const adopted = layoutBoxes(
      main,
      new Map([
        [0, main],
        [1, portrait[1]],
      ]),
      stage,
      null,
    );
    expect(adopted?.boxes.get(1)).toEqual({ x: 0, y: 612, width: 405, height: 108 });
  });
});

describe('layoutBoxes: a canvas that changes on one side only (LYX-01)', () => {
  it.each([
    { side: 'height', canvas: { width: 1920, height: 1200 } },
    { side: 'width', canvas: { width: 2560, height: 1080 } },
  ])('LYX-01: a band planned for another canvas $side gets no box', ({ canvas }) => {
    const [, band] = viewsOf({ width: 1920, height: 1080 }, 0, [
      { x: 0, y: 0, width: 1920, height: 918 },
      { x: 0, y: 918, width: 1920, height: 162 },
    ]);
    const [main] = viewsOf(canvas, 0, [
      { x: 0, y: 0, width: canvas.width, height: 540 },
      { x: 0, y: 540, width: canvas.width, height: 540 },
    ]);
    if (main === undefined || band === undefined) throw new Error('no views');
    const views = new Map([
      [0, main],
      [1, band],
    ]);
    const layout = layoutBoxes(main, views, { width: 1280, height: 720 }, null);
    expect([...(layout?.boxes.keys() ?? [])]).toEqual([0]);
  });
});

describe('canvasZone: what the canvas follows when a zone lets go (LYX-01)', () => {
  it('keeps the zone it follows while that zone still shows', () => {
    expect(canvasZone(0, [2, 0, 1])).toBe(0);
    expect(canvasZone(2, [1, 2])).toBe(2);
  });

  it('moves to the lowest zone still showing when the one it followed has let go', () => {
    expect(canvasZone(0, [3, 1, 2])).toBe(1);
    expect(canvasZone(null, [2, 1])).toBe(1);
  });

  it('follows nothing when no zone shows (the canvas is hidden)', () => {
    expect(canvasZone(0, [])).toBeNull();
    expect(canvasZone(null, [])).toBeNull();
  });

  it('LYX-01: the review case once the main zone clears: the band on the old canvas follows itself and is shown', () => {
    const landscape = viewsOf({ width: 1920, height: 1080 }, 0, [
      { x: 0, y: 0, width: 1920, height: 918 },
      { x: 0, y: 918, width: 1920, height: 162 },
    ]);
    const band = landscape[1];
    if (band === undefined) throw new Error('no views');
    // Zone 0 (on the new 1080x1920 canvas) let go; only the band, still on 1920x1080, shows.
    const showing = new Map([[1, band]]);
    const next = canvasZone(0, showing.keys());
    expect(next).toBe(1);
    const layout = layoutBoxes(band, showing, { width: 1280, height: 720 }, null);
    expect(layout?.label).toBe('1920x1080');
    expect(layout?.boxes.get(1)).toEqual({ x: 0, y: 612, width: 1280, height: 108 });
  });
});

describe('layoutBoxes: counterexample of the shared-edge property', () => {
  it('an edge two zones share stays one edge on screen (the old rounding of sizes left a thousandth of a pixel between them)', () => {
    // The shrunk counterexample of the third property against the stage's old arithmetic, which
    // rounded each box's position and size apart: zone 1 ended at 427.642 px, zone 2 began at 427.641.
    const views = viewsOf({ width: 16, height: 1226 }, 0, [
      { x: 0, y: 0, width: 16, height: 16 },
      { x: 0, y: 16, width: 16, height: 16 },
      { x: 0, y: 32, width: 16, height: 1194 },
    ]);
    const [frame] = views;
    if (frame === undefined) throw new Error('no views');
    const layout = layoutBoxes(
      frame,
      new Map(views.map((view, n) => [n, view])),
      { width: 16_384, height: 16_384 },
      null,
    );
    const one = layout?.boxes.get(1);
    const two = layout?.boxes.get(2);
    if (one === undefined || two === undefined) throw new Error('no boxes');
    expect(one.y + one.height).toBe(two.y);
  });

  it('an upright screen: touching zones leave no line between them once the browser cuts each length to 1/64 px', () => {
    // Three columns of a 1920x1080 canvas in a 1366x768 window. With edges rounded to a
    // thousandth of a pixel, Chromium drew the second column up to pixel 696 and the third
    // from 697: a black line.
    const views = viewsOf({ width: 1920, height: 1080 }, 0, [
      { x: 0, y: 0, width: 576, height: 1080 },
      { x: 576, y: 0, width: 403, height: 1080 },
      { x: 979, y: 0, width: 941, height: 1080 },
    ]);
    const [frame] = views;
    if (frame === undefined) throw new Error('no views');
    const layout = layoutBoxes(
      frame,
      new Map(views.map((view, n) => [n, view])),
      { width: 1366, height: 768 },
      null,
    );
    const two = layout?.boxes.get(1);
    const three = layout?.boxes.get(2);
    if (two === undefined || three === undefined) throw new Error('no boxes');
    const inBrowser = (value: number): number => Math.floor(value * 64) / 64;
    expect(inBrowser(two.x) + inBrowser(two.width)).toBe(inBrowser(three.x));
  });
});

// These properties and the counterexamples above lay out with no display content rectangle
// (null): the fitted path. layout-boxes.test.ts covers the placement at scale 1 (CMS-87).
describe('layoutBoxes: properties (LYX-01)', () => {
  it('LYX-01: every box lies where its own view planned it, inside the canvas, and the canvas inside the window', () => {
    fc.assert(
      fc.property(handoverArb, ({ stage, frame, views }) => {
        const layout = layoutBoxes(frame, views, stage, null);
        expect(layout).not.toBeNull();
        if (layout === null) return;
        const { viewport } = stageTransform(layout.rotation, stage);
        const { canvas } = layout;
        expect(canvas.x).toBeGreaterThanOrEqual(0);
        expect(canvas.y).toBeGreaterThanOrEqual(0);
        expect(canvas.x + canvas.width).toBeLessThanOrEqual(viewport.width);
        expect(canvas.y + canvas.height).toBeLessThanOrEqual(viewport.height);
        // On whole pixels, the canvas and every box: at a fraction of one, Chromium can leave a
        // black line between two zones that touch.
        const lengths = [canvas, ...layout.boxes.values()].flatMap(({ x, y, width, height }) => [
          x,
          y,
          width,
          height,
        ]);
        expect(lengths.filter((value) => !Number.isInteger(value))).toEqual([]);
        const { offsetX, offsetY, scale } = canvasToViewport(frame.canvas, viewport);
        const exact = {
          x: offsetX,
          y: offsetY,
          width: frame.canvas.width * scale,
          height: frame.canvas.height * scale,
        };
        expectNear(canvas, exact, 'the canvas');
        for (const [zone, box] of layout.boxes) {
          const view = views.get(zone);
          expect(view, `zone ${zone} has a box but shows nothing`).toBeDefined();
          if (view === undefined) continue;
          expectNear(placed(layout, stage, box), planned(view, stage), `zone ${zone}`);
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.y).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(canvas.width);
          expect(box.y + box.height).toBeLessThanOrEqual(canvas.height);
        }
      }),
    );
  });

  it('LYX-01: a zone gets a box exactly when its view has the canvas and rotation the frame has', () => {
    fc.assert(
      fc.property(handoverArb, ({ stage, frame, views }) => {
        const layout = layoutBoxes(frame, views, stage, null);
        if (layout === null) return;
        const expected = [...views].flatMap(([zone, view]) =>
          sameStage(view, frame) ? [zone] : [],
        );
        expect([...layout.boxes.keys()].sort()).toEqual(expected.sort());
      }),
    );
  });

  it('the zones of one publication all get boxes, which keep their shared edges shared and never overlap', () => {
    fc.assert(
      fc.property(publicationArbOf(), stageArb, ({ views }, stage) => {
        const [frame] = views;
        if (frame === undefined) return;
        const layout = layoutBoxes(frame, new Map(views.map((view, n) => [n, view])), stage, null);
        expect(layout?.boxes.size).toBe(views.length);
        if (layout === null) return;
        const edges = views.map((view, n) => {
          const rect = effectiveContentRect(view.canvas, view.contentRect);
          const box = layout.boxes.get(n);
          if (box === undefined) throw new Error(`zone ${n} has no box`);
          return {
            rect,
            left: box.x,
            top: box.y,
            right: box.x + box.width,
            bottom: box.y + box.height,
          };
        });
        for (const a of edges) {
          for (const b of edges) {
            if (a === b) continue;
            // An edge shared in canvas pixels is the same edge on screen.
            if (a.rect.x + a.rect.width === b.rect.x) expect(a.right).toBe(b.left);
            if (a.rect.y + a.rect.height === b.rect.y) expect(a.bottom).toBe(b.top);
            const apart =
              a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
            expect(apart).toBe(true);
          }
        }
      }),
    );
  });

  it('lays nothing out in a window with no size', () => {
    fc.assert(
      fc.property(publicationArbOf(), ({ views }) => {
        const [frame] = views;
        if (frame === undefined) return;
        const all = new Map(views.map((view, n) => [n, view]));
        expect(layoutBoxes(frame, all, { width: 0, height: 720 }, null)).toBeNull();
        expect(layoutBoxes(frame, all, { width: 1280, height: 0 }, null)).toBeNull();
      }),
    );
  });
});
