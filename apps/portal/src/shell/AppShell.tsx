import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigation } from 'react-router-dom';
import { EmergencyBanner } from '../features/emergency/EmergencyBanner.tsx';
import { EmergencyProvider } from '../features/emergency/EmergencyContext.tsx';
import { PushProvider } from '../features/push/PushContext.tsx';
import { useSession } from '../session/AuthenticatedSession.tsx';
import { useSessionState } from '../session/SessionContext.tsx';
import { ToastProvider, cx } from '../ui/index.ts';
import { normalisePath } from './nav.ts';
import { ShellContext, type ShellContextValue } from './ShellContext.ts';
import { NewBuildNotice } from './NewBuildNotice.tsx';
import { Sidebar } from './Sidebar.tsx';
import { UnsavedWorkContext, useUnsavedWorkValue } from './UnsavedWork.ts';
import { useMediaQuery } from './useMediaQuery.ts';
import { useNewPageAtTop } from './useNewPageAtTop.ts';

/** Under this width the sidebar is a drawer (design-system.md, section 4). */
const DRAWER_QUERY = '(max-width: 899px)';
/** Under this width the sidebar starts as the 72 px icon rail (design-system.md, section 4). */
const RAIL_QUERY = '(max-width: 1199px)';

/**
 * The signed-in application frame: skip link, sidebar, and beside it the routed page
 * (`Outlet`). Each page renders its own header and `main` landmark through `Page` or
 * `EditorPage`. The prototype notice is the "Prototype" capsule beside the wordmark.
 *
 * The shell also owns what must outlive a page: the toast stack, the push controls
 * (`PushProvider`), the emergency messages and their banner (`EmergencyProvider`), sign-out, the sidebar's collapsed and drawer state, and the hidden live
 * region that names the page after a navigation. All of it is held in memory only.
 */
export function AppShell() {
  const { pathname } = useLocation();
  const navigation = useNavigation();
  const drawerMode = useMediaQuery(DRAWER_QUERY);

  const railWidth = useMediaQuery(RAIL_QUERY);
  // The width decides until the person uses the toggle; their choice then holds for the page session.
  const [collapseChoice, setCollapseChoice] = useState<boolean | null>(null);
  const collapsed = collapseChoice ?? railWidth;
  const [navOpen, setNavOpen] = useState(false);
  const [announcement, setAnnouncement] = useState('');

  // The drawer never stays open across a change of page or when the window grows.
  const [seenPath, setSeenPath] = useState(pathname);
  if (seenPath !== pathname) {
    setSeenPath(pathname);
    if (navOpen) setNavOpen(false);
  }
  if (!drawerMode && navOpen) setNavOpen(false);

  // --- Unsaved work: how many editor pages hold a draft, for the notice of a newer build, and
  // the page's own question before a sign-out. ---
  const unsaved = useUnsavedWorkValue();
  const { askBeforeLeaving } = unsaved;

  // --- Sign-out: the behaviour of the M0 top bar, now started from the account menu. ---
  const { signOut } = useSessionState();
  const permissions = useSession().user.permissions;
  const [signOutBusy, setSignOutBusy] = useState(false);
  const [signOutError, setSignOutError] = useState<unknown>(null);
  /** Ends the session; false when it did not end, which the page frame then reports. */
  const endSession = useCallback(async () => {
    setSignOutBusy(true);
    setSignOutError(null);
    try {
      await signOut();
      return true;
    } catch (reason: unknown) {
      setSignOutError(reason);
      setSignOutBusy(false);
      return false;
    }
  }, [signOut]);
  const startSignOut = useCallback(() => {
    if (!askBeforeLeaving(endSession)) void endSession();
  }, [askBeforeLeaving, endSession]);
  const dismissSignOutError = useCallback(() => {
    setSignOutError(null);
  }, []);

  // --- Navigation: start a new page at its top; after a drawer link, focus the page. ---
  useNewPageAtTop();
  const focusMainAt = useRef<string | null>(null);
  useEffect(() => {
    if (navOpen || focusMainAt.current === null) return;
    if (normalisePath(pathname) !== focusMainAt.current) return;
    focusMainAt.current = null;
    document.getElementById('main')?.focus({ preventScroll: true });
  }, [navOpen, pathname]);

  const openNav = useCallback(() => {
    setNavOpen(true);
  }, []);
  const closeNav = useCallback(() => {
    setNavOpen(false);
  }, []);
  const handleNavigate = useCallback(
    (to: string) => {
      if (!drawerMode) return;
      // Closing the drawer hands focus back to the menu button, which the next page
      // replaces; put it on the page content instead, once that page is showing.
      focusMainAt.current = to;
      setNavOpen(false);
    },
    [drawerMode],
  );

  // --- The page name, for assistive technology, after each navigation (not on load). ---
  const lastAnnounced = useRef<string | null>(null);
  const announcePage = useCallback((title: string) => {
    const first = lastAnnounced.current === null;
    if (lastAnnounced.current === title) return;
    lastAnnounced.current = title;
    if (!first) setAnnouncement(title);
  }, []);

  const shell = useMemo<ShellContextValue>(
    () => ({
      drawerMode,
      navOpen,
      openNav,
      signOut: {
        busy: signOutBusy,
        error: signOutError,
        start: startSignOut,
        dismissError: dismissSignOutError,
      },
      announcePage,
    }),
    [
      drawerMode,
      navOpen,
      openNav,
      signOutBusy,
      signOutError,
      startSignOut,
      dismissSignOutError,
      announcePage,
    ],
  );

  return (
    <ToastProvider>
      <PushProvider>
        <EmergencyProvider>
          <ShellContext value={shell}>
            <UnsavedWorkContext value={unsaved}>
              <a className="tx-skip-link" href="#main">
                Skip to content
              </a>
              {navigation.state === 'loading' && (
                <div className="tx-shell__progress" aria-hidden="true" />
              )}
              <div
                className={cx(
                  'tx-shell',
                  drawerMode && 'tx-shell--drawer',
                  !drawerMode && collapsed && 'tx-shell--collapsed',
                )}
              >
                <Sidebar
                  drawer={drawerMode}
                  open={navOpen}
                  onClose={closeNav}
                  collapsed={collapsed}
                  onToggleCollapsed={() => {
                    setCollapseChoice(!collapsed);
                  }}
                  onNavigate={handleNavigate}
                  permissions={permissions}
                />
                <div className="tx-shell__column">
                  <NewBuildNotice />
                  <EmergencyBanner />
                  <Outlet />
                </div>
              </div>
              <p className="tx-visually-hidden" role="status" aria-live="polite">
                {announcement}
              </p>
            </UnsavedWorkContext>
          </ShellContext>
        </EmergencyProvider>
      </PushProvider>
    </ToastProvider>
  );
}
