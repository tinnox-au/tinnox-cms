import type { DisplayDto } from '@tinnox/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from 'vitest-browser-react';
import { heldReads, settle, type HeldReads } from '../../../hooks/heldReads.test-support.ts';
import { useWizardScreen } from './useWizardScreen.ts';

const { getDisplay } = vi.hoisted(() => ({
  getDisplay: vi.fn<(id: string, signal?: AbortSignal) => Promise<DisplayDto>>(),
}));
vi.mock('../../../api/index.ts', () => ({ api: { getDisplay } }));

const ID_A = '00000000-0000-4000-8000-00000000000a';
const ID_B = '00000000-0000-4000-8000-00000000000b';
const T = '2026-11-29T03:00:00.000Z';

function display(id: string, name: string): DisplayDto {
  return {
    id,
    siteId: '00000000-0000-4000-8000-000000000900',
    name,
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
}

let held: HeldReads<DisplayDto>;

async function mount(displayId: string | null) {
  held = heldReads<DisplayDto>();
  getDisplay.mockImplementation((id, signal) => held.read(id, signal));
  const hook = await renderHook((props: { id: string | null } | undefined) =>
    useWizardScreen(props === undefined ? displayId : props.id),
  );
  await hook.act(settle);
  return hook;
}

/** The one request the hook has out for `id`. */
function liveFor(id: string) {
  const live = held.live().filter((call) => call.args[0] === id);
  expect(live).toHaveLength(1);
  const [call] = live;
  if (call === undefined) throw new Error(`no read out for ${id}`);
  return call;
}

afterEach(async () => {
  await cleanup();
  getDisplay.mockReset();
});

describe('useWizardScreen: held reads (FCX-05, step 39)', () => {
  it('FCX-05: an answer for the screen the address named before never replaces the next one', async () => {
    const hook = await mount(ID_A);
    const first = liveFor(ID_A);
    await hook.rerender({ id: ID_B });
    await hook.act(settle);
    expect(first.cancelled()).toBe(true);

    // The answer for A arrives after the address moved on to B: B is still loading.
    await hook.act(async () => {
      first.answer(display(ID_A, 'Lobby'));
      await settle();
    });
    expect(hook.result.current.state).toEqual({ status: 'loading' });

    await hook.act(async () => {
      liveFor(ID_B).answer(display(ID_B, 'Foyer'));
      await settle();
    });
    expect(hook.result.current.state).toMatchObject({ status: 'ready', display: { id: ID_B } });
  });

  it('FCX-05: a failure for the screen before is not shown for the next one', async () => {
    const hook = await mount(ID_A);
    await hook.act(async () => {
      liveFor(ID_A).fail(new Error('A could not be read'));
      await settle();
    });
    expect(hook.result.current.state).toMatchObject({ status: 'error' });
    await hook.rerender({ id: ID_B });
    await hook.act(settle);
    expect(hook.result.current.state).toEqual({ status: 'loading' });
  });

  it('cancels the read when the wizard goes away, and its late answer changes nothing', async () => {
    const hook = await mount(ID_A);
    const out = liveFor(ID_A);
    await hook.unmount();
    expect(out.cancelled()).toBe(true);
    out.answer(display(ID_A, 'Lobby'));
    await settle();
    expect(hook.result.current.state).toEqual({ status: 'loading' });
  });

  it('FCX-05: a read that started before a save never puts the older screen back', async () => {
    const hook = await mount(ID_A);
    await hook.act(async () => {
      liveFor(ID_A).answer(display(ID_A, 'Lobby'));
      await settle();
    });
    // Try again after pairing reads the screen; meanwhile a save answers with a newer copy.
    await hook.act(() => {
      hook.result.current.reload();
    });
    await hook.act(settle);
    const reread = liveFor(ID_A);
    await hook.act(() => {
      hook.result.current.set(display(ID_A, 'Lobby renamed'));
    });
    await hook.act(async () => {
      reread.answer(display(ID_A, 'Lobby'));
      await settle();
    });
    expect(hook.result.current.state).toMatchObject({
      status: 'ready',
      display: { name: 'Lobby renamed' },
    });
  });
});

describe('useWizardScreen: what the wizard shows (unchanged by step 39)', () => {
  it('shows a screen handed over by set() at once, and reads nothing when the address names it', async () => {
    const hook = await mount(null);
    expect(hook.result.current.state).toEqual({ status: 'none' });
    await hook.act(() => {
      hook.result.current.set(display(ID_A, 'Lobby'));
    });
    expect(hook.result.current.state).toMatchObject({ status: 'ready', display: { id: ID_A } });
    await hook.rerender({ id: ID_A });
    await hook.act(settle);
    expect(hook.result.current.state).toMatchObject({ status: 'ready', display: { id: ID_A } });
    expect(getDisplay).not.toHaveBeenCalled();
  });

  it('starts a new form on the bare address, and reads the screen when the address names it again', async () => {
    const hook = await mount(null);
    await hook.act(() => {
      hook.result.current.set(display(ID_A, 'Lobby'));
    });
    await hook.rerender({ id: ID_A });
    await hook.act(settle);
    await hook.rerender({ id: null });
    await hook.act(settle);
    expect(hook.result.current.state).toEqual({ status: 'none' });
    // Forward in the history: the screen may have changed since, so it is read.
    await hook.rerender({ id: ID_A });
    await hook.act(settle);
    expect(hook.result.current.state).toEqual({ status: 'loading' });
    await hook.act(async () => {
      liveFor(ID_A).answer(display(ID_A, 'Lobby renamed'));
      await settle();
    });
    expect(hook.result.current.state).toMatchObject({
      status: 'ready',
      display: { name: 'Lobby renamed' },
    });
  });

  it('shows the step loading again on Try again after a failed read', async () => {
    const hook = await mount(ID_A);
    await hook.act(async () => {
      liveFor(ID_A).fail(new Error('read failed'));
      await settle();
    });
    expect(hook.result.current.state).toMatchObject({
      status: 'error',
      error: { message: 'read failed' },
    });
    await hook.act(() => {
      hook.result.current.reload();
    });
    await hook.act(settle);
    expect(hook.result.current.state).toEqual({ status: 'loading' });
    await hook.act(async () => {
      liveFor(ID_A).fail(new Error('failed again'));
      await settle();
    });
    expect(hook.result.current.state).toMatchObject({
      status: 'error',
      error: { message: 'failed again' },
    });
  });

  it('keeps the screen on the page when a later read fails', async () => {
    const hook = await mount(ID_A);
    await hook.act(async () => {
      liveFor(ID_A).answer(display(ID_A, 'Lobby'));
      await settle();
    });
    await hook.act(() => {
      hook.result.current.reload();
    });
    await hook.act(settle);
    await hook.act(async () => {
      liveFor(ID_A).fail(new Error('read failed'));
      await settle();
    });
    expect(hook.result.current.state).toMatchObject({
      status: 'ready',
      display: { name: 'Lobby' },
    });
  });
});
