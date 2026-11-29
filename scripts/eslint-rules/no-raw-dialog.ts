// FCU-06 (adoption plan step 40): no file of the portal but apps/portal/src/ui/ModalSurface.tsx
// renders a raw `<dialog>` or opens one. The browser makes the page behind a modal dialog inert,
// but lets Tab leave it from the last control, and gives it no name, no return of focus and no
// Escape that the parent can refuse; ModalSurface (apps/portal/src/ui/ModalSurface.tsx) writes all of that once, and Dialog
// and ConfirmDialog (a titled dialog) and the navigation drawer stand on it. Reported:
//   - a `<dialog>` element in JSX, and `createElement('dialog')` (React's or the document's);
//   - a call to `showModal()` on anything, and `show()` with no arguments, which is how a
//     `<dialog>` is opened non-modally (a call with arguments, such as the toast's `show(tone,
//     message)`, is not one).
// Not seen: `dialog['show' + 'Modal']()`, a destructured `showModal`, and `show()` on a
// `<dialog>` the file got as a value of another type. ModalSurface.tsx is outside the rule in
// eslint.config.js; it takes the rest of the portal, the rest of ui/ and tests included.
import { AST_NODE_TYPES, type TSESTree } from '@typescript-eslint/utils';
import { createRule } from './create-rule.ts';

/** The name written after the dot of `x.name` or in `x['name']`, if it is plain text. */
function memberName(callee: TSESTree.Expression): string | undefined {
  if (callee.type !== AST_NODE_TYPES.MemberExpression) return undefined;
  const { property } = callee;
  if (!callee.computed && property.type === AST_NODE_TYPES.Identifier) return property.name;
  if (
    callee.computed &&
    property.type === AST_NODE_TYPES.Literal &&
    typeof property.value === 'string'
  ) {
    return property.value;
  }
  return undefined;
}

export default createRule({
  name: 'no-raw-dialog',
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow a raw <dialog> or showModal() in the portal outside ui/ModalSurface.tsx; modals go through ModalSurface and Dialog',
    },
    schema: [],
    messages: {
      rawDialog:
        'A raw {{what}} lets Tab leave the modal and leaves its name, Escape and return of focus to this file (FCU-06). Use <Dialog> (apps/portal/src/ui/Dialog.tsx) or <ConfirmDialog> for a titled dialog, or <ModalSurface> (apps/portal/src/ui/ModalSurface.tsx) for a panel of your own, as the navigation drawer is: toggle its `open` prop and it traps Tab, closes on Escape and the backdrop, and gives focus back.',
    },
  },
  defaultOptions: [],
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (node.name.type === AST_NODE_TYPES.JSXIdentifier && node.name.name === 'dialog') {
          context.report({ node, messageId: 'rawDialog', data: { what: '<dialog> element' } });
        }
      },
      CallExpression(node) {
        const name = memberName(node.callee);
        if (name === 'showModal' || (name === 'show' && node.arguments.length === 0)) {
          context.report({ node, messageId: 'rawDialog', data: { what: `${name}() call` } });
          return;
        }
        const [first] = node.arguments;
        if (
          name === 'createElement' &&
          first?.type === AST_NODE_TYPES.Literal &&
          first.value === 'dialog'
        ) {
          context.report({
            node,
            messageId: 'rawDialog',
            data: { what: "createElement('dialog') call" },
          });
        }
      },
    };
  },
});
