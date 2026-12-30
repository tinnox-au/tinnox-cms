// First, as in main.tsx: the stylesheets of the features come after it.
import '../../styles/index.css';
import type { DisplayDto, LayoutDto, LayoutInput, PushPlanRow } from '@tinnox/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { ApiRequestError } from '../../api/client.ts';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import {
  banded,
  display,
  LAYOUT,
  renderLayoutEditor,
  T,
  type EditorScreen,
} from './layoutEditor.test-support.tsx';

/** "Assign to screens" and "Push now" on the layout's page. */

const { getLayout, replaceLayout, listDisplays, listDisplayStatuses, listTags, patchDisplay } =
  vi.hoisted(() => ({
    getLayout: vi.fn<() => Promise<LayoutDto>>(),
    replaceLayout: vi.fn<(base: LayoutDto, input: LayoutInput) => Promise<LayoutDto>>(),
    listDisplays: vi.fn<() => Promise<DisplayDto[]>>(),
    listDisplayStatuses: vi.fn<() => Promise<[]>>(),
    listTags: vi.fn<() => Promise<[]>>(() => Promise.resolve([])),
    patchDisplay: vi.fn<(id: string, patch: object) => Promise<DisplayDto>>(),
  }));
vi.mock('../../api/index.ts', () => ({
  api: { getLayout, replaceLayout, listDisplays, listDisplayStatuses, listTags, patchDisplay },
}));
vi.mock('../../shell/EditorPage.tsx', async () => {
  const { EditorPageFrame } = await import('../../shell/EditorPage.test-support.tsx');
  return { EditorPage: EditorPageFrame };
});

const LATER = '2026-12-13T03:05:00.000Z';
const FRAME = { width: window.innerWidth, height: window.innerHeight };
const bare = (n: number) => display(n, 1920, 1080, null);
const using = (n: number) => display(n, 1920, 1080, LAYOUT.id);
const on = (count: number): LayoutDto => ({ ...LAYOUT, assignedDisplayCount: count });

function row(n: number, layoutId = LAYOUT.id): PushPlanRow {
  return {
    display: { id: ID(n), name: `Screen ${String(n)}` },
    playlist: { id: ID(1), name: 'Playlist 1' },
    schedule: null,
    layout: { id: layoutId, name: 'Foyer band' },
    state: 'changes',
    issues: [],
    lastPushedAt: T,
  };
}

/** Opens the picker and chooses the screens named. */
async function choose(screen: EditorScreen, names: readonly string[]) {
  await screen.getByTestId('layout-assign').click();
  const picker = screen.getByTestId('layout-assign-picker');
  for (const name of names) {
    await picker.getByRole('checkbox', { name: new RegExp(`^${name}`) }).click();
  }
  return picker;
}

afterEach(async () => {
  vi.resetAllMocks();
  await page.viewport(FRAME.width, FRAME.height);
});

