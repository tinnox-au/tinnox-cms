/**
 * Accessibility scans of the routed pages at a phone width (adoption plan step 42, TST-9 and
 * FE-7 of the review of 2026-11-29): every page of the route table, in the real application
 * frame (the session gate's provider, the shell with its navigation drawer, the page) and in
 * light and dark, with the rule set, allow-list and verdict of the e2e scans (a11y.test-support.ts).
 * The e2e sweep (tests/e2e/11-accessibility.spec.ts) scans the same pages at 1280 x 900 against
 * the real stack; this file needs no stack, so it runs on every push, and the frame's width is a
 * phone's (measured below, not assumed).
 *
 * Which pages exist is read from the route manifest (`PAGE_ROUTES`), not written here: a page
 * added to routes.manifest.ts without an entry in PAGE_SCANS fails typecheck, and fails the
 * coverage test below by its path.
 * States, roles and widths no scan reaches (FE-10, card CMS-47): residual RES-93 in
 * docs/security/controls.json.
 */
import { createMemoryRouter, matchPath, RouterProvider } from 'react-router-dom';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import {
  emulateColorScheme,
  expectAccessible,
  expectPhoneWidth,
  usePortalDocument,
} from './a11y.test-support.ts';
import { apiClient } from './api/index.ts';
import { routes } from './App.tsx';
import {
  PAGE_SCANS,
  PAGE_SCAN_NAMES,
  pageScanName,
  serveOrganisation,
  type PageScan,
} from './pageScans.test-support.tsx';
import { BUILD_META_NAME } from './lib/buildId.ts';
import { ID } from './lib/mediaLibrary.test-support.ts';
import { PAGE_ROUTES } from './routes.manifest.ts';
import { AuthenticatedProvider } from './session/AuthenticatedSession.tsx';
import { SessionProvider, useSessionState } from './session/SessionContext.tsx';
import { sessionFor } from './session/session.test-support.tsx';
import { NEW_BUILD_WORDS } from './shell/NewBuildNotice.tsx';
import './styles/index.css';

// Every endpoint is a mock that answers nothing until serveOrganisation says what it reads; the
// session check answers an Owner (the session gate reads it, as it does in the application).
vi.mock('./api/index.ts', () => {
  const endpoints = new Map<string | symbol, ReturnType<typeof vi.fn>>();
  const noUnsubscribe = () => () => undefined;
  return {
    api: new Proxy(
      {},
      {
        get: (_target, name) => {
          let endpoint = endpoints.get(name);
          if (endpoint === undefined) {
            endpoint = vi.fn();
            endpoints.set(name, endpoint);
          }
          return endpoint;
        },
      },
    ),
    apiClient: { loadSession: vi.fn(), clearSession: vi.fn() },
    onUnauthenticated: noUnsubscribe,
    onForbidden: noUnsubscribe,
    onSessionChanged: noUnsubscribe,
  };
});

const SCHEMES = ['light', 'dark'] as const;

/** The scan of a manifest pattern, or undefined when PAGE_SCANS has none (typecheck forbids that). */
const scanOf = (path: string): PageScan | undefined =>
  (PAGE_SCANS as Readonly<Record<string, PageScan>>)[path];

/** What App.tsx's Gate does once the session is read: the signed-in provider, then the router. */
function SignedIn({ at }: { readonly at: string }) {
  const { state } = useSessionState();
  if (state.status !== 'authenticated') return null;
  return (
    <AuthenticatedProvider session={state.session}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [at] })} />
    </AuthenticatedProvider>
  );
}

let before = '';

beforeEach(() => {
  before = window.location.href;
  usePortalDocument();
  serveOrganisation();
  vi.mocked(apiClient.loadSession).mockResolvedValue(sessionFor('owner'));
});

afterEach(async () => {
  // The page leaves first: a poll of the dashboard or the shell would otherwise read an endpoint
  // that was just reset and answers nothing.
  await cleanup();
  vi.resetAllMocks();
  window.history.replaceState(null, '', before);
});

