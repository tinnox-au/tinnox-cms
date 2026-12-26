import { useState, type ReactNode } from 'react';
import { ConfirmDialog } from '../../ui/index.ts';

export interface AskBeforeDiscard {
  /** In place of `onClose` for Cancel, the close button, Escape and a press beside the window. */
  readonly requestClose: () => void;
  /** The question is open, over the form's window. */
  readonly asking: boolean;
  /** The question's own window: render it beside the form's. */
  readonly question: ReactNode;
}

/**
 * "Discard what you entered?", asked before a window with a long form is closed with something
 * entered in it (Michael, 24 December 2026: the Wayfinding app form, the closure form and the
 * place list). The portal's windows otherwise close at once, since most hold what costs little to
 * type again; the shared window is not changed. Nothing is asked after a save: that closes by
 * `onClose`.
 */
export function useAskBeforeDiscard({
  entered,
  onClose,
  lost,
  testId,
}: {
  /** Whether closing would lose anything. */
  readonly entered: boolean;
  /** Closes the form's window. */
  readonly onClose: () => void;
  /** What is lost, in a sentence. */
  readonly lost: string;
  /** `data-testid` of the question's window. */
  readonly testId: string;
}): AskBeforeDiscard {
  const [asking, setAsking] = useState(false);
  const requestClose = () => {
    if (entered) setAsking(true);
    else onClose();
  };
  const question = (
    <ConfirmDialog
      open={asking}
      title="Discard what you entered?"
      confirmLabel="Discard"
      cancelLabel="Keep editing"
      tone="danger"
      // Back to where the member was in the form; after "Discard" both windows have gone, and
      // the form's own window returns focus to what opened it.
      returnFocus="opener"
      testId={testId}
      onConfirm={() => {
        setAsking(false);
        onClose();
      }}
      onCancel={() => {
        setAsking(false);
      }}
    >
      <p>{lost}</p>
    </ConfirmDialog>
  );
  return { requestClose, asking, question };
}
