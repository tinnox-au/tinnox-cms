import { ABSOLUTE, type LayoutBox, type LayoutDto, type LayoutInput } from '@tinnox/contracts';
import { useEffect, useState } from 'react';
import type { DraftSave } from '../../hooks/useDraftSave.ts';
import {
  mergeTargets,
  type Handle,
  type NamedArea,
  type PerAxis,
  type Side,
} from '../../lib/layoutGeometry.ts';
import {
  closed,
  EMPTY_HISTORY,
  recorded,
  redone,
  undone,
  withoutLast,
  type History,
} from '../../lib/layoutHistory.ts';
import {
  allBoxes,
  edgeOffer,
  fillZone,
  mainFirst,
  NO_LAYOUT_ERRORS,
  recheckedGeometry,
  removeZone,
  splitZone,
  swapZones,
  withBand,
  withEdge,
  withoutLayoutError,
  withPresetDerived,
  withZoneEdit,
  withZoneName,
  zoneAnnouncement,
  zoneDraftOf,
  zoneEditOf,
  zoneInSentence,
  zoneLabel,
  type EdgeOffer,
  type LayoutDraft,
  type LayoutErrors,
  type ZoneEdit,
} from '../../lib/layouts.ts';
import { sameBox, sameBoxes, useZoneDrag, type ZoneDrag } from './useZoneDrag.ts';
import { useZoneNudge, type ZoneNudge } from './useZoneNudge.ts';

/** How long a pause in the typing is taken for its end. */
const TYPING_PAUSE_MS = 700;

/** Every zone message goes after a change that moves zones between positions (a zone's index is its only identity). */
const withoutZoneErrors = (errors: LayoutErrors): LayoutErrors =>
  errors.zones.size === 0 ? errors : { ...errors, zones: new Map() };

/**
 * After a geometry edit only the messages it makes untrue go. The band height's goes with any
 * change: the field is then gone, reads, or is being typed in, and Save checks it again.
 */
const recheckedEdges = (errors: LayoutErrors, next: LayoutDraft): LayoutErrors =>
  recheckedGeometry(withoutLayoutError(errors, 'bandPercent'), next);

/** What is said, after `said`, when the zones stop being, or are again, the band preset: a label changes with it. */
function withBandNews(said: string, before: LayoutDraft, next: LayoutDraft): string {
  if ((before.bandPercent === null) === (next.bandPercent === null)) return said;
  const news = next.bandPercent === null ? 'The band is now zone 2.' : 'Zone 2 is now the band.';
  return said === '' ? news : `${said} ${news}`;
}

/**
 * The draft with the boxes the canvas gives, from the draft they were worked out on: a zone left
 * alone keeps its text, and the same draft comes back when nothing moved. The preset is left until
 * `withPresetDerived` finds it again.
 */
function withCanvasBoxes(start: LayoutDraft, boxes: readonly LayoutBox[]): LayoutDraft {
  const before = allBoxes(start);
  const zones = start.zones.map((zone, index) => {
    const box = boxes[index];
    return box === undefined || sameBox(box, before?.[index]) ? zone : zoneDraftOf(box, zone);
  });
  return zones.every((zone, index) => zone === start.zones[index])
    ? start
    : { ...start, bandPercent: null, zones };
}

const withDraggedBoxes = (start: LayoutDraft, boxes: readonly LayoutBox[]): LayoutDraft => {
  const next = withCanvasBoxes(start, boxes);
  return next === start ? start : withPresetDerived(next);
};

const canvasStep = (label: string, handle: Handle): string =>
  `${label} ${handle === 'move' ? 'moved' : 'resized'}`;

/** The actions of a zone's menu. Each is one Undo step, moves the selection and focus, and is announced. */
export interface ZoneActions {
  readonly split: (index: number, into: 'columns' | 'rows') => void;
  readonly fill: (index: number, axis: 'x' | 'y') => void;
  readonly swap: (index: number, other: number) => void;
  readonly makeMain: (index: number) => void;
  readonly remove: (index: number) => void;
}

