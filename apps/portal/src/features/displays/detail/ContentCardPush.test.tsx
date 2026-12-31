/**
 * "Push to this screen" of the content card's pickers (CMS-268): one press assigns what was chosen
 * and pushes it, with the real push dialog. "Assign only" keeps the push for later.
 */
import {
  PushPlanResponseSchema,
  type DisplayDto,
  type LayoutDto,
  type LicenceSummary,
  type PlaylistSummaryDto,
  type PushPlanResponse,
  type PushResponse,
  type ScheduleSummaryDto,
} from '@tinnox/contracts';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page as browser, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import '../../../styles/index.css';
import { ApiRequestError } from '../../../api/client.ts';
import { display, Host, layout, playlist, schedule } from '../../../dialogScans.test-support.tsx';
import type { ContentKind } from '../../../lib/assignedContent.ts';
import { ID } from '../../../lib/mediaLibrary.test-support.ts';
import {
  ACTIVE_LICENCE,
  LOCKED_LICENCE,
  WithSession,
} from '../../../session/session.test-support.tsx';
import { setPageWidth } from '../../../testFrame.test-support.ts';
import { PushProvider } from '../../push/PushContext.tsx';
import { ContentCard } from './ContentCard.tsx';
import { WithScreenDrafts } from './screenDrafts.test-support.tsx';

const api = vi.hoisted(() => ({
  patchDisplay: vi.fn<(id: string, patch: object) => Promise<DisplayDto>>(),
  listPlaylists: vi.fn<() => Promise<PlaylistSummaryDto[]>>(),
  listSchedules: vi.fn<() => Promise<ScheduleSummaryDto[]>>(),
  listLayouts: vi.fn<() => Promise<LayoutDto[]>>(),
  getPushPlan: vi.fn<() => Promise<PushPlanResponse>>(),
  push: vi.fn<(displayIds: readonly string[], key: string) => Promise<PushResponse>>(),
}));
vi.mock('../../../api/index.ts', () => ({ api }));

const PLAYLISTS = [playlist(2), { ...playlist(5), itemCount: 0 }];
const SCHEDULES = [schedule(3), schedule(6)];
const LAYOUTS = [layout(4), layout(7)];
const LOOP = { id: ID(8), name: 'Lobby loop' };

/** What a screen shows that was given the content with this id. */
const GIVEN = {
  assignedPlaylistId: (id) => ({ assignedPlaylist: named(PLAYLISTS, id) }),
  assignedScheduleId: (id) => ({
    assignedSchedule: { ...named(SCHEDULES, id), defaultPlaylist: LOOP },
  }),
  assignedLayoutId: (id) => ({ assignedLayout: { ...named(LAYOUTS, id), mainPlaylist: LOOP } }),
} satisfies Record<string, (id: string) => Partial<DisplayDto>>;

/** One of each kind. */
const CONTENT = {
  playlist: GIVEN.assignedPlaylistId(ID(2)),
  schedule: GIVEN.assignedScheduleId(ID(3)),
  layout: GIVEN.assignedLayoutId(ID(4)),
} satisfies Record<ContentKind, Partial<DisplayDto>>;

function named(items: readonly { readonly id: string; readonly name: string }[], id: string) {
  const found = items.find((item) => item.id === id);
  if (found === undefined) throw new Error(`Nothing has the id ${id}`);
  return ref(found);
}

function ref({ id, name }: { readonly id: string; readonly name: string }) {
  return { id, name };
}

/** What the server holds: a PATCH changes it and the push plan reads it. */
let stored: DisplayDto;
const reread = vi.fn<() => void>();

const FRAME = { width: window.innerWidth, height: window.innerHeight };
afterEach(() => browser.viewport(FRAME.width, FRAME.height));

