import type { ReactNode, Ref } from 'react';
import { isApiRequestError, isRoleRefusal } from '../api/client.ts';
import { Banner } from './Banner.tsx';
import { Button } from './Button.tsx';
import { RefreshCw } from './icons.ts';

export interface ErrorNoticeProps {
  /** Whatever was thrown. An API error shows its message, code, details and request reference. */
  readonly error: unknown;
  /** What did not happen: "The playlist could not be loaded". */
  readonly title?: string;
  /** Adds a "Try again" button, except after a refusal by role (trying again changes nothing). */
  readonly onRetry?: () => void;
  /** Adds a close button, for an error that is about one finished attempt. */
  readonly onDismiss?: () => void;
  readonly className?: string;
  /**
   * Said inside the alert after the error and its details: what the refusal means here (the
   * in-use note of a read-only organisation), so it is announced and seen with it.
   */
  readonly children?: ReactNode;
  /** The banner's element, for WriteErrorNotice to bring into view. */
  readonly ref?: Ref<HTMLDivElement>;
}

/** What support asks for, small and last, after the words for the person: the code and the request. */
export function ErrorReference({ error }: { readonly error: unknown }) {
  if (!isApiRequestError(error)) return null;
  return (
    <p className="tx-small tx-muted">
      Code <span className="tx-code">{error.code}</span>
      {error.requestId !== null && (
        <>
          {' · '}Request reference <span className="tx-mono">{error.requestId}</span>
        </>
      )}
    </p>
  );
}

/**
 * An error as an alert banner: the title, the message, and for an API error the field details,
 * then its code and the request reference (`ErrorReference`). Text only; nothing is rendered as HTML.
 * The portal v2 form of the M0 `ErrorNotice`.
 */
export function ErrorNotice({
  error,
  title,
  onRetry,
  onDismiss,
  className,
  children,
  ref,
}: ErrorNoticeProps) {
  const api = isApiRequestError(error) ? error : null;
  const message =
    api?.message ?? (error instanceof Error ? error.message : 'An unexpected error occurred.');
  return (
    <Banner
      ref={ref}
      tone="danger"
      live="assertive"
      title={title ?? 'The request did not succeed'}
      className={className}
      onDismiss={onDismiss}
      actions={
        onRetry === undefined || isRoleRefusal(error) ? undefined : (
          <Button size="sm" icon={RefreshCw} onClick={onRetry}>
            Try again
          </Button>
        )
      }
    >
      <p>{message}</p>
      {api !== null && api.details.length > 0 && (
        <ul>
          {api.details.map((detail, index) => (
            <li key={index}>
              {detail.path !== '' && <span className="tx-mono">{detail.path}: </span>}
              {detail.message}{' '}
              {detail.code !== undefined && <span className="tx-code">{detail.code}</span>}
            </li>
          ))}
        </ul>
      )}
      {children}
      <ErrorReference error={error} />
    </Banner>
  );
}
