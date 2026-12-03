import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './env.ts';
import { listOf, mapOf, parseWorkflowYaml } from './workflow-yaml.ts';

const parse = (...lines: string[]): unknown => parseWorkflowYaml(lines.join('\n'));

describe('parseWorkflowYaml (step 36)', () => {
  it('reads block mappings and sequences, at the key or deeper, with comments', () => {
    expect(
      parse(
        '# a workflow',
        'name: CI',
        'on:',
        '  workflow_dispatch:',
        '  push:',
        "    branches: ['**'] # every branch",
        'jobs:',
        '  a:',
        '    steps:',
        '    - run: one',
        '      name: first',
        '',
        '    -   uses: x@0',
        '        with:',
        '          k: v',
        '    after: here',
        '  b:',
        '    needs: [a, "c d"]',
        '    strategy:',
        '      matrix:',
        '        copy: [1, 2, 3,]',
        '    permissions: {}',
        "    env: { CI: 'true', N: 1 }",
        '    list:',
        '      - - nested',
        '      -',
        '        plain',
      ),
    ).toEqual({
      name: 'CI',
      on: { workflow_dispatch: null, push: { branches: ['**'] } },
      jobs: {
        a: {
          steps: [
            { run: 'one', name: 'first' },
            { uses: 'x@0', with: { k: 'v' } },
          ],
          after: 'here',
        },
        b: {
          needs: ['a', 'c d'],
          strategy: { matrix: { copy: ['1', '2', '3'] } },
          permissions: {},
          env: { CI: 'true', N: '1' },
          list: [['nested'], 'plain'],
        },
      },
    });
  });

  it('reads quoted scalars, keeps every scalar a string, and reads empty, ~ and null as null', () => {
    expect(
      parse(
        "a: 'it''s # not a comment'",
        'b: "tab\\there \\"quoted\\""',
        'c: false',
        'd: ~',
        'e: null',
        'f:',
        "g: ${{ github.event_name == 'schedule' }} # a comment",
        "'h i': x",
        'url: https://example.test/a#b',
      ),
    ).toEqual({
      a: "it's # not a comment",
      b: 'tab\there "quoted"',
      c: 'false',
      d: null,
      e: null,
      f: null,
      g: "${{ github.event_name == 'schedule' }}",
      'h i': 'x',
      url: 'https://example.test/a#b',
    });
  });

  it('reads literal and folded blocks with their chomping, in a mapping and a sequence', () => {
    expect(
      parse(
        'keep: |',
        '  one',
        '    indented # kept',
        '',
        '  two',
        'strip: |-',
        '  one',
        'fold: >',
        '  a',
        '  b',
        '',
        '  c',
        'all: |+',
        '  x',
        '',
        'list:',
        '  - |',
        '    in a list',
        '  - >-',
        '    folded',
        '    too',
      ),
    ).toEqual({
      keep: 'one\n  indented # kept\n\ntwo\n',
      strip: 'one',
      fold: 'a b\nc\n',
      all: 'x\n\n',
      list: ['in a list\n', 'folded too'],
    });
  });

  it('folds blank lines in a > block as YAML does: k blank lines are k breaks', () => {
    // Each expected value is what PyYAML 6 reads from the same text.
    expect(
      parse(
        'one: >',
        '  a',
        '',
        '  b',
        'two: >',
        '  a',
        '',
        '',
        '  b',
        'lead: >',
        '',
        '  x',
        '  y',
        'strip: >-',
        '  x',
        '',
        '  y',
        '',
      ),
    ).toEqual({ one: 'a\nb\n', two: 'a\n\nb\n', lead: '\nx y\n', strip: 'x\ny' });
  });

  it('refuses what it cannot read, naming the line and the form to use instead', () => {
    const refusal = (...lines: string[]): string => {
      try {
        parse(...lines);
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
      return 'read';
    };
    expect(refusal('a: &anchor x')).toMatch(/^line 1: "&anchor x" uses an anchor, alias, tag/);
    expect(refusal('a: x', 'b: *alias')).toMatch(/^line 2: .*anchor, alias, tag/);
    expect(refusal('a: !tag x')).toMatch(/anchor, alias, tag/);
    expect(refusal('a:', '\tb: x')).toMatch(/^line 2: a tab in the indentation/);
    expect(refusal('a: 1', 'a: 2')).toMatch(/^line 2: the key "a" twice/);
    expect(refusal('a: [x, [y]]')).toMatch(/a flow collection inside another/);
    expect(refusal("a: 'open")).toMatch(/a quoted value that does not end on its line/);
    expect(refusal('a: x', '  y')).toMatch(/^line 2: "y" is indented under a value/);
    expect(refusal('list:', '  - one', '      two')).toMatch(
      /continues a scalar over more than one/,
    );
    expect(refusal('a: [x, y')).toMatch(/a flow collection that does not end on its line/);
    expect(refusal('a: x', 'just text')).toMatch(/cannot read "just text"|outside the document/);
    expect(refusal('a: x')).toBe('read');
    expect(refusal('a: x', 'b')).toContain(
      'scripts/lib/workflow-yaml.ts reads block mappings and sequences',
    );
  });

  it('refuses the four forms it would otherwise misread silently (CI-6)', () => {
    const refusal = (...lines: string[]): string => {
      try {
        return `read ${JSON.stringify(parse(...lines))}`;
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    };
    // (1) A double-quoted escape YAML reads otherwise: \u0041 is "A", not "u0041".
    expect(refusal('a: "\\u0041"')).toMatch(/^line 1: the escape \\u in "\\u0041"/);
    expect(refusal('a: "\\x41"')).toMatch(/the escape \\x/);
    expect(refusal('a: "\\e"')).toMatch(/the escape \\e/);
    // The escapes it reads as YAML does stay read.
    expect(refusal('a: "\\n\\t\\\\\\""')).toBe(`read ${JSON.stringify({ a: '\n\t\\"' })}`);
    // (2) A more-indented line in a folded block, whose line breaks YAML keeps.
    expect(refusal('a: >', '  one', '    two', '  three')).toMatch(
      /^line 3: a more-indented line in a folded \(>\) block; use a literal \(\|\) block/,
    );
    expect(refusal('a: |', '  one', '    two')).toBe(
      `read ${JSON.stringify({ a: 'one\n  two\n' })}`,
    );
    // (3) An indentation digit, which the reader would ignore.
    expect(refusal('a: |2', '    one')).toMatch(/^line 1: the indentation digit of "\|2"/);
    expect(refusal('list:', '  - >-1', '    x')).toMatch(/the indentation digit of ">-1"/);
    // (4) " #" between quotes that open inside a plain value: YAML ends the value there.
    expect(refusal("run: echo 'a #b'")).toMatch(
      /^line 1: " #" inside quotes in the plain value "echo 'a #b'", where YAML starts a comment/,
    );
    expect(refusal("run: 'echo a #b'")).toBe(`read ${JSON.stringify({ run: 'echo a #b' })}`);
    expect(refusal("run: echo 'a b' # a comment")).toBe(
      `read ${JSON.stringify({ run: "echo 'a b'" })}`,
    );
  });

  it('reads every workflow of the repository', () => {
    // Every file of the folder, so a new workflow is read without being listed here.
    const names = readdirSync(join(repoRoot, '.github', 'workflows')).filter((name) =>
      /\.ya?ml$/.test(name),
    );
    expect(names).toContain('ci.yml');
    for (const name of names) {
      const workflow = mapOf(
        parseWorkflowYaml(readFileSync(join(repoRoot, '.github', 'workflows', name), 'utf8')),
      );
      expect(Object.keys(mapOf(workflow['jobs'])).length, name).toBeGreaterThan(0);
      for (const job of Object.values(mapOf(workflow['jobs']))) {
        expect(listOf(mapOf(job)['steps']).length, name).toBeGreaterThan(0);
      }
    }
  });
});
