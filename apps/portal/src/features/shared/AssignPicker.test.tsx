/**
 * "Push this playlist" (CMS-268): what the picker says of each screen before the press, and what
 * each of its two buttons asks for. The press itself is tested where it is used (LayoutAssign,
 * LayoutsPage) and the push in PushDialogSend.
 */
import type {
  DeliveryStatusView,
  DisplayDto,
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
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import { PushProvider } from '../push/PushContext.tsx';
import { AssignAndPush, AssignAndPushPicker } from './AssignAndPush.tsx';
import { AssignPicker, type AssignableItem, type AssignRequest } from './AssignPicker.tsx';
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
    playlist: { id: playlistId, name: 'A playlist' },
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
    expect(request).toMatchObject({ chosen: [ID(2), ID(3)], push: true });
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
    await screen.getByRole('checkbox', { name: /Screen 1/ }).click();
    await only.click();
    const [request] = onChosen.mock.calls[0] ?? [];
    expect(request?.displays.map((one) => one.id)).toEqual([ID(1)]);
    expect(request).toMatchObject({ chosen: [ID(2), ID(1)], push: false });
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
  item = MENU,
  dirty = false,
}: {
  readonly item?: AssignableItem;
  readonly dirty?: boolean;
}) {
  const assign = useAssignToScreens('playlist', item.id);
  const parts = { kind: 'playlist', item, assign } as const;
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

  it('assigns, pushes and says the result after one press, and gives the focus back', async () => {
    api.patchDisplay.mockImplementation(() => {
      // The plan knows Screen 3 only once it has the playlist.
      api.getPushPlan.mockResolvedValue(plan(row(2, 'changes'), row(3, 'never_pushed')));
      return Promise.resolve(display(3, HAS));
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
          <Editor />
        </PushProvider>
      </Host>,
    );
    const button = screen.getByRole('button', { name: 'Push this playlist' });
    await button.click();
    await screen.getByRole('checkbox', { name: /Screen 3/ }).click();
    await screen.getByRole('button', { name: 'Push to 2 screens' }).click();

    await expect
      .element(screen.getByTestId('push-summary'))
      .toMatchTextContent(/Pushed to 2 screens/);
    expect(api.patchDisplay.mock.calls).toEqual([[ID(3), { assignedPlaylistId: MENU.id }]]);
    expect(api.push.mock.calls.map(([ids]) => ids)).toEqual([[ID(2), ID(3)]]);
    await screen.getByTestId('push-done').click();
    await expect.element(button).toHaveFocus();
  });
});
