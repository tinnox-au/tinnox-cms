import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ROTATIONS,
  manifestZones,
  type Canvas,
  type Manifest,
  type Rect,
  type Rotation,
} from '@tinnox/contracts';
import type { FloatRect, Size } from '@tinnox/domain';
import { makeAppItem, makeManifestV3, makeManifestV5 } from './fakes.test-support.ts';
import { layoutBoxes, type StageLayout } from './layout-boxes.ts';
import { publicationArbOf, stageArb } from './layout-boxes.test-support.ts';

// CMS-87 (DEC-46 B): a screen with a content rectangle is drawn at scale 1 from the window's
// top-left when the rectangle fits the window; otherwise it is fitted as a screen without one.
// The sizes are those of the bench round (docs/hardware-test-mctrl300-round-1.md): a 768x448
// wall behind a sending box whose signal is 1440x900.

const SIGNAL: Size = { width: 1440, height: 900 };
const WALL: Canvas = { width: 768, height: 448 };
const whole = (canvas: Canvas): Rect => ({ x: 0, y: 0, ...canvas });

/** A screen's one-zone publication. */
function screen(canvas: Canvas, contentRect: Rect | null, rotation: Rotation = 0): Manifest {
  return makeManifestV3([makeAppItem()], { canvas, contentRect, rotation });
}

function lay(manifest: Manifest, window: Size): StageLayout {
  const layout = layoutBoxes(manifest, new Map([[0, manifest]]), window, manifest.contentRect);
  if (layout === null) throw new Error('no layout in a window of size');
  return layout;
}

/**
 * The oracle for a turned canvas: where the browser draws a rectangle of the laid-out frame,
 * by applying the stage's CSS transform (`translate(..) rotate(..)`, origin 0 0) to its corners.
 * It reads the transform text the stage writes, and shares no arithmetic with `turnedRect`.
 */
function drawn(prefix: string, r: FloatRect): FloatRect {
  let tx = 0;
  let ty = 0;
  let degrees = 0;
  if (prefix !== '') {
    const match = /^translate\((-?[\d.]+)(?:px)?,(-?[\d.]+)(?:px)?\) rotate\((\d+)deg\)$/.exec(
      prefix,
    );
    if (match === null) throw new Error(`unexpected transform: ${prefix}`);
    tx = Number(match[1]);
    ty = Number(match[2]);
    degrees = Number(match[3]);
  }
  const cos = Math.round(Math.cos((degrees * Math.PI) / 180));
  const sin = Math.round(Math.sin((degrees * Math.PI) / 180));
  const corners = [
    [r.x, r.y],
    [r.x + r.width, r.y + r.height],
  ].map(([x = 0, y = 0]) => [tx + x * cos - y * sin, ty + x * sin + y * cos]);
  const xs = corners.map(([x = 0]) => x);
  const ys = corners.map(([, y = 0]) => y);
  return {
    x: Math.min(...xs),
    y: Math.min(...ys),
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
  };
}

/** Where zone `zone`'s box is drawn in the window. */
function boxInWindow(layout: StageLayout, zone = 0): FloatRect {
  const box = layout.boxes.get(zone);
  if (box === undefined) throw new Error(`zone ${zone} has no box`);
  return drawn(layout.prefix, {
    x: layout.canvas.x + box.x,
    y: layout.canvas.y + box.y,
    width: box.width,
    height: box.height,
  });
}

describe('layoutBoxes: a screen with no content rectangle is fitted, as before', () => {
  it('scales a wall-sized canvas up to the signal and centres it (MC-08)', () => {
    const layout = lay(screen(WALL, null), SIGNAL);
    expect(layout.placement).toEqual({ kind: 'fitted' });
    // 1.875 times, 30 rows down: what the bench saw on a cropping box.
    expect(layout.canvas).toEqual({ x: 0, y: 30, width: 1440, height: 840 });
    expect(layout.boxes.get(0)).toEqual({ x: 0, y: 0, width: 1440, height: 840 });
  });

  it('stays fitted in a window larger than its canvas: a TV is not drawn in a corner', () => {
    const layout = lay(screen({ width: 1920, height: 1080 }, null), { width: 3840, height: 2160 });
    expect(layout.placement).toEqual({ kind: 'fitted' });
    expect(layout.canvas).toEqual({ x: 0, y: 0, width: 3840, height: 2160 });
  });
});

