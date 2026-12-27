// What an iPhone and an iPad showed (plan record 14.60), on the page as it is laid out, in headless
// Chromium. In a file of its own, and each page's clock is stopped after its test: a page left
// running goes on setting the class of the one body each second, and the map's height with it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import demoText from '../dev-map-v2/shopping-centre.json?raw';
import { startWhole } from './app.test-support.ts';
import type { AppDependencies } from './app.ts';
import { checkSite } from './core/site.ts';
import './styles.css';
import mapStylesheet from './ui/map-view.css?url';
import { createMapView } from './ui/map-view.ts';

/** The demo centre as a link opens it, once its pickers are there. */
async function open(overrides: Partial<AppDependencies> = {}): Promise<void> {
  const checked = checkSite({ kind: 'v2', document: JSON.parse(demoText) as unknown });
  if (!checked.ok) throw new Error('dev-map-v2/shopping-centre.json no longer passes the checker');
  startWhole(
    {
      kind: 'link',
      publicTitle: 'Invented Centre',
      startRef: null,
      closures: [],
      clockOffsetMs: 0,
      checked: checked.checked,
      warnings: [],
    },
    overrides,
  );
  await vi.waitFor(() => {
    expect(document.querySelector('#destination-picker .picker')).not.toBeNull();
  });
}

const byId = (id: string): HTMLElement => {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`no #${id}`);
  return found;
};

beforeEach(() => {
  vi.spyOn(window, 'setInterval');
});

afterEach(() => {
  for (const { value } of vi.mocked(window.setInterval).mock.results) {
    window.clearInterval(value as number);
  }
  vi.restoreAllMocks();
  document.body.replaceChildren();
  document.body.className = '';
});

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
    await open();
    expect(top()).toBeLessThan(window.innerHeight);
  };

  it('has no word changed by the phone: a shop’s name or a room’s code is in no dictionary', async () => {
    await open();
    expect(box().getAttribute('autocorrect')).toBe('off');
    expect(box().spellcheck).toBe(false);
  });

  it('does not hold the foot’s buttons over the results, and holds them again once it is closed', async () => {
    await phone();
    const { height } = document.documentElement.getBoundingClientRect();
    box().focus({ preventScroll: true });
    expect(top()).toBeGreaterThanOrEqual(window.innerHeight);
    // Nothing else moves.
    expect(document.documentElement.getBoundingClientRect().height).toBe(height);
    // Safari's press on a result: the box loses the focus and nothing has it. Were the buttons back
    // now, they would be under the finger and take the press.
    box().blur();
    expect(top()).toBeGreaterThanOrEqual(window.innerHeight);
    // Nor when the page is drawn again, as it is each second.
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    expect(top()).toBeGreaterThanOrEqual(window.innerHeight);
    document.querySelector<HTMLElement>('#destination-picker .place[data-ref]')?.click();
    // The start's picker comes next, by itself.
    expect(byId('start-picker').hidden).toBe(false);
    document.querySelector<HTMLElement>('#start-picker .picker-close')?.click();
    expect(document.body.classList.contains('is-choosing')).toBe(false);
    expect(Math.round(byId('actions').getBoundingClientRect().bottom)).toBe(window.innerHeight);
  });

  it('holds them when one picker closes and leaves another that nobody has been in', async () => {
    await phone();
    byId('start-field').click();
    expect(byId('start-picker').hidden).toBe(false);
    expect(top()).toBeGreaterThanOrEqual(window.innerHeight);
    document.querySelector<HTMLElement>('#start-picker .picker-close')?.click();
    expect(byId('destination-picker').hidden).toBe(false);
    window.scrollTo(0, 0);
    expect(Math.round(byId('actions').getBoundingClientRect().bottom)).toBe(window.innerHeight);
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
  /** The map's own stylesheet, which the page asks for with the first map and then keeps. */
  const sheet = () => document.querySelector<HTMLLinkElement>('link[data-map-stylesheet]');
  /**
   * Waits for the map's first fit, which comes only once MapLibre's worker has answered: until then
   * the markers stand still, too far out for any name, and would pass for a map at rest.
   */
  const fitted = () =>
    vi.waitFor(() => {
      expect(document.querySelector('.map-shop.is-full:not([hidden])')).not.toBeNull();
    }, 30_000);
  /** Waits until no marker has moved, come or gone for half a second in which the page was drawn. */
  const atRest = async () => {
    let [last, since, frames] = ['', performance.now(), 0];
    let frame = requestAnimationFrame(function drawn() {
      frames += 1;
      frame = requestAnimationFrame(drawn);
    });
    await vi
      .waitFor(() => {
        const now = [...document.querySelectorAll<HTMLElement>('.map-shop')]
          .map((marker) => `${marker.className} ${marker.hidden} ${marker.style.transform}`)
          .join();
        if (now !== last) [last, since, frames] = [now, performance.now(), 0];
        expect(shops().length).toBeGreaterThan(0);
        expect(performance.now() - since).toBeGreaterThan(500);
        expect(frames).toBeGreaterThan(5);
      }, 15_000)
      .finally(() => cancelAnimationFrame(frame));
  };

  it.each([
    ['an iPad upright', 834, 1130],
    ['a small iPad upright', 744, 1050],
    ['an iPad on its side', 1210, 760],
  ])('lie on no other shop’s, on %s', async (_name, width, height) => {
    await page.viewport(width, height);
    await open({ createMapView });
    await fitted();
    await vi.waitFor(() => expect(sheet()?.sheet).toBeTruthy(), 15_000);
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

  it('lie on no other shop’s when the map’s stylesheet comes after the map', async () => {
    sheet()?.remove();
    const late = document.createElement('link');
    late.rel = 'stylesheet';
    late.dataset.mapStylesheet = '';
    document.head.append(late);
    await page.viewport(834, 1130);
    await open({ createMapView });
    await fitted();
    await atRest();
    late.href = mapStylesheet;
    await vi.waitFor(() => expect(late.sheet).toBeTruthy(), 15_000);
    await atRest();
    expect(clashes()).toEqual([]);
    expect(shops().filter((shop) => nameOf(shop) !== null).length).toBeGreaterThan(3);
  });
});
