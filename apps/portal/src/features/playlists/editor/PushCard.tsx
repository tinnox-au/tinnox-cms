import type { DisplayDto, PlaylistDto } from '@tinnox/contracts';
import { Link } from 'react-router-dom';
import { api } from '../../../api/index.ts';
import { useDraftSave, type DraftSave, type Submitted } from '../../../hooks/useDraftSave.ts';
import {
  anyHasOtherContent,
  CONTENT_REPLACED_NOTE,
  playlistAssignmentPatch,
} from '../../../lib/assignedContent.ts';
import { sendChanges } from '../../../lib/patchOf.ts';
import {
  bulkFailureTitle,
  runInSequence,
  type BulkFailure,
  type BulkOutcome,
} from '../../../lib/bulkOutcome.ts';
import { isParkedPlanRow, pushIssueText } from '../../../lib/screenStatusPush.ts';
import { formatTimestamp } from '../../../lib/format.ts';
import { bulkWords, isWriteUnconfirmed, type WriteErrorWords } from '../../../lib/writeFailure.ts';
import {
  assignConfirmLabel,
  assignedMessage,
  pushHoldReason,
  pushSummary,
  rowsForPlaylist,
} from '../../../lib/playlistEditor.ts';
import { useCan } from '../../../session/AuthenticatedSession.tsx';
import { Plus, Send } from '../../../ui/icons.ts';
import {
  Button,
  Card,
  CardHeader,
  ErrorNotice,
  Skeleton,
  SkeletonGroup,
  Tooltip,
  useToast,
} from '../../../ui/index.ts';
import { usePush } from '../../push/PushContext.tsx';
import { BulkFailures } from '../../shared/BulkFailures.tsx';
import { PushStatePill, ScreenPickerDialog } from '../../shared/index.ts';
import './playlistEditor.css';

/** The screens of one run that were not assigned, as the card lists them. */
interface AssignFailures {
  readonly words: WriteErrorWords;
  readonly note: string | undefined;
  readonly failed: readonly BulkFailure<DisplayDto>[];
}

/** The card's "Assign to screens": whether the picker is open, and what the last run left. */
export interface AssignDraft {
  readonly picking: boolean;
  readonly failures: AssignFailures | null;
}

/** "Assign to screens" of the push card and its save, from `usePushCardAssign`. */
export type AssignForm = DraftSave<AssignDraft, readonly DisplayDto[]>;

/** What a run answers: each screen succeeded or failed by itself, so it never rejects. */
type AssignAnswer = BulkOutcome<DisplayDto, DisplayDto>;

const CLOSED: AssignDraft = { picking: false, failures: null };
const closed = (): AssignDraft => CLOSED;
const nothingUnsaved = () => false;

/**
 * "Assign to screens" of the push card, kept by the playlist editor, which calls this above
 * its `EditorPage` and gives the result to `drafts` (adoption plan step 41): the card sits
 * inside the page, so it cannot keep a save of its own. A run is one save, a PATCH per chosen
 * screen one after another; a screen that failed is part of the answer, not a rejection.
 */
export function usePushCardAssign(playlist: PlaylistDto): AssignForm {
  const push = usePush();
  const toast = useToast();
  const assign = useDraftSave({
    name: null,
    saved: CLOSED,
    draftOf: closed,
    isDirty: nothingUnsaved,
    // Choosing screens again costs nothing: leaving asks only while they are being assigned.
    guard: 'pending',
    save: ({ value }: Submitted<AssignDraft, AssignDraft, readonly DisplayDto[]>) =>
      runInSequence(value, (display) =>
        sendChanges(
          playlistAssignmentPatch(display, playlist.id),
          (patch) => api.patchDisplay(display.id, patch),
          display,
        ),
      ),
    // The picker closes; screens that were not assigned are listed on the card.
    draftAfterSave: (outcome: AssignAnswer, { value }) => ({
      picking: false,
      failures:
        outcome.failed.length === 0
          ? null
          : {
              words: bulkWords(
                bulkFailureTitle(outcome.failed.length, value.length, 'screen', 'assigned'),
                'screens with this playlist',
              ),
              note:
                outcome.done.length > 0
                  ? `${assignedMessage(outcome.done.map(({ item }) => item.name))}.`
                  : undefined,
              failed: outcome.failed,
            },
    }),
    // What is waiting to be pushed has changed, also when the page was left.
    // An answer that was lost may have assigned it too (SCR-11): the list is read again then.
    onSavedAnywhere: (outcome) => {
      const unsure = outcome.failed.some((failure) => isWriteUnconfirmed(failure.error));
      if (outcome.done.length > 0 || unsure) push.refresh();
    },
    onSaved: (outcome) => {
      if (outcome.done.length === 0) return;
      toast.success(assignedMessage(outcome.done.map(({ item }) => item.name)), {
        detail: 'Nothing changes on a screen until you push.',
      });
    },
    // Each screen's failure is part of the answer; this is for a run that could not finish.
    reread: push.refresh,
  });
  return assign;
}

export interface PushCardProps {
  /** The playlist as last saved: assigning and pushing act on it, not on the draft. */
  readonly playlist: PlaylistDto;
  readonly dirty: boolean;
  /** "Assign to screens" and its save, kept by the page (`usePushCardAssign`). */
  readonly assign: AssignForm;
}

