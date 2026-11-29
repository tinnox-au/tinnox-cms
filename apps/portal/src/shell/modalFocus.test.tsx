/**
 * FCU-06 (adoption plan step 40): the two modals of the portal, the titled dialog and the
 * navigation drawer, keep focus the same way because both stand on `ModalSurface`. The browser
 * lets Tab leave a modal `<dialog>` from its last control, so each is pressed for real: Tab from
 * the last control goes to the first, Shift+Tab from the first to the last, Escape closes, and
 * focus returns to the control that opened it. The tests press the keys in Chromium; they do
 * not call `keepTabInside`.
 */
import { useState, type ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-react';
import { userEvent } from 'vitest/browser';
import { Button, Dialog } from '../ui/index.ts';
import { Sidebar } from './Sidebar.tsx';
import '../styles/index.css';

/** A page with an opener button and one modal that the opener shows and `onClose` hides. */
function WithOpener({
  modal,
}: {
  readonly modal: (open: boolean, close: () => void) => ReactElement;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        onClick={() => {
          setOpen(true);
        }}
      >
        Open it
      </Button>
      {modal(open, () => {
        setOpen(false);
      })}
    </>
  );
}

interface Modal {
  readonly name: string;
  readonly modal: (open: boolean, close: () => void) => ReactElement;
}

const MODALS: readonly Modal[] = [
  {
    name: 'dialog',
    modal: (open, close) => (
      <Dialog
        open={open}
        onClose={close}
        title="Rename"
        footer={
          <>
            <Button onClick={close}>Cancel</Button>
            <Button variant="primary" onClick={close}>
              Save
            </Button>
          </>
        }
      >
        <label>
          Name <input type="text" />
        </label>
      </Dialog>
    ),
  },
  {
    name: 'navigation drawer',
    modal: (open, close) => (
      <MemoryRouter>
        <Sidebar
          drawer
          open={open}
          onClose={close}
          collapsed={false}
          onToggleCollapsed={() => undefined}
          onNavigate={() => undefined}
        />
      </MemoryRouter>
    ),
  },
];

const TABBABLE = 'a[href], button:not(:disabled), input:not(:disabled), select, textarea';

/** The controls Tab can reach inside the open modal, in order: an oracle of its own. */
function controlsOf(dialog: HTMLElement): HTMLElement[] {
  return [...dialog.querySelectorAll<HTMLElement>(TABBABLE)].filter(
    (element) => element.getClientRects().length > 0,
  );
}

const openDialog = (): HTMLDialogElement => {
  const dialog = document.querySelector('dialog[open]');
  if (!(dialog instanceof HTMLDialogElement)) throw new Error('no modal is open');
  return dialog;
};

describe.each(MODALS)('the $name keeps focus inside while it is open (FCU-06)', ({ modal }) => {
  async function show() {
    const screen = await render(<WithOpener modal={modal} />);
    const opener = screen.getByRole('button', { name: 'Open it' });
    await opener.click();
    await expect.poll(() => document.querySelector('dialog[open]')).not.toBeNull();
    const dialog = openDialog();
    // The modal takes focus when it opens.
    expect(dialog.contains(document.activeElement)).toBe(true);
    return { opener: opener.element() as HTMLElement, dialog };
  }

  it('Tab from the last control goes to the first', async () => {
    const { dialog } = await show();
    const controls = controlsOf(dialog);
    expect(controls.length).toBeGreaterThan(1);
    controls.at(-1)?.focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(controls[0]);
    // A control in the middle moves on as usual.
    await userEvent.tab();
    expect(document.activeElement).toBe(controls[1]);
  });

  it('Shift+Tab from the first control goes to the last', async () => {
    const { dialog } = await show();
    const controls = controlsOf(dialog);
    controls[0]?.focus();
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(controls.at(-1));
  });

  it('Escape closes it and focus returns to the control that opened it', async () => {
    const { opener, dialog } = await show();
    await userEvent.type(document.activeElement as HTMLElement, '{Escape}', { skipClick: true });
    await expect.poll(() => dialog.open).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it('a press on the backdrop closes it and focus returns to the opener', async () => {
    const { opener, dialog } = await show();
    // A point on the page outside the element's box: the backdrop, which belongs to the element
    // (right of the drawer, above the bottom sheet a dialog is on a phone).
    const box = dialog.getBoundingClientRect();
    const midX = box.left + box.width / 2;
    const midY = box.top + box.height / 2;
    const outside = [
      { x: box.right + 20, y: midY },
      { x: midX, y: box.top - 20 },
      { x: box.left - 20, y: midY },
      { x: midX, y: box.bottom + 20 },
    ].find((p) => p.x > 0 && p.x < window.innerWidth && p.y > 0 && p.y < window.innerHeight);
    if (outside === undefined) throw new Error('the modal fills the page: no backdrop to press');
    await userEvent.click(dialog, {
      position: { x: outside.x - box.left, y: outside.y - box.top },
    });
    await expect.poll(() => dialog.open).toBe(false);
    expect(document.activeElement).toBe(opener);
  });
});
