import type { LayoutBox, LayoutDto, LayoutInput } from '@tinnox/contracts';
import { useCallback, useMemo, useRef, useState, type RefObject } from 'react';
import { useNavigate } from 'react-router-dom';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import type { PortalPlaylistSummary } from '../../api/playlistSummary.ts';
import {
  useDraftSave,
  type AnyDraftSave,
  type DraftSave,
  type Submitted,
} from '../../hooks/useDraftSave.ts';
import { laterOf, useReread } from '../../hooks/useReread.ts';
import { createLayoutFill, type ZoneContent } from '../../lib/layoutFill.ts';
import {
  assignedScreenWarnings,
  contentArea,
  draftBoxes,
  layoutDraftFromDto,
  layoutErrorEntries,
  layoutErrorsFromApi,
  layoutIsDirty,
  leavesGap,
  NO_LAYOUT_ERRORS,
  validateLayoutDraft,
  zoneSizes,
  type EdgePixels,
  type LayoutDraft,
  type LayoutErrorEntry,
  type ScreenZoneWarning,
  type ZoneSize,
} from '../../lib/layouts.ts';
import { playlistsByName } from '../../lib/schedules.ts';
import { useCan, useCanOnceGiven } from '../../session/AuthenticatedSession.tsx';
import { usePush } from '../push/PushContext.tsx';
import { elementByTestId } from '../shared/useRowFocusReturn.ts';
import { useAfterTyping } from './useAfterTyping.ts';
import {
  useLayoutEdits,
  type LayoutEdits,
  type TypedEdgeOffer,
  type ZoneActions,
} from './useLayoutEdits.ts';
import { useLayoutShape, type LayoutShape } from './useLayoutShape.ts';
import { useUndoKeys } from './useUndoKeys.ts';
import type { ZoneDrag } from './useZoneDrag.ts';
import type { ZoneNudge } from './useZoneNudge.ts';

export interface LayoutEditorOptions {
  readonly initial: LayoutDto;
  readonly playlists: readonly PortalPlaylistSummary[];
  /** Reads `playlists` again: a save has made some, or may have. */
  readonly onPlaylistsReread: () => void;
  /** For the page's own notice of a save that went through, and of one that did not. */
  readonly onSaved: () => void;
  readonly onSaveFailed: () => void;
}

