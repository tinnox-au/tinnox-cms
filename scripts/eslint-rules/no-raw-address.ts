// UTX-05 (adoption plan step 42a): no file of the portal but apps/portal/src/lib/urlMarker.ts
// writes the address bar. The router keeps its own copy of the location, so a `history.replaceState`
// or `pushState` written by hand leaves the router, the Back button and the leave guard
// disagreeing with the address; urlMarker.ts removes a one-time marker through the router
// (`consumeUrlMarker`, `consumeUrlFragment`) and is the one place that may fall back to the
// native call, before a router exists. Reported:
//   - a call of `replaceState` or `pushState` on anything (`window.history.replaceState(…)`,
//     `history['pushState'](…)`): no portal code has another object with those methods;
//   - a call of `assign` or `replace` on the location (`window.location.assign(url)`,
//     `location.replace(url)`), and an assignment to the location or to any property of it
//     (`window.location = url`, `location.href = url`, `window.location.hash = '#x'`), which are
//     navigations the router does not see; leaving the portal goes through `leaveTo(url)`;
//   - a call of `open` on a window with the target `'_self'`, `'_top'` or `'_parent'`
//     (`window.open(url, '_self')`), which is the same navigation written as a call.
// The location is `window.location`, `globalThis.location`, `self.location`, `document.location`,
// the same through `top`, `parent` or `window.top` (`window.top.location.href = …`), and a bare
// `location` that no declaration of the file shadows (a router's `const location = useLocation()`
// is not it); the window names are checked for shadowing the same way. `location.reload()` is not
// reported: it reloads the address as it is.
// Not seen: a destructured `replaceState`, `const { assign } = window.location` (the destructuring
// itself is caught by @typescript-eslint/unbound-method, not by this rule), a location or window
// kept in a variable (`const loc = window.location; loc.href = …`), a computed property name that
// is not text, a target that is not a string literal, and `history.go`, `back` and `forward`,
// which the browser runs itself. urlMarker.ts is outside the rule in eslint.config.js, as are
// tests, which set the address a test page starts at.
import { AST_NODE_TYPES, type TSESLint, type TSESTree } from '@typescript-eslint/utils';
import { createRule } from './create-rule.ts';

const HISTORY_WRITES = new Set(['replaceState', 'pushState']);
const LOCATION_CALLS = new Set(['assign', 'replace']);
// Names that stand for a window (or the document, which has a location too). `top` and `parent`
// are the frame's other windows: writing their location leaves the portal just the same.
const WINDOWS = new Set(['window', 'globalThis', 'self', 'document', 'top', 'parent', 'frames']);
// Targets of `window.open` that replace the page the portal is in.
const SELF_TARGETS = new Set(['_self', '_top', '_parent']);

/** The name written after the dot of `x.name` or in `x['name']`, if it is plain text. */
function memberName(node: TSESTree.MemberExpression): string | undefined {
  const { property } = node;
  if (!node.computed && property.type === AST_NODE_TYPES.Identifier) return property.name;
  if (
    node.computed &&
    property.type === AST_NODE_TYPES.Literal &&
    typeof property.value === 'string'
  ) {
    return property.value;
  }
  return undefined;
}

export default createRule({
  name: 'no-raw-address',
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow history.replaceState, history.pushState and writes to location in the portal outside lib/urlMarker.ts; the router and the address bar must stay one state',
    },
    schema: [],
    messages: {
      history:
        "A hand-written history.{{name}}() changes the address behind the router's back: the router keeps its own copy of the location, so the Back button, the leave guard and the next navigation can disagree with the address bar (UTX-05). To read a one-time marker from the address and remove it, call consumeUrlMarker(name) for a query parameter or consumeUrlFragment() for the fragment (apps/portal/src/lib/urlMarker.ts), which remove it through the router. To change the address on purpose, use useNavigate() or setSearchParams of react-router-dom.",
      location:
        'Writing to the location ({{what}}) is a navigation the router does not see (UTX-05): its own copy of the location, the Back button and the leave guard are left out of it. To leave the portal for another address (the identity provider after sign-out), call leaveTo(url) from apps/portal/src/lib/urlMarker.ts; to move inside the portal, use <Link>, useNavigate() or setSearchParams of react-router-dom.',
    },
  },
  defaultOptions: [],
  create(context) {
    const { sourceCode } = context;

    /** True for an identifier that no declaration of the file shadows (`parent` is a common name). */
    function isGlobalName(node: TSESTree.Identifier): boolean {
      let scope: TSESLint.Scope.Scope | null = sourceCode.getScope(node);
      while (scope !== null) {
        const variable = scope.set.get(node.name);
        if (variable !== undefined) return variable.defs.length === 0;
        scope = scope.upper;
      }
      return true;
    }

    /** True when `node` is a window: `window`, `top`, `window.top`, `self.parent`, `document`. */
    function isWindow(node: TSESTree.Node): boolean {
      if (node.type === AST_NODE_TYPES.Identifier) {
        return WINDOWS.has(node.name) && isGlobalName(node);
      }
      if (node.type !== AST_NODE_TYPES.MemberExpression) return false;
      const name = memberName(node);
      return name !== undefined && WINDOWS.has(name) && isWindow(node.object);
    }

    /** True when `node` is the page's location: `window.location`, or a bare global `location`. */
    function isLocation(node: TSESTree.Node): boolean {
      if (node.type === AST_NODE_TYPES.Identifier) {
        return node.name === 'location' && isGlobalName(node);
      }
      return (
        node.type === AST_NODE_TYPES.MemberExpression &&
        memberName(node) === 'location' &&
        isWindow(node.object)
      );
    }

    /** True for `open(url, '_self')` or `window.open(url, '_self')`: a navigation as a call. */
    function opensInThisWindow(node: TSESTree.CallExpression): boolean {
      const { callee } = node;
      const isOpen =
        callee.type === AST_NODE_TYPES.Identifier
          ? callee.name === 'open' && isGlobalName(callee)
          : callee.type === AST_NODE_TYPES.MemberExpression &&
            memberName(callee) === 'open' &&
            isWindow(callee.object);
      const target = node.arguments[1];
      return (
        isOpen &&
        target?.type === AST_NODE_TYPES.Literal &&
        typeof target.value === 'string' &&
        SELF_TARGETS.has(target.value)
      );
    }

    /** What an assignment to `target` writes to, if it is the location or a part of it. */
    function locationTarget(target: TSESTree.Node): string | undefined {
      if (isLocation(target)) return sourceCode.getText(target);
      if (target.type === AST_NODE_TYPES.MemberExpression && isLocation(target.object)) {
        return sourceCode.getText(target);
      }
      return undefined;
    }

    return {
      CallExpression(node) {
        const { callee } = node;
        if (opensInThisWindow(node)) {
          const target = node.arguments[1] as TSESTree.StringLiteral;
          context.report({
            node,
            messageId: 'location',
            data: { what: `${sourceCode.getText(callee)}(…, '${target.value}')` },
          });
          return;
        }
        if (callee.type !== AST_NODE_TYPES.MemberExpression) return;
        const name = memberName(callee);
        if (name === undefined) return;
        if (HISTORY_WRITES.has(name)) {
          context.report({ node, messageId: 'history', data: { name } });
        } else if (LOCATION_CALLS.has(name) && isLocation(callee.object)) {
          context.report({
            node,
            messageId: 'location',
            data: { what: `${sourceCode.getText(callee)}()` },
          });
        }
      },
      AssignmentExpression(node) {
        const what = locationTarget(node.left);
        if (what !== undefined) context.report({ node, messageId: 'location', data: { what } });
      },
    };
  },
});
