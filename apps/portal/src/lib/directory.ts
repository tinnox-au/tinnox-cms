/**
 * The Directory app's table in the portal (docs/portal-v2/directory-app-plan.md, sections 3.1,
 * 5.1, 5.2, 5.4, 5.5 and 9). Pure: the sort the portal applies (Q4 a: the stored order is the
 * shown order; the renderer never sorts), and the words of the preview's notes.
 */
import { DIRECTORY_LIMITS, type AppContent, type DirectorySettings } from '@tinnox/contracts';
import type { ImportSummary } from './directoryImport.ts';

export type DirectoryColumn = DirectorySettings['columns'][number];
export type DirectorySort = DirectorySettings['sort'];
/** A row holds one cell per column: text, or one of `DIRECTORY_ARROWS` in an arrow column. */
export type DirectoryTable = Pick<DirectorySettings, 'columns' | 'rows' | 'sort'>;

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
 */
export function sortDirectoryRows({
  columns,
  rows,
  sort,
}: {
  readonly columns: readonly DirectoryColumn[];
  readonly rows: string[][];
  readonly sort: DirectorySort;
}): string[][] {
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

/**
 * The content as Save sends it (Q4 a): a directory's rows in the order its sort gives, since
 * DirectoryGrid sorts an edited row only once focus leaves its table. Any other content, and a
 * directory already in order, is returned itself.
 */
export function sortedForSave(content: AppContent): AppContent {
  if (content.type !== 'directory') return content;
  const rows = sortDirectoryRows(content.settings);
  if (rows.every((row, at) => row === content.settings.rows[at])) return content;
  return { ...content, settings: { ...content.settings, rows } };
}

/** The tenant name of a row (its last text cell), else "Row n". */
function rowName(settings: DirectorySettings, at: number): string {
  const wide = sortColumn(settings.columns, 'a-z');
  const name = wide === null ? '' : (settings.rows[at]?.[wide] ?? '').trim();
  return name === '' ? `Row ${String(at + 1)}` : name;
}

const FIT_NOTE_NAMES = 5;

/**
 * The note under the preview on names that do not fit the chosen shape at the table's size, or
 * null when every name does: `shrunk` and `cut` are row indexes, from the renderer's layout.
 */
export function directoryFitNote(
  settings: DirectorySettings,
  shape: string,
  shrunk: readonly number[],
  cut: readonly number[],
): string | null {
  // The count and the first five names: a list of up to 100 is no note.
  const said = (rows: readonly number[], what: string) => {
    const names = rows.slice(0, FIT_NOTE_NAMES).map((at) => rowName(settings, at));
    const many = rows.length > FIT_NOTE_NAMES;
    const subject = rows.length === 1 ? '1 name is' : `${String(rows.length)} names are`;
    return `${subject} ${what}${many ? ', including' : ':'} ${names.join(', ')}.`;
  };
  const parts = [
    shrunk.length === 0 ? null : said(shrunk, 'drawn smaller to fit'),
    cut.length === 0 ? null : said(cut, 'cut short'),
  ].filter((part) => part !== null);
  if (parts.length === 0) return null;
  return `On ${shape}, ${parts.join(' ')}`;
}

const count = (n: number, one: string, many: string) => `${String(n)} ${n === 1 ? one : many}`;

/**
 * What a paste or import will do, said before it is applied (plan 5.3): the rows it adds and
 * replaces first, then each thing the operator must know or fix before saving. `after` is the
 * number of rows below the import that stay as they are.
 */
export function importSummaryLines(summary: ImportSummary, after: number): string[] {
  const { added, replaced, columnsLeftOut, unreadArrows, longCells, longHeaders } = summary;
  const changes = [
    added === 0 ? null : `adds ${count(added, 'row', 'rows')}`,
    replaced === 0 ? null : `replaces ${count(replaced, 'row', 'rows')}`,
  ].filter((part) => part !== null);
  const first = changes.join(' and ');
  return [
    `This ${first}.`,
    after === 0
      ? null
      : after === 1
        ? 'The row after them stays as it is.'
        : `The ${String(after)} rows after them stay as they are.`,
    columnsLeftOut === 0
      ? null
      : `${count(columnsLeftOut, 'column', 'columns')} past the last column of the table ${columnsLeftOut === 1 ? 'is' : 'are'} left out.`,
    unreadArrows === 0
      ? null
      : `${count(unreadArrows, 'arrow cell names', 'arrow cells name')} no arrow and ${unreadArrows === 1 ? 'is' : 'are'} left as None.`,
    longCells.length === 0
      ? null
      : `${count(longCells.length, 'cell is', 'cells are')} over ${String(DIRECTORY_LIMITS.cell)} characters: shorten ${longCells.length === 1 ? 'it' : 'them'} before saving.`,
    longHeaders.length === 0
      ? null
      : `${count(longHeaders.length, 'header is', 'headers are')} over ${String(DIRECTORY_LIMITS.header)} characters: shorten ${longHeaders.length === 1 ? 'it' : 'them'} before saving.`,
    summary.badCharacterCells.length === 0
      ? null
      : `${count(summary.badCharacterCells.length, 'cell holds', 'cells hold')} hidden or broken characters a save refuses: remove them before saving.`,
  ].filter((line) => line !== null);
}

/** Plan 5.5: the pages a shape needs, more than one, and the time they take. */
export function directoryTimeHint(shape: string, pageCount: number, pageSeconds: number): string {
  return `On ${shape}: ${String(pageCount)} pages, ${String(pageCount * pageSeconds)} seconds. Give the playlist item that long to show every page.`;
}
