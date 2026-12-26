import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createVitest } from 'vitest/node';
import { repoRoot } from './env.ts';
import { INTEGRATION_PART_ONE, partSequencer } from './integration-parts.ts';

// Real Vitest instances over throwaway files: a cold start a busy runner can stretch past 5 s.
describe('partSequencer', { timeout: 30_000 }, () => {
  /**
   * Two projects in a temporary folder, "one" (one/a, one/b, one/c) and "two" (two/d to two/g),
   * the sequencer splitting "one" by `partOne`. Returns the files each `--shard` value runs, and
   * the errors of the runs: an error the sequencer throws, which Vitest 5.1.0 recorded as a run
   * error and 5.1.2 throws from start(). The command line exits 1 with it either way.
   */
  async function partsOf(
    shards: string[],
    partOne: readonly string[],
  ): Promise<{ parts: string[][]; errors: string[] }> {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'tinnox-parts-')));
    try {
      for (const file of ['one/a', 'one/b', 'one/c', 'two/d', 'two/e', 'two/f', 'two/g']) {
        mkdirSync(join(dir, file, '..'), { recursive: true });
        writeFileSync(join(dir, `${file}.test.js`), "test('runs', () => {});");
      }
      const parts: string[][] = [];
      const errors: string[] = [];
      for (const shard of shards) {
        const vitest = await createVitest(
          'test',
          {
            root: dir,
            config: false,
            watch: false,
            reporters: [],
            shard,
            sequence: { sequencer: partSequencer('one', partOne) },
            projects: [
              { test: { name: 'one', globals: true, include: ['one/*.test.js'] } },
              { test: { name: 'two', globals: true, include: ['two/*.test.js'] } },
            ],
          },
          {},
        );
        const message = (error: unknown): string =>
          error instanceof Error ? error.message : String(error);
        try {
          const { testModules } = await vitest.start();
          parts.push(testModules.map((module) => relative(dir, module.moduleId)).sort());
          errors.push(...vitest.state.getUnhandledErrors().map(message));
        } catch (error) {
          parts.push([]);
          errors.push(message(error));
        } finally {
          await vitest.close();
        }
      }
      return { parts, errors };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("gives part 1 the listed files of its project and part 2 the rest; another project's by Vitest's hash", async () => {
    const { parts, errors } = await partsOf(['1/2', '2/2'], ['one/b.test.js']);
    expect(errors).toEqual([]);
    const [first = [], second = []] = parts;
    expect(first.filter((file) => file.startsWith('one/'))).toEqual(['one/b.test.js']);
    expect(second.filter((file) => file.startsWith('one/'))).toEqual([
      'one/a.test.js',
      'one/c.test.js',
    ]);
    // The other project's files are all run, each in one part, two in each.
    const two = (files: string[]) => files.filter((file) => file.startsWith('two/'));
    expect([...two(first), ...two(second)].sort()).toEqual([
      'two/d.test.js',
      'two/e.test.js',
      'two/f.test.js',
      'two/g.test.js',
    ]);
    expect(two(first)).toHaveLength(2);
  });

  it('refuses any number of parts but two for its project', async () => {
    expect(await partsOf(['1/3'], ['one/b.test.js'])).toEqual({
      parts: [[]],
      errors: [
        '--shard=1/3: the one tests run in two parts, split by scripts/lib/integration-parts.ts; give --shard=1/2 or --shard=2/2',
      ],
    });
  });
});

describe('INTEGRATION_PART_ONE', { timeout: 30_000 }, () => {
  it('lists each file once, and only files the integration project runs', async () => {
    expect(new Set(INTEGRATION_PART_ONE).size).toBe(INTEGRATION_PART_ONE.length);
    const vitest = await createVitest(
      'test',
      {
        root: repoRoot,
        config: join(repoRoot, 'vitest.config.ts'),
        project: 'integration',
        watch: false,
        reporters: [],
      },
      {},
    );
    try {
      const project = vitest.projects.find((candidate) => candidate.name === 'integration');
      const { testFiles } = (await project?.globTestFiles()) ?? { testFiles: [] };
      const files = testFiles.map((file) => relative(repoRoot, file));
      // A renamed or deleted file would move its tests to part 2 without a word.
      expect(INTEGRATION_PART_ONE.filter((file) => !files.includes(file))).toEqual([]);
      // Part 2 keeps most files, so a new one needs no entry.
      expect(files.length).toBeGreaterThan(INTEGRATION_PART_ONE.length * 10);
    } finally {
      await vitest.close();
    }
  });
});
