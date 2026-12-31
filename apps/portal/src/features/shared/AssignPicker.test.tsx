/**
 * "Push this playlist" (CMS-268): what the picker says of each screen before the press, and what
 * each of its two buttons asks for. The press itself is tested where it is used (LayoutAssign,
 * LayoutsPage) and the push in PushDialogSend.
 */
import type {
  DeliveryStatusView,
  DisplayDto,
  LicenceSummary,
  PushPlanResponse,
  PushPlanRow,
  PushResponse,
  TagDto,
} from '@tinnox/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { display, Host, parkedStatus, playlist } from '../../dialogScans.test-support.tsx';
import { heldReads } from '../../hooks/heldReads.test-support.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import type { ContentKind } from '../../lib/assignedContent.ts';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import { LOCKED_LICENCE, WithSession } from '../../session/session.test-support.tsx';
import { PushProvider } from '../push/PushContext.tsx';
import { AssignAndPush, AssignAndPushPicker } from './AssignAndPush.tsx';
import { AssignPicker, type AssignableItem, type AssignRequest } from './AssignPicker.tsx';
import { AssignToScreens } from './AssignToScreens.tsx';
import { useAssignToScreens } from './useAssignToScreens.ts';

const api = vi.hoisted(() => ({
  listDisplays: vi.fn<() => Promise<DisplayDto[]>>(),
  listDisplayStatuses: vi.fn<() => Promise<DeliveryStatusView[]>>(),
  listTags: vi.fn<() => Promise<TagDto[]>>(),
  getPushPlan: vi.fn<(signal?: AbortSignal) => Promise<PushPlanResponse>>(),
  patchDisplay: vi.fn<(id: string, patch: object) => Promise<DisplayDto>>(),
  push: vi.fn<(displayIds: readonly string[], key: string) => Promise<PushResponse>>(),
}));
vi.mock('../../api/index.ts', () => ({ api }));

const MENU = playlist(8);
const HAS = { assignedPlaylist: { id: MENU.id, name: MENU.name } };

function row(n: number, state: PushPlanRow['state'], playlistId = MENU.id): PushPlanRow {
  return {
    display: { id: ID(n), name: `Screen ${String(n)}` },
    playlist: state === 'nothing_assigned' ? null : { id: playlistId, name: 'A playlist' },
    schedule: null,
    layout: null,
    state,
    issues: [],
    lastPushedAt: null,
  };
}
const plan = (...items: PushPlanRow[]): PushPlanResponse => ({ items, pendingCount: 0 });

beforeEach(() => {
  vi.resetAllMocks();
  api.listDisplays.mockResolvedValue([display(1), display(2, HAS), display(3)]);
  api.listDisplayStatuses.mockResolvedValue([]);
  api.listTags.mockResolvedValue([]);
  api.getPushPlan.mockResolvedValue(plan(row(1, 'changes', ID(9)), row(2, 'changes')));
});

/** A save that never answers, so that the picker stays as it is while one runs. */
const never = (_: Submitted<null, null, AssignRequest>) => new Promise<never>(() => undefined);

function Picker({
  item,
  onChosen,
}: {
  readonly item: AssignableItem;
  readonly onChosen: (request: AssignRequest) => void;
}) {
  const form = useDraftSave({
    name: null,
    saved: null,
    draftOf: () => null,
    isDirty: () => false,
    guard: 'pending',
    save: never,
    onSaved: () => undefined,
    reread: () => undefined,
  });
  return (
    <AssignPicker
      kind="playlist"
      item={item}
      open
      onClose={() => undefined}
      form={form}
      onChosen={(request) => {
        onChosen(request);
        form.submit(request);
      }}
      testId="picker"
    />
  );
}

async function open(item: AssignableItem = MENU) {
  const onChosen = vi.fn<(request: AssignRequest) => void>();
  const screen = await render(
    <Host>
      <Picker item={item} onChosen={onChosen} />
    </Host>,
  );
  return { screen, onChosen };
}

