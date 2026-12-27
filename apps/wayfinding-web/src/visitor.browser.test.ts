// What a visitor notices on the page as it is laid out (plan record 14.51), with a real DOM: the
// page's own index.html and styles, in headless Chromium.
// The test browser's provider: it gives `cdp()` the Chrome DevTools Protocol's `send`.
import type {} from '@vitest/browser-playwright';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import demoText from '../dev-map-v2/shopping-centre.json?raw';
import centreText from '../test-site/shopping-centre.json?raw';
import { mountWhole, startWhole } from './app.test-support.ts';
import type { AppDependencies } from './app.ts';
import { parseFragment } from './core/fragment.ts';
import { checkSite } from './core/site.ts';
import type { LinkLoad, PageLoad } from './platform/page-source.ts';
import './styles.css';
import { createMapView } from './ui/map-view.ts';

const TOKEN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNO-_';

/** The shopping centre test site as a link opens it. */
const centre = (): LinkLoad => {
  const checked = checkSite({ kind: 'v2', document: JSON.parse(centreText) as unknown });
  if (!checked.ok) throw new Error('test-site/shopping-centre.json no longer passes the checker');
  return {
    kind: 'link',
    publicTitle: 'Invented Centre',
    startRef: null,
    closures: [],
    clockOffsetMs: 0,
    checked: checked.checked,
    warnings: [],
  };
};

/** The demo centre, which has categories and logos, checked as the page checks it. */
const demo = () => {
  const checked = checkSite({ kind: 'v2', document: JSON.parse(demoText) as unknown });
  if (!checked.ok) throw new Error('dev-map-v2/shopping-centre.json no longer passes the checker');
  return checked.checked;
};

const refOf = (name: string): string => {
  const found = centre().checked.map.places.features.find(
    ({ properties }) => properties.name === name,
  );
  if (found === undefined) throw new Error(`the test map has no place called ${name}`);
  return found.properties.ref;
};

/** The page opened through a link that names these, once the map is there. */
async function open(link: string, overrides: Partial<AppDependencies> = {}): Promise<void> {
  startWhole(centre(), { link: parseFragment(`#t=${TOKEN}${link}`), ...overrides });
  await vi.waitFor(() => {
    expect(document.querySelector('#destination-picker .picker')).not.toBeNull();
  });
}

const byId = (id: string): HTMLElement => {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`no #${id}`);
  return found;
};

/** Seen: laid out, and not hidden by a rule or an ancestor. */
const seen = (el: HTMLElement): boolean => el.checkVisibility() && el.getClientRects().length > 0;

afterEach(() => document.body.replaceChildren());

describe('a step-free route much longer than the way with steps', () => {
  const between = (a: string, b: string, stepFree: 0 | 1) =>
    `&from=${refOf(a)}&to=${refOf(b)}&step-free=${stepFree}`;

  it('shows both lengths: its own, and under it the way with steps', async () => {
    await open(between('Quill & Ink Stationery', 'Tansy Tea House', 1));
    expect(byId('summary-distance').textContent).toBe('138 m');
    expect(byId('summary-with-steps').textContent).toBe('With steps it is 26 m.');
    expect(seen(byId('summary-with-steps'))).toBe(true);
    expect(byId('status-detail').textContent).toBe(
      'From Quill & Ink Stationery. Avoiding steps makes this route much longer.',
    );
    // In the summary, which is not announced: the lengths change with every fix.
    expect(byId('summary-with-steps').closest('[aria-live]')).toBeNull();
  });

  it('shows no such line on the way with steps', async () => {
    await open(between('Quill & Ink Stationery', 'Tansy Tea House', 0));
    expect(byId('summary-distance').textContent).toBe('26 m');
    expect(seen(byId('summary-with-steps'))).toBe(false);
    expect(byId('summary-with-steps').textContent).toBe('');
  });
});

