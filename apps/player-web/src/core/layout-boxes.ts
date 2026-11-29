import { manifestV2Facts, type Manifest, type Rotation } from '@tinnox/contracts';
import {
  canvasToViewport,
  effectiveContentRect,
  stageTransform,
  type FloatRect,
  type Size,
} from '@tinnox/domain';

/** What the stage applies to the DOM: the canvas and the box of every zone it may show. */
export interface StageLayout {
  readonly rotation: Rotation;
  /** The CSS transform, with origin 0 0, that turns the laid-out canvas onto the window; '' at 0. */
  readonly prefix: string;
  /** The canvas in the turned frame, in px: where it lands and its size. */
  readonly canvas: FloatRect;
  /** `data-canvas`: the frame's canvas as `{width}x{height}`. */
  readonly label: string;
  /**
   * The box of each zone whose view was planned for the frame's canvas and rotation, in px,
   * relative to the canvas. A zone of `views` with no entry here is hidden.
   */
  readonly boxes: ReadonlyMap<number, FloatRect>;
}

/** To a thousandth of a pixel, the precision the stage writes to the DOM. */
function milli(value: number): number {
  return Math.round(value * 1000) / 1000;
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
 * Lays the canvas of `frame` out in a window of size `stage`: scaled to fit, centred and turned
 * for the frame's rotation, with one box per zone of `views`. Null while the window has no size.
 *
 * A zone's rectangle is in the pixels of the canvas its own view was planned for, so only a view
 * planned for the frame's canvas and rotation gets a box (LYX-01). The other kind is a band still
 * inside a video of the previous publication after the screen's canvas or rotation changed: laid
 * out in the new canvas's scale it would be clipped and cover the new main zone, so it is hidden
 * until it adopts the new publication at its next item.
 *
 * Edges are rounded, not sizes, all in window pixels: an edge two zones share in canvas pixels is
 * the same thousandth of a pixel for both, and rounding is monotone, so a box inside the canvas
 * stays inside it, and the canvas inside the window.
 */
export function layoutBoxes(
  frame: Manifest,
  views: ReadonlyMap<number, Manifest>,
  stage: Size,
): StageLayout | null {
  if (stage.width <= 0 || stage.height <= 0) return null;
  const { rotation } = manifestV2Facts(frame);
  // A screen mounted on its side: lay the canvas out in the turned frame, then turn it.
  const { viewport, prefix } = stageTransform(rotation, stage);
  const { scale, offsetX, offsetY } = canvasToViewport(frame.canvas, viewport);
  const left = milli(offsetX);
  const top = milli(offsetY);
  const boxes = new Map<number, FloatRect>();
  for (const [zone, view] of views) {
    if (!sameCanvas(view, frame, rotation)) continue;
    const rect = effectiveContentRect(view.canvas, view.contentRect);
    const x0 = milli(offsetX + rect.x * scale);
    const x1 = milli(offsetX + (rect.x + rect.width) * scale);
    const y0 = milli(offsetY + rect.y * scale);
    const y1 = milli(offsetY + (rect.y + rect.height) * scale);
    boxes.set(zone, {
      x: milli(x0 - left),
      y: milli(y0 - top),
      width: milli(x1 - x0),
      height: milli(y1 - y0),
    });
  }
  return {
    rotation,
    prefix,
    canvas: {
      x: left,
      y: top,
      width: milli(milli(offsetX + frame.canvas.width * scale) - left),
      height: milli(milli(offsetY + frame.canvas.height * scale) - top),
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
