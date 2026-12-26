import type { WayfindingLinkDto } from '@tinnox/contracts';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import type { WriteErrorWords } from '../../lib/writeFailure.ts';
import { screensKeepNote } from '../../lib/wayfindingApps.ts';
import { useSession } from '../../session/AuthenticatedSession.tsx';
import { ConfirmDialog, useToast, WriteErrorNotice, type ReturnFocus } from '../../ui/index.ts';
import { useConfirmedAction } from './useConfirmedAction.ts';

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
  const { held } = useSession().licence;
  const toast = useToast();
  const { shown, busy, failure, confirm } = useConfirmedAction(link, {
    run: (target) => api.revokeWayfindingLink(target.id),
    done: (_answer, target) => {
      onRevoked();
      onClose();
      toast.success(`${target.label} revoked`);
    },
    // Revoked already (by someone else, or by an earlier try whose answer was lost): what was
    // wanted has happened, so say that rather than an error.
    failed: ({ error }) => {
      if (!isApiRequestError(error) || !error.fromApi || error.status !== 404) return false;
      onRevoked();
      onClose();
      toast.info('This link had already been revoked');
      return true;
    },
    reread: onRevoked,
  });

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
        {screensKeepNote(held)} A screen that shows this link’s code keeps the dead code, and a push
        to it is refused, until its Wayfinding app names another link or none.
      </p>
      <WriteErrorNotice failure={failure} {...REVOKE_WORDS} repeatable onRetry={confirm} />
    </ConfirmDialog>
  );
}