describe('LayoutEditor: assigning the layout to screens', () => {
  it('assigns several screens at once, and the page then names them', async () => {
    const playing = { ...bare(3), assignedPlaylist: { id: ID(2), name: 'Playlist 2' } };
    listDisplays.mockResolvedValue([bare(1), bare(2), playing]);
    listDisplayStatuses.mockResolvedValue([]);
    patchDisplay.mockImplementation((id) =>
      Promise.resolve({ ...using(1), id, name: id === ID(1) ? 'Screen 1' : 'Screen 3' }),
    );
    const refresh = vi.fn();
    const screen = await renderLayoutEditor({ pushRows: [], push: { refresh } });

    const picker = await choose(screen, ['Screen 1']);
    await expect
      .element(picker.getByText(/^Foyer band, as last saved, replaces the layout that/))
      .toHaveTextContent(
        'Foyer band, as last saved, replaces the layout that each chosen screen has now. Nothing changes on a screen until you push. Screens need player 0.5.0 or later to show a layout.',
      );
    await picker.getByRole('checkbox', { name: /^Screen 3/ }).click();
    await expect
      .element(
        picker.getByText(/A screen that has a playlist or a schedule gets this layout instead\./),
      )
      .toBeVisible();

    getLayout.mockResolvedValue(on(2));
    listDisplays.mockResolvedValue([using(1), bare(2), using(3)]);
    await picker.getByRole('button', { name: 'Assign to 2 screens' }).click();

    await expect
      .element(screen.getByRole('region', { name: 'Notifications' }))
      .toMatchTextContent(
        /Layout assigned to 2 screens.*Nothing changes on a screen until you push\./,
      );
    expect(patchDisplay.mock.calls).toEqual([
      [ID(1), { assignedLayoutId: LAYOUT.id }],
      [ID(3), { assignedLayoutId: LAYOUT.id }],
    ]);
    const fact = screen.getByTestId('layout-fact-screens');
    await expect.element(fact.getByRole('link', { name: 'Screen 3' })).toBeVisible();
    expect(fact.getByRole('link').elements()).toHaveLength(2);
    // What is waiting to be pushed has changed; pushing is the next, separate step.
    expect(refresh).toHaveBeenCalled();
  });

  it('lists the screens that were not assigned, with the reason', async () => {
    listDisplays.mockResolvedValue([bare(1), bare(2)]);
    listDisplayStatuses.mockResolvedValue([]);
    getLayout.mockResolvedValue(on(1));
    patchDisplay.mockResolvedValueOnce(using(1)).mockRejectedValueOnce(
      new ApiRequestError({
        status: 404,
        fromApi: true,
        code: 'not_found',
        message: 'This screen does not exist or was deleted.',
      }),
    );
    const screen = await renderLayoutEditor({ pushRows: [] });
    const picker = await choose(screen, ['Screen 1', 'Screen 2']);
    await picker.getByRole('button', { name: 'Assign to 2 screens' }).click();
    const alert = screen.getByRole('alert').filter({ hasText: 'not assigned' });
    await expect.element(alert).toMatchTextContent(/1 of 2 screens (was|were) not assigned/);
    await expect.element(alert).toMatchTextContent(/Layout assigned to Screen 1\./);
    await expect.element(alert).toMatchTextContent(/Screen 2/);
    await expect
      .element(alert)
      .toMatchTextContent(/This screen does not exist or was deleted\..*not_found/);
  });

  /** Assigns Screen 1, which had nothing, whatever the reads after it answer. */
  async function assignOne(screen: EditorScreen) {
    const picker = await choose(screen, ['Screen 1']);
    listDisplays.mockResolvedValue([using(1)]);
    await picker.getByRole('button', { name: 'Assign to 1 screen' }).click();
  }
  const namedScreen = (screen: EditorScreen) =>
    screen.getByTestId('layout-fact-screens').getByRole('link', { name: 'Screen 1' });

  it('keeps Undo, a typed edge’s offer and the version edited from, though someone saved the layout meanwhile', async () => {
    listDisplays.mockResolvedValue([bare(1)]);
    listDisplayStatuses.mockResolvedValue([]);
    patchDisplay.mockResolvedValue(using(1));
    replaceLayout.mockReturnValue(new Promise<never>(() => undefined));
    getLayout.mockResolvedValue({ ...banded(6000, LATER), assignedDisplayCount: 1 });
    const screen = await renderLayoutEditor();
    const bottom = screen.getByTestId('layout-zone-0-bottom');
    await bottom.fill('80');
    await expect.element(screen.getByTestId('layout-zone-0-offer')).toBeVisible();
    await assignOne(screen);
    await expect.element(namedScreen(screen)).toBeVisible();
    await expect.element(screen.getByTestId('layout-zone-0-offer')).toBeVisible();
    await expect.element(bottom).toHaveValue('80');
    // Save names the version the draft was edited from, so that the server refuses it as stale.
    await screen.getByTestId('layout-undo').click();
    await expect.element(bottom).toHaveValue('85');
    await screen.getByTestId('layout-redo').click();
    await screen.getByTestId('layout-save').click();
    expect(replaceLayout.mock.calls.map(([base]) => base.updatedAt)).toEqual([T]);
  });

  it('counts the screen that was assigned when the layout cannot be read again', async () => {
    listDisplays.mockResolvedValue([bare(1)]);
    listDisplayStatuses.mockResolvedValue([]);
    patchDisplay.mockResolvedValue(using(1));
    getLayout.mockRejectedValue(new Error('offline'));
    const screen = await renderLayoutEditor();
    await assignOne(screen);
    await expect.element(namedScreen(screen)).toBeVisible();
  });

  it('reads its screens again after an answer that was lost, which may have assigned one', async () => {
    listDisplays.mockResolvedValue([bare(1)]);
    listDisplayStatuses.mockResolvedValue([]);
    patchDisplay.mockRejectedValue(
      new ApiRequestError({
        status: 0,
        fromApi: false,
        code: 'network_error',
        message: 'The server did not answer.',
      }),
    );
    getLayout.mockResolvedValue(on(1));
    const refresh = vi.fn();
    const screen = await renderLayoutEditor({ pushRows: [], push: { refresh } });
    await assignOne(screen);
    await expect
      .element(screen.getByRole('alert').filter({ hasText: 'could not be confirmed' }))
      .toBeVisible();
    await expect.element(namedScreen(screen)).toBeVisible();
    expect(refresh).toHaveBeenCalled();
  });

  it('does not offer a screen that has the layout already', async () => {
    listDisplays.mockResolvedValue([using(1), bare(2)]);
    listDisplayStatuses.mockResolvedValue([]);
    const screen = await renderLayoutEditor({ initial: on(1) });
    const picker = await choose(screen, []);
    await expect.element(picker.getByText('Already has this layout')).toBeVisible();
    await expect.element(picker.getByRole('checkbox', { name: /^Screen 1/ })).toBeDisabled();
  });
});