describe('a page whose script does not arrive, or cannot run (a poor signal, an old browser)', () => {
  const SLOW =
    'This is taking a long time. Check that your phone is online, then reload the page. If the map still does not load, this phone’s browser may be too old for it: ask the staff for directions.';

  /** The note as it is 20 seconds after the page was drawn. */
  const after20Seconds = (): HTMLElement => {
    const note = byId('slow-note');
    for (const animation of note.getAnimations()) animation.finish();
    return note;
  };

  it('says so after 20 seconds, by the markup and the stylesheet alone', () => {
    mountWhole();
    const note = byId('slow-note');
    expect(byId('status').textContent).toBe('Loading the map…');
    expect(note.textContent.replace(/\s+/g, ' ').trim()).toBe(SLOW);
    // Not at once: a page that loads as it should never shows it.
    expect(getComputedStyle(note).visibility).toBe('hidden');
    expect(note.getAnimations().map((animation) => animation.effect?.getTiming().delay)).toEqual([
      20_000,
    ]);
    expect(getComputedStyle(after20Seconds()).visibility).toBe('visible');
    expect(seen(note)).toBe(true);
  });

  it('says so for a visitor who asked for reduced motion as well', async () => {
    const media = (value: string) =>
      cdp().send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-motion', value }],
      });
    await media('reduce');
    try {
      mountWhole();
      expect(matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(true);
      expect(getComputedStyle(after20Seconds()).visibility).toBe('visible');
    } finally {
      await media('');
    }
  });

  it('never says so once the map is there', async () => {
    await open('');
    expect(seen(after20Seconds())).toBe(false);
  });

  it('never says so on a page that has a sentence of its own', async () => {
    const load: PageLoad = { kind: 'message', message: 'try_again', detail: [] };
    startWhole(load);
    await vi.waitFor(() => {
      expect(byId('problems').hidden).toBe(false);
    });
    expect(seen(after20Seconds())).toBe(false);
  });
});

describe('a page that could not reach the map (no connection, a late or failed answer)', () => {
  const says = async (message: 'no_link' | 'not_answering' | 'try_again' | 'cannot_show') => {
    const restart = vi.fn();
    startWhole({ kind: 'message', message, detail: [] }, { restart });
    await vi.waitFor(() => {
      expect(byId('problems').hidden).toBe(false);
    });
    return restart;
  };

  it('has a button that tries again, under its sentence', async () => {
    const restart = await says('try_again');
    const button = byId('try-again');
    expect(button.textContent.trim()).toBe('Try again');
    expect(seen(button)).toBe(true);
    const box = button.getBoundingClientRect();
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    expect(box.top).toBeGreaterThanOrEqual(byId('problem-intro').getBoundingClientRect().bottom);
    expect(restart).not.toHaveBeenCalled();
    button.click();
    expect(restart).toHaveBeenCalledTimes(1);
  });

  it.each(['no_link', 'not_answering', 'cannot_show'] as const)(
    'has none for %s: the same link would get the same answer',
    async (message) => {
      await says(message);
      expect(seen(byId('try-again'))).toBe(false);
    },
  );

  it('has none on a page with a map', async () => {
    await open('');
    expect(seen(byId('try-again'))).toBe(false);
  });
});

describe('the logos a map names', { timeout: 30_000 }, () => {
  // The demo centre names a logo for 31 of its shops.
  const asked = () => {
    const set = vi.spyOn(HTMLImageElement.prototype, 'src', 'set');
    return () => set.mock.calls.map(([address]) => address).filter((a) => a.includes('logos/'));
  };
  afterEach(() => vi.restoreAllMocks());

  it('are not asked for through a link: nothing serves them there, and each would be a 404', async () => {
    const logos = asked();
    startWhole({ ...centre(), checked: demo() }, { createMapView });
    await vi.waitFor(() => {
      expect(document.querySelectorAll('.map-shop').length).toBeGreaterThan(30);
    }, 10_000);
    expect(logos()).toEqual([]);
    // Each shop has its initials, as one with no logo has.
    expect(document.querySelectorAll('.map-shop__initials').length).toBe(
      document.querySelectorAll('.map-shop').length,
    );
  });

  it('are asked for from the page’s own folder where the map is read from files', () => {
    const logos = asked();
    const host = document.createElement('div');
    host.style.setProperty('width', '360px');
    host.style.setProperty('height', '360px');
    document.body.append(host);
    const view = createMapView(host, demo(), () => undefined, { logos: true });
    expect(view).not.toBeNull();
    expect(logos()).toHaveLength(31);
    expect(logos().every((address) => /^map\/logos\/[a-z0-9-]+\.svg$/.test(address))).toBe(true);
  });
});

