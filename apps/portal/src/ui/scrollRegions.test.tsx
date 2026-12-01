// FCU-04 (adoption plan step 42): a region whose content does not fit wraps; it does not scroll
// with its scrollbar hidden. scripts/lib/stylesheet-scan.test.ts holds that no stylesheet hides a
// scrollbar; this measures the two regions that used to, in the browser, at a width between a phone
// and a desktop where the hidden scrollbar was unmeasured.
import { afterEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { Button } from './Button.tsx';
import { SelectionBar } from './SelectionBar.tsx';
import { expectSelectionBarFits, PHONE_WIDTH } from './selectionBar.test-support.ts';
import { Tabs } from './Tabs.tsx';
import '../styles/index.css';

const TABS = [
  'overview',
  'content',
  'canvas',
  'alerts',
  'tags',
  'pairing',
  'history',
  'danger',
].map((id) => ({ id, label: `Screen ${id} settings` }));

// The frame's own size, read when the file loads and not assumed, so a changed Vitest default is
// put back as it is (see expectPhoneWidth in a11y.test-support.ts).
const FRAME = { width: window.innerWidth, height: window.innerHeight };

afterEach(async () => {
  await cleanup();
  await page.viewport(FRAME.width, FRAME.height);
});

describe('regions that used to hide their scrollbar (FCU-04)', () => {
  it('wraps the tab list onto more rows at 700 px instead of scrolling it sideways', async () => {
    await page.viewport(700, 900);
    await render(
      <div style={{ inlineSize: '560px' }}>
        <Tabs
          id="t"
          label="Screen settings"
          tabs={TABS}
          value="overview"
          onChange={() => undefined}
        />
      </div>,
    );
    const list = document.querySelector('[role="tablist"]');
    if (!(list instanceof HTMLElement)) throw new Error('no tab list');
    expect(getComputedStyle(list).overflowX).toBe('visible');
    expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth);
    const rows = new Set(
      [...list.querySelectorAll('[role="tab"]')].map((tab) =>
        Math.round(tab.getBoundingClientRect().top),
      ),
    );
    expect(rows.size).toBeGreaterThan(1);
  });

  it('wraps the selection bar at 700 px instead of scrolling it sideways', async () => {
    await page.viewport(700, 900);
    await render(
      <SelectionBar count={3} onClear={() => undefined}>
        <Button size="sm">Add to a playlist of the lobby</Button>
        <Button size="sm">Move to a folder of the winter campaigns</Button>
        <Button size="sm">Add tags to every file picked</Button>
        <Button size="sm">Delete</Button>
      </SelectionBar>,
    );
    const bar = document.querySelector('.tx-selection-bar');
    if (!(bar instanceof HTMLElement)) throw new Error('no selection bar');
    const style = getComputedStyle(bar);
    expect(style.overflowX).toBe('visible');
    expect(style.flexWrap).toBe('wrap');
    expect(bar.getBoundingClientRect().right).toBeLessThanOrEqual(700);
    expect(bar.scrollWidth).toBeLessThanOrEqual(bar.clientWidth);
  });

  it('wraps the selection bar at 414 px, inside the screen, with a target of 24 px at least (2.5.8)', async () => {
    await page.viewport(PHONE_WIDTH, 896);
    await render(
      <SelectionBar count={3} onClear={() => undefined}>
        <Button size="sm">Add to a playlist of the lobby</Button>
        <Button size="sm">Move to a folder of the winter campaigns</Button>
        <Button size="sm">Add tags to every file picked</Button>
        <Button size="sm">Delete</Button>
      </SelectionBar>,
    );
    expectSelectionBarFits(PHONE_WIDTH);
    // It did wrap: the actions are on more than one row.
    const rows = new Set(
      [...document.querySelectorAll('.tx-selection-bar__actions button')].map((button) =>
        Math.round(button.getBoundingClientRect().top),
      ),
    );
    expect(rows.size).toBeGreaterThan(1);
  });
});
