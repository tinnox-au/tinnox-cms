import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { repoRoot } from './env.ts';
import { DECIDED_AT, DELETED, GROUPS, KEPT, NOT_TOUCHED } from './org-delete-tables.ts';

it('the decisions were checked against the newest migration', () => {
  const newest = readdirSync(join(repoRoot, 'db', 'migrations'))
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .at(-1);
  // Red after a new migration: decide what a customer's deletion does with each new table, new
  // column of a kept table and new foreign key (scripts/lib/org-delete-tables.ts), then name it.
  expect(DECIDED_AT).toBe(newest);
});

it('the steps whose foreign keys read the plays of every customer stop after 30 seconds', () => {
  const limited = GROUPS.filter(({ statementLimit }) => statementLimit !== undefined);
  expect(limited.map(({ step }) => step)).toEqual(['publications', 'screens']);
  for (const { statementLimit } of limited) {
    expect(statementLimit).toBe("SET LOCAL statement_timeout = '30s'");
  }
});

it('each table has one decision', () => {
  const all = [...DELETED, ...KEPT, ...NOT_TOUCHED];
  expect(all.length).toBe(new Set(all).size);
});
