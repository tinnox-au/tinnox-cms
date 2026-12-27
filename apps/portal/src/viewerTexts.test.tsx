/**
 * What the Viewer reads on a page with nothing to show, or that failed to load (adoption plan
 * step 44a; FE-7 of the review of 2026-11-29): the empty state of each list and every error
 * notice, in the real application frame, as the Viewer, who changes nothing. The e2e walk
 * (tests/e2e/11-accessibility.spec.ts) judges pages that hold data; its organisation has no
 * empty list and no failing endpoint, so these states were never read as a Viewer. The words are
 * judged by the walk's own rules (packages/domain/src/viewer-wording.ts): a sentence that opens
 * with an instruction word, or an enabled button or link named by one, fails the case with the
 * message of the walk. The walk in dark mode stays an e2e test.
 */
import { permissionsOf } from '@tinnox/domain';
import { controlWord, instructionsIn } from '@tinnox/domain';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { usePortalDocument } from './a11y.test-support.ts';
import { apiClient, api } from './api/index.ts';
import { ApiRequestError } from './api/client.ts';
import { routes } from './App.tsx';
import { ID, media } from './lib/mediaLibrary.test-support.ts';
import { AuthenticatedProvider } from './session/AuthenticatedSession.tsx';
import { SessionProvider, useSessionState } from './session/SessionContext.tsx';
import {
  COMING_LICENCE,
  endingSoonFrom,
  HELD_LICENCE,
  LOCKED_LICENCE,
  OVER_LIMIT_LICENCE,
  sessionFor,
  TRYOUT_LICENCE,
  WARNED_LICENCE,
} from './session/session.test-support.tsx';
import './styles/index.css';

// Every endpoint is a mock. In `failing` mode each answers with the error the test sets; the
// cases of an empty organisation say what each endpoint a page reads answers instead.
const failing = vi.hoisted((): { with: Error | null } => ({ with: null }));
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
            endpoint = vi.fn(() =>
              failing.with === null ? undefined : Promise.reject(failing.with),
            );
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

/** The signed-in provider and the router, once the session is read (App.tsx's Gate). */
function SignedIn({ at }: { readonly at: string }) {
  const { state } = useSessionState();
  if (state.status !== 'authenticated') return null;
  return (
    <AuthenticatedProvider session={state.session}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [at] })} />
    </AuthenticatedProvider>
  );
}

const SITE = { id: ID(9), name: 'Main site', timezone: 'Australia/Melbourne' };
const NO_FILES = { items: [], storage: { usedBytes: 0, limitBytes: 1_000_000_000 } };

/** An organisation that has nothing: every list an empty page reads answers empty. */
function serveNothing(): void {
  vi.mocked(api.listSites).mockResolvedValue([SITE]);
  vi.mocked(api.listDisplays).mockResolvedValue([]);
  vi.mocked(api.listDisplayStatuses).mockResolvedValue([]);
  vi.mocked(api.listMedia).mockResolvedValue(NO_FILES);
  vi.mocked(api.listTags).mockResolvedValue([]);
  vi.mocked(api.listFolders).mockResolvedValue([]);
  vi.mocked(api.listApps).mockResolvedValue([]);
  vi.mocked(api.listPlaylists).mockResolvedValue([]);
  vi.mocked(api.listSchedules).mockResolvedValue([]);
  vi.mocked(api.listLayouts).mockResolvedValue([]);
  vi.mocked(api.getPushPlan).mockResolvedValue({ items: [], pendingCount: 0 });
  vi.mocked(api.listAudit).mockResolvedValue({ items: [], nextBefore: null });
  vi.mocked(api.getOverview).mockResolvedValue({
    displays: {
      total: 0,
      paired: 0,
      bySummary: {
        held: 0,
        unpaired: 0,
        nothing_published: 0,
        awaiting_player: 0,
        stale: 0,
        updating: 0,
        error: 0,
        standing_by: 0,
        in_sync: 0,
      },
    },
    media: {
      total: 0,
      ready: 0,
      processing: 0,
      failed: 0,
      usedBytes: 0,
      limitBytes: 1_000_000_000,
    },
    playlists: { total: 0 },
    pendingPushCount: 0,
  });
}

let before = '';

