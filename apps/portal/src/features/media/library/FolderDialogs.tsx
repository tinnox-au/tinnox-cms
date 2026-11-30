import type { FolderDto } from '@tinnox/contracts';
import { useState, type FormEvent } from 'react';
import { api } from '../../../api/index.ts';
import { useDraftSave, type Submitted } from '../../../hooks/useDraftSave.ts';
import { useAtOpening, useOpening } from '../../../hooks/useOpening.ts';
import { countOf } from '../../../lib/bulkOutcome.ts';
import { folderNameProblem } from '../../../lib/folderChoice.ts';
import { patchOf, sendChanges } from '../../../lib/patchOf.ts';
import {
  createdWords,
  deletedWords,
  writeFailureOf,
  type SaveFailure,
  type WriteErrorWords,
} from '../../../lib/writeFailure.ts';
import {
  Button,
  ConfirmDialog,
  Dialog,
  Field,
  TextInput,
  useToast,
  WriteErrorNotice,
} from '../../../ui/index.ts';
import { useNewFolder, useRowFocusReturn, type FoldersResource } from '../../shared/index.ts';
import { folderChipFocus } from './FolderChips.tsx';
import './mediaLibrary.css';

/** What the folder name dialog is doing: making a folder, or renaming one. */
export type FolderNameTarget =
  { readonly mode: 'create' } | { readonly mode: 'rename'; readonly folder: FolderDto };

export interface FolderNameDialogProps {
  /** Null keeps the dialog closed. */
  readonly target: FolderNameTarget | null;
  readonly folders: FoldersResource;
  readonly onClose: () => void;
  /** The folder as the API stored it, after it was created or renamed. */
  readonly onDone: (folder: FolderDto, mode: FolderNameTarget['mode']) => void;
}

/** The name as typed, with what the form's own check said about it. */
interface NameDraft {
  readonly name: string;
  readonly problem: string | null;
}

/** What one press of "Rename folder" sends: the folder as the dialog opened on it, and its new name. */
interface Rename {
  readonly folder: FolderDto;
  readonly name: string;
}

/** The name the opening starts from: the folder's for a rename, empty for a new one. */
const nameDraftOf = (target: FolderNameTarget | null): NameDraft => ({
  name: target?.mode === 'rename' ? target.folder.name : '',
  problem: null,
});
const nameChanged = (draft: NameDraft, target: FolderNameTarget | null) =>
  draft.name !== nameDraftOf(target).name;

// After a lost answer the folders are read again (useNewFolder, and the rename's `reread`).
const CREATE_WORDS = createdWords('The folder was not created', 'folder', 'The list of folders');
const RENAME_WORDS: WriteErrorWords = {
  refused: 'The folder was not renamed',
  unconfirmed: 'The rename could not be confirmed',
  reread: 'The list of folders is read again: check the name there before you rename it again.',
};

/**
 * Asks for the name of a new folder, or a new name for a folder. The name is checked as the
 * API will check it (empty, too long, characters, already used) before it is sent; a refusal
 * by the server is shown in the dialog with its error code. The rename saves through
 * useDraftSave and the create through the shared create (`useNewFolder`), so the dialog is held
 * while either is on its way (adoption plan steps 41 and 41a).
 */
