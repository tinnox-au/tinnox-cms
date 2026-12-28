import { useId, useRef, useState } from 'react';
import { isRefusedForAll } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { useAtOpening, useOpening } from '../../hooks/useOpening.ts';
import { bulkWords, isWriteUnconfirmed } from '../../lib/writeFailure.ts';
import { patchOf, sendChanges } from '../../lib/patchOf.ts';
import {
  bulkFailureTitle,
  countOf,
  mergeBulkOutcomes,
  runInSequence,
  type BulkOutcome,
} from '../../lib/bulkOutcome.ts';
import {
  folderLabel,
  itemsToMove,
  LIBRARY_ROOT_LABEL,
  searchFolders,
} from '../../lib/folderChoice.ts';
import { Folder, FolderOpen, FolderPlus } from '../../ui/icons.ts';
import {
  Button,
  Dialog,
  ErrorNotice,
  Icon,
  SearchField,
  SkeletonGroup,
  Spinner,
  useToast,
} from '../../ui/index.ts';
import { BulkFailures } from './BulkFailures.tsx';
import { NewFolderForm } from './NewFolderForm.tsx';
import { PickRow, PickRowSkeletons } from './PickRow.tsx';
import './shared.css';
import { useNewFolder, type FoldersResource } from './useFolders.ts';

/** One media item to move (a `MediaDto` fits). */
export interface MoveToFolderItem {
  readonly id: string;
  readonly name: string;
  readonly folderId: string | null;
}

export interface MoveToFolderDialogProps {
  readonly open: boolean;
  /** Cancel, Escape, the close button, and after a move that fully succeeded. */
  readonly onClose: () => void;
  /** The media items to move, read when the dialog opens. */
  readonly items: readonly MoveToFolderItem[];
  /** The page's folders, from `useFolders()`. */
  readonly folders: FoldersResource;
  /**
   * Called once per attempt in which at least one item moved, with the ids of the moved
   * items and where they went (null is the root), before the dialog closes. Reload the list here.
   */
  readonly onMoved?: (movedIds: readonly string[], folderId: string | null) => void;
  /** False when the role may not create folders: no "New folder". Default true. */
  readonly allowCreate?: boolean;
  /** Default `shared-move-dialog`. */
  readonly testId?: string;
}

type MoveOutcome = BulkOutcome<MoveToFolderItem, unknown>;

/** A run in which some items did not move: they are listed, with "Try again" for them. */
interface FailedRun {
  readonly outcome: MoveOutcome;
  readonly total: number;
}

/** One opening of the dialog: what is moved, where to, and how the last run went. */
interface MoveDraft {
  /** The items as they were when the dialog opened (or last read, before anything was chosen). */
  readonly items: readonly MoveToFolderItem[];
  /** `undefined` until a place is chosen; null is the root. */
  readonly target: string | null | undefined;
  readonly query: string;
  /** The small "New folder" form is open. */
  readonly creating: boolean;
  readonly failed: FailedRun | null;
}

/** What one press of "Move here" or "Try again" sends. */
interface MoveRun {
  readonly jobs: readonly MoveToFolderItem[];
  readonly folderId: string | null;
  /** The run whose failed items are tried again; null for a first run. */
  readonly earlier: MoveOutcome | null;
}

/** What a run answers: every item succeeded or failed by itself, so it never rejects. */
interface MoveAnswer {
  readonly attempt: MoveOutcome;
  /** With the items that had already moved in the run tried again. */
  readonly outcome: MoveOutcome;
  readonly total: number;
  readonly folderId: string | null;
}

/** More folders than this and the dialog offers a search field. */
const SEARCH_FROM = 8;
const ROOT_VALUE = 'root';

function startDraft(items: readonly MoveToFolderItem[]): MoveDraft {
  // Everything in one place: start on it, so the dialog shows where the items are now.
  const first = items[0];
  const samePlace = first !== undefined && items.every((item) => item.folderId === first.folderId);
  return {
    items,
    target: samePlace ? first.folderId : undefined,
    query: '',
    creating: false,
    failed: null,
  };
}

const placeChosen = (draft: MoveDraft) => draft.target !== startDraft(draft.items).target;

/**
 * Moves one or many media items to a folder or to the root of the library: one request per
 * item that is not there already, one after another. A new folder can be made in the dialog.
 *
 * When every item moved the dialog closes and reports with a toast. When some did not, it
 * stays open and lists each of them with the server's message and error code, and offers to
 * try those again. Needs the `ToastProvider` of the application shell above it.
 */
