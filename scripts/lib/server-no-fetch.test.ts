// The no-fetch check (CMS-18; docs/portal-v2/stage-c-web-pages.md section 4.3, threat W12;
// control B7): the server stores a web page's address and never fetches or resolves it. Three
// things are held here, by planted faults first and then over the real tree:
//   1. the source of the API and the media worker uses no outbound request API outside the
//      reviewed client files (the reader of ./server-no-fetch.ts, written apart from lint);
//   2. lint's outbound rule (eslint.config.js) is in force at the files that handle the address,
//      and no inline eslint-disable switches it off anywhere in that source;
//   3. every runtime dependency of the server is judged for what it reaches.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ESLint, type Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './env.ts';
import {
  DATA_FETCHER_TRANSPORT,
  NO_FETCH_SOURCES,
  OUTBOUND_LINT_RULES,
  REVIEWED_CLIENTS,
  SERVER_DEPENDENCIES,
  TRANSPORT_NAMES,
  disabledOutboundRules,
  outboundFindings,
} from './server-no-fetch.ts';
import { resolvedConfig } from './lint-config.test-support.ts';

/**
 * What neither lint nor the reader sees, left to review (design section 9.3):
 * - a call through an alias of the global object (`const g = globalThis; g.fetch(url)`),
 *   `Reflect.get(globalThis, 'fetch')`, `eval` and `new Function`;
 * - nothing of `createRequire` any more: lint refuses the name in this source and the reader
 *   finds it, so a `require` under another name cannot be made;
 * - what a dependency does inside itself (SERVER_DEPENDENCIES judges each by reading its purpose,
 *   not its code), and what the reviewed clients are asked to reach: the identity provider's
 *   client and the mailer take their hosts from the deployment's settings (apps/api/src/config.ts),
 *   Stripe's library holds its own, and nothing but review keeps a route from handing one a
 *   member's address;
 * - a library loaded by its path (`import x from '../../../node_modules/stripe/...'`);
 * - a process the media worker starts (its container has no network: `network_mode: none`);
 * - packages/db, packages/storage and packages/delivery, which lint's outbound rule covers and
 *   this reader does not walk (the design names the API and the worker).
 */
const NOT_SEEN = 6;

const WEB_PAGE_ROUTE = 'apps/api/src/routes/web-pages.ts';
const WORKER_FILE = 'apps/media-worker/src/worker.ts';