beforeEach(() => {
  before = window.location.href;
  usePortalDocument();
});

afterEach(async () => {
  await cleanup();
  failing.with = null;
  vi.resetAllMocks();
  window.history.replaceState(null, '', before);
});

type Role = 'viewer' | 'editor';

/** Opens `at` as `role` and returns the page's own area once `ready` shows. */
async function open(
  role: Role,
  at: string,
  ready: (
    screen: Awaited<ReturnType<typeof render>>,
  ) => ReturnType<Awaited<ReturnType<typeof render>>['getByText']>,
  features?: {
    webPages: boolean;
    wayfinding: boolean;
    directory: boolean;
    manifestV8: boolean;
    manifestV9: boolean;
  },
) {
  vi.mocked(apiClient.loadSession).mockResolvedValue(
    sessionFor(role, features === undefined ? {} : { features }),
  );
  const screen = await render(
    <SessionProvider>
      <SignedIn at={at} />
    </SessionProvider>,
  );
  await expect.element(ready(screen)).toBeInTheDocument();
  const main = document.querySelector('main');
  if (main === null) throw new Error(`${at} shows no main area`);
  return main;
}

/** The visible text of the area, one block per line, and the names of its enabled actions. */
function wordsOf(main: HTMLElement): { readonly blocks: string[]; readonly actions: string[] } {
  const blocks = main.innerText
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line !== '');
  const actions = Array.from(
    main.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]):not([aria-disabled="true"]), [role="menuitem"]',
    ),
  )
    .map((element) =>
      (element.getAttribute('aria-label') ?? element.innerText).replace(/\s+/g, ' ').trim(),
    )
    .filter((name) => name !== '');
  return { blocks, actions };
}

/** What the walk would say about the area as the Viewer, in its words; empty when it passes. */
function verdict(at: string, main: HTMLElement): string[] {
  const { blocks, actions } = wordsOf(main);
  const report: string[] = [];
  for (const hit of instructionsIn(blocks)) {
    report.push(
      `${at}: "${hit.sentence}" tells the Viewer to ${hit.word.toLowerCase()}, which their role cannot do (SCR-18): keep the fact and drop the instruction with a Guided entry of apps/portal/src/lib/guidance.ts`,
    );
  }
  for (const name of actions) {
    const word = controlWord(name);
    if (word !== null) {
      report.push(
        `${at}: the action "${name}" offers a change ("${word}") the Viewer cannot make: render it only when useCan(<key>) is true`,
      );
    }
  }
  return report;
}

/**
 * Each page with nothing to show: where it opens, the title of its empty state, and what it says.
 * Not held (TST-7 of the group E review): this list and PAGES below are written by hand and are
 * not tied to PAGE_ROUTES, so a page added to the route table is covered only when it is added here.
 * Residual RES-79 in docs/security/controls.json.
 */
const EMPTY_PAGES = [
  {
    at: '/dashboard',
    title: 'No screens yet',
    says: 'An editor adds screens and pairs their players. What the players report then shows here.',
  },
  { at: '/screens', title: 'No screens yet', says: 'An editor adds screens.' },
  { at: '/media', title: 'No media yet', says: 'An editor adds media.' },
  { at: '/playlists', title: 'No playlists yet', says: 'An editor creates playlists.' },
  { at: '/schedules', title: 'No schedules yet', says: 'An editor creates schedules.' },
  { at: '/layouts', title: 'No layouts yet', says: 'An editor creates layouts.' },
  { at: '/apps', title: 'No apps yet', says: 'An editor creates apps.' },
  {
    at: '/settings/tags',
    title: 'No folders yet',
    says: 'Folders group files in the media library. An editor creates them there.',
  },
  { at: '/settings/tags', title: 'No media tags yet', says: 'An editor adds tags.' },
] as const;

