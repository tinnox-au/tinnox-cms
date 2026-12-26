// The raw-address rule (UTX-05, adoption plan step 42a) as eslint.config.js gives it to real
// paths, run against fixture text. The rule's own cases are in
// scripts/eslint-rules/no-raw-address.test.ts; this file takes the entry the config resolves for
// each path, so a block that turned the rule off for a feature folder, or left it on for
// lib/urlMarker.ts, would fail here.
import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import tinnox from '../eslint-rules/index.ts';
import { repoRoot } from './env.ts';
import { resolvedConfig } from './lint-config.test-support.ts';

const RULE = 'tinnox/no-raw-address';
const repository = new ESLint({ cwd: repoRoot });

/** The rule's messages for `code` at `path`, with the entry eslint.config.js resolves there. */
async function flagged(path: string, code: string): Promise<string[]> {
  const resolved = (await resolvedConfig(repository, path)).rules ?? {};
  const entry = resolved[RULE];
  // Without type information: the rule reads syntax and scopes only.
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
          globals: { window: 'readonly', location: 'readonly', history: 'readonly' },
        },
        rules: entry === undefined ? {} : { [RULE]: entry },
      },
    ],
  });
  const [result] = await fixture.lintText(code, { filePath: path });
  return (result?.messages ?? []).map((message) => message.message);
}

// A feature that removes its marker by hand, as three files of the portal did before step 42a.
const BY_HAND = `
export function takeMarker(): string | null {
  const url = new URL(window.location.href);
  const value = url.searchParams.get('mark');
  url.searchParams.delete('mark');
  window.history.replaceState(window.history.state, '', url);
  return value;
}
export function signedOut(target: string): void {
  window.location.assign(target);
}
`;
// The same two jobs through the module that owns the address.
const THROUGH_THE_MODULE = `
import { consumeUrlMarker, leaveTo } from '../lib/urlMarker.ts';
export const takeMarker = (): string | null => consumeUrlMarker('mark');
export const signedOut = (target: string): void => { leaveTo(target); };
`;

const HISTORY =
  /^A hand-written history\.replaceState\(\) changes the address behind the router's back: .*call consumeUrlMarker\(name\) .*consumeUrlFragment\(\) .*apps\/portal\/src\/lib\/urlMarker\.ts/;
const LOCATION =
  /^Writing to the location \(window\.location\.assign\(\)\) is a navigation the router does not see .*call leaveTo\(url\) from apps\/portal\/src\/lib\/urlMarker\.ts/;

const LOCATION_ANY =
  /^Writing to the location \(.*\) is a navigation the router does not see .*leaveTo\(url\)/;

// The first case loads eslint.config.js, which a busy CI runner can stretch towards the unit
// project's 5 s default (GAP-1).
describe('a hand-written address change in the portal (UTX-05)', { timeout: 30_000 }, () => {
  it.each([
    'apps/portal/src/features/alerts/fixture.tsx',
    'apps/portal/src/session/fixture.tsx',
    'apps/portal/src/shell/fixture.tsx',
    'apps/portal/src/ui/fixture.tsx',
    // The rest of lib/: only urlMarker.ts owns the address.
    'apps/portal/src/lib/authError.ts',
    'apps/portal/src/App.tsx',
  ])('is reported in %s', async (path) => {
    const messages = await flagged(path, BY_HAND);
    expect(messages).toHaveLength(2);
    expect(messages[0]).toMatch(HISTORY);
    expect(messages[1]).toMatch(LOCATION);
    expect(await flagged(path, THROUGH_THE_MODULE)).toEqual([]);
  });

  it('is reported through top, parent and window.open into the page itself', async () => {
    const messages = await flagged(
      'apps/portal/src/ui/fixture.tsx',
      `export function leave(url: string): void {
  window.top.location.href = url;
  parent.location.replace(url);
  window.open(url, '_self');
}
`,
    );
    expect(messages).toHaveLength(3);
    for (const message of messages) expect(message).toMatch(LOCATION_ANY);
  });

  it.each([
    // The one module that writes the address.
    'apps/portal/src/lib/urlMarker.ts',
    // A test puts its page at the address a case starts from.
    'apps/portal/src/session/SessionContext.test.tsx',
    'apps/portal/src/lib/authError.test.ts',
    'apps/portal/src/lib/urlMarker.test-support.ts',
    // Other workspaces have no portal module.
    'apps/player-web/src/fixture.ts',
  ])('is not reported in %s', async (path) => {
    expect(await flagged(path, BY_HAND)).toEqual([]);
  });
});
