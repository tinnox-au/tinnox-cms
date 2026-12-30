/**
 * The screen page's notice for a web page on a rotated screen or on one with a content area
 * (CMS-18 section 3): such a screen shows a web page inside the player's page (frame mode), where
 * sites that refuse to be framed do not work.
 */
import type {
  DisplayDto,
  LayoutDto,
  PlaylistDto,
  Role,
  ScheduleDto,
  WebPageDto,
} from '@tinnox/contracts';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { expectAccessible, usePortalDocument } from '../../../a11y.test-support.ts';
import type { PortalPlaylistSummary } from '../../../api/playlistSummary.ts';
import { webPage } from '../../../lib/mediaLibrary.test-support.ts';
import { assignedContent, type AssignedLayoutRead } from '../../../lib/screenDetail.ts';
import { webPageOnScreenNote } from '../../../lib/webPages.ts';
import { WithSession } from '../../../session/session.test-support.tsx';
import { ToastProvider } from '../../../ui/index.ts';
import { PushContext, type PushContextValue } from '../../push/PushContext.tsx';
import { ContentCard } from './ContentCard.tsx';
import { WithScreenDrafts } from './screenDrafts.test-support.tsx';
import type { AssignedPlaylistState } from './useAssignedPlaylist.ts';

const { getSchedule, getLayout, listPlaylists } = vi.hoisted(() => ({
  getSchedule: vi.fn<(id: string) => Promise<ScheduleDto>>(),
  getLayout: vi.fn<(id: string) => Promise<LayoutDto>>(),
  listPlaylists: vi.fn<() => Promise<PortalPlaylistSummary[]>>(),
}));
vi.mock('../../../api/index.ts', () => ({ api: { getSchedule, getLayout, listPlaylists } }));

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T = '2026-12-14T03:00:00.000Z';
const BOARD: WebPageDto = webPage(5, { name: 'Sales board' });

const DISPLAY: DisplayDto = {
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
  sound: { muted: true, volume: 50 },
  route: 'browser',
  player: null,
  tagIds: [],
  assignedPlaylist: { id: ID(20), name: 'Foyer loop' },
  assignedSchedule: null,
  assignedLayout: null,
  createdAt: T,
  updatedAt: T,
};

const WITH_WEB_PAGE: PlaylistDto = {
  id: ID(20),
  name: 'Foyer loop',
  description: null,
  items: [{ id: ID(3), position: 0, appId: BOARD.id, durationMs: 60_000, webPage: BOARD }],
  transition: 'cut',
  shuffle: false,
  createdAt: T,
  updatedAt: T,
};
const WITHOUT_WEB_PAGE: PlaylistDto = { ...WITH_WEB_PAGE, items: [] };

const ready = (
  playlist: PlaylistDto,
  layout: AssignedLayoutRead | null = null,
): AssignedPlaylistState => ({
  status: 'ready',
  playlist,
  content: assignedContent(playlist, 'contain'),
  layout,
  refreshError: null,
});

