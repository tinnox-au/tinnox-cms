import { ABSOLUTE, type LayoutDto, type LayoutInput } from '@tinnox/contracts';
import {
  useCallback,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type SyntheticEvent,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import type { PortalPlaylistSummary } from '../../api/playlistSummary.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { laterOf, useReread } from '../../hooks/useReread.ts';
import { guidanceText, LAYOUT_ZONES_INTRO } from '../../lib/guidance.ts';
import {
  BAND_PERCENT,
  contentArea,
  draftBoxes,
  layoutDraftFromDto,
  layoutErrorEntries,
  layoutErrorsFromApi,
  leavesGap,
  layoutIsDirty,
  NO_LAYOUT_ERRORS,
  validateLayoutDraft,
  zoneOverlapLine,
  zoneSizeLine,
  zoneSizes,
  type EdgePixels,
  type LayoutDraft,
} from '../../lib/layouts.ts';
import { headerStatusLabel } from '../../lib/mediaDetailState.ts';
import { playlistsByName } from '../../lib/schedules.ts';
import { documentWords } from '../../lib/writeFailure.ts';
import { useCan, useCanOnceGiven } from '../../session/AuthenticatedSession.tsx';
import { EditorPage } from '../../shell/EditorPage.tsx';
import { CircleCheck, CircleDashed, Ellipsis, Redo2, Trash, Undo2 } from '../../ui/icons.ts';
import {
  Banner,
  Button,
  ButtonLink,
  Card,
  CardHeader,
  WriteErrorNotice,
  Fact,
  Facts,
  Field,
  FieldGroup,
  Icon,
  IconButton,
  Menu,
  MenuItem,
  Segmented,
  Textarea,
  TextInput,
  useToast,
} from '../../ui/index.ts';
import { usePush } from '../push/PushContext.tsx';
import { elementByTestId } from '../shared/index.ts';
import { ReadOnlyNote } from '../shared/ReadOnlyNote.tsx';
import { DeleteLayoutDialog } from './DeleteLayoutDialog.tsx';
import { LayoutPreview } from './LayoutPreview.tsx';
import { LayoutScreens } from './LayoutScreens.tsx';
import { LayoutSizeWarnings } from './LayoutSizeWarnings.tsx';
import { LayoutZoneActions } from './LayoutZoneActions.tsx';
import { LayoutZoneFields } from './LayoutZoneFields.tsx';
import { LayoutZoneNotices } from './LayoutZoneNotices.tsx';
import { StepperField } from './StepperField.tsx';
import { useAfterTyping } from './useAfterTyping.ts';
import { useLayoutEdits } from './useLayoutEdits.ts';
import { useLayoutShape } from './useLayoutShape.ts';
import { useUndoKeys } from './useUndoKeys.ts';
import './layouts.css';

const EDGE_UNITS = [
  { value: 'percent', label: 'Per cent' },
  { value: 'pixels', label: 'Pixels' },
] as const;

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

/** The layout was deleted meanwhile, elsewhere: no save can go through, so the notice leads on. */
function deletedRefusal(error: unknown): ReactNode {
  if (!isApiRequestError(error) || error.code !== 'not_found') return null;
  return (
    <Banner
      tone="danger"
      live="assertive"
      title="This layout no longer exists"
      actions={
        <ButtonLink size="sm" to="/layouts">
          Go to all layouts
        </ButtonLink>
      }
    >
      <p>It was deleted after you opened it, so your changes cannot be saved.</p>
    </Banner>
  );
}

/**
 * The editor of one layout (docs/portal-v2/stage-b.md, slice 4, section 7; the edges, the zone
 * actions and Undo of docs/portal-v2/layout-canvas-editor-plan.md, slice 1): the name and the
 * description, then 2 to 4 zones, each with a playlist, its four edges in per cent or in pixels of
 * the shape shown, and a name if the team gives it one (plan question 7), beside a preview of the
 * zones on a screen shape (at first the first screen that uses the layout, plan slice 4); Cancel
 * and Save in the header, Delete in its menu. A zone's actions split it, fill its width or height
 * (plan slice 3), swap it with another, make it the main zone or remove it; Undo and Redo
 * take back the zones (never the layout's name or description), by their buttons or by the usual
 * keys outside a field (`useUndoKeys`). While the zones are the preset its
 * band height has a field of its own. On the preview (plan slice 2) an editor selects a zone and
 * drags its inner edges, or the zone where it has room, or onto another to swap the two where it
 * has none; one drag is one Undo step, recorded on
 * release. Every change of the draft is in `useLayoutEdits`, the pointer in `useZoneDrag`, the
 * shape of the preview in `useLayoutShape`; the pure rules (what changed, what is sent, the
 * plain-words checks) are in `lib/layouts.ts` and `lib/layoutGeometry.ts`; the server stays the
 * authority. Without `content.write` (`useCanOnceGiven`) it is read-only: no Cancel or
 * Save, every field locked, no zone actions, no Undo and no selection or handles, nothing
 * submits; Delete stays for a role that holds `content.delete`.
 */
export function LayoutEditor({ initial, playlists }: LayoutEditorProps) {
  const toast = useToast();
  const push = usePush();
  const navigate = useNavigate();
  const baseId = useId();
  const readOnly = !useCanOnceGiven('content.write');
  const canDelete = useCan('content.delete');

  const [saved, setSaved] = useState(initial);
  const reread = useReread(
    useCallback((signal: AbortSignal) => api.getLayout(initial.id, signal), [initial.id]),
    useCallback((fresh: LayoutDto) => {
      setSaved((held) => laterOf(held, fresh));
    }, []),
  );
  const [deleting, setDeleting] = useState<LayoutDto | null>(null);
  const {
    displays,
    screens: screensRead,
    shapes,
    option,
    choose,
    least,
  } = useLayoutShape(saved.id);
  // Read once: a save that counts fewer screens says that the ones read are out of date.
  const screens =
    screensRead !== null && screensRead.length <= saved.assignedDisplayCount ? screensRead : null;
  // Never saved, as the shape is not: the layout keeps per cent.
  const [edgeUnit, setEdgeUnit] = useState<'percent' | 'pixels'>('percent');
  const pixels: EdgePixels =
    edgeUnit === 'pixels' && option !== undefined ? contentArea(option.shape) : null;
  const formRef = useRef<HTMLFormElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  // "Layout saved" of an earlier save goes when a later one fails, or the two are up together.
  const savedToast = useRef('');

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
      edits.savedAs(layout.updatedAt, sent.editedFrom.updatedAt);
      savedToast.current = toast.success('Layout saved', {
        detail: 'Nothing changes on a screen until you push.',
      });
    },
    onFailed: (error, sent) => {
      toast.dismiss(savedToast.current);
      if (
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
  const { draft, dirty, locked } = form;
  const saving = form.pending;

  const options = useMemo(() => playlistsByName(playlists), [playlists]);
  const knownNames = useMemo(() => usedPlaylistNames(saved), [saved]);
  const playlistNames = useMemo(
    () => new Map([...knownNames, ...options.map((p) => [p.id, p.name] as const)]),
    [knownNames, options],
  );

  const focusControl = (testId: string) => {
    formRef.current?.querySelector<HTMLElement>(`[data-testid="${testId}"]`)?.focus();
  };

  const focusLater = (testId: string) => {
    window.requestAnimationFrame(() => {
      focusControl(testId);
    });
  };

  const edits = useLayoutEdits({ form, saved, min: least.min, focusLater });
  const { errors, labels, drag } = edits;
  useUndoKeys({
    undo: locked ? null : edits.undo,
    redo: locked ? null : edits.redo,
    onFocusLost: () => {
      focusControl('layout-undo');
    },
  });
  const entries = layoutErrorEntries(errors, draft, pixels);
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

  const save = () => {
    if (readOnly || saving || !dirty || drag.active()) return;
    const result = validateLayoutDraft(draft);
    if (!result.ok) {
      // Save goes on with this draft, as a save that is sent does: a reload on its way is called off.
      form.edit(draft);
      edits.showErrors(result.errors);
      form.dismissFailure();
      focusSummary();
      return;
    }
    edits.showErrors(NO_LAYOUT_ERRORS);
    form.submit(result.value);
  };

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    save();
  };

  const sizeLineOf = (index: number): string => {
    const box = boxes[index] ?? null;
    const size = sizes[index];
    return box === null || size === undefined || option === undefined
      ? 'The edges do not give a zone yet.'
      : zoneSizeLine(box, size, option.label);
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
          <span key={edits.announcement.seq}>{edits.announcement.text}</span>
        </p>
        <WriteErrorNotice
          failure={form.failure}
          {...documentWords('The changes were not saved', 'layout')}
          renderRefusal={deletedRefusal}
          onReload={() => {
            // The steps lead back to the draft: they go when it does, also when the version read is
            // one the page already holds. A read that fails, or is called off, keeps both.
            form.reloadCurrent(edits.forgetSteps);
          }}
          onDismiss={() => {
            form.dismissFailure();
            // The notice goes with the button that had the focus.
            elementByTestId('layout-save')()?.focus();
          }}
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

        <div className="tx-editor tx-editor--even tx-layout-editor__columns">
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
                      edits.changeDetail('name', event.target.value);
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
                      edits.changeDetail('description', event.target.value);
                    }}
                  />
                )}
              </Field>
              <Facts className="tx-layout-editor-facts">
                <Fact label="Screens" testId="layout-fact-screens">
                  <LayoutScreens
                    layoutId={saved.id}
                    count={saved.assignedDisplayCount}
                    screens={screens}
                  />
                </Fact>
                <Fact label="Created" time={saved.createdAt} />
                <Fact label="Updated" time={saved.updatedAt} />
              </Facts>
            </div>
          </Card>

          <LayoutPreview
            boxes={boxes}
            labels={labels}
            names={draft.zones.map((zone) => zone.name)}
            playlistIds={draft.zones.map((zone) => zone.playlistId)}
            playlistNames={playlistNames}
            playlists={playlists}
            shapes={shapes}
            option={option}
            onShape={choose}
            least={least}
            pixels={pixels}
            gap={gap}
            editable={!readOnly}
            selected={edits.selected}
            pointer={locked ? undefined : drag}
            actions={
              readOnly ? undefined : (
                <>
                  <IconButton
                    icon={Undo2}
                    label="Undo"
                    aria-disabled={locked || edits.undo === null || undefined}
                    data-testid="layout-undo"
                    onClick={() => {
                      edits.undo?.();
                    }}
                  />
                  <IconButton
                    icon={Redo2}
                    label="Redo"
                    aria-disabled={locked || edits.redo === null || undefined}
                    data-testid="layout-redo"
                    onClick={() => {
                      edits.redo?.();
                    }}
                  />
                </>
              )
            }
          />

          <Card as="section" className="tx-editor__full" aria-labelledby={`${baseId}-zones`}>
            <CardHeader id={`${baseId}-zones`} title="Zones" size="title" />
            <div className="tx-layout-editor__fields">
              <p className="tx-layout-editor__help" data-testid="layout-zones-intro">
                {guidanceText(LAYOUT_ZONES_INTRO, !readOnly)}
              </p>
              <LayoutZoneNotices zones={draft.zones} playlists={playlists} />
              <FieldGroup
                legend="Zone edges in"
                hint={
                  pixels === null || option === undefined
                    ? undefined
                    : `The content area on ${option.label} is ${String(pixels.width)} × ${String(pixels.height)} px. The layout keeps per cent, so the zones scale on other screens.`
                }
              >
                <Segmented
                  label="Zone edges in"
                  options={EDGE_UNITS}
                  value={edgeUnit}
                  disabled={saving}
                  onChange={setEdgeUnit}
                />
              </FieldGroup>
              <div className="tx-layout-editor__zones">
                {draft.zones.map((zone, index) => (
                  <LayoutZoneFields
                    key={index}
                    index={index}
                    label={labels[index] ?? ''}
                    band={draft.bandPercent !== null && index === 1}
                    zone={zone}
                    errors={errors.zones.get(index)}
                    pixels={pixels}
                    sizeLine={sizeLineOf(index)}
                    overlap={zoneOverlapLine(draft, index)}
                    tooSmall={smallZones.includes(String(index))}
                    playlists={options}
                    knownNames={knownNames}
                    disabled={locked}
                    readOnly={readOnly}
                    onName={(name) => {
                      edits.changeZoneName(index, name);
                    }}
                    onPlaylist={(playlistId) => {
                      edits.changePlaylist(index, playlistId);
                    }}
                    onEdge={(side, text, settled) => {
                      edits.changeEdge(index, side, text, settled);
                    }}
                    onLeave={edits.leaveField}
                    actions={
                      readOnly ? null : (
                        <LayoutZoneActions
                          draft={draft}
                          index={index}
                          label={labels[index] ?? ''}
                          least={least}
                          locked={locked}
                          actions={edits.actions}
                        />
                      )
                    }
                    selected={index === edits.selected}
                    onSelect={
                      readOnly
                        ? undefined
                        : () => {
                            edits.select(index);
                          }
                    }
                  />
                ))}
              </div>
              {/* Under the zones: it comes and goes with the preset, and nothing a press may land on moves. */}
              {draft.bandPercent !== null && (
                <StepperField
                  label="Band height (%)"
                  error={errors.bandPercent}
                  hint="Part of the height of each screen’s content area. The main zone fills the rest."
                  value={draft.bandPercent}
                  min={BAND_PERCENT.min}
                  max={BAND_PERCENT.max}
                  stepLabel="band height"
                  disabled={locked}
                  testId="layout-band-percent"
                  onChange={edits.changeBand}
                  onLeave={edits.leaveField}
                />
              )}
              {/* Under every control: the warnings come and go with the edges, and move no control above them. */}
              <LayoutSizeWarnings
                layoutId={saved.id}
                option={option}
                displays={displays}
                boxes={boxes}
                sizes={sizes}
                small={smallZones}
                labels={labels}
                editable={!readOnly}
                typing={edits.typing}
              />
              <p className="tx-layout-editor__help" data-testid="layout-main-fact">
                The main zone speaks for the screen: the screen reports its status from it, and
                shows Waiting or a fault over the whole screen when it has nothing to play.
              </p>
              <p className="tx-layout-editor__help" data-testid="layout-player-fact">
                Screens need player 0.5.0 or later to show a layout. Reload the player page on each
                screen after this update; until then an older player keeps its last content and the
                screen&rsquo;s page says so.
              </p>
            </div>
          </Card>
        </div>
      </form>
      <DeleteLayoutDialog
        layout={deleting}
        screens={screens}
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
