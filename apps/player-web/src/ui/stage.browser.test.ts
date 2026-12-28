// The placement of a screen with a content rectangle as Chromium draws it (CMS-87, DEC-46 B):
// at scale 1 from the window's top-left when the rectangle fits, at every rotation, with the
// emergency layer on the same pixels; fitted, and said, when it does not. The arithmetic is
// tested in core/layout-boxes.test.ts; this file checks the DOM and CSS the stage writes.
// Runs in the component project, in headless Chromium.
import {
  ROTATIONS,
  manifestZones,
  type EmergencyHeartbeatMessage,
  type Manifest,
  type Rotation,
} from '@tinnox/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { page as frame } from 'vitest/browser';
import {
  EVERY_DAY,
  makeAppItem,
  makeManifestV3,
  makeManifestV5,
  makeManifestV9,
} from '../core/fakes.test-support.ts';
import type { StagePlacement } from '../core/layout-boxes.ts';
import { ZoneSet } from '../core/zones.ts';
import { EmergencyLayer } from './emergency-layer.ts';
import { DomStage } from './stage.ts';
import '../styles.css';

const MESSAGE: EmergencyHeartbeatMessage = {
  id: '0b1e0f8a-7c2d-4e5f-9a6b-1c2d3e4f5a71',
  severity: 'emergency',
  content: { type: 'text', heading: 'Evacuate now', body: 'Use the nearest exit.' },
  remainingMs: 60_000,
};

/** A wall far smaller than any test window, so its area always fits. */
const WALL = { width: 160, height: 96 };

function page() {
  const root = document.createElement('div');
  root.id = 'stage';
  const screen = document.createElement('div');
  screen.id = 'screen';
  document.body.append(root, screen);
  const placements: StagePlacement[] = [];
  const hidden: number[][] = [];
  const stage = new DomStage(root, (placement, _window, zones) => {
    placements.push(placement);
    hidden.push([...zones]);
  });
  const layer = new EmergencyLayer(screen);
  return { root, stage, layer, placements, hidden };
}

const rectOf = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height };
};

let cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const run of cleanup) await run();
  cleanup = [];
  document.body.replaceChildren();
});

function wallScreen(rotation: Rotation) {
  const canvas =
    rotation === 90 || rotation === 270 ? { width: WALL.height, height: WALL.width } : WALL;
  return makeManifestV3([makeAppItem()], {
    canvas,
    contentRect: { x: 0, y: 0, ...canvas },
    rotation,
  });
}

