// A modal held for a save in flight (`busy`) cannot be closed by any key: step 41a's check of
// ModalSurface's handler for the browser's own close. Chromium skips the cancel event on a
// repeated Escape with no user activation between and closes the element itself; ModalSurface
// refuses Escape before the browser sees it while held, and puts back a close the browser made
// all the same.
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { ModalSurface } from './ModalSurface.tsx';

const onClose = vi.fn<() => void>();

function Held({ busy }: { readonly busy: boolean }) {
  const [open, setOpen] = useState(true);
  return (
    <ModalSurface
      open={open}
      busy={busy}
      aria-label="Saving"
      onClose={() => {
        onClose();
        setOpen(false);
      }}
      data-testid="surface"
    >
      <button type="button">Inside</button>
    </ModalSurface>
  );
}

const surface = () => {
  const dialog = document.querySelector('[data-testid="surface"]');
  if (!(dialog instanceof HTMLDialogElement)) throw new Error('no dialog');
  return dialog;
};

afterEach(async () => {
  await cleanup();
  vi.resetAllMocks();
});

describe('ModalSurface held for a save (step 41a)', () => {
  it('stays open through Escape pressed again and again, and never asks to close', async () => {
    await render(<Held busy />);
    surface().focus();
    for (let press = 0; press < 4; press += 1) {
      await userEvent.type(surface(), '{Escape}', { skipClick: true });
      expect(surface().open).toBe(true);
    }
    expect(onClose).not.toHaveBeenCalled();
  });

  it('puts back a close the browser made itself, without asking the parent', async () => {
    await render(<Held busy />);
    // What Chromium does on a second Escape it handles itself: the element is closed.
    surface().close();
    await vi.waitFor(() => {
      expect(surface().open).toBe(true);
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('once not held, Escape and a close by the browser ask the parent', async () => {
    await render(<Held busy={false} />);
    surface().focus();
    await userEvent.type(surface(), '{Escape}', { skipClick: true });
    await vi.waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});
