import { spawnSync } from 'node:child_process';
import { lstat, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LAUNCHER_PROTOCOL,
  MAX_RELEASE_BYTES,
  nodeVersionAtLeast,
  readUnsignedRelease,
  type ReleaseFile,
} from '@tinnox/player-supervisor/update/release';
import {
  readReleaseConfig,
  RELEASE_CONFIG_PATH,
} from '@tinnox/player-supervisor/update/release-config';
import { STATE_READS, STATE_WRITES } from '@tinnox/player-supervisor/update/state-level';
import { checkFactoryTree } from '@tinnox/player-supervisor/update/tree-check';
import {
  API_ORIGIN_RULE,
  assembleRelease,
  buildInfoPath,
  buildRecordOf,
  isLoopbackHost,
  RELEASE_META_NAME,
  REPO_ROOT,
  SUPERVISOR_ESBUILD_FLAGS,
  withReleaseMeta,
} from './build.ts';
import { sha256Hex } from './common.ts';
import {
  buildInputs,
  builtTree,
  FILE_BASE,
  ORIGIN,
  PLAYER_FILES,
  playerPage,
  temporaryDir,
} from './release-tool.test-support.ts';
import { checkLimits, IMAGE_NODE, imageNodeBuiltins, importProblems } from './tree.ts';

const exists = (path: string) =>
  lstat(path).then(
    () => true,
    () => false,
  );

