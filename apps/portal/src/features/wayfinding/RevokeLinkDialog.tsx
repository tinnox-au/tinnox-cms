import type { WayfindingLinkDto } from '@tinnox/contracts';
import { useState } from 'react';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useOpening } from '../../hooks/useOpening.ts';
import { writeFailureOf, type SaveFailure, type WriteErrorWords } from '../../lib/writeFailure.ts';
import { SCREENS_KEEP_NOTE } from '../../lib/wayfindingApps.ts';
import { ConfirmDialog, useToast, WriteErrorNotice, type ReturnFocus } from '../../ui/index.ts';

const REVOKE_WORDS: WriteErrorWords = {
  refused: 'The link was not revoked',
  unconfirmed: 'The revocation could not be confirmed',
  reread:
    'The links are read again. Revoking again is safe: a link already revoked is said to be so.',
};

export interface RevokeLinkDialogProps {
  /** The link to revoke; null keeps the dialog closed. */
  readonly link: WayfindingLinkDto | null;
  readonly onClose: () => void;
  /** The list of links is out of date: after a revocation, or an answer that says it may be. */
  readonly onRevoked: () => void;
  readonly returnFocus: ReturnFocus;
}

/**
 * Confirms revoking a link (`map.link`, any holder, not only its maker; allowed while read-only).
 * The link stops answering at once, for good: its printed code opens nothing from then on. A
 * phone that has the map open keeps what it loaded until it is reloaded (plan 7.3, item 9).
 */
export function RevokeLinkDialog({ link, onClose, onRevoked, returnFocus }: RevokeLinkDialogProps) {
  const toast = useToast();
  const [shown, setShown] = useState(link);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<SaveFailure | null>(null);
  // A new opening starts from the link it is for, with no failure of the time before.
  const opening = useOpening(link !== null);
  const [seen, setSeen] = useState(opening);
  if (seen !== opening) {
    setSeen(opening);
    setShown(link);
    setFailure(null);
    setBusy(false);
  }

  const confirm = () => {
    if (busy || shown === null) return;
    const target = shown;
    setBusy(true);
    setFailure(null);
    api.revokeWayfindingLink(target.id).then(
      () => {
        setBusy(false);
        onRevoked();
        onClose();
        toast.success(`${target.label} revoked`);
      },
      (reason: unknown) => {
        setBusy(false);
        // Revoked already (by someone else, or by an earlier try whose answer was lost): what was
        // wanted has happened, so say that rather than an error.
        if (isApiRequestError(reason) && reason.fromApi && reason.status === 404) {
          onRevoked();
          onClose();
          toast.info('This link had already been revoked');
          return;
        }
        const next = writeFailureOf(reason);
        setFailure(next);
        if (next.kind === 'unconfirmed') onRevoked();
      },
    );
  };

  return (
    <ConfirmDialog
      open={link !== null}
      title={`Revoke ${shown?.label ?? 'this link'}?`}
      confirmLabel="Revoke link"
      tone="danger"
      busy={busy}
      onConfirm={confirm}
      onCancel={onClose}
      testId="wayfinding-revoke-dialog"
      returnFocus={returnFocus}
    >
      <p>
        Revoking is for good: the code printed for this link stops opening the map at once, and the
        link cannot be brought back. Make a new link to print a new code.
      </p>
      <p data-testid="wayfinding-revoke-screens">
        {SCREENS_KEEP_NOTE} A screen that shows this link’s code keeps the dead code, and a push to
        it is refused, until its Wayfinding app names another link or none.
      </p>
      <WriteErrorNotice failure={failure} {...REVOKE_WORDS} repeatable onRetry={confirm} />
    </ConfirmDialog>
  );
}
