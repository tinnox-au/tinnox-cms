// <Truncate> (FCU-03, adoption plan step 42): a cut name can always be read in full, and the cut is
// the one rule of the stylesheet that owns an ellipsis.
import { MemoryRouter, Link } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { Chip } from './Chip.tsx';
import { NameCell } from './DataTable.tsx';
import { StatusPill } from './StatusPill.tsx';
import { Truncate } from './Truncate.tsx';
import '../styles/index.css';

const LONG = 'A very long name that cannot fit the narrow box it is shown in, not even close';

afterEach(async () => {
  await cleanup();
});

describe('Truncate (FCU-03)', () => {
  it('sets the whole text as its title, and cuts it with an ellipsis at the width it is given', async () => {
    const screen = await render(
      <div style={{ display: 'flex', inlineSize: '120px' }}>
        <Truncate>{LONG}</Truncate>
      </div>,
    );
    const element = screen.getByText(LONG).element();
    expect(element).toHaveAttribute('title', LONG);
    const style = getComputedStyle(element);
    expect(style.textOverflow).toBe('ellipsis');
    expect(style.whiteSpace).toBe('nowrap');
    // Drawn narrower than its text: the ellipsis is what shows.
    expect(element.scrollWidth).toBeGreaterThan(element.clientWidth);
  });

  // FE-7: the portal is left to right and sets `dir` nowhere else, so an Arabic or Hebrew name
  // was cut at its beginning, where the reader starts.
  const HEBREW = 'שם ארוך מאוד של מסך שאינו נכנס בתיבה הצרה שבה הוא מוצג, אפילו לא קרוב';

  /** Where the first letter of the element's text is drawn, against the element's own box. */
  function firstLetter(element: Element): { inBox: boolean; box: DOMRect; letter: DOMRect } {
    const text = element.firstChild;
    if (text === null) throw new Error('the element has no text');
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 1);
    const box = element.getBoundingClientRect();
    const letter = range.getBoundingClientRect();
    return { inBox: letter.left >= box.left - 0.5 && letter.right <= box.right + 0.5, box, letter };
  }

  it('cuts a right-to-left name at its end, keeping its beginning in view (FE-7)', async () => {
    const screen = await render(
      <div style={{ display: 'flex', inlineSize: '120px' }}>
        <Truncate>{HEBREW}</Truncate>
      </div>,
    );
    const element = screen.getByText(HEBREW).element();
    expect(getComputedStyle(element).direction).toBe('rtl');
    expect(element.scrollWidth).toBeGreaterThan(element.clientWidth);
    const { inBox, box, letter } = firstLetter(element);
    expect(inBox, 'the first letter of the name is drawn outside its box').toBe(true);
    expect(letter.right).toBeGreaterThan(box.right - 20);
  });

  it('draws a left-to-right name where it was, and a short right-to-left name at the right (FE-7)', async () => {
    const screen = await render(
      <div style={{ inlineSize: '300px' }}>
        <Truncate as="div" data-testid="ltr">
          Reception
        </Truncate>
        <Truncate as="div" data-testid="rtl">
          קבלה
        </Truncate>
        <Truncate as="div" data-testid="digits">
          (2024)
        </Truncate>
      </div>,
    );
    const ltr = screen.getByTestId('ltr').element();
    expect(getComputedStyle(ltr).direction).toBe('ltr');
    expect(firstLetter(ltr).letter.left).toBeCloseTo(ltr.getBoundingClientRect().left, 0);
    // No letters to decide by: the page's own direction.
    expect(getComputedStyle(screen.getByTestId('digits').element()).direction).toBe('ltr');
    const rtl = screen.getByTestId('rtl').element();
    expect(getComputedStyle(rtl).direction).toBe('rtl');
    expect(firstLetter(rtl).letter.right).toBeCloseTo(rtl.getBoundingClientRect().right, 0);
  });

  it('renders the text in the element it is given: a link stays a link', async () => {
    const screen = await render(
      <MemoryRouter>
        <Truncate as={Link} to="/playlists/1" className="tx-x">
          {LONG}
        </Truncate>
      </MemoryRouter>,
    );
    const link = screen.getByRole('link', { name: LONG }).element();
    expect(link).toHaveAttribute('href', '/playlists/1');
    expect(link).toHaveAttribute('title', LONG);
    expect(link).toHaveClass('tx-truncate', 'tx-x');
  });

  it('says the whole of a text made of parts through `full`', async () => {
    await render(
      <Truncate full="Olive Owner (renamed)">
        Olive Owner <span>(renamed)</span>
      </Truncate>,
    );
    expect(document.querySelector('.tx-truncate')).toHaveAttribute(
      'title',
      'Olive Owner (renamed)',
    );
  });

  it('puts no title on a text with nothing in it', async () => {
    const screen = await render(
      <p>
        <Truncate data-testid="empty">{''}</Truncate>
      </p>,
    );
    expect(screen.getByTestId('empty').element()).not.toHaveAttribute('title');
  });
});

describe('the kit components that cut text through Truncate', () => {
  it('gives a Chip and a StatusPill the whole of their label, plain or made of parts', async () => {
    const screen = await render(
      <div>
        <Chip>{LONG}</Chip>
        <Chip title="All">
          All <b>5</b>
        </Chip>
        <StatusPill tone="ok">{LONG}</StatusPill>
        <StatusPill tone="ok" title="Ready">
          <i>Ready</i>
        </StatusPill>
      </div>,
    );
    const titles = [...document.querySelectorAll('.tx-chip__label, .tx-pill__label')].map((label) =>
      label.getAttribute('title'),
    );
    expect(titles).toEqual([LONG, 'All', LONG, 'Ready']);
    expect(screen.getByText(LONG, { exact: true }).elements()).toHaveLength(2);
  });

  it('gives a NameCell the whole of its name and of a text second line, and none to a node', async () => {
    await render(
      <MemoryRouter>
        <NameCell name={LONG} to="/media/1" meta={{ text: 'a@example.com', translate: 'no' }} />
        <NameCell name="Plain" metaNode={<span>Wraps</span>} />
      </MemoryRouter>,
    );
    const names = [...document.querySelectorAll('.tx-namecell__name')].map((name) =>
      name.getAttribute('title'),
    );
    expect(names).toEqual([LONG, 'Plain']);
    const metas = [...document.querySelectorAll('.tx-namecell__meta')];
    expect(metas.map((meta) => meta.getAttribute('title'))).toEqual(['a@example.com', null]);
    expect(metas[0]).toHaveAttribute('translate', 'no');
  });
});