export function MoveToFolderDialog({
  open,
  onClose,
  items,
  folders,
  onMoved,
  allowCreate = true,
  testId = 'shared-move-dialog',
}: MoveToFolderDialogProps) {
  const toast = useToast();
  const groupName = useId();
  const newButton = useRef<HTMLButtonElement>(null);
  const subject = useOpening(open);
  // Decided as the dialog opens, as in TagsDialog.
  const canCreate = useAtOpening(subject, allowCreate);
  /** How far the run on its way has got, for the footer. */
  const [progress, setProgress] = useState({ finished: 0, total: 0 });
  // One draft per opening: the items, the place chosen, and the run that partly failed. The
  // run is one save, its requests one after another; an item that failed is part of the answer,
  // not a rejection (adoption plan step 41).
  const form = useDraftSave({
    name: null,
    saved: useAtOpening(subject, items),
    draftOf: startDraft,
    isDirty: placeChosen,
    guard: 'pending',
    subject,
    save: async ({ value }: Submitted<readonly MoveToFolderItem[], MoveDraft, MoveRun>) => {
      const already = value.earlier === null ? 0 : value.earlier.done.length;
      const total = already + value.jobs.length;
      setProgress({ finished: already, total });
      const attempt = await runInSequence(
        value.jobs,
        (item) =>
          sendChanges(
            patchOf({ folderId: item.folderId }, { folderId: value.folderId }),
            (patch) => api.patchMedia(item.id, patch),
            item,
          ),
        (finished) => {
          setProgress({ finished: already + finished, total });
        },
      );
      const outcome = value.earlier === null ? attempt : mergeBulkOutcomes(value.earlier, attempt);
      return { attempt, outcome, total, folderId: value.folderId } satisfies MoveAnswer;
    },
    // What failed stays on screen with "Try again"; the place stays chosen.
    draftAfterSave: ({ outcome, total }, { draft }) => ({
      ...draft,
      failed: outcome.failed.length === 0 ? null : { outcome, total },
    }),
    onSaved: ({ attempt, outcome, total, folderId }, { draft }) => {
      // Item counts changed, and a refusal may mean the folder is gone.
      folders.reload();
      // An item whose answer was lost may have moved too: the page reads its list again.
      const unsure = attempt.failed.some((failure) => isWriteUnconfirmed(failure.error));
      if (attempt.done.length > 0 || unsure) {
        onMoved?.(
          attempt.done.map((done) => done.item.id),
          folderId,
        );
      }
      if (outcome.failed.length > 0) return;
      const place = folderId === null ? 'the library root' : folderLabel(folderId, folders.byId);
      const only = draft.items.length === 1 ? draft.items[0] : undefined;
      onClose();
      toast.success(
        total === 1 && only !== undefined
          ? `${only.name} moved to ${place}`
          : `${countOf(total, 'file')} moved to ${place}`,
      );
    },
    // Each item's failure is part of the answer; this is for a run that could not finish at all.
    reread: () => {
      folders.reload();
      onMoved?.([], null);
    },
  });
  const { draft } = form;
  // A new folder made here becomes the place chosen when it answers.
  const newFolder = useNewFolder(folders, {
    subject,
    readOnly: !canCreate,
    onCreated: (folder) => {
      form.edit({ ...form.draft, target: folder.id, query: '' });
    },
  });

  const { target, query, creating, failed } = draft;
  const moved = draft.items;
  const single = moved.length === 1 ? moved[0] : undefined;
  const moving = form.pending;
  // Nothing is chosen while a run or a new folder is on its way: either answer sets the place.
  const locked = form.locked || newFolder.pending;
  const toMove = target === undefined ? [] : itemsToMove(moved, target);
  const nothingToDo = target !== undefined && toMove.length === 0;
  const shown = searchFolders(folders.folders, query);
  const patch = (change: Partial<MoveDraft>) => {
    form.edit({ ...form.draft, ...change });
  };

  const confirm = () => {
    if (target === undefined || locked) return;
    if (toMove.length === 0) {
      onClose();
      return;
    }
    form.submit({ jobs: toMove, folderId: target, earlier: null });
  };

  // Every item and every retry would be refused the same way: only Close is left.
  const refusedForAll =
    failed !== null && failed.outcome.failed.some((failure) => isRefusedForAll(failure.error));

  const retry = () => {
    if (failed === null || refusedForAll || target === undefined || locked) return;
    form.submit({
      jobs: failed.outcome.failed.map((failure) => failure.item),
      folderId: target,
      earlier: failed.outcome,
    });
  };
  const showFailed = failed !== null && !moving;

  let note: string | undefined;
  if (!moving && !showFailed && nothingToDo) {
    note = single !== undefined ? 'Already in this place.' : 'All of them are already here.';
  } else if (!moving && !showFailed && target !== undefined && toMove.length < moved.length) {
    note = `${countOf(toMove.length, 'file')} will move; the rest are already here.`;
  }

  return (
    <Dialog
      testId={testId}
      open={open}
      onClose={onClose}
      title={single !== undefined ? 'Move to folder' : `Move ${countOf(moved.length, 'file')}`}
      description={
        single !== undefined ? single.name : 'Choose a folder, or the library root for no folder.'
      }
      drafts={[form, newFolder]}
      footerStart={
        moving ? (
          <Spinner
            label={`Moving ${Math.min(progress.finished + 1, progress.total)} of ${progress.total}`}
          />
        ) : (
          note
        )
      }
      footer={
        showFailed ? (
          <>
            <Button onClick={onClose}>Close</Button>
            {!refusedForAll && (
              <Button variant="primary" onClick={retry} data-testid={`${testId}-retry`}>
                Try again
              </Button>
            )}
          </>
        ) : (
          <>
            <Button onClick={onClose} aria-disabled={locked || undefined}>
              Cancel
            </Button>
            <Button
              variant="primary"
              busy={moving}
              aria-disabled={target === undefined || nothingToDo || locked || undefined}
              onClick={confirm}
              data-testid={`${testId}-confirm`}
            >
              Move here
            </Button>
          </>
        )
      }
    >
      <div className="tx-stack">
        {showFailed && (
          <BulkFailures
            words={bulkWords(
              bulkFailureTitle(failed.outcome.failed.length, failed.total, 'file', 'moved'),
              'files',
            )}
            failures={failed.outcome.failed.map((failure) => ({
              item: { name: failure.item.name },
              error: failure.error,
            }))}
            {...(failed.outcome.done.length > 0
              ? {
                  note: `${countOf(failed.outcome.done.length, 'file')} ${
                    failed.outcome.done.length === 1 ? 'was' : 'were'
                  } moved.`,
                }
              : {})}
          />
        )}
        {!showFailed && folders.status === 'loading' && (
          <SkeletonGroup label="Loading folders" className="tx-shared-picklist">
            <PickRowSkeletons rows={3} />
          </SkeletonGroup>
        )}
        {!showFailed && folders.status === 'error' && (
          <ErrorNotice
            error={folders.error}
            title="The folders could not be loaded"
            onRetry={folders.reload}
          />
        )}
        {!showFailed && folders.status === 'ready' && (
          <>
            {folders.folders.length > SEARCH_FROM && (
              <SearchField
                className="tx-shared-picker-search"
                label="Search folders"
                value={query}
                readOnly={locked}
                onChange={(next) => {
                  patch({ query: next });
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.preventDefault();
                }}
                data-testid={`${testId}-search`}
              />
            )}
            <div
              className="tx-shared-picklist"
              role="radiogroup"
              aria-label="Where to move to"
              onKeyDown={(event) => {
                if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
                  event.preventDefault();
                  confirm();
                }
              }}
            >
              {query.trim() === '' && (
                <PickRow
                  type="radio"
                  name={groupName}
                  value={ROOT_VALUE}
                  checked={target === null}
                  disabled={locked}
                  media={<Icon icon={FolderOpen} />}
                  title={LIBRARY_ROOT_LABEL}
                  meta="No folder"
                  testId={`${testId}-root`}
                  onChange={() => {
                    patch({ target: null });
                  }}
                />
              )}
              {shown.map((folder) => (
                <PickRow
                  key={folder.id}
                  type="radio"
                  name={groupName}
                  value={folder.id}
                  checked={target === folder.id}
                  disabled={locked}
                  media={<Icon icon={Folder} />}
                  title={folder.name}
                  meta={countOf(folder.itemCount, 'file')}
                  testId={`${testId}-folder`}
                  onChange={() => {
                    patch({ target: folder.id });
                  }}
                />
              ))}
            </div>
            {query.trim() !== '' && shown.length === 0 && (
              <p className="tx-small tx-muted">No folder matches the search.</p>
            )}
            {!canCreate ? null : creating ? (
              <NewFolderForm
                folders={folders}
                form={newFolder}
                // A folder created during a move could not become the place chosen.
                heldBy={form.locked}
                testId={`${testId}-new-form`}
                onClose={() => {
                  patch({ creating: false });
                  window.requestAnimationFrame(() => {
                    if (document.activeElement === document.body) newButton.current?.focus();
                  });
                }}
              />
            ) : (
              <div>
                <Button
                  ref={newButton}
                  variant="ghost"
                  icon={FolderPlus}
                  aria-disabled={locked || undefined}
                  data-testid={`${testId}-new`}
                  onClick={() => {
                    patch({ creating: true });
                  }}
                >
                  New folder
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
