import type { TagDto, TagScope } from '@tinnox/contracts';
import { useState } from 'react';
import { isRoleRefusal } from '../../api/client.ts';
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
  applyTagChanges,
  NO_TAG_CHANGES,
  tagCoverage,
  tagStateWithChanges,
  toggleTagChange,
  type TagChanges,
} from '../../lib/tagColours.ts';
import { Button, Dialog, Spinner, useToast } from '../../ui/index.ts';
import { BulkFailures } from './BulkFailures.tsx';
import './shared.css';
import { TagChecklist } from './TagChecklist.tsx';
import { useNewTag, type TagsResource } from './useTags.ts';

/** One thing whose tags are edited: a media item or a screen (a `MediaDto` or `DisplayDto` fits). */
export interface TagsDialogItem {
  readonly id: string;
  readonly name: string;
  readonly tagIds: readonly string[];
}

export interface TagsDialogProps {
  readonly open: boolean;
  /** Cancel, Escape, the close button, and after a save that fully succeeded. */
  readonly onClose: () => void;
  /**
   * The items to edit, read when the dialog opens. One item: its tags are ticked. Several:
   * a tag that only some carry shows a dash and is left alone unless it is pressed.
   */
  readonly items: readonly TagsDialogItem[];
  /** The page's tags, from `useTags(scope)`. Its scope decides what is saved: media or screens. */
  readonly tags: TagsResource;
  /**
   * Called once per save attempt in which at least one item was changed, with the ids of
   * the changed items, before the dialog closes. Reload the list here.
   */
  readonly onSaved?: (updatedIds: readonly string[]) => void;
  /** False when the role may not create tags in this scope: the list searches only. Default true. */
  readonly allowCreate?: boolean;
  /** Default `shared-tags-dialog`. */
  readonly testId?: string;
}

interface Job {
  readonly item: TagsDialogItem;
  readonly tagIds: readonly string[];
  /** For the failure list. */
  readonly name: string;
}

type TagsOutcome = BulkOutcome<Job, unknown>;

/** A run in which some items were not saved: they are listed, with "Try again" for them. */
interface FailedRun {
  readonly outcome: TagsOutcome;
  readonly total: number;
}

/** One opening of the dialog: what is edited, the tags turned on or off, and the last run. */
interface TagsDraft {
  readonly items: readonly TagsDialogItem[];
  readonly changes: TagChanges;
  readonly failed: FailedRun | null;
}

/** What one press of "Save tags" or "Try again" sends. */
interface TagsRun {
  readonly jobs: readonly Job[];
  /** The run whose failed items are tried again; null for a first run. */
  readonly earlier: TagsOutcome | null;
}

/** What a run answers: every item succeeded or failed by itself, so it never rejects. */
interface TagsAnswer {
  readonly attempt: TagsOutcome;
  readonly outcome: TagsOutcome;
  readonly total: number;
}

const startDraft = (items: readonly TagsDialogItem[]): TagsDraft => ({
  items,
  changes: NO_TAG_CHANGES,
  failed: null,
});
const hasChanges = (draft: TagsDraft) => draft.changes.add.size + draft.changes.remove.size > 0;

const NOUNS: { readonly [K in TagScope]: string } = { media: 'file', display: 'screen' };

/** What else happened in a run that had failures: what was saved and what needed no change. */
function failureNote(doneCount: number, untouchedCount: number, noun: string): string {
  const parts: string[] = [];
  if (doneCount > 0)
    parts.push(`${countOf(doneCount, noun)} ${doneCount === 1 ? 'was' : 'were'} updated`);
  if (untouchedCount > 0) {
    parts.push(`${countOf(untouchedCount, noun)} needed no change`);
  }
  return parts.length === 0 ? 'Nothing was changed.' : `${parts.join('; ')}.`;
}

/**
 * Edits the tags of one or many media items or screens and saves them: one request per
 * changed item, one after another. Used by row menus ("Edit tags") and bulk actions
 * ("Add tags"). New tags can be created in it.
 *
 * When every item was saved the dialog closes and reports with a toast. When some were not,
 * it stays open and lists each of them with the server's message and error code, and offers
 * to try those again. Needs the `ToastProvider` of the application shell above it.
 */
