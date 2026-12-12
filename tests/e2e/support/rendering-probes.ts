/**
 * Browser-side measurements of what the player draws (FCU-01, FCU-02), bundled into the page by
 * stackless-player.ts. Every check compares rendered boxes with each other and with the window,
 * never with a pixel width a font decides, so it holds on any host's fonts: the text's own line
 * boxes come from Range.getClientRects, as EAU-03 measures them (see textLines for the one
 * correction a font's metrics need).
 */
import { renderApp } from '@tinnox/app-render';
import type { AppContent } from '@tinnox/contracts';

/** Half a pixel for element boxes, one for text lines (glyph boxes land on fractions). */
const BOX_SLACK = 0.5;
const LINE_SLACK = 1;

function describe(el: Element): string {
  return el.className === ''
    ? el.tagName.toLowerCase()
    : `${el.tagName.toLowerCase()}.${el.className}`;
}

function snippet(text: string): string {
  return text.length > 24 ? `${text.slice(0, 24)}…` : text;
}

/**
 * Each line of each text node under `root`, with the text it holds: across, the text's own
 * extent (Range.getClientRects); up and down, that extent kept inside the element that holds
 * the text. A glyph's content area is the font's ascent and descent, which in some faces (Thai,
 * Devanagari, emoji) is taller than the line-height the app sets, so it overhangs its line by an
 * amount the host's fonts decide; the element's box is where layout put the line.
 */
function textLines(root: Node): { text: string; rect: DOMRect }[] {
  const lines: { text: string; rect: DOMRect }[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const holder = node.parentElement?.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      if (rect.width === 0 || rect.height === 0) continue;
      const top = holder === undefined ? rect.top : Math.max(rect.top, holder.top);
      const bottom = holder === undefined ? rect.bottom : Math.min(rect.bottom, holder.bottom);
      lines.push({
        text: node.textContent ?? '',
        rect: bottom > top ? new DOMRect(rect.left, top, rect.width, bottom - top) : rect,
      });
    }
  }
  return lines;
}

function overlap(a: DOMRect, b: DOMRect, slack: number): boolean {
  return (
    Math.min(a.right, b.right) - Math.max(a.left, b.left) > slack &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > slack
  );
}

const px = (n: number): string => n.toFixed(1);

/**
 * What is wrong with the information screen on show, as findings; none when it holds FCU-01's
 * required property: every text is inside the window sideways and wraps instead of being cut,
 * nothing starts above the window where scrolling cannot reach it (the screen may scroll down),
 * no two parts overlap, and the pairing code is whole in the window without scrolling. The
 * pairing code is held to BOX_SLACK (half a pixel) like every other box; the check this replaced
 * in 09-review-round-2.spec.ts allowed none, so this bound is half a pixel looser. Where the
 * wall corner (CMS-86: pairing, unregistered) is drawn, it is whole in the window and overlaps no
 * part of the card.
 * Known failures that this probe and drawApp must report are drawn in
 * 17-rendering-properties.spec.ts (TST-2).
 */
export function screenProblems(): string[] {
  const root = document.getElementById('screen');
  const card = root?.querySelector('.card');
  if (root === null || card === null || card === undefined)
    return ['no information screen is shown'];
  root.scrollTop = 0;
  root.scrollLeft = 0;
  const width = document.documentElement.clientWidth;
  const height = document.documentElement.clientHeight;
  const found: string[] = [];
  if (root.scrollWidth > root.clientWidth + 1) {
    found.push(
      `the screen scrolls sideways: ${root.scrollWidth} px of content in ${root.clientWidth}`,
    );
  }
  const shown = [...card.children].filter((el) => getComputedStyle(el).display !== 'none');
  for (const el of shown) {
    const box = el.getBoundingClientRect();
    const name = describe(el);
    if (box.left < -BOX_SLACK || box.right > width + BOX_SLACK) {
      found.push(
        `${name} spans ${px(box.left)} to ${px(box.right)}, outside the window's ${width} px`,
      );
    }
    if (box.top < -BOX_SLACK) {
      found.push(
        `${name} starts ${px(-box.top)} px above the window, where scrolling cannot reach`,
      );
    }
    if (el.scrollWidth > el.clientWidth + 1) {
      found.push(`${name} is cut sideways: ${el.scrollWidth} px of text in ${el.clientWidth}`);
    }
  }
  for (const { text, rect } of textLines(card)) {
    if (rect.left < -LINE_SLACK || rect.right > width + LINE_SLACK) {
      found.push(
        `the line of "${snippet(text)}" spans ${px(rect.left)} to ${px(rect.right)}, outside the window's ${width} px`,
      );
    }
    if (rect.top < -LINE_SLACK || rect.bottom > root.scrollHeight + LINE_SLACK) {
      found.push(`the line of "${snippet(text)}" lies outside what the screen scrolls to`);
    }
  }
  shown.forEach((a, i) => {
    for (const b of shown.slice(i + 1)) {
      if (overlap(a.getBoundingClientRect(), b.getBoundingClientRect(), BOX_SLACK)) {
        found.push(`${describe(a)} and ${describe(b)} overlap`);
      }
    }
  });
  // A wall corner (CMS-86: the pairing and unregistered pages), where styles.css draws it:
  // whole in the window and clear of every part of the card.
  const corner = root.querySelector('.wall-corner');
  if (corner !== null && getComputedStyle(corner).display !== 'none') {
    const box = corner.getBoundingClientRect();
    if (
      box.top < -BOX_SLACK ||
      box.left < -BOX_SLACK ||
      box.bottom > height + BOX_SLACK ||
      box.right > width + BOX_SLACK
    ) {
      found.push(`the wall corner is not whole in the ${width}×${height} window`);
    }
    for (const el of shown) {
      if (overlap(box, el.getBoundingClientRect(), BOX_SLACK)) {
        found.push(`the wall corner and ${describe(el)} overlap`);
      }
    }
  }
  const code = card.querySelector('.code')?.getBoundingClientRect();
  if (
    code !== undefined &&
    (code.top < -BOX_SLACK ||
      code.left < -BOX_SLACK ||
      code.bottom > height + BOX_SLACK ||
      code.right > width + BOX_SLACK)
  ) {
    found.push(
      `the pairing code (${px(code.left)}, ${px(code.top)} to ${px(code.right)}, ${px(code.bottom)}) is not whole in the ${width}×${height} window`,
    );
  }
  return found;
}

