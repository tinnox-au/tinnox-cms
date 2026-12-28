// FCX-03, FCX-04 (adoption plan sections 1.7 and 2.5, step 41): a portal file does not save a
// draft by hand. A form that calls an API write itself has to keep, by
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
//     new endpoint is a draft write until it is listed there.
// Since step 41a every portal file is on the hook: the leave guard an editor kept by hand
// (`useLeaveGuard`) and the marker it gave EditorPage meanwhile are gone, and
// scripts/lib/draft-save-lint.test.ts fails any report of this rule in the portal and any entry in
// DRAFT_SAVE_BATCHES (scripts/lib/draft-save-map.ts). Not seen: a write reached through a wrapper of another
// file (`folders.createFolder(name)`: the wrapper itself is reported), `api[name]` with a name
// computed at run time, a request sent through `apiClient.request` directly, and a busy flag set
// by hand beside a write that does go through the hook.
// Residual RES-68 in docs/security/controls.json.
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
  'deleteWebPage',
  'deletePlaylist',
  'deleteSchedule',
  'deleteLayout',
  'removeMember',
  'removeAlertRecipient',
  'cancelInvite',
  'signOutMember',
  'revokePlayer',
  'duplicatePlaylist',
  'duplicateLayout',
  'duplicateSchedule',
  'publish',
  'push',
  // The confirmation links' public pages hold no field: each sends only the token from its link, on
  // one press of "Confirm this address", busy on that button; a used link is answered "not valid",
  // so a second send changes nothing.
  'confirmAlertRecipient',
  'confirmLicenceContact',
  // Emergency messages (CMS-14): the trigger is sent from the confirmation step, which holds no
  // field and sends the request copied when "Review" was pressed (a screen list read again does
  // not change it); the panel's text is out of view and unchanged until the answer, which never
  // writes into it. Its Idempotency-Key is repeated only for the same request after a lost
  // answer, as push's. The clear is one press.
  'triggerEmergency',
  'clearEmergency',
  // Wayfinding maps (CMS-116, step 2.4): deleting a map, withdrawing its published version and
  // revoking a link are each one press in a ConfirmDialog, with nothing typed, like deleteApp,
  // revokePlayer and clearEmergency. A withdrawal names the version the page shows (409 `stale`
  // otherwise), so a lost answer and a press again change nothing twice.
  'deleteWayfindingMap',
  'withdrawWayfindingMap',
  'revokeWayfindingLink',
  // Wayfinding apps (CMS-117, step 3.4): deleting one is one press in a ConfirmDialog with nothing
  // typed, like deleteWebPage and deleteWayfindingMap. A press again after a lost answer changes
  // nothing twice: the app is already gone, and the API answers 404.
  'deleteWayfindingApp',
  'logout',
];

const HOOK = 'useDraftSave';

/** Whether the endpoint `name` saves a draft: not a read, and not an action without one. */
export function isDraftWrite(name: string): boolean {
  return !READ_METHOD.test(name) && !ACTIONS_WITHOUT_A_DRAFT.includes(name);
}

export default createRule({
  name: 'no-write-outside-draft-save',
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow saving a draft in the portal outside useDraftSave',
    },
    schema: [],
    messages: {
      writeOutside:
        '{{write}}() saves a draft outside useDraftSave. Call useDraftSave (apps/portal/src/hooks/useDraftSave.ts) in the component that renders the <EditorPage> (for a dialog, in the dialog) and write this call in its `save` option: `save: ({ draft, editedFrom, value }) => {{write}}(...)`. For a PATCH, pass `patchOf(fieldsOf(editedFrom), value)` to `sendChanges`. Give the result to <EditorPage drafts={[form]}> (for a dialog, to <Dialog drafts={[form]}> or the `drafts` of a picker, never a hand-set `busy`) and to the form, which shows `form.draft`, changes it with `form.edit(next)`, sends it with `form.submit(value)` and shows `form.pending`, `form.locked` and, through <WriteErrorNotice failure={form.failure}> (apps/portal/src/ui/WriteErrorNotice.tsx), `form.failure`; its `reread` option reads the object or the list again after an answer that was lost (SCR-11). The hook keeps the pending state, so there is no busy flag to set; it takes no input while the save is on its way and settles only the draft that was sent (FCX-03), and EditorPage or Dialog keeps leave protection on until the answer (FCX-04). An action that sends no draft (a delete, a revoke, a push) is listed in ACTIONS_WITHOUT_A_DRAFT of scripts/eslint-rules/no-write-outside-draft-save.ts.',
    },
  },
  defaultOptions: [],
  create(context) {
    const source = context.sourceCode;
    // Local names of the endpoints object and the hook, with any alias they are imported under.
    const apiNames = new Set(['api']);
    const hookNames = new Set([HOOK]);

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
