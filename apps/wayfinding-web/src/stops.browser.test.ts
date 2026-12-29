// The invented centre on the phone, with the page's real markup, with and without WebGL.
// Only the map and the route buttons are pressed. Never follow the emergency link.
import type { WayfindingMapV2 } from '@tinnox/contracts';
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
    for (const name of ['Defibrillator', 'First Aid', 'Information Desk', 'Plant Room']) {
      await page.getByRole('searchbox').fill(name);
      expect(byId('stop-picker').querySelector('button.place')).toBeNull();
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

  it('moves focus to Remove if a fix takes away the route while Next stop has focus', async () => {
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
      LINK,
      `&to=${refOf(first)}`,
    );
    await button('Use my position (GPS)').click();
    const [lon, lat] = placeCalled('Main Gate').geometry.coordinates;
    send({ lon, lat, at: 1000, accuracyM: 5 });
    addStop('Orbit Toys');
    byId('next-stop').focus();
    focused(byId('next-stop'));
    send({ lon: 135.02, lat: -30.02, at: 2000, accuracyM: 5 });
    expect(shown('next-stop')).toBe(false);
    focused(button(`Remove ${first}`).element());
  });

  it('adds with a map tap, keeps the map still on removal, replaces from the map and gives an emergency priority', async () => {
    const map = await openCentre(route);
    const tap = async (name: string) => {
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
    };
    byId('add-stop').click();
    await tap('Orbit Toys');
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
    await tap('Bean Theory');
    expect(names()).toEqual(['Bean Theory', 'Orbit Toys']);
    byId('add-stop').click();
    await tap('First Aid');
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