/**
 * Whether a text element of the screen on show holds a word wider than its box: with breaking
 * inside words turned off for the measurement, it would be cut. The generators' self-check: the
 * property must meet the case FCU-01 is about.
 */
export function screenHasWordWiderThanItsBox(): boolean {
  const card = document.querySelector('#screen .card');
  if (card === null) return false;
  return [...card.querySelectorAll<HTMLElement>('h1, p, .code, button')].some((el) => {
    if (getComputedStyle(el).display === 'none') return false;
    el.style.setProperty('overflow-wrap', 'normal');
    const wider = el.scrollWidth > el.clientWidth + 1;
    el.style.removeProperty('overflow-wrap');
    return wider;
  });
}

/** What drawing an app in a box showed. */
export interface AppDrawing {
  /** Text lines outside the app's box (for a moving ticker, above or below it only). */
  readonly cut: readonly string[];
  /** Those of `cut` that reach past the left or right edge (a word wider than its box). */
  readonly cutSideways: readonly string[];
  /** A part outside the box, or a caption over the code. */
  readonly misplaced: readonly string[];
  /** The last overflow report, false when none came. */
  readonly reported: boolean;
  /** The fit broke a word wider than its box (overflow-wrap: anywhere). */
  readonly brokeWords: boolean;
  /** The first fit did not come within five seconds. */
  readonly timedOut: boolean;
  /**
   * A QR app, in px from the top of the box: the code's bottom, the gap the app keeps between
   * code and caption (its padding), and the top of each line of text. Null for any other app.
   */
  readonly qr: {
    readonly codeBottom: number;
    readonly gap: number;
    readonly lineTops: readonly number[];
  } | null;
}

/** Draws `content` with the real renderApp in a box of `width`×`height` CSS px and measures it. */
export async function drawApp(
  content: AppContent,
  { width, height }: { width: number; height: number },
  env: { now: number; timeZone: string | null; reducedMotion: boolean },
): Promise<AppDrawing> {
  document.getElementById('probe')?.remove();
  // The player's zone: positioned, its size from the stage, overflow hidden (.content, .layer).
  const frame = document.createElement('div');
  frame.id = 'probe';
  for (const [name, value] of Object.entries({
    position: 'absolute',
    left: '0',
    top: '0',
    width: `${String(width)}px`,
    height: `${String(height)}px`,
    overflow: 'hidden',
  })) {
    frame.style.setProperty(name, value);
  }
  document.body.append(frame);
  const reports: boolean[] = [];
  const view = renderApp(content, {
    now: () => env.now,
    timeZone: env.timeZone,
    reducedMotion: env.reducedMotion,
    onOverflow: (overflowing) => reports.push(overflowing),
  });
  frame.append(view.element);
  const timedOut = await Promise.race([
    view.ready.then(() => false),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 5000)),
  ]);
  const box = view.element.getBoundingClientRect();
  const moving = content.type === 'ticker' && !env.reducedMotion;
  const cut: string[] = [];
  const cutSideways: string[] = [];
  const lines = textLines(view.element);
  for (const { text, rect } of lines) {
    // A moving ticker runs past both ends by design; it must still sit inside the band.
    const sideways =
      !moving && (rect.left < box.left - LINE_SLACK || rect.right > box.right + LINE_SLACK);
    if (sideways || rect.top < box.top - LINE_SLACK || rect.bottom > box.bottom + LINE_SLACK) {
      const where = `"${snippet(text)}" at ${px(rect.left - box.left)}, ${px(rect.top - box.top)} to ${px(rect.right - box.left)}, ${px(rect.bottom - box.top)} in ${px(box.width)}×${px(box.height)}`;
      cut.push(where);
      if (sideways) cutSideways.push(where);
    }
  }
  const misplaced: string[] = [];
  const code = view.element.querySelector('svg')?.getBoundingClientRect();
  if (code !== undefined) {
    if (
      code.left < box.left - BOX_SLACK ||
      code.top < box.top - BOX_SLACK ||
      code.right > box.right + BOX_SLACK ||
      code.bottom > box.bottom + BOX_SLACK
    ) {
      misplaced.push(`the QR code (${px(code.width)}×${px(code.height)}) reaches outside its zone`);
    }
    for (const { text, rect } of lines) {
      if (overlap(rect, code, LINE_SLACK))
        misplaced.push(`the caption "${snippet(text)}" lies over the QR code`);
    }
  }
  const qr =
    code === undefined
      ? null
      : {
          codeBottom: code.bottom - box.top,
          gap: parseFloat(getComputedStyle(view.element).paddingTop),
          lineTops: lines.map(({ rect }) => rect.top - box.top),
        };
  const brokeWords = [...view.element.querySelectorAll<HTMLElement>('*')].some(
    (el) => el.style.getPropertyValue('overflow-wrap') === 'anywhere',
  );
  view.dispose();
  frame.remove();
  return {
    cut,
    cutSideways,
    misplaced,
    reported: reports.at(-1) ?? false,
    brokeWords,
    timedOut,
    qr,
  };
}
