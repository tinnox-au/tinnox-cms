// The invented centre on the phone, with the page's real markup, with and without WebGL.
// Only the map and the route buttons are pressed. Never follow the emergency link.
import type { WayfindingMapV2 } from '@tinnox/contracts';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import demoText from '../dev-map-v2/shopping-centre.json?raw';
import './a11y.test-support.ts';
import { startWhole, stopPagesAfterEach } from './app.test-support.ts';
import type { AppDependencies } from './app.ts';
import {
  addStop,
  byId,
  centreWith,
  LINK,
  mapAtRest,
  openCentre,
  placeCalled,
  refOf,
} from './centre.test-support.ts';
import { parseFragment } from './core/fragment.ts';
import { SESSION_LIMITS, type Fix } from './core/session.ts';
import { checkSite } from './core/site.ts';
import { inSight } from './focus.test-support.ts';
import './styles.css';

const start = 'Bright Pharmacy';
const first = 'Tansy Tea House';
const later = ['Orbit Toys', 'Bean Theory', 'Gwindle Gifts', 'Food Court'];
const route = `&from=${refOf(start)}&to=${refOf(first)}`;
const token = `#t=${'A'.repeat(43)}`;
const button = (name: string) => page.getByRole('button', { name, exact: true });
const names = () => [...byId('stops').querySelectorAll('.stop-name')].map((el) => el.textContent);
const focused = (element: Element) => {
  expect(document.activeElement).toBe(element);
  expect(inSight(element as HTMLElement)).toBe(true);
};
const message = () => byId('stop-message').textContent;
const shown = (id: string) => byId(id).checkVisibility();

async function withoutMap(overrides: Partial<AppDependencies> = {}, load = LINK, values = route) {
  startWhole(load, { link: parseFragment(token + values), ...overrides });
  await vi.waitFor(() => expect(shown('map-message')).toBe(true));
}

/** A press on a place's marker on the map. */
async function tap(map: MapLibreMap, name: string) {
  const [lon, lat] = placeCalled(name).geometry.coordinates;
  window.scrollTo(0, 0);
  await mapAtRest(map);
  map.jumpTo({ center: [lon, lat], zoom: 20 });
  await mapAtRest(map);
  const marker = [
    ...document.querySelectorAll<HTMLElement>('.maplibregl-marker:not([hidden])'),
  ].find((el) => el.title === name);
  if (!marker) throw new Error(`no marker for ${name}`);
  // The marker is in the shop, while its place can be at the door, off the small map.
  const badge = marker.firstElementChild ?? marker;
  const rect = badge.getBoundingClientRect();
  const box = map.getCanvas().getBoundingClientRect();
  map.panBy(
    [
      rect.left + rect.width / 2 - box.left - box.width / 2,
      rect.top + rect.height / 2 - box.top - box.height / 2,
    ],
    { animate: false },
  );
  await mapAtRest(map);
  const at = badge.getBoundingClientRect();
  expect(document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2)).toBe(
    map.getCanvas(),
  );
  await userEvent.click(map.getCanvas(), {
    position: {
      x: at.left + at.width / 2 - box.left,
      y: at.top + at.height / 2 - box.top,
    },
  });
}

/** The page with the position as the start, and what gives it a fix at a place or at a point. */
async function byGps(values: string, overrides: Partial<AppDependencies> = {}) {
  let send: (fix: Fix) => void = () => undefined;
  const positionWatch: AppDependencies['positionWatch'] = {
    start: (onFix) => {
      send = onFix;
      return () => undefined;
    },
  };
  await withoutMap({ positionWatch, ...overrides }, LINK, values);
  await button('Use my position (GPS)').click();
  return (where: string | readonly [number, number], at: number, accuracyM = 5) => {
    const [lon, lat] = typeof where === 'string' ? placeCalled(where).geometry.coordinates : where;
    send({ lon, lat, at, accuracyM });
  };
}
/** Until the next press is no part of a double tap. */
const aMoment = () => new Promise((resolve) => setTimeout(resolve, 600));
/** "Where are you?" is open again and in sight, its heading has the focus, and no keyboard opens. */
const asked = () => {
  expect(shown('stop-picker')).toBe(false);
  expect(shown('start-picker')).toBe(true);
  focused(byId('start-heading'));
};
const OFF_PATHS = [135.02, -30.02] as const;

stopPagesAfterEach();
beforeEach(() => page.viewport(375, 667));
afterEach(() => {
  document.documentElement.style.removeProperty('font-size');
  document.body.style.removeProperty('font-family');
});
afterAll(() => commands.emulateColorScheme(null));

