import { useState } from 'react';
import { useOpening } from '../../hooks/useOpening.ts';
import { writeFailureOf, type SaveFailure } from '../../lib/writeFailure.ts';

export interface ConfirmedActionOptions<T, A> {
  /**
   * Sends the one request of the press. Undefined when there is nothing to send for this
   * target: the press then does nothing.
   */
  readonly run: (target: T) => Promise<A> | undefined;
  /** The server did it. The dialog is still open: close it here, then say what the page says. */
  readonly done: (answer: A, target: T) => void;
  /**
   * A failure the dialog deals with itself instead of showing it (another change came first, or
   * it was done already): true when it did. Without it every failure is shown.
   */
  readonly failed?: (failure: SaveFailure) => boolean;
  /** The answer was lost (SCR-11): reads again what the server may or may not have changed. */
  readonly reread: () => void;
}

export interface ConfirmedAction<T> {
  /** The target as it was when the dialog opened; it stays while the dialog fades out. */
  readonly shown: T | null;
  /** The request is on its way: the dialog holds, and a second press does nothing. */
  readonly busy: boolean;
  /** Why the last press of this opening did not go through, for `WriteErrorNotice`. */
  readonly failure: SaveFailure | null;
  /** The confirming button's press. */
  readonly confirm: () => void;
}

/**
 * One press that changes the server, behind a `ConfirmDialog` (delete a map, withdraw it, revoke
 * a link, delete a Wayfinding app): the target held for the opening, the request with its busy
 * state, and its failure as a refusal or a lost answer. `target` is null while the dialog is
 * closed. Each opening starts from its target with no failure of the time before, and nothing
 * resets in the middle of one. The writes themselves are named in the dialogs, where the lint
 * that lists them looks (`ACTIONS_WITHOUT_A_DRAFT`).
 */
export function useConfirmedAction<T, A>(
  target: T | null,
  { run, done, failed, reread }: ConfirmedActionOptions<T, A>,
): ConfirmedAction<T> {
  const [shown, setShown] = useState(target);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<SaveFailure | null>(null);
  const opening = useOpening(target !== null);
  const [seen, setSeen] = useState(opening);
  if (seen !== opening) {
    setSeen(opening);
    setShown(target);
    setFailure(null);
    setBusy(false);
  }

  const confirm = () => {
    if (busy || shown === null) return;
    const sent = run(shown);
    if (sent === undefined) return;
    setBusy(true);
    setFailure(null);
    sent.then(
      (answer) => {
        setBusy(false);
        done(answer, shown);
      },
      (reason: unknown) => {
        setBusy(false);
        const next = writeFailureOf(reason);
        if (failed?.(next) === true) return;
        setFailure(next);
        if (next.kind === 'unconfirmed') reread();
      },
    );
  };

  return { shown, busy, failure, confirm };
}
