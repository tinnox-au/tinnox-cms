import { useState } from 'react';
import { api } from '../../api/index.ts';
import { pairAgainLimit } from '../../lib/licence.ts';
import { DELETE_UNCONFIRMED, deleteScreen, screenDeleteReread } from '../../lib/screensDelete.ts';
import { writeFailureOf, type SaveFailure } from '../../lib/writeFailure.ts';
import { useSession } from '../../session/AuthenticatedSession.tsx';
import { ConfirmDialog, WriteErrorNotice } from '../../ui/index.ts';
import { useRowFocusReturn, type RowFocusSource } from '../shared/index.ts';

/** What the delete dialogs need of a screen. */
export interface ScreenToDelete {
  readonly id: string;
  readonly name: string;
  /**
   * A player holds a credential for it, as last known: on the list, the screen or its latest
   * status says so (`ScreenRow.paired`), since the list itself is not read again on a pairing.
   */
  readonly paired: boolean;
}

export interface DeleteScreenDialogProps {
  /** The screen to delete; null keeps the dialog closed. */
  readonly screen: ScreenToDelete | null;
  readonly onClose: () => void;
  /**
   * After the server deleted it, or answered 404 because it was already gone (another tab,
   * another person); the dialog has closed. `alreadyGone` tells the two apart for the message.
   */
  readonly onDeleted: (screen: ScreenToDelete, alreadyGone: boolean) => void;
  /**
   * When the answer was lost and the server may have deleted it (SDC-02); the dialog stays
   * open, and the caller reads the screen again.
   */
  readonly onUnsure?: () => void;
  /**
   * Where focus goes once the deleted row has left the list (EAX-14); `'opener'` where no
   * list shows it (the detail page, which leaves after a delete). Read when it opens.
   */
  readonly rowFocus: RowFocusSource | 'opener';
}

/**
 * Confirms deleting one screen. The server also revokes its player and cancels its pending
 * pairing codes; a refusal is shown in the dialog with its error code. When the answer is
 * lost, the dialog says the delete could not be confirmed and stays open: deleting again
 * settles it, since a screen already gone answers 404.
 */
export function DeleteScreenDialog({
  screen,
  onClose,
  onDeleted,
  onUnsure,
  rowFocus,
}: DeleteScreenDialogProps) {
  const returnFocus = useRowFocusReturn(
    screen !== null,
    screen === null ? [] : [screen.id],
    rowFocus,
  );
  // The screen as it was when the dialog opened; it also stays while the dialog fades out.
  const [shown, setShown] = useState<ScreenToDelete | null>(screen);
  // The prop as last seen, null included, so reopening for the same screen starts afresh.
  const [previous, setPrevious] = useState<ScreenToDelete | null>(screen);
  // A refusal of the last attempt.
  const [refused, setRefused] = useState<SaveFailure | null>(null);
  // An answer that was lost (SDC-02): it stays until a later attempt settles it (R2-01).
  const [unsure, setUnsure] = useState<SaveFailure | null>(null);
  const [busy, setBusy] = useState(false);
  if (screen !== previous) {
    setPrevious(screen);
    if (screen !== null) {
      setShown(screen);
      setRefused(null);
      setUnsure(null);
      setBusy(false);
    }
  }

  const confirm = () => {
    if (busy || shown === null) return;
    const target = shown;
    setBusy(true);
    // An earlier unconfirmed answer stays until this one settles it (R2-01).
    setRefused(null);
    // Already deleted (the API's 404) resolves as gone: what the operator asked for is true.
    deleteScreen(
      () => api.deleteDisplay(target.id),
      () => api.getDisplay(target.id),
    ).then(
      (result) => {
        setBusy(false);
        onClose();
        onDeleted(target, result === 'gone');
      },
      (reason: unknown) => {
        setBusy(false);
        // The server may have deleted it: never say it was not.
        const failure = writeFailureOf(reason);
        if (failure.kind === 'unconfirmed') {
          setUnsure(failure);
          onUnsure?.();
          return;
        }
        if (unsure !== null) onUnsure?.();
        setRefused(failure);
      },
    );
  };
  // What `onUnsure` reads again: the list, or the screen's page where no list shows it.
  const readAgain = rowFocus === 'opener' ? 'page' : 'list';
  const again = pairAgainLimit(useSession().licence, 1);

  return (
    <ConfirmDialog
      open={screen !== null}
      title={`Delete ${shown?.name ?? 'this screen'}?`}
      confirmLabel="Delete screen"
      tone="danger"
      busy={busy}
      onConfirm={confirm}
      onCancel={onClose}
      testId="screens-delete-dialog"
      returnFocus={returnFocus}
    >
      <p>
        <strong>{shown?.name ?? 'This screen'}</strong> is removed for good. Its history stays in
        the activity log.
      </p>
      {shown?.paired === true ? (
        <p>
          The player paired with it loses access immediately. When it next reports it shows “This
          player was unregistered”, and it must be reset there before it can be paired again. A
          player that is not reporting keeps showing what it has cached until then.
          {again !== null && ` ${again}`}
        </p>
      ) : (
        <p>Any pairing code accepted for it that no player has collected yet stops working.</p>
      )}
      <WriteErrorNotice
        failure={unsure}
        refused="The screen was not deleted"
        unconfirmed={DELETE_UNCONFIRMED}
        reread={screenDeleteReread(readAgain)}
      />
      <WriteErrorNotice
        failure={refused}
        refused={unsure === null ? 'The screen was not deleted' : 'Deleting it again was refused'}
        unconfirmed={DELETE_UNCONFIRMED}
        reread={screenDeleteReread(readAgain)}
      />
    </ConfirmDialog>
  );
}