describe('assembleRelease', () => {
  it('writes the tree and an unsigned manifest the device reads', async () => {
    const built = await builtTree();
    const bytes = await readFile(join(built.dir, 'release.json'));
    const read = readUnsignedRelease(bytes);
    if (!read.ok) throw new Error(read.reason);
    const { manifest } = read;
    expect(manifest).toMatchObject({
      product: 'player-device-linux',
      environment: ORIGIN,
      sequence: 7,
      version: '0.5.0',
      issuedAt: '2026-12-10T03:00:00Z',
      minSequence: 3,
      state: { reads: [...STATE_READS], writes: STATE_WRITES },
      requires: { node: IMAGE_NODE, launcher: LAUNCHER_PROTOCOL },
    });
    expect(manifest.files.map((file) => file.path)).toEqual([
      'bundle/assets/app.js',
      'bundle/assets/fonts/body.woff2',
      'bundle/index.html',
      'supervisor/main.js',
      'supervisor/package.json',
      'supervisor/release-config.json',
    ]);
    expect(manifest.totalBytes).toBe(manifest.files.reduce((sum, file) => sum + file.bytes, 0));
    expect(built).toMatchObject({ files: 6, totalBytes: manifest.totalBytes, fileBase: FILE_BASE });
    // The file host is in the tree, so the manifest lists it and a signature covers it.
    expect(readReleaseConfig(await readFile(join(built.dir, RELEASE_CONFIG_PATH)))).toBe(FILE_BASE);
    expect(read.manifestHash).toBe(built.manifestHash);
    // The page names its release before its <title>, and the manifest lists the page with it.
    const page = await readFile(join(built.dir, 'bundle/index.html'), 'utf8');
    expect(page).toBe(
      (PLAYER_FILES['index.html'] ?? '').replace(
        '<title>',
        '<meta name="tinnox-release" content="7" /><title>',
      ),
    );
    expect(manifest.files.find((file) => file.path === 'bundle/index.html')?.bytes).toBe(
      Buffer.byteLength(page),
    );
    expect(await readFile(join(built.dir, 'supervisor/package.json'), 'utf8')).toBe(
      '{"type":"module"}\n',
    );
    // Line 2 starts with the fields of section 3.1, in order, and the envelope has no signature.
    const [envelope, body] = bytes.toString('utf8').split('\n');
    expect(JSON.parse(envelope ?? '')).toMatchObject({ signatures: [] });
    expect(body).toMatch(/^\{"format":"tinnox-player-release","formatVersion":1,"critical":\[\],/);
    expect((await checkFactoryTree(built.dir)).ok).toBe(true);
  });

  it('refuses a directory that exists', async () => {
    const inputs = await buildInputs();
    const input = {
      ...inputs,
      environment: ORIGIN,
      fileBase: FILE_BASE,
      sequence: 1,
      version: '1',
      minSequence: 0,
    };
    await assembleRelease(input);
    await expect(assembleRelease(input)).rejects.toThrow(/exists; give a new directory/);
  });

  it('refuses a manifest longer than the release key in AWS KMS signs, and removes what it wrote', async () => {
    const asset = (count: number) =>
      Object.fromEntries(
        Array.from({ length: count }, (_, index) => [
          `assets/chunk-${String(index).padStart(3, '0')}.js`,
          `export const n = ${index};\n`,
        ]),
      );
    const input = (player: Record<string, string>) =>
      buildInputs(player).then((inputs) => ({
        ...inputs,
        environment: ORIGIN,
        fileBase: FILE_BASE,
        sequence: 1,
        version: '1',
        minSequence: 0,
      }));
    // Each listed file takes about 120 bytes of the 4096: some tens fit, as many again do not.
    await assembleRelease(await input({ ...PLAYER_FILES, ...asset(20) }));
    const long = await input({ ...PLAYER_FILES, ...asset(40) });
    await expect(assembleRelease(long)).rejects.toThrow(
      /signed message of \d+ bytes; the release key in AWS KMS signs at most 4096 \(46 files/,
    );
    expect(await exists(long.outDir)).toBe(false);
  });

  it('refuses a link in the player build, and removes what it wrote', async () => {
    const inputs = await buildInputs();
    await symlink('/etc/hosts', join(inputs.playerDir, 'hosts'));
    await expect(
      assembleRelease({
        ...inputs,
        environment: ORIGIN,
        fileBase: FILE_BASE,
        sequence: 1,
        version: '1',
        minSequence: 0,
      }),
    ).rejects.toThrow('bundle/hosts is a link or a special file');
    expect(await exists(inputs.outDir)).toBe(false);
  });

  it('refuses a name the path rule refuses, naming the rule', async () => {
    const inputs = await buildInputs({ ...PLAYER_FILES, 'assets/.vite': 'x' });
    await expect(
      assembleRelease({
        ...inputs,
        environment: ORIGIN,
        fileBase: FILE_BASE,
        sequence: 1,
        version: '1',
        minSequence: 0,
      }),
    ).rejects.toThrow(/bundle\/assets\/\.vite breaks the path rule/);
  });

  it('refuses a player page that already names a release, or has no single title, and removes what it wrote', async () => {
    const page = PLAYER_FILES['index.html'] ?? '';
    for (const [given, refusal] of [
      [withReleaseMeta(page, 3), /already holds tinnox-release/],
      [page.replace('<title>player</title>', ''), /no single <title>/],
      [page.replace('</title>', '</title><title>again</title>'), /no single <title>/],
    ] as const) {
      const inputs = await buildInputs({ ...PLAYER_FILES, 'index.html': given });
      await expect(
        assembleRelease({
          ...inputs,
          environment: ORIGIN,
          fileBase: FILE_BASE,
          sequence: 1,
          version: '1',
          minSequence: 0,
        }),
      ).rejects.toThrow(refusal);
      expect(await exists(inputs.outDir)).toBe(false);
    }
  });

  it('never writes the sequence through a link in place of the page', async () => {
    const inputs = await buildInputs();
    const outside = join(dirname(inputs.playerDir), 'outside.html');
    await writeFile(outside, PLAYER_FILES['index.html'] ?? '');
    await rm(join(inputs.playerDir, 'index.html'));
    await symlink(outside, join(inputs.playerDir, 'index.html'));
    await expect(
      assembleRelease({
        ...inputs,
        environment: ORIGIN,
        fileBase: FILE_BASE,
        sequence: 1,
        version: '1',
        minSequence: 0,
      }),
    ).rejects.toThrow(/bundle\/index\.html is not a file/);
    expect(await readFile(outside, 'utf8')).toBe(PLAYER_FILES['index.html']);
  });

  it('writes the meta element by the name the page reads', async () => {
    // The page's name is in @tinnox/player-state/update-route, which this tool may not import.
    const route = await readFile(
      join(REPO_ROOT, 'packages/player-state/src/update-route.ts'),
      'utf8',
    );
    expect(route).toContain(`export const RELEASE_META_NAME = '${RELEASE_META_NAME}';`);
    expect(withReleaseMeta('<!doctype html><title>t</title>', 13)).toBe(
      `<!doctype html><meta name="${RELEASE_META_NAME}" content="13" /><title>t</title>`,
    );
  });

  it('refuses a player built for another origin, or with no connect-src, as build-device-app.sh does', async () => {
    for (const page of [
      playerPage('https://other.example.test'),
      '<!doctype html><title>x</title>',
    ]) {
      const inputs = await buildInputs({ ...PLAYER_FILES, 'index.html': page });
      await expect(
        assembleRelease({
          ...inputs,
          environment: ORIGIN,
          fileBase: FILE_BASE,
          sequence: 1,
          version: '1',
          minSequence: 0,
        }),
      ).rejects.toThrow(
        `the player's Content-Security-Policy does not allow exactly 'self' and ${ORIGIN} to connect`,
      );
      expect(await exists(inputs.outDir)).toBe(false);
    }
    // The origin is a literal: a dot in it is not "any character".
    const inputs = await buildInputs({
      ...PLAYER_FILES,
      'index.html': playerPage('https://apiXexample.test'),
    });
    await expect(
      assembleRelease({
        ...inputs,
        environment: 'https://api.example.test',
        fileBase: FILE_BASE,
        sequence: 1,
        version: '1',
        minSequence: 0,
      }),
    ).rejects.toThrow(/Content-Security-Policy/);
  });

  it('writes BUILD-INFO beside the tree, not in it, with the sequence and manifest hash', async () => {
    const inputs = await buildInputs();
    const record = join(dirname(inputs.playerDir), 'BUILD-INFO');
    // build-device-app.sh's record ends in the files as that script named them; the release
    // holds them under other names, so the copy stops before them.
    await writeFile(
      record,
      'commit: abc\napi_origin: x\nfiles:\n0000  player/index.html\n0000  supervisor/supervisor.mjs\n',
    );
    const built = await assembleRelease({
      ...inputs,
      environment: ORIGIN,
      fileBase: FILE_BASE,
      sequence: 4,
      version: '1',
      minSequence: 2,
      buildInfoFile: record,
    });
    expect(buildInfoPath(built.dir)).toBe(`${built.dir}.BUILD-INFO`);
    expect(await readFile(buildInfoPath(built.dir), 'utf8')).toBe(
      `commit: abc\napi_origin: x\nrelease: sequence 4, manifest ${built.manifestHash}\n`,
    );
    expect(buildRecordOf('commit: abc')).toBe('commit: abc\n');
    expect(buildRecordOf('commit: abc\n')).toBe('commit: abc\n');
    expect(buildRecordOf('files:\nx\n')).toBe('');
    expect(await exists(join(built.dir, 'BUILD-INFO'))).toBe(false);
    expect((await checkFactoryTree(built.dir)).ok).toBe(true);
  });

  it('writes the file host in its one form, and refuses one that is not a base URL', async () => {
    // A test host on loopback, for an API on loopback.
    const loopbackOrigin = 'https://localhost:8443';
    const inputs = await buildInputs({
      ...PLAYER_FILES,
      'index.html': playerPage(loopbackOrigin),
    });
    const built = await assembleRelease({
      ...inputs,
      environment: loopbackOrigin,
      fileBase: 'http://127.0.0.1:9000/host/',
      sequence: 1,
      version: '1',
      minSequence: 0,
    });
    expect(built.fileBase).toBe('http://127.0.0.1:9000/host');
    expect(await readFile(join(built.dir, RELEASE_CONFIG_PATH), 'utf8')).toBe(
      '{"fileBase":"http://127.0.0.1:9000/host"}\n',
    );
    for (const fileBase of [
      'http://files.example.test',
      'https://files.example.test/?x=1',
      'https://files.example.test/#a',
      'https://user@files.example.test',
      '',
    ]) {
      const other = await buildInputs();
      await expect(
        assembleRelease({
          ...other,
          environment: ORIGIN,
          fileBase,
          sequence: 1,
          version: '1',
          minSequence: 0,
        }),
      ).rejects.toThrow(`the file host must be https://<host>[:port][/path]`);
      expect(await exists(other.outDir)).toBe(false);
    }
  });

  it('refuses an http or loopback file host in a release for an API that is not on loopback', async () => {
    for (const fileBase of [
      'http://127.0.0.1:9000/host',
      'http://localhost:9000',
      'http://[::1]:9000',
      'https://127.0.0.1/host',
      'https://127.0.0.2',
      'https://localhost/host',
      'https://files.localhost',
    ]) {
      const inputs = await buildInputs();
      await expect(
        assembleRelease({
          ...inputs,
          environment: ORIGIN,
          fileBase,
          sequence: 1,
          version: '1',
          minSequence: 0,
        }),
      ).rejects.toThrow('which only a release for a loopback API origin may use');
      expect(await exists(inputs.outDir)).toBe(false);
    }
    expect(isLoopbackHost('files.example.test')).toBe(false);
    expect(isLoopbackHost('127.example.test')).toBe(false);
  });

  it('refuses a file host on a port the device cannot reach', async () => {
    // The image's firewall lets the supervisor send to 443 and the API's port (README.md 16.5).
    const attempt = async (environment: string, fileBase: string) => {
      const inputs = await buildInputs({ ...PLAYER_FILES, 'index.html': playerPage(environment) });
      return assembleRelease({
        ...inputs,
        environment,
        fileBase,
        sequence: 1,
        version: '1',
        minSequence: 0,
      });
    };
    await expect(attempt(ORIGIN, 'https://files.example.test:8443/player')).rejects.toThrow(
      "is on port 8443; the device's firewall lets the supervisor reach port 443 and the API's port (443) only",
    );
    await expect(attempt(ORIGIN, 'https://files.example.test:80')).rejects.toThrow('is on port 80');
    const apiOnPort = 'https://api.example.test:8443';
    await expect(attempt(apiOnPort, 'https://files.example.test:9443')).rejects.toThrow(
      "the API's port (8443) only",
    );
    // 443 by name or by default, and the API's own port, are reached.
    for (const [environment, fileBase] of [
      [ORIGIN, 'https://files.example.test:443/player'],
      [apiOnPort, 'https://files.example.test:8443'],
      [apiOnPort, 'https://files.example.test'],
    ] as const) {
      expect((await attempt(environment, fileBase)).files).toBe(6);
    }
  });

  it('refuses a supervisor that imports a package', async () => {
    const inputs = await buildInputs(PLAYER_FILES, 'import { z } from "zod";\nexport { z };\n');
    await expect(
      assembleRelease({
        ...inputs,
        environment: ORIGIN,
        fileBase: FILE_BASE,
        sequence: 1,
        version: '1',
        minSequence: 0,
      }),
    ).rejects.toThrow(
      "supervisor/main.js:1: import 'zod' is neither a node: built-in nor a file of supervisor/",
    );
  });

  it.each([
    [{ environment: 'http://api.example.test' }, /must be https/],
    [{ environment: 'https://api.example.test/v1' }, /no path/],
    [{ sequence: 0 }, /sequence must be/],
    [{ minSequence: 8 }, /minimum sequence/],
    [{ version: 'not a version' }, /breaks the format \(manifest\)/],
    // A device on Node 20.19 would start a supervisor built and checked for the image's Node.
    [{ node: '20.19' }, /--node 20\.19 is below Node 24\.23, which the supervisor is built and/],
    [{ node: '24.22' }, /--node 24\.22 is below Node 24\.23/],
  ])('refuses %o', async (change, message) => {
    const inputs = await buildInputs();
    await expect(
      assembleRelease({
        ...inputs,
        environment: ORIGIN,
        fileBase: FILE_BASE,
        sequence: 7,
        version: '1',
        minSequence: 0,
        ...change,
      }),
    ).rejects.toThrow(message);
  });
});

describe('checkLimits', () => {
  const file = (path: string, bytes = 1): ReleaseFile => ({
    path,
    bytes,
    sha256: sha256Hex(Buffer.from(path)),
  });
  const required = [file('supervisor/main.js'), file('supervisor/package.json')];

  it('passes 200 files and 64 MiB', () => {
    const files = [
      ...required,
      ...Array.from({ length: 198 }, (_, index) => file(`bundle/${index}.js`)),
    ];
    expect(() => checkLimits(files)).not.toThrow();
    expect(() => checkLimits([...required, file('bundle/a', MAX_RELEASE_BYTES - 2)])).not.toThrow();
  });

  it('refuses 201 files, naming the limit', () => {
    const files = [
      ...required,
      ...Array.from({ length: 199 }, (_, index) => file(`bundle/${index}.js`)),
    ];
    expect(() => checkLimits(files)).toThrow(
      'the release holds 201 files; the limit is 200 (MAX_RELEASE_FILES)',
    );
  });

  it('refuses a byte over 64 MiB, naming the limit', () => {
    expect(() => checkLimits([...required, file('bundle/a', MAX_RELEASE_BYTES - 1)])).toThrow(
      `the release holds ${MAX_RELEASE_BYTES + 1} bytes; the limit is ${MAX_RELEASE_BYTES}`,
    );
  });

  it('refuses paths that differ only in case, a file that is a directory, a missing entry', () => {
    expect(() => checkLimits([...required, file('bundle/A.js'), file('bundle/a.js')])).toThrow(
      /differ only in case/,
    );
    expect(() => checkLimits([...required, file('bundle/a'), file('bundle/a/b')])).toThrow(
      /both a file and a directory/,
    );
    expect(() => checkLimits([file('supervisor/main.js')])).toThrow(
      'the release has no supervisor/package.json',
    );
  });
});

describe('importProblems', () => {
  const files = new Set(['supervisor/main.js', 'supervisor/chunk.js']);
  const problems = (text: string) => importProblems('supervisor/main.js', text, files);

  it('passes node: built-ins and the files of supervisor/', () => {
    expect(
      problems(
        [
          'import { readFile } from "node:fs/promises";',
          'import "./chunk.js";',
          'export { x } from "./chunk.js";',
          'const later = () => import("node:crypto");',
          '// a comment that says import("zod") and require("zod")',
          'const text = "require(\\"zod\\")";',
        ].join('\n'),
      ),
    ).toEqual([]);
  });

  it.each([
    ['import x from "zod";', "import 'zod' is neither a node: built-in"],
    ['import fs from "fs";', "import 'fs' is neither a node: built-in"],
    ['export * from "@tinnox/contracts";', "export from '@tinnox/contracts' is neither"],
    [
      'import x from "node:nothing";',
      `import 'node:nothing' is not a built-in of Node ${IMAGE_NODE}`,
    ],
    [
      'import { connect } from "node:quic";',
      `import 'node:quic' is not a built-in of Node ${IMAGE_NODE}`,
    ],
    ['import { DatabaseSync } from "node:sqlite";', null],
    ['import { createRequire } from "node:module";', "import 'node:module' is refused"],
    ['import vm from "node:vm";', "import 'node:vm' is refused"],
    ['process.getBuiltinModule("node:module");', "'getBuiltinModule' is refused"],
    ['const { getBuiltinModule: load } = process;', "'getBuiltinModule' is refused"],
    ['process["getBuiltinModule"]("node:fs");', "'getBuiltinModule' is refused"],
    ['eval("1");', "'eval' is refused"],
    ['(0, eval)("1");', "'eval' is refused"],
    ['new Function("return 1");', 'Function() makes code from a string'],
    ['Function("return 1")();', 'Function() makes code from a string'],
    ['globalThis.Function("return 1");', 'Function() makes code from a string'],
    ['new Worker("./w.js");', "'Worker' is refused"],
    ['import { fork } from "node:child_process";', "'fork' is refused"],
    ['process.dlopen(module, "/x.node");', "'dlopen' is refused"],
    ['const load = require; load("zod");', "'require' is used other than as a direct call"],
    ['(0, __require)("zod");', "'__require' is used other than as a direct call"],
    ['import x from "../outside.js";', "import '../outside.js' is not a file of supervisor/"],
    ['import x from "./missing.js";', "import './missing.js' is not a file of supervisor/"],
    ['const m = await import(name);', 'import() of a name that is not a string literal'],
    ['const m = require("node:fs");', null],
    ['const m = require("zod");', "require() 'zod' is neither"],
    ['const m = __require(name);', '__require() of a name that is not a string literal'],
  ])('%s', (text, problem) => {
    expect(problems(`\n${text}`)).toEqual(
      problem === null ? [] : [expect.stringContaining(`supervisor/main.js:2: ${problem}`)],
    );
  });

  it("takes the API origin by build-device-app.sh's own rule", async () => {
    const script = await readFile(
      join(REPO_ROOT, 'infra/player-image/build-device-app.sh'),
      'utf8',
    );
    const rule = /grep -Eqx '([^']+)'/.exec(script)?.[1];
    expect(rule).toBeDefined();
    expect(API_ORIGIN_RULE.source).toBe(`^${(rule ?? '').replaceAll('/', '\\/')}$`);
  });

  it("names the image's Node once: the built-ins, the esbuild target and requires.node follow it", () => {
    expect(SUPERVISOR_ESBUILD_FLAGS).toContain(`--target=node${IMAGE_NODE}`);
    expect(imageNodeBuiltins().has('node:fs')).toBe(true);
    // A new Node for the image needs its own list of built-ins: the old list is not reused.
    expect(() => imageNodeBuiltins('22.18')).toThrow(
      `the list of Node built-ins is for Node ${IMAGE_NODE}, and the image's Node is 22.18`,
    );
  });

  it("builds for a Node the image build's pin runs: in its major, at most its version", async () => {
    const pin = await readFile(
      join(REPO_ROOT, 'infra/player-image/recipe/layer/tinnox-supervisor.d/node.pin'),
      'utf8',
    );
    const version = /^version=(\d+\.\d+\.\d+)$/m.exec(pin)?.[1] ?? '';
    expect(version).not.toBe('');
    expect(version.split('.')[0]).toBe(IMAGE_NODE.split('.')[0]);
    expect(nodeVersionAtLeast(version, IMAGE_NODE)).toBe(true);
  });

  it("passes the real supervisor, built with build-device-app.sh's esbuild options", async () => {
    const script = await readFile(
      join(REPO_ROOT, 'infra/player-image/build-device-app.sh'),
      'utf8',
    );
    // The options are the script's: a change there must be made here too.
    expect(script.replace(/\s*\\\n\s*/g, ' ')).toContain(SUPERVISOR_ESBUILD_FLAGS.join(' '));
    const outfile = join(await temporaryDir(), 'main.js');
    const run = spawnSync(
      join(REPO_ROOT, 'node_modules/.bin/esbuild'),
      ['apps/player-supervisor/src/main.ts', ...SUPERVISOR_ESBUILD_FLAGS, `--outfile=${outfile}`],
      { cwd: REPO_ROOT, encoding: 'utf8' },
    );
    expect(run.status, run.stderr).toBe(0);
    const text = await readFile(outfile, 'utf8');
    expect(importProblems('supervisor/main.js', text, new Set(['supervisor/main.js']))).toEqual([]);
  });
});
