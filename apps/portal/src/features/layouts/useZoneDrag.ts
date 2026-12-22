import type { LayoutBox } from '@tinnox/contracts';
import { useRef, type PointerEvent } from 'react';
import {
  canMove,
  dragged,
  snapTolerance,
  unitsFromPixels,
  type Handle,
  type PerAxis,
} from '../../lib/layoutGeometry.ts';
import type { LayoutDraft } from '../../lib/layouts.ts';

/**
 * What ends a drag does: release commits, a cancel or a capture lost before release restores,
 * anything after the end is ignored. The browser fires `lostpointercapture` after every
 * `pointerup`, when the drag is already over, so a finished drag is never reverted.
 */
export function settleDrag(
  active: boolean,
  event: 'up' | 'cancel' | 'lost',
): 'commit' | 'restore' | 'ignore' {
  if (!active) return 'ignore';
  return event === 'up' ? 'commit' : 'restore';
}

/** Movement under this many CSS px is a click. */
const THRESHOLD_PX = 3;

interface Drag {
  readonly pointerId: number;
  /** The zone's outline, which holds the capture: it stays while a handle may come and go. */
  readonly element: HTMLElement;
  readonly index: number;
  readonly handle: Handle;
  readonly draft: LayoutDraft;
  readonly start: readonly LayoutBox[];
  /** The frame's content box in CSS px, measured once at the press. */
  readonly content: { readonly width: number; readonly height: number };
  readonly x: number;
  readonly y: number;
  moved: boolean;
}

export interface ZoneDragOptions {
  /** The draft now; a drag works from the draft at its press. */
  readonly draft: LayoutDraft;
  /** Every box of the draft, or null while an edge does not read: then nothing drags. */
  readonly boxes: readonly LayoutBox[] | null;
  readonly min: PerAxis;
  readonly onSelect: (index: number) => void;
  /** Each move past the threshold: the boxes from the press plus the whole offset. */
  readonly onDrag: (start: LayoutDraft, boxes: readonly LayoutBox[]) => void;
  /** The release of a drag that moved. */
  readonly onCommit: (
    start: LayoutDraft,
    index: number,
    handle: Handle,
    boxes: readonly LayoutBox[],
  ) => void;
  /** A cancel, or a capture lost before release, of a drag that moved. */
  readonly onRestore: (start: LayoutDraft) => void;
}

type Press = (event: PointerEvent<HTMLElement>) => void;

export interface ZoneDrag {
  /** True from a press that starts a drag until its release or cancel. */
  readonly active: () => boolean;
  /** For zone `index`'s outline: a click selects it; a mouse or pen press selects it and, when it has room, moves it. */
  readonly zone: (index: number) => {
    readonly ref: (element: HTMLElement | null) => void;
    readonly onClick: () => void;
    readonly onPointerDown: Press;
    readonly onPointerMove: Press;
    readonly onPointerUp: Press;
    readonly onPointerCancel: Press;
    readonly onLostPointerCapture: Press;
  };
  /** The press on a handle of zone `index`, by any pointer. */
  readonly handle: (index: number, handle: Exclude<Handle, 'move'>) => Press;
}

/**
 * The pointer handlers of the layout canvas (docs/portal-v2/layout-canvas-editor-plan.md, 6.4):
 * pointer capture, the 3 px threshold, the offset in bp, then commit or restore. The drag is a
 * ref, so a move renders only the draft it writes.
 */
export function useZoneDrag(options: ZoneDragOptions): ZoneDrag {
  const drag = useRef<Drag | null>(null);
  const zones = useRef(new Map<number, HTMLElement>());

  const begin = (
    event: PointerEvent<HTMLElement>,
    index: number,
    handle: Handle,
    element: HTMLElement,
  ) => {
    // A zone is a child of the frame's content box, which the offsets are measured against.
    const content = element.parentElement;
    if (options.boxes === null || content === null) return;
    const { width, height } = content.getBoundingClientRect();
    element.setPointerCapture(event.pointerId);
    drag.current = {
      pointerId: event.pointerId,
      element,
      index,
      handle,
      draft: options.draft,
      start: options.boxes,
      content: { width, height },
      x: event.clientX,
      y: event.clientY,
      moved: false,
    };
  };

  /** The drag this event belongs to: its pointer, on the outline that holds the capture. */
  const ours = (event: PointerEvent<HTMLElement>): Drag | null => {
    const current = drag.current;
    return current !== null &&
      current.pointerId === event.pointerId &&
      current.element === event.currentTarget
      ? current
      : null;
  };

  const boxesAt = (current: Drag, event: PointerEvent<HTMLElement>) =>
    dragged(
      current.start,
      current.index,
      current.handle,
      unitsFromPixels(event.clientX - current.x, current.content.width),
      unitsFromPixels(event.clientY - current.y, current.content.height),
      { tolerance: snapTolerance(current.content), min: options.min },
    );

  const end = (event: PointerEvent<HTMLElement>, kind: 'up' | 'cancel' | 'lost') => {
    const current = ours(event);
    const outcome = settleDrag(current !== null, kind);
    if (current === null || outcome === 'ignore') return;
    drag.current = null;
    if (!current.moved) return;
    if (outcome === 'commit') {
      options.onCommit(current.draft, current.index, current.handle, boxesAt(current, event));
    } else options.onRestore(current.draft);
  };

  const active = () => {
    const current = drag.current;
    return current !== null && current.element.hasPointerCapture(current.pointerId);
  };

  /** False for a second pointer while a drag runs (6.4); else a press starts afresh. */
  const fresh = () => {
    if (active()) return false;
    // Also after a drag whose end never reached a handler.
    drag.current = null;
    return true;
  };

  return {
    active,
    zone: (index) => ({
      ref: (element) => {
        if (element !== null) zones.current.set(index, element);
      },
      onClick: () => {
        options.onSelect(index);
      },
      onPointerDown: (event) => {
        if (!fresh()) return;
        // On touch only handles drag, so a touch on a zone still scrolls the page.
        if (event.pointerType === 'touch' || event.button !== 0) return;
        options.onSelect(index);
        if (options.boxes !== null && canMove(options.boxes, index)) {
          begin(event, index, 'move', event.currentTarget);
        }
      },
      onPointerMove: (event) => {
        const current = ours(event);
        if (current === null) return;
        const far = Math.hypot(event.clientX - current.x, event.clientY - current.y);
        if (!current.moved && far < THRESHOLD_PX) return;
        current.moved = true;
        options.onDrag(current.draft, boxesAt(current, event));
      },
      onPointerUp: (event) => {
        end(event, 'up');
      },
      onPointerCancel: (event) => {
        end(event, 'cancel');
      },
      onLostPointerCapture: (event) => {
        end(event, 'lost');
      },
    }),
    handle: (index, handle) => (event) => {
      if (!fresh()) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      const zone = zones.current.get(index);
      if (zone !== undefined) begin(event, index, handle, zone);
    },
  };
}
