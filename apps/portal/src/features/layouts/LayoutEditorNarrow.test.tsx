import type { DisplayDto } from '@tinnox/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { emulateColorScheme, emulateForcedColors } from '../../a11y.test-support.ts';
import { publishHeight } from '../../shell/publishHeight.ts';
import { withTouch } from '../../touchScreen.test-support.ts';
import {
  display,
  LAYOUT,
  renderLayoutEditor,
  summary,
  type EditorScreen,
} from './layoutEditor.test-support.tsx';
import '../../styles/index.css';

const { listDisplays } = vi.hoisted(() => ({
  listDisplays: vi.fn<() => Promise<DisplayDto[]>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { listDisplays } }));
vi.mock('../../shell/EditorPage.tsx', async () => {
  const { EditorPageFrame } = await import('../../shell/EditorPage.test-support.tsx');
  return { EditorPage: EditorPageFrame };
});

const FRAME = { width: window.innerWidth, height: window.innerHeight };

afterEach(async () => {
  await page.viewport(FRAME.width, FRAME.height);
  await emulateColorScheme(null);
  await emulateForcedColors(null);
});

describe('LayoutEditor: the edge fields with the portal’s styles', () => {
  it.each([320, 390, 1100])(
    'keeps a long pasted number inside its own field at %i px',
    async (width) => {
      await page.viewport(width, 900);
      listDisplays.mockResolvedValue([]);
      const screen = await renderLayoutEditor();
      const left = screen.getByTestId('layout-zone-0-left');
      await left.fill('33.333333333333336');
      const stepper = left.element().closest('.tx-stepper');
      const field = left.element().closest('.tx-field');
      if (stepper === null || field === null) throw new Error('the field has a Stepper');
      expect(stepper.getBoundingClientRect().right).toBeLessThanOrEqual(
        field.getBoundingClientRect().right,
      );
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    },
  );

  it.each([320, 1100])(
    'draws a zone’s actions button at the card’s top right, clear of its long name, at %i px',
    async (width) => {
      await page.viewport(width, 900);
      listDisplays.mockResolvedValue([]);
      const screen = await renderLayoutEditor();
      await screen.getByTestId('layout-zone-0-name').fill('Opening hours of the whole building');
      const card = screen.getByTestId('layout-zone-0').element().closest('.tx-layout-zone');
      const legend = card?.querySelector('legend');
      if (card === null || !legend) throw new Error('the zone has a card and a legend');
      const button = screen.getByTestId('layout-zone-0-actions').element().getBoundingClientRect();
      const words = document.createRange();
      words.selectNodeContents(legend);
      expect(words.getBoundingClientRect().right).toBeLessThanOrEqual(button.left);
      expect(button.top - card.getBoundingClientRect().top).toBeLessThanOrEqual(20);
      expect(card.getBoundingClientRect().right - button.right).toBeLessThanOrEqual(20);
      // Its room is beside the name only: the fields take the card's whole width.
      const name = screen.getByTestId('layout-zone-0-playlist').element().closest('.tx-field');
      expect(name?.getBoundingClientRect().right).toBeGreaterThan(button.right - 1);
    },
  );

  it.each([
    { input: 'a mouse', touch: false },
    { input: 'touch', touch: true },
  ])(
    'puts Left beside Right and Top beside Bottom in a zone 340 px wide inside, for $input, and cuts no number',
    async ({ touch }) => {
      await page.viewport(1100, 900);
      listDisplays.mockResolvedValue([]);
      const check = async () => {
        const screen = await renderLayoutEditor();
        const input = (side: string) => {
          const found = screen.getByTestId(`layout-zone-0-${side}`).element();
          if (!(found instanceof HTMLInputElement)) throw new Error(`${side} is an input`);
          return found;
        };
        const fields = input('left').closest('fieldset');
        if (fields === null) throw new Error('the zone has a fieldset');
        fields.style.inlineSize = '340px';
        const inPairs = () => {
          for (const [first, second] of [
            ['left', 'right'],
            ['top', 'bottom'],
          ] as const) {
            const one = input(first).closest('.tx-stepper')?.getBoundingClientRect();
            const two = input(second).closest('.tx-stepper')?.getBoundingClientRect();
            if (one === undefined || two === undefined) throw new Error('each edge has a Stepper');
            expect(two.top).toBe(one.top);
            expect(two.left).toBeGreaterThan(one.right);
          }
          expect(input('top').getBoundingClientRect().top).toBeGreaterThan(
            input('left').getBoundingClientRect().bottom,
          );
          for (const side of ['left', 'right', 'top', 'bottom']) {
            expect(input(side).scrollWidth, side).toBeLessThanOrEqual(input(side).clientWidth);
          }
        };
        for (const side of ['left', 'right', 'top', 'bottom']) {
          await screen.getByTestId(`layout-zone-0-${side}`).fill('33.33');
        }
        inPairs();
        await screen.getByRole('radio', { name: 'Pixels' }).click();
        await expect.element(screen.getByTestId('layout-zone-0-right')).toHaveValue('640');
        await screen.getByTestId('layout-zone-0-right').fill('1920');
        inPairs();
      };
      if (touch) await withTouch(check);
      else await check();
    },
  );

  it.each([320, 390, 1100])(
    'moves no edge field when a playlist with no items is chosen, at %i px',
    async (width) => {
      await page.viewport(width, 4000);
      listDisplays.mockResolvedValue([]);
      const screen = await renderLayoutEditor({
        playlists: [summary(1), summary(2), summary(3, { itemCount: 0 })],
      });
      const top = screen.getByTestId('layout-zone-0-top').element();
      const at = top.getBoundingClientRect().top;
      await screen.getByTestId('layout-zone-0-playlist').selectOptions('Playlist 3');
      await expect
        .element(screen.getByTestId('layout-zone-0-empty'))
        .toHaveTextContent('This playlist has no items, so this layout cannot be pushed.');
      expect(top.getBoundingClientRect().top).toBe(at);
    },
  );

  it.each([320, 390, 1100])(
    'moves no field of the band when its first edge change takes its hint, at %i px',
    async (width) => {
      await page.viewport(width, 4000);
      listDisplays.mockResolvedValue([]);
      const screen = await renderLayoutEditor();
      const hint = screen.getByText(/^Put a Ticker or Text app in the band/);
      await expect.element(hint).toBeVisible();
      const top = screen.getByTestId('layout-zone-1-top').element();
      const at = top.getBoundingClientRect().top;
      await screen.getByTestId('layout-zone-1-left').fill('1');
      await expect.element(hint).not.toBeInTheDocument();
      expect(top.getBoundingClientRect().top).toBe(at);
    },
  );

  it('moves no field of a zone when a press on it makes the zone above overlap', async () => {
    await page.viewport(320, 4000);
    listDisplays.mockResolvedValue([]);
    const screen = await renderLayoutEditor();
    await screen.getByTestId('layout-zone-1-name').fill('Opening hours of the whole building');
    // Out of the preset first, whose band hint goes with it.
    await screen.getByTestId('layout-zone-1-left').fill('1');
    const minus = screen.getByRole('button', { name: 'Decrease zone 2 top edge' }).element();
    const at = minus.getBoundingClientRect().top;
    if (!(minus instanceof HTMLElement)) throw new Error('not a button');
    minus.click();
    await expect
      .element(screen.getByText('Overlaps zone 2 · Opening hours of the whole building.'))
      .toBeVisible();
    expect(minus.getBoundingClientRect().top).toBe(at);
  });

  it.each([320, 390, 1100])(
    'moves nothing under a zone when the offer to move the zones beside an edge comes, at %i px',
    async (width) => {
      await page.viewport(width, 6000);
      listDisplays.mockResolvedValue([]);
      const [main, band] = LAYOUT.zones;
      if (main === undefined || band === undefined) throw new Error('the fixture has two zones');
      // Three zones above a fourth, whose offer has the longest words.
      const column = { ...band, y: 0, width: 3000, height: 8000 };
      const screen = await renderLayoutEditor({
        initial: {
          ...LAYOUT,
          zones: [
            { ...main, width: 3000, height: 8000 },
            { ...column, x: 3000 },
            { ...column, x: 6000, width: 4000 },
            { ...band, y: 8000, height: 2000 },
          ],
        },
      });
      const under = screen.getByTestId('layout-main-fact').element();
      const at = under.getBoundingClientRect().top;
      await screen.getByTestId('layout-zone-3-top').fill('75');
      const offer = screen.getByTestId('layout-zone-3-offer');
      await expect
        .element(offer)
        .toHaveTextContent('Move the main zone, zone 2 and zone 3 with it');
      await expect.element(screen.getByText('Overlaps the main zone.')).toBeVisible();
      expect(under.getBoundingClientRect().top).toBe(at);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    },
  );

  it('focuses a field’s number on a press on its unit or the room around it, and keeps the visit', async () => {
    await page.viewport(1100, 900);
    listDisplays.mockResolvedValue([]);
    const screen = await renderLayoutEditor();
    const left = screen.getByTestId('layout-zone-0-left');
    const pill = left.element().closest('.tx-stepper');
    const unit = pill?.querySelector('.tx-stepper__unit');
    if (!pill || !unit) throw new Error('the field has a Stepper with a unit');
    await page.elementLocator(unit).click();
    await expect.element(left).toHaveFocus();
    // Above the number, inside the border.
    let blurs = 0;
    left.element().addEventListener('blur', () => (blurs += 1));
    await page.elementLocator(pill).click({ position: { x: pill.clientWidth / 2, y: 2 } });
    await expect.element(left).toHaveFocus();
    expect(blurs).toBe(0);
    // A button still keeps its own focus.
    const plus = screen.getByRole('button', { name: 'Increase main zone left edge' });
    await plus.click();
    await expect.element(plus).toHaveFocus();
    await expect.element(left).toHaveValue('1');
  });

  it('keeps the number of a field at least 24 px wide on a touch screen, and a long one inside its field', async () => {
    await page.viewport(320, 900);
    listDisplays.mockResolvedValue([]);
    await withTouch(async () => {
      const screen = await renderLayoutEditor();
      const band = screen.getByTestId('layout-band-percent').element();
      // The kit's floor for a touch target; the width itself depends on the font.
      expect(getComputedStyle(band).minInlineSize).toBe('24px');
      await screen.getByTestId('layout-zone-0-left').fill('33.333333333333336');
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
    });
  });
});

