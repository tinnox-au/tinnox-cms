import type { DisplayDto, PlaylistSummaryDto, SiteDto } from '@tinnox/contracts';
import { createMemoryRouter, RouterProvider, useParams } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { ApiRequestError } from '../../../api/client.ts';
import { heldReads, type HeldReads } from '../../../hooks/heldReads.test-support.ts';
import { wizardPath } from '../../../lib/screenWizard.ts';
import { WithSession } from '../../../session/session.test-support.tsx';
import type { EditorPageProps } from '../../../shell/EditorPage.tsx';
import { ToastProvider } from '../../../ui/index.ts';
import { PushContext, type PushContextValue } from '../../push/PushContext.tsx';
import { DisplayWizardPage } from '../DisplayWizardPage.tsx';

const { getDisplay, patchDisplay, listSites, listPlaylists } = vi.hoisted(() => ({
  getDisplay: vi.fn<(id: string) => Promise<DisplayDto>>(),
  patchDisplay: vi.fn<() => Promise<DisplayDto>>(),
  listSites: vi.fn<() => Promise<SiteDto[]>>(),
  listPlaylists: vi.fn<(signal?: AbortSignal) => Promise<PlaylistSummaryDto[]>>(),
}));
vi.mock('../../../api/index.ts', () => ({
  api: { getDisplay, patchDisplay, listSites, listPlaylists },
}));
vi.mock('../../../shell/EditorPage.tsx', () => ({
  EditorPage: ({ title, children }: EditorPageProps) => (
    <>
      <h1>{title}</h1>
      <main>{children}</main>
    </>
  ),
}));

const T = '2026-12-06T03:00:00.000Z';
const DISPLAY: DisplayDto = {
  id: '00000000-0000-4000-8000-000000000001',
  siteId: '00000000-0000-4000-8000-000000000900',
  name: 'Lobby',
  description: null,
  canvas: { width: 1920, height: 1080 },
  contentRect: null,
  defaultFit: 'contain',
  rotation: 0,
  workingHours: null,
  alertOfflineMinutes: 30,
  alertBackOnline: true,
  sound: { muted: true, volume: 50 },
  route: 'browser',
  player: null,
  tagIds: [],
  assignedPlaylist: null,
  assignedSchedule: null,
  assignedLayout: null,
  createdAt: T,
  updatedAt: T,
};
const PLAYLIST: PlaylistSummaryDto = {
  id: '00000000-0000-4000-8000-000000000007',
  name: 'Foyer loop',
  description: null,
  itemCount: 1,
  totalDurationMs: 8_000,
  kinds: ['image'],
  previewMediaIds: [],
  previewFit: null,
  assignedDisplayCount: 0,
  createdAt: T,
  updatedAt: T,
};

