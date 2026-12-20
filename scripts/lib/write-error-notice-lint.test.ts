// The write-error rule (SCR-11, UTX-04, adoption plan step 41a) as eslint.config.js gives it to
// real paths, run against fixture text, and the portal as it is. The rule's own cases are in
// scripts/eslint-rules/write-error-notice.test.ts; this file takes the entry the config resolves
// for each path, so a block that turned the rule off for a file group would fail here, and it
// fails any portal source file the rule reports.
import { relative, sep } from 'node:path';
import { ESLint, type Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import tinnox from '../eslint-rules/index.ts';
import { repoRoot } from './env.ts';
import { resolvedConfig } from './lint-config.test-support.ts';

const RULE = 'tinnox/write-error-notice';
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

// A delete dialog as the layouts' was before step 41a: the caught error shown by hand under a
// title that says the layout was not deleted, also after a lost answer.
const BY_HAND = `
import { useState } from 'react';
import { api } from '../../api/index.ts';
import { ConfirmDialog, ErrorNotice } from '../../ui/index.ts';
export function DeleteLayout({ id, onClose }: { id: string; onClose: () => void }) {
  const [error, setError] = useState<unknown>(null);
  const confirm = () => {
    api.deleteLayout(id).then(onClose, (reason: unknown) => { setError(reason); });
  };
  return (
    <ConfirmDialog open title="Delete?" confirmLabel="Delete" onConfirm={confirm} onCancel={onClose}>
      {error !== null && <ErrorNotice error={error} title="The layout was not deleted" />}
    </ConfirmDialog>
  );
}
`;
// The same dialog on WriteErrorNotice.
const THROUGH_THE_NOTICE = `
import { useState } from 'react';
import { api } from '../../api/index.ts';
import { deletedWords, writeFailureOf, type SaveFailure } from '../../lib/writeFailure.ts';
import { ConfirmDialog, WriteErrorNotice } from '../../ui/index.ts';
export function DeleteLayout({ id, onClose }: { id: string; onClose: () => void }) {
  const [failure, setFailure] = useState<SaveFailure | null>(null);
  const confirm = () => {
    api.deleteLayout(id).then(onClose, (reason: unknown) => { setFailure(writeFailureOf(reason)); });
  };
  return (
    <ConfirmDialog open title="Delete?" confirmLabel="Delete" onConfirm={confirm} onCancel={onClose}>
      <WriteErrorNotice failure={failure} {...deletedWords('The layout was not deleted', 'layout', 'The list')} />
    </ConfirmDialog>
  );
}
`;

// The same dialog with its rejection handler named as a local function.
const BY_A_NAMED_HANDLER = BY_HAND.replace(
  `api.deleteLayout(id).then(onClose, (reason: unknown) => { setError(reason); });`,
  `const fail = (reason: unknown) => { setError(reason); };
    api.deleteLayout(id).then(onClose, fail);`,
);
// A name dialog on useDraftSave as it was before step 41a, the caught error moved into `onFailed`.
const THROUGH_ON_FAILED = `
import { useState } from 'react';
import { useDraftSave } from '../../hooks/useDraftSave.ts';
import { ErrorNotice } from '../../ui/index.ts';
export function NameDialog({ save }: { save: (name: string) => Promise<void> }) {
  const [error, setError] = useState<unknown>(null);
  const form = useDraftSave({ save, onFailed: (reason: unknown) => setError(reason) });
  return error !== null && <ErrorNotice error={error} title="The name was not changed" />;
}
`;

const MESSAGE =
  /^This <ErrorNotice> shows the caught error of a write by hand \(SCR-11, UTX-04\): .* render <WriteErrorNotice failure=\{failure\}/;

/** The test files of the portal, which the rule does not take. */
const TESTS = [
  '**/*.test.ts',
  '**/*.test.tsx',
  '**/*.test-support.ts',
  '**/*.test-support.tsx',
  'apps/portal/src/componentTests.setup.ts',
];

const fromRoot = (path: string) => relative(repoRoot, path).split(sep).join('/');

// The first case loads eslint.config.js, and the last parses every source file of the portal:
// both can pass the unit project's 5 s default on a busy CI runner (GAP-1).
describe(
  'the error of a write shown by hand in the portal (SCR-11, UTX-04)',
  { timeout: 60_000 },
  () => {
    it.each([
      'apps/portal/src/features/layouts/DeleteLayoutDialog.tsx',
      'apps/portal/src/features/settings/fixture.tsx',
      'apps/portal/src/features/reports/ReportDialog.tsx',
      'apps/portal/src/shell/fixture.tsx',
      'apps/portal/src/session/fixture.tsx',
      'apps/portal/src/hooks/fixture.tsx',
      'apps/portal/src/lib/fixture.tsx',
      'apps/portal/src/ui/fixture.tsx',
    ])('is reported in %s', async (path) => {
      expect(await flagged(path, BY_HAND)).toEqual([expect.stringMatching(MESSAGE)]);
      expect(await flagged(path, THROUGH_THE_NOTICE)).toEqual([]);
    });

    it.each([
      ['a named rejection handler', BY_A_NAMED_HANDLER],
      ["useDraftSave's onFailed", THROUGH_ON_FAILED],
    ])('is reported through %s in a feature file', async (_form, code) => {
      expect(BY_A_NAMED_HANDLER).not.toBe(BY_HAND);
      expect(await flagged('apps/portal/src/features/users/NameDialog.tsx', code)).toEqual([
        expect.stringMatching(MESSAGE),
      ]);
    });

    it.each([
      // Tests render what they like.
      'apps/portal/src/features/layouts/DeleteLayoutDialog.test.tsx',
      'apps/portal/src/dialogScans.test-support.tsx',
      // Other workspaces have no API writes of the portal.
      'apps/player-web/src/fixture.tsx',
      'packages/app-render/src/fixture.tsx',
    ])('is not reported in %s', async (path) => {
      expect(await flagged(path, BY_HAND)).toEqual([]);
    });

    it('no portal file shows the error of a write by hand', async () => {
      const results = await withRule('error', TESTS).lintFiles(['apps/portal/src/**/*.{ts,tsx}']);
      // The glob found the portal: a changed glob cannot pass by finding nothing.
      expect(results.length).toBeGreaterThan(250);
      expect(
        results
          .filter((result) => result.messages.length > 0)
          .map((result) => `${fromRoot(result.filePath)}: ${String(result.messages.length)}`),
        'these files show the error of a write by hand: give the failure to <WriteErrorNotice> (apps/portal/src/ui/WriteErrorNotice.tsx), as writeFailureOf(error) (apps/portal/src/lib/writeFailure.ts) or the `form.failure` of useDraftSave',
      ).toEqual([]);
    });
  },
);
