import { expect } from 'vitest';

/** The width of a phone, in CSS pixels, which the selection bar is measured and scanned at. */
export const PHONE_WIDTH = 414;

/** The smallest target WCAG 2.5.8 (Target Size, Minimum) accepts without spacing, in CSS pixels. */
export const MIN_TARGET = 24;

/**
 * Measures the selection bar on screen at the frame's width (card CMS-47, FCU-04): it wraps and
 * does not scroll sideways, it lies inside the viewport, and each of its controls is at least
 * MIN_TARGET wide and high (2.5.8), so a phone's thumb can press every one of them.
 */
export function expectSelectionBarFits(width: number): void {
  expect(window.innerWidth, 'the frame is not the width this measurement is for').toBe(width);
  const bar = document.querySelector('.tx-selection-bar');
  if (!(bar instanceof HTMLElement)) throw new Error('no selection bar');
  const style = getComputedStyle(bar);
  expect(style.overflowX).toBe('visible');
  expect(style.flexWrap).toBe('wrap');
  const box = bar.getBoundingClientRect();
  expect(box.left).toBeGreaterThanOrEqual(0);
  expect(box.right).toBeLessThanOrEqual(width);
  expect(bar.scrollWidth).toBeLessThanOrEqual(bar.clientWidth);
  const controls = [...bar.querySelectorAll('button, a[href], input, [role="button"]')];
  expect(controls.length, 'the bar has the actions and Clear').toBeGreaterThan(1);
  for (const control of controls) {
    const { width: across, height: down } = control.getBoundingClientRect();
    expect(
      across,
      `"${control.textContent}" is ${String(across)} px wide (2.5.8 asks ${String(MIN_TARGET)})`,
    ).toBeGreaterThanOrEqual(MIN_TARGET);
    expect(
      down,
      `"${control.textContent}" is ${String(down)} px high (2.5.8 asks ${String(MIN_TARGET)})`,
    ).toBeGreaterThanOrEqual(MIN_TARGET);
  }
}
