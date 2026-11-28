import { readFileSync } from 'node:fs';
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
      fold: 'a b\n\nc\n',
      all: 'x\n\n',
      list: ['in a list\n', 'folded too'],
    });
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

  it('reads every workflow of the repository', () => {
    for (const name of ['ci.yml', 'deploy.yml', 'e2e.yml']) {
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
