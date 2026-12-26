/**
 * Accessibility scans of the screens outside the route table (adoption plan section 4.5, item 3):
 * the sign-in, session-check and error screens of shell/Screens.tsx, the page RequirePermission
 * shows to a role a route does not open, and the alert and licence contact confirmation pages in
 * each of their states, each in light and dark. The routed pages are scanned by tests/e2e/11-accessibility.spec.ts
 * (1280 x 900, against the real stack) and by pages.a11y.test.tsx (the frame's phone width); the
 * rule set, allow-list and verdict are the same (a11y.test-support.ts). The screens carry the
 * portal's own stylesheet, so contrast is measured on the real colours. They are scanned at the
 * frame's width, which the first test below measures.
 */
import { ALERT_CONFIRM_TTL_DAYS, LICENCE_CONFIRM_LINK_DAYS } from '@tinnox/contracts';
import type { ReactElement } from 'react';
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router-dom';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, type Locator } from 'vitest/browser';
import {
  emulateColorScheme,
  expectAccessible,
  expectPhoneWidth,
  unscannedComponentEntries,
  usePortalDocument,
} from './a11y.test-support.ts';
import { ApiRequestError } from './api/client.ts';
import { DIALOG_SCAN_NAMES } from './dialogScans.test-support.tsx';
import { DIALOG_STATE_SCAN_NAMES } from './dialogStateScans.test-support.tsx';
import { AlertConfirmPage } from './features/alerts/AlertConfirmPage.tsx';
import { LicenceConfirmPage } from './features/licence/LicenceConfirmPage.tsx';
import { PushContext, type PushContextValue } from './features/push/PushContext.tsx';
import { PAGE_SCAN_NAMES } from './pageScans.test-support.tsx';
import { AuthenticatedProvider } from './session/AuthenticatedSession.tsx';
import { sessionFor, WithSession } from './session/session.test-support.tsx';
import type { OUTSIDE_ROUTE_TABLE } from './routes.manifest.ts';
import { NEW_BUILD_WORDS, NewBuildNotice } from './shell/NewBuildNotice.tsx';
import { NoticeStrip } from './shell/NoticeStrip.tsx';
import { PageHeader } from './shell/PageHeader.tsx';
import { RequirePermission } from './shell/RequirePermission.tsx';
import { SessionEndNotice } from './shell/SessionEndNotice.tsx';
import { ShellContext, type ShellContextValue } from './shell/ShellContext.ts';
import { UnsavedWorkContext } from './shell/UnsavedWork.ts';
import * as ShellScreens from './shell/Screens.tsx';
import './styles/index.css';

const { confirmAlertRecipient, confirmLicenceContact } = vi.hoisted(() => ({
  confirmAlertRecipient: vi.fn<(token: string) => Promise<void>>(),
  confirmLicenceContact: vi.fn<(token: string) => Promise<void>>(),
}));
vi.mock('./api/index.ts', () => ({ api: { confirmAlertRecipient, confirmLicenceContact } }));

const {
  LoadingScreen,
  RouteError,
  RouteLoading,
  SessionCheckingScreen,
  SessionErrorScreen,
  SignInScreen,
  StandaloneErrorBoundary,
} = ShellScreens;

/**
 * The component a screen of OUTSIDE_ROUTE_TABLE names: `'<file>, <export>'` gives `<export>`. A
 * value without the export stays whole, so it still needs a scan no entry supplies and fails
 * typecheck instead of dropping out of the table (the manifest's `satisfies` also refuses it).
 */
type ExportOf<Where> = Where extends `${string}, ${infer Name}` ? Name : Where;

/**
 * Every screen shown outside the route table: each screen routes.manifest.ts lists there (named
 * by its component), and each export of shell/Screens.tsx (the module of screens without the
 * application shell, whose doc says a new one belongs there), which also holds the loading and
 * standalone screens the manifest leaves out.
 * SCANS below is keyed by it, so a screen added to OUTSIDE_ROUTE_TABLE or exported by Screens.tsx
 * without a scan fails typecheck.
 */
