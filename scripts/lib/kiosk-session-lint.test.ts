// Seam S7 of docs/wayfinding-kiosk-design.md 11.4, the lint half: the modules of a visitor's
// touch session cannot reach a transport, a store, the error log or the console, by the rules
// eslint.config.js gives their real paths.
import { ESLint, type Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './env.ts';
import { resolvedConfig } from './lint-config.test-support.ts';

const RULES = ['no-restricted-imports', 'no-restricted-globals', 'no-console'];
const repository = new ESLint({ cwd: repoRoot });

async function rulesBroken(path: string, code: string): Promise<(string | null)[]> {
  const resolved = await resolvedConfig(repository, path);
  const rules: Linter.RulesRecord = {};
  for (const rule of RULES) {
    const entry = resolved.rules?.[rule];
    if (entry !== undefined) rules[rule] = entry;
  }
  const fixture = new ESLint({
    cwd: repoRoot,
    overrideConfigFile: true,
    overrideConfig: [
      {
        files: ['**/*.ts'],
        languageOptions: {
          parser: tseslint.parser,
          globals: resolved.languageOptions?.globals ?? {},
        },
        rules,
      },
    ],
  });
  const [result] = await fixture.lintText(code, { filePath: path });
  return (result?.messages ?? []).map((message) => message.ruleId);
}

const DRIVER = 'apps/player-web/src/core/kiosk.ts';
const ENGINE = 'packages/domain/src/wayfinding-kiosk.ts';
const SEARCH = 'packages/domain/src/wayfinding-search.ts';
const DRAWING = 'packages/app-render/src/wayfinding-kiosk.ts';
const TOUCH = 'packages/app-render/src/wayfinding-kiosk-touch.ts';

describe('the modules of a touch session', () => {
  it.each([
    [DRIVER, "import { PlayerHttpApi } from '../platform/api.ts';"],
    [DRIVER, "import type { StateStore } from './types.ts';"],
    [DRIVER, "import { ErrorLog, PlayerFault } from './errors.ts';"],
    [DRIVER, "import { STATE_ROUTES } from '@tinnox/player-state/state-routes';"],
    [DRIVER, "import { openDB } from 'idb';"],
    [ENGINE, "import { PlayerHttpApi } from '../../../apps/player-web/src/platform/api.ts';"],
    [SEARCH, "import { openDB } from 'idb';"],
    [DRAWING, "import { STATE_ROUTES } from '@tinnox/player-state/state-routes';"],
  ])('%s refuses %s', async (path, code) => {
    expect(await rulesBroken(path, code)).toContain('no-restricted-imports');
  });

  it.each([DRIVER, ENGINE, SEARCH, DRAWING, TOUCH])('%s writes no console line', async (path) => {
    expect(await rulesBroken(path, "console.warn('x');")).toEqual(['no-console']);
  });

  it.each([DRIVER, ENGINE, SEARCH])('%s calls no fetch', async (path) => {
    expect(await rulesBroken(path, "void fetch('/x');")).toEqual(['no-restricted-globals']);
  });

  it('may import what they are made of', async () => {
    expect(
      await rulesBroken(
        DRIVER,
        "import type { WayfindingKioskView } from '@tinnox/contracts';\nimport type { WayfindingKiosk } from '@tinnox/domain';",
      ),
    ).toEqual([]);
    expect(await rulesBroken(ENGINE, "import { x } from './wayfinding-search.ts';")).toEqual([]);
  });
});
