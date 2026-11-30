// The transport rule (SCR-01, FCX-01, FCX-06; adoption plan step 43) as eslint.config.js gives it
// to real paths, run against fixture text: browser source calls fetch only in the API clients and
// XMLHttpRequest only in the portal's upload handle (TRANSPORT_FILES). Each case takes the
// no-restricted-globals and no-restricted-properties entries, and the globals, that the config
// resolves for the path, so a block that took the rule away from a file group, or excused a file
// for the wrong global, fails here. Every flagged case also checks that the message says what to
// call instead (section 3.4).
import { ESLint, type Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './env.ts';

const RULES = ['no-restricted-globals', 'no-restricted-properties'] as const;
const repository = new ESLint({ cwd: repoRoot });

/** The messages of the two rules for `code` at `path`. */
async function flagged(path: string, code: string): Promise<string[]> {
  const resolved = (await repository.calculateConfigForFile(path)) as Linter.Config;
  const rules: Linter.RulesRecord = {};
  for (const rule of RULES) {
    const entry = resolved.rules?.[rule];
    if (entry !== undefined) rules[rule] = entry;
  }
  // Without type information: these rules read syntax and scope only. The globals decide what
  // no-restricted-globals sees as a global (fetch, XMLHttpRequest).
  const fixture = new ESLint({
    cwd: repoRoot,
    overrideConfigFile: true,
    overrideConfig: [
      {
        files: ['**/*.ts', '**/*.tsx'],
        languageOptions: {
          parser: tseslint.parser,
          parserOptions: { ecmaFeatures: { jsx: true } },
          globals: resolved.languageOptions?.globals ?? {},
        },
        rules,
      },
    ],
  });
  const [result] = await fixture.lintText(code, { filePath: path });
  return (result?.messages ?? []).map((message) => message.message);
}

const FETCH =
  /Call the server through the API client: .*apps\/portal\/src\/api\/index\.ts.*PlayerHttpApi \(apps\/player-web\/src\/platform\/api\.ts\).*fetchWithDeadline \(apps\/player-web\/sw\/deadline\.ts\).*SCR-01.*FCX-01.*FCX-06/;
const XHR = /Send a file with uploadMedia \(apps\/portal\/src\/api\/upload\.ts\).*SCR-01/;

// Browser source outside the transport files: a player core file (the row's own example), the
// player's platform folder, the service worker's handler, portal features and the API folder's
// other files, and the shared app renderer.
const SOURCE_PATHS = [
  'apps/player-web/src/core/staging.ts',
  'apps/player-web/src/platform/fixture.ts',
  'apps/player-web/src/app.ts',
  'apps/player-web/sw/sw.ts',
  'apps/portal/src/features/fixture.tsx',
  'apps/portal/src/api/index.ts',
  'apps/portal/src/api/endpoints.ts',
  'packages/app-render/src/fixture.ts',
] as const;

// The first case loads eslint.config.js, which a busy CI runner can stretch towards the unit
// project's 5 s default (GAP-1).
describe(
  'fetch and XMLHttpRequest outside the API clients (SCR-01, step 43)',
  { timeout: 30_000 },
  () => {
    for (const path of SOURCE_PATHS) {
      it.each([
        "await fetch('/player/manifest');",
        'const send = fetch;',
        "await window.fetch('/x');",
        "await self.fetch('/x');",
        "await globalThis['fetch']('/x');",
        'const { fetch: f } = window;',
        'const { fetch } = globalThis;',
      ])(`${path}: flags %s`, async (code) => {
        const messages = await flagged(path, code);
        expect(messages).toHaveLength(1);
        expect(messages[0]).toMatch(FETCH);
      });

      it.each([
        'const xhr = new XMLHttpRequest();',
        'const xhr = new window.XMLHttpRequest();',
        'const { XMLHttpRequest: X } = self;',
      ])(`${path}: flags %s`, async (code) => {
        const messages = await flagged(path, code);
        expect(messages).toHaveLength(1);
        expect(messages[0]).toMatch(XHR);
      });
    }

    it.each([
      ['apps/portal/src/api/client.ts', 'export const send = (u: string) => fetch(u);'],
      ['apps/player-web/src/platform/api.ts', 'export const send = (u: string) => fetch(u);'],
      ['apps/player-web/sw/deadline.ts', 'export const send = (r: Request) => fetch(r);'],
      ['apps/portal/src/api/upload.ts', 'export const open = () => new XMLHttpRequest();'],
    ])('lets %s use its own global', async (path, code) => {
      expect(await flagged(path, code)).toEqual([]);
    });

    it.each([
      ['apps/portal/src/api/client.ts', 'export const xhr = new XMLHttpRequest();', XHR],
      ['apps/player-web/src/platform/api.ts', 'export const xhr = new XMLHttpRequest();', XHR],
      ['apps/player-web/sw/deadline.ts', 'export const xhr = new XMLHttpRequest();', XHR],
      ['apps/portal/src/api/upload.ts', "export const send = () => fetch('/api/media');", FETCH],
    ])('excuses %s for its own global only', async (path, code, message) => {
      const messages = await flagged(path, code);
      expect(messages).toHaveLength(1);
      expect(messages[0]).toMatch(message);
    });

    it.each([
      'apps/portal/src/api/client.ts',
      'apps/player-web/src/platform/api.ts',
      'apps/player-web/sw/deadline.ts',
      'apps/portal/src/api/upload.ts',
    ])('keeps the global-object form and web storage refused in %s', async (path) => {
      expect(await flagged(path, "await window.fetch('/x');")).toEqual([
        expect.stringMatching(FETCH),
      ]);
      expect(await flagged(path, "localStorage.setItem('a', 'b');")).toEqual([
        expect.stringMatching(/Keep nothing in web storage/),
      ]);
    });

    it.each([
      'await sw.fetch(request);',
      "const answer = sw['fetch'](request);",
      'const { fetch: f } = sw;',
    ])('apps/player-web/sw/sw.ts: flags %s on its alias of the worker global', async (code) => {
      const messages = await flagged('apps/player-web/sw/sw.ts', code);
      expect(messages).toHaveLength(1);
      expect(messages[0]).toMatch(FETCH);
    });

    it('keeps web storage refused beside it in browser source', async () => {
      expect(
        await flagged('apps/player-web/src/core/staging.ts', "localStorage.setItem('a', 'b');"),
      ).toEqual([expect.stringMatching(/Keep nothing in web storage/)]);
    });

    it('leaves a fetch passed in, a fetch method on an object and a local name alone', async () => {
      const code = [
        'export function make(deps: { fetch: (u: string) => Promise<Response> }) {',
        "  void deps.fetch('/x');",
        '  const fetch = deps.fetch;',
        "  return fetch('/y');",
        '}',
      ].join('\n');
      expect(await flagged('apps/portal/src/features/fixture.tsx', code)).toEqual([]);
    });

    it.each([
      'apps/player-web/src/core/fixture.test.ts',
      'apps/portal/src/features/fixture.test.tsx',
      'apps/player-web/sw/deadline.test.ts',
    ])('leaves test files alone: %s', async (path) => {
      expect(await flagged(path, "await fetch('/x'); new XMLHttpRequest();")).toEqual([]);
    });
  },
);