type ScannedScreen =
  | keyof typeof ShellScreens
  | ExportOf<(typeof OUTSIDE_ROUTE_TABLE)[keyof typeof OUTSIDE_ROUTE_TABLE]>;

type Screen = Awaited<ReturnType<typeof render>>;

interface Scan {
  /** The scan's name; the allow-list names it `component: <name> (light)` or `(dark)`. */
  readonly name: string;
  /** Prepares what the screen needs (an answer of the API) and returns the element to render. */
  readonly element: () => ReactElement;
  /** What a person does before the state is scanned, such as a press; nothing when absent. */
  readonly act?: (screen: Screen) => Promise<unknown>;
  /** What shows once the screen is drawn: the scan waits for it. */
  readonly ready: (screen: Screen) => Locator;
}

const SHELL: ShellContextValue = {
  drawerMode: false,
  navOpen: false,
  openNav: () => undefined,
  signOut: { busy: false, error: null, start: () => undefined, dismissError: () => undefined },
  announcePage: () => undefined,
};

const PUSH: PushContextValue = {
  plan: null,
  planError: null,
  pendingCount: null,
  refresh: () => undefined,
  openDialog: () => undefined,
  openPush: () => undefined,
  refreshPending: () => undefined,
};

const TOKEN = 'a'.repeat(43);

function Broken(): never {
  throw new TypeError('Failed to fetch dynamically imported module');
}

/** A router whose only route throws, or `/nowhere` for one no route matches. */
function failingRouter(at: '/' | '/nowhere'): ReactElement {
  const router = createMemoryRouter(
    [{ path: '/', element: <Broken />, errorElement: <RouteError /> }],
    { initialEntries: [at] },
  );
  return <RouterProvider router={router} />;
}

/** The alert confirmation page opened from a link, with the API's answer to its post. */
function alertConfirm(answer: () => Promise<void>): ReactElement {
  confirmAlertRecipient.mockImplementation(answer);
  window.history.replaceState(null, '', `${window.location.pathname}#${TOKEN}`);
  return <AlertConfirmPage />;
}

/** The licence contact confirmation page opened from a link, with the API's answer to its post. */
function licenceConfirm(answer: () => Promise<void>): ReactElement {
  confirmLicenceContact.mockImplementation(answer);
  window.history.replaceState(null, '', `${window.location.pathname}#${TOKEN}`);
  return <LicenceConfirmPage />;
}

/** Both confirmation pages send only on a press of their button (CMS-134). */
const pressConfirm = (screen: Screen) =>
  screen.getByRole('button', { name: 'Confirm this address' }).click();

const notValid = new ApiRequestError({
  status: 404,
  code: 'not_found',
  message: 'This link is not valid any more.',
  fromApi: true,
});

const networkError = new ApiRequestError({
  status: 0,
  code: 'network_error',
  message: 'The server could not be reached.',
  fromApi: false,
});