describe('a map that cannot be drawn', () => {
  const NO_MAP =
    'The map cannot be drawn. Choosing places, the steps and your position still work.';
  const withoutMap = () => {
    expect(byId('map-message').textContent).toBe(NO_MAP);
    expect(seen(byId('map-message'))).toBe(true);
    expect(seen(byId('map'))).toBe(false);
    expect(byId('recentre')).toHaveProperty('disabled', true);
    // The rest of the page is there.
    expect(document.querySelector('#destination-picker .picker')).not.toBeNull();
    expect(byId('status').textContent).toBe('Choose where you are, then where you are going.');
  };

  it('is a page without a map when making the map fails with an error', async () => {
    startWhole(centre(), {
      createMapView: () => {
        throw new Error('no map');
      },
    });
    await vi.waitFor(withoutMap);
  });

  it('is a page without a map when the map’s own file does not arrive after the page', async () => {
    let failed: () => void = () => undefined;
    const view = { show: vi.fn(), recentre: vi.fn(), focusStep: vi.fn() };
    startWhole(centre(), {
      createMapView: (_container, _map, _tapped, { onFailed }) => {
        failed = onFailed;
        return view;
      },
    });
    await vi.waitFor(() => {
      expect(document.querySelector('#destination-picker .picker')).not.toBeNull();
    });
    expect(seen(byId('map'))).toBe(true);
    expect(seen(byId('map-message'))).toBe(false);
    failed();
    withoutMap();
    // Nothing more is drawn on a map that is not there.
    const drawn = view.show.mock.calls.length;
    byId('destination-field').click();
    expect(view.show.mock.calls.length).toBe(drawn);
  });
});

describe('what a screen reader is given to find its way by', { timeout: 30_000 }, () => {
  it('is one main part that holds the whole page', async () => {
    await open('');
    const mains = [...document.querySelectorAll('main')];
    expect(mains).toHaveLength(1);
    for (const id of ['trip', 'map-panel', 'sheet', 'actions']) {
      expect(mains[0]?.contains(byId(id))).toBe(true);
    }
  });

  it.each(['no_link', 'not_answering', 'try_again', 'cannot_show'] as const)(
    'is a first-level heading on the page that says %s',
    async (message) => {
      startWhole({ kind: 'message', message, detail: [] });
      await vi.waitFor(() => {
        expect(byId('problems').hidden).toBe(false);
      });
      const first = [...document.querySelectorAll('h1')].filter(seen);
      expect(first.map((heading) => heading.id)).toEqual(['problems-heading']);
    },
  );

  it('is two parts of the map with two names: the part of the page, and the drawing in it', async () => {
    startWhole(centre(), { createMapView });
    await vi.waitFor(() => {
      expect(document.querySelector('#map canvas')).not.toBeNull();
    }, 10_000);
    const named = [...document.querySelectorAll('#map-panel, #map [role="region"]')].map(
      (part) =>
        part.getAttribute('aria-label') ??
        document.getElementById(part.getAttribute('aria-labelledby') ?? '')?.textContent,
    );
    expect(named).toEqual(['Map', 'Map drawing']);
  });
});

describe('the zoom buttons on the map', { timeout: 30_000 }, () => {
  it.each([
    [390, 844],
    [320, 568],
  ])(
    'are whole at %i by %i: the sheet that lies over the map’s foot covers neither',
    async (w, h) => {
      await page.viewport(w, h);
      startWhole(centre(), { createMapView });
      await vi.waitFor(() => {
        expect(document.querySelectorAll('.map-zoom__button')).toHaveLength(2);
      }, 10_000);
      window.scrollTo(0, document.documentElement.scrollHeight);
      const sheetTop = byId('sheet').getBoundingClientRect().top;
      for (const button of document.querySelectorAll('.map-zoom__button')) {
        const box = button.getBoundingClientRect();
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.bottom).toBeLessThanOrEqual(sheetTop);
      }
    },
  );
});

