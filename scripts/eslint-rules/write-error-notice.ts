// SCR-11, UTX-04 (adoption plan step 41a): a portal file does not show the error of a write by
// hand. A write whose answer was lost (a network error, any 5xx, and since step 24 the 500
// `commit_outcome_unknown`, D9) may have been carried out; shown under a title that says it was
// not, beside "Try again", it invites a second change or a duplicate. WriteErrorNotice
// (apps/portal/src/ui/WriteErrorNotice.tsx) takes the failure as writeFailureOf
// (apps/portal/src/lib/writeFailure.ts) or useDraftSave classed it, and says either what was
// refused or that it could not be confirmed. Reported:
//   - the error read out of a save's failure, `form.failure.error`, `form.failure?.error` or
//     `const { error } = form.failure`: whatever shows it next cannot tell the two apart;
//   - an `<ErrorNotice>`, or a `<Banner tone="danger">`, whose attributes or children read a
//     state variable that a write's rejection handler sets: the second function of `.then` or the
//     function of `.catch` on a promise whose expression calls a write of `api` (any endpoint but
//     a read, `get*` or `list*`, the actions without a draft included), the `catch` of a `try`
//     whose block calls one, or the `onFailed` option of useDraftSave; written in place or as a
//     local function named there; also through a local constant that reads such a variable
//     (`const shown = error ?? other`).
// `onFailed` is where the recipe puts field messages and an editor's summary of them
// (scripts/lib/draft-save-map.ts, step 2): a call there that reads the caught error only to hand
// its field details, `error.details`, to a call (`setErrors(errorsFromApi(error.details))`,
// directly or through a constant of the handler) sets no caught state, since only a 400 that
// names fields has details and a lost answer never does. Any other read of the error, the details
// read in any other way (`error.details.length === 0 ? … : …`, which is the lost answer), or a
// call that does not read the error at all (`setNotice({ title })`), does.
// Not seen: a write reached through a wrapper of another file (`deleteScreen(remove, read)` is
// seen only because the write is written in its arguments), state kept in a reducer or a ref, an
// error handed to a component of another file through a prop of any name but `failure`, a
// function of another file given `error.details` that makes a message of its own when they are
// empty, options of useDraftSave that are not an object literal (`useDraftSave(options)`), and the
// push dialog, which keeps its own notice on purpose: a push carries an Idempotency-Key, so
// trying again after a lost answer is safe there and the dialog says so (lib/pushDialog.ts,
// classifyPushFailure).
// Residual RES-69 in docs/security/controls.json.
import { AST_NODE_TYPES, TSESLint, type TSESTree } from '@typescript-eslint/utils';
import { createRule } from './create-rule.ts';

// An endpoint read: listDisplays, getDisplay and the rest of apps/portal/src/api.
const READ_METHOD = /^(get|list)[A-Z]/;
const NOTICE = 'ErrorNotice';
const BANNER = 'Banner';
const STATE_HOOKS = new Set(['useState']);
const DRAFT_HOOKS = new Set(['useDraftSave']);

type Node = TSESTree.Node;

