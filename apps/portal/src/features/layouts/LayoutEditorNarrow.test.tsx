import type { DisplayDto } from '@tinnox/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { withTouch } from '../../touchScreen.test-support.ts';
import { renderLayoutEditor, summary } from './layoutEditor.test-support.tsx';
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
