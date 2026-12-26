// The raw-dialog rule (FCU-06, adoption plan step 40) as eslint.config.js gives it to real paths,
// run against fixture text. The rule's own cases are in scripts/eslint-rules/no-raw-dialog.test.ts;
// this file takes the entry the config resolves for each path, so a block that turned the rule
// off for a feature folder or for the rest of ui/, or left it on for ModalSurface.tsx, would fail
// here.
import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import tinnox from '../eslint-rules/index.ts';
import { repoRoot } from './env.ts';
import { resolvedConfig } from './lint-config.test-support.ts';

const RULE = 'tinnox/no-raw-dialog';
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

// A feature that opens its own modal, as the navigation drawer did before step 40.
const RAW_DIALOG = `
import { useEffect, useRef } from 'react';
export function Panel({ open }: { open: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (open) ref.current?.showModal(); }, [open]);
  return <dialog ref={ref} aria-label="Panel">body</dialog>;
}
`;
// The same panel on the shared modal surface.
const ON_THE_SURFACE = `
import { ModalSurface } from '../ui/index.ts';
export function Panel({ open, close }: { open: boolean; close: () => void }) {
  return <ModalSurface open={open} onClose={close} aria-label="Panel">body</ModalSurface>;
}
`;

const MESSAGE =
  /^A raw (<dialog> element|showModal\(\) call) lets Tab leave the modal .*Use <Dialog> \(apps\/portal\/src\/ui\/Dialog\.tsx\)/;

// The first case loads eslint.config.js, which a busy CI runner can stretch towards the unit
// project's 5 s default (GAP-1).
describe('a raw <dialog> in the portal (FCU-06)', { timeout: 30_000 }, () => {
  it.each([
    'apps/portal/src/features/schedules/fixture.tsx',
    'apps/portal/src/shell/fixture.tsx',
    'apps/portal/src/session/fixture.tsx',
    'apps/portal/src/lib/fixture.tsx',
    // Tests render through the kit too.
    'apps/portal/src/features/schedules/fixture.test.tsx',
    // The rest of the kit: a second hand-written modal there (a ui/Drawer.tsx) would be the same
    // gap, so only ModalSurface.tsx is outside the rule.
    'apps/portal/src/ui/Drawer.tsx',
    'apps/portal/src/ui/Dialog.tsx',
    'apps/portal/src/ui/fixture.test.tsx',
  ])('is reported in %s', async (path) => {
    const messages = await flagged(path, RAW_DIALOG);
    // The element and the showModal() call.
    expect(messages).toHaveLength(2);
    for (const message of messages) expect(message).toMatch(MESSAGE);
    expect(await flagged(path, ON_THE_SURFACE)).toEqual([]);
  });

  it.each([
    // The one <dialog> of the portal.
    'apps/portal/src/ui/ModalSurface.tsx',
    // Other workspaces have no portal kit.
    'apps/player-web/src/fixture.tsx',
  ])('is not reported in %s', async (path) => {
    expect(await flagged(path, RAW_DIALOG)).toEqual([]);
  });
});