/** The offer to take along the zones that touched the edge typed last (`edgeOffer`). */
export interface TypedEdgeOffer extends Pick<EdgeOffer, 'text'> {
  readonly index: number;
  readonly side: Side;
  /** One Undo step, after which the offer is gone. */
  readonly take: () => void;
}

export interface LayoutEditsOptions {
  readonly form: DraftSave<LayoutDraft, LayoutInput, LayoutDto>;
  /** The layout as stored; history belongs to its version (`updatedAt`). */
  readonly saved: LayoutDto;
  /** The least size a split, a drag or an arrow key leaves a zone. */
  readonly min: PerAxis;
  /** The content area of the shape shown, whose pixels are the steps of the arrow keys. */
  readonly area: NamedArea['area'] | null;
  /** Moves focus to a control by its test id, once the change has rendered. */
  readonly focusLater: (testId: string) => void;
}

export interface LayoutEdits {
  /** By zone (`zoneLabel`). */
  readonly labels: readonly string[];
  readonly errors: LayoutErrors;
  readonly showErrors: (errors: LayoutErrors) => void;
  /**
   * Page state, never saved: the main zone at the start. Null on a page that opened read-only, also
   * once it may be edited, until a zone is chosen.
   */
  readonly selected: number | null;
  readonly select: (index: number) => void;
  /** For the live region; `seq` tells the same words said twice apart. */
  readonly announcement: { readonly text: string; readonly seq: number };
  /** An edge or the band height was typed, or an arrow key pressed, a moment ago, and the focus is still there. */
  readonly typing: boolean;
  /** The pointer handlers of the canvas; `active()` while a drag is on. */
  readonly drag: ZoneDrag;
  /** The arrow keys on the canvas. */
  readonly keys: ZoneNudge;
  readonly changeDetail: (slot: 'name' | 'description', text: string) => void;
  readonly changePlaylist: (index: number, playlistId: string) => void;
  /** One visit to the field is one step, as with an edge; `leaveField` ends it. */
  readonly changeZoneName: (index: number, name: string) => void;
  /** `settled`: no blur will end the visit (`StepperField`), so the change is a step of its own. */
  readonly changeEdge: (index: number, side: Side, text: string, settled: boolean) => void;
  readonly changeBand: (text: string, settled: boolean) => void;
  /** Null while there is nothing to take along, and from any other change of the zones until an edge is typed again. */
  readonly offer: TypedEdgeOffer | null;
  /**
   * Leaving a zone's name, an edge or the band height ends its step, and puts the draft back in
   * the preset when the zones are exactly it again (the label changes and the band height appears).
   */
  readonly leaveField: () => void;
  readonly actions: ZoneActions;
  /** Null when there is nothing to take back or to do again. */
  readonly undo: (() => void) | null;
  readonly redo: (() => void) | null;
  /** This person's own save answered with a new version: a history of the version it was edited from goes on. */
  readonly savedAs: (version: string, editedFrom: string) => void;
  /** The draft is given up for the stored version: the steps that lead back to it go. */
  readonly forgetSteps: () => void;
}

/**
 * Every change of a layout's draft (docs/portal-v2/layout-canvas-editor-plan.md, 6.3 and 6.4):
 * typed, from a zone's menu, by pointer, by arrow key, and by Undo and Redo. Each keeps the history, the
 * messages, the selection, focus and the announcement in step with the draft. `form.edit`
 * refuses while a save is on its way and for a role that may not change the layout; a typed
 * change, a zone action, Undo and Redo are refused while a drag is on too. A refused change leaves
 * the history, the messages and the announcement as they were.
 */
