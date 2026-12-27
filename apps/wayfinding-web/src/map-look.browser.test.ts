// What the map really draws, by its pixels (CMS-243). In a file of its own, as ios.browser.test.ts
// says of layout tests.
import { afterAll, describe, expect, it } from 'vitest';
import { commands, page } from 'vitest/browser';
import './a11y.test-support.ts';
import { stopPagesAfterEach } from './app.test-support.ts';
import { checked, drawn, mapAtRest, openCentre, placeCalled } from './centre.test-support.ts';
import { contrast } from './core/contrast.test-support.ts';
import { smallestAreaAt } from './core/geometry.ts';
import { NOT_A_SHOP, SHOP_DOOR_M } from './core/map-style.ts';
import './styles.css';

stopPagesAfterEach();
afterAll(() => commands.emulateColorScheme(null));

describe('the edge of a shop that can be tapped', () => {
  it.each([
    ['light', 'Bright Pharmacy'],
    ['dark', 'Bright Pharmacy'],
    ['dark', 'Greenway Market'],
  ] as const)(
    'stands out from the shop and from the floor at the scale the map opens at: %s, %s',
    async (scheme, name) => {
      await commands.emulateColorScheme(scheme);
      await page.viewport(390, 844);
      const map = await openCentre();
      await mapAtRest(map);
      const place = placeCalled(name);
      const shop = smallestAreaAt(
        checked.map,
        place.properties.level,
        place.geometry.coordinates,
        NOT_A_SHOP,
        SHOP_DOOR_M,
      );
      const ring = shop?.geometry.coordinates[0] ?? [];
      const from = map.getContainer().getBoundingClientRect();
      const corners = ring.map(([lon, lat]) => map.project([lon, lat]));
      const [xs, ys] = [corners.map(({ x }) => x), corners.map(({ y }) => y)];
      // Straight down over the edge to the corridor, which is above it, clear of any name on it.
      const x = Math.round(from.left + Math.max(...xs) - 4);
      const edge = Math.round(from.top + Math.min(...ys));
      expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(20);
      const { data } = await drawn(new DOMRect(x, edge - 8, 1, 17));
      const colours = Array.from({ length: 17 }, (_, row) =>
        [0, 1, 2].reduce(
          (hex, at) => hex + (data[row * 4 + at] ?? 0).toString(16).padStart(2, '0'),
          '#',
        ),
      );
      const [floor, inside] = [colours[0] ?? '', colours[16] ?? ''];
      expect(floor).not.toBe(inside);
      const best = Math.max(
        ...colours.map((colour) => Math.min(contrast(colour, floor), contrast(colour, inside))),
      );
      expect(best, colours.join(' ')).toBeGreaterThanOrEqual(3);
    },
  );
});