export function FolderNameDialog({ target, folders, onClose, onDone }: FolderNameDialogProps) {
  const toast = useToast();
  const open = target !== null;
  const subject = useOpening(open);
  const opened = useAtOpening(subject, target);
  // The name typed, for either mode; it is the rename's draft, and a create sends it as it is.
  const form = useDraftSave({
    name: null,
    saved: opened,
    draftOf: nameDraftOf,
    isDirty: nameChanged,
    // A name costs nothing to type again: leaving asks only while it is being saved.
    guard: 'pending',
    subject,
    // The name is the folder's one field, so the patch is the name; patchOf makes it, as for
    // every PATCH (EAX-07, D24). An unchanged name never gets here: the dialog just closes.
    save: ({ value }: Submitted<FolderNameTarget | null, NameDraft, Rename>) =>
      sendChanges(
        patchOf({ name: value.folder.name }, { name: value.name }),
        (patch) => api.renameFolder(value.folder.id, patch),
        value.folder,
      ),
    // The dialog closes on the answer: while it fades out it shows what was sent, not what it
    // opened with.
    draftAfterSave: (_answer, { draft }) => draft,
    onSaved: (folder) => {
      folders.reload();
      onClose();
      onDone(folder, 'rename');
      toast.success(`Folder renamed to ${folder.name}`);
    },
    // A name taken meanwhile, or a folder deleted elsewhere: show the list as the server has it.
    onFailed: folders.reload,
    reread: folders.reload,
  });
  const newFolder = useNewFolder(folders, {
    subject,
    onCreated: (folder) => {
      onClose();
      onDone(folder, 'create');
      toast.success(`Folder ${folder.name} created`);
    },
  });
  const renaming = opened?.mode === 'rename' ? opened.folder : null;
  const working = form.pending || newFolder.pending;
  const locked = form.locked || newFolder.locked;
  const { name, problem } = form.draft;

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (locked || opened === null) return;
    const others = folders.folders.filter((folder) => folder.id !== renaming?.id);
    const found = folderNameProblem(name, others);
    if (found !== null) {
      form.edit({ name, problem: found });
      return;
    }
    const trimmed = name.trim();
    if (renaming !== null && trimmed === renaming.name) {
      onClose();
      return;
    }
    if (renaming === null) {
      form.dismissFailure();
      newFolder.submit(trimmed);
      return;
    }
    form.submit({ folder: renaming, name: trimmed });
  };

  const formId = 'tx-media-library-folder-form';
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      drafts={[form, newFolder]}
      title={renaming === null ? 'New folder' : 'Rename folder'}
      description={
        renaming === null
          ? 'Folders keep the library in order. A file is in one folder at a time.'
          : undefined
      }
      footer={
        <>
          <Button onClick={onClose} aria-disabled={working || undefined}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={formId}
            busy={working}
            data-testid="media-library-folder-save"
          >
            {renaming === null ? 'Create folder' : 'Rename folder'}
          </Button>
        </>
      }
    >
      <form id={formId} noValidate className="tx-stack" onSubmit={submit}>
        <Field label="Folder name" error={problem ?? undefined} required>
          {(control) => (
            <TextInput
              {...control}
              value={name}
              maxLength={200}
              autoComplete="off"
              data-autofocus
              readOnly={locked}
              data-testid="media-library-folder-name"
              onChange={(event) => {
                form.edit({ name: event.target.value, problem: null });
              }}
            />
          )}
        </Field>
        {renaming === null ? (
          <WriteErrorNotice failure={newFolder.failure} {...CREATE_WORDS} />
        ) : (
          <WriteErrorNotice failure={form.failure} {...RENAME_WORDS} />
        )}
      </form>
    </Dialog>
  );
}

// After a lost answer the folders are read again; deleting again is harmless.
const DELETE_WORDS = deletedWords('The folder was not deleted', 'folder', 'The list of folders');

export interface DeleteFolderDialogProps {
  readonly folder: FolderDto | null;
  readonly folders: FoldersResource;
  readonly onClose: () => void;
  readonly onDeleted: (folder: FolderDto) => void;
}

/**
 * Confirms deleting a folder. The files in it are not deleted: the server moves them to the
 * library root. A refusal is shown in the dialog with its error code.
 */
export function DeleteFolderDialog({
  folder,
  folders,
  onClose,
  onDeleted,
}: DeleteFolderDialogProps) {
  const toast = useToast();
  // The menu that asked for the delete goes with the folder: focus moves to a neighbour's chip.
  const returnFocus = useRowFocusReturn(
    folder !== null,
    folder === null ? [] : [folder.id],
    folderChipFocus(folders.folders),
  );
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<SaveFailure | null>(null);
  const [held, setHeld] = useState<FolderDto | null>(folder);
  if (folder !== null && folder !== held) {
    setHeld(folder);
    setBusy(false);
    setFailure(null);
  }
  const shown = folder ?? held;

  const confirm = async () => {
    if (busy || folder === null) return;
    setBusy(true);
    setFailure(null);
    try {
      await api.deleteFolder(folder.id);
      folders.reload();
      setBusy(false);
      onClose();
      onDeleted(folder);
      toast.success(`Folder ${folder.name} deleted`);
    } catch (thrown) {
      setBusy(false);
      setFailure(writeFailureOf(thrown));
      // It may have been deleted, here with a lost answer or elsewhere: show the list as the
      // server has it.
      folders.reload();
    }
  };

  return (
    <ConfirmDialog
      open={folder !== null}
      title="Delete this folder?"
      confirmLabel="Delete folder"
      tone="danger"
      busy={busy}
      onConfirm={() => {
        void confirm();
      }}
      onCancel={onClose}
      returnFocus={returnFocus}
    >
      <div className="tx-stack" data-testid="media-library-folder-delete">
        <p className="tx-break">
          <strong>{shown?.name}</strong> will be deleted.{' '}
          {shown === null || shown.itemCount === 0
            ? 'It holds no files.'
            : `The ${countOf(shown.itemCount, 'file')} in it ${shown.itemCount === 1 ? 'moves' : 'move'} to the library root; no file is deleted.`}
        </p>
        <WriteErrorNotice failure={failure} {...DELETE_WORDS} />
      </div>
    </ConfirmDialog>
  );
}
