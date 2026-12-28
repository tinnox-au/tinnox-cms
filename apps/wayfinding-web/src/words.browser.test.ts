// What the page says in words, beside what it draws (CMS-243).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { startWhole, stopPagesAfterEach } from './app.test-support.ts';
import type { AppDependencies } from './app.ts';
import { byId, LINK, openCentre, placeCalled, refOf } from './centre.test-support.ts';
import { parseFragment } from './core/fragment.ts';
import type { Fix } from './core/session.ts';
import './styles.css';

stopPagesAfterEach();
beforeEach(() => page.viewport(390, 844));
afterEach(() => {
  Reflect.deleteProperty(navigator, 'onLine');
  document.body.style.removeProperty('font-family');
  document.documentElement.style.removeProperty('overflow-anchor');
});

/** The page with a phone whose fixes the test gives; the position is asked for. */
async function located(values = '', overrides: Partial<AppDependencies> = {}) {
  let onFix: (fix: Fix) => void = () => undefined;
  const watch: Partial<AppDependencies> = {
    positionWatch: {
      start: (tell) => {
        onFix = tell;
        return () => undefined;
      },
    },
    ...overrides,
  };
  if (overrides.createMapView === undefined) await openCentre(values, watch);
  else {
    startWhole(LINK, { link: parseFragment(`#t=${'A'.repeat(43)}${values}`), ...watch });
    await vi.waitFor(() => expect(byId('trip').hidden).toBe(false));
  }
  byId('locate').click();
  /** A fix so many metres north of a place. */
  return (name: string, accuracyM = 5, northM = 0) => {
    const [lon = 0, lat = 0] = placeCalled(name).geometry.coordinates;
    onFix({ lon, lat: lat + northM / 111_320, accuracyM, at: Date.now() });
    return byId('position-near');
  };
}

describe('where the dot is', () => {
  // The dot itself is seen: the words are for who does not see it, and take no room.
  it.each(
    [
      ['the emergency buttons', '.emergency button', ''],
      [
        'the steps',
        '.step-button, .share',
        `&from=${refOf('Main Gate')}&to=${refOf('Loading Dock')}`,
      ],
    ].flatMap(([name = '', what = '', values = '']) =>
      [
        [390, 844, ''],
        [390, 664, ''],
        [390, 664, "Verdana, 'DejaVu Sans', sans-serif"],
        [1280, 800, "Verdana, 'DejaVu Sans', sans-serif"],
      ].map(([w, h, font]) => [name, Number(w), Number(h), String(font), what, values] as const),
    ),
  )(
    'leaves %s where they are as fixes come, at %i by %i %s',
    async (_name, w, h, font, what, values) => {
      await page.viewport(w, h);
      document.body.style.setProperty('font-family', font);
      const at = await located(values);
      const tops = () =>
        [...document.querySelectorAll(what)]
          .filter((one) => one.checkVisibility())
          .map((one) => one.getBoundingClientRect().top + scrollY);
      at('Main Gate', 28);
      const before = tops();
      expect(before.length).toBeGreaterThan(1);
      const said = new Set<string>();
      // About the limit of the accuracy, then a walk away from the gate until no place is near.
      for (const [accuracyM, northM] of [
        [32, 0],
        [28, 0],
        [32, 0],
        [28, 0],
        [5, 0],
        [5, 12],
        [5, 24],
        [5, 900],
        [5, 0],
      ] as const) {
        said.add(at('Main Gate', accuracyM, northM).textContent);
        expect(tops(), `${accuracyM} m, ${northM} m away`).toEqual(before);
      }
      expect(said.size).toBeGreaterThan(3);
      expect(said).toContain('');
    },
  );

  it('is said with no map as well, on whatever level the route is', async () => {
    const at = await located(`&from=${refOf('Bright Pharmacy')}&to=${refOf('Bean Theory')}`, {
      createMapView: () => null,
    });
    expect(at('Main Gate').textContent).toContain('Main Gate');
  });

  it('is said beside the accuracy, not announced, and not in the address', async () => {
    const address = location.href;
    const at = await located();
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
  const drive = async (values = '') => {
    startWhole(LINK, {
      createMapView: () => null,
      link: parseFragment(`#t=${'A'.repeat(43)}${values}`),
    });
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

  it('is said on Enter, and again after another way of travelling', async () => {
    await drive();
    await userEvent.type(field(), '1.2');
    await userEvent.keyboard('{Enter}');
    expect(error().textContent).toContain('from 1.5 to 10 m high');
    expect(document.activeElement).toBe(field());
    const way = (value: string) =>
      document.querySelector<HTMLInputElement>(`input[value="${value}"]`)?.click();
    way('walk');
    expect(error().checkVisibility()).toBe(false);
    way('vehicle');
    await vi.waitFor(() => expect(error().checkVisibility()).toBe(true));
    expect(error().textContent).toContain('from 1.5 to 10 m high');
    // An empty field that is only shown again is not wrong yet.
    await userEvent.clear(field());
    way('walk');
    way('vehicle');
    await new Promise((done) => setTimeout(done, 50));
    expect(error().checkVisibility()).toBe(false);
  });

  it('is said after another way of travelling with no Enter before it', async () => {
    await drive();
    await userEvent.type(field(), '1.2');
    for (const value of ['walk', 'vehicle']) {
      expect(error().checkVisibility()).toBe(false);
      const way = document.querySelector(`input[value="${value}"]`)?.closest('label');
      if (!way) throw new Error('no way to travel');
      await userEvent.click(way);
      await new Promise((done) => setTimeout(done, 50));
    }
    expect(error().checkVisibility()).toBe(true);
    expect(error().textContent).toContain('from 1.5 to 10 m high');
  });

  it.each([
    ['no destination', ''],
    ['a destination', `&from=${refOf('Main Gate')}&to=${refOf('Loading Dock')}`],
  ])('is announced once: %s', async (_what, values) => {
    await drive(values);
    const regions = [...document.querySelectorAll('[aria-live="polite"], [role="status"]')];
    await userEvent.type(field(), '1.2');
    const words = () => regions.map((region) => region.textContent);
    const before = words();
    await userEvent.keyboard('{Tab}');
    await vi.waitFor(() => expect(error().checkVisibility()).toBe(true));
    // Of the regions that were there, one has something new, and it is the whole sentence.
    const changed = regions.filter((region, n) => region.textContent !== before[n]);
    expect(changed).toHaveLength(1);
    expect(changed[0]?.textContent.trim()).toBe(error().textContent);
  });

  it('is said after a press that leaves the field, so that nothing moves under it', async () => {
    await drive();
    await userEvent.type(field(), '11');
    const button = document.querySelector<HTMLElement>('#destination-picker .category-button');
    if (button === null) throw new Error('no button');
    button.scrollIntoView({ block: 'center' });
    // Else Chromium scrolls the page to keep the button in its place, which not every browser does.
    document.documentElement.style.setProperty('overflow-anchor', 'none');
    const top = () => button.getBoundingClientRect().top;
    const before = top();
    const during: number[] = [];
    let pressed = 0;
    button.addEventListener('click', () => (pressed += 1));
    // At the end of the press, before the click, wherever the button is by then. With no frame waited
    // for: a busy computer may draw none while the button is down.
    document.addEventListener('mouseup', () => during.push(top()), { capture: true, once: true });
    await userEvent.click(button, { delay: 200 });
    expect(during).toEqual([before]);
    // The press was the button's.
    expect(pressed).toBe(1);
    await vi.waitFor(() => expect(error().checkVisibility()).toBe(true));
  });
});
