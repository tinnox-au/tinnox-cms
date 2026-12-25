import type { AuthErrorCode, SessionResponse } from '@tinnox/contracts';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  api,
  apiClient,
  onForbidden,
  onLicenceRefused,
  onSessionChanged,
  onUnauthenticated,
} from '../api/index.ts';
import { takeAuthError } from '../lib/authError.ts';
import { consumeUrlMarker, leaveTo } from '../lib/urlMarker.ts';
import { UnsavedWorkContext, useUnsavedWorkValue } from '../shell/UnsavedWork.ts';
import { RefreshSessionContext, type AuthenticatedSession } from './AuthenticatedSession.tsx';

// The signed-in part lives in AuthenticatedSession.tsx, which imports nothing from api/.
// Re-exported for the importers this build does not touch (AppShell.tsx and others).
export {
  AuthenticatedProvider,
  useCan,
  useCanOnceGiven,
  useSession,
  type AuthenticatedSession,
} from './AuthenticatedSession.tsx';

export type SessionState =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly error: unknown }
  | {
      readonly status: 'anonymous';
      /** `ended_unsaved`: the session ended while a page held unsaved work (shell/UnsavedWork.ts). */
      readonly reason: 'signed_out' | 'ended' | 'ended_unsaved' | 'none';
      /** Why the last sign-in failed (`?authError=` on the portal root), read once at load. */
      readonly authError: AuthErrorCode | null;
    }
  | { readonly status: 'authenticated'; readonly session: AuthenticatedSession };

interface SessionContextValue {
  readonly state: SessionState;
  /** Loads the session again from scratch: shows the session check and unmounts the router. */
  readonly retry: () => void;
  readonly signOut: () => Promise<void>;
}

/**
 * Focus and visibility refresh the session at most this often: each load records activity
 * on the server. A refusal by role or by the organisation's licence always refreshes.
 */
export const SESSION_REFRESH_MIN_MS = 10_000;

const SessionContext = createContext<SessionContextValue | null>(null);

/**
 * After sign-out the identity provider sends the browser back to the portal root with this
 * `state` (apps/api/src/auth/oidc.ts). Only this exact value is acted on.
 */
const SIGNED_OUT_STATE = 'signed_out';

/**
 * Says whether the address carries `state=signed_out` and removes it from the address bar
 * (consumeUrlMarker), keeping the path, the other query parameters and the fragment.
 */
function takeSignedOutMarker(): boolean {
  return consumeUrlMarker('state', SIGNED_OUT_STATE) !== null;
}

function sameMember(a: AuthenticatedSession, b: AuthenticatedSession): boolean {
  return a.user.membershipId === b.user.membershipId && a.organization.id === b.organization.id;
}

/** `previous` after the session has ended. Only whether work was unsaved is kept, never the work. */
function endedFrom(previous: SessionState, unsaved: boolean): SessionState {
  if (previous.status !== 'authenticated') return previous;
  return { status: 'anonymous', reason: unsaved ? 'ended_unsaved' : 'ended', authError: null };
}