describe('the Viewer reads the empty states of the lists (SCR-18 to SCR-20, FE-7)', () => {
  beforeEach(serveNothing);

  it.each(EMPTY_PAGES)(
    '$at, $title: says who adds one, and tells the Viewer nothing to do',
    async ({ at, title, says }) => {
      const main = await open('viewer', at, (screen) => screen.getByText(title).first());
      expect(main.innerText).toMatch(says);
      expect(verdict(at, main)).toEqual([]);
    },
  );

  it('/apps/wayfinding, with no Wayfinding app: says who adds one, and tells the Viewer nothing to do', async () => {
    vi.mocked(api.listWayfindingMaps).mockResolvedValue([]);
    vi.mocked(api.listWayfindingApps).mockResolvedValue([]);
    const main = await open(
      'viewer',
      '/apps/wayfinding',
      (screen) => screen.getByText(/No Wayfinding apps yet\./),
      { webPages: false, wayfinding: true, directory: true, manifestV8: true, manifestV9: false },
    );
    expect(main.innerText).toMatch('An editor adds Wayfinding apps.');
    expect(verdict('/apps/wayfinding', main)).toEqual([]);
  });

  it('a media kind with no file in a library that has others says the same', async () => {
    vi.mocked(api.listMedia).mockResolvedValue({
      items: [media(1, 'video', { name: 'Welcome film' })],
      storage: { usedBytes: 1000, limitBytes: 1_000_000_000 },
    });
    const main = await open('viewer', '/media/images', (screen) =>
      screen.getByText('No images yet'),
    );
    expect(wordsOf(main).blocks).toContain('An editor adds media.');
    expect(verdict('/media/images', main)).toEqual([]);
  });

  it('is not satisfied by silence: an Editor on the same pages is told what to do, and the check says so', async () => {
    const main = await open('editor', '/screens', (screen) =>
      screen.getByText('No screens yet').first(),
    );
    const found = instructionsIn(wordsOf(main).blocks).map((hit) => hit.word);
    expect(found).toContain('Add');
    // The Editor holds what the Viewer lacks, so the difference is the role and nothing else.
    expect(permissionsOf('editor')).toContain('screen.setup');
    expect(permissionsOf('viewer')).not.toContain('screen.setup');
  });
});

describe('the Viewer reads the error notices of the pages (SCR-18 to SCR-20, FE-7)', () => {
  const ERRORS = [
    {
      kind: 'a request that never arrived',
      error: () =>
        new ApiRequestError({
          status: 0,
          code: 'network_error',
          message: 'The server could not be reached. Check the connection and try again.',
          fromApi: false,
        }),
    },
    {
      kind: 'an answer the portal cannot read',
      error: () =>
        new ApiRequestError({
          status: 200,
          code: 'invalid_response',
          message:
            'The server sent a response this version of the portal does not understand. Nothing was assumed from it.',
          fromApi: false,
        }),
    },
    {
      kind: 'a server error',
      error: () =>
        new ApiRequestError({
          status: 500,
          code: 'internal_error',
          message: 'The server hit a problem and could not answer.',
          fromApi: true,
          requestId: 'not-a-real-one',
        }),
    },
  ];
  // The error cases below are ready on any `role="alert"`, which may be one outside `main` that
  // shows before the page's own notice does; they then read the page a moment early (TST-7).
  const PAGES = [
    '/dashboard',
    '/screens',
    '/media',
    '/playlists',
    '/schedules',
    '/layouts',
    '/apps',
    '/settings',
    '/settings/tags',
  ];

  it.each(ERRORS.flatMap((entry) => PAGES.map((at) => ({ ...entry, at }))))(
    '$at after $kind: the notice states what failed and offers nothing the Viewer cannot do',
    async ({ at, error }) => {
      failing.with = error();
      // The session check answers; everything else a page reads fails.
      const main = await open('viewer', at, (screen) => screen.getByRole('alert').first());
      expect(verdict(at, main)).toEqual([]);
    },
  );
});

/**
 * The licence banner as the Viewer reads it (licence spec section 7): the fact, and no
 * instruction, since a Viewer changes nothing whatever the licence; and the Licence page, which
 * every role opens. The Viewer walk's organisation is active, with no banner.
 */
