/**
 * What changes on a touch screen, under `(pointer: coarse)`, which the page scans never see:
 * the test browser has a mouse. The browser is switched to touch emulation, as a phone's
 * browser in a desktop's device mode is, for each test and switched back after it.
 *
 * - The stepper's number is 16 px, as field text is (forms.css): iOS Safari zooms the page into
 *   a focused field whose text is smaller, and the page stays zoomed. A mouse keeps 14 px.
 * - A list row's second link (a layout's main zone, a schedule's default playlist) is a 40 px
 *   target in its row, not its 20 px line, and the row is as tall as with a mouse.
 */
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { apiClient } from '../api/index.ts';
import { box, openPage } from '../appFrame.test-support.tsx';
import { serveOrganisation } from '../pageScans.test-support.tsx';
import { sessionFor } from '../session/session.test-support.tsx';
import { Field, Stepper } from '../ui/index.ts';
import { setPageWidth } from '../testFrame.test-support.ts';
import { emulateTouch } from '../touchScreen.test-support.ts';
import '../styles/index.css';

// Every endpoint is a mock that serveOrganisation gives an answer (see pages.a11y.test.tsx).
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

function Duration() {
  const [value, setValue] = useState('10');
  return (
    <Field label="Duration">
      {(control) => (
        <Stepper
          {...control}
          value={value}
          onChange={setValue}
          min={1}
          max={600}
          unit="s"
          stepLabel="second"
        />
      )}
    </Field>
  );
}

let before = '';
// The frame's own size, read when the file loads (see expectPhoneWidth in a11y.test-support.ts).
const FRAME = { width: window.innerWidth, height: window.innerHeight };

beforeEach(() => {
  before = window.location.href;
});

afterEach(async () => {
  await emulateTouch(false);
  await cleanup();
  await page.viewport(FRAME.width, FRAME.height);
  vi.resetAllMocks();
  window.history.replaceState(null, '', before);
});

describe('on a touch screen', () => {
  it('the stepper’s number is 16 px, so iOS does not zoom into it', async () => {
    const screen = await render(<Duration />);
    const number = screen.getByRole('spinbutton', { name: 'Duration' });
    await expect.element(number).toBeVisible();
    expect(getComputedStyle(number.element()).fontSize, 'with a mouse').toBe('14px');
    await emulateTouch(true);
    expect(getComputedStyle(number.element()).fontSize).toBe('16px');
  });

  // The second link of a list row: a layout's main zone and a schedule's default playlist.
  for (const [path, selector] of [
    ['/layouts', '.tx-layout-list__link'],
    ['/schedules', '.tx-schedule-list__link'],
  ] as const) {
    it(`${path}: a row's second link is a 40 px target that leaves its row as it was`, async () => {
      serveOrganisation();
      vi.mocked(apiClient.loadSession).mockResolvedValue(sessionFor('owner'));
      await setPageWidth(1024);
      await openPage(path);
      const link = document.querySelector(selector);
      const row = link?.closest('tr');
      const cell = link?.closest('td');
      if (!link || !row || !cell) throw new Error(`no ${selector} in a row`);
      const rowWithMouse = box(row);

      await emulateTouch(true);
      expect(box(link).height, 'the target').toBeGreaterThanOrEqual(40);
      expect(box(link).top, 'inside its cell').toBeGreaterThanOrEqual(box(cell).top);
      expect(box(link).bottom, 'inside its cell').toBeLessThanOrEqual(box(cell).bottom);
      expect(box(row).height, 'the row').toBe(rowWithMouse.height);
    });
  }
});
