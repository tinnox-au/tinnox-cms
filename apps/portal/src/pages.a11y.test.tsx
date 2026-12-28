/**
 * Accessibility scans of the routed pages at a phone width (adoption plan step 42, TST-9 and
 * FE-7 of the review of 2026-11-29): every page of the route table, in the real application
 * frame (the session gate's provider, the shell with its navigation drawer, the page) and in
 * light and dark, with the rule set, allow-list and verdict of the e2e scans (a11y.test-support.ts).
 * The e2e sweep (tests/e2e/11-accessibility.spec.ts) scans the same pages at 1280 x 900 against
 * the real stack; this file needs no stack and runs in the CI quality job at a phone width
 * (measured below, not assumed).
 *
 * Which pages exist is read from the route manifest (`PAGE_ROUTES`), not written here: a page
 * added to routes.manifest.ts without an entry in PAGE_SCANS fails typecheck, and fails the
 * coverage test below by its path.
 * Also as an Editor and a Viewer, at 768 px (one page per layout) and with a row selected (CMS-47);
 * what no scan reaches yet (FE-10): residual RES-93 in docs/security/controls.json.
 */
import { createMemoryRouter, matchPath, RouterProvider } from 'react-router-dom';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import {
  emulateColorScheme,
  expectAccessible,
  expectPhoneWidth,
  usePortalDocument,
} from './a11y.test-support.ts';
import { api, apiClient } from './api/index.ts';
import { routes } from './App.tsx';
import {
  DIRECTORY_PAGE_SCANS,
  LICENCE_SCANS,
  LINK_OPENS_SCANS,
  MID_WIDTH,
  MID_WIDTH_PAGES,
  PAGE_SCANS,
  PAGE_SCAN_NAMES,
  pageScanName,
  pagesOpenTo,
  SCANNED_ROLES,
  serveOrganisation,
  type PageScan,
  type PageVariant,
} from './pageScans.test-support.tsx';
import { expectSelectionBarFits, PHONE_WIDTH } from './ui/selectionBar.test-support.ts';
import { display } from './dialogScans.test-support.tsx';
import { BUILD_META_NAME } from './lib/buildId.ts';
import { app, ID } from './lib/mediaLibrary.test-support.ts';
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
    onLicenceRefused: noUnsubscribe,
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

/** The list pages that hold a SelectionBar, each with a row to tick. */
const SELECTION_LISTS = [
  { name: 'playlists', at: '/playlists', row: 'Playlist 8', checkbox: /^Select Playlist 8/ },
  { name: 'screens', at: '/screens', row: 'Reception', checkbox: /^Select Reception/ },
  {
    name: 'media library',
    at: '/media',
    row: 'Breakfast menu',
    checkbox: /^Select Breakfast menu/,
  },
] as const;

let before = '';
// The frame's own size, read when the file loads (see expectPhoneWidth in a11y.test-support.ts).
const FRAME = { width: window.innerWidth, height: window.innerHeight };

