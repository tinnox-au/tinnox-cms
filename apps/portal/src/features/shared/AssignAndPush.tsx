import type { AssignableKind } from '../../lib/assignedContent.ts';
import { PUSH_STATE_NOT_READ, pushHoldReason, rowsWithContent } from '../../lib/playlistEditor.ts';
import { alreadyAssigned, assignConfirmLabel, assignNote } from '../../lib/playlistsListActions.ts';
import { useCan } from '../../session/AuthenticatedSession.tsx';
import { Plus, Send } from '../../ui/icons.ts';
import { Button, Tooltip } from '../../ui/index.ts';
import { usePush } from '../push/PushContext.tsx';
import { BulkFailures } from './BulkFailures.tsx';
import { ScreenPickerDialog } from './ScreenPickerDialog.tsx';
import type { AssignForm } from './useAssignToScreens.ts';
import './shared.css';

export interface AssignAndPushProps {
  readonly kind: AssignableKind;
  /** The playlist or the layout as last saved: assigning and pushing act on it, not on the draft. */
  readonly id: string;
  /** The draft has unsaved changes: only what is saved can be pushed. */
  readonly dirty: boolean;
  /** "Assign to screens" and its save, kept by the page (`useAssignToScreens`). */
  readonly assign: AssignForm;
  /** Room for any reason that holds a push, so that none moves what is under it as it comes. */
  readonly keepsRoom?: boolean;
  /** The start of the test ids: `-assign`, `-push-now` and `-push-hold`. */
  readonly testId: string;
}

/**
 * "Assign to screens" and "Push now" of an editor: the first assigns the saved playlist or layout
 * to more screens, several at once, as the list's row menu does; the second opens the push dialog
 * on the screens that have it assigned directly, and is held, with the reason under it, while
 * there are none, the draft has unsaved changes or the push plan is not known. Above them, the
 * screens of the last run that were not assigned. Each button shows only for a role that holds its
 * key (`screen.assign`, `push.publish`). The picker is `AssignPicker`, which a page with a `<form>`
 * keeps outside it.
 */
export function AssignAndPush({
  kind,
  id,
  dirty,
  assign,
  keepsRoom = false,
  testId,
}: AssignAndPushProps) {
  const push = usePush();
  const canAssign = useCan('screen.assign');
  const canPush = useCan('push.publish');
  const { failures } = assign.draft;

  const rows = push.plan === null ? null : rowsWithContent(push.plan, { kind, id });
  const failed = push.planError !== null;
  const hold = pushHoldReason(kind, dirty, rows, failed);
  // While the plan is read for the first time, only the button's own description says so.
  const reading = !dirty && !failed && rows === null;
  const said = reading ? null : (hold ?? (failed ? PUSH_STATE_NOT_READ : null));
  // The longest reason holds the room of every one.
  const room = keepsRoom ? pushHoldReason(kind, false, []) : null;

  const pushButton = (
    <Button
      variant="secondary"
      icon={Send}
      aria-disabled={hold !== null || undefined}
      onClick={() => {
        if (hold !== null || rows === null) return;
        push.openDialog({ only: rows.map((row) => row.display.id) });
      }}
      data-testid={`${testId}-push-now`}
    >
      Push now
    </Button>
  );

  return (
    <>
      {failures !== null && (
        <BulkFailures words={failures.words} note={failures.note} failures={failures.failed} />
      )}

      {(canAssign || canPush) && (
        <div className="tx-shared-assign__actions">
          {canAssign && (
            <Button
              variant="secondary"
              icon={Plus}
              aria-disabled={assign.pending || undefined}
              onClick={() => {
                assign.edit({ picking: true, failures: null });
              }}
              data-testid={`${testId}-assign`}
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
      {canPush && (room !== null || said !== null) && (
        <div className="tx-shared-assign__hold">
          {room !== null && (
            <p className="tx-small tx-muted" aria-hidden>
              {room}
            </p>
          )}
          {said !== null && (
            <p className="tx-small tx-muted" data-testid={`${testId}-push-hold`}>
              {said}
            </p>
          )}
        </div>
      )}
    </>
  );
}

export interface AssignPickerProps {
  readonly kind: AssignableKind;
  /** The playlist or the layout as last saved. */
  readonly saved: { readonly id: string; readonly name: string };
  readonly assign: AssignForm;
  readonly testId: string;
}

/** The screen picker of an editor's "Assign to screens": it sends the screens chosen in it. */
export function AssignPicker({ kind, saved, assign, testId }: AssignPickerProps) {
  return (
    <ScreenPickerDialog
      open={assign.draft.picking}
      onClose={() => {
        assign.edit({ ...assign.draft, picking: false });
      }}
      multiple
      title="Assign to screens"
      description={(chosen) => (
        <>
          <strong className="tx-break">{saved.name}</strong>, as last saved,{' '}
          {assignNote(kind, chosen)}
        </>
      )}
      confirmLabel={assignConfirmLabel}
      disabledReason={(display) => alreadyAssigned(display, { kind, id: saved.id })}
      drafts={[assign]}
      onConfirm={(displays) => {
        if (displays.length > 0) assign.submit(displays);
      }}
      testId={testId}
    />
  );
}
