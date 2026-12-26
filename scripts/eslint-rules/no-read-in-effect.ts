// FCX-05, UTX-03 (adoption plan sections 1.7 and 3.2, step 39): the portal does not start an API
// read from an effect. A read written in a useEffect callback has to handle, by hand, an answer
// that arrives after a newer request or after a save put newer data on screen (FCX-05), the
// component going away, and a failure that must not end a poll (UTX-03); useLoad
// (apps/portal/src/hooks/useLoad.ts) handles all of them once, with its own tests. This rule
// reports an endpoint read (`api.get*` or `api.list*`, the reads of apps/portal/src/api) reached
// from an effect callback of the same file:
//   - written in the callback, or in a function inside it (a timer, a listener, a `.then`), and
//   - inside a function of the same file that the callback calls or hands to a call by name (a
//     timer, a listener, a `.then`): a function declaration, a function held in a variable, or one
//     wrapped in useCallback, followed through any number of such calls, and
//   - through a name that holds the read itself: `const read = api.getX` or
//     `const { getX } = api`, called or handed on.
// A name that is only assigned or stored (`ref.current = load`) starts nothing and is not
// followed. A write (create, patch, delete, push) is not a read and is not reported: a save that
// runs from an effect is a separate question. Not seen: a read inside a function imported from
// another file, one that reaches the callback as a parameter or a property (an object of loaders,
// `loaders.a(id)`), one wrapped in useMemo, and `api[name]` with a name computed at run time. A
// hook that takes the read as a parameter (useLoad, usePoll) calls a parameter, so it is not
// reported either. The session check of apps/portal/src/session/SessionContext.tsx reads through
// apiClient.loadSession, which is not an endpoint of `api`: it decides whether anyone is signed
// in, and is left to its tests.
// Residual RES-70 in docs/security/controls.json.
import { AST_NODE_TYPES, TSESLint, type TSESTree } from '@typescript-eslint/utils';
import { createRule } from './create-rule.ts';

// The hooks whose callback runs after a render.
const EFFECT_HOOKS: ReadonlySet<string> = new Set([
  'useEffect',
  'useLayoutEffect',
  'useInsertionEffect',
]);

// An endpoint read: listDisplays, getDisplay, getPushPlan and the rest of apps/portal/src/api.
const READ_METHOD = /^(get|list)[A-Z]/;

type FunctionNode =
  TSESTree.ArrowFunctionExpression | TSESTree.FunctionDeclaration | TSESTree.FunctionExpression;

function isFunction(node: TSESTree.Node | null | undefined): node is FunctionNode {
  return (
    node?.type === AST_NODE_TYPES.ArrowFunctionExpression ||
    node?.type === AST_NODE_TYPES.FunctionDeclaration ||
    node?.type === AST_NODE_TYPES.FunctionExpression
  );
}

/** `name(...)` or `React.name(...)`. */
function calleeName(callee: TSESTree.Expression): string | undefined {
  if (callee.type === AST_NODE_TYPES.Identifier) return callee.name;
  if (
    callee.type === AST_NODE_TYPES.MemberExpression &&
    !callee.computed &&
    callee.property.type === AST_NODE_TYPES.Identifier
  ) {
    return callee.property.name;
  }
  return undefined;
}

/** What a route to a read looks like, for the message: the read and the functions on the way. */
interface Found {
  readonly read: string;
  readonly through: readonly string[];
}

