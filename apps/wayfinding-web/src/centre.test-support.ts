// The phone page with the invented shopping centre and its map, for tests in the component project.
import { Map as MapLibreMap } from 'maplibre-gl';
import { expect, vi } from 'vitest';
import { page } from 'vitest/browser';
import demoText from '../dev-map-v2/shopping-centre.json?raw';
import { startWhole } from './app.test-support.ts';
import type { AppDependencies } from './app.ts';
import { parseFragment } from './core/fragment.ts';
import { checkSite } from './core/site.ts';
import type { LinkLoad } from './platform/page-source.ts';
import { createMapView } from './ui/map-view.ts';

/** The centre checked, as it is or with places of other kinds. */
export function centreWith(kinds: Readonly<Record<string, string>> = {}) {
  const document = JSON.parse(demoText) as {
    places: { features: { properties: { name: string; kind: string } }[] };
  };
  for (const { properties } of document.places.features)
    properties.kind = kinds[properties.name] ?? properties.kind;
  const result = checkSite({ kind: 'v2', document });
  if (!result.ok) throw new Error('dev-map-v2/shopping-centre.json no longer passes the checker');
  return result.checked;
}
export const checked = centreWith();

export const placeCalled = (name: string) => {
  const found = checked.map.places.features.find(({ properties }) => properties.name === name);
  if (found === undefined) throw new Error(`the demo map has no place called ${name}`);
  return found;
};
export const refOf = (name: string): string => placeCalled(name).properties.ref;

export const LINK: LinkLoad = {
  kind: 'link',
  publicTitle: 'Invented Centre',
  startRef: null,
  closures: [],
  clockOffsetMs: 0,
  checked,
  warnings: [],
};

export const byId = (id: string): HTMLElement => {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`no #${id}`);
  return found;
};

/** The page opened through a link with these values, once its map is drawn, its canvas as well. */
export async function openCentre(
  values = '',
  overrides: Partial<AppDependencies> = {},
  load: LinkLoad = LINK,
): Promise<MapLibreMap> {
  const link = parseFragment(`#t=${'A'.repeat(43)}${values}`);
  const made = vi.spyOn(MapLibreMap.prototype, 'addControl');
  startWhole(load, { link, createMapView, ...overrides });
  await vi.waitFor(() => {
    expect((made.mock.contexts[0] as MapLibreMap | undefined)?.loaded()).toBe(true);
  }, 15_000);
  const map = made.mock.contexts[0] as MapLibreMap;
  made.mockRestore();
  await vi.waitFor(() => {
    expect(document.querySelector('.maplibregl-marker:not([hidden])')).not.toBeNull();
  }, 15_000);
  return map;
}

/** Once the map has not moved for half a second in which the page was drawn. */
export async function mapAtRest(map: MapLibreMap): Promise<void> {
  let [last, since, frames] = ['', performance.now(), 0];
  let frame = requestAnimationFrame(function drawn() {
    frames += 1;
    frame = requestAnimationFrame(drawn);
  });
  await vi
    .waitFor(() => {
      const now = `${map.getZoom()} ${map.getCenter().toString()}`;
      if (now !== last) [last, since, frames] = [now, performance.now(), 0];
      expect(performance.now() - since).toBeGreaterThan(500);
      expect(frames).toBeGreaterThan(5);
    }, 10_000)
    .finally(() => cancelAnimationFrame(frame));
}

/** What is drawn in the frame as it is now, or in a part of the window, as pixels. */
export async function drawn(part?: DOMRect): Promise<ImageData> {
  const base64 = await page.screenshot({ element: document.documentElement, save: false });
  const bytes = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0));
  const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  const box = part ?? new DOMRect(0, 0, image.width, image.height);
  const canvas = new OffscreenCanvas(box.width, box.height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context === null) throw new Error('no 2D context');
  // The picture is of the whole page, however far it is scrolled.
  context.drawImage(image, -box.left - scrollX, -box.top - scrollY);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

/** Opens the stop picker and chooses a place by name. */
export function addStop(name: string): void {
  byId('add-stop').click();
  const input = byId('stop-search') as HTMLInputElement;
  input.value = name;
  input.dispatchEvent(new Event('input'));
  const result = [...byId('stop-picker').querySelectorAll<HTMLButtonElement>('button.place')].find(
    (button) => button.querySelector('.place-name')?.textContent === name,
  );
  if (!result?.checkVisibility()) throw new Error(`no visible result for ${name}`);
  result.click();
}
