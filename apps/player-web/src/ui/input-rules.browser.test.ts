// The input rules I1 to I6 (docs/wayfinding-kiosk-design.md, section 8.3) on a page that is not a
// map's: what a device holds from its first script.
import { afterEach, describe, expect, it } from 'vitest';
import { holdInput } from './input-rules.ts';
import '../styles.css';

let release: (() => void)[] = [];
afterEach(() => {
  for (const run of release) run();
  release = [];
  document.body.replaceChildren();
});

function page() {
  const box = document.createElement('div');
  box.textContent = 'ABCD-2345';
  box.style.overflow = 'auto';
  document.body.append(box);
  const cancelled = (event: Event): boolean => !box.dispatchEvent(event);
  const all = { bubbles: true, cancelable: true };
  return {
    box,
    /** The events of I2 to I5 that the page cancelled. */
    cancelled: () => ({
      selectstart: cancelled(new Event('selectstart', all)),
      contextmenu: cancelled(new MouseEvent('contextmenu', all)),
      dragstart: cancelled(new DragEvent('dragstart', all)),
      wheel: cancelled(new WheelEvent('wheel', { ...all, ctrlKey: true, deltaY: 100 })),
      auxclick: cancelled(new MouseEvent('auxclick', { ...all, button: 1 })),
      middle: cancelled(new MouseEvent('mousedown', { ...all, button: 1 })),
      back: cancelled(new MouseEvent('mouseup', { ...all, button: 3 })),
      forward: cancelled(new MouseEvent('mouseup', { ...all, button: 4 })),
    }),
    left: () => cancelled(new MouseEvent('mousedown', { ...all, button: 0 })),
  };
}

const every = (value: boolean) => ({
  selectstart: value,
  contextmenu: value,
  dragstart: value,
  wheel: value,
  auxclick: value,
  middle: value,
  back: value,
  forward: value,
});

describe('holdInput', () => {
  it('[B29.3] cancels each gesture on every element, and leaves the main button to the page’s own', () => {
    const at = page();
    expect(at.cancelled()).toEqual(every(false));
    release.push(holdInput());
    expect(at.cancelled()).toEqual(every(true));
    expect(at.left()).toBe(false);
  });

  it('[B29.3] takes touch handling, selection and overscroll from every element, its style or not', () => {
    const at = page();
    release.push(holdInput());
    for (const element of [document.documentElement, document.body, at.box]) {
      const { touchAction, userSelect, overscrollBehaviorX, overscrollBehaviorY } =
        getComputedStyle(element);
      expect([touchAction, userSelect, overscrollBehaviorX, overscrollBehaviorY]).toEqual([
        'none',
        'none',
        'none',
        'none',
      ]);
    }
    getSelection()?.selectAllChildren(at.box);
    expect(getSelection()?.toString()).toBe('');
  });

  it('holds until the last holder lets go, however often one does', () => {
    const at = page();
    const [one, two] = [holdInput(), holdInput()];
    one();
    one();
    expect(at.cancelled()).toEqual(every(true));
    two();
    expect(at.cancelled()).toEqual(every(false));
    expect(getComputedStyle(at.box).touchAction).toBe('auto');
  });
});
