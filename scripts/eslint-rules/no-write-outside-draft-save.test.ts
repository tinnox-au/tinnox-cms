// FCX-03, FCX-04 (step 41): the draft-save rule against fixture code. The message is pinned word
// for word (D16): it is what an author reads, and it must name the hook to use instead.
import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import rule, { ACTIONS_WITHOUT_A_DRAFT, isDraftWrite } from './no-write-outside-draft-save.ts';

// ESLint looks for global describe and it, which the unit project does not define. itOnly stays
// unset: a focused case is a red run (U-15).
RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({
  languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
});

const API = `import { api } from '../../api/index.ts';`;
const HOOK = `import { useDraftSave } from '../../hooks/useDraftSave.ts';`;

const write = (name: string) =>
  `api.${name}() saves a draft outside useDraftSave. Call useDraftSave (apps/portal/src/hooks/useDraftSave.ts) in the component that renders the <EditorPage> (for a dialog, in the dialog) and write this call in its \`save\` option: \`save: ({ draft, editedFrom, value }) => api.${name}(...)\`. For a PATCH, pass \`patchOf(fieldsOf(editedFrom), value)\` to \`sendChanges\`. Give the result to <EditorPage drafts={[form]}> (for a dialog, to <Dialog drafts={[form]}> or the \`drafts\` of a picker, never a hand-set \`busy\`) and to the form, which shows \`form.draft\`, changes it with \`form.edit(next)\`, sends it with \`form.submit(value)\` and shows \`form.pending\`, \`form.locked\` and, through <WriteErrorNotice failure={form.failure}> (apps/portal/src/ui/WriteErrorNotice.tsx), \`form.failure\`; its \`reread\` option reads the object or the list again after an answer that was lost (SCR-11). The hook keeps the pending state, so there is no busy flag to set; it takes no input while the save is on its way and settles only the draft that was sent (FCX-03), and EditorPage or Dialog keeps leave protection on until the answer (FCX-04). An action that sends no draft (a delete, a revoke, a push) is listed in ACTIONS_WITHOUT_A_DRAFT of scripts/eslint-rules/no-write-outside-draft-save.ts.`;
it('tells PATCH authors to compare with the version the operator edited', () => {
  const message = rule.meta?.messages?.writeOutside;
  expect(message).toContain('patchOf(fieldsOf(editedFrom), value)');
  expect(message).not.toContain('save: ({ draft, base, value })');
});

