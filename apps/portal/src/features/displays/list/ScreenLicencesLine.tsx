import { OVER_LIMIT_TEXT, overScreenLimit, screensInUseText } from '../../../lib/licence.ts';
import { useSession } from '../../../session/AuthenticatedSession.tsx';
import { Banner } from '../../../ui/index.ts';

/**
 * "Screen licences: 37 of 120 in use." under the Screens page's title, for every role
 * (docs/licence-phase-1-build-spec.md sections 0 and 7): the screens connected or claimed, of the
 * screen licences that count now. Always the numbers, also over the limit ("37 of 20 in use", a
 * licence ended while they were connected; spec 9). A try-out or locked organisation counts no
 * licence (0); its banner says why. One sentence: the title's line sits in the sticky header.
 */
export function ScreenLicencesLine() {
  const { licence } = useSession();
  return (
    <span data-testid="screens-licences">
      Screen licences: {screensInUseText(licence.screens)}.
    </span>
  );
}

/**
 * In the Screens page's body, for an active organisation over its screen limit: no other screen
 * can be paired (a new player on a screen already counted still can, spec 6.2). Nothing
 * otherwise. Part of the page, not an announcement, like the licence banner.
 */
export function OverScreenLimitNotice() {
  const { licence } = useSession();
  if (!overScreenLimit(licence)) return null;
  return (
    <div data-testid="screens-over-limit">
      <Banner tone="warn" title="Over the screen limit">
        <p>{OVER_LIMIT_TEXT}</p>
      </Banner>
    </div>
  );
}
