import { ABSOLUTE, type LayoutBox, type LayoutDto, type LayoutInput } from '@tinnox/contracts';
import { effectiveContentRect } from '@tinnox/domain';
import { useCallback, useId, useMemo, useRef, useState, type SyntheticEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import type { PortalPlaylistSummary } from '../../api/playlistSummary.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { useLoad } from '../../hooks/useLoad.ts';
import { laterOf, useReread } from '../../hooks/useReread.ts';
import { previewShapes } from '../../lib/apps.ts';
import { guidanceText, LAYOUT_ZONE_TOO_SMALL } from '../../lib/guidance.ts';
import { leastSize, mergeTargets, overlapsOf, type Side } from '../../lib/layoutGeometry.ts';
import {
  closed,
  EMPTY_HISTORY,
  recorded,
  redone,
  undone,
  type History,
} from '../../lib/layoutHistory.ts';
import {
  allBoxes,
  assignedAreas,
  assignedScreenWarnings,
  BAND_PERCENT,
  defaultShapeValue,
  draftBoxes,
  fillZone,
  layoutDraftFromDto,
  layoutErrorEntries,
  layoutErrorsFromApi,
  layoutIsDirty,
  mainFirst,
  NO_LAYOUT_ERRORS,
  recheckedGeometry,
  removeZone,
  splitZone,
  validateLayoutDraft,
  VIDEO_IN_ZONES_NOTE,
  videoZoneCount,
  withBand,
  withEdge,
  withoutLayoutError,
  withPresetDerived,
  withZoneEdit,
  zoneAnnouncement,
  zoneDraftOf,
  zoneEditOf,
  zoneInSentence,
  zoneLabel,
  zoneSizeLine,
  zoneSizes,
  type LayoutDraft,
  type LayoutErrors,
  type ZoneEdit,
} from '../../lib/layouts.ts';
import { headerStatusLabel } from '../../lib/mediaDetailState.ts';
import { documentWords } from '../../lib/writeFailure.ts';
import { assignedScreensLabel } from '../../lib/playlistsList.ts';
import { playlistsByName } from '../../lib/schedules.ts';
import {
  MAPS_IN_TWO_ZONES,
  touchWithWebNote,
  wayfindingZoneCount,
} from '../../lib/wayfindingApps.ts';
import {
  WEB_PAGE_IN_ZONE_NOTE,
  WEB_PAGES_IN_TWO_ZONES,
  webPageZoneCount,
} from '../../lib/webPages.ts';
import { useCan, useCanAtMount } from '../../session/AuthenticatedSession.tsx';
import { EditorPage } from '../../shell/EditorPage.tsx';
import {
  ArrowsFromAxisDashedHorizontal,
  ArrowsFromAxisDashedVertical,
  ArrowUpToLine,
  CircleCheck,
  CircleDashed,
  Columns2,
  Ellipsis,
  Redo2,
  Rows2,
  Trash,
  Undo2,
} from '../../ui/icons.ts';
import {
  Banner,
  Button,
  Card,
  CardHeader,
  WriteErrorNotice,
  Fact,
  Facts,
  Field,
  Icon,
  IconButton,
  Menu,
  MenuItem,
  MenuSeparator,
  Stepper,
  Textarea,
  TextInput,
  useToast,
} from '../../ui/index.ts';
import { usePush } from '../push/PushContext.tsx';
import { ReadOnlyNote } from '../shared/ReadOnlyNote.tsx';
import { DeleteLayoutDialog } from './DeleteLayoutDialog.tsx';
import { LayoutPreview } from './LayoutPreview.tsx';
import { LayoutZoneFields } from './LayoutZoneFields.tsx';
import { useZoneDrag } from './useZoneDrag.ts';
import './layouts.css';

export const LAYOUTS_BACK = { to: '/layouts', label: 'Layouts' } as const;

export interface LayoutEditorProps {
  readonly initial: LayoutDto;
  /**
   * Every playlist of the organisation, for the selects. `holdsWebPage` says which hold a web
   * page (CMS-18): their zones get the notice of section 3; `holdsWayfinding` says which hold a
   * map (CMS-117), of which one zone only may.
   */
  readonly playlists: readonly PortalPlaylistSummary[];
}

/** The names of the playlists a layout uses, for a select whose list does not hold one. */
function usedPlaylistNames(layout: LayoutDto): ReadonlyMap<string, string> {
  return new Map(layout.zones.map((zone) => [zone.playlist.id, zone.playlist.name]));
}

/** One save of the editor: the draft as typed, the layout it was edited from, the body sent. */
type SentLayout = Submitted<LayoutDto, LayoutDraft, LayoutInput>;

const layoutChanged = (draft: LayoutDraft, layout: LayoutDto): boolean =>
  layoutIsDirty(layout, draft);

const loadDisplays = (signal: AbortSignal) => api.listDisplays(signal);

/** Every zone message goes after a change that moves zones between positions (a zone's index is its only identity). */
const withoutZoneErrors = (errors: LayoutErrors): LayoutErrors =>
  errors.zones.size === 0 ? errors : { ...errors, zones: new Map() };

const sameBox = (a: LayoutBox, b: LayoutBox | undefined): boolean =>
  b !== undefined && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/**
 * The draft with the boxes a drag gives, from the draft at its press: a zone the drag left alone
 * keeps its text, and the same draft comes back when nothing moved.
 */
function withDraggedBoxes(start: LayoutDraft, boxes: readonly LayoutBox[]): LayoutDraft {
  const before = allBoxes(start);
  const zones = start.zones.map((zone, index) => {
    const box = boxes[index];
    return box === undefined || sameBox(box, before?.[index])
      ? zone
      : zoneDraftOf(box, zone.playlistId);
  });
  return zones.every((zone, index) => zone === start.zones[index])
    ? start
    : withPresetDerived({ ...start, bandPercent: null, zones });
}

/**
 * The editor of one layout (docs/portal-v2/stage-b.md, slice 4, section 7; the edges, the zone
 * actions and Undo of docs/portal-v2/layout-canvas-editor-plan.md, slice 1): the name and the
 * description, then 2 to 4 zones, each with a playlist and its four edges in per cent, beside a
 * preview of the zones on a screen shape (at first the first screen that uses the layout, plan
 * slice 4); Cancel and Save in the header, Delete in its menu. A zone's actions split it,
 * fill its width or height (plan slice 3), make it the main zone or remove it; Undo and Redo
 * take back the zones (never the name or the description). While the
 * zones are the preset its band height has a field of its own. On the preview (plan slice 2) an editor selects a zone and drags its
 * inner edges, or the zone where it has room; one drag is one Undo step, recorded on release.
 * The pure rules (what changed, what is sent, the plain-words checks) are in `lib/layouts.ts`
 * and `lib/layoutGeometry.ts`; the server stays the authority. Without
 * `content.write` (decided when the page opens) it is read-only: no Cancel or Save, every
 * field locked, no zone actions, no Undo and no selection or handles, nothing submits; Delete stays for a role that
 * holds `content.delete`.
 */
export function LayoutEditor({ initial, playlists }: LayoutEditorProps) {
  const toast = useToast();
  const push = usePush();
  const navigate = useNavigate();
  const baseId = useId();
  const readOnly = !useCanAtMount('content.write');
  const canDelete = useCan('content.delete');

  const [saved, setSaved] = useState(initial);
  const reread = useReread(
    useCallback((signal: AbortSignal) => api.getLayout(initial.id, signal), [initial.id]),
    useCallback((fresh: LayoutDto) => {
      setSaved((held) => laterOf(held, fresh));
    }, []),
  );
  const [errors, setErrors] = useState<LayoutErrors>(NO_LAYOUT_ERRORS);
  const [deleting, setDeleting] = useState<LayoutDto | null>(null);
  // History belongs to the stored version: kept across this person's own save, empty once
  // another version is loaded. Keyed on `updatedAt`, since a re-read of the same version
  // returns a new object.
  const [history, setHistory] = useState<{ at: string; h: History<ZoneEdit> }>({
    at: initial.updatedAt,
    h: EMPTY_HISTORY,
  });
  const [announcement, setAnnouncement] = useState({ text: '', seq: 0 });
  // Null: automatic, the first screen that uses the layout. Never saved.
  const [shapeValue, setShapeValue] = useState<string | null>(null);
  // Page state, never saved: the main zone for an editor at the start, nothing for a Viewer.
  const [selectedAt, setSelected] = useState<number | null>(readOnly ? null : 0);
  const displays = useLoad(loadDisplays);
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
    isDirty: layoutChanged,
    readOnly,
    save: ({ editedFrom, value }: SentLayout) => api.replaceLayout(editedFrom, value),
    // What is waiting to be pushed may have changed, also when the page was left.
    onSavedAnywhere: push.refresh,
    onSaved: (layout, sent) => {
      setSaved(layout);
      // Only a history of the version this save was edited from carries on.
      setHistory((held) => ({
        at: layout.updatedAt,
        h: held.at === sent.editedFrom.updatedAt ? held.h : EMPTY_HISTORY,
      }));
      toast.success('Layout saved', {
        detail: 'Nothing changes on a screen until you push.',
      });
    },
    onFailed: (error, sent) => {
      if (
        isApiRequestError(error) &&
        error.code === 'validation_failed' &&
        error.details.length > 0
      ) {
        setErrors(layoutErrorsFromApi(error.details, sent.draft));
        focusSummary();
      }
    },
    reread,
  });
  const { draft, dirty, locked } = form;
  const saving = form.pending;
  const steps = history.at === saved.updatedAt ? history.h : EMPTY_HISTORY;

  const options = useMemo(() => playlistsByName(playlists), [playlists]);
  const webZoneCount = useMemo(() => webPageZoneCount(draft.zones, playlists), [draft, playlists]);
  const mapZoneCount = useMemo(
    () => wayfindingZoneCount(draft.zones, playlists),
    [draft, playlists],
  );
  const touchWithWeb = touchWithWebNote(
    'layout',
    playlists.filter((one) => draft.zones.some((zone) => zone.playlistId === one.id)),
  );
  const videoZones = videoZoneCount(draft.zones, playlists);
  const knownNames = useMemo(() => usedPlaylistNames(saved), [saved]);
  const playlistNames = useMemo(
    () => new Map([...knownNames, ...options.map((p) => [p.id, p.name] as const)]),
    [knownNames, options],
  );

  const displayList = displays.state.status === 'ready' ? displays.state.data : [];
  const shapes = previewShapes(displayList);
  const shown = shapeValue ?? defaultShapeValue(displayList, saved.id);
  const option = shapes.find((candidate) => candidate.value === shown) ?? shapes[0];
  // A gesture leaves no zone under 16 px on the chosen shape or on a screen that uses the layout.
  const least = leastSize([
    ...(option === undefined
      ? []
      : [
          {
            label: option.label,
            area: effectiveContentRect(
              option.shape.canvas,
              option.shape.contentRectOutOfBounds ? null : option.shape.contentRect,
            ),
          },
        ]),
    ...assignedAreas(displayList, saved.id),
  ]);

  const entries = layoutErrorEntries(errors, draft);
  const preset = draft.bandPercent !== null;
  const labels = draft.zones.map((_zone, index) => zoneLabel(index, preset));
  const boxes = draftBoxes(draft);
  const overlaps = overlapsOf(boxes);
  const small =
    option === undefined
      ? []
      : boxes.flatMap((box, index) => {
          const size = box === null ? undefined : zoneSizes(option.shape, [box])[0];
          return size?.tooSmall === true ? [{ index, rect: size.rect }] : [];
        });
  // The chosen screen is left out: the chosen shape's own warning names it.
  const screenWarnings = assignedScreenWarnings(
    displayList.filter((display) => display.id !== option?.value),
    saved.id,
    boxes,
    labels,
  );
  const selected = selectedAt === null ? null : Math.min(selectedAt, draft.zones.length - 1);

  const announce = (text: string) => {
    setAnnouncement((previous) => ({ text, seq: previous.seq + 1 }));
  };

  const focusControl = (testId: string) => {
    formRef.current?.querySelector<HTMLElement>(`[data-testid="${testId}"]`)?.focus();
  };

  const focusLater = (testId: string) => {
    window.requestAnimationFrame(() => {
      focusControl(testId);
    });
  };

  const keepHistory = (h: History<ZoneEdit>) => {
    setHistory({ at: saved.updatedAt, h });
  };

  /**
   * Every change of the draft goes through here. Refused while the save is on its way, and for
   * a role that may not change the layout. A `step` is recorded for Undo; `clear` says which
   * messages the change makes stale.
   */
  const edit = (
    next: LayoutDraft,
    step: { readonly label: string; readonly group: string | null } | null,
    clear: (held: LayoutErrors, next: LayoutDraft) => LayoutErrors,
  ): boolean => {
    if (next === draft) return true;
    if (!form.edit(next)) return false;
    if (step !== null) keepHistory(recorded(steps, zoneEditOf(draft), step.label, step.group));
    setErrors(clear(errors, next));
    return true;
  };

  const changeName = (slot: 'name' | 'description', next: LayoutDraft) => {
    edit(next, null, (held) => withoutLayoutError(held, slot));
  };

  /** `settled`: focus is not in the Stepper (Safari does not focus its buttons), so no blur ends the visit. */
  const changeEdge = (index: number, side: Side, text: string, settled: boolean) => {
    const next = withEdge(draft, index, side, text);
    edit(
      settled ? withPresetDerived(next) : next,
      {
        label: `${labels[index] ?? ''} ${side} edge changed`,
        group: settled ? null : `edge:${String(index)}:${side}`,
      },
      recheckedGeometry,
    );
  };

  // Leaving a field ends its step, and finds the preset again when the zones are exactly it.
  const leaveField = () => {
    if (steps.open !== null) keepHistory(closed(steps));
    const derived = withPresetDerived(draft);
    if (derived !== draft && form.edit(derived)) {
      setErrors(withoutLayoutError(errors, 'bandPercent'));
    }
  };

  const changeBand = (text: string) => {
    edit(withBand(draft, text), { label: 'band height changed', group: 'band' }, (held, next) =>
      recheckedGeometry(withoutLayoutError(held, 'bandPercent'), next),
    );
  };

  const changePlaylist = (index: number, playlistId: string) => {
    edit(
      {
        ...draft,
        zones: draft.zones.map((zone, at) => (at === index ? { ...zone, playlistId } : zone)),
      },
      { label: `${labels[index] ?? ''} playlist changed`, group: null },
      (held) => withoutLayoutError(held, { zone: index, field: 'playlistId' }),
    );
  };

  /** One zone action: a step of its own, every zone message cleared. */
  const act = (next: LayoutDraft | null, label: string): next is LayoutDraft =>
    next !== null &&
    edit(next, { label, group: null }, (held) =>
      withoutLayoutError(withoutZoneErrors(held), 'bandPercent'),
    );

  const split = (index: number, into: 'columns' | 'rows') => {
    const label = labels[index] ?? '';
    const next = splitZone(draft, index, into, least.min);
    if (!act(next, `${label} split into ${into}`)) return;
    const added = draft.zones.length;
    setSelected(added);
    const box = allBoxes(next)?.[added];
    if (box !== undefined) {
      announce(`${label} is split into ${into}. ${zoneAnnouncement(zoneLabel(added, false), box)}`);
    }
    focusLater(`layout-zone-${String(added)}-playlist`);
  };

  const remove = (index: number) => {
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
  };

  const makeMain = (index: number) => {
    const label = labels[index] ?? '';
    if (!act(mainFirst(draft, index), `${label} made the main zone`)) return;
    announce(`${label} is now the main zone.`);
    setSelected(0);
    focusLater('layout-zone-0-actions');
  };

  const fill = (index: number, axis: 'x' | 'y') => {
    const next = fillZone(draft, index, axis);
    // A geometry edit, not a structural one: only messages it makes untrue go (plan 4.17).
    const label = `${labels[index] ?? ''} ${axis === 'x' ? 'width' : 'height'} filled`;
    if (next === null || !edit(next, { label, group: null }, recheckedGeometry)) return;
    setSelected(index);
    const box = allBoxes(next)?.[index];
    if (box !== undefined) {
      announce(zoneAnnouncement(zoneLabel(index, next.bandPercent !== null), box));
    }
    focusLater(`layout-zone-${String(index)}-actions`);
  };

  const drag = useZoneDrag({
    draft,
    boxes: allBoxes(draft),
    min: least.min,
    onSelect: setSelected,
    onDrag: (start, moved) => {
      // Held at a target, the border or a least size, the boxes stay: no edit, so no render.
      const now = allBoxes(draft);
      if (now !== null && moved.every((box, index) => sameBox(box, now[index]))) return;
      form.edit(withDraggedBoxes(start, moved));
    },
    // One step for the whole drag, from the draft at its press, and only when a box changed.
    onCommit: (start, index, handle, moved) => {
      const next = withDraggedBoxes(start, moved);
      if (next === start) {
        if (draft !== start) form.edit(start);
        return;
      }
      if (next !== draft && !form.edit(next)) return;
      const label = zoneLabel(index, start.bandPercent !== null);
      keepHistory(
        recorded(
          steps,
          zoneEditOf(start),
          `${label} ${handle === 'move' ? 'moved' : 'resized'}`,
          null,
        ),
      );
      setErrors(recheckedGeometry(errors, next));
      const box = moved[index];
      if (box !== undefined) {
        announce(zoneAnnouncement(zoneLabel(index, next.bandPercent !== null), box));
      }
    },
    onRestore: (start) => {
      if (draft !== start) form.edit(start);
    },
  });

  const travel = (to: typeof undone, done: 'Undone' | 'Redone') => {
    if (drag.active()) return;
    const result = to(steps, zoneEditOf(draft));
    if (result === null || !form.edit(withPresetDerived(withZoneEdit(draft, result.value)))) return;
    keepHistory(result.history);
    setErrors(withoutLayoutError(withoutZoneErrors(errors), 'bandPercent'));
    announce(`${done}: ${result.label}.`);
  };

  const save = () => {
    if (readOnly || saving || !dirty) return;
    const result = validateLayoutDraft(draft);
    if (!result.ok) {
      setErrors(result.errors);
      form.dismissFailure();
      focusSummary();
      return;
    }
    setErrors(NO_LAYOUT_ERRORS);
    form.submit(result.value);
  };

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (readOnly || saving) return;
    save();
  };

  const zoneActions = (index: number) => {
    const label = labels[index] ?? '';
    const full = draft.zones.length >= ABSOLUTE.maxLayoutZones;
    const readable = allBoxes(draft) !== null;
    const splitHint = (into: 'columns' | 'rows'): string | undefined => {
      if (full) return `Up to ${String(ABSOLUTE.maxLayoutZones)} zones`;
      if (!readable) return 'Edges do not read';
      if (splitZone(draft, index, into, least.min) !== null) return undefined;
      return `Too small on ${into === 'columns' ? least.by.x : least.by.y}`;
    };
    const columnsHint = splitHint('columns');
    const rowsHint = splitHint('rows');
    const fillHint = (axis: 'x' | 'y'): string | undefined => {
      if (!readable) return 'Edges do not read';
      return fillZone(draft, index, axis) === null ? 'No gap on either side' : undefined;
    };
    const widthHint = fillHint('x');
    const heightHint = fillHint('y');
    return (
      <Menu
        placement="bottom-end"
        trigger={(props) => (
          <IconButton
            {...props}
            // Soft-disabled while locked: focus stays, and neither a click nor a key opens it.
            onKeyDown={locked ? undefined : props.onKeyDown}
            aria-disabled={locked || undefined}
            className="tx-layout-zone__actions"
            icon={Ellipsis}
            label={`Actions for ${label}`}
            data-testid={`layout-zone-${String(index)}-actions`}
          />
        )}
      >
        <MenuItem
          icon={Columns2}
          disabled={columnsHint !== undefined}
          hint={columnsHint}
          onSelect={() => {
            split(index, 'columns');
          }}
        >
          Split into columns
        </MenuItem>
        <MenuItem
          icon={Rows2}
          disabled={rowsHint !== undefined}
          hint={rowsHint}
          onSelect={() => {
            split(index, 'rows');
          }}
        >
          Split into rows
        </MenuItem>
        <MenuItem
          icon={ArrowsFromAxisDashedVertical}
          disabled={widthHint !== undefined}
          hint={widthHint}
          onSelect={() => {
            fill(index, 'x');
          }}
        >
          Fill width
        </MenuItem>
        <MenuItem
          icon={ArrowsFromAxisDashedHorizontal}
          disabled={heightHint !== undefined}
          hint={heightHint}
          onSelect={() => {
            fill(index, 'y');
          }}
        >
          Fill height
        </MenuItem>
        {index > 0 && (
          <MenuItem
            icon={ArrowUpToLine}
            onSelect={() => {
              makeMain(index);
            }}
          >
            Make main zone
          </MenuItem>
        )}
        {draft.zones.length > 2 && (
          <>
            <MenuSeparator />
            <MenuItem
              icon={Trash}
              tone="danger"
              disabled={!readable}
              hint={readable ? undefined : 'Edges do not read'}
              onSelect={() => {
                remove(index);
              }}
            >
              Remove zone
            </MenuItem>
          </>
        )}
      </Menu>
    );
  };

  const sizeLineOf = (index: number): string => {
    const box = boxes[index] ?? null;
    const size =
      box === null || option === undefined ? undefined : zoneSizes(option.shape, [box])[0];
    if (box === null || size === undefined || option === undefined) {
      return 'The edges do not give a zone yet.';
    }
    const earlier = overlaps.get(index);
    return zoneSizeLine(
      box,
      size,
      option.label,
      earlier === undefined ? null : (labels[earlier] ?? ''),
    );
  };

  return (
    <EditorPage
      drafts={[form]}
      title={draft.name.trim() === '' ? saved.name : draft.name.trim()}
      back={LAYOUTS_BACK}
      status={
        readOnly ? undefined : (
          <span className="tx-layout-editor-status" data-state={dirty ? 'unsaved' : 'saved'}>
            <Icon icon={dirty ? CircleDashed : CircleCheck} size={16} />
            <span role="status" data-testid="layout-save-state" data-dirty={dirty}>
              {headerStatusLabel(dirty)}
            </span>
          </span>
        )
      }
      actions={
        readOnly && !canDelete ? undefined : (
          <>
            {!readOnly && (
              <>
                <Button
                  variant="ghost"
                  onClick={() => {
                    void navigate('/layouts');
                  }}
                  data-testid="layout-cancel"
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  busy={saving}
                  aria-disabled={!dirty || undefined}
                  onClick={save}
                  data-testid="layout-save"
                >
                  Save
                </Button>
              </>
            )}
            {canDelete && (
              <Menu
                placement="bottom-end"
                trigger={(props) => (
                  <IconButton
                    {...props}
                    icon={Ellipsis}
                    label={`More actions for ${saved.name}`}
                    data-testid="layout-menu"
                  />
                )}
              >
                <MenuItem
                  icon={Trash}
                  tone="danger"
                  onSelect={() => {
                    setDeleting(saved);
                  }}
                >
                  Delete layout
                </MenuItem>
              </Menu>
            )}
          </>
        )
      }
    >
      <form
        ref={formRef}
        noValidate
        className="tx-layout-editor"
        onSubmit={submit}
        aria-busy={saving || undefined}
        data-testid="layout-editor"
      >
        {readOnly && <ReadOnlyNote>You can view this layout. Editors make changes.</ReadOnlyNote>}
        <p className="tx-visually-hidden" aria-live="polite" data-testid="layout-editor-announcer">
          <span key={announcement.seq}>{announcement.text}</span>
        </p>
        <WriteErrorNotice
          failure={form.failure}
          {...documentWords('The changes were not saved', 'layout')}
          onReload={form.reloadCurrent}
          onDismiss={form.dismissFailure}
        />
        {entries.length > 0 && (
          <div
            ref={summaryRef}
            tabIndex={-1}
            className="tx-layout-editor-summary"
            data-testid="layout-error-summary"
          >
            <Banner
              tone="danger"
              live="assertive"
              title={
                entries.length === 1
                  ? 'One field needs a change before saving'
                  : `${String(entries.length)} fields need a change before saving`
              }
            >
              <ul>
                {entries.map((entry) => (
                  <li key={entry.id}>
                    {entry.target === null ? (
                      entry.text
                    ) : (
                      <a
                        href={`#${entry.target}`}
                        onClick={(event) => {
                          event.preventDefault();
                          if (entry.target !== null) focusControl(entry.target);
                        }}
                      >
                        {entry.text}
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            </Banner>
          </div>
        )}

        <div className="tx-editor tx-editor--even">
          <Card as="section" aria-labelledby={`${baseId}-details`}>
            <CardHeader id={`${baseId}-details`} title="Details" size="title" />
            <div className="tx-layout-editor__fields">
              <Field label="Name" error={errors.name} required>
                {(control) => (
                  <TextInput
                    {...control}
                    width="full"
                    value={draft.name}
                    maxLength={ABSOLUTE.maxNameLength}
                    autoComplete="off"
                    readOnly={locked}
                    data-testid="layout-name"
                    onChange={(event) => {
                      changeName('name', { ...draft, name: event.target.value });
                    }}
                  />
                )}
              </Field>
              <Field
                label="Description"
                optional
                error={errors.description}
                hint="A note for your team. Screens never show it."
              >
                {(control) => (
                  <Textarea
                    {...control}
                    rows={3}
                    value={draft.description}
                    maxLength={ABSOLUTE.maxDescriptionLength}
                    readOnly={locked}
                    data-testid="layout-description"
                    onChange={(event) => {
                      changeName('description', { ...draft, description: event.target.value });
                    }}
                  />
                )}
              </Field>
              <Facts className="tx-layout-editor-facts">
                <Fact label="Screens" testId="layout-fact-screens">
                  {assignedScreensLabel(saved.assignedDisplayCount)}
                </Fact>
                <Fact label="Created" time={saved.createdAt} />
                <Fact label="Updated" time={saved.updatedAt} />
              </Facts>
            </div>
          </Card>

          <LayoutPreview
            boxes={boxes}
            labels={labels}
            playlistIds={draft.zones.map((zone) => zone.playlistId)}
            playlistNames={playlistNames}
            shapes={shapes}
            option={option}
            onShape={setShapeValue}
            editable={!readOnly}
            selected={selected}
            pointer={locked ? undefined : drag}
            actions={
              readOnly ? undefined : (
                <>
                  <IconButton
                    icon={Undo2}
                    label="Undo"
                    aria-disabled={locked || steps.past.length === 0 || undefined}
                    data-testid="layout-undo"
                    onClick={() => {
                      travel(undone, 'Undone');
                    }}
                  />
                  <IconButton
                    icon={Redo2}
                    label="Redo"
                    aria-disabled={locked || steps.future.length === 0 || undefined}
                    data-testid="layout-redo"
                    onClick={() => {
                      travel(redone, 'Redone');
                    }}
                  />
                </>
              )
            }
          />

          <Card as="section" className="tx-editor__full" aria-labelledby={`${baseId}-zones`}>
            <CardHeader id={`${baseId}-zones`} title="Zones" size="title" />
            <div className="tx-layout-editor__fields">
              <p className="tx-layout-editor__help">
                Screens need player 0.5.0 or later to show a layout. Reload the player page on each
                screen after this update; until then an older player keeps its last content and the
                screen&rsquo;s page says so.
              </p>
              <p className="tx-layout-editor__help" data-testid="layout-main-fact">
                The main zone speaks for the screen: the screen reports its status from it, and
                shows Waiting or a fault over the whole screen when it has nothing to play.
              </p>
              {webZoneCount > 1 ? (
                <div data-testid="layout-web-zones">
                  <Banner tone="warn" live="polite">
                    {WEB_PAGES_IN_TWO_ZONES}
                  </Banner>
                </div>
              ) : webZoneCount === 1 ? (
                <div data-testid="layout-web-zone">
                  <Banner tone="info" live="polite">
                    {WEB_PAGE_IN_ZONE_NOTE}
                  </Banner>
                </div>
              ) : null}
              {mapZoneCount > 1 && (
                <div data-testid="layout-map-zones">
                  <Banner tone="warn" live="polite">
                    {MAPS_IN_TWO_ZONES}
                  </Banner>
                </div>
              )}
              {touchWithWeb !== null && (
                <div data-testid="layout-touch-web">
                  <Banner tone="warn" live="polite">
                    {touchWithWeb}
                  </Banner>
                </div>
              )}
              {videoZones > 1 && (
                <div data-testid="layout-video-zones">
                  <Banner tone="info" live="polite">
                    {VIDEO_IN_ZONES_NOTE}
                  </Banner>
                </div>
              )}
              <div className="tx-layout-editor__zones">
                {draft.zones.map((zone, index) => (
                  <LayoutZoneFields
                    key={index}
                    index={index}
                    label={labels[index] ?? ''}
                    band={preset && index === 1}
                    zone={zone}
                    errors={errors.zones.get(index)}
                    sizeLine={sizeLineOf(index)}
                    playlists={options}
                    knownNames={knownNames}
                    disabled={locked}
                    readOnly={readOnly}
                    onPlaylist={(playlistId) => {
                      changePlaylist(index, playlistId);
                    }}
                    onEdge={(side, text, settled) => {
                      changeEdge(index, side, text, settled);
                    }}
                    onEdgeBlur={leaveField}
                    actions={readOnly ? null : zoneActions(index)}
                    selected={index === selected}
                    onSelect={
                      readOnly
                        ? undefined
                        : () => {
                            setSelected(index);
                          }
                    }
                  />
                ))}
              </div>
              {/* Under the zones: it comes and goes with the preset, and nothing a press may land on moves. */}
              {draft.bandPercent !== null && (
                // A visit ends when focus leaves the whole Stepper, its buttons included.
                <div
                  onBlur={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget)) leaveField();
                  }}
                >
                  <Field
                    label="Band height (%)"
                    error={errors.bandPercent}
                    hint="Part of the height of each screen’s content area. The main zone fills the rest."
                    required
                  >
                    {(control) => (
                      <Stepper
                        {...control}
                        value={draft.bandPercent ?? ''}
                        min={BAND_PERCENT.min}
                        max={BAND_PERCENT.max}
                        step={1}
                        unit="%"
                        stepLabel="band height"
                        disabled={locked}
                        data-testid="layout-band-percent"
                        onChange={changeBand}
                      />
                    )}
                  </Field>
                </div>
              )}
              {/* Last, under the band height: the warnings come and go with the edges, and move no control above them. */}
              {option !== undefined && small.length > 0 && (
                <div data-testid="layout-preview-warning">
                  <Banner tone="warn" live="polite">
                    {small.map(({ index, rect }) => (
                      <p key={index}>
                        {`On ${option.label}, ${zoneInSentence(labels[index] ?? '')} is ${String(rect.width)} × ${String(rect.height)} px.`}{' '}
                        {guidanceText(LAYOUT_ZONE_TOO_SMALL, !readOnly)}
                      </p>
                    ))}
                  </Banner>
                </div>
              )}
              {screenWarnings.length > 0 && (
                <div data-testid="layout-screens-warning">
                  <Banner tone="warn" live="polite">
                    {screenWarnings.map(({ screen, label, rect }, index) => (
                      <p key={index}>
                        {`On ${screen}, ${zoneInSentence(label)} is ${String(rect.width)} × ${String(rect.height)} px.`}
                      </p>
                    ))}
                    <p>{guidanceText(LAYOUT_ZONE_TOO_SMALL, !readOnly)}</p>
                  </Banner>
                </div>
              )}
            </div>
          </Card>
        </div>
      </form>
      <DeleteLayoutDialog
        layout={deleting}
        onClose={() => {
          setDeleting(null);
        }}
        onDeleted={(layout) => {
          form.release();
          void navigate('/layouts');
          toast.success(`${layout.name} deleted`);
        }}
        rowFocus="opener"
        onReread={reread}
      />
    </EditorPage>
  );
}