/** What a screen of the layout editor shows and may call. "By zone" is by position, 0 the main zone. */
export interface LayoutEditorModel
  extends
    Pick<DraftSave<LayoutDraft>, 'draft' | 'dirty' | 'locked' | 'readOnly' | 'failure'>,
    Pick<
      LayoutEdits,
      | 'labels'
      | 'errors'
      | 'selected'
      | 'select'
      | 'announcement'
      | 'changeDetail'
      | 'changePlaylist'
      | 'changeZoneName'
      | 'changeEdge'
      | 'changeBand'
      | 'leaveField'
    >,
    Pick<LayoutShape, 'screens' | 'shapes' | 'option' | 'least'> {
  /** For `EditorPage`, which asks before leaving. The draft changes only through the actions here. */
  readonly form: AnyDraftSave;
  /** The layout as stored. */
  readonly saved: LayoutDto;
  /** The name as typed, or the stored one while the field is empty. */
  readonly title: string;
  readonly saving: boolean;
  readonly canDelete: boolean;
  /** What keeps the draft from being saved, one entry for each field. */
  readonly errorEntries: readonly LayoutErrorEntry[];

  /** By zone: its box, or null while its edges do not read. */
  readonly boxes: readonly (LayoutBox | null)[];
  /** By zone: its size on `option`; undefined while its edges do not read. */
  readonly sizes: readonly (ZoneSize | undefined)[];
  /** By zone: under 16 px on `option`, and not only on the way to a typed value. */
  readonly tooSmall: readonly boolean[];
  /** The zones under 16 px on the other screens that use the layout, by the same rule. */
  readonly screenWarnings: readonly ScreenZoneWarning[];
  /** A part of the screen is in no zone. */
  readonly gap: boolean;
  /** To move the zones that touched the edge typed last to it: once typing stops, by the same rule. */
  readonly edgeOffer: TypedEdgeOffer | null;

  /** What the edge fields count in: never saved, the layout keeps per cent. */
  readonly edgeUnit: EdgeUnit;
  readonly chooseEdgeUnit: (unit: EdgeUnit) => void;
  readonly pixels: EdgePixels;
  readonly chooseShape: (value: string) => void;

  /** The playlists read, and those that content chosen for a zone stands for (`changeContent`). */
  readonly playlists: readonly PortalPlaylistSummary[];
  /** `playlists` by name, for the selects. */
  readonly playlistOptions: readonly PortalPlaylistSummary[];
  /** The names of the playlists the stored layout uses, for a select whose list does not hold one. */
  readonly knownNames: ReadonlyMap<string, string>;
  /** Both together. */
  readonly playlistNames: ReadonlyMap<string, string>;
  /** What was chosen for a zone, while Save has not made a playlist of it; null for a playlist. */
  readonly contentOf: (index: number) => ZoneContent | null;
  /** Gives a zone media and apps in place of its playlist, as one Undo step. Save makes the playlist. */
  readonly changeContent: (index: number, content: ZoneContent) => void;

  /** The pointer editing of the canvas; undefined while the page takes no edit. */
  readonly pointer: ZoneDrag | undefined;
  /** The arrow keys on the canvas; undefined with it. */
  readonly keys: ZoneNudge | undefined;
  readonly zoneActions: ZoneActions;
  /** Null while there is nothing to take back or to do again, or the page takes no edit. */
  readonly undo: (() => void) | null;
  readonly redo: (() => void) | null;
  readonly save: () => void;
  /** After a save refused as stale: drops the draft for the version the server holds now. */
  readonly reloadCurrent: () => void;
  readonly dismissFailure: () => void;
  readonly reread: () => void;
  /** The layout was given to `assigned` screens, or may have been: reads again which screens use it. */
  readonly screensAssigned: (assigned: number) => void;
  /** To the list of layouts; asks first while there are unsaved changes. */
  readonly leave: () => void;
  /** The layout was deleted: to the list, without asking. */
  readonly leaveDeleted: () => void;

  /** The element that holds every control of the draft. */
  readonly formRef: RefObject<HTMLFormElement | null>;
  /** The summary of `errorEntries`, which can take focus: a refused save moves it there. */
  readonly summaryRef: RefObject<HTMLDivElement | null>;
  /** Focuses a control in `formRef` by its test id, as `errorEntries` names it (`target`). */
  readonly focusControl: (testId: string) => void;
}

export type EdgeUnit = 'percent' | 'pixels';

/** The names of the playlists a layout uses, for a select whose list does not hold one. */
function usedPlaylistNames(layout: LayoutDto): ReadonlyMap<string, string> {
  return new Map(layout.zones.map((zone) => [zone.playlist.id, zone.playlist.name]));
}

/** One save of the editor: the draft as typed, the layout it was edited from, the body sent. */
type SentLayout = Submitted<LayoutDto, LayoutDraft, LayoutInput>;

/**
 * What the layout editor does, with none of its look
 * (docs/portal-v2/layout-canvas-editor-plan.md, 6.1): the draft and its save, the reread, the
 * checks, the sizes and warnings, Undo and its keys, and where focus goes. A new design replaces
 * the components that call it and keeps this. Every change of the draft is in `useLayoutEdits`,
 * the pointer in `useZoneDrag`, the arrow keys in `useZoneNudge`, the shape of the preview in `useLayoutShape`; the pure rules (what
 * changed, what is sent, the plain-words checks) are in `lib/layouts.ts` and
 * `lib/layoutGeometry.ts`; the server stays the authority.
 *
 * Without `content.write` (`useCanOnceGiven`) it is `readOnly`: no action here changes, selects or
 * saves anything. Leaving and deleting stay.
 *
 * Focus finds a control by its test id, so a design keeps these: `layout-save`, `layout-undo`,
 * `layout-name`, `layout-description`, `layout-band-percent`, and for each zone
 * `layout-zone-0-actions`, `-name`, `-playlist`, `-left`, `-right`, `-top` and `-bottom`.
 */