afterAll(async () => {
  // The colour scheme belongs to the page every test file shares.
  await emulateColorScheme(null);
});

describe('routed pages pass the axe scan at a phone width (adoption plan step 42)', () => {
  it('scans at a phone width, measured in the frame', () => {
    expectPhoneWidth();
  });

  it('has a scan for every page of the route manifest, opening that page, under one name each', () => {
    for (const entry of PAGE_ROUTES) {
      const scan = scanOf(entry.path);
      expect(
        scan,
        `routes.manifest.ts has the page ${entry.path} and PAGE_SCANS (apps/portal/src/pageScans.test-support.tsx) has no scan for it: add one, keyed by that path`,
      ).toBeDefined();
      expect(
        matchPath({ path: entry.path, end: true }, scan?.at ?? ''),
        `the scan of ${entry.path} opens ${scan?.at ?? ''}, which that route does not match`,
      ).not.toBeNull();
    }
    expect(Object.keys(PAGE_SCANS).sort()).toEqual(PAGE_ROUTES.map((entry) => entry.path).sort());
    expect(PAGE_SCAN_NAMES.length).toBe(new Set(PAGE_SCAN_NAMES).size);
  });

  for (const scheme of SCHEMES) {
    for (const entry of PAGE_ROUTES) {
      const scan = scanOf(entry.path);
      it(`${entry.path}: ${scan?.name ?? 'no scan'} (${scheme})`, async () => {
        expect(scan, `no scan for ${entry.path}`).toBeDefined();
        if (scan === undefined) return;
        await emulateColorScheme(scheme);
        const screen = await render(
          <SessionProvider>
            <SignedIn at={scan.at} />
          </SessionProvider>,
        );
        const ready = scan.ready(screen);
        for (const locator of Array.isArray(ready) ? ready : [ready]) {
          await expect.element(locator).toBeInTheDocument();
        }
        await expectAccessible(pageScanName(scan, scheme));
      });
    }
  }

  // FE-3 of the group E review: the notice's strip sets the header's offset through the column
  // AppShell puts it in, so this runs the real shell and a real editor page, not a stand-in.
  it('the reload notice stays above the editor page header on a page scrolled down (FE-3)', async () => {
    const meta = document.createElement('meta');
    meta.name = BUILD_META_NAME;
    meta.content = '0123456789ab';
    document.head.append(meta);
    const served = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() =>
        Promise.resolve(new Response(`<meta name="${BUILD_META_NAME}" content="ba9876543210">`)),
      );
    try {
      const screen = await render(
        <SessionProvider>
          <SignedIn at={`/apps/${ID(1)}`} />
        </SessionProvider>,
      );
      await expect.element(screen.getByRole('heading', { name: 'Clock 1' })).toBeInTheDocument();
      await expect.element(screen.getByText(NEW_BUILD_WORDS.fact)).toBeVisible();
      const column = document.querySelector<HTMLElement>('.tx-shell__column');
      const strip = document.querySelector('.tx-new-build');
      const header = document.querySelector('.tx-page-header');
      if (column === null || strip === null || header === null) throw new Error('no shell');
      // The strip is a direct child of the column: publishHeight writes the offset there.
      expect(strip.parentElement).toBe(column);
      // The page is short: make the column tall enough for the header to stay stuck.
      const filler = document.createElement('div');
      filler.style.blockSize = '4000px';
      column.append(filler);
      window.scrollTo(0, 1500);
      await expect.poll(() => window.scrollY).toBeGreaterThan(1000);
      await expect.poll(() => strip.getBoundingClientRect().top).toBe(0);
      await expect
        .poll(() => header.getBoundingClientRect().top)
        .toBeCloseTo(strip.getBoundingClientRect().height, 0);
      expect(column.style.getPropertyValue('--tx-notice-h')).not.toBe('');
    } finally {
      served.mockRestore();
      meta.remove();
    }
  });
});
