// The draft-save rule (FCX-03, FCX-04, adoption plan step 41) as eslint.config.js gives it to
// real paths, and the list of files it does not hold yet. The rule's own cases are in
// scripts/eslint-rules/no-write-outside-draft-save.test.ts. This file takes the entry the config
// resolves for each path, so a block that turned the rule off for a file group would fail here,
// and holds DRAFT_SAVE_BATCHES (draft-save-map.ts) to the portal as it is: the files the rule
// reports are exactly the files of the list, so an entry goes in the change that moves its file;
// and to the list step 41 left (LEFT_AT_STEP_41), so no file joins it and no listed file gains a
// write or a guard of its own.
import { existsSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { ESLint, type Linter } from 'eslint';
import ts from 'typescript';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import tinnox from '../eslint-rules/index.ts';
import { ACTIONS_WITHOUT_A_DRAFT } from '../eslint-rules/no-write-outside-draft-save.ts';
import { DRAFT_SAVE_BATCHES, DRAFT_SAVE_NOT_YET_MOVED } from './draft-save-map.ts';
import { repoRoot } from './env.ts';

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
  const resolved = ((await repository.calculateConfigForFile(path)) as Linter.Config).rules ?? {};
  const [result] = await withRule(resolved[RULE]).lintText(code, { filePath: path });
  return (result?.messages ?? []).map((message) => message.message);
}

// An editor as the wizard's details step was before step 41: its own busy flag, the write in the
// form, and a leave guard kept by hand.
const SAVES_BY_HAND = `
import { useState } from 'react';
import { api } from '../../api/index.ts';
import { OWN_LEAVE_GUARD_UNTIL_MOVED } from '../../hooks/useDraftSave.ts';
import { EditorPage } from '../../shell/EditorPage.tsx';
import { useLeaveGuard } from '../shared/useLeaveGuard.tsx';
export function Editor({ saved }: { saved: { id: string; name: string } }) {
  const [draft, setDraft] = useState(saved);
  const [busy, setBusy] = useState(false);
  const guard = useLeaveGuard(draft !== saved && !busy, saved.name);
  const save = () => {
    setBusy(true);
    void api.patchApp(saved.id, draft).then(setDraft).finally(() => { setBusy(false); });
  };
  return (
    <EditorPage title={saved.name} back={{ to: '/apps', label: 'Apps' }} drafts={OWN_LEAVE_GUARD_UNTIL_MOVED}>
      <button onClick={save}>Save</button>
      {guard.dialog}
    </EditorPage>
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
  });
  return (
    <EditorPage title={saved.name} back={{ to: '/apps', label: 'Apps' }} drafts={[form]}>
      <button aria-busy={form.pending} onClick={() => form.submit()}>Save</button>
    </EditorPage>
  );
}
`;

