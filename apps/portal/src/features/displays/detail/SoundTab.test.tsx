/**
 * The Sound tab and the header's Mute, on the screen page as ScreenDetail draws it: what is sent,
 * what is said of a player that cannot take the setting, and who sees which control
 * (docs/sound-on-screens-design.md, sections 1, 3, 7 and 9). How both forms behave while a save is
 * pending, after a refusal and after a lost answer is in draftSaves.test.tsx.
 */
import type {
  DeliveryStatusView,
  DisplayDto,
  LicenceSummary,
  PlayerSoftware,
  ReportedSound,
  Role,
  TagDto,
} from '@tinnox/contracts';
import { useState } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { ApiRequestError } from '../../../api/client.ts';
import {
  ACTIVE_LICENCE,
  LOCKED_LICENCE,
  WithSession,
} from '../../../session/session.test-support.tsx';
import { ToastProvider } from '../../../ui/index.ts';
import { PushContext, type PushContextValue } from '../../push/PushContext.tsx';
import { ScreenDetail } from './ScreenDetail.tsx';

const { getDisplayStatus, listTags, muteDisplay, patchDisplaySound } = vi.hoisted(() => ({
  getDisplayStatus: vi.fn<() => Promise<DeliveryStatusView>>(),
  listTags: vi.fn<() => Promise<TagDto[]>>(),
  muteDisplay: vi.fn<(id: string) => Promise<DisplayDto>>(),
  patchDisplaySound: vi.fn<(id: string, patch: object) => Promise<DisplayDto>>(),
}));
vi.mock('../../../api/index.ts', () => ({
  api: { getDisplayStatus, listTags, muteDisplay, patchDisplaySound },
}));
vi.mock('../../../shell/EditorPage.tsx', async () => {
  const { EditorPageFrame } = await import('../../../shell/EditorPage.test-support.tsx');
  return { EditorPage: EditorPageFrame };
});

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T = '2026-12-28T03:00:00.000Z';

const display = (sound: DisplayDto['sound']): DisplayDto => ({
  id: ID(1),
  siteId: ID(900),
  name: 'Lobby',
  description: null,
  canvas: { width: 1920, height: 1080 },
  contentRect: null,
  defaultFit: 'contain',
  rotation: 0,
  workingHours: null,
  alertOfflineMinutes: 30,
  alertBackOnline: true,
  sound,
  route: 'browser',
  player: { registrationId: ID(800), registeredAt: T },
  tagIds: [],
  assignedPlaylist: null,
  assignedSchedule: null,
  assignedLayout: null,
  createdAt: T,
  updatedAt: T,
});

/** A screen that reports now, with what its player says of its sound. */
const status = (
  reportedSound: ReportedSound | null,
  playerSoftware: PlayerSoftware | null = null,
): DeliveryStatusView => ({
  displayId: ID(1),
  paired: true,
  registrationId: ID(800),
  desired: null,
  downloaded: null,
  active: null,
  playerState: 'playing',
  staging: null,
  lastHeartbeatAt: T,
  stale: false,
  staleAfterSeconds: 90,
  errors: [],
  summary: 'nothing_published',
  parked: false,
  parkedFrom: null,
  holdFrom: null,
  playerSoftware,
  reportedSound,
  asOf: T,
});

const PUSH: PushContextValue = {
  plan: null,
  planError: null,
  pendingCount: null,
  refresh: () => undefined,
  openDialog: () => undefined,
  openPush: () => undefined,
  refreshPending: () => undefined,
};

const ON = { muted: false, volume: 50 };
const MUTED = { muted: true, volume: 50 };

/** The page with the screen it holds, as DisplayDetailPage keeps it. */
function Held({
  sound,
  onReload,
}: {
  readonly sound: DisplayDto['sound'];
  readonly onReload: () => void;
}) {
  const [data, setData] = useState({ display: display(sound), site: null });
  return (
    <ScreenDetail
      data={data}
      refreshError={null}
      back={{ to: '/screens', label: 'All screens' }}
      onReload={onReload}
      onChanged={({ display: next }) => {
        setData({ display: next, site: null });
      }}
    />
  );
}

async function open(options: {
  readonly sound: DisplayDto['sound'];
  readonly status?: DeliveryStatusView;
  readonly role?: Role;
  readonly licence?: LicenceSummary;
  readonly tab?: string;
  readonly onReload?: () => void;
}) {
  getDisplayStatus.mockResolvedValue(options.status ?? status(null));
  listTags.mockResolvedValue([]);
  const router = createMemoryRouter(
    [
      {
        path: '/screens/:id',
        element: <Held sound={options.sound} onReload={options.onReload ?? (() => undefined)} />,
      },
      { path: '*', element: <p>Elsewhere</p> },
    ],
    { initialEntries: [`/screens/${ID(1)}?tab=${options.tab ?? 'sound'}`] },
  );
  return render(
    <WithSession role={options.role ?? 'editor'} licence={options.licence ?? ACTIVE_LICENCE}>
      <ToastProvider>
        <PushContext value={PUSH}>
          <RouterProvider router={router} />
        </PushContext>
      </ToastProvider>
    </WithSession>,
  );
}
type Screen = Awaited<ReturnType<typeof open>>;

