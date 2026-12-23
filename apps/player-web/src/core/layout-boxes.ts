import { manifestV2Facts, type Manifest, type Rect, type Rotation } from '@tinnox/contracts';
import {
  canvasToViewport,
  effectiveContentRect,
  stageTransform,
  turnedRect,
  turnedSize,
  type FloatRect,
  type Size,
} from '@tinnox/domain';

/**
 * How the canvas meets the window (CMS-87, DEC-46 B). A screen with no content rectangle is
 * `fitted`: scaled to fit and centred. A screen with one is `one-to-one` when the rectangle fits:
 * the canvas is drawn at scale 1 with its turned footprint's top-left at the window's (0,0), so
 * a sending box that crops a fixed region of the signal always shows the same pixels, whatever
 * the output mode. When the rectangle does not fit it is fitted like any other screen, as
 * `does-not-fit`, which the player reports. `area` is where the rectangle lands at scale 1, in
 * window px.
 */
export type StagePlacement =
  | { readonly kind: 'fitted' }
  | { readonly kind: 'one-to-one'; readonly area: Rect }
  | { readonly kind: 'does-not-fit'; readonly area: Rect };

/** What the stage applies to the DOM: the canvas and the box of every zone it may show. */
export interface StageLayout {
  readonly rotation: Rotation;
  readonly placement: StagePlacement;
  /** The CSS transform, with origin 0 0, that turns the laid-out canvas onto the window; '' at 0. */
  readonly prefix: string;
  /** The canvas in the turned frame, in whole px: where it lands and its size. */
  readonly canvas: FloatRect;
  /** `data-canvas`: the frame's canvas as `{width}x{height}`. */
  readonly label: string;
  /**
   * The box of each zone whose view was planned for the frame's canvas and rotation, in px,
   * relative to the canvas. A zone of `views` with no entry here is hidden.
   */
  readonly boxes: ReadonlyMap<number, FloatRect>;
}

/**
 * To 1/64 px, the unit Chromium lays out in (at a whole-number device pixel ratio). It cuts any
 * finer length down to one, a box's left and its width apart, so a box could end a unit before
 * its neighbour starts: a black line between two zones that touch. Sums and differences of these
 * values are exact.
 */
function snap(value: number): number {
  return Math.round(value * 64) / 64;
}

/** True when two views were planned for one canvas: the same size and the same rotation. */
function sameCanvas(view: Manifest, frame: Manifest, rotation: Rotation): boolean {
  return (
    view.canvas.width === frame.canvas.width &&
    view.canvas.height === frame.canvas.height &&
    manifestV2Facts(view).rotation === rotation
  );
}

/**
 * Lays the canvas of `frame` out in a window of size `stage`, turned for the frame's rotation,
 * with one box per zone of `views`. Null while the window has no size.
 *
 * `display` is the content rectangle of the screen `frame` was published for, or null when it has
 * none. It is not `frame.contentRect`: a zone's view carries the zone's rectangle there
 * (`manifestZones`). With none the canvas is scaled to fit and centred; with one that fits the
 * window it is drawn at scale 1 from the window's top-left (`StagePlacement`).
 *
 * A zone's rectangle is in the pixels of the canvas its own view was planned for, so only a view
 * planned for the frame's canvas and rotation gets a box (LYX-01). The other kind is a band still
 * inside a video of the previous publication after the screen's canvas or rotation changed: laid
 * out in the new canvas's scale it would be clipped and cover the new main zone, so it is hidden
 * until it adopts the new publication at its next item.
 *
 * Edges are rounded (`snap`), not sizes, all in window pixels: an edge two zones share in canvas
 * pixels is one edge on screen, and rounding is monotone, so a box inside the canvas stays inside
 * it, and a fitted canvas inside the window. The canvas itself is rounded outwards to whole
 * pixels: turned by CSS at a fraction of a pixel, it would be blurred, with a dark line where two
 * zones touch. What that adds is black, as the window around it is. At scale 1 only the content
 * rectangle is inside the window for sure; the rest of the canvas is black and may run past its
 * edges.
 */
export function layoutBoxes(
  frame: Manifest,
  views: ReadonlyMap<number, Manifest>,
  stage: Size,
  display: Rect | null,
): StageLayout | null {
  if (stage.width <= 0 || stage.height <= 0) return null;
  const { rotation } = manifestV2Facts(frame);
  const area = display === null ? null : turnedRect(frame.canvas, display, rotation);
  const oneToOne =
    area !== null && area.x + area.width <= stage.width && area.y + area.height <= stage.height;
  // A screen mounted on its side: lay the canvas out in the turned frame, then turn it. At scale
  // 1 the frame is the canvas itself, turned inside its own footprint and not inside the window,
  // so the footprint's top-left is the window's at every rotation.
  const { viewport, prefix } = stageTransform(
    rotation,
    oneToOne ? turnedSize(frame.canvas, rotation) : stage,
  );
  const { scale, offsetX, offsetY } = oneToOne
    ? { scale: 1, offsetX: 0, offsetY: 0 }
    : canvasToViewport(frame.canvas, viewport);
  const left = Math.floor(snap(offsetX));
  const top = Math.floor(snap(offsetY));
  const boxes = new Map<number, FloatRect>();
  for (const [zone, view] of views) {
    if (!sameCanvas(view, frame, rotation)) continue;
    const rect = effectiveContentRect(view.canvas, view.contentRect);
    const x0 = snap(offsetX + rect.x * scale);
    const x1 = snap(offsetX + (rect.x + rect.width) * scale);
    const y0 = snap(offsetY + rect.y * scale);
    const y1 = snap(offsetY + (rect.y + rect.height) * scale);
    boxes.set(zone, {
      x: x0 - left,
      y: y0 - top,
      width: x1 - x0,
      height: y1 - y0,
    });
  }
  return {
    rotation,
    placement:
      area === null ? { kind: 'fitted' } : { kind: oneToOne ? 'one-to-one' : 'does-not-fit', area },
    prefix,
    canvas: {
      x: left,
      y: top,
      width: Math.ceil(snap(offsetX + frame.canvas.width * scale)) - left,
      height: Math.ceil(snap(offsetY + frame.canvas.height * scale)) - top,
    },
    label: `${frame.canvas.width}x${frame.canvas.height}`,
    boxes,
  };
}

/**
 * The zone whose view the canvas follows once a zone shows nothing: the one it followed while
 * that one still shows, else the lowest zone still showing; null when none does (the canvas is
 * hidden). Without the move a band hidden for being on another canvas (LYX-01) would stay hidden
 * after the main zone let go, while it is all there is to see.
 */
export function canvasZone(followed: number | null, showing: Iterable<number>): number | null {
  let lowest: number | null = null;
  for (const zone of showing) {
    if (zone === followed) return zone;
    if (lowest === null || zone < lowest) lowest = zone;
  }
  return lowest;
}
