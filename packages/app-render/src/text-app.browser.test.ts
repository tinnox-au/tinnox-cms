// The Text app's size, weight and side (CMS-200), drawn in Chromium in zones of several shapes.
// Boxes are compared with each other and with the zone, and sizes with written numbers: never with
// a width that the host's fonts decide.
import type { TextSettings } from '@tinnox/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { renderApp, type AppEnv, type AppView, type TextSizeFit } from './render.ts';

type Shape = readonly [width: number, height: number];
/** Landscape, portrait and square full HD, a band, a column and an LED panel. */
const SHAPES: readonly Shape[] = [
  [1920, 1080],
  [1080, 1920],
  [1080, 1080],
  [1920, 162],
  [300, 1080],
  [192, 96],
];
const SIZES = ['small', 'medium', 'large'] as const;
const PLAIN: TextSettings = {
  heading: 'Lift closed',
  body: 'Use lift 3',
  textColour: '#ffffff',
  backgroundColour: '#000000',
};
/** A heading and a message at their limits, in ordinary words. */
const LONGEST: TextSettings = {
  ...PLAIN,
  heading: 'Building notice for every tenant on levels one to twenty now',
  body: 'The loading dock is closed on Saturday while the floor is resurfaced. Deliveries go to the Collins Street entrance between 7 am and 11 am. Please tell your couriers, and call the building manager with any question about access, parking or the goods lift during the works. Thank you.',
};

const mounted: AppView[] = [];
afterEach(() => {
  for (const view of mounted.splice(0)) {
    view.dispose();
    view.element.parentElement?.remove();
  }
});

interface Drawing {
  readonly root: HTMLElement;
  readonly heading: HTMLElement;
  readonly message: HTMLElement;
  /** Font sizes, in px. */
  readonly headingSize: number;
  readonly messageSize: number;
  /** The last thing the preview was told, undefined when nothing was. */
  readonly overflowing: boolean | undefined;
  readonly fit: TextSizeFit | undefined;
}

async function draw(
  settings: TextSettings,
  [width, height]: Shape,
  env: Partial<AppEnv> = {},
): Promise<Drawing> {
  const zone = document.createElement('div');
  zone.style.setProperty('position', 'relative');
  zone.style.setProperty('width', `${String(width)}px`);
  zone.style.setProperty('height', `${String(height)}px`);
  document.body.append(zone);
  let overflowing: boolean | undefined;
  let fit: TextSizeFit | undefined;
  const view = renderApp(
    { type: 'text', settings },
    {
      now: () => 0,
      timeZone: null,
      reducedMotion: false,
      onOverflow: (value) => (overflowing = value),
      onSizeFit: (value) => (fit = value),
      ...env,
    },
  );
  zone.append(view.element);
  mounted.push(view);
  await view.ready;
  const holding = (text: string): HTMLElement => {
    const el = [...view.element.querySelectorAll<HTMLElement>('div')].find(
      (div) => div.childElementCount === 0 && div.textContent === text,
    );
    return el ?? document.createElement('div');
  };
  const heading = holding(settings.heading);
  const message = holding(settings.body);
  const size = (el: HTMLElement) => parseFloat(getComputedStyle(el).fontSize);
  return {
    root: view.element,
    heading,
    message,
    headingSize: size(heading),
    messageSize: size(message),
    overflowing,
    fit,
  };
}

/** The box of each line of text. */
function lines(el: HTMLElement): DOMRect[] {
  const range = document.createRange();
  range.selectNodeContents(el);
  return [...range.getClientRects()].filter((rect) => rect.width > 0);
}

/** The lines that reach past the zone, by more than the pixel that rounding costs. */
function outside(drawing: Drawing): DOMRect[] {
  const zone = drawing.root.getBoundingClientRect();
  return [...lines(drawing.heading), ...lines(drawing.message)].filter(
    (line) =>
      line.left < zone.left - 1 ||
      line.right > zone.right + 1 ||
      line.top < zone.top - 1 ||
      line.bottom > zone.bottom + 1,
  );
}