describe('DomStage: a content rectangle that fits is drawn at scale 1 from 0,0 (CMS-87)', () => {
  it.each(ROTATIONS)('rotation %i: the wall and the emergency message land at 0,0', (rotation) => {
    expect(innerWidth).toBeGreaterThan(WALL.width);
    expect(innerHeight).toBeGreaterThan(WALL.height);
    const { stage, layer, placements } = page();
    cleanup.push(() => {
      stage.dispose();
      layer.dispose();
    });
    const manifest = wallScreen(rotation);
    const box = stage.box(0);
    stage.place(0, manifest);
    expect(placements.at(-1)).toEqual({ kind: 'one-to-one', area: { x: 0, y: 0, ...WALL } });
    expect(rectOf(box)).toEqual({ x: 0, y: 0, ...WALL });
    expect(rectOf(document.querySelector('[data-testid="canvas"]')!)).toEqual({
      x: 0,
      y: 0,
      ...WALL,
    });

    layer.setFrame(manifest);
    expect(layer.show(MESSAGE)).toBe(true);
    expect(rectOf(document.querySelector('.emergency-box')!)).toEqual({ x: 0, y: 0, ...WALL });
  });

  it("zones are placed by the screen's rectangle, each at its own canvas pixels", () => {
    const main = { x: 32, y: 16, width: 96, height: 48 };
    const band = { x: 32, y: 64, width: 96, height: 16 };
    const display = { x: 32, y: 16, width: 96, height: 64 };
    const manifest = makeManifestV5(
      [
        { rect: main, items: [makeAppItem()] },
        { rect: band, items: [makeAppItem()] },
      ],
      { canvas: WALL, contentRect: display },
    );
    const { stage, layer, placements } = page();
    const session = new AbortController();
    const zones = new ZoneSet({
      createPresenter: () => ({
        show: () => Promise.reject(new Error('not used')),
        clear: () => undefined,
        inUse: () => new Set<string>(),
        remove: () => undefined,
      }),
      createLoop: () => ({ start: () => undefined, wake: () => undefined }),
      signal: session.signal,
    });
    cleanup.push(() => {
      session.abort();
      stage.dispose();
      layer.dispose();
    });
    // The views as the player makes them: adopt() notes the screen's rectangle for each.
    const mainView = zones.adopt(manifest);
    if (mainView === null) throw new Error('no main view');
    expect(manifestZones(manifest)[1]?.contentRect).toEqual(band);
    const mainBox = stage.box(0);
    stage.place(0, mainView);
    expect(placements.at(-1)).toEqual({ kind: 'one-to-one', area: display });
    expect(rectOf(mainBox)).toEqual(main);

    layer.setFrame(manifest);
    layer.show(MESSAGE);
    expect(rectOf(document.querySelector('.emergency-box')!)).toEqual(display);
  });

  it('the zones of a layout that a schedule names are placed the same way, and the screen is whole again after it (CMS-203)', async () => {
    const main = { x: 32, y: 16, width: 96, height: 48 };
    const band = { x: 32, y: 64, width: 96, height: 16 };
    const display = { x: 32, y: 16, width: 96, height: 64 };
    const rule = { days: EVERY_DAY, start: '09:00', end: '10:00', startDate: null, endDate: null };
    const manifest = makeManifestV9(
      [{ items: [makeAppItem()] }, { items: [makeAppItem()] }, { items: [makeAppItem()] }],
      [
        [
          { rect: main, playlist: 1 },
          { rect: band, playlist: 2 },
        ],
      ],
      [{ layout: 0, ...rule }],
      { canvas: WALL, contentRect: display },
    );
    const { stage, layer, placements } = page();
    const session = new AbortController();
    /** The view each other zone's loop was given, by zone. */
    const views = new Map<number, Manifest | null>();
    const zones = new ZoneSet({
      createPresenter: (zone) => {
        stage.box(zone);
        return {
          show: () => Promise.reject(new Error('not used')),
          clear: () => undefined,
          inUse: () => new Set<string>(),
          remove: () => {
            stage.remove(zone);
          },
        };
      },
      createLoop: (zone, _presenter, loadActive) => ({
        start: () => {
          void loadActive().then((view) => views.set(zone, view));
        },
        wake: () => undefined,
      }),
      signal: session.signal,
    });
    cleanup.push(() => {
      session.abort();
      stage.dispose();
      layer.dispose();
    });
    const whole = zones.adopt(manifest);
    if (whole === null) throw new Error('no manifest');
    const mainBox = stage.box(0);

    // The default: one playlist on the whole of the screen's rectangle.
    const fallback = { id: 0, layout: null, run: 0 };
    stage.place(0, zones.mainView(whole, fallback));
    zones.show(fallback);
    expect(rectOf(mainBox)).toEqual(display);
    expect(document.querySelector('[data-testid="zone-1"]')).toBeNull();

    // The event's layout: the main zone takes its box, then the band gets its own.
    const scene = { id: -1, layout: 0, run: 1 };
    stage.place(0, zones.mainView(whole, scene));
    zones.show(scene);
    await Promise.resolve();
    const bandView = views.get(1);
    if (bandView === null || bandView === undefined) throw new Error('no band view');
    stage.place(1, bandView);
    expect(placements.at(-1)).toEqual({ kind: 'one-to-one', area: display });
    expect(rectOf(mainBox)).toEqual(main);
    expect(rectOf(document.querySelector('[data-testid="zone-1"]')!)).toEqual(band);
    // An emergency message covers the screen's rectangle, whatever scene is under it.
    layer.setFrame(manifest);
    layer.show(MESSAGE);
    expect(rectOf(document.querySelector('.emergency-box')!)).toEqual(display);

    // The event is over: the band's box is gone and the main zone has the screen again.
    stage.place(0, zones.mainView(whole, fallback));
    zones.show(fallback);
    expect(rectOf(mainBox)).toEqual(display);
    expect(document.querySelector('[data-testid="zone-1"]')).toBeNull();
  });
});

