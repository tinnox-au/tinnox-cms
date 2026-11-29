import type { PushPlanResponse } from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, renderHook } from 'vitest-browser-react';
import { heldReads, settle, type HeldReads } from '../../hooks/heldReads.test-support.ts';
import { WithSession } from '../../session/session.test-support.tsx';
import { PushProvider, usePush } from './PushContext.tsx';

const { getPushPlan } = vi.hoisted(() => ({
  getPushPlan: vi.fn<(signal?: AbortSignal) => Promise<PushPlanResponse>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { getPushPlan } }));

const T = '2026-11-29T03:00:00.000Z';

/** A plan with nothing to push; only the count tells two answers apart there. */
const plan = (pendingCount: number): PushPlanResponse => ({ items: [], pendingCount });

/** A plan of one screen with changes waiting, which the dialog lists as `push-row-<id>`. */
function planOf(id: string, name: string): PushPlanResponse {
  return {
    items: [
      {
        display: { id, name },
        playlist: { id: '00000000-0000-4000-8000-000000000700', name: 'Lobby' },
        schedule: null,
        layout: null,
        state: 'changes',
        issues: [],
        lastPushedAt: T,
      },
    ],
    pendingCount: 1,
  };
}

const OLD = '00000000-0000-4000-8000-00000000000a';
const LATE = '00000000-0000-4000-8000-00000000000b';
const FRESH = '00000000-0000-4000-8000-00000000000c';

let held: HeldReads<PushPlanResponse>;

function Providers({ children }: { readonly children: ReactNode }) {
  return (
    <MemoryRouter>
      <WithSession role="owner">
        <PushProvider>{children}</PushProvider>
      </WithSession>
    </MemoryRouter>
  );
}

async function mount() {
  held = heldReads();
  getPushPlan.mockImplementation((signal) => held.read(signal));
  const hook = await renderHook(() => usePush(), { wrapper: Providers });
  await hook.act(settle);
  return hook;
}

function out() {
  const live = held.live();
  expect(live).toHaveLength(1);
  const [call] = live;
  if (call === undefined) throw new Error('no plan read out');
  return call;
}

/** Whether the dialog shows `testId` now. Checked once, after act() flushed every render. */
const shows = (testId: string) => page.getByTestId(testId).query() !== null;

afterEach(async () => {
  await cleanup();
  getPushPlan.mockReset();
});

// Each answer is given inside act(), which returns only once React has rendered what it changed,
// so the checks after it read the final state: a retrying expect.element would pass on its first
// look, before a late answer had rendered.
describe('PushProvider: held plan reads (FCX-05, step 39)', () => {
  it('FCX-05: a plan read that refresh() replaced never shows its late answer', async () => {
    const hook = await mount();
    const first = out();
    await hook.act(() => {
      hook.result.current.refresh();
    });
    expect(first.cancelled()).toBe(true);
    const newer = out();
    await hook.act(async () => {
      newer.answer(plan(0));
      await settle();
    });
    expect(hook.result.current.pendingCount).toBe(0);
    await hook.act(async () => {
      first.answer(plan(5));
      await settle();
    });
    expect(hook.result.current.pendingCount).toBe(0);
  });

  it('FCX-05: the dialog waits for a plan read at or after its opening, not an answer from before', async () => {
    const hook = await mount();
    // The plan read at mount answers before the opening: the count uses it, the dialog must not.
    await hook.act(async () => {
      out().answer(planOf(OLD, 'Old answer'));
      await settle();
    });
    expect(hook.result.current.pendingCount).toBe(1);
    await hook.act(() => {
      hook.result.current.refresh();
    });
    const before = out();
    await hook.act(() => {
      hook.result.current.openDialog();
    });
    expect(before.cancelled()).toBe(true);
    expect(shows('push-loading')).toBe(true);
    expect(shows(`push-row-${OLD}`)).toBe(false);

    // The read from before the opening answers late: the dialog still waits.
    await hook.act(async () => {
      before.answer(planOf(LATE, 'Late answer'));
      await settle();
    });
    expect(shows('push-loading')).toBe(true);
    expect(shows(`push-row-${LATE}`)).toBe(false);
    expect(shows(`push-row-${OLD}`)).toBe(false);

    await hook.act(async () => {
      out().answer(planOf(FRESH, 'Fresh answer'));
      await settle();
    });
    await expect.element(page.getByTestId(`push-row-${FRESH}`)).toBeVisible();
    expect(shows('push-loading')).toBe(false);
    expect(shows(`push-row-${LATE}`)).toBe(false);
  });
});
