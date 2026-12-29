// The real page and its scrolling picker. Only the route fit needs WebGL.
import type { WayfindingMapV2 } from '@tinnox/contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { startWhole, stopPagesAfterEach } from './app.test-support.ts';
import { byId, LINK, mapAtRest, openCentre } from './centre.test-support.ts';
import { twoBuildings } from './core/buildings.test-support.ts';
import { parseFragment } from './core/fragment.ts';
import { checkSite } from './core/site.ts';
import './styles.css';

stopPagesAfterEach();
afterEach(() => {
  Reflect.deleteProperty(navigator, 'onLine');
  document.documentElement.style.removeProperty('font-size');
  document.body.style.removeProperty('font-family');
});

function linkFor(document: WayfindingMapV2) {
  const result = checkSite({ kind: 'v2', document });
  if (!result.ok) throw new Error(result.faults.join('\n'));
  return { ...LINK, publicTitle: 'Invented Square', checked: result.checked };
}

const picker = () => byId('level-picker');
const levels = () => [...picker().querySelectorAll<HTMLButtonElement>('button')];
const groups = () => [...picker().querySelectorAll<HTMLElement>('[role="group"]')];
const selected = () => levels().filter((b) => b.getAttribute('aria-pressed') === 'true');
const box = (node: Element) => node.getBoundingClientRect();
const offline = () =>
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
const frame = () => new Promise(requestAnimationFrame);

async function open(values = '', load = linkFor(twoBuildings())) {
  startWhole(load, {
    link: parseFragment('#t=' + 'A'.repeat(43) + values),
    createMapView: () => ({
      show: vi.fn(),
      recentre: vi.fn(),
      focusStep: vi.fn(),
      setChoosable: vi.fn(),
    }),
  });
  await vi.waitFor(() => expect(levels()).toHaveLength(load.checked.map.levels.features.length));
}

it('leaves the single building’s buttons directly in Level, in their original order', async () => {
  await page.viewport(390, 844);
  await open('', LINK);
  expect(groups()).toHaveLength(0);
  expect([...byId('level-buttons').children]).toEqual(levels());
  expect(levels().map((b) => b.textContent)).toEqual([
    'Level 2L2',
    'Level 1L1',
    'GroundG',
    'Car parkB1',
    'OutsideOut',
  ]);
  expect(selected().map((b) => b.textContent)).toEqual(['GroundG']);
});

it('leaves the single building’s wide buttons in rows, with no limit of height', async () => {
  await page.viewport(1280, 800);
  await open('', LINK);
  expect(groups()).toHaveLength(0);
  const [first, second] = levels();
  if (!first || !second) throw new Error('no buttons');
  expect(box(second).top).toBe(box(first).top);
  expect(getComputedStyle(picker()).maxHeight).toBe('none');
  expect(getComputedStyle(picker()).overflowY).toBe('visible');
  expect(levels().map((b) => b.innerText)).toEqual([
    'Level 2',
    'Level 1',
    'Ground',
    'Car park',
    'Outside',
  ]);
});

it('brings the building’s heading into sight with the button when both fit', async () => {
  await page.viewport(844, 390);
  await open('&level=outside');
  await revealed('Courtyard');
  for (const [label, heading] of [
    ['Level 1, West Building', 'West Building'],
    ['Level 2, East Building', 'East Building'],
  ] as const) {
    const button = levels().find((b) => b.getAttribute('aria-label')?.startsWith(label));
    if (!button) throw new Error('no ' + label);
    button.click();
    await revealed(label);
    const title = [...picker().querySelectorAll('h4')].find((h) => h.textContent === heading);
    if (!title) throw new Error('no ' + heading);
    await vi.waitFor(() => {
      inPicker(title);
    });
  }
});

