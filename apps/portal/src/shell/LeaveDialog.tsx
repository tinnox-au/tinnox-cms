import { ConfirmDialog } from '../ui/index.ts';

/**
 * "Leave without saving?", the question DraftLeaveGuard asks before a navigation or a sign-out
 * leaves a page whose drafts have unsaved changes or a save that has not answered (FCX-04). It
 * says which, since a save that is still on its way can still fail.
 */
export function LeaveDialog({
  open,
  objectName,
  saving,
  onConfirm,
  onCancel,
}: {
  readonly open: boolean;
  readonly objectName: string | null;
  readonly saving: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  return (
    <ConfirmDialog
      open={open}
      returnFocus="opener"
      title="Leave without saving?"
      confirmLabel="Leave and discard changes"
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
          If you leave now and the save fails, they will be lost.
        </p>
      ) : objectName === null ? (
        <p>Your changes are not saved. They will be lost if you leave this page.</p>
      ) : (
        <p>
          The changes to <strong className="tx-break">“{objectName}”</strong> are not saved. They
          will be lost if you leave this page.
        </p>
      )}
    </ConfirmDialog>
  );
}
