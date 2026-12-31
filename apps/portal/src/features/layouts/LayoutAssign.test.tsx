// First, as in main.tsx: the stylesheets of the features come after it.
import '../../styles/index.css';
import type {
  DisplayDto,
  LayoutDto,
  LayoutInput,
  PushPlanResponse,
  PushPlanRow,
} from '@tinnox/contracts';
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

/** "Push this layout" on the layout's page. */

const {
  getLayout,
  replaceLayout,
  listDisplays,
  listDisplayStatuses,
  listTags,
  patchDisplay,
  getPushPlan,
} = vi.hoisted(() => ({
  getLayout: vi.fn<() => Promise<LayoutDto>>(),
  replaceLayout: vi.fn<(base: LayoutDto, input: LayoutInput) => Promise<LayoutDto>>(),
  listDisplays: vi.fn<() => Promise<DisplayDto[]>>(),
  listDisplayStatuses: vi.fn<() => Promise<[]>>(),
  listTags: vi.fn<() => Promise<[]>>(() => Promise.resolve([])),
  patchDisplay: vi.fn<(id: string, patch: object) => Promise<DisplayDto>>(),
  getPushPlan: vi.fn<() => Promise<PushPlanResponse>>(() =>
    Promise.resolve({ items: [], pendingCount: 0 }),
  ),
}));
vi.mock('../../api/index.ts', () => ({
  api: {
    getLayout,
    replaceLayout,
    listDisplays,
    listDisplayStatuses,
    listTags,
    patchDisplay,
    getPushPlan,
  },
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
  it('assigns several screens at once without a push, and the page then names them', async () => {
    const playing = { ...bare(3), assignedPlaylist: { id: ID(2), name: 'Playlist 2' } };
    listDisplays.mockResolvedValue([bare(1), bare(2), playing]);
    listDisplayStatuses.mockResolvedValue([]);
    patchDisplay.mockImplementation((id) =>
      Promise.resolve({ ...using(1), id, name: id === ID(1) ? 'Screen 1' : 'Screen 3' }),
    );
    const refresh = vi.fn();
    const openDialog = vi.fn();
    const screen = await renderLayoutEditor({ pushRows: [], push: { refresh, openDialog } });

    const picker = await choose(screen, ['Screen 1']);
    await expect
      .element(picker.getByText(/^Each screen you tick gets this layout/))
      .toHaveTextContent(
        'Each screen you tick gets this layout in place of what it has now. A screen changes when its player has downloaded and verified it. Screens need player 0.5.0 or later to show a layout.',
      );
    await picker.getByRole('checkbox', { name: /^Screen 3/ }).click();
    await expect
      .element(
        picker.getByText(/A screen that has a playlist or a schedule gets this layout instead\./),
      )
      .toBeVisible();

    getLayout.mockResolvedValue(on(2));
    listDisplays.mockResolvedValue([using(1), bare(2), using(3)]);
    await picker.getByRole('button', { name: 'Assign only' }).click();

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
    expect(openDialog).not.toHaveBeenCalled();
  });

  it('lists the screens that were not assigned, with the reason, and pushes to none', async () => {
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
    const openDialog = vi.fn();
    const screen = await renderLayoutEditor({ pushRows: [], push: { openDialog } });
    const picker = await choose(screen, ['Screen 1', 'Screen 2']);
    await picker.getByRole('button', { name: 'Push to 2 screens' }).click();
    const alert = screen.getByRole('alert').filter({ hasText: 'not assigned' });
    await expect.element(alert).toMatchTextContent(/1 of 2 screens (was|were) not assigned/);
    await expect
      .element(alert)
      .toMatchTextContent(/Layout assigned to Screen 1\. Nothing was pushed\./);
    await expect.element(alert).toMatchTextContent(/Screen 2/);
    await expect
      .element(alert)
      .toMatchTextContent(/This screen does not exist or was deleted\..*not_found/);
    expect(openDialog).not.toHaveBeenCalled();
  });

  /** Assigns Screen 1, which had nothing, whatever the reads after it answer. */
  async function assignOne(screen: EditorScreen) {
    const picker = await choose(screen, ['Screen 1']);
    listDisplays.mockResolvedValue([using(1)]);
    await picker.getByRole('button', { name: 'Assign only' }).click();
  }
  const namedScreen = (screen: EditorScreen) =>
    screen.getByTestId('layout-fact-screens').getByRole('link', { name: 'Screen 1' });

  it('keeps what was undone and the version edited from, though someone saved the layout meanwhile', async () => {
    listDisplays.mockResolvedValue([bare(1)]);
    listDisplayStatuses.mockResolvedValue([]);
    patchDisplay.mockResolvedValue(using(1));
    replaceLayout.mockReturnValue(new Promise<never>(() => undefined));
    getLayout.mockResolvedValue({ ...banded(6000, LATER), assignedDisplayCount: 1 });
    const screen = await renderLayoutEditor();
    const bottom = screen.getByTestId('layout-zone-0-bottom');
    await bottom.fill('80');
    // The draft is as saved again: with unsaved changes the button is held.
    await screen.getByTestId('layout-undo').click();
    await expect.element(bottom).toHaveValue('85');
    await assignOne(screen);
    await expect.element(namedScreen(screen)).toBeVisible();
    // Save names the version the draft was edited from, so that the server refuses it as stale.
    await screen.getByTestId('layout-redo').click();
    await expect.element(bottom).toHaveValue('80');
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
});

describe('LayoutEditor: pushing the layout', () => {
  it('assigns, and asks for the push in the same press: the screens with changes waiting start ticked, and come first', async () => {
    listDisplays.mockResolvedValue([bare(1), using(2), using(3)]);
    listDisplayStatuses.mockResolvedValue([]);
    getLayout.mockResolvedValue(on(3));
    getPushPlan.mockResolvedValue({
      items: [row(2), { ...row(3), state: 'up_to_date' }],
      pendingCount: 1,
    });
    patchDisplay.mockResolvedValue(using(1));
    const openDialog = vi.fn();
    const screen = await renderLayoutEditor({ initial: on(2), push: { openDialog } });
    const picker = await choose(screen, ['Screen 1']);
    await expect
      .element(screen.getByRole('dialog', { name: 'Which screens should show “Foyer band”?' }))
      .toBeVisible();
    const waiting = picker.getByRole('checkbox', { name: /^Screen 2/ });
    await expect.element(waiting).toBeChecked();
    await expect.element(picker.getByText('Has this layout, changes waiting')).toBeVisible();
    expect(picker.getByTestId('layout-assign-picker-option').first().element()).toBe(
      waiting.element(),
    );
    await expect.element(picker.getByText('Already up to date')).toBeVisible();
    await expect.element(picker.getByRole('checkbox', { name: /^Screen 3/ })).toBeDisabled();

    await picker.getByRole('button', { name: 'Push to 2 screens' }).click();
    await expect.poll(() => openDialog.mock.calls).toHaveLength(1);
    const chosen = [ID(2), ID(1)];
    expect(openDialog).toHaveBeenCalledWith({
      only: chosen,
      preselect: chosen,
      send: { kind: 'layout', id: LAYOUT.id },
    });
    // Only the screen that did not have it is assigned.
    expect(patchDisplay.mock.calls).toEqual([[ID(1), { assignedLayoutId: LAYOUT.id }]]);
    await expect.element(picker).not.toBeVisible();
  });

  it('has nothing to assign for a screen that has it, and pushes to it all the same', async () => {
    listDisplays.mockResolvedValue([using(1), bare(2)]);
    listDisplayStatuses.mockResolvedValue([]);
    getPushPlan.mockRejectedValue(new Error('offline'));
    const openDialog = vi.fn();
    const screen = await renderLayoutEditor({ initial: on(1), push: { openDialog } });
    // The plan could not be read: nothing starts ticked, and the screen can be ticked.
    const picker = await choose(screen, ['Screen 1']);
    await expect.element(picker.getByText('Has this layout')).toBeVisible();
    await expect
      .element(picker.getByRole('button', { name: 'Assign only' }))
      .toHaveAttribute('aria-disabled', 'true');
    await picker.getByRole('button', { name: 'Push to 1 screen' }).click();
    await expect.poll(() => openDialog.mock.calls).toHaveLength(1);
    expect(patchDisplay).not.toHaveBeenCalled();
  });

  it.each([390, 1100])(
    'holds the push while the draft is unsaved, and moves nothing at %i px as it does',
    async (width) => {
      await page.viewport(width, 900);
      listDisplays.mockResolvedValue([using(1)]);
      const screen = await renderLayoutEditor({ initial: on(1), pushRows: [row(1)] });
      const push = screen.getByTestId('layout-assign');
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
      await expect.element(screen.getByTestId('layout-assign-picker')).not.toBeVisible();
      expect(preview.element().getBoundingClientRect().top).toBe(before);
      expect(push.element().getBoundingClientRect().width).toBe(pushWidth);
    },
  );

  it('says where a screen that shows it through a schedule is pushed, while none has it', async () => {
    listDisplays.mockResolvedValue([bare(1)]);
    const screen = await renderLayoutEditor({ pushRows: [] });
    await expect
      .element(screen.getByTestId('layout-push-hold'))
      .toHaveTextContent(
        'No screen has this layout assigned directly. Screens that show it through a schedule are pushed with Push to screens.',
      );
  });

  it.each([
    { read: 'never', pushRows: undefined },
    // It may be older than the assignment, so "No screen has this layout" may be untrue.
    { read: 'with none of its screens', pushRows: [] },
    { read: 'with its screen', pushRows: [row(1)] },
  ])(
    'says so when the push plan cannot be read, and it was read $read before',
    async ({ pushRows }) => {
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
      // The picker reads the plan itself.
      await expect
        .element(screen.getByTestId('layout-assign'))
        .not.toHaveAttribute('aria-disabled');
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
        const push = screen.getByTestId('layout-assign').element();
        const card = screen.getByRole('region', { name: 'Details' }).element();
        heights.push(card.getBoundingClientRect().bottom - push.getBoundingClientRect().bottom);
        await screen.unmount();
      }
      expect(new Set(heights).size, heights.join(', ')).toBe(1);
    },
  );

  it('shows a Viewer no button', async () => {
    listDisplays.mockResolvedValue([using(1)]);
    const screen = await renderLayoutEditor({
      initial: on(1),
      role: 'viewer',
      pushRows: [row(1)],
    });
    await expect.element(screen.getByRole('link', { name: 'Screen 1' })).toBeVisible();
    expect(screen.getByTestId('layout-assign').query()).toBeNull();
    expect(screen.getByTestId('layout-push-hold').query()).toBeNull();
  });
});
