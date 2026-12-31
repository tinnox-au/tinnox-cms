import { ABSOLUTE, type LayoutDto } from '@tinnox/contracts';
import { useId, useRef, useState, type ReactNode } from 'react';
import { isApiRequestError } from '../../api/client.ts';
import type { PortalPlaylistSummary } from '../../api/playlistSummary.ts';
import { guidanceText, LAYOUT_ZONES_INTRO } from '../../lib/guidance.ts';
import { BAND_PERCENT, zoneOverlapLine, zoneSizeLine } from '../../lib/layouts.ts';
import { headerStatusLabel } from '../../lib/mediaDetailState.ts';
import { ONE_ZONE_HEARD } from '../../lib/screenSound.ts';
import { documentWords } from '../../lib/writeFailure.ts';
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
import { AssignAndPush, AssignAndPushPicker } from '../shared/AssignAndPush.tsx';
import { ReadOnlyNote } from '../shared/ReadOnlyNote.tsx';
import { useAssignToScreens } from '../shared/useAssignToScreens.ts';
import { DeleteLayoutDialog } from './DeleteLayoutDialog.tsx';
import { LayoutPreview } from './LayoutPreview.tsx';
import { LayoutScheduleNote, LayoutScreens } from './LayoutScreens.tsx';
import { LayoutSizeWarnings } from './LayoutSizeWarnings.tsx';
import { LayoutZoneActions } from './LayoutZoneActions.tsx';
import { LayoutZoneFields } from './LayoutZoneFields.tsx';
import { LayoutZoneFill } from './LayoutZoneFill.tsx';
import { LayoutZoneNotices } from './LayoutZoneNotices.tsx';
import { StepperField } from './StepperField.tsx';
import { useLayoutEditor } from './useLayoutEditor.ts';
import { useZoneFill } from './useZoneFill.ts';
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
  /** Reads `playlists` again: a save has made some for the zones, or may have. */
  readonly onPlaylistsReread: () => void;
}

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
 * The look of the editor of one layout (docs/portal-v2/stage-b.md, slice 4, section 7; the edges,
 * the zone actions and Undo of docs/portal-v2/layout-canvas-editor-plan.md, slice 1): markup,
 * wording and notices. What it does is in `useLayoutEditor`, which a new design keeps. It shows
 * the name and the description, then 2 to 4 zones, each with a playlist, its four edges in per
 * cent or in pixels of the shape shown, and a name if the team gives it one (plan question 7),
 * beside a preview of the zones on a screen shape (at first the first screen that uses the layout,
 * plan slice 4); Cancel and Save in the header, Delete in its menu. A zone's actions split it, fill
 * its width or height (plan slice 3), swap it with another, make it the main zone or remove it;
 * Undo and Redo take back the zones (never the layout's name or description), by their buttons or
 * by the usual keys outside a field. While the zones are the preset its band height has a field of
 * its own. On the preview (plan slice 2) an editor selects a zone and drags its inner edges, or the
 * zone where it has room, or onto another to swap the two where it has none; one drag is one Undo
 * step, recorded on release. The Details card assigns the stored layout to screens and pushes it
 * there, as the playlist editor's push card does (CMS-255). Read-only, it has no Cancel or Save, every field locked, no zone
 * actions, no Undo and no selection or handles; Delete stays for a role that holds
 * `content.delete`.
 */
export function LayoutEditor({
  initial,
  playlists: playlistsRead,
  onPlaylistsReread,
}: LayoutEditorProps) {
  const toast = useToast();
  const baseId = useId();
  const [deleting, setDeleting] = useState<LayoutDto | null>(null);
  // "Layout saved" of an earlier save goes when a later one fails, or the two are up together.
  const savedToast = useRef('');
  const editor = useLayoutEditor({
    initial,
    playlists: playlistsRead,
    onPlaylistsReread,
    onSaved: () => {
      savedToast.current = toast.success('Layout saved', {
        detail: 'Nothing changes on a screen until you push.',
      });
    },
    onSaveFailed: () => {
      toast.dismiss(savedToast.current);
    },
  });
  const { saved, draft, dirty, saving, locked, readOnly, canDelete } = editor;
  const { errors, errorEntries, labels, boxes, sizes, option, least, pixels } = editor;
  const { playlists } = editor;
  const assign = useAssignToScreens('layout', saved.id, editor.screensAssigned);
  const fill = useZoneFill({
    layoutName: editor.title,
    playlists,
    stored: playlistsRead,
    playlistIds: draft.zones.map((zone) => zone.playlistId),
    contentOf: editor.contentOf,
    onUse: editor.changeContent,
  });

  const sizeLineOf = (index: number): string => {
    const box = boxes[index] ?? null;
    const size = sizes[index];
    return box === null || size === undefined || option === undefined
      ? 'The edges do not give a zone yet.'
      : zoneSizeLine(box, size, option.label);
  };

  return (
    <EditorPage
      drafts={[editor.form, assign]}
      title={editor.title}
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
                <Button variant="ghost" onClick={editor.leave} data-testid="layout-cancel">
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  busy={saving}
                  aria-disabled={!dirty || undefined}
                  onClick={editor.save}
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
        ref={editor.formRef}
        noValidate
        className="tx-layout-editor"
        onSubmit={(event) => {
          event.preventDefault();
          editor.save();
        }}
        aria-busy={saving || undefined}
        data-testid="layout-editor"
      >
        {readOnly && <ReadOnlyNote>You can view this layout. Editors make changes.</ReadOnlyNote>}
        <p className="tx-visually-hidden" aria-live="polite" data-testid="layout-editor-announcer">
          <span key={editor.announcement.seq}>{editor.announcement.text}</span>
        </p>
        <WriteErrorNotice
          failure={editor.failure}
          {...documentWords('The changes were not saved', 'layout')}
          renderRefusal={deletedRefusal}
          onReload={editor.reloadCurrent}
          onDismiss={editor.dismissFailure}
        />
        {errorEntries.length > 0 && (
          <div
            ref={editor.summaryRef}
            tabIndex={-1}
            className="tx-layout-editor-summary"
            data-testid="layout-error-summary"
          >
            <Banner
              tone="danger"
              live="assertive"
              title={
                errorEntries.length === 1
                  ? 'One field needs a change before saving'
                  : `${String(errorEntries.length)} fields need a change before saving`
              }
            >
              <ul>
                {errorEntries.map((entry) => (
                  <li key={entry.id}>
                    {entry.target === null ? (
                      entry.text
                    ) : (
                      <a
                        href={`#${entry.target}`}
                        onClick={(event) => {
                          event.preventDefault();
                          if (entry.target !== null) editor.focusControl(entry.target);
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
                      editor.changeDetail('name', event.target.value);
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
                      editor.changeDetail('description', event.target.value);
                    }}
                  />
                )}
              </Field>
              <Facts className="tx-layout-editor-facts">
                <Fact label="Screens" testId="layout-fact-screens">
                  <LayoutScreens
                    layoutId={saved.id}
                    count={saved.assignedDisplayCount}
                    screens={editor.screens}
                  />
                  <LayoutScheduleNote
                    count={saved.scheduleCount}
                    assignedDisplayCount={saved.assignedDisplayCount}
                  />
                </Fact>
                <Fact label="Created" time={saved.createdAt} />
                <Fact label="Updated" time={saved.updatedAt} />
              </Facts>
              <AssignAndPush
                kind="layout"
                item={saved}
                dirty={dirty}
                assign={assign}
                keepsRoom
                testId="layout"
              />
            </div>
          </Card>

          <LayoutPreview
            boxes={boxes}
            sizes={sizes}
            labels={labels}
            names={draft.zones.map((zone) => zone.name)}
            playlistIds={draft.zones.map((zone) => zone.playlistId)}
            playlistNames={editor.playlistNames}
            playlists={playlists}
            shapes={editor.shapes}
            option={option}
            onShape={editor.chooseShape}
            least={least}
            pixels={pixels}
            gap={editor.gap}
            editable={!readOnly}
            selected={editor.selected}
            pointer={editor.pointer}
            keys={editor.keys}
            actions={
              readOnly ? undefined : (
                <>
                  <IconButton
                    icon={Undo2}
                    label="Undo"
                    aria-disabled={editor.undo === null || undefined}
                    data-testid="layout-undo"
                    onClick={() => {
                      editor.undo?.();
                    }}
                  />
                  <IconButton
                    icon={Redo2}
                    label="Redo"
                    aria-disabled={editor.redo === null || undefined}
                    data-testid="layout-redo"
                    onClick={() => {
                      editor.redo?.();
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
                  value={editor.edgeUnit}
                  disabled={saving}
                  onChange={editor.chooseEdgeUnit}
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
                    tooSmall={editor.tooSmall[index] === true}
                    offer={editor.edgeOffer?.index === index ? editor.edgeOffer : null}
                    playlists={editor.playlistOptions}
                    knownNames={editor.knownNames}
                    unsaved={editor.contentOf(index) !== null}
                    disabled={locked}
                    readOnly={readOnly}
                    onName={(name) => {
                      editor.changeZoneName(index, name);
                    }}
                    onPlaylist={(playlistId) => {
                      editor.changePlaylist(index, playlistId);
                    }}
                    onFill={() => {
                      fill.open(index);
                    }}
                    onEdge={(side, text, settled) => {
                      editor.changeEdge(index, side, text, settled);
                    }}
                    onLeave={editor.leaveField}
                    actions={
                      readOnly ? null : (
                        <LayoutZoneActions
                          draft={draft}
                          index={index}
                          label={labels[index] ?? ''}
                          least={least}
                          locked={locked}
                          actions={editor.zoneActions}
                        />
                      )
                    }
                    selected={index === editor.selected}
                    onSelect={() => {
                      editor.select(index);
                    }}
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
                  onChange={editor.changeBand}
                  onLeave={editor.leaveField}
                />
              )}
              {/* Under every control: the warnings come and go with the edges, and move no control above them. */}
              <LayoutSizeWarnings
                option={option}
                sizes={sizes}
                tooSmall={editor.tooSmall}
                onScreens={editor.screenWarnings}
                labels={labels}
                editable={!readOnly}
              />
              <p className="tx-layout-editor__help" data-testid="layout-main-fact">
                The main zone speaks for the screen: the screen reports its status from it, and
                shows Waiting or a fault over the whole screen when it has nothing to play.
              </p>
              <p className="tx-layout-editor__help" data-testid="layout-sound-fact">
                {ONE_ZONE_HEARD}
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
      {!readOnly && <LayoutZoneFill fill={fill} label={labels[fill.zone] ?? ''} />}
      <AssignAndPushPicker
        kind="layout"
        item={saved}
        assign={assign}
        testId="layout-assign-picker"
      />
      <DeleteLayoutDialog
        layout={deleting}
        screens={editor.screens}
        onClose={() => {
          setDeleting(null);
        }}
        onDeleted={(layout) => {
          editor.leaveDeleted();
          toast.success(`${layout.name} deleted`);
        }}
        rowFocus="opener"
        onReread={editor.reread}
      />
    </EditorPage>
  );
}
