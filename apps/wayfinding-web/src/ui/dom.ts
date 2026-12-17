/** Small DOM helpers. Text is always set through textContent; no HTML strings anywhere. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options: { className?: string; text?: string } = {},
  children: readonly Node[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (options.className !== undefined) node.className = options.className;
  if (options.text !== undefined) node.textContent = options.text;
  for (const child of children) node.append(child);
  return node;
}

export function requireElement<T extends HTMLElement>(
  id: string,
  type: { new (): T; prototype: T },
): T {
  const node = document.getElementById(id);
  if (!(node instanceof type)) throw new Error(`index.html is missing #${id}`);
  return node;
}

/**
 * Sets an element's text, and hides it when there is none. Unchanged text is not written again,
 * so a live region announces a line only when it really changes.
 */
export function setLine(node: HTMLElement, text: string | null): void {
  const value = text ?? '';
  if (node.textContent !== value) node.textContent = value;
  node.hidden = text === null;
}