export default createRule({
  name: 'write-error-notice',
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow showing the error of a write by hand in the portal; a failed write goes to WriteErrorNotice',
    },
    schema: [],
    messages: {
      failureError:
        'A save\'s failure is shown by WriteErrorNotice, not taken apart (SCR-11): reading `error` out of `failure` leaves whatever shows it next unable to tell a lost answer from a refusal, and a change that may be on the server then reads as refused. Give the failure itself to <WriteErrorNotice failure={form.failure} refused="The … was not …" unconfirmed="The … could not be confirmed" reread="…" /> (apps/portal/src/ui/WriteErrorNotice.tsx), or to the `failure` prop of the picker that shows it. A message beside a field reads the error in the hook\'s `onFailed` option.',
      handWritten:
        'This <{{what}}> shows the caught error of a write by hand (SCR-11, UTX-04): a write whose answer was lost (a network error, a 5xx, 500 commit_outcome_unknown) may have been carried out, and here it would read as refused. Keep the failure as writeFailureOf(error) (apps/portal/src/lib/writeFailure.ts) and render <WriteErrorNotice failure={failure} refused="The … was not …" unconfirmed="The … could not be confirmed" reread="…" /> (apps/portal/src/ui/WriteErrorNotice.tsx), which names the refusal or says the change could not be confirmed; when `failure.kind` is \'unconfirmed\', read the object or the list again. A draft saved through useDraftSave has `form.failure` already.',
    },
  },
  defaultOptions: [],
  create(context) {
    const source = context.sourceCode;
    // Local names of the endpoints object, the hook and the two notices, with any alias they are
    // imported under.
    const apiNames = new Set(['api']);
    const noticeNames = new Set([NOTICE]);
    const bannerNames = new Set([BANNER]);
    /** The functions that receive the caught error of a write. */
    const handlers: Node[] = [];
    /** The `onFailed` functions of useDraftSave among them. */
    const onFailed = new Set<Node>();
    /** The names a handler calls, or hands on as the handler itself: the setters among them count. */
    const setInHandler = new Set<string>();
    const shown: { readonly node: TSESTree.JSXOpeningElement; readonly what: string }[] = [];

    /** Whether the name `node` is an import of this file, not a variable that happens to share it. */
    function isImported(node: TSESTree.Identifier): boolean {
      const variable = variableOf(node);
      return (
        variable?.defs.some(
          (definition) => definition.type === TSESLint.Scope.DefinitionType.ImportBinding,
        ) === true
      );
    }

    function variableOf(node: TSESTree.Identifier): TSESLint.Scope.Variable | undefined {
      for (
        let scope: TSESLint.Scope.Scope | null = source.getScope(node);
        scope !== null;
        scope = scope.upper
      ) {
        const variable = scope.set.get(node.name);
        if (variable !== undefined) return variable;
      }
      return undefined;
    }

    /** `api.writeX`, `api['writeX']`, `client.api.writeX` with `api` imported, and not a read. */
    function isWrite(node: Node): boolean {
      if (node.type !== AST_NODE_TYPES.MemberExpression) return false;
      const name = memberName(node);
      if (name === undefined || READ_METHOD.test(name)) return false;
      const object = node.object;
      if (object.type === AST_NODE_TYPES.Identifier) {
        return apiNames.has(object.name) && isImported(object);
      }
      return (
        object.type === AST_NODE_TYPES.MemberExpression &&
        memberName(object) === 'api' &&
        object.object.type === AST_NODE_TYPES.Identifier &&
        isImported(object.object)
      );
    }

    /** Every node below `root`, `root` included. */
    function* walk(root: Node): Generator<Node> {
      yield root;
      const keys = source.visitorKeys[root.type] ?? [];
      for (const key of keys) {
        const child: unknown = (root as unknown as Record<string, unknown>)[key];
        const children = Array.isArray(child) ? child : [child];
        for (const item of children) {
          if (isNode(item)) yield* walk(item);
        }
      }
    }

    const containsWrite = (root: Node) => [...walk(root)].some(isWrite);

    /**
     * A handler given as a function, a setter handed on as the handler itself, or a local function
     * named as the handler (`const fail = (e) => setError(e)`, then `.then(ok, fail)`).
     */
    function takeHandler(handler: Node | undefined, from: 'write' | 'onFailed') {
      if (handler === undefined) return;
      const take = (taken: Node) => {
        handlers.push(taken);
        if (from === 'onFailed') onFailed.add(taken);
      };
      if (handler.type === AST_NODE_TYPES.Identifier) {
        // A setter handed on as `onFailed` stores the error itself.
        setInHandler.add(handler.name);
        for (const definition of variableOf(handler)?.defs ?? []) {
          if (definition.type === TSESLint.Scope.DefinitionType.FunctionName) {
            take(definition.node);
          } else if (
            definition.type === TSESLint.Scope.DefinitionType.Variable &&
            definition.node.init !== null &&
            isFunction(definition.node.init)
          ) {
            take(definition.node.init);
          }
        }
      } else if (isFunction(handler)) {
        take(handler);
      }
    }

    /** The variable of the state that the setter `name` sets, if `name` is a `useState` setter. */
    function isCaughtState(variable: TSESLint.Scope.Variable): boolean {
      return variable.defs.some((definition) => {
        if (definition.type !== TSESLint.Scope.DefinitionType.Variable) return false;
        const declarator = definition.node;
        if (declarator.id.type !== AST_NODE_TYPES.ArrayPattern) return false;
        const [value, setter] = declarator.id.elements;
        if (value?.type !== AST_NODE_TYPES.Identifier || value.name !== variable.name) return false;
        if (setter?.type !== AST_NODE_TYPES.Identifier || !setInHandler.has(setter.name)) {
          return false;
        }
        const init = declarator.init;
        return init?.type === AST_NODE_TYPES.CallExpression && isNamed(init.callee, STATE_HOOKS);
      });
    }

    /**
     * Whether `root` reads state set by a write's rejection handler, itself or through a local
     * constant that does.
     */
    function readsCaughtState(root: Node, seen: Set<TSESLint.Scope.Variable>): boolean {
      for (const node of walk(root)) {
        if (node.type !== AST_NODE_TYPES.Identifier || !isRead(node)) continue;
        const variable = variableOf(node);
        if (variable === undefined || seen.has(variable)) continue;
        seen.add(variable);
        if (isCaughtState(variable)) return true;
        for (const definition of variable.defs) {
          if (definition.type !== TSESLint.Scope.DefinitionType.Variable) continue;
          const declarator = definition.node;
          if (
            declarator.id.type === AST_NODE_TYPES.Identifier &&
            declarator.init !== null &&
            readsCaughtState(declarator.init, seen)
          ) {
            return true;
          }
        }
      }
      return false;
    }

    /** The variable of the first parameter of `onFailed`, the caught error, when it is a name. */
    function caughtParameter(handler: Node): TSESLint.Scope.Variable | undefined {
      if (!isFunction(handler) && handler.type !== AST_NODE_TYPES.FunctionDeclaration) return;
      const [first] = handler.params;
      if (first?.type !== AST_NODE_TYPES.Identifier) return;
      return source.getDeclaredVariables(handler).find((variable) => variable.name === first.name);
    }

    /**
     * Whether the call reads the caught error only to hand its field details, `error.details`, to
     * a call, itself or through a constant of the handler: field messages and an editor's summary
     * of them (`setErrors(errorsFromApi(error.details))`). Only a 400 that names fields has
     * details; a lost answer never does, so such a call cannot show one as refused. The details
     * read any other way (`error.details.length === 0 ? … : …`, `.some(…)`) can tell a lost
     * answer from a refusal, so they count as a read of the error.
     */
    function givesOnlyDetails(
      call: TSESTree.CallExpression,
      caught: TSESLint.Scope.Variable,
      handler: Node,
    ): boolean {
      type Reads = 'none' | 'details' | 'other';
      // What each constant of the handler reads of the caught error; set to 'none' on entry so a
      // constant that names itself ends the walk.
      const throughConstant = new Map<TSESLint.Scope.Variable, Reads>();
      const constantReads = (variable: TSESLint.Scope.Variable): Reads => {
        const known = throughConstant.get(variable);
        if (known !== undefined) return known;
        throughConstant.set(variable, 'none');
        let result: Reads = 'none';
        for (const definition of variable.defs) {
          if (definition.type !== TSESLint.Scope.DefinitionType.Variable) continue;
          const declarator = definition.node;
          if (
            declarator.range[0] < handler.range[0] ||
            declarator.range[1] > handler.range[1] ||
            declarator.init === null
          ) {
            continue;
          }
          const found = reads(declarator.init);
          if (found === 'other') result = 'other';
          else if (found === 'details' && result === 'none') result = 'details';
        }
        throughConstant.set(variable, result);
        return result;
      };
      const reads = (root: Node): Reads => {
        let result: Reads = 'none';
        for (const node of walk(root)) {
          if (node.type !== AST_NODE_TYPES.Identifier || !isRead(node)) continue;
          const variable = variableOf(node);
          if (variable === undefined) continue;
          if (variable === caught) {
            const parent = node.parent;
            const details =
              parent.type === AST_NODE_TYPES.MemberExpression &&
              parent.object === node &&
              memberName(parent) === 'details';
            if (!details || !handedOn(parent, root)) return 'other';
            result = 'details';
            continue;
          }
          const through = constantReads(variable);
          if (through === 'other') return 'other';
          if (through === 'details') {
            // The constant stands for the details: it is held to the same place they are.
            if (!handedOn(node, root)) return 'other';
            result = 'details';
          }
        }
        return result;
      };
      const found = call.arguments.map((argument) => reads(argument));
      return !found.includes('other') && found.includes('details');
    }

    return {
      ImportSpecifier(node) {
        const imported =
          node.imported.type === AST_NODE_TYPES.Identifier ? node.imported.name : undefined;
        if (imported === 'api') apiNames.add(node.local.name);
        if (imported === NOTICE) noticeNames.add(node.local.name);
        if (imported === BANNER) bannerNames.add(node.local.name);
      },
      // form.failure.error, form.failure?.error
      MemberExpression(node) {
        if (memberName(node) !== 'error') return;
        if (
          node.object.type === AST_NODE_TYPES.MemberExpression &&
          memberName(node.object) === 'failure'
        ) {
          context.report({ node, messageId: 'failureError' });
        }
      },
      // const { error } = form.failure;
      VariableDeclarator(node) {
        if (node.id.type !== AST_NODE_TYPES.ObjectPattern) return;
        const init =
          node.init?.type === AST_NODE_TYPES.ChainExpression ? node.init.expression : node.init;
        if (init?.type !== AST_NODE_TYPES.MemberExpression || memberName(init) !== 'failure')
          return;
        for (const property of node.id.properties) {
          if (property.type === AST_NODE_TYPES.Property && propertyKey(property) === 'error') {
            context.report({ node: property, messageId: 'failureError' });
          }
        }
      },
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type === AST_NODE_TYPES.MemberExpression) {
          const name = memberName(callee);
          if (name === 'then' && containsWrite(callee.object))
            takeHandler(node.arguments[1], 'write');
          if (name === 'catch' && containsWrite(callee.object))
            takeHandler(node.arguments[0], 'write');
        }
        // useDraftSave({ onFailed }): the caught error of the save, which goes to fields only.
        const [options] = node.arguments;
        if (isNamed(callee, DRAFT_HOOKS) && options?.type === AST_NODE_TYPES.ObjectExpression) {
          takeHandler(propertyValue(options, 'onFailed'), 'onFailed');
        }
      },
      TryStatement(node) {
        if (node.handler !== null && containsWrite(node.block)) handlers.push(node.handler.body);
      },
      JSXOpeningElement(node) {
        if (node.name.type !== AST_NODE_TYPES.JSXIdentifier) return;
        const name = node.name.name;
        if (noticeNames.has(name)) shown.push({ node, what: NOTICE });
        else if (bannerNames.has(name) && hasDangerTone(node)) shown.push({ node, what: BANNER });
      },
      'Program:exit'() {
        for (const handler of handlers) {
          const caught = onFailed.has(handler) ? caughtParameter(handler) : undefined;
          for (const inner of walk(handler)) {
            if (
              inner.type === AST_NODE_TYPES.CallExpression &&
              inner.callee.type === AST_NODE_TYPES.Identifier &&
              !(caught !== undefined && givesOnlyDetails(inner, caught, handler))
            ) {
              setInHandler.add(inner.callee.name);
            }
          }
        }
        if (setInHandler.size === 0) return;
        for (const { node, what } of shown) {
          // The element: what it is given, and what it shows inside.
          const element = node.parent;
          if (readsCaughtState(element, new Set())) {
            context.report({ node, messageId: 'handWritten', data: { what } });
          }
        }
      },
    };
  },
});

