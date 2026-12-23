import {
  normalisePairingCode,
  type DisplayDto,
  type PairingClaimResponse,
} from '@tinnox/contracts';
import { useCallback, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { isApiRequestError } from '../../../api/client.ts';
import { api } from '../../../api/index.ts';
import { useLoad } from '../../../hooks/useLoad.ts';
import { formatTimestamp } from '../../../lib/format.ts';
import {
  PAIRING_CODE_FORMAT_PROBLEM,
  formatPairingCodeInput,
  localPlayerAddress,
  minutesLabel,
  pairingCodeMinutes,
  pairingRefusalAdvice,
} from '../../../lib/screenWizard.ts';
import { useCan, useCanAtMount, useSession } from '../../../session/AuthenticatedSession.tsx';
import { ArrowLeft, ArrowRight, ExternalLink, KeyRound } from '../../../ui/icons.ts';
import { PAIRING_WORDS } from '../../../lib/screenDetail.ts';
import { refusalOf } from '../../../lib/writeFailure.ts';
import { Banner, Button, Field, Icon, TextInput, WriteErrorNotice } from '../../../ui/index.ts';
import { ScreenStatusPill } from '../../shared/index.ts';
import { StepFooter, StepPanel } from './StepPanel.tsx';
import type { PairingForm } from './useWizardDrafts.ts';
import './wizard.css';

/** How often the screen's status is read while the wizard waits for the player's report. */
const STATUS_POLL_MS = 3000;

export interface PairStepProps {
  readonly display: DisplayDto;
  /**
   * The code as typed and its claim. Both live in the wizard, so a claim still on its way when
   * this step comes back keeps the form read-only (FCX-03).
   */
  readonly form: PairingForm;
  /** A code was accepted for this screen during this visit to the wizard. */
  readonly claimed: boolean;
  /** The answer of the last claim that went through, kept by the wizard. */
  readonly claim: PairingClaimResponse | null;
  readonly focusHeading: boolean;
  readonly onBack: () => void;
  readonly onNext: () => void;
}

/** What the player last reported, read again every few seconds while the step is open. */
function PlayerStatus({ displayId }: { readonly displayId: string }) {
  const load = useCallback(
    (signal: AbortSignal) => api.getDisplayStatus(displayId, signal),
    [displayId],
  );
  const { state } = useLoad(load, STATUS_POLL_MS);
  return (
    <div className="tx-screen-wizard__player" data-testid="screen-wizard-player-status">
      <div className="tx-screen-wizard__player-text">
        <span className="tx-strong">Player status</span>
        <span className="tx-small tx-muted">
          Read every few seconds. Once the player has its credential it reports here.
        </span>
      </div>
      {state.status === 'error' ? (
        <span className="tx-small tx-muted">
          The status could not be read{' '}
          <span className="tx-code">
            {isApiRequestError(state.error) ? state.error.code : 'unknown_error'}
          </span>
        </span>
      ) : (
        <ScreenStatusPill
          view={state.status === 'ready' ? state.data : null}
          loading={state.status === 'loading'}
          fetchedAt={state.status === 'ready' ? state.fetchedAt : undefined}
          testId="screen-wizard-status"
        />
      )}
    </div>
  );
}

/**
 * Step 2: pair the screen's player. The player shows a one-time code; the operator types it
 * here and the server ties the player to this screen (`POST /api/displays/:id/pairing`).
 * The M0 messages for a malformed code and for each refusal stay. "Skip for now" is allowed:
 * the screen exists and can be paired later from its page. Without `screen.pair` (which goes
 * with `screen.setup`, the page's own key, today) there is no form and "Skip for now" is the
 * only way on.
 */
export function PairStep({
  display,
  form,
  claimed,
  claim,
  focusHeading,
  onBack,
  onNext,
}: PairStepProps) {
  const { limits } = useSession();
  // Kept once given: a refusal by the licence takes the key away, and must not take the typed code
  // and its message with it (DisplayWizardPage). Given back when the licence is renewed.
  const canPairNow = useCan('screen.pair');
  const canPair = useCanAtMount('screen.pair') || canPairNow;
  const code = form.draft;
  const busy = form.pending;
  const refusal = refusalOf(form.failure);
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  const [accepted, setAccepted] = useState<{ readonly replaced: boolean } | null>(null);
  /** After a code was accepted the form folds away until the operator asks for it. */
  const [showForm, setShowForm] = useState(!claimed);

  // A claim that went through while the step is shown says so here, and the form folds away.
  const [shownClaim, setShownClaim] = useState(claim);
  if (claim !== shownClaim) {
    setShownClaim(claim);
    if (claim !== null) {
      setAccepted({ replaced: claim.replacedRegistrationId !== null });
      setShowForm(false);
    }
  }

  const inputRef = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (caret.current === null || input === null || document.activeElement !== input) return;
    input.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [code]);

  const minutes = pairingCodeMinutes(limits.pairingCodeTtlSeconds);
  const playerAddress = localPlayerAddress(window.location.hostname);
  const hasPlayer = display.player !== null;
  const paired = claimed || hasPlayer;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canPair || busy) return;
    form.dismissFailure();
    setAccepted(null);
    const normalised = normalisePairingCode(code);
    if (normalised === null) {
      setFieldError(PAIRING_CODE_FORMAT_PROBLEM);
      inputRef.current?.focus();
      return;
    }
    setFieldError(undefined);
    form.submit(normalised);
  };

  const advice = isApiRequestError(refusal) ? pairingRefusalAdvice(refusal.code, minutes) : null;

  return (
    <>
      <StepPanel
        step="pair"
        title="Pair the player"
        description={`The screen “${display.name}” is created. Now connect the player that drives it.`}
        focusHeading={focusHeading}
        narrow
      >
        <ol className="tx-screen-wizard__howto" aria-label="How to pair">
          <li>
            <span className="tx-screen-wizard__howto-text">
              <span className="tx-strong">Open the player on the screen’s device</span>
              {playerAddress !== null ? (
                <span className="tx-small tx-muted">
                  On this development machine the browser player runs at{' '}
                  <a
                    className="tx-screen-wizard__address"
                    href={playerAddress}
                    target="_blank"
                    rel="noreferrer"
                    data-testid="screen-wizard-player-link"
                  >
                    {playerAddress}
                    <Icon icon={ExternalLink} size={14} label="opens in a new tab" />
                  </a>
                </span>
              ) : (
                <span className="tx-small tx-muted">
                  Start the TINNOX player in a browser on the device that drives the screen.
                </span>
              )}
            </span>
          </li>
          <li>
            <span className="tx-screen-wizard__howto-text">
              <span className="tx-strong">Read the code it shows</span>
              <span className="tx-small tx-muted">
                Eight letters or digits, for example ABCD-2345. A code works once and lasts{' '}
                {minutesLabel(minutes)}.
              </span>
            </span>
          </li>
          <li>
            <span className="tx-screen-wizard__howto-text">
              <span className="tx-strong">Enter it here</span>
              <span className="tx-small tx-muted">
                The player collects its credential the next time it checks in.
              </span>
            </span>
          </li>
        </ol>

        {accepted !== null && (
          <Banner tone="ok" live="polite" title="Code accepted">
            The player collects its credential the next time it checks in, usually within a few
            seconds. {accepted.replaced && 'The previous player credential was revoked. '}
            The status below shows the player once it sends its first report.
          </Banner>
        )}
        {accepted === null && hasPlayer && display.player !== null && (
          <Banner tone="info" title="A player is paired with this screen">
            It has held a credential since {formatTimestamp(display.player.registeredAt)}. Pairing
            another player replaces it and revokes the current credential.
          </Banner>
        )}

        {paired && <PlayerStatus displayId={display.id} />}

        {!canPair ? null : showForm ? (
          <form
            noValidate
            onSubmit={submit}
            className="tx-screen-wizard__pair-form"
            data-testid="screen-wizard-pair-form"
          >
            <div className="tx-screen-wizard__pair-row">
              <Field
                label="Pairing code shown on the player"
                error={fieldError}
                hint="Upper or lower case; the dash is added for you."
              >
                {(control) => (
                  <TextInput
                    {...control}
                    ref={inputRef}
                    mono
                    className="tx-screen-wizard__code"
                    value={code}
                    readOnly={form.locked}
                    placeholder="ABCD-2345"
                    maxLength={32}
                    autoComplete="off"
                    autoCapitalize="characters"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="go"
                    data-testid="screen-wizard-code"
                    onChange={(event) => {
                      const edit = formatPairingCodeInput(
                        event.target.value,
                        event.target.selectionStart ?? event.target.value.length,
                      );
                      // Refused while the claim is on its way.
                      if (!form.edit(edit.text)) return;
                      caret.current = edit.caret;
                      setFieldError(undefined);
                    }}
                  />
                )}
              </Field>
              <Button
                type="submit"
                variant={hasPlayer || claimed ? 'secondary' : 'primary'}
                size="lg"
                icon={KeyRound}
                busy={busy}
                data-testid="screen-wizard-pair-submit"
              >
                Pair player
              </Button>
            </div>
            {form.failure !== null && (
              <div className="tx-stack tx-stack--tight">
                <WriteErrorNotice failure={form.failure} {...PAIRING_WORDS} />
                {advice !== null && (
                  <p className="tx-small" data-testid="screen-wizard-pair-advice">
                    {advice}
                  </p>
                )}
              </div>
            )}
          </form>
        ) : (
          <div>
            <Button
              variant="ghost"
              size="sm"
              icon={KeyRound}
              onClick={() => {
                setShowForm(true);
                setAccepted(null);
              }}
              data-testid="screen-wizard-pair-again"
            >
              Enter a different code
            </Button>
          </div>
        )}
      </StepPanel>

      <StepFooter
        start={
          <Button
            variant="ghost"
            icon={ArrowLeft}
            onClick={onBack}
            data-testid="screen-wizard-pair-back"
          >
            Back
          </Button>
        }
      >
        {paired && canPair ? (
          <Button
            variant="primary"
            size="lg"
            trailingIcon={ArrowRight}
            onClick={onNext}
            data-testid="screen-wizard-pair-next"
          >
            Continue
          </Button>
        ) : (
          <Button
            variant="secondary"
            size="lg"
            trailingIcon={ArrowRight}
            onClick={onNext}
            data-testid="screen-wizard-pair-skip"
          >
            Skip for now
          </Button>
        )}
      </StepFooter>
    </>
  );
}