const report = (screen: Screen) => screen.getByTestId('screen-detail-sound-report');
const headerMute = (screen: Screen) =>
  screen.getByTestId('editor-page-actions').getByRole('button', { name: 'Mute this screen' });
const toastText = (screen: Screen, text: string | RegExp) =>
  screen.getByRole('region', { name: 'Notifications' }).getByText(text);

afterEach(() => {
  vi.resetAllMocks();
});

describe('Mute in the page’s header', () => {
  it('shows on any tab while sound is on, and mutes with one press', async () => {
    muteDisplay.mockResolvedValue(display(MUTED));
    const screen = await open({ sound: ON, status: status('on'), tab: 'overview' });
    await expect.element(screen.getByTestId('status-headline')).toBeVisible();
    await headerMute(screen).click();
    expect(muteDisplay).toHaveBeenCalledExactlyOnceWith(ID(1));
    expect(patchDisplaySound).not.toHaveBeenCalled();
    // Stored, and not yet followed: the toast says both.
    await expect.element(toastText(screen, /^Sound setting saved: muted/)).toBeVisible();
    await expect.element(toastText(screen, 'Waiting for the screen.')).toBeVisible();
    await expect.element(headerMute(screen)).not.toBeInTheDocument();
  });

  it('hands its focus to the next action of the header when it goes', async () => {
    muteDisplay.mockResolvedValue(display(MUTED));
    const screen = await open({ sound: ON, status: status('on') });
    await userEvent.type(headerMute(screen), '{Enter}');
    await expect.element(headerMute(screen)).not.toBeInTheDocument();
    await expect.element(screen.getByRole('link', { name: 'Playback report' })).toHaveFocus();
  });

  it('is not there while the screen is muted, or its volume is 0', async () => {
    for (const sound of [MUTED, { muted: false, volume: 0 }]) {
      const screen = await open({ sound });
      await expect.element(report(screen)).toBeVisible();
      expect(headerMute(screen).query()).toBeNull();
      await screen.unmount();
    }
  });

  it('says on another tab that a mute was refused, and stays', async () => {
    muteDisplay.mockRejectedValue(
      new ApiRequestError({
        status: 503,
        code: 'service_unavailable',
        message: 'The database is busy.',
        fromApi: true,
      }),
    );
    const screen = await open({ sound: ON, tab: 'alerts' });
    await headerMute(screen).click();
    await expect.element(screen.getByText('The screen was not muted')).toBeVisible();
    await expect.element(headerMute(screen)).toBeVisible();
    // The Sound tab says it in its own place, once.
    await screen.getByRole('tab', { name: 'Sound' }).click();
    expect(screen.getByText('The screen was not muted').elements()).toHaveLength(1);
  });

  it('works after the licence has lapsed, when nothing else of the sound may be changed', async () => {
    muteDisplay.mockResolvedValue(display(MUTED));
    const screen = await open({ sound: ON, licence: LOCKED_LICENCE });
    await expect
      .element(screen.getByText(/Muting still works: use Mute at the top of this page/))
      .toBeVisible();
    expect(screen.getByRole('switch').query()).toBeNull();
    expect(screen.getByRole('slider').query()).toBeNull();
    await headerMute(screen).click();
    await expect.element(screen.getByTestId('screen-detail-sound-fact')).toHaveTextContent('Muted');
    await expect
      .element(
        screen.getByText('This organisation is read-only, so nothing here can be edited.').last(),
      )
      .toBeVisible();
  });
});

