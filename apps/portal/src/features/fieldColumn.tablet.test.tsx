/**
 * The control column of a field on a page's card (styles/forms.css), which the page scans open
 * but do not measure. On a tablet the editors stack their cards, and a field whose label is
 * above it stretched across the whole card (690 to 830 px). A field's control, hint and error
 * are at most 560 px wide on a card at every width, as section 8 of the design system asks; a
 * dialog's own width bounds its fields, so a field there still fills the dialog's body.
 *
 * The editors are opened in the real application frame, as in phoneLayout.phone.test.tsx; the
 * dialog is the one its dialog scan renders (dialogScans.test-support.tsx).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { apiClient } from '../api/index.ts';
import { openPage } from '../appFrame.test-support.tsx';
import { scanNamed } from '../dialogScans.test-support.tsx';
import { serveOrganisation } from '../pageScans.test-support.tsx';
import { sessionFor } from '../session/session.test-support.tsx';
import { setPageWidth } from '../testFrame.test-support.ts';
import '../styles/index.css';

// Every endpoint is a mock that serveOrganisation or a scan's `serve` gives an answer (see
// pages.a11y.test.tsx).
vi.mock('../api/index.ts', () => {
  const endpoints = new Map<string | symbol, ReturnType<typeof vi.fn>>();
  const noUnsubscribe = () => () => undefined;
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
    apiClient: { loadSession: vi.fn(), clearSession: vi.fn() },
    onUnauthenticated: noUnsubscribe,
    onForbidden: noUnsubscribe,
    onLicenceRefused: noUnsubscribe,
    onSessionChanged: noUnsubscribe,
  };
});

/** A tablet upright and on its side. */
const TABLET_WIDTHS = [768, 1024] as const;

/** The widest a field's control may be on a card (design system, section 8). */
const CONTROL_COLUMN = 560;

const width = (element: Element) => element.getBoundingClientRect().width;

let before = '';
// The frame's own size, read when the file loads (see expectPhoneWidth in a11y.test-support.ts).
const FRAME = { width: window.innerWidth, height: window.innerHeight };

beforeEach(() => {
  before = window.location.href;
  vi.mocked(apiClient.loadSession).mockResolvedValue(sessionFor('owner'));
});

afterEach(async () => {
  await cleanup();
  await page.viewport(FRAME.width, FRAME.height);
  vi.resetAllMocks();
  window.history.replaceState(null, '', before);
});

describe('the control column of a field', () => {
  for (const path of ['/apps/:id', '/layouts/:id'] as const) {
    for (const at of TABLET_WIDTHS) {
      it(`is at most ${String(CONTROL_COLUMN)} px on ${path}'s cards at ${String(at)} px`, async () => {
        await setPageWidth(at);
        serveOrganisation();
        const screen = await openPage(path);
        // The name is the first field, and its card is wider than the column on a tablet.
        const name = screen.getByRole('textbox', { name: 'Name' });
        await expect.element(name).toBeVisible();
        expect(width(name.element()), 'the name field').toBeCloseTo(CONTROL_COLUMN, 0);
        const parts = document.querySelectorAll('.tx-card .tx-field > :not(.tx-field__label)');
        expect(parts.length).toBeGreaterThan(1);
        for (const part of parts) {
          expect(width(part), part.className).toBeLessThanOrEqual(CONTROL_COLUMN + 0.5);
        }
      });
    }
  }

  it('still fills a dialog’s body, which may be wider', async () => {
    await setPageWidth(TABLET_WIDTHS[1], 768);
    const scan = scanNamed('create layout dialog');
    scan.serve?.();
    const screen = await render(scan.element());
    const name = screen.getByRole('textbox', { name: 'Name' });
    await expect.element(name).toBeVisible();
    const body = name.element().closest('.tx-dialog__body');
    if (!(body instanceof HTMLElement)) throw new Error('the name is not in a dialog body');
    // The open transition scales the dialog; measure it where it comes to rest.
    const dialog = body.closest('dialog');
    if (dialog === null) throw new Error('the body is not in a dialog');
    await Promise.all(
      dialog
        .getAnimations()
        .filter((run) => run instanceof CSSTransition)
        .map((run) => run.finished),
    );
    const style = getComputedStyle(body);
    const room =
      body.clientWidth - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd);
    expect(room, 'the body is wider than the column').toBeGreaterThan(CONTROL_COLUMN);
    expect(width(name.element())).toBeCloseTo(room, 0);
  });
});
