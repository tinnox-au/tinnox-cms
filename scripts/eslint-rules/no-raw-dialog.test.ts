// FCU-06 (step 40): the raw-dialog rule against fixture code. The message is pinned word for
// word (D16): it is what an author reads, and it must name the component to use instead.
import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, it } from 'vitest';
import rule from './no-raw-dialog.ts';

// ESLint looks for global describe and it, which the unit project does not define. itOnly stays
// unset: a focused case is a red run (U-15).
RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({
  languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
});

const REMEDY =
  'lets Tab leave the modal and leaves its name, Escape and return of focus to this file (FCU-06). Use <Dialog> (apps/portal/src/ui/Dialog.tsx) or <ConfirmDialog> for a titled dialog, or <ModalSurface> (apps/portal/src/ui/ModalSurface.tsx) for a panel of your own, as the navigation drawer is: toggle its `open` prop and it traps Tab, closes on Escape and the backdrop, and gives focus back.';
const raw = (what: string) => `A raw ${what} ${REMEDY}`;

tester.run('no-raw-dialog (FCU-06)', rule, {
  valid: [
    {
      name: 'a titled dialog through Dialog',
      code: `export const A = () => <Dialog open onClose={close} title="New">body</Dialog>;`,
    },
    {
      name: 'a panel of its own through ModalSurface',
      code: `export const A = () => <ModalSurface open onClose={close} aria-label="Menu" />;`,
    },
    {
      name: 'the toast show(tone, message) takes arguments',
      code: `toast.show('success', 'Saved');`,
    },
    {
      name: 'a popover is not a dialog',
      code: `menu.showPopover(); menu.hidePopover();`,
    },
    {
      name: 'other elements are created and rendered freely',
      code: `const el = document.createElement('div'); export const A = () => <section />;`,
    },
  ],
  invalid: [
    {
      name: 'a <dialog> element',
      code: `export const A = () => <dialog ref={ref}>body</dialog>;`,
      errors: [{ message: raw('<dialog> element') }],
    },
    {
      name: 'a self-closing <dialog>',
      code: `export const A = () => <dialog open />;`,
      errors: [{ message: raw('<dialog> element') }],
    },
    {
      name: 'showModal() on a ref',
      code: `useEffect(() => { ref.current?.showModal(); }, []);`,
      errors: [{ message: raw('showModal() call') }],
    },
    {
      name: 'showModal() by a string key',
      code: `dialog['showModal']();`,
      errors: [{ message: raw('showModal() call') }],
    },
    {
      name: 'show() with no arguments opens a dialog without the page made inert',
      code: `dialog.show();`,
      errors: [{ message: raw('show() call') }],
    },
    {
      name: "createElement('dialog') of the document and of React",
      code: `const a = document.createElement('dialog'); const b = React.createElement('dialog', null);`,
      errors: [
        { message: raw("createElement('dialog') call") },
        { message: raw("createElement('dialog') call") },
      ],
    },
  ],
});
