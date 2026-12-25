import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { isApiRequestError, isRoleRefusal } from '../api/client.ts';
import {
  rereadOf,
  STALE_WORDS,
  type SaveFailure,
  type StaleWords,
  type WriteErrorWords,
} from '../lib/writeFailure.ts';
import { Banner } from './Banner.tsx';
import { Button } from './Button.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { ErrorNotice } from './ErrorNotice.tsx';
import { RefreshCw } from './icons.ts';

export type { WriteErrorWords };

export interface WriteErrorNoticeProps extends WriteErrorWords {
  /** The failure of the write: `form.failure` of useDraftSave, or `writeFailureOf(error)`. */
  readonly failure: SaveFailure | null;
  /**
   * Adds "Try again" to a refusal, except a refusal by role (trying again changes nothing). After
   * a lost answer only with `repeatable`.
   */
  readonly onRetry?: () => void;
  /**
   * The write may be sent again after a lost answer without changing anything twice (a used
   * confirmation link answers that it is not valid any more). Without it a lost answer offers no
   * "Try again": the change may already be on the server.
   */
  readonly repeatable?: boolean;
  /**
   * Shows a refusal in a form of its own (an in-use refusal with the list of what uses the
   * object); null falls back to the standard notice. Only a refusal: a lost answer is always said
   * the one way.
   */
  readonly renderRefusal?: (error: unknown) => ReactNode;
  /**
   * After a 409 `stale` (D24): loads the current version, dropping the draft once it has loaded
   * (`reloadCurrent` of useDraftSave; a read that fails leaves the draft and this notice). The
   * notice offers it behind a confirmation, since the person's changes go.
   * Without it the notice only says what happened.
   */
  readonly onReload?: () => void;
  /** Adds a close button. */
  readonly onDismiss?: () => void;
  /**
   * The write ran by itself while the person did something else (a file of the upload queue): its
   * failure is announced, but what they are reading or pressing does not scroll away from them.
   */
  readonly background?: boolean;
  readonly className?: string;
}

/** The errors already brought into view, so a tab opened again does not scroll to an old one. */
const broughtIntoView = new WeakSet<object>();

/**
 * The notice of a write that did not go through (SCR-11, UTX-04; adoption plan step 41a). A
 * refusal is shown as `ErrorNotice` shows it, under `refused`: the message, the code, the field
 * details and the request reference. A lost answer (a network error, a 5xx, 500
 * `commit_outcome_unknown`) is not a refusal: the server may have made the change, so the notice
 * says it could not be confirmed, says what the page read again, and offers no blind "Try again".
 * A 409 `stale` (step 41c, D24) is its own state: the document was saved after the version the
 * save named (by someone else, from another tab, or by a save of the person's own whose answer
 * was lost), the draft is kept, and the notice offers the current version (`onReload`), never
 * "Try again", which would be refused the same way.
 *
 * A new failure scrolls the notice into view, clear of the sticky page header (shell.css), since
 * Save is in that header or at a form's end and the notice may be a screen away. Focus stays
 * where it is: the notice is an alert, so it is read without it.
 *
 * Every portal write shows its failure here (lint: tinnox/write-error-notice).
 */
export function WriteErrorNotice({
  failure,
  refused,
  unconfirmed,
  reread,
  onRetry,
  repeatable = false,
  renderRefusal,
  stale,
  onReload,
  onDismiss,
  background = false,
  className,
}: WriteErrorNoticeProps) {
  const ref = useRef<HTMLDivElement>(null);
  const error = failure?.error ?? null;
  useEffect(() => {
    if (background || typeof error !== 'object' || error === null) return;
    if (broughtIntoView.has(error)) return;
    broughtIntoView.add(error);
    ref.current?.scrollIntoView({ block: 'nearest' });
  }, [error, background]);

  if (failure === null) return null;
  if (failure.kind === 'stale') {
    return (
      <StaleNotice
        ref={ref}
        words={stale ?? STALE_WORDS}
        error={error}
        onReload={onReload}
        onDismiss={onDismiss}
        className={className}
      />
    );
  }
  if (failure.kind === 'refused') {
    const own = renderRefusal?.(error) ?? null;
    if (own !== null) return <div ref={ref}>{own}</div>;
    return (
      <ErrorNotice
        ref={ref}
        error={error}
        title={refused}
        onRetry={onRetry}
        onDismiss={onDismiss}
        className={className}
      />
    );
  }
  const api = isApiRequestError(error) ? error : null;
  return (
    <Banner
      ref={ref}
      tone="danger"
      live="assertive"
      title={unconfirmed}
      className={className}
      onDismiss={onDismiss}
      actions={
        !repeatable || onRetry === undefined || isRoleRefusal(error) ? undefined : (
          <Button size="sm" icon={RefreshCw} onClick={onRetry}>
            Try again
          </Button>
        )
      }
    >
      <p>
        The server did not confirm it, so the change may or may not have been made.{' '}
        {rereadOf({ refused, unconfirmed, reread }, error)}{' '}
        {api !== null && <span className="tx-code">{api.code}</span>}
      </p>
      {api !== null && api.requestId !== null && (
        <p className="tx-small tx-muted">
          Request reference <span className="tx-mono">{api.requestId}</span>
        </p>
      )}
    </Banner>
  );
}

interface StaleNoticeProps {
  readonly ref: Ref<HTMLDivElement>;
  readonly words: StaleWords;
  readonly error: unknown;
  readonly onReload: (() => void) | undefined;
  readonly onDismiss: (() => void) | undefined;
  readonly className: string | undefined;
}

/**
 * The notice of a 409 `stale`: what happened, what it means for the draft, and the one way on, to
 * load the current version, asked first because the draft is discarded. Keeping the draft to copy
 * from is the other choice: the person dismisses the notice, or leaves it, and saves are refused
 * until they load the current version.
 */
function StaleNotice({ ref, words, error, onReload, onDismiss, className }: StaleNoticeProps) {
  const [confirming, setConfirming] = useState(false);
  const api = isApiRequestError(error) ? error : null;
  return (
    <>
      <Banner
        ref={ref}
        tone="warn"
        live="assertive"
        title={words.title}
        className={className}
        onDismiss={onDismiss}
        actions={
          onReload === undefined ? undefined : (
            <Button
              size="sm"
              icon={RefreshCw}
              onClick={() => {
                setConfirming(true);
              }}
            >
              Load the current version
            </Button>
          )
        }
      >
        <p>
          {words.detail} {api !== null && <span className="tx-code">{api.code}</span>}
        </p>
        {api !== null && api.requestId !== null && (
          <p className="tx-small tx-muted">
            Request reference <span className="tx-mono">{api.requestId}</span>
          </p>
        )}
      </Banner>
      {/* Beside the banner, not in it: the banner is an alert region. */}
      {onReload !== undefined && (
        <ConfirmDialog
          open={confirming}
          title="Load the current version?"
          confirmLabel="Discard my changes and load it"
          cancelLabel="Keep my changes"
          tone="danger"
          // The notice goes with the draft it was about, its button with it: focus then goes to
          // the page's main landmark.
          returnFocus={() => null}
          testId="stale-reload-dialog"
          onConfirm={() => {
            setConfirming(false);
            onReload();
          }}
          onCancel={() => {
            setConfirming(false);
          }}
        >
          <p>
            Your unsaved changes are discarded, and the page shows what is saved now, with every
            change saved since the version you were editing. You can then make your changes again.
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}