it('groups by heading inside Level and names every short button, including Other levels', async () => {
  await page.viewport(390, 844);
  await open();
  expect(picker()).toHaveAccessibleName('Level');
  expect(picker().getAttribute('role')).toBe('group');
  expect(groups()).toHaveLength(3);
  const headings = [...picker().querySelectorAll('h4')];
  expect(headings.map((h) => h.textContent)).toEqual(['East Building', 'West Building']);
  for (const [index, group] of groups().entries()) {
    const heading = headings[index];
    expect(group).toHaveAccessibleName(heading?.textContent ?? 'Other levels');
    if (heading) {
      expect(heading.checkVisibility()).toBe(true);
      expect(group.firstElementChild).toBe(heading);
      expect(byId(group.getAttribute('aria-labelledby') ?? '')).toBe(heading);
    } else expect(group.textContent).not.toContain('Other levels');
  }
  expect(
    groups().map((group) =>
      [...group.querySelectorAll('.level-hint')].map((hint) => hint.textContent),
    ),
  ).toEqual([['R', 'L2', 'L1', 'G'], ['L1', 'G'], ['Out']]);
  const names = [
    'Roof deck, East Building',
    'Level 2, East Building',
    'Level 1, East Building',
    'Ground, East Building',
    'Level 1, West Building',
    'Ground, West Building',
    'Courtyard',
  ];
  for (const [index, button] of levels().entries()) {
    const hint = button.querySelector('.level-hint');
    const name = names[index];
    if (!hint || !name) throw new Error('missing level or short name');
    expect(hint).toBeVisible();
    expect(button).toHaveAccessibleName(new RegExp(name));
    expect(button).toHaveAccessibleName(new RegExp(hint.textContent));
    expect(button.getAttribute('aria-pressed')).toBe(index === 3 ? 'true' : 'false');
  }
  const west = levels()[4];
  if (!west) throw new Error('no West Level 1');
  await page.elementLocator(west).click();
  expect(selected()).toEqual([west]);
  expect(byId('level-shown').textContent).toBe('Showing: Level 1, West Building (L1)');
});

it('keeps equal headings separate and treats the map’s words as text', async () => {
  await page.viewport(390, 844);
  const map = twoBuildings();
  for (const { properties } of map.buildings.features) properties.name = '<b>Hall</b>';
  await open('', linkFor(map));
  expect(picker().querySelector('b')).toBeNull();
  expect(groups().map((g) => g.querySelector('h4')?.textContent)).toEqual([
    '<b>Hall</b>',
    '<b>Hall</b>',
    undefined,
  ]);
  expect(levels()[3]).toHaveAccessibleName(/Ground, <b>Hall<\/b> \(G\) \(east-g\)/);
  expect(levels()[5]).toHaveAccessibleName(/Ground, <b>Hall<\/b> \(G\) \(west-g\)/);
});

it('shows the building in the place search, step lines and each Toilets stop', async () => {
  await page.viewport(390, 844);
  await open('&from=east-2-office&to=east-1-toilet');
  expect(byId('steps').querySelector('.step-meta')?.textContent).toContain(
    'Level 2, East Building',
  );
  byId('add-stop').click();
  await page.getByRole('searchbox').fill('Toilets');
  await page.getByRole('button', { name: 'Toilets Level 1, West Building', exact: true }).click();
  expect(
    [...byId('stops').querySelectorAll('.trip-detail')].map((line) => line.textContent),
  ).toEqual(['Level 1, East Building', 'Level 1, West Building']);
});

it('lays out wide rows under their buildings and expands only names repeated in one group', async () => {
  await page.viewport(1280, 800);
  const map = twoBuildings();
  for (const { properties } of map.levels.features)
    if (properties.ref === 'east-1') properties.name = 'Ground';
  for (const { properties } of map.buildings.features)
    if (properties.ref === 'east') properties.name = null;
  await open('', linkFor(map));
  expect(groups().map((group) => group.querySelector('h4')?.textContent)).toEqual([
    'Unnamed building',
    'West Building',
    undefined,
  ]);
  expect(levels().map((b) => b.innerText)).toEqual([
    'Roof deck',
    'Level 2',
    'Ground, Unnamed building (L1)',
    'Ground, Unnamed building (G)',
    'Level 1',
    'Ground',
    'Courtyard',
  ]);
  expect(levels()[1]).toHaveAccessibleName(/Level 2, Unnamed building/);
  for (const [n, group] of groups().entries()) {
    const heading = group.querySelector('h4');
    if (heading) {
      const [first, second] = group.querySelectorAll('button');
      if (!first || !second) throw new Error('missing row');
      expect(box(heading).bottom).toBeLessThanOrEqual(box(first).top);
      expect(box(second).top).toBe(box(first).top);
    }
    const previous = groups()[n - 1];
    if (previous) expect(box(group).top).toBeGreaterThanOrEqual(box(previous).bottom);
  }
});

