// What has the focus, for the tests: every stop of the Tab key, whether it can be seen, and whether
// its ring is drawn. axe judges a page at rest and does none of it.
import { userEvent } from 'vitest/browser';
import { byId, drawn } from './centre.test-support.ts';
import { contrast } from './core/contrast.test-support.ts';

export const nameOf = (stop: Element): string =>
  stop.getAttribute('aria-label') ?? (stop.id || (stop.textContent ?? '').trim().slice(0, 40));

/** Goes through the whole page with the Tab key, and gives each stop once it has the focus. */
export async function stops(at: (stop: HTMLElement) => void | Promise<void>): Promise<void> {
  byId('start-field').focus({ preventScroll: true });
  window.scrollTo(0, 0);
  const seen = new Set<Element>();
  for (;;) {
    const stop = document.activeElement;
    if (!(stop instanceof HTMLElement) || stop === document.body || seen.has(stop)) return;
    seen.add(stop);
    await at(stop);
    await userEvent.keyboard('{Tab}');
  }
}

/** The part of what has the focus that is on the screen, after everything that cuts it. */
function shownPart(stop: HTMLElement): DOMRect {
  let { left, right, top, bottom } = stop.getBoundingClientRect();
  const cut = (box: { left: number; right: number; top: number; bottom: number }) => {
    [left, top] = [Math.max(left, box.left), Math.max(top, box.top)];
    [right, bottom] = [Math.min(right, box.right), Math.min(bottom, box.bottom)];
  };
  cut({ left: 0, top: 0, right: innerWidth, bottom: innerHeight });
  for (let node = stop.parentElement; node !== null; node = node.parentElement) {
    if (node !== document.body && getComputedStyle(node).overflowY !== 'visible')
      cut(node.getBoundingClientRect());
  }
  return new DOMRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top));
}

/** Whether 44 px of its height, or the whole of it, can be seen, with nothing of the page over it. */
export function inSight(stop: HTMLElement): boolean {
  const { left, top, width, height } = shownPart(stop);
  if (width === 0 || height < Math.min(44, stop.getBoundingClientRect().height - 1)) return false;
  // A place on the map lets a finger through to the map: here it is asked what is drawn on top.
  stop.style.setProperty('pointer-events', 'auto');
  const over = document.elementFromPoint(left + width / 2, top + height / 2);
  stop.style.removeProperty('pointer-events');
  return over !== null && (stop.contains(over) || over.contains(stop));
}

/** Chooses the vehicle, and types its height. */
export function drive(height: string): void {
  document.querySelector<HTMLInputElement>('input[value="vehicle"]')?.click();
  const field = byId('height') as HTMLInputElement;
  field.value = height;
  field.dispatchEvent(new Event('input'));
}

/**
 * How much of a ring is drawn round what has the focus: the pixels at 3:1 or more from what is
 * there without the focus, for each pixel of the way round the part in sight.
 */
export async function ringOf(stop: HTMLElement): Promise<number> {
  // The radio of a chip lies unseen over its label, which has the ring.
  const seen = stop.closest('label') ?? stop;
  const look = async () => {
    const { left, top, width, height } = shownPart(seen);
    const [x, y] = [Math.max(0, Math.round(left) - 7), Math.max(0, Math.round(top) - 7)];
    const image = await drawn(new DOMRect(x, y, Math.round(width) + 14, Math.round(height) + 14));
    return { data: image.data, round: 2 * (width + height) };
  };
  const focused = await look();
  stop.blur();
  const plain = await look();
  stop.focus({ preventScroll: true });
  const colour = (data: Uint8ClampedArray, at: number) =>
    [0, 1, 2].reduce((hex, n) => hex + (data[at + n] ?? 0).toString(16).padStart(2, '0'), '#');
  let ring = 0;
  for (let at = 0; at < Math.min(focused.data.length, plain.data.length); at += 4) {
    const [a, b] = [colour(focused.data, at), colour(plain.data, at)];
    if (a !== b && contrast(a, b) >= 3) ring += 1;
  }
  return ring / focused.round;
}