describe('DomStage: a zone that shows nothing', () => {
  it('leaves nothing of its box over a later layout, and is shown again where it next plays', () => {
    const half = { width: WALL.width, height: WALL.height / 2 };
    const top = { x: 0, y: 0, ...half };
    const bottom = { x: 0, y: half.height, ...half };
    const viewsOf = (main: typeof top, band: typeof top) =>
      manifestZones(
        makeManifestV5(
          [main, band].map((rect) => ({ rect, items: [makeAppItem()] })),
          { canvas: WALL, contentRect: null },
        ),
      );
    const [mainBefore, bandBefore] = viewsOf(top, bottom);
    const [mainAfter, bandAfter] = viewsOf(bottom, top);
    if (!mainBefore || !bandBefore || !mainAfter || !bandAfter) throw new Error('no views');
    const { stage } = page();
    cleanup.push(() => {
      stage.dispose();
    });
    const main = stage.box(0);
    const band = stage.box(1);
    stage.place(0, mainBefore);
    stage.place(1, bandBefore);
    const bandWas = rectOf(band);
    // Nothing in the band may play now; the next publication puts the main zone where it was.
    stage.release(1);
    stage.place(0, mainAfter);
    expect(rectOf(main)).toEqual(bandWas);
    // The band's opaque box takes up no part of the window.
    expect(rectOf(band)).toEqual({ x: 0, y: 0, width: 0, height: 0 });

    stage.place(1, bandAfter);
    const back = rectOf(band);
    expect(back.height).toBe(bandWas.height);
    expect(back.y + back.height).toBe(bandWas.y);
  });
});

describe('DomStage: two zones that touch, each showing a video, on a turned and scaled screen', () => {
  /** A video that shows plain white, playing in `box` as the presenter's layer holds it. */
  async function whiteVideo(box: HTMLElement): Promise<void> {
    const source = document.createElement('canvas');
    source.width = 64;
    source.height = 64;
    const context = source.getContext('2d');
    const paint = (): void => {
      if (context === null) return;
      context.fillStyle = '#fff';
      context.fillRect(0, 0, source.width, source.height);
    };
    paint();
    const stream = source.captureStream(30);
    const timer = setInterval(paint, 20);
    cleanup.push(() => {
      clearInterval(timer);
      for (const track of stream.getTracks()) track.stop();
    });
    const video = document.createElement('video');
    video.muted = true;
    video.style.objectFit = 'fill';
    video.srcObject = stream;
    const layer = document.createElement('div');
    layer.className = 'layer';
    layer.append(video);
    box.append(layer);
    await video.play();
    await new Promise((resolve) => video.requestVideoFrameCallback(resolve));
  }

  /** The columns of the window, inside the white picture, that are dark over most of its height. */
  async function darkColumns(): Promise<number[]> {
    const base64 = await frame.screenshot({ save: false });
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const copy = document.createElement('canvas');
    copy.width = image.width;
    copy.height = image.height;
    const context = copy.getContext('2d');
    if (context === null) throw new Error('no 2d context');
    context.drawImage(image, 0, 0);
    const { data, width, height } = context.getImageData(0, 0, image.width, image.height);
    const white = Array.from({ length: width }, (_, x) => {
      let count = 0;
      for (let y = 0; y < height; y += 1) if ((data[(y * width + x) * 4] ?? 0) > 225) count += 1;
      return count;
    });
    const most = Math.max(...white);
    expect(most, 'the videos are on the picture').toBeGreaterThan(height / 2);
    const lit = (count: number): boolean => count > most / 2;
    const [first, last] = [white.findIndex(lit), white.findLastIndex(lit)];
    return white.flatMap((count, x) => (x > first && x < last && !lit(count) ? [x] : []));
  }

  it.each([
    { window: [1366, 768], canvas: [1080, 1920], rotation: 90, split: 1152 },
    { window: [760, 365], canvas: [1920, 1080], rotation: 270, split: 385 },
  ] as const)(
    'leaves no black line between them: canvas $canvas in a window of $window, rotation $rotation',
    async ({ window: [across, down], canvas: [width, height], rotation, split }) => {
      const before = [innerWidth, innerHeight] as const;
      await frame.viewport(across, down);
      cleanup.push(() => frame.viewport(...before));
      const views = manifestZones(
        makeManifestV5(
          [
            { rect: { x: 0, y: 0, width, height: split }, items: [makeAppItem()] },
            { rect: { x: 0, y: split, width, height: height - split }, items: [makeAppItem()] },
          ],
          { canvas: { width, height }, contentRect: null, rotation },
        ),
      );
      const { stage } = page();
      // The player's other screens lie over the stage; this page would show only them.
      document.querySelector('#screen')?.remove();
      cleanup.push(() => {
        stage.dispose();
      });
      for (const [zone, view] of views.entries()) {
        await whiteVideo(stage.box(zone));
        stage.place(zone, view);
      }
      expect(await darkColumns()).toEqual([]);
    },
  );
});

