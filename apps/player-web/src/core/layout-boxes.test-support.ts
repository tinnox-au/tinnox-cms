// fast-check generators for the stage's layout of zone boxes (LYX-01, adoption plan step 38).
//
// Choosing a generator: a publication is a screen (a canvas the display schema accepts, with or
// without a content rectangle inside it, and a rotation) and a zone set in that screen's pixels,
// as the planner hands it to the player: the content area cut by guillotine cuts into two to four
// boxes of at least 16 px each way, so the boxes never overlap, edges are shared and the main
// zone comes first. It is built as a version 5 manifest and split into its zones' views with
// manifestZones, the player's own reading; layout-boxes.property.test.ts checks that each
// manifest parses with ManifestV5Schema. A counterexample whose manifest fails that self-check is
// a generator bug, not a product bug: fix the generator first.
//
// A handover is two publications on two screens, and which view each zone shows at one instant
// while the zones adopt the second at their own next item: zone 0's view is the frame, unless
// zone 0 shows nothing; a zone of both may still show the first. Edges: a random side almost
// never lands on a limit, so sides, stage sizes and cut positions are drawn at their limits about
// a third of the time, and the second screen is the first one turned or reshaped about half the
// time, so equal and unequal canvases both come up often.
import fc from 'fast-check';
import {
  ABSOLUTE,
  ROTATIONS,
  manifestZones,
  type Canvas,
  type Manifest,
  type ManifestV5,
  type Rect,
  type Rotation,
} from '@tinnox/contracts';
import { effectiveContentRect, type Size } from '@tinnox/domain';
import { makeAppItem, makeManifestV5 } from './fakes.test-support.ts';

const MIN = ABSOLUTE.minCanvasSidePx;
const MAX = ABSOLUTE.maxCanvasSidePx;

/** An integer of [min, max], drawn at either limit about a third of the time. */
function edgy(min: number, max: number): fc.Arbitrary<number> {
  return fc.oneof(
    { weight: 2, arbitrary: fc.integer({ min, max }) },
    { weight: 1, arbitrary: fc.constantFrom(min, max) },
  );
}

export interface Screen {
  readonly canvas: Canvas;
  readonly contentRect: Rect | null;
  readonly rotation: Rotation;
}

/** One span of `total`: a start and a length of at least MIN, ending inside it. */
function span(total: number): fc.Arbitrary<{ start: number; length: number }> {
  return edgy(MIN, total).chain((length) =>
    edgy(0, total - length).map((start) => ({ start, length })),
  );
}

/** Screens the display schema accepts: a canvas, an optional content rectangle inside it, a rotation. */
export const screenArb: fc.Arbitrary<Screen> = fc
  .record({ width: edgy(MIN, MAX), height: edgy(MIN, MAX) })
  .chain((canvas) =>
    fc.record({
      canvas: fc.constant(canvas),
      contentRect: fc.option(
        fc
          .tuple(span(canvas.width), span(canvas.height))
          .map(([h, v]) => ({ x: h.start, y: v.start, width: h.length, height: v.length })),
        { nil: null },
      ),
      rotation: fc.constantFrom(...ROTATIONS),
    }),
  );

/** One guillotine cut: which box (modulo the count), which way, and where (a fraction, or a limit). */
const cutArb = fc.record({
  box: fc.nat(),
  vertical: fc.boolean(),
  at: fc.oneof(fc.double({ min: 0, max: 1, noNaN: true }), fc.constantFrom(0, 1)),
});

/** Splits `box` in two, each part at least MIN px that way, or returns null when it cannot. */
function cut(box: Rect, vertical: boolean, at: number): [Rect, Rect] | null {
  const extent = vertical ? box.width : box.height;
  if (extent < 2 * MIN) return null;
  const first = MIN + Math.round(at * (extent - 2 * MIN));
  return vertical
    ? [
        { ...box, width: first },
        { ...box, x: box.x + first, width: box.width - first },
      ]
    : [
        { ...box, height: first },
        { ...box, y: box.y + first, height: box.height - first },
      ];
}

/** Cuts the content area into up to four zones; a cut that cannot be made where drawn is tried elsewhere. */
function zonesOf(area: Rect, cuts: readonly { box: number; vertical: boolean; at: number }[]) {
  let boxes: Rect[] = [area];
  for (const { box, vertical, at } of cuts) {
    for (let tried = 0; tried < boxes.length * 2; tried += 1) {
      const n = (box + Math.floor(tried / 2)) % boxes.length;
      const target = boxes[n];
      const split = target === undefined ? null : cut(target, vertical !== (tried % 2 === 1), at);
      if (split !== null) {
        boxes = [...boxes.slice(0, n), ...split, ...boxes.slice(n + 1)];
        break;
      }
    }
  }
  return boxes;
}