describe('the Sound tab', () => {
  it('turns sound on with only that, and says that this player cannot take it yet', async () => {
    patchDisplaySound.mockResolvedValue(display(ON));
    const screen = await open({ sound: MUTED });
    await expect.element(report(screen)).toHaveAttribute('data-case', 'too_old');
    await expect
      .element(report(screen))
      .toMatchTextContent('If sound is turned on here, it starts by itself after a player update.');
    await screen.getByRole('switch', { name: /^Play videos with sound/ }).click();
    expect(patchDisplaySound).toHaveBeenCalledExactlyOnceWith(ID(1), { muted: false });
    await expect.element(report(screen)).toMatchTextContent('although sound is on here');
    await expect
      .element(toastText(screen, 'This player cannot take a sound setting yet.'))
      .toBeVisible();
    await expect.element(headerMute(screen)).toBeVisible();
  });

  it('mutes with its switch through the route that a lapsed licence does not refuse', async () => {
    muteDisplay.mockResolvedValue(display(MUTED));
    const screen = await open({ sound: ON, status: status('on') });
    await screen.getByRole('switch').click();
    expect(muteDisplay).toHaveBeenCalledExactlyOnceWith(ID(1));
    expect(patchDisplaySound).not.toHaveBeenCalled();
    await expect.element(report(screen)).toHaveAttribute('data-case', 'waiting');
    await expect.element(screen.getByRole('switch')).toHaveFocus();
  });

  it('saves the volume once after several arrow keys, and leaves the mute alone', async () => {
    patchDisplaySound.mockResolvedValue(display({ muted: true, volume: 53 }));
    const screen = await open({ sound: MUTED });
    const slider = screen.getByRole('slider', { name: 'Volume' });
    await userEvent.type(slider, '{ArrowRight}{ArrowRight}{ArrowRight}');
    await expect.element(slider).toHaveValue('53');
    await expect.element(toastText(screen, 'Volume saved: 53')).toBeVisible();
    expect(patchDisplaySound).toHaveBeenCalledExactlyOnceWith(ID(1), { volume: 53 });
    await expect.element(slider).toHaveFocus();
  });

  it('sends a volume at once when its tab is closed before the slider has rested', async () => {
    patchDisplaySound.mockResolvedValue(display({ muted: true, volume: 51 }));
    const screen = await open({ sound: MUTED });
    await userEvent.type(screen.getByRole('slider'), '{ArrowRight}');
    await screen.getByRole('tab', { name: 'Overview' }).click();
    await expect.poll(() => patchDisplaySound.mock.calls).toEqual([[ID(1), { volume: 51 }]]);
  });

  it('sends nothing for a slider that is back where it was', async () => {
    const screen = await open({ sound: MUTED });
    const slider = screen.getByRole('slider');
    await userEvent.type(slider, '{ArrowRight}{ArrowLeft}');
    await expect.element(slider).toHaveValue('50');
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(patchDisplaySound).not.toHaveBeenCalled();
  });

  it('reads the screen again when the player follows a change made elsewhere', async () => {
    const onReload = vi.fn<() => void>();
    const screen = await open({ sound: MUTED, status: status('muted'), onReload });
    await expect.element(report(screen)).toHaveAttribute('data-case', 'muted');
    expect(onReload).not.toHaveBeenCalled();
    getDisplayStatus.mockResolvedValue(status('on'));
    await screen.getByRole('button', { name: 'More actions for Lobby' }).click();
    await screen.getByRole('menuitem', { name: 'Refresh status' }).click();
    await expect.poll(() => onReload.mock.calls.length).toBe(1);
  });

  it('gives the steps for a browser that refuses sound, with the warning about web pages', async () => {
    const screen = await open({
      sound: ON,
      status: status('blocked', { kind: 'browser', version: '0.9.0' }),
    });
    const steps = screen.getByTestId('screen-detail-sound-allow');
    await expect.element(steps.getByText(/Set Sound to Allow/)).toBeVisible();
    await expect
      .element(steps.getByText(/A web page in a layout can then be heard too/))
      .toBeVisible();
  });

  it('sends a Linux device without sound to TINNOX, not to browser settings', async () => {
    const screen = await open({
      sound: ON,
      status: status('blocked', { kind: 'device', version: '0.9.0', release: 12 }),
    });
    await expect
      .element(
        screen.getByText('This device’s system image cannot play sound yet. Contact TINNOX.'),
      )
      .toBeVisible();
    expect(screen.getByTestId('screen-detail-sound-allow').query()).toBeNull();
  });

  it('shows a Viewer the setting and the report, with no control and no steps', async () => {
    const screen = await open({
      sound: ON,
      role: 'viewer',
      status: status('blocked', { kind: 'browser', version: '0.9.0' }),
    });
    await expect.element(report(screen)).toHaveAttribute('data-case', 'blocked');
    await expect.element(screen.getByText('Editors change this screen’s sound.')).toBeVisible();
    await expect.element(screen.getByTestId('screen-detail-sound-fact')).toHaveTextContent('On');
    await expect
      .element(screen.getByTestId('screen-detail-volume-fact'))
      .toHaveTextContent('50 of 100');
    expect(screen.getByRole('switch').query()).toBeNull();
    expect(screen.getByRole('slider').query()).toBeNull();
    expect(headerMute(screen).query()).toBeNull();
    expect(screen.getByTestId('screen-detail-sound-allow').query()).toBeNull();
  });
});