/** 15 levels in East, 14 in West and the courtyard. Names differ only at the end. */
function towers(long = false) {
  const map = twoBuildings();
  for (const [building, count] of [
    ['east', 15],
    ['west', 14],
  ] as const) {
    const base = map.levels.features.find((f) => f.properties.building === building);
    if (!base) throw new Error('missing floor');
    for (let n = building === 'east' ? 4 : 2; n < count; ++n) {
      map.levels.features.push({
        ...base,
        properties: {
          ...base.properties,
          ordinal: n,
          ref: building + '-' + n,
          name: 'Level ' + n,
          short_name: 'L' + n,
        },
      });
    }
  }
  if (long) {
    for (const layer of [map.buildings, map.levels])
      for (const { properties } of layer.features)
        properties.name = properties.ref.padStart(120, 'W');
    for (const { properties } of map.levels.features)
      if (properties.ref === 'east-14') properties.short_name = 'WWWWWWWW';
  }
  return linkFor(map);
}

function inPicker(button: Element) {
  expect(box(button).top).toBeGreaterThanOrEqual(box(picker()).top - 1);
  expect(box(button).bottom).toBeLessThanOrEqual(box(picker()).bottom + 1);
}

async function revealed(label: string) {
  await vi.waitFor(() => {
    expect(selected()).toHaveLength(1);
    const [button] = selected();
    expect(button).toHaveAccessibleName(new RegExp(label));
    if (button) inPicker(button);
  });
}

it('reveals the opening floor and GPS, leaving a visitor’s scroll alone on a redraw', async () => {
  await page.viewport(390, 844);
  await open('', towers());
  await revealed('Ground, East Building');
  expect(picker().scrollTop).toBeGreaterThan(0);
  expect(scrollY).toBe(0);
  picker().scrollTop = 0;
  const mode = document.querySelector<HTMLInputElement>('input[value="step_free"]');
  if (!mode) throw new Error('no step-free mode');
  mode.click();
  await frame();
  expect(picker().scrollTop).toBe(0);
  // The change to the tag proves the page has run its one-second redraw.
  offline();
  await vi.waitFor(() => expect(byId('offline-tag').hidden).toBe(false), 3000);
  await frame();
  expect(picker().scrollTop).toBe(0);
  byId('locate').focus({ preventScroll: true });
  const before = scrollY;
  byId('locate').click();
  await revealed('Courtyard');
  expect(document.activeElement).toBe(byId('locate'));
  expect(scrollY).toBe(before);
});

it('reveals a shared level, a step and a new route without moving the page or focus', async () => {
  await page.viewport(320, 568);
  await open('&from=east-2-office&to=west-1-toilet&level=outside', towers());
  await revealed('Courtyard');
  expect(scrollY).toBe(0);
  const step = document.querySelector<HTMLButtonElement>('.step-button');
  if (!step) throw new Error('no step');
  step.focus();
  const before = scrollY;
  expect(before).toBeGreaterThan(0);
  await userEvent.keyboard('{Enter}');
  await revealed('Level 2, East Building');
  expect(scrollY).toBe(before);
  expect(document.activeElement).toBe(step);
  const swap = byId('swap');
  swap.focus();
  const top = scrollY;
  await userEvent.keyboard('{Enter}');
  await revealed('Level 1, West Building');
  expect(scrollY).toBe(top);
  expect(document.activeElement).toBe(swap);
});