export function useLayoutEdits({
  form,
  saved,
  min,
  area,
  focusLater,
}: LayoutEditsOptions): LayoutEdits {
  const { draft } = form;
  const version = saved.updatedAt;
  const [errors, setErrors] = useState<LayoutErrors>(NO_LAYOUT_ERRORS);
  // History belongs to the stored version: kept across this person's own save, empty once
  // another version is loaded. Keyed on `updatedAt`, since a re-read of the same version
  // returns a new object.
  const [history, setHistory] = useState<{ at: string; h: History<ZoneEdit> }>({
    at: version,
    h: EMPTY_HISTORY,
  });
  const [announcement, setAnnouncement] = useState({ text: '', seq: 0 });
  /** Counts the changes of the typing that is on, so each starts the wait again; 0 for none. */
  const [typing, setTyping] = useState(0);
  useEffect(() => {
    if (typing === 0) return undefined;
    const timer = window.setTimeout(() => {
      setTyping(0);
    }, TYPING_PAUSE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [typing]);
  const [selectedAt, setSelected] = useState<number | null>(form.readOnly ? null : 0);
  /** The edge typed last: the boxes before its typing began, and the version and zones an offer for it holds for. */
  const [typedEdge, setTypedEdge] = useState<{
    readonly index: number;
    readonly side: Side;
    readonly start: readonly LayoutBox[] | null;
    readonly at: string;
    readonly zones: LayoutDraft['zones'];
  } | null>(null);
  const lastTyped = typedEdge?.at === version && typedEdge.zones === draft.zones ? typedEdge : null;

  const steps = history.at === version ? history.h : EMPTY_HISTORY;
  const labels = draft.zones.map((_zone, index) => zoneLabel(index, draft.bandPercent !== null));

  const announce = (text: string) => {
    setAnnouncement((previous) => ({ text, seq: previous.seq + 1 }));
  };

  const keepHistory = (h: History<ZoneEdit>) => {
    setHistory({ at: version, h });
  };

  /**
   * Every typed change and zone action goes through here. Refused while a drag is on too: it
   * writes the zones from its press. A `step` is recorded for Undo; `clear` says which messages
   * the change makes stale. A move or resize, Undo, Redo and leaving a field write the draft
   * themselves: they record their step in another way.
   */
  const edit = (
    next: LayoutDraft,
    step: { readonly label: string; readonly group: string | null } | null,
    clear: (held: LayoutErrors, next: LayoutDraft) => LayoutErrors,
  ): boolean => {
    if (next === draft) return true;
    if (drag.active() || !form.edit(next)) return false;
    if (step !== null) keepHistory(recorded(steps, zoneEditOf(draft), step.label, step.group));
    setErrors(clear(errors, next));
    return true;
  };

  const typed = (settled: boolean) => {
    if (!settled) setTyping((count) => count + 1);
  };

  /** One zone action: a step of its own, every zone message cleared. */
  const act = (next: LayoutDraft | null, label: string): next is LayoutDraft =>
    next !== null &&
    edit(next, { label, group: null }, (held) =>
      withoutLayoutError(withoutZoneErrors(held), 'bandPercent'),
    );

  /** From the menu, which puts the focus back on its button, or by a drag. A geometry edit: messages about a playlist or a name stay. */
  const swap = (index: number, other: number) => {
    const next = swapZones(draft, index, other);
    const label = `${labels[index] ?? ''} swapped with ${zoneInSentence(labels[other] ?? '')}`;
    if (next === null || !edit(next, { label, group: null }, recheckedEdges)) return;
    setSelected(index);
    const boxes = allBoxes(next);
    const said = [index, other].flatMap((at) => {
      const box = boxes?.[at];
      return box === undefined
        ? []
        : [zoneAnnouncement(zoneLabel(at, next.bandPercent !== null), box)];
    });
    announce(withBandNews(said.join(' '), draft, next));
  };

  const selected = selectedAt === null ? null : Math.min(selectedAt, draft.zones.length - 1);

  const keys = useZoneNudge({
    draft,
    boxes: allBoxes(draft),
    labels,
    area,
    min,
    onSelect: setSelected,
    onNudge: ({ index, handle }, moved, group) => {
      const next = withCanvasBoxes(draft, moved);
      const label = canvasStep(labels[index] ?? '', handle);
      return edit(next, { label, group }, recheckedEdges) ? next : null;
    },
    onRest: ({ aim, group, began, changed, blocked, unsaid }) => {
      if (steps.open === group) {
        const [before, after] = [allBoxes(began), allBoxes(draft)];
        const back = before !== null && after !== null && sameBoxes(before, after);
        keepHistory(back ? withoutLast(steps) : closed(steps));
      }
      const derived = withPresetDerived(draft);
      const next = derived !== draft && form.edit(derived) ? derived : draft;
      const box = allBoxes(next)?.[aim.index];
      const where =
        changed && unsaid && box !== undefined
          ? zoneAnnouncement(zoneLabel(aim.index, next.bandPercent !== null), box)
          : '';
      const limit = `The ${aim.handle === 'move' ? 'zone' : 'edge'} cannot go further.`;
      const said = [withBandNews(where, began, next), blocked ? limit : '']
        .filter((part) => part !== '')
        .join(' ');
      if (said !== '') announce(said);
      return next;
    },
  });

  const drag = useZoneDrag({
    draft,
    stored: saved,
    boxes: allBoxes(draft),
    min,
    onSelect: setSelected,
    onDrag: (start, moved) => {
      form.edit(withDraggedBoxes(start, moved));
    },
    // One step for the whole drag, from the draft at its press.
    onCommit: (start, index, handle, moved) => {
      const next = withDraggedBoxes(start, moved);
      if (!form.edit(next)) return;
      const label = zoneLabel(index, start.bandPercent !== null);
      keepHistory(recorded(steps, zoneEditOf(start), canvasStep(label, handle), null));
      setErrors(recheckedEdges(errors, next));
      const box = moved[index];
      if (box !== undefined) {
        const said = zoneAnnouncement(zoneLabel(index, next.bandPercent !== null), box);
        announce(withBandNews(said, start, next));
      }
    },
    onRestore: (start) => {
      // The press may have come before the blur of a field, which finds the preset again.
      form.edit(withPresetDerived(start));
    },
    onSwap: swap,
    onPress: keys.press,
  });

  const travel = (to: typeof undone, done: 'Undone' | 'Redone') => {
    if (drag.active()) return;
    const result = to(steps, zoneEditOf(draft));
    if (result === null) return;
    const next = withPresetDerived(withZoneEdit(draft, result.value));
    if (!form.edit(next)) return;
    // Both can bring back the very zones that were typed.
    setTypedEdge(null);
    keepHistory(result.history);
    setErrors(withoutLayoutError(withoutZoneErrors(errors), 'bandPercent'));
    announce(withBandNews(`${done}: ${result.label}.`, draft, next));
  };

  const offered = (): TypedEdgeOffer | null => {
    if (area === null || lastTyped === null || lastTyped.start === null) return null;
    const { index, side, start } = lastTyped;
    const found = edgeOffer(start, draft, index, side, { area, min });
    if (found === null) return null;
    const { text, done, boxes } = found;
    return {
      index,
      side,
      text,
      take: () => {
        const next = withDraggedBoxes(draft, boxes);
        if (!edit(next, { label: done, group: null }, recheckedEdges)) return;
        announce(withBandNews(`${done}.`, draft, next));
        // The field it is about, near the button that is gone.
        focusLater(`layout-zone-${String(index)}-${side}`);
      },
    };
  };

  return {
    labels,
    errors,
    showErrors: setErrors,
    selected,
    select: setSelected,
    announcement,
    typing: typing > 0 || keys.active,
    drag,
    keys,
    changeDetail: (slot, text) => {
      edit({ ...draft, [slot]: text }, null, (held) => withoutLayoutError(held, slot));
    },
    changePlaylist: (index, playlistId) => {
      edit(
        {
          ...draft,
          zones: draft.zones.map((zone, at) => (at === index ? { ...zone, playlistId } : zone)),
        },
        { label: `${labels[index] ?? ''} playlist changed`, group: null },
        (held) => withoutLayoutError(held, { zone: index, field: 'playlistId' }),
      );
    },
    changeZoneName: (index, name) => {
      const done = edit(
        withZoneName(draft, index, name),
        { label: `${labels[index] ?? ''} name changed`, group: `name:${String(index)}` },
        (held) => withoutLayoutError(held, { zone: index, field: 'name' }),
      );
      // The field takes no more, and says it nowhere else.
      if (done && name.length === ABSOLUTE.maxZoneNameLength) {
        announce(`A zone name has at most ${String(ABSOLUTE.maxZoneNameLength)} characters.`);
      }
    },
    changeEdge: (index, side, text, settled) => {
      const edged = withEdge(draft, index, side, text);
      const next = settled ? withPresetDerived(edged) : edged;
      const done = edit(
        next,
        {
          label: `${labels[index] ?? ''} ${side} edge changed`,
          group: settled ? null : `edge:${String(index)}:${side}`,
        },
        recheckedEdges,
      );
      const news = withBandNews('', draft, next);
      if (done && news !== '') announce(news);
      if (done) {
        // Typing on in the same field, also in a later visit, goes on from where it began.
        const same = lastTyped?.index === index && lastTyped.side === side;
        const start = same ? lastTyped.start : allBoxes(draft);
        setTypedEdge({ index, side, start, at: version, zones: next.zones });
      }
      typed(settled);
    },
    changeBand: (text, settled) => {
      edit(
        withBand(draft, text),
        { label: 'band height changed', group: settled ? null : 'band' },
        recheckedEdges,
      );
      typed(settled);
    },
    offer: offered(),
    leaveField: () => {
      setTyping(0);
      if (steps.open !== null) keepHistory(closed(steps));
      // The zones may be exactly the preset again.
      const derived = withPresetDerived(draft);
      if (derived !== draft && form.edit(derived)) {
        setErrors(withoutLayoutError(errors, 'bandPercent'));
        announce(withBandNews('', draft, derived));
      }
    },
    actions: {
      split: (index, into) => {
        const label = labels[index] ?? '';
        const next = splitZone(draft, index, into, min);
        if (!act(next, `${label} split into ${into}`)) return;
        const added = draft.zones.length;
        setSelected(added);
        const box = allBoxes(next)?.[added];
        if (box !== undefined) {
          announce(
            `${label} is split into ${into}. ${zoneAnnouncement(zoneLabel(added, false), box)}`,
          );
        }
        focusLater(`layout-zone-${String(added)}-playlist`);
      },
      fill: (index, axis) => {
        const next = fillZone(draft, index, axis);
        // A geometry edit, not a structural one: only messages it makes untrue go (plan 4.17).
        const label = `${labels[index] ?? ''} ${axis === 'x' ? 'width' : 'height'} filled`;
        if (next === null || !edit(next, { label, group: null }, recheckedEdges)) return;
        setSelected(index);
        const box = allBoxes(next)?.[index];
        if (box !== undefined) {
          announce(zoneAnnouncement(zoneLabel(index, next.bandPercent !== null), box));
        }
        focusLater(`layout-zone-${String(index)}-actions`);
      },
      swap,
      makeMain: (index) => {
        const label = labels[index] ?? '';
        if (!act(mainFirst(draft, index), `${label} made the main zone`)) return;
        announce(`${label} is now the main zone.`);
        setSelected(0);
        focusLater('layout-zone-0-actions');
      },
      remove: (index) => {
        const label = labels[index] ?? '';
        const current = allBoxes(draft);
        const taker = current === null ? undefined : mergeTargets(current, index)?.zones[0];
        if (!act(removeZone(draft, index), `${label} removed`)) return;
        announce(
          index === 0
            ? `The main zone is removed; ${(labels[1] ?? '').toLowerCase()} is now the main zone.`
            : `${label} is removed.`,
        );
        const focus = taker === undefined ? 0 : taker > index ? taker - 1 : taker;
        setSelected(focus);
        focusLater(`layout-zone-${String(focus)}-actions`);
      },
    },
    undo:
      steps.past.length === 0
        ? null
        : () => {
            travel(undone, 'Undone');
          },
    redo:
      steps.future.length === 0
        ? null
        : () => {
            travel(redone, 'Redone');
          },
    savedAs: (next, editedFrom) => {
      setHistory((held) => ({ at: next, h: held.at === editedFrom ? held.h : EMPTY_HISTORY }));
    },
    forgetSteps: () => {
      keepHistory(EMPTY_HISTORY);
    },
  };
}
