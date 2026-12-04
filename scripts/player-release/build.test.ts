import { spawnSync } from 'node:child_process';
import { lstat, readFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LAUNCHER_PROTOCOL,
  MAX_RELEASE_BYTES,
  readUnsignedRelease,
  type ReleaseFile,
} from '@tinnox/player-supervisor/update/release';
import { STATE_READS, STATE_WRITES } from '@tinnox/player-supervisor/update/state-level';
import { checkFactoryTree } from '@tinnox/player-supervisor/update/tree-check';
import { assembleRelease, REPO_ROOT, SUPERVISOR_ESBUILD_FLAGS } from './build.ts';
import { sha256Hex } from './common.ts';
import {
  buildInputs,
  builtTree,
  ORIGIN,
  PLAYER_FILES,
  temporaryDir,
} from './release-tool.test-support.ts';
import { checkLimits, importProblems } from './tree.ts';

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
      requires: { node: '20.19', launcher: LAUNCHER_PROTOCOL },
    });
    expect(manifest.files.map((file) => file.path)).toEqual([
      'bundle/assets/app.js',
      'bundle/assets/fonts/body.woff2',
      'bundle/index.html',
      'bundle/release-info.json',
      'supervisor/main.js',
      'supervisor/package.json',
    ]);
    expect(manifest.totalBytes).toBe(manifest.files.reduce((sum, file) => sum + file.bytes, 0));
    expect(built).toMatchObject({ files: 6, totalBytes: manifest.totalBytes });
    expect(read.manifestHash).toBe(built.manifestHash);
    expect(JSON.parse(await readFile(join(built.dir, 'bundle/release-info.json'), 'utf8'))).toEqual(
      { sequence: 7 },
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
    const input = { ...inputs, environment: ORIGIN, sequence: 1, version: '1' };
    await assembleRelease(input);
    await expect(assembleRelease(input)).rejects.toThrow(/exists; give a new directory/);
  });

  it('refuses a link in the player build, and removes what it wrote', async () => {
    const inputs = await buildInputs();
    await symlink('/etc/hosts', join(inputs.playerDir, 'hosts'));
    await expect(
      assembleRelease({ ...inputs, environment: ORIGIN, sequence: 1, version: '1' }),
    ).rejects.toThrow('bundle/hosts is a link or a special file');
    expect(await exists(inputs.outDir)).toBe(false);
  });

  it('refuses a name the path rule refuses, naming the rule', async () => {
    const inputs = await buildInputs({ ...PLAYER_FILES, 'assets/.vite': 'x' });
    await expect(
      assembleRelease({ ...inputs, environment: ORIGIN, sequence: 1, version: '1' }),
    ).rejects.toThrow(/bundle\/assets\/\.vite breaks the path rule/);
  });

  it('refuses a player build that already holds release-info.json', async () => {
    const inputs = await buildInputs({ ...PLAYER_FILES, 'release-info.json': '{}' });
    await expect(
      assembleRelease({ ...inputs, environment: ORIGIN, sequence: 1, version: '1' }),
    ).rejects.toThrow(/already holds bundle\/release-info\.json/);
  });

  it('refuses a supervisor that imports a package', async () => {
    const inputs = await buildInputs(PLAYER_FILES, 'import { z } from "zod";\nexport { z };\n');
    await expect(
      assembleRelease({ ...inputs, environment: ORIGIN, sequence: 1, version: '1' }),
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
  ])('refuses %o', async (change, message) => {
    const inputs = await buildInputs();
    await expect(
      assembleRelease({ ...inputs, environment: ORIGIN, sequence: 7, version: '1', ...change }),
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
    ['import x from "node:nothing";', "import 'node:nothing' is not a Node built-in"],
    ['import { createRequire } from "node:module";', "import 'node:module' is refused"],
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
