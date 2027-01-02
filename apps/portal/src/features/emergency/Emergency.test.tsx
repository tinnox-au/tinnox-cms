/**
 * Emergency messages in the portal (CMS-14, build step 6), against mocked operator routes: the
 * routes are build step 3. Each role and state of the panel, the confirmation, the banner, the
 * clear and the status page.
 */
import type {
  DeliveryStatusView,
  DisplayDto,
  EmergencyDetail,
  EmergencyListResponse,
  EmergencyTriggerRequest,
  Role,
  TagDto,
  LicenceSummary,
} from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { ApiRequestError } from '../../api/client.ts';
import { display, parkedStatus } from '../../dialogScans.test-support.tsx';
import { heldReads } from '../../hooks/heldReads.test-support.ts';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import {
  ACTIVE_LICENCE,
  LOCKED_LICENCE,
  WithSession,
} from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import { EmergencyBanner } from './EmergencyBanner.tsx';
import { EmergencyProvider } from './EmergencyContext.tsx';
import { EmergencyPage } from './EmergencyPage.tsx';
import {
  detail,
  ENDED,
  ENDED_ID,
  list,
  MESSAGE_ID,
  NO_MESSAGES,
  summary,
} from './emergency.test-support.ts';
import { SendEmergencyButton } from './parts.tsx';

const api = vi.hoisted(() => ({
  listEmergencyMessages: vi.fn<() => Promise<EmergencyListResponse>>(),
  getEmergencyMessage: vi.fn<(id: string) => Promise<EmergencyDetail>>(),
  triggerEmergency:
    vi.fn<(request: EmergencyTriggerRequest, key: string) => Promise<EmergencyDetail>>(),
  clearEmergency: vi.fn<(id: string) => Promise<EmergencyDetail>>(),
  listDisplays: vi.fn<() => Promise<DisplayDto[]>>(),
  listDisplayStatuses: vi.fn<() => Promise<DeliveryStatusView[]>>(),
  listTags: vi.fn<() => Promise<TagDto[]>>(),
}));
vi.mock('../../api/index.ts', () => ({ api }));
// The page frame needs the whole shell; the test reads the page body and its header actions.
vi.mock('../../shell/Page.tsx', () => ({
  Page: ({
    title,
    actions,
    children,
  }: {
    readonly title: string;
    readonly actions?: ReactNode;
    readonly children: ReactNode;
  }) => (
    <main id="main" tabIndex={-1}>
      <h1>{title}</h1>
      {actions}
      {children}
    </main>
  ),
}));

const SCREENS = [
  display(1, { name: 'Lobby' }),
  display(2, { name: 'Reception' }),
  display(3, { name: 'Foyer' }),
];

function Where() {
  const { pathname, search } = useLocation();
  return <p data-testid="where">{pathname + search}</p>;
}

async function renderShell(
  role: Role,
  at = '/dashboard',
  licence?: LicenceSummary,
  statuses: DeliveryStatusView[] = [],
) {
  api.listDisplays.mockResolvedValue(SCREENS);
  api.listDisplayStatuses.mockResolvedValue(statuses);
  api.listTags.mockResolvedValue([]);
  return render(
    <WithSession role={role} {...(licence === undefined ? {} : { licence })}>
      <ToastProvider>
        <MemoryRouter initialEntries={[at]}>
          <EmergencyProvider>
            <EmergencyBanner />
            <Routes>
              <Route
                path="/dashboard"
                element={
                  <main>
                    <h1>Dashboard</h1>
                    <SendEmergencyButton />
                  </main>
                }
              />
              <Route path="/emergency" element={<EmergencyPage />} />
            </Routes>
            <Where />
          </EmergencyProvider>
        </MemoryRouter>
      </ToastProvider>
    </WithSession>,
  );
}

type Screen = Awaited<ReturnType<typeof renderShell>>;

const toasts = () => document.querySelector('[aria-label="Notifications"]')?.textContent ?? '';

async function openPanel(screen: Screen) {
  await screen.getByTestId('emergency-send').click();
  await expect.element(screen.getByTestId('emergency-send-dialog')).toBeVisible();
  await expect.element(screen.getByText(/Every screen of the organisation: 3 now/)).toBeVisible();
}

