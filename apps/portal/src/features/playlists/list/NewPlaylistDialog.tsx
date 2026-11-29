import { ABSOLUTE } from '@tinnox/contracts';
import { useId, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../../api/index.ts';
import { useDraftSave, type Submitted } from '../../../hooks/useDraftSave.ts';
import { useOpening } from '../../../hooks/useOpening.ts';
import { createdWords } from '../../../lib/writeFailure.ts';
import { checkPlaylistName } from '../../../lib/playlistsList.ts';
import { Button, Dialog, Field, TextInput, WriteErrorNotice } from '../../../ui/index.ts';

export interface NewPlaylistDialogProps {
  readonly open: boolean;
  /** Cancel, Escape and the close button. After a successful create the editor opens instead. */
  readonly onClose: () => void;
  /**
   * Reads the list again, after a create whose answer was lost (SCR-11): the dialog cannot know
   * whether the playlist exists, so it says to look there before creating it again.
   */
  readonly onReread: () => void;
}

/** The name as typed, with what the form's own check said about it. */
interface NewPlaylistDraft {
  readonly name: string;
  readonly problem: string | undefined;
}

// Nothing is stored before the playlist is created: every opening starts from an empty field.
const EMPTY: NewPlaylistDraft = { name: '', problem: undefined };
const emptyDraft = (): NewPlaylistDraft => EMPTY;
const typed = (draft: NewPlaylistDraft) => draft.name.trim() !== '';

const CREATE_WORDS = createdWords(
  'The playlist was not created',
  'playlist',
  'The list of playlists',
);

/**
 * Asks for the name of a new playlist, creates it and opens its editor. The name is checked
 * against the shared schema first; the API stays the authority, and a refusal is shown in
 * the dialog with its error code.
 */
export function NewPlaylistDialog({ open, onClose, onReread }: NewPlaylistDialogProps) {
  const navigate = useNavigate();
  const formId = useId();
  const subject = useOpening(open);
  const form = useDraftSave({
    name: null,
    saved: null,
    draftOf: emptyDraft,
    isDirty: typed,
    guard: 'pending',
    subject,
    save: ({ value }: Submitted<null, NewPlaylistDraft, string>) => api.createPlaylist(value),
    // The page, and this dialog with it, is left for the editor.
    onSaved: (created) => {
      void navigate(`/playlists/${created.id}`);
    },
    reread: onReread,
  });
  const { draft } = form;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (form.locked) return;
    const checked = checkPlaylistName(draft.name);
    if (!checked.ok) {
      form.edit({ ...draft, problem: checked.problem });
      return;
    }
    form.edit({ ...draft, problem: undefined });
    form.submit(checked.name);
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="New playlist"
      description="Name it now. You add media to it in the editor, which opens next."
      drafts={[form]}
      footer={
        <>
          <Button onClick={onClose} aria-disabled={form.pending || undefined}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={formId}
            busy={form.pending}
            data-testid="playlists-new-submit"
          >
            Create playlist
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="tx-stack"
        noValidate
        onSubmit={submit}
        data-testid="playlists-new-dialog"
      >
        <WriteErrorNotice failure={form.failure} {...CREATE_WORDS} />
        <Field label="Name" error={draft.problem} required>
          {(control) => (
            <TextInput
              {...control}
              value={draft.name}
              width="full"
              maxLength={ABSOLUTE.maxNameLength}
              autoComplete="off"
              readOnly={form.locked}
              data-autofocus
              data-testid="playlists-new-name"
              onChange={(event) => {
                form.edit({ name: event.target.value, problem: undefined });
              }}
            />
          )}
        </Field>
      </form>
    </Dialog>
  );
}