export default createRule({
  name: 'no-read-in-effect',
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow starting an API read from a useEffect callback in the portal; reads go through useLoad',
    },
    schema: [],
    messages: {
      readInEffect:
        '{{read}}() is reached from a useEffect callback{{through}}. Read through useLoad (apps/portal/src/hooks/useLoad.ts): give it the read as a loader wrapped in useCallback, `useLoad(useCallback((signal) => api.getX(id, signal), [id]))`, and show its state. It aborts on unmount, drops an answer that started before a newer read or a setData (FCX-05), and keeps a poll going after a failed refresh (UTX-03). A read that others start and wait on, and that rests while a dialog is open (the push plan), goes through usePoll (apps/portal/src/hooks/usePoll.ts).',
    },
  },
  defaultOptions: [],
  create(context) {
    const source = context.sourceCode;
    // Local names of the endpoints object: `api`, and any name it is imported under.
    const apiNames = new Set(['api']);
    // Local names of the effect hooks, with any alias they are imported under.
    const effectNames = new Set(EFFECT_HOOKS);

    /** `api` itself, under any name it is imported as, or `client.api` of a namespace import. */
    function isApi(node: TSESTree.Node | null | undefined): boolean {
      return (
        (node?.type === AST_NODE_TYPES.Identifier && apiNames.has(node.name)) ||
        (node?.type === AST_NODE_TYPES.MemberExpression && memberName(node) === 'api')
      );
    }

    /** `api.getX`, `api['getX']` or `client.api.getX`: the read it names, as `api.getX`. */
    function readOf(node: TSESTree.Node): string | undefined {
      if (node.type !== AST_NODE_TYPES.MemberExpression || !isApi(node.object)) return undefined;
      const name = memberName(node);
      return name !== undefined && READ_METHOD.test(name) ? `api.${name}` : undefined;
    }

    /** What the name `node` stands for in this file: a function, a read, or neither. */
    function namedBy(node: TSESTree.Identifier): FunctionNode | string | undefined {
      const reference = source
        .getScope(node)
        .references.find((candidate) => candidate.identifier === node);
      const definition = reference?.resolved?.defs[0];
      // Only a function's own name and a variable: a parameter's definition is the function that
      // takes it, which is not what the parameter names.
      if (definition === undefined) return undefined;
      if (definition.type === TSESLint.Scope.DefinitionType.FunctionName) {
        // A declaration without a body (an overload, `declare function`) reads nothing.
        return isFunction(definition.node) ? definition.node : undefined;
      }
      if (definition.type !== TSESLint.Scope.DefinitionType.Variable) return undefined;
      const { id, init } = definition.node;
      // const { getX } = api; or const { getX: read } = api;
      if (id.type === AST_NODE_TYPES.ObjectPattern) {
        if (!isApi(init)) return undefined;
        const property = id.properties.find(
          (candidate): candidate is TSESTree.ObjectPatternProperty =>
            candidate.type === AST_NODE_TYPES.Property &&
            boundName(candidate.value) === definition.name.name,
        );
        const key = property === undefined ? undefined : propertyKey(property);
        return key !== undefined && READ_METHOD.test(key) ? `api.${key}` : undefined;
      }
      if (init === null) return undefined;
      if (isFunction(init)) return init;
      // const read = api.getX;
      const read = readOf(init);
      if (read !== undefined) return read;
      // const load = useCallback(() => api.getX(), []);
      if (
        init.type === AST_NODE_TYPES.CallExpression &&
        calleeName(init.callee) === 'useCallback'
      ) {
        const [first] = init.arguments;
        return isFunction(first) ? first : undefined;
      }
      return undefined;
    }

    /**
     * Each place in `root` where a read starts or a function of this file that reaches one is
     * named, with the route to the read. `seen` holds the functions already followed, so two
     * functions that call each other end.
     */
    function routesIn(
      root: TSESTree.Node,
      seen: Set<TSESTree.Node>,
    ): { node: TSESTree.Node; found: Found }[] {
      const routes: { node: TSESTree.Node; found: Found }[] = [];
      const visit = (node: TSESTree.Node) => {
        if (node.type === AST_NODE_TYPES.CallExpression) {
          const read = readOf(node.callee);
          if (read !== undefined) routes.push({ node: node.callee, found: { read, through: [] } });
        }
        if (node.type === AST_NODE_TYPES.Identifier && startsWhatItNames(node)) {
          const target = namedBy(node);
          if (typeof target === 'string') {
            routes.push({ node, found: { read: target, through: [node.name] } });
          } else if (
            target !== undefined &&
            !seen.has(target) &&
            // A function written inside `root` is visited below with the rest of it.
            !within(target, root)
          ) {
            seen.add(target);
            const [inner] = routesIn(target.body, seen);
            if (inner !== undefined) {
              routes.push({
                node,
                found: { read: inner.found.read, through: [node.name, ...inner.found.through] },
              });
            }
          }
        }
        for (const key of source.visitorKeys[node.type] ?? []) {
          const child: unknown = Reflect.get(node, key);
          for (const item of Array.isArray(child) ? child : [child]) {
            if (isNode(item)) visit(item);
          }
        }
      };
      visit(root);
      return routes;
    }

    function report(node: TSESTree.Node, found: Found) {
      const through =
        found.through.length === 0
          ? ''
          : `, through ${found.through.map((name) => `${name}()`).join(' and then ')}`;
      context.report({ node, messageId: 'readInEffect', data: { read: found.read, through } });
    }

    return {
      ImportSpecifier(node) {
        const imported =
          node.imported.type === AST_NODE_TYPES.Identifier ? node.imported.name : undefined;
        if (imported === 'api') apiNames.add(node.local.name);
        if (imported !== undefined && EFFECT_HOOKS.has(imported)) effectNames.add(node.local.name);
      },
      CallExpression(node) {
        const name = calleeName(node.callee);
        if (name === undefined || !effectNames.has(name)) return;
        const [callback] = node.arguments;
        if (callback === undefined) return;
        if (isFunction(callback)) {
          for (const route of routesIn(callback.body, new Set([callback]))) {
            report(route.node, route.found);
          }
          return;
        }
        // useEffect(run, [...]) with run a function of this file.
        if (callback.type === AST_NODE_TYPES.Identifier) {
          for (const route of routesIn(callback, new Set())) report(route.node, route.found);
        }
      },
    };
  },
});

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
function propertyKey(
  property: TSESTree.Property | TSESTree.ObjectPatternProperty,
): string | undefined {
  const key = property.key;
  if (!property.computed && key.type === AST_NODE_TYPES.Identifier) return key.name;
  return key.type === AST_NODE_TYPES.Literal && typeof key.value === 'string'
    ? key.value
    : undefined;
}