const at = ([width, height]: Shape) => `${String(width)} x ${String(height)}`;

describe('a text app with none of the choices', () => {
  it.each(SHAPES)(
    'is bold, centred and as large as fits in %i x %i, as before them',
    async (...shape) => {
      const drawing = await draw(PLAIN, shape);
      for (const el of [drawing.heading, drawing.message]) {
        expect(getComputedStyle(el).fontWeight).toBe('700');
        expect(getComputedStyle(el).textAlign).toBe('center');
      }
      // The heading is on one line, 1.6 times the message, and the two are as large as fits: at
      // most half the zone's height less its padding, and any larger they would not fit.
      expect(lines(drawing.heading)).toHaveLength(1);
      const block = drawing.message.parentElement;
      const box = block?.parentElement;
      if (!block || !box) throw new Error('no text block');
      expect(drawing.messageSize).toBeLessThanOrEqual(0.5 * box.clientHeight + 0.1);
      block.style.setProperty('font-size', `${String(1.03 * drawing.messageSize)}px`);
      expect(
        block.scrollWidth > box.clientWidth ||
          block.scrollHeight > box.clientHeight ||
          lines(drawing.heading).length > 1 ||
          1.03 * drawing.messageSize > 0.5 * box.clientHeight,
      ).toBe(true);
      expect(drawing.headingSize / drawing.messageSize).toBeCloseTo(1.6, 2);
      expect(drawing.overflowing).toBe(false);
      expect(drawing.fit).toBeUndefined();
    },
  );
});

describe('the size of a text app', () => {
  // Worked out by hand: the zone less 4% of its short side on each edge, the square root of that
  // area, and divided by 18, 12.5 and 9.
  it.each([
    [
      [1920, 1080],
      [75.0, 108.0, 150.0],
    ],
    [
      [1080, 1920],
      [75.0, 108.0, 150.0],
    ],
    [
      [1080, 1080],
      [55.2, 79.5, 110.4],
    ],
    [
      [1920, 540],
      [53.6, 77.2, 107.3],
    ],
  ] as const)('is the same share of the zone %j whatever the text', async (shape, sizes) => {
    for (const [i, textSize] of SIZES.entries()) {
      for (const settings of [
        PLAIN,
        { ...PLAIN, heading: '' },
        { ...PLAIN, body: 'Ask at reception' },
      ]) {
        const drawing = await draw({ ...settings, textSize }, shape);
        expect(drawing.messageSize, textSize).toBeCloseTo(sizes[i] ?? 0, 0);
        expect(drawing.fit, textSize).toBe('fits');
        expect(drawing.overflowing, textSize).toBe(false);
      }
    }
  });

  it('is the same for a heading with and without a message', async () => {
    for (const textSize of SIZES) {
      const both = await draw({ ...PLAIN, textSize }, [1920, 1080]);
      const alone = await draw({ ...PLAIN, body: '', textSize }, [1920, 1080]);
      expect(alone.headingSize, textSize).toBeCloseTo(both.headingSize, 1);
      expect(both.headingSize / both.messageSize, textSize).toBeCloseTo(1.6, 2);
    }
  });

  it.each(SHAPES)('goes up from small to large in %i x %i', async (...shape) => {
    const drawn: number[] = [];
    for (const textSize of SIZES) {
      const settings: TextSettings = { ...PLAIN, heading: 'Hi', body: '', textSize };
      drawn.push((await draw(settings, shape)).headingSize);
    }
    const [small = 0, medium = 0, large = 0] = drawn;
    expect(medium).toBeGreaterThan(1.2 * small);
    expect(large).toBeGreaterThan(1.2 * medium);
  });

  it('wraps a heading at the size chosen, where automatic would keep it on one line', async () => {
    const settings: TextSettings = { ...PLAIN, heading: 'Welcome to the building', body: '' };
    const large = await draw({ ...settings, textSize: 'large' }, [1920, 1080]);
    expect(large.fit).toBe('fits');
    expect(lines(large.heading).length).toBeGreaterThan(1);
    const automatic = await draw(settings, [1920, 1080]);
    expect(lines(automatic.heading)).toHaveLength(1);
  });
});

