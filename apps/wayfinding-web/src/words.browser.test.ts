// What the page says in words, beside what it draws (CMS-243).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { startWhole, stopPagesAfterEach } from './app.test-support.ts';
import { byId, LINK, openCentre, placeCalled } from './centre.test-support.ts';
import type { Fix } from './core/session.ts';
import './styles.css';

stopPagesAfterEach();
beforeEach(() => page.viewport(390, 844));
afterEach(() => Reflect.deleteProperty(navigator, 'onLine'));

describe('where the dot is', () => {
  it('is said beside the accuracy, not announced, and not in the address', async () => {
    let onFix: (fix: Fix) => void = () => undefined;
    await openCentre('', {
      positionWatch: {
        start: (tell) => {
          onFix = tell;
          return () => undefined;
        },
      },
    });
    const address = location.href;
    byId('locate').click();
    const at = (name: string) => {
      const [lon = 0, lat = 0] = placeCalled(name).geometry.coordinates;
      onFix({ lon, lat, accuracyM: 5, at: Date.now() });
      return byId('position-near');
    };
    for (const name of ['Main Gate', 'Loading Dock']) {
      const line = at(name);
      expect(line.checkVisibility()).toBe(true);
      expect(line.querySelector('.name')?.textContent).toBe(name);
      expect(line.closest('[aria-live], [role="status"], [role="alert"]')).toBeNull();
    }
    expect(location.href).toBe(address);
  });
});

describe('a notice of what does not work', () => {
  const NO_MAP =
    'The map cannot be drawn. Choosing places, the steps and your position still work.';
  const region = (): HTMLElement | null => byId('wake-note').closest('[role="status"]');
  const opened = async (without: 'map' | 'wake lock') => {
    startWhole(LINK, {
      ...(without === 'map'
        ? { createMapView: () => null }
        : { wakeLock: { request: (tell: (state: 'unsupported') => void) => tell('unsupported') } }),
    });
    // There from the start, and empty: a screen reader reads only what comes into it later.
    const before = [region(), region()?.textContent.trim()];
    await vi.waitFor(() => expect(byId('trip').hidden).toBe(false));
    return before;
  };

  it.each([
    ['map', NO_MAP],
    ['wake lock', 'screen'],
  ] as const)(
    'is announced by one region that was there before it: no %s',
    async (without, words) => {
      const [there, empty] = await opened(without);
      expect(empty).toBe('');
      if (without === 'wake lock') byId('locate').click();
      await vi.waitFor(() => expect(region()?.textContent).toContain(words));
      expect(region()).toBe(there);
      expect(region()?.contains(byId('map-message'))).toBe(true);
      expect(region()?.contains(byId('position-detail'))).toBe(false);
    },
  );

  it.each([
    [320, 640],
    [390, 844],
    [1280, 800],
  ])('that there is no map is read whole at %i by %i, with nothing over it', async (w, h) => {
    await page.viewport(w, h);
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    await opened('map');
    const message = byId('map-message');
    message.scrollIntoView({ block: 'center' });
    const range = document.createRange();
    range.selectNodeContents(message);
    const lines = [...range.getClientRects()];
    expect(lines.length).toBeGreaterThan(0);
    for (const { left, right, top, bottom } of lines) {
      for (const x of [left + 2, (left + right) / 2, right - 2]) {
        expect(document.elementFromPoint(x, (top + bottom) / 2)).toBe(message);
      }
    }
    // The levels of a map that is not there have no use. What to do without internet has.
    expect(byId('level-picker').checkVisibility()).toBe(false);
    const offline = byId('offline-note');
    offline.scrollIntoView({ block: 'center' });
    expect(offline.checkVisibility()).toBe(true);
    const box = offline.getBoundingClientRect();
    for (const id of ['trip', 'sheet', 'actions']) {
      const other = byId(id).getBoundingClientRect();
      const apart =
        box.right <= other.left ||
        other.right <= box.left ||
        box.bottom <= other.top ||
        other.bottom <= box.top;
      expect(apart, id).toBe(true);
    }
  });
});

describe('the height of a vehicle', () => {
  const field = () => byId('height') as HTMLInputElement;
  const error = () => byId('height-error');
  const drive = async () => {
    startWhole(LINK, { createMapView: () => null });
    await vi.waitFor(() => expect(byId('trip').hidden).toBe(false));
    document.querySelector<HTMLInputElement>('input[value="vehicle"]')?.click();
    await userEvent.click(field());
  };

  it('is said to be wrong at the field once it is left, not while it is typed', async () => {
    await drive();
    for (const [text, words] of [
      ['11', 'from 1.5 to 10 m high'],
      ['tall', 'not a height'],
      ['', 'Enter the height'],
    ] as const) {
      field().focus();
      await userEvent.clear(field());
      if (text !== '') await userEvent.type(field(), text);
      expect(error().checkVisibility()).toBe(false);
      expect(field().getAttribute('aria-invalid')).toBeNull();
      await userEvent.keyboard('{Tab}');
      await vi.waitFor(() => expect(error().checkVisibility()).toBe(true));
      expect(error().textContent).toContain(words);
      expect(field().getAttribute('aria-invalid')).toBe('true');
      expect(field().getAttribute('aria-describedby')).toBe('height-error');
    }
    await userEvent.type(field(), '4.2');
    expect(error().checkVisibility()).toBe(false);
    expect(field().getAttribute('aria-invalid')).toBeNull();
    await userEvent.keyboard('{Tab}');
    await new Promise((done) => setTimeout(done, 50));
    expect(error().checkVisibility()).toBe(false);
  });

  it('is said after a press that leaves the field, so that nothing moves under it', async () => {
    await drive();
    await userEvent.type(field(), '11');
    const button = document.querySelector<HTMLElement>('#destination-picker .category-button');
    if (button === null) throw new Error('no button');
    button.scrollIntoView({ block: 'center' });
    const top = () => button.getBoundingClientRect().top;
    const before = top();
    const during: number[] = [];
    let pressed = 0;
    button.addEventListener('click', () => (pressed += 1));
    button.addEventListener('mousedown', () => requestAnimationFrame(() => during.push(top())));
    await userEvent.click(button, { delay: 200 });
    expect(during).toEqual([before]);
    // The press was the button's.
    expect(pressed).toBe(1);
    await vi.waitFor(() => expect(error().checkVisibility()).toBe(true));
  });
});
