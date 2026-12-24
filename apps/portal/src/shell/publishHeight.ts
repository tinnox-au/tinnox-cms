import type { RefCallback } from 'react';

/**
 * A ref callback that keeps an element's drawn height in a custom property of the root element,
 * for the styles that must know how much of the page it covers (shell.css, `--tx-covered-h`), and
 * removes it when the element goes. Declare it once at module level, or React runs it again after
 * each render.
 */
export function publishHeight(property: `--tx-${string}`): RefCallback<HTMLElement> {
  return (element: HTMLElement) => {
    const { style } = document.documentElement;
    const write = (): void => {
      style.setProperty(property, `${String(element.getBoundingClientRect().height)}px`);
    };
    write();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(write) : null;
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      style.removeProperty(property);
    };
  };
}
