import type { LayoutDto, LayoutInput } from '@tinnox/contracts';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import type { PortalPlaylistSummary } from '../../api/playlistSummary.ts';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import { WithSession } from '../../session/session.test-support.tsx';
import { UnsavedWorkContext, type UnsavedWork } from '../../shell/UnsavedWork.ts';
import { ToastProvider } from '../../ui/index.ts';
import { CreateLayoutDialog } from './CreateLayoutDialog.tsx';
import { LAYOUT, summary } from './layoutEditor.test-support.tsx';
import '../../styles/index.css';

const { createLayout, listPlaylists } = vi.hoisted(() => ({
  createLayout: vi.fn<(input: LayoutInput) => Promise<LayoutDto>>(),
  listPlaylists: vi.fn<() => Promise<PortalPlaylistSummary[]>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { createLayout, listPlaylists } }));

const FRAME = { width: window.innerWidth, height: window.innerHeight };
const BAND = 'Main zone and a band along the bottom';
const BESIDE = 'Main zone and two zones beside it';
const noop = () => undefined;

afterEach(async () => {
  vi.resetAllMocks();
  await page.viewport(FRAME.width, FRAME.height);
});

async function openDialog(work: UnsavedWork | null = null) {
  listPlaylists.mockResolvedValue([summary(1), summary(2), summary(3, { itemCount: 0 })]);
  createLayout.mockResolvedValue(LAYOUT);
  const screen = await render(
    <WithSession role="editor">
      <ToastProvider>
        <MemoryRouter>
          <UnsavedWorkContext value={work}>
            <CreateLayoutDialog open onClose={noop} onReread={noop} />
          </UnsavedWorkContext>
        </MemoryRouter>
      </ToastProvider>
    </WithSession>,
  );
  await expect.element(screen.getByTestId('layouts-create-name')).toHaveFocus();
  return screen;
}

describe('CreateLayoutDialog: the starting shape', () => {
  it('starts with the band, and creates it as before', async () => {
    const screen = await openDialog();
    await expect.element(screen.getByRole('radio', { name: BAND })).toBeChecked();
    await expect.element(screen.getByTestId('layouts-create-second')).not.toBeVisible();
    // The editor says of an empty playlist that the layout cannot be pushed.
    await screen.getByTestId('layouts-create-main').selectOptions('Playlist 3 (no items)');
    await screen.getByTestId('layouts-create-name').fill('Foyer');
    await screen.getByTestId('layouts-create-main').selectOptions(ID(1));
    await screen.getByTestId('layouts-create-band').selectOptions(ID(2));
    await screen.getByTestId('layouts-create-submit').click();
    expect(createLayout).toHaveBeenCalledWith({
      name: 'Foyer',
      zones: [
        { playlistId: ID(1), x: 0, y: 0, width: 10_000, height: 8500 },
        { playlistId: ID(2), x: 0, y: 8500, width: 10_000, height: 1500 },
      ],
    });
  });

  it('counts as unsaved work once something is filled in, so the sign-in screen can say it went', async () => {
    const hold = vi.fn(() => noop);
    const work = {
      count: 0,
      heldNow: () => false,
      hold,
      guard: () => noop,
      askBeforeLeaving: () => false,
    };
    const screen = await openDialog(work);
    expect(hold).not.toHaveBeenCalled();
    await screen.getByTestId('layouts-create-name').fill('Foyer');
    expect(hold).toHaveBeenCalledOnce();
  });

  it('asks for three playlists with two zones beside the main zone, and creates the three', async () => {
    const screen = await openDialog();
    await screen.getByText(BESIDE).click();
    await expect.element(screen.getByRole('radio', { name: BESIDE })).toBeChecked();
    await expect.element(screen.getByTestId('layouts-create-band')).not.toBeVisible();
    await screen.getByTestId('layouts-create-name').fill('Foyer');
    await screen.getByTestId('layouts-create-main').selectOptions(ID(1));
    await screen.getByTestId('layouts-create-second').selectOptions(ID(2));

    // The third is asked for, and the band, which is not of this shape, is not.
    await screen.getByTestId('layouts-create-submit').click();
    await expect.element(screen.getByTestId('layouts-create-third')).toHaveFocus();
    await expect
      .element(screen.getByText('Choose a playlist for the bottom right zone.'))
      .toBeVisible();
    expect(screen.getByText('Choose a playlist for the band.').query()).toBeNull();
    expect(createLayout).not.toHaveBeenCalled();

    await screen.getByTestId('layouts-create-third').selectOptions(ID(3));
    await screen.getByTestId('layouts-create-submit').click();
    expect(createLayout).toHaveBeenCalledWith({
      name: 'Foyer',
      zones: [
        { playlistId: ID(1), x: 0, y: 0, width: 7000, height: 10_000 },
        { playlistId: ID(2), x: 7000, y: 0, width: 3000, height: 5000 },
        { playlistId: ID(3), x: 7000, y: 5000, width: 3000, height: 5000 },
      ],
    });
  });

  it('shows every message on a 1366 × 768 window when nothing is filled in', async () => {
    await page.viewport(1366, 768);
    const screen = await openDialog();
    await screen.getByText(BESIDE).click();
    await screen.getByTestId('layouts-create-submit').click();
    const last = screen.getByText('Choose a playlist for the bottom right zone.');
    await expect.element(last).toBeInViewport({ ratio: 1 });
    const footer = screen.getByTestId('layouts-create-submit').element().getBoundingClientRect();
    expect(last.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(footer.top);
  });

  it.each([320, 1100])(
    'keeps every control where it is at %i px when the shape changes, its words uncut',
    async (width) => {
      await page.viewport(width, 900);
      const screen = await openDialog();
      const option = screen.getByText(BESIDE);
      const top = () => option.element().getBoundingClientRect().top;
      expect(option.element().scrollWidth).toBeLessThanOrEqual(option.element().clientWidth);
      // The dialog moves while it opens. (Its footer's rule is an animation of the scroll, not of time.)
      await expect
        .poll(() => document.getAnimations().some((each) => each.timeline === document.timeline))
        .toBe(false);
      const before = top();
      await option.click();
      await expect.element(screen.getByTestId('layouts-create-third')).toBeVisible();
      expect(top()).toBe(before);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    },
  );
});
