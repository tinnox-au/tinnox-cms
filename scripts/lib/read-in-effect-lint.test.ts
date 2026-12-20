// The read-in-effect rule (FCX-05, UTX-03, adoption plan step 39) as eslint.config.js gives it to
// real paths, run against fixture text. The rule's own cases are in
// scripts/eslint-rules/no-read-in-effect.test.ts; this file takes the entry the config resolves
// for each path, so a block that turned the rule off for a file group would fail here.
import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import tinnox from '../eslint-rules/index.ts';
import { repoRoot } from './env.ts';
import { resolvedConfig } from './lint-config.test-support.ts';

const RULE = 'tinnox/no-read-in-effect';
const repository = new ESLint({ cwd: repoRoot });

/** The rule's messages for `code` at `path`, with the entry eslint.config.js resolves there. */
async function flagged(path: string, code: string): Promise<string[]> {
  const resolved = (await resolvedConfig(repository, path)).rules ?? {};
  const entry = resolved[RULE];
  // Without type information: the rule reads syntax only.
  const fixture = new ESLint({
    cwd: repoRoot,
    overrideConfigFile: true,
    overrideConfig: [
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
  const [result] = await fixture.lintText(code, { filePath: path });
  return (result?.messages ?? []).map((message) => message.message);
}

// The wizard's screen loader as it was before step 39.
const READ_IN_EFFECT = `
import { useEffect, useState } from 'react';
import { api } from '../../../api/index.ts';
export function useScreen(displayId: string) {
  const [screen, setScreen] = useState<unknown>(null);
  useEffect(() => {
    const controller = new AbortController();
    void api.getDisplay(displayId, controller.signal).then(setScreen);
    return () => { controller.abort(); };
  }, [displayId]);
  return screen;
}
`;
// The same read through useLoad.
const READ_THROUGH_USE_LOAD = `
import { useCallback } from 'react';
import { api } from '../../../api/index.ts';
import { useLoad } from '../../../hooks/useLoad.ts';
export function useScreen(displayId: string) {
  const load = useCallback((signal: AbortSignal) => api.getDisplay(displayId, signal), [displayId]);
  return useLoad(load);
}
`;

const MESSAGE =
  /^api\.getDisplay\(\) is reached from a useEffect callback\. Read through useLoad \(apps\/portal\/src\/hooks\/useLoad\.ts\)/;

// The first case loads eslint.config.js, which a busy CI runner can stretch towards the unit
// project's 5 s default (GAP-1).
describe(
  'an API read started from an effect in the portal (FCX-05, UTX-03)',
  { timeout: 30_000 },
  () => {
    it.each([
      'apps/portal/src/features/displays/wizard/useWizardScreen.ts',
      'apps/portal/src/features/dashboard/useActivityNames.ts',
      'apps/portal/src/features/audit/useAuditNames.ts',
      'apps/portal/src/features/push/PushContext.tsx',
      'apps/portal/src/features/fixture.tsx',
      'apps/portal/src/hooks/fixture.ts',
      'apps/portal/src/session/fixture.tsx',
      'apps/portal/src/shell/fixture.tsx',
    ])('is reported in %s', async (path) => {
      expect(await flagged(path, READ_IN_EFFECT)).toEqual([expect.stringMatching(MESSAGE)]);
      expect(await flagged(path, READ_THROUGH_USE_LOAD)).toEqual([]);
    });

    it.each([
      // Tests drive the hooks with mocked endpoints and may set state from them as they like.
      'apps/portal/src/features/push/PushContext.test.tsx',
      'apps/portal/src/hooks/useLoad.test-support.ts',
      // Other workspaces have no useLoad.
      'apps/player-web/src/fixture.ts',
      'apps/api/src/fixture.ts',
    ])('is not reported in %s', async (path) => {
      expect(await flagged(path, READ_IN_EFFECT)).toEqual([]);
    });
  },
);