export function useLayoutEditor({
  initial,
  playlists: playlistsRead,
  onPlaylistsReread,
  onSaved,
  onSaveFailed,
}: LayoutEditorOptions): LayoutEditorModel {
  const push = usePush();
  const navigate = useNavigate();
  const readOnly = !useCanOnceGiven('content.write');
  const canDelete = useCan('content.delete');

  const [saved, setSaved] = useState(initial);
  const readLayout = useCallback(
    (signal: AbortSignal) => api.getLayout(initial.id, signal),
    [initial.id],
  );
  const reread = useReread(
    readLayout,
    useCallback((fresh: LayoutDto) => {
      setSaved((held) => laterOf(held, fresh));
    }, []),
  );
  // Only the counts: an assignment must not bring in a version that someone else saved, which
  // would empty Undo under unsaved changes (`useLayoutEdits`) and say nothing.
  const rereadCounts = useReread(
    readLayout,
    useCallback(({ assignedDisplayCount, scheduleCount }: LayoutDto) => {
      setSaved((held) => ({ ...held, assignedDisplayCount, scheduleCount }));
    }, []),
  );
  const {
    displays,
    screens: screensRead,
    shapes,
    option,
    choose,
    rereadDisplays,
    least,
  } = useLayoutShape(saved.id);
  // A save that counts fewer screens says that the ones read before it are out of date.
  const screens =
    screensRead !== null && screensRead.length <= saved.assignedDisplayCount ? screensRead : null;
  // Never saved, as the shape is not: the layout keeps per cent.
  const [edgeUnit, setEdgeUnit] = useState<EdgeUnit>('percent');
  const area = option === undefined ? null : contentArea(option.shape);
  const pixels: EdgePixels = edgeUnit === 'pixels' ? area : null;
  // What was chosen for a zone and is not a playlist yet: the draft holds only a key for it.
  const [fill] = useState(createLayoutFill);
  const formRef = useRef<HTMLFormElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);

  const focusSummary = () => {
    // After the summary has rendered.
    window.requestAnimationFrame(() => {
      summaryRef.current?.focus();
    });
  };

  // The draft, its save and the leave protection: while the save is on its way nothing changes
  // the draft, and leaving asks until it has answered (FCX-03, FCX-04).
  const form = useDraftSave({
    name: saved.name,
    saved,
    draftOf: layoutDraftFromDto,
    isDirty: (draft: LayoutDraft, layout) => layoutIsDirty(layout, fill.withIds(draft)),
    readOnly,
    save: async ({ editedFrom, value }: SentLayout) => {
      // No playlist is made for a layout that was saved since: its own save below is refused.
      if (
        fill.isDue(value) &&
        (await api.getLayout(editedFrom.id)).updatedAt === editedFrom.updatedAt
      ) {
        try {
          await fill.make(value, {
            list: () => api.listPlaylists(),
            create: (name) => api.createPlaylist(name),
            read: (id) => api.getPlaylist(id),
            replace: (from, body) => api.replacePlaylist(from, body),
          });
        } finally {
          onPlaylistsReread();
        }
      }
      return api.replaceLayout(editedFrom, fill.sent(value));
    },
    // What is waiting to be pushed may have changed, also when the page was left.
    onSavedAnywhere: push.refresh,
    onSaved: (layout, sent) => {
      setSaved(layout);
      edits.savedAs(layout.updatedAt, sent.editedFrom.updatedAt);
      onSaved();
    },
    onFailed: (error, sent) => {
      onSaveFailed();
      const contentErrors = fill.errorsOf(error, sent.draft);
      if (contentErrors !== null) {
        edits.showErrors(contentErrors);
        focusSummary();
      } else if (
        isApiRequestError(error) &&
        error.code === 'validation_failed' &&
        error.details.length > 0
      ) {
        edits.showErrors(layoutErrorsFromApi(error.details, sent.draft));
        focusSummary();
      }
    },
    reread,
  });
  const { dirty, locked } = form;
  const saving = form.pending;
  // Never `form.draft`, whose keys stand for playlists that may have been made since.
  const draft = fill.withIds(form.draft);
  const playlists = fill.listed(playlistsRead, draft);

  const playlistOptions = useMemo(() => playlistsByName(playlists), [playlists]);
  const knownNames = useMemo(() => usedPlaylistNames(saved), [saved]);
  const playlistNames = useMemo(
    () => new Map([...knownNames, ...playlistOptions.map((p) => [p.id, p.name] as const)]),
    [knownNames, playlistOptions],
  );

  const focusControl = (testId: string) => {
    formRef.current?.querySelector<HTMLElement>(`[data-testid="${testId}"]`)?.focus();
  };

  const focusLater = (testId: string) => {
    window.requestAnimationFrame(() => {
      focusControl(testId);
    });
  };

  const edits = useLayoutEdits({ form, saved, min: least.min, area, focusLater });
  const { errors, labels, drag } = edits;
  const undo = locked ? null : edits.undo;
  const redo = locked ? null : edits.redo;
  useUndoKeys({
    undo,
    redo,
    onFocusLost: () => {
      focusControl('layout-undo');
    },
  });
  const boxes = draftBoxes(draft);
  const sizes = boxes.map((box) =>
    box === null || option === undefined ? undefined : zoneSizes(option.shape, [box])[0],
  );

  const smallZones = useAfterTyping(
    sizes.flatMap((size, index) => (size?.tooSmall === true ? [String(index)] : [])),
    edits.typing,
  );
  const gap =
    useAfterTyping(
      option !== undefined && leavesGap(option.shape, boxes) ? ['gap'] : [],
      edits.typing,
    ).length > 0;

  const { offer } = edits;
  const offersShown = useAfterTyping(
    offer === null ? [] : [`${String(offer.index)}-${offer.side}`],
    edits.typing,
  );

  // The chosen screen is left out: the chosen shape's own warning names it.
  const onScreensNow = assignedScreenWarnings(
    displays.filter((display) => display.id !== option?.value),
    saved.id,
    boxes,
    labels,
  );
  // By the zone's position: the band becomes "Zone 2" with the first digit typed.
  const keyOnScreen = ({ screen, label }: ScreenZoneWarning) =>
    `${screen}:${String(labels.indexOf(label))}`;
  const onScreensShown = useAfterTyping(onScreensNow.map(keyOnScreen), edits.typing);

  const save = () => {
    if (readOnly || saving || !dirty || drag.active()) return;
    const result = validateLayoutDraft(draft);
    if (!result.ok) {
      // Save goes on with this draft, as a save that is sent does: a reload on its way is called off.
      form.edit(form.draft);
      edits.showErrors(result.errors);
      form.dismissFailure();
      focusSummary();
      return;
    }
    edits.showErrors(NO_LAYOUT_ERRORS);
    form.submit(result.value);
  };

  const leave = () => {
    void navigate('/layouts');
  };

  return {
    form,
    saved,
    title: draft.name.trim() === '' ? saved.name : draft.name.trim(),
    draft,
    dirty,
    saving,
    locked,
    readOnly,
    canDelete,
    failure: form.failure,
    errors,
    errorEntries: layoutErrorEntries(errors, draft, pixels),
    labels,
    selected: edits.selected,
    announcement: edits.announcement,
    boxes,
    sizes,
    tooSmall: sizes.map((_size, index) => smallZones.includes(String(index))),
    screenWarnings: onScreensNow.filter((one) => onScreensShown.includes(keyOnScreen(one))),
    gap,
    edgeOffer: offersShown.length > 0 ? offer : null,
    screens,
    shapes,
    option,
    chooseShape: choose,
    least,
    edgeUnit,
    chooseEdgeUnit: setEdgeUnit,
    pixels,
    playlists,
    playlistOptions,
    knownNames,
    playlistNames,
    pointer: locked ? undefined : drag,
    keys: locked ? undefined : edits.keys,
    select: (index) => {
      if (!readOnly) edits.select(index);
    },
    changeDetail: edits.changeDetail,
    changePlaylist: edits.changePlaylist,
    contentOf: (index) => fill.contentOf(draft.zones[index]?.playlistId ?? ''),
    changeContent: (index, content) => {
      edits.changePlaylist(index, fill.add(content));
    },
    changeZoneName: edits.changeZoneName,
    changeEdge: edits.changeEdge,
    changeBand: edits.changeBand,
    leaveField: edits.leaveField,
    zoneActions: edits.actions,
    undo,
    redo,
    save,
    reloadCurrent: () => {
      // The steps lead back to the draft: they go when it does, also when the version read is
      // one the page already holds. A read that fails, or is called off, keeps both.
      form.reloadCurrent(edits.forgetSteps);
    },
    dismissFailure: () => {
      form.dismissFailure();
      // The notice goes with the button that had the focus.
      elementByTestId('layout-save')()?.focus();
    },
    reread,
    screensAssigned: (assigned) => {
      // Counted at once: a read that fails shows nothing.
      setSaved((held) => ({
        ...held,
        assignedDisplayCount: held.assignedDisplayCount + assigned,
      }));
      rereadCounts();
      rereadDisplays();
    },
    leave,
    leaveDeleted: () => {
      form.release();
      leave();
    },
    formRef,
    summaryRef,
    focusControl,
  };
}
