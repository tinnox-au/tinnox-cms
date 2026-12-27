// "Share this route" (CMS-207) on the page as it is laid out, in headless Chromium: what a tap
// hands to the phone's share sheet, and what it does where there is none. In a file of its own, as
// ios.browser.test.ts says of layout tests.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import centreText from '../test-site/shopping-centre.json?raw';
import yardText from '../test-site/yard.json?raw';
import { startWhole, stopPagesAfterEach } from './app.test-support.ts';
import type { AppDependencies } from './app.ts';
import { parseFragment } from './core/fragment.ts';
import { checkSite } from './core/site.ts';
import { shareAddress } from './platform/share.ts';
import './styles.css';

const LINK = `https://map.example.test/#t=${'A'.repeat(43)}`;
const COPIED = 'The address of this route is copied. Paste it into a message to share the route.';
const COPIED_NO_START = 'The address is copied. It holds your destination, not where you are.';
const SHARED_NO_START = 'The address you shared holds your destination, not where you are.';
const FAILED =
  'This browser could not share or copy the route. Open the map in your phone’s main browser and try again.';

const checked = (text: string) => {
  const result = checkSite({ kind: 'v2', document: JSON.parse(text) as unknown });
  if (!result.ok) throw new Error('the test map no longer passes the checker');
  return result.checked;
};
const refOf = (name: string): string => {
  const found = checked(centreText).map.places.features.find(
    ({ properties }) => properties.name === name,
  );
  if (found === undefined) throw new Error(`the test map has no place called ${name}`);
  return found.properties.ref;
};
const DESK = refOf('Information Desk');
const SHOP = refOf('Tansy Tea House');

/** A point on an outdoor path of the map, where a position can be used. */
const [LON = 0, LAT = 0] = (() => {
  const { map } = checked(centreText);
  const outdoor = map.levels.features.find(({ properties }) => properties.outdoor)?.properties.ref;
  return (
    map.paths.features.find(({ properties }) => properties.level === outdoor)?.geometry
      .coordinates[0] ?? []
  );
})();

const byId = (id: string): HTMLElement => {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`no #${id}`);
  return found;
};
const seen = (el: HTMLElement): boolean => el.checkVisibility() && el.getClientRects().length > 0;
const button = () => byId('share');
const note = () => byId('share-note');

/** The page opened through a link with these values after its token. */
async function open(
  values: string,
  map = centreText,
  overrides: Partial<AppDependencies> = {},
): Promise<void> {
  startWhole(
    {
      kind: 'link',
      publicTitle: 'Invented Centre',
      startRef: null,
      closures: [],
      clockOffsetMs: 0,
      checked: checked(map),
      warnings: [],
    },
    { link: parseFragment(new URL(`${LINK}${values}`).hash), share: shareAddress, ...overrides },
  );
  await vi.waitFor(() => {
    expect(document.querySelector('#destination-picker .picker')).not.toBeNull();
  });
}

/** Gives the browser these of its two ways to pass an address on; the other is not there. */
function browserHas(ways: {
  share?: (data: ShareData) => Promise<void>;
  writeText?: (text: string) => Promise<void>;
}): void {
  Object.defineProperty(navigator, 'share', { configurable: true, value: ways.share });
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: ways.writeText === undefined ? undefined : { writeText: ways.writeText },
  });
}

stopPagesAfterEach();
afterEach(() => {
  Reflect.deleteProperty(navigator, 'share');
  Reflect.deleteProperty(navigator, 'clipboard');
});

