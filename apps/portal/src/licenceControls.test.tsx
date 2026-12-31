/**
 * The controls a read-only organisation would be refused, hidden in the real application frame
 * (docs/licence-phase-1-build-spec.md sections 6.1 and 7): adds and changes go, removals stay.
 * Upload, pairing and push are hidden while not active; deleting a screen, revoking a player,
 * removing a person, cancelling an invite, removing an alert address and deleting a tag stay,
 * though each shares its key with an add. Hiding is a convenience: the API decides every request
 * (apps/api/src/auth/permissions.ts, and the pin of KEY_LICENCE in
 * apps/api/src/auth/licence-keys.test.ts).
 */
import type {
  AppDto,
  DeliveryStatusView,
  DirectorySettings,
  LicenceSummary,
  Role,
} from '@tinnox/contracts';
import { useState } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { usePortalDocument } from './a11y.test-support.ts';
import { ApiRequestError } from './api/client.ts';
import { api, apiClient, onLicenceRefused } from './api/index.ts';
import { routes } from './App.tsx';
import { display, MEMBER, tag } from './dialogScans.test-support.tsx';
import { CARLOW_HOUSE } from './features/apps/directoryFixtures.ts';
import { heldReads, settle } from './hooks/heldReads.test-support.ts';
import { app, ID, media } from './lib/mediaLibrary.test-support.ts';
import { serveOrganisation } from './pageScans.test-support.tsx';
import { wizardPath } from './lib/screenWizard.ts';
import {
  AuthenticatedProvider,
  type AuthenticatedSession,
} from './session/AuthenticatedSession.tsx';
import { SessionProvider, useSessionState } from './session/SessionContext.tsx';
import {
  ACTIVE_LICENCE,
  LOCKED_LICENCE,
  OVER_LIMIT_LICENCE,
  sessionFor,
  TRIAL_ENDED_LICENCE,
  TRIAL_LICENCE,
  TRYOUT_LICENCE,
} from './session/session.test-support.tsx';
import './styles/index.css';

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
    onLicenceRefused: vi.fn(noUnsubscribe),
    onSessionChanged: noUnsubscribe,
  };
});

function SignedIn({ at }: { readonly at: string }) {
  const { state } = useSessionState();
  // One router for as long as the page is open, as App.tsx has: a session read again keeps it.
  const [router] = useState(() => createMemoryRouter(routes, { initialEntries: [at] }));
  if (state.status !== 'authenticated') return null;
  return (
    <AuthenticatedProvider session={state.session}>
      <RouterProvider router={router} />
    </AuthenticatedProvider>
  );
}

let before = '';
const FRAME = { width: window.innerWidth, height: window.innerHeight };

beforeEach(async () => {
  before = window.location.href;
  usePortalDocument();
  serveOrganisation();
  // A desktop width: the header's push button and the list's controls show in full.
  await page.viewport(1280, 900);
});

afterEach(async () => {
  await cleanup();
  await page.viewport(FRAME.width, FRAME.height);
  vi.resetAllMocks();
  window.history.replaceState(null, '', before);
});

async function open(at: string, licence: LicenceSummary, role: Role = 'owner') {
  vi.mocked(apiClient.loadSession).mockResolvedValue(sessionFor(role, { licence }));
  return render(
    <SessionProvider>
      <SignedIn at={at} />
    </SessionProvider>,
  );
}

type Screen = Awaited<ReturnType<typeof open>>;

/** The names of the open menu's items. */
async function menuItems(screen: Screen): Promise<string[]> {
  const menu = screen.getByRole('menu');
  await expect.element(menu).toBeVisible();
  return menu
    .getByRole('menuitem')
    .elements()
    .map((item) => (item.textContent ?? '').trim());
}

const READ_ONLY = [
  ['try-out', TRYOUT_LICENCE],
  ['locked', LOCKED_LICENCE],
] as const;

const ADDRESS_GOES = 'ops@example.com will receive no more screen alerts.';
const NO_ADDRESS_ADDED = 'This organisation is read-only, so no address can be added now.';
const REMOVED_PEOPLE = 'Removed people keep their name in the activity history.';

function serveRemovedPerson() {
  vi.mocked(api.listMembers).mockResolvedValue([
    MEMBER(1, 'Olive Owner', 'owner'),
    { ...MEMBER(2, 'Edie Editor', 'editor'), removedAt: '2026-11-01T00:00:00.000Z' },
  ]);
}

/** The lists whose row menu offers "Edit" while the editor it opens can be changed. */
const EDITED_LISTS = [
  ['a schedule', '/schedules', 'Schedule 1', ['Edit', 'Push this schedule', 'Duplicate', 'Delete']],
  ['a layout', '/layouts', 'Layout 1', ['Edit', 'Push this layout', 'Duplicate', 'Delete']],
  ['a playlist', '/playlists', 'Playlist 8', ['Open', 'Push this playlist', 'Duplicate', 'Delete']],
  ['an app', '/apps', 'Clock 1', ['Edit', 'Delete']],
] as const;