describe('the Viewer reads the licence banner and the Licence page (licence spec 7)', () => {
  beforeEach(serveNothing);

  const BANNERS = [
    {
      state: 'try-out',
      licence: () => TRYOUT_LICENCE,
      says: /^This is a try-out\. You can look around; nothing can be changed yet\.$/,
    },
    {
      state: 'locked',
      licence: () => LOCKED_LICENCE,
      says: /^Your licence ended on 30 June 2028\. Screens keep playing for now\. Nothing can be changed until it is renewed\.$/,
    },
    {
      state: 'ending soon',
      licence: () => endingSoonFrom(Date.now()),
      says: /^Your licence ends on \d{1,2} [A-Z][a-z]+ \d{4}\. After that, nothing can be changed until it is renewed, and screens keep playing for at least 30 days after we e-mail that it has ended\.$/,
    },
    // The e-mail phase's rows (docs/licence-email-phase-design.md section 15; decision 22).
    {
      state: 'warned of the hold',
      licence: () => WARNED_LICENCE,
      says: /^Your licence ended on 30 June 2028\. Screens keep playing until 31 July 2028; from 1 August 2028 they show a holding screen\. Nothing can be changed until it is renewed\.$/,
    },
    {
      state: 'held',
      licence: () => HELD_LICENCE,
      says: /^Your licence ended on 30 June 2028\. Your screens show a holding screen until it is renewed\. Nothing can be changed until then\.$/,
    },
    {
      state: 'screens parked',
      licence: () => OVER_LIMIT_LICENCE,
      says: /^17 screens are parked: 37 are connected and this organisation has 20 screen licences\. They keep playing what they have but get nothing new, and each shows a holding screen 30 days after we e-mail that it is parked\.$/,
    },
    {
      state: 'fewer screens coming',
      licence: () => COMING_LICENCE,
      says: /^From 3 March 2027 this organisation will have 20 screen licences, and 25 screens are connected\. If nothing changes, the 5 screens added last will be parked from that day\. The Screens page shows which\.$/,
    },
  ] as const;

  it.each(BANNERS)(
    '$state: the banner states the fact only, and the page tells the Viewer nothing to do',
    async ({ licence, says }) => {
      vi.mocked(apiClient.loadSession).mockResolvedValue(
        sessionFor('viewer', { licence: licence() }),
      );
      const screen = await render(
        <SessionProvider>
          <SignedIn at="/dashboard" />
        </SessionProvider>,
      );
      await expect.element(screen.getByTestId('licence-banner')).toBeVisible();
      const text = screen.getByTestId('licence-banner-text').element().textContent ?? '';
      expect(text).toMatch(says);
      expect(text).not.toMatch(/TINNOX|\bAsk\b/);
      const main = document.querySelector('main');
      if (main === null) throw new Error('/dashboard shows no main area');
      expect(verdict('/dashboard', main)).toEqual([]);
    },
  );

  it('an Editor is told who can switch it on, which the Viewer is not', async () => {
    vi.mocked(apiClient.loadSession).mockResolvedValue(
      sessionFor('editor', { licence: TRYOUT_LICENCE }),
    );
    const screen = await render(
      <SessionProvider>
        <SignedIn at="/dashboard" />
      </SessionProvider>,
    );
    await expect
      .element(screen.getByTestId('licence-banner-text'))
      .toMatchTextContent(
        / An Owner or an Admin of this organisation can ask TINNOX to switch it on\.$/,
      );
  });

  it('the Licence page of a try-out states facts only', async () => {
    vi.mocked(apiClient.loadSession).mockResolvedValue(
      sessionFor('viewer', { licence: TRYOUT_LICENCE }),
    );
    const screen = await render(
      <SessionProvider>
        <SignedIn at="/licence" />
      </SessionProvider>,
    );
    await expect.element(screen.getByText('No licences yet')).toBeVisible();
    const main = document.querySelector('main');
    if (main === null) throw new Error('/licence shows no main area');
    expect(verdict('/licence', main)).toEqual([]);
  });
});

/**
 * The same pages while the organisation is read-only: nobody can add anything, so no page says an
 * editor does. The licence is the reason for every role, so the Owner and the Viewer read the same
 * (docs/portal-v2/stage-c.md section 7.2).
 */