const ASSIGNED: DisplayDto = {
  ...DISPLAY,
  assignedPlaylist: { id: PLAYLIST.id, name: PLAYLIST.name },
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

function ScreenPage() {
  return <p data-testid="landed">Screen page {useParams().id}</p>;
}

let playlists: HeldReads<PlaylistSummaryDto[]>;

/** Opens the wizard's content step for a screen with nothing assigned; the playlists are held. */
async function openContentStep() {
  playlists = heldReads<PlaylistSummaryDto[]>();
  getDisplay.mockResolvedValue(DISPLAY);
  listSites.mockResolvedValue([]);
  listPlaylists.mockImplementation((signal) => playlists.read(signal));
  const router = createMemoryRouter(
    [
      { path: '/screens/new', element: <DisplayWizardPage /> },
      { path: '/screens/:id', element: <ScreenPage /> },
    ],
    { initialEntries: [wizardPath(DISPLAY.id, 'content')] },
  );
  const screen = await render(
    <WithSession role="owner">
      <ToastProvider>
        <PushContext value={PUSH}>
          <RouterProvider router={router} />
        </PushContext>
      </ToastProvider>
    </WithSession>,
  );
  await expect.element(screen.getByRole('heading', { name: 'Choose content' })).toBeVisible();
  return screen;
}

/**
 * Answers the one read of the playlists the step has out (StrictMode cancels the first). The
 * read starts in an effect after the step mounts, so it waits for it first.
 */
async function answerPlaylists(value: PlaylistSummaryDto[]) {
  await expect.poll(() => playlists.live()).toHaveLength(1);
  playlists.live()[0]?.answer(value);
}

afterEach(() => {
  vi.resetAllMocks();
});

it('announces playlist matches politely while focus stays in Search playlists', async () => {
  const screen = await openContentStep();
  await answerPlaylists([
    PLAYLIST,
    ...Array.from({ length: 6 }, (_, index) => ({
      ...PLAYLIST,
      id: `00000000-0000-4000-8000-00000000000${index + 1}`,
      name: `Menu ${index + 1}`,
    })),
  ]);
  const search = screen.getByRole('searchbox', { name: 'Search playlists' });
  const group = screen.getByRole('radiogroup');
  await expect.element(group).toHaveAccessibleName('7 playlists');
  const heading = screen.getByRole('heading', { name: '7 playlists' }).element();

  await search.fill('Foyer');
  await expect.element(search).toHaveFocus();
  await expect.element(group).toHaveAccessibleName('1 of 7 playlists');
  await expect.element(heading).toMatchTextContent('1 of 7 playlists');
  await expect.element(heading).toHaveAttribute('aria-live', 'polite');

  await search.fill('Missing');
  await expect.element(search).toHaveFocus();
  await expect.element(heading).toMatchTextContent('0 of 7 playlists');
  await expect.element(heading).toHaveAttribute('aria-live', 'polite');
});

it.each(['button', 'row'])('focuses Finish after assigning from the %s', async (from) => {
  patchDisplay.mockResolvedValue(ASSIGNED);
  const screen = await openContentStep();
  await answerPlaylists([PLAYLIST]);
  const row = screen.getByRole('radio', { name: /Foyer loop/ });
  await row.click();
  if (from === 'row') await userEvent.type(row, '{Enter}');
  else await screen.getByRole('button', { name: 'Assign playlist' }).click();
  await expect.element(screen.getByTestId('screen-wizard-finish')).toBeVisible();
  await expect.element(screen.getByTestId('screen-wizard-finish')).toHaveFocus();
});

it('leaves focus where the person went during the save', async () => {
  const saves = heldReads<DisplayDto>();
  patchDisplay.mockImplementation(() => saves.read());
  const screen = await openContentStep();
  await answerPlaylists([PLAYLIST]);
  await screen.getByRole('radio', { name: /Foyer loop/ }).click();
  await screen.getByRole('button', { name: 'Assign playlist' }).click();
  await expect.poll(() => saves.all()).toHaveLength(1);
  const back = screen.getByRole('button', { name: 'Back' });
  back.element().focus();
  saves.all()[0]?.answer(ASSIGNED);
  await expect.element(screen.getByTestId('screen-wizard-finish')).toBeVisible();
  await expect.element(back).toHaveFocus();
});

it('focuses Finish when the answer was lost and the screen then reads as assigned', async () => {
  const screen = await openContentStep();
  await answerPlaylists([PLAYLIST]);
  getDisplay.mockResolvedValue(ASSIGNED);
  patchDisplay.mockRejectedValue(
    new ApiRequestError({ status: 0, code: 'network_error', message: 'Lost.', fromApi: false }),
  );
  await screen.getByRole('radio', { name: /Foyer loop/ }).click();
  await screen.getByRole('button', { name: 'Assign playlist' }).click();
  await expect.element(screen.getByTestId('screen-wizard-finish')).toBeVisible();
  await expect.element(screen.getByTestId('screen-wizard-finish')).toHaveFocus();
});

// The browser journey's B5 (tests/e2e/01-journey.spec.ts, `finishWizardWithNoPlaylists` in
// tests/e2e/support/portal.ts) leaves the wizard from this step in an organisation with no
// playlist. "Skip and finish" exists only until the playlists are read; the settled step offers
// "Finish" under "No playlists yet". These tests pin that, so the helper waits for the settled
// state instead of racing the read.
describe('ContentStep: the footer while the playlists load and once they are read', () => {
  it('offers "Skip and finish" while loading, then "Finish" under "No playlists yet" for none', async () => {
    const screen = await openContentStep();
    const skipFinish = screen.getByTestId('screen-wizard-skip-finish');
    const finish = screen.getByTestId('screen-wizard-finish');
    const empty = screen.getByRole('heading', { name: 'No playlists yet' });

    await expect.element(screen.getByText('Loading playlists')).toBeInTheDocument();
    await expect.element(skipFinish).toBeVisible();
    await expect.element(finish).not.toBeInTheDocument();
    await expect.element(empty).not.toBeInTheDocument();

    await answerPlaylists([]);

    await expect.element(empty).toBeVisible();
    await expect.element(finish).toBeVisible();
    await expect.element(skipFinish).not.toBeInTheDocument();

    await finish.click();
    await expect
      .element(screen.getByTestId('landed'))
      .toHaveTextContent(`Screen page ${DISPLAY.id}`);
  });

  it('keeps "Skip and finish", with no "Finish", once a playlist is listed', async () => {
    const screen = await openContentStep();
    await answerPlaylists([PLAYLIST]);

    await expect.element(screen.getByTestId('screen-wizard-playlist-option')).toBeVisible();
    await expect.element(screen.getByTestId('screen-wizard-skip-finish')).toBeVisible();
    await expect.element(screen.getByTestId('screen-wizard-finish')).not.toBeInTheDocument();
    await expect
      .element(screen.getByRole('heading', { name: 'No playlists yet' }))
      .not.toBeInTheDocument();
  });
});