// A phone's own font is not this computer's: the test runner's (Linux) and an Android phone's
// are wider than a Mac's, and what fits here may not fit there. So in the font the browser gives,
// and in one of the widest there are (DejaVu Sans where it is, else Verdana).
describe.each([
  ['the browser’s own font', null],
  ['a wide font', "'DejaVu Sans', Verdana, sans-serif"],
] as const)('text twice as large on a small phone (320 px), in %s', (_name, font) => {
  const large = async (percent: number) => {
    await page.viewport(320, 640);
    document.documentElement.style.setProperty('font-size', `${percent}%`);
    if (font !== null) document.body.style.setProperty('font-family', font);
    startWhole({ ...centre(), checked: demo() });
    await vi.waitFor(() => {
      expect(document.querySelector('#destination-picker .category-button')).not.toBeNull();
    });
  };
  afterEach(() => {
    document.documentElement.style.removeProperty('font-size');
    document.body.style.removeProperty('font-family');
  });
  const boxOf = (el: Element) => el.getBoundingClientRect();
  const columns = () =>
    new Set(
      [...document.querySelectorAll('#destination-picker .category-button')].map(
        (button) => boxOf(button).left,
      ),
    ).size;

  it('does not scroll sideways, and keeps the two buttons at the foot on the screen', async () => {
    await large(200);
    const root = document.documentElement;
    expect(root.scrollWidth).toBe(root.clientWidth);
    for (const id of ['locate', 'recentre']) {
      expect(boxOf(byId(id)).left).toBeGreaterThanOrEqual(0);
      expect(boxOf(byId(id)).right).toBeLessThanOrEqual(root.clientWidth);
    }
  });

  it('does not keep the foot’s buttons, now one under the other, over a third of the screen', async () => {
    await large(200);
    // Not held at the foot of the screen over the page: off the screen as the page opens,
    // and at the page's end, under the sheet, when the visitor has scrolled there.
    expect(boxOf(byId('actions')).top).toBeGreaterThanOrEqual(window.innerHeight);
    window.scrollTo(0, document.documentElement.scrollHeight);
    expect(boxOf(byId('actions')).top).toBeGreaterThanOrEqual(boxOf(byId('sheet')).bottom - 1);
    expect(Math.round(boxOf(byId('actions')).bottom)).toBeLessThanOrEqual(window.innerHeight);
  });

  it('keeps a picker’s “Close” on the screen, under its heading where they do not fit in a row', async () => {
    await large(200);
    byId('start-field').click();
    const close = document.querySelector('#start-picker .picker-close');
    if (close === null) throw new Error('no Close in the start’s picker');
    const root = document.documentElement;
    expect(boxOf(close).right).toBeLessThanOrEqual(root.clientWidth);
    expect(boxOf(close).left).toBeGreaterThanOrEqual(0);
    expect(root.scrollWidth).toBe(root.clientWidth);
  });

  it('leaves the names of the start and the destination room for a word', async () => {
    await large(200);
    // "Choose" at this size is 105 px wide: 98 px broke every word after three letters.
    expect(boxOf(byId('start-name')).width).toBeGreaterThanOrEqual(140);
    expect(boxOf(byId('swap')).width).toBeGreaterThanOrEqual(44);
  });

  it('keeps every category’s name inside its button', async () => {
    await large(200);
    expect(columns()).toBe(1);
    for (const button of document.querySelectorAll('#destination-picker .category-button')) {
      expect(button.scrollWidth).toBeLessThanOrEqual(button.clientWidth);
    }
  });

  it('is laid out as it was at the usual size: two columns of categories, the foot’s buttons in one row', async () => {
    await large(100);
    expect(columns()).toBe(2);
    expect(boxOf(byId('locate')).top).toBe(boxOf(byId('recentre')).top);
    // Held at the foot of the screen, over a page longer than the screen.
    expect(Math.round(boxOf(byId('actions')).bottom)).toBe(window.innerHeight);
    expect(document.documentElement.scrollHeight).toBeGreaterThan(window.innerHeight);
    expect(boxOf(byId('locate')).width).toBeGreaterThan(boxOf(byId('recentre')).width);
  });
});

