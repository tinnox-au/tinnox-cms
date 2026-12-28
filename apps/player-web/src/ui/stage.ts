import type { Manifest } from '@tinnox/contracts';
import type { Size } from '@tinnox/domain';
import { canvasZone, layoutBoxes, type StagePlacement } from '../core/layout-boxes.ts';
import { displayRectOf } from '../core/zones.ts';
import { el } from './dom.ts';

/**
 * Hears how every layout met the window, so the player can report a misfit, and which zones show
 * something and are not in the picture, so that they are not heard either.
 */
export type PlacementListener = (
  placement: StagePlacement,
  window: Size,
  hidden: ReadonlySet<number>,
) => void;

/**
 * The publication canvas in the window: `.canvas` (test id `canvas`), turned for the screen's
 * rotation and either scaled to fit and centred or, for a screen with a content rectangle that
 * fits, at scale 1 from the top-left (`layoutBoxes`), with one box per zone. Zone 0's box is `.content` with test
 * id `content`; zone n's box is `.content` with test id `zone-{n}`. The canvas shows while at
 * least one zone shows something. One window resize listener, removed in `dispose`.
 */
export class DomStage {
  readonly #root: HTMLElement;
  readonly #canvasEl: HTMLDivElement;
  readonly #boxes = new Map<number, HTMLDivElement>();
  /** How many layers with controls are on the stage (holdControls). */
  #controls = 0;
  /** The view each showing zone's box was last placed from. */
  readonly #views = new Map<number, Manifest>();
  /** What the canvas follows: zone 0's last view, or a secondary zone's while zone 0 shows nothing. */
  #frame: { readonly zone: number; readonly view: Manifest } | null = null;
  readonly #onPlacement: PlacementListener | undefined;
  readonly #onResize = (): void => {
    this.#layout();
  };

  constructor(root: HTMLElement, onPlacement?: PlacementListener) {
    this.#root = root;
    this.#onPlacement = onPlacement;
    this.#canvasEl = el('div', { className: 'canvas' });
    this.#canvasEl.setAttribute('data-testid', 'canvas');
    this.#canvasEl.hidden = true;
    root.replaceChildren(this.#canvasEl);
    addEventListener('resize', this.#onResize);
  }

  /** The box of a zone, created (and appended to the canvas) on first use. A presenter puts its layers in it. */
  box(zone: number): HTMLDivElement {
    let box = this.#boxes.get(zone);
    if (box === undefined) {
      box = el('div', { className: 'content' });
      box.setAttribute('data-testid', zone === 0 ? 'content' : `zone-${zone}`);
      // Appended in zone order, so during a change of layout a later zone draws on top.
      this.#canvasEl.append(box);
      this.#boxes.set(zone, box);
    }
    return box;
  }

  /**
   * Lays out the zone's box from its view (`layoutBoxes`), marks the zone as showing and shows the
   * canvas. The canvas itself (size, scale, rotation, `data-canvas`) follows the view zone 0 last
   * placed; a zone 1 or higher sets it only while zone 0 shows nothing.
   */
  place(zone: number, view: Manifest): void {
    // A zone that was removed while its item was being prepared stays off the canvas.
    if (!this.#boxes.has(zone)) return;
    this.#views.set(zone, view);
    if (zone === 0 || !this.#views.has(0)) this.#frame = { zone, view };
    this.#layout();
    this.#canvasEl.hidden = false;
  }

  /**
   * The zone shows nothing, so its opaque box is hidden until it is placed again: left where it
   * was, it would cover a later layout. The canvas is hidden when no zone shows anything. When the
   * zone the canvas followed lets go, the canvas follows another zone still showing (`canvasZone`).
   */
  release(zone: number): void {
    this.#views.delete(zone);
    const box = this.#boxes.get(zone);
    if (box !== undefined) box.hidden = true;
    const next = canvasZone(this.#frame?.zone ?? null, this.#views.keys());
    if (next === null) {
      this.#canvasEl.hidden = true;
      return;
    }
    const view = this.#views.get(next);
    if (next === this.#frame?.zone || view === undefined) return;
    this.#frame = { zone: next, view };
    this.#layout();
  }

  /**
   * Where a showing zone's box is as its viewer sees it, in CSS px: its size, the height of the
   * whole picture, and how far the box ends above the picture's lower edge. A turned screen's
   * viewer sees the window's sides swapped. Null while the zone shows nothing.
   *
   * Worked out from the zone's own view as `layoutBoxes` lays it out, not read off the page: a
   * zone that takes a publication with another canvas or rotation before the main zone does has
   * no box on the page until the main zone follows (LYX-01), and what is asked is the place it
   * will have then.
   */
  boxInView(zone: number): (Size & { readonly viewHeight: number; readonly above: number }) | null {
    const view = this.#views.get(zone);
    if (view === undefined || !this.#boxes.has(zone)) return null;
    const window = { width: this.#root.clientWidth, height: this.#root.clientHeight };
    const layout = layoutBoxes(view, new Map([[zone, view]]), window, displayRectOf(view));
    const box = layout?.boxes.get(zone);
    if (layout === null || box === undefined) return null;
    const { rotation, canvas } = layout;
    const viewHeight = rotation === 90 || rotation === 270 ? window.width : window.height;
    // The canvas is laid out as its viewer sees it and then turned. Fitted, that frame is the
    // whole window. At scale 1 it is the canvas itself, whose turned footprint starts at the
    // window's top-left: the viewer's floor is the window's own lower or right edge at 0 and
    // 270 degrees, and the footprint's edge at 90 and 180.
    const floor =
      layout.placement.kind === 'one-to-one' && (rotation === 90 || rotation === 180)
        ? view.canvas.height
        : viewHeight;
    const px = (value: number): number => Math.round(value * 100) / 100;
    return {
      width: px(box.width),
      height: px(box.height),
      viewHeight: px(viewHeight),
      above: px(floor - (canvas.y + box.y + box.height)),
    };
  }

  /**
   * The page hides the stage from assistive technology, since signage is pictures (index.html).
   * It may not while a button is in it: a keyboard reaches one that nothing names. Until the
   * returned call.
   */
  holdControls(): () => void {
    this.#controls += 1;
    this.#root.removeAttribute('aria-hidden');
    return () => {
      this.#controls -= 1;
      if (this.#controls === 0) this.#root.setAttribute('aria-hidden', 'true');
    };
  }

  /** Takes a zone's box off the canvas (zones 1 and up). */
  remove(zone: number): void {
    this.release(zone);
    this.#boxes.get(zone)?.remove();
    this.#boxes.delete(zone);
  }

  /** Removes the resize listener and hides the canvas. */
  dispose(): void {
    removeEventListener('resize', this.#onResize);
    this.#canvasEl.hidden = true;
  }

  /**
   * One pass over the canvas and every showing box, each from its own last view, as
   * `layoutBoxes` lays them out. A secondary zone never changes the canvas while zone 0 shows
   * something, so it moves only its own box. A showing zone that `layoutBoxes` gives no box (its
   * view was planned for another canvas or rotation, LYX-01) is hidden until it is placed again.
   */
  #layout(): void {
    const frame = this.#frame?.view;
    if (frame === undefined) return;
    const window = { width: this.#root.clientWidth, height: this.#root.clientHeight };
    const layout = layoutBoxes(frame, this.#views, window, displayRectOf(frame));
    if (layout === null) return;
    const px = (value: number): string => `${value}px`;
    const { canvas } = layout;
    const canvasStyle = this.#canvasEl.style;
    if (layout.rotation === 0) {
      canvasStyle.left = px(canvas.x);
      canvasStyle.top = px(canvas.y);
      canvasStyle.transform = '';
    } else {
      canvasStyle.left = '0px';
      canvasStyle.top = '0px';
      canvasStyle.transform = `${layout.prefix} translate(${px(canvas.x)},${px(canvas.y)})`;
    }
    canvasStyle.width = px(canvas.width);
    canvasStyle.height = px(canvas.height);
    const hidden = new Set<number>();
    for (const zone of this.#views.keys()) {
      const box = this.#boxes.get(zone);
      if (box === undefined) continue;
      const rect = layout.boxes.get(zone);
      box.hidden = rect === undefined;
      if (rect === undefined) {
        hidden.add(zone);
        continue;
      }
      box.style.left = px(rect.x);
      box.style.top = px(rect.y);
      box.style.width = px(rect.width);
      box.style.height = px(rect.height);
    }
    this.#canvasEl.dataset.canvas = layout.label;
    this.#onPlacement?.(layout.placement, window, hidden);
  }
}