describe('text too long for the size chosen', () => {
  it.each(SHAPES)('shrinks to stay whole in %i x %i, and says so', async (...shape) => {
    const drawing = await draw({ ...LONGEST, textSize: 'large' }, shape);
    expect(outside(drawing), at(shape)).toEqual([]);
    expect(drawing.fit).toBe('smaller');
    // It is drawn no smaller than the last resort of every app: a 24th of the short side.
    expect(drawing.messageSize).toBeGreaterThanOrEqual(Math.min(...shape) / 24 - 0.1);
  });

  it('is reported as too long to read only under a 12th of the short side, or under Small', async () => {
    // Small on a square is under a 12th by choice: no warning while the text fits at it.
    const small = await draw({ ...PLAIN, textSize: 'small' }, [1080, 1080]);
    expect(small.messageSize).toBeLessThan(1080 / 12);
    expect([small.fit, small.overflowing]).toEqual(['fits', false]);

    const feeds = { ...PLAIN, body: Array<string>(40).fill('a').join('\n') };
    for (const textSize of SIZES) {
      const cut = await draw({ ...feeds, textSize }, [1920, 1080]);
      expect([cut.fit, cut.overflowing], textSize).toEqual(['smaller', true]);
    }
  });

  it('keeps a word whole by shrinking it, down to a 12th of the short side, and says so', async () => {
    // Large is 150 px and a 12th 90: this word is wider than the zone at the one and not at the other.
    const settings: TextSettings = { ...PLAIN, heading: '', body: 'Accommodation' };
    const drawing = await draw({ ...settings, textSize: 'large' }, [1080, 1920]);
    expect(lines(drawing.message)).toHaveLength(1);
    expect([drawing.fit, drawing.overflowing]).toEqual(['smaller', false]);
    expect(drawing.messageSize).toBeGreaterThanOrEqual(1080 / 12 - 0.1);
  });

  // Alone, the heading is what must stay readable: not a message size at which nothing is drawn.
  it.each([
    [1080, 1080],
    [1080, 1920],
    [480, 1080],
  ] as const)(
    'keeps the words of a heading alone whole down to a 12th of the short side in %i x %i',
    async (...shape) => {
      for (const heading of [
        'WARNING MAINTENANCE WORK IN PROGRESS ON LEVELS TWO AND THREE',
        'Congratulations',
        'ACCOMMODATION',
      ]) {
        for (const textSize of SIZES) {
          const drawing = await draw({ ...PLAIN, heading, body: '', textSize }, shape);
          const what = `${textSize} ${heading}`;
          expect(['fits', 'smaller'], what).toContain(drawing.fit);
          expect(drawing.overflowing, what).toBe(false);
          // Or at the size chosen, where that is under a 12th: Small on a square.
          if (drawing.fit === 'smaller') {
            expect(drawing.headingSize, what).toBeGreaterThanOrEqual(Math.min(...shape) / 12 - 0.1);
          }
          expect(outside(drawing), what).toEqual([]);
        }
      }
    },
  );

  // Whole, a longer word would have to shrink out of reading size and take the rest with it.
  it.each([20, 30, 40, 50, 60])(
    'splits an address of %i more characters at the size chosen, as automatic does, and says so',
    async (length) => {
      const body = `Visit https://example.com/${'a'.repeat(length)}`;
      for (const textSize of SIZES) {
        const drawing = await draw({ ...PLAIN, heading: '', body, textSize }, [1080, 1920]);
        const chosen = Math.sqrt(993.6 * 1833.6) / { small: 18, medium: 12.5, large: 9 }[textSize];
        expect(drawing.messageSize, textSize).toBeCloseTo(chosen, 0);
        expect([drawing.fit, drawing.overflowing], textSize).toEqual(['split', false]);
        expect(outside(drawing), textSize).toEqual([]);
      }
    },
  );

  it('says that a word is split and the text smaller when both are so', async () => {
    const body = `Visit https://example.com/${'a'.repeat(40)}. ${'Use the main entrance. '.repeat(8)}`;
    const settings: TextSettings = { ...PLAIN, heading: '', body: body.trim(), textSize: 'large' };
    const drawing = await draw(settings, [1080, 1920]);
    expect(drawing.messageSize).toBeLessThan(Math.sqrt(993.6 * 1833.6) / 9 - 1);
    expect([drawing.fit, drawing.overflowing]).toEqual(['split-smaller', false]);
    expect(outside(drawing)).toEqual([]);
  });

  it('says it fits once the zone has room', async () => {
    const said: TextSizeFit[] = [];
    const settings: TextSettings = { ...PLAIN, heading: 'Hello', body: '', textSize: 'large' };
    const drawing = await draw(settings, [160, 1000], {
      onSizeFit: (value) => said.push(value),
    });
    expect(said.at(-1)).not.toBe('fits');
    drawing.root.parentElement?.style.setProperty('width', '1000px');
    await expect.poll(() => said.at(-1)).toBe('fits');
  });
});