/** Where the hint starts in its card and the Zones card on the page, however far it has scrolled. */
function below(screen: EditorScreen): readonly number[] {
  const top = (element: Element) => element.getBoundingClientRect().top;
  const region = (name: string) => screen.getByRole('region', { name, exact: true }).element();
  return [
    // The card moves with the page where it stays in view.
    top(screen.getByTestId('layout-preview-hint').element()) - top(region('Preview')),
    top(region('Zones')) - top(screen.getByTestId('layout-editor').element()),
  ];
}

describe('LayoutEditor: the preview with the portal’s styles', () => {
  it.each(['light', 'dark', 'forced colours'] as const)(
    'fills a zone, so a gap looks different from one, in %s',
    async (mode) => {
      listDisplays.mockResolvedValue([]);
      const screen = await renderLayoutEditor();
      if (mode === 'forced colours') await emulateForcedColors('active');
      else await emulateColorScheme(mode);
      const zone = getComputedStyle(screen.getByTestId('layout-preview-zone-1').element());
      const content = getComputedStyle(screen.getByTestId('layout-preview-content').element());
      expect(zone.backgroundColor).not.toBe(content.backgroundColor);
      // The system's own colours would paint every background the same.
      expect(zone.forcedColorAdjust).toBe(mode === 'forced colours' ? 'none' : 'auto');
    },
  );

  it.each(['light', 'forced colours'] as const)(
    'shows only the slider of the canvas that has the focus, in %s',
    async (mode) => {
      listDisplays.mockResolvedValue([]);
      const screen = await renderLayoutEditor();
      await screen.getByTestId('layout-zone-1-actions').click();
      await screen.getByRole('menuitem', { name: 'Split into columns' }).click();
      if (mode === 'forced colours') await emulateForcedColors('active');
      const line = (id: string) =>
        getComputedStyle(screen.getByTestId(`layout-preview-grip-${id}`).element());
      const edge = screen.getByTestId('layout-preview-grip-0-bottom');
      await expect.element(edge).toBeInTheDocument();
      expect(line('0-bottom').borderTopColor).toBe('rgba(0, 0, 0, 0)');
      (edge.element() as HTMLElement).focus();
      await expect.element(edge).toHaveAttribute('data-aimed', 'true');
      expect(line('0-bottom').borderTopColor).not.toBe('rgba(0, 0, 0, 0)');
      expect(line('1-right').borderLeftColor).toBe('rgba(0, 0, 0, 0)');
    },
  );

  it.each([
    [1280, 900],
    [1280, 600],
    [390, 900],
  ])(
    'says under the frame what changes with a zone, and moves nothing below, at %i × %i px',
    async (width, height) => {
      await page.viewport(width, height);
      listDisplays.mockResolvedValue([]);
      const screen = await renderLayoutEditor();
      const note = screen.getByTestId('layout-preview-gap');
      const bottom = screen.getByTestId('layout-zone-0-bottom');
      await expect.element(note).not.toBeVisible();
      const at = below(screen);
      await bottom.fill('70');
      await expect.element(note).toBeVisible();
      await expect
        .element(note)
        .toHaveTextContent('Part of the screen has no zone and stays black.');
      await expect
        .element(screen.getByTestId('layout-preview'))
        .toHaveAttribute('aria-label', expect.stringMatching(/has no zone and stays black\.$/));
      expect(below(screen)).toEqual(at);
      // A status that is always there says it.
      expect(note.element().closest('[role="status"]')).not.toBeNull();

      // The readout's lines change too: long numbers, a long name, the smallest size, no box.
      await bottom.fill('33.33');
      await screen.getByTestId('layout-zone-0-right').fill('66.67');
      expect(below(screen)).toEqual(at);
      await screen.getByTestId('layout-zone-0-name').fill('Opening hours and the daily specials');
      expect(below(screen)).toEqual(at);
      await bottom.fill('1.49');
      await expect
        .element(screen.getByTestId('layout-preview-readout'))
        .toMatchTextContent('Smallest size on');
      expect(below(screen)).toEqual(at);
      await bottom.clear();
      await expect.element(note).not.toBeVisible();
      await expect
        .element(screen.getByTestId('layout-preview-hint'))
        .toMatchTextContent('Dragging and the arrow keys on the preview are paused');
      expect(below(screen)).toEqual(at);
    },
  );

  it('keeps the number of a zone too narrow for its name, on a portrait screen', async () => {
    await page.viewport(1280, 900);
    listDisplays.mockResolvedValue([]);
    const screen = await renderLayoutEditor();
    await screen.getByLabelText('Preview on').selectOptions('portrait');
    const label = (index: number, text: string) =>
      screen.getByTestId(`layout-preview-zone-${String(index)}`).getByText(text, { exact: true });
    // The band is 202 px wide: its name in full.
    await expect.element(label(1, 'Band: Playlist 2')).toBeVisible();
    await expect.element(label(1, '2')).not.toBeVisible();

    await screen.getByTestId('layout-zone-0-right').fill('30');
    await screen.getByTestId('layout-zone-1-right').fill('30');
    await expect.element(label(0, 'Main')).toBeVisible();
    await expect.element(label(1, '2')).toBeVisible();
    await expect.element(label(0, 'Main zone: Playlist 1')).not.toBeVisible();
    await expect.element(label(1, 'Zone 2: Playlist 2')).not.toBeVisible();
  });

  it('shows the name of a zone alone where the name of its playlist does not fit, and cuts neither', async () => {
    await page.viewport(1280, 900);
    listDisplays.mockResolvedValue([]);
    const long = 'Opening hours of the whole building in every season of the year';
    const screen = await renderLayoutEditor({
      playlists: [summary(1), summary(2, { name: long })],
    });
    const words = `Zone 2 · Ticker: ${long}`;
    const label = screen.getByTestId('layout-preview-zone-1').getByTitle(words);
    /** The parts drawn on the label's one line, each whole. */
    const drawn = () => {
      const line = label.element().getBoundingClientRect();
      const parts = [...label.element().children].filter(
        (part) => part.getBoundingClientRect().top < line.bottom,
      );
      for (const part of parts) {
        const { left, right } = part.getBoundingClientRect();
        expect(left).toBeGreaterThanOrEqual(line.left);
        expect(right).toBeLessThanOrEqual(line.right);
      }
      expect(line.height).toBe(16);
      return parts.map((part) => part.textContent).join('');
    };
    await screen.getByTestId('layout-zone-1-name').fill('Ticker');
    await screen.getByTestId('layout-zone-1-top').fill('80');
    await expect.element(screen.getByTestId('layout-zone-1-top')).toHaveValue('80');
    await screen.getByTestId('layout-zone-1-left').fill('1');
    await expect.element(label).toBeVisible();
    expect(drawn()).toBe(words);
    await screen.getByTestId('layout-zone-1-right').fill('45');
    await expect.poll(drawn).toBe('Zone 2 · Ticker');
    await screen.getByTestId('layout-zone-1-right').fill('20');
    await expect.poll(drawn).toBe('Zone 2');
    // Every word is still there to be read.
    await expect.element(label).toHaveTextContent(words);
  });
});

