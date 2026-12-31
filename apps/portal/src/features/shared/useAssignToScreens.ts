import type { DisplayDto } from '@tinnox/contracts';
import { api } from '../../api/index.ts';
import { useDraftSave, type DraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { assignmentPatch, type ContentKind } from '../../lib/assignedContent.ts';
import {
  bulkFailureTitle,
  runInSequence,
  type BulkFailure,
  type BulkOutcome,
} from '../../lib/bulkOutcome.ts';
import { sendChanges } from '../../lib/patchOf.ts';
import { assignedMessage } from '../../lib/playlistEditor.ts';
import { PUSH_NOT_ALLOWED } from '../../lib/pushDialog.ts';
import { bulkWords, isWriteUnconfirmed, type WriteErrorWords } from '../../lib/writeFailure.ts';
import { useCan } from '../../session/AuthenticatedSession.tsx';
import { useToast } from '../../ui/index.ts';
import { usePush } from '../push/PushContext.tsx';
import { idsOf, type AssignRequest } from './AssignPicker.tsx';

/** The screens of one run that were not assigned, as the page lists them. */
interface AssignFailures {
  readonly words: WriteErrorWords;
  readonly note: string | undefined;
  readonly failed: readonly BulkFailure<DisplayDto>[];
}

/** An editor's choice of screens: whether the picker is open, and what the last run left. */
export interface AssignDraft {
  readonly picking: boolean;
  readonly failures: AssignFailures | null;
}

/** An editor's choice of screens and its save, from `useAssignToScreens`. */
export type AssignForm = DraftSave<AssignDraft, AssignRequest>;

/** What a run answers: each screen succeeded or failed by itself, so it never rejects. */
type AssignAnswer = BulkOutcome<DisplayDto, DisplayDto>;

const CLOSED: AssignDraft = { picking: false, failures: null };
const closed = (): AssignDraft => CLOSED;
const nothingUnsaved = () => false;

/**
 * "Push this playlist" of the playlist, the schedule and the layout editor, which call this above
 * their `EditorPage` and give the result to `drafts` (adoption plan step 41): the button sits
 * inside the page, so it cannot keep a save of its own. A run is one save, a PATCH per chosen
 * screen one after another; a screen that failed is part of the answer, not a rejection. Once
 * every screen has it, the push dialog sends it to all that were chosen, unless the person pressed
 * "Assign only"; while one failed, nothing is pushed and the page says so.
 * `onAssigned` is for a page that shows its screens from reads of its own: a run has assigned the
 * screens counted, or may have assigned one.
 */
export function useAssignToScreens(
  kind: ContentKind,
  id: string,
  onAssigned?: (assigned: number) => void,
): AssignForm {
  const push = usePush();
  const mayPush = useCan('push.publish');
  const toast = useToast();
  const assign = useDraftSave({
    name: null,
    saved: CLOSED,
    draftOf: closed,
    isDirty: nothingUnsaved,
    // Choosing screens again costs nothing: leaving asks only while they are being assigned.
    guard: 'pending',
    save: ({ value }: Submitted<AssignDraft, AssignDraft, AssignRequest>) =>
      runInSequence(value.displays, (display) =>
        sendChanges(
          assignmentPatch(display, { kind, id }),
          (patch) => api.patchDisplay(display.id, patch),
          display,
        ),
      ),
    // The picker closes; screens that were not assigned are listed on the page.
    draftAfterSave: (outcome: AssignAnswer, { value }) => ({
      picking: false,
      failures:
        outcome.failed.length === 0
          ? null
          : {
              words: bulkWords(
                bulkFailureTitle(
                  outcome.failed.length,
                  value.displays.length,
                  'screen',
                  'assigned',
                ),
                `screens with this ${kind}`,
              ),
              note:
                [
                  ...(outcome.done.length > 0
                    ? [`${assignedMessage(kind, namesOf(outcome))}.`]
                    : []),
                  ...(value.push ? ['Nothing was pushed.'] : []),
                ].join(' ') || undefined,
              failed: outcome.failed,
            },
    }),
    // What is waiting to be pushed has changed, also when the page was left.
    // An answer that was lost may have assigned it too (SCR-11): the list is read again then.
    onSavedAnywhere: (outcome) => {
      if (mayHaveAssigned(outcome)) push.refresh();
    },
    onSaved: (outcome, { value }) => {
      if (mayHaveAssigned(outcome)) onAssigned?.(outcome.done.length);
      if (value.push) {
        if (outcome.failed.length > 0) return;
        const chosen = idsOf(value.chosen);
        if (mayPush) push.openDialog({ only: chosen, preselect: chosen, send: { kind, id } });
        else if (outcome.done.length === 0) toast.info(PUSH_NOT_ALLOWED);
        else toast.info(assignedMessage(kind, namesOf(outcome)), { detail: PUSH_NOT_ALLOWED });
        return;
      }
      if (outcome.done.length === 0) return;
      toast.success(assignedMessage(kind, namesOf(outcome)), {
        detail: 'Nothing changes on a screen until you push.',
      });
    },
    // Each screen's failure is part of the answer; this is for a run that could not finish.
    reread: () => {
      push.refresh();
      onAssigned?.(0);
    },
  });
  return assign;
}

const namesOf = ({ done }: AssignAnswer) => done.map(({ item }) => item.name);

/** Whether a run assigned a screen, or may have: an answer was lost. */
function mayHaveAssigned({ done, failed }: AssignAnswer): boolean {
  return done.length > 0 || failed.some((failure) => isWriteUnconfirmed(failure.error));
}