/** One planted fault: code that reaches out, and a word of the finding it must give. */
const FAULTS: readonly (readonly [string, string, RegExp])[] = [
  ['fetch', 'const page = await fetch(url);', /global fetch/],
  ['fetch on the global object', 'await globalThis.fetch(url);', /fetch from globalThis/],
  ["fetch on Node's global", "await global['fetch'](url);", /fetch from global/],
  [
    'fetch taken apart',
    'const { fetch: get } = globalThis; await get(url);',
    /fetch from globalThis/,
  ],
  [
    'fetch through a cast',
    'const { fetch } = globalThis as typeof globalThis;',
    /fetch from globalThis/,
  ],
  ['fetch under another name', 'const get = fetch; await get(url);', /global fetch/],
  ['fetch called through call', 'await fetch.call(undefined, url);', /global fetch/],
  ['fetch handed on', 'await Promise.resolve(url).then(fetch);', /global fetch/],
  ['fetch through parentheses', 'void (globalThis).fetch(url);', /fetch from globalThis/],
  ['a computed member', "await globalThis['fe' + 'tch'](url);", /computed member from globalThis/],
  ['a WebSocket', 'new WebSocket(url);', /global WebSocket/],
  ['an EventSource', 'new EventSource(url);', /global EventSource/],
  ['node:http', "import { request } from 'node:http';", /network module node:http/],
  ['https without the prefix', "import https from 'https';", /network module https/],
  ['node:http2', "import { connect } from 'node:http2';", /network module node:http2/],
  ['undici', "import { request } from 'undici';", /client undici/],
  ['a net connect', "import { connect } from 'node:net'; connect(443, host);", /node:net for more/],
  ['a net socket', "import { Socket } from 'node:net';", /node:net for more/],
  ['all of net', "import * as net from 'node:net';", /node:net for more/],
  ['net by default import', "import net from 'net';", /net for more/],
  ['a TLS connect', "import { connect } from 'node:tls';", /network module node:tls/],
  [
    'a DNS lookup',
    "import { lookup } from 'node:dns/promises';",
    /network module node:dns\/promises/,
  ],
  ['a DNS resolver', "import { Resolver } from 'dns';", /network module dns/],
  ['a datagram socket', "import { createSocket } from 'node:dgram';", /network module node:dgram/],
  ['a side-effect import', "import 'node:https';", /network module node:https/],
  ['a re-export', "export { request } from 'node:https';", /network module node:https/],
  ['import-equals', "import https = require('node:https');", /network module node:https/],
  ['import()', "const https = await import('node:https');", /network module node:https/],
  ['require()', "const https = require('node:https');", /network module node:https/],
  ['a computed import()', "const m = await import('node:' + 'https');", /computed import\(\)/],
  [
    'a require made at once',
    "const https = createRequire(import.meta.url)('node:https');",
    /createRequire/,
  ],
  [
    'a require by a computed name',
    'const require = createRequire(import.meta.url); const m = require(name);',
    /computed require\(\)/,
  ],
  ['a builtin by name', "process.getBuiltinModule('node:https');", /process\.getBuiltinModule/],
  ['an internal binding', "process.binding('tcp_wrap');", /process\.binding/],
  ['an HTTP client package', "import axios from 'axios';", /client axios/],
  ['a cloud SDK', "import { S3Client } from '@aws-sdk/client-s3';", /client @aws-sdk\/client-s3/],
  [
    "the identity provider's client",
    "import * as oidc from 'openid-client';",
    /client openid-client/,
  ],
  ['the mailer', "import { createTransport } from 'nodemailer';", /client nodemailer/],
  ["Stripe's library", "import Stripe from 'stripe';", /client stripe/],
  ["Stripe's library by import()", "const { Stripe } = await import('stripe');", /client stripe/],
  ["Stripe's library passed on", "export * from 'stripe';", /client stripe/],
];

describe('[B7] the reader of outbound request APIs (design 4.3, W12)', () => {
  it.each(FAULTS)('finds %s in a route and in the worker', (_what, code, finding) => {
    for (const path of [WEB_PAGE_ROUTE, 'apps/api/src/web-page-rows.ts', WORKER_FILE]) {
      const found = outboundFindings(path, code);
      expect(found, `${path}: ${code}`).not.toEqual([]);
      expect(found.join('; ')).toMatch(finding);
    }
  });

  it('finds a child process in the API, which could run curl, and not in the worker', () => {
    const code = "import { execFile } from 'node:child_process';";
    expect(outboundFindings(WEB_PAGE_ROUTE, code)).toEqual([
      'loads node:child_process: only the media worker starts a process',
    ]);
    expect(outboundFindings(WORKER_FILE, code)).toEqual([]);
  });

  it('lets each reviewed client load its own package, and nothing else that reaches out', () => {
    for (const [path, client] of Object.entries(REVIEWED_CLIENTS)) {
      expect(outboundFindings(path, `import * as client from '${client}';`)).toEqual([]);
      expect(outboundFindings(path, `import { x } from '${client}/lib/x.js';`)).toEqual([]);
      for (const other of Object.values(REVIEWED_CLIENTS).filter((name) => name !== client)) {
        expect(outboundFindings(path, `import * as client from '${other}';`)).toEqual([
          `loads the client ${other}`,
        ]);
      }
      // Not fetch, and not Node's own modules, in the client files either.
      expect(outboundFindings(path, 'await fetch(url);')).toEqual(['uses the global fetch']);
      expect(outboundFindings(path, "import { request } from 'node:https';")).toEqual([
        'loads the network module node:https',
      ]);
    }
  });

  it('leaves alone what opens no connection', () => {
    const quiet = [
      "import { isIP, isIPv6 } from 'node:net';",
      "import type { Socket } from 'node:net';",
      "import type { IncomingMessage } from 'node:http';",
      "import { type Agent } from 'node:https';",
      "import type Stripe from 'stripe';",
      "import { randomUUID } from 'node:crypto';",
      "import { readFile } from 'node:fs/promises';",
      "import { z } from 'zod';",
      "const local = await import('./local.ts');",
      // An address is text: parsing it, or naming a function `fetch` on an object, reaches nothing.
      "const host = new URL('https://status.example.com/').hostname;",
      'const rows = await repository.fetch(id);',
      'const { fetch: load } = options; await load(id);',
      "const text = 'await fetch(url)'; // fetch(url)",
      'interface Loader { fetch(id: string): Promise<unknown>; readonly WebSocket: number }',
      'const loader = { fetch: load, WebSocket: 1 };',
      'function run({ fetch: get }: Loader, fetch2: unknown) { return get; }',
    ].join('\n');
    for (const path of [WEB_PAGE_ROUTE, WORKER_FILE, ...Object.keys(REVIEWED_CLIENTS)]) {
      expect(outboundFindings(path, quiet), path).toEqual([]);
    }
  });
});

