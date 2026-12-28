// Emergency places on the phone page (plan step 5.5, record 14.45), with a real DOM: the pickers of
// a map without one are what they were, and what a visitor finds and presses on a map with some.
import { afterEach, describe, expect, it, vi } from 'vitest';
import centreText from '../test-site/shopping-centre.json?raw';
import yardText from '../test-site/yard.json?raw';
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
const yard = (): SiteFiles => ({ kind: 'v2', document: parsed(yardText) });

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
    // Changed since: the phone changes no word typed in the search box, and the words that say what
    // to search by are over the box, not in it (CMS-243).
    for (const box of document.querySelectorAll<HTMLInputElement>('.picker-search')) {
      box.removeAttribute('autocorrect');
      box.placeholder = 'Search by name or code';
    }
    for (const label of document.querySelectorAll('.search-label'))
      label.className = 'visually-hidden';
    expect(await digest(written(picker('start')) + written(picker('destination')))).toBe(before);
  });
});

describe('a visitor who looks for a defibrillator or first aid', () => {
  const shown = (el: Element | null): boolean => el !== null && !(el as HTMLElement).hidden;
  const text = (id: string): string => document.getElementById(id)?.textContent ?? '';
  const press = (kind: string): void =>
    document.querySelector<HTMLButtonElement>(`[data-nearest="${kind}"]`)?.click();
  const choose = (which: 'start' | 'destination', words: string): void => {
    const box = picker(which).querySelector<HTMLInputElement>('input[type="search"]');
    if (box === null) throw new Error('no search');
    box.value = words;
    box.dispatchEvent(new Event('input'));
    picker(which)
      .querySelector<HTMLButtonElement>('.search-field ~ .place-list button.place[data-ref]')
      ?.click();
  };

  it('finds them first, under a plain heading, with what to do in an emergency', async () => {
    await open(centre(true));
    const block = picker('destination').querySelector('.emergency');
    expect(block?.querySelector('h3')?.textContent).toBe('Emergency and first aid');
    expect(block?.textContent).toContain('In an emergency, call 000. This map may be out of date.');
    await vi.waitFor(() => {
      expect(
        [...(block?.querySelectorAll('li .place-name') ?? [])].map((el) => el.textContent),
      ).toEqual(['Defibrillator (AED)', 'First Aid']);
    });
    // Before every category and every other group, and in no other.
    const headings = [...picker('destination').querySelectorAll('h3, summary')].map(
      (el) => el.textContent,
    );
    expect(headings.slice(0, 3)).toEqual([
      'Emergency and first aid',
      'On this map (2)',
      'Or browse by type',
    ]);
    expect(headings.filter((words) => /emergency/i.test(words))).toHaveLength(1);
    // Where are you: the same group first, with nothing to press for the nearest.
    expect(picker('start').querySelector('summary')?.textContent).toBe(
      'Emergency and first aid (2)',
    );
    expect(picker('start').querySelector('[data-nearest]')).toBeNull();
  });

  it('gets the way to the nearest with one press, once the page knows where they are', async () => {
    await open(centre(true));
    press('aed');
    // Asked for where they are, and nothing else.
    expect(shown(picker('start'))).toBe(true);
    expect(text('destination-name')).toBe('Nearest defibrillator');
    choose('start', 'Information Desk');
    expect(text('status')).toBe('Nearest defibrillator: Defibrillator (AED)');
    expect(text('emergency-call')).toBe('In an emergency, call 000.');
    expect(document.querySelectorAll('#steps .step').length).toBeGreaterThan(0);
    // From here on it is one press: the start is known.
    document.getElementById('destination-field')?.click();
    press('first_aid');
    expect(text('status')).toBe('Nearest first aid: First Aid');
    expect(shown(picker('destination'))).toBe(false);
  });

  it('finds the defibrillator by "defib", and is told to call 000 on the way to it', async () => {
    await open(centre(true));
    choose('start', 'Information Desk');
    choose('destination', 'defib');
    expect(text('status')).toBe('Route to Defibrillator (AED)');
    expect(shown(document.getElementById('emergency-call'))).toBe(true);
    document.getElementById('destination-field')?.click();
    choose('destination', 'Teal');
    expect(shown(document.getElementById('emergency-call'))).toBe(false);
  });
});