// Found on an iPhone and an iPad (plan record 14.60).
describe('typing in the search box on a phone', () => {
  const box = () => {
    const found = document.querySelector<HTMLInputElement>('#destination-picker .picker-search');
    if (found === null) throw new Error('no search box');
    return found;
  };
  const top = () => byId('actions').getBoundingClientRect().top;
  const phone = async () => {
    // As much of an iPhone's screen as its keyboard leaves.
    await page.viewport(390, 440);
    await open('');
    expect(top()).toBeLessThan(window.innerHeight);
  };

  it('has no word changed by the phone: a shop’s name or a room’s code is in no dictionary', async () => {
    await open('');
    expect(box().getAttribute('autocorrect')).toBe('off');
    expect(box().spellcheck).toBe(false);
  });

  it('does not hold the foot’s buttons over the results, and holds them again afterwards', async () => {
    await phone();
    const { height } = document.documentElement.getBoundingClientRect();
    box().focus({ preventScroll: true });
    expect(top()).toBeGreaterThanOrEqual(window.innerHeight);
    // Nothing else moves.
    expect(document.documentElement.getBoundingClientRect().height).toBe(height);
    box().blur();
    expect(top()).toBeLessThan(window.innerHeight);
  });

  it('takes a press where the buttons would come back, on the thing that was pressed', async () => {
    await phone();
    box().focus();
    const button = document.querySelector<HTMLElement>(
      '#destination-picker .category:not([open]) summary',
    );
    if (button === null) throw new Error('no group of places');
    // At the foot of the screen, where the bar is when it is held.
    button.scrollIntoView({ block: 'end' });
    const group = button.closest('details');
    expect(group?.open).toBe(false);
    await userEvent.click(button);
    await vi.waitFor(() => expect(group?.open).toBe(true));
  });
});

describe('the names of the shops on the map', { timeout: 60_000 }, () => {
  type Edges = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;
  /** What a marker's name covers, as its letters are drawn, or null when it has none. */
  const nameOf = (marker: Element): Edges | null => {
    const name = marker.querySelector('.map-marker__name');
    if (name === null || !name.checkVisibility()) return null;
    const range = document.createRange();
    range.selectNodeContents(name);
    return range.getBoundingClientRect();
  };
  const shops = () => [...document.querySelectorAll('.map-shop:not([hidden])')];
  const meet = (a: Edges, b: Edges) =>
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  /** Every name that lies on another shop's name or badge. */
  const clashes = () =>
    shops().flatMap((one) => {
      const name = nameOf(one);
      if (name === null) return [];
      return shops()
        .filter((other) => other !== one)
        .filter((other) =>
          [nameOf(other), other.firstElementChild?.getBoundingClientRect() ?? null].some(
            (box) => box !== null && meet(name, box),
          ),
        )
        .map((other) => `${one.getAttribute('title')} on ${other.getAttribute('title')}`);
    });
  /** Waits until no marker has moved, come or gone for half a second. */
  const atRest = async () => {
    let [last, since] = ['', performance.now()];
    await vi.waitFor(() => {
      const now = [...document.querySelectorAll<HTMLElement>('.map-shop')]
        .map((marker) => `${marker.className} ${marker.hidden} ${marker.style.transform}`)
        .join();
      if (now !== last) [last, since] = [now, performance.now()];
      expect(shops().length).toBeGreaterThan(0);
      expect(performance.now() - since).toBeGreaterThan(500);
    }, 15_000);
  };

  it.each([
    ['an iPad upright', 834, 1130],
    ['a small iPad upright', 744, 1050],
    ['an iPad on its side', 1210, 760],
  ])('lie on no other shop’s, on %s', async (_name, width, height) => {
    await page.viewport(width, height);
    startWhole({ ...centre(), checked: demo() }, { createMapView });
    await vi.waitFor(() => expect(shops().length).toBeGreaterThan(0), 15_000);
    let named = 0;
    for (const level of ['Level 2', 'Level 1', 'Ground']) {
      [...document.querySelectorAll<HTMLElement>('.level')]
        .find((button) => button.textContent.includes(level))
        ?.click();
      await atRest();
      expect(clashes(), level).toEqual([]);
      named += shops().filter((shop) => nameOf(shop) !== null).length;
    }
    // Not by having none: the wide shops keep theirs.
    expect(named).toBeGreaterThan(3);
  });
});

