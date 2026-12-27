import type { StepIcon } from '../core/steps.ts';

// Small line icons, built as SVG elements (no HTML strings, no inline style: the content policy
// refuses both). Each is decorative: the text beside it says the same, so it is hidden from
// screen readers. They take the colour of their text (`currentColor`).

const SVG = 'http://www.w3.org/2000/svg';

/** Line drawings on a 24 by 24 grid: one or more path data strings each. */
const DRAWINGS: Readonly<Record<StepIcon | 'swap' | 'search' | 'close', readonly string[]>> = {
  straight: ['M12 20V5', 'M6 11l6-6 6 6'],
  left: ['M17 20v-7a3 3 0 0 0-3-3H6', 'M10 6l-4 4 4 4'],
  right: ['M7 20v-7a3 3 0 0 1 3-3h8', 'M14 6l4 4-4 4'],
  around: ['M9 20V9a4 4 0 0 1 8 0v4', 'M13 10l4 4 4-4'],
  // A car with its two ways; steps; and a slope for an escalator, a ramp or a travelator.
  lift: ['M5 3h14v18H5z', 'M9 10l3-3 3 3', 'M9 14l3 3 3-3'],
  stairs: ['M4 19h4v-4h4v-4h4V7h4', 'M15 4h5v5'],
  slope: ['M3 18h4.5L16 8h5', 'M17.5 4.5L21 8l-3.5 3.5'],
  arrive: [
    'M12 21s-6-5.5-6-10a6 6 0 0 1 12 0c0 4.5-6 10-6 10z',
    'M12 13a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  ],
  swap: ['M8 4v16', 'M4 8l4-4 4 4', 'M16 20V4', 'M12 16l4 4 4-4'],
  search: ['M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13z', 'M15.5 15.5L20 20'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
};

export type IconName = keyof typeof DRAWINGS;

export function icon(name: IconName, className = 'icon'): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  for (const d of DRAWINGS[name]) {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}
