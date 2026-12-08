// The launcher and the image check bundled for the device image (image.ts): the stricter import
// check, and the real bundles, built by esbuild and started on this Node.
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { IMAGE_PRODUCT } from './build.ts';
import { bundleImportProblems, buildImageCheck, buildLauncher } from './image.ts';
import {
  builtTree,
  IMAGE_NODE_VERSION,
  newKey,
  ORIGIN,
  temporaryDir,
  trustFor,
} from './release-tool.test-support.ts';

describe("the image bundles' import check", () => {
  it("takes the image Node's built-ins, spawn and request by name, and a method named fork", () => {
    const text = [
      'import { spawn } from "node:child_process";',
      'import { request, get } from "node:http";',
      'import { readFile } from "node:fs/promises";',
      'class Draft { fork() { return new Draft(); } }',
      'export const run = () => [spawn, request, get, readFile, new Draft().fork()];',
    ].join('\n');
    expect(bundleImportProblems('launcher.mjs', text)).toEqual([]);
  });

  it.each([
    ['a file of its own', 'import { x } from "./x.mjs";'],
    ['a package', 'import { z } from "zod";'],
    ['a built-in the image Node does not list', 'import { connect } from "node:quic";'],
    ['node:vm', 'import vm from "node:vm";'],
    ['fork by name', 'import { fork } from "node:child_process";'],
    ['execFile', 'import { execFile } from "node:child_process";'],
    ['child_process as a namespace', 'import * as cp from "node:child_process";\ncp.spawn("x");'],
    ['child_process by default', 'import cp from "node:child_process";'],
    ['http.createServer', 'import { createServer } from "node:http";'],
    ['require', 'const fs = require("node:fs");\nconst z = require("zod");'],
    ['a computed import', 'const name = "zod";\nawait import(name);'],
    ['eval', 'eval("1");'],
  ])('refuses %s', (_, text) => {
    expect(bundleImportProblems('launcher.mjs', text)).not.toEqual([]);
  });

  // child_process and http reached other than by an import of names: each form gives the whole
  // module.
  it.each([
    ['import() of child_process', 'const { fork } = await import("node:child_process");'],
    [
      'import() of child_process, nested',
      'async function f() { return (await import("node:child_process")).spawn; }',
    ],
    ['import() of http', 'const http = await import("node:http");\nhttp.createServer();'],
    ['require() of child_process', 'const cp = require("node:child_process");'],
    ['export-from of fork', 'export { fork } from "node:child_process";'],
    ['export-from of createServer', 'export { createServer as s } from "node:http";'],
    ['export * from child_process', 'export * from "node:child_process";'],
    ['export * as from http', 'export * as http from "node:http";'],
  ])('refuses %s', (_, text) => {
    expect(bundleImportProblems('launcher.mjs', text).join('\n')).toMatch(
      /'node:(child_process|http)' may give/,
    );
  });

  it('takes an export-from of the names it allows, and keeps refusing fork once one is not', () => {
    expect(
      bundleImportProblems('launcher.mjs', 'export { spawn } from "node:child_process";'),
    ).toEqual([]);
    const text =
      'import { spawn } from "node:child_process";\nconst cp = await import("node:child_process");\ncp.fork;';
    expect(bundleImportProblems('launcher.mjs', text).join('\n')).toMatch(/'fork' is refused/);
  });

  it('refuses the name fork when child_process is not given by name only', () => {
    const text = 'import * as cp from "node:child_process";\nconst f = cp["fo" + "rk"];\nf.fork;';
    expect(bundleImportProblems('launcher.mjs', text).join('\n')).toMatch(/'fork' is refused/);
  });
});

describe('the bundles', () => {
  it('bundle the launcher into one file that starts on this Node and refuses an empty configuration', async () => {
    const dir = await temporaryDir();
    const file = await buildLauncher(join(dir, 'launcher.mjs'));
    expect(bundleImportProblems('launcher.mjs', await readFile(file, 'utf8'))).toEqual([]);
    const run = spawnSync(process.execPath, [file], { env: {}, encoding: 'utf8' });
    expect(run.status).toBe(1);
    expect(run.stdout).toContain('"event":"start_refused"');
    await expect(buildLauncher(file)).rejects.toThrow(/exists; give a new file/);
    await expect(buildLauncher(join(dir, 'none', 'launcher.mjs'))).rejects.toThrow(
      /is not a directory/,
    );
  });

  it('bundle the image check into one file that judges an image as the source does', async () => {
    const dir = await temporaryDir();
    const file = await buildImageCheck(join(dir, 'image-check.mjs'));
    const trust = join(dir, 'trust');
    await mkdir(trust);
    const files = trustFor([newKey()]);
    await writeFile(join(trust, 'roots.json'), files.roots);
    await writeFile(join(trust, 'keyset.json'), files.keySet);
    const factory = await builtTree();
    const run = (variant: string, product = IMAGE_PRODUCT) =>
      spawnSync(
        process.execPath,
        [file, trust, factory.dir, product, ORIGIN, variant, 'n', IMAGE_NODE_VERSION],
        { env: {}, encoding: 'utf8' },
      );
    const passed = run('field');
    expect(passed.status, passed.stderr).toBe(0);
    expect(passed.stdout.trim().split('\n').at(-1)).toBe('image-check: ok');
    const refused = run('field', 'player-other');
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain(
      'image-check: refused: the factory release is for the product',
    );
  });
});