describe('layoutBoxes: a content rectangle that fits is drawn at scale 1 from 0,0 (CMS-87)', () => {
  it('draws canvas = wall, rectangle = whole canvas at the top-left of a larger signal', () => {
    const layout = lay(screen(WALL, whole(WALL)), SIGNAL);
    expect(layout.placement).toEqual({ kind: 'one-to-one', area: whole(WALL) });
    expect(layout.prefix).toBe('');
    expect(layout.canvas).toEqual({ x: 0, y: 0, width: 768, height: 448 });
    expect(layout.boxes.get(0)).toEqual({ x: 0, y: 0, width: 768, height: 448 });
  });

  it('keeps the same pixels on every mode at least as large as the area', () => {
    const manifest = screen(WALL, whole(WALL));
    for (const window of [
      { width: 768, height: 448 },
      SIGNAL,
      { width: 1920, height: 1080 },
      { width: 3840, height: 2160 },
    ]) {
      expect(boxInWindow(lay(manifest, window)), `${window.width}x${window.height}`).toEqual(
        whole(WALL),
      );
    }
  });

  it('draws a wall elsewhere in the signal at its x,y: a larger canvas with the rectangle inside', () => {
    const rect = { x: 64, y: 32, width: 768, height: 448 };
    const layout = lay(screen(SIGNAL, rect), { width: 1920, height: 1080 });
    expect(layout.placement).toEqual({ kind: 'one-to-one', area: rect });
    expect(layout.canvas).toEqual({ x: 0, y: 0, width: 1440, height: 900 });
    expect(boxInWindow(layout)).toEqual(rect);
  });

  it('needs only the rectangle to fit: the black rest of a larger canvas may run off the window', () => {
    const rect = whole(WALL);
    const layout = lay(screen({ width: 1920, height: 1080 }, rect), SIGNAL);
    expect(layout.placement.kind).toBe('one-to-one');
    expect(layout.canvas).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
    expect(boxInWindow(layout)).toEqual(rect);
  });

  it('fits to the pixel: a window exactly the area is scale 1, one pixel less is not', () => {
    const rect = { x: 64, y: 32, width: 640, height: 320 };
    const manifest = screen(WALL, rect);
    expect(lay(manifest, { width: 704, height: 352 }).placement.kind).toBe('one-to-one');
    expect(lay(manifest, { width: 703, height: 352 }).placement.kind).toBe('does-not-fit');
    expect(lay(manifest, { width: 704, height: 351 }).placement.kind).toBe('does-not-fit');
  });
});

describe('layoutBoxes: a content rectangle that does not fit is fitted and said (CMS-87)', () => {
  it('lays out exactly as a screen with no rectangle would, and names the area', () => {
    const rect = { x: 64, y: 32, width: 640, height: 320 };
    const window = { width: 640, height: 480 };
    const manifest = screen(WALL, rect);
    const layout = lay(manifest, window);
    expect(layout.placement).toEqual({ kind: 'does-not-fit', area: rect });
    const fitted = layoutBoxes(manifest, new Map([[0, manifest]]), window, null);
    expect({ ...layout, placement: null }).toEqual({ ...fitted, placement: null });
    expect(fitted?.placement).toEqual({ kind: 'fitted' });
  });

  it('a wide strip in a 16:9 window stays fitted (tests/e2e/13-layouts-player case 4)', () => {
    const canvas = { width: 3840, height: 480 };
    const layout = lay(screen(canvas, whole(canvas)), { width: 1280, height: 720 });
    expect(layout.placement.kind).toBe('does-not-fit');
    expect(layout.canvas).toEqual({ x: 0, y: 280, width: 1280, height: 160 });
  });
});

