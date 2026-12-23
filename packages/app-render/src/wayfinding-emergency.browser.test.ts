// Emergency places on a wayfinding screen and a touch kiosk as Chromium draws them (plan step
// 5.5, record 14.45). Runs in the component project, in headless Chromium.
import type { WayfindingScreenView } from '@tinnox/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWayfinding } from './wayfinding.ts';
import centre from './wayfinding-kiosk.shopping-centre.json';

const pointsOf = (text: string) =>
  text.split(' ').map((pair) => {
    const [x, y] = pair.split(',').map(Number);
    return [x ?? NaN, y ?? NaN] as const;
  });
const at = (text: string) => pointsOf(text)[0] ?? ([NaN, NaN] as const);
const EMERGENCY = ['aed', 'first_aid', 'assembly_point'];

/** The repository's invented shopping centre, with its emergency places or without them. */
function centreView(emergency: boolean, facingDegrees = 0): WayfindingScreenView {
  return {
    facingDegrees,
    here: { ...centre.here, at: at(centre.here.at) },
    levels: centre.levels.map((level) => ({
      ...level,
      outline: level.outline.map(pointsOf),
      areas: [],
      paths: [],
      places: level.places
        .map((place) => {
          const [ref = '', kind = '', where = '', name = ''] = place.split('|');
          return { ref, name, kind: kind as 'shop', category: null, at: at(where) };
        })
        .filter((place) => emergency || !EMERGENCY.includes(place.kind)),
    })),
    directory: [],
    directoryNotListed: 0,
    code: null,
  };
}

const mounted: { dispose(): void; host: HTMLElement }[] = [];
afterEach(() => {
  for (const { dispose, host } of mounted.splice(0)) {
    dispose();
    host.remove();
  }
});

async function draw(view: WayfindingScreenView, width = 1920, height = 1080) {
  const host = document.createElement('div');
  host.style.setProperty('position', 'relative');
  host.style.setProperty('width', `${String(width)}px`);
  host.style.setProperty('height', `${String(height)}px`);
  document.body.append(host);
  const drawn = renderWayfinding({ ok: true, view }, { reducedMotion: true });
  host.append(drawn.element);
  mounted.push({ dispose: () => drawn.dispose(), host });
  await drawn.ready;
  return host;
}

const mapOf = (host: HTMLElement): SVGSVGElement => {
  const map = host.querySelector<SVGSVGElement>('svg[data-wayfinding="map"]');
  if (map === null) throw new Error('no map');
  return map;
};

async function digest(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 16);
}

describe('a map with no emergency place is drawn as it was', () => {
  // Of the map's SVG as the code drew it before plan step 5.5 (commit 2a0e13a3): the resting
  // map reckons its names' widths, so it is the same in every font.
  it.each([
    ['landscape', 0, 1920, 1080, '25eab0ff0fd1eb6d'],
    ['landscape, turned', 180, 1920, 1080, 'a6bb8cb32a53cdd6'],
    ['portrait', 0, 1080, 1920, 'c3fe36c981bd6175'],
  ])('%s', async (_name, facing, width, height, drawn) => {
    expect(
      await digest(mapOf(await draw(centreView(false, facing), width, height)).innerHTML),
    ).toBe(drawn);
  });
});
