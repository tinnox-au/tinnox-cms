import { ABSOLUTE, type LayoutInput } from '@tinnox/contracts';
import { useEffect, useId, useRef, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { useOpening } from '../../hooks/useOpening.ts';
import { createdWords } from '../../lib/writeFailure.ts';
import { BAND_PERCENT, bandZones } from '../../lib/layouts.ts';
import { nameProblem } from '../../lib/playlistEditor.ts';
import { playlistsByName } from '../../lib/schedules.ts';
import { ListVideo } from '../../ui/icons.ts';
import {
  Button,
  ButtonLink,
  Dialog,
  EmptyState,
  ErrorNotice,
  WriteErrorNotice,
  Field,
  Select,
  Skeleton,
  SkeletonGroup,
  TextInput,
  useToast,
} from '../../ui/index.ts';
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

type ZoneField = 'main' | 'band';

/** The name and the two playlists as chosen, with what the form's own checks said. */
interface NewLayoutDraft {
  readonly name: string;
  readonly chosen: Readonly<Record<ZoneField, string>>;
  readonly nameError: string | undefined;
  readonly zoneErrors: Partial<Record<ZoneField, string>>;
}

// Nothing is stored before the layout is created: every opening starts empty.
const EMPTY: NewLayoutDraft = {
  name: '',
  chosen: { main: '', band: '' },
  nameError: undefined,
  zoneErrors: {},
};
const emptyDraft = (): NewLayoutDraft => EMPTY;
const filledIn = (draft: NewLayoutDraft) =>
  draft.name.trim() !== '' || draft.chosen.main !== '' || draft.chosen.band !== '';

const CREATE_WORDS = createdWords('The layout was not created', 'layout', 'The list of layouts');

/**
 * Asks for the name of a new layout and the playlists of its main zone and its band, creates
 * it with the preset band height and opens its editor, where the height is set. Every zone
 * needs a playlist, so with no playlist yet the dialog sends the operator to create one first.
 * The same playlist may be chosen for both zones.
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
  const { chosen, zoneErrors } = draft;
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
    const invalidZones: Partial<Record<ZoneField, string>> = {};
    if (chosen.main === '') invalidZones.main = 'Choose a playlist for the main zone.';
    if (chosen.band === '') invalidZones.band = 'Choose a playlist for the band.';
    form.edit({ ...draft, nameError: invalidName ?? undefined, zoneErrors: invalidZones });
    const firstInvalid =
      invalidName !== null
        ? 'layouts-create-name'
        : invalidZones.main !== undefined
          ? 'layouts-create-main'
          : invalidZones.band !== undefined
            ? 'layouts-create-band'
            : null;
    if (firstInvalid !== null) {
      // The first field that needs a change takes the focus; its message is tied to it.
      bodyRef.current?.querySelector<HTMLElement>(`[data-testid="${firstInvalid}"]`)?.focus();
      return;
    }
    form.submit({
      name: draft.name.trim(),
      zones: bandZones(BAND_PERCENT.initial, chosen.main, chosen.band),
    });
  };

  const zoneSelect = (field: ZoneField, label: string, hint?: string) => (
    <Field label={label} hint={hint} error={zoneErrors[field]} required>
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
              {playlist.name}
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
      description="Name the layout and choose a playlist for the main zone and for the band along the bottom. You set the band height in the editor, which opens next."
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
            {zoneSelect('main', 'Main zone playlist')}
            {zoneSelect(
              'band',
              'Band playlist',
              'Put a Ticker or Text app in this playlist; its text is sized to the band.',
            )}
          </form>
        )}
      </div>
    </Dialog>
  );
}