describe('an inline disable of the outbound rule', () => {
  it('is found when it names one of the rules, or none', () => {
    expect(
      disabledOutboundRules('// eslint-disable-next-line no-restricted-globals\nfetch(u);'),
    ).toEqual(['no-restricted-globals']);
    expect(
      disabledOutboundRules(
        '/* eslint-disable no-console, no-restricted-imports -- one client */\nimport x from "undici";',
      ),
    ).toEqual(['no-restricted-imports']);
    expect(disabledOutboundRules('fetch(u); // eslint-disable-line no-restricted-syntax')).toEqual([
      'no-restricted-syntax',
    ]);
    expect(disabledOutboundRules('// eslint-disable-next-line\nfetch(u);')).toEqual(['every rule']);
    expect(disabledOutboundRules('/* eslint-disable */\nfetch(u);')).toEqual(['every rule']);
    expect(disabledOutboundRules('// eslint-disable-next-line -- because\nfetch(u);')).toEqual([
      'every rule',
    ]);
  });

  it('is not found in a disable of another rule', () => {
    expect(
      disabledOutboundRules(
        '// eslint-disable-next-line no-control-regex -- removing control characters is the purpose',
      ),
    ).toEqual([]);
    expect(disabledOutboundRules('const a = 1; // no directive here')).toEqual([]);
  });
});

/**
 * A static import or re-export from the package `client`, also one of types only. That opens no
 * connection, so lint and the reader let it through: this alone keeps it to the client's file.
 * Prettier keeps the quotes single.
 */
const takesFrom = (client: string): RegExp => new RegExp(`from '${client}(/[^']*)?'`);

/** Every non-test TypeScript file under `dir`, as repository paths. */
function sourceFiles(dir: string): string[] {
  return readdirSync(join(repoRoot, dir), { recursive: true, encoding: 'utf8' })
    .map((entry) => `${dir}/${entry.replaceAll('\\', '/')}`)
    .filter(
      (path) =>
        path.endsWith('.ts') &&
        !/\.(test|test-support|integration\.test|process\.test|kill\.test)\.ts$/.test(path),
    )
    .sort();
}

