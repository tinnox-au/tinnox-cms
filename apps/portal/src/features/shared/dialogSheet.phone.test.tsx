/**
 * A dialog as a phone sheet, under 560 px, which the dialog scans (dialogs.a11y.test.tsx) open
 * but do not measure:
 *
 * - The footer: a note (a picker's count) takes a line of its own and the two buttons stay a
 *   pair under it, filling the line in equal halves where both labels fit in half; labels
 *   that do not fit side by side stack the buttons.
 *   From 560 px the note sits at the start of the buttons' line, as before.
 * - The header: the description runs the sheet's whole width, under the title and the close
 *   button, so it ends on the line the fields end on, and stays as close under the title as on
 *   a centred dialog.
 * - A phone, upright or on its side: the whole dialog scrolls, with the buttons at its bottom
 *   edge, so a title of many lines cannot push them out.
 * - Focus on open on a touch screen: a picker keeps focus on the dialog, so the keyboard does
 *   not rise over its list, and so does the emergency form, whose Heading has it with a mouse
 *   (CMS-111); a form whose one field is the whole task still focuses the field.
 *
 * Each dialog is the one its dialog scan renders (dialogScans.test-support.tsx), with the API
 * answers that scan serves.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { box, one } from '../../appFrame.test-support.tsx';
import { api } from '../../api/index.ts';
import { display, Host, scanNamed } from '../../dialogScans.test-support.tsx';
import { setPageWidth } from '../../testFrame.test-support.ts';
import { withTouch } from '../../touchScreen.test-support.ts';
import '../../styles/index.css';
import { AssignToScreens } from './AssignToScreens.tsx';

// Every endpoint is a mock that a scan's `serve` gives an answer (see dialogs.a11y.test.tsx).
vi.mock('../../api/index.ts', () => {
  const endpoints = new Map<string | symbol, ReturnType<typeof vi.fn>>();
  return {
    api: new Proxy(
      {},
      {
        get: (_target, name) => {
          let endpoint = endpoints.get(name);
          if (endpoint === undefined) {
            endpoint = vi.fn();
            endpoints.set(name, endpoint);
          }
          return endpoint;
        },
      },
    ),
  };
});

/** Two phones, the narrowest the portal supports first. */
const PHONE_WIDTHS = [320, 390] as const;

// The frame's own size, read when the file loads (see expectPhoneWidth in a11y.test-support.ts).
const FRAME = { width: window.innerWidth, height: window.innerHeight };

afterEach(async () => {
  await cleanup();
  await page.viewport(FRAME.width, FRAME.height);
  vi.resetAllMocks();
});

/** Renders the scan's dialog, open and ready, and returns its element. */
async function open(name: string): Promise<HTMLDialogElement> {
  const scan = scanNamed(name);
  scan.serve?.();
  const screen = await render(scan.element());
  if (scan.act !== undefined) await scan.act(screen);
  if (scan.ready !== undefined) await expect.element(scan.ready(screen)).toBeVisible();
  const dialog = document.querySelector('dialog[open]');
  if (!(dialog instanceof HTMLDialogElement)) throw new Error(`${name} did not open`);
  // The open transition moves and scales the sheet; measure it where it comes to rest. (The
  // footer rule's scroll-driven animation and a skeleton's shimmer never finish.)
  await Promise.all(
    dialog
      .getAnimations()
      .filter((run) => run instanceof CSSTransition)
      .map((run) => run.finished),
  );
  return dialog;
}

/** The element's box inside its inline padding. */
function contentBox(element: HTMLElement): { readonly left: number; readonly right: number } {
  const style = getComputedStyle(element);
  return {
    left: box(element).left + parseFloat(style.paddingInlineStart),
    right: box(element).right - parseFloat(style.paddingInlineEnd),
  };
}

function footerButtons(dialog: HTMLDialogElement): [HTMLElement, HTMLElement] {
  const buttons = [...one('.tx-dialog__footer', dialog).querySelectorAll(':scope > .tx-button')];
  expect(buttons).toHaveLength(2);
  return buttons as [HTMLElement, HTMLElement];
}

