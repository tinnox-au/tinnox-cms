import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { repoRoot } from './env.ts';
import { DECIDED_AT, DELETED, KEPT, NOT_TOUCHED } from './org-delete-tables.ts';

it('the decisions were checked against the newest migration', () => {
  const newest = readdirSync(join(repoRoot, 'db', 'migrations'))
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .at(-1);
  // Red after a new migration: decide what a customer's deletion does with each new table, new
  // column of a kept table and new foreign key (scripts/lib/org-delete-tables.ts), then name it.
  expect(DECIDED_AT).toBe(newest);
});

it('each table has one decision', () => {
  const all = [...DELETED, ...KEPT, ...NOT_TOUCHED];
  expect(all.length).toBe(new Set(all).size);
});
