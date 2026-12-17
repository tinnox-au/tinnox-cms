import {
  formatPairingCode,
  normalisePairingCode,
  type DisplayDto,
  type PairingClaimResponse,
} from '@tinnox/contracts';
import { useState, type FormEvent } from 'react';
import { formatTimestamp } from '../../../lib/format.ts';
import {
  endPairingWords,
  PAIRING_CODE_PROBLEM,
  PAIRING_WORDS,
  pairingAcceptedText,
  pairingHelp,
  pairingHint,
  pairingStateText,
  pairingTtlMinutes,
  revokeWords,
} from '../../../lib/screenDetail.ts';
import { useSession } from '../../../session/AuthenticatedSession.tsx';
import { KeyRound, Unlink } from '../../../ui/icons.ts';
import { refusalOf } from '../../../lib/writeFailure.ts';
import {
  Banner,
  Button,
  Field,
  StatusPill,
  TextInput,
  WriteErrorNotice,
} from '../../../ui/index.ts';
import { ReadOnlyNote } from '../../shared/ReadOnlyNote.tsx';
import { apiErrorCode } from './errors.ts';
import type { RevokeState } from './types.ts';
import type { PairingForm } from './useScreenDrafts.ts';

export interface PairingTabProps {
  readonly display: DisplayDto;
  /**
   * The code as typed and its claim, kept by the page: a claim still on its way when the tab
   * comes back keeps the form read-only (FCX-03).
   */
  readonly form: PairingForm;
  /** The answer of the last claim that went through, kept by the page (it reads the screen again). */
  readonly claim: PairingClaimResponse | null;
  /** Opens the confirmation to revoke the player or, with none paired, cancel a pending pairing. */
  readonly onRevoke: () => void;
  /** The revocation started from this tab, while its outcome is shown. */
  readonly revoke: RevokeState | null;
  readonly onDismissRevoke: () => void;
  /**
   * The member may not pair (`screen.pair` as an add: the role lacks it, or the organisation is
   * read-only): no code form.
   */
  readonly readOnly: boolean;
  /**
   * The member may revoke the player or cancel a pending pairing (`screen.pair` as a removal,
   * which a read-only organisation may still make). Without it only the player's state is shown.
   */
  readonly canRevoke: boolean;
}

/**
 * Pair a player with the code it shows, replace the paired player, or revoke it (as M0).
 * With no player paired, the last action cancels a code accepted but not yet collected.
 */