const SCANS = {
  SignInScreen: [
    {
      name: 'sign-in',
      element: () => <SignInScreen reason="none" loginHref="/api/auth/login" />,
      ready: (screen) => screen.getByRole('heading', { name: 'Sign in to TINNOX CMS' }),
    },
    {
      name: 'sign-in after the session ended, with a failed sign-in',
      element: () => (
        <SignInScreen reason="ended" authError="provider" loginHref="/api/auth/login" />
      ),
      ready: (screen) => screen.getByText('Your session has ended. Sign in again to continue.'),
    },
    {
      name: 'sign-in after the session ended with unsaved work open',
      element: () => <SignInScreen reason="ended_unsaved" loginHref="/api/auth/login" />,
      ready: (screen) =>
        screen.getByText(
          'Your session has ended. Changes that were not saved have been lost. Sign in again to continue, then check what was saved.',
        ),
    },
    {
      name: 'sign-in after signing out',
      element: () => <SignInScreen reason="signed_out" loginHref="/api/auth/login" />,
      ready: (screen) => screen.getByText('You have signed out.'),
    },
    {
      name: 'sign-in with the help open',
      element: () => <SignInScreen reason="none" loginHref="/api/auth/login" />,
      ready: (screen) => {
        const help = screen.getByText('Trouble signing in?');
        (help.element().parentElement as HTMLDetailsElement).open = true;
        return screen.getByText('Forgot your password');
      },
    },
  ],
  SessionCheckingScreen: [
    {
      name: 'session check',
      element: () => <SessionCheckingScreen />,
      ready: (screen) => screen.getByText('Checking your session…'),
    },
  ],
  SessionErrorScreen: [
    {
      name: 'session check failed',
      element: () => <SessionErrorScreen error={networkError} onRetry={() => undefined} />,
      ready: (screen) => screen.getByText('The session could not be checked'),
    },
  ],
  LoadingScreen: [
    {
      name: 'standalone page loading',
      element: () => <LoadingScreen />,
      ready: (screen) => screen.getByText('Loading…'),
    },
  ],
  StandaloneErrorBoundary: [
    {
      name: 'standalone page failed',
      element: () => (
        <StandaloneErrorBoundary>
          <Broken />
        </StandaloneErrorBoundary>
      ),
      ready: (screen) => screen.getByText('This page could not be shown'),
    },
  ],
  RouteError: [
    {
      name: 'route error',
      element: () => failingRouter('/'),
      ready: (screen) => screen.getByRole('heading', { name: 'Something went wrong' }),
    },
    {
      name: 'route error, no such address',
      element: () => failingRouter('/nowhere'),
      ready: (screen) => screen.getByRole('heading', { name: 'Page not found' }),
    },
  ],
  RouteLoading: [
    {
      name: 'route loading',
      element: () => <RouteLoading />,
      ready: (screen) => screen.getByRole('main'),
    },
  ],
  ForbiddenPage: [
    {
      name: 'role not allowed',
      element: () => (
        <WithSession role="viewer">
          <ShellContext value={SHELL}>
            <PushContext value={PUSH}>
              <MemoryRouter>
                <RequirePermission permission="member.read">
                  <h1>Users</h1>
                </RequirePermission>
              </MemoryRouter>
            </PushContext>
          </ShellContext>
        </WithSession>
      ),
      ready: (screen) => screen.getByRole('heading', { name: "Your role doesn't allow this" }),
    },
  ],
  AlertConfirmPage: [
    {
      name: 'alert confirmation, before the press',
      element: () => alertConfirm(() => Promise.resolve()),
      ready: (screen) => screen.getByRole('button', { name: 'Confirm this address' }),
    },
    {
      name: 'alert confirmation, confirming',
      element: () => alertConfirm(() => new Promise<void>(() => undefined)),
      act: async (screen) => {
        await pressConfirm(screen);
        await expect
          .element(screen.getByRole('button', { name: 'Confirm this address' }))
          .toHaveAttribute('aria-busy', 'true');
      },
      ready: (screen) => screen.getByRole('button', { name: 'Confirm this address' }),
    },
    {
      name: 'alert confirmation, confirmed',
      element: () => alertConfirm(() => Promise.resolve()),
      act: pressConfirm,
      ready: (screen) => screen.getByText('Alerts confirmed'),
    },
    {
      name: 'alert confirmation, not valid',
      element: () =>
        alertConfirm(() =>
          Promise.reject(
            new ApiRequestError({
              status: 404,
              code: 'not_found',
              message: 'This link is not valid any more.',
              fromApi: true,
            }),
          ),
        ),
      act: pressConfirm,
      ready: (screen) => screen.getByText(new RegExp(`within ${String(ALERT_CONFIRM_TTL_DAYS)}`)),
    },
    {
      name: 'alert confirmation, failed',
      element: () => alertConfirm(() => Promise.reject(networkError)),
      act: pressConfirm,
      ready: (screen) => screen.getByText('Turning on alerts could not be confirmed'),
    },
  ],
  LicenceConfirmPage: [
    {
      name: 'licence contact confirmation, before the press',
      element: () => licenceConfirm(() => Promise.resolve()),
      ready: (screen) => screen.getByRole('button', { name: 'Confirm this address' }),
    },
    {
      name: 'licence contact confirmation, confirming',
      element: () => licenceConfirm(() => new Promise<void>(() => undefined)),
      act: async (screen) => {
        await pressConfirm(screen);
        await expect
          .element(screen.getByRole('button', { name: 'Confirm this address' }))
          .toHaveAttribute('aria-busy', 'true');
      },
      ready: (screen) => screen.getByRole('button', { name: 'Confirm this address' }),
    },
    {
      name: 'licence contact confirmation, confirmed',
      element: () => licenceConfirm(() => Promise.resolve()),
      act: pressConfirm,
      ready: (screen) => screen.getByText('Address confirmed'),
    },
    {
      name: 'licence contact confirmation, not valid',
      element: () => licenceConfirm(() => Promise.reject(notValid)),
      act: pressConfirm,
      ready: (screen) =>
        screen.getByText(new RegExp(`within ${String(LICENCE_CONFIRM_LINK_DAYS)}`)),
    },
    {
      name: 'licence contact confirmation, failed',
      element: () => licenceConfirm(() => Promise.reject(networkError)),
      act: pressConfirm,
      ready: (screen) => screen.getByText('Turning on licence notices could not be confirmed'),
    },
  ],
} satisfies { readonly [K in ScannedScreen]: readonly [Scan, ...Scan[]] };