tester.run('no-write-outside-draft-save (FCX-03, FCX-04)', rule, {
  valid: [
    {
      name: 'a write in the save option of useDraftSave',
      code: `${API} ${HOOK}
        export function Editor({ saved }) {
          const form = useDraftSave({ name: saved.name, saved, draftOf, isDirty,
            save: ({ base, value }) => api.patchApp(base.id, value), onSaved });
          return <EditorPage title="App" back={BACK} drafts={[form]} />;
        }`,
    },
    {
      name: 'a create and a patch chosen inside the save option',
      code: `${API} ${HOOK}
        const form = useDraftSave({ saved, draftOf, isDirty, onSaved, name: null,
          save: ({ base, value }) =>
            base === null ? api.createDisplay(value) : api.patchDisplay(base.id, value) });`,
    },
    {
      name: 'a write in a save method and under a quoted save key',
      code: `${API} ${HOOK}
        const a = useDraftSave({ save({ draft }) { return api.patchMedia(id, draft); } });
        const b = useDraftSave({ 'save': async ({ draft }) => { await api.patchTag(id, draft); } });`,
    },
    {
      name: 'the hook under another name',
      code: `${API} import { useDraftSave as useForm } from '../../hooks/useDraftSave.ts';
        const form = useForm({ save: ({ draft }) => api.replaceLayout(id, draft) });`,
    },
    {
      name: 'reads are not writes',
      code: `${API} const load = (signal) => api.getDisplay(id, signal); void api.listMedia();`,
    },
    {
      name: 'an action that sends no draft: a delete, a revoke, a push, a sign-out',
      code: `${API}
        void api.deleteDisplay(id); void api.revokePlayer(id); void api.push(ids, key);
        void api.removeMember(id); void api.duplicatePlaylist(id); void api.logout();`,
    },
    {
      name: 'a local value called api is not the endpoints',
      code: `export function words(error) { const api = asApiError(error); return api?.message ?? api.patchLabel(); }`,
    },
    {
      name: 'a wrapper of another file is not seen here (the wrapper itself is)',
      code: `const created = await folders.createFolder(name);`,
    },
    {
      name: 'the frame of a page that edits nothing',
      code: `import { NOTHING_TO_SAVE } from '../../hooks/useDraftSave.ts';
        export const A = () => <EditorPage title="App" back={BACK} drafts={NOTHING_TO_SAVE} />;`,
    },
  ],
  invalid: [
    {
      name: 'a patch sent by the form itself, beside a busy flag set by hand',
      code: `${API}
        export function Editor({ saved }) {
          const [saving, setSaving] = useState(false);
          const save = () => { setSaving(true); api.patchApp(saved.id, draft).then(done, failed); };
        }`,
      errors: [{ message: write('patchApp') }],
    },
    {
      name: 'a whole-document PUT, a create, a rename, an add and a claim',
      code: `${API}
        void api.replacePlaylist(id, body); void api.createTag(input); void api.renameFolder(id, name);
        void api.addAlertRecipient(email); void api.claimPairing(id, code);`,
      errors: [
        'replacePlaylist',
        'createTag',
        'renameFolder',
        'addAlertRecipient',
        'claimPairing',
      ].map((name) => ({ message: write(name) })),
    },
    {
      name: 'an endpoint with a verb nobody listed is a draft write until it is listed',
      code: `${API} void api.archivePlaylist(id);`,
      errors: [{ message: write('archivePlaylist') }],
    },
    {
      name: 'a write in a page that calls the hook, but outside its arguments',
      code: `${API} ${HOOK}
        const form = useDraftSave({ save: ({ draft }) => api.patchMedia(id, draft) });
        const also = () => api.patchMedia(id, { tagIds: [] });`,
      errors: [{ message: write('patchMedia') }],
    },
    {
      name: 'a write in another option of the hook: onSaved, onFailed, draftOf',
      code: `${API} ${HOOK}
        const form = useDraftSave({
          save: ({ draft }) => api.replacePlaylist(id, draft),
          onSaved: () => { void api.renameFolder('x', 'y'); },
          onFailed: () => api.patchTag(id, {}),
          draftOf: (saved) => { void api.createTag(saved); return saved; },
        });`,
      errors: ['renameFolder', 'patchTag', 'createTag'].map((name) => ({ message: write(name) })),
    },
    {
      name: 'a save option that is not in the first argument, and a save key that is not the option',
      code: `${API} ${HOOK}
        const form = useDraftSave(options, { save: () => api.patchApp(id, draft) });
        const other = { save: () => api.patchLayout(id, draft) };`,
      errors: [{ message: write('patchApp') }, { message: write('patchLayout') }],
    },
    {
      name: 'the write handed on, held in a name, taken out, and spelt with brackets',
      code: `${API}
        promise.then(api.patchTag);
        const save = api.patchMember;
        const { createInvite, listInvites } = api;
        void api['replaceSchedule'](id, body);`,
      errors: ['patchTag', 'patchMember', 'createInvite', 'replaceSchedule'].map((name) => ({
        message: write(name),
      })),
    },
    {
      name: 'the endpoints under another name, and through a namespace',
      code: `import { api as server } from '../../api/index.ts';
        import * as client from '../../api/index.ts';
        void server.patchDisplay(id, patch); void client.api.patchDisplay(id, patch);`,
      errors: [{ message: write('patchDisplay') }, { message: write('patchDisplay') }],
    },
  ],
});

describe('which endpoints save a draft', () => {
  it('takes every endpoint that is not a read and not a listed action', () => {
    expect(isDraftWrite('patchDisplay')).toBe(true);
    expect(isDraftWrite('replaceLayout')).toBe(true);
    expect(isDraftWrite('claimPairing')).toBe(true);
    expect(isDraftWrite('getDisplay')).toBe(false);
    expect(isDraftWrite('listMedia')).toBe(false);
    for (const action of ACTIONS_WITHOUT_A_DRAFT) expect(isDraftWrite(action)).toBe(false);
  });
});
