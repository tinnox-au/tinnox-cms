// The phone page by keyboard: what has the focus can be seen, at every size of text. axe judges a
// page at rest and does not move the focus (CMS-243). In a file of its own, as ios.browser.test.ts
// says of layout tests.
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import './a11y.test-support.ts';
import { stopPagesAfterEach } from './app.test-support.ts';
import { byId, drawn, mapAtRest, openCentre, refOf } from './centre.test-support.ts';
import { drive, inSight, nameOf, stops } from './focus.test-support.ts';
import './styles.css';

stopPagesAfterEach();
afterEach(() => {
  document.documentElement.removeAttribute('style');
  document.body.removeAttribute('style');
  Reflect.deleteProperty(navigator, 'onLine');
});

afterAll(() => commands.emulateColorScheme(null));

const WIDE_SPACING = { 'line-height': '1.5', 'letter-spacing': '0.12em', 'word-spacing': '0.16em' };

// Loading the map and its markers, waiting for it to settle and visiting each focus stop add up.
describe('a wide screen with larger text', { timeout: 60_000 }, () => {
  it.each([
    ['text twice as large', 1280, 800, '200%', {}, 'walk'],
    ['text half as large again, driving', 1366, 768, '150%', {}, 'vehicle'],
    ['a browser set to 22 px, driving', 1280, 800, '22px', {}, 'vehicle'],
    ['the page zoomed to 140 per cent, driving', 914, 571, '100%', {}, 'vehicle'],
    ['wider spacing, driving', 1280, 800, '100%', WIDE_SPACING, 'vehicle'],
    ['a phone on its side, driving', 932, 430, '100%', {}, 'vehicle'],
  ] as const)('shows all that takes the focus: %s', async (_what, w, h, text, spacing, mode) => {
    await page.viewport(w, h);
    document.documentElement.style.setProperty('font-size', text);
    for (const [name, value] of Object.entries(spacing))
      document.body.style.setProperty(name, value);
    const [from, to] =
      mode === 'walk'
        ? ['Ashgrove Department Store', 'Corvid Electronics Superstore']
        : ['Main Gate', 'Loading Dock'];
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    const map = await openCentre(`&from=${refOf(from)}&to=${refOf(to)}`);
    if (mode === 'vehicle') drive('4.2');
    expect(document.querySelectorAll('.step-button').length).toBeGreaterThan(3);
    await mapAtRest(map);
    const hidden: string[] = [];
    let count = 0;
    await stops((stop) => {
      count += 1;
      if (!inSight(stop)) hidden.push(nameOf(stop));
    });
    expect(hidden).toEqual([]);
    expect(count).toBeGreaterThan(14);
    // The page still reads in one order: the two buttons after the directions, never over them.
    expect(byId('actions').getBoundingClientRect().top).toBeGreaterThanOrEqual(
      byId('sheet').getBoundingClientRect().bottom - 1,
    );
    // The map is beside it all the way down, and the sentence for no internet stays in sight.
    for (const y of [0, document.documentElement.scrollHeight]) {
      window.scrollTo(0, y);
      const beside = byId('map').getBoundingClientRect();
      expect(beside.top).toBeLessThanOrEqual(0);
      expect(beside.bottom).toBeGreaterThanOrEqual(innerHeight - 1);
      const note = byId('offline-note').getBoundingClientRect();
      expect(note.height).toBeGreaterThan(0);
      expect(note.top).toBeGreaterThan(0);
      expect(note.bottom).toBeLessThan(innerHeight);
    }
  });

  it.each(
    [
      ['its own', ''],
      // As wide as a phone page's letters come: Verdana, and DejaVu Sans, which is its like on Linux.
      ['wide', "Verdana, 'DejaVu Sans', sans-serif"],
    ].flatMap(([name = '', font = '']) =>
      [
        [1024, 768],
        [1280, 800],
        [1920, 1080],
      ].map(([w = 0, h = 0]) => [w, h, name, font] as const),
    ),
  )(
    'leaves the page as tall as the screen at %i by %i with text as it is, in %s letters',
    async (w, h, _name, font) => {
      await page.viewport(w, h);
      document.body.style.setProperty('font-family', font);
      await openCentre(`&from=${refOf('Main Gate')}&to=${refOf('Loading Dock')}`);
      drive('4.2');
      expect(document.documentElement.scrollHeight).toBe(h);
      expect(byId('actions').getBoundingClientRect().bottom).toBe(h);
    },
  );
});

