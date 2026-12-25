import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { loginHref } from '../lib/loginHref.ts';
import { useSession } from '../session/AuthenticatedSession.tsx';
import { Banner, ButtonLink } from '../ui/index.ts';

/** How long before the session's end the notice shows. */
const NOTICE_MS = 10 * 60_000;
/** How often the clock is read: often enough for minutes, also after the computer slept. */
const CHECK_MS = 30_000;

const timeFormat = new Intl.DateTimeFormat('en-AU', { hour: 'numeric', minute: '2-digit' });

/**
 * Says that the session is about to reach its time limit (`expiresAt`, SESSION_TTL_SECONDS after
 * the sign-in, whatever the person does), while there is still time to save: when it ends, the
 * sign-in screen takes the page and its unsaved changes away. The end after 30 minutes without
 * activity is another limit, which nobody is there to read about.
 *
 * "Sign in again" gives a new session with a full time limit and comes back to this page. With a
 * draft open the browser asks first (DraftLeaveGuard). The end is the server's time and is
 * compared with this computer's clock, so a wrong clock moves the notice; past the end by that
 * clock it goes, so it never stays on a page that still works.
 */
export function SessionEndNotice() {
  const end = Date.parse(useSession().expiresAt);
  const { pathname } = useLocation();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, CHECK_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, []);
  const left = end - now;
  if (left <= 0 || left > NOTICE_MS) return null;
  return (
    <Banner
      tone="warn"
      live="polite"
      title={`Your session ends at ${timeFormat.format(end)}.`}
      actions={
        <ButtonLink size="sm" href={loginHref(pathname, null)}>
          Sign in again
        </ButtonLink>
      }
    >
      <p>Save any changes, then sign in again to keep working.</p>
    </Banner>
  );
}