describe('“Call 000” on the way to an emergency place', () => {
  const dial = () => byId('emergency-dial') as HTMLAnchorElement;

  it('is a link that starts a call to 000, under the sentence, 44 px or more each way', async () => {
    await open(`&from=${refOf('Information Desk')}&to=${refOf('Defibrillator (AED)')}`);
    expect(byId('emergency-call').textContent).toBe('In an emergency, call 000.');
    const link = dial();
    expect(link.tagName).toBe('A');
    expect(link.getAttribute('href')).toBe('tel:000');
    // Its name is its words: nothing else names it.
    expect(link.textContent.trim()).toBe('Call 000');
    expect(link.getAttribute('aria-label')).toBeNull();
    expect(seen(link)).toBe(true);
    const box = link.getBoundingClientRect();
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    expect(box.top).toBeGreaterThanOrEqual(byId('emergency-call').getBoundingClientRect().bottom);
    // Not in the announced block: the sentence is read with the status, the link once.
    expect(link.closest('[aria-live]')).toBeNull();
    expect(byId('emergency-call').closest('[aria-live]')).not.toBeNull();
  });

  it('is there while the nearest of a kind is asked for, before any place is named', async () => {
    await open('');
    expect(seen(dial())).toBe(false);
    document.querySelector<HTMLElement>('[data-nearest="aed"]')?.click();
    expect(byId('status').textContent).toBe('Nearest defibrillator');
    expect(seen(dial())).toBe(true);
  });

  it('is not there on the way to any other place, and takes no place in the tab order then', async () => {
    await open(`&from=${refOf('Information Desk')}&to=${refOf('Tansy Tea House')}`);
    expect(dial().hidden).toBe(true);
    expect(seen(dial())).toBe(false);
  });

  it('is one tab stop while it is shown, and the page’s only link', async () => {
    await open(`&from=${refOf('Information Desk')}&to=${refOf('Defibrillator (AED)')}`);
    expect([...document.querySelectorAll('a')]).toEqual([dial()]);
    expect(dial().tabIndex).toBe(0);
    dial().focus();
    expect(document.activeElement).toBe(dial());
    dial().blur();
  });

  it('is never opened or pressed by the page: nothing calls until the visitor does', async () => {
    const pressed = vi.spyOn(HTMLAnchorElement.prototype, 'click');
    const opened = vi.spyOn(window, 'open');
    const went = vi.fn();
    window.addEventListener('click', went);
    try {
      await open(`&from=${refOf('Information Desk')}&to=${refOf('Defibrillator (AED)')}`);
      expect(seen(dial())).toBe(true);
      expect(pressed).not.toHaveBeenCalled();
      expect(opened).not.toHaveBeenCalled();
      expect(went).not.toHaveBeenCalled();
      expect(document.activeElement).not.toBe(dial());
      expect(location.href).not.toContain('tel:');
    } finally {
      window.removeEventListener('click', went);
      pressed.mockRestore();
      opened.mockRestore();
    }
  });

  // The link with 000 in it is never pressed, here or anywhere: a Mac can hand it to FaceTime or
  // to a paired iPhone. What a press makes the page do is tried with the address changed to
  // one that is no number, and stopped before the browser acts on it.
  it('makes the page do nothing when it is pressed: no request, no change of the page', async () => {
    await open(`&from=${refOf('Information Desk')}&to=${refOf('Defibrillator (AED)')}`);
    const link = dial();
    link.setAttribute('href', 'tel:no-number-in-a-test');
    const stopped: boolean[] = [];
    const watch = (event: Event) => stopped.push(event.defaultPrevented);
    window.addEventListener('click', watch);
    const asked = [
      vi.spyOn(window, 'fetch'),
      vi.spyOn(navigator, 'sendBeacon'),
      vi.spyOn(XMLHttpRequest.prototype, 'open'),
      vi.spyOn(window, 'open'),
    ];
    const loadedBefore = performance.getEntriesByType('resource').length;
    const pageBefore = new XMLSerializer().serializeToString(byId('app'));
    try {
      link.click();
      await new Promise((resolve) => setTimeout(resolve, 200));
      // Stopped by the tests' own guard (app.test-support.ts) before the browser acted.
      expect(stopped).toEqual([true]);
      for (const ask of asked) expect(ask).not.toHaveBeenCalled();
      expect(performance.getEntriesByType('resource')).toHaveLength(loadedBefore);
      expect(new XMLSerializer().serializeToString(byId('app'))).toBe(pageBefore);
    } finally {
      window.removeEventListener('click', watch);
      for (const ask of asked) ask.mockRestore();
      link.setAttribute('href', 'tel:000');
    }
  });
});
