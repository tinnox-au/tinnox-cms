// The map after the browser has dropped its drawing (the WebGL context is lost, as with a phone put
// away) and given it back, in headless Chromium: it has the colours of the scheme as it then is, and
// shows what the visitor asked for meanwhile.
import { Map as MapLibreMap } from 'maplibre-gl';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { commands, page } from 'vitest/browser';
import type {} from './a11y.test-support.ts';
import demoText from '../dev-map-v2/shopping-centre.json?raw';
import { startWhole, stopPagesAfterEach } from './app.test-support.ts';
import { parseFragment } from './core/fragment.ts';
import { layerPaint, levelFeatures } from './core/map-style.ts';
import { checkSite } from './core/site.ts';
import './styles.css';
import { createMapView } from './ui/map-view.ts';

stopPagesAfterEach();
const errors: string[] = [];
const onError = (event: ErrorEvent) => {
  errors.push(event.message);
  // Judged here, and not a second time by the runner.
  event.preventDefault();
};
beforeEach(async () => {
  errors.length = 0;
  window.addEventListener('error', onError);
  await commands.emulateColorScheme('light');
});
afterEach(() => window.removeEventListener('error', onError));
afterAll(() => commands.emulateColorScheme(null));

/** The page with its map drawn, and MapLibre's own map, which the page keeps to itself. */
async function open(values = '') {
  const made = vi.spyOn(MapLibreMap.prototype, 'addControl');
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
    { link: parseFragment(`#t=${'A'.repeat(43)}${values}`), createMapView },
  );
  await vi.waitFor(() => expect(made).toHaveBeenCalled(), 15_000);
  const map = made.mock.contexts[0] as MapLibreMap;
  made.mockRestore();
  await vi.waitFor(() => expect(map.loaded()).toBe(true), 15_000);
  return { map, areasOf: (level: string) => levelFeatures(checked.checked.map, level).areas };
}

/** Every colour and width of the map's layers that the scheme decides, as the map has them. */
const painted = (map: MapLibreMap) =>
  Object.fromEntries(
    Object.entries(layerPaint('dark')).map(([layer, paint]) => [
      layer,
      Object.fromEntries(
        Object.keys(paint).map((name) => [name, map.getPaintProperty(layer, name as never)]),
      ),
    ]),
  );

/** The browser drops the map's drawing; what is returned gives it back. */
async function loseDrawing(map: MapLibreMap): Promise<WEBGL_lose_context> {
  const lose = map.getCanvas().getContext('webgl2')?.getExtension('WEBGL_lose_context');
  if (!lose) throw new Error('this browser cannot lose a context on purpose');
  const lost = map.once('webglcontextlost');
  lose.loseContext();
  await lost;
  return lose;
}

function showLevel(name: string): void {
  const level = [...document.querySelectorAll<HTMLElement>('.level')].find((one) =>
    one.textContent.includes(name),
  );
  if (level === undefined) throw new Error(`no level called ${name}`);
  level.click();
}

it(
  'is drawn in the dark colours, on the level then chosen, when both changed while it was lost',
  { timeout: 60_000 },
  async () => {
    const { map, areasOf } = await open();
    expect(painted(map)).toEqual(layerPaint('light'));
    const lose = await loseDrawing(map);

    await commands.emulateColorScheme('dark');
    showLevel('Level 2');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(errors).toEqual([]);

    const restored = map.once('webglcontextrestored');
    lose.restoreContext();
    await restored;
    await vi.waitFor(() => expect(painted(map)).toEqual(layerPaint('dark')), 10_000);
    // The level chosen meanwhile, not the one the map had when it was lost.
    await vi.waitFor(() =>
      expect(map.getStyle().sources['areas']).toMatchObject({ data: areasOf('l2') }),
    );
    expect(errors).toEqual([]);
  },
);

describe('what is asked of the map while its drawing is lost', { timeout: 60_000 }, () => {
  /** Where the map looks, once it has not moved for half a second in which the page was drawn. */
  const view = async (map: MapLibreMap) => {
    let [last, since, frames] = ['', performance.now(), 0];
    let frame = requestAnimationFrame(function drawn() {
      frames += 1;
      frame = requestAnimationFrame(drawn);
    });
    await vi
      .waitFor(() => {
        const { lng, lat } = map.getCenter();
        const now = [lng.toFixed(5), lat.toFixed(5), map.getZoom().toFixed(1)].join(' ');
        if (now !== last) [last, since, frames] = [now, performance.now(), 0];
        expect(performance.now() - since).toBeGreaterThan(500);
        expect(frames).toBeGreaterThan(5);
      }, 15_000)
      .finally(() => cancelAnimationFrame(frame));
    return last;
  };
  /** The last step, on the destination's level, which is not the start's. */
  const pressLastStep = () => {
    const step = [...document.querySelectorAll<HTMLElement>('.step-button')].at(-1);
    if (step === undefined) throw new Error('no steps');
    step.click();
  };
  const ASKED: readonly (readonly [string, () => unknown])[] = [
    ['the phone turned', () => page.viewport(844, 390)],
    ['a step pressed on another level', pressLastStep],
    [
      'a step pressed, then a level chosen',
      () => {
        pressLastStep();
        showLevel('Level 1');
      },
    ],
  ];

  it.each(ASKED)('is what the map shows when it is back: %s', async (_name, ask) => {
    const route = '&from=shop-g-s02&to=shop-l2-s05';
    // As it is with the drawing there all the time.
    await page.viewport(390, 844);
    const kept = await open(route);
    const before = await view(kept.map);
    await ask();
    const wanted = await view(kept.map);
    expect(wanted).not.toBe(before);

    document.body.replaceChildren();
    await page.viewport(390, 844);
    const { map } = await open(route);
    expect(await view(map)).toBe(before);
    const lose = await loseDrawing(map);
    await ask();
    await new Promise((resolve) => setTimeout(resolve, 200));
    const restored = map.once('webglcontextrestored');
    lose.restoreContext();
    await restored;
    await vi.waitFor(() => expect(map.loaded()).toBe(true), 15_000);
    expect(await view(map)).toBe(wanted);
    expect(errors).toEqual([]);
  });
});
