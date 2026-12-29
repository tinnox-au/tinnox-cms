import type { DisplayDto } from '@tinnox/contracts';
import { useState } from 'react';
import { isRefusedForAll } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { useOpening } from '../../hooks/useOpening.ts';
import { isWriteUnconfirmed } from '../../lib/writeFailure.ts';
import { assignmentPatch, type AssignableKind } from '../../lib/assignedContent.ts';
import { sendChanges } from '../../lib/patchOf.ts';
import { mergeBulkOutcomes, runInSequence, type BulkOutcome } from '../../lib/bulkOutcome.ts';
import {
  alreadyAssigned,
  assignConfirmLabel,
  assignNote,
  assignPushView,
  assignResultNote,
  assignResultTitle,
  canPushAfterAssign,
  failureText,
} from '../../lib/playlistsListActions.ts';
import { useCan } from '../../session/AuthenticatedSession.tsx';
import { CircleCheck, Monitor, Send } from '../../ui/icons.ts';
import {
  Banner,
  Button,
  Dialog,
  Icon,
  Skeleton,
  StatusPill,
  VisuallyHidden,
} from '../../ui/index.ts';
import { usePush } from '../push/PushContext.tsx';
import { PushStatePill } from './PushStatePill.tsx';
import { ScreenPickerDialog } from './ScreenPickerDialog.tsx';
import './shared.css';

type AssignOutcome = BulkOutcome<DisplayDto, DisplayDto>;

/** What is assigned: a row of the playlists list or of the layouts list. */
interface AssignableItem {
  readonly id: string;
  readonly name: string;
  /** Of a playlist. */
  readonly itemCount?: number;
}

/** What one press of the picker's button or "Try again" sends. */
interface AssignRun {
  readonly item: AssignableItem;
  readonly displays: readonly DisplayDto[];
  /** The run whose failed screens are tried again; null for a first run. */
  readonly earlier: AssignOutcome | null;
}

/** What a run answers: each screen succeeded or failed by itself, so it never rejects. */
interface AssignAnswer {
  readonly attempt: AssignOutcome;
  readonly outcome: AssignOutcome;
}

/** The result shown after the picker: null while the screens are being chosen. */
type AssignResult = AssignOutcome | null;
const NO_RESULT: AssignResult = null;
const resultOf = (stored: AssignResult) => stored;
const nothingUnsaved = () => false;

export interface AssignToScreensProps {
  readonly kind: AssignableKind;
  /** The playlist or the layout to assign; null keeps both dialogs closed. */
  readonly item: AssignableItem | null;
  /** Cancel in the picker, and Close, "Push now" or Escape in the result. */
  readonly onClose: () => void;
  /** Called after each attempt that assigned it to at least one screen. */
  readonly onAssigned: () => void;
}

/**
 * "Assign to screens" of a playlist or a layout, from its row menu, in two steps. First the
 * shared screen picker, with several screens choosable. Then the result: one `PATCH` per chosen
 * screen, one after another, each reported by itself with the server's message and error code
 * when it failed, and "Try again" for the failed ones only. Assigning changes nothing on a screen
 * (assign, then push), so the result offers "Push now", which opens the push dialog on exactly
 * the screens that were assigned.
 */