it.each(
  (
    [
      [390, 844],
      [844, 390],
      [320, 568],
      [1280, 800],
    ] as const
  ).flatMap(([w, h]) => [100, 125].map((text) => [w, h, text] as const)),
)('fits 30 long names at %i by %i with %i per cent text in wide letters', async (w, h, text) => {
  await page.viewport(w, h);
  document.documentElement.style.fontSize = text + '%';
  document.body.style.fontFamily = "Verdana, 'DejaVu Sans', sans-serif";
  offline();
  await open('', towers(true));
  await frame();
  const list = picker();
  const map = box(byId('map'));
  expect(levels()).toHaveLength(30);
  const [pressed] = selected();
  if (!pressed) throw new Error('no opening level');
  inPicker(pressed);
  expect(box(list).top).toBeGreaterThanOrEqual(map.top);
  expect(box(list).bottom).toBeLessThanOrEqual(map.bottom);
  expect(box(list).right).toBeLessThanOrEqual(map.right);
  expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
  expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth);
  expect(document.documentElement.scrollWidth).toBe(w);
  const headings = [...list.querySelectorAll('h4')];
  expect(headings).toHaveLength(2);
  for (const node of [...headings, ...levels()]) {
    expect(node.scrollWidth).toBeLessThanOrEqual(node.clientWidth + 1);
    expect(node.scrollHeight).toBeLessThanOrEqual(node.clientHeight + 1);
  }
  for (const heading of headings) {
    expect(heading.textContent).toHaveLength(120);
    expect(getComputedStyle(heading).textOverflow).not.toBe('ellipsis');
    expect(heading.offsetHeight).toBeGreaterThan(40);
  }
  if (w === 1280) {
    expect(box(list).height).toBeLessThanOrEqual(0.61 * map.height);
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    expect(box(list).width).toBeLessThanOrEqual(32 * rem + 1);
    expect(box(list).bottom).toBeLessThanOrEqual(box(byId('offline-note')).top);
  } else {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    for (const heading of headings) expect(box(heading).width).toBeLessThanOrEqual(6.5 * rem + 1);
    expect(box(list).bottom).toBeLessThanOrEqual(box(byId('sheet')).top);
    const tag = box(byId('offline-tag'));
    if (w === 320 && text === 125) expect(tag.right).toBeLessThanOrEqual(0);
    else {
      expect(tag.left).toBeGreaterThanOrEqual(box(list).right);
      expect(tag.right).toBeLessThanOrEqual(map.right);
    }
    let previous = box(list).top - list.scrollTop;
    for (const [n, b] of levels().entries()) {
      expect(box(b).top).toBeGreaterThanOrEqual(previous);
      previous = box(b).bottom;
      if (n > 0) {
        expect(box(b).width).toBeLessThan(5 * rem);
      }
      expect(box(b).height).toBeGreaterThanOrEqual(44);
      const name = b.querySelector('.level-name');
      if (!name) throw new Error('no name');
      expect(box(name).top).toBeGreaterThanOrEqual(box(b).top - 1);
      expect(box(name).bottom).toBeLessThanOrEqual(box(b).bottom + 1);
    }
    window.scrollTo(0, document.documentElement.scrollHeight);
    expect(document.documentElement.scrollHeight).toBeLessThanOrEqual(
      Math.ceil(box(byId('offline-note')).bottom + scrollY),
    );
  }
  list.scrollTop = list.scrollHeight;
  const last = levels().at(-1);
  if (!last) throw new Error('no last button');
  inPicker(last);
  window.scrollTo(0, box(list).top + scrollY - 12);
  const { left, top, width, height } = box(last);
  expect(document.elementFromPoint(left + width / 2, top + height / 2)?.closest('button')).toBe(
    last,
  );
});

it.each([
  [390, 844, 100, false],
  [320, 568, 100, false],
  [390, 844, 125, true],
  [320, 568, 100, true],
] as const)(
  'keeps both ends clear of the list at %i by %i, text %i per cent, wide and offline %s',
  async (w, h, text, wide) => {
    await page.viewport(w, h);
    if (wide) {
      document.documentElement.style.fontSize = text + '%';
      document.body.style.fontFamily = "Verdana, 'DejaVu Sans', sans-serif";
      offline();
    }
    const map = await openCentre(
      '&from=east-g-entrance&to=east-g-library',
      {},
      linkFor(twoBuildings()),
    );
    await mapAtRest(map);
    const extent = box(byId('map'));
    for (const selector of ['.is-start', '.is-destination', '.map-pin']) {
      const end = document.querySelector('#map ' + selector + ':not([hidden])');
      if (!end) throw new Error('missing ' + selector);
      const rect = box(end);
      expect(rect.width).toBeGreaterThan(0);
      expect(rect.left).toBeGreaterThanOrEqual(box(picker()).right);
      expect(rect.right).toBeLessThanOrEqual(extent.right);
      expect(rect.top).toBeGreaterThanOrEqual(extent.top);
      if (wide) expect(rect.top).toBeGreaterThanOrEqual(box(byId('offline-tag')).bottom);
      expect(rect.bottom).toBeLessThanOrEqual(
        Math.min(innerHeight, extent.bottom, box(byId('sheet')).top, box(byId('actions')).top),
      );
    }
  },
);