/** Opens a scan's page in the real frame, waits for its data and scans it as `variant`. */
async function scanPage(
  scan: PageScan,
  scheme: (typeof SCHEMES)[number],
  variant: PageVariant = {},
): Promise<void> {
  await emulateColorScheme(scheme);
  vi.mocked(apiClient.loadSession).mockResolvedValue(
    sessionFor(
      variant.role ?? 'owner',
      scan.features === undefined ? {} : { features: scan.features },
    ),
  );
  if (variant.width !== undefined) await page.viewport(variant.width, 1024);
  const screen = await render(
    <SessionProvider>
      <SignedIn at={scan.at} />
    </SessionProvider>,
  );
  const ready =
    (variant.role === undefined ? undefined : scan.readyAs?.[variant.role])?.(screen) ??
    scan.ready(screen);
  for (const locator of Array.isArray(ready) ? ready : [ready]) {
    await expect.element(locator).toBeInTheDocument();
  }
  if (variant.width !== undefined) expect(window.innerWidth).toBe(variant.width);
  await expectAccessible(pageScanName(scan, scheme, variant));
}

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
  await page.viewport(FRAME.width, FRAME.height);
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
        await scanPage(scan, scheme);
      });
    }
  }

  // Card CMS-47 (FE-10): the roles that see fewer controls, on each page they can open. A page
  // behind a permission they lack shows the page of a role that may not, which the shell
  // screens scan (shellScreens.a11y.test.tsx).
  for (const role of SCANNED_ROLES) {
    for (const scheme of SCHEMES) {
      for (const entry of pagesOpenTo(role)) {
        const scan = scanOf(entry.path);
        it(`as ${role}, ${entry.path}: ${scan?.name ?? 'no scan'} (${scheme})`, async () => {
          expect(scan, `no scan for ${entry.path}`).toBeDefined();
          if (scan === undefined) return;
          await scanPage(scan, scheme, { role });
        });
      }
    }
  }

  it('the roles scanned open every page that no permission guards, and the guarded ones they may', () => {
    const unguarded = PAGE_ROUTES.filter((entry) => !('permission' in entry)).map(
      (entry) => entry.path,
    );
    for (const role of SCANNED_ROLES) {
      const open = pagesOpenTo(role).map((entry) => entry.path);
      expect(open).toEqual(expect.arrayContaining(unguarded));
    }
    // The Viewer cannot add a screen; the Editor can; neither manages people or alert addresses.
    const viewer = pagesOpenTo('viewer').map((entry) => entry.path);
    expect(viewer).not.toContain('/users');
    expect(viewer).not.toContain('/settings/alerts');
    expect(viewer).not.toContain('/screens/new');
    const editor = pagesOpenTo('editor').map((entry) => entry.path);
    expect(editor).not.toContain('/users');
    expect(editor).not.toContain('/settings/alerts');
    expect(editor).toContain('/screens/new');
  });

  // One page for each layout at a width between a phone's and a desktop's; the rest share them.
  for (const scheme of SCHEMES) {
    for (const path of MID_WIDTH_PAGES) {
      const scan = scanOf(path);
      it(`at ${String(MID_WIDTH)} px, ${path}: ${scan?.name ?? 'no scan'} (${scheme})`, async () => {
        expect(scan, `no scan for ${path}`).toBeDefined();
        if (scan === undefined) return;
        await scanPage(scan, scheme, { width: MID_WIDTH });
      });
    }
  }

  for (const scheme of SCHEMES) {
    for (const scan of LINK_OPENS_SCANS) {
      it(`${scan.name} (${scheme})`, async () => {
        scan.serve();
        await scanPage(scan, scheme);
      });
    }
  }

  // The sliders of the layout canvas, which the scans of the page have at rest: one in use.
  for (const scheme of SCHEMES) {
    it(`the layout editor with an edge in use (${scheme})`, async () => {
      await emulateColorScheme(scheme);
      const screen = await render(
        <SessionProvider>
          <SignedIn at={PAGE_SCANS['/layouts/:id'].at} />
        </SessionProvider>,
      );
      const edge = screen.getByRole('slider').first();
      await expect.element(edge).toBeInTheDocument();
      (edge.element() as HTMLElement).focus();
      await expect.element(edge).toHaveAttribute('data-aimed', 'true');
      await expectAccessible(`page layout editor, edge in use (${scheme})`);
    });
  }

  // The screen page's Sound tab with the most it shows: Mute in the header, the switch, the slider,
  // and the steps for a browser that refuses sound (CMS-242).
  for (const scheme of SCHEMES) {
    it(`the screen page's Sound tab, sound on and refused (${scheme})`, async () => {
      await emulateColorScheme(scheme);
      vi.mocked(api.getDisplay).mockResolvedValue(
        display(1, { name: 'Lobby', sound: { muted: false, volume: 50 } }),
      );
      const status = await api.getDisplayStatus(ID(1));
      vi.mocked(api.getDisplayStatus).mockResolvedValue({
        ...status,
        playerSoftware: { kind: 'browser', version: '0.9.0' },
        reportedSound: 'blocked',
      });
      const screen = await render(
        <SessionProvider>
          <SignedIn at={`/screens/${ID(1)}?tab=sound`} />
        </SessionProvider>,
      );
      await expect.element(screen.getByTestId('screen-detail-sound-allow')).toBeVisible();
      await expect.element(screen.getByTestId('screen-detail-mute')).toBeVisible();
      await expectAccessible(`page screen, Sound tab (${scheme})`);
    });
  }

  // The organisation's licence in each state but active (licence spec section 7): the banner,
  // read by a different role each time, the Licence page with no licence and with an ended and a
  // void one, and the screens count over the limit.
  for (const scheme of SCHEMES) {
    for (const scan of LICENCE_SCANS) {
      it(`licence: ${scan.name} (${scheme})`, async () => {
        await emulateColorScheme(scheme);
        vi.mocked(apiClient.loadSession).mockResolvedValue(
          sessionFor(scan.role, { licence: scan.licence() }),
        );
        scan.serve?.();
        const screen = await render(
          <SessionProvider>
            <SignedIn at={scan.at} />
          </SessionProvider>,
        );
        await scan.act?.(screen);
        const ready = scan.ready(screen);
        for (const locator of Array.isArray(ready) ? ready : [ready]) {
          await expect.element(locator).toBeInTheDocument();
        }
        // The words in the product are "licence" and "licence number", never "key" (licence
        // spec section 10, item 20): not in the banner, the page, a dialog or a note.
        expect(document.body.textContent ?? '').not.toMatch(/\bkeys?\b/i);
        await expectAccessible(
          `page ${scan.name} (${scheme})`,
          scan.dialogOpen === true ? { dialogOpen: true } : {},
        );
      });
    }
  }

  // Card CMS-142: the app editor with a Directory open, a paged one and the read-only table.
  for (const scheme of SCHEMES) {
    for (const scan of DIRECTORY_PAGE_SCANS) {
      it(`${scan.name} (${scheme})`, async () => {
        await emulateColorScheme(scheme);
        vi.mocked(apiClient.loadSession).mockResolvedValue(sessionFor(scan.role));
        vi.mocked(api.getApp).mockResolvedValue(
          app(1, {
            name: 'Lobby directory',
            content: { type: 'directory', settings: scan.settings },
          }),
        );
        const screen = await render(
          <SessionProvider>
            <SignedIn at={`/apps/${ID(1)}`} />
          </SessionProvider>,
        );
        const ready = scan.ready(screen);
        for (const locator of Array.isArray(ready) ? ready : [ready]) {
          await expect.element(locator).toBeInTheDocument();
        }
        await expectAccessible(`page ${scan.name} (${scheme})`);
      });
    }
  }

  // Card CMS-47 (FE-10): the bar of a list page with rows ticked, which no first-state scan shows.
  // The viewport is set to a phone's, so the bar is the one a phone shows; it is scanned, and measured.
  for (const scheme of SCHEMES) {
    for (const list of SELECTION_LISTS) {
      it(`${list.name} with a row selected: the selection bar (${scheme})`, async () => {
        await emulateColorScheme(scheme);
        await page.viewport(PHONE_WIDTH, 896);
        vi.mocked(apiClient.loadSession).mockResolvedValue(sessionFor('owner'));
        const screen = await render(
          <SessionProvider>
            <SignedIn at={list.at} />
          </SessionProvider>,
        );
        await expect.element(screen.getByText(list.row).first()).toBeInTheDocument();
        await screen.getByRole('checkbox', { name: list.checkbox }).click();
        await expect.element(screen.getByRole('region', { name: /^Selected / })).toBeVisible();
        expectSelectionBarFits(PHONE_WIDTH);
        await expectAccessible(`page ${list.name}, a row selected (${scheme})`);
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
      const strip = document.querySelector('.tx-notice-strip');
      const header = document.querySelector('.tx-page-header');
      if (column === null || strip === null || header === null) throw new Error('no shell');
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
      expect(document.documentElement.style.getPropertyValue('--tx-notice-h')).not.toBe('');
    } finally {
      served.mockRestore();
      meta.remove();
    }
  });
});
