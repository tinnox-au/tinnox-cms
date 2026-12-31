// The step 10 and step 11 bans of eslint.config.js (adoption plan section 3.2), and the wayfinding
// page's ban on MapLibre's own sinks (the last describe), run against fixture text. Each case
// takes the rule entries and globals that eslint.config.js resolves for a real path, so the file
// globs are tested with the selectors: a block that took a rule away from a file group, or a
// missing exception, fails here. Every flagged case also checks that the message says what to use
// instead (section 3.4).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ESLint, type Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './env.ts';
import { resolvedConfig } from './lint-config.test-support.ts';

const RULES = [
  'no-restricted-syntax',
  'no-restricted-properties',
  'no-restricted-globals',
  'no-restricted-imports',
  'no-warning-comments',
] as const;
const repository = new ESLint({ cwd: repoRoot });

/** The messages of the restricted-* and warning-comment rules for `code` at `path`. */
async function flagged(path: string, code: string): Promise<string[]> {
  const resolved = await resolvedConfig(repository, path);
  const rules: Linter.RulesRecord = {};
  for (const rule of RULES) {
    const entry = resolved.rules?.[rule];
    if (entry !== undefined) rules[rule] = entry;
  }
  // Without type information: these rules read syntax and scope only. The globals decide what
  // no-restricted-globals sees as a global (window.localStorage, a local `fetch`).
  const fixture = new ESLint({
    cwd: repoRoot,
    overrideConfigFile: true,
    overrideConfig: [
      {
        files: ['**/*.ts', '**/*.tsx', '**/*.mjs'],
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

/** Expects exactly one message for `code` at `path`, matching `message`. */
async function expectOne(path: string, code: string, message: RegExp): Promise<void> {
  const messages = await flagged(path, code);
  expect(messages).toHaveLength(1);
  expect(messages[0]).toMatch(message);
}

const BROWSER_PATHS = [
  'apps/portal/src/features/fixture.tsx',
  'apps/player-web/src/platform/fixture.ts',
  'apps/player-web/sw/sw.ts',
  'packages/app-render/src/fixture.ts',
] as const;

// The first case loads eslint.config.js, which a busy CI runner can stretch towards the unit
// project's 5 s default (GAP-1).
describe('web storage and HTML sinks in browser code', { timeout: 30_000 }, () => {
  const STORAGE = /Keep nothing in web storage: .*idb-store\.ts/;

  for (const path of BROWSER_PATHS) {
    it.each([
      "localStorage.setItem('a', 'b');",
      "window.localStorage.getItem('a');",
      "self.localStorage.getItem('a');",
      "globalThis.localStorage.getItem('a');",
      "window['localStorage'].getItem('a');",
      'sessionStorage.clear();',
      'window.sessionStorage.clear();',
      "const { localStorage: ls } = window; ls.setItem('a', 'b');",
      'const { sessionStorage } = globalThis;',
      "const { 'localStorage': ls } = self;",
      'let ls; ({ localStorage: ls } = window);',
      // LINT-8: an alias, a cast, defaultView and a destructured parameter reach it too.
      "const w = window; w.localStorage.setItem('a', 'b');",
      'const { localStorage: ls } = window as Window;',
      "(window as Window).sessionStorage.setItem('a', 'b');",
      'const s = document.defaultView?.localStorage;',
      'function f({ localStorage: ls }: Window) { return ls; }',
    ])(`${path}: flags %s`, async (code) => {
      await expectOne(path, code, STORAGE);
    });

    it.each([
      ["el.insertAdjacentHTML('beforeend', s);", /Do not parse strings as HTML: .*textContent/],
      ['range.createContextualFragment(s);', /Do not parse strings as HTML: .*textContent/],
      ['el.style.cssText = s;', /Do not write a style as one string: .*setProperty/],
      ['el.innerHTML = s;', /Do not assign HTML strings; build DOM nodes or use textContent/],
      // LINT-7: the other parsers and sinks.
      ['document.writeln(s);', /'document\.writeln' is restricted/],
      ['el.setHTMLUnsafe(s);', /Do not parse strings as HTML: .*textContent/],
      ['const d = Document.parseHTMLUnsafe(s);', /Do not parse strings as HTML: .*textContent/],
      [
        "const d = new DOMParser().parseFromString(s, 'text/html');",
        /Do not parse strings as HTML: .*textContent/,
      ],
      ['frame.srcdoc = s;', /Do not give a frame its document as a string: .*served/],
      ["el.setAttribute('style', s);", /as an attribute string: .*setProperty.*addEventListener/],
      ["el.setAttribute('onclick', s);", /as an attribute string: .*setProperty.*addEventListener/],
      [
        "frame.setAttribute('srcdoc', s);",
        /as an attribute string: .*setProperty.*addEventListener.*point src at a page/,
      ],
      ['Object.assign(el, { innerHTML: s });', /Do not parse strings as HTML: .*textContent/],
      ['Object.assign(el.style, { cssText: s });', /For a style, set each property/],
    ])(`${path}: flags %s`, async (code, message) => {
      await expectOne(path, code, message);
    });
  }

  it.each([
    'apps/portal/src/features/fixture.test.tsx',
    'apps/player-web/src/core/fixture.test.ts',
  ])('flags storage taken apart from window in browser tests too, in %s', async (path) => {
    await expectOne(path, 'const { localStorage: ls } = window;', STORAGE);
  });

  it.each([
    'apps/portal/src/features/fixture.test.tsx',
    'apps/player-web/src/core/fixture.test.ts',
  ])('flags a style set as an attribute in browser tests too, in %s', async (path) => {
    await expectOne(path, "el.setAttribute('style', s);", /as an attribute string/);
  });

  it('leaves a local name, text insertion, plain attributes and single style properties alone', async () => {
    const code = [
      'const localStorage = new Map(); localStorage.get("a");',
      'const { location, document: doc } = window;',
      "el.insertAdjacentText('beforeend', s);",
      "el.style.setProperty('color', c);",
      'el.textContent = s;',
      "el.setAttribute('data-testid', 'canvas');",
      "el.setAttribute('aria-hidden', 'true');",
      'el.setAttribute(name, value);',
      'Object.assign(el.dataset, { id });',
    ].join('\n');
    for (const path of BROWSER_PATHS) expect(await flagged(path, code)).toEqual([]);
  });

  // LINT-8: the property ban cannot tell window from any other object, so a local object with a
  // storage-named property is reported too; it is renamed instead.
  it('flags a storage-named property on any object', async () => {
    await expectOne(BROWSER_PATHS[0], 'const { localStorage: ls } = options;', STORAGE);
  });

  // React's srcDoc prop is the same sink as the srcdoc property.
  it.each(['apps/portal/src/App.tsx', 'apps/portal/src/features/fixture.test.tsx'])(
    'flags a frame document given as the srcDoc prop in %s',
    async (path) => {
      await expectOne(
        path,
        'export const f = <iframe srcDoc={s} />;',
        /^Do not give a frame its document as a string: .*served/,
      );
      expect(await flagged(path, 'export const f = <iframe src={url} title="Preview" />;')).toEqual(
        [],
      );
    },
  );
});

describe('status wording in portal text (P2-04, DEC-33, SCR-17)', () => {
  const PATH = 'apps/portal/src/features/fixture.tsx';
  const ONLINE = /^Status wording stays honest \(P2-04\): .*lib\/screenStatus\.ts/;
  const DISPLAY = /^Operators see the word screen \(DEC-33\): write "screen"/;
  const OPERATOR = /^Customer-facing text does not say operator \(SCR-17\): .*TINNOX CMS/;

  it.each([
    ['<p>Online</p>', ONLINE],
    ['<p>This screen is offline.</p>', ONLINE],
    ["<p>{busy ? 'Offline' : 'Ready'}</p>", ONLINE],
    ['<Card title="Display settings" />', DISPLAY],
    ["<span aria-label={'All displays'} />", DISPLAY],
    ['<Dialog confirmLabel="Remove display" />', DISPLAY],
    ['<p>{`Set by the operator`}</p>', OPERATOR],
    ['<Field hint={`Ask an operator ${name}`} />', OPERATOR],
    ['<img alt="Operator photo" />', OPERATOR],
    // LINT-2: a Tooltip's content, a Field's error, a row's meta, a fragment, nested branches.
    ['<Tooltip content="This screen is offline" />', ONLINE],
    ['<Field label="Name" error="Display not found." />', DISPLAY],
    ['<Row meta="Offline since 9:00" />', ONLINE],
    ["<>{'Offline'}</>", ONLINE],
    ["<p>{a ? 'Ready' : b ? 'Offline' : 'Unknown'}</p>", ONLINE],
    ["<p>{a ? 'Ready' : b ? 'Busy' : c ? 'Offline' : 'Unknown'}</p>", ONLINE],
    ["<p>{a ? 'Ready' : (b && 'Offline')}</p>", ONLINE],
    ["<Field hint={a ? 'Ready' : b ? 'Ask an operator' : ''} />", OPERATOR],
  ])('flags %s', async (jsx, message) => {
    await expectOne(PATH, `export const x = ${jsx};`, message);
  });

  it('leaves display as a CSS value, an id, a class, a test id and a name in code alone', async () => {
    const code = [
      'export const a = (',
      '  <div',
      '    className="display-grid"',
      '    data-testid="display-row"',
      "    style={{ display: 'flex' }}",
      '    aria-labelledby="sg-card-displays"',
      '    id="displays"',
      '  >',
      '    <p>{display.name}</p>',
      '    <p>Not reporting</p>',
      '    <p>Screens</p>',
      '  </div>',
      ');',
      "export const b = displayName(display, 'online');",
      "const operator = operatorOf(request); const mode = 'offline';",
      // A string compared in a test, or in a class name inside a nested element, is not text.
      "export const c = <p>{status === 'offline' ? 'Not reporting' : 'Reporting'}</p>;",
      "export const d = <p>{a ? (status === 'offline' && 'A') : 'B'}</p>;",
      "export const e = <div>{a && <p className={b ? 'display-grid' : ''} />}</div>;",
    ].join('\n');
    expect(await flagged(PATH, code)).toEqual([]);
  });

  it('is for portal source only, not tests or the player', async () => {
    expect(await flagged('apps/portal/src/fixture.test.tsx', 'const x = <p>Online</p>;')).toEqual(
      [],
    );
    expect(
      await flagged('apps/player-web/src/platform/fixture.ts', "const s = 'offline';"),
    ).toEqual([]);
  });

  it('keeps the portal selectors next to the wording', async () => {
    const messages = await flagged(
      PATH,
      "const x = <p dangerouslySetInnerHTML={{ __html: '' }}>Online</p>; const c = (e as { a: 1 }).a;",
    );
    expect(messages).toEqual(
      expect.arrayContaining([
        'dangerouslySetInnerHTML is not allowed.',
        expect.stringMatching(ONLINE),
        expect.stringMatching(/^Do not cast to an inline object type/),
      ]),
    );
    expect(messages).toHaveLength(3);
  });
});

describe('outbound calls in server source (DEC-13, DEC-15)', () => {
  const OUTBOUND = /^.*Outbound calls need a data-location review \(DEC-13, DEC-15\)\./;
  const importOf = (specifier: string) => `import { x } from '${specifier}';`;

  it.each([
    'apps/api/src/fixture.ts',
    'apps/api/src/routes/fixture.ts',
    'apps/api/src/auth/fixture.ts',
    'apps/media-worker/src/fixture.ts',
    'packages/storage/src/fixture.ts',
    'packages/db/src/fixture.ts',
    'packages/delivery/src/fixture.ts',
  ])('flags network modules, HTTP clients and the reviewed clients in %s', async (path) => {
    for (const specifier of [
      'node:http',
      'https',
      'node:http2',
      'node:tls',
      'node:dgram',
      'dns',
      'node:dns/promises',
      'undici',
      'axios',
      'ws',
      '@aws-sdk/client-s3',
      'aws-sdk',
      '@smithy/node-http-handler',
      '@google-cloud/storage',
      '@azure/storage-blob',
      '@sendgrid/mail',
      'openid-client',
      'nodemailer',
      'stripe',
    ]) {
      await expectOne(path, importOf(specifier), OUTBOUND);
    }
    await expectOne(path, "import { connect } from 'node:net';", OUTBOUND);
    await expectOne(path, "import * as net from 'node:net';", OUTBOUND);
  });

  it.each([
    'apps/api/src/fixture.ts',
    'apps/api/src/routes/fixture.ts',
    'apps/api/src/main.ts',
    'apps/api/src/alerts-once.ts',
    'apps/media-worker/src/fixture.ts',
    'packages/storage/src/fixture.ts',
    'packages/db/src/fixture.ts',
    'packages/delivery/src/fixture.ts',
  ])('flags import() and require() of the same modules in %s', async (path) => {
    for (const code of [
      "export const m = await import('node:https');",
      "export const m = await import('https');",
      'export const m = await import(`node:http`);',
      "export const m = await import('node:dns/promises');",
      "export const m = await import('node:net');",
      "export const m = await import('@aws-sdk/client-s3');",
      "export const m = await import('socket.io-client');",
      "export const m = await import('nodemailer');",
      "export const m = await import('stripe');",
      // LINT-4: a builtin fetched by name.
      "export const m = process.getBuiltinModule('node:https');",
    ]) {
      await expectOne(path, code, OUTBOUND);
    }
    // A require made with createRequire: the load is refused (LINT-4), and since CMS-18 step 3
    // so is createRequire itself, under whatever name its require is then called.
    for (const code of [
      "const require = createRequire(import.meta.url); export const m = require('undici');",
      "export const m = createRequire(import.meta.url)('undici');",
    ]) {
      const messages = await flagged(path, code);
      expect(messages.length, code).toBeGreaterThanOrEqual(2);
      expect(messages.join('\n')).toMatch(/import\(\) and require\(\) are held to the same rule/);
      expect(messages.join('\n')).toMatch(/Server source makes no require of its own/);
    }
    await expectOne(
      path,
      "import { createRequire } from 'node:module'; const load = createRequire(import.meta.url); export const m = load(name);",
      /Server source makes no require of its own/,
    );
    expect(await flagged(path, "export const m = await import('node:https');")).toEqual([
      expect.stringMatching(/import\(\) and require\(\) are held to the same rule/),
    ]);
  });

  it('allows import() of what a static import may load, and the reviewed client in its file', async () => {
    for (const path of ['apps/api/src/fixture.ts', 'apps/media-worker/src/fixture.ts']) {
      expect(
        await flagged(
          path,
          "export const a = await import('node:fs/promises'); export const b = await import('./local.ts');",
        ),
      ).toEqual([]);
    }
    expect(
      await flagged('apps/media-worker/src/fixture.ts', "await import('node:child_process');"),
    ).toEqual([]);
    expect(
      await flagged('apps/api/src/auth/oidc.ts', "export const m = await import('openid-client');"),
    ).toEqual([]);
    expect(
      await flagged('apps/api/src/mail.ts', "export const m = await import('nodemailer');"),
    ).toEqual([]);
    expect(
      await flagged('apps/api/src/billing/stripe.ts', "export const m = await import('stripe');"),
    ).toEqual([]);
    await expectOne('apps/api/src/mail.ts', "await import('openid-client');", OUTBOUND);
    await expectOne('apps/api/src/auth/oidc.ts', "await import('node:https');", OUTBOUND);
    await expectOne('apps/api/src/billing/stripe.ts', "await import('nodemailer');", OUTBOUND);
    await expectOne(
      'apps/api/src/fixture.ts',
      "await import('node:child_process');",
      /Only the media worker starts a child process/,
    );
  });

  it('keeps the API and product selectors next to the import() selectors', async () => {
    for (const path of [
      'apps/api/src/fixture.ts',
      'apps/api/src/mail.ts',
      'apps/api/src/billing/stripe.ts',
    ]) {
      expect(await flagged(path, 'export const t = Date.now(); export const v = a!;')).toEqual([
        expect.stringMatching(/^Do not read the clock here/),
        expect.stringMatching(/^Do not assert a value is not null/),
      ]);
    }
    expect(
      await flagged('apps/api/src/main.ts', 'export const t = Date.now(); export const v = a!;'),
    ).toEqual([expect.stringMatching(/^Do not assert a value is not null/)]);
    await expectOne(
      'packages/db/src/fixture.ts',
      'export const v = (e as { a: 1 }).a;',
      /^Do not cast to an inline object type/,
    );
  });

  it('names the file that holds each reviewed client', async () => {
    await expectOne(
      'apps/api/src/fixture.ts',
      'await fetch(url);',
      /approved clients are auth\/oidc\.ts .+ mail\.ts .+ billing\/stripe\.ts /,
    );
    expect(await flagged('apps/api/src/fixture.ts', importOf('nodemailer'))).toEqual([
      expect.stringMatching(/nodemailer is used only in apps\/api\/src\/mail\.ts\./),
    ]);
    expect(await flagged('apps/api/src/fixture.ts', importOf('stripe'))).toEqual([
      expect.stringMatching(/stripe is used only in apps\/api\/src\/billing\/stripe\.ts\./),
    ]);
    expect(await flagged('apps/media-worker/src/fixture.ts', importOf('openid-client'))).toEqual([
      expect.stringMatching(/media worker needs none: it runs with no network/),
    ]);
  });

  it.each(['apps/api/src/fixture.ts', 'packages/storage/src/fixture.ts'])(
    'allows a type-only import, which opens no connection, in %s',
    async (path) => {
      for (const code of [
        "import type { IncomingMessage } from 'node:http';",
        "import { type IncomingMessage } from 'node:http';",
        "import type { Socket } from 'node:net';",
        "import type { Transporter } from 'nodemailer';",
        "import type Stripe from 'stripe';",
      ]) {
        expect(await flagged(path, code)).toEqual([]);
      }
    },
  );

  it('flags a child process outside the media worker only', async () => {
    for (const path of ['apps/api/src/fixture.ts', 'packages/storage/src/fixture.ts']) {
      await expectOne(
        path,
        "import { execFile } from 'node:child_process';",
        /Only the media worker starts a child process/,
      );
    }
    expect(
      await flagged(
        'apps/media-worker/src/inspect.ts',
        "import { execFile } from 'node:child_process';",
      ),
    ).toEqual([]);
  });

  it('allows each reviewed client in its own file only', async () => {
    expect(await flagged('apps/api/src/auth/oidc.ts', importOf('openid-client'))).toEqual([]);
    expect(await flagged('apps/api/src/mail.ts', importOf('nodemailer'))).toEqual([]);
    expect(await flagged('apps/api/src/billing/stripe.ts', importOf('stripe'))).toEqual([]);
    await expectOne('apps/api/src/auth/oidc.ts', importOf('nodemailer'), OUTBOUND);
    await expectOne('apps/api/src/mail.ts', importOf('openid-client'), OUTBOUND);
    await expectOne('apps/api/src/mail.ts', importOf('stripe'), OUTBOUND);
    await expectOne('apps/api/src/mail.ts', importOf('node:https'), OUTBOUND);
    await expectOne('apps/api/src/billing/stripe.ts', importOf('nodemailer'), OUTBOUND);
    await expectOne('apps/api/src/billing/stripe.ts', importOf('node:https'), OUTBOUND);
  });

  it('keeps the layer rules in the client files', async () => {
    for (const path of ['apps/api/src/mail.ts', 'apps/api/src/billing/stripe.ts']) {
      await expectOne(path, importOf('pg'), /Only packages\/db talks to PostgreSQL/);
    }
    await expectOne(
      'apps/api/src/auth/oidc.ts',
      importOf('@tinnox/app-render'),
      /apps\/api may import only/,
    );
  });

  it.each([
    'apps/api/src/fixture.ts',
    'apps/api/src/routes/fixture.ts',
    'apps/media-worker/src/fixture.ts',
  ])('leaves address parsing, crypto, files and HTTP serving alone in %s', async (path) => {
    const code = [
      "import { isIP, isIPv6 } from 'node:net';",
      "import { randomUUID } from 'node:crypto';",
      "import { readFile } from 'node:fs/promises';",
      "import { join } from 'node:path';",
    ].join('\n');
    expect(await flagged(path, code)).toEqual([]);
  });

  it.each([
    'apps/api/src/fixture.ts',
    'apps/media-worker/src/fixture.ts',
    'packages/storage/src/fixture.ts',
    'packages/db/src/fixture.ts',
    'packages/delivery/src/fixture.ts',
  ])('flags the network globals in %s', async (path) => {
    for (const code of [
      'await fetch(url);',
      'await globalThis.fetch(url);',
      'new WebSocket(url);',
      'new EventSource(url);',
      'new XMLHttpRequest();',
      // LINT-4: the same globals taken apart from the global object, also through a cast.
      'const { fetch: f } = globalThis; await f(url);',
      'const { WebSocket } = globalThis as typeof globalThis;',
      "let f; ({ 'fetch': f } = globalThis);",
      // CMS-18 step 3: Node's own name for the global object.
      'await global.fetch(url);',
      "await global['fetch'](url);",
      'const { fetch: f } = global; await f(url);',
    ]) {
      await expectOne(path, code, OUTBOUND);
    }
  });

  // CMS-18 step 3 (W12): the loads the selectors cannot read are refused outright.
  it.each([
    'apps/api/src/fixture.ts',
    'apps/api/src/routes/fixture.ts',
    'apps/api/src/auth/oidc.ts',
    'apps/api/src/mail.ts',
    'apps/api/src/billing/stripe.ts',
    'apps/api/src/main.ts',
    'apps/media-worker/src/fixture.ts',
    'packages/storage/src/fixture.ts',
    'packages/db/src/fixture.ts',
    'packages/delivery/src/fixture.ts',
  ])('flags an import() it cannot read, and process.binding, in %s', async (path) => {
    for (const code of [
      "export const m = await import('node:' + 'https');",
      'export const m = await import(name);',
      'export const m = await import(`node:${name}`);',
      "export const m = await import(new URL('./x.ts', import.meta.url).href);",
    ]) {
      await expectOne(path, code, /An import\(\) in server source names its module as a literal/);
    }
    for (const code of ["process.binding('tcp_wrap');", "process['binding']('cares_wrap');"]) {
      await expectOne(path, code, /process\.binding reaches Node's internal network code/);
    }
    expect(await flagged(path, 'export const m = await import(`./local.ts`);')).toEqual([]);
  });

  it('leaves a fetch option taken from a parameter alone', async () => {
    expect(
      await flagged('apps/api/src/fixture.ts', 'const { fetch: f } = options; await f(url);'),
    ).toEqual([]);
  });

  it.each([
    'apps/api/src/fixture.test.ts',
    'apps/api/test/fixture.integration.test.ts',
    'apps/api/scripts/live-check.mjs',
  ])('leaves tests and development scripts free to call out, in %s', async (path) => {
    expect(await flagged(path, "import http from 'node:http'; await fetch(url);")).toEqual([]);
  });
});

describe('process.env outside the entry points and config modules', () => {
  const ENV =
    /^'process\.env' is restricted from being used\. Read configuration at an entry point/;
  const GLOBAL_ENV =
    /^Write process\.env, not globalThis\.process\.env: .*read configuration at an entry point/;

  it.each([
    'apps/api/src/fixture.ts',
    'apps/api/src/config.ts',
    'apps/media-worker/src/inspect.ts',
    'packages/db/src/fixture.ts',
    'apps/player-web/sw/sw.ts',
    'scripts/lib/provision.ts',
  ])('flags it in %s', async (path) => {
    await expectOne(path, "const v = process.env['A'];", ENV);
    await expectOne(path, 'const { env } = process;', /process\.env' is restricted/);
    // LINT-5: through the global object.
    await expectOne(path, 'const v = globalThis.process.env.A;', GLOBAL_ENV);
    await expectOne(path, "const v = globalThis['process']['env'];", GLOBAL_ENV);
    await expectOne(path, 'const { env } = globalThis.process;', GLOBAL_ENV);
  });

  it.each([
    'packages/contracts/src/index.ts',
    'apps/portal/src/App.tsx',
    'apps/player-web/src/app.ts',
    'apps/api/src/fixture.ts',
    'scripts/lib/provision.ts',
  ])('leaves runtime detection through globalThis.process alone in %s (LINT-5)', async (path) => {
    expect(
      await flagged(path, "export const isNode = typeof globalThis.process !== 'undefined';"),
    ).toEqual([]);
  });

  const ENV_IMPORT =
    /^'env' import from '(node:)?process' is restricted from being used by a pattern\. Read configuration at an entry point/;

  it.each([
    'apps/api/src/fixture.ts',
    'apps/media-worker/src/inspect.ts',
    'packages/db/src/fixture.ts',
    'scripts/lib/provision.ts',
  ])('flags env imported from node:process in %s (LINT-5)', async (path) => {
    await expectOne(path, "import { env } from 'node:process';", ENV_IMPORT);
    await expectOne(path, "import { env as e } from 'process';", ENV_IMPORT);
  });

  it('flags the env import in browser code beside the Node-module rule', async () => {
    const messages = await flagged(
      'apps/player-web/src/platform/fixture.ts',
      "import { env } from 'process';",
    );
    expect(messages).toEqual([expect.stringMatching(ENV_IMPORT)]);
  });

  it('leaves the rest of node:process, and the env import of an entry point, alone', async () => {
    expect(
      await flagged(
        'apps/api/src/fixture.ts',
        "import process, { exitCode } from 'node:process'; process.exitCode = exitCode;",
      ),
    ).toEqual([]);
    for (const path of ['apps/api/src/main.ts', 'scripts/lib/env.ts', 'apps/api/test/support.ts']) {
      expect(await flagged(path, "import { env } from 'node:process';")).toEqual([]);
    }
  });

  it('keeps the browser restricted properties beside it', async () => {
    const messages = await flagged(
      'apps/portal/src/features/fixture.tsx',
      'el.innerHTML = process.env.A;',
    );
    expect(messages).toHaveLength(2);
    expect(messages).toEqual(
      expect.arrayContaining([
        expect.stringMatching(ENV),
        expect.stringMatching(/'innerHTML' is restricted/),
      ]),
    );
  });

  it.each([
    'apps/api/src/main.ts',
    'apps/api/src/org-files-delete.ts',
    'apps/api/src/alerts-once.ts',
    'apps/media-worker/src/main.ts',
    'scripts/lib/env.ts',
    'scripts/check-migrations.ts',
    'apps/api/src/config.test.ts',
    'apps/api/test/support.ts',
    'tests/integration/support.ts',
  ])('allows it in the entry point, config module or test %s', async (path) => {
    expect(await flagged(path, "const v = process.env['A'];")).toEqual([]);
  });
});

describe('the clock in apps/api/src', () => {
  const CLOCK = /^Do not read the clock here: use the injected clock, ctx\.now\(\)/;

  it.each([
    'apps/api/src/fixture.ts',
    'apps/api/src/routes/fixture.ts',
    'apps/api/src/media/pipeline.ts',
  ])('flags every clock read in %s', async (path) => {
    for (const code of [
      'const t = Date.now();',
      'const d = new Date();',
      'const d = new Date;',
      'const s = Date();',
      'const now = Date.now;',
    ]) {
      await expectOne(path, code, CLOCK);
    }
  });

  it('leaves conversions and the injected clock alone', async () => {
    const code = [
      'const a = new Date(0);',
      'const b = new Date(seconds * 1000);',
      'const c = ctx.now();',
      'const d = Date.parse(s);',
      'const e = Date.UTC(2026, 0, 1);',
    ].join('\n');
    expect(await flagged('apps/api/src/routes/fixture.ts', code)).toEqual([]);
  });

  it.each([
    'apps/api/src/main.ts',
    'apps/api/src/alerts-once.ts',
    'apps/api/src/fixture.test.ts',
    'apps/api/test/support.ts',
    'apps/media-worker/src/fixture.ts',
    'packages/db/src/fixture.ts',
  ])('leaves %s alone', async (path) => {
    expect(await flagged(path, 'const d = new Date(); const t = Date.now();')).toEqual([]);
  });

  it('keeps the other API selectors beside it', async () => {
    const messages = await flagged(
      'apps/api/src/fixture.ts',
      'const t = Date.now(); const n = v!.a; const c = (e as { a: 1 }).a;',
    );
    expect(messages).toHaveLength(3);
  });
});

describe('loopback by name (EAX-08)', () => {
  const LOOPBACK = /^Use isLoopbackAddress from '@tinnox\/contracts'/;
  const COMPARISONS = [
    "const a = host === '127.0.0.1';",
    "const b = host !== '::1';",
    "const c = '[::1]' == host;",
    "const d = host === 'localhost';",
    'const e = host === `localhost`;',
    "const f = host === 'LOCALHOST';",
    "const g = ['localhost'].includes(host);",
    "const h = new Set(['127.0.0.1']).has(host);",
    "const i = host.endsWith('.localhost');",
    "const j = host.startsWith('127.');",
    "const k = host.includes('localhost');",
    "switch (host) { case 'localhost': break; }",
    // CHK-5: a constant that holds one, an object key to look a host up by, a regular expression.
    "const LOCAL = 'localhost';",
    'const LOOP = `127.0.0.1`;',
    "const m = { 'localhost': true }[host];",
    'const n = { localhost: true }[host];',
    'const o = /^(localhost|127\\.0\\.0\\.1)$/i.test(host);',
    'const p = /^\\[?::1\\]?$/.test(host);',
    // The isLoopbackHost that config.ts had before the shared rule, one literal at a time.
    'const l = new Set([`[::1]`]).has(host) || host.endsWith(`.localhost`);',
  ];

  it.each([
    'apps/api/src/mail.ts',
    'apps/api/src/fixture.ts',
    'apps/api/src/auth/oidc.ts',
    'apps/api/src/billing/stripe.ts',
    // CHK-4: the two entry points keep the API's list but the clock rule.
    'apps/api/src/main.ts',
    'apps/api/src/alerts-once.ts',
  ])('flags a comparison with a loopback name or literal in %s', async (path) => {
    for (const code of COMPARISONS.slice(0, -1)) await expectOne(path, code, LOOPBACK);
    const messages = await flagged(path, COMPARISONS.at(-1) ?? '');
    expect(messages).toHaveLength(2);
    for (const message of messages) expect(message).toMatch(LOOPBACK);
  });

  it.each(['apps/api/src/main.ts', 'apps/api/src/alerts-once.ts'])(
    'CHK-4: keeps the organisation-from-request rule in %s, which may read the clock',
    async (path) => {
      expect(await flagged(path, 'const o = request.body.orgId; const t = Date.now();')).toEqual([
        expect.stringMatching(/^The organisation comes from operatorOf\(request\)\.orgId/),
      ]);
    },
  );

  it('leaves apps/api/src/config.ts, the one file in LOOPBACK_NAME_ALLOWED', async () => {
    for (const code of COMPARISONS)
      expect(await flagged('apps/api/src/config.ts', code)).toEqual([]);
  });

  it('excuses no other file that refuses the credential names', async () => {
    // config.ts is in both lists; a file excused from one rule still has the other.
    expect(
      await flagged('apps/api/src/config.ts', 'const p = env.TINNOX_MIGRATOR_PASSWORD;'),
    ).toEqual([]);
    expect(
      await flagged('apps/api/src/config.ts', 'const t = Date.now(); const n = v!.a;'),
    ).toHaveLength(2);
  });

  it('leaves test files and other text alone', async () => {
    expect(await flagged('apps/api/src/mail.test.ts', COMPARISONS[0] ?? '')).toEqual([]);
    for (const code of [
      "const e = host === 'relay.example.com';",
      "const f = ['relay.example.com'].includes(host);",
      "const g = host.endsWith('.example.com');",
      "const h = host.startsWith('10.');",
      "const i = { relay: 'relay.example.com' };",
      'const j = /^relay\\.example\\.com$/.test(host);',
      "const k = 'localhost:5173 is the portal in development';",
    ])
      expect(await flagged('apps/api/src/fixture.ts', code)).toEqual([]);
  });
});

describe('credential names (AG-1.9, AG-1.17, D4, D5)', () => {
  const CREDENTIAL =
    /^Product code never names the migrator, superuser or provisioning credentials/;
  const MIGRATOR = /^Only the offline tools in MIGRATOR_URL_READERS of eslint\.config\.js/;

  const NAMES = [
    "requireEnv('DATABASE_MIGRATOR_URL');",
    'const p = env.TINNOX_MIGRATOR_PASSWORD;',
    "const s = 'POSTGRES_SUPERUSER_PASSWORD';",
    'const k = `PROVISION_IDP_CLIENT_SECRET`;',
  ];

  it.each([
    'apps/api/src/fixture.ts',
    // The files beside the one override: the entry points that call it, and its neighbours.
    'apps/api/src/config-fixture.ts',
    'apps/api/src/alerts-once.ts',
    'apps/api/src/mail.ts',
    'apps/api/src/auth/oidc.ts',
    'apps/api/src/billing/stripe.ts',
    'apps/api/src/main.ts',
    'apps/media-worker/src/main.ts',
    'apps/portal/src/features/fixture.tsx',
    'apps/player-web/sw/sw.ts',
    'packages/db/src/migrate.ts',
  ])('flags them in %s', async (path) => {
    for (const code of NAMES) {
      await expectOne(path, code, CREDENTIAL);
    }
  });

  it('allows them in apps/api/src/config.ts only, whose refusal names them (D5)', async () => {
    const path = 'apps/api/src/config.ts';
    for (const code of NAMES) {
      expect(await flagged(path, code)).toEqual([]);
    }
  });

  it('keeps the other API selectors and the process.env rule in apps/api/src/config.ts', async () => {
    const path = 'apps/api/src/config.ts';
    // The clock, a non-null assertion, an inline cast, an organisation id from the request, an
    // outbound import() and loadConfig's test-only argument.
    const messages = await flagged(
      path,
      [
        'const t = Date.now(); const n = v!.a; const c = (e as { a: 1 }).a;',
        "const o = request.body.orgId; await import('node:http'); loadConfig(env, options);",
      ].join('\n'),
    );
    expect(messages).toHaveLength(6);
    await expectOne(path, "const u = process.env['DATABASE_MIGRATOR_URL'];", /^'process\.env' is/);
  });

  it.each(['apps/api/src/config.test.ts', 'packages/db/test/support.ts'])(
    'leaves the test file %s alone',
    async (path) => {
      expect(await flagged(path, "need('TEST_DATABASE_MIGRATOR_URL');")).toEqual([]);
    },
  );

  it.each(['scripts/fixture.ts', 'scripts/lib/provision.ts', 'scripts/reset-dev.mjs'])(
    'flags the migrator URL in %s, a script that is not a migrator tool',
    async (path) => {
      await expectOne(path, "requireEnv('DATABASE_MIGRATOR_URL');", MIGRATOR);
      await expectOne(path, 'const u = env.TEST_DATABASE_MIGRATOR_URL;', MIGRATOR);
    },
  );

  it.each([
    'scripts/migrate.ts',
    'scripts/seed.ts',
    'scripts/provision-member.ts',
    'scripts/setup-dev.mjs',
    'scripts/vitest-integration-setup.ts',
    'scripts/vitest-integration-file-setup.ts',
    'scripts/lib/fixture.test.ts',
  ])('allows it in %s', async (path) => {
    expect(await flagged(path, "requireEnv('DATABASE_MIGRATOR_URL');")).toEqual([]);
  });

  it('keeps the script selectors beside it', async () => {
    const messages = await flagged(
      'scripts/lib/fixture.ts',
      "requireEnv('DATABASE_MIGRATOR_URL'); const n = v!.a; const c = (e as { a: 1 }).a;",
    );
    expect(messages).toHaveLength(3);
  });
});

describe('bare userEvent.keyboard in component tests (SCR-16)', () => {
  const KEYBOARD = /^Type into the element: userEvent\.type\(locator, text\)/;

  it.each([
    'apps/portal/src/features/fixture.test.tsx',
    'apps/portal/src/lib/fixture.test-support.ts',
    'apps/portal/src/session/fixture.test-support.tsx',
  ])('flags it in %s', async (path) => {
    await expectOne(path, "await userEvent.keyboard('Winter');", KEYBOARD);
  });

  it('allows typing into an element', async () => {
    expect(
      await flagged(
        'apps/portal/src/features/fixture.test.tsx',
        "await userEvent.type(field, 'Winter{Enter}');",
      ),
    ).toEqual([]);
  });

  it("allows settleTestFrame's Shift press and keeps that file's other test rules", async () => {
    const path = 'apps/portal/src/testFrame.test-support.ts';
    expect(await flagged(path, "await userEvent.keyboard('{Shift}');")).toEqual([]);
    await expectOne(path, "it.skip('a', () => {});", /^A skipped, focused or expected-to-fail/);
  });
});

describe('list keys taken from display text in the portal (LYX-04)', () => {
  const TEXT_KEY =
    /^Key a list by the row id, or by index for plain strings from the API\. .*\(LYX-04\)\.$/;

  it.each(['name', 'line', 'label', 'title', 'message', 'text'])('flags key={%s}', async (name) => {
    await expectOne(
      'apps/portal/src/features/fixture.tsx',
      `export const x = names.map((${name}) => <li key={${name}}>{${name}}</li>);`,
      TEXT_KEY,
    );
  });

  it.each([
    'apps/portal/src/features/layouts/DeleteLayoutDialog.tsx',
    'apps/portal/src/features/shared/InUseList.tsx',
    'apps/portal/src/App.tsx',
  ])('holds in %s', async (path) => {
    await expectOne(path, 'export const x = <li key={name}>{name}</li>;', TEXT_KEY);
  });

  // Step 44a: the member form joins the bare one, so a person list cannot be keyed by name.
  it.each(['name', 'line', 'label', 'title', 'message', 'text', 'displayName'])(
    'flags key={member.%s}, the member form (LYX-04, SCR-12)',
    async (name) => {
      await expectOne(
        'apps/portal/src/features/fixture.tsx',
        `export const x = people.map((member) => <li key={member.${name}}>{member.${name}}</li>);`,
        TEXT_KEY,
      );
    },
  );

  it('flags the member form on a nested member and in the users files', async () => {
    await expectOne(
      'apps/portal/src/features/users/UsersPage.tsx',
      'export const x = rows.map((row) => <li key={row.member.displayName}>{row.id}</li>);',
      TEXT_KEY,
    );
  });

  it('allows an id on a member and a computed key', async () => {
    const code = [
      'export const a = people.map((member) => <li key={member.id}>{member.name}</li>);',
      'export const b = people.map((member) => <li key={member.membershipId}>{member.name}</li>);',
      'export const c = rows.map((row) => <li key={row.token}>{row.label}</li>);',
    ].join('\n');
    expect(await flagged('apps/portal/src/features/fixture.tsx', code)).toEqual([]);
  });

  it('allows an id, an index and a key that only holds a name', async () => {
    const code = [
      'export const a = rows.map((row) => <li key={row.id}>{row.name}</li>);',
      'export const b = names.map((name, index) => <li key={index}>{name}</li>);',
      'export const c = WEEKDAYS.map((name, day) => <Checkbox key={day} label={name} />);',
      'export const d = items.map((id) => <li key={id}>{label}</li>);',
      // `name` as a prop, not a key, is not a list key.
      'export const e = <Field name={name} label={label} />;',
    ].join('\n');
    expect(await flagged('apps/portal/src/features/fixture.tsx', code)).toEqual([]);
  });

  it('is for portal source only, not portal tests or the player', async () => {
    const code = 'export const x = <li key={name}>{name}</li>;';
    expect(await flagged('apps/portal/src/features/fixture.test.tsx', code)).toEqual([]);
    expect(await flagged('packages/app-render/src/fixture.tsx', code)).toEqual([]);
  });

  it('keeps the portal selectors next to it', async () => {
    const messages = await flagged(
      'apps/portal/src/features/fixture.tsx',
      'export const x = <li key={label}>Online</li>; const c = (e as { a: 1 }).a;',
    );
    expect(messages).toEqual(
      expect.arrayContaining([
        expect.stringMatching(TEXT_KEY),
        expect.stringMatching(/^Status wording stays honest/),
        expect.stringMatching(/^Do not cast to an inline object type/),
      ]),
    );
    expect(messages).toHaveLength(3);
  });
});

describe('a person named in more than one way (SCR-12, step 44a)', { timeout: 30_000 }, () => {
  const PERSON =
    /^Name a person with memberLabel\(member\) from apps\/portal\/src\/lib\/users\.ts: .*\(SCR-12\)\./;
  const FEATURE = 'apps/portal/src/features/fixture.tsx';

  it.each([
    [
      'displayName with a word',
      'export const n = (m: { displayName: string | null }) => m.displayName ?? "Person";',
    ],
    [
      'displayName with the role',
      'export const n = (role: string, m: { displayName: string | null }) => m.displayName ?? role;',
    ],
    [
      'an optional member',
      'export const n = (m: { displayName: string | null } | null) => m?.displayName ?? "Person";',
    ],
    [
      'name or e-mail',
      'export const n = (m: { name: string; email: string }) => m.name ?? m.email;',
    ],
    [
      'name or e-mail with ||',
      'export const n = (m: { name: string; email: string }) => m.name || m.email;',
    ],
  ])('flags the fall-back written inline: %s', async (_title, code) => {
    await expectOne(FEATURE, code, PERSON);
  });

  it('allows the empty string a form field starts from, and the fall-back in other fields', async () => {
    const code = [
      "export const a = (m: { displayName: string | null }) => m.displayName ?? '';",
      'export const b = (m: { description: string | null }) => m.description ?? "None";',
    ].join('\n');
    expect(await flagged(FEATURE, code)).toEqual([]);
  });

  it.each([
    [
      'an unannotated function that picks the label on displayName',
      "export function memberName(member: { readonly displayName: string | null }) { return member.displayName === null ? 'Unnamed person' : member.displayName; }",
    ],
    [
      'an unannotated arrow with ||',
      "export const personOf = (m: { displayName: string | null; id: string }) => m.displayName || 'Someone';",
    ],
    [
      'a negated test on displayName',
      "export const personOf = (m: { displayName: string | null }) => !m.displayName ? 'Someone' : m.displayName;",
    ],
    [
      'an if on displayName compared with null',
      "export function nm(m: { displayName: string | null; email: string }) { if (m.displayName === null) return 'Someone'; return m.displayName; }",
    ],
    [
      'an if on the displayName itself',
      "export function nm(m: { displayName: string | null }) { if (m.displayName) return m.displayName; return 'Someone'; }",
    ],
    [
      'an if on the negated displayName',
      "export function nm(m: { displayName: string | null }) { if (!m.displayName) return 'Someone'; return m.displayName; }",
    ],
    ['a second constant of the label in users.ts', "const OTHER = 'Unnamed person';"],
    ['a second template of the label in users.ts', 'const OTHER = `Unnamed person ${1}`;'],
  ])('flags a person named without a return type: %s', async (_title, code) => {
    const messages = await flagged('apps/portal/src/lib/users.ts', code);
    expect(messages.length).toBeGreaterThan(0);
    for (const message of messages) expect(message).toMatch(PERSON);
  });

  it('flags the unnamed-person label written outside users.ts, as a string or a template', async () => {
    await expectOne(FEATURE, "export const label = 'Unnamed person';", PERSON);
    await expectOne(
      FEATURE,
      'export const label = (id: string) => `Unnamed person ${id}`;',
      PERSON,
    );
    expect(
      await flagged('apps/portal/src/lib/users.ts', "const UNNAMED_PERSON = 'Unnamed person';"),
    ).toEqual([]);
  });

  it('flags a second exported function that takes a member and answers a string', async () => {
    await expectOne(
      'apps/portal/src/lib/users.ts',
      "export function memberName(member: { readonly displayName: string | null }): string { return member.displayName?.trim() ?? ''; }",
      PERSON,
    );
    await expectOne(
      'apps/portal/src/lib/activity.ts',
      "import type { MemberNameDto } from '@tinnox/contracts';\nexport function actorName(member: MemberNameDto): string { return member.id; }",
      PERSON,
    );
    await expectOne(
      'apps/portal/src/lib/fixture.ts',
      "import type { MemberDto } from '@tinnox/contracts';\nexport const who = (member: Pick<MemberDto, 'displayName'>): string => member.displayName ?? '';",
      PERSON,
    );
  });

  it('allows memberLabel itself, in users.ts only, with its own fall-back', async () => {
    const code =
      'export function memberLabel(member: { readonly id: string; readonly displayName: string | null }): string { return member.displayName ?? `Unnamed person ${member.id}`; }';
    expect(await flagged('apps/portal/src/lib/users.ts', code)).toEqual([]);
    // The same text in another file is the fall-back and the label the rule refuses.
    const elsewhere = await flagged('apps/portal/src/lib/fixture.ts', code);
    expect(elsewhere.length).toBeGreaterThan(0);
    for (const message of elsewhere) expect(message).toMatch(PERSON);
    // Beside memberLabel in users.ts the same holds apply.
    const beside = await flagged(
      'apps/portal/src/lib/users.ts',
      `${code}\n${code.replace('memberLabel', 'other')}`,
    );
    expect(beside.length).toBeGreaterThan(0);
  });

  it('allows an exported function that takes members and answers something else or a list', async () => {
    const code = [
      "import type { MemberDto } from '@tinnox/contracts';",
      'export function roleOf(member: MemberDto): boolean { return member.removedAt === null; }',
      'export function line(members: readonly MemberDto[]): string { return String(members.length); }',
    ].join('\n');
    expect(await flagged('apps/portal/src/lib/fixture.ts', code)).toEqual([]);
  });

  it('is for portal source only, not portal tests', async () => {
    const code =
      'export const n = (m: { displayName: string | null }) => m.displayName ?? "Person";';
    expect(await flagged('apps/portal/src/features/fixture.test.tsx', code)).toEqual([]);
  });
});

describe(
  'words that depend on the role, written at the place that shows them (SCR-18 to SCR-20)',
  { timeout: 30_000 },
  () => {
    const ROLE_TEXT =
      /^Words that depend on the role belong in a table of Guided in apps\/portal\/src\/lib\/guidance\.ts, .*<Guidance permission=\.\.\.> .*guidanceText\(entry, mayAct\)/;
    const FEATURE = 'apps/portal/src/features/fixture.tsx';

    it.each([
      [
        'a ternary on a name that says so',
        "export const t = (mayAct: boolean) => mayAct ? 'Create one there.' : 'An editor creates them.';",
      ],
      [
        'a read-only twin of a hint',
        "export const t = (readOnly: boolean) => readOnly ? 'Empty means no limit.' : 'Leave empty for no limit.';",
      ],
      [
        'the sentence on the other side',
        "export const t = (mayAct: boolean) => !mayAct ? 'An editor pushes.' : step;",
      ],
      [
        'a property of the form',
        "export const t = (form: { readOnly: boolean }) => form.readOnly ? 'Preview another shape.' : undefined;",
      ],
      [
        'the dashboard permissions',
        "export const t = (can: { push: boolean }) => can.push ? 'Put media in a playlist.' : 'An editor pushes.';",
      ],
      [
        'a call of useCan',
        "export function T() { return useCan('content.write') ? 'Upload a file.' : undefined; }",
      ],
      [
        'a JSX fragment on one side',
        'export const t = (readOnly: boolean) => readOnly ? <>Empty means no limit.</> : null;',
      ],
      [
        'a JSX element on one side, text across lines',
        'export const t = (can: { push: boolean }) => can.push ? <p>\n  You can push.\n</p> : null;',
      ],
      [
        'a sentence behind &&',
        "export const t = (readOnly: boolean) => !readOnly && ' Saving replaces the whole sequence.';",
      ],
    ])('flags %s', async (_title, code) => {
      await expectOne(FEATURE, code, ROLE_TEXT);
    });

    it('flags a JSX paragraph on each side, once for each', async () => {
      const messages = await flagged(
        FEATURE,
        'export const t = (readOnly: boolean) => readOnly ? <>Empty means no limit.</> : <>Leave empty for no limit.</>;',
      );
      expect(messages).toHaveLength(2);
      for (const message of messages) expect(message).toMatch(ROLE_TEXT);
    });

    it('allows labels, styling words, JSX read-only notes and tests on other names', async () => {
      const code = [
        "export const a = (canPush: boolean) => canPush ? 'Push now' : 'Open Push to screens';",
        "export const b = (canPush: boolean) => canPush ? 'primary' : 'secondary';",
        'export const c = (readOnly: boolean) => readOnly ? undefined : <button>Save</button>;',
        'export const d = (readOnly: boolean) => readOnly && <ReadOnlyNote>Editors change the canvas.</ReadOnlyNote>;',
        "export const e = (ready: boolean) => ready ? 'It is ready.' : 'It is not ready.';",
        "export const g = (canRetry: boolean) => canRetry ? 'The request timed out.' : 'The request was refused.';",
        "export const h = (canSubmit: boolean) => canSubmit ? 'Ready.' : undefined;",
        'export const i = (readOnly: boolean) => readOnly ? <button>Save</button> : <p>Name<b>.</b></p>;',
        'export const j = (ok: boolean) => ok ? <>Saved.</> : <>Not saved.</>;',
        "export const f = (canPush: boolean, who: string) => canPush ? `You push, ${who}.` : 'Nobody.' + who;",
      ].join('\n');
      expect(await flagged(FEATURE, code)).toEqual([]);
    });

    it.each([
      'apps/portal/src/features/layouts/LayoutZoneFields.tsx',
      'apps/portal/src/shell/fixture.tsx',
      'apps/portal/src/lib/dashboard.ts',
      'apps/portal/src/lib/fixture.ts',
      'apps/portal/src/ui/fixture.tsx',
    ])('holds in %s', async (path) => {
      await expectOne(
        path,
        "export const t = (readOnly: boolean) => readOnly ? 'A fact.' : 'A fact. Do this.';",
        ROLE_TEXT,
      );
    });

    it('is for portal source only, not portal tests or the player', async () => {
      const code =
        "export const t = (readOnly: boolean) => readOnly ? 'A fact.' : 'A fact. Do this.';";
      expect(await flagged('apps/portal/src/features/fixture.test.tsx', code)).toEqual([]);
      expect(await flagged('packages/app-render/src/fixture.ts', code)).toEqual([]);
    });
  },
);

describe("the player's loops built outside PlaybackSession (LYX-02)", () => {
  const PLAYBACK_SESSION_PATH = 'apps/player-web/src/core/session.ts';
  const LOOSE =
    /^Build the player's playback with PlaybackSession \(apps\/player-web\/src\/core\/session\.ts\) and wake it with its wake\(\), which wakes the main loop and every zone \(LYX-02\)\./;

  it.each([
    ['a PlaybackLoop', 'const loop = new PlaybackLoop(deps);'],
    ['a ZoneSet', 'const zones = new ZoneSet(deps);'],
    ['the class imported', "import { PlaybackLoop } from './core/playback.ts';"],
    ['the class under another name', "import { ZoneSet as Zones } from './core/zones.ts';"],
    ['the module as a namespace', "import * as playback from './playback.ts';"],
    ['the class re-exported', "export { ZoneSet } from './core/zones.ts';"],
    ['the class re-exported under another name', "export { PlaybackLoop as Loop } from './p.ts';"],
    ['the module re-exported whole', "export * from './core/zones.ts';"],
    ['the module re-exported as a namespace', "export * as playback from './core/playback.ts';"],
    // PD-2: the forms the rule's first version did not see.
    ['the module as a namespace through .js', "import * as playback from './core/playback.js';"],
    ['the module as a namespace with no extension', "import * as zones from './core/zones';"],
    ['the module re-exported whole through .js', "export * from './core/zones.js';"],
    ['the module loaded by import()', "const playback = await import('./core/playback.ts');"],
    ['the module loaded by import() through .js', "void import('./core/zones.js');"],
    ['a member built', 'const loop = new playback.PlaybackLoop(deps);'],
  ])('flags %s in player source', async (_what, code) => {
    await expectOne('apps/player-web/src/app.ts', code, LOOSE);
  });

  it.each(['apps/player-web/src/core/zones.ts', 'apps/player-web/src/ui/stage.ts'])(
    'holds in %s',
    async (path) => {
      await expectOne(path, 'const loop = new PlaybackLoop(deps);', LOOSE);
    },
  );

  it('flags a member built from a dynamic import twice: the import() and the new (PD-2)', async () => {
    const messages = await flagged(
      'apps/player-web/src/config.ts',
      "const loop = new (await import('./core/playback.ts')).PlaybackLoop(deps);",
    );
    expect(messages).toEqual([expect.stringMatching(LOOSE), expect.stringMatching(LOOSE)]);
  });

  it('allows type imports, the session and the other loops', async () => {
    const code = [
      "import type { PlaybackEvent as Event } from './core/playback.js';",
      "void import('./core/sync.ts');",
      "import * as playbackView from './ui/playbackView.ts';",
      "import type { PlaybackEvent } from './core/playback.ts';",
      "import { type ZonePresenter } from './core/zones.ts';",
      "import { holdTimeMs } from './core/playback.ts';",
      "import { PlaybackSession } from './core/session.ts';",
      "export type { PlaybackEvent } from './core/playback.ts';",
      "export { type ZonePresenter } from './core/zones.ts';",
      "export * from './core/sync.ts';",
      'const playback = new PlaybackSession(deps);',
      'const sync = new SyncLoop(deps, hooks);',
      'playback.wake();',
      'sync.wake();',
    ].join('\n');
    expect(await flagged('apps/player-web/src/app.ts', code)).toEqual([]);
  });

  it('leaves the session itself and the player tests to build loops', async () => {
    const code = [
      "import { PlaybackLoop } from './playback.ts';",
      "import { ZoneSet } from './zones.ts';",
      'const main = new PlaybackLoop(deps);',
      'const zones = new ZoneSet(deps);',
    ].join('\n');
    expect(await flagged('apps/player-web/src/core/session.ts', code)).toEqual([]);
    expect(await flagged('apps/player-web/src/core/playback.test.ts', code)).toEqual([]);
    expect(await flagged('apps/player-web/src/core/fakes.test-support.ts', code)).toEqual([]);
  });

  it('keeps the product selectors next to it, also in the session', async () => {
    const code = 'const loop = new PlaybackLoop(deps); const n = value!;';
    const messages = await flagged('apps/player-web/src/app.ts', code);
    expect(messages).toEqual([
      expect.stringMatching(LOOSE),
      expect.stringMatching(/^Do not assert a value is not null/),
    ]);
    expect(await flagged(PLAYBACK_SESSION_PATH, code)).toEqual([
      expect.stringMatching(/^Do not assert a value is not null/),
    ]);
  });
});

describe('the organisation id from the request (AG-2.3)', () => {
  const ORG = /^The organisation comes from operatorOf\(request\)\.orgId or the device credential/;

  it.each([
    'const id = request.body.orgId;',
    'const id = request.params.org_id;',
    'const id = request.query.organisationId;',
    "const id = request.headers['x-org-id'];",
    'const id = req.raw.headers.orgId;',
    'const { orgId } = request.body;',
    "const { 'org_id': id } = request.query;",
    'const Body = z.object({ orgId: z.string() });',
    'app.get<{ Params: { orgId: string } }>(path, handler);',
  ])('flags %s', async (code) => {
    await expectOne('apps/api/src/routes/fixture.ts', code, ORG);
  });

  it('applies to the rest of API source too', async () => {
    await expectOne('apps/api/src/auth/fixture.ts', 'const id = request.body.orgId;', ORG);
  });

  it('leaves the session, the device and other keys alone', async () => {
    const code = [
      'const a = operatorOf(request).orgId;',
      'const b = device.orgId; const c = session.orgId; const d = job.orgId;',
      'const e = request.params.id;',
      "const f = await tx.query<{ org_id: string }>('SELECT org_id FROM display');",
      'const g = z.object({ id: z.string() });',
      'app.get<{ Params: { id: string } }>(path, handler);',
    ].join('\n');
    expect(await flagged('apps/api/src/routes/fixture.ts', code)).toEqual([]);
  });
});

describe("loadConfig's reviewed-host stand-in outside its test (D23, DEC-13)", () => {
  const OPTIONS = /^Call loadConfig\(env\) with the environment only, under its own name \(D23\)/;

  it.each([
    'apps/api/src/main.ts',
    'apps/api/src/alerts-once.ts',
    'apps/api/src/fixture.ts',
    'apps/api/src/mail.ts',
    'apps/api/src/billing/stripe.ts',
    'packages/db/src/fixture.ts',
  ])('flags a second argument, a namespace call and a renamed import in %s', async (path) => {
    for (const code of [
      "const c = loadConfig(env, { reviewedSmtpHosts: ['smtp.example'] });",
      'const c = loadConfig(env, options);',
      'const c = config.loadConfig(env, {});',
      "import { loadConfig as load } from './config.ts';",
    ]) {
      await expectOne(path, code, OPTIONS);
    }
  });

  it('names REVIEWED_SMTP_HOSTS and the provider review', async () => {
    const [message] = await flagged('apps/api/src/main.ts', 'loadConfig(env, options);');
    expect(message).toContain('add the host to REVIEWED_SMTP_HOSTS in apps/api/src/config.ts');
    expect(message).toContain('data-location review under DEC-13');
  });

  it('leaves a call with the environment only alone', async () => {
    const code = [
      "import { loadConfig } from './config.ts';",
      'const a = loadConfig(env);',
      'const b = config.loadConfig(env);',
    ].join('\n');
    expect(await flagged('apps/api/src/alerts-once.ts', code)).toEqual([]);
  });

  it.each(['apps/api/src/config.test.ts', 'apps/api/test/support.ts'])(
    'leaves the test %s alone',
    async (path) => {
      expect(await flagged(path, 'const c = loadConfig(env, reviewed);')).toEqual([]);
    },
  );
});

describe('warning comments (LINT-10, PLAN-6)', () => {
  it.each([
    ['apps/api/src/fixture.ts', '// TODO: later'],
    ['apps/portal/src/features/fixture.tsx', '/* FIXME */'],
    ['packages/db/src/fixture.ts', '// HACK: around the pool'],
    ['scripts/fixture.mjs', '// XXX'],
    ['tests/integration/fixture.test.ts', '// todo'],
    ['apps/api/src/fixture.ts', '/**\n * XXX: decide the limit\n */'],
    ['apps/api/src/fixture.ts', '//TODO later'],
  ])('flags a marker that opens a comment in %s: %s', async (path, comment) => {
    await expectOne(
      path,
      `${comment}\nexport const a = 1;`,
      /^Unexpected '(todo|fixme|hack|xxx)' comment/,
    );
  });

  it.each([
    '// Todos are hacky to fix; see xxxx.',
    '// a HACK around the pool',
    '// An attacker could hack the session cookie; SameSite stops it.',
    "// Vitest's it.todo and Playwright's test.fixme are banned by lint.",
    '// Phone numbers are shown as +61 4xx xxx xxx.',
  ])('leaves prose that mentions a term alone: %s', async (comment) => {
    expect(await flagged('apps/api/src/fixture.ts', `${comment}\nexport const a = 1;`)).toEqual([]);
  });
});

// Step 15: the updater never follows a redirect (NO_FOLLOWED_REDIRECT). Its one fetch is in
// src/update/http.ts, where the global is allowed, so the cases are linted at that path.
describe("a redirect followed by the supervisor's fetch", { timeout: 30_000 }, () => {
  const HTTP = 'apps/player-supervisor/src/update/http.ts';
  const REDIRECT =
    /^The updater never follows a redirect: give fetch an options object written in place with redirect: 'manual'.*src\/update\/http\.ts.*section 4\)\.$/;
  const before = "const url = new URL('https://x.test');\nconst options: RequestInit = {};\n";

  it.each([
    ['no options', 'fetch(url);'],
    ['options from a variable', 'fetch(url, options);'],
    ['no redirect', "fetch(url, { method: 'GET' });"],
    ['another redirect', "fetch(url, { redirect: 'follow' });"],
    ['a spread that can replace it', "fetch(url, { ...options, redirect: 'manual' });"],
    [
      'a redirect from a variable',
      "const kind = 'manual' as const;\nfetch(url, { redirect: kind });",
    ],
    ['a template', 'fetch(url, { redirect: `manual` });'],
    ['a computed key after it', "fetch(url, { redirect: 'manual', ['redirect']: 'follow' });"],
    ['manual only in a nested object', "fetch(url, { headers: { redirect: 'manual' } });"],
    ['the global object', "globalThis.fetch(url, { method: 'GET' });"],
  ])('refuses %s', async (_what, call) => {
    const messages = await flagged(HTTP, `${before}${call}`);
    expect(messages.length).toBeGreaterThan(0);
    expect(messages.filter((message) => REDIRECT.test(message)).length).toBeGreaterThan(0);
  });

  it('refuses one in any other supervisor file too', async () => {
    const messages = await flagged(
      'apps/player-supervisor/src/updater.ts',
      `${before}fetch(url, { method: 'GET' });`,
    );
    expect(messages).toContainEqual(expect.stringMatching(REDIRECT));
  });

  it("accepts redirect: 'manual' written in place, as a name or a string key", async () => {
    for (const call of [
      "fetch(url, { method: 'GET', redirect: 'manual', headers: { ...{} } });",
      "fetch(url, { 'redirect': 'manual' });",
    ]) {
      expect(await flagged(HTTP, `${before}${call}`)).toEqual([]);
    }
  });

  it('accepts the real http.ts', async () => {
    expect(await flagged(HTTP, readFileSync(join(repoRoot, HTTP), 'utf8'))).toEqual([]);
  });

  it('leaves test files alone', async () => {
    expect(
      await flagged('apps/player-supervisor/src/update/http.test.ts', `${before}fetch(url);`),
    ).toEqual([]);
  });
});

// MapLibre's own sinks (wayfinding stage 1A security review, S6): NO_MAPLIBRE_SINKS, for the
// wayfinding page only.
describe("MapLibre's own sinks in the wayfinding page", { timeout: 30_000 }, () => {
  const SET_HTML = /^Do not give MapLibre an HTML string \(setHTML of a Popup\): .*setDOMContent/;
  const IMPORT_SCRIPT =
    /^Do not load a script into MapLibre's worker \(importScriptInWorkers\): .*import it in the page\.$/;
  const RTL =
    /^Do not load MapLibre's right-to-left text plugin \(setRTLTextPlugin\): .*textContent/;
  const PROTOCOL =
    /^Do not register a loader for MapLibre's requests \(addProtocol\): .*loadMap of apps\/wayfinding-web\/src\/platform\/map-source\.ts/;
  const ATTRIBUTION = /^Do not give MapLibre an attribution \(.*textContent\.$/;

  // Source, a transport file, a test file and test support.
  const WAYFINDING_PATHS = [
    'apps/wayfinding-web/src/ui/map-view.ts',
    'apps/wayfinding-web/src/platform/map-source.ts',
    'apps/wayfinding-web/src/ui/fixture.test.ts',
    'apps/wayfinding-web/src/core/site.test-support.ts',
  ] as const;

  for (const path of WAYFINDING_PATHS) {
    it.each([
      // The two forms of the review.
      ['new Popup().setHTML(name);', SET_HTML],
      [
        "import { importScriptInWorkers } from 'maplibre-gl'; void importScriptInWorkers;",
        IMPORT_SCRIPT,
      ],
      ['popup.setHTML(name);', SET_HTML],
      ["marker.getPopup()['setHTML'](name);", SET_HTML],
      ['popup[`setHTML`](name);', SET_HTML],
      ['const { setHTML } = popup;', SET_HTML],
      ["import { setRTLTextPlugin } from 'maplibre-gl'; void setRTLTextPlugin;", RTL],
      ["import { addProtocol } from 'maplibre-gl'; void addProtocol;", PROTOCOL],
      // Under another name, from a file of the package, re-exported, or through a namespace.
      ["import { addProtocol as add } from 'maplibre-gl'; void add;", PROTOCOL],
      [
        "import { importScriptInWorkers as load } from 'maplibre-gl/dist/maplibre-gl.mjs'; void load;",
        IMPORT_SCRIPT,
      ],
      ["export { setRTLTextPlugin } from 'maplibre-gl';", RTL],
      ["export { addProtocol as add } from 'maplibre-gl';", PROTOCOL],
      ["import * as maplibre from 'maplibre-gl'; void maplibre.addProtocol;", PROTOCOL],
      [
        "const { importScriptInWorkers: load } = await import('maplibre-gl'); void load;",
        IMPORT_SCRIPT,
      ],
      ["void (await import('maplibre-gl')).setRTLTextPlugin;", RTL],
      // The HTML MapLibre makes of an attribution (review of phase 0, step 2.6).
      ["map.addSource('x', { type: 'geojson', data, attribution: name });", ATTRIBUTION],
      ["const source = { 'attribution': name };", ATTRIBUTION],
      ['new MapLibreMap({ container, customAttribution: name });', ATTRIBUTION],
      ['new MapLibreMap({ container, attributionControl: true });', ATTRIBUTION],
      ['new MapLibreMap({ container, attributionControl: { compact: true } });', ATTRIBUTION],
      ["import { AttributionControl } from 'maplibre-gl'; void AttributionControl;", ATTRIBUTION],
      ['map.addControl(new maplibre.AttributionControl());', ATTRIBUTION],
    ])(`${path}: flags %s`, async (code, message) => {
      await expectOne(path, code, message);
    });

    it(`${path}: leaves what the page uses of MapLibre alone`, async () => {
      const code = [
        "import { type GeoJSONSource, Map as MapLibreMap, Marker, setWorkerUrl } from 'maplibre-gl';",
        "import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';",
        'setWorkerUrl(workerUrl);',
        'export function draw(container: HTMLElement, element: HTMLElement, name: string): void {',
        '  const map = new MapLibreMap({ container, attributionControl: false });',
        '  new Marker({ element }).setLngLat([135, -30]).addTo(map);',
        '  element.textContent = name;',
        "  (map.getSource('live') as GeoJSONSource | undefined)?.setData({",
        "    type: 'FeatureCollection',",
        '    features: [],',
        '  });',
        '}',
        // The same names from another module are not MapLibre's.
        "import { addProtocol } from './own.ts';",
        'void addProtocol;',
      ].join('\n');
      expect(await flagged(path, code)).toEqual([]);
    });

    it(`${path}: keeps the HTML sinks of every browser file refused beside them`, async () => {
      await expectOne(path, 'el.innerHTML = s;', /Do not assign HTML strings/);
      await expectOne(path, "el.setAttribute('style', s);", /as an attribute string/);
      await expectOne(path, "localStorage.setItem('a', 'b');", /Keep nothing in web storage/);
    });
  }

  it('keeps the product list in the page’s source, and the test list in its tests', async () => {
    await expectOne(
      'apps/wayfinding-web/src/ui/map-view.ts',
      'const a = b!;',
      /Do not assert a value is not null/,
    );
    await expectOne(
      'apps/wayfinding-web/src/ui/fixture.test.ts',
      "it.skip('x', () => {});",
      /skip/i,
    );
    expect(await flagged('apps/wayfinding-web/src/ui/fixture.test.ts', 'const a = b!;')).toEqual(
      [],
    );
  });

  // Additive: the rule is the wayfinding page's alone, where maplibre-gl is loaded.
  it.each([...BROWSER_PATHS, 'apps/portal/src/features/fixture.test.tsx'])(
    'leaves %s as it was',
    async (path) => {
      const code = [
        "import { addProtocol } from 'maplibre-gl';",
        'popup.setHTML(name);',
        'void addProtocol;',
      ].join('\n');
      const messages = await flagged(path, code);
      expect(messages.filter((message) => /MapLibre/.test(message))).toEqual([]);
    },
  );
});
