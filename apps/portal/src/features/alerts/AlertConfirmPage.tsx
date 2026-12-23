import { ALERT_CONFIRM_TTL_DAYS } from '@tinnox/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useDocumentTitle } from '../../shell/useDocumentTitle.ts';
import { Wordmark } from '../../shell/Wordmark.tsx';
import { consumeUrlFragment } from '../../lib/urlMarker.ts';
import { writeFailureOf, type SaveFailure, type WriteErrorWords } from '../../lib/writeFailure.ts';
import { Banner, Spinner, WriteErrorNotice } from '../../ui/index.ts';

type Outcome =
  | { readonly kind: 'checking' | 'confirmed' | 'invalid' }
  | { readonly kind: 'error'; readonly failure: SaveFailure };

/**
 * What the page says when the confirmation did not go through. Sending the link again is safe
 * after a lost answer too: a link that was used is answered as not valid any more, and the page
 * then says nothing more is needed.
 */
const CONFIRM_WORDS: WriteErrorWords = {
  refused: 'The address was not confirmed',
  unconfirmed: 'Turning on alerts could not be confirmed',
  reread: 'Try again: if the link was used already, the page says so, and nothing more is needed.',
};

/**
 * `/alerts/confirm#<token>` (docs/portal-v2/stage-c-alerts.md section 6): the link in the
 * confirmation e-mail. Shown without a session. The token is in the fragment, so it never
 * reaches a server log; the page posts it once and removes it from the address.
 *
 * Another link opened in the same tab (a second organisation's, or a newer e-mail's) changes only
 * the fragment, so the browser loads nothing: the page starts again for it by itself. The answer
 * to the link before goes to the body that is gone, so it never shows for the new one.
 */
export function AlertConfirmPage() {
  useDocumentTitle('Confirm alert e-mails');
  const [links, setLinks] = useState(1);
  useEffect(() => {
    const onHashChange = () => {
      if (window.location.hash.slice(1) !== '') setLinks((count) => count + 1);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
    };
  }, []);
  return <ConfirmLink key={links} />;
}

/** The page for one link: the one in the address when it is first shown. */
function ConfirmLink() {
  // The token as the address held it at the first render, for the first outcome only; the effect
  // below reads it again and takes it out of the address (consumeUrlFragment).
  const [hadToken] = useState(() => window.location.hash.slice(1) !== '');
  const [outcome, setOutcome] = useState<Outcome>({ kind: hadToken ? 'checking' : 'invalid' });
  // Null until the effect has taken the token out of the address.
  const token = useRef<string | null>(null);
  const started = useRef(false);
  const titleRef = useRef<HTMLHeadingElement>(null);

  const post = useCallback(() => {
    api.confirmAlertRecipient(token.current ?? '').then(
      () => {
        setOutcome({ kind: 'confirmed' });
      },
      (error: unknown) => {
        // 404: unknown, used or expired; 400: not a token at all.
        const invalid = isApiRequestError(error) && (error.status === 404 || error.status === 400);
        setOutcome(
          invalid ? { kind: 'invalid' } : { kind: 'error', failure: writeFailureOf(error) },
        );
      },
    );
  }, []);

  useEffect(() => {
    // StrictMode runs this twice and only the first run finds the token in the address, so the
    // value is kept in the ref. Posted once: a second post of a used link is "not valid".
    token.current ??= consumeUrlFragment();
    if (started.current || token.current === '') return;
    started.current = true;
    post();
  }, [post]);

  return (
    <main className="tx-screen">
      <div className="tx-screen__card">
        <Wordmark size="lg" />
        <h1 ref={titleRef} tabIndex={-1} className="tx-screen__title">
          Alert e-mails
        </h1>
        {outcome.kind === 'checking' && <Spinner size="lg" label="Confirming the address…" />}
        {outcome.kind === 'confirmed' && (
          <Banner tone="ok" live="polite" title="Alerts confirmed">
            <p>This address will now receive screen alerts.</p>
          </Banner>
        )}
        {outcome.kind === 'invalid' && (
          <Banner tone="warn" live="polite" title="This link is not valid any more">
            <p>
              A confirmation link works once, within {ALERT_CONFIRM_TTL_DAYS} days. If it was
              already used, nothing more is needed. Otherwise ask an Admin of the organisation to
              add the address again.
            </p>
          </Banner>
        )}
        {outcome.kind === 'error' && (
          <WriteErrorNotice
            failure={outcome.failure}
            {...CONFIRM_WORDS}
            repeatable
            onRetry={() => {
              // The pressed button goes: the title above takes the focus it had.
              titleRef.current?.focus();
              setOutcome({ kind: 'checking' });
              post();
            }}
          />
        )}
      </div>
    </main>
  );
}