describe('layoutBoxes: a turned screen at scale 1 (CMS-87)', () => {
  const PORTRAIT: Canvas = { width: 448, height: 768 };

  it.each(ROTATIONS)('rotation %i: a whole-canvas wall lands at 0,0', (rotation) => {
    const canvas = rotation === 90 || rotation === 270 ? PORTRAIT : WALL;
    for (const window of [SIGNAL, { width: 1920, height: 1080 }]) {
      const layout = lay(screen(canvas, whole(canvas), rotation), window);
      expect(layout.placement).toEqual({ kind: 'one-to-one', area: whole(WALL) });
      expect(boxInWindow(layout)).toEqual(whole(WALL));
      expect(drawn(layout.prefix, layout.canvas)).toEqual(whole(WALL));
    }
  });

  it('MC-09: on a 900x1440 canvas turned 90 the rectangle lands where the bench measured it', () => {
    const canvas = { width: 900, height: 1440 };
    // a: rectangle at 0,0 lands at the top right, x 672 to 1439, y 0 to 447.
    const a = lay(screen(canvas, { x: 0, y: 0, width: 448, height: 768 }, 90), SIGNAL);
    expect(boxInWindow(a)).toEqual({ x: 672, y: 0, width: 768, height: 448 });
    expect(a.placement).toEqual({
      kind: 'one-to-one',
      area: { x: 672, y: 0, width: 768, height: 448 },
    });
    // b: top offset 672 lands at the top left.
    const b = lay(screen(canvas, { x: 0, y: 672, width: 448, height: 768 }, 90), SIGNAL);
    expect(boxInWindow(b)).toEqual({ x: 0, y: 0, width: 768, height: 448 });
    // Unlike the fitted canvas of the bench, the place does not move on a larger mode.
    const later = lay(screen(canvas, { x: 0, y: 672, width: 448, height: 768 }, 90), {
      width: 1920,
      height: 1080,
    });
    expect(boxInWindow(later)).toEqual({ x: 0, y: 0, width: 768, height: 448 });
  });

  it('judges the fit by the turned area: a portrait canvas turned 90 needs a landscape window', () => {
    const window = { width: 800, height: 500 };
    expect(lay(screen(PORTRAIT, whole(PORTRAIT), 90), window).placement.kind).toBe('one-to-one');
    expect(lay(screen(PORTRAIT, whole(PORTRAIT), 270), window).placement.kind).toBe('one-to-one');
    expect(lay(screen(PORTRAIT, whole(PORTRAIT), 0), window).placement.kind).toBe('does-not-fit');
    expect(lay(screen(PORTRAIT, whole(PORTRAIT), 180), window).placement.kind).toBe('does-not-fit');
  });

  it.each(ROTATIONS)(
    'rotation %i: the area the placement names is where the box is drawn',
    (rotation) => {
      const canvas = { width: 640, height: 400 };
      const rect = { x: 48, y: 16, width: 320, height: 160 };
      const layout = lay(screen(canvas, rect, rotation), { width: 2000, height: 2000 });
      expect(layout.placement).toEqual({ kind: 'one-to-one', area: boxInWindow(layout) });
    },
  );
});

