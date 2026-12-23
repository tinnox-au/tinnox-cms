// Emergency places on the phone page (plan step 5.5, record 14.45), with a real DOM: the pickers of
// a map without one are what they were, and what a visitor finds and presses on a map with some.
import { afterEach, describe, expect, it, vi } from 'vitest';
import areas from '../dev-map/areas.geojson?raw';
import places from '../dev-map/places.geojson?raw';
import roads from '../dev-map/roads.geojson?raw';
import centreText from '../test-site/shopping-centre.json?raw';
import { start } from './app.test-support.ts';
import { checkSite, type SiteFiles } from './core/site.ts';
import type { LinkLoad } from './platform/page-source.ts';

const parsed = (text: string): unknown => JSON.parse(text);
const EMERGENCY = ['aed', 'first_aid', 'assembly_point'];

interface Places {
  readonly places: { features: { readonly properties: { readonly kind: string } }[] };
}
/** The shopping centre test site, with its defibrillator and first aid or without them. */
const centre = (emergency: boolean): SiteFiles => {
  const document = parsed(centreText) as Places;
  document.places.features = document.places.features.filter(
    ({ properties }) => emergency || !EMERGENCY.includes(properties.kind),
  );
  return { kind: 'v2', document };
};
const yard = (): SiteFiles => ({
  kind: 'v1',
  roads: parsed(roads),
  places: parsed(places),
  areas: parsed(areas),
});

/** The page opened through a link with this map, once its pickers are there. */
async function open(files: SiteFiles): Promise<void> {
  const checked = checkSite(files);
  if (!checked.ok) throw new Error('the test map no longer passes the checker');
  const load: LinkLoad = {
    kind: 'link',
    publicTitle: 'Invented Centre',
    startRef: null,
    closures: [],
    clockOffsetMs: 0,
    checked: checked.checked,
    warnings: [],
  };
  start(load, false);
  await vi.waitFor(() => {
    expect(document.querySelector('#destination-picker .picker')).not.toBeNull();
  });
}

const picker = (which: 'start' | 'destination'): HTMLElement => {
  const host = document.getElementById(`${which}-picker`);
  if (host === null) throw new Error('no picker');
  return host;
};

afterEach(() => document.body.replaceChildren());

/** What an element holds, as it is written. */
const written = (el: Element): string =>
  [...el.childNodes].map((node) => new XMLSerializer().serializeToString(node)).join('');

async function digest(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 16);
}

describe('a map with no emergency place has the pickers it had', () => {
  // Of both pickers' markup, every group open, as the code before plan step 5.5 made it (commit
  // 2a0e13a3).
  it.each([
    ['the shopping centre without its two', () => centre(false), '37ac169dd80fdc48'],
    ['the truck yard', yard, '84892b36c5a609d0'],
  ])('%s', async (_name, files, before) => {
    await open(files());
    const groups = [...document.querySelectorAll('details.category')];
    expect(groups.length).toBeGreaterThan(0);
    for (const group of groups) group.setAttribute('open', '');
    await vi.waitFor(() => {
      expect(groups.every((group) => group.querySelector('li') !== null)).toBe(true);
    });
    expect(await digest(written(picker('start')) + written(picker('destination')))).toBe(before);
  });
});