it.each([320, 1100])(
  'keeps a long screen name in Preview on inside the card, at %i px',
  async (width) => {
    await page.viewport(width, 900);
    const long = {
      ...display(7, 1920, 1080, LAYOUT.id),
      name: 'Reception, left of the lifts, '.repeat(4),
    };
    listDisplays.mockResolvedValue([long]);
    const screen = await renderLayoutEditor();
    const shape = screen.getByTestId('layout-preview-shape');
    await expect.element(shape).toHaveValue(long.id);
    const card = screen.getByRole('region', { name: 'Preview', exact: true }).element();
    expect(shape.element().getBoundingClientRect().right).toBeLessThanOrEqual(
      card.getBoundingClientRect().right - 16,
    );
    expect(shape.element().getBoundingClientRect().width).toBeGreaterThan(80);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  },
);

/** The page header as it is drawn on a wide window (shell.css): 88 px and its hairline. */
const publishHeader = publishHeight('--tx-page-header-h');

/** The editor in the portal's frame: beside the sidebar's width, under a header, inside the page's gutters. */
async function renderInShell(width: number, height: number, displays: DisplayDto[] = []) {
  await page.viewport(width, height);
  listDisplays.mockResolvedValue(displays);
  const screen = await renderLayoutEditor({
    wrap: (children) => (
      <div className="tx-shell">
        <div />
        <div className="tx-shell__column">
          <div ref={publishHeader} style={{ position: 'sticky', top: 0, height: 89 }} />
          <div className="tx-page-main">{children}</div>
        </div>
      </div>
    ),
  });
  const rect = (name: string) =>
    screen.getByRole('region', { name, exact: true }).element().getBoundingClientRect();
  return { screen, rect };
}