beforeEach(() => {
  vi.resetAllMocks();
  stored = display(1);
  api.listPlaylists.mockResolvedValue(PLAYLISTS);
  api.listSchedules.mockResolvedValue(SCHEDULES);
  api.listLayouts.mockResolvedValue(LAYOUTS);
  api.patchDisplay.mockImplementation((_id, patch) => {
    const [[key, id] = [], ...more] = Object.entries(patch) as [keyof typeof GIVEN, string][];
    if (key === undefined || id === undefined || more.length > 0) {
      throw new Error(`Not one content: ${JSON.stringify(patch)}`);
    }
    stored = display(1, GIVEN[key](id));
    return Promise.resolve(stored);
  });
  api.getPushPlan.mockImplementation(() => {
    // With a schedule its default playlist, with a layout its main zone's, as the API does.
    const playlist =
      stored.assignedPlaylist ??
      stored.assignedSchedule?.defaultPlaylist ??
      stored.assignedLayout?.mainPlaylist ??
      null;
    const row = {
      display: { id: stored.id, name: stored.name },
      playlist,
      schedule: stored.assignedSchedule && ref(stored.assignedSchedule),
      layout: stored.assignedLayout && ref(stored.assignedLayout),
      state: playlist === null ? 'nothing_assigned' : 'never_pushed',
      issues: [],
      lastPushedAt: null,
    };
    // Only what the API can send.
    const plan = { items: [row], pendingCount: playlist === null ? 0 : 1 };
    return Promise.resolve(PushPlanResponseSchema.parse(plan));
  });
  api.push.mockImplementation((ids) =>
    Promise.resolve({
      results: ids.map((displayId) => ({
        displayId,
        outcome: 'published' as const,
        publicationId: ID(9),
        issues: [],
      })),
    }),
  );
});

function Page({ start }: { readonly start: DisplayDto }) {
  const [shown, setShown] = useState(start);
  return (
    <WithScreenDrafts display={shown} readOnly={false} onChanged={setShown} onReread={reread}>
      {(drafts) => (
        <ContentCard
          display={shown}
          assigned={{ status: 'loading' }}
          onReloadAssigned={() => undefined}
          form={drafts.content}
        />
      )}
    </WithScreenDrafts>
  );
}

const page = (start: DisplayDto, licence: LicenceSummary = ACTIVE_LICENCE) => (
  <Host>
    <WithSession role="owner" licence={licence}>
      <PushProvider>
        <Page start={start} />
      </PushProvider>
    </WithSession>
  </Host>
);

const renderCard = (start: DisplayDto = stored) => render(page(start));