// Each case opens the map, waits for it to settle and takes three full-page pictures.
describe('the drawing of the map', { timeout: 60_000 }, () => {
  it.each([
    ['light', 390, 844],
    ['dark', 390, 844],
    ['light', 1280, 800],
    ['dark', 1280, 800],
  ] as const)(
    'shows a ring in two colours while it has the focus, in %s at %i by %i',
    async (scheme, w, h) => {
      await commands.emulateColorScheme(scheme);
      await page.viewport(w, h);
      const map = await openCentre();
      await mapAtRest(map);
      window.scrollTo(0, 0);
      document.querySelector<HTMLElement>('.level:last-child')?.focus({ preventScroll: true });
      const colours = scheme === 'light' ? ['#b35c00', '#ffffff'] : ['#ffb35c', '#171a21'];
      const counts = async () => {
        const { data } = await drawn(byId('map').getBoundingClientRect());
        return colours.map((colour) => {
          const [r, g, b] = [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16));
          let n = 0;
          for (let i = 0; i < data.length; i += 4)
            if (data[i] === r && data[i + 1] === g && data[i + 2] === b) n += 1;
          return n;
        });
      };
      const before = await counts();
      await userEvent.keyboard('{Tab}');
      expect(document.activeElement).toBe(map.getCanvas());
      const after = await counts();
      // Each of them along the map's four sides, but for what lies over the ring and rounding.
      const sides = 2 * (byId('map').clientWidth + byId('map').clientHeight);
      after.forEach((n, at) =>
        expect(n - (before[at] ?? 0), colours[at]).toBeGreaterThan(0.9 * sides),
      );
      // And not for a finger or a mouse.
      byId('start-field').focus();
      await userEvent.click(map.getCanvas(), { position: { x: w / 2, y: 20 } });
      const [focusColour] = await counts();
      expect(focusColour).toBeLessThan(sides / 10);
    },
  );
});

// The map has to settle on opening and again after each step choice.
describe('a step chosen with the keyboard', { timeout: 60_000 }, () => {
  it.each([
    [320, 640],
    [390, 844],
    [1280, 800],
  ])('stays in sight with the focus on it, at %i by %i', async (w, h) => {
    await page.viewport(w, h);
    const map = await openCentre(
      `&from=${refOf('Bright Pharmacy')}&to=${refOf('Tansy Tea House')}`,
    );
    await mapAtRest(map);
    const steps = [...document.querySelectorAll<HTMLElement>('.step-button')];
    expect(steps.length).toBeGreaterThan(5);
    for (const key of ['{Enter}', ' ']) {
      const step = steps[4] as HTMLElement;
      steps[3]?.focus();
      await userEvent.keyboard('{Tab}');
      expect(document.activeElement).toBe(step);
      await userEvent.keyboard(key);
      expect(step.getAttribute('aria-pressed')).toBe('true');
      await mapAtRest(map);
      expect(document.activeElement).toBe(step);
      expect(inSight(step), key).toBe(true);
    }
  });

  it('brings the map into view for a press with a finger or a mouse, as before', async () => {
    await page.viewport(390, 844);
    const map = await openCentre(
      `&from=${refOf('Bright Pharmacy')}&to=${refOf('Tansy Tea House')}`,
    );
    await mapAtRest(map);
    const step = document.querySelectorAll<HTMLElement>('.step-button')[4] as HTMLElement;
    step.scrollIntoView({ block: 'end' });
    expect(byId('map-panel').getBoundingClientRect().top).toBeLessThan(0);
    await userEvent.click(step);
    expect(byId('map-panel').getBoundingClientRect().top).toBeGreaterThan(-1);
  });
});
