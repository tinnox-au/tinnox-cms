// The walking route with both controls, at the sizes of share.browser.test.ts and
// keyboard.browser.test.ts. The ordinary layout tests have no voice.
import { afterEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { stopPagesAfterEach } from './app.test-support.ts';
import { byId, mapAtRest, openCentre, refOf } from './centre.test-support.ts';
import { inSight, nameOf, stops } from './focus.test-support.ts';
import { silentSpeech } from './speech.test-support.ts';
import './styles.css';

stopPagesAfterEach();
afterEach(() => {
  document.documentElement.removeAttribute('style');
  document.body.removeAttribute('style');
  Reflect.deleteProperty(navigator, 'onLine');
});

const route = `&from=${refOf('Ashgrove Department Store')}&to=${refOf('Corvid Electronics Superstore')}`;
const button = () => byId('read-aloud');
const labels = ['Read aloud', 'Stop reading'];

function checkRow(label: string) {
  expect(button().textContent).toBe(label);
  const panel = byId('steps-panel').getBoundingClientRect();
  let previous = byId('route-summary').getBoundingClientRect();
  for (const control of [byId('share'), button()]) {
    const box = control.getBoundingClientRect();
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    expect(box.left).toBeGreaterThanOrEqual(panel.left - 1);
    expect(box.right).toBeLessThanOrEqual(panel.right + 1);
    expect(box.left >= previous.right || box.top >= previous.bottom).toBe(true);
    expect(control.scrollWidth).toBeLessThanOrEqual(control.clientWidth + 1);
    previous = box;
  }
  expect(document.documentElement.scrollWidth).toBe(document.documentElement.clientWidth);
}

describe('Share this route and Read aloud on foot', { timeout: 60_000 }, () => {
  it.each([
    [320, 568, 200],
    [390, 844, 100],
    [820, 1180, 100],
    [1180, 820, 100],
    [320, 640, 100],
    [1280, 800, 100],
  ])(
    'keeps both buttons whole and usable by keyboard at %i × %i, text at %i per cent',
    async (w, h, text) => {
      await page.viewport(w, h);
      document.documentElement.style.setProperty('font-size', `${text}%`);
      const speech = silentSpeech();
      await mapAtRest(await openCentre(route, { speech }));
      byId('share').focus();
      await userEvent.keyboard('{Tab}');
      for (const label of labels) {
        checkRow(label);
        expect(document.activeElement).toBe(button());
        expect(inSight(button())).toBe(true);
        expect(button().matches(':focus-visible')).toBe(true);
        await userEvent.keyboard(label === 'Read aloud' ? '{Enter}' : ' ');
      }
      expect(speech.speak).toHaveBeenCalledOnce();
      expect(speech.cancel).toHaveBeenCalledOnce();
      expect(button().textContent).toBe('Read aloud');
    },
  );

  it.each([
    [1280, 800, '200%'],
    [1366, 768, '150%'],
    [1280, 800, '22px'],
    [914, 571, '100%'],
    [1280, 800, '100%', 'wide spacing'],
    [932, 430, '100%'],
  ] as const)(
    'keeps every Tab stop in sight at %i × %i, %s',
    async (w, h, text, spacing?: string) => {
      await page.viewport(w, h);
      document.documentElement.style.setProperty('font-size', text);
      if (spacing) {
        document.body.style.setProperty('line-height', '1.5');
        document.body.style.setProperty('letter-spacing', '0.12em');
        document.body.style.setProperty('word-spacing', '0.16em');
      }
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
      await mapAtRest(await openCentre(route, { speech: silentSpeech() }));
      expect(document.querySelectorAll('.step-button').length).toBeGreaterThan(3);
      for (const label of labels) {
        checkRow(label);
        const hidden: string[] = [];
        const visited: HTMLElement[] = [];
        await stops((stop) => {
          visited.push(stop);
          if (!inSight(stop)) hidden.push(nameOf(stop));
        });
        expect(hidden).toEqual([]);
        expect(visited.length).toBeGreaterThan(14);
        expect(visited).toContain(button());
        expect(byId('actions').getBoundingClientRect().top).toBeGreaterThanOrEqual(
          byId('sheet').getBoundingClientRect().bottom - 1,
        );
        for (const y of [0, document.documentElement.scrollHeight]) {
          window.scrollTo(0, y);
          const map = byId('map').getBoundingClientRect();
          expect(map.top).toBeLessThanOrEqual(0);
          expect(map.bottom).toBeGreaterThanOrEqual(innerHeight - 1);
          const note = byId('offline-note').getBoundingClientRect();
          expect(note.height).toBeGreaterThan(0);
          expect(note.top).toBeGreaterThan(0);
          expect(note.bottom).toBeLessThan(innerHeight);
        }
        button().click();
      }
    },
  );

  it.each([
    [1024, 768],
    [1280, 800],
    [1920, 1080],
  ])('fits the screen at %i × %i in ordinary and wide letters', async (w, h) => {
    await page.viewport(w, h);
    await openCentre(route, { speech: silentSpeech() });
    for (const font of ['', "Verdana, 'DejaVu Sans', sans-serif"]) {
      document.body.style.setProperty('font-family', font);
      for (const label of labels) {
        checkRow(label);
        expect(document.documentElement.scrollHeight).toBe(h);
        expect(byId('actions').getBoundingClientRect().bottom).toBe(h);
        button().click();
      }
    }
  });
});
