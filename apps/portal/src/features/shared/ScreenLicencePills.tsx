import type { DeliveryStatusView } from '@tinnox/contracts';
import {
  HELD_LABEL,
  HELD_TEXT,
  holdingFromLabel,
  isHeldView,
  PARKED_HELD_TEXT,
  PARKED_LABEL,
  PARKED_TEXT,
  parkedFromLabel,
} from '../../lib/licence.ts';
import { CircleParking } from '../../ui/icons.ts';
import { StatusPill, VisuallyHidden } from '../../ui/index.ts';

export interface ScreenLicencePillsProps {
  /** The screen's status view; nothing is shown while it is not known. */
  readonly view: DeliveryStatusView | null | undefined;
  /**
   * Default true: the Held and Parked badges carry their sentences for screen readers. False where the page
   * shows the sentence beside it anyway (the screen's own page), so it is not read twice.
   */
  readonly describe?: boolean;
  readonly testId?: string;
}

/**
 * What a screen's organisation's licence does to it, as pills beside its status, in one order
 * (docs/licence-parked-screens-design.md section 3.9; docs/licence-email-phase-design.md sections
 * 6.6 and 6.10): "Held" while it is held but its status says something else (not reporting, not
 * paired, waiting for the player), then "Parked" while it is parked, or the quieter "Parked from
 * 3 Mar" when a coming drop of the limit will park it, then "Holding screen from 1 Aug" on a
 * parked screen whose `parked` e-mail was handed over. Copied players add theirs after. Held is
 * the view's own word: a hold day set and not after `asOf`, by the API's clock (isHeldView).
 * Nothing for a screen the licence leaves alone.
 */
export function ScreenLicencePills({
  view,
  describe = true,
  testId = 'screen-licence-pills',
}: ScreenLicencePillsProps) {
  if (view === null || view === undefined) return null;
  const held = isHeldView(view);
  const heldBadge = held && view.summary !== 'held';
  const holdingFrom = view.holdFrom !== null && !held ? view.holdFrom : null;
  const parkedFrom = view.parked ? null : view.parkedFrom;
  if (!heldBadge && !view.parked && parkedFrom === null && holdingFrom === null) return null;
  return (
    <span
      className="tx-shared-licence-pills"
      data-testid={testId}
      data-parked={view.parked ? 'true' : parkedFrom !== null ? 'soon' : undefined}
      data-held={held ? 'true' : holdingFrom !== null ? 'soon' : undefined}
    >
      {heldBadge && (
        <>
          <StatusPill tone="warn">{HELD_LABEL}</StatusPill>
          {describe && <VisuallyHidden>{HELD_TEXT}</VisuallyHidden>}
        </>
      )}
      {view.parked && (
        <>
          <StatusPill tone="warn" icon={CircleParking}>
            {PARKED_LABEL}
          </StatusPill>
          {describe && <VisuallyHidden>{held ? PARKED_HELD_TEXT : PARKED_TEXT}</VisuallyHidden>}
        </>
      )}
      {parkedFrom !== null && (
        <StatusPill tone="neutral" icon={CircleParking}>
          {parkedFromLabel(parkedFrom)}
        </StatusPill>
      )}
      {holdingFrom !== null && (
        <StatusPill tone="neutral">{holdingFromLabel(holdingFrom)}</StatusPill>
      )}
    </span>
  );
}