const READ_ONLY_EMPTY_PAGES = [
  {
    at: '/dashboard',
    title: 'No screens yet',
    says: 'This organisation is read-only, so no screen can be added.',
  },
  {
    at: '/screens',
    title: 'No screens yet',
    says: 'This organisation is read-only, so no screen can be added.',
  },
  {
    at: '/media',
    title: 'No media yet',
    says: 'This organisation is read-only, so no media can be added.',
  },
  {
    at: '/media/web-pages',
    title: 'No web pages yet',
    says: 'This organisation is read-only, so no web page can be added.',
  },
  {
    at: '/playlists',
    title: 'No playlists yet',
    says: 'This organisation is read-only, so no playlist can be created.',
  },
  {
    at: '/schedules',
    title: 'No schedules yet',
    says: 'This organisation is read-only, so no schedule can be created.',
  },
  {
    at: '/layouts',
    title: 'No layouts yet',
    says: 'This organisation is read-only, so no layout can be created.',
  },
  {
    at: '/apps',
    title: 'No apps yet',
    says: 'This organisation is read-only, so no app can be created.',
  },
  {
    at: '/settings/tags',
    title: 'No folders yet',
    says: 'Folders group files in the media library.',
  },
  {
    at: '/settings/tags',
    title: 'No media tags yet',
    says: 'This organisation is read-only, so no tag can be added.',
  },
  {
    at: '/settings/tags?scope=display',
    title: 'No screen tags yet',
    says: 'This organisation is read-only, so no tag can be added.',
  },
] as const;

const READ_ONLY_READERS = [
  ['try-out', 'owner', TRYOUT_LICENCE],
  ['try-out', 'viewer', TRYOUT_LICENCE],
  ['locked', 'owner', LOCKED_LICENCE],
  ['locked', 'viewer', LOCKED_LICENCE],
] as const;

describe.each(READ_ONLY_READERS)(
  'the empty states of a read-only organisation (%s) as its %s',
  (_state, role, licence) => {
    beforeEach(serveNothing);

    async function openReadOnly(at: string, title: string) {
      const session = sessionFor(role, { licence });
      vi.mocked(apiClient.loadSession).mockResolvedValue({
        ...session,
        features: { ...session.features, webPages: true },
      });
      vi.mocked(api.listWebPages).mockResolvedValue([]);
      const screen = await render(
        <SessionProvider>
          <SignedIn at={at} />
        </SessionProvider>,
      );
      await expect.element(screen.getByText(title).first()).toBeInTheDocument();
      const main = document.querySelector('main');
      if (main === null) throw new Error(`${at} shows no main area`);
      return main;
    }

    it.each(READ_ONLY_EMPTY_PAGES)(
      '$at, $title: says that the organisation is read-only, not that an editor adds one',
      async ({ at, title, says }) => {
        const main = await openReadOnly(at, title);
        expect(wordsOf(main).blocks).toContain(says);
        expect(main.innerText).not.toMatch(/\beditor\b/i);
        expect(verdict(at, main)).toEqual([]);
      },
    );

    it('a media kind with no file in a library that has others says the same', async () => {
      vi.mocked(api.listMedia).mockResolvedValue({
        items: [media(1, 'video', { name: 'Welcome film' })],
        storage: { usedBytes: 1000, limitBytes: 1_000_000_000 },
      });
      const main = await openReadOnly('/media/images', 'No images yet');
      expect(wordsOf(main).blocks).toContain(
        'This organisation is read-only, so no media can be added.',
      );
      expect(main.innerText).not.toMatch(/\beditor\b/i);
    });

    it('an empty media folder has its title and no empty line under it', async () => {
      vi.mocked(api.listMedia).mockResolvedValue({
        items: [media(1, 'image', { name: 'Welcome' })],
        storage: { usedBytes: 1000, limitBytes: 1_000_000_000 },
      });
      vi.mocked(api.listFolders).mockResolvedValue([{ id: ID(4), name: 'Menus', itemCount: 0 }]);
      const main = await openReadOnly(`/media?folder=${ID(4)}`, 'No files in this folder');
      expect(main.querySelector('.tx-empty')).not.toBeNull();
      expect(main.querySelector('.tx-empty__text')).toBeNull();
    });

    it('the "Changes waiting" card of the dashboard says only that there is nothing to push', async () => {
      await openReadOnly('/dashboard', 'Nothing to push yet');
      const card = document.querySelector<HTMLElement>('[data-testid="dashboard-push"]');
      expect(card?.innerText.split(/\s*\n\s*/)).toEqual(['Changes waiting', 'Nothing to push yet']);
    });
  },
);
