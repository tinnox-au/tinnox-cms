import { ABSOLUTE, LAYOUT_UNITS, type LayoutInput } from '@tinnox/contracts';
import { useEffect, useId, useRef, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { useOpening } from '../../hooks/useOpening.ts';
import { createdWords } from '../../lib/writeFailure.ts';
import { nameProblem } from '../../lib/playlistEditor.ts';
import { playlistsByName } from '../../lib/schedules.ts';
import {
  BAND_SHAPE_HINT,
  hasBand,
  STARTING_SHAPE_HINT,
  STARTING_SHAPES,
  startingZones,
  type StartingShape,
} from '../../lib/startingShapes.ts';
import { useReportUnsavedWork } from '../../shell/UnsavedWork.ts';
import { ListVideo } from '../../ui/icons.ts';
import {
  Button,
  ButtonLink,
  Dialog,
  EmptyState,
  ErrorNotice,
  WriteErrorNotice,
  Field,
  FieldGroup,
  Select,
  Skeleton,
  SkeletonGroup,
  TextInput,
  useToast,
} from '../../ui/index.ts';
import { PickRow } from '../shared/PickRow.tsx';
import { useLoadWhileOpen } from '../shared/useLoadWhileOpen.ts';
import './layouts.css';

export interface CreateLayoutDialogProps {
  readonly open: boolean;
  /** Cancel, Escape and the close button. After a successful create the editor opens instead. */
  readonly onClose: () => void;
  /**
   * Reads the list again, after a create whose answer was lost (SCR-11): the dialog cannot know
   * whether the layout exists, so it says to look there before creating it again.
   */
  readonly onReread: () => void;
}

const loadPlaylists = (signal: AbortSignal) => api.listPlaylists(signal);

/**
 * The playlist fields, by the zone's place in the layout: every shape uses the first two to four, so
 * a playlist stays with its zone's number when the shape changes. The names are for the test ids.
 */
const SLOTS = ['main', 'second', 'third', 'fourth'] as const;

/** The words of a slot that holds its room only: they are not seen. */
const NO_ZONE = '\u00A0';

/** The name, the shape and the playlists as chosen, with what the form's own checks said. */
interface NewLayoutDraft {
  readonly name: string;
  readonly shape: StartingShape;
  /** By slot; '' where none is chosen. */
  readonly chosen: readonly string[];
  readonly nameError: string | undefined;
  /** The slots found empty. */
  readonly missing: ReadonlySet<number>;
}

// Nothing is stored before the layout is created: every opening starts empty.
const EMPTY: NewLayoutDraft = {
  name: '',
  shape: STARTING_SHAPES[0],
  chosen: SLOTS.map(() => ''),
  nameError: undefined,
  missing: new Set(),
};
const emptyDraft = (): NewLayoutDraft => EMPTY;
const filledIn = (draft: NewLayoutDraft) =>
  draft.name.trim() !== '' || draft.chosen.some((id) => id !== '');

const CREATE_WORDS = createdWords('The layout was not created', 'layout', 'The list of layouts');

/**
 * A shape as its layout will be, from the same boxes, on a landscape screen; the main zone is filled.
 * Decoration: the shape's name says it all.
 */
function ShapeDrawing({ zones }: Pick<StartingShape, 'zones'>) {
  return (
    <svg
      className="tx-layout-create__drawing"
      viewBox={`0 0 ${String(LAYOUT_UNITS)} ${String(LAYOUT_UNITS)}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      {zones.map(({ box }) => (
        <rect key={`${String(box.x)} ${String(box.y)}`} {...box} />
      ))}
    </svg>
  );
}

/**
 * Asks for the name of a new layout, the shape it starts with (lib/startingShapes.ts) and a
 * playlist for each of its zones, creates it and opens its editor, where the zones are sized. Every zone needs a playlist, so with no playlist yet the
 * dialog sends the operator to create one first. The same playlist may be chosen for every zone.
 */
export function CreateLayoutDialog({ open, onClose, onReread }: CreateLayoutDialogProps) {
  const navigate = useNavigate();
  const toast = useToast();
  const formId = useId();
  const { state, reload } = useLoadWhileOpen(open, loadPlaylists);
  const subject = useOpening(open);
  const form = useDraftSave({
    name: null,
    saved: null,
    draftOf: emptyDraft,
    isDirty: filledIn,
    guard: 'pending',
    subject,
    save: ({ value }: Submitted<null, NewLayoutDraft, LayoutInput>) => api.createLayout(value),
    // The page, and this dialog with it, is left for the editor.
    onSaved: (created) => {
      void navigate(`/layouts/${created.id}`);
      toast.success('Layout created');
    },
    reread: onReread,
  });
  const { draft } = form;
  // The sign-in screen says that it was lost, if the session ends meanwhile.
  useReportUnsavedWork(open && filledIn(draft));
  const { chosen, shape, missing } = draft;
  const busy = form.pending;

  const playlists = state.status === 'ready' ? playlistsByName(state.data) : [];
  const canCreate = state.status === 'ready' && playlists.length > 0;

  // The form arrives after the dialog opened (the playlists are read first), so the dialog's
  // own focus on open cannot reach the Name field.
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (canCreate) bodyRef.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
  }, [canCreate]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (form.locked || !canCreate) return;
    const invalidName = nameProblem(draft.name);
    const empty = shape.zones.flatMap((_, slot) => (chosen[slot] === '' ? [slot] : []));
    form.edit({ ...draft, nameError: invalidName ?? undefined, missing: new Set(empty) });
    const firstInvalid = invalidName !== null ? 'name' : SLOTS[empty[0] ?? -1];
    if (firstInvalid !== undefined) {
      // The first field that needs a change takes the focus; its message is tied to it.
      bodyRef.current
        ?.querySelector<HTMLElement>(`[data-testid="layouts-create-${firstInvalid}"]`)
        ?.focus();
      return;
    }
    form.submit({ name: draft.name.trim(), zones: startingZones(shape, chosen) });
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title="Create layout"
      description="You size the zones next, in the editor."
      drafts={[form]}
      testId="layout-create-dialog"
      footer={
        <>
          <Button onClick={onClose} aria-disabled={busy || undefined}>
            Cancel
          </Button>
          {canCreate && (
            <Button
              variant="primary"
              type="submit"
              form={formId}
              busy={busy}
              data-testid="layouts-create-submit"
            >
              Create layout
            </Button>
          )}
        </>
      }
    >
      <div ref={bodyRef} className="tx-stack">
        {state.status === 'loading' && (
          <SkeletonGroup label="Loading playlists" className="tx-stack">
            <Skeleton variant="block" height="68px" />
            <Skeleton variant="block" height="68px" />
            <Skeleton variant="block" height="88px" />
          </SkeletonGroup>
        )}
        {state.status === 'error' && (
          <ErrorNotice
            error={state.error}
            title="The playlists could not be loaded"
            onRetry={reload}
          />
        )}
        {state.status === 'ready' && playlists.length === 0 && (
          <EmptyState
            variant="inline"
            level={3}
            icon={ListVideo}
            title="Create a playlist first"
            action={
              <ButtonLink variant="secondary" to="/playlists">
                Go to playlists
              </ButtonLink>
            }
          >
            Each zone of a layout plays a playlist.
          </EmptyState>
        )}
        {canCreate && (
          <form id={formId} className="tx-stack" noValidate onSubmit={submit}>
            <WriteErrorNotice failure={form.failure} {...CREATE_WORDS} />
            <Field label="Name" error={draft.nameError} required>
              {(control) => (
                <TextInput
                  {...control}
                  value={draft.name}
                  width="full"
                  maxLength={ABSOLUTE.maxNameLength}
                  autoComplete="off"
                  readOnly={form.locked}
                  data-autofocus
                  data-testid="layouts-create-name"
                  onChange={(event) => {
                    form.edit({ ...draft, name: event.target.value, nameError: undefined });
                  }}
                />
              )}
            </Field>
            <FieldGroup
              legend="Starting shape"
              hint={
                // Unseen it holds its room, as an unused slot below does.
                <>
                  {STARTING_SHAPE_HINT}{' '}
                  <span className={hasBand(shape) ? undefined : 'tx-layout-create__held'}>
                    {BAND_SHAPE_HINT}
                  </span>
                </>
              }
              className="tx-layout-create__shapes"
            >
              {STARTING_SHAPES.map((option) => (
                <PickRow
                  key={option.id}
                  type="radio"
                  name={`${formId}-shape`}
                  media={<ShapeDrawing zones={option.zones} />}
                  title={option.name}
                  meta={option.suits ?? null}
                  checked={shape.id === option.id}
                  disabled={form.locked}
                  testId={`layouts-create-shape-${option.id}`}
                  onChange={() => {
                    form.edit({ ...draft, shape: option });
                  }}
                />
              ))}
            </FieldGroup>
            {/* A slot this shape has no zone for holds its room unseen: the dialog keeps its height,
            so choosing a shape moves nothing under the press. */}
            <div className="tx-layout-create__zones">
              {SLOTS.map((slot, index) => {
                const zone = shape.zones[index];
                return (
                  <Field
                    key={slot}
                    className={zone === undefined ? 'tx-layout-create__held' : undefined}
                    label={zone?.label ?? NO_ZONE}
                    error={missing.has(index) ? (zone?.missing ?? NO_ZONE) : undefined}
                    required
                  >
                    {(control) => (
                      <Select
                        {...control}
                        value={chosen[index]}
                        disabled={form.locked}
                        data-testid={`layouts-create-${slot}`}
                        onChange={(event) => {
                          form.edit({
                            ...draft,
                            chosen: chosen.map((id, at) =>
                              at === index ? event.target.value : id,
                            ),
                            missing: new Set([...missing].filter((at) => at !== index)),
                          });
                        }}
                      >
                        <option value="">Choose a playlist</option>
                        {playlists.map((playlist) => (
                          <option key={playlist.id} value={playlist.id}>
                            {playlist.itemCount === 0
                              ? `${playlist.name} (no items)`
                              : playlist.name}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                );
              })}
            </div>
          </form>
        )}
      </div>
    </Dialog>
  );
}