const sideways = () => document.documentElement.scrollWidth > document.documentElement.clientWidth;

it('tints both of two zones that overlap', async () => {
  listDisplays.mockResolvedValue([]);
  const screen = await renderLayoutEditor();
  const zone = (index: number) => screen.getByTestId(`layout-preview-zone-${String(index)}`);
  await expect.element(zone(0)).not.toHaveAttribute('data-overlaps');
  await screen.getByTestId('layout-zone-1-top').fill('70');
  await expect.element(zone(0)).toHaveAttribute('data-overlaps');
  await expect.element(zone(1)).toHaveAttribute('data-overlaps');
});

describe('LayoutEditor: the preview beside the fields', () => {
  it.each([
    [1100, 720],
    [1280, 800],
    [1440, 900],
    [1512, 746],
  ])(
    'keeps the whole preview in view beside the last zone’s fields at %i × %i px',
    async (width, height) => {
      const { screen, rect } = await renderInShell(width, height);
      expect(sideways()).toBe(false);
      expect(rect('Zones').left).toBe(rect('Details').left);
      expect(rect('Zones').top).toBe(rect('Details').bottom + 24);
      for (const shape of ['landscape', 'portrait', 'square']) {
        await screen.getByTestId('layout-preview-shape').selectOptions(shape);
        const field = screen.getByTestId('layout-zone-1-bottom').element();
        field.scrollIntoView({ block: 'center' });
        const preview = rect('Preview');
        // Under the page's header, with 12 px between them.
        expect(preview.top, shape).toBe(89 + 12);
        expect(preview.bottom, shape).toBeLessThanOrEqual(height);
        expect(preview.left, shape).toBe(rect('Zones').right + 24);
        expect(field.getBoundingClientRect().bottom, shape).toBeLessThan(height);
      }
      expect(sideways()).toBe(false);
    },
  );

  it.each([1100, 1200])(
    'keeps the title clear of Undo beside a long screen name at %i px',
    async (width) => {
      const long = {
        ...display(7, 1920, 1080, LAYOUT.id),
        name: 'Level 2 student lounge entrance, north wall by the lifts',
      };
      const { screen } = await renderInShell(width, 800, [long]);
      const shape = screen.getByTestId('layout-preview-shape');
      await expect.element(shape).toHaveValue(long.id);
      const words = document.createRange();
      words.selectNodeContents(
        screen.getByRole('heading', { name: 'Preview', exact: true }).element(),
      );
      expect(words.getBoundingClientRect().right).toBeLessThan(
        screen.getByTestId('layout-undo').element().getBoundingClientRect().left,
      );
      expect(shape.element().getBoundingClientRect().width).toBeGreaterThan(80);
    },
  );

  it('draws a landscape screen as wide as the card at 1512 × 746 px, whole at the page’s end too, with the handles on its zone’s edges', async () => {
    const { screen, rect } = await renderInShell(1512, 746);
    const box = (id: string) => screen.getByTestId(id).element().getBoundingClientRect();
    const frame = box('layout-preview');
    // The panel round the frame has 16 px on each side.
    expect(rect('Preview').width - 2 * 24 - frame.width).toBeLessThanOrEqual(2 * 16 + 2);
    // The handle in the middle of the line between the main zone and the band, drawn once the frame is
    // measured.
    await expect.element(screen.getByTestId('layout-preview-handle-0-s')).toBeInTheDocument();
    const handle = box('layout-preview-handle-0-s');
    expect(handle.top + handle.height / 2).toBeCloseTo(box('layout-preview-zone-0').bottom, 0);
    expect(handle.left + handle.width / 2).toBeCloseTo(frame.left + frame.width / 2, 0);

    window.scrollTo(0, document.documentElement.scrollHeight);
    await expect.poll(() => rect('Preview').top).toBe(89 + 12);
    expect(rect('Preview').bottom).toBeLessThanOrEqual(746);
  });

  it.each([
    { name: 'a window too low for the whole card', width: 1280, height: 719, beside: true },
    { name: 'a window under 1100 px', width: 1099, height: 900, beside: false },
  ])('keeps the zones under the preview in $name', async ({ width, height, beside }) => {
    const { screen, rect } = await renderInShell(width, height);
    expect(rect('Preview').left > rect('Details').right).toBe(beside);
    expect(rect('Zones').top).toBeGreaterThan(rect('Preview').bottom);
    expect(rect('Zones').right).toBe(rect('Preview').right);
    screen.getByTestId('layout-zone-1-bottom').element().scrollIntoView({ block: 'center' });
    expect(rect('Preview').top).toBeLessThan(0);
  });
});