describe('ContentCard: "Push to this screen"', () => {
  it.each([
    ['playlist', 'Playlist 2', { assignedPlaylistId: ID(2) }],
    ['schedule', 'Schedule 3', { assignedScheduleId: ID(3) }],
    ['layout', 'Layout 4', { assignedLayoutId: ID(4) }],
  ] as const)('assigns a %s and pushes it in one press', async (kind, name, patch) => {
    const screen = await renderCard();
    await screen.getByTestId(`screen-detail-choose-${kind}`).click();
    const picker = screen.getByRole('dialog', { name: 'What should “Screen 1” show?' });
    await expect.element(picker).toMatchTextContent(new RegExp(`The screen gets the ${kind} you`));
    const push = picker.getByRole('button', { name: 'Push to this screen' });
    await expect.element(push).toHaveAttribute('aria-disabled', 'true');
    await picker.getByRole('radio', { name: new RegExp(name) }).click();
    await push.click();

    await expect
      .element(screen.getByTestId('push-summary'))
      .toMatchTextContent(/Pushed to 1 screen/);
    expect(api.patchDisplay.mock.calls).toEqual([[ID(1), patch]]);
    expect(api.push.mock.calls.map(([ids]) => ids)).toEqual([[ID(1)]]);
    // The PATCH answered with the screen as it is now.
    expect(reread).not.toHaveBeenCalled();
    // The push says what happened: no "assigned" beside it.
    expect(screen.getByText(new RegExp(`${name} assigned`)).elements()).toHaveLength(0);

    // "Assign ..." has gone: focus goes to "Change", which took its place.
    await screen.getByTestId('push-done').click();
    await expect.element(screen.getByTestId('screen-detail-change-content')).toHaveFocus();
  });

  it('only pushes what the screen has already, and reads the screen again', async () => {
    stored = display(1, CONTENT.playlist);
    const screen = await renderCard();
    await screen.getByTestId('screen-detail-change-content').click();
    await screen.getByRole('menuitem', { name: 'Choose a playlist…' }).click();
    // Chosen when the picker opens, with nothing to assign.
    await expect.element(screen.getByRole('radio', { name: /Playlist 2/ })).toBeChecked();
    await expect
      .element(screen.getByRole('button', { name: 'Assign only' }))
      .toHaveAttribute('aria-disabled', 'true');
    // Enter in the list presses the main button.
    await userEvent.type(screen.getByRole('radio', { name: /Playlist 2/ }), '{Enter}');

    await expect
      .element(screen.getByTestId('push-summary'))
      .toMatchTextContent(/Pushed to 1 screen/);
    expect(api.patchDisplay).not.toHaveBeenCalled();
    expect(api.push.mock.calls.map(([ids]) => ids)).toEqual([[ID(1)]]);
    expect(reread).toHaveBeenCalledOnce();
  });

  it.each([
    ['playlist', 'Playlist 2', 'Playlist 5'],
    ['schedule', 'Schedule 3', 'Schedule 6'],
    ['layout', 'Layout 4', 'Layout 7'],
  ] as const)('never pushes a %s that the search hides', async (kind, current, other) => {
    stored = display(1, CONTENT[kind]);
    const screen = await renderCard();
    await screen.getByTestId('screen-detail-change-content').click();
    await screen.getByRole('menuitem', { name: `Choose a ${kind}…` }).click();
    await expect.element(screen.getByRole('radio', { name: new RegExp(current) })).toBeChecked();
    const push = screen.getByRole('button', { name: 'Push to this screen' });
    const only = screen.getByRole('button', { name: 'Assign only' });
    await expect.element(push).not.toHaveAttribute('aria-disabled');
    await expect.element(only).toHaveAttribute('aria-disabled', 'true');

    const search = screen.getByRole('searchbox', { name: `Search ${kind}s` });
    await search.fill(other);
    await expect.element(push).toHaveAttribute('aria-disabled', 'true');
    // The keyboard's way: past "Clear search" to the one row that is left, which is not ticked.
    await userEvent.type(search, '{Tab}{Tab}{Enter}');
    await expect.element(screen.getByRole('radio', { name: new RegExp(other) })).toHaveFocus();
    await search.clear();
    await expect.element(push).not.toHaveAttribute('aria-disabled');
    expect(api.push).not.toHaveBeenCalled();
    expect(api.patchDisplay).not.toHaveBeenCalled();
  });

  it('pushes nothing of what someone else assigned since the page was read', async () => {
    const shown = display(1, CONTENT.playlist);
    stored = display(1, CONTENT.layout);
    const screen = await renderCard(shown);
    await screen.getByTestId('screen-detail-change-content').click();
    await screen.getByRole('menuitem', { name: 'Choose a playlist…' }).click();
    await screen.getByRole('button', { name: 'Push to this screen' }).click();
    await expect
      .element(screen.getByTestId('push-idle'))
      .toMatchTextContent(/Nothing was pushed.*1 screen was left out/);
    expect(api.push).not.toHaveBeenCalled();
    expect(reread).toHaveBeenCalledOnce();
  });

  it('"Assign only" assigns and pushes nothing', async () => {
    const screen = await renderCard();
    await screen.getByTestId('screen-detail-choose-playlist').click();
    await screen.getByRole('radio', { name: /Playlist 2/ }).click();
    await screen.getByRole('button', { name: 'Assign only' }).click();
    await expect
      .element(screen.getByText('Nothing changes on the screen until you push.', { exact: true }))
      .toBeVisible();
    expect(api.patchDisplay.mock.calls).toEqual([[ID(1), { assignedPlaylistId: ID(2) }]]);
    expect(api.push).not.toHaveBeenCalled();
    await expect.element(screen.getByTestId('push-dialog-body')).not.toBeInTheDocument();
  });

  it('says that nothing was pushed, and why, when the licence ended while it was assigned', async () => {
    let answer: (display: DisplayDto) => void = () => undefined;
    api.patchDisplay.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const screen = await renderCard();
    await screen.getByTestId('screen-detail-choose-playlist').click();
    await screen.getByRole('radio', { name: /Playlist 2/ }).click();
    await screen.getByRole('button', { name: 'Push to this screen' }).click();
    await expect.poll(() => api.patchDisplay.mock.calls).toHaveLength(1);
    await screen.rerender(page(stored, LOCKED_LICENCE));
    answer(display(1, CONTENT.playlist));
    await expect
      .element(screen.getByText(/Playlist 2 assigned.*Nothing was pushed: your role or/))
      .toBeVisible();
    expect(api.push).not.toHaveBeenCalled();
  });

  it('pushes nothing when the assignment is refused, and keeps the choice', async () => {
    api.patchDisplay.mockRejectedValue(
      new ApiRequestError({ status: 409, code: 'conflict', message: 'Busy.', fromApi: true }),
    );
    const screen = await renderCard();
    await screen.getByTestId('screen-detail-choose-playlist').click();
    await screen.getByRole('radio', { name: /Playlist 2/ }).click();
    const push = screen.getByRole('button', { name: 'Push to this screen' });
    const only = screen.getByRole('button', { name: 'Assign only' });
    await push.click();
    await expect.element(screen.getByText('The playlist was not assigned')).toBeVisible();
    await expect.element(screen.getByRole('radio', { name: /Playlist 2/ })).toBeChecked();
    await only.click();
    await expect.poll(() => api.patchDisplay.mock.calls.length).toBe(2);
    await expect.element(only).not.toHaveAttribute('aria-busy');

    // The button that is pressed now shows the save, not the one pressed before.
    api.patchDisplay.mockReturnValue(new Promise(() => undefined));
    await push.click();
    await expect.element(push).toHaveAttribute('aria-busy', 'true');
    await expect.element(only).not.toHaveAttribute('aria-busy');
    expect(api.push).not.toHaveBeenCalled();
  });

  it('assigns an empty playlist only, and says that it cannot be pushed', async () => {
    const screen = await renderCard();
    await screen.getByTestId('screen-detail-choose-playlist').click();
    await screen
      .getByRole('radio', { name: /Playlist 5 No items · Cannot be pushed until it has items/ })
      .click();
    await expect
      .element(screen.getByRole('button', { name: 'Push to this screen' }))
      .not.toBeInTheDocument();
    await expect
      .element(screen.getByRole('dialog', { name: 'What should “Screen 1” show?' }))
      .toMatchTextContent(
        /Nothing changes on the screen until you push\. This playlist has no items yet, so it cannot be pushed until it has some\./,
      );
    // The dialog's button, not the card's of the same name behind it.
    await screen.getByTestId('screen-detail-playlist-picker-confirm').click();
    await expect
      .element(screen.getByText('Nothing changes on the screen until you push.', { exact: true }))
      .toBeVisible();
    expect(api.patchDisplay.mock.calls).toEqual([[ID(1), { assignedPlaylistId: ID(5) }]]);
    expect(api.push).not.toHaveBeenCalled();
  });

  it('keeps the button on a narrow phone for an empty playlist and a long screen name', async () => {
    await setPageWidth(320, 720);
    const name = Array.from({ length: 15 }, () => 'W'.repeat(7)).join(' ');
    const screen = await renderCard({ ...stored, ...CONTENT.layout, name });
    await screen.getByTestId('screen-detail-change-content').click();
    await screen.getByRole('menuitem', { name: /^Choose a playlist/ }).click();
    await screen.getByRole('radio', { name: /Playlist 5 No items/ }).click();
    const confirm = screen.getByTestId('screen-detail-playlist-picker-confirm');
    await expect.element(confirm).toHaveTextContent('Assign playlist');
    await expect.element(confirm).toBeInViewport({ ratio: 1 });
  });
});
