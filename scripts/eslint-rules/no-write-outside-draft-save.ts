// FCX-03, FCX-04 (adoption plan sections 1.7 and 2.5, step 41): a portal file does not save a
// draft, or guard leaving one, by hand. A form that calls an API write itself has to keep, by
// hand, a busy flag, the lock on its fields while the save is on its way, the rule that the
// answer settles only what was sent (FCX-03) and leave protection until the answer (FCX-04);
// useDraftSave (apps/portal/src/hooks/useDraftSave.ts) keeps all of them once, with its own
// tests, and EditorPage takes its result. Reported:
//   - an endpoint write of `api` (apps/portal/src/api) that is not written in the `save` option
//     of a `useDraftSave({ ... })` call, that is, in the value of the property `save` of the
//     object literal that is its first argument (a write in `onSaved`, `onFailed` or another
//     option would skip the hook's pending state, lock and settle rule): called, handed on
//     (`.then(api.patchX)`), held in a name (`const save = api.patchX`) or taken out
//     (`const { patchX } = api`). A write is every
//     endpoint that is not a read (`get*`, `list*`) and not one of ACTIONS_WITHOUT_A_DRAFT, so a
//     new endpoint is a draft write until it is listed there;
//   - a call of `useLeaveGuard`, the leave guard an editor kept by hand;
//   - `OWN_LEAVE_GUARD_UNTIL_MOVED`, the marker an editor gives EditorPage while it still does.
// The files that have not moved yet are DRAFT_SAVE_BATCHES (scripts/lib/draft-save-map.ts), which
// eslint.config.js leaves out of the rule; scripts/lib/draft-save-lint.test.ts fails an entry
// whose file has nothing left to report. Not seen: a write reached through a wrapper of another
// file (`folders.createFolder(name)`: the wrapper itself is reported), `api[name]` with a name
// computed at run time, a request sent through `apiClient.request` directly, and a busy flag set
// by hand beside a write that does go through the hook.
import { AST_NODE_TYPES, TSESLint, type TSESTree } from '@typescript-eslint/utils';
import { createRule } from './create-rule.ts';

// An endpoint read: listDisplays, getDisplay, getPushPlan and the rest of apps/portal/src/api.
const READ_METHOD = /^(get|list)[A-Z]/;

/**
 * The endpoint writes that send no draft: one press, confirmed in a dialog or not, with nothing
 * typed that an answer could overwrite. Each keeps its own busy state on the control that
 * started it (a `ConfirmDialog`'s `busy`, the row's button, the push dialog's steps).
 * scripts/lib/draft-save-lint.test.ts fails a name here that is not an endpoint of
 * apps/portal/src/api/endpoints.ts.
 */
export const ACTIONS_WITHOUT_A_DRAFT: readonly string[] = [
  'deleteDisplay',
  'deleteMedia',
  'deleteTag',
  'deleteFolder',
  'deleteApp',
  'deletePlaylist',
  'deleteSchedule',
  'deleteLayout',
  'removeMember',
  'removeAlertRecipient',
  'cancelInvite',
  'signOutMember',
  'revokePlayer',
  'duplicatePlaylist',
  'publish',
  'push',
  'confirmAlertRecipient',
  'logout',
];

const HOOK = 'useDraftSave';
const OWN_GUARD = 'useLeaveGuard';
const UNMOVED_MARKER = 'OWN_LEAVE_GUARD_UNTIL_MOVED';

/** Whether the endpoint `name` saves a draft: not a read, and not an action without one. */
export function isDraftWrite(name: string): boolean {
  return !READ_METHOD.test(name) && !ACTIONS_WITHOUT_A_DRAFT.includes(name);
}