describe('the side of a text app', () => {
  it.each(SHAPES)('starts or ends every line at one edge in %i x %i', async (...shape) => {
    for (const textSize of [undefined, 'large'] as const) {
      const size = textSize === undefined ? {} : { textSize };
      for (const textAlign of ['left', 'right'] as const) {
        const drawing = await draw({ ...LONGEST, ...size, textAlign }, shape);
        const zone = drawing.root.getBoundingClientRect();
        const padding = parseFloat(getComputedStyle(drawing.root).paddingLeft);
        for (const line of [...lines(drawing.heading), ...lines(drawing.message)]) {
          const gap = textAlign === 'left' ? line.left - zone.left : zone.right - line.right;
          // A line that wraps may keep the space it broke at, which is under a character wide.
          expect(Math.abs(gap - padding), `${at(shape)} ${textAlign}`).toBeLessThan(
            1 + 0.5 * drawing.headingSize,
          );
        }
        expect(outside(drawing), `${at(shape)} ${textAlign}`).toEqual([]);
      }
    }
  });

  it.each(SHAPES)('keeps a word wider than the zone whole in %i x %i', async (...shape) => {
    const word = `https://cdn.example.com/${'a'.repeat(200)}`;
    for (const textAlign of ['left', 'right'] as const) {
      for (const textSize of SIZES) {
        const drawing = await draw({ ...PLAIN, body: word, textAlign, textSize }, shape);
        expect(outside(drawing), `${at(shape)} ${textAlign} ${textSize}`).toEqual([]);
      }
    }
  });
});

describe('the weight of a text app', () => {
  it('is normal for the heading and the message, and changes neither size nor side', async () => {
    const bold = await draw({ ...PLAIN, textSize: 'medium' }, [1920, 1080]);
    const normal = await draw({ ...PLAIN, textSize: 'medium', textWeight: 'normal' }, [1920, 1080]);
    expect(getComputedStyle(normal.heading).fontWeight).toBe('400');
    expect(getComputedStyle(normal.message).fontWeight).toBe('400');
    expect(normal.messageSize).toBe(bold.messageSize);
    expect(getComputedStyle(normal.message).textAlign).toBe('center');
  });
});

describe('what the choices leave alone', () => {
  it('draws the same with reduced motion, in the colours chosen, and moves nothing', async () => {
    const settings: TextSettings = {
      ...PLAIN,
      textColour: '#102030',
      backgroundColour: '#fedcba',
      textSize: 'large',
      textWeight: 'normal',
      textAlign: 'right',
    };
    const [moving, still] = [
      await draw(settings, [1920, 1080]),
      await draw(settings, [1920, 1080], { reducedMotion: true }),
    ];
    expect(still.root.isEqualNode(moving.root)).toBe(true);
    for (const { root, message } of [moving, still]) {
      expect(root.getAnimations({ subtree: true })).toEqual([]);
      expect(getComputedStyle(message).color).toBe('rgb(16, 32, 48)');
      expect(getComputedStyle(root).backgroundColor).toBe('rgb(254, 220, 186)');
    }
  });
});