describe('layoutBoxes: zones at scale 1 (CMS-87)', () => {
  const MAIN = { x: 64, y: 32, width: 640, height: 256 };
  const BAND = { x: 64, y: 288, width: 640, height: 64 };
  const DISPLAY = { x: 64, y: 32, width: 640, height: 320 };

  function zoned(rotation: Rotation = 0) {
    const manifest = makeManifestV5(
      [
        { rect: MAIN, items: [makeAppItem()] },
        { rect: BAND, items: [makeAppItem()] },
      ],
      { canvas: WALL, contentRect: DISPLAY, rotation },
    );
    const views = manifestZones(manifest);
    return { manifest, views, showing: new Map(views.map((view, n) => [n, view])) };
  }

  it("places by the screen's rectangle, not the zone's own, and every zone at its canvas pixels", () => {
    const { manifest, views, showing } = zoned();
    const [frame] = views;
    if (frame === undefined) throw new Error('no main zone');
    const layout = layoutBoxes(frame, showing, SIGNAL, manifest.contentRect);
    expect(layout?.placement).toEqual({ kind: 'one-to-one', area: DISPLAY });
    expect(layout?.canvas).toEqual({ x: 0, y: 0, width: 768, height: 448 });
    expect(layout?.boxes.get(0)).toEqual(MAIN);
    expect(layout?.boxes.get(1)).toEqual(BAND);
  });

  it('judges the fit by the whole content rectangle: a window that holds only the main zone is fitted', () => {
    const { manifest, views, showing } = zoned();
    const [frame] = views;
    if (frame === undefined) throw new Error('no main zone');
    // 704x288 holds the main zone at scale 1, but not the band under it.
    const layout = layoutBoxes(frame, showing, { width: 704, height: 288 }, manifest.contentRect);
    expect(layout?.placement).toEqual({ kind: 'does-not-fit', area: DISPLAY });
  });

  it('while the canvas follows a band, the placement is the same', () => {
    const { manifest, views } = zoned();
    const band = views[1];
    if (band === undefined) throw new Error('no band');
    const layout = layoutBoxes(band, new Map([[1, band]]), SIGNAL, manifest.contentRect);
    expect(layout?.placement).toEqual({ kind: 'one-to-one', area: DISPLAY });
    expect(layout?.boxes.get(1)).toEqual(BAND);
  });

  it('the emergency layer covers the content rectangle where the zones are drawn', () => {
    // emergency-layer.ts lays the publication itself out as zone 0, with its own rectangle.
    for (const rotation of ROTATIONS) {
      const { manifest, views, showing } = zoned(rotation);
      const [frame] = views;
      if (frame === undefined) throw new Error('no main zone');
      const window = { width: 1000, height: 1000 };
      const stage = layoutBoxes(frame, showing, window, manifest.contentRect);
      const layer = layoutBoxes(manifest, new Map([[0, manifest]]), window, manifest.contentRect);
      if (stage === null || layer === null) throw new Error('no layout');
      expect(layer.prefix).toBe(stage.prefix);
      expect(layer.canvas).toEqual(stage.canvas);
      expect(layer.placement).toEqual(stage.placement);
      const main = boxInWindow(stage, 0);
      const band = boxInWindow(stage, 1);
      const cover = boxInWindow(layer, 0);
      expect(cover.x).toBe(Math.min(main.x, band.x));
      expect(cover.y).toBe(Math.min(main.y, band.y));
      expect(cover.width * cover.height).toBe(main.width * main.height + band.width * band.height);
    }
  });
});

describe('layoutBoxes: properties of the placement (CMS-87)', () => {
  it('a rectangle that fits: every zone is drawn at its own canvas pixels, turned, inside the window', () => {
    fc.assert(
      fc.property(publicationArbOf(), stageArb, ({ screen: s, manifest, views }, stage) => {
        const [frame] = views;
        if (frame === undefined) return;
        const showing = new Map(views.map((view, n) => [n, view]));
        const layout = layoutBoxes(frame, showing, stage, manifest.contentRect);
        if (layout === null) return;
        if (s.contentRect === null) {
          expect(layout.placement).toEqual({ kind: 'fitted' });
          return;
        }
        const fitted = layoutBoxes(frame, showing, stage, null);
        if (layout.placement.kind !== 'one-to-one') {
          // Not at scale 1: exactly the fitted layout, and the area truly does not fit.
          expect({ ...layout, placement: null }).toEqual({ ...fitted, placement: null });
          const { area } = layout.placement as { area: Rect };
          expect(area.x + area.width > stage.width || area.y + area.height > stage.height).toBe(
            true,
          );
          return;
        }
        const { area } = layout.placement;
        expect(area.x).toBeGreaterThanOrEqual(0);
        expect(area.y).toBeGreaterThanOrEqual(0);
        expect(area.x + area.width).toBeLessThanOrEqual(stage.width);
        expect(area.y + area.height).toBeLessThanOrEqual(stage.height);
        // The turned canvas's footprint starts at the window's top-left.
        const footprint = drawn(layout.prefix, layout.canvas);
        expect({ x: footprint.x, y: footprint.y }).toEqual({ x: 0, y: 0 });
        manifest.zones.forEach((zone, n) => {
          const box = layout.boxes.get(n);
          // Scale 1: the box is the zone's rectangle in canvas pixels, whole numbers.
          expect(box).toEqual(zone.rect);
          const inWindow = boxInWindow(layout, n);
          expect(inWindow.x).toBeGreaterThanOrEqual(area.x);
          expect(inWindow.y).toBeGreaterThanOrEqual(area.y);
          expect(inWindow.x + inWindow.width).toBeLessThanOrEqual(area.x + area.width);
          expect(inWindow.y + inWindow.height).toBeLessThanOrEqual(area.y + area.height);
        });
      }),
    );
  });
});
