import {
  EMERGENCY_FIT,
  EMERGENCY_SEVERITY_LABELS,
  type EmergencyContent,
  type EmergencySeverity,
} from '@tinnox/contracts';
import { fitText, LINE_HEIGHT } from './fit.ts';

/**
 * The emergency message as the player draws it over everything else (CMS-14,
 * docs/portal-v2/stage-c-emergency.md sections 1.1 and 9). Text only, set with textContent and
 * styled through CSSOM, as the Text app; nothing is fetched and nothing moves.
 */

/**
 * The three fixed colour pairs (section 9): each at 7:1 or better, WCAG AAA for text, held by a
 * test. The operator chooses no colour.
 */
export const EMERGENCY_COLOURS: {
  readonly [S in EmergencySeverity]: { readonly background: string; readonly text: string };
} = Object.freeze({
  emergency: { background: '#9b0000', text: '#ffffff' },
  warning: { background: '#ffb000', text: '#000000' },
  notice: { background: '#0b3d91', text: '#ffffff' },
});

/**
 * The shape beside the severity word, so the severity is never told by colour alone: an octagon,
 * a triangle and a circle, each with its mark cut out in the background colour. 24-unit box.
 */
const SHAPES: {
  readonly [S in EmergencySeverity]: { readonly outline: string; readonly mark: string };
} = {
  emergency: {
    outline: 'M7.03 1h9.94L23 7.03v9.94L16.97 23H7.03L1 16.97V7.03z',
    mark: 'M10.75 5h2.5v9.5h-2.5zM10.75 16.5h2.5v2.5h-2.5z',
  },
  warning: {
    outline: 'M12 1.5L23 22H1z',
    mark: 'M10.9 8.5h2.2v7h-2.2zM10.9 17h2.2v2.2h-2.2z',
  },
  notice: {
    outline: 'M12 1a11 11 0 1 0 0.001 0z',
    mark: 'M10.75 10h2.5v8.5h-2.5zM10.75 5.5h2.5v2.5h-2.5z',
  },
};

const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
const SVG_NS = 'http://www.w3.org/2000/svg';
/** The heading is twice the body size, the ratio of both pairs of floors in `EMERGENCY_FIT`. */
const HEADING_EM = EMERGENCY_FIT.headingMinFraction / EMERGENCY_FIT.bodyMinFraction;
/** The largest body size tried, as a fraction of the short side (the heading is twice it). */
const BODY_MAX_FRACTION = 1 / 10;
/** Line heights of the fit table (packages/contracts/src/emergency-fit.test.ts). */
const LINE = { heading: String(LINE_HEIGHT), body: '1.3' };

export interface EmergencyMessageView {
  readonly severity: EmergencySeverity;
  readonly content: EmergencyContent;
}

/** The sizes the last fit chose, in px. */
export interface EmergencyFit {
  readonly bodyPx: number;
  readonly headingPx: number;
  /** The short side of the box the message was fitted in. */
  readonly shortSide: number;
  /** The text did not fit even at the last floors, and is clipped. */
  readonly clipped: boolean;
}

export interface EmergencyView {
  /** Fills its container (position:absolute; inset:0); the container must be positioned. */
  readonly element: HTMLElement;
  /** Resolves after the first fit. */
  readonly ready: Promise<void>;
  /** The sizes of the last fit; null before the first. */
  fit(): EmergencyFit | null;
  dispose(): void;
}

type Styles = Record<string, string>;

function setStyles(el: HTMLElement | SVGElement, styles: Styles): void {
  for (const [name, value] of Object.entries(styles)) el.style.setProperty(name, value);
}

function div(styles: Styles, text?: string): HTMLDivElement {
  const el = document.createElement('div');
  setStyles(el, styles);
  if (text !== undefined) el.textContent = text;
  return el;
}

function shape(severity: EmergencySeverity): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('data-shape', severity);
  setStyles(svg, { width: '1.2em', height: '1.2em', flex: 'none' });
  const outline = document.createElementNS(SVG_NS, 'path');
  outline.setAttribute('d', SHAPES[severity].outline);
  outline.setAttribute('fill', EMERGENCY_COLOURS[severity].text);
  const mark = document.createElementNS(SVG_NS, 'path');
  mark.setAttribute('d', SHAPES[severity].mark);
  mark.setAttribute('fill', EMERGENCY_COLOURS[severity].background);
  svg.append(outline, mark);
  return svg;
}

/**
 * Draws the message into a new element that fills its container. Fitted as section 9 and
 * `EMERGENCY_FIT` say: the largest size that fits, never below the `*Min` floors while the text
 * fits there; text that does not (capitals, long words, a square panel) wraps, then breaks long
 * words, then shrinks down to the `*Last` floors; only what does not fit even there is clipped.
 */
