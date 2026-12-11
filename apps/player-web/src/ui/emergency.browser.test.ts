// The emergency message as Chromium draws it (CMS-14, stage-c-emergency.md sections 1.2 and 9):
// the full length limits fit with real glyphs on the shapes of the frozen fit table
// (packages/contracts/src/emergency-fit.test.ts), the drawn colours meet 7:1, the severity is a
// word and a shape, text is text, and the layer covers the content rectangle without touching
// the stage or the slates. Runs in the component project, in headless Chromium.
import { EMERGENCY_COLOURS, renderEmergency, type EmergencyView } from '@tinnox/app-render';
import {
  EMERGENCY_BODY_MAX_LENGTH,
  EMERGENCY_BODY_MAX_LINE_BREAKS,
  EMERGENCY_FIT,
  EMERGENCY_HEADING_MAX_LENGTH,
  EMERGENCY_SEVERITIES,
  EMERGENCY_SEVERITY_LABELS,
  type EmergencyHeartbeatMessage,
  type EmergencySeverity,
} from '@tinnox/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { makeManifestV2 } from '../core/fakes.test-support.ts';
import { layoutBoxes } from '../core/layout-boxes.ts';
import { EmergencyLayer } from './emergency-layer.ts';
// The player's own stylesheet, which positions #emergency as index.html does.
import '../styles.css';

/** The shapes of the fit table: the design's three, then the four more of its sweep. */
const DESIGN_SHAPES = [
  { name: '16:9 landscape panel', width: 1920, height: 1080 },
  { name: '9:16 portrait panel', width: 1080, height: 1920 },
  { name: '6:1 LED band', width: 1920, height: 320 },
] as const;
const ALL_SHAPES = [
  ...DESIGN_SHAPES,
  { name: '16:10', width: 1920, height: 1200 },
  { name: '4:3', width: 1440, height: 1080 },
  { name: '3:4', width: 1080, height: 1440 },
  { name: '1:1', width: 1080, height: 1080 },
] as const;

const LOWER = 'abcdefghijklmnopqrstuvwxyz';

/** `length` characters of words `word` letters long, as the fit table models them. */
function words(length: number, word: number, capitals: boolean, seed = 0): string {
  let text = '';
  let i = seed;
  while (text.length < length) {
    if (text.length > 0) text += ' ';
    for (let k = 0; k < word && text.length < length; k += 1) {
      const letter = LOWER.charAt(i % LOWER.length);
      text += capitals || k === 0 ? letter.toUpperCase() : letter;
      i += 7;
    }
  }
  return text.slice(0, length).trimEnd().padEnd(length, 'x');
}

/** A body at the full limit, cut into `breaks + 1` paragraphs. */
function body(breaks: number, word: number, capitals: boolean): string {
  const paragraph = Math.floor((EMERGENCY_BODY_MAX_LENGTH - breaks) / (breaks + 1));
  const lengths = Array.from({ length: breaks + 1 }, () => paragraph);
  lengths[breaks] = EMERGENCY_BODY_MAX_LENGTH - breaks - paragraph * breaks;
  return lengths.map((length, n) => words(length, word, capitals, n)).join('\n');
}

const views: EmergencyView[] = [];

async function drawIn(
  width: number,
  height: number,
  severity: EmergencySeverity,
  heading: string,
  text: string,
): Promise<EmergencyView> {
  const box = document.createElement('div');
  box.style.setProperty('position', 'relative');
  box.style.setProperty('width', `${String(width)}px`);
  box.style.setProperty('height', `${String(height)}px`);
  document.body.append(box);
  const view = renderEmergency({ severity, content: { type: 'text', heading, body: text } });
  box.append(view.element);
  views.push(view);
  await view.ready;
  return view;
}