describe('DomStage: a content rectangle that does not fit is fitted and said (CMS-87)', () => {
  it('scales the canvas into the window, centred, and reports the area', () => {
    const canvas = { width: 16_000, height: 9_000 };
    const manifest = makeManifestV3([makeAppItem()], {
      canvas,
      contentRect: { x: 0, y: 0, ...canvas },
    });
    const { stage, placements } = page();
    cleanup.push(() => {
      stage.dispose();
    });
    const box = stage.box(0);
    stage.place(0, manifest);
    expect(placements.at(-1)).toEqual({ kind: 'does-not-fit', area: { x: 0, y: 0, ...canvas } });
    const got = rectOf(box);
    const scale = Math.min(innerWidth / canvas.width, innerHeight / canvas.height);
    // Each side on the nearest whole pixel.
    const left = (innerWidth - canvas.width * scale) / 2;
    const top = (innerHeight - canvas.height * scale) / 2;
    for (const [side, exact] of [
      [got.x, left],
      [got.y, top],
      [got.x + got.width, innerWidth - left],
      [got.y + got.height, innerHeight - top],
    ] as const) {
      expect(Math.abs(side - exact)).toBeLessThanOrEqual(0.5);
    }
  });

  it('a screen with no content rectangle is fitted and says nothing', () => {
    const manifest = makeManifestV3([makeAppItem()], { canvas: WALL, contentRect: null });
    const { stage, placements } = page();
    cleanup.push(() => {
      stage.dispose();
    });
    const box = stage.box(0);
    stage.place(0, manifest);
    expect(placements.at(-1)).toEqual({ kind: 'fitted' });
    // Scaled up to the window: larger than the wall's own pixels.
    expect(rectOf(box).width).toBeGreaterThan(WALL.width);
  });
});