async function chooseScreens(screen: Screen) {
  const radio = screen
    .getByText('Choose screens')
    .element()
    .closest('label')
    ?.querySelector('input');
  if (radio instanceof HTMLElement) radio.click();
  await expect.element(screen.getByText('Reception')).toBeVisible();
}

async function toConfirmation(screen: Screen) {
  await openPanel(screen);
  await screen.getByTestId('emergency-send-heading').fill('Evacuate the building');
  await screen.getByTestId('emergency-send-body').fill('Use the nearest exit.');
  await screen.getByTestId('emergency-send-review').click();
  await expect.element(screen.getByTestId('emergency-send-confirmation')).toBeVisible();
}

const refusal = (status: number, code: 'rate_limited' | 'not_found' | 'forbidden') =>
  new ApiRequestError({ status, code, message: 'Refused.', fromApi: true, requestId: 'req_1' });
const LOST = new ApiRequestError({
  status: 500,
  code: 'commit_outcome_unknown',
  message: 'The server did not confirm the change.',
  fromApi: true,
});

afterEach(() => {
  vi.resetAllMocks();
});

describe('who may send and clear (decision A)', () => {
  for (const role of ['viewer', 'editor'] as const) {
    it(`a ${role} sees the active message and who sent it, with no send or clear control`, async () => {
      api.listEmergencyMessages.mockResolvedValue(list());
      const screen = await renderShell(role);
      const banner = screen.getByTestId(`emergency-banner-${MESSAGE_ID}`);
      await expect
        .element(banner.getByText('Emergency message active: Evacuate the building'))
        .toBeVisible();
      await expect.element(banner.getByText(/Sent by Alex Admin\./)).toBeVisible();
      await expect.element(banner.getByText(/Reported showing on 1 of 5 screens/)).toBeVisible();
      await expect.element(banner.getByRole('link', { name: /^View status/ })).toBeVisible();
      expect(screen.getByTestId('emergency-clear').query()).toBeNull();
      expect(screen.getByTestId('emergency-send').query()).toBeNull();
    });
  }

  for (const role of ['admin', 'owner'] as const) {
    it(`an ${role} has the send button and Clear now`, async () => {
      api.listEmergencyMessages.mockResolvedValue(list());
      const screen = await renderShell(role);
      await expect.element(screen.getByTestId('emergency-clear')).toBeVisible();
      await expect.element(screen.getByTestId('emergency-send')).toBeVisible();
    });
  }

  it('shows no banner while no message is up', async () => {
    api.listEmergencyMessages.mockResolvedValue(NO_MESSAGES);
    const screen = await renderShell('viewer');
    await expect.element(screen.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    await vi.waitFor(() => {
      expect(api.listEmergencyMessages).toHaveBeenCalled();
    });
    expect(screen.getByRole('region', { name: 'Active emergency messages' }).query()).toBeNull();
  });

  it('names the severity in words, not by colour alone', async () => {
    api.listEmergencyMessages.mockResolvedValue(list([summary({ severity: 'notice' })]));
    const screen = await renderShell('viewer');
    await expect.element(screen.getByText(/^Notice message active:/)).toBeVisible();
  });
});

describe('the panel and its confirmation', () => {
  it('checks the heading, keeps the live count, and moves focus to the confirmation', async () => {
    api.listEmergencyMessages.mockResolvedValue(NO_MESSAGES);
    const screen = await renderShell('admin');
    await openPanel(screen);
    const heading = screen.getByTestId('emergency-send-heading');
    await expect.element(heading).toHaveFocus();
    await screen.getByTestId('emergency-send-review').click();
    await expect.element(screen.getByText('Enter a heading.')).toBeVisible();
    await expect.element(heading).toHaveFocus();
    await heading.fill('Fire');
    await expect.element(screen.getByText(/4 of 60 characters/)).toBeVisible();
    // The browser stops typing at the contract's limit.
    await expect.element(heading).toHaveAttribute('maxlength', '60');
    await screen.getByTestId('emergency-send-review').click();
    const title = screen.getByRole('heading', { name: 'Check the message before it goes out' });
    await expect.element(title).toHaveFocus();
    await expect
      .element(screen.getByTestId('emergency-send-screens'))
      .toHaveTextContent('All 3 screens, and any screen added while it is up.');
    await expect.element(screen.getByRole('button', { name: 'Show on 3 screens' })).toBeVisible();
    // Enter on the confirmation sends nothing: only its button does.
    await userEvent.type(title, '{Enter}');
    expect(api.triggerEmergency).not.toHaveBeenCalled();
  });

  it('confirms all screens in the singular when the organisation has one screen', async () => {
    api.listEmergencyMessages.mockResolvedValue(NO_MESSAGES);
    const screen = await renderShell('admin');
    api.listDisplays.mockResolvedValue(SCREENS.slice(0, 1));
    await screen.getByTestId('emergency-send').click();
    await expect.element(screen.getByText(/Every screen of the organisation: 1 now/)).toBeVisible();
    await screen.getByTestId('emergency-send-heading').fill('Fire');
    await screen.getByTestId('emergency-send-review').click();
    await expect
      .element(screen.getByTestId('emergency-send-screens'))
      .toMatchTextContent(/^1 screen, and any screen added while it is up\.$/);
  });

  it('sends to the chosen screens, names them, and opens the status page', async () => {
    api.listEmergencyMessages.mockResolvedValue(NO_MESSAGES);
    api.triggerEmergency.mockResolvedValue(detail());
    api.getEmergencyMessage.mockResolvedValue(detail());
    const screen = await renderShell('owner');
    await openPanel(screen);
    await screen.getByTestId('emergency-send-heading').fill('Lift closed');
    await chooseScreens(screen);
    await screen.getByTestId('emergency-send-review').click();
    await expect.element(screen.getByText('Choose at least one screen.')).toBeVisible();
    await screen.getByRole('checkbox', { name: /Reception/ }).click();
    await screen.getByRole('checkbox', { name: /Lobby/ }).click();
    await screen.getByTestId('emergency-send-review').click();
    await expect
      .element(screen.getByTestId('emergency-send-screens'))
      .toHaveTextContent('2 screens: Reception and Lobby.');
    await screen.getByRole('button', { name: 'Show on 2 screens' }).click();
    await vi.waitFor(() => {
      expect(api.triggerEmergency).toHaveBeenCalledTimes(1);
    });
    const [request, key] = api.triggerEmergency.mock.calls[0] ?? [];
    expect(request).toEqual({
      severity: 'emergency',
      content: { type: 'text', heading: 'Lift closed', body: '' },
      durationMinutes: 60,
      target: { scope: 'screens', displayIds: [ID(2), ID(1)] },
    });
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
    await expect
      .element(screen.getByTestId('where'))
      .toHaveTextContent(`/emergency?message=${MESSAGE_ID}`);
    await expect.poll(toasts).toContain('Emergency message sent');
  });

  it('keeps a ticked screen in sight when the search hides it, and it can be unticked there', async () => {
    api.listEmergencyMessages.mockResolvedValue(NO_MESSAGES);
    const screen = await renderShell('owner');
    await openPanel(screen);
    await screen.getByTestId('emergency-send-heading').fill('Lift closed');
    await chooseScreens(screen);
    await screen.getByRole('checkbox', { name: /Reception/ }).click();
    await screen.getByTestId('emergency-send-search').fill('y');
    await screen.getByRole('checkbox', { name: 'All 2 screens found' }).click();
    const also = screen.getByRole('group', { name: 'Outside this search' });
    await expect.element(also.getByRole('checkbox', { name: /Reception/ })).toBeChecked();
    await expect
      .element(screen.getByTestId('emergency-send-count'))
      .toHaveTextContent('3 of 3 screens chosen, 1 outside this search');
    const reception = also.getByRole('checkbox', { name: /Reception/ });
    await reception.click();
    await expect.element(reception).not.toBeChecked();
    await expect.element(reception).toHaveFocus();
    // The two the search now hides are unticked together, and can be ticked again.
    await screen.getByTestId('emergency-send-search').fill('Reception');
    const all = screen.getByRole('checkbox', { name: 'All 2 screens outside this search' });
    await all.click();
    await expect
      .element(screen.getByTestId('emergency-send-count'))
      .toHaveTextContent('0 of 3 screens chosen');
    await all.click();
    await screen.getByTestId('emergency-send-review').click();
    await expect
      .element(screen.getByTestId('emergency-send-screens'))
      .toHaveTextContent('2 screens: Lobby and Foyer.');
  });

  it('keeps the screens it confirmed, and sends nothing once a chosen screen is gone', async () => {
    api.listEmergencyMessages.mockResolvedValue(NO_MESSAGES);
    api.triggerEmergency.mockRejectedValue(refusal(404, 'not_found'));
    const screen = await renderShell('admin');
    await openPanel(screen);
    await screen.getByTestId('emergency-send-heading').fill('Lift closed');
    await chooseScreens(screen);
    await screen.getByRole('checkbox', { name: /Reception/ }).click();
    await screen.getByTestId('emergency-send-review').click();
    // The screen is deleted: the list read again no longer has it.
    api.listDisplays.mockResolvedValue([SCREENS[0], SCREENS[2]].filter((d) => d !== undefined));
    await screen.getByTestId('emergency-send-confirm').click();
    await expect.element(screen.getByText('A chosen screen no longer exists')).toBeVisible();
    // The confirmation still names what was confirmed, and its button sends nothing more.
    await expect
      .element(screen.getByTestId('emergency-send-screens'))
      .toHaveTextContent('1 screen: Reception.');
    await expect
      .element(screen.getByTestId('emergency-send-confirm'))
      .toHaveAttribute('aria-disabled', 'true');
    await screen.getByTestId('emergency-send-confirm').click({ force: true });
    expect(api.triggerEmergency).toHaveBeenCalledTimes(1);
    // Back in the list, the deleted screen no longer counts as chosen.
    await screen.getByTestId('emergency-send-back').click();
    await expect
      .element(screen.getByTestId('emergency-send-count'))
      .toHaveTextContent('0 of 2 screens chosen');
  });

  it('after a lost answer, a retry refused by the limit still says it could not be confirmed', async () => {
    api.listEmergencyMessages.mockResolvedValue(NO_MESSAGES);
    api.triggerEmergency
      .mockRejectedValueOnce(LOST)
      .mockRejectedValueOnce(refusal(429, 'rate_limited'));
    const screen = await renderShell('admin');
    await toConfirmation(screen);
    await screen.getByTestId('emergency-send-confirm').click();
    await screen.getByRole('button', { name: 'Try again' }).click();
    await expect.element(screen.getByText('The message could not be confirmed')).toBeVisible();
    expect(screen.getByText(/Nothing was sent/).query()).toBeNull();
  });

  it('goes back to edit with the text kept', async () => {
    api.listEmergencyMessages.mockResolvedValue(NO_MESSAGES);
    const screen = await renderShell('admin');
    await toConfirmation(screen);
    await screen.getByTestId('emergency-send-back').click();
    await expect
      .element(screen.getByTestId('emergency-send-heading'))
      .toHaveValue('Evacuate the building');
    await expect.element(screen.getByTestId('emergency-send-review')).toHaveFocus();
  });

  it('says when the hourly limit is reached, and that nothing was sent', async () => {
    api.listEmergencyMessages.mockResolvedValue(NO_MESSAGES);
    api.triggerEmergency.mockRejectedValue(refusal(429, 'rate_limited'));
    const screen = await renderShell('admin');
    await toConfirmation(screen);
    await screen.getByTestId('emergency-send-confirm').click();
    await expect.element(screen.getByText('Too many messages were sent')).toBeVisible();
    await expect.element(screen.getByText(/Nothing was sent\./)).toBeVisible();
  });

  it('shows a key another member already used (409) as a refusal, with no Try again', async () => {
    api.listEmergencyMessages.mockResolvedValue(NO_MESSAGES);
    api.triggerEmergency.mockRejectedValue(
      new ApiRequestError({
        status: 409,
        code: 'conflict',
        message:
          'This Idempotency-Key was already used for another message. Send again with a new one.',
        fromApi: true,
      }),
    );
    const screen = await renderShell('admin');
    await toConfirmation(screen);
    await screen.getByTestId('emergency-send-confirm').click();
    await expect.element(screen.getByText('The message was not sent')).toBeVisible();
    expect(screen.getByText('The message could not be confirmed').query()).toBeNull();
  });

  it('reads the screens again when a chosen one was deleted meanwhile', async () => {
    api.listEmergencyMessages.mockResolvedValue(NO_MESSAGES);
    api.triggerEmergency.mockRejectedValue(refusal(404, 'not_found'));
    const screen = await renderShell('admin');
    await openPanel(screen);
    await screen.getByTestId('emergency-send-heading').fill('Lift closed');
    await chooseScreens(screen);
    await screen.getByRole('checkbox', { name: /Lobby/ }).click();
    await screen.getByTestId('emergency-send-review').click();
    const reads = api.listDisplays.mock.calls.length;
    await screen.getByTestId('emergency-send-confirm').click();
    await expect.element(screen.getByText('A chosen screen no longer exists')).toBeVisible();
    await vi.waitFor(() => {
      expect(api.listDisplays.mock.calls.length).toBeGreaterThan(reads);
    });
  });

  it('after a lost answer says it could not be confirmed, and tries again under the same key', async () => {
    api.listEmergencyMessages.mockResolvedValue(NO_MESSAGES);
    api.triggerEmergency.mockRejectedValueOnce(LOST).mockResolvedValueOnce(detail());
    api.getEmergencyMessage.mockResolvedValue(detail());
    const screen = await renderShell('admin');
    await toConfirmation(screen);
    const listReads = api.listEmergencyMessages.mock.calls.length;
    await screen.getByTestId('emergency-send-confirm').click();
    await expect.element(screen.getByText('The message could not be confirmed')).toBeVisible();
    // The list is read again: the banner shows the message if it went.
    await vi.waitFor(() => {
      expect(api.listEmergencyMessages.mock.calls.length).toBeGreaterThan(listReads);
    });
    await screen.getByRole('button', { name: 'Try again' }).click();
    await vi.waitFor(() => {
      expect(api.triggerEmergency).toHaveBeenCalledTimes(2);
    });
    expect(api.triggerEmergency.mock.calls[1]?.[1]).toBe(api.triggerEmergency.mock.calls[0]?.[1]);
  });

  it('holds the dialog while the message is on its way', async () => {
    api.listEmergencyMessages.mockResolvedValue(NO_MESSAGES);
    api.triggerEmergency.mockReturnValue(new Promise<never>(() => undefined));
    const screen = await renderShell('admin');
    await toConfirmation(screen);
    await screen.getByTestId('emergency-send-confirm').click();
    await expect
      .element(screen.getByTestId('emergency-send-dialog'))
      .toHaveAttribute('aria-busy', 'true');
    await userEvent.type(screen.getByTestId('emergency-send-confirm'), '{Escape}');
    await expect.element(screen.getByTestId('emergency-send-dialog')).toBeVisible();
    // A second press sends nothing more.
    await screen.getByTestId('emergency-send-confirm').click({ force: true });
    expect(api.triggerEmergency).toHaveBeenCalledTimes(1);
  });
});

describe('clearing', () => {
  it('asks, clears, and puts focus back on the page once the banner is gone', async () => {
    api.listEmergencyMessages.mockResolvedValue(list());
    api.clearEmergency.mockResolvedValue(
      detail(
        summary({
          status: 'cleared',
          clearedAt: '2026-12-06T03:10:00.000Z',
          clearedBy: null,
          showingCount: 0,
        }),
      ),
    );
    const screen = await renderShell('admin');
    await screen.getByTestId('emergency-clear').click();
    const dialog = screen.getByTestId('emergency-clear-dialog');
    await expect.element(dialog.getByText(/keeps it until it expires/)).toBeVisible();
    // Focus starts on Cancel, so Enter never clears by accident.
    await expect.element(screen.getByTestId('emergency-clear-dialog-cancel')).toHaveFocus();
    expect(api.clearEmergency).not.toHaveBeenCalled();
    api.listEmergencyMessages.mockResolvedValue(NO_MESSAGES);
    await screen.getByTestId('emergency-clear-dialog-confirm').click();
    expect(api.clearEmergency).toHaveBeenCalledWith(MESSAGE_ID);
    await expect.poll(toasts).toContain('Emergency message cleared');
    await expect.poll(() => screen.getByTestId('emergency-clear').query()).toBeNull();
  });

  it('after a clear on the status page, puts focus on the recent messages', async () => {
    api.listEmergencyMessages.mockResolvedValue(list());
    api.getEmergencyMessage.mockResolvedValue(detail());
    api.clearEmergency.mockResolvedValue(detail(ENDED));
    const screen = await renderShell('admin', '/emergency');
    await screen.getByTestId('emergency-detail-clear').click();
    api.listEmergencyMessages.mockResolvedValue(list([], [ENDED]));
    await screen.getByTestId('emergency-clear-dialog-confirm').click();
    await expect.element(screen.getByText('No emergency message is up')).toBeVisible();
    await expect.element(screen.getByRole('heading', { name: 'Recent messages' })).toHaveFocus();
  });

  it('reads a clear of a message that had already ended as done', async () => {
    api.listEmergencyMessages.mockResolvedValue(list());
    api.clearEmergency.mockRejectedValue(refusal(404, 'not_found'));
    const screen = await renderShell('admin');
    await screen.getByTestId('emergency-clear').click();
    await screen.getByTestId('emergency-clear-dialog-confirm').click();
    await expect.poll(toasts).toContain('This message had already ended');
  });
});

describe('the status page', () => {
  it('lists each screen with what its player reported, for a Viewer without controls', async () => {
    api.listEmergencyMessages.mockResolvedValue(list());
    api.getEmergencyMessage.mockResolvedValue(detail());
    const screen = await renderShell('viewer', '/emergency');
    await expect
      .element(screen.getByRole('heading', { level: 1, name: 'Emergency messages' }))
      .toBeVisible();
    for (const [name, word] of [
      ['Lobby', 'Reported showing'],
      ['Reception', 'Waiting'],
      ['Car park', 'Not reporting'],
      ['Foyer', 'Player too old'],
      ['Loading dock', 'No player'],
    ] as const) {
      await expect
        .element(
          screen.getByRole('row', { name: new RegExp(name) }).getByText(word, { exact: true }),
        )
        .toBeVisible();
    }
    await expect
      .element(screen.getByTestId('emergency-detail-summary'))
      .toHaveTextContent('Reported showing on 1 of 5 screens.');
    // The banner stays off on the page that shows the same.
    expect(screen.getByRole('region', { name: 'Active emergency messages' }).query()).toBeNull();
    expect(screen.getByTestId('emergency-detail-clear').query()).toBeNull();
    expect(screen.getByTestId('emergency-send').query()).toBeNull();
    await expect.element(screen.getByText('Lift out of order')).toBeVisible();
  });

  it('shows an ended message with every screen ended and who cleared it', async () => {
    api.listEmergencyMessages.mockResolvedValue(list());
    api.getEmergencyMessage.mockResolvedValue(detail(ENDED));
    const screen = await renderShell('admin', `/emergency?message=${ENDED_ID}`);
    await expect
      .element(screen.getByText('Players reported showing it on 2 screens.'))
      .toBeVisible();
    await expect.element(screen.getByText(/by Alex Admin/).first()).toBeVisible();
    expect(screen.getByText('Ended', { exact: true }).elements().length).toBe(2);
    expect(screen.getByTestId('emergency-detail-clear').query()).toBeNull();
  });

  it('gives an Admin Clear now on an active message', async () => {
    api.listEmergencyMessages.mockResolvedValue(list());
    api.getEmergencyMessage.mockResolvedValue(detail());
    const screen = await renderShell('admin', '/emergency');
    await expect.element(screen.getByTestId('emergency-detail-clear')).toBeVisible();
  });

  it('says when the messages could not be loaded', async () => {
    api.listEmergencyMessages.mockRejectedValue(
      new ApiRequestError({
        status: 0,
        code: 'network_error',
        message: 'No connection.',
        fromApi: false,
      }),
    );
    const screen = await renderShell('viewer', '/emergency');
    await expect
      .element(screen.getByText('The emergency messages could not be loaded'))
      .toBeVisible();
  });
});

describe("the licence's limits in the send panel (shared decision 5, parked screens section 3.12)", () => {
  const status = (displayId: string, parked: boolean): DeliveryStatusView => ({
    displayId,
    paired: true,
    registrationId: null,
    desired: null,
    downloaded: null,
    active: null,
    playerState: null,
    staging: null,
    lastHeartbeatAt: null,
    stale: true,
    staleAfterSeconds: 60,
    errors: [],
    summary: 'nothing_published',
    parked,
    parkedFrom: null,
    holdFrom: null,
    playerSoftware: null,
    reportedSound: null,
    asOf: '2026-11-14T03:00:00.000Z',
  });

  it('says a read-only organisation may send only an Emergency of up to 60 minutes, and stops a Warning at Review', async () => {
    api.listEmergencyMessages.mockResolvedValue(NO_MESSAGES);
    const screen = await renderShell('admin', '/dashboard', LOCKED_LICENCE);
    await openPanel(screen);
    await expect
      .element(screen.getByTestId('emergency-send-limit'))
      .toHaveTextContent(
        'Limited by the licenceThis organisation is read-only, so only an Emergency message of up to 60 minutes may be sent, at most 3 in 24 hours.',
      );
    await screen.getByTestId('emergency-send-heading').fill('Fire drill');
    await screen.getByRole('radio', { name: 'Warning' }).click();
    await screen.getByTestId('emergency-send-review').click();
    await expect
      .element(screen.getByText('Choose Emergency and 60 minutes or less.'))
      .toBeVisible();
    await expect.element(screen.getByTestId('emergency-send-limit')).toHaveFocus();
    expect(screen.getByTestId('emergency-send-confirmation').query()).toBeNull();
    // The highest severity, at its default 60 minutes, goes on to the confirmation.
    await screen.getByRole('radio', { name: 'Emergency' }).click();
    await screen.getByTestId('emergency-send-review').click();
    await expect.element(screen.getByTestId('emergency-send-confirmation')).toBeVisible();
  });

  it('says so for a message to a parked screen, and not for one to live screens only', async () => {
    api.listEmergencyMessages.mockResolvedValue(NO_MESSAGES);
    const [lobby, reception, foyer] = SCREENS;
    const screen = await renderShell('admin', '/dashboard', ACTIVE_LICENCE, [
      status(lobby?.id ?? '', false),
      status(reception?.id ?? '', false),
      status(foyer?.id ?? '', true),
    ]);
    await openPanel(screen);
    // To every screen, while Foyer is parked.
    await expect
      .element(screen.getByTestId('emergency-send-limit'))
      .toHaveTextContent(
        'Limited by the licenceThis message reaches a parked screen, and a parked screen shows only Emergency messages of up to 60 minutes, at most 3 in 24 hours.',
      );
    // To Reception alone: no limit.
    await chooseScreens(screen);
    await screen.getByRole('checkbox', { name: /Reception/ }).click();
    expect(screen.getByTestId('emergency-send-limit').query()).toBeNull();
  });

  it('reads the screens again when the API knows of a parked one the panel does not', async () => {
    api.listEmergencyMessages.mockResolvedValue(NO_MESSAGES);
    api.triggerEmergency.mockRejectedValue(
      new ApiRequestError({
        status: 409,
        code: 'licence_restricted',
        message: 'A parked screen shows only Emergency messages of up to 60 minutes.',
        fromApi: true,
      }),
    );
    const views = SCREENS.map((screen) => status(screen.id, false));
    const screen = await renderShell('admin', '/dashboard', ACTIVE_LICENCE, views);
    await openPanel(screen);
    await screen.getByTestId('emergency-send-heading').fill('Fire drill');
    await screen.getByRole('radio', { name: 'Warning' }).click();
    await screen.getByTestId('emergency-send-review').click();
    // A licence ended meanwhile: Foyer, the screen added last, is parked now.
    api.listDisplayStatuses.mockResolvedValue(
      SCREENS.map((entry, index) => status(entry.id, index === SCREENS.length - 1)),
    );
    await screen.getByTestId('emergency-send-confirm').click();
    await expect.element(screen.getByText('The message was not sent')).toBeVisible();
    await screen.getByTestId('emergency-send-back').click();
    await expect.element(screen.getByTestId('emergency-send-limit')).toBeVisible();
  });
});

describe('sending before screen statuses arrive (CMS-331)', () => {
  async function pendingStatuses() {
    api.listEmergencyMessages.mockResolvedValue(NO_MESSAGES);
    api.triggerEmergency.mockReturnValue(new Promise<never>(() => undefined));
    const screen = await renderShell('admin');
    const statuses = heldReads<DeliveryStatusView[]>();
    api.listDisplayStatuses.mockImplementation(statuses.read);
    await openPanel(screen);
    expect(statuses.live()).toHaveLength(1);
    await screen.getByTestId('emergency-send-heading').fill('Fire drill');
    await screen.getByRole('radio', { name: 'Warning' }).click();
    return { screen, statuses };
  }

  it.each(['all', 'screens'])(
    'reviews, counts and sends to %s with statuses pending',
    async (scope) => {
      const { screen, statuses } = await pendingStatuses();
      if (scope === 'screens') {
        await chooseScreens(screen);
        await screen.getByRole('checkbox', { name: /Reception/ }).click();
        await expect
          .element(screen.getByTestId('emergency-send-count'))
          .toHaveTextContent('1 of 3 screens chosen');
      }
      await screen.getByTestId('emergency-send-review').click();
      await expect
        .element(screen.getByTestId('emergency-send-screens'))
        .toHaveTextContent(
          scope === 'all'
            ? 'All 3 screens, and any screen added while it is up.'
            : '1 screen: Reception.',
        );
      await screen
        .getByRole('button', { name: scope === 'all' ? 'Show on 3 screens' : 'Show on 1 screen' })
        .click();
      expect(statuses.live()).toHaveLength(1);
      expect(api.triggerEmergency).toHaveBeenCalledTimes(1);
      expect(api.triggerEmergency.mock.calls[0]?.[0].target).toEqual(
        scope === 'all' ? { scope } : { scope, displayIds: [ID(2)] },
      );
    },
  );

  it('applies the licence limit when a ticked screen turns out to be parked', async () => {
    const { screen, statuses } = await pendingStatuses();
    await chooseScreens(screen);
    const reception = screen.getByRole('checkbox', { name: /Reception/ });
    await reception.click();
    const limit = screen.getByTestId('emergency-send-limit');
    expect(limit.query()).toBeNull();
    statuses.live()[0]!.answer([parkedStatus(ID(2))]);
    await expect.element(limit).toMatchTextContent(/This message reaches a parked screen/);
    await expect.element(reception).toBeChecked();
    await screen.getByTestId('emergency-send-review').click();
    await expect.element(limit).toHaveFocus();
    expect(screen.getByTestId('emergency-send-confirmation').query()).toBeNull();
  });

  it('explains a licence refusal and reads both lists again even with the first statuses pending', async () => {
    const { screen, statuses } = await pendingStatuses();
    const message = 'A parked screen shows only Emergency messages of up to 60 minutes.';
    api.triggerEmergency.mockRejectedValue(
      new ApiRequestError({ status: 409, code: 'licence_restricted', message, fromApi: true }),
    );
    const first = statuses.live()[0]!;
    const reads = api.listDisplays.mock.calls.length;
    await screen.getByTestId('emergency-send-review').click();
    await screen.getByTestId('emergency-send-confirm').click();
    await expect.element(screen.getByText('The message was not sent')).toBeVisible();
    await expect.element(screen.getByText(message)).toBeVisible();
    expect(api.listDisplays).toHaveBeenCalledTimes(reads + 1);
    expect(first.cancelled()).toBe(true);
    statuses.live()[0]!.answer([parkedStatus(ID(2))]);
    first.answer([]);
    await screen.getByTestId('emergency-send-back').click();
    await expect.element(screen.getByTestId('emergency-send-limit')).toBeVisible();
  });
});

it('lets Try again send immediately after a lost answer (CMS-340)', async () => {
  api.listEmergencyMessages.mockResolvedValue(NO_MESSAGES);
  api.triggerEmergency
    .mockRejectedValueOnce(LOST)
    .mockReturnValue(new Promise<never>(() => undefined));
  const screen = await renderShell('admin');
  await toConfirmation(screen);
  await screen.getByTestId('emergency-send-confirm').click();
  const retry = screen.getByRole('button', { name: 'Try again' });
  await expect.element(retry).toBeVisible();
  await retry.click({ force: true });
  expect(api.triggerEmergency).toHaveBeenCalledTimes(2);
  expect(api.triggerEmergency.mock.calls[1]).toEqual(api.triggerEmergency.mock.calls[0]);
});
