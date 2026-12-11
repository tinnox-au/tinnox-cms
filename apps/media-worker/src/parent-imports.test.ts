// The worker's parent loads no image library and no parser (CMS-17,
// docs/portal-v2/stage-c-documents.md section 5.2, "What the parent does"). Held here by
// reading: everything main.ts reaches through static imports is listed, and none of it may be
// a parser's module or import one. A dynamic import() or a require in those files would not
// be seen; there is none, and lint refuses both for the worker's network modules only.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = import.meta.dirname;
/** The modules that read what a customer sent. Only the job's child may load them. */
const PARSERS = ['child.ts', 'inspect.ts', 'document.ts', 'tool.ts', 'video.ts'];
/** What the parent may import from outside the worker. */
const PARENT_PACKAGES = /^(node:[a-z/_]+|@tinnox\/contracts|zod)$/;

function imports(file: string): string[] {
  const source = readFileSync(file, 'utf8');
  return [...source.matchAll(/^\s*(?:import|export)\s[^;]*?from\s+'([^']+)';/gms)]
    .map((match) => match[1] ?? '')
    .concat([...source.matchAll(/^\s*import\s+'([^']+)';/gm)].map((match) => match[1] ?? ''));
}

function reach(entry: string): { files: Set<string>; packages: Set<string> } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const queue = [entry];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (files.has(file)) continue;
    files.add(file);
    for (const specifier of imports(file)) {
      if (specifier.startsWith('.')) queue.push(join(dirname(file), specifier));
      else packages.add(specifier);
    }
  }
  return { files, packages };
}

describe('the worker’s parent process', () => {
  const parent = reach(join(SRC, 'main.ts'));
  const names = [...parent.files].map((file) => file.slice(SRC.length + 1)).sort();

  it('is these files and no parser among them', () => {
    expect(names).toEqual([
      'attempts.ts',
      'collect.ts',
      'confine.ts',
      'exchange-file.ts',
      'frames.ts',
      'main.ts',
      'selftest.ts',
      'worker.ts',
    ]);
    for (const parser of PARSERS) expect(names).not.toContain(parser);
  });

  it('imports no image library: only Node, the contracts and zod', () => {
    for (const name of parent.packages) expect(name).toMatch(PARENT_PACKAGES);
    expect([...parent.packages]).not.toContain('sharp');
    expect([...parent.packages]).not.toContain('file-type');
  });

  it('has no import() and no require, which this reading would not follow', () => {
    for (const file of parent.files) {
      const source = readFileSync(file, 'utf8');
      expect(source, file).not.toMatch(/\bimport\s*\(/);
      expect(source, file).not.toMatch(/\brequire\s*\(|createRequire|getBuiltinModule/);
    }
  });

  it('is told apart from the child, which does load the parsers', () => {
    const child = reach(join(SRC, 'child.ts'));
    expect([...child.packages]).toContain('sharp');
    expect([...child.packages]).toContain('file-type');
  });
});