const SCHEMES = ['light', 'dark'] as const;

/**
 * The notice of a newer portal (EAX-10) is not a screen: the shell shows it above the page when a
 * served build differs from the running one. It mounts already filled, as a polite live region,
 * outside the page's own `<main>`, so it is scanned shown, beside a page with a landmark.
 */
const NEW_BUILD_SCAN = 'new build notice';
/** The same notice above a long page scrolled down, with the sticky header under it (FE-3). */
const NEW_BUILD_SCROLLED_SCAN = 'new build notice, scrolled page';
/** The notice before the session's end, above the other one: both share the strip. */
const SESSION_END_SCAN = 'session end notice with the new build notice';

/** Every scan's name, in both schemes, as the allow-list names it (without the prefix). */
const SCAN_NAMES = [
  ...Object.values(SCANS).flatMap((scans) =>
    scans.flatMap((scan: Scan) => SCHEMES.map((scheme) => `${scan.name} (${scheme})`)),
  ),
  ...SCHEMES.map((scheme) => `${NEW_BUILD_SCAN} (${scheme})`),
  ...SCHEMES.map((scheme) => `${NEW_BUILD_SCROLLED_SCAN} (${scheme})`),
  ...SCHEMES.map((scheme) => `${SESSION_END_SCAN} (${scheme})`),
];

let before = '';

beforeEach(() => {
  before = window.location.href;
  usePortalDocument();
});

afterEach(() => {
  vi.resetAllMocks();
  window.history.replaceState(null, '', before);
});

afterAll(async () => {
  // The colour scheme belongs to the page every test file shares.
  await emulateColorScheme(null);
});