const summary = (n: number, holdsWebPage: boolean): PortalPlaylistSummary => ({
  id: ID(n),
  name: `Playlist ${String(n)}`,
  description: null,
  itemCount: 1,
  totalDurationMs: 60_000,
  kinds: ['app'],
  holdsWebPage,
  previewMediaIds: [],
  previewFit: null,
  assignedDisplayCount: 1,
  createdAt: T,
  updatedAt: T,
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

function renderCard(display: DisplayDto, assigned: AssignedPlaylistState, role: Role = 'owner') {
  return render(card(display, assigned, role));
}

function card(display: DisplayDto, assigned: AssignedPlaylistState, role: Role = 'owner') {
  return (
    <MemoryRouter>
      <WithSession role={role}>
        <ToastProvider>
          <PushContext value={PUSH}>
            <WithScreenDrafts display={display} readOnly={role === 'viewer'}>
              {(drafts) => (
                <main>
                  <ContentCard
                    display={display}
                    assigned={assigned}
                    onReloadAssigned={() => undefined}
                    form={drafts.content}
                  />
                </main>
              )}
            </WithScreenDrafts>
          </PushContext>
        </ToastProvider>
      </WithSession>
    </MemoryRouter>
  );
}

afterEach(() => {
  vi.resetAllMocks();
});

const NOTE = 'screen-detail-web-page-note';

/** A rotated screen with a schedule whose default playlist is ID(20) and whose event plays ID(21). */
const SCHEDULED: DisplayDto = {
  ...DISPLAY,
  rotation: 270,
  assignedPlaylist: null,
  assignedSchedule: {
    id: ID(30),
    name: 'Shop week',
    defaultPlaylist: { id: ID(20), name: 'Foyer loop' },
  },
};
const SCHEDULE: ScheduleDto = {
  id: ID(30),
  name: 'Shop week',
  description: null,
  defaultPlaylist: { id: ID(20), name: 'Foyer loop' },
  assignedDisplayCount: 1,
  events: [
    {
      playlist: { id: ID(21), name: 'Evening board' },
      layout: null,
      days: [true, true, true, true, true, true, true],
      start: '17:00',
      end: '21:00',
      startDate: null,
      endDate: null,
    },
  ],
  createdAt: T,
  updatedAt: T,
};

/** A rotated screen with a layout whose main zone plays ID(20) and whose band plays ID(22). */
const LAID_OUT: DisplayDto = {
  ...DISPLAY,
  rotation: 90,
  assignedPlaylist: null,
  assignedLayout: {
    id: ID(40),
    name: 'Menu and ticker',
    mainPlaylist: { id: ID(20), name: 'Foyer loop' },
  },
};
const LAYOUT: LayoutDto = {
  id: ID(40),
  name: 'Menu and ticker',
  description: null,
  zones: [
    {
      playlist: { id: ID(20), name: 'Foyer loop' },
      name: null,
      x: 0,
      y: 0,
      width: 1920,
      height: 918,
    },
    {
      playlist: { id: ID(22), name: 'Ticker' },
      name: null,
      x: 0,
      y: 918,
      width: 1920,
      height: 162,
    },
  ],
  assignedDisplayCount: 1,
  scheduleCount: 0,
  createdAt: T,
  updatedAt: T,
};

describe('ContentCard: a web page on a screen that shows it inside the player’s page', () => {
  it('says nothing on a screen with rotation 0 and no content area', async () => {
    const screen = await renderCard(DISPLAY, ready(WITH_WEB_PAGE));
    await expect.element(screen.getByText('Foyer loop').first()).toBeVisible();
    expect(screen.getByTestId(NOTE).query()).toBeNull();
    expect(listPlaylists).not.toHaveBeenCalled();
  });

  it('warns on a rotated screen whose playlist holds a web page, for a Viewer too', async () => {
    usePortalDocument();
    const rotated = { ...DISPLAY, rotation: 90 as const };
    const screen = await renderCard(rotated, ready(WITH_WEB_PAGE), 'viewer');
    await expect
      .element(screen.getByTestId(NOTE))
      .toHaveTextContent(webPageOnScreenNote(rotated) ?? '');
    // The playlist is read in full already: nothing more is read for it.
    expect(listPlaylists).not.toHaveBeenCalled();
    await expectAccessible('screen content card with the web page notice (light)');
  });

  it('warns on a screen with a content area, and not while its playlist holds no web page', async () => {
    const area = { ...DISPLAY, contentRect: { x: 0, y: 0, width: 960, height: 540 } };
    const screen = await renderCard(area, ready(WITH_WEB_PAGE));
    await expect
      .element(screen.getByTestId(NOTE))
      .toHaveTextContent(webPageOnScreenNote(area) ?? '');
    await screen.rerender(<></>);
    const without = await renderCard(area, ready(WITHOUT_WEB_PAGE));
    await expect.element(without.getByText('No items').first()).toBeVisible();
    expect(without.getByTestId(NOTE).query()).toBeNull();
  });

  it('warns for a schedule when one of its events’ playlists holds a web page', async () => {
    const scheduled = SCHEDULED;
    getSchedule.mockResolvedValue(SCHEDULE);
    listPlaylists.mockResolvedValue([summary(20, false), summary(21, true)]);
    // The default playlist, read in full, holds none: the event's does.
    const screen = await renderCard(scheduled, ready(WITHOUT_WEB_PAGE));
    await expect
      .element(screen.getByTestId(NOTE))
      .toHaveTextContent(webPageOnScreenNote(scheduled) ?? '');
    expect(getSchedule).toHaveBeenCalledWith(ID(30), expect.anything());
  });

  it('warns for a schedule when a zone of a layout that an event shows holds a web page', async () => {
    const [event] = SCHEDULE.events;
    if (event === undefined) throw new Error('an event expected');
    const shown = { ...event, playlist: null, layout: { id: LAYOUT.id, name: LAYOUT.name } };
    // Two events with the same layout: it is read once each time the schedule is.
    getSchedule.mockResolvedValue({ ...SCHEDULE, events: [event, shown, shown] });
    getLayout.mockResolvedValue(LAYOUT);
    listPlaylists.mockResolvedValue([summary(20, false), summary(21, false), summary(22, true)]);
    const screen = await renderCard(SCHEDULED, ready(WITHOUT_WEB_PAGE));
    await expect
      .element(screen.getByTestId(NOTE))
      .toHaveTextContent(webPageOnScreenNote(SCHEDULED) ?? '');
    expect(new Set(getLayout.mock.calls.map(([id]) => id))).toEqual(new Set([LAYOUT.id]));
    expect(getLayout.mock.calls.length).toBe(getSchedule.mock.calls.length);
  });

  it('says nothing for a schedule when a layout that it shows cannot be read', async () => {
    const [event] = SCHEDULE.events;
    if (event === undefined) throw new Error('an event expected');
    const shown = { ...event, playlist: null, layout: { id: LAYOUT.id, name: LAYOUT.name } };
    getSchedule.mockResolvedValue({ ...SCHEDULE, events: [shown] });
    getLayout.mockRejectedValue(new Error('offline'));
    listPlaylists.mockResolvedValue([summary(20, false), summary(22, true)]);
    const screen = await renderCard(SCHEDULED, ready(WITHOUT_WEB_PAGE));
    await expect.poll(() => getLayout.mock.settledResults[0]?.type).toBe('rejected');
    await expect.element(screen.getByText('No items').first()).toBeVisible();
    expect(screen.getByTestId(NOTE).query()).toBeNull();
  });

  it('warns for a layout when another zone’s playlist holds a web page, and not when none does', async () => {
    // The main zone's playlist, read in full, holds none: the band zone's does. The page has read
    // the layout for its preview: nothing more is read for this.
    const withPage = [summary(20, false), summary(22, true)];
    const screen = await renderCard(
      LAID_OUT,
      ready(WITHOUT_WEB_PAGE, { zones: LAYOUT.zones, playlists: withPage }),
    );
    await expect
      .element(screen.getByTestId(NOTE))
      .toHaveTextContent(webPageOnScreenNote(LAID_OUT) ?? '');
    const without = [summary(20, false), summary(22, false), summary(23, true)];
    await screen.rerender(
      card(LAID_OUT, ready(WITHOUT_WEB_PAGE, { zones: LAYOUT.zones, playlists: without })),
    );
    await expect.element(screen.getByTestId(NOTE)).not.toBeInTheDocument();
    expect(getLayout).not.toHaveBeenCalled();
    expect(listPlaylists).not.toHaveBeenCalled();
  });

  it('says nothing when the playlists cannot be read, where a read would have shown it', async () => {
    getSchedule.mockResolvedValue(SCHEDULE);
    // Had this answered, the event's playlist would hold a web page.
    listPlaylists.mockRejectedValue(new Error('offline'));
    const screen = await renderCard(SCHEDULED, ready(WITHOUT_WEB_PAGE));
    await expect
      .poll(() => listPlaylists.mock.settledResults.some((r) => r.type === 'rejected'))
      .toBe(true);
    await expect.element(screen.getByText('No items').first()).toBeVisible();
    expect(screen.getByTestId(NOTE).query()).toBeNull();
  });

  it('never shows an earlier assignment’s answer for a new one, also when the new read fails', async () => {
    getSchedule.mockResolvedValue(SCHEDULE);
    listPlaylists.mockResolvedValue([summary(20, false), summary(21, true)]);
    const screen = await renderCard(SCHEDULED, ready(WITHOUT_WEB_PAGE));
    await expect.element(screen.getByTestId(NOTE)).toBeVisible();

    // The screen now has a layout: the schedule's answer is not this layout's.
    await screen.rerender(card(LAID_OUT, { status: 'loading' }));
    await expect.element(screen.getByTestId(NOTE)).not.toBeInTheDocument();
    await screen.rerender(card(SCHEDULED, ready(WITHOUT_WEB_PAGE)));
    await expect.element(screen.getByTestId(NOTE)).toBeVisible();

    // Then another schedule, whose read has not answered yet.
    const other = {
      ...SCHEDULED,
      assignedSchedule: {
        id: ID(31),
        name: 'Other week',
        defaultPlaylist: SCHEDULE.defaultPlaylist,
      },
    };
    getSchedule.mockReturnValue(new Promise<never>(() => undefined));
    await screen.rerender(card(other, ready(WITHOUT_WEB_PAGE)));
    await expect.poll(() => getSchedule.mock.lastCall?.[0]).toBe(ID(31));
    await expect.element(screen.getByTestId(NOTE)).not.toBeInTheDocument();

    // Back to the first, then to the other once more, whose read now fails.
    getSchedule.mockResolvedValue(SCHEDULE);
    await screen.rerender(card(SCHEDULED, ready(WITHOUT_WEB_PAGE)));
    await expect.element(screen.getByTestId(NOTE)).toBeVisible();
    getSchedule.mockRejectedValue(new Error('offline'));
    await screen.rerender(card(other, ready(WITHOUT_WEB_PAGE)));
    await expect.poll(() => getSchedule.mock.settledResults.at(-1)?.type).toBe('rejected');
    await expect.element(screen.getByText('No items').first()).toBeVisible();
    expect(screen.getByTestId(NOTE).query()).toBeNull();
  });
});
