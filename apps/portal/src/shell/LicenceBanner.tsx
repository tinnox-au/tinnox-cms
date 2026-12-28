import { useLocation } from 'react-router-dom';
import { Guidance } from '../features/shared/Guidance.tsx';
import { licenceBanner } from '../lib/licence.ts';
import { useSession } from '../session/AuthenticatedSession.tsx';
import { Banner, ButtonLink } from '../ui/index.ts';
import { normalisePath } from './nav.ts';

/** The Licence page, which the banner links to. */
export const LICENCE_PATH = '/licence';

/**
 * The two pages whose own notices say that screens are parked or will be: the banner leaves
 * those two rows out there, so the same thing never shows twice (decision 22, point 1).
 */
const PAGES_WITH_PARKING_NOTICES: ReadonlySet<string> = new Set([LICENCE_PATH, '/screens']);

/**
 * The licence banner at the top of every page, under its header (docs/licence-phase-1-build-spec.md
 * section 7; the one banner table, docs/licence-email-phase-design.md section 15): a try-out, a
 * trial, a locked organisation, warned of its hold or held, one whose licence ends soon, or one
 * with screens parked or fewer screens coming. Nothing while the organisation is active and none
 * of these applies. Read from the session, which is read
 * again after a licence refusal, so it shows as soon as the API refuses for the licence. It is
 * part of the page, not an announcement: the refused action's own notice says why it failed.
 *
 * Its words are Guided entries (licenceBannerWords in lib/guidance.ts), read by the role's keys,
 * never by the role's name: the line for everyone, then, for a holder of content.write (whose
 * changes read-only stops), whom to ask, or to pay the invoice when that renews the licence (the
 * session's payInvoice): an action for a holder of member.manage (an Owner or an Admin, who deal
 * with TINNOX) and who can for the rest (an Editor). A Viewer reads the line alone.
 * Both reads are looks: the licence does not change who reads what.
 */
export function LicenceBanner() {
  const session = useSession();
  const path = normalisePath(useLocation().pathname);
  // Compared with the session's activeUntil, which the API worked out by its own clock.
  const view = licenceBanner(session.licence, Date.now(), !PAGES_WITH_PARKING_NOTICES.has(path));
  if (view === null) return null;
  const { line, ask } = view.words;
  return (
    <div className="tx-page-main__notice" data-testid="licence-banner">
      <Banner
        tone={view.tone}
        title={view.title}
        actions={
          path === LICENCE_PATH ? undefined : (
            <ButtonLink size="sm" to={LICENCE_PATH} data-testid="licence-banner-view">
              View licence
            </ButtonLink>
          )
        }
      >
        <p data-testid="licence-banner-text">
          <Guidance
            text={line}
            permission="content.write"
            use="look"
            action={
              ask === null ? undefined : (
                <Guidance text={ask} permission="member.manage" use="look" />
              )
            }
          />
        </p>
      </Banner>
    </div>
  );
}
