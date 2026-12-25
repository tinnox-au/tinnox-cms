import type { DisplayDto } from '@tinnox/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cdp, page } from 'vitest/browser';
import { emulateColorScheme } from '../../a11y.test-support.ts';
import { withTouch } from '../../touchScreen.test-support.ts';
import { renderLayoutEditor, type EditorScreen } from './layoutEditor.test-support.tsx';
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

/** As with a contrast theme of Windows: the browser puts its own colours over the page's. */
async function emulateForcedColors(on: boolean): Promise<void> {
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'forced-colors', value: on ? 'active' : 'none' }],
  });
  expect(window.matchMedia('(forced-colors: active)').matches).toBe(on);
}

afterEach(async () => {
  await page.viewport(FRAME.width, FRAME.height);
  await emulateColorScheme(null);
  await emulateForcedColors(false);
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

/** Where the hint and the Zones card start on the page, however far it has scrolled. */
function below(screen: EditorScreen): readonly number[] {
  const top = (element: Element) => element.getBoundingClientRect().top;
  const form = top(screen.getByTestId('layout-editor').element());
  return [
    screen.getByTestId('layout-preview-hint').element(),
    screen.getByRole('region', { name: 'Zones' }).element(),
  ].map((element) => top(element) - form);
}

describe('LayoutEditor: the preview with the portal’s styles', () => {
  it.each(['light', 'dark', 'forced colours'] as const)(
    'fills a zone, so a gap looks different from one, in %s',
    async (mode) => {
      listDisplays.mockResolvedValue([]);
      const screen = await renderLayoutEditor();
      if (mode === 'forced colours') await emulateForcedColors(true);
      else await emulateColorScheme(mode);
      const zone = getComputedStyle(screen.getByTestId('layout-preview-zone-1').element());
      const content = getComputedStyle(screen.getByTestId('layout-preview-content').element());
      expect(zone.backgroundColor).not.toBe(content.backgroundColor);
      // The system's own colours would paint every background the same.
      expect(zone.forcedColorAdjust).toBe(mode === 'forced colours' ? 'none' : 'auto');
    },
  );

  it.each([1280, 390])(
    'says under the frame what changes with a zone, and moves nothing below, at %i px',
    async (width) => {
      await page.viewport(width, 900);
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
        .toMatchTextContent('Dragging is paused');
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
});