export function SessionProvider({ children }: { readonly children: ReactNode }) {
  const [state, setState] = useState<SessionState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  // The latest state, for the refresh's answer (read outside a render).
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  // How many pages hold unsaved work, provided here and not in the shell: the end of the session
  // takes the shell and its pages away, and the sign-in screen then says what went with them.
  const unsavedWork = useUnsavedWorkValue();
  const { heldNow } = unsavedWork;
  /** A sign-out on its way has asked about unsaved work (DraftLeaveGuard): none is lost unsaid. */
  const signingOut = useRef(false);
  /** Ends the session. Read now: the pages, and what they report, are gone once React has drawn it. */
  const endSession = useCallback(() => {
    const unsaved = heldNow() && !signingOut.current;
    setState((previous) => endedFrom(previous, unsaved));
  }, [heldNow]);
  /** When a session load last started (`Date.now()`), for the focus throttle. */
  const lastLoadAt = useRef(Number.NEGATIVE_INFINITY);
  const refreshSeq = useRef(0);
  const refreshController = useRef<AbortController | null>(null);
  /** The refresh in flight, which a focus, visibility or forbidden trigger joins. */
  const refreshInFlight = useRef<Promise<void> | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let disposed = false;
    lastLoadAt.current = Date.now();
    apiClient
      .loadSession(controller.signal)
      .then((session) => {
        if (disposed) return;
        // Read here, after the disposed check, so StrictMode's discarded first run never
        // consumes the markers. They are dropped when the session is authenticated too.
        const signedOut = takeSignedOutMarker();
        const authError = takeAuthError();
        setState(
          session.authenticated
            ? { status: 'authenticated', session }
            : { status: 'anonymous', reason: signedOut ? 'signed_out' : 'none', authError },
        );
      })
      .catch((error: unknown) => {
        if (disposed) return;
        setState({ status: 'error', error });
      });
    return () => {
      disposed = true;
      controller.abort();
    };
  }, [attempt]);

  useEffect(() => onUnauthenticated(endSession), [endSession]);

  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setAttempt((value) => value + 1);
  }, []);

  /** One silent load. The latest one wins; an earlier one still running is cancelled. */
  const reload = useCallback(async (): Promise<void> => {
    refreshController.current?.abort();
    const controller = new AbortController();
    refreshController.current = controller;
    refreshSeq.current += 1;
    const mine = refreshSeq.current;
    lastLoadAt.current = Date.now();
    let next: SessionResponse;
    try {
      next = await apiClient.loadSession(controller.signal);
    } catch {
      // Network, 5xx, 429, aborted, invalid_response: keep the session as it is.
      return;
    } finally {
      if (refreshController.current === controller) refreshController.current = null;
    }
    const current = stateRef.current;
    if (refreshSeq.current !== mine || current.status !== 'authenticated') return;
    if (!next.authenticated) {
      endSession();
    } else if (sameMember(current.session, next)) {
      setState((previous) =>
        previous.status === 'authenticated' ? { status: 'authenticated', session: next } : previous,
      );
    } else {
      // Another tab signed in as someone else: start again, so no page keeps the old member's data.
      // The new member's token is dropped until the new session check stores it, so no write
      // from the old member's page goes out as the new member before that page is gone.
      apiClient.clearSession();
      retry();
    }
  }, [retry, endSession]);

  /**
   * Reloads the session silently while signed in: the same member's new session (role and
   * keys) replaces the old one and the router stays mounted. A failure keeps the state. A page
   * calls it after its own change (`useRefreshSession`), also during a refresh: the one in flight
   * may have been answered before the change, so it is cancelled, not joined.
   */
  const refresh = useCallback((): void => {
    if (stateRef.current.status !== 'authenticated') return;
    const running: Promise<void> = reload().finally(() => {
      if (refreshInFlight.current === running) refreshInFlight.current = null;
    });
    refreshInFlight.current = running;
  }, [reload]);

  useEffect(() => {
    /** Joins the refresh in flight, so many refusals at once load the session once. */
    const trigger = () => {
      if (refreshInFlight.current === null) refresh();
    };
    // shortcut: focus and visibility refresh at most every 10 s (SESSION_REFRESH_MIN_MS), so a
    // role change made elsewhere shows within that; push role changes to the tab if it must be instant.
    const triggerIfDue = () => {
      const since = Date.now() - lastLoadAt.current;
      // Below zero the computer's clock was set back: due, or it would wait until it caught up.
      if (since >= 0 && since < SESSION_REFRESH_MIN_MS) return;
      trigger();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') triggerIfDue();
    };
    const stopForbidden = onForbidden(trigger);
    // A refusal by the licence (409 licence_required, licence_limit_reached or
    // licence_restricted, a publish or push rejected with licence_required or screen_parked):
    // the session's licence summary is read again, once. Not for `licence_required` once the
    // session already says the organisation is not active: the banner and the hidden controls
    // have caught up, and a run of refusals (a bulk change, an upload queue) would otherwise read
    // it again for each. The others always read it, since they depend on the screens in use.
    const stopLicenceRefused = onLicenceRefused((code) => {
      const current = stateRef.current;
      if (
        code === 'licence_required' &&
        current.status === 'authenticated' &&
        current.session.licence.state !== 'active'
      ) {
        return;
      }
      trigger();
    });
    const stopSessionChanged = onSessionChanged(trigger);
    window.addEventListener('focus', triggerIfDue);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stopForbidden();
      stopLicenceRefused();
      stopSessionChanged();
      window.removeEventListener('focus', triggerIfDue);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [refresh]);

  // A refresh in flight is cancelled when the provider goes away.
  useEffect(
    () => () => {
      refreshController.current?.abort();
    },
    [],
  );

  const signOut = useCallback(async () => {
    signingOut.current = true;
    const { redirectTo } = await api.logout().finally(() => {
      signingOut.current = false;
    });
    apiClient.clearSession();
    // Ends the identity-provider session too; the provider sends the browser back here with
    // state=signed_out, which the session load above turns into the signed-out notice. leaveTo
    // follows only an absolute http(s) address.
    if (redirectTo !== null) leaveTo(redirectTo);
    // The notice shows here in either case: it stays when there is no address to follow, and else
    // clears the page before the browser leaves it, so that its Back button has nothing of the
    // organisation to show. Only this page is cleared: an earlier full load of the portal in the
    // same tab can still show with Back, until its next request is refused.
    // Unsaved changes were asked about before this (DraftLeaveGuard). After leaveTo, so that the
    // browser can still ask about files still uploading; whoever then stays reads the notice too,
    // since the session has ended. Chromium asks. The WebKit test build asks only when the provider
    // is on the portal's own site, and once the page is cleared not every time; with a provider on
    // another site, as today's is, it did not ask before the clearing either.
    setState({ status: 'anonymous', reason: 'signed_out', authError: null });
  }, []);

  const value = useMemo(() => ({ state, retry, signOut }), [state, retry, signOut]);
  return (
    <SessionContext.Provider value={value}>
      <RefreshSessionContext.Provider value={refresh}>
        <UnsavedWorkContext value={unsavedWork}>{children}</UnsavedWorkContext>
      </RefreshSessionContext.Provider>
    </SessionContext.Provider>
  );
}

export function useSessionState(): SessionContextValue {
  const value = useContext(SessionContext);
  if (value === null) throw new Error('useSessionState must be used inside SessionProvider');
  return value;
}
