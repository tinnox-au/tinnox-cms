// What a visitor notices on the page as it is laid out (plan record 14.51), with a real DOM: the
// page's own index.html and styles, in headless Chromium.
import { afterEach, describe, expect, it, vi } from 'vitest';
import centreText from '../test-site/shopping-centre.json?raw';
import { startWhole } from './app.test-support.ts';
import type { AppDependencies } from './app.ts';
import { parseFragment } from './core/fragment.ts';
import { checkSite } from './core/site.ts';
import type { LinkLoad } from './platform/page-source.ts';
import './styles.css';

const TOKEN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNO-_';

/** The shopping centre test site as a link opens it. */
const centre = (): LinkLoad => {
  const checked = checkSite({ kind: 'v2', document: JSON.parse(centreText) as unknown });
  if (!checked.ok) throw new Error('test-site/shopping-centre.json no longer passes the checker');
  return {
    kind: 'link',
    publicTitle: 'Invented Centre',
    startRef: null,
    closures: [],
    clockOffsetMs: 0,
    checked: checked.checked,
    warnings: [],
  };
};

const refOf = (name: string): string => {
  const found = centre().checked.map.places.features.find(
    ({ properties }) => properties.name === name,
  );
  if (found === undefined) throw new Error(`the test map has no place called ${name}`);
  return found.properties.ref;
};

/** The page opened through a link that names these, once the map is there. */
async function open(link: string, overrides: Partial<AppDependencies> = {}): Promise<void> {
  startWhole(centre(), { link: parseFragment(`#t=${TOKEN}${link}`), ...overrides });
  await vi.waitFor(() => {
    expect(document.querySelector('#destination-picker .picker')).not.toBeNull();
  });
}

const byId = (id: string): HTMLElement => {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`no #${id}`);
  return found;
};

/** Seen: laid out, and not hidden by a rule or an ancestor. */
const seen = (el: HTMLElement): boolean => el.checkVisibility() && el.getClientRects().length > 0;

afterEach(() => document.body.replaceChildren());

describe('a step-free route much longer than the way with steps', () => {
  const between = (a: string, b: string, stepFree: 0 | 1) =>
    `&from=${refOf(a)}&to=${refOf(b)}&step-free=${stepFree}`;

  it('shows both lengths: its own, and under it the way with steps', async () => {
    await open(between('Quill & Ink Stationery', 'Tansy Tea House', 1));
    expect(byId('summary-distance').textContent).toBe('138 m');
    expect(byId('summary-with-steps').textContent).toBe('With steps it is 26 m.');
    expect(seen(byId('summary-with-steps'))).toBe(true);
    expect(byId('status-detail').textContent).toBe(
      'From Quill & Ink Stationery. Avoiding steps makes this route much longer.',
    );
    // In the summary, which is not announced: the lengths change with every fix.
    expect(byId('summary-with-steps').closest('[aria-live]')).toBeNull();
  });

  it('shows no such line on the way with steps', async () => {
    await open(between('Quill & Ink Stationery', 'Tansy Tea House', 0));
    expect(byId('summary-distance').textContent).toBe('26 m');
    expect(seen(byId('summary-with-steps'))).toBe(false);
    expect(byId('summary-with-steps').textContent).toBe('');
  });
});
