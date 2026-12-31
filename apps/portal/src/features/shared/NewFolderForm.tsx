import { useEffect, useId, useState } from 'react';
import { folderNameProblem } from '../../lib/folderChoice.ts';
import { CircleExclamationPoint } from '../../ui/icons.ts';
import { createdWords } from '../../lib/writeFailure.ts';
import { Button, Icon, TextInput, VisuallyHidden, WriteErrorNotice } from '../../ui/index.ts';
import './shared.css';
import type { FoldersResource, NewFolderForm as NewFolder } from './useFolders.ts';

// The folder may or may not exist after a lost answer: useNewFolder reads the folders again.
const CREATE_WORDS = createdWords('The folder was not created', 'folder', 'The list of folders');

export interface NewFolderFormProps {
  readonly folders: FoldersResource;
  /**
   * The name and its save, from `useNewFolder`, called where the created folder goes: the
   * owner makes it the choice in `onCreated`.
   */
  readonly form: NewFolder;
  /** Cancel, Escape in the field, and once the folder was created. */
  readonly onClose: () => void;
  /**
   * A save of the owner is on its way (the move dialog's move, the media page's own save):
   * nothing here takes input until it answers, since a folder made now could not become the
   * choice.
   */
  readonly heldBy?: boolean;
  readonly testId: string;
}

/**
 * A name field with Create and Cancel, for making a folder without leaving the place where
 * one is being chosen. Not a `<form>`: it is used inside pages' own forms and inside dialogs,
 * so Enter in the field creates the folder and never submits anything around it. While the
 * folder is being created, or the owner's own save is on its way (`heldBy`), nothing here takes
 * input (FCX-03).
 */
export function NewFolderForm({
  folders,
  form,
  onClose,
  heldBy = false,
  testId,
}: NewFolderFormProps) {
  const inputId = useId();
  const problemId = `${inputId}-problem`;
  const [problem, setProblem] = useState<string | null>(null);
  /** A create was sent from here and has not answered yet. */
  const [sending, setSending] = useState(false);
  /** It went through: the small form closes once this render is committed. */
  const [created, setCreated] = useState(false);
  const busy = form.pending;
  const locked = form.locked || heldBy;

  // The create sent from here has answered: once it went through the small form closes (the
  // owner has made the folder the choice in `onCreated`); a failure stays, with its notice.
  if (sending && !busy) {
    setSending(false);
    if (form.failure === null) setCreated(true);
  }
  useEffect(() => {
    if (!created) return;
    setCreated(false);
    onClose();
  }, [created, onClose]);

  const create = () => {
    if (locked) return;
    const found = folderNameProblem(form.draft, folders.folders);
    setProblem(found);
    if (found !== null) return;
    if (form.submit(form.draft.trim())) setSending(true);
  };

  const cancel = () => {
    // Refused while the create is on its way, its answer still to come, or the owner's save is.
    if (!heldBy && form.discard()) onClose();
  };

  return (
    <div className="tx-shared-newfolder" data-testid={testId}>
      <label className="tx-field__label" htmlFor={inputId}>
        Name of the new folder
      </label>
      <div className="tx-shared-newfolder__row">
        <TextInput
          id={inputId}
          value={form.draft}
          maxLength={200}
          readOnly={locked}
          autoComplete="off"
          autoFocus
          aria-invalid={problem !== null ? true : undefined}
          aria-describedby={problem !== null ? problemId : undefined}
          data-testid={`${testId}-name`}
          onChange={(event) => {
            if (form.edit(event.target.value) && problem !== null) setProblem(null);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              create();
            } else if (event.key === 'Escape') {
              // Close the small form only; a dialog around it stays open.
              event.preventDefault();
              event.stopPropagation();
              cancel();
            }
          }}
        />
        <Button
          variant="secondary"
          busy={busy}
          aria-disabled={heldBy || undefined}
          data-testid={`${testId}-create`}
          onClick={create}
        >
          Create folder
        </Button>
        <Button variant="ghost" aria-disabled={busy || heldBy || undefined} onClick={cancel}>
          Cancel<VisuallyHidden> new folder</VisuallyHidden>
        </Button>
      </div>
      {problem !== null && (
        <p id={problemId} className="tx-field__error" role="alert">
          <Icon icon={CircleExclamationPoint} size={16} />
          <span>{problem}</span>
        </p>
      )}
      <WriteErrorNotice failure={form.failure} {...CREATE_WORDS} onDismiss={form.dismissFailure} />
    </div>
  );
}
