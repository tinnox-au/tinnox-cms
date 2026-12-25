import { ConfirmDialog } from '../ui/index.ts';

/**
 * "Leave without saving?", the question DraftLeaveGuard asks before a navigation or a sign-out
 * leaves a page whose drafts have unsaved changes or a save that has not answered (FCX-04). It
 * says which, since a save that is still on its way can still fail, and names a sign-out.
 */
export function LeaveDialog({
  open,
  objectName,
  saving,
  signingOut,
  onConfirm,
  onCancel,
}: {
  readonly open: boolean;
  readonly objectName: string | null;
  readonly saving: boolean;
  readonly signingOut: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  const now = signingOut ? 'sign out' : 'leave';
  const lost = signingOut ? now : 'leave this page';
  return (
    <ConfirmDialog
      open={open}
      returnFocus="opener"
      title={signingOut ? 'Sign out without saving?' : 'Leave without saving?'}
      confirmLabel={`${signingOut ? 'Sign out' : 'Leave'} and discard changes`}
      cancelLabel="Stay on this page"
      tone="danger"
      testId="leave-dialog"
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      {saving ? (
        <p>
          {objectName === null ? (
            'Your changes are still being saved.'
          ) : (
            <>
              The changes to <strong className="tx-break">“{objectName}”</strong> are still being
              saved.
            </>
          )}{' '}
          If you {now} now and the save fails, they will be lost.
        </p>
      ) : objectName === null ? (
        <p>Your changes are not saved. They will be lost if you {lost}.</p>
      ) : (
        <p>
          The changes to <strong className="tx-break">“{objectName}”</strong> are not saved. They
          will be lost if you {lost}.
        </p>
      )}
    </ConfirmDialog>
  );
}