describe('a dialog as a phone sheet', () => {
  it('a footer note takes its own line; the buttons stay a pair under it, filling it', async () => {
    for (const width of PHONE_WIDTHS) {
      await setPageWidth(width, 844);
      const dialog = await open('layout picker dialog');
      const at = `at ${String(width)} px`;
      const note = one('.tx-dialog__footer-start', dialog);
      const [cancel, choose] = footerButtons(dialog);
      const line = contentBox(one('.tx-dialog__footer', dialog));
      expect(box(note).bottom, `the note is above the buttons ${at}`).toBeLessThanOrEqual(
        box(cancel).top,
      );
      expect(box(choose).top, `the buttons share a line ${at}`).toBe(box(cancel).top);
      expect(box(choose).left, `the primary is right of Cancel ${at}`).toBeGreaterThan(
        box(cancel).right,
      );
      expect(box(cancel).left, `the pair starts on the line's start ${at}`).toBeCloseTo(
        line.left,
        0,
      );
      expect(box(choose).right, `the pair ends on the line's end ${at}`).toBeCloseTo(line.right, 0);
      await cleanup();
    }

    // Where both labels fit in half the line, the buttons are equal halves.
    await setPageWidth(PHONE_WIDTHS[1], 844);
    let dialog = await open('layout picker dialog');
    const [cancel, choose] = footerButtons(dialog);
    expect(box(choose).width).toBeCloseTo(box(cancel).width, 0);
    await cleanup();

    // From 560 px the dialog is a centred card and the note starts the buttons' line.
    await setPageWidth(1024, 768);
    dialog = await open('layout picker dialog');
    const [first] = footerButtons(dialog);
    const note = one('.tx-dialog__footer-start', dialog);
    expect(box(note).right).toBeLessThan(box(first).left);
    expect(box(note).bottom).toBeGreaterThan(box(first).top);
  });

  it('labels that cannot share a line stack the buttons, each the full width', async () => {
    await setPageWidth(PHONE_WIDTHS[0], 844);
    const dialog = await open('leave while uploading dialog');
    const [stay, leave] = footerButtons(dialog);
    const line = contentBox(one('.tx-dialog__footer', dialog));
    expect(box(leave).top).toBeGreaterThanOrEqual(box(stay).bottom);
    expect(box(stay).width).toBeCloseTo(line.right - line.left, 0);
    expect(box(leave).width).toBeCloseTo(line.right - line.left, 0);
  });

  it('the description runs the sheet’s whole width, under the title and the close button', async () => {
    for (const width of PHONE_WIDTHS) {
      await setPageWidth(width, 844);
      const dialog = await open('create layout dialog');
      const at = `at ${String(width)} px`;
      const title = one('.tx-dialog__title', dialog);
      const close = one('.tx-dialog__header button', dialog);
      const description = one('.tx-dialog__description', dialog);
      const field = one('.tx-dialog__body .tx-field', dialog);
      expect(box(close).top, `the close button is on the title's row ${at}`).toBeLessThan(
        box(title).bottom,
      );
      const titleRow = Math.max(box(title).bottom, box(close).bottom);
      expect(box(description).top, `the description is under both ${at}`).toBeGreaterThanOrEqual(
        titleRow,
      );
      // No more space than its own margin, as under the title of a centred dialog.
      expect(box(description).top - titleRow, `the description is close under ${at}`).toBeCloseTo(
        parseFloat(getComputedStyle(description).marginBlockStart),
        0,
      );
      expect(box(description).right, `the description ends where the fields end ${at}`).toBe(
        box(field).right,
      );
      await cleanup();
    }
  });

  it('keeps the buttons and the list within reach on a phone, under a title of many lines', async () => {
    const scan = scanNamed('screen picker dialog, to push a playlist');
    // Eight lines at 320 px, and too wide to share one.
    const item = { id: scan.name, name: Array.from({ length: 15 }, () => 'W'.repeat(7)).join(' ') };
    const noop = () => undefined;
    // Ticked, it adds the sentence about what the layout replaces.
    const scheduled = display(1, {
      assignedSchedule: { id: 's', name: 'Weekdays', defaultPlaylist: { id: 'p', name: 'Loop' } },
    });
    for (const [width, height] of [
      [320, 568],
      [568, 320],
      [568, 481],
      [560, 600],
      [560, 601],
      [560, 180],
      [320, 720],
      [360, 844],
    ] as const) {
      await setPageWidth(width, height);
      scan.serve?.();
      vi.mocked(api.listDisplays).mockResolvedValue([scheduled, display(2), display(3)]);
      const screen = await render(
        <Host>
          <AssignToScreens kind="layout" item={item} onClose={noop} onAssigned={noop} />
        </Host>,
      );
      await screen.getByRole('checkbox', { name: 'All screens' }).click();
      const at = `at ${String(width)} by ${String(height)} px`;
      const reached = (element: Element) => {
        const { left, top, width: wide, height: tall } = box(element);
        return element.contains(document.elementFromPoint(left + wide / 2, top + tall / 2));
      };
      const push = screen.getByRole('button', { name: /^Push to/ }).element();
      const dialog = one('dialog[open]');
      expect(
        getComputedStyle(dialog).overflowY === 'auto' || dialog.scrollHeight <= dialog.clientHeight,
        `nothing is cut off ${at}`,
      ).toBe(true);
      // Lower than this the buttons scroll with the rest: they would cover the list.
      const inSight = height >= 320;
      expect(reached(push), `the push button ${at}`).toBe(inSight);
      const last = screen.getByRole('checkbox').last().element();
      last.scrollIntoView({ block: 'nearest' });
      expect(reached(last), `the last screen ${at}`).toBe(true);
      expect(reached(push), `the push button after scrolling ${at}`).toBe(inSight);
      push.scrollIntoView({ block: 'nearest' });
      expect(reached(push), `the push button, scrolled to ${at}`).toBe(true);
      await cleanup();
    }
  });

  it('on a touch screen a picker keeps focus on the dialog, a one-field form on its field', async () => {
    await setPageWidth(PHONE_WIDTHS[1], 844);
    // With a mouse, the search has focus, ready for typing, and so has the emergency Heading.
    let dialog = await open('layout picker dialog');
    expect(document.activeElement).toBe(one('input[type="search"]', dialog));
    await cleanup();
    dialog = await open('send emergency message dialog');
    expect(document.activeElement).toBe(one('[data-testid="emergency-send-heading"]', dialog));
    await cleanup();

    await withTouch(async () => {
      dialog = await open('layout picker dialog');
      expect(document.activeElement, 'the picker itself has focus').toBe(dialog);
      await cleanup();

      // A form of several parts: the keyboard would cover Severity, the preview and the screens.
      dialog = await open('send emergency message dialog');
      expect(document.activeElement, 'the emergency form itself has focus').toBe(dialog);
      await cleanup();

      dialog = await open('new folder dialog');
      expect(document.activeElement, 'the folder name has focus').toBe(
        one('.tx-dialog__body input', dialog),
      );
    });
  });
});
