import type { EmergencySummary } from '@tinnox/contracts';
import { useState } from 'react';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { writeFailureOf, type SaveFailure, type WriteErrorWords } from '../../lib/writeFailure.ts';
import { ConfirmDialog, useToast, WriteErrorNotice, type ReturnFocus } from '../../ui/index.ts';
import { MessagePreview } from './parts.tsx';

/**
 * What the clear says when it did not go through. Clearing again is harmless: a message that has
 * already ended is answered "not found", which the dialog reads as cleared.
 */
const CLEAR_WORDS: WriteErrorWords = {
  refused: 'The message was not cleared',
  unconfirmed: 'The clear could not be confirmed',
  reread:
    'The messages are read again. Clearing again is safe: a message that has already ended is said to be so.',
};

/**
 * "Clear now" (section 10, the second, smaller confirm): ends a message on every screen it
 * covers. Whoever holds `emergency.trigger` may clear any message of the organisation (section
 * 3); the opener shows it only to them. A screen whose player is not reporting cannot learn of
 * the clear and keeps the message until it expires (section 4, rule 4): the dialog says so.
 */
export function ClearEmergencyDialog({
  message,
  onClose,
  onCleared,
  returnFocus,
}: {
  /** The message to clear; null while the dialog is closed. */
  readonly message: EmergencySummary | null;
  readonly onClose: () => void;
  /** The list is out of date: after a clear, or an answer that says it may be. */
  readonly onCleared: () => void;
  readonly returnFocus: ReturnFocus;
}) {
  const toast = useToast();
  // The message as it was when the dialog opened; it stays while the dialog fades out.
  const [shown, setShown] = useState(message);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<SaveFailure | null>(null);
  const [previous, setPrevious] = useState(message);
  if (message !== previous) {
    setPrevious(message);
    if (message !== null) {
      setShown(message);
      setBusy(false);
      setFailure(null);
    }
  }

  const confirm = () => {
    if (busy || shown === null) return;
    const target = shown;
    setBusy(true);
    setFailure(null);
    api.clearEmergency(target.id).then(
      () => {
        setBusy(false);
        onCleared();
        onClose();
        toast.success('Emergency message cleared', {
          detail:
            'A screen whose player is reporting should take it down within about 20 seconds. The status page lists what each player reports.',
        });
      },
      (reason: unknown) => {
        setBusy(false);
        // Ended already (cleared by someone else, expired, or by an earlier try whose answer was
        // lost): what was wanted has happened, so say that rather than an error.
        if (isApiRequestError(reason) && reason.fromApi && reason.status === 404) {
          onCleared();
          onClose();
          toast.info('This message had already ended');
          return;
        }
        const next = writeFailureOf(reason);
        setFailure(next);
        if (next.kind === 'unconfirmed') onCleared();
      },
    );
  };

  return (
    <ConfirmDialog
      open={message !== null}
      title="Clear this message now?"
      confirmLabel="Clear message"
      tone="danger"
      busy={busy}
      onConfirm={confirm}
      onCancel={onClose}
      testId="emergency-clear-dialog"
      returnFocus={returnFocus}
    >
      {shown !== null && (
        <MessagePreview severity={shown.severity} content={shown.content} label="The message" />
      )}
      <p>
        Screens whose player is reporting should take it down within about 20 seconds and show what
        they would have shown anyway. A screen whose player is not reporting keeps it until it
        expires.
      </p>
      <WriteErrorNotice failure={failure} {...CLEAR_WORDS} repeatable onRetry={confirm} />
    </ConfirmDialog>
  );
}
