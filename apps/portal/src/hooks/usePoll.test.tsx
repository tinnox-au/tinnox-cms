import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from 'vitest-browser-react';
import { heldReads, settle, type HeldReads } from './heldReads.test-support.ts';
import { usePoll } from './usePoll.ts';

interface Plan {
  readonly version: number;
}

const EVERY_MS = 30_000;

let held: HeldReads<Plan>;
let resting = false;

async function mount() {
  held = heldReads<Plan>();
  const load = (signal: AbortSignal) => held.read(signal);
  const isResting = () => resting;
  const hook = await renderHook(() => usePoll(load, { everyMs: EVERY_MS, resting: isResting }));
  await hook.act(settle);
  return hook;
}

/** The one read the hook has out. */
function out() {
  const live = held.live();
  expect(live).toHaveLength(1);
  const [call] = live;
  if (call === undefined) throw new Error('no read out');
  return call;
}

describe('usePoll: held reads (FCX-05, step 39)', () => {
  afterEach(async () => {
    await cleanup();
  });

  it('FCX-05: a read that a newer read replaced never shows its late answer', async () => {
    const hook = await mount();
    const first = out();
    let second: Promise<void> = Promise.resolve();
    await hook.act(() => {
      second = hook.result.current.read();
    });
    expect(first.cancelled()).toBe(true);
    const newer = out();

    await hook.act(async () => {
      newer.answer({ version: 2 });
      await second;
    });
    await hook.act(async () => {
      first.answer({ version: 1 });
      await settle();
    });
    expect(hook.result.current.state).toMatchObject({ data: { version: 2 }, error: null });
    expect(hook.result.current.state.dataSeq).toBe(hook.result.current.latest());
  });

  it('a late failure of a replaced read is not reported', async () => {
    const hook = await mount();
    const first = out();
    await hook.act(() => {
      void hook.result.current.read();
    });
    await hook.act(async () => {
      out().answer({ version: 2 });
      first.fail(new Error('the old read failed'));
      await settle();
    });
    expect(hook.result.current.state).toMatchObject({ data: { version: 2 }, error: null });
  });

  it('cancels the read when the component goes away, and its late answer changes nothing', async () => {
    const hook = await mount();
    const pending = out();
    await hook.unmount();
    expect(pending.cancelled()).toBe(true);
    pending.answer({ version: 1 });
    await settle();
    expect(hook.result.current.state.data).toBeNull();
  });
});

describe('usePoll: the rhythm (UTX-03)', () => {
  beforeEach(() => {
    resting = false;
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  });

  afterEach(async () => {
    await cleanup();
    vi.useRealTimers();
  });

  async function advance(hook: { act: (callback: () => unknown) => Promise<void> }, ms: number) {
    await hook.act(() => vi.advanceTimersByTimeAsync(ms));
  }

  it('UTX-03: a failed read never ends the poll; the next read is due on the same rhythm', async () => {
    const hook = await mount();
    await hook.act(async () => {
      out().answer({ version: 1 });
      await settle();
    });
    await advance(hook, EVERY_MS);
    await hook.act(async () => {
      out().fail(new Error('read failed'));
      await settle();
    });
    expect(hook.result.current.state).toMatchObject({
      data: { version: 1 },
      error: expect.any(Error) as Error,
    });

    const before = held.all().length;
    await advance(hook, EVERY_MS - EVERY_MS / 6);
    expect(held.all()).toHaveLength(before);
    await advance(hook, EVERY_MS / 6);
    expect(held.all()).toHaveLength(before + 1);
    await hook.act(async () => {
      out().answer({ version: 2 });
      await settle();
    });
    expect(hook.result.current.state).toMatchObject({ data: { version: 2 }, error: null });
  });

  it.each([
    ['when the tab comes back', () => document.dispatchEvent(new Event('visibilitychange'))],
    ['at the next check', () => vi.advanceTimersByTimeAsync(EVERY_MS / 6)],
  ])('reads %s after the computer set its clock back, then on the rhythm', async (_when, due) => {
    const hook = await mount();
    await hook.act(async () => {
      out().answer({ version: 1 });
      await settle();
    });
    const before = held.all().length;
    // The clock was an hour fast when the poll last read, and is corrected.
    vi.setSystemTime(Date.now() - 3_600_000);
    await hook.act(due);
    expect(held.all()).toHaveLength(before + 1);
    await advance(hook, EVERY_MS - EVERY_MS / 6);
    expect(held.all()).toHaveLength(before + 1);
    await advance(hook, EVERY_MS / 6);
    expect(held.all()).toHaveLength(before + 2);
  });

  it('rests while resting() is true, and read() still reads', async () => {
    const hook = await mount();
    await hook.act(async () => {
      out().answer({ version: 1 });
      await settle();
    });
    resting = true;
    const before = held.all().length;
    await advance(hook, EVERY_MS * 3);
    expect(held.all()).toHaveLength(before);
    await hook.act(() => {
      void hook.result.current.read();
    });
    expect(held.all()).toHaveLength(before + 1);
    resting = false;
  });
});