export default createRule({
  name: 'no-write-outside-draft-save',
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow saving a draft in the portal outside useDraftSave, and a leave guard kept by hand',
    },
    schema: [],
    messages: {
      writeOutside:
        '{{write}}() saves a draft outside useDraftSave. Call useDraftSave (apps/portal/src/hooks/useDraftSave.ts) in the component that renders the <EditorPage> (for a dialog, in the dialog) and write this call in its `save` option: `save: ({ draft, base, value }) => {{write}}(...)`. Give the result to <EditorPage drafts={[form]}> (for a dialog, to <Dialog drafts={[form]}> or the `drafts` of a picker, never a hand-set `busy`) and to the form, which shows `form.draft`, changes it with `form.edit(next)`, sends it with `form.submit(value)` and shows `form.pending`, `form.locked` and `form.failure`. The hook keeps the pending state, so there is no busy flag to set; it takes no input while the save is on its way and settles only the draft that was sent (FCX-03), and EditorPage or Dialog keeps leave protection on until the answer (FCX-04). An action that sends no draft (a delete, a revoke, a push) is listed in ACTIONS_WITHOUT_A_DRAFT of scripts/eslint-rules/no-write-outside-draft-save.ts.',
      ownGuard:
        'useLeaveGuard() is leave protection kept by hand: it is on only while this file remembers to say so, and FCX-04 was an editor that dropped it before its save had answered. Call useDraftSave (apps/portal/src/hooks/useDraftSave.ts) and give its result to <EditorPage drafts={[form]}>, which asks before leaving while the draft has unsaved changes or its save has not answered. After a deletion, `form.release()` lets the next navigation through.',
      unmovedMarker:
        "OWN_LEAVE_GUARD_UNTIL_MOVED is only for the editors that have not moved to useDraftSave yet, the files of DRAFT_SAVE_BATCHES (scripts/lib/draft-save-map.ts). Give <EditorPage> the results of the page's useDraftSave calls, `drafts={[form]}`, or NOTHING_TO_SAVE (apps/portal/src/hooks/useDraftSave.ts) for a frame that edits nothing.",
    },
  },
  defaultOptions: [],
  create(context) {
    const source = context.sourceCode;
    // Local names of the endpoints object, the hook and the guard, with any alias they are
    // imported under.
    const apiNames = new Set(['api']);
    const hookNames = new Set([HOOK]);
    const guardNames = new Set([OWN_GUARD]);
    const markerNames = new Set([UNMOVED_MARKER]);

    /** Whether the name `node` is an import of this file, not a variable that happens to share it. */
    function isImported(node: TSESTree.Identifier): boolean {
      for (
        let scope: TSESLint.Scope.Scope | null = source.getScope(node);
        scope !== null;
        scope = scope.upper
      ) {
        const variable = scope.set.get(node.name);
        if (variable !== undefined) {
          return variable.defs.some(
            (definition) => definition.type === TSESLint.Scope.DefinitionType.ImportBinding,
          );
        }
      }
      return false;
    }

    /**
     * The endpoints object: `api` as this file imports it, under any name, or `client.api` of a
     * namespace import. A local `api` (an error, a response) is something else.
     */
    function isApi(node: TSESTree.Node | null | undefined): boolean {
      if (node?.type === AST_NODE_TYPES.Identifier) {
        return apiNames.has(node.name) && isImported(node);
      }
      return (
        node?.type === AST_NODE_TYPES.MemberExpression &&
        memberName(node) === 'api' &&
        node.object.type === AST_NODE_TYPES.Identifier &&
        isImported(node.object)
      );
    }

    /**
     * Whether `node` is written in the `save` option of a `useDraftSave({ ... })` call: inside the
     * value of a property named `save` of the object literal that is the call's first argument.
     */
    function insideSaveOption(node: TSESTree.Node): boolean {
      let inner: TSESTree.Node = node;
      // The root has no parent, whatever its type says.
      let outer: TSESTree.Node | null | undefined = node.parent;
      while (outer !== null && outer !== undefined) {
        if (
          outer.type === AST_NODE_TYPES.Property &&
          outer.value === inner &&
          propertyKey(outer) === 'save' &&
          outer.parent.type === AST_NODE_TYPES.ObjectExpression
        ) {
          const call: TSESTree.Node = outer.parent.parent;
          if (
            call.type === AST_NODE_TYPES.CallExpression &&
            call.arguments[0] === outer.parent &&
            isNamed(call.callee, hookNames)
          ) {
            return true;
          }
        }
        inner = outer;
        outer = outer.parent;
      }
      return false;
    }

    function reportWrite(node: TSESTree.Node, name: string) {
      if (!isDraftWrite(name) || insideSaveOption(node)) return;
      context.report({ node, messageId: 'writeOutside', data: { write: `api.${name}` } });
    }

    return {
      ImportSpecifier(node) {
        const imported =
          node.imported.type === AST_NODE_TYPES.Identifier ? node.imported.name : undefined;
        if (imported === 'api') apiNames.add(node.local.name);
        if (imported === HOOK) hookNames.add(node.local.name);
        if (imported === OWN_GUARD) guardNames.add(node.local.name);
        if (imported === UNMOVED_MARKER) markerNames.add(node.local.name);
      },
      // api.patchX, api['patchX'], client.api.patchX: called, handed on or held in a name.
      MemberExpression(node) {
        if (!isApi(node.object)) return;
        const name = memberName(node);
        if (name !== undefined) reportWrite(node, name);
      },
      // const { patchX } = api;
      VariableDeclarator(node) {
        if (node.id.type !== AST_NODE_TYPES.ObjectPattern || !isApi(node.init)) return;
        for (const property of node.id.properties) {
          if (property.type !== AST_NODE_TYPES.Property) continue;
          const name = propertyKey(property);
          if (name !== undefined) reportWrite(property, name);
        }
      },
      CallExpression(node) {
        if (isNamed(node.callee, guardNames)) context.report({ node, messageId: 'ownGuard' });
      },
      Identifier(node) {
        if (!markerNames.has(node.name) || !isUse(node)) return;
        context.report({ node, messageId: 'unmovedMarker' });
      },
      JSXIdentifier(node) {
        // Never a JSX name today; here so that the marker cannot hide as one.
        if (markerNames.has(node.name)) context.report({ node, messageId: 'unmovedMarker' });
      },
    };
  },
});

/** `name(...)` or `x.name(...)` with `name` one of `names`. */
function isNamed(callee: TSESTree.Node, names: ReadonlySet<string>): boolean {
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

/**
 * Whether the name `node` is used as a value: read where it stands, not imported, exported by
 * name, declared, or named in a type (`typeof MARKER`).
 */
function isUse(node: TSESTree.Identifier): boolean {
  const parent = node.parent;
  if (
    parent.type === AST_NODE_TYPES.ImportSpecifier ||
    parent.type === AST_NODE_TYPES.ExportSpecifier ||
    parent.type === AST_NODE_TYPES.TSTypeQuery ||
    parent.type === AST_NODE_TYPES.TSQualifiedName
  ) {
    return false;
  }
  if (parent.type === AST_NODE_TYPES.VariableDeclarator && parent.id === node) return false;
  // A property or a key of that name is another thing: `x.OWN_...`, `{ OWN_...: 1 }`.
  if (parent.type === AST_NODE_TYPES.MemberExpression && parent.property === node) {
    return parent.computed;
  }
  if (parent.type === AST_NODE_TYPES.Property && parent.key === node && !parent.shorthand) {
    return parent.computed;
  }
  return true;
}
