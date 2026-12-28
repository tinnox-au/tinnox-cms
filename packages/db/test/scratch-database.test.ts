import { describe, expect, it } from 'vitest';
import { leftScratchDatabases, scratchDatabase } from '../../../tests/support/scratch-database.ts';

describe('scratchDatabase', () => {
  it('names a scratch database after the integration database of the run', () => {
    expect(scratchDatabase('tinnox_migrate_test', 'tinnox_test')).toBe('tinnox__migrate_test');
    expect(scratchDatabase('tinnox_migrate_test', 'tinnox_wf51_test')).toBe(
      'tinnox_wf51__migrate_test',
    );
  });

  it('gives no two runs one name, nor a run the name of an integration database', () => {
    // tinnox_licence_notices_test is a scratch name of one run and could be another's own.
    const runs = ['tinnox_test', 'tinnox_licence_test', 'tinnox_licence_notices_test'];
    const scratch = runs.flatMap((run) =>
      ['tinnox_notices_test', 'tinnox_licence_notices_test'].map((n) => scratchDatabase(n, run)),
    );
    expect(new Set([...runs, ...scratch]).size).toBe(runs.length + scratch.length);
  });

  it.each([
    ['tinnox', 'tinnox_test', /a scratch database is named/],
    ['tinnox_a; DROP_test', 'tinnox_test', /a scratch database is named/],
    ['tinnox_migrate_test', 'tinnox', /an integration-test database is named/],
    ['tinnox_migrate_test', 'tinnox_a__b_test', /an integration-test database is named/],
    ['tinnox_migrate_test', `tinnox_${'a'.repeat(50)}_test`, /over 63 characters/],
  ])('refuses %s beside %s', (name, integration, message) => {
    expect(() => scratchDatabase(name, integration)).toThrow(message);
  });
});

describe('leftScratchDatabases', () => {
  it("takes the run's own and those whose integration database is gone, and nothing else", () => {
    const databases = [
      'postgres',
      'tinnox',
      'tinnox_test',
      'tinnox_wf51_test',
      'tinnox_licence_notices_test',
      'tinnox__migrate_test',
      'tinnox_wf51__migrate_test',
      'tinnox_wf51__backupcheck_restore_test',
      'tinnox_gone__seedcheck_test',
    ];
    expect(leftScratchDatabases(databases, 'tinnox_wf51_test')).toEqual([
      'tinnox_wf51__migrate_test',
      'tinnox_wf51__backupcheck_restore_test',
      'tinnox_gone__seedcheck_test',
    ]);
  });
});