function isFunction(
  node: Node,
): node is TSESTree.ArrowFunctionExpression | TSESTree.FunctionExpression {
  return (
    node.type === AST_NODE_TYPES.ArrowFunctionExpression ||
    node.type === AST_NODE_TYPES.FunctionExpression
  );
}

/**
 * Whether `node` is `root` itself or is handed on as an argument of a call that is, through calls
 * only: `errorsFromApi(error.details)`, not `isEmpty(error.details) ? … : …`.
 */
function handedOn(node: Node, root: Node): boolean {
  for (let at: Node = node; at !== root;) {
    const parent = at.parent;
    if (
      parent?.type !== AST_NODE_TYPES.CallExpression ||
      !parent.arguments.some((argument) => argument === at)
    ) {
      return false;
    }
    at = parent;
  }
  return true;
}

/** The value of `{ name: value }` or the method `{ name() {} }` in an object literal. */
function propertyValue(node: TSESTree.ObjectExpression, name: string): Node | undefined {
  for (const property of node.properties) {
    if (property.type === AST_NODE_TYPES.Property && propertyKey(property) === name) {
      return property.value;
    }
  }
  return undefined;
}

function isNode(value: unknown): value is Node {
  return (
    typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string'
  );
}

/** `tone="danger"` written on the element. */
function hasDangerTone(node: TSESTree.JSXOpeningElement): boolean {
  return node.attributes.some(
    (attribute) =>
      attribute.type === AST_NODE_TYPES.JSXAttribute &&
      attribute.name.type === AST_NODE_TYPES.JSXIdentifier &&
      attribute.name.name === 'tone' &&
      attribute.value?.type === AST_NODE_TYPES.Literal &&
      attribute.value.value === 'danger',
  );
}