export function renderEmergency(message: EmergencyMessageView): EmergencyView {
  const { severity, content } = message;
  const colours = EMERGENCY_COLOURS[severity];
  const root = div({
    position: 'absolute',
    inset: '0',
    overflow: 'hidden',
    display: 'flex',
    'align-items': 'center',
    'justify-content': 'center',
    'text-align': 'center',
    'box-sizing': 'border-box',
    'background-color': colours.background,
    color: colours.text,
    'font-family': FONT,
    'font-weight': '700',
  });
  root.setAttribute('data-severity', severity);
  const column = div({
    width: '100%',
    height: '100%',
    'min-width': '0',
    display: 'flex',
    'flex-direction': 'column',
    'align-items': 'center',
    'justify-content': 'center',
  });
  const block = div({ width: '100%' });
  const label = div({
    display: 'flex',
    'align-items': 'center',
    'justify-content': 'center',
    gap: '0.4em',
    'line-height': LINE.body,
  });
  const word = document.createElement('span');
  word.textContent = EMERGENCY_SEVERITY_LABELS[severity];
  label.append(shape(severity), word);
  label.setAttribute('data-part', 'severity');
  const heading = div({ 'font-size': `${String(HEADING_EM)}em`, 'line-height': LINE.heading });
  heading.textContent = content.heading;
  heading.setAttribute('dir', 'auto');
  heading.setAttribute('data-part', 'heading');
  block.append(label, heading);
  let body: HTMLDivElement | null = null;
  if (content.body !== '') {
    body = div({ 'line-height': LINE.body, 'white-space': 'pre-line' });
    body.textContent = content.body;
    body.setAttribute('dir', 'auto');
    body.setAttribute('data-part', 'body');
    block.append(body);
  }
  column.append(block);
  root.append(column);

  let last: EmergencyFit | null = null;
  let disposed = false;
  let resolveReady!: () => void;
  const ready = new Promise<void>((resolve) => (resolveReady = resolve));

  const layout = (width: number, height: number): void => {
    const short = Math.min(width, height);
    const gap = EMERGENCY_FIT.paddingFraction * short;
    root.style.setProperty('padding', `${String(gap)}px`);
    label.style.setProperty('margin-bottom', `${String(gap)}px`);
    if (body !== null) heading.style.setProperty('margin-bottom', `${String(gap)}px`);
    const min = EMERGENCY_FIT.bodyMinFraction * short;
    const sizes = { max: BODY_MAX_FRACTION * short, min };
    // Each way to wrap, least broken first: the heading on one line, the heading wrapped at
    // spaces, then long words broken anywhere. The largest size that fits wins, whichever way
    // gives it (a wrapped heading often fits larger than one on a single line); at equal sizes
    // the less broken way.
    const ways: (() => void)[] = [
      () => {
        block.style.setProperty('overflow-wrap', 'normal');
        heading.style.setProperty('white-space', 'nowrap');
      },
      () => {
        block.style.setProperty('overflow-wrap', 'normal');
        heading.style.setProperty('white-space', 'normal');
      },
      () => {
        block.style.setProperty('overflow-wrap', 'anywhere');
        heading.style.setProperty('white-space', 'normal');
      },
    ];
    let best: { way: () => void; px: number } | null = null;
    for (const way of ways) {
      way();
      if (fitText(block, column, sizes)) continue;
      const px = Number.parseFloat(block.style.getPropertyValue('font-size'));
      if (best === null || px > best.px) best = { way, px };
    }
    let clipped: boolean;
    if (best !== null) {
      best.way();
      block.style.setProperty('font-size', `${String(best.px)}px`);
      clipped = false;
    } else {
      // Below the usual floors only now, and down to the last ones, words broken anywhere; what
      // still does not fit is cut.
      ways[2]?.();
      clipped = fitText(block, column, {
        max: min,
        min: EMERGENCY_FIT.bodyLastFraction * short,
      });
    }
    const bodyPx = Number.parseFloat(block.style.getPropertyValue('font-size'));
    last = { bodyPx, headingPx: bodyPx * HEADING_EM, shortSide: short, clipped };
  };

  const observer = new ResizeObserver(() => {
    if (disposed) return;
    const width = root.clientWidth;
    const height = root.clientHeight;
    if (width === 0 || height === 0) return;
    layout(width, height);
    resolveReady();
  });
  observer.observe(root, { box: 'border-box' });

  return {
    element: root,
    ready,
    fit: () => last,
    dispose() {
      disposed = true;
      observer.disconnect();
      root.remove();
    },
  };
}
