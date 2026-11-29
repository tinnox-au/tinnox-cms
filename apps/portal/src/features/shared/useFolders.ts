import type { FolderDto } from '@tinnox/contracts';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useDraftSave, type DraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { useLoad } from '../../hooks/useLoad.ts';
import { sortFolders } from '../../lib/folderChoice.ts';

/**
 * The media folders as a page holds them. Call `useFolders` once per page and hand the
 * result to every shared folder component on it, so they show one list.
 */
export interface FoldersResource {
  /** `error` only when the first load failed; a failed reload keeps the list (`refreshError`). */
  readonly status: 'loading' | 'error' | 'ready';
  /** Ordered by name. Empty until `status` is `ready`. */
  readonly folders: readonly FolderDto[];
  readonly byId: ReadonlyMap<string, FolderDto>;
  /** What the first load threw, while `status` is `error`; otherwise null. */
  readonly error: unknown;
  /** What a later reload threw; `folders` is then the last list that arrived. Otherwise null. */
  readonly refreshError: unknown;
  /** Fetches the list again (item counts change when media moves), keeping the current one. */
  readonly reload: () => void;
  /**
   * Puts a folder the server has just created (by `useNewFolder`) into `folders` from the next
   * render, then reads the list again.
   */
  readonly added: (folder: FolderDto) => void;
}

/** A folder being created, from `useNewFolder`: the name as typed, sent trimmed. */
export type NewFolderForm = DraftSave<string, string>;

export interface NewFolderOptions {
  /** The folder was created: put it where the person was choosing (make it the choice). */
  readonly onCreated: (folder: FolderDto) => void;
  /** The role may not create folders: nothing is sent. */
  readonly readOnly?: boolean;
  /** For a dialog: its opening (`useOpening`), so an answer of an earlier opening is dropped. */
  readonly subject?: string;
}

const NO_FOLDERS: readonly FolderDto[] = [];

function loadFolders(signal: AbortSignal): Promise<FolderDto[]> {
  return api.listFolders(signal);
}

/** Loads the media folders with the portal's `useLoad` pattern. */
export function useFolders(): FoldersResource {
  const { state, reload, setData } = useLoad(loadFolders);
  const data = state.status === 'ready' ? state.data : null;

  // The newest list, for a create that finishes after the list was reloaded.
  const latest = useRef<readonly FolderDto[] | null>(null);
  useEffect(() => {
    latest.current = data;
  }, [data]);

  const folders = useMemo(() => (data === null ? NO_FOLDERS : sortFolders(data)), [data]);
  const byId = useMemo(() => new Map(folders.map((folder) => [folder.id, folder])), [folders]);

  const added = useCallback(
    (created: FolderDto) => {
      const current = latest.current;
      if (current !== null) {
        const merged = [...current.filter((folder) => folder.id !== created.id), created];
        latest.current = merged;
        setData(merged);
      }
      // The server's list is the truth; the merge above only spares the wait for it.
      reload();
    },
    [reload, setData],
  );

  return {
    status: state.status,
    folders,
    byId,
    error: state.status === 'error' ? state.error : null,
    refreshError: state.status === 'ready' ? state.refreshError : null,
    reload,
    added,
  };
}

// Nothing is stored before the folder exists: the form starts, and ends, with an empty name.
const NO_NAME = '';
const nameOf = (stored: string) => stored;
const typed = (name: string) => name.trim() !== '';

/**
 * Creates media folders from a choice (adoption plan step 41): the one place a folder is
 * created, on `useDraftSave`, so the form takes no input while the create is on its way
 * (FCX-03) and leaving asks until it has answered (FCX-04). Call it where the created folder
 * goes: in a dialog (`MoveToFolderDialog`, `FolderNameDialog`), or in the component that renders
 * the `EditorPage` (the media editor), which gives the result to `drafts`. Hand the result to
 * `NewFolderForm` (or `FolderSelect`). The created folder is merged into `folders` and given to
 * `onCreated`; a name taken a moment ago (409 `conflict`) reads the list again.
 */
export function useNewFolder(
  folders: FoldersResource,
  { onCreated, readOnly, subject }: NewFolderOptions,
): NewFolderForm {
  const form = useDraftSave({
    name: null,
    saved: NO_NAME,
    draftOf: nameOf,
    isDirty: typed,
    // A typed name costs nothing to type again: leaving asks only while it is being created.
    guard: 'pending',
    readOnly,
    subject,
    save: ({ value }: Submitted<string, string, string>) => api.createFolder(value),
    onSaved: (created) => {
      folders.added(created);
      onCreated(created);
    },
    onFailed: (error) => {
      if (isApiRequestError(error) && error.code === 'conflict') folders.reload();
    },
    // The folder may or may not exist now: the list says (NewFolderForm shows the notice).
    reread: folders.reload,
  });
  return form;
}