describe('“Share this route”', () => {
  it('gives the phone’s share sheet the address of the route on the page, and says nothing more', async () => {
    const share = vi.fn(() => Promise.resolve());
    const writeText = vi.fn(() => Promise.resolve());
    browserHas({ share, writeText });
    await open(`&from=${DESK}&to=${SHOP}&step-free=1&level=l2`);
    expect(button().textContent.trim()).toBe('Share this route');
    button().click();
    await vi.waitFor(() => {
      expect(share.mock.calls).toEqual([[{ url: `${LINK}&from=${DESK}&to=${SHOP}&step-free=1` }]]);
    });
    expect(writeText).not.toHaveBeenCalled();
    expect(seen(note())).toBe(false);
  });

  it('says nothing, and copies nothing, when the visitor closes the share sheet', async () => {
    const share = vi.fn(() => Promise.reject(new DOMException('closed', 'AbortError')));
    const writeText = vi.fn(() => Promise.resolve());
    browserHas({ share, writeText });
    await open(`&from=${DESK}&to=${SHOP}`);
    button().click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(share).toHaveBeenCalledTimes(1);
    expect(writeText).not.toHaveBeenCalled();
    expect(seen(note())).toBe(false);
  });

  it('copies the address where there is no share sheet, and says so to a screen reader too', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    browserHas({ writeText });
    await open(`&from=${DESK}&to=${SHOP}`);
    button().click();
    await vi.waitFor(() => expect(note().textContent).toBe(COPIED));
    expect(writeText.mock.calls).toEqual([[`${LINK}&from=${DESK}&to=${SHOP}`]]);
    expect(seen(note())).toBe(true);
    expect(note().getAttribute('aria-live')).toBe('polite');
    // The sentence is of that route: another one takes it away.
    document.querySelector<HTMLInputElement>('input[value="step_free"]')?.click();
    expect(seen(button())).toBe(true);
    expect(seen(note())).toBe(false);
  });

  /** A route from the desk, whose start is then changed to the phone's position. */
  const startAtPosition = async (fix: boolean) => {
    await open(`&from=${DESK}&to=${SHOP}`, centreText, {
      positionWatch: {
        start: (onFix) => {
          if (fix) onFix({ lon: LON, lat: LAT, accuracyM: 5, at: Date.now(), headingDeg: null });
          return () => undefined;
        },
      },
    });
    byId('start-field').click();
    document.querySelector<HTMLElement>('#start-picker .place--extra')?.click();
    expect(byId('start-name').textContent).toMatch(/position/i);
    expect(byId('status-detail').textContent).toMatch(
      fix ? /^(?!.*Waiting)/ : /Information Desk.*Waiting for your position/,
    );
    expect(seen(button())).toBe(true);
  };

  it.each([
    ['the phone’s position', true],
    ['a position still waited for, with the route shown from the place before', false],
  ])('says the start is left out, copied or shared, when it is %s', async (_name, fix) => {
    const writeText = vi.fn(() => Promise.resolve());
    browserHas({ writeText });
    await startAtPosition(fix);
    button().click();
    await vi.waitFor(() => expect(note().textContent).toBe(COPIED_NO_START));
    expect(writeText.mock.calls).toEqual([[`${LINK}&to=${SHOP}`]]);

    browserHas({ share: () => Promise.resolve(), writeText });
    button().click();
    await vi.waitFor(() => expect(note().textContent).toBe(SHARED_NO_START));
    expect(seen(note())).toBe(true);

    // Nothing was shared: nothing to say of it.
    browserHas({ share: () => Promise.reject(new DOMException('closed', 'AbortError')) });
    button().click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(seen(note())).toBe(false);
  });

  it('takes no second press while the share sheet is open', async () => {
    let close = (): void => undefined;
    // As a browser does: a second call is refused while the first is not settled.
    const share = vi
      .fn<() => Promise<void>>()
      .mockImplementationOnce(() => new Promise((resolve) => (close = resolve)))
      .mockImplementation(() => Promise.reject(new DOMException('open', 'InvalidStateError')));
    const writeText = vi.fn(() => Promise.resolve());
    browserHas({ share, writeText });
    await open(`&from=${DESK}&to=${SHOP}`);
    button().click();
    button().click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(share).toHaveBeenCalledTimes(1);
    expect(writeText).not.toHaveBeenCalled();
    expect(seen(note())).toBe(false);
    // Once it is closed the button works again.
    close();
    await new Promise((resolve) => setTimeout(resolve, 50));
    button().click();
    await vi.waitFor(() => expect(share).toHaveBeenCalledTimes(2));
  });

  it('is not offered for the nearest defibrillator, which is another for another reader', async () => {
    await open(`&from=${DESK}`);
    document.querySelector<HTMLElement>('[data-nearest="aed"]')?.click();
    expect(document.querySelectorAll('#steps .step').length).toBeGreaterThan(0);
    expect(seen(button())).toBe(false);
  });

  it('copies it where the share sheet does not open', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    browserHas({
      share: () => Promise.reject(new DOMException('refused', 'NotAllowedError')),
      writeText,
    });
    await open(`&from=${DESK}&to=${SHOP}`);
    button().click();
    await vi.waitFor(() => expect(note().textContent).toBe(COPIED));
  });

  it.each([
    ['neither way', {}],
    ['a clipboard that refuses', { writeText: () => Promise.reject(new Error('refused')) }],
  ])('says it could not, in a browser with %s', async (_name, ways) => {
    browserHas(ways);
    await open(`&from=${DESK}&to=${SHOP}`);
    button().click();
    await vi.waitFor(() => expect(note().textContent).toBe(FAILED));
  });

  it('is offered with a route and at no other time', async () => {
    await open('');
    expect(seen(button())).toBe(false);
    await open(`&from=${DESK}&to=${SHOP}`);
    expect(seen(button())).toBe(true);
    // The pickers take the place of the route, and the button with it.
    byId('destination-field').click();
    expect(seen(button())).toBe(false);
  });

  it('is not offered for a vehicle', async () => {
    const [from, to] = checked(yardText).map.places.features.map(
      ({ properties }) => properties.ref,
    );
    await open(`&from=${from}&to=${to}`, yardText);
    const height = byId('height') as HTMLInputElement;
    height.value = '3';
    height.dispatchEvent(new Event('input'));
    expect(document.querySelectorAll('#steps .step').length).toBeGreaterThan(0);
    expect(seen(button())).toBe(false);
  });

  it('is not offered on a page of map files, which has no link to share', async () => {
    startWhole(
      { kind: 'files', files: { kind: 'v2', document: JSON.parse(centreText) as unknown } },
      { link: parseFragment('') },
    );
    await vi.waitFor(() => {
      expect(document.querySelector('#destination-picker .picker')).not.toBeNull();
    });
    const choose = (which: string, words: string) => {
      const box = document.querySelector<HTMLInputElement>(`#${which}-picker .picker-search`);
      if (box === null) throw new Error('no search box');
      box.value = words;
      box.dispatchEvent(new Event('input'));
      document
        .querySelector<HTMLElement>(`#${which}-picker .search-field ~ .place-list .place[data-ref]`)
        ?.click();
    };
    choose('destination', 'Tansy');
    choose('start', 'Information');
    expect(document.querySelectorAll('#steps .step').length).toBeGreaterThan(0);
    expect(seen(button())).toBe(false);
  });

  it.each([
    [320, 568, 200],
    [390, 844, 100],
    [820, 1180, 100],
    [1180, 820, 100],
  ])(
    'is whole at %i by %i with text at %i per cent: 44 px or more, nothing off the side',
    async (w, h, text) => {
      await page.viewport(w, h);
      document.documentElement.style.setProperty('font-size', `${text}%`);
      try {
        await open(`&from=${DESK}&to=${SHOP}`);
        const box = button().getBoundingClientRect();
        const summary = byId('route-summary').getBoundingClientRect();
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
        expect(box.right).toBeLessThanOrEqual(
          byId('steps-panel').getBoundingClientRect().right + 1,
        );
        // Beside the summary, or under it where the two do not fit in a row.
        expect(box.left >= summary.right || box.top >= summary.bottom).toBe(true);
        expect(document.documentElement.scrollWidth).toBe(document.documentElement.clientWidth);
      } finally {
        document.documentElement.style.removeProperty('font-size');
      }
    },
  );
});
