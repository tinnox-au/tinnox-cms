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

/**
 * A finger on the screen, through the browser's own input: it lands on the first point, passes the
 * others and lifts on the last one. Unlike events a test dispatches, the browser then decides as on
 * a phone whether the page scrolls, and sends the mouse events and the click of a tap after it.
 * Points are the test frame's own, in CSS px, as `getBoundingClientRect` gives them.
 */
export async function touch(...points: readonly (readonly [x: number, y: number])[]) {
  // The protocol counts from the corner of the page that holds the test's frame, drawn to scale.
  const frame = window.frameElement?.getBoundingClientRect();
  const scale = (frame?.width ?? window.innerWidth) / window.innerWidth;
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: readonly [number, number]) =>
    cdp().send('Input.dispatchTouchEvent', {
      type,
      touchPoints:
        at === undefined
          ? []
          : [{ x: (frame?.left ?? 0) + at[0] * scale, y: (frame?.top ?? 0) + at[1] * scale }],
    });
  const [first, ...rest] = points;
  await send('touchStart', first);
  for (const point of rest) await send('touchMove', point);
  await send('touchEnd');
}
