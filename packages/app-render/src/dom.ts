// The DOM helpers the app builders share: styles through `style.setProperty`, never a style
// attribute; text through `textContent`; SVG through `createElementNS`.

export type Styles = Record<string, string>;

const SVG_NS = 'http://www.w3.org/2000/svg';

export const px = (n: number): string => `${String(n)}px`;

export function setStyles(el: HTMLElement | SVGElement, styles: Styles): void {
  for (const [name, value] of Object.entries(styles)) el.style.setProperty(name, value);
}

export function div(styles: Styles, text?: string): HTMLDivElement {
  const el = document.createElement('div');
  setStyles(el, styles);
  if (text !== undefined) el.textContent = text;
  return el;
}

export function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Record<string, string>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  return el;
}