/** The name a pattern's value binds: `read` in `{ getX: read }` or `{ getX: read = f }`. */
function boundName(value: TSESTree.Property['value']): string | undefined {
  if (value.type === AST_NODE_TYPES.Identifier) return value.name;
  if (
    value.type === AST_NODE_TYPES.AssignmentPattern &&
    value.left.type === AST_NODE_TYPES.Identifier
  ) {
    return value.left.name;
  }
  return undefined;
}

/**
 * Whether the name `node` is used to start what it names: called (`load()`), or handed to a call
 * that may call it (`setInterval(load, ms)`, `addEventListener('x', load)`, `.then(load)`,
 * `useEffect(run, [])`). A name only assigned, stored or declared (`ref.current = load`, the `go`
 * of `const go = ...`) starts nothing.
 */
function startsWhatItNames(node: TSESTree.Identifier): boolean {
  let used: TSESTree.Node = node;
  let parent = node.parent;
  // Type assertions change nothing at run time: `setInterval(load as () => void, ms)`.
  while (
    parent?.type === AST_NODE_TYPES.TSAsExpression ||
    parent?.type === AST_NODE_TYPES.TSNonNullExpression ||
    parent?.type === AST_NODE_TYPES.TSSatisfiesExpression
  ) {
    used = parent;
    parent = parent.parent;
  }
  if (
    parent?.type !== AST_NODE_TYPES.CallExpression &&
    parent?.type !== AST_NODE_TYPES.NewExpression
  ) {
    return false;
  }
  return parent.callee === used || parent.arguments.some((argument) => argument === used);
}

/** Whether `inner` is written inside `outer`. */
function within(inner: TSESTree.Node, outer: TSESTree.Node): boolean {
  return inner.range[0] >= outer.range[0] && inner.range[1] <= outer.range[1];
}

function isNode(value: unknown): value is TSESTree.Node {
  return (
    typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string'
  );
}
