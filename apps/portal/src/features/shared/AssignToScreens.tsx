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
  assignPushView,
  assignResultNote,
  assignResultTitle,
  canPushAfterAssign,
  failureText,
} from '../../lib/playlistsListActions.ts';
import { PUSH_NOT_ALLOWED } from '../../lib/pushDialog.ts';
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
import { AssignPicker, idsOf, type AssignableItem, type AssignRequest } from './AssignPicker.tsx';
import { PushStatePill } from './PushStatePill.tsx';
import './shared.css';

type AssignOutcome = BulkOutcome<DisplayDto, DisplayDto>;

/** What one press of a button of the picker, or of "Try again", sends. */
interface AssignRun extends AssignRequest {
  readonly item: AssignableItem;
  /** The run whose failed screens are tried again; null for a first run. */
  readonly earlier: (AssignOutcome & Pick<AssignAnswer, 'lost'>) | null;
}

/** What a run answers: each screen succeeded or failed by itself, so it never rejects. */
interface AssignAnswer {
  readonly attempt: AssignOutcome;
  readonly outcome: AssignOutcome;
  /** The failed screens whose answer was lost, in this run or an earlier one (SCR-11). */
  readonly lost: ReadonlySet<string>;
}

/**
 * The result shown after the picker, with what was asked for (`AssignRequest`): null while the
 * screens are being chosen, and once the push has taken over.
 */
type AssignResult =
  (AssignOutcome & Pick<AssignAnswer, 'lost'> & Pick<AssignRequest, 'chosen' | 'push'>) | null;
const NO_RESULT: AssignResult = null;
const resultOf = (stored: AssignResult) => stored;
const nothingUnsaved = () => false;
const NONE_LOST: ReadonlySet<string> = new Set();

export interface AssignToScreensProps {
  readonly kind: AssignableKind;
  /** The playlist or the layout to assign; null keeps both dialogs closed. */
  readonly item: AssignableItem | null;
  /** Cancel in the picker; Close, "Push now" or Escape in the result; the push takes over. */
  readonly onClose: () => void;
  /** Called after each attempt that assigned it to at least one screen. */
  readonly onAssigned: () => void;
}

/**
 * "Push this playlist" of a playlist or a layout, from its row menu (CMS-268). First the screens
 * (`AssignPicker`), then one `PATCH` per chosen screen that does not have it yet, one after
 * another, and once all have it the push dialog, which sends it to all that were chosen. After
 * "Assign only", or when a screen could not be assigned, nothing is pushed and a result says what
 * became of each screen, with the server's message and error code where it failed: "Try again"
 * for the failed ones only, and "Push now", which opens the push dialog on the screens that have
 * it.
 */
