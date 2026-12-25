import { ABSOLUTE, type LayoutInput } from '@tinnox/contracts';
import { useEffect, useId, useRef, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { useOpening } from '../../hooks/useOpening.ts';
import { createdWords } from '../../lib/writeFailure.ts';
import { BAND_PERCENT, bandZones, besideZones } from '../../lib/layouts.ts';
import { nameProblem } from '../../lib/playlistEditor.ts';
import { playlistsByName } from '../../lib/schedules.ts';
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

type ZoneField = 'main' | 'band' | 'second' | 'third';
type StartingShape = 'band' | 'beside';
type Chosen = Readonly<Record<ZoneField, string>>;

interface ZoneChoice {
  readonly field: ZoneField;
  readonly label: string;
  readonly hint?: string;
  readonly missing: string;
}

const MAIN: ZoneChoice = {
  field: 'main',
  label: 'Main zone playlist',
  missing: 'Choose a playlist for the main zone.',
};

/** What a layout can start as: the zones asked for after the main zone, and what is sent. */
const STARTING_SHAPES: Readonly<
  Record<
    StartingShape,
    {
      readonly label: string;
      readonly others: readonly ZoneChoice[];
      readonly zones: (chosen: Chosen) => LayoutInput['zones'];
    }
  >
> = {
  band: {
    label: 'Main zone and a band along the bottom',
    others: [
      {
        field: 'band',
        label: 'Band playlist',
        hint: 'Put a Ticker or Text app in this playlist; its text is sized to the band.',
        missing: 'Choose a playlist for the band.',
      },
    ],
    zones: ({ main, band }) => bandZones(BAND_PERCENT.initial, main, band),
  },
  beside: {
    label: 'Main zone and two zones beside it',
    others: [
      {
        field: 'second',
        label: 'Top right zone playlist',
        missing: 'Choose a playlist for the top right zone.',
      },
      {
        field: 'third',
        label: 'Bottom right zone playlist',
        missing: 'Choose a playlist for the bottom right zone.',
      },
    ],
    zones: ({ main, second, third }) => besideZones(main, second, third),
  },
};
const SHAPE_ORDER: readonly StartingShape[] = ['band', 'beside'];

/** The name, the shape and the playlists as chosen, with what the form's own checks said. */
interface NewLayoutDraft {
  readonly name: string;
  readonly shape: StartingShape;
  readonly chosen: Chosen;
  readonly nameError: string | undefined;
  readonly zoneErrors: Partial<Record<ZoneField, string>>;
}

// Nothing is stored before the layout is created: every opening starts empty.
const EMPTY: NewLayoutDraft = {
  name: '',
  shape: 'band',
  chosen: { main: '', band: '', second: '', third: '' },
  nameError: undefined,
  zoneErrors: {},
};
const emptyDraft = (): NewLayoutDraft => EMPTY;
const filledIn = (draft: NewLayoutDraft) =>
  draft.name.trim() !== '' || Object.values(draft.chosen).some((id) => id !== '');

const CREATE_WORDS = createdWords('The layout was not created', 'layout', 'The list of layouts');

/**
 * Asks for the name of a new layout, the shape it starts with (a band along the bottom, or two
 * zones beside the main zone) and a playlist for each of its zones, creates it and opens its
 * editor, where the zones are sized. Every zone needs a playlist, so with no playlist yet the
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
  const { chosen, shape, zoneErrors } = draft;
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
    const missing = [MAIN, ...STARTING_SHAPES[shape].others].filter(
      ({ field }) => chosen[field] === '',
    );
    form.edit({
      ...draft,
      nameError: invalidName ?? undefined,
      zoneErrors: Object.fromEntries(missing.map((zone) => [zone.field, zone.missing])),
    });
    const firstInvalid = invalidName !== null ? 'name' : (missing[0]?.field ?? null);
    if (firstInvalid !== null) {
      // The first field that needs a change takes the focus; its message is tied to it.
      bodyRef.current
        ?.querySelector<HTMLElement>(`[data-testid="layouts-create-${firstInvalid}"]`)
        ?.focus();
      return;
    }
    form.submit({
      name: draft.name.trim(),
      zones: STARTING_SHAPES[shape].zones(chosen),
    });
  };

  const zoneSelect = ({ field, label, hint }: ZoneChoice) => (
    <Field key={field} label={label} hint={hint} error={zoneErrors[field]} required>
      {(control) => (
        <Select
          {...control}
          value={chosen[field]}
          disabled={form.locked}
          data-testid={`layouts-create-${field}`}
          onChange={(event) => {
            form.edit({
              ...draft,
              chosen: { ...chosen, [field]: event.target.value },
              zoneErrors: { ...zoneErrors, [field]: undefined },
            });
          }}
        >
          <option value="">Choose a playlist</option>
          {playlists.map((playlist) => (
            <option key={playlist.id} value={playlist.id}>
              {playlist.itemCount === 0 ? `${playlist.name} (no items)` : playlist.name}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="md"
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
            <FieldGroup legend="Starting shape" className="tx-layout-create__shapes">
              {SHAPE_ORDER.map((option) => (
                <PickRow
                  key={option}
                  type="radio"
                  name={`${formId}-shape`}
                  title={STARTING_SHAPES[option].label}
                  checked={shape === option}
                  disabled={form.locked}
                  testId={`layouts-create-shape-${option}`}
                  onChange={() => {
                    form.edit({ ...draft, shape: option });
                  }}
                />
              ))}
            </FieldGroup>
            {zoneSelect(MAIN)}
            {/* Every shape's fields hold their room, the others' unseen: the dialog keeps its height,
            so choosing a shape moves nothing under the press. */}
            <div className="tx-layout-create__zones">
              {SHAPE_ORDER.map((option) => (
                <div key={option} className="tx-stack" data-current={shape === option || undefined}>
                  {STARTING_SHAPES[option].others.map(zoneSelect)}
                </div>
              ))}
            </div>
          </form>
        )}
      </div>
    </Dialog>
  );
}
