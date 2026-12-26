import { LICENCE_CONFIRM_LINK_DAYS } from '@tinnox/contracts';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useDocumentTitle } from '../../shell/useDocumentTitle.ts';
import { Wordmark } from '../../shell/Wordmark.tsx';
import { consumeUrlFragment } from '../../lib/urlMarker.ts';
import { writeFailureOf, type SaveFailure, type WriteErrorWords } from '../../lib/writeFailure.ts';
import { Banner, Button, WriteErrorNotice } from '../../ui/index.ts';

/** `ready`: the token is held and the button waits for a press; `sending`: the post is out. */
type Outcome =
  | { readonly kind: 'ready' | 'sending' | 'confirmed' | 'invalid' }
  | { readonly kind: 'error'; readonly failure: SaveFailure };

// The page's words are final (item 45, decision 23, 2026-12-22). They follow the alert
// confirmation page (features/alerts/AlertConfirmPage.tsx), whose title "This link is not valid
// any more" (docs/portal-v2/stage-c-alerts.md) this page reuses. The button's label, "Confirm this
// address", is Michael's (2026-12-21).

/**
 * What the page says when the confirmation did not go through. Sending the link again is safe
 * after a lost answer too: a link that was used is answered as not valid any more, and the page
 * then says nothing more is needed.
 */
const CONFIRM_WORDS: WriteErrorWords = {
  refused: 'The address was not confirmed',
  unconfirmed: 'Turning on licence notices could not be confirmed',
  reread: 'Try again: if the link was used already, the page says so, and nothing more is needed.',
};

/**
 * `/licence/confirm#<token>` (docs/licence-email-phase-design.md sections 3.2 and 6.6): the link
 * in a licence contact's confirmation e-mail. Shown without a session. The token is in the
 * fragment, so it never reaches a server log; as the alert confirmation page does
 * (features/alerts/AlertConfirmPage.tsx), the page takes it out of the address on load and posts
 * it only on a press of "Confirm this address" (decided by Michael, 2026-12-21), so a mail
 * scanner that opens the link confirms nothing. A reload before the press finds no token: the page
 * then says the link is not valid any more, which is true of the address, since the token is gone
 * from it, and tells a reader who has not confirmed to open the e-mailed link again (decision 23,
 * point 3).
 *
 * Another link opened in the same tab (a second organisation's, or a newer e-mail's) changes only
 * the fragment, so the browser loads nothing: the page starts again for it by itself.
 */
export function LicenceConfirmPage() {
  useDocumentTitle('Confirm licence notices');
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
  const [outcome, setOutcome] = useState<Outcome>({ kind: hadToken ? 'ready' : 'invalid' });
  // Null until the effect has taken the token out of the address.
  const token = useRef<string | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const answerRef = useRef<HTMLDivElement>(null);
  const pending = outcome.kind === 'ready' || outcome.kind === 'sending';

  // The pressed button goes when the answer comes. The answer takes the focus, so a screen reader
  // reads it; a failed post is an alert, read by itself, and the title above it takes the focus.
  // Without a token nobody pressed anything, and the focus is left alone.
  useLayoutEffect(() => {
    if (hadToken && !pending) (answerRef.current ?? titleRef.current)?.focus();
  }, [hadToken, pending]);

  const post = () => {
    setOutcome({ kind: 'sending' });
    api.confirmLicenceContact(token.current ?? '').then(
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
  };

  useEffect(() => {
    // StrictMode runs this twice and only the first run finds the token in the address, so the
    // value is kept in the ref. Nothing is posted here: only the button posts.
    token.current ??= consumeUrlFragment();
  }, []);

  return (
    <main className="tx-screen">
      <div className="tx-screen__card">
        <Wordmark size="lg" />
        <h1 ref={titleRef} tabIndex={-1} className="tx-screen__title">
          Licence notices
        </h1>
        {pending && (
          <>
            <p className="tx-screen__text">
              Confirm that this address receives TINNOX CMS licence notices.
            </p>
            <Button
              variant="primary"
              size="lg"
              block
              className="tx-screen__action"
              busy={outcome.kind === 'sending'}
              onClick={post}
            >
              Confirm this address
            </Button>
          </>
        )}
        {outcome.kind === 'confirmed' && (
          <Banner ref={answerRef} tabIndex={-1} tone="ok" live="polite" title="Address confirmed">
            <p>This address will now receive TINNOX CMS licence notices.</p>
          </Banner>
        )}
        {outcome.kind === 'invalid' && (
          <Banner
            ref={answerRef}
            tabIndex={-1}
            tone="warn"
            live="polite"
            title="This link is not valid any more"
          >
            <p>
              A confirmation link works once, within {LICENCE_CONFIRM_LINK_DAYS} days. If it was
              already used, nothing more is needed. If you have not confirmed yet, open the link in
              the e-mail again. If a newer confirmation e-mail has reached this address, use the
              link in that one.
            </p>
          </Banner>
        )}
        {outcome.kind === 'error' && (
          <WriteErrorNotice
            failure={outcome.failure}
            {...CONFIRM_WORDS}
            repeatable
            onRetry={post}
          />
        )}
      </div>
    </main>
  );
}
