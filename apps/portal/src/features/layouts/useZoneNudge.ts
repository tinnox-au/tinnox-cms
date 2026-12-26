import type { LayoutBox } from '@tinnox/contracts';
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
} from 'react';
import {
  aimAt,
  canAim,
  gripsOf,
  handleOf,
  movesOn,
  nudged,
  type Aim,
  type Grip,
  type Handle,
  type NamedArea,
  type PerAxis,
} from '../../lib/layoutGeometry.ts';
import type { LayoutDraft } from '../../lib/layouts.ts';
import { sameBoxes } from './useZoneDrag.ts';

/** Which way each arrow goes: its axis, and a pixel along it. */
const ARROWS: Readonly<Record<string, readonly ['x' | 'y', number]>> = {
  ArrowLeft: ['x', -1],
  ArrowRight: ['x', 1],
  ArrowUp: ['y', -1],
  ArrowDown: ['y', 1],
};
/** The pixels of a press with Shift. */
const LARGE_STEP = 10;
/** How long a pause after a key has come up ends a run of presses. */
const PAUSE_MS = 700;
/** The same after a key went down: longer than any wait for its first repeat, for a key-up that never comes. */
const HELD_MS = 2000;

/** The aim, and how it was taken: `byGrip`, or by a press. */
interface Aimed extends Aim {
  readonly byGrip: boolean;
  /** The draft it holds for as it is: the one it was taken in or the last press left. */
  readonly draft: LayoutDraft;
  /** A press has begun: the arrows move nothing, but its slider keeps its place and the focus. */
  readonly off?: true;
}

/** Presses close together, whichever way they go: one Undo step, said once at its end. */
interface Run {
  readonly group: string;
  /** The names at its start: one that changes under the focus would be read out at every press. */
  readonly labels: readonly string[];
  /** The draft before the first press, and the one the last press left. */
  readonly began: LayoutDraft;
  readonly last: LayoutDraft;
  readonly changed: boolean;
  /** The last press met a limit. */
  readonly blocked: boolean;
  /** While a key repeats: the boxes from before it did, which the grips go on giving as their value. */
  readonly spoken: readonly LayoutBox[] | null;
  readonly wait: number;
}

export interface ZoneNudgeOptions {
  /** The draft now, and its boxes: null while an edge does not read, and then no key is taken. */
  readonly draft: LayoutDraft;
  readonly boxes: readonly LayoutBox[] | null;
  /** By zone (`zoneLabel`). */
  readonly labels: readonly string[];
  /** The content area of the shape shown, whose pixels are the steps. */
  readonly area: NamedArea['area'] | null;
  readonly min: PerAxis;
  readonly onSelect: (index: number) => void;
  /** A press that changes a box, as part of the Undo step `group`: the draft it leaves, or null when it is refused. */
  readonly onNudge: (aim: Aim, boxes: readonly LayoutBox[], group: string) => LayoutDraft | null;
  /** A run is over: gives the draft it leaves. */
  readonly onRest: (
    run: Pick<Run, 'group' | 'began' | 'changed' | 'blocked'> & {
      readonly aim: Aim;
      /** No grip has said where the edge is now. */
      readonly unsaid: boolean;
    },
  ) => LayoutDraft;
}

export interface ZoneNudge {
  /** For the element round the preview, which takes the focus of every press on it. */
  readonly canvas: {
    readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
    readonly onKeyUp: (event: KeyboardEvent<HTMLElement>) => void;
    readonly onFocus: (event: FocusEvent<HTMLElement>) => void;
    readonly onBlur: (event: FocusEvent<HTMLElement>) => void;
  };
  /** One slider each, in this order, inside that element: `aimed` marks what the arrows move. */
  readonly grips: readonly (Grip & {
    readonly label: string;
    readonly aimed: boolean;
    /** Goes on the slider with the id `gripId` gives. */
    readonly onFocus: () => void;
  })[];
  /** The boxes the sliders give as their values. */
  readonly spoken: readonly LayoutBox[] | null;
  /** A press on the canvas: its handle, or the point on the zone (in bp); null when one begins. */
  readonly press: (at: { readonly index: number; readonly on: Handle | PerAxis } | null) => void;
  /** Presses are on: what follows from them waits, as for typing. */
  readonly active: boolean;
}

/** The value of a grip's `data-grip`. */
export const gripId = ({ index, part }: Grip): string => `${String(index)}-${part}`;

/**
 * The arrow keys on the layout canvas (docs/portal-v2/layout-canvas-editor-plan.md, 4.19). They
 * move what was pressed last, or the grip that has the focus, by a pixel of the shape shown.
 */
