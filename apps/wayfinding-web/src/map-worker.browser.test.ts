// A poor signal: the page's script arrives and MapLibre's worker, a file of its own, does not.
// In a file of its own, as the worker's address is set once for all maps of a page.
import { setWorkerUrl } from 'maplibre-gl';
import { afterEach, expect, it, vi } from 'vitest';
import centreText from '../test-site/shopping-centre.json?raw';
import { startWhole } from './app.test-support.ts';
import { checkSite } from './core/site.ts';
import './styles.css';
import { createMapView } from './ui/map-view.ts';

afterEach(() => document.body.replaceChildren());

it('says that the map cannot be drawn, and shows the rest, when the map’s worker does not arrive', async () => {
  // After map-view.ts has set its own.
  setWorkerUrl(new URL('/no-such-worker.mjs', location.href).href);
  const checked = checkSite({ kind: 'v2', document: JSON.parse(centreText) as unknown });
  if (!checked.ok) throw new Error('test-site/shopping-centre.json no longer passes the checker');
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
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
  const message = () => document.getElementById('map-message');
  await vi.waitFor(() => {
    expect(message()?.textContent).toBe(
      'The map cannot be drawn. Choosing places, the steps and your position still work.',
    );
  }, 10_000);
  expect(document.getElementById('map')?.checkVisibility()).toBe(false);
  expect(document.querySelector('#destination-picker .picker')).not.toBeNull();
}, 30_000);
