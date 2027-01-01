import type { LicenceSummary } from '@tinnox/contracts';
import {
  parkedNotice,
  parkingSoonNotice,
  parkingSoonSummary,
  screensInUseText,
  type ParkingSoon,
} from '../../../lib/licence.ts';
import { useSession } from '../../../session/AuthenticatedSession.tsx';
import { Banner } from '../../../ui/index.ts';
import { ParkingText } from '../../shared/ParkingText.tsx';

/**
 * "Screen licences: 37 of 120 in use." under the Screens page's title, for every role
 * (docs/licence-phase-1-build-spec.md sections 0 and 7): the screens connected or claimed, of the
 * screen licences that count now, also over the limit ("37 of 20 in use", a licence ended while
 * they were connected; spec 9). "Screen licences: none now." in a try-out or locked organisation:
 * no licence counts, its banner says why, and the Licence page gives the number of screens in
 * use. One sentence: the title's line sits in the sticky header.
 */
export function ScreenLicencesLine() {
  const { licence } = useSession();
  return (
    <span data-testid="screens-licences">
      Screen licences: {licence.state === 'active' ? screensInUseText(licence) : 'none now'}.
    </span>
  );
}

/**
 * In the Screens page's body, for an active organisation over its screen limit
 * (docs/licence-parked-screens-design.md section 3.9): both numbers, which screens are parked (the
 * ones added last), what that means, when each shows the holding screen, how many do now (`held`,
 * from the status views; null while they are not known, and then no count), and that no other
 * screen can be paired (decision 22, point 1). Nothing otherwise. Part of the page, not an
 * announcement, like the licence banner.
 */
export function OverScreenLimitNotice({
  licence,
  held,
}: {
  readonly licence: LicenceSummary;
  readonly held: number | null;
}) {
  const words = parkedNotice(licence, held);
  if (words === null) return null;
  return (
    <div data-testid="screens-over-limit">
      <Banner tone="warn" title="Screens parked">
        <p>
          <ParkingText words={words} />
        </p>
      </Banner>
    </div>
  );
}

/**
 * From 14 days before a licence change would park screens (section 3.10; shared decision 8): when,
 * the limit from then, and which screens, by name, with each one's day. Nothing when the session
 * announces no drop, or the status views name no screen yet. `soon` null: the statuses could not
 * be loaded, so the notice gives the session's count without names rather than nothing.
 */
export function ParkingSoonNotice({
  licence,
  soon,
}: {
  readonly licence: LicenceSummary;
  readonly soon: readonly ParkingSoon[] | null;
}) {
  const words =
    soon === null ? parkingSoonSummary(licence, true) : parkingSoonNotice(licence, soon);
  if (words === null) return null;
  return (
    <div data-testid="screens-parking-soon">
      <Banner tone="warn" title="Fewer screen licences soon">
        <p>
          <ParkingText words={words} />
        </p>
      </Banner>
    </div>
  );
}
