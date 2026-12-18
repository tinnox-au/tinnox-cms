// The test browser's provider: it gives `cdp()` the Chrome DevTools Protocol's `send`.
import type {} from '@vitest/browser-playwright';
import { expect } from 'vitest';
import { cdp } from 'vitest/browser';

/**
 * Switches the test browser's touch emulation, as a desktop browser's device mode does. With it
 * on the browser answers `(pointer: coarse)`, so the stylesheets' touch-screen rules apply, as on
 * a phone or a tablet; the component suite otherwise has a mouse. A test that turns it on turns
 * it off again, in `afterEach` or through `withTouch`, since every test file shares the browser.
 */
export async function emulateTouch(enabled: boolean): Promise<void> {
  await cdp().send('Emulation.setTouchEmulationEnabled', { enabled, maxTouchPoints: 5 });
  expect(window.matchMedia('(pointer: coarse)').matches, 'the pointer the browser reports').toBe(
    enabled,
  );
}

/** Runs `test` on a touch screen (`emulateTouch`), and gives the mouse back however it ends. */
export async function withTouch(test: () => Promise<void>): Promise<void> {
  await emulateTouch(true);
  try {
    await test();
  } finally {
    await emulateTouch(false);
  }
}