/** Whether the identifier is read where it stands, not declared or named as a property. */
function isRead(node: TSESTree.Identifier): boolean {
  const parent = node.parent;
  if (parent.type === AST_NODE_TYPES.MemberExpression && parent.property === node) {
    return parent.computed;
  }
  if (parent.type === AST_NODE_TYPES.Property && parent.key === node && !parent.shorthand) {
    return parent.computed;
  }
  if (parent.type === AST_NODE_TYPES.VariableDeclarator && parent.id === node) return false;
  return true;
}

/** `name(...)` or `x.name(...)` with `name` one of `names`. */
function isNamed(callee: Node, names: ReadonlySet<string>): boolean {
  if (callee.type === AST_NODE_TYPES.Identifier) return names.has(callee.name);
  if (callee.type === AST_NODE_TYPES.MemberExpression) {
    const name = memberName(callee);
    return name !== undefined && names.has(name);
  }
  return false;
}

/** `object.name` or `object['name']`: the property's name, when the source spells it out. */
function memberName(node: TSESTree.MemberExpression): string | undefined {
  const property = node.property;
  if (!node.computed)
    return property.type === AST_NODE_TYPES.Identifier ? property.name : undefined;
  return property.type === AST_NODE_TYPES.Literal && typeof property.value === 'string'
    ? property.value
    : undefined;
}

/** The key of `{ key: value }` or `{ key }` in a pattern, when the source spells it out. */
function propertyKey(property: TSESTree.Property): string | undefined {
  const key = property.key;
  if (!property.computed && key.type === AST_NODE_TYPES.Identifier) return key.name;
  return key.type === AST_NODE_TYPES.Literal && typeof key.value === 'string'
    ? key.value
    : undefined;
}
