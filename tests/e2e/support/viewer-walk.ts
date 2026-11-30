/**
 * What the Viewer walk reads from a page (tests/e2e/11-accessibility.spec.ts, adoption plan
 * section 4.5 item 6): its visible text in blocks, and its visible, enabled controls. The rules
 * that judge them are in scripts/lib/viewer-wording.ts.
 */
import { expect, type Locator, type Page } from '@playwright/test';
import {
  judgeViewerStep,
  type PageControl,
  type ViewerRules,
} from '../../../scripts/lib/viewer-wording.ts';

/**
 * The text a sighted reader can see, one block per element laid out as a block (a paragraph, a
 * heading, a cell, a button), with inline elements joined into the sentence they sit in. A
 * select contributes only its chosen option, since the others are not shown; the values of text
 * fields are data, not the portal's words. Text hidden by `display` or `visibility` is skipped;
 * text visually hidden for screen readers is kept, since it is read to someone too.
 */
async function visibleTextBlocks(root: Locator): Promise<string[]> {
  return root.evaluate((rootElement) => {
    const blocks: string[] = [];
    let current = '';
    const flush = (): void => {
      const text = current.replace(/\s+/g, ' ').trim();
      if (text !== '') blocks.push(text);
      current = '';
    };
    const skipped = new Set([
      'script',
      'style',
      'template',
      'noscript',
      'svg',
      'input',
      'textarea',
    ]);
    const walk = (node: Node): void => {
      for (const child of node.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
          current += (child as Text).data;
          continue;
        }
        if (!(child instanceof Element) || skipped.has(child.localName)) continue;
        if (!child.checkVisibility({ visibilityProperty: true })) continue;
        if (child instanceof HTMLSelectElement) {
          flush();
          current = child.selectedOptions[0]?.text ?? '';
          flush();
          continue;
        }
        const display = getComputedStyle(child).display;
        const block = child.localName === 'br' || (display !== 'inline' && display !== 'contents');
        if (block) flush();
        walk(child);
        if (block) flush();
      }
    };
    walk(rootElement);
    flush();
    return blocks;
  });
}

/**
 * The visible controls the reader could use now: fields that can be typed into, chosen or
 * toggled (not disabled, not read-only), and buttons, links, menu items and tabs that are not
 * disabled. The name is the accessible name as far as these controls need it: `aria-label`,
 * then `aria-labelledby`, then a label, then the text; a radio is named by its group, since the
 * group is the one choice.
 * An approximation of the full algorithm: residual RES-53 in docs/security/controls.json.
 */
async function enabledControls(root: Locator): Promise<PageControl[]> {
  return root.evaluate((rootElement) => {
    const textOf = (ids: string): string =>
      ids
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent ?? '')
        .join(' ');
    const nameOf = (element: Element): string => {
      const label = element.getAttribute('aria-label');
      if (label !== null && label.trim() !== '') return label;
      const labelledBy = element.getAttribute('aria-labelledby');
      if (labelledBy !== null) return textOf(labelledBy);
      if (
        element instanceof HTMLInputElement ||
        element instanceof HTMLSelectElement ||
        element instanceof HTMLTextAreaElement
      ) {
        const first = element.labels?.[0];
        if (first !== undefined) {
          // A label wrapping its control would otherwise add the control's own text (the
          // options of a select) to the name.
          const words = first.cloneNode(true) as HTMLElement;
          for (const control of words.querySelectorAll('select, input, textarea')) control.remove();
          return words.textContent ?? '';
        }
        return element.getAttribute('placeholder') ?? element.getAttribute('title') ?? '';
      }
      return (element as HTMLElement).innerText || (element.getAttribute('title') ?? '');
    };
    const groupOf = (radio: Element): Element =>
      radio.closest('[role="radiogroup"], fieldset') ?? radio;
    const groupName = (group: Element): string =>
      group instanceof HTMLFieldSetElement && !group.hasAttribute('aria-label')
        ? (group.querySelector('legend')?.textContent ?? '')
        : nameOf(group);
    const disabled = (element: Element): boolean =>
      element.matches(':disabled') || element.closest('[aria-disabled="true"], [inert]') !== null;
    const controls: { kind: 'field' | 'action'; role: string; name: string }[] = [];
    const fields = rootElement.querySelectorAll(
      'input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="checkbox"], [role="switch"], [role="radio"], [role="slider"], [role="spinbutton"], [role="textbox"], [role="combobox"], [role="searchbox"]',
    );
    for (const field of fields) {
      if (field instanceof HTMLInputElement && field.type === 'hidden') continue;
      if (!field.checkVisibility({ visibilityProperty: true }) || disabled(field)) continue;
      const readOnly =
        ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) &&
          field.readOnly) ||
        field.getAttribute('aria-readonly') === 'true';
      if (readOnly) continue;
      const radio =
        (field instanceof HTMLInputElement && field.type === 'radio') ||
        field.getAttribute('role') === 'radio';
      const role =
        field.getAttribute('role') ??
        (field instanceof HTMLInputElement ? `${field.type} field` : field.localName);
      controls.push({
        kind: 'field',
        role,
        name: (radio ? groupName(groupOf(field)) : nameOf(field)).replace(/\s+/g, ' ').trim(),
      });
    }
    const actions = rootElement.querySelectorAll(
      'button, a[href], summary, [role="button"], [role="link"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="tab"], [role="option"]',
    );
    for (const action of actions) {
      if (!action.checkVisibility({ visibilityProperty: true }) || disabled(action)) continue;
      controls.push({
        kind: 'action',
        role: action.getAttribute('role') ?? action.localName,
        name: nameOf(action).replace(/\s+/g, ' ').trim(),
      });
    }
    return controls;
  });
}

/**
 * Fails, naming the step and each sentence or control, when the page as it is now gives the
 * Viewer an instruction their role cannot follow or a control their role may not use
 * (judgeViewerStep). `rules` holds the walk's lists of accepted sentences and fields. `within`
 * limits the check to part of the page, such as the panel of one tab.
 */
export async function expectViewerWording<Step extends string>(
  page: Page,
  at: Step,
  rules: ViewerRules<Step>,
  within?: Locator,
): Promise<void> {
  const root = within ?? page.locator('body');
  const report = judgeViewerStep(
    at,
    await visibleTextBlocks(root),
    await enabledControls(root),
    rules,
  );
  expect(report, `the Viewer is told or offered what their role cannot do on ${at}`).toEqual([]);
}
