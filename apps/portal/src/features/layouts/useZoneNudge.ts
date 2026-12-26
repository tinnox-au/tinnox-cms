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
  gripsOf,
  handleOf,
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

/** The aim, and how it was taken: `labels`, by a grip, whose name then holds still; null, by a press. */
type Aimed = Aim & { readonly labels: readonly string[] | null };

/** Presses close together, whichever way they go: one Undo step, said once at its end. */
interface Run {
  readonly group: string;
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
  readonly selected: number | null;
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
  const { draft, boxes, labels, selected, area } = options;
  const [aim, setAim] = useState<Aimed | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const runs = useRef(0);
  /** Where presses along one axis began: kept over a pause, until something else changes the draft. */
  const base = useRef<{
    readonly aim: Aimed;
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
    const unsaid = aim.labels === null || (leaving && on.spoken !== null);
    const left = options.onRest({ ...on, aim, unsaid });
    if (base.current !== null) base.current = { ...base.current, last: left };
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

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const arrow = ARROWS[event.key];
    if (event.altKey || event.ctrlKey || event.metaKey || arrow === undefined) return;
    if (aim === null || boxes === null || area === null) return;
    // Taken also at a limit, so that the page does not scroll there.
    event.preventDefault();
    const [axis, way] = arrow;
    if (aim.handle === 'move' && event.target !== event.currentTarget) {
      // A zone has a slider for each axis: the one that says this move.
      const id = gripId({ index: aim.index, part: axis });
      event.currentTarget.querySelector<HTMLElement>(`[data-grip="${id}"]`)?.focus();
    }
    const held = base.current;
    const same = held?.aim === aim && held.axis === axis && held.last === draft;
    const start = same ? held.start : boxes;
    const px = way * (event.shiftKey ? LARGE_STEP : 1);
    const moved = nudged(start, boxes, aim, axis, px, { area, min: options.min });
    const blocked = sameBoxes(moved, boxes);
    const group = on?.group ?? `nudge:${String((runs.current += 1))}`;
    const last = blocked ? draft : options.onNudge(aim, moved, group);
    if (last === null) return;
    base.current = { aim, axis, start, last };
    setRun({
      group,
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
      onBlur: (event) => {
        const { currentTarget, relatedTarget } = event;
        if (currentTarget.contains(relatedTarget)) return;
        // The whole window lost it, and gives it back to the same element.
        if (currentTarget.contains(document.activeElement)) rest(true);
        else take(null);
      },
    },
    grips:
      boxes === null || area === null || selected === null
        ? []
        : gripsOf(boxes, selected, aim, area).map((grip) => {
            const { index, part } = grip;
            const handle = part === 'x' || part === 'y' ? 'move' : handleOf(part);
            const aimed = aim?.index === index && aim.handle.includes(handle);
            return {
              ...grip,
              aimed,
              // A name that changes under the focus would be read out: "Band" ends with the first press.
              label: (aimed ? aim.labels : null)?.[index] ?? labels[index] ?? '',
              onFocus: () => {
                options.onSelect(index);
                const already =
                  aim?.index === index && aim.handle === handle && aim.labels !== null;
                if (!already) {
                  take({ index, handle, labels });
                }
              },
            };
          }),
    spoken: on?.spoken ?? boxes,
    press: (at) => {
      if (at === null || boxes === null || area === null) {
        take(null);
        return;
      }
      const { index, on: pressed } = at;
      const handle = typeof pressed === 'string' ? pressed : aimAt(boxes, index, pressed, area);
      take(handle === null ? null : { index, handle, labels: null });
    },
    active: on !== null,
  };
}
