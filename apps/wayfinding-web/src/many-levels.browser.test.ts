// The level buttons of a building with many levels, on the page as it is laid out, in headless
// Chromium: their list scrolls over a phone's map, and nothing of it reaches out of the map.
// In a file of its own, as ios.browser.test.ts says of layout tests.
import { expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import demoText from '../dev-map-v2/shopping-centre.json?raw';
import { startWhole, stopPagesAfterEach } from './app.test-support.ts';
import { checkSite } from './core/site.ts';
import './styles.css';

stopPagesAfterEach();

interface Levels {
  readonly levels: { features: { id?: unknown; properties: { ref: string } }[] };
}

/** The demo centre with levels of the same outline on top of its own, 30 in all. */
const tower = (): unknown => {
  const map = JSON.parse(demoText) as Levels;
  const top = map.levels.features.find(({ properties }) => properties.ref === 'l2');
  if (top === undefined) throw new Error('the demo map has no level l2');
  for (let n = 3; map.levels.features.length < 30; n += 1) {
    const more = structuredClone(top);
    Object.assign(more.properties, {
      ref: `l${n}`,
      ordinal: n,
      name: `Level ${n}`,
      short_name: `L${n}`,
    });
    map.levels.features.push(more);
  }
  return map;
};

it.each([
  [390, 844],
  [844, 390],
])('keeps the names of 30 levels with their buttons, at %i by %i', async (w, h) => {
  await page.viewport(w, h);
  const checked = checkSite({ kind: 'v2', document: tower() });
  if (!checked.ok) throw new Error(`the map does not pass the checker: ${JSON.stringify(checked)}`);
  startWhole(
    {
      kind: 'link',
      publicTitle: 'Invented Tower',
      startRef: null,
      closures: [],
      clockOffsetMs: 0,
      checked: checked.checked,
      warnings: [],
    },
    {
      createMapView: () => ({
        show: vi.fn(),
        recentre: vi.fn(),
        focusStep: vi.fn(),
        setChoosable: vi.fn(),
      }),
    },
  );
  await vi.waitFor(() => expect(document.querySelectorAll('.level')).toHaveLength(30));

  // The page ends where its last part does: the two buttons at the foot.
  const foot = document.getElementById('actions');
  window.scrollTo(0, document.documentElement.scrollHeight);
  const end = (foot?.getBoundingClientRect().bottom ?? 0) + window.scrollY;
  expect(document.documentElement.scrollHeight).toBeLessThanOrEqual(Math.ceil(end));

  const list = document.getElementById('level-picker');
  if (list === null) throw new Error('no list of levels');
  list.scrollTop = list.scrollHeight;
  expect(list.scrollTop).toBeGreaterThan(0);
  for (const level of document.querySelectorAll('.level')) {
    const button = level.getBoundingClientRect();
    const name = level.querySelector('.level-name')?.getBoundingClientRect();
    if (name === undefined) throw new Error('a level button with no name');
    expect(name.top, level.textContent).toBeGreaterThanOrEqual(button.top - 1);
    expect(name.bottom, level.textContent).toBeLessThanOrEqual(button.bottom + 1);
  }
});