const MESSAGES = [
  /^OWN_LEAVE_GUARD_UNTIL_MOVED is only for the editors that have not moved to useDraftSave yet, the files of DRAFT_SAVE_BATCHES \(scripts\/lib\/draft-save-map\.ts\)/,
  /^useLeaveGuard\(\) is leave protection kept by hand: .* Call useDraftSave \(apps\/portal\/src\/hooks\/useDraftSave\.ts\)/,
  /^api\.patchApp\(\) saves a draft outside useDraftSave\. Call useDraftSave \(apps\/portal\/src\/hooks\/useDraftSave\.ts\)/,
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

/**
 * The files step 41 left in DRAFT_SAVE_BATCHES, each with how many reports of the rule it had
 * then: the list only shrinks. A file may leave the list (its sites moved) and a count may fall
 * (some sites moved), never the reverse, so a file that saves a draft by hand cannot be added to
 * the list with its write, and a listed file cannot gain another write or guard unseen while
 * eslint.config.js leaves it out of the rule. Never add an entry or raise a count here: write the
 * new site on useDraftSave instead. An entry may be deleted once its file has left the list.
 */
const LEFT_AT_STEP_41: Readonly<Record<string, number>> = {
  'apps/portal/src/features/apps/CreateAppDialog.tsx': 1,
  'apps/portal/src/features/schedules/CreateScheduleDialog.tsx': 1,
  'apps/portal/src/features/layouts/CreateLayoutDialog.tsx': 1,
  'apps/portal/src/features/playlists/list/NewPlaylistDialog.tsx': 1,
  'apps/portal/src/features/users/NameDialog.tsx': 1,
  'apps/portal/src/features/users/RoleDialog.tsx': 1,
  'apps/portal/src/features/users/InviteDialog.tsx': 1,
  'apps/portal/src/features/settings/TagFormDialog.tsx': 2,
  'apps/portal/src/features/settings/AddAlertAddressDialog.tsx': 1,
  'apps/portal/src/features/media/library/FolderDialogs.tsx': 1,
  'apps/portal/src/features/shared/useFolders.ts': 1,
  'apps/portal/src/features/shared/useTags.ts': 1,
  'apps/portal/src/features/shared/TagsDialog.tsx': 2,
  'apps/portal/src/features/shared/MoveToFolderDialog.tsx': 1,
  'apps/portal/src/features/playlists/list/AssignToScreens.tsx': 1,
  'apps/portal/src/features/playlists/editor/PushCard.tsx': 1,
  'apps/portal/src/features/displays/list/ScreensList.tsx': 1,
  'apps/portal/src/features/media/library/AddToPlaylist.tsx': 1,
  'apps/portal/src/features/media/detail/useAddToPlaylist.tsx': 1,
};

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
    // The dialogs, inline creates, bulk dialogs and read-then-replace saves that moved last.
    'apps/portal/src/features/apps/CreateAppDialog.tsx',
    'apps/portal/src/features/shared/NewFolderForm.tsx',
    'apps/portal/src/features/shared/TagsDialog.tsx',
    'apps/portal/src/features/media/library/AddToPlaylist.tsx',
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
    // Not moved yet: on the list.
    'apps/portal/src/features/settings/TagFormDialog.tsx',
    'apps/portal/src/features/users/NameDialog.tsx',
    // Tests call the mocked endpoints themselves.
    'apps/portal/src/features/apps/AppEditor.test.tsx',
    'apps/portal/src/dialogScans.test-support.tsx',
    // Other workspaces have no useDraftSave.
    'apps/player-web/src/fixture.tsx',
    'packages/app-render/src/fixture.tsx',
  ])('is not reported in %s', async (path) => {
    expect(await flagged(path, SAVES_BY_HAND)).toEqual([]);
  });

  it('lists each file once, and only files that exist', () => {
    expect(new Set(DRAFT_SAVE_NOT_YET_MOVED).size).toBe(DRAFT_SAVE_NOT_YET_MOVED.length);
    for (const batch of DRAFT_SAVE_BATCHES) {
      expect(
        batch.particular.length,
        `batch "${batch.name}" says what is particular about it`,
      ).toBeGreaterThan(40);
      for (const file of batch.files) {
        expect(file).toMatch(/^apps\/portal\/src\/.+\.tsx?$/);
        expect(
          existsSync(join(repoRoot, file)),
          `${file} is in DRAFT_SAVE_BATCHES (scripts/lib/draft-save-map.ts) and does not exist: it was moved or deleted, so delete its entry`,
        ).toBe(true);
      }
    }
  });

  it('holds exactly the files the rule reports today: the list only shrinks', async () => {
    const results = await lintPortal();
    // The glob found the portal: a changed glob cannot pass by finding nothing.
    expect(results.length).toBeGreaterThan(250);
    const fatal = results.flatMap((result) =>
      result.messages
        .filter((message) => message.fatal === true)
        .map(() => fromRoot(result.filePath)),
    );
    expect(fatal, 'these files could not be parsed').toEqual([]);
    const reported = results
      .filter((result) => result.messages.length > 0)
      .map((result) => fromRoot(result.filePath));

    const listed = new Set(DRAFT_SAVE_NOT_YET_MOVED);
    expect(
      DRAFT_SAVE_NOT_YET_MOVED.filter((file) => !reported.includes(file)),
      'these files are in DRAFT_SAVE_BATCHES (scripts/lib/draft-save-map.ts) and tinnox/no-write-outside-draft-save reports nothing in them any more: delete their entries in the change that moved them, and add their rows to DRAFT_SAVE_CASES (apps/portal/src/draftSaves.test-support.tsx)',
    ).toEqual([]);
    expect(
      reported.filter((file) => !listed.has(file)),
      'these files save a draft or guard leaving by hand and are not in DRAFT_SAVE_BATCHES: the list only shrinks, so write them on useDraftSave (apps/portal/src/hooks/useDraftSave.ts) instead of adding an entry',
    ).toEqual([]);
  });

  it('lists only files step 41 left, none reported more often than then: the list only shrinks', async () => {
    expect(
      DRAFT_SAVE_NOT_YET_MOVED.filter((file) => !(file in LEFT_AT_STEP_41)),
      'these files were added to DRAFT_SAVE_BATCHES (scripts/lib/draft-save-map.ts) after step 41 left it: the list only shrinks, so take them off it and write their saves on useDraftSave (apps/portal/src/hooks/useDraftSave.ts)',
    ).toEqual([]);
    const results = await lintPortal();
    const grown = results
      .map((result) => ({ file: fromRoot(result.filePath), count: result.messages.length }))
      .filter(({ file }) => DRAFT_SAVE_NOT_YET_MOVED.includes(file))
      .filter(({ file, count }) => count > (LEFT_AT_STEP_41[file] ?? 0))
      .map(({ file, count }) => `${file}: ${String(count)} > ${String(LEFT_AT_STEP_41[file])}`);
    expect(
      grown,
      'these files of DRAFT_SAVE_BATCHES now have more reports of tinnox/no-write-outside-draft-save than step 41 left them with (eslint.config.js leaves them out of the rule, so it does not say so itself): write the new save on useDraftSave (apps/portal/src/hooks/useDraftSave.ts), or move the whole file, instead of adding to a file that waits for its batch',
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