describe('screens outside the route table pass the axe scan (adoption plan 4.5, item 3)', () => {
  it('scans at a phone width, measured in the frame (TST-9)', () => {
    expectPhoneWidth();
  });

  it('scans no screen twice under one name', () => {
    expect(SCAN_NAMES.length).toBe(new Set(SCAN_NAMES).size);
    // The dialogs' and the pages' names (dialogs.a11y.test.tsx, pages.a11y.test.tsx) share the
    // allow-list's namespace.
    const all = [
      ...SCAN_NAMES,
      ...DIALOG_SCAN_NAMES,
      ...DIALOG_STATE_SCAN_NAMES,
      ...PAGE_SCAN_NAMES,
    ];
    expect(all.length).toBe(new Set(all).size);
  });

  // The three files make every component scan (expectAccessible's doc): the screens here, the
  // dialogs in DIALOG_SCANS, the routed pages in PAGE_SCANS.
  it('every allow-list entry for a component scan names a scan of this file, of the dialogs or of the pages', async () => {
    expect(
      await unscannedComponentEntries([
        ...SCAN_NAMES,
        ...DIALOG_SCAN_NAMES,
        ...DIALOG_STATE_SCAN_NAMES,
        ...PAGE_SCAN_NAMES,
      ]),
      'tests/a11y-allowlist.json names a component scan no test makes: correct the name to one of SCANS here, of DIALOG_SCANS (apps/portal/src/dialogScans.test-support.tsx), of DIALOG_STATE_SCANS (apps/portal/src/dialogStateScans.test-support.tsx) or of PAGE_SCANS (apps/portal/src/pageScans.test-support.tsx), as `component: <name> (light)` or `(dark)`, or remove the entry; a scan made in another file must add its names to this check',
    ).toEqual([]);
  });

  for (const scheme of SCHEMES) {
    for (const [screenName, scans] of Object.entries(SCANS)) {
      for (const scan of scans as readonly Scan[]) {
        it(`${screenName}: ${scan.name} (${scheme})`, async () => {
          await emulateColorScheme(scheme);
          // React reports the error a failing screen catches on the console; expected here.
          const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
          try {
            const screen = await render(scan.element());
            await scan.act?.(screen);
            await expect.element(scan.ready(screen)).toBeInTheDocument();
            await expectAccessible(`${scan.name} (${scheme})`);
          } finally {
            quiet.mockRestore();
          }
        });
      }
    }
  }

  for (const scheme of SCHEMES) {
    it(`NewBuildNotice: shown for a different build (${scheme})`, async () => {
      await emulateColorScheme(scheme);
      const screen = await render(
        <div className="tx-shell__column">
          <NoticeStrip>
            <NewBuildNotice
              source={{ own: '0123456789ab', load: () => Promise.resolve('ba9876543210') }}
              onReload={() => undefined}
            />
          </NoticeStrip>
          <main id="main">
            <h1>Screens</h1>
          </main>
        </div>,
      );
      await expect.element(screen.getByText(NEW_BUILD_WORDS.fact)).toBeVisible();
      await expectAccessible(`${NEW_BUILD_SCAN} (${scheme})`);
    });
  }

  /**
   * The shell's column with the notice, the real page header and a page far taller than the
   * frame, as the shell lays them out (FE-3 of the group E review).
   */
  const longPageUnder = (firstNotice: ReactElement | null) => (
    <ShellContext value={SHELL}>
      <div className="tx-shell tx-shell--drawer">
        <div className="tx-shell__column">
          <NoticeStrip>
            {firstNotice}
            <NewBuildNotice
              source={{ own: '0123456789ab', load: () => Promise.resolve('ba9876543210') }}
              onReload={() => undefined}
            />
          </NoticeStrip>
          <PageHeader title="Screens" global={null} />
          <main id="main" tabIndex={-1} style={{ blockSize: '4000px' }}>
            <p>A long page.</p>
          </main>
        </div>
      </div>
    </ShellContext>
  );
  const noticeOverLongPage = longPageUnder(null);

  /** Fails unless the strip is at the top of the frame and the page header just under it. */
  async function expectNoticeAboveHeader(): Promise<void> {
    const strip = document.querySelector('.tx-notice-strip');
    const header = document.querySelector('.tx-page-header');
    if (strip === null || header === null) throw new Error('the notice or the page header is gone');
    await expect.poll(() => strip.getBoundingClientRect().top).toBe(0);
    // The strip's height reaches the header through the page's --tx-notice-h.
    await expect
      .poll(() => header.getBoundingClientRect().top)
      .toBeCloseTo(strip.getBoundingClientRect().height, 0);
    expect(strip.getBoundingClientRect().height).toBeGreaterThan(40);
  }

  for (const scheme of SCHEMES) {
    it(`NewBuildNotice: stays above the sticky page header on a page scrolled down (${scheme}, FE-3)`, async () => {
      await emulateColorScheme(scheme);
      const screen = await render(noticeOverLongPage);
      await expect.element(screen.getByText(NEW_BUILD_WORDS.fact)).toBeVisible();
      window.scrollTo(0, 1500);
      await expect.poll(() => window.scrollY).toBeGreaterThan(1000);
      await expect.element(screen.getByText(NEW_BUILD_WORDS.fact)).toBeInViewport();
      await expectNoticeAboveHeader();
      await expectAccessible(`${NEW_BUILD_SCROLLED_SCAN} (${scheme})`);
    });
  }

  for (const scheme of SCHEMES) {
    it(`SessionEndNotice: with the reload notice in one strip, the header under both (${scheme})`, async () => {
      await emulateColorScheme(scheme);
      const session = sessionFor('owner', {
        expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      });
      const router = createMemoryRouter([
        {
          path: '/',
          element: (
            <AuthenticatedProvider session={session}>
              {longPageUnder(<SessionEndNotice />)}
            </AuthenticatedProvider>
          ),
        },
      ]);
      const screen = await render(<RouterProvider router={router} />);
      await expect.element(screen.getByText(NEW_BUILD_WORDS.fact)).toBeInTheDocument();
      window.scrollTo(0, 1500);
      await expect.poll(() => window.scrollY).toBeGreaterThan(1000);
      await expect.element(screen.getByText(/^Your session ends at/)).toBeInViewport();
      await expectNoticeAboveHeader();
      const [first, second] = document.querySelectorAll('.tx-notice-strip > .tx-banner');
      if (first === undefined || second === undefined) throw new Error('a notice is missing');
      expect(second.getBoundingClientRect().top).toBeGreaterThan(
        first.getBoundingClientRect().bottom,
      );
      await expectAccessible(`${SESSION_END_SCAN} (${scheme})`);
    });
  }

  it('NewBuildNotice: with the unsaved-draft sentence on a phone the strip stays within 40% of the screen, and the header under it (FE-3)', async () => {
    const screen = await render(
      <UnsavedWorkContext
        value={{
          count: 1,
          hold: () => () => undefined,
          guard: () => () => undefined,
          heldNow: () => true,
          askBeforeLeaving: () => false,
        }}
      >
        {noticeOverLongPage}
      </UnsavedWorkContext>,
    );
    await expect.element(screen.getByText(NEW_BUILD_WORDS.unsaved)).toBeInTheDocument();
    window.scrollTo(0, 1500);
    await expect.poll(() => window.scrollY).toBeGreaterThan(1000);
    await expectNoticeAboveHeader();
    const strip = document.querySelector('.tx-notice-strip');
    expect(strip?.getBoundingClientRect().height).toBeLessThanOrEqual(window.innerHeight * 0.4 + 1);
  });

  it('NewBuildNotice: the header keeps its offset at a desktop width, and starts at the top without the notice (FE-3)', async () => {
    const { innerWidth, innerHeight } = window;
    await page.viewport(1280, 800);
    try {
      const screen = await render(noticeOverLongPage);
      await expect.element(screen.getByText(NEW_BUILD_WORDS.fact)).toBeVisible();
      window.scrollTo(0, 1500);
      await expect.poll(() => window.scrollY).toBeGreaterThan(1000);
      await expectNoticeAboveHeader();
      // No notice (the served build is the running one): the header sticks at the very top.
      await screen.unmount();
      const without = await render(
        <ShellContext value={SHELL}>
          <div className="tx-shell tx-shell--drawer">
            <div className="tx-shell__column">
              <NoticeStrip>
                <NewBuildNotice
                  source={{ own: '0123456789ab', load: () => Promise.resolve('0123456789ab') }}
                  onReload={() => undefined}
                />
              </NoticeStrip>
              <PageHeader title="Screens" global={null} />
              <main id="main" tabIndex={-1} style={{ blockSize: '4000px' }} />
            </div>
          </div>
        </ShellContext>,
      );
      await expect.element(without.getByRole('heading', { name: 'Screens' })).toBeVisible();
      window.scrollTo(0, 1500);
      await expect.poll(() => window.scrollY).toBeGreaterThan(1000);
      const header = document.querySelector('.tx-page-header');
      expect(header?.getBoundingClientRect().top).toBe(0);
    } finally {
      await page.viewport(innerWidth, innerHeight);
    }
  });
});
