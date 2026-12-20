// The transport rule (SCR-01, FCX-01, FCX-06; adoption plan step 43) as eslint.config.js gives it
// to real paths, run against fixture text: browser source calls fetch only in the API clients and
// XMLHttpRequest only in the portal's upload handle (TRANSPORT_FILES). Each case takes the
// no-restricted-globals and no-restricted-properties entries, and the globals, that the config
// resolves for the path, so a block that took the rule away from a file group, or excused a file
// for the wrong global, fails here. Every flagged case also checks that the message says what to
// call instead (section 3.4).
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ESLint, type Linter } from 'eslint';
import ts from 'typescript';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './env.ts';
import { resolvedConfig } from './lint-config.test-support.ts';

const RULES = ['no-restricted-globals', 'no-restricted-properties'] as const;
const repository = new ESLint({ cwd: repoRoot });

/** The messages of the two rules for `code` at `path`. */
async function flagged(path: string, code: string): Promise<string[]> {
  const resolved = await resolvedConfig(repository, path);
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
const NEW_TRANSPORT =
  /Call the server through the API client .*apps\/portal\/src\/api\/index\.ts.*A push channel or a beacon is a new transport: .*TRANSPORT_FILES \(eslint\.config\.js\)\.$/;

// The files of TRANSPORT_FILES (eslint.config.js).
const TRANSPORT_PATHS = [
  'apps/portal/src/api/client.ts',
  'apps/portal/src/api/servedBuild.ts',
  'apps/portal/src/api/upload.ts',
  'apps/player-web/src/platform/api.ts',
  'apps/player-web/src/platform/local-transport.ts',
  'apps/player-web/sw/deadline.ts',
  'apps/wayfinding-web/src/platform/map-source.ts',
] as const;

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
  '[B9.2] fetch and XMLHttpRequest outside the API clients (SCR-01, step 43)',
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
      ['apps/portal/src/api/servedBuild.ts', 'export const send = (u: string) => fetch(u);'],
      ['apps/player-web/src/platform/api.ts', 'export const send = (u: string) => fetch(u);'],
      ['apps/player-web/sw/deadline.ts', 'export const send = (r: Request) => fetch(r);'],
      ['apps/portal/src/api/upload.ts', 'export const open = () => new XMLHttpRequest();'],
    ])('lets %s use its own global', async (path, code) => {
      expect(await flagged(path, code)).toEqual([]);
    });

    it.each([
      ['apps/portal/src/api/client.ts', 'export const xhr = new XMLHttpRequest();', XHR],
      ['apps/portal/src/api/servedBuild.ts', 'export const xhr = new XMLHttpRequest();', XHR],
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
      'apps/portal/src/api/servedBuild.ts',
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

    // PD-3: the transports no browser code uses are refused everywhere, the transport files
    // included, so the header's list of what is not seen stays short.
    for (const path of [...SOURCE_PATHS, ...TRANSPORT_PATHS]) {
      it.each([
        "const socket = new WebSocket('wss://cms.example/push');",
        "const events = new EventSource('/api/events');",
        "const socket = new window.WebSocket('wss://cms.example/push');",
        'const { EventSource: E } = globalThis;',
        "navigator.sendBeacon('/api/log', 'x');",
        "window.navigator.sendBeacon('/api/log', 'x');",
        'const { sendBeacon } = navigator;',
      ])(`${path}: flags %s (PD-3)`, async (code) => {
        const messages = await flagged(path, code);
        expect(messages).toHaveLength(1);
        expect(messages[0]).toMatch(NEW_TRANSPORT);
      });
    }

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

// The device build's transport to its supervisor (docs/linux-player-build-plan.md, step 9), a file
// of TRANSPORT_FILES since then: it may call fetch, and nothing else is excused for it.
describe('the device build’s transport to its supervisor', { timeout: 30_000 }, () => {
  const path = 'apps/player-web/src/platform/local-transport.ts';

  it('may use fetch', async () => {
    expect(await flagged(path, 'export const send = (u: string) => fetch(u);')).toEqual([]);
  });

  it('may not use XMLHttpRequest, the global-object form of fetch, or web storage', async () => {
    expect(await flagged(path, 'export const xhr = new XMLHttpRequest();')).toEqual([
      expect.stringMatching(XHR),
    ]);
    expect(await flagged(path, "await window.fetch('/x');")).toEqual([
      expect.stringMatching(FETCH),
    ]);
    expect(await flagged(path, "localStorage.setItem('a', 'b');")).toEqual([
      expect.stringMatching(/Keep nothing in web storage/),
    ]);
  });
});

/** TRANSPORT_FILES as eslint.config.js exports it. */
async function transportFiles(): Promise<Record<string, unknown>> {
  // A computed specifier keeps the type checker away from the untyped config file.
  const loaded: unknown = await import(pathToFileURL(join(repoRoot, 'eslint.config.js')).href);
  const value =
    typeof loaded === 'object' && loaded !== null
      ? (loaded as Record<string, unknown>)['TRANSPORT_FILES']
      : undefined;
  if (typeof value !== 'object' || value === null) {
    throw new Error('eslint.config.js exports no TRANSPORT_FILES');
  }
  return value as Record<string, unknown>;
}

/**
 * Each value `files` (repository paths, or absolute ones) export whose call answers a Response,
 * or whose method does: a raw fetch by another name, which an importer could call past the
 * client. Read with the type checker over the browser compiler options, so a rename, a re-export
 * or an exported object holding one is seen.
 */
function rawFetchExports(files: readonly string[]): string[] {
  const full = (file: string): string => (isAbsolute(file) ? file : join(repoRoot, file));
  const options = webOptions();
  const program = ts.createProgram(files.map(full), { ...options, noEmit: true });
  const checker = program.getTypeChecker();
  const answersResponse = (type: ts.Type): boolean =>
    type.getCallSignatures().some((signature) => {
      const answer = checker.getAwaitedType(signature.getReturnType());
      return answer?.getSymbol()?.getName() === 'Response';
    });
  const found: string[] = [];
  for (const file of files) {
    const source = program.getSourceFile(full(file));
    const module = source === undefined ? undefined : checker.getSymbolAtLocation(source);
    if (module === undefined) throw new Error(`${file} is not a module`);
    for (const exported of checker.getExportsOfModule(module)) {
      const symbol =
        exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
      if ((symbol.flags & ts.SymbolFlags.Value) === 0) continue;
      const type = checker.getTypeOfSymbol(symbol);
      const instances = type.getConstructSignatures().map((signature) => signature.getReturnType());
      // A #private member cannot be reached from outside the class (PlayerHttpApi's own #fetch).
      const members = [type, ...instances].flatMap((holder) =>
        holder
          .getProperties()
          .filter((property) => !property.getName().startsWith('#'))
          .map((property) => checker.getTypeOfSymbol(property)),
      );
      if (answersResponse(type) || members.some(answersResponse)) {
        found.push(`${file}: ${exported.getName()}`);
      }
    }
  }
  return found;
}

/** The browser compiler options (tsconfig.web.json). */
function webOptions(): ts.CompilerOptions {
  const read: { config?: unknown } = ts.readConfigFile(
    join(repoRoot, 'tsconfig.web.json'),
    (path) => ts.sys.readFile(path),
  );
  return ts.parseJsonConfigFileContent(read.config, ts.sys, repoRoot).options;
}

/**
 * Each file of `files` (paths under `root`) outside `inside` that loads a module under `inside`:
 * by a static import, a re-export or an import() of a string literal, resolved as the browser
 * compiler options resolve it, so any spelling of the path is seen. An import() of a computed
 * specifier is not.
 */
function importersFromOutside(root: string, files: readonly string[], inside: string): string[] {
  const options = webOptions();
  const within = (path: string): boolean => path.startsWith(`${inside}/`);
  const found: string[] = [];
  for (const file of files.filter((path) => !within(path))) {
    const containing = join(root, file);
    const { importedFiles } = ts.preProcessFile(readFileSync(containing, 'utf8'), true, true);
    for (const { fileName } of importedFiles) {
      const resolved = ts.resolveModuleName(fileName, containing, options, ts.sys).resolvedModule;
      if (resolved === undefined) continue;
      const target = relative(root, realpathSync(resolved.resolvedFileName));
      if (within(target)) found.push(`${file} loads ${target}`);
    }
  }
  return found;
}

/** The code files of the repository that are not tests, as git lists them. */
function sourceFiles(): string[] {
  const listed = spawnSync(
    'git',
    ['-C', repoRoot, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { encoding: 'utf8' },
  );
  if (listed.status !== 0) throw new Error(`git ls-files failed: ${listed.stderr}`);
  return listed.stdout
    .split('\0')
    .filter((path) => /\.(ts|tsx|js|mjs|cjs)$/.test(path))
    .filter((path) => !/(^|\/)tests?\/|\.test(-support)?\.tsx?$/.test(path))
    .filter((path) => existsSync(join(repoRoot, path)));
}

/** A fresh directory for fixture modules, removed after `body`. */
function withFixtureDir(body: (dir: string) => void): void {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'transport-exports-')));
  try {
    body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// SEC-2: lint refuses the global fetch outside TRANSPORT_FILES, but an import is not a global: a
// transport file that exported its fetch (as browserFetch was) would let any file reach the
// network past the client, with no CSRF header, retry or member check, and lint would say nothing.
describe('a raw fetch reached by import (SEC-2)', { timeout: 30_000 }, () => {
  it('the fixtures above name every file of TRANSPORT_FILES', async () => {
    expect(Object.keys(await transportFiles()).sort()).toEqual([...TRANSPORT_PATHS].sort());
  });

  it("no transport file exports a raw fetch but the service worker's fetchWithDeadline", async () => {
    // fetchWithDeadline is the service worker's way to the network: it sends through fetch, and
    // the deadline it adds is the point of it (FCX-01). The test below keeps it inside sw/.
    expect(rawFetchExports(Object.keys(await transportFiles()))).toEqual([
      'apps/player-web/sw/deadline.ts: fetchWithDeadline',
    ]);
  });

  it('no file outside apps/player-web/sw/ loads a module of the service worker', () => {
    // fetchWithDeadline sends past PlayerHttpApi's Retry-After holds, so player page code that
    // imported it (or a sw/ module re-exporting it) would reach the network around the client.
    expect(
      importersFromOutside(repoRoot, sourceFiles(), 'apps/player-web/sw'),
      'Player page code reaches the network through PlayerHttpApi (apps/player-web/src/platform/api.ts); ' +
        'only apps/player-web/sw/ may import a service worker module such as fetchWithDeadline',
    ).toEqual([]);
  });

  it('sees one under another name, in a re-export and as a method of an exported object', () => {
    // The check itself, on fixture modules: it must not pass for want of seeing.
    withFixtureDir((dir) => {
      const module = join(dir, 'exports.ts');
      writeFileSync(
        join(dir, 'other.ts'),
        'export const viaReExport = (input: string) => fetch(input);\n',
      );
      writeFileSync(
        module,
        [
          'const raw = (input: string, init?: RequestInit): Promise<Response> => fetch(input, init);',
          'export const send = raw;',
          'export const transport = { go: raw };',
          'export class Client {',
          '  send(input: string) {',
          '    return fetch(input);',
          '  }',
          '}',
          "export { viaReExport } from './other.ts';",
          'export type Fetch = typeof raw;',
          'export const text = (input: string): Promise<string> => fetch(input).then((r) => r.text());',
        ].join('\n'),
      );
      expect(rawFetchExports([module]).sort()).toEqual(
        ['send', 'transport', 'Client', 'viaReExport'].map((name) => `${module}: ${name}`).sort(),
      );
    });
  });

  it('sees a service worker module loaded from outside sw/ by import, re-export and import()', () => {
    // The importer check itself, on a fixture tree: it must not pass for want of seeing.
    withFixtureDir((dir) => {
      mkdirSync(join(dir, 'sw'));
      mkdirSync(join(dir, 'src'));
      writeFileSync(join(dir, 'sw', 'deadline.ts'), 'export const fetchWithDeadline = 1;\n');
      writeFileSync(
        join(dir, 'sw', 'sw.ts'),
        "import { fetchWithDeadline } from './deadline.ts';\n",
      );
      writeFileSync(
        join(dir, 'src', 'a.ts'),
        "import { fetchWithDeadline } from '../sw/deadline.ts';\n",
      );
      writeFileSync(join(dir, 'src', 'b.ts'), "export * from '../sw/deadline';\n");
      writeFileSync(join(dir, 'src', 'c.ts'), "export const m = await import('../sw/sw.ts');\n");
      writeFileSync(join(dir, 'src', 'd.ts'), 'export const n = 1;\n');
      const files = ['sw/deadline.ts', 'sw/sw.ts', 'src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts'];
      expect(importersFromOutside(dir, files, 'sw')).toEqual([
        'src/a.ts loads sw/deadline.ts',
        'src/b.ts loads sw/deadline.ts',
        'src/c.ts loads sw/sw.ts',
      ]);
    });
  });

  it('the fetch rule no longer sends an author to an exported fetch', async () => {
    const [message] = await flagged('apps/portal/src/features/fixture.tsx', "fetch('/x');");
    expect(message).toMatch(FETCH);
    expect(message).not.toMatch(/browserFetch/);
  });
});
