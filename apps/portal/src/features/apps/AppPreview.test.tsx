/** A text app with a size is laid out in its screen's own pixels and scaled to the preview (CMS-200). */
import type { AppContent } from '@tinnox/contracts';
import { renderApp, type TextSizeFit } from '@tinnox/app-render';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-react';
import { AppPreview } from './AppPreview.tsx';

const STRIP = { width: 1920, height: 162 };
/** The strip as wide as the editor's preview column shows it. */
const FRAME = { width: 280, height: (280 * 162) / 1920 };
const MESSAGE =
  'Lifts two and five are closed for repair until the end of June. Please use the lifts beside the main entrance, or the stairs. Ask at reception if you need help with a delivery or a wheelchair.';
const content = (length: number): AppContent => ({
  type: 'text',
  settings: {
    heading: '',
    body: MESSAGE.slice(0, length).trim(),
    textColour: '#ffffff',
    backgroundColour: '#000000',
    textSize: 'large',
  },
});

/** How the text fits on a screen of the strip's own size, as the player draws it. */
async function onScreen(app: AppContent): Promise<TextSizeFit | undefined> {
  const zone = document.createElement('div');
  zone.style.setProperty('position', 'relative');
  zone.style.setProperty('width', `${String(STRIP.width)}px`);
  zone.style.setProperty('height', `${String(STRIP.height)}px`);
  document.body.append(zone);
  let fit: TextSizeFit | undefined;
  const view = renderApp(app, {
    now: () => 0,
    timeZone: null,
    reducedMotion: false,
    onSizeFit: (value) => (fit = value),
  });
  zone.append(view.element);
  await view.ready;
  view.dispose();
  zone.remove();
  return fit;
}

describe('the preview of a text app with a size', () => {
  it('says of every length of text what the screen does, however small the preview is', async () => {
    const seen = new Set<TextSizeFit | undefined>();
    for (let length = 60; length <= MESSAGE.length; length += 4) {
      const app = content(length);
      let said: TextSizeFit | undefined;
      const screen = await render(
        <div style={{ position: 'relative', ...FRAME }}>
          <AppPreview content={app} pixels={STRIP} onSizeFit={(fit) => (said = fit)} />
        </div>,
      );
      await expect.poll(() => said).toBeDefined();
      const real = await onScreen(app);
      expect(said, `${String(length)} characters`).toBe(real);
      seen.add(real);
      await screen.unmount();
    }
    // Text on both sides of the limit was compared.
    expect(seen.size).toBeGreaterThan(1);
  });

  it('fills the frame, and still does when the frame changes size', async () => {
    const screen = await render(
      <div data-testid="frame" style={{ position: 'relative', ...FRAME }}>
        <AppPreview content={content(20)} pixels={STRIP} />
      </div>,
    );
    const frame = screen.getByTestId('frame').element() as HTMLElement;
    const box = screen.getByTestId('app-preview').element() as HTMLElement;
    const apart = () => {
      const [a, b] = [frame.getBoundingClientRect(), box.getBoundingClientRect()];
      return Math.max(
        ...(['left', 'top', 'right', 'bottom'] as const).map((side) => Math.abs(a[side] - b[side])),
      );
    };
    await expect.poll(apart).toBeLessThan(0.1);
    frame.style.width = '480px';
    frame.style.height = `${String((480 * 162) / 1920)}px`;
    await expect.poll(apart).toBeLessThan(0.1);
    expect([box.offsetWidth, box.offsetHeight]).toEqual([1920, 162]);
  });
});
