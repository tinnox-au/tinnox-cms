// The draft-save rule (FCX-03, FCX-04, adoption plan steps 41 and 41a) as eslint.config.js gives
// it to real paths, and the portal as it is. The rule's own cases are in
// scripts/eslint-rules/no-write-outside-draft-save.test.ts. This file takes the entry the config
// resolves for each path, so a block that turned the rule off for a file group would fail here;
// it fails any entry in DRAFT_SAVE_BATCHES (draft-save-map.ts), which eslint.config.js would
// leave out of the rule, and any portal file the rule reports: since step 41a no portal file
// saves a draft outside useDraftSave.
import { readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { ESLint, type Linter } from 'eslint';
import ts from 'typescript';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import tinnox from '../eslint-rules/index.ts';
import { ACTIONS_WITHOUT_A_DRAFT } from '../eslint-rules/no-write-outside-draft-save.ts';
import { DRAFT_SAVE_NOT_YET_MOVED } from './draft-save-map.ts';
import { repoRoot } from './env.ts';
import { resolvedConfig } from './lint-config.test-support.ts';

const RULE = 'tinnox/no-write-outside-draft-save';
const repository = new ESLint({ cwd: repoRoot });

/** An ESLint with this rule alone, as `entry` sets it, for every TypeScript file it is given. */
function withRule(entry: Linter.RuleEntry | undefined, ignores: readonly string[] = []): ESLint {
  // Without type information: the rule reads syntax only.
  return new ESLint({
    cwd: repoRoot,
    overrideConfigFile: true,
    overrideConfig: [
      { ignores: [...ignores] },
      {
        files: ['**/*.ts', '**/*.tsx'],
        plugins: { tinnox },
        languageOptions: {
          sourceType: 'module',
          parser: tseslint.parser,
          parserOptions: { ecmaFeatures: { jsx: true } },
        },
        rules: entry === undefined ? {} : { [RULE]: entry },
      },
    ],
  });
}

/** The rule's messages for `code` at `path`, with the entry eslint.config.js resolves there. */
async function flagged(path: string, code: string): Promise<string[]> {
  const resolved = (await resolvedConfig(repository, path)).rules ?? {};
  const [result] = await withRule(resolved[RULE]).lintText(code, { filePath: path });
  return (result?.messages ?? []).map((message) => message.message);
}

// A dialog as the alert-address dialog was before step 41a: its own busy flag and the write in
// the form.
const SAVES_BY_HAND = `
import { useState } from 'react';
import { api } from '../../api/index.ts';
import { Dialog } from '../../ui/index.ts';
export function AddDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const save = () => {
    setBusy(true);
    void api.addAlertRecipient(email).finally(() => { setBusy(false); });
  };
  return (
    <Dialog open={open} onClose={onClose} title="Add address" busy={busy}>
      <input value={email} onChange={(event) => { setEmail(event.target.value); }} />
      <button onClick={save}>Add</button>
    </Dialog>
  );
}
`;
// The same editor on the hook.
const SAVES_THROUGH_THE_HOOK = `
import { api } from '../../api/index.ts';
import { useDraftSave } from '../../hooks/useDraftSave.ts';
import { EditorPage } from '../../shell/EditorPage.tsx';
const same = <T,>(saved: T) => saved;
export function Editor({ saved, onSaved }: { saved: { id: string; name: string }; onSaved: (a: unknown) => void }) {
  const form = useDraftSave({
    name: saved.name,
    saved,
    draftOf: same,
    isDirty: (draft, stored) => draft !== stored,
    save: ({ base, draft }) => api.patchApp(base.id, draft),
    onSaved,
    reread: () => undefined,
  });
  return (
    <EditorPage title={saved.name} back={{ to: '/apps', label: 'Apps' }} drafts={[form]}>
      <button aria-busy={form.pending} onClick={() => form.submit()}>Save</button>
    </EditorPage>
  );
}
`;

const MESSAGES = [
  /^api\.addAlertRecipient\(\) saves a draft outside useDraftSave\. Call useDraftSave \(apps\/portal\/src\/hooks\/useDraftSave\.ts\)/,
];

/** The test files of the portal, which the rule does not take. */
const TESTS = [
  '**/*.test.ts',
  '**/*.test.tsx',
  '**/*.test-support.ts',
  '**/*.test-support.tsx',
  'apps/portal/src/componentTests.setup.ts',
];

/** The paths under `root` as the list writes them: from the repository root, with `/`. */
const fromRoot = (path: string) => relative(repoRoot, path).split(sep).join('/');

let portalRun: Promise<ESLint.LintResult[]> | undefined;
/** The rule on every source file of the portal, the list included; tests are outside it. Run once. */
function lintPortal(): Promise<ESLint.LintResult[]> {
  portalRun ??= withRule('error', TESTS).lintFiles(['apps/portal/src/**/*.{ts,tsx}']);
  return portalRun;
}

// The first case loads eslint.config.js, and the list test parses every source file of the
// portal: both can pass the unit project's 5 s default on a busy CI runner (GAP-1).
describe('a draft saved by hand in the portal (FCX-03, FCX-04)', { timeout: 60_000 }, () => {
  it.each([
    // The editors that moved in step 41.
    'apps/portal/src/features/playlists/editor/PlaylistEditor.tsx',
    'apps/portal/src/features/displays/detail/ScreenDetail.tsx',
    'apps/portal/src/features/displays/detail/CanvasTab.tsx',
    'apps/portal/src/features/displays/wizard/DetailsStep.tsx',
    'apps/portal/src/features/displays/wizard/ContentStep.tsx',
    // The editors and the rest of the screen page and the wizard, which moved after them.
    'apps/portal/src/features/apps/AppEditor.tsx',
    'apps/portal/src/features/media/detail/MediaEditor.tsx',
    'apps/portal/src/features/schedules/ScheduleEditor.tsx',
    'apps/portal/src/features/layouts/LayoutEditor.tsx',
    'apps/portal/src/features/displays/detail/ContentCard.tsx',
    'apps/portal/src/features/displays/detail/PairingTab.tsx',
    'apps/portal/src/features/displays/wizard/PairStep.tsx',
    // The dialogs, inline creates, bulk dialogs and read-then-replace saves that moved after them.
    'apps/portal/src/features/apps/CreateAppDialog.tsx',
    'apps/portal/src/features/shared/NewFolderForm.tsx',
    'apps/portal/src/features/shared/TagsDialog.tsx',
    'apps/portal/src/features/media/library/AddToPlaylist.tsx',
    // The dialogs of the last batch, which moved in step 41a.
    'apps/portal/src/features/settings/TagFormDialog.tsx',
    'apps/portal/src/features/users/NameDialog.tsx',
    'apps/portal/src/features/settings/AddAlertAddressDialog.tsx',
    'apps/portal/src/features/media/library/FolderDialogs.tsx',
    // A new feature, and the folders that hold no editor today.
    'apps/portal/src/features/reports/ReportEditor.tsx',
    'apps/portal/src/features/shared/fixture.tsx',
    'apps/portal/src/shell/fixture.tsx',
    'apps/portal/src/hooks/fixture.tsx',
    'apps/portal/src/lib/fixture.tsx',
    'apps/portal/src/session/fixture.tsx',
  ])('is reported in %s', async (path) => {
    const messages = await flagged(path, SAVES_BY_HAND);
    expect(messages).toHaveLength(MESSAGES.length);
    for (const expected of MESSAGES) {
      expect(messages.filter((message) => expected.test(message))).toHaveLength(1);
    }
    expect(await flagged(path, SAVES_THROUGH_THE_HOOK)).toEqual([]);
  });

  it.each([
    // Tests call the mocked endpoints themselves.
    'apps/portal/src/features/apps/AppEditor.test.tsx',
    'apps/portal/src/dialogScans.test-support.tsx',
    // Other workspaces have no useDraftSave.
    'apps/player-web/src/fixture.tsx',
    'packages/app-render/src/fixture.tsx',
  ])('is not reported in %s', async (path) => {
    expect(await flagged(path, SAVES_BY_HAND)).toEqual([]);
  });

  it('lists no file: every portal form saves through useDraftSave since step 41a', () => {
    expect(
      DRAFT_SAVE_NOT_YET_MOVED,
      'DRAFT_SAVE_BATCHES (scripts/lib/draft-save-map.ts) is empty since step 41a, and eslint.config.js leaves a listed file out of tinnox/no-write-outside-draft-save: write the save on useDraftSave (apps/portal/src/hooks/useDraftSave.ts), with its row in DRAFT_SAVE_CASES (apps/portal/src/draftSaves.test-support.tsx), instead of listing the file',
    ).toEqual([]);
  });

  it('no portal file writes a draft outside the hook', async () => {
    const results = await lintPortal();
    // The glob found the portal: a changed glob cannot pass by finding nothing.
    expect(results.length).toBeGreaterThan(250);
    const fatal = results.flatMap((result) =>
      result.messages
        .filter((message) => message.fatal === true)
        .map(() => fromRoot(result.filePath)),
    );
    expect(fatal, 'these files could not be parsed').toEqual([]);
    expect(
      results
        .filter((result) => result.messages.length > 0)
        .map((result) => fromRoot(result.filePath)),
      'these files save a draft outside useDraftSave: write the save in the `save` option of useDraftSave (apps/portal/src/hooks/useDraftSave.ts), or list the action in ACTIONS_WITHOUT_A_DRAFT (scripts/eslint-rules/no-write-outside-draft-save.ts) if it sends no draft',
    ).toEqual([]);
  });

  it('gives every file that moved a row in the held-save table', async () => {
    // The table is in the component project (apps/portal/src/draftSaves.test.tsx checks it in
    // full, form by form); here its keys are read as text, so the unit run already fails a
    // moved file that brought no row.
    const table = 'apps/portal/src/draftSaves.test-support.tsx';
    const text = readFileSync(join(repoRoot, table), 'utf8');
    const results = await lintPortal();
    const callers = results
      .map((result) => fromRoot(result.filePath))
      .filter((file) => file !== 'apps/portal/src/hooks/useDraftSave.ts')
      .filter((file) => /\buseDraftSave\(/.test(readFileSync(join(repoRoot, file), 'utf8')));
    expect(callers).toContain('apps/portal/src/features/playlists/editor/PlaylistEditor.tsx');
    expect(
      callers.filter((file) => !text.includes(`'${file.replace('apps/portal/src/', '')}': [`)),
      `these files call useDraftSave and have no entry in DRAFT_SAVE_CASES (${table}): add one keyed by the file, with a row for each form, so the held-save cases run on it`,
    ).toEqual([]);
  });

  it('names as actions without a draft only endpoints that exist, and no read', () => {
    const path = 'apps/portal/src/api/endpoints.ts';
    const file = ts.createSourceFile(
      path,
      readFileSync(join(repoRoot, path), 'utf8'),
      ts.ScriptTarget.Latest,
    );
    const endpoints = file.statements
      .filter(ts.isInterfaceDeclaration)
      .filter((declaration) => declaration.name.text === 'Endpoints')
      .flatMap((declaration) => declaration.members)
      .map((member) =>
        member.name !== undefined && ts.isIdentifier(member.name) ? member.name.text : '',
      );
    expect(endpoints).toContain('patchDisplay');
    expect(
      ACTIONS_WITHOUT_A_DRAFT.filter((name) => !endpoints.includes(name)),
      `these names of ACTIONS_WITHOUT_A_DRAFT (scripts/eslint-rules/no-write-outside-draft-save.ts) are not endpoints of ${path}: delete them`,
    ).toEqual([]);
    expect(ACTIONS_WITHOUT_A_DRAFT.filter((name) => /^(get|list)[A-Z]/.test(name))).toEqual([]);
    expect(new Set(ACTIONS_WITHOUT_A_DRAFT).size).toBe(ACTIONS_WITHOUT_A_DRAFT.length);
  });
});