describe('AssignPicker', () => {
  it('waits for the push plan, so that what starts ticked is ticked when the screens appear', async () => {
    const held = heldReads<PushPlanResponse>();
    api.getPushPlan.mockImplementation((signal) => held.read(signal));
    const { screen } = await open();
    await expect.element(screen.getByText('Loading screens')).toBeInTheDocument();
    await expect.poll(() => api.listDisplays.mock.calls.length).toBeGreaterThan(0);
    expect(screen.getByTestId('picker-option').elements()).toHaveLength(0);
    held.live()[0]?.answer(plan(row(2, 'never_pushed'), row(3, 'nothing_assigned')));
    await expect
      .element(screen.getByRole('checkbox', { name: /Screen 2.*not pushed yet/ }))
      .toBeChecked();
    await expect.element(screen.getByRole('checkbox', { name: /Screen 3/ })).not.toBeChecked();
    await expect.element(screen.getByRole('button', { name: 'Push to 1 screen' })).toBeVisible();
  });

  it('asks for the assignment of those that lack it, and for the push to all that are ticked', async () => {
    const { screen, onChosen } = await open();
    await screen.getByRole('checkbox', { name: /Screen 3/ }).click();
    const push = screen.getByRole('button', { name: 'Push to 2 screens' });
    await push.click();
    const [request] = onChosen.mock.calls[0] ?? [];
    expect(request?.displays.map((one) => one.id)).toEqual([ID(3)]);
    expect(request?.chosen.map((one) => one.id)).toEqual([ID(2), ID(3)]);
    expect(request?.push).toBe(true);
    // The button that was pressed shows the save, and the other one waits.
    await expect.element(push).toHaveAttribute('aria-busy', 'true');
    const only = screen.getByRole('button', { name: 'Assign only' });
    await expect.element(only).not.toHaveAttribute('aria-busy');
    await expect.element(only).toHaveAttribute('aria-disabled', 'true');
  });

  it('"Assign only" asks for no push, and has nothing to do for a screen that has it', async () => {
    const { screen, onChosen } = await open();
    const only = screen.getByRole('button', { name: 'Assign only' });
    await expect.element(only).toHaveAttribute('aria-disabled', 'true');
    await expect
      .element(only)
      .toHaveAccessibleDescription(
        'Nothing to assign: every screen you ticked has this playlist already.',
      );
    await screen.getByRole('checkbox', { name: /Screen 1/ }).click();
    await expect.element(only).not.toHaveAccessibleDescription();
    await only.click();
    const [request] = onChosen.mock.calls[0] ?? [];
    expect(request?.displays.map((one) => one.id)).toEqual([ID(1)]);
    expect(request?.chosen.map((one) => one.id)).toEqual([ID(2), ID(1)]);
    expect(request?.push).toBe(false);
    await expect.element(only).toHaveAttribute('aria-busy', 'true');
    await expect
      .element(screen.getByRole('button', { name: 'Push to 2 screens' }))
      .not.toHaveAttribute('aria-busy');
  });

  it('ticks the only screen of an organisation', async () => {
    api.listDisplays.mockResolvedValue([display(1)]);
    api.getPushPlan.mockResolvedValue(plan(row(1, 'nothing_assigned')));
    const { screen } = await open();
    await expect.element(screen.getByRole('checkbox', { name: /Screen 1/ })).toBeChecked();
  });

  const SCHEDULED = display(2, {
    assignedSchedule: {
      id: ID(20),
      name: 'Weekdays',
      defaultPlaylist: { id: MENU.id, name: MENU.name },
    },
  });

  it('leaves a screen unticked that the list shows with something else than the push plan', async () => {
    api.listDisplays.mockResolvedValue([display(1), SCHEDULED]);
    const { screen } = await open();
    const scheduled = screen.getByRole('checkbox', { name: /Screen 2.*schedule Weekdays/ });
    await expect.element(scheduled).toBeVisible();
    await expect.element(scheduled).not.toBeChecked();
    // Ticked by the person, it is theirs to replace.
    await scheduled.click();
    await expect.element(screen.getByRole('button', { name: 'Push to 1 screen' })).toBeVisible();
  });

  it('drops a tick when the screens are read again and it has something else, and no other', async () => {
    api.listDisplayStatuses.mockRejectedValue(new Error('offline'));
    const { screen } = await open();
    await screen.getByRole('checkbox', { name: /Screen 3/ }).click();
    await expect.element(screen.getByRole('checkbox', { name: /Screen 2/ })).toBeChecked();
    api.listDisplays.mockResolvedValue([display(1), SCHEDULED, display(3)]);
    await screen.getByRole('button', { name: 'Try again' }).click();
    const scheduled = screen.getByRole('checkbox', { name: /Screen 2.*schedule Weekdays/ });
    await expect.element(scheduled).toBeVisible();
    await expect.element(scheduled).not.toBeChecked();
    await expect.element(screen.getByRole('checkbox', { name: /Screen 3/ })).toBeChecked();
  });

  it('keeps the focus on a screen unticked outside a search typed before the plan came', async () => {
    const held = heldReads<PushPlanResponse>();
    api.getPushPlan.mockImplementation((signal) => held.read(signal));
    const { screen } = await open();
    await screen.getByTestId('picker-search').fill('Screen 1');
    held.live()[0]?.answer(plan(row(1, 'changes', ID(9)), row(2, 'changes')));
    const outside = screen
      .getByRole('group', { name: 'Outside this search' })
      .getByRole('checkbox', { name: /Screen 2/ });
    await expect.element(outside).toBeChecked();
    await outside.click();
    await expect.element(outside).not.toBeChecked();
    await expect.element(outside).toHaveFocus();
  });

  it('says that a screen is parked before it is ticked', async () => {
    api.listDisplayStatuses.mockResolvedValue([parkedStatus(ID(3))]);
    const { screen } = await open();
    await expect
      .element(screen.getByRole('checkbox', { name: /Screen 3 Parked\. Nothing assigned/ }))
      .toBeVisible();
  });

  it('assigns an empty playlist only, and says why it cannot be pushed', async () => {
    const { screen, onChosen } = await open({ ...MENU, itemCount: 0 });
    await expect.element(screen.getByRole('dialog', { name: 'Assign to screens' })).toBeVisible();
    await expect
      .element(screen.getByText(/This playlist has no items yet, so it cannot be pushed/))
      .toBeVisible();
    await expect.element(screen.getByRole('checkbox', { name: /Screen 2/ })).toBeDisabled();
    await screen.getByRole('checkbox', { name: /Screen 1/ }).click();
    await screen.getByRole('button', { name: 'Assign to 1 screen' }).click();
    expect(onChosen.mock.calls[0]?.[0].push).toBe(false);
    expect(api.getPushPlan).not.toHaveBeenCalled();
  });
});

