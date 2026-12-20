// The integration tests run in two parts in CI (.github/workflows/ci.yml), split by run time
// rather than by Vitest's hash of each path. Part 1 runs the slowest files, listed below, which
// take about half the suite's time between them; part 2 runs every other file, so a new test
// file needs no entry. vitest.config.ts installs the sequencer, and `--shard=<1|2>/2` picks the
// part; the files of every other project are split by Vitest's own hash, as before.
//
// Chosen on 20 December 2026 from the times of two CI runs (PR 222 and PR 224): the five
// slowest files averaged 304 s and the other 98 files 314 s, where Vitest's hash split gave one
// part 390 s and 478 s on those runs. Part 2 grows as files are added: when the job summary's
// "Per blob" times drift far apart, move the slowest files of part 2 here.
import { relative } from 'node:path';
import { BaseSequencer, type TestSpecification } from 'vitest/node';

/** The integration project's files that part 1 runs, relative to the repository root. */
export const INTEGRATION_PART_ONE: readonly string[] = [
  // About 150 to 180 s alone: it backs up and restores whole databases.
  'tests/integration/backup-restore-check.test.ts',
  'apps/api/test/commit-outcome.integration.test.ts',
  'apps/api/test/playback-report.integration.test.ts',
  'tests/integration/media-worker-documents.test.ts',
  'packages/db/test/migrate.integration.test.ts',
];

/**
 * A sequencer whose `--shard=<index>/2` gives `project`'s files listed in `partOne` to part 1
 * and the rest of them to part 2; any other project's files are split by Vitest's own hash.
 * Any count but 2 is refused for `project`, so a third part cannot run nothing by mistake.
 */
export function partSequencer(project: string, partOne: readonly string[]): typeof BaseSequencer {
  return class PartSequencer extends BaseSequencer {
    override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
      const { root, shard } = this.ctx.config;
      const ours = files.filter((spec) => spec.project.name === project);
      const others = await super.shard(files.filter((spec) => spec.project.name !== project));
      if (ours.length === 0 || shard === undefined) return [...others, ...ours];
      if (shard.count !== 2) {
        throw new Error(
          `--shard=${String(shard.index)}/${String(shard.count)}: the ${project} tests run in two parts, split by scripts/lib/integration-parts.ts; give --shard=1/2 or --shard=2/2`,
        );
      }
      const inPartOne = (spec: TestSpecification): boolean =>
        partOne.includes(relative(root, spec.moduleId));
      return [...others, ...ours.filter((spec) => inPartOne(spec) === (shard.index === 1))];
    }
  };
}
