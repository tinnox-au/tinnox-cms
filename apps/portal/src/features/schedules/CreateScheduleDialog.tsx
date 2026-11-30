import { ABSOLUTE, type ScheduleInput } from '@tinnox/contracts';
import { useEffect, useId, useRef, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { useOpening } from '../../hooks/useOpening.ts';
import { createdWords } from '../../lib/writeFailure.ts';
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
import './schedules.css';

export interface CreateScheduleDialogProps {
  readonly open: boolean;
  /** Cancel, Escape and the close button. After a successful create the editor opens instead. */
  readonly onClose: () => void;
  /**
   * Reads the list again, after a create whose answer was lost (SCR-11): the dialog cannot know
   * whether the schedule exists, so it says to look there before creating it again.
   */
  readonly onReread: () => void;
}

const loadPlaylists = (signal: AbortSignal) => api.listPlaylists(signal);

/** The name and the default playlist as chosen, with what the form's own checks said. */
interface NewScheduleDraft {
  readonly name: string;
  readonly playlistId: string;
  readonly nameError: string | undefined;
  readonly playlistError: string | undefined;
}

// Nothing is stored before the schedule is created: every opening starts empty.
const EMPTY: NewScheduleDraft = {
  name: '',
  playlistId: '',
  nameError: undefined,
  playlistError: undefined,
};
const emptyDraft = (): NewScheduleDraft => EMPTY;
const filledIn = (draft: NewScheduleDraft) => draft.name.trim() !== '' || draft.playlistId !== '';

const CREATE_WORDS = createdWords(
  'The schedule was not created',
  'schedule',
  'The list of schedules',
);

/**
 * Asks for the name and the default playlist of a new schedule, creates it without events
 * and opens its editor, where the events are added. A schedule needs a default playlist, so
 * with no playlist yet the dialog sends the operator to create one first.
 */
export function CreateScheduleDialog({ open, onClose, onReread }: CreateScheduleDialogProps) {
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
    save: ({ value }: Submitted<null, NewScheduleDraft, ScheduleInput>) =>
      api.createSchedule(value),
    // The page, and this dialog with it, is left for the editor.
    onSaved: (created) => {
      void navigate(`/schedules/${created.id}`);
      toast.success('Schedule created');
    },
    reread: onReread,
  });
  const { draft } = form;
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
    const invalidPlaylist = draft.playlistId === '' ? 'Choose a default playlist.' : null;
    form.edit({
      ...draft,
      nameError: invalidName ?? undefined,
      playlistError: invalidPlaylist ?? undefined,
    });
    if (invalidName !== null || invalidPlaylist !== null) {
      // The first field that needs a change takes the focus; its message is tied to it.
      bodyRef.current
        ?.querySelector<HTMLElement>(
          `[data-testid="${invalidName !== null ? 'schedules-create-name' : 'schedules-create-playlist'}"]`,
        )
        ?.focus();
      return;
    }
    form.submit({ name: draft.name.trim(), defaultPlaylistId: draft.playlistId, events: [] });
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="md"
      title="Create schedule"
      description="Name the schedule and choose its default playlist. You add the events in the editor, which opens next."
      drafts={[form]}
      testId="schedule-create-dialog"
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
              data-testid="schedules-create-submit"
            >
              Create schedule
            </Button>
          )}
        </>
      }
    >
      <div ref={bodyRef} className="tx-stack">
        {state.status === 'loading' && (
          <SkeletonGroup label="Loading playlists" className="tx-stack">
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
            A schedule needs a default playlist, which plays whenever no event applies.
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
                  data-testid="schedules-create-name"
                  onChange={(event) => {
                    form.edit({ ...draft, name: event.target.value, nameError: undefined });
                  }}
                />
              )}
            </Field>
            <Field
              label="Default playlist"
              hint="Plays whenever no event applies."
              error={draft.playlistError}
              required
            >
              {(control) => (
                <Select
                  {...control}
                  value={draft.playlistId}
                  disabled={form.locked}
                  data-testid="schedules-create-playlist"
                  onChange={(event) => {
                    form.edit({
                      ...draft,
                      playlistId: event.target.value,
                      playlistError: undefined,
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
          </form>
        )}
      </div>
    </Dialog>
  );
}