export function TagsDialog({
  open,
  onClose,
  items,
  tags,
  onSaved,
  allowCreate = true,
  testId = 'shared-tags-dialog',
}: TagsDialogProps) {
  const toast = useToast();
  const subject = useOpening(open);
  /** How far the run on its way has got, for the footer. */
  const [progress, setProgress] = useState({ finished: 0, total: 0 });
  const scope = tags.scope;
  const noun = NOUNS[scope];
  // One draft per opening: the items as they were when it opened, the tags turned on or off,
  // and the run that partly failed. The run is one save, its requests one after another; an
  // item that failed is part of the answer, not a rejection (adoption plan step 41).
  const form = useDraftSave({
    name: null,
    saved: useAtOpening(subject, items),
    draftOf: startDraft,
    isDirty: hasChanges,
    guard: 'pending',
    subject,
    save: async ({ value }: Submitted<readonly TagsDialogItem[], TagsDraft, TagsRun>) => {
      const already = value.earlier === null ? 0 : value.earlier.done.length;
      const total = already + value.jobs.length;
      setProgress({ finished: already, total });
      const attempt = await runInSequence(
        value.jobs,
        (job): Promise<unknown> =>
          sendChanges(
            patchOf({ tagIds: [...job.item.tagIds] }, { tagIds: [...job.tagIds] }),
            (patch) =>
              scope === 'media'
                ? api.patchMedia(job.item.id, patch)
                : api.patchDisplay(job.item.id, patch),
            job.item,
          ),
        (finished) => {
          setProgress({ finished: already + finished, total });
        },
      );
      const outcome = value.earlier === null ? attempt : mergeBulkOutcomes(value.earlier, attempt);
      return { attempt, outcome, total } satisfies TagsAnswer;
    },
    // What failed stays on screen with "Try again"; the choices stay as they were.
    draftAfterSave: ({ outcome, total }, { draft }) => ({
      ...draft,
      failed: outcome.failed.length === 0 ? null : { outcome, total },
    }),
    onSaved: ({ attempt, outcome, total }, { draft }) => {
      // Usage counts changed, and a refusal may mean a tag is gone.
      tags.reload();
      // An item whose answer was lost may have changed too: the page reads its list again.
      const unsure = attempt.failed.some((failure) => isWriteUnconfirmed(failure.error));
      if (attempt.done.length > 0 || unsure) {
        onSaved?.(attempt.done.map((done) => done.item.item.id));
      }
      if (outcome.failed.length > 0) return;
      const only = draft.items.length === 1 ? draft.items[0] : undefined;
      onClose();
      toast.success(
        total === 1 && only !== undefined
          ? `Tags saved for ${only.name}`
          : `Tags saved for ${countOf(total, noun)}`,
      );
    },
    // Each item's failure is part of the answer; this is for a run that could not finish at all.
    reread: () => {
      tags.reload();
      onSaved?.([]);
    },
  });
  const { draft } = form;
  // A tag created in the list is turned on for every item when it answers.
  const newTag = useNewTag(tags, {
    subject,
    readOnly: !allowCreate,
    onCreated: (tag: TagDto) => {
      const now = form.draft;
      form.edit({
        ...now,
        changes: { add: new Set([...now.changes.add, tag.id]), remove: now.changes.remove },
      });
    },
  });

  const { changes, failed } = draft;
  const edited = draft.items;
  const single = edited.length === 1 ? edited[0] : undefined;
  const tagLists = edited.map((item) => item.tagIds);
  const dirty = form.dirty;
  const saving = form.pending;
  // Nothing is chosen while a run or a new tag is on its way: the new tag joins the changes.
  const locked = form.locked || newTag.pending;
  const showFailed = failed !== null && !saving;

  const save = () => {
    if (locked) return;
    const jobs: Job[] = [];
    for (const item of edited) {
      const tagIds = applyTagChanges(item.tagIds, changes);
      if (tagIds !== null) jobs.push({ item, tagIds, name: item.name });
    }
    if (jobs.length === 0) {
      onClose();
      return;
    }
    form.submit({ jobs, earlier: null });
  };

  // A refusal by role is the same for every item and every retry: only Close is left.
  const roleRefused =
    failed !== null && failed.outcome.failed.some((failure) => isRoleRefusal(failure.error));

  const retry = () => {
    if (failed === null || roleRefused || locked) return;
    form.submit({
      jobs: failed.outcome.failed.map((failure) => failure.item),
      earlier: failed.outcome,
    });
  };

  const title = single !== undefined ? 'Edit tags' : `Edit tags of ${countOf(edited.length, noun)}`;
  const description = showFailed
    ? undefined
    : single !== undefined
      ? single.name
      : `A tick puts the tag on all ${edited.length}. A dash means only some have it; it stays that way unless you press it.`;

  return (
    <Dialog
      testId={testId}
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      drafts={[form, newTag]}
      footerStart={
        saving ? (
          <Spinner
            label={`Saving ${Math.min(progress.finished + 1, progress.total)} of ${progress.total}`}
          />
        ) : undefined
      }
      footer={
        showFailed ? (
          <>
            <Button onClick={onClose}>Close</Button>
            {!roleRefused && (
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
              busy={saving}
              aria-disabled={!dirty || locked || undefined}
              onClick={save}
              data-testid={`${testId}-save`}
            >
              Save tags
            </Button>
          </>
        )
      }
    >
      <div className="tx-stack">
        {showFailed ? (
          <BulkFailures
            words={bulkWords(
              bulkFailureTitle(failed.outcome.failed.length, failed.total, noun, 'updated'),
              `${noun}s`,
            )}
            failures={failed.outcome.failed.map((failure) => ({
              item: { name: failure.item.name },
              error: failure.error,
            }))}
            note={failureNote(failed.outcome.done.length, edited.length - failed.total, noun)}
          />
        ) : (
          <TagChecklist
            tags={tags}
            stateOf={(tagId) => tagStateWithChanges(tagCoverage(tagLists, tagId), changes, tagId)}
            onToggle={(tag: TagDto) => {
              form.edit({
                ...draft,
                changes: toggleTagChange(tagCoverage(tagLists, tag.id), changes, tag.id),
              });
            }}
            create={allowCreate ? newTag : undefined}
            disabled={form.locked}
            someHint={`on some of the selected ${noun}s`}
            testId={`${testId}-checklist`}
          />
        )}
      </div>
    </Dialog>
  );
}
