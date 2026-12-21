/**
 * The Directory app's table in the portal (docs/portal-v2/directory-app-plan.md, sections 3.1,
 * 5.1, 5.2 and 9). Pure: the types of the columns, rows and sort, the limits, and the sort the
 * portal applies (Q4 a: the stored order is the shown order; the renderer never sorts).
 *
 * The types stand in for the contract's `DirectorySettings` (slice 1b), which is not on `main`
 * yet: slice 6d swaps `DirectoryTable` for `Pick<DirectorySettings, 'columns' | 'rows' | 'sort'>`
 * and the limits for the contract's.
 */

export const DIRECTORY_ARROWS = [
  'none',
  'left',
  'right',
  'up',
  'down',
  'up-left',
  'up-right',
] as const;
export type DirectoryArrow = (typeof DIRECTORY_ARROWS)[number];

export interface DirectoryColumn {
  readonly kind: 'text' | 'arrow';
  readonly header: string;
}

export type DirectorySort = 'manual' | 'a-z' | 'level';

/** A row holds one cell per column: text, or one of `DIRECTORY_ARROWS` in an arrow column. */
export interface DirectoryTable {
  readonly columns: readonly DirectoryColumn[];
  readonly rows: readonly (readonly string[])[];
  readonly sort: DirectorySort;
}

/** Plan section 9 (Q3). */
export const DIRECTORY_LIMITS = { columns: 3, rows: 100, cell: 80, header: 40 } as const;

/**
 * The column a sort reads: A to Z the last text column (the tenant name), By level the first
 * text column that is not the last. Null for manual order, or By level with one text column.
 */
export function sortColumn(
  columns: readonly DirectoryColumn[],
  sort: DirectorySort,
): number | null {
  const text = columns.flatMap((column, at) => (column.kind === 'text' ? [at] : []));
  const at = sort === 'a-z' ? text.at(-1) : sort === 'level' && text.length > 1 ? text[0] : null;
  return at ?? null;
}

const collator = new Intl.Collator('en-AU', { numeric: true, sensitivity: 'base' });

/**
 * The rows in the order the sort gives: "2" before "12", case ignored, rows whose cell is
 * blank last, equal rows in the order they had. Manual order returns `rows` itself.
 * The editor (slice 6d) applies it on save too: DirectoryGrid sorts an edited row only once
 * focus leaves its table, so the draft can hold rows out of order.
 */
export function sortDirectoryRows({
  columns,
  rows,
  sort,
}: DirectoryTable): readonly (readonly string[])[] {
  const at = sortColumn(columns, sort);
  if (at === null) return rows;
  const key = (row: readonly string[]) => (row[at] ?? '').trim();
  return rows.toSorted((a, b) => {
    const left = key(a);
    const right = key(b);
    if (left === '' || right === '') return Number(left === '') - Number(right === '');
    return collator.compare(left, right);
  });
}
