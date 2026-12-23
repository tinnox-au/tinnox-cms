import type { DisplayDto } from '@tinnox/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { withTouch } from '../../touchScreen.test-support.ts';
import { renderLayoutEditor } from './layoutEditor.test-support.tsx';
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