export function useZoneNudge(options: ZoneNudgeOptions): ZoneNudge {
  const { draft, boxes, labels, area } = options;
  const [held, setAim] = useState<Aimed | null>(null);
  // Undo, or a read of the layout, may leave a zone or an edge that no press could aim at.
  const kept =
    held === null ||
    held.draft === draft ||
    boxes === null ||
    area === null ||
    canAim(boxes, held, area)
      ? held
      : null;
  if (kept !== held) setAim(kept);
  const aim = kept?.off === true ? null : kept;
  const [run, setRun] = useState<Run | null>(null);
  const runs = useRef(0);
  /** Where presses along one axis began: kept over a pause, until something else changes the draft. */
  const base = useRef<{
    readonly axis: 'x' | 'y';
    readonly start: readonly LayoutBox[];
    readonly last: LayoutDraft;
  } | null>(null);
  // Undo, or a read of the layout, ends a run with nothing to add.
  const on = run?.last === draft ? run : null;

  const rest = (leaving: boolean) => {
    if (run === null) return;
    setRun(null);
    if (on === null || aim === null) return;
    const unsaid = !aim.byGrip || (leaving && on.spoken !== null);
    const left = options.onRest({ ...on, aim, unsaid });
    if (base.current !== null) base.current = { ...base.current, last: left };
    setAim({ ...aim, draft: left });
  };
  const onPause = useEffectEvent(() => {
    rest(false);
  });
  useEffect(() => {
    if (run === null) return undefined;
    const timer = window.setTimeout(onPause, run.wait);
    return () => {
      window.clearTimeout(timer);
    };
  }, [run]);

  const take = (next: Aimed | null) => {
    rest(true);
    base.current = null;
    setAim(next);
  };

  /** The aim of a grip: the one there is while it is the same, or the same zone's other axis. */
  const aimOf = ({ index, part }: Grip): Aimed => {
    const zone = part === 'x' || part === 'y';
    const handle = zone ? 'move' : handleOf(part);
    if (aim?.byGrip === true && aim.index === index && aim.handle === handle) {
      return !zone || aim.axis === part ? aim : { ...aim, axis: part };
    }
    return { index, handle, ...(zone && { axis: part }), byGrip: true, draft };
  };
  const onGrip = (grip: Grip) => {
    const next = aimOf(grip);
    options.onSelect(next.index);
    // Its other axis goes on with the run.
    if (next.index === aim?.index && next.handle === aim.handle && aim.byGrip) setAim(next);
    else take(next);
  };

  const grips = boxes === null || area === null ? [] : gripsOf(boxes, kept, area);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const arrow = ARROWS[event.key];
    if (event.altKey || event.ctrlKey || event.metaKey || arrow === undefined) return;
    if (boxes === null || area === null) return;
    // A grip answers for itself, also when a key comes to it with nothing aimed at.
    const grip = grips.find((one) => gripId(one) === (event.target as HTMLElement).dataset['grip']);
    const now = grip === undefined ? aim : aimOf(grip);
    if (now === null) return;
    // Taken also at a limit and across an edge, so that the page does not scroll in a run.
    event.preventDefault();
    const [axis, way] = arrow;
    if (!movesOn(now, axis)) return;
    // A zone has a slider for each axis it has room on: the one that says this move.
    const other = grips.find((one) => one.index === now.index && one.part === axis);
    const hop = other !== undefined && grip !== undefined && other !== grip ? other : null;
    if (hop !== null) {
      event.currentTarget.querySelector<HTMLElement>(`[data-grip="${gripId(hop)}"]`)?.focus();
    }
    const moving = hop === null ? now : { ...now, axis };
    const from = base.current;
    const start = from?.axis === axis && from.last === draft ? from.start : boxes;
    const px = way * (event.shiftKey ? LARGE_STEP : 1);
    const moved = nudged(start, boxes, moving, axis, px, { area, min: options.min });
    const blocked = sameBoxes(moved, boxes);
    const group = on?.group ?? `nudge:${String((runs.current += 1))}`;
    const last = blocked ? draft : options.onNudge(moving, moved, group);
    if (last === null) return;
    base.current = { axis, start, last };
    setAim({ ...moving, draft: last });
    setRun({
      group,
      labels: on?.labels ?? labels,
      began: on?.began ?? draft,
      last,
      changed: on?.changed === true || !blocked,
      blocked,
      spoken: event.repeat ? (on?.spoken ?? boxes) : null,
      wait: HELD_MS,
    });
  };

  return {
    canvas: {
      onKeyDown,
      onKeyUp: (event) => {
        if (ARROWS[event.key] !== undefined && run !== null) {
          setRun({ ...run, spoken: null, wait: PAUSE_MS });
        }
      },
      onFocus: (event) => {
        // A press where no zone is: the grip that had the focus is not what the keys move now.
        if (event.target === event.currentTarget && aim?.byGrip === true) take(null);
      },
      onBlur: (event) => {
        const { currentTarget, relatedTarget } = event;
        if (currentTarget.contains(relatedTarget)) return;
        // The whole window lost it, and gives it back to the same element.
        if (currentTarget.contains(document.activeElement)) rest(true);
        else take(null);
      },
    },
    grips: grips.map((grip) => {
      const { index, part } = grip;
      const handle = part === 'x' || part === 'y' ? 'move' : handleOf(part);
      // A corner holds the letters of its two edges; so does 'move' hold that of the right one.
      const aimed =
        aim?.index === index &&
        (aim.handle === 'move' ? handle === 'move' : aim.handle.includes(handle));
      return {
        ...grip,
        aimed,
        label: (aimed ? on?.labels : undefined)?.[index] ?? labels[index] ?? '',
        onFocus: () => {
          onGrip(grip);
        },
      };
    }),
    spoken: on?.spoken ?? boxes,
    press: (at) => {
      if (at === null || boxes === null || area === null) {
        take(kept === null ? null : { ...kept, off: true });
        return;
      }
      const { index, on: pressed } = at;
      const handle = typeof pressed === 'string' ? pressed : aimAt(boxes, index, pressed, area);
      take(handle === null ? null : { index, handle, byGrip: false, draft });
    },
    active: on !== null,
  };
}