describe.each(READ_ONLY)('a read-only organisation (%s) as its Owner', (_state, licence) => {
  it('hides upload in the media library, and keeps deleting a file', async () => {
    const screen = await open('/media', licence);
    await expect.element(screen.getByText('Breakfast menu').first()).toBeInTheDocument();
    await expect.element(screen.getByTestId('licence-banner')).toBeVisible();
    expect(screen.getByTestId('media-library-add').query()).toBeNull();
    expect(screen.getByTestId('push-button').query()).toBeNull();
    // Deleting is a removal (media.delete is `always`): the row's menu keeps it, and a selection
    // still offers it; adding to a playlist, moving and tagging go.
    await screen.getByRole('checkbox', { name: 'Select Breakfast menu' }).click();
    await expect.element(screen.getByTestId('media-library-bulk-delete')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Add to playlist' }).query()).toBeNull();
    await cleanup();

    const again = await open('/media', licence);
    await again.getByRole('button', { name: 'Actions for Breakfast menu' }).click();
    expect(await menuItems(again)).toEqual(['Open', 'Delete']);
  });

  it('keeps deleting a playlist and a schedule, and hides what changes them', async () => {
    const playlists = await open('/playlists', licence);
    await playlists.getByRole('button', { name: 'Actions for Playlist 8' }).click();
    expect(await menuItems(playlists)).toEqual(['Open', 'Delete']);
    await cleanup();

    const schedules = await open('/schedules', licence);
    await schedules.getByRole('button', { name: 'Actions for Schedule 1' }).click();
    expect(await menuItems(schedules)).toContain('Delete');
  });

  it.each(EDITED_LISTS)(
    'opens %s from its row menu, and offers no Edit',
    async (_list, at, name) => {
      const screen = await open(at, licence);
      await screen.getByRole('button', { name: `Actions for ${name}` }).click();
      expect(await menuItems(screen)).toEqual(['Open', 'Delete']);
    },
  );

  it('keeps the Settings rows of the alert addresses and the licence, with its state', async () => {
    const screen = await open('/settings', licence);
    // Opening the address list is a look: removing an address stays allowed there.
    await expect.element(screen.getByTestId('settings-row-alerts')).toBeVisible();
    await expect.element(screen.getByTestId('settings-row-licence')).toBeVisible();
    expect(screen.getByTestId('settings-row-licence').element().textContent).toBe(
      `Licence${'The organisation’s licences and the screens they cover.'}${
        licence.state === 'tryout' ? 'Try-out' : 'Locked'
      }`,
    );
    await expect
      .element(screen.getByTestId('settings-row-licence'))
      .toHaveAttribute('href', '/licence');
  });

  it('opens the add-screen wizard by its address with nothing to fill in, and says why', async () => {
    const screen = await open('/screens/new', licence);
    await expect.element(screen.getByTestId('screen-wizard-read-only')).toBeVisible();
    await expect
      .element(screen.getByTestId('screen-wizard-read-only'))
      .toHaveTextContent(
        'No screen can be added nowThis organisation is read-only, so a screen cannot be added, paired or given content.',
      );
    expect(screen.getByRole('textbox').query()).toBeNull();
    await expect.element(screen.getByTestId('licence-banner')).toBeVisible();
  });

  it('hides adding, assigning and pushing on the Screens page, and keeps revoking and deleting', async () => {
    const screen = await open('/screens', licence);
    await expect.element(screen.getByText('Reception')).toBeInTheDocument();
    await expect
      .element(screen.getByTestId('screens-licences'))
      .toHaveTextContent('Screen licences: none now.');
    expect(screen.getByTestId('screens-add').query()).toBeNull();
    await screen.getByRole('button', { name: 'Actions for Reception' }).click();
    // Open, then the removals; no Assign content, Push now or Edit tags.
    expect(await menuItems(screen)).toEqual(['Open', 'Revoke player', 'Delete']);
  });

  it('counts no screen licences by its state, not by a limit of 0', async () => {
    const screen = await open('/screens', {
      ...licence,
      screens: { ...licence.screens, limit: 5 },
    });
    await expect
      .element(screen.getByTestId('screens-licences'))
      .toHaveTextContent('Screen licences: none now.');
  });

  it("hides pairing and pushing on a screen's page, and keeps revoking and deleting it", async () => {
    const screen = await open(`/screens/${ID(1)}?tab=pairing`, licence);
    await expect.element(screen.getByRole('heading', { level: 1, name: 'Lobby' })).toBeVisible();
    await expect.element(screen.getByTestId('screen-detail-revoke')).toBeVisible();
    expect(screen.getByTestId('screen-detail-pairing-code').query()).toBeNull();
    expect(screen.getByTestId('screen-detail-push').query()).toBeNull();
    await screen.getByTestId('screen-detail-menu').click();
    // No "Pair player": Lobby has no player, so revoking is offered and held back.
    expect(await menuItems(screen)).toEqual([
      'Refresh status',
      'Revoke player, Not paired',
      'Delete screen',
    ]);
  });

  it("keeps the link to the alert addresses on a screen's Alerts tab: opening a page is a look", async () => {
    const screen = await open(`/screens/${ID(1)}?tab=alerts`, licence);
    await expect.element(screen.getByTestId('screen-detail-alerts-addresses')).toBeVisible();
  });

  it('hides inviting and changing a role or a name, and keeps signing out, removing and cancelling', async () => {
    const screen = await open('/users', licence);
    await expect.element(screen.getByText('Edie Editor')).toBeInTheDocument();
    expect(screen.getByTestId('users-invite').query()).toBeNull();
    await expect.element(screen.getByTestId('users-invite-row-cancel')).toBeVisible();
    await screen.getByRole('button', { name: 'Actions for Edie Editor' }).click();
    expect(await menuItems(screen)).toEqual(['Sign out everywhere', 'Remove']);
  });

  it('hides adding an alert address, and keeps removing one', async () => {
    const screen = await open('/settings/alerts', licence);
    await expect.element(screen.getByText('ops@example.com').first()).toBeInTheDocument();
    expect(screen.getByTestId('settings-alerts-add').query()).toBeNull();
    await expect.element(screen.getByTestId('settings-alerts-row-remove')).toBeVisible();
  });

  it('hides a new screen tag and renaming one, and keeps deleting it', async () => {
    vi.mocked(api.listTags).mockResolvedValue([{ ...tag(52, 'Ground floor'), scope: 'display' }]);
    const screen = await open('/settings/tags?scope=display', licence);
    await expect.element(screen.getByText('Ground floor')).toBeInTheDocument();
    expect(screen.getByTestId('settings-tags-new').query()).toBeNull();
    await screen.getByRole('button', { name: 'Actions for tag Ground floor' }).click();
    expect(await menuItems(screen)).toEqual(['Delete']);
  });

  it('says of a removed alert address that none can be added now, not how to add it again', async () => {
    const screen = await open('/settings/alerts', licence);
    await screen.getByTestId('settings-alerts-row-remove').click();
    await expect
      .element(screen.getByRole('dialog').getByText(/^ops@example\.com will receive/))
      .toHaveTextContent(`${ADDRESS_GOES} ${NO_ADDRESS_ADDED}`);
  });

  it('says of removed people that their name stays, not to invite them again', async () => {
    serveRemovedPerson();
    const screen = await open('/users', licence);
    await screen.getByRole('radio', { name: 'Removed (1)' }).click();
    await expect.element(screen.getByText(REMOVED_PEOPLE, { exact: true })).toBeVisible();
  });
});

/** What every read-only note says while the organisation is not active, to every role. */
const NOTHING_EDITED = 'This organisation is read-only, so nothing here can be edited.';

/** The notes of a screen's page (ReadOnlyNote), as a Viewer of an active organisation reads them. */
const DETAILS_NOTE = 'Editors change the screen’s name and description.';
const TAB_NOTES = [
  ['Canvas', 'Editors change the canvas.'],
  ['Sound', 'Editors change this screen’s sound.'],
  ['Pairing', 'Editors pair and revoke players.'],
  ['Tags', 'Editors change this screen’s tags.'],
  ['Working hours', 'Editors change working hours.'],
  ['Alerts', 'Editors change this screen’s alerts.'],
] as const;

/** The notes of the editors; the last is a file that is still being checked. */
const EDITOR_NOTES = [
  [`/playlists/${ID(8)}`, 'You can view this playlist. Editors make changes.'],
  [`/schedules/${ID(1)}`, 'You can view this schedule. Editors make changes.'],
  [`/layouts/${ID(1)}`, 'You can view this layout. Editors make changes.'],
  [`/apps/${ID(1)}`, 'You can view this app. Editors make changes.'],
  [`/media/${ID(1)}`, 'You can view this file. Editors make changes.'],
  [`/media/${ID(3)}`, 'You can view this file. Editors make changes.'],
] as const;

function serveFiles() {
  vi.mocked(api.getMedia).mockImplementation((id) =>
    Promise.resolve(id === ID(3) ? media(3, 'image', { status: 'processing' }) : media(1, 'image')),
  );
}

describe.each(READ_ONLY)(
  'the read-only notes in a read-only organisation (%s)',
  (_state, licence) => {
    it.each(['owner', 'viewer'] as const)(
      "say on a screen's page that nothing can be edited, not that Editors can (%s)",
      async (role) => {
        const screen = await open(`/screens/${ID(1)}`, licence, role);
        // The card and the open tab each say it, so each is read on its own.
        await expect
          .element(screen.getByTestId('screen-detail-details-form').getByText(NOTHING_EDITED))
          .toBeVisible();
        for (const [tab] of TAB_NOTES) {
          await screen.getByRole('tab', { name: tab }).click();
          await expect
            .element(screen.getByRole('tabpanel', { name: tab }).getByText(NOTHING_EDITED))
            .toBeVisible();
          expect(screen.getByText(/^Editors /).elements()).toEqual([]);
        }
      },
    );

    it.each(['owner', 'viewer'] as const)('say the same in every editor (%s)', async (role) => {
      serveFiles();
      for (const [at] of EDITOR_NOTES) {
        const screen = await open(at, licence, role);
        await expect.element(screen.getByText(NOTHING_EDITED)).toBeVisible();
        expect(screen.getByText(/Editors make changes/).elements()).toEqual([]);
        await cleanup();
      }
    });
  },
);

describe('the read-only notes in an active organisation', () => {
  it('tell a Viewer who makes changes, as before', async () => {
    serveFiles();
    const screen = await open(`/screens/${ID(1)}`, ACTIVE_LICENCE, 'viewer');
    await expect
      .element(screen.getByTestId('screen-detail-details-form').getByText(DETAILS_NOTE))
      .toBeVisible();
    for (const [tab, note] of TAB_NOTES) {
      await screen.getByRole('tab', { name: tab }).click();
      await expect
        .element(screen.getByRole('tabpanel', { name: tab }).getByText(note))
        .toBeVisible();
    }
    expect(screen.getByText(NOTHING_EDITED).elements()).toEqual([]);
    await cleanup();

    for (const [at, note] of EDITOR_NOTES) {
      const editor = await open(at, ACTIVE_LICENCE, 'viewer');
      await expect.element(editor.getByText(note)).toBeVisible();
      expect(editor.getByText(NOTHING_EDITED).elements()).toEqual([]);
      await cleanup();
    }
  });
});

describe('an active organisation as its Owner', () => {
  it('offers every control the read-only one hides', async () => {
    const media = await open('/media', ACTIVE_LICENCE);
    await expect.element(media.getByTestId('media-library-add')).toBeVisible();
    await expect.element(media.getByTestId('push-button')).toBeVisible();
    expect(media.getByTestId('licence-banner').query()).toBeNull();
    await cleanup();

    const screens = await open('/screens', ACTIVE_LICENCE);
    await expect.element(screens.getByTestId('screens-add').first()).toBeVisible();
    await expect
      .element(screens.getByTestId('screens-licences'))
      .toHaveTextContent('Screen licences: 0 of 10 in use.');
    await cleanup();

    const detail = await open(`/screens/${ID(1)}?tab=pairing`, ACTIVE_LICENCE);
    await expect.element(detail.getByTestId('screen-detail-pairing-code')).toBeVisible();
    await expect.element(detail.getByTestId('screen-detail-push')).toBeVisible();
    await detail.getByTestId('screen-detail-menu').click();
    expect(await menuItems(detail)).toEqual([
      'Refresh status',
      'Pair player',
      'Revoke player, Not paired',
      'Delete screen',
    ]);
    await cleanup();

    const users = await open('/users', ACTIVE_LICENCE);
    await expect.element(users.getByTestId('users-invite')).toBeVisible();
    await users.getByRole('button', { name: 'Actions for Edie Editor' }).click();
    expect(await menuItems(users)).toEqual([
      'Change role',
      'Correct name',
      'Sign out everywhere',
      'Remove',
    ]);
    await cleanup();

    const alerts = await open('/settings/alerts', ACTIVE_LICENCE);
    await expect.element(alerts.getByTestId('settings-alerts-add')).toBeVisible();
    await cleanup();

    const wizard = await open('/screens/new', ACTIVE_LICENCE);
    await expect.element(wizard.getByRole('textbox').first()).toBeVisible();
    expect(wizard.getByTestId('screen-wizard-read-only').query()).toBeNull();
  });

  it.each(EDITED_LISTS)('edits %s from its row menu', async (_list, at, name, items) => {
    const screen = await open(at, ACTIVE_LICENCE);
    await screen.getByRole('button', { name: `Actions for ${name}` }).click();
    expect(await menuItems(screen)).toEqual(items);
  });

  it.each([
    ['Active', ACTIVE_LICENCE],
    ['Trial', TRIAL_LICENCE],
    ['Trial ended', TRIAL_ENDED_LICENCE],
  ] as const)('reads "%s" on Settings as on the Licence page', async (label, licence) => {
    for (const [at, part] of [
      ['/settings', 'settings-row-licence'],
      ['/licence', 'licence-state'],
    ] as const) {
      const screen = await open(at, licence);
      await expect
        .element(screen.getByTestId(part).getByText(label, { exact: true }))
        .toBeVisible();
      await cleanup();
    }
  });

  it('writes the screens and the licences the same way, grouped, in the Screens page title', async () => {
    const many = Array.from({ length: 1000 }, (_, index) => display(index + 1));
    vi.mocked(api.listDisplays).mockResolvedValue(many);
    const screen = await open('/screens', {
      ...ACTIVE_LICENCE,
      screens: { limit: 1000, inUse: 1000, drop: null },
    });
    await expect
      .element(screen.getByTestId('screens-count'))
      .toHaveTextContent('1,000 screens, as each player last reported.');
    await expect
      .element(screen.getByTestId('screens-licences'))
      .toHaveTextContent('Screen licences: 1,000 of 1,000 in use.');
  });

  it('over its screen limit, keeps the title to the numbers and says it in the page', async () => {
    const screen = await open('/screens', OVER_LIMIT_LICENCE);
    await expect.element(screen.getByTestId('screens-over-limit')).toBeVisible();
    expect(screen.getByTestId('screens-licences').element().textContent).toBe(
      'Screen licences: 37 of 20 in use.',
    );
    await expect
      .element(screen.getByTestId('screens-over-limit'))
      .toHaveTextContent(
        `Screens parked${PARKED_FACT} Disconnect screens that are no longer used to unpark the others. Or ask TINNOX for more licences.`,
      );
    // Not in the sticky header: in the page's main column.
    expect(
      screen.getByTestId('screens-over-limit').element().closest('.tx-page-header'),
    ).toBeNull();
  });
});

/** What everyone reads of an organisation of 37 screens on 20 licences (parked screens, 3.9). */
const PARKED_FACT =
  '37 screens are connected and this organisation has 20 screen licences. The 17 screens added last are parked: they keep playing what they have, and nothing new can be pushed to them. Each shows a holding screen 30 days after we e-mail that it is parked. No other screen can be paired.';

describe('over the screen limit, the words by role (parked screens, section 3.9)', () => {
  it('tells an Editor what to do and who can ask TINNOX', async () => {
    const editor = await open('/screens', OVER_LIMIT_LICENCE, 'editor');
    await expect
      .element(editor.getByTestId('screens-over-limit'))
      .toHaveTextContent(
        `Screens parked${PARKED_FACT} Disconnect screens that are no longer used to unpark the others. An Owner or an Admin of this organisation can ask TINNOX for more licences.`,
      );
  });

  it('tells a Viewer only the fact', async () => {
    const viewer = await open('/screens', OVER_LIMIT_LICENCE, 'viewer');
    await expect
      .element(viewer.getByTestId('screens-over-limit'))
      .toHaveTextContent(`Screens parked${PARKED_FACT}`);
    expect(viewer.getByTestId('screens-over-limit').element().textContent).toBe(
      `Screens parked${PARKED_FACT}`,
    );
  });

  it('counts every parked screen on the dashboard, one with nothing assigned too', async () => {
    // Reception and Foyer are parked. Foyer has nothing assigned, so the push plan does not say it.
    const plan = await api.getPushPlan();
    vi.mocked(api.getPushPlan).mockResolvedValue({
      ...plan,
      items: plan.items.map((row) =>
        row.display.id === ID(2)
          ? {
              ...row,
              state: 'blocked',
              issues: [{ path: 'playlist', code: 'screen_parked', message: 'Parked.' }],
            }
          : row,
      ),
    });
    const statuses = await api.listDisplayStatuses();
    let answer: (views: DeliveryStatusView[]) => void = () => undefined;
    vi.mocked(api.listDisplayStatuses).mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const screen = await open('/dashboard', OVER_LIMIT_LICENCE);
    const sentence = screen.getByTestId('dashboard-push-parked');
    // The plan's count, until the screens' statuses are read.
    await expect
      .element(sentence)
      .toHaveTextContent(
        '1 screen is parked: more screens are connected than licensed, so nothing new can be pushed to it.',
      );
    answer(
      statuses.map((view) =>
        view.displayId === ID(1) ? view : { ...view, paired: true, parked: true },
      ),
    );
    await expect
      .element(sentence)
      .toHaveTextContent(
        '2 screens are parked: more screens are connected than licensed, so nothing new can be pushed to them.',
      );
  });
});

/** What a screen's Content card, the dashboard, Users and Alerts say of a change nobody can make. */
const PUSH_DETAIL = 'What is assigned differs from what this screen was last given.';
const NO_SCREEN_ADDED = 'This organisation is read-only, so no screen can be added.';
const RANK_NOTES = {
  active: 'Only an Owner can change or remove Admins and Owners.',
  readOnly: 'Only an Owner can remove Admins and Owners.',
} as const;

/** The push plan with changes waiting for Lobby. */
async function serveChangesWaiting() {
  const plan = await api.getPushPlan();
  vi.mocked(api.getPushPlan).mockResolvedValue({
    ...plan,
    items: plan.items.map((row) =>
      row.display.id === ID(1) ? { ...row, state: 'changes', issues: [] } : row,
    ),
  });
}

function serveExpiredAddress() {
  vi.mocked(api.listAlertRecipients).mockResolvedValue([
    {
      id: ID(60),
      email: 'old@example.com',
      status: 'expired',
      createdAt: '2026-11-01T00:00:00.000Z',
    },
  ]);
}

describe.each(READ_ONLY)('the short hints of a read-only organisation (%s)', (_state, licence) => {
  it.each(['owner', 'viewer'] as const)(
    'leave out who assigns and what a push does on the Content card (%s)',
    async (role) => {
      await serveChangesWaiting();
      const assigned = await open(`/screens/${ID(1)}`, licence, role);
      await expect.element(assigned.getByText(PUSH_DETAIL, { exact: true })).toBeVisible();
      await cleanup();

      vi.mocked(api.getDisplay).mockResolvedValue(display(1, { name: 'Lobby' }));
      const empty = await open(`/screens/${ID(1)}`, licence, role);
      await expect.element(empty.getByText('Nothing assigned', { exact: true })).toBeVisible();
      // The name alone: no line under it, and no empty one.
      expect(
        empty
          .getByText('Nothing assigned', { exact: true })
          .element()
          .parentElement?.querySelectorAll('.tx-screen-detail-note'),
      ).toHaveLength(0);
    },
  );

  it.each(['owner', 'viewer'] as const)(
    'say on the dashboard that nothing can be pushed (%s)',
    async (role) => {
      const screen = await open('/dashboard', licence, role);
      await expect
        .element(
          screen
            .getByTestId('dashboard-push')
            .getByText('This organisation is read-only, so nothing can be pushed.', {
              exact: true,
            }),
        )
        .toBeVisible();
      expect(screen.getByText(/until (you push|an editor pushes)/).elements()).toEqual([]);
    },
  );

  it.each(['owner', 'viewer'] as const)(
    'say in the screen picker of the playback report that no screen can be added (%s)',
    async (role) => {
      vi.mocked(api.listDisplays).mockResolvedValue([]);
      const screen = await open('/reports/playback', licence, role);
      await screen.getByTestId('playback-screens-filter').click();
      await expect
        .element(screen.getByRole('dialog').getByText(NO_SCREEN_ADDED, { exact: true }))
        .toBeVisible();
    },
  );

  it('say on Users that only an Owner can remove Admins and Owners, to an Admin', async () => {
    const screen = await open('/users', licence, 'admin');
    await expect.element(screen.getByText(RANK_NOTES.readOnly, { exact: true })).toBeVisible();
    expect(screen.getByText(RANK_NOTES.active).elements()).toEqual([]);
  });

  it('call an alert address that ran out "Expired", with nothing to do about it', async () => {
    serveExpiredAddress();
    const screen = await open('/settings/alerts', licence);
    await expect.element(screen.getByText('old@example.com').first()).toBeInTheDocument();
    await expect.element(screen.getByText('Expired', { exact: true })).toBeVisible();
    expect(screen.getByText(/remove and add again/).elements()).toEqual([]);
  });
});

describe('the short hints of an active organisation', () => {
  it('stay as they were, for the role that can act and for the one that cannot', async () => {
    await serveChangesWaiting();
    const detail = await open(`/screens/${ID(1)}`, ACTIVE_LICENCE, 'viewer');
    await expect
      .element(detail.getByText(`${PUSH_DETAIL} A push sends it.`, { exact: true }))
      .toBeVisible();
    await cleanup();

    const dashboard = await open('/dashboard', ACTIVE_LICENCE, 'viewer');
    await expect
      .element(dashboard.getByText('Nothing changes on a screen until an editor pushes.'))
      .toBeVisible();
    await cleanup();

    const users = await open('/users', ACTIVE_LICENCE, 'admin');
    await expect.element(users.getByText(RANK_NOTES.active)).toBeVisible();
    await cleanup();

    serveExpiredAddress();
    const alerts = await open('/settings/alerts', ACTIVE_LICENCE);
    await expect.element(alerts.getByText('Expired: remove and add again')).toBeVisible();
  });

  it.each([
    ['active', ACTIVE_LICENCE],
    ['over its screen limit', OVER_LIMIT_LICENCE],
  ])('says as before how an address and a person come back (%s)', async (_state, licence) => {
    const alerts = await open('/settings/alerts', licence);
    await alerts.getByTestId('settings-alerts-row-remove').click();
    await expect
      .element(alerts.getByRole('dialog').getByText(/^ops@example\.com will receive/))
      .toHaveTextContent(`${ADDRESS_GOES} To add it again, its owner must confirm it again.`);
    await cleanup();

    serveRemovedPerson();
    const users = await open('/users', licence);
    await users.getByRole('radio', { name: 'Removed (1)' }).click();
    await expect
      .element(
        users.getByText(`${REMOVED_PEOPLE} To bring someone back, invite them again.`, {
          exact: true,
        }),
      )
      .toBeVisible();
  });
});

describe('a read-only organisation as an Editor', () => {
  it('hides upload, pairing and push, and keeps deleting a screen', async () => {
    const screen = await open(`/screens/${ID(1)}?tab=pairing`, TRYOUT_LICENCE, 'editor');
    await expect.element(screen.getByRole('heading', { level: 1, name: 'Lobby' })).toBeVisible();
    expect(screen.getByTestId('screen-detail-pairing-code').query()).toBeNull();
    expect(screen.getByTestId('screen-detail-push').query()).toBeNull();
    expect(screen.getByTestId('push-button').query()).toBeNull();
    await screen.getByTestId('screen-detail-menu').click();
    expect(await menuItems(screen)).toEqual([
      'Refresh status',
      'Revoke player, Not paired',
      'Delete screen',
    ]);
  });
});

/**
 * The screens in use come from the session's licence, so a screen that is paired, disconnected or
 * deleted here must have the session read again: else "Screens parked" stays after the person did
 * what it asks, until the tab is left and opened again.
 */
describe('the licence after a change of the screens in use', () => {
  const revoked = { revokedRegistrationId: ID(5), cancelledPairingCount: 0 };
  const lost = new ApiRequestError({
    status: 0,
    code: 'network_error',
    message: 'The server could not be reached.',
    fromApi: false,
  });

  /** Opens `at` over the limit; the session's next read answers an organisation within it. */
  async function openOverLimit(at: string) {
    const screen = await open(at, OVER_LIMIT_LICENCE);
    await expect.element(screen.getByRole('heading', { level: 1 })).toBeVisible();
    vi.mocked(apiClient.loadSession).mockClear();
    vi.mocked(apiClient.loadSession).mockResolvedValue(
      sessionFor('owner', {
        licence: { ...OVER_LIMIT_LICENCE, screens: { limit: 20, inUse: 20, drop: null } },
      }),
    );
    return screen;
  }

  async function chooseFor(screen: Screen, name: string, action: string) {
    await screen.getByRole('button', { name: `Actions for ${name}` }).click();
    await screen.getByRole('menuitem', { name: action }).click();
  }

  async function expectWithinLimit(screen: Screen) {
    await expect
      .element(screen.getByTestId('screens-licences'))
      .toHaveTextContent('Screen licences: 20 of 20 in use.');
    expect(screen.getByTestId('screens-over-limit').query()).toBeNull();
    expect(apiClient.loadSession).toHaveBeenCalledTimes(1);
  }

  it('drops the parked notice when a player is revoked on the Screens page', async () => {
    vi.mocked(api.revokePlayer).mockResolvedValue(revoked);
    const screen = await openOverLimit('/screens');
    await expect.element(screen.getByTestId('screens-over-limit')).toBeVisible();
    await chooseFor(screen, 'Reception', 'Revoke player');
    await screen.getByRole('dialog').getByRole('button', { name: 'Revoke player' }).click();
    await expectWithinLimit(screen);
  });

  it('reads the push plan again too: another screen may be parked no more', async () => {
    vi.mocked(api.revokePlayer).mockResolvedValue(revoked);
    const list = await openOverLimit('/screens');
    vi.mocked(api.getPushPlan).mockClear();
    await chooseFor(list, 'Reception', 'Revoke player');
    await list.getByRole('dialog').getByRole('button', { name: 'Revoke player' }).click();
    await expect.poll(() => vi.mocked(api.getPushPlan).mock.calls.length).toBe(1);
    await cleanup();

    const detail = await openOverLimit(`/screens/${ID(1)}?tab=pairing`);
    await expect.element(detail.getByTestId('screen-detail-revoke')).toBeVisible();
    vi.mocked(api.getPushPlan).mockClear();
    await detail.getByTestId('screen-detail-revoke').click();
    await detail.getByRole('dialog').getByRole('button', { name: 'Cancel pairing' }).click();
    await expect.poll(() => vi.mocked(api.getPushPlan).mock.calls.length).toBe(1);
  });

  it('reads it again when the answer to a revocation was lost', async () => {
    vi.mocked(api.revokePlayer).mockRejectedValue(lost);
    const screen = await openOverLimit('/screens');
    await chooseFor(screen, 'Reception', 'Revoke player');
    await screen.getByRole('dialog').getByRole('button', { name: 'Revoke player' }).click();
    await expectWithinLimit(screen);
  });

  it('drops the parked notice when a screen is deleted on the Screens page', async () => {
    vi.mocked(api.deleteDisplay).mockResolvedValue(undefined);
    const screen = await openOverLimit('/screens');
    await chooseFor(screen, 'Reception', 'Delete');
    await screen.getByTestId('screens-delete-dialog-confirm').click();
    await expectWithinLimit(screen);
  });

  it('drops it once when several screens are deleted together', async () => {
    vi.mocked(api.deleteDisplay).mockResolvedValue(undefined);
    const screen = await openOverLimit('/screens');
    await screen.getByRole('checkbox', { name: 'Select Reception' }).click();
    await screen.getByRole('checkbox', { name: 'Select Foyer' }).click();
    await screen.getByTestId('screens-bulk-delete').click();
    await screen
      .getByRole('dialog')
      .getByRole('button', { name: /^Delete/ })
      .click();
    await expectWithinLimit(screen);
  });

  it('reads it again when the person refreshes the Screens page', async () => {
    const screen = await openOverLimit('/screens');
    await screen.getByTestId('screens-refresh').click();
    await expectWithinLimit(screen);
  });

  it.each([
    ['answered', () => vi.mocked(api.revokePlayer).mockResolvedValue(revoked)],
    ['whose answer was lost', () => vi.mocked(api.revokePlayer).mockRejectedValue(lost)],
  ])("reads it again after a revocation %s on the screen's own page", async (_answer, serve) => {
    serve();
    const screen = await openOverLimit(`/screens/${ID(1)}?tab=pairing`);
    await screen.getByTestId('screen-detail-revoke').click();
    await screen.getByRole('dialog').getByRole('button', { name: 'Cancel pairing' }).click();
    await expect.poll(() => vi.mocked(apiClient.loadSession).mock.calls.length).toBe(1);
  });

  it("reads it again after the answer to a deletion was lost on the screen's own page", async () => {
    vi.mocked(api.deleteDisplay).mockRejectedValue(lost);
    const screen = await openOverLimit(`/screens/${ID(1)}`);
    await screen.getByTestId('screen-detail-menu').click();
    await screen.getByRole('menuitem', { name: 'Delete screen' }).click();
    await screen.getByTestId('screens-delete-dialog-confirm').click();
    await expect.poll(() => vi.mocked(apiClient.loadSession).mock.calls.length).toBe(1);
  });

  it('reads it again when the screen is deleted on its own page', async () => {
    vi.mocked(api.deleteDisplay).mockResolvedValue(undefined);
    const screen = await openOverLimit(`/screens/${ID(1)}`);
    await screen.getByTestId('screen-detail-menu').click();
    await screen.getByRole('menuitem', { name: 'Delete screen' }).click();
    await screen.getByTestId('screens-delete-dialog-confirm').click();
    await expectWithinLimit(screen);
  });

  it('reads it again when a player is paired in the add-screen wizard', async () => {
    vi.mocked(api.claimPairing).mockResolvedValue({
      displayId: ID(1),
      pairingId: ID(70),
      replacedRegistrationId: null,
    });
    const screen = await openOverLimit(wizardPath(ID(1), 'pair'));
    await screen.getByTestId('screen-wizard-code').fill('ABCD-2345');
    await screen.getByTestId('screen-wizard-pair-submit').click();
    await expect.poll(() => vi.mocked(apiClient.loadSession).mock.calls.length).toBe(1);
  });

  const PAIRING_FORMS = [
    ['the wizard', wizardPath(ID(1), 'pair'), 'screen-wizard-code', 'screen-wizard-pair-submit'],
    [
      "the screen's page",
      `/screens/${ID(1)}?tab=pairing`,
      'screen-detail-pairing-code',
      'screen-detail-pair',
    ],
  ] as const;

  it.each(PAIRING_FORMS)(
    'reads it again when the answer to a pairing was lost on %s',
    async (_page, at, code, pair) => {
      vi.mocked(api.claimPairing).mockRejectedValue(lost);
      const screen = await openOverLimit(at);
      await screen.getByTestId(code).fill('ABCD-2345');
      await screen.getByTestId(pair).click();
      await expect.poll(() => vi.mocked(apiClient.loadSession).mock.calls.length).toBe(1);
    },
  );

  it.each(PAIRING_FORMS)(
    'reads it again when a pairing is answered after the person left %s',
    async (_page, at, code, pair) => {
      let answer: () => void = () => undefined;
      vi.mocked(api.claimPairing).mockImplementation(
        () =>
          new Promise((resolve) => {
            answer = () => {
              resolve({ displayId: ID(1), pairingId: ID(70), replacedRegistrationId: null });
            };
          }),
      );
      const screen = await openOverLimit(at);
      await screen.getByTestId(code).fill('ABCD-2345');
      await screen.getByTestId(pair).click();
      await screen.getByRole('link', { name: 'Playlists', exact: true }).click();
      await screen.getByRole('button', { name: 'Leave and discard changes' }).click();
      await expect
        .element(screen.getByRole('heading', { level: 1, name: 'Playlists' }))
        .toBeVisible();
      expect(apiClient.loadSession).not.toHaveBeenCalled();
      answer();
      await expect.poll(() => vi.mocked(apiClient.loadSession).mock.calls.length).toBe(1);
    },
  );
});

/**
 * The licence ends while a form is open: the refusal has the session read again, which takes the
 * key away. The form stays as it is, with the message, what was typed and the control the person
 * pressed (DisplayWizardPage's rule).
 */
describe('a form refused by the licence while it is open', () => {
  const refused = new ApiRequestError({
    status: 409,
    code: 'licence_required',
    message: 'The licence of this organisation has ended.',
    fromApi: true,
  });

  /** What the API client does after the refusal; the session's next read says locked. */
  async function readLockedSession(screen: Screen) {
    vi.mocked(apiClient.loadSession).mockResolvedValue(
      sessionFor('owner', { licence: LOCKED_LICENCE }),
    );
    for (const [listener] of vi.mocked(onLicenceRefused).mock.calls) listener('licence_required');
    await expect.element(screen.getByTestId('licence-banner')).toBeVisible();
  }

  it("keeps the wizard's pairing code, the message and the focus", async () => {
    vi.mocked(api.claimPairing).mockRejectedValue(refused);
    const screen = await open(wizardPath(ID(1), 'pair'), ACTIVE_LICENCE);
    await screen.getByTestId('screen-wizard-code').fill('ABCD-2345');
    await screen.getByTestId('screen-wizard-pair-submit').click();
    await expect
      .element(screen.getByText(/The licence of this organisation has ended/))
      .toBeVisible();
    await readLockedSession(screen);
    await expect
      .element(screen.getByText(/The licence of this organisation has ended/))
      .toBeVisible();
    await expect.element(screen.getByTestId('screen-wizard-code')).toHaveValue('ABCD-2345');
    await expect.element(screen.getByTestId('screen-wizard-pair-submit')).toHaveFocus();
  });

  it("keeps the wizard's chosen playlist, the message and the focus", async () => {
    vi.mocked(api.patchDisplay).mockRejectedValue(refused);
    const screen = await open(wizardPath(ID(1), 'content'), ACTIVE_LICENCE);
    const playlist = screen.getByRole('radio', { name: /Playlist 9/ });
    await playlist.click();
    const assign = screen.getByRole('button', { name: 'Assign playlist' });
    await assign.click();
    await expect
      .element(screen.getByText(/The licence of this organisation has ended/))
      .toBeVisible();
    await readLockedSession(screen);
    await expect
      .element(screen.getByText(/The licence of this organisation has ended/))
      .toBeVisible();
    await expect.element(playlist).toBeChecked();
    await expect.element(assign).toHaveFocus();
  });

  /** TINNOX renewed the licence, and the session is read again. */
  async function readRenewedSession(screen: Screen) {
    vi.mocked(apiClient.loadSession).mockResolvedValue(
      sessionFor('owner', { licence: ACTIVE_LICENCE }),
    );
    for (const [listener] of vi.mocked(onLicenceRefused).mock.calls) listener('screen_parked');
    await expect.element(screen.getByTestId('licence-banner')).not.toBeInTheDocument();
  }

  it("gives the wizard's Pair step, opened while locked, its form once the licence is renewed, and keeps it", async () => {
    vi.mocked(api.claimPairing).mockRejectedValue(refused);
    const screen = await open(wizardPath(ID(1), 'content'), ACTIVE_LICENCE);
    await expect.element(screen.getByRole('heading', { name: 'Choose content' })).toBeVisible();
    await readLockedSession(screen);
    await screen.getByRole('button', { name: 'Back' }).click();
    await expect.element(screen.getByRole('button', { name: 'Skip for now' })).toBeVisible();
    expect(screen.getByTestId('screen-wizard-code').query()).toBeNull();
    await readRenewedSession(screen);

    // Given after the step was opened, it is kept as one given at the start is.
    await screen.getByTestId('screen-wizard-code').fill('ABCD-2345');
    await screen.getByTestId('screen-wizard-pair-submit').click();
    const message = screen.getByText(/The licence of this organisation has ended/);
    await expect.element(message).toBeVisible();
    await readLockedSession(screen);
    await expect.element(message).toBeVisible();
    await expect.element(screen.getByTestId('screen-wizard-code')).toHaveValue('ABCD-2345');
  });

  it("gives the wizard's Content step, opened while locked, its button once the licence is renewed, and keeps it", async () => {
    vi.mocked(api.patchDisplay).mockRejectedValue(refused);
    const screen = await open(wizardPath(ID(1), 'pair'), ACTIVE_LICENCE);
    await expect.element(screen.getByTestId('screen-wizard-code')).toBeVisible();
    await readLockedSession(screen);
    await screen.getByRole('button', { name: 'Skip for now' }).click();
    await screen.getByRole('radio', { name: /Playlist 9/ }).click();
    expect(screen.getByTestId('screen-wizard-assign').query()).toBeNull();
    await readRenewedSession(screen);

    // Given after the step was opened, it is kept as one given at the start is.
    const assign = screen.getByTestId('screen-wizard-assign');
    await assign.click();
    const message = screen.getByText(/The licence of this organisation has ended/);
    await expect.element(message).toBeVisible();
    await readLockedSession(screen);
    await expect.element(message).toBeVisible();
    await expect.element(assign).toHaveFocus();
  });

  it('says in the open push dialog of an organisation with no screens that none can be added', async () => {
    vi.mocked(api.getPushPlan).mockResolvedValue({ items: [], pendingCount: 0 });
    const screen = await open('/playlists', ACTIVE_LICENCE);
    await screen.getByTestId('push-button').click();
    const empty = screen.getByTestId('push-empty');
    await expect.element(empty.getByText(/^Add a screen and assign/)).toBeVisible();
    await readLockedSession(screen);
    await expect.element(empty.getByText(NO_SCREEN_ADDED, { exact: true })).toBeVisible();
  });

  it('says in an open revoke window that no player can be paired now', async () => {
    const screen = await open(`/screens/${ID(1)}?tab=pairing`, ACTIVE_LICENCE);
    await screen.getByTestId('screen-detail-revoke').click();
    const window = screen.getByRole('dialog');
    await expect.element(window).toBeVisible();
    expect(window.getByText(/no player can be paired now/).query()).toBeNull();
    await readLockedSession(screen);
    await expect.element(window.getByText(/no player can be paired now\.$/)).toBeVisible();
  });

  it("takes the new tag of a screen's page on a second try, and says so", async () => {
    vi.mocked(api.createTag).mockRejectedValueOnce(refused);
    const screen = await open(`/screens/${ID(1)}?tab=tags`, ACTIVE_LICENCE);
    const search = screen.getByPlaceholder('Search or create a tag');
    await search.fill('Dinner');
    const create = screen.getByRole('option', { name: /Create tag/ });
    await create.click();
    const message = screen.getByText(/The licence of this organisation has ended/);
    await expect.element(message).toBeVisible();
    await readLockedSession(screen);
    await expect.element(message).toBeVisible();
    // TINNOX renewed the licence, which this page does not know yet.
    vi.mocked(api.createTag).mockResolvedValueOnce({
      id: ID(77),
      name: 'Dinner',
      colour: 'sky',
      scope: 'display',
      usageCount: 0,
    });
    await create.click();
    await expect.element(screen.getByText('Tag Dinner created and added.')).toBeInTheDocument();
    await expect.element(search).toHaveValue('');
  });
});

/**
 * Every page that opens read-only as a whole: a field locked then, and a control left out. The
 * place editor of a map, which reads nothing again, has its own test (PlaceEditor.test.tsx).
 */
const LOCKED_PAGES = [
  ['a playlist', `/playlists/${ID(8)}`, 'Playlist name', 'playlist-editor-library'],
  ['a schedule', `/schedules/${ID(1)}`, 'Name', 'schedule-add-event'],
  ['a layout', `/layouts/${ID(1)}`, 'Name', 'layout-undo'],
  ['an app', `/apps/${ID(1)}`, 'Name', null],
  ['a file', `/media/${ID(1)}`, 'Name', null],
  ['a screen', `/screens/${ID(1)}`, 'Name', null],
] as const;

/** The name an object got from someone else while its page was open and read-only. */
const ELSEWHERE = 'Changed elsewhere';

/** What makes such a page editable while it is open: who reads it, before and after. */
const CAUSES = [
  [
    'the licence is renewed',
    sessionFor('owner', { licence: LOCKED_LICENCE }),
    sessionFor('owner', { licence: ACTIVE_LICENCE }),
  ],
  ['their role is raised', sessionFor('viewer'), sessionFor('editor')],
] as const;

describe('a page that opened read-only', () => {
  /** The session as it is read next, when the person comes back to the page. */
  async function readAgain(session: AuthenticatedSession) {
    vi.mocked(apiClient.loadSession).mockResolvedValue(session);
    const asked = vi.mocked(apiClient.loadSession).mock.calls.length;
    for (const [listener] of vi.mocked(onLicenceRefused).mock.calls) listener('screen_parked');
    await expect
      .poll(() => vi.mocked(apiClient.loadSession).mock.calls.length)
      .toBeGreaterThan(asked);
  }

  async function openAs(session: AuthenticatedSession, at: string) {
    const screen = await open(at, session.licence, session.user.role);
    await expect.element(screen.getByRole('heading', { level: 1 })).toBeVisible();
    return screen;
  }

  describe.each(CAUSES)('once %s', (_cause, before, after) => {
    it.each(LOCKED_PAGES)('lets %s be edited, and stays so', async (_page, at, label, control) => {
      serveFiles();
      const screen = await openAs(before, at);
      const field = screen.getByRole('textbox', { name: label }).first();
      await expect.element(field).toHaveAttribute('readonly');
      expect(screen.getByRole('button', { name: /^Save/ }).elements()).toEqual([]);
      if (control !== null) expect(screen.getByTestId(control).query()).toBeNull();

      await readAgain(after);
      await expect.element(field).not.toHaveAttribute('readonly');
      expect(
        screen.getByText(/Editors make changes|nothing here can be edited/).query(),
      ).toBeNull();
      if (control !== null) await expect.element(screen.getByTestId(control)).toBeVisible();
      await field.fill('Another name');
      const save = screen.getByRole('button', { name: /^Save/ }).first();
      await expect.element(save).toBeVisible();

      // The licence ends again, or the role goes: what was typed stays, and so does the button.
      await readAgain(before);
      await expect.element(screen.getByTestId('push-button')).not.toBeInTheDocument();
      await expect.element(field).toHaveValue('Another name');
      await expect.element(field).not.toHaveAttribute('readonly');
      await expect.element(save).toBeVisible();
    });

    it("lets every tab of a screen's page be edited", async () => {
      const screen = await openAs(before, `/screens/${ID(1)}`);
      await expect
        .element(screen.getByText(/Editors change the screen’s|nothing here can be edited/).first())
        .toBeVisible();
      await readAgain(after);
      for (const [tab] of TAB_NOTES) {
        await screen.getByRole('tab', { name: tab }).click();
        await expect.element(screen.getByRole('tabpanel', { name: tab })).toBeVisible();
        expect(screen.getByText(/^Editors |nothing here can be edited/).elements()).toEqual([]);
      }
      // A new tag too, which has a save of its own.
      vi.mocked(api.createTag).mockResolvedValueOnce({ ...tag(9, 'display'), name: 'Dinner' });
      await screen.getByRole('tab', { name: 'Tags' }).click();
      await screen.getByPlaceholder('Search or create a tag').fill('Dinner');
      await screen.getByRole('option', { name: /Create tag/ }).click();
      await expect.element(screen.getByText('Tag Dinner created and added.')).toBeInTheDocument();
    });

    it('says of a file that is still being checked nothing of who can edit it', async () => {
      serveFiles();
      const screen = await openAs(before, `/media/${ID(3)}`);
      const note = screen.getByText(/Editors make changes|nothing here can be edited/);
      await expect.element(note).toBeVisible();
      await readAgain(after);
      await expect.element(note).not.toBeInTheDocument();
    });
  });

  /**
   * The object of each page as someone else changed it while the page was open and read-only: what
   * the server answers from now on.
   */
  const CHANGE_ELSEWHERE = {
    'a playlist': async () => {
      const held = await api.getPlaylist(ID(8));
      vi.mocked(api.getPlaylist).mockResolvedValue({ ...held, name: ELSEWHERE });
    },
    'a schedule': async () => {
      const held = await api.getSchedule(ID(1));
      vi.mocked(api.getSchedule).mockResolvedValue({ ...held, name: ELSEWHERE });
    },
    'a layout': async () => {
      const held = await api.getLayout(ID(1));
      vi.mocked(api.getLayout).mockResolvedValue({ ...held, name: ELSEWHERE });
    },
    'an app': async () => {
      const held = await api.getApp(ID(1));
      vi.mocked(api.getApp).mockResolvedValue({ ...held, name: ELSEWHERE });
    },
    'a file': async () => {
      const held = await api.getMedia(ID(1));
      vi.mocked(api.getMedia).mockResolvedValue({ ...held, name: ELSEWHERE });
    },
    'a screen': async () => {
      const held = await api.getDisplay(ID(1));
      vi.mocked(api.getDisplay).mockResolvedValue({ ...held, name: ELSEWHERE });
    },
  };

  it.each(LOCKED_PAGES)('shows %s as it is now once it can be edited', async (page, at, label) => {
    serveFiles();
    const screen = await openAs(CAUSES[0][1], at);
    const field = screen.getByRole('textbox', { name: label }).first();
    await expect.element(field).toHaveAttribute('readonly');
    await CHANGE_ELSEWHERE[page]();
    await readAgain(CAUSES[0][2]);
    await expect.element(field).toHaveValue(ELSEWHERE);
    await expect.element(field).not.toHaveAttribute('readonly');
  });

  /** A directory of one tenant, as stored with `rows`. */
  const directory = (rows: DirectorySettings['rows']) =>
    app(1, {
      name: 'Tenants',
      content: { type: 'directory', settings: { ...CARLOW_HOUSE, sort: 'manual', rows } },
    });
  const OLD_ROWS = [['1', 'Acme Legal']];
  const NEW_ROWS = [
    ['1', 'Birch Dental'],
    ['2', 'Zeta Labs'],
  ];

  it('does not send back the rows of a directory that someone else changed meanwhile', async () => {
    vi.mocked(api.getApp).mockResolvedValue(directory(OLD_ROWS));
    vi.mocked(api.patchApp).mockResolvedValue(directory(NEW_ROWS));
    const screen = await openAs(CAUSES[0][1], `/apps/${ID(1)}`);
    const name = screen.getByTestId('directory-row-0-cell-1');
    await expect.element(name).toHaveTextContent('Acme Legal');
    vi.mocked(api.getApp).mockResolvedValue(directory(NEW_ROWS));
    await readAgain(CAUSES[0][2]);
    await expect.element(name).toHaveValue('Birch Dental');

    // The settings of an app are sent as a whole, the rows with them.
    await screen.getByTestId('app-editor-title').fill('Ground floor');
    await screen.getByTestId('app-editor-save').click();
    await expect.poll(() => vi.mocked(api.patchApp).mock.calls.length).toBe(1);
    expect(vi.mocked(api.patchApp).mock.calls[0]?.[1]).toMatchObject({
      content: { settings: { title: 'Ground floor', rows: NEW_ROWS } },
    });
  });

  it('keeps a name typed before the read answered, and sends only that', async () => {
    vi.mocked(api.getApp).mockResolvedValue(directory(OLD_ROWS));
    vi.mocked(api.patchApp).mockResolvedValue({ ...directory(NEW_ROWS), name: 'Foyer' });
    const screen = await openAs(CAUSES[0][1], `/apps/${ID(1)}`);
    const name = screen.getByTestId('app-editor-name');
    await expect.element(name).toHaveAttribute('readonly');
    const read = heldReads<AppDto>();
    vi.mocked(api.getApp).mockImplementation((id) => read.read(id));
    await readAgain(CAUSES[0][2]);
    await expect.poll(() => read.live().length).toBe(1);
    await name.fill('Foyer');
    read.live()[0]?.answer(directory(NEW_ROWS));
    await settle();
    await expect.element(name).toHaveValue('Foyer');

    await screen.getByTestId('app-editor-save').click();
    await expect.poll(() => vi.mocked(api.patchApp).mock.calls.length).toBe(1);
    expect(vi.mocked(api.patchApp).mock.calls[0]?.[1]).toEqual({ name: 'Foyer' });
    await expect.element(screen.getByTestId('directory-row-1-cell-1')).toHaveValue('Zeta Labs');
  });

  it('shows the add-screen page the screen as it is now', async () => {
    vi.mocked(api.getDisplay).mockResolvedValue(display(1));
    const screen = await openAs(CAUSES[0][1], wizardPath(ID(1), 'details'));
    await expect.element(screen.getByTestId('screen-wizard-read-only')).toBeVisible();
    vi.mocked(api.getDisplay).mockResolvedValue(
      display(1, { canvas: { width: 1080, height: 1920 } }),
    );
    await readAgain(CAUSES[0][2]);
    await expect.element(screen.getByTestId('screen-wizard-height')).toHaveValue('1920');
  });

  it('gives the add-screen page its form once the licence is renewed, and keeps it', async () => {
    const screen = await openAs(CAUSES[0][1], '/screens/new');
    const readOnly = screen.getByTestId('screen-wizard-read-only');
    await expect.element(readOnly).toBeVisible();
    await readAgain(CAUSES[0][2]);
    await expect.element(readOnly).not.toBeInTheDocument();
    const name = screen.getByRole('textbox', { name: /name/i }).first();
    await name.fill('Foyer');

    await readAgain(CAUSES[0][1]);
    await expect.element(screen.getByTestId('licence-banner')).toBeVisible();
    await expect.element(name).toHaveValue('Foyer');
  });
});