/** True when nothing of the text spills out of the message's padded box. */
function noSpill(view: EmergencyView): boolean {
  const root = view.element.getBoundingClientRect();
  const pad = Number.parseFloat(getComputedStyle(view.element).paddingTop);
  const inner = {
    left: root.left + pad - 1,
    right: root.right - pad + 1,
    top: root.top + pad - 1,
    bottom: root.bottom - pad + 1,
  };
  for (const part of view.element.querySelectorAll('[data-part]')) {
    const r = part.getBoundingClientRect();
    if (
      r.left < inner.left ||
      r.right > inner.right ||
      r.top < inner.top ||
      r.bottom > inner.bottom
    )
      return false;
    if ((part as HTMLElement).scrollWidth > (part as HTMLElement).clientWidth + 1) return false;
  }
  return true;
}

afterEach(() => {
  for (const view of views.splice(0)) view.dispose();
  document.body.replaceChildren();
});

describe('emergency message fit with real glyphs (section 9, EMERGENCY_FIT)', () => {
  it('fits the full limits on every shape, portrait and landscape, at no less than the last floors, without clipping', async () => {
    const failures: string[] = [];
    for (const shape of ALL_SHAPES)
      for (let breaks = 0; breaks <= EMERGENCY_BODY_MAX_LINE_BREAKS; breaks += 1)
        for (const [word, capitals] of [
          [5, false],
          [9, false],
          [15, false],
          [12, true],
        ] as const) {
          const heading = words(EMERGENCY_HEADING_MAX_LENGTH, word, capitals);
          const text = body(breaks, word, capitals);
          expect(heading).toHaveLength(EMERGENCY_HEADING_MAX_LENGTH);
          expect(text).toHaveLength(EMERGENCY_BODY_MAX_LENGTH);
          const view = await drawIn(shape.width, shape.height, 'emergency', heading, text);
          const fit = view.fit();
          const short = Math.min(shape.width, shape.height);
          const name = `${shape.name}, ${String(breaks)} breaks, ${String(word)}-letter words${capitals ? ' in capitals' : ''}`;
          if (fit === null) failures.push(`${name}: never fitted`);
          else if (fit.clipped) failures.push(`${name}: clipped at ${fit.bodyPx.toFixed(1)} px`);
          else if (fit.bodyPx < EMERGENCY_FIT.bodyLastFraction * short - 0.5)
            failures.push(`${name}: body ${fit.bodyPx.toFixed(1)} px is below the last floor`);
          else if (!noSpill(view)) failures.push(`${name}: text spills out of the box`);
          view.dispose();
        }
    expect(failures).toEqual([]);
  }, 60_000);

  it('keeps typical text at or above the usual floors on the three shapes of the design', async () => {
    const failures: string[] = [];
    for (const shape of DESIGN_SHAPES)
      for (let breaks = 0; breaks <= EMERGENCY_BODY_MAX_LINE_BREAKS; breaks += 1) {
        const view = await drawIn(
          shape.width,
          shape.height,
          'warning',
          words(EMERGENCY_HEADING_MAX_LENGTH, 9, false),
          body(breaks, 9, false),
        );
        const fit = view.fit();
        const short = Math.min(shape.width, shape.height);
        if (fit === null || fit.clipped || !noSpill(view))
          failures.push(`${shape.name}: did not fit`);
        else {
          if (fit.bodyPx < EMERGENCY_FIT.bodyMinFraction * short - 0.5)
            failures.push(`${shape.name}, ${String(breaks)}: body ${fit.bodyPx.toFixed(1)} px`);
          if (fit.headingPx < EMERGENCY_FIT.headingMinFraction * short - 0.5)
            failures.push(
              `${shape.name}, ${String(breaks)}: heading ${fit.headingPx.toFixed(1)} px`,
            );
        }
        view.dispose();
      }
    expect(failures).toEqual([]);
  }, 30_000);

  it('draws a short message large, and refits when the box changes shape', async () => {
    const view = await drawIn(1920, 1080, 'notice', 'Fire drill at 2 pm', '');
    expect(view.fit()?.headingPx).toBeCloseTo((2 * 1080) / 10, 0);
    const box = view.element.parentElement!;
    box.style.setProperty('width', '1080px');
    box.style.setProperty('height', '1920px');
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    expect(view.fit()?.shortSide).toBe(1080);
    expect(noSpill(view)).toBe(true);
  });

  it('fits a full-width script at the limits on the LED band, and clips (saying so) only text that does not fit even at the last floor', async () => {
    const band = await drawIn(1920, 320, 'emergency', '緊'.repeat(60), '急'.repeat(280));
    expect(band.fit()?.clipped).toBe(false);
    expect(noSpill(band)).toBe(true);
    // Text beyond the contract's limits (the renderer does not check them): shrunk to the last
    // floor, then cut inside its box, and said so.
    const over = await drawIn(1920, 1080, 'emergency', '緊'.repeat(600), '急'.repeat(2800));
    const fit = over.fit();
    expect(fit?.clipped).toBe(true);
    expect(fit?.bodyPx).toBeCloseTo(EMERGENCY_FIT.bodyLastFraction * 1080, 0);
    expect(getComputedStyle(over.element).overflow).toBe('hidden');
  });

  it('draws a short heading at the largest size that fits, wrapped when that is larger than one line', async () => {
    // One line would hold it only at about 150 px on 16:9; wrapped it fits much larger.
    const view = await drawIn(
      1920,
      1080,
      'emergency',
      'Evacuate the building now',
      'Use the nearest exit.',
    );
    const fit = view.fit()!;
    expect(fit.clipped).toBe(false);
    expect(fit.headingPx).toBeGreaterThan(180);
    expect(noSpill(view)).toBe(true);
  });
});

