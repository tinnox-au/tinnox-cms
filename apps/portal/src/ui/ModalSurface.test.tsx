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

/** A window with a file field in it. */
function WithFile({ busy = false }: { readonly busy?: boolean }) {
  const [open, setOpen] = useState(true);
  return (
    <ModalSurface
      open={open}
      busy={busy}
      aria-label="Import"
      onClose={() => {
        onClose();
        setOpen(false);
      }}
      data-testid="surface"
    >
      <input type="file" aria-label="File" />
    </ModalSurface>
  );
}

const onCloseInner = vi.fn<() => void>();

/** A confirm window over another window, mounted beside it and opened from it. */
function Two() {
  const [outer, setOuter] = useState(true);
  // Opened from the form, after it: the window opened last is the one on top.
  const [inner, setInner] = useState(false);
  return (
    <>
      <ModalSurface
        open={outer}
        aria-label="Form"
        onClose={() => {
          onClose();
          setOuter(false);
        }}
        data-testid="surface"
      >
        <button
          type="button"
          onClick={() => {
            setInner(true);
          }}
        >
          Ask
        </button>
      </ModalSurface>
      <ModalSurface
        open={inner}
        aria-label="Question"
        onClose={() => {
          onCloseInner();
          setInner(false);
        }}
        data-testid="question"
      >
        <button type="button">Discard</button>
      </ModalSurface>
    </>
  );
}

/** A confirm window among another window's children, opened from it. */
function Nested() {
  const [outer, setOuter] = useState(true);
  const [inner, setInner] = useState(false);
  return (
    <ModalSurface
      open={outer}
      aria-label="Form"
      onClose={() => {
        onClose();
        setOuter(false);
      }}
      data-testid="surface"
    >
      <button
        type="button"
        onClick={() => {
          setInner(true);
        }}
      >
        Ask
      </button>
      <ModalSurface
        open={inner}
        aria-label="Question"
        onClose={() => {
          onCloseInner();
          setInner(false);
        }}
        data-testid="question"
      >
        <button
          type="button"
          onClick={() => {
            setInner(false);
          }}
        >
          Keep editing
        </button>
      </ModalSurface>
    </ModalSurface>
  );
}

describe('ModalSurface and a cancel event that is not its own (CMS-175)', () => {
  /**
   * What the browser sends to a file field when its picker is closed with Cancel: an event named
   * `cancel` that bubbles, where the window's own (Escape) does not.
   */
  const cancelPicker = (): Event => {
    const field = surface().querySelector('input[type="file"]');
    if (field === null) throw new Error('no file field');
    const cancelled = new Event('cancel', { bubbles: true, cancelable: true });
    field.dispatchEvent(cancelled);
    return cancelled;
  };

  it('stays open when the picker of a file field in it is cancelled, and leaves that event alone', async () => {
    await render(<WithFile />);
    const cancelled = cancelPicker();
    // requestClose runs synchronously in the handler, so the result is already in.
    expect(onClose).not.toHaveBeenCalled();
    expect(surface().open).toBe(true);
    expect(cancelled.defaultPrevented).toBe(false);
  });

  it('still closes on Escape after a picker was cancelled', async () => {
    await render(<WithFile />);
    cancelPicker();
    surface().focus();
    await userEvent.type(surface(), '{Escape}', { skipClick: true });
    await vi.waitFor(() => {
      expect(surface().open).toBe(false);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('still refuses its own cancel event while held for a save, and does not close itself', async () => {
    await render(<WithFile busy />);
    cancelPicker();
    const own = new Event('cancel', { cancelable: true });
    surface().dispatchEvent(own);
    expect(own.defaultPrevented).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    expect(surface().open).toBe(true);
  });

  it('Escape in a confirm window over another closes the confirm window only', async () => {
    const screen = await render(<Two />);
    await screen.getByRole('button', { name: 'Ask' }).click();
    const question = document.querySelector<HTMLDialogElement>('[data-testid="question"]');
    if (question === null) throw new Error('no question');
    await vi.waitFor(() => {
      expect(question.open).toBe(true);
    });
    question.focus();
    await userEvent.type(question, '{Escape}', { skipClick: true });
    await vi.waitFor(() => {
      expect(question.open).toBe(false);
    });
    expect(onCloseInner).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(surface().open).toBe(true);
  });

  // `close` does not bubble in the browser, but React hands it up the component tree: the outer
  // window heard the inner one's, and took it for a close the browser had made of itself.
  it.each([
    ['Escape in it', 'key'],
    ['its own button', 'button'],
  ])(
    'a window among another window’s children, closed by %s, leaves the outer one open',
    async (_how, how) => {
      const screen = await render(<Nested />);
      await screen.getByRole('button', { name: 'Ask' }).click();
      const question = document.querySelector<HTMLDialogElement>('[data-testid="question"]');
      if (question === null) throw new Error('no question');
      await vi.waitFor(() => {
        expect(question.open).toBe(true);
      });
      if (how === 'key') {
        question.focus();
        await userEvent.type(question, '{Escape}', { skipClick: true });
      } else {
        await screen.getByRole('button', { name: 'Keep editing' }).click();
      }
      await vi.waitFor(() => {
        expect(question.open).toBe(false);
      });
      // The close event of the inner window comes after it has closed: give it its turn.
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(onCloseInner).toHaveBeenCalledTimes(how === 'key' ? 1 : 0);
      expect(onClose).not.toHaveBeenCalled();
      expect(surface().open).toBe(true);
    },
  );
});