export function AssignToScreens({ kind, item, onClose, onAssigned }: AssignToScreensProps) {
  const push = usePush();
  const mayPush = useCan('push.publish');
  const open = item !== null;
  const testId = `${kind}s-assign`;
  // The playlist or the layout of this opening; it stays while a dialog fades out.
  const [shown, setShown] = useState<AssignableItem | null>(item);
  if (item !== null && item !== shown) setShown(item);
  // One draft per opening: the result of the last run. The run is one save, a PATCH per screen
  // one after another; a screen that failed is part of the answer, not a rejection (adoption
  // plan step 41).
  const form = useDraftSave({
    name: null,
    saved: NO_RESULT,
    draftOf: resultOf,
    isDirty: nothingUnsaved,
    guard: 'pending',
    subject: useOpening(open),
    save: async ({ value }: Submitted<AssignResult, AssignResult, AssignRun>) => {
      const attempt = await runInSequence(value.displays, (display) =>
        sendChanges(
          assignmentPatch(display, { kind, id: value.item.id }),
          (patch) => api.patchDisplay(display.id, patch),
          display,
        ),
      );
      const outcome = value.earlier === null ? attempt : mergeBulkOutcomes(value.earlier, attempt);
      return { attempt, outcome } satisfies AssignAnswer;
    },
    draftAfterSave: ({ outcome }) => outcome,
    // What is waiting to be pushed has changed, also when the page was left.
    onSavedAnywhere: ({ attempt }) => {
      if (attempt.done.length > 0) push.refresh();
    },
    // The list's "Screens" count has changed, or may have, when an answer was lost (SCR-11).
    onSaved: ({ attempt }) => {
      const unsure = attempt.failed.some((failure) => isWriteUnconfirmed(failure.error));
      if (attempt.done.length > 0 || unsure) onAssigned();
    },
    // Each screen's failure is part of the answer; this is for a run that could not finish.
    reread: onAssigned,
  });
  const outcome = form.draft;
  const busy = form.pending;

  const assign = (displays: readonly DisplayDto[], earlier: AssignOutcome | null) => {
    if (shown === null || displays.length === 0) return;
    form.submit({ item: shown, displays, earlier });
  };

  const done = outcome?.done ?? [];
  const failed = outcome?.failed ?? [];
  const doneIds = done.map((entry) => entry.item.id);
  const pushView = assignPushView(doneIds, push.plan, { kind, id: shown?.id ?? '' });
  const canPush = canPushAfterAssign(done.length, pushView);
  const note = assignResultNote(shown?.name ?? '', done.length);
  const nothingWaiting = done.length > 0 && !canPush;
  // Every screen and every retry would be refused the same way: no "Try again".
  const refusedForAll = failed.some((failure) => isRefusedForAll(failure.error));
  // A screen whose answer was lost may have it now: never "not changed" (SCR-11).
  const unsure = failed.some((failure) => isWriteUnconfirmed(failure.error));

  const openPush = () => {
    onClose();
    push.openDialog({ only: doneIds, preselect: doneIds });
  };

  return (
    <>
      <ScreenPickerDialog
        open={open && outcome === null}
        onClose={onClose}
        multiple
        title="Assign to screens"
        description={
          shown === null
            ? undefined
            : (chosen) => (
                <>
                  <strong className="tx-break">{shown.name}</strong> {assignNote(kind, chosen)}
                  {shown.itemCount === 0 &&
                    ' This playlist has no items yet, so it cannot be pushed until it has some.'}
                </>
              )
        }
        confirmLabel={assignConfirmLabel}
        disabledReason={(display) =>
          shown === null ? null : alreadyAssigned(display, { kind, id: shown.id })
        }
        drafts={[form]}
        onConfirm={(displays) => {
          assign(displays, null);
        }}
        testId={`${testId}-picker`}
      />

      <Dialog
        open={open && outcome !== null}
        onClose={onClose}
        title={assignResultTitle(kind, done.length, failed.length)}
        size="md"
        drafts={[form]}
        footer={
          <>
            <Button
              onClick={onClose}
              aria-disabled={busy || undefined}
              data-testid={`${testId}-close`}
            >
              Close
            </Button>
            {failed.length > 0 && !refusedForAll && (
              <Button
                variant={done.length === 0 ? 'primary' : 'secondary'}
                busy={busy}
                onClick={() => {
                  assign(
                    failed.map((failure) => failure.item),
                    outcome,
                  );
                }}
                data-testid={`${testId}-retry`}
              >
                Try again
              </Button>
            )}
            {mayPush && done.length > 0 && (
              <Button
                variant={canPush ? 'primary' : 'secondary'}
                icon={Send}
                aria-disabled={busy || undefined}
                onClick={openPush}
                data-autofocus
                data-testid={`${testId}-push`}
              >
                {canPush ? 'Push now' : 'Open Push to screens'}
              </Button>
            )}
          </>
        }
      >
        <div className="tx-stack" data-testid={`${testId}-result`}>
          {note !== null && (
            <Banner tone="ok" live="polite">
              <span className="tx-break">{note}</span>
            </Banner>
          )}
          {failed.length > 0 && (
            <Banner tone="danger" live="assertive">
              {unsure
                ? `Some changes could not be confirmed: the server may or may not have assigned the ${kind} to the screens marked below. The list is read again; trying again is safe, it assigns the same ${kind}.`
                : done.length === 0
                  ? 'No screen was changed. The reason is next to each screen below.'
                  : `${failed.length === 1 ? '1 screen was' : `${failed.length} screens were`} not changed. The reason is next to each one below.`}
            </Banner>
          )}
          <ul className="tx-shared-assign__results" aria-label="Result for each screen">
            {done.map(({ item: display }) => {
              const state = pushView.stateById.get(display.id);
              return (
                <li
                  key={display.id}
                  className="tx-shared-assign__result"
                  data-outcome="assigned"
                  data-testid={`${testId}-row-${display.id}`}
                >
                  <span className="tx-shared-assign__result-icon">
                    <Icon icon={Monitor} />
                  </span>
                  <span className="tx-shared-assign__result-text">
                    <span className="tx-strong tx-break">{display.name}</span>
                    <span className="tx-shared-assign__result-meta">
                      <Icon icon={CircleCheck} size={14} /> Assigned
                    </span>
                  </span>
                  <span className="tx-shared-assign__result-end">
                    {state !== undefined ? (
                      <PushStatePill state={state} parked={pushView.parkedIds.has(display.id)} />
                    ) : push.planError === null ? (
                      <>
                        <Skeleton variant="pill" width="112px" height="24px" />
                        <VisuallyHidden>Checking what is waiting to be pushed</VisuallyHidden>
                      </>
                    ) : null}
                  </span>
                </li>
              );
            })}
            {failed.map(({ item: display, error }) => {
              const text = failureText(error);
              const lost = isWriteUnconfirmed(error);
              return (
                <li
                  key={display.id}
                  className="tx-shared-assign__result"
                  data-outcome="failed"
                  data-testid={`${testId}-row-${display.id}`}
                >
                  <span className="tx-shared-assign__result-icon">
                    <Icon icon={Monitor} />
                  </span>
                  <span className="tx-shared-assign__result-text">
                    <span className="tx-strong tx-break">{display.name}</span>
                    <span className="tx-shared-assign__result-meta tx-shared-assign__result-meta--failed">
                      <span className="tx-break">
                        {lost ? 'Could not be confirmed.' : text.message}
                      </span>{' '}
                      {text.code !== null && <span className="tx-code">{text.code}</span>}
                    </span>
                  </span>
                  <span className="tx-shared-assign__result-end">
                    <StatusPill tone={lost ? 'warn' : 'danger'}>
                      {lost ? 'Not confirmed' : 'Not assigned'}
                    </StatusPill>
                  </span>
                </li>
              );
            })}
          </ul>
          {nothingWaiting && (
            <p className="tx-small tx-muted" data-testid={`${testId}-nothing-waiting`}>
              None of these screens has changes that can be pushed now. Push to screens says why for
              each one.
            </p>
          )}
        </div>
      </Dialog>
    </>
  );
}
