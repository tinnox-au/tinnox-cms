import { useState } from 'react';
import { beforeEach, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { SelectionBar } from './SelectionBar.tsx';
import '../styles/index.css';

beforeEach(async () => {
  await page.viewport(800, 600);
});

/** A list far longer than the window, with the names DataTable and Tile give their checkboxes. */
function LongList({ ticked }: { readonly ticked: readonly number[] }) {
  const [selected, setSelected] = useState(new Set(ticked));
  return (
    <main>
      <input type="checkbox" aria-label="Select all rows on this page" />
      {Array.from({ length: 60 }, (_, n) => (
        <p key={n} style={{ blockSize: 60, margin: 0 }}>
          <input
            type="checkbox"
            aria-label={`Select Row ${String(n)}`}
            checked={selected.has(n)}
            onChange={() => undefined}
          />
        </p>
      ))}
      <SelectionBar
        count={ticked.length === 0 ? 1 : selected.size}
        onClear={() => {
          setSelected(new Set());
        }}
      />
    </main>
  );
}

it.each([
  { ticked: [2, 30, 32, 58], to: 32, why: 'the last ticked row on view' },
  { ticked: [2, 4], to: 4, why: 'the last ticked row when none is on view' },
  { ticked: [], to: 59, why: 'the last row when no row here is ticked' },
])('Clear moves focus to $why and does not scroll the page', async ({ ticked, to }) => {
  const screen = await render(<LongList ticked={ticked} />);
  window.scrollTo(0, 1700);
  await expect.poll(() => window.scrollY).toBe(1700);
  await screen.getByRole('button', { name: 'Clear' }).click();
  await expect
    .element(screen.getByRole('checkbox', { name: `Select Row ${String(to)}`, exact: true }))
    .toHaveFocus();
  expect(window.scrollY).toBe(1700);
});
