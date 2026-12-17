import { useState } from 'react';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { refusalNames, screenWording } from '../../lib/playlistsListActions.ts';
import { deletedWords, writeFailureOf, type SaveFailure } from '../../lib/writeFailure.ts';
import { Banner, ConfirmDialog, WriteErrorNotice } from '../../ui/index.ts';
import {
  InUseLicenceNote,
  InUseList,
  useRowFocusReturn,
  type RowFocusSource,
} from '../shared/index.ts';

/** What the dialog needs of a schedule: a list row and the editor's schedule both fit. */
export interface ScheduleToDelete {
  readonly id: string;
  readonly name: string;
}

export interface DeleteScheduleDialogProps {
  /** The schedule to delete; null keeps the dialog closed. */
  readonly schedule: ScheduleToDelete | null;
  readonly onClose: () => void;
  /** After the server deleted it; the dialog has closed. */
  readonly onDeleted: (schedule: ScheduleToDelete) => void;
  /**
   * Where focus goes once the deleted row has left the list (EAX-14); `'opener'` where no
   * list shows it (the editor, which leaves the page after a delete). Read when it opens.
   */
  readonly rowFocus: RowFocusSource | 'opener';
  /**
   * Reads the list (or the schedule, where `rowFocus` is `'opener'`) again, after a delete whose
   * answer was lost (SCR-11); the dialog stays open and says so.
   */
  readonly onReread: () => void;
}

/**
 * Confirms deleting one schedule. A screen that has it assigned makes the server refuse
 * (`schedule_in_use`); the dialog then names those screens, so the operator knows where to
 * assign other content first. Any other refusal is shown with its error code.
 */
export function DeleteScheduleDialog({
  schedule,
  onClose,
  onDeleted,
  rowFocus,
  onReread,
}: DeleteScheduleDialogProps) {
  const returnFocus = useRowFocusReturn(
    schedule !== null,
    schedule === null ? [] : [schedule.id],
    rowFocus,
  );
  // The schedule as it was when the dialog opened; it also stays while the dialog fades out.
  const [shown, setShown] = useState<ScheduleToDelete | null>(schedule);
  // The prop as last seen, null included, so reopening for the same schedule starts afresh.
  const [previous, setPrevious] = useState<ScheduleToDelete | null>(schedule);
  const [failure, setFailure] = useState<SaveFailure | null>(null);
  const [busy, setBusy] = useState(false);
  if (schedule !== previous) {
    setPrevious(schedule);
    if (schedule !== null) {
      setShown(schedule);
      setFailure(null);
      setBusy(false);
    }
  }

  const confirm = () => {
    if (busy || shown === null) return;
    const target = shown;
    setBusy(true);
    setFailure(null);
    api.deleteSchedule(target.id).then(
      () => {
        setBusy(false);
        onClose();
        onDeleted(target);
      },
      (reason: unknown) => {
        setBusy(false);
        const next = writeFailureOf(reason);
        setFailure(next);
        // It may be gone already: the page reads it again, and deleting again is harmless.
        if (next.kind === 'unconfirmed') onReread();
      },
    );
  };

  return (
    <ConfirmDialog
      open={schedule !== null}
      title={`Delete ${shown?.name ?? 'this schedule'}?`}
      confirmLabel="Delete schedule"
      tone="danger"
      busy={busy}
      onConfirm={confirm}
      onCancel={onClose}
      testId="schedules-delete-dialog"
      returnFocus={returnFocus}
    >
      <p>
        The schedule is removed for good. Screens that already show it keep it until their next
        push.
      </p>
      <WriteErrorNotice
        failure={failure}
        {...deletedWords(
          'The schedule was not deleted',
          'schedule',
          rowFocus === 'opener' ? 'The schedule' : 'The list',
        )}
        renderRefusal={inUseRefusal}
      />
    </ConfirmDialog>
  );
}

/** The server refused because a screen has the schedule assigned: it names the screens. */
function inUseRefusal(error: unknown) {
  if (!isApiRequestError(error) || error.code !== 'schedule_in_use') return null;
  return (
    <Banner tone="danger" live="assertive" title="This schedule is assigned to a screen">
      <p>
        {screenWording(error.message)} <span className="tx-code">{error.code}</span>
      </p>
      <InUseList names={refusalNames(error.details, 'display')} testId="schedules-delete-screens" />
      <InUseLicenceNote />
    </Banner>
  );
}