describe('the list under the route status', () => {
  it('can be used by keyboard alone without a map, through to the last stop', async () => {
    await withoutMap();
    expect(shown('next-stop')).toBe(false);
    expect(shown('stops')).toBe(false);
    const add = byId('add-stop');
    await expect.element(add).toHaveAccessibleName('Add a stop');
    add.focus();
    await userEvent.keyboard('{Enter}');
    focused(byId('stop-search'));
    expect(byId('stop-heading').textContent).toBe('Add a stop');
    await userEvent.keyboard('{Shift>}{Tab}{/Shift}{Enter}');
    focused(add);
    for (const name of ['Orbit Toys', 'Bean Theory']) {
      await userEvent.keyboard('{Enter}');
      focused(byId('stop-search'));
      expect((byId('stop-search') as HTMLInputElement).value).toBe('');
      await userEvent.keyboard(`${name}{Tab}{Enter}`);
      expect(message()).toBe(`Added ${name}.`);
      focused(add);
    }
    expect(names()).toEqual([first, 'Orbit Toys', 'Bean Theory']);
    expect(byId('stops').tagName).toBe('OL');
    expect(byId('stops').querySelector('li')?.textContent).toContain('Current stop');
    expect(byId('stops').textContent.match(/Current stop/g)).toHaveLength(1);
    expect(byId('swap').matches(':disabled')).toBe(true);
    const remove = button('Remove Orbit Toys');
    remove.element().focus();
    await userEvent.keyboard('{Enter}');
    expect(names()).toEqual([first, 'Bean Theory']);
    focused(button('Remove Bean Theory').element());
    expect(message()).toBe('Removed Orbit Toys.');
    byId('next-stop').focus();
    await userEvent.keyboard('{Enter}');
    focused(byId('destination-field'));
    expect(byId('trip').getBoundingClientRect().top).toBeCloseTo(0, 0);
    expect(byId('start-name').textContent).toBe(first);
    expect(byId('status').textContent).toBe('Route to Bean Theory');
    expect(message()).toBe('');
    expect(shown('stops')).toBe(false);
    expect(shown('next-stop')).toBe(false);
    expect(shown('add-stop')).toBe(true);
    expect(byId('swap').matches(':enabled')).toBe(true);
  });

  it('offers ordinary destinations only, keeps a repeated refusal audible, and never repeats on fixes or ticks', async () => {
    let send: (fix: Fix) => void = () => undefined;
    await withoutMap(
      {
        positionWatch: {
          start: (onFix) => {
            send = onFix;
            return () => undefined;
          },
        },
      },
      { ...LINK, checked: centreWith({ 'Information Desk': 'kiosk' }) },
    );
    const region = byId('map-message').parentElement;
    expect(region?.getAttribute('role')).toBe('status');
    expect(region?.getAttribute('aria-atomic')).toBe('false');
    expect(byId('stop-message').parentElement).toBe(region);
    byId('add-stop').click();
    for (const name of ['Information Desk', 'Plant Room']) {
      await page.getByRole('searchbox').fill(name);
      const found = [...byId('stop-picker').querySelectorAll('button.place[data-ref]')];
      expect(found.filter((place) => place.closest('.emergency') === null)).toEqual([]);
      expect(byId('stop-picker').textContent).toContain('No place matches that.');
    }
    await button('Close').click();
    // A tap need not focus a button (WebKit). Toggling it closed also returns focus.
    byId('add-stop').click();
    focused(byId('stop-search'));
    byId('add-stop').click();
    focused(byId('add-stop'));
    addStop('Orbit Toys');
    const note = byId('stop-note');
    expect(note.closest('[role="status"], [aria-live], [role="alert"]')).toBeNull();
    expect(note.textContent).toBe(
      '1 stop after this one. Distance and time are for this stop only.',
    );
    const observer = new MutationObserver(() => undefined);
    observer.observe(byId('stop-message'), { childList: true, subtree: true, characterData: true });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      addStop('Orbit Toys');
      expect(names()).toEqual([first, 'Orbit Toys']);
      expect(message()).toBe('Orbit Toys is already a stop.');
      expect(byId('stop-message').querySelector('.name')?.textContent).toBe('Orbit Toys');
      expect(observer.takeRecords().filter((change) => change.addedNodes.length > 0)).toHaveLength(
        1,
      );
      focused(byId('add-stop'));
    }
    const remove = button('Remove Orbit Toys').element();
    remove.focus();
    byId('locate').click();
    send({ lon: 135.0056, lat: -30.00076, at: Date.now(), accuracyM: 5 });
    const tick = vi.mocked(window.setInterval).mock.calls.find(([, ms]) => ms === 1000)?.[0];
    if (typeof tick !== 'function') throw new Error('no tick');
    tick();
    expect(observer.takeRecords()).toHaveLength(0);
    observer.disconnect();
    focused(remove);
    await userEvent.keyboard('{Enter}');
    focused(byId('add-stop'));
    expect(message()).toBe('Removed Orbit Toys.');
    expect(shown('stop-note')).toBe(false);
    // The removal is announced, but there is no extra line left above a single route.
    expect(byId('stop-message').offsetHeight).toBeLessThanOrEqual(1);
  });

  it('offers the emergency places while a stop is added, apart from the ordinary lists', async () => {
    // One with a category of its own, which the map format allows.
    const map = JSON.parse(demoText) as WayfindingMapV2;
    const named = (name: string) =>
      map.places.features.filter(({ properties }) => properties.name === name);
    for (const { properties } of named('First Aid')) properties.category = 'health';
    const checked = checkSite({ kind: 'v2', document: map });
    if (!checked.ok) throw new Error(checked.faults.join(', '));
    await withoutMap({}, { ...LINK, checked: checked.checked });
    const nameOfRef = (ref: string) =>
      map.places.features.find(({ properties }) => properties.ref === ref)?.properties.name;
    const picker = byId('stop-picker');
    const emergency = () => picker.querySelector<HTMLElement>('.emergency')!;
    for (const [query, ref] of [
      ['Defibrillator', 'aed-g'],
      ['aed', 'aed-g'],
      ['First Aid', 'first-aid-g'],
    ] as const) {
      addStop('Orbit Toys');
      byId('add-stop').click();
      focused(byId('stop-search'));
      await page.getByRole('searchbox').fill(query);
      expect(picker.textContent).not.toContain('No place matches');
      const found = picker.querySelector<HTMLButtonElement>(
        `:scope > * > .place-list [data-ref="${ref}"]`,
      );
      expect(found?.checkVisibility()).toBe(true);
      expect(emergency().checkVisibility()).toBe(true);
      found!.click();
      expect(shown('emergency-dial')).toBe(true);
      expect(byId('destination-name').textContent).toBe(nameOfRef(ref));
      expect(names()).toEqual([]);
      focused(byId('destination-field'));
      byId('destination-field').click();
      await page.getByRole('searchbox').fill(first);
      byId('destination-picker')
        .querySelector<HTMLButtonElement>(`[data-ref="${refOf(first)}"]`)!
        .click();
    }
    addStop('Orbit Toys');
    byId('add-stop').click();
    const kinds = [...picker.querySelectorAll('.category-list summary')].map(
      (el) => el.textContent,
    );
    expect(kinds.length).toBeGreaterThan(0);
    expect(kinds.join()).not.toMatch(/emergency/i);
    await button('Health and beauty').click();
    expect(picker.querySelector(`[data-ref="${refOf(start)}"]`)).not.toBeNull();
    expect(
      [...picker.querySelectorAll('.place-list [data-ref="first-aid-g"]')].filter(
        (el) => el.closest('.emergency') === null,
      ),
    ).toEqual([]);
    await button('Nearest first aid').click();
    expect(byId('destination-name').textContent).toBe('First Aid');
    expect(shown('emergency-dial')).toBe(true);
    for (const id of ['stops', 'add-stop', 'next-stop', 'stop-picker'])
      expect(shown(id)).toBe(false);
  });

  it.each([
    [375, 667],
    [1280, 800],
  ])('counts a double tap and a held Enter key once, at %i by %i', async (width, height) => {
    await page.viewport(width, height);
    await withoutMap();
    const list = () => [byId('destination-name').textContent, ...names().slice(1)];
    /** Two taps of one finger: as a mouse sends them, and as an iPhone does, each counted as 1. */
    const twice = async (element: HTMLElement, how: 'mouse' | 'finger') => {
      await aMoment();
      element.scrollIntoView({ block: 'center' });
      const box = element.getBoundingClientRect();
      const [clientX, clientY] = [box.left + box.width / 2, box.top + box.height / 2];
      if (how === 'mouse') await userEvent.dblClick(element);
      else
        for (let tap = 0; tap < 2; tap += 1)
          document.elementFromPoint(clientX, clientY)!.dispatchEvent(
            new MouseEvent('click', {
              bubbles: true,
              cancelable: true,
              detail: 1,
              clientX,
              clientY,
            }),
          );
    };
    for (const how of ['mouse', 'finger'] as const) {
      for (const name of later) addStop(name);
      await twice(byId('remove-stop-1'), how);
      expect(list()).toEqual([first, ...later.slice(1)]);
      expect(shown('stop-picker')).toBe(false);
      addStop('Orbit Toys');
      await twice(byId('remove-stop-0'), how);
      expect(list()).toEqual([...later.slice(1), 'Orbit Toys']);
      // The second press is on Next stop again, or on what the page has moved under the finger.
      for (const left of [3, 2, 1]) {
        await twice(byId('next-stop'), how);
        expect(list()).toHaveLength(left);
        for (const id of ['start-picker', 'destination-picker', 'stop-picker'])
          expect(shown(id)).toBe(false);
      }
      byId('destination-field').click();
      const input = byId('destination-search') as HTMLInputElement;
      input.value = first;
      input.dispatchEvent(new Event('input'));
      byId('destination-picker')
        .querySelector<HTMLButtonElement>(`[data-ref="${refOf(first)}"]`)!
        .click();
    }
    for (const name of later) addStop(name);
    byId('remove-stop-1').focus();
    await userEvent.keyboard('{Enter>4/}');
    expect(list()).toEqual([first, ...later.slice(1)]);
    // Two presses of the key are two.
    await userEvent.keyboard('{Enter}{Enter}');
    expect(list()).toEqual([first, 'Food Court']);
    addStop('Bean Theory');
    byId('next-stop').focus();
    await userEvent.keyboard('{Enter>4/}');
    expect(list()).toEqual(['Food Court', 'Bean Theory']);
    focused(byId('destination-field'));
    expect(shown('destination-picker')).toBe(false);
  });

  it('starts a double tap only with a press that did something', async () => {
    await withoutMap();
    for (const name of later) addStop(name);
    /** A tap on an element, at this time and height of the screen. */
    const tapOn = (id: string, at: number, clientY = 100) => {
      const click = { bubbles: true, cancelable: true, detail: 1, clientX: 100, clientY };
      const event = new MouseEvent('click', click);
      Object.defineProperty(event, 'timeStamp', { value: at });
      byId(id).dispatchEvent(event);
    };
    // Beside the button, on the row and on empty space: nothing happened, so the next one counts.
    tapOn('stop-name-4', 1000);
    tapOn('stops', 1100);
    tapOn('status', 1200);
    tapOn('remove-stop-4', 1300);
    expect(names()).toEqual([first, ...later.slice(0, 3)]);
    // The second and third tap are not a press of what comes under the finger, whatever it is.
    tapOn('remove-stop-3', 1450);
    tapOn('add-stop', 1600);
    expect(names()).toEqual([first, ...later.slice(0, 3)]);
    expect(shown('stop-picker')).toBe(false);
    // One that did not count does not start the time again.
    tapOn('remove-stop-3', 1850);
    expect(names()).toEqual([first, 'Orbit Toys', 'Bean Theory']);
    // Elsewhere on the screen it is a press of its own, however soon.
    tapOn('remove-stop-2', 1900, 200);
    expect(names()).toEqual([first, 'Orbit Toys']);
    // A press on another control can bring one of the two buttons under the finger.
    for (const [button, at] of [
      ['next-stop', 3000],
      ['remove-stop-1', 4000],
    ] as const) {
      tapOn('add-stop', at);
      expect(shown('stop-picker')).toBe(true);
      tapOn(button, at + 100);
      expect(names()).toEqual([first, 'Orbit Toys']);
      byId('add-stop').click();
    }
    tapOn('next-stop', 5000);
    expect(byId('destination-name').textContent).toBe('Orbit Toys');
  });

  it('announces each removal even when two different places have the same name', async () => {
    await withoutMap();
    for (const ref of ['toilets-g', 'toilets-l1']) {
      byId('add-stop').click();
      await page.getByRole('searchbox').fill('Toilets');
      byId('stop-picker').querySelector<HTMLButtonElement>(`button[data-ref="${ref}"]`)!.click();
    }
    expect(names()).toEqual([first, 'Toilets', 'Toilets']);
    const details = ['stop-detail-1', 'stop-detail-2'].map((id) => byId(id).textContent);
    expect(details[0]).toContain('Ground');
    expect(details[1]).toContain('Level 1');
    details.forEach((detail, index) => {
      expect(byId(`stop-detail-${index + 1}`).checkVisibility()).toBe(true);
      expect(byId(`remove-stop-${index + 1}`)).toHaveAccessibleDescription(detail);
    });
    const line = byId('stop-message');
    for (let n = 0; n < 2; n += 1) {
      const before = line.firstChild;
      byId('stops').querySelectorAll('button')[1]!.click();
      expect(message()).toBe('Removed Toilets.');
      expect(line.firstChild).not.toBe(before);
    }
  });

  it.each(['light', 'dark'] as const)(
    'shows five stops at 375 by 667, with focus on the last Remove, in %s',
    async (scheme) => {
      await commands.emulateColorScheme(scheme);
      await withoutMap();
      for (const name of later) addStop(name);
      expect(names()).toEqual([first, ...later]);
      expect(shown('add-stop')).toBe(false);
      focused(button('Remove Food Court').element());
      expect(inSight(byId('next-stop'))).toBe(true);
      expect(byId('stop-note').textContent).toMatch(/^4 stops after this one/);
      for (const id of ['add-stop', 'stops', 'next-stop']) {
        const node = byId(id);
        expect(node.closest('#sheet')).toBe(byId('sheet'));
        expect(node.closest('#trip, #steps-panel, #status-panel')).toBeNull();
        expect(
          byId('status-panel').compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
      }
      for (const action of [byId('next-stop'), ...byId('stops').querySelectorAll('button')]) {
        expect(action.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
        action.focus();
        focused(action);
      }
      await button('Remove Food Court').click();
      focused(byId('add-stop'));
      expect(byId('add-stop').getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      await aMoment();
      await button('Remove Tansy Tea House').click();
      focused(button('Remove Orbit Toys').element());
      expect(byId('start-name').textContent).toBe(start);
      expect(byId('destination-name').textContent).toBe('Orbit Toys');
      expect(document.documentElement.scrollWidth).toBe(375);
    },
  );

  it.each([150, 200])(
    'wraps a long name as text at 320 px with wide letters at %i per cent',
    async (size) => {
      await page.viewport(320, 640);
      document.documentElement.style.fontSize = `${size}%`;
      document.body.style.fontFamily = "Verdana, 'DejaVu Sans', sans-serif";
      const map = JSON.parse(demoText) as WayfindingMapV2;
      const name = `<b>${'WideW'.repeat(22)}</b>`;
      for (const { properties } of map.places.features)
        if (properties.name === 'Orbit Toys') properties.name = name;
      const checked = checkSite({ kind: 'v2', document: map });
      if (!checked.ok) throw new Error(checked.faults.join(', '));
      await withoutMap({}, { ...LINK, checked: checked.checked });
      byId('add-stop').click();
      expect(byId('stop-picker').querySelector('.emergency')?.checkVisibility()).toBe(true);
      expect(document.documentElement.scrollWidth).toBe(320);
      byId('add-stop').click();
      addStop(name);
      expect(names()).toEqual([first, name]);
      const row = byId('stops').querySelectorAll('.stop-row')[1]!;
      expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
      expect(row.firstElementChild!.clientWidth).toBeGreaterThanOrEqual(row.clientWidth / 2);
      for (const line of [byId('stops'), byId('stop-message')]) {
        expect(line.querySelector('b')).toBeNull();
        expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth);
      }
      const text = document.createRange();
      text.selectNodeContents(byId('stops').querySelectorAll('.stop-name')[1]!);
      expect(text.getClientRects().length).toBeGreaterThan(1);
      expect(document.documentElement.scrollWidth).toBe(320);
      await button(`Remove ${name}`).click();
      expect(byId('stop-message').querySelector('.name')?.textContent).toBe(name);
      expect(document.documentElement.scrollWidth).toBe(320);
    },
  );
});

describe('on the way to a stop', () => {
  it('closes the stop picker if swapping leaves no destination', async () => {
    await withoutMap({}, LINK, `&to=${refOf(first)}`);
    byId('add-stop').click();
    focused(byId('stop-search'));
    await button('Swap start and destination').click();
    expect(byId('start-name').textContent).toBe(first);
    expect(shown('add-stop')).toBe(false);
    expect(shown('stop-picker')).toBe(false);
    expect(shown('destination-picker')).toBe(true);
  });

  it('asks again where the visitor is once a stop is added, or its picker closed, with no start', async () => {
    const map = await openCentre(`&to=${refOf(first)}`);
    expect(shown('start-picker')).toBe(true);
    byId('add-stop').click();
    expect(shown('start-picker')).toBe(false);
    await button('Close').click();
    asked();
    byId('add-stop').click();
    byId('add-stop').click();
    asked();
    addStop('Orbit Toys');
    asked();
    expect(message()).toBe('Added Orbit Toys.');
    expect(shown('stop-picker')).toBe(false);
    expect(shown('start-picker')).toBe(true);
    expect(byId('start-field').getAttribute('aria-expanded')).toBe('true');
    // The fifth stop, after which no more can be added, brings it back as well.
    for (const name of ['Gwindle Gifts', 'Food Court', 'Bright Pharmacy']) addStop(name);
    expect(shown('add-stop')).toBe(false);
    asked();
    for (const name of ['Gwindle Gifts', 'Food Court', 'Bright Pharmacy']) {
      const row = names().indexOf(name);
      byId(`remove-stop-${row}`).click();
    }
    expect(shown('start-picker')).toBe(true);
    byId('add-stop').click();
    await tap(map, 'Bright Pharmacy');
    asked();
    byId('remove-stop-2').click();
    await tap(map, 'Bean Theory');
    expect(byId('start-name').textContent).toBe('Bean Theory');
    expect(names()).toEqual([first, 'Orbit Toys']);
    expect(shown('start-picker')).toBe(false);
    expect(shown('next-stop')).toBe(true);
    // With a start there is nothing left to ask.
    byId('add-stop').click();
    await button('Close').click();
    expect(shown('start-picker')).toBe(false);
    focused(byId('add-stop'));
  }, 30_000);

  it.each([
    [375, 667, 100, true],
    [390, 844, 100, true],
    [320, 568, 100, true],
    [320, 480, 150, true],
    [375, 667, 100, false],
    [320, 640, 150, false],
    [1280, 800, 100, true],
  ])(
    'brings the question into sight at %i by %i, text at %i per cent, with a map: %s',
    async (width, height, size, withMap) => {
      await page.viewport(width, height);
      document.documentElement.style.fontSize = `${size}%`;
      document.body.style.fontFamily = "Verdana, 'DejaVu Sans', sans-serif";
      const values = `&to=${refOf(first)}`;
      if (withMap) await openCentre(values);
      else await withoutMap({}, LINK, values);
      const said = new MutationObserver(() => undefined);
      said.observe(byId('stop-message'), { childList: true });
      for (const name of later) {
        addStop(name);
        asked();
        expect(inSight(byId('stop-message'))).toBe(true);
        const lines = said.takeRecords().filter(({ addedNodes }) => addedNodes.length > 0);
        expect(lines).toHaveLength(1);
        // At 480 high with large letters the question and what was said leave no room for the map.
        if (withMap && height > 480) {
          const map = byId('map').getBoundingClientRect();
          const [top, bottom] = [Math.max(0, map.top), Math.min(innerHeight, map.bottom)];
          expect(bottom - top).toBeGreaterThan(map.height * 0.6);
        }
      }
      said.disconnect();
    },
    30_000,
  );

  it('offers removal instead of Next stop when all lifts are closed on a step-free route', async () => {
    const connectorRefs = LINK.checked.map.connectors.features
      .filter(({ properties }) => properties.kind === 'lift')
      .map(({ properties }) => properties.ref);
    const closures = [
      { pathRefs: [], connectorRefs, endsAtMs: Date.now() + 60_000, reason: 'works' as const },
    ];
    await withoutMap({}, { ...LINK, closures }, `${route}&step-free=1`);
    addStop('Orbit Toys');
    expect(byId('status').textContent).toBe(`No route to ${first}`);
    expect(shown('next-stop')).toBe(false);
    expect(shown('steps-panel')).toBe(false);
    await button(`Remove ${first}`).click();
    focused(byId('add-stop'));
    expect(byId('start-name').textContent).toBe(start);
    expect(byId('status').textContent).toBe('Route to Orbit Toys');
    expect(shown('steps-panel')).toBe(true);
  });

  it.each([
    ['a step', 'Space 01', true],
    ['a step', OFF_PATHS, true],
    ['share', 'Space 01', true],
    ['share', OFF_PATHS, true],
    ['a step', 'Space 01', false],
    ['share', OFF_PATHS, false],
  ] as const)(
    'keeps the focus on the page when a fix takes %s away (%s, more stops: %s)',
    async (what, where, more) => {
      const now = 60_000;
      const fix = await byGps(`&to=${refOf('Space 01')}`, { clock: () => now });
      fix('Main Gate', now - 100);
      if (more) addStop('Orbit Toys');
      const held =
        what === 'share' ? byId('share') : byId('steps').querySelector<HTMLElement>('button')!;
      held.focus();
      focused(held);
      const moves: EventTarget[] = [];
      document.addEventListener('focusin', ({ target }) => target && moves.push(target));
      const said = new MutationObserver(() => undefined);
      const lines = [...document.querySelectorAll('[aria-live], [role="status"]')].filter(
        (line) => line.id !== 'level-shown',
      );
      for (const line of lines) said.observe(line, { childList: true, subtree: true });
      fix(where, now);
      expect(shown('steps-panel')).toBe(false);
      const kept = byId(more ? 'next-stop' : 'add-stop');
      focused(kept);
      expect(moves).toEqual([kept]);
      // The status alone says it, once; the seconds that follow add nothing.
      const changed = new Set(said.takeRecords().map(({ target }) => (target as HTMLElement).id));
      expect(changed.has('status')).toBe(true);
      expect(changed.has('stop-message')).toBe(false);
      const tick = vi.mocked(window.setInterval).mock.calls.find(([, ms]) => ms === 1000)?.[0];
      if (typeof tick !== 'function') throw new Error('no tick');
      tick();
      expect(said.takeRecords()).toHaveLength(0);
      said.disconnect();
      expect(moves).toEqual([kept]);
    },
  );

  it('leaves the focus where it is when a fix or a tick hides nothing that has it', async () => {
    const fix = await byGps(`&to=${refOf('Space 01')}`);
    fix('Main Gate', 1000);
    byId('destination-field').focus();
    fix('Space 01', 2000);
    focused(byId('destination-field'));
    byId('destination-field').blur();
    fix(OFF_PATHS, 3000);
    expect(document.activeElement).toBe(document.body);
  });

  it('keeps the focus on the page when a closure ends and closes the picker it opened', async () => {
    let now = 1000;
    const connectorRefs = LINK.checked.map.connectors.features.map(
      ({ properties }) => properties.ref,
    );
    const closures = [{ pathRefs: [], connectorRefs, endsAtMs: 5000, reason: 'works' as const }];
    const values = `&from=${refOf('Delphine Dresses')}&to=${refOf('Orbit Toys')}`;
    await withoutMap({ clock: () => now }, { ...LINK, closures }, values);
    byId('destination-field').click();
    await button('Nearest defibrillator').click();
    expect(shown('destination-picker')).toBe(true);
    byId('destination-search').focus();
    now = 6000;
    const tick = vi.mocked(window.setInterval).mock.calls.find(([, ms]) => ms === 1000)?.[0];
    if (typeof tick !== 'function') throw new Error('no tick');
    tick();
    expect(shown('destination-picker')).toBe(false);
    focused(byId('destination-field'));
  });

  it('keeps Next stop, with its focus, when the position turns rough or leaves the paths', async () => {
    const fix = await byGps(`&to=${refOf(first)}`);
    addStop('Orbit Toys');
    expect(shown('next-stop')).toBe(false);
    fix('Main Gate', 1000);
    byId('next-stop').focus();
    fix(OFF_PATHS, 10_000);
    focused(byId('next-stop'));
    fix(first, 20_000, 65);
    expect(byId('status-detail').textContent).toBe('Waiting for a more precise position.');
    focused(byId('next-stop'));
    await userEvent.keyboard('{Enter}');
    expect(byId('status').textContent).toBe('Route to Orbit Toys');
    expect(byId('status-detail').textContent).toContain(`From ${first}`);
    expect(shown('steps-panel')).toBe(true);
  });

  it('moves the focus to Remove when a fix shows that there is no way to the stop', async () => {
    const connectorRefs = LINK.checked.map.connectors.features.map(
      ({ properties }) => properties.ref,
    );
    const closures = [
      { pathRefs: [], connectorRefs, endsAtMs: Date.now() + 60_000, reason: 'works' as const },
    ];
    let send: (fix: Fix) => void = () => undefined;
    const positionWatch: AppDependencies['positionWatch'] = {
      start: (onFix) => {
        send = onFix;
        return () => undefined;
      },
    };
    await withoutMap({ positionWatch }, { ...LINK, closures }, `&to=${refOf(first)}`);
    await button('Use my position (GPS)').click();
    addStop('Orbit Toys');
    const at = (name: string, when: number) => {
      const [lon, lat] = placeCalled(name).geometry.coordinates;
      send({ lon, lat, at: when, accuracyM: 5 });
    };
    at(first, 1000);
    byId('next-stop').focus();
    focused(byId('next-stop'));
    at('Main Gate', 20_000);
    expect(byId('status').textContent).toBe(`No route to ${first}`);
    expect(shown('next-stop')).toBe(false);
    focused(button(`Remove ${first}`).element());
  });

  it('adds with a map tap, keeps the map still on removal, replaces from the map and gives an emergency priority', async () => {
    const map = await openCentre(route);
    byId('add-stop').click();
    let pressed: MouseEvent | null = null;
    document.addEventListener('click', (event) => (pressed = event), { capture: true, once: true });
    await tap(map, 'Orbit Toys');
    expect(names()).toEqual([first, 'Orbit Toys']);
    // The second tap of a double tap on the map, with a Remove button now under the finger.
    const { clientX, clientY, timeStamp } = pressed as unknown as MouseEvent;
    const again = new MouseEvent('click', { bubbles: true, detail: 1, clientX, clientY });
    Object.defineProperty(again, 'timeStamp', { value: timeStamp + 100 });
    byId('remove-stop-1').dispatchEvent(again);
    expect(names()).toEqual([first, 'Orbit Toys']);
    focused(byId('add-stop'));
    addStop('Bean Theory');
    await mapAtRest(map);
    map.jumpTo({ center: [...placeCalled('Greenway Market').geometry.coordinates], zoom: 19 });
    await mapAtRest(map);
    const centre = map.getCenter().toString();
    await button('Remove Bean Theory').click();
    await mapAtRest(map);
    expect(map.getCenter().toString()).toBe(centre);
    expect(map.getZoom()).toBeCloseTo(19);
    await tap(map, 'Bean Theory');
    expect(names()).toEqual(['Bean Theory', 'Orbit Toys']);
    byId('add-stop').click();
    await tap(map, 'First Aid');
    expect(byId('destination-name').textContent).toBe('First Aid');
    focused(byId('destination-field'));
    expect(byId('trip').getBoundingClientRect().top).toBeCloseTo(0, 0);
    expect(byId('emergency-call').textContent).toBe('In an emergency, call 000.');
    expect(shown('emergency-dial')).toBe(true);
    for (const id of ['stops', 'add-stop', 'next-stop', 'stop-picker'])
      expect(shown(id)).toBe(false);
  }, 30_000);

  it('uses To to promote a later stop and clears the list for the nearest defibrillator', async () => {
    await withoutMap();
    addStop('Orbit Toys');
    addStop('Bean Theory');
    byId('destination-field').click();
    await page.getByRole('searchbox').fill('Bean Theory');
    await page.getByRole('button', { name: /^Bean Theory / }).click();
    expect(names()).toEqual(['Bean Theory', 'Orbit Toys']);
    byId('destination-field').click();
    await button('Nearest defibrillator').click();
    focused(byId('destination-field'));
    expect(shown('emergency-dial')).toBe(true);
    expect(names()).toEqual([]);
    expect(shown('add-stop')).toBe(false);
    expect(shown('next-stop')).toBe(false);
  });

  it('keeps Next stop after arrival without steps and uses the time of the press to forget a stale fix', async () => {
    let now = 1000;
    const [lon, lat] = placeCalled('Space 01').geometry.coordinates;
    await withoutMap(
      {
        clock: () => now,
        positionWatch: {
          start: (send) => {
            send({ lon, lat, at: now, accuracyM: 5 });
            return () => undefined;
          },
        },
      },
      LINK,
      `&from=${refOf(start)}&to=${refOf('Space 01')}`,
    );
    byId('start-field').click();
    await button('Use my position (GPS)').click();
    addStop(first);
    expect(byId('status').textContent).toContain('You have arrived');
    expect(byId('stop-note').textContent).toBe('1 stop after this one.');
    expect(shown('steps-panel')).toBe(false);
    expect(shown('next-stop')).toBe(true);
    now += SESSION_LIMITS.staleAfterMs + 1;
    await button('Next stop').click();
    expect(byId('start-name').textContent).toBe('Your position');
    expect(byId('status-detail').textContent).toContain('From Space 01.');
    focused(byId('destination-field'));
  });

  it.each(['copied', 'shared'] as const)(
    'says only the current route was %s and keeps the later stops out of the address',
    async (result) => {
      const share = vi.fn(() => Promise.resolve(result));
      await withoutMap({ share });
      addStop('Orbit Toys');
      byId('share').click();
      await vi.waitFor(() => expect(shown('share-note')).toBe(true));
      expect(byId('share-note').textContent).toContain('only the route to this stop');
      expect(share.mock.calls).toEqual([[`https://map.example.test/${token}${route}`]]);
    },
  );

  it('keeps stops off the network and out of storage and history, and forgets them on reopening', async () => {
    await withoutMap();
    const writes = [
      vi.spyOn(Storage.prototype, 'setItem'),
      vi.spyOn(indexedDB, 'open'),
      vi.spyOn(history, 'pushState'),
      vi.spyOn(history, 'replaceState'),
    ];
    const before = [location.href, history.length, history.state, document.cookie];
    const since = performance.now();
    for (const name of later) addStop(name);
    byId('next-stop').click();
    expect(names()).toEqual(later);
    expect([location.href, history.length, history.state, document.cookie]).toEqual(before);
    for (const write of writes) expect(write).not.toHaveBeenCalled();
    expect(
      performance.getEntriesByType('resource').filter((entry) => entry.startTime > since),
    ).toEqual([]);
    await withoutMap();
    expect(byId('destination-name').textContent).toBe(first);
    expect(shown('stops')).toBe(false);
    expect(shown('next-stop')).toBe(false);
    expect(message()).toBe('');
  });
});