/** WCAG relative luminance of a computed `rgb(r, g, b)`. */
function luminance(rgb: string): number {
  const parts = /rgba?\((\d+), (\d+), (\d+)/.exec(rgb);
  if (parts === null) throw new Error(`unreadable colour ${rgb}`);
  const [r, g, b] = parts.slice(1).map((p) => {
    const c = Number(p) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

describe('emergency message drawing (section 9)', () => {
  it.each(EMERGENCY_SEVERITIES)(
    'draws %s at 7:1 or better, with its word and its shape',
    async (severity) => {
      const view = await drawIn(1280, 720, severity, 'Heading', 'Body text.');
      const style = getComputedStyle(view.element);
      const [a, b] = [luminance(style.color), luminance(style.backgroundColor)];
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      expect(ratio).toBeGreaterThanOrEqual(7);
      expect(style.backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
      const label = view.element.querySelector('[data-part="severity"]');
      expect(label?.textContent).toBe(EMERGENCY_SEVERITY_LABELS[severity]);
      expect(label?.querySelector(`svg[data-shape="${severity}"]`)).not.toBeNull();
      expect(EMERGENCY_COLOURS[severity]).toBeDefined();
      // No motion: nothing animates.
      expect(view.element.getAnimations({ subtree: true })).toEqual([]);
    },
  );

  it('sets operator text as text, never as markup', async () => {
    const view = await drawIn(
      1280,
      720,
      'emergency',
      '<img src=x onerror=alert(1)>',
      '<script>alert(1)</script>\nline two',
    );
    expect(view.element.querySelector('img, script')).toBeNull();
    expect(view.element.querySelector('[data-part="heading"]')?.textContent).toBe(
      '<img src=x onerror=alert(1)>',
    );
    expect(view.element.querySelector('[data-part="body"]')?.textContent).toBe(
      '<script>alert(1)</script>\nline two',
    );
  });

  it('draws no body element for an empty body', async () => {
    const view = await drawIn(1280, 720, 'notice', 'Heading only', '');
    expect(view.element.querySelector('[data-part="body"]')).toBeNull();
  });
});

const MESSAGE: EmergencyHeartbeatMessage = {
  id: '0b1e0f8a-7c2d-4e5f-9a6b-1c2d3e4f5a61',
  severity: 'emergency',
  content: { type: 'text', heading: 'Evacuate now', body: 'Use the nearest exit.' },
  remainingMs: 60_000,
};

function page() {
  const stage = document.createElement('div');
  stage.id = 'stage';
  const playing = document.createElement('div');
  playing.textContent = 'content underneath';
  stage.append(playing);
  const screen = document.createElement('div');
  screen.id = 'screen';
  screen.textContent = 'a slate';
  const diagnostics = document.createElement('div');
  diagnostics.id = 'diagnostics';
  document.body.append(stage, screen, diagnostics);
  return { stage, screen, diagnostics, playing };
}

const rectOf = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height };
};

describe('EmergencyLayer (section 1.2)', () => {
  it('sits after the slates and before the diagnostics, and never touches the stage or the slates', async () => {
    const { stage, screen, diagnostics, playing } = page();
    const layer = new EmergencyLayer(screen);
    const root = document.getElementById('emergency')!;
    expect(screen.nextElementSibling).toBe(root);
    expect(root.nextElementSibling).toBe(diagnostics);
    const mutations: MutationRecord[] = [];
    const observer = new MutationObserver((records) => mutations.push(...records));
    for (const el of [stage, screen])
      observer.observe(el, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });

    expect(layer.show(MESSAGE)).toBe(true);
    expect(root.hidden).toBe(false);
    expect(layer.shownId).toBe(MESSAGE.id);
    expect(root.textContent).toContain('Evacuate now');
    layer.hide();
    expect(root.hidden).toBe(true);
    expect(root.textContent).toBe('');
    layer.show({ ...MESSAGE, id: '0b1e0f8a-7c2d-4e5f-9a6b-1c2d3e4f5a62' });
    layer.dispose();
    await Promise.resolve();

    expect(observer.takeRecords().concat(mutations)).toEqual([]);
    expect(stage.firstElementChild).toBe(playing);
    expect(screen.textContent).toBe('a slate');
    expect(root.hidden).toBe(true);
  });

  it('covers the whole window when nothing is published', () => {
    const { screen } = page();
    const layer = new EmergencyLayer(screen);
    layer.show(MESSAGE);
    const box = document.querySelector('.emergency-box')!;
    expect(rectOf(box)).toEqual({ x: 0, y: 0, width: innerWidth, height: innerHeight });
    layer.dispose();
  });

  it('covers the content rectangle of the active manifest, scaled and turned as the stage lays it out', () => {
    const { screen } = page();
    const layer = new EmergencyLayer(screen);
    const band = makeManifestV2([], {
      canvas: { width: 1920, height: 1080 },
      contentRect: { x: 0, y: 810, width: 1920, height: 270 },
    });
    layer.setFrame(band);
    layer.show(MESSAGE);
    const box = document.querySelector('.emergency-box')!;
    const expected = layoutBoxes(
      band,
      new Map([[0, band]]),
      { width: innerWidth, height: innerHeight },
      band.contentRect,
    )!;
    const rect = expected.boxes.get(0)!;
    const got = rectOf(box);
    expect(got.x).toBeCloseTo(expected.canvas.x + rect.x, 0);
    expect(got.y).toBeCloseTo(expected.canvas.y + rect.y, 0);
    expect(got.width).toBeCloseTo(rect.width, 0);
    expect(got.height).toBeCloseTo(rect.height, 0);

    // Mounted on its side: the message turns with the content, inside the window.
    layer.setFrame({ ...band, rotation: 90 });
    const turned = rectOf(box);
    expect(turned.x).toBeGreaterThanOrEqual(-0.5);
    expect(turned.y).toBeGreaterThanOrEqual(-0.5);
    expect(turned.x + turned.width).toBeLessThanOrEqual(innerWidth + 0.5);
    expect(turned.y + turned.height).toBeLessThanOrEqual(innerHeight + 0.5);
    expect(getComputedStyle(document.querySelector('.emergency-frame')!).transform).not.toBe(
      'none',
    );
    layer.dispose();
  });

  it('leaves the layer empty and hidden, and does not throw, when a message cannot be drawn', () => {
    const { screen } = page();
    const layer = new EmergencyLayer(screen);
    const broken = { ...MESSAGE, severity: 'unknown' } as unknown as EmergencyHeartbeatMessage;
    expect(layer.show(broken)).toBe(false);
    expect(layer.shownId).toBeNull();
    expect(document.getElementById('emergency')?.hidden).toBe(true);
    layer.dispose();
  });
});