export function PairingTab({
  display,
  form,
  claim,
  onRevoke,
  revoke,
  onDismissRevoke,
  readOnly,
  canRevoke,
}: PairingTabProps) {
  const { limits } = useSession();
  const ttlMinutes = pairingTtlMinutes(limits.pairingCodeTtlSeconds);
  const code = form.draft;
  const busy = form.pending;
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  const [claimed, setClaimed] = useState<{ replaced: boolean } | null>(null);
  const paired = display.player !== null;
  const endPairing = endPairingWords(paired);

  // A claim that went through while the tab is shown says so here; the banner is the tab's.
  const [shownClaim, setShownClaim] = useState(claim);
  if (claim !== shownClaim) {
    setShownClaim(claim);
    if (claim !== null) setClaimed({ replaced: claim.replacedRegistrationId !== null });
  }

  // A revocation that went through also cancelled the code accepted here, so the banner
  // that says its player is about to collect a credential no longer holds.
  if (claimed !== null && revoke !== null && revoke.result !== null) setClaimed(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    // One request about the player at a time: not while a revocation is on its way either.
    if (readOnly || busy || revoke?.busy === true) return;
    setClaimed(null);
    form.dismissFailure();
    onDismissRevoke();
    const normalised = normalisePairingCode(code);
    if (normalised === null) {
      setFieldError(PAIRING_CODE_PROBLEM);
      return;
    }
    setFieldError(undefined);
    form.submit(normalised);
  };

  const preview = normalisePairingCode(code);
  const help = pairingHelp(apiErrorCode(refusalOf(form.failure)), ttlMinutes);

  return (
    <div className="tx-screen-detail-pairing" data-testid="screen-detail-pairing">
      {readOnly && <ReadOnlyNote>Editors pair and revoke players.</ReadOnlyNote>}
      <section className="tx-screen-detail-section" aria-labelledby="screen-detail-player-title">
        <h3 id="screen-detail-player-title" className="tx-screen-detail-caption">
          Player
        </h3>
        <p className="tx-screen-detail-pairing__state">
          <StatusPill tone="neutral">{paired ? 'Paired' : 'Not paired'}</StatusPill>
        </p>
        <p data-testid="screen-detail-pairing-state">
          {pairingStateText(
            display.player === null ? null : formatTimestamp(display.player.registeredAt),
          )}
        </p>
      </section>

      {!readOnly && (
        <section className="tx-screen-detail-section" aria-labelledby="screen-detail-pair-title">
          <h3 id="screen-detail-pair-title" className="tx-screen-detail-caption">
            {paired ? 'Pair a different player' : 'Pair a player'}
          </h3>
          <form
            className="tx-screen-detail-pairform"
            noValidate
            onSubmit={submit}
            aria-labelledby="screen-detail-pair-title"
          >
            <Field
              label="Pairing code shown on the player"
              error={fieldError}
              hint={pairingHint(ttlMinutes)}
            >
              {(control) => (
                <TextInput
                  {...control}
                  mono
                  width="sm"
                  value={code}
                  readOnly={form.locked}
                  maxLength={32}
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  data-testid="screen-detail-pairing-code"
                  onChange={(event) => {
                    form.edit(event.target.value);
                  }}
                />
              )}
            </Field>
            <div className="tx-screen-detail-form__actions">
              <Button
                type="submit"
                variant="primary"
                icon={KeyRound}
                busy={busy}
                data-testid="screen-detail-pair"
              >
                Pair player
              </Button>
              {preview !== null && !busy && (
                <span className="tx-screen-detail-note" data-testid="screen-detail-pairing-preview">
                  Will be sent as <span className="tx-mono">{formatPairingCode(preview)}</span>
                </span>
              )}
            </div>
          </form>
          {claimed !== null && (
            <Banner
              tone="ok"
              title="Code accepted"
              live="polite"
              onDismiss={() => {
                setClaimed(null);
              }}
            >
              {pairingAcceptedText(claimed.replaced)}
            </Banner>
          )}
          <WriteErrorNotice failure={form.failure} {...PAIRING_WORDS} />
          {help !== null && <p data-testid="screen-detail-pairing-help">{help}</p>}
        </section>
      )}

      {canRevoke && (
        <section className="tx-screen-detail-section" aria-labelledby="screen-detail-revoke-title">
          <h3 id="screen-detail-revoke-title" className="tx-screen-detail-caption">
            {paired ? 'Revoke' : 'Pending pairing'}
          </h3>
          <p id="screen-detail-revoke-note" className="tx-screen-detail-note">
            {endPairing.note}
          </p>
          <div className="tx-screen-detail-form__actions">
            <Button
              variant={paired ? 'danger' : 'secondary'}
              icon={Unlink}
              busy={revoke?.busy === true}
              // Not while a code is being sent: the two answers could arrive in either order.
              aria-disabled={busy || undefined}
              aria-describedby="screen-detail-revoke-note"
              onClick={onRevoke}
              data-testid="screen-detail-revoke"
            >
              {endPairing.button}
            </Button>
          </div>
          {revoke !== null && revoke.result !== null && (
            <Banner tone="ok" live="polite" onDismiss={onDismissRevoke}>
              {revoke.result}
            </Banner>
          )}
          {revoke !== null && (
            <WriteErrorNotice
              failure={revoke.failure}
              {...revokeWords(paired)}
              onDismiss={onDismissRevoke}
            />
          )}
        </section>
      )}
    </div>
  );
}
