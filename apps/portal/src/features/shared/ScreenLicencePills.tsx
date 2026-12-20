import type { DeliveryStatusView } from '@tinnox/contracts';
import { PARKED_LABEL, PARKED_TEXT, parkedFromLabel } from '../../lib/licence.ts';
import { CircleParking } from '../../ui/icons.ts';
import { StatusPill, VisuallyHidden } from '../../ui/index.ts';

export interface ScreenLicencePillsProps {
  /** The screen's status view; nothing is shown while it is not known. */
  readonly view: DeliveryStatusView | null | undefined;
  /**
   * Default true: the Parked badge carries its sentence for screen readers. False where the page
   * shows the sentence beside it anyway (the screen's own page), so it is not read twice.
   */
  readonly describe?: boolean;
  readonly testId?: string;
}

/**
 * What a screen's organisation's licence does to it, as pills beside its status
 * (docs/licence-parked-screens-design.md section 3.9): "Parked" while it is parked, and the
 * quieter "Parked from 3 Mar" when a coming drop of the limit will park it. Later phases
 * add theirs in one order: Held (the e-mail phase), then Parked (or "Parked from"), then Copies
 * (copied players); this slice draws only its own, in that place. Nothing for a screen the
 * licence leaves alone.
 */
export function ScreenLicencePills({
  view,
  describe = true,
  testId = 'screen-licence-pills',
}: ScreenLicencePillsProps) {
  if (view === null || view === undefined) return null;
  if (view.parked) {
    return (
      <span className="tx-shared-licence-pills" data-testid={testId} data-parked="true">
        <StatusPill tone="warn" icon={CircleParking}>
          {PARKED_LABEL}
        </StatusPill>
        {describe && <VisuallyHidden>{PARKED_TEXT}</VisuallyHidden>}
      </span>
    );
  }
  if (view.parkedFrom !== null) {
    return (
      <span className="tx-shared-licence-pills" data-testid={testId} data-parked="soon">
        <StatusPill tone="neutral" icon={CircleParking}>
          {parkedFromLabel(view.parkedFrom)}
        </StatusPill>
      </span>
    );
  }
  return null;
}
