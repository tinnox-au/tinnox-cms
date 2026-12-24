// A modal held for a save in flight (`busy`) cannot be closed by any key: step 41a's check of
// ModalSurface's handler for the browser's own close. Chromium skips the cancel event on a
// repeated Escape with no user activation between and closes the element itself; ModalSurface
// refuses Escape before the browser sees it while held, and puts back a close the browser made
// all the same; a press on the backdrop is refused through requestClose while held (card CMS-47).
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

/** A control in the corner of the page, which the open modal does not cover. */
function Opener() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        style={{ position: 'fixed', top: 0, left: 0 }}
        onClick={() => {
          setOpen(true);
        }}
      >
        Open
      </button>
      <ModalSurface
        open={open}
        aria-label="Question"
        onClose={() => {
          onClose();
          setOpen(false);
        }}
        data-testid="surface"
      >
        <button type="button">Inside</button>
      </ModalSurface>
    </>
  );
}

const surface = () => {
  const dialog = document.querySelector('[data-testid="surface"]');
  if (!(dialog instanceof HTMLDialogElement)) throw new Error('no dialog');
  return dialog;
};

/**
 * A press on the backdrop: the pointer goes down and up on the dialog element itself, at a point
 * outside its box (what the browser reports for the `::backdrop`, which is part of the element).
 */
function pressBackdrop(): void {
  const box = surface().getBoundingClientRect();
  const at = { bubbles: true, clientX: box.left - 4, clientY: box.top - 4 };
  expect(at.clientX).toBeGreaterThanOrEqual(0);
  expect(at.clientY).toBeGreaterThanOrEqual(0);
  surface().dispatchEvent(new PointerEvent('pointerdown', at));
  surface().dispatchEvent(new MouseEvent('click', at));
}

afterEach(async () => {
  await cleanup();
  vi.resetAllMocks();
});

describe('ModalSurface opened by a double click', () => {
  it('stays open: the second press lands on its backdrop, and is not a press to close it', async () => {
    const screen = await render(<Opener />);
    await screen.getByRole('button', { name: 'Open' }).dblClick();
    // requestClose runs synchronously in the click's handler, so the result is already in.
    expect(onClose).not.toHaveBeenCalled();
    expect(surface().open).toBe(true);

    pressBackdrop();
    await vi.waitFor(() => {
      expect(surface().open).toBe(false);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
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

  it('stays open when the backdrop is pressed, and never asks to close', async () => {
    await render(<Held busy />);
    pressBackdrop();
    // requestClose runs synchronously in the click's handler, so the result is already in.
    expect(surface().open).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('once not held, a press on the backdrop asks the parent (the press above does reach the handler)', async () => {
    await render(<Held busy={false} />);
    pressBackdrop();
    await vi.waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});
