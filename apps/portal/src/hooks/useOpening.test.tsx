import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from 'vitest-browser-react';
import { heldReads, settle } from './heldReads.test-support.ts';
import { useDraftSave, type Submitted } from './useDraftSave.ts';
import { useAtOpening, useOpening } from './useOpening.ts';

afterEach(async () => {
  await cleanup();
  vi.resetAllMocks();
});

describe('useOpening: one name per opening of a dialog (step 41)', () => {
  it('keeps its name while open and after closing, and takes a new one at each opening', async () => {
    const hook = await renderHook((open: boolean | undefined) => useOpening(open ?? false));
    const closed = hook.result.current;
    await hook.rerender(true);
    const first = hook.result.current;
    expect(first).not.toBe(closed);
    await hook.rerender(true);
    expect(hook.result.current).toBe(first);
    await hook.rerender(false);
    expect(hook.result.current).toBe(first);
    await hook.rerender(true);
    expect(hook.result.current).not.toBe(first);
  });

  it('useAtOpening holds the value it had when the opening began', async () => {
    const hook = await renderHook((props: { subject: string; items: string[] } | undefined) =>
      useAtOpening(props?.subject ?? 'opening 1', props?.items ?? ['a']),
    );
    expect(hook.result.current).toEqual(['a']);
    // Read again, or emptied as the dialog closes: the same opening keeps what it had.
    await hook.rerender({ subject: 'opening 1', items: [] });
    expect(hook.result.current).toEqual(['a']);
    await hook.rerender({ subject: 'opening 2', items: ['b'] });
    expect(hook.result.current).toEqual(['b']);
  });
});

describe('a dialog draft with `subject: useOpening(open)` (step 41, decision b)', () => {
  const noDraft = () => '';
  const typed = (draft: string) => draft !== '';

  async function mountDialog() {
    const held = heldReads<string>();
    const onSaved = vi.fn<(answer: string) => void>();
    const hook = await renderHook((open: boolean | undefined) => {
      const subject = useOpening(open ?? true);
      return useDraftSave({
        name: null,
        saved: '',
        draftOf: noDraft,
        isDirty: typed,
        guard: 'pending',
        subject,
        save: ({ value }: Submitted<string, string, string>) => held.read(value),
        onSaved,
        reread: () => undefined,
      });
    });
    return { hook, held, onSaved };
  }

  it('starts each opening from what is stored, with no failure of the opening before', async () => {
    const { hook, held } = await mountDialog();
    await hook.act(() => {
      hook.result.current.edit('Lobby');
      hook.result.current.submit('Lobby');
    });
    await hook.act(async () => {
      held.all()[0]?.fail(new Error('refused'));
      await settle();
    });
    expect(hook.result.current.failure).not.toBeNull();
    expect(hook.result.current.draft).toBe('Lobby');

    await hook.rerender(false);
    await hook.rerender(true);
    expect(hook.result.current).toMatchObject({ draft: '', failure: null, pending: false });
  });

  it('drops the answer of a save sent in an earlier opening', async () => {
    const { hook, held, onSaved } = await mountDialog();
    await hook.act(() => {
      hook.result.current.edit('Lobby');
      hook.result.current.submit('Lobby');
    });
    // The page closed the dialog while the save was on its way, and it was opened again.
    await hook.rerender(false);
    await hook.rerender(true);
    expect(hook.result.current.pending).toBe(false);
    await hook.act(async () => {
      held.all()[0]?.answer('created');
      await settle();
    });
    expect(onSaved).not.toHaveBeenCalled();
    expect(hook.result.current).toMatchObject({ draft: '', pending: false, failure: null });
  });
});