export interface Publication {
  readonly screen: Screen;
  readonly manifest: ManifestV5;
  /** manifestZones(manifest): [0] is the main zone's view. */
  readonly views: readonly Manifest[];
}

function publicationOf(screen: Screen, zones: readonly Rect[], id: string): Publication {
  const manifest = makeManifestV5(
    zones.map((rect) => ({ rect, items: [makeAppItem()] })),
    {
      publicationId: id,
      canvas: screen.canvas,
      contentRect: screen.contentRect,
      rotation: screen.rotation,
    },
  );
  return { screen, manifest, views: manifestZones(manifest) };
}

/** A publication on `screens`: two to four zones over its content area (screens too small for two are drawn again). */
function publicationArb(screens: fc.Arbitrary<Screen>, id: string): fc.Arbitrary<Publication> {
  return fc
    .tuple(screens, fc.array(cutArb, { minLength: 1, maxLength: ABSOLUTE.maxLayoutZones - 1 }))
    .map(([screen, cuts]) => ({
      screen,
      zones: zonesOf(effectiveContentRect(screen.canvas, screen.contentRect), cuts),
    }))
    .filter(({ zones }) => zones.length >= 2)
    .map(({ screen, zones }) => publicationOf(screen, zones, id));
}

const FIRST_ID = '11111111-1111-4111-8111-111111111111';
const SECOND_ID = '22222222-2222-4222-8222-222222222222';

export const publicationArbOf = (id = FIRST_ID): fc.Arbitrary<Publication> =>
  publicationArb(screenArb, id);

/** A window of the size a browser reports (whole pixels), small ones and the canvas limit included. */
export const stageArb: fc.Arbitrary<Size> = fc.record({
  width: edgy(1, MAX),
  height: edgy(1, MAX),
});

/** The second screen: drawn afresh, or the first one turned, or with its canvas sides swapped. */
function nextScreenArb(first: Screen): fc.Arbitrary<Screen> {
  return fc.oneof(
    screenArb,
    fc.constantFrom(...ROTATIONS).map((rotation) => ({ ...first, rotation })),
    fc.constant({
      canvas: { width: first.canvas.height, height: first.canvas.width },
      contentRect: null,
      rotation: first.rotation,
    }),
  );
}

export interface Handover {
  readonly stage: Size;
  readonly first: Publication;
  readonly second: Publication;
  /** The view the canvas follows. */
  readonly frame: Manifest;
  /** The view each showing zone's box was last placed from, by zone number. */
  readonly views: ReadonlyMap<number, Manifest>;
}

/**
 * One instant of a handover from `first` to `second`. Zone 0 shows the first or the second
 * publication's main view, or nothing (and the frame is then a band's view); each band of the
 * second shows its new view, or, when the first had that zone too, may still show the old one,
 * or shows nothing. Zones only the first had are gone (the zone set removes them at once).
 */
export const handoverArb: fc.Arbitrary<Handover> = publicationArbOf(FIRST_ID).chain((first) =>
  fc
    .record({
      stage: stageArb,
      second: publicationArb(nextScreenArb(first.screen), SECOND_ID),
      main: fc.constantFrom('first' as const, 'second' as const, 'none' as const),
      // What zones 1 to 3 show: 0 its old view, 1 its new view, 2 nothing.
      bands: fc.array(fc.nat({ max: 2 }), { minLength: 3, maxLength: 3 }),
      // While zone 0 shows nothing: which view the canvas still follows.
      kept: fc.nat(),
    })
    .map(({ stage, second, main, bands, kept }) => {
      const views = new Map<number, Manifest>();
      const zero = main === 'first' ? first.views[0] : second.views[0];
      if (main !== 'none' && zero !== undefined) views.set(0, zero);
      second.views.forEach((view, n) => {
        if (n === 0) return;
        const old = first.views[n];
        const choice = bands[n - 1] ?? 1;
        if (choice === 0 && old !== undefined) views.set(n, old);
        else if (choice !== 2) views.set(n, view);
      });
      // The canvas follows zone 0. While zone 0 shows nothing it follows zone 0's last view (of
      // either publication), or the view of a band that placed after zone 0 let go.
      const candidates = [
        first.views[0],
        second.views[0],
        ...[...views].flatMap(([n, view]) => (n === 0 ? [] : [view])),
      ].filter((view) => view !== undefined);
      const frame = views.get(0) ?? candidates[kept % candidates.length];
      if (frame === undefined) throw new Error('a publication always has a main zone');
      return { stage, first, second, frame, views };
    }),
);