describe('the source of the API and the media worker (design 4.3)', { timeout: 30_000 }, () => {
  const files = NO_FETCH_SOURCES.flatMap(sourceFiles);
  const read = (path: string): string => readFileSync(join(repoRoot, path), 'utf8');

  it('is the source this check means to read', () => {
    expect(files.length).toBeGreaterThan(60);
    for (const path of [
      WEB_PAGE_ROUTE,
      'apps/api/src/web-page-rows.ts',
      'apps/api/src/routes/playlists.ts',
      'apps/api/src/publishing.ts',
      'apps/api/src/main.ts',
      WORKER_FILE,
      ...Object.keys(REVIEWED_CLIENTS),
    ]) {
      expect(files, path).toContain(path);
    }
    expect(files.filter((path) => path.includes('.test'))).toEqual([]);
    expect(NOT_SEEN).toBe(6);
  });

  it('[B7] uses no outbound request API outside the reviewed clients', () => {
    const findings = files.flatMap((path) =>
      outboundFindings(path, read(path)).map((finding) => `${path} ${finding}`),
    );
    expect(findings).toEqual([]);
  });

  it('really holds each client where the allow-list says, so the allowance is not empty', () => {
    for (const [path, client] of Object.entries(REVIEWED_CLIENTS)) {
      expect(read(path), path).toMatch(new RegExp(`from '${client}'`));
    }
    // And nowhere else: the one file each is the only one that names its package.
    for (const client of Object.values(REVIEWED_CLIENTS)) {
      const users = files.filter((path) => takesFrom(client).test(read(path)));
      expect(users, client).toEqual(
        Object.entries(REVIEWED_CLIENTS)
          .filter(([, name]) => name === client)
          .map(([path]) => path),
      );
    }
  });

  it.each([
    "import type Stripe from 'stripe';",
    "import { type Stripe } from 'stripe';",
    "export type { Stripe } from 'stripe';",
  ])('would find %s in another file, though it opens no connection', (code) => {
    expect(outboundFindings(WEB_PAGE_ROUTE, code)).toEqual([]);
    expect(code).toMatch(takesFrom('stripe'));
  });

  it("lets the data fetcher's transport take its few names, and nothing more (DEC-57)", () => {
    const at = DATA_FETCHER_TRANSPORT;
    expect(files).toContain(at);
    expect(outboundFindings(at, read(at))).toEqual([]);
    // The allowance is not empty: the file really takes each module it is allowed.
    for (const module of Object.keys(TRANSPORT_NAMES)) {
      expect(read(at), module).toMatch(new RegExp(`from 'node:${module}'`));
    }
    const refused: readonly string[] = [
      "import { get } from 'node:https';",
      "import https from 'node:https';",
      "import * as tls from 'node:tls';",
      "import { createServer } from 'node:net';",
      "import { lookup } from 'node:dns/promises';",
      "import { Resolver } from 'node:dns';",
      "import { request } from 'node:http';",
      "import { createSocket } from 'node:dgram';",
      "import { connect } from 'node:http2';",
      "import { request } from 'undici';",
      "import { execFile } from 'node:child_process';",
      "const tls = await import('node:tls');",
      "void fetch('https://example.com');",
      'void new WebSocket(address);',
    ];
    for (const line of refused) {
      expect(outboundFindings(at, line), line).not.toEqual([]);
    }
    // The same names anywhere else in the data fetcher are refused whole.
    const other = 'apps/data-fetcher/src/fetcher.ts';
    for (const line of [
      "import { request } from 'node:https';",
      "import { connect } from 'node:tls';",
      "import { connect } from 'node:net';",
      "import { Resolver } from 'node:dns/promises';",
    ]) {
      expect(outboundFindings(other, line), line).not.toEqual([]);
    }
    // What the transport hands on is pinned: its own functions and types, never a function of
    // Node's network modules under its own or another name (neither reading follows a re-export
    // through this file).
    const text = read(at);
    // Every line that exports must be one of these forms, each of which names what it exports:
    // so no `export {`, `export *`, `export default`, `export let` or `export class` passes.
    const exportLines = text.split('\n').filter((line) => /^export\b/.test(line));
    const named = /^export (?:async )?(?:function|const|type|interface) ([A-Za-z0-9_]+)/;
    expect(exportLines.filter((line) => !named.test(line))).toEqual([]);
    const exported = exportLines.map((line) => named.exec(line)?.[1]).sort();
    expect(exported).toEqual([
      'Fetched',
      'Fixture',
      'LIMITS',
      'Limits',
      'Located',
      'ProbeOutcome',
      'ProbeTarget',
      'Transport',
      'TransportFailure',
      'TransportOptions',
      'createLocator',
      'createTransport',
      'isHostName',
      'probeOutcomeOf',
    ]);
    for (const path of files.filter(
      (file) => file.startsWith('apps/data-fetcher/') && file !== at,
    )) {
      expect(read(path), path).not.toMatch(
        /from 'node:(https?|http2|tls|net|dns|dgram)(\/[a-z]+)?'/,
      );
    }
  });

  it('switches the outbound rule off nowhere with an inline eslint-disable', () => {
    const disabled = files.flatMap((path) =>
      disabledOutboundRules(read(path)).map((rule) => `${path} disables ${rule}`),
    );
    expect(disabled).toEqual([]);
  });
});