/** An editor's button and its picker, with the push dialog of the shell. */
function Editor({
  kind = 'playlist',
  item = MENU,
  dirty = false,
}: {
  readonly kind?: ContentKind;
  readonly item?: AssignableItem;
  readonly dirty?: boolean;
}) {
  const assign = useAssignToScreens(kind, item.id);
  const parts = { kind, item, assign } as const;
  return (
    <main>
      <AssignAndPush {...parts} dirty={dirty} testId="editor" />
      <AssignAndPushPicker {...parts} testId="picker" />
    </main>
  );
}

describe('"Push this playlist", from the button to the screens', () => {
  it('asks to save first while the first items of a new playlist are not saved', async () => {
    const screen = await render(
      <Host>
        <Editor item={{ ...MENU, itemCount: 0 }} dirty />
      </Host>,
    );
    await expect
      .element(screen.getByRole('button', { name: 'Push this playlist' }))
      .toHaveAttribute('aria-disabled', 'true');
    await expect
      .element(screen.getByTestId('editor-push-hold'))
      .toHaveTextContent('Save the draft first. Only the saved playlist can be pushed.');
  });

  it.each([
    ['playlist', HAS, {}, { assignedPlaylistId: MENU.id }],
    [
      'layout',
      {
        assignedLayout: { id: MENU.id, name: MENU.name, mainPlaylist: { id: ID(9), name: 'Main' } },
      },
      { playlist: { id: ID(9), name: 'Main' }, layout: { id: MENU.id, name: MENU.name } },
      { assignedLayoutId: MENU.id },
    ],
  ] as const)(
    'assigns a %s, pushes it and says the result after one press, and gives the focus back',
    async (kind, has, named, patch) => {
      api.listDisplays.mockResolvedValue([display(1), display(2, has), display(3)]);
      api.getPushPlan.mockResolvedValue(plan({ ...row(2, 'changes'), ...named }));
      api.patchDisplay.mockImplementation(() => {
        // The plan knows Screen 3 only once it has it.
        api.getPushPlan.mockResolvedValue(
          plan({ ...row(2, 'changes'), ...named }, { ...row(3, 'never_pushed'), ...named }),
        );
        return Promise.resolve(display(3, has));
      });
      api.push.mockImplementation((ids) =>
        Promise.resolve({
          results: ids.map((displayId) => ({
            displayId,
            outcome: 'published' as const,
            publicationId: ID(90),
            issues: [],
          })),
        }),
      );
      const screen = await render(
        <Host>
          <PushProvider>
            <Editor kind={kind} />
          </PushProvider>
        </Host>,
      );
      const button = screen.getByRole('button', { name: `Push this ${kind}` });
      await button.click();
      await screen.getByRole('checkbox', { name: /Screen 3/ }).click();
      await screen.getByRole('button', { name: 'Push to 2 screens' }).click();

      await expect
        .element(screen.getByTestId('push-summary'))
        .toMatchTextContent(/Pushed to 2 screens/);
      expect(api.patchDisplay.mock.calls).toEqual([[ID(3), patch]]);
      expect(api.push.mock.calls.map(([ids]) => ids)).toEqual([[ID(2), ID(3)]]);
      await screen.getByTestId('push-done').click();
      await expect.element(button).toHaveFocus();
    },
  );

  it('says that nothing was pushed, and why, when the licence ended while it was assigned', async () => {
    const page = (licence?: LicenceSummary) => (
      <Host>
        <WithSession role="owner" licence={licence}>
          <PushProvider>
            <Editor />
          </PushProvider>
        </WithSession>
      </Host>
    );
    let answer: (display: DisplayDto) => void = () => undefined;
    api.patchDisplay.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const screen = await render(page());
    await screen.getByRole('button', { name: 'Push this playlist' }).click();
    await screen.getByRole('checkbox', { name: /Screen 3/ }).click();
    await screen.getByRole('button', { name: 'Push to 2 screens' }).click();
    await expect.poll(() => api.patchDisplay.mock.calls).toHaveLength(1);
    await screen.rerender(page(LOCKED_LICENCE));
    // The picker stays what it was when it opened.
    await expect
      .element(screen.getByRole('button', { name: 'Push to 2 screens' }))
      .toHaveAttribute('aria-busy', 'true');
    answer(display(3, HAS));
    await expect
      .element(screen.getByText(/Playlist assigned to Screen 3.*Nothing was pushed: your role or/))
      .toBeVisible();
    expect(api.push).not.toHaveBeenCalled();
  });

  it.each([
    ['page', <Editor key="page" />],
    [
      'row menu',
      <AssignToScreens
        key="menu"
        kind="playlist"
        item={MENU}
        onClose={() => undefined}
        onAssigned={() => undefined}
      />,
    ],
  ])(
    'claims no assignment from the %s when every ticked screen had it and the licence ended',
    async (from, start) => {
      const page = (licence?: LicenceSummary) => (
        <Host>
          <WithSession role="owner" licence={licence}>
            <PushProvider>{start}</PushProvider>
          </WithSession>
        </Host>
      );
      const screen = await render(page());
      if (from === 'page') await screen.getByRole('button', { name: 'Push this playlist' }).click();
      const push = screen.getByRole('button', { name: 'Push to 1 screen' });
      await expect.element(push).toBeVisible();
      await screen.rerender(page(LOCKED_LICENCE));
      await push.click();
      await expect.element(screen.getByText(/^Nothing was pushed: your role or/)).toBeVisible();
      expect(screen.getByText(/Playlist assigned|assigned to/).elements()).toHaveLength(0);
      expect(api.patchDisplay).not.toHaveBeenCalled();
      expect(api.push).not.toHaveBeenCalled();
    },
  );
});
