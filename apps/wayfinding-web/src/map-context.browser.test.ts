// The map after the browser has dropped its drawing (the WebGL context is lost, as with a phone put
// away) and given it back, in headless Chromium: it has the colours of the scheme as it then is.
import { Map as MapLibreMap } from 'maplibre-gl';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { commands } from 'vitest/browser';
import type {} from './a11y.test-support.ts';
import demoText from '../dev-map-v2/shopping-centre.json?raw';
import { startWhole, stopPagesAfterEach } from './app.test-support.ts';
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
async function open() {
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
    { createMapView },
  );
  await vi.waitFor(() => expect(made).toHaveBeenCalled(), 15_000);
  const map = made.mock.contexts[0] as MapLibreMap;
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

it(
  'is drawn in the dark colours, on the level then chosen, when both changed while it was lost',
  { timeout: 60_000 },
  async () => {
    const { map, areasOf } = await open();
    expect(painted(map)).toEqual(layerPaint('light'));
    const lose = map.getCanvas().getContext('webgl2')?.getExtension('WEBGL_lose_context');
    if (!lose) throw new Error('this browser cannot lose a context on purpose');
    const lost = map.once('webglcontextlost');
    lose.loseContext();
    await lost;

    await commands.emulateColorScheme('dark');
    [...document.querySelectorAll<HTMLElement>('.level')]
      .find((level) => level.textContent.includes('Level 2'))
      ?.click();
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