describe(
  "[B7] lint's outbound rule at the files that handle the address",
  { timeout: 60_000 },
  () => {
    const repository = new ESLint({ cwd: repoRoot });

    /** The messages of the outbound rules for `code` at `path`, under the repository's own config. */
    async function flagged(path: string, code: string): Promise<string[]> {
      const resolved = await resolvedConfig(repository, path);
      const rules: Linter.RulesRecord = {};
      for (const rule of OUTBOUND_LINT_RULES) {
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

    const OUTBOUND = /Outbound calls need a data-location review \(DEC-13, DEC-15\)/;
    /** The faults lint reads: all but import-equals, which TypeScript itself refuses in a module. */
    const LINTED = FAULTS.filter(([what]) => what !== 'import-equals');

    it.each([
      WEB_PAGE_ROUTE,
      'apps/api/src/web-page-rows.ts',
      'apps/api/src/routes/playlists.ts',
      'apps/api/src/routes/media.ts',
      'apps/api/src/publishing.ts',
      'apps/api/src/config.ts',
      WORKER_FILE,
    ])('refuses every planted fault in %s', async (path) => {
      for (const [what, code] of LINTED) {
        const messages = await flagged(path, code);
        expect(messages.length, `${what}: ${code}`).toBeGreaterThan(0);
        expect(messages.join('\n'), `${what}: ${code}`).toMatch(OUTBOUND);
      }
      expect(await flagged(path, "import { isIP } from 'node:net'; isIP('::1');")).toEqual([]);
    });

    it('refuses fetch, Node’s network modules and the other clients in each reviewed client file', async () => {
      for (const [path, client] of Object.entries(REVIEWED_CLIENTS)) {
        expect(await flagged(path, `import * as client from '${client}';`)).toEqual([]);
        for (const [what, code] of LINTED) {
          if (code.includes(`'${client}'`)) continue;
          const messages = await flagged(path, code);
          expect(messages.join('\n'), `${path} ${what}`).toMatch(OUTBOUND);
        }
      }
    });
  },
);

describe('the runtime dependencies of the server', () => {
  it('are each judged for what they reach: a new one fails here until it is', () => {
    for (const [workspace, judged] of Object.entries(SERVER_DEPENDENCIES)) {
      const manifest = JSON.parse(
        readFileSync(join(repoRoot, workspace, 'package.json'), 'utf8'),
      ) as { dependencies?: Record<string, string> };
      expect(Object.keys(manifest.dependencies ?? {}).sort(), workspace).toEqual(
        Object.keys(judged).sort(),
      );
    }
  });

  it('hold no outbound client but the reviewed ones, in the API alone', () => {
    const clients = Object.entries(SERVER_DEPENDENCIES).flatMap(([workspace, judged]) =>
      Object.entries(judged)
        .filter(([, reach]) => reach === 'client')
        .map(([name]) => `${workspace} ${name}`),
    );
    expect(clients.sort()).toEqual(
      Object.values(REVIEWED_CLIENTS)
        .map((name) => `apps/api ${name}`)
        .sort(),
    );
    // A workspace the API or the worker depends on is itself in the table.
    for (const judged of Object.values(SERVER_DEPENDENCIES)) {
      for (const [name, reach] of Object.entries(judged)) {
        if (reach !== 'workspace') continue;
        expect(Object.keys(SERVER_DEPENDENCIES), name).toContain(
          `packages/${name.replace('@tinnox/', '')}`,
        );
      }
    }
  });
});
