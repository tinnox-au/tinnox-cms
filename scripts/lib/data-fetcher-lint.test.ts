// The outbound rule for the data fetcher (CMS-3, DEC-57), run against fixture text with the
// rules eslint.config.js resolves for real paths, as banned-patterns-lint.test.ts does: only
// apps/data-fetcher/src/transport.ts may take Node's network modules, and only a few names.
import { ESLint, type Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './env.ts';
import { resolvedConfig } from './lint-config.test-support.ts';

const RULES = ['no-restricted-syntax', 'no-restricted-globals', 'no-restricted-imports'] as const;
const repository = new ESLint({ cwd: repoRoot });

/** The messages of the restricted-* rules for `code` at `path`. */
async function flagged(path: string, code: string): Promise<string[]> {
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
  return (result?.messages ?? []).map((message) => message.message);
}

const TRANSPORT = 'apps/data-fetcher/src/transport.ts';
const OTHER = 'apps/data-fetcher/src/fetcher.ts';
const use = (names: string, module: string): string =>
  `import { ${names} } from '${module}';\nexport const used = [${names.replace(/ as /g, ': ').replace(/\w+: /g, '')}];`;

describe('the data fetcher and the network', { timeout: 60_000 }, () => {
  it("lets the transport file take its few names of Node's network modules", async () => {
    for (const [names, module] of [
      ['Resolver', 'node:dns/promises'],
      ['request', 'node:https'],
      ['connect, isIP', 'node:net'],
      ['connect', 'node:tls'],
    ] as const) {
      expect(await flagged(TRANSPORT, use(names, module)), module).toEqual([]);
    }
    expect(await flagged(TRANSPORT, "import type { ClientRequest } from 'node:http';")).toEqual([]);
    // The same module without its prefix is the same module.
    expect(await flagged(TRANSPORT, use('request', 'https'))).toEqual([]);
  });

  it('refuses the transport file anything more', async () => {
    for (const code of [
      use('get', 'node:https'),
      use('Agent', 'node:https'),
      use('lookup', 'node:dns/promises'),
      use('Resolver', 'node:dns'),
      use('lookup', 'node:dns'),
      use('createServer', 'node:net'),
      use('createServer', 'node:tls'),
      use('request', 'node:http'),
      use('connect', 'node:http2'),
      use('createSocket', 'node:dgram'),
      use('fetch', 'undici'),
      use('Stripe', 'stripe'),
      use('execFile', 'node:child_process'),
      "import https from 'node:https';\nexport const used = https;",
      "import * as tls from 'node:tls';\nexport const used = tls;",
      "export const used = await import('node:http');",
      "export const used = fetch('https://example.com');",
      'export const used = new WebSocket(address);',
    ]) {
      expect(await flagged(TRANSPORT, code), code).not.toEqual([]);
    }
  });

  it('refuses every other file of the data fetcher the network altogether', async () => {
    for (const code of [
      use('request', 'node:https'),
      use('connect', 'node:tls'),
      use('connect', 'node:net'),
      use('Resolver', 'node:dns/promises'),
      use('request', 'node:http'),
      "export const used = await import('node:https');",
      "export const used = fetch('https://example.com');",
    ]) {
      const messages = await flagged(OTHER, code);
      expect(messages, code).not.toEqual([]);
      expect(messages.join(' '), code).toMatch(/transport\.ts|data-location review/);
    }
    // What it does need is free: files, timers, the operating system's interface list.
    expect(await flagged(OTHER, use('readFileSync', 'node:fs'))).toEqual([]);
    expect(await flagged(OTHER, use('isIP', 'node:net'))).toEqual([]);
  });
});
