import type { ReactNode } from 'react';
import { Button } from './Button.tsx';
import { Dialog, type ReturnFocus } from './Dialog.tsx';

export interface ConfirmDialogProps {
  readonly open: boolean;
  /** A question that names the action: "Delete this file?". */
  readonly title: string;
  /** Names the object and says what will happen, including what cannot be undone. */
  readonly children: ReactNode;
  /** The id of what in `children` is read out with the title. */
  readonly describedBy?: string;
  /** The verb and the object: "Delete file", "Revoke player". */
  readonly confirmLabel: string;
  readonly cancelLabel?: string;
  /** Another way to say yes, between the two: `<testId>-other`. */
  readonly other?: { readonly label: string; readonly onChoose: () => void } | undefined;
  /** `danger` fills the confirming button red. */
  readonly tone?: 'default' | 'danger';
  /** The action is running: both buttons hold, and the dialog cannot be dismissed. */
  readonly busy?: boolean;
  /** What the dialog says is still being read: the confirming button waits, Cancel does not. */
  readonly waiting?: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  /** `data-testid` of the dialog; the buttons get `<testId>-cancel` and `<testId>-confirm`. */
  readonly testId?: string;
  /**
   * Passed to `Dialog`: where focus goes when the opener is gone after the action (EAX-14).
   * Required, so every dialog decides: a dialog that removes a row passes the finder of
   * `useRowFocusReturn` (the next row, else the previous, else the page's primary action);
   * one that removes nothing the opener sits in passes `'opener'`.
   */
  readonly returnFocus: ReturnFocus;
}

/**
 * Asks before an action that is destructive or hard to undo. Focus starts on Cancel, so
 * Enter never confirms by accident, and the confirming button is never the default.
 */
export function ConfirmDialog({
  open,
  title,
  children,
  describedBy,
  confirmLabel,
  cancelLabel = 'Cancel',
  other,
  tone = 'default',
  busy = false,
  waiting = false,
  onConfirm,
  onCancel,
  testId,
  returnFocus,
}: ConfirmDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={title}
      describedBy={describedBy}
      busy={busy}
      testId={testId}
      returnFocus={returnFocus}
      footer={
        <>
          <Button
            variant="secondary"
            onClick={onCancel}
            aria-disabled={busy || undefined}
            data-autofocus
            data-testid={testId === undefined ? undefined : `${testId}-cancel`}
          >
            {cancelLabel}
          </Button>
          {other !== undefined && (
            <Button
              onClick={other.onChoose}
              aria-disabled={busy || waiting || undefined}
              data-testid={testId === undefined ? undefined : `${testId}-other`}
            >
              {other.label}
            </Button>
          )}
          <Button
            variant={tone === 'danger' ? 'danger-solid' : 'primary'}
            onClick={onConfirm}
            busy={busy}
            aria-disabled={waiting || undefined}
            data-testid={testId === undefined ? undefined : `${testId}-confirm`}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
    </Dialog>
  );
}