/**
 * The screens that have this playlist assigned directly (not through a schedule or a layout), with where each stands between what is
 * assigned and what it was last given (`GET /api/push`, read through `usePush`). "Assign to
 * screens" assigns it to more screens, several at once, as the list's row menu does; "Push now" opens the push dialog on this playlist's
 * screens. Push is held while the draft has unsaved changes: only the saved playlist can be
 * pushed. Each button shows only for a role that holds its key (`screen.assign`,
 * `push.publish`); without both, the card is the list alone.
 */
export function PushCard({ playlist, dirty, assign }: PushCardProps) {
  const push = usePush();
  const canAssign = useCan('screen.assign');
  const canPush = useCan('push.publish');
  const { picking, failures } = assign.draft;
  const assigning = assign.pending;

  const rows = rowsForPlaylist(push.plan, playlist.id);
  const hold = pushHoldReason(dirty, rows);
  const planKnown = push.plan !== null;

  const openPush = () => {
    if (hold !== null) return;
    push.openDialog({ only: rows.map((row) => row.display.id) });
  };

  const pushButton = (
    <Button
      variant="secondary"
      icon={Send}
      aria-disabled={hold !== null || undefined}
      onClick={openPush}
      data-testid="playlist-editor-push-now"
    >
      Push now
    </Button>
  );

  return (
    <Card
      as="section"
      aria-labelledby="tx-playlist-editor-push"
      className="tx-playlist-editor-push"
      data-testid="playlist-editor-push"
    >
      <CardHeader
        id="tx-playlist-editor-push"
        title="Push"
        size="title"
        description={
          planKnown ? (
            <span data-testid="playlist-editor-push-summary">{pushSummary(rows)}</span>
          ) : push.planError === null ? (
            'Checking which screens have this playlist.'
          ) : undefined
        }
      />

      <div className="tx-playlist-editor-push__body">
        {!planKnown && push.planError === null && (
          <SkeletonGroup label="Loading screens" className="tx-stack tx-stack--tight">
            <Skeleton variant="block" height="44px" />
            <Skeleton variant="block" height="44px" />
          </SkeletonGroup>
        )}
        {push.planError !== null && (
          <ErrorNotice
            error={push.planError}
            title={
              planKnown
                ? 'The push state could not be refreshed'
                : 'The push state could not be loaded'
            }
            onRetry={push.refresh}
          />
        )}

        {planKnown && rows.length > 0 && (
          <ul className="tx-playlist-editor-push__list" aria-label="Screens with this playlist">
            {rows.map((row) => (
              <li
                key={row.display.id}
                className="tx-playlist-editor-push__row"
                data-state={row.state}
                data-parked={isParkedPlanRow(row) || undefined}
                data-testid={`playlist-editor-push-row-${row.display.id}`}
              >
                <span className="tx-playlist-editor-push__text">
                  <Link
                    className="tx-playlist-editor-push__name tx-break"
                    to={`/screens/${row.display.id}`}
                  >
                    {row.display.name}
                  </Link>
                  <span className="tx-playlist-editor-push__meta">
                    {row.lastPushedAt === null
                      ? 'Never pushed'
                      : `Last pushed ${formatTimestamp(row.lastPushedAt)}`}
                  </span>
                </span>
                <span className="tx-playlist-editor-push__state">
                  <PushStatePill state={row.state} parked={isParkedPlanRow(row)} />
                </span>
                {row.state === 'blocked' && row.issues.length > 0 && (
                  <ul className="tx-playlist-editor-push__issues">
                    {row.issues.map((issue, index) => (
                      <li key={index}>
                        {pushIssueText(issue)} <span className="tx-code">{issue.code}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}

        {failures !== null && (
          <BulkFailures words={failures.words} note={failures.note} failures={failures.failed} />
        )}

        {(canAssign || canPush) && (
          <div className="tx-playlist-editor-push__actions">
            {canAssign && (
              <Button
                variant="secondary"
                icon={Plus}
                aria-disabled={assigning || undefined}
                onClick={() => {
                  assign.edit({ picking: true, failures: null });
                }}
                data-testid="playlist-editor-assign"
              >
                Assign to screens
              </Button>
            )}
            {canPush &&
              (hold === null ? (
                pushButton
              ) : (
                <Tooltip content={hold} describe>
                  {pushButton}
                </Tooltip>
              ))}
          </div>
        )}
        {canPush && hold !== null && planKnown && (
          <p className="tx-small tx-muted" data-testid="playlist-editor-push-hold">
            {hold}
          </p>
        )}
      </div>

      <ScreenPickerDialog
        open={picking}
        onClose={() => {
          assign.edit({ ...assign.draft, picking: false });
        }}
        multiple
        title="Assign to screens"
        description={(chosen) => (
          <>
            <strong className="tx-break">{playlist.name}</strong>, as last saved, replaces the
            playlist each chosen screen has now. Nothing changes on a screen until you push.
            {anyHasOtherContent(chosen) && ` ${CONTENT_REPLACED_NOTE}`}
          </>
        )}
        confirmLabel={assignConfirmLabel}
        disabledReason={(display) =>
          display.assignedPlaylist?.id === playlist.id ? 'Already has this playlist' : null
        }
        drafts={[assign]}
        onConfirm={(displays) => {
          if (displays.length > 0) assign.submit(displays);
        }}
        testId="playlist-editor-assign-picker"
      />
    </Card>
  );
}