// `boxInView` is worked out from a zone's own view, since a zone that takes a new canvas or
// rotation before the main zone has no box on the page yet. Here it is held against the page
// wherever the page has the box: every rotation, fitted and at scale 1, with and without zones.
describe('DomStage: where a zone’s box is as its viewer sees it', () => {
  /** The same four lengths read off the page, as the viewer of a turned screen sees them. */
  function measured(box: Element, root: Element, rotation: Rotation) {
    const [at, all] = [box.getBoundingClientRect(), root.getBoundingClientRect()];
    const turned = rotation === 90 || rotation === 270;
    return {
      width: turned ? at.height : at.width,
      height: turned ? at.width : at.height,
      viewHeight: turned ? all.width : all.height,
      // The side of the window that the viewer's floor is on.
      above: {
        0: all.bottom - at.bottom,
        90: at.left - all.left,
        180: at.top - all.top,
        270: all.right - at.right,
      }[rotation],
    };
  }
  function agrees(
    stage: DomStage,
    root: Element,
    zone: number,
    rotation: Rotation,
    what: string,
  ): void {
    const said = stage.boxInView(zone);
    const seen = measured(stage.box(zone), root, rotation);
    expect(said, what).not.toBeNull();
    for (const side of ['width', 'height', 'viewHeight', 'above'] as const) {
      expect(said?.[side], `${what}: ${side}`).toBeCloseTo(seen[side], 1);
    }
    expect(seen.width, what).toBeGreaterThan(0);
  }
  /** The views of a layout as the player makes them (`adopt` notes the screen's rectangle). */
  async function adopted(manifest: ReturnType<typeof makeManifestV5>) {
    const session = new AbortController();
    const loads: (() => Promise<unknown>)[] = [];
    const zones = new ZoneSet({
      createPresenter: () => ({
        show: () => Promise.reject(new Error('not used')),
        clear: () => undefined,
        inUse: () => new Set<string>(),
        remove: () => undefined,
      }),
      createLoop: (_zone, _presenter, load) => {
        loads.push(load);
        return { start: () => undefined, wake: () => undefined };
      },
      signal: session.signal,
    });
    cleanup.push(() => {
      session.abort();
    });
    const main = zones.adopt(manifest);
    const band = (await loads[0]?.()) as typeof main;
    if (main === null || band === null) throw new Error('no views');
    return [main, band] as const;
  }
  const tall = (rotation: Rotation) =>
    rotation === 90 || rotation === 270 ? { width: 96, height: 160 } : WALL;

  it.each(ROTATIONS)('rotation %i: one playlist, fitted, at scale 1 and too large', (rotation) => {
    const canvas = tall(rotation);
    for (const [what, view] of [
      ['fitted', makeManifestV3([makeAppItem()], { canvas, contentRect: null, rotation })],
      ['at scale 1', wallScreen(rotation)],
      [
        'too large for the window',
        makeManifestV3([makeAppItem()], {
          canvas: { width: 16_000, height: 9_000 },
          contentRect: { x: 0, y: 0, width: 16_000, height: 9_000 },
          rotation,
        }),
      ],
    ] as const) {
      const { root, stage } = page();
      stage.box(0);
      stage.place(0, view);
      agrees(stage, root, 0, rotation, what);
      stage.dispose();
      document.body.replaceChildren();
    }
  });

  it.each(ROTATIONS)('rotation %i: two zones, fitted and at scale 1', async (rotation) => {
    const canvas = tall(rotation);
    const [w, h] = [canvas.width, canvas.height];
    for (const [what, contentRect] of [
      ['fitted', null],
      ['at scale 1', { x: 16, y: 16, width: w - 32, height: h - 32 }],
    ] as const) {
      const [main, band] = await adopted(
        makeManifestV5(
          [
            { rect: { x: 16, y: 16, width: w - 32, height: h - 48 }, items: [makeAppItem()] },
            { rect: { x: 16, y: h - 32, width: w - 32, height: 16 }, items: [makeAppItem()] },
          ],
          { canvas, contentRect, rotation },
        ),
      );
      const { root, stage } = page();
      stage.box(0);
      stage.box(1);
      stage.place(0, main);
      stage.place(1, band);
      agrees(stage, root, 0, rotation, `${what}, the main zone`);
      agrees(stage, root, 1, rotation, `${what}, the band`);
      stage.dispose();
      document.body.replaceChildren();
    }
  });

  it('says where a later zone will be when it takes a new canvas before the main zone does', async () => {
    const zonesOf = (by: number, rotation: Rotation) =>
      adopted(
        makeManifestV5(
          [
            { rect: { x: 0, y: 0, width: 160 * by, height: 64 * by }, items: [makeAppItem()] },
            {
              rect: { x: 0, y: 64 * by, width: 160 * by, height: 32 * by },
              items: [makeAppItem()],
            },
          ],
          { canvas: { width: 160 * by, height: 96 * by }, contentRect: null, rotation },
        ),
      );
    const [main, band] = await zonesOf(1, 0);
    for (const [by, rotation] of [
      [2, 0],
      [1, 180],
    ] as const) {
      const { root, stage, hidden } = page();
      stage.box(0);
      const box = stage.box(1);
      stage.place(0, main);
      stage.place(1, band);
      expect(hidden.at(-1)).toEqual([]);
      const [mainNow, bandNow] = await zonesOf(by, rotation);
      stage.place(1, bandNow);
      // Not on the page until the main zone follows, and already said as it will be.
      expect(box.hidden).toBe(true);
      // Told at once, so that a video in it is not heard either (CMS-242).
      expect(hidden.at(-1)).toEqual([1]);
      const said = stage.boxInView(1);
      expect(said).not.toBeNull();
      stage.place(0, mainNow);
      expect(box.hidden).toBe(false);
      expect(hidden.at(-1)).toEqual([]);
      expect(stage.boxInView(1)).toEqual(said);
      agrees(stage, root, 1, rotation, `canvas times ${String(by)}, turned ${String(rotation)}`);
      stage.dispose();
      document.body.replaceChildren();
    }
  });
});