describe('LayoutEditor: pushing the layout', () => {
  it('opens the push dialog on the screens that have this layout, and no others', async () => {
    listDisplays.mockResolvedValue([using(1), using(2), bare(3)]);
    const openDialog = vi.fn();
    const screen = await renderLayoutEditor({
      initial: on(2),
      pushRows: [row(1), row(2), row(3, ID(7))],
      push: { openDialog },
    });
    await screen.getByTestId('layout-push-now').click();
    expect(openDialog).toHaveBeenCalledExactlyOnceWith({ only: [ID(1), ID(2)] });
  });

  it.each([390, 1100])(
    'holds the push while the draft is unsaved, and moves nothing at %i px as it does',
    async (width) => {
      await page.viewport(width, 900);
      listDisplays.mockResolvedValue([using(1)]);
      const openDialog = vi.fn();
      const screen = await renderLayoutEditor({
        initial: on(1),
        pushRows: [row(1)],
        push: { openDialog },
      });
      const push = screen.getByTestId('layout-push-now');
      const preview = screen.getByTestId('layout-preview');
      await expect.element(push).not.toHaveAttribute('aria-disabled');
      expect(screen.getByTestId('layout-push-hold').query()).toBeNull();
      const pushWidth = push.element().getBoundingClientRect().width;
      const before = preview.element().getBoundingClientRect().top;

      await screen.getByTestId('layout-name').fill('Foyer band 2');
      await expect
        .element(screen.getByTestId('layout-push-hold'))
        .toHaveTextContent('Save the draft first. Only the saved layout can be pushed.');
      await expect.element(push).toHaveAttribute('aria-disabled', 'true');
      await push.click({ force: true });
      expect(openDialog).not.toHaveBeenCalled();
      expect(preview.element().getBoundingClientRect().top).toBe(before);
      expect(push.element().getBoundingClientRect().width).toBe(pushWidth);
    },
  );

  it('says why there is nothing to push while no screen has it', async () => {
    listDisplays.mockResolvedValue([bare(1)]);
    const screen = await renderLayoutEditor({ pushRows: [] });
    await expect
      .element(screen.getByTestId('layout-push-hold'))
      .toHaveTextContent(
        'No screen has this layout assigned directly. Screens that show it through a schedule are pushed with Push to screens.',
      );
  });

  it.each([
    { read: 'never', pushRows: undefined, held: true },
    // It may be older than the assignment, so "No screen has this layout" may be untrue.
    { read: 'with none of its screens', pushRows: [], held: true },
    { read: 'with its screen', pushRows: [row(1)], held: false },
  ])(
    'says so when the push plan cannot be read, and it was read $read before',
    async ({ pushRows, held }) => {
      listDisplays.mockResolvedValue([using(1)]);
      const screen = await renderLayoutEditor({
        initial: on(1),
        ...(pushRows !== undefined && { pushRows }),
        push: { planError: new Error('offline') },
      });
      const said = screen.getByTestId('layout-push-hold');
      await expect.element(said).toBeVisible();
      await expect
        .element(said)
        .toHaveTextContent(
          'The push state of its screens could not be read. This page tries again by itself.',
        );
      const push = screen.getByTestId('layout-push-now').element();
      expect(push.getAttribute('aria-disabled')).toBe(held ? 'true' : null);
    },
  );

  it.each([390, 1512])(
    'keeps the room of the longest reason, so that the push plan moves nothing at %i px as it arrives',
    async (width) => {
      await page.viewport(width, 900);
      listDisplays.mockResolvedValue([]);
      const heights: number[] = [];
      for (const plan of [{}, { pushRows: [] }, { initial: on(1), pushRows: [row(1)] }]) {
        const screen = await renderLayoutEditor(plan);
        const push = screen.getByTestId('layout-push-now').element();
        const card = screen.getByRole('region', { name: 'Details' }).element();
        heights.push(card.getBoundingClientRect().bottom - push.getBoundingClientRect().bottom);
        await screen.unmount();
      }
      expect(new Set(heights).size, heights.join(', ')).toBe(1);
    },
  );

  it('shows a Viewer neither action', async () => {
    listDisplays.mockResolvedValue([using(1)]);
    const screen = await renderLayoutEditor({
      initial: on(1),
      role: 'viewer',
      pushRows: [row(1)],
    });
    await expect.element(screen.getByRole('link', { name: 'Screen 1' })).toBeVisible();
    expect(screen.getByTestId('layout-assign').query()).toBeNull();
    expect(screen.getByTestId('layout-push-now').query()).toBeNull();
    expect(screen.getByTestId('layout-push-hold').query()).toBeNull();
  });
});
