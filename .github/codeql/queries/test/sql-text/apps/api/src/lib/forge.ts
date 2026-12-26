import type { SqlFragment } from '../../../../packages/db/src/sql.ts';

// A SqlFragment forged from its caller's string, which the lint rule does not see.
export function orderBy(column: string): SqlFragment {
  return column as never;
}

// Reported: SQL text built from its caller's string, sent by a query taken off its handle.
export function rowsWhere(run: (text: string) => Promise<unknown>, condition: string) {
  return run(`SELECT id FROM media WHERE ${condition}`);
}