export function AssignToScreens({ kind, item, onClose, onAssigned }: AssignToScreensProps) {
  const push = usePush();
  const mayPush = useCan('push.publish');
  const open = item !== null;
  const testId = `${kind}s-assign`;
  // The playlist or the layout of this opening; it stays while a dialog fades out.
  const [shown, setShown] = useState<AssignableItem | null>(item);
  if (item !== null && item !== shown) setShown(item);
  /** A first run that asked for a push and assigned every screen: the push dialog takes over. */
  const pushesNow = (run: AssignRun, outcome: AssignOutcome) =>
    mayPush && run.push && run.earlier === null && outcome.failed.length === 0;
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
      const lost = new Set(
        outcome.failed
          .filter(
            ({ item, error }) => isWriteUnconfirmed(error) || value.earlier?.lost.has(item.id),
          )
          .map(({ item }) => item.id),
      );
      return { attempt, outcome, lost } satisfies AssignAnswer;
    },
    draftAfterSave: ({ outcome, lost }, { value }) =>
      pushesNow(value, outcome)
        ? NO_RESULT
        : { ...outcome, lost, chosen: value.chosen, push: value.push },
    // What is waiting to be pushed has changed, also when the page was left.
    onSavedAnywhere: ({ attempt }) => {
      if (attempt.done.length > 0) push.refresh();
    },
    // The list's "Screens" count has changed, or may have, when an answer was lost (SCR-11).
    onSaved: ({ attempt, outcome }, { value }) => {
      const unsure = attempt.failed.some((failure) => isWriteUnconfirmed(failure.error));
      if (attempt.done.length > 0 || unsure) onAssigned();
      if (!pushesNow(value, outcome)) return;
      onClose();
      const chosen = idsOf(value.chosen);
      push.openDialog({ only: chosen, preselect: chosen, send: { kind, id: value.item.id } });
    },
    // Each screen's failure is part of the answer; this is for a run that could not finish.
    reread: onAssigned,
  });
  const outcome = form.draft;
  const busy = form.pending;

  const done = outcome?.done ?? [];
  const failed = outcome?.failed ?? [];
  // The screens that have it now: those assigned, and those chosen that had it already.
  const failedIds = new Set(failed.map((failure) => failure.item.id));
  const doneIds = new Set(done.map(({ item: display }) => display.id));
  const having = (outcome?.chosen ?? []).filter(({ id }) => !failedIds.has(id));
  const pushIds = idsOf(having);
  // Both are listed, so both are counted; not beside "No screen was changed".
  const assigned = done.length === 0 ? 0 : having.length;
  const pushView = assignPushView(pushIds, push.plan, { kind, id: shown?.id ?? '' });
  const canPush = canPushAfterAssign(pushIds.length, pushView);
  // The plan has caught up with the last screen assigned: one it shows without the content was
  // given something else since, or is gone.
  const caughtUp = pushView.stateById.has(done.at(-1)?.item.id ?? '');
  const note = assignResultNote(shown?.name ?? '', assigned);
  const nothingWaiting = pushIds.length > 0 && !canPush;
  // The push was asked for, and every screen has it, but the role or the licence was lost.
  const refusedPush = outcome?.push === true && failed.length === 0 && !mayPush;
  // Every screen and every retry would be refused the same way: no "Try again".
  const refusedForAll = failed.some((failure) => isRefusedForAll(failure.error));
  // A screen whose answer was lost may have it now: never "not changed" (SCR-11).
  const lostIds = outcome?.lost ?? NONE_LOST;
  const unsure = lostIds.size > 0;

  const openPush = () => {
    onClose();
    push.openDialog({
      only: pushIds,
      preselect: pushIds,
      content: { kind, id: shown?.id ?? '' },
    });
  };

  return (
    <>
      <AssignPicker
        kind={kind}
        item={shown}
        open={open && outcome === null}
        onClose={onClose}
        form={form}
        onChosen={(request) => {
          if (shown !== null) form.submit({ ...request, item: shown, earlier: null });
        }}
        testId={`${testId}-picker`}
      />

      <Dialog
        open={open && outcome !== null}
        onClose={onClose}
        title={assignResultTitle(kind, assigned, failed.length, unsure)}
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
                variant={pushIds.length === 0 ? 'primary' : 'secondary'}
                busy={busy}
                onClick={() => {
                  if (shown === null || outcome === null) return;
                  form.submit({
                    item: shown,
                    displays: failed.map((failure) => failure.item),
                    chosen: outcome.chosen,
                    push: outcome.push,
                    earlier: outcome,
                  });
                }}
                data-testid={`${testId}-retry`}
              >
                Try again
              </Button>
            )}
            {mayPush && pushIds.length > 0 && (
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
              {outcome?.push === true && ' Nothing was pushed.'}
            </Banner>
          )}
          {refusedPush && (
            <Banner tone="warn" live="polite">
              {PUSH_NOT_ALLOWED}
            </Banner>
          )}
          <ul className="tx-shared-assign__results" aria-label="Result for each screen">
            {having.map((display) => {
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
                      <Icon icon={CircleCheck} size={14} />{' '}
                      {doneIds.has(display.id) ? 'Assigned' : 'Had it already'}
                    </span>
                  </span>
                  <span className="tx-shared-assign__result-end">
                    {state !== undefined ? (
                      <PushStatePill state={state} parked={pushView.parkedIds.has(display.id)} />
                    ) : caughtUp ? (
                      <StatusPill tone="neutral">Changed since</StatusPill>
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
              const lost = lostIds.has(display.id);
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
                        {isWriteUnconfirmed(error) ? 'Could not be confirmed.' : text.message}
                        {lost &&
                          !isWriteUnconfirmed(error) &&
                          ' An earlier answer was lost, so it may have it all the same.'}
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
