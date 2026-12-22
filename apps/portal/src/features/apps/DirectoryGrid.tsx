import { DIRECTORY_ARROWS, DIRECTORY_LIMITS } from '@tinnox/contracts';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FocusEvent,
  type KeyboardEvent,
} from 'react';
import {
  sortColumn,
  sortDirectoryRows,
  type DirectoryColumn,
  type DirectorySort,
  type DirectoryTable,
} from '../../lib/directory.ts';
import {
  ArrowDown,
  ArrowUp,
  CircleExclamationPoint,
  GripVertical,
  Plus,
  Trash,
} from '../../ui/icons.ts';
import {
  Button,
  ConfirmDialog,
  Field,
  Icon,
  IconButton,
  Segmented,
  Select,
  TextInput,
  useToast,
} from '../../ui/index.ts';
import './apps.css';

/** Each arrow as the select shows it: a drawn arrow, then its name in words. */
export const ARROW_OPTIONS: {
  readonly [A in (typeof DIRECTORY_ARROWS)[number]]: { glyph: string; label: string };
} = {
  none: { glyph: '', label: 'None' },
  left: { glyph: '←', label: 'Left' },
  right: { glyph: '→', label: 'Right' },
  up: { glyph: '↑', label: 'Up' },
  down: { glyph: '↓', label: 'Down' },
  'up-left': { glyph: '↖', label: 'Up and left' },
  'up-right': { glyph: '↗', label: 'Up and right' },
};
const arrowText = (cell: string) => {
  const option = ARROW_OPTIONS[DIRECTORY_ARROWS.find((arrow) => arrow === cell) ?? 'none'];
  return option.glyph === '' ? option.label : `${option.glyph}  ${option.label}`;
};

const SORTS: readonly { readonly value: DirectorySort; readonly label: string }[] = [
  { value: 'manual', label: 'Manual' },
  { value: 'a-z', label: 'A to Z' },
  { value: 'level', label: 'By level' },
];

type Row = string[];
type Rows = Row[];

/**
 * A row's identity for React keys, focus and Undo: rows are never changed in place, so the
 * array object is the row, and an edit hands its id on to the new array (`keepRowId`).
 */
const ROW_IDS = new WeakMap<Row, string>();
let lastRowId = 0;
function rowId(row: Row): string {
  let id = ROW_IDS.get(row);
  if (id === undefined) {
    lastRowId += 1;
    id = `row-${String(lastRowId)}`;
    ROW_IDS.set(row, id);
  }
  return id;
}
/** `next` takes the place of `old`: it keeps its id, so its inputs stay (and keep focus). */
export function keepRowId(old: Row, next: Row): Row {
  ROW_IDS.set(next, rowId(old));
  return next;
}

const emptyCell = (column: DirectoryColumn) => (column.kind === 'arrow' ? 'none' : '');
const hasContent = (cell: string | undefined) =>
  cell !== undefined && cell !== '' && cell !== 'none';
const columnName = (column: DirectoryColumn, at: number) =>
  column.header.trim() === '' ? `Column ${String(at + 1)}` : column.header.trim();
/** "the LVL column", or "column 2" when it has no header. */
const columnPhrase = (column: DirectoryColumn | undefined, at: number) =>
  column === undefined || column.header.trim() === ''
    ? `column ${String(at + 1)}`
    : `the ${column.header.trim()} column`;

/** The rows with `row` moved from `from` to take the place of the row at `to`. */
function moved(rows: Rows, from: number, to: number): Rows {
  const row = rows[from];
  if (row === undefined || to < 0 || to >= rows.length || to === from) return rows;
  return rows.toSpliced(from, 1).toSpliced(to, 0, row);
}

/**
 * The columns changed: the rows keep their order unless a sort reads a column that moved, and
 * By level falls back to manual order when no text column is left for it.
 */
function withColumns(table: DirectoryTable, columns: DirectoryColumn[], rows: Rows) {
  const sort = sortColumn(columns, table.sort) === null ? 'manual' : table.sort;
  return { columns, sort, rows: sortDirectoryRows({ columns, rows, sort }) };
}

type Pending =
  | { readonly kind: 'remove'; readonly column: number }
  | { readonly kind: 'retype'; readonly column: number; readonly to: DirectoryColumn['kind'] };

/** Where focus goes once the table has been drawn again. */
type FocusTarget = (root: HTMLElement) => HTMLElement | null;
const rowPart =
  (id: string, part: string): FocusTarget =>
  (root) =>
    root.querySelector(`tr[data-row-id="${id}"] [data-part="${part}"]`);
const partAt =
  (part: string, at: number): FocusTarget =>
  (root) =>
    root.querySelectorAll<HTMLElement>(`[data-part="${part}"]`)[at] ?? null;

export interface DirectoryGridProps {
  /** The columns, rows and sort; the editor passes those of the contract's `DirectorySettings`. */
  readonly value: DirectoryTable;
  readonly onChange: (next: DirectoryTable) => void;
  /**
   * Messages for cells, keyed `"<row>.<cell>"`, both from 0 (`content.settings.rows.3.1`), for a
   * row as a whole, keyed `"<row>"` and shown under its first cell, and for a column's header,
   * keyed `"columns.<column>.header"`.
   */
  readonly errors?: Readonly<Record<string, string>>;
  /**
   * Nothing can be typed, chosen, added, moved or removed: the cells are shown as text and the
   * row and column buttons are left out, so the table holds no dead tab stops.
   */
  readonly readOnly?: boolean;
  /** The table's save is on its way: every control stays where it is but takes no input. */
  readonly locked?: boolean;
  /**
   * Text with tabs or line breaks pasted into a cell (rows from a spreadsheet), with the cell it
   * landed in; the grid then changes nothing itself. Other text is typed into the cell.
   */
  readonly onPasteTable?: (at: { row: number; column: number }, text: string) => void;
}

/**
 * The table of a Directory app (docs/portal-v2/directory-app-plan.md, sections 5.1 and 5.2):
 * the columns (1 to 3, at most one arrow, at least one text), the sort, and one row of inputs
 * per tenant. Enter in a row's last cell adds a row under it, and does nothing in the other
 * cells (it never submits the form around the grid); Delete offers Undo in a toast that stays
 * until dismissed; Move up and Move down (and dragging the handle) reorder rows with manual
 * sort only. With A to Z or By level the rows are sorted at once, and an edited row moves into
 * place when focus leaves the table, so a row never jumps away while it is typed in. Tab moves
 * through the cells as in any form; arrow keys between cells are a later step (plan 5.1).
 *
 * The rows the grid hands on may be unsorted while focus is still in the table, or after a
 * press that took focus nowhere (Safari): the editor applies `sortDirectoryRows`
 * (lib/directory.ts) to the settings on save. A row is known by its array (`rowId`), so the
 * editor must pass unchanged rows back by reference, not cloned or parsed again on each
 * keystroke, or every row is drawn afresh and loses focus.
 */
export function DirectoryGrid({
  value,
  onChange,
  errors = {},
  readOnly = false,
  locked = false,
  onPasteTable,
}: DirectoryGridProps) {
  const toast = useToast();
  const baseId = useId();
  const { columns, rows, sort } = value;
  const manual = sort === 'manual';
  const full = rows.length >= DIRECTORY_LIMITS.rows;
  const frozen = readOnly || locked;
  const rootRef = useRef<HTMLDivElement>(null);
  const focusRequest = useRef<FocusTarget | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  /** Where focus goes when the column dialog closes; read when it closes, not when it opens. */
  const afterDialog = useRef<FocusTarget | null>(null);
  const [drag, setDrag] = useState<{ from: number; over: number | null } | null>(null);
  /**
   * The one Undo toast showing. Each delete replaces it, so Undo puts back the latest deleted
   * row only; an earlier one is still in the saved app, and the editor's Cancel brings it back,
   * since nothing is saved until Save.
   */
  const undoToast = useRef<string | null>(null);
  /** A press inside the table that has not ended: losing focus to it is not leaving. */
  const pressing = useRef(false);
  // Undo runs after later edits: it must restore into the table as it is then.
  const latest = useRef({ value, onChange, readOnly });
  useLayoutEffect(() => {
    latest.current = { value, onChange, readOnly };
  });

  // The Undo goes with the grid, and when the grid becomes read-only.
  useEffect(() => {
    if (readOnly) return;
    const held = undoToast;
    return () => {
      if (held.current !== null) toast.dismiss(held.current);
      held.current = null;
    };
  }, [readOnly, toast]);

  useLayoutEffect(() => {
    const target = focusRequest.current;
    const root = rootRef.current;
    if (target === null || root === null) return;
    focusRequest.current = null;
    target(root)?.focus();
  });

  useEffect(() => {
    const release = () => {
      pressing.current = false;
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    return () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
    };
  }, []);

  const setRows = (next: Rows) => {
    if (!frozen) onChange({ ...value, rows: next });
  };

  const setCell = (row: number, cell: number, text: string) => {
    setRows(
      rows.map((cells, at) => (at === row ? keepRowId(cells, cells.with(cell, text)) : cells)),
    );
  };

  const addRow = (at: number) => {
    if (frozen) return;
    if (full) {
      toast.warn(`A directory holds at most ${String(DIRECTORY_LIMITS.rows)} rows.`);
      return;
    }
    const row = columns.map(emptyCell);
    focusRequest.current = rowPart(rowId(row), 'cell-0');
    setRows(rows.toSpliced(at, 0, row));
  };

  const moveRow = (from: number, to: number, focus: 'up' | 'down' | null) => {
    const row = rows[from];
    if (frozen || !manual || row === undefined) return;
    const next = moved(rows, from, to);
    if (next === rows) return;
    if (focus !== null) focusRequest.current = rowPart(rowId(row), focus);
    setRows(next);
  };

  const deleteRow = (at: number) => {
    const row = rows[at];
    if (frozen || row === undefined) return;
    const before = rows[at - 1];
    const after = rows[at + 1];
    // The row that takes its place, else the one before it, else "Add row".
    const heir = after ?? before;
    focusRequest.current =
      heir === undefined ? partAt('add-row', 0) : rowPart(rowId(heir), 'delete');
    setRows(rows.toSpliced(at, 1));
    dropUndo();
    const name = row.findLast((_, cell) => columns[cell]?.kind === 'text')?.trim() ?? '';
    const label = name === '' ? `Row ${String(at + 1)}` : name;
    const id = toast.info(`${label} deleted. Choose Undo to put it back.`, {
      // Undo stands in for a confirmation: it stays until it is used, dismissed or replaced.
      durationMs: null,
      action: {
        label: 'Undo',
        onAction: () => {
          const { value: now, onChange: change, readOnly: locked } = latest.current;
          // Replaced, gone with the grid, or the grid is read-only now.
          if (undoToast.current !== id || locked) return;
          dropUndo();
          if (now.rows.length >= DIRECTORY_LIMITS.rows) {
            toast.warn(
              `${label} was not put back: a directory holds at most ${String(DIRECTORY_LIMITS.rows)} rows.`,
            );
            return;
          }
          // Back before the row that followed it, else after the one before it.
          const index = (neighbour: Row | undefined) =>
            neighbour === undefined
              ? -1
              : now.rows.findIndex((cells) => rowId(cells) === rowId(neighbour));
          const next = index(after);
          const previous = index(before);
          const place =
            next >= 0 ? next : previous >= 0 ? previous + 1 : Math.min(at, now.rows.length);
          focusRequest.current = rowPart(rowId(row), 'cell-0');
          change({
            ...now,
            rows: sortDirectoryRows({ ...now, rows: now.rows.toSpliced(place, 0, row) }),
          });
          toast.info(`${label} put back.`);
        },
      },
    });
    undoToast.current = id;
  };

  function dropUndo() {
    if (undoToast.current !== null) toast.dismiss(undoToast.current);
    undoToast.current = null;
  }

  /** The columns change shape: no deleted row can be put back as it was. */
  const changeColumns = (next: DirectoryColumn[], change: (cells: Row) => Row) => {
    if (frozen) return;
    dropUndo();
    onChange(
      withColumns(
        value,
        next,
        rows.map((cells) => keepRowId(cells, change(cells))),
      ),
    );
  };

  const addColumn = () => {
    if (columns.length >= DIRECTORY_LIMITS.columns) return;
    focusRequest.current = partAt('column-header', columns.length);
    changeColumns([...columns, { kind: 'text', header: '' }], (cells) => [...cells, '']);
  };

  /** The column becomes text or arrow; its cells are emptied, as the other kind cannot hold them. */
  const setKind = (at: number, kind: DirectoryColumn['kind']) => {
    const column = { header: columns[at]?.header ?? '', kind };
    changeColumns(columns.with(at, column), (cells) => cells.with(at, emptyCell(column)));
  };

  const retype = (at: number, kind: DirectoryColumn['kind']) => {
    if (frozen || columns[at]?.kind === kind) return;
    if (rows.some((cells) => hasContent(cells[at]))) {
      afterDialog.current = partAt('column-kind', at);
      setPending({ kind: 'retype', column: at, to: kind });
    } else {
      setKind(at, kind);
    }
  };

  const askRemove = (at: number) => {
    if (frozen) return;
    afterDialog.current = partAt('column-remove', at);
    setPending({ kind: 'remove', column: at });
  };

  const confirmPending = () => {
    if (pending === null) return;
    const at = pending.column;
    if (pending.kind === 'remove') {
      // The column that takes its place, else the one before it; "Add column" as a last resort.
      const left = columns.length - 1;
      afterDialog.current = (root) =>
        partAt('column-remove', Math.min(at, left - 1))(root) ?? partAt('add-column', 0)(root);
      changeColumns(columns.toSpliced(at, 1), (cells) => cells.toSpliced(at, 1));
    } else {
      setKind(at, pending.to);
    }
    setPending(null);
  };

  const setHeader = (at: number, header: string) => {
    const column = columns[at];
    if (frozen || column === undefined) return;
    onChange({ ...value, columns: columns.with(at, { ...column, header }) });
  };

  const chooseSort = (next: DirectorySort) => {
    if (frozen) return;
    onChange({ ...value, sort: next, rows: sortDirectoryRows({ ...value, sort: next }) });
  };

  // An edited row moves into place once focus has really left the table: not while it is
  // typed in, not when the window loses focus, and not on a press inside the table that takes
  // focus nowhere (Safari and Firefox on macOS do not focus a pressed button).
  const settle = (event: FocusEvent<HTMLTableElement>) => {
    if (manual || frozen) return;
    const table = event.currentTarget;
    const next = event.relatedTarget;
    if (next instanceof Node && table.contains(next)) return;
    if (next === null && (pressing.current || table.contains(document.activeElement))) return;
    const sorted = sortDirectoryRows(value);
    if (sorted.some((row, at) => row !== rows[at])) setRows(sorted);
  };

  // Enter never submits the form around the grid; in a row's last cell it adds a row under it.
  const onCellKey = (row: number, last: boolean) => (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (last) addRow(row + 1);
  };

  // A spreadsheet's rows go to the editor's import, which asks first; one line of text is typed.
  // Excel ends even a one-cell copy with a line break, which does not make it rows.
  const onCellPaste = (row: number, column: number) => (event: ClipboardEvent<HTMLElement>) => {
    const text = event.clipboardData.getData('text/plain');
    const line = text.replace(/\r?\n$/u, '');
    if (onPasteTable === undefined || frozen || !/[\t\r\n]/u.test(line)) return;
    event.preventDefault();
    onPasteTable({ row, column }, text);
  };

  const dragOver = (at: number) => (event: DragEvent<HTMLTableRowElement>) => {
    if (drag === null) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (drag.over !== at) setDrag({ ...drag, over: at });
  };
  const drop = (at: number) => (event: DragEvent<HTMLTableRowElement>) => {
    if (drag === null) return;
    event.preventDefault();
    moveRow(drag.from, at, null);
    setDrag(null);
  };

  const textColumns = columns.filter((column) => column.kind === 'text').length;
  const wide = sortColumn(columns, 'a-z');
  const sortedBy = sortColumn(columns, sort);
  const hasArrow = columns.some((column) => column.kind === 'arrow');
  const countId = `${baseId}-count`;
  const onlyTextId = `${baseId}-only-text`;
  const pendingColumn = pending === null ? undefined : columns[pending.column];
  const pendingPhrase = pending === null ? '' : columnPhrase(pendingColumn, pending.column);

  return (
    <div ref={rootRef} className="tx-directory-grid tx-stack" data-testid="directory-grid">
      <fieldset className="tx-directory-grid__columns">
        <legend className="tx-h3">Columns</legend>
        <ol className="tx-directory-grid__column-list">
          {columns.map((column, at) => {
            const id = `directory-column-${String(at)}`;
            const onlyText = column.kind === 'text' && textColumns === 1;
            return (
              <li key={at}>
                <fieldset className="tx-directory-grid__column" data-testid={id}>
                  <legend className="tx-field__label">Column {at + 1}</legend>
                  <Field label="Kind">
                    {(control) => (
                      <Select
                        {...control}
                        width="sm"
                        value={column.kind}
                        disabled={frozen}
                        data-part="column-kind"
                        data-testid={`${id}-kind`}
                        onChange={(event) => {
                          retype(at, event.target.value === 'arrow' ? 'arrow' : 'text');
                        }}
                      >
                        <option value="text">Text</option>
                        <option
                          value="arrow"
                          disabled={onlyText || (hasArrow && column.kind !== 'arrow')}
                        >
                          Arrow
                        </option>
                      </Select>
                    )}
                  </Field>
                  <Field label="Header" optional error={errors[`columns.${String(at)}.header`]}>
                    {(control) => (
                      <TextInput
                        {...control}
                        value={column.header}
                        maxLength={DIRECTORY_LIMITS.header}
                        autoComplete="off"
                        readOnly={frozen}
                        data-part="column-header"
                        data-testid={`${id}-header`}
                        onChange={(event) => {
                          setHeader(at, event.target.value);
                        }}
                      />
                    )}
                  </Field>
                  {!readOnly && (
                    <IconButton
                      icon={Trash}
                      label={`Remove column ${String(at + 1)}`}
                      aria-disabled={onlyText || locked || undefined}
                      aria-describedby={onlyText ? onlyTextId : undefined}
                      data-part="column-remove"
                      data-testid={`${id}-remove`}
                      onClick={() => {
                        askRemove(at);
                      }}
                    />
                  )}
                  {onlyText && !readOnly && (
                    <p id={onlyTextId} className="tx-field__hint tx-directory-grid__column-note">
                      A directory keeps one text column at least.
                    </p>
                  )}
                </fieldset>
              </li>
            );
          })}
        </ol>
        {!readOnly && (
          <div>
            <Button
              icon={Plus}
              aria-disabled={columns.length >= DIRECTORY_LIMITS.columns || locked || undefined}
              data-part="add-column"
              data-testid="directory-add-column"
              onClick={addColumn}
            >
              Add column
            </Button>
          </div>
        )}
      </fieldset>

      <Field
        label="Sort"
        hint={
          sortedBy === null || readOnly
            ? undefined
            : `Rows with an empty ${columnName(columns[sortedBy] ?? { kind: 'text', header: '' }, sortedBy)} cell go last. An edited row moves into place when you leave the table.`
        }
      >
        {(control) => (
          <div id={control.id}>
            <Segmented
              label="Sort"
              disabled={frozen}
              value={sort}
              options={SORTS.map((option) => ({
                ...option,
                disabled: option.value === 'level' && sortColumn(columns, 'level') === null,
              }))}
              onChange={chooseSort}
            />
          </div>
        )}
      </Field>

      <div className="tx-table-scroll">
        <table
          className="tx-table tx-table--compact tx-directory-grid__table"
          onBlur={settle}
          onPointerDown={() => {
            pressing.current = true;
          }}
        >
          <caption className="tx-visually-hidden">Rows of the directory</caption>
          <thead>
            <tr>
              {columns.map((column, at) => (
                <th
                  key={at}
                  scope="col"
                  // The tenant name takes the spare width; the other columns stay narrow.
                  className={at === wide ? undefined : 'tx-directory-grid__narrow'}
                >
                  {columnName(column, at)}
                </th>
              ))}
              {!readOnly && (
                <th scope="col">
                  <span className="tx-visually-hidden">Row actions</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={columns.length + (readOnly ? 0 : 1)} className="tx-muted">
                  No rows yet.
                </td>
              </tr>
            )}
            {rows.map((cells, row) => {
              const id = `directory-row-${String(row)}`;
              const key = rowId(cells);
              const number = String(row + 1);
              const dropEdge =
                drag?.over === row && drag.from !== row
                  ? drag.from < row
                    ? 'after'
                    : 'before'
                  : undefined;
              return (
                <tr
                  key={key}
                  data-row-id={key}
                  data-testid={id}
                  // The edge the dragged row will land on: below a row when it moves down.
                  data-drop={dropEdge}
                  data-dragging={drag?.from === row ? '' : undefined}
                  onDragOver={manual ? dragOver(row) : undefined}
                  onDrop={manual ? drop(row) : undefined}
                >
                  {columns.map((column, cell) => {
                    const text = cells[cell] ?? emptyCell(column);
                    if (readOnly) {
                      return (
                        <td key={cell} data-testid={`${id}-cell-${String(cell)}`}>
                          {column.kind === 'arrow' ? arrowText(text) : text}
                        </td>
                      );
                    }
                    const error =
                      errors[`${String(row)}.${String(cell)}`] ??
                      (cell === 0 ? errors[String(row)] : undefined);
                    const errorId = `${baseId}-${key}-${String(cell)}-error`;
                    const control = {
                      'aria-label': `${columnName(column, cell)}, row ${number}`,
                      'aria-invalid': error !== undefined || undefined,
                      'aria-describedby': error === undefined ? undefined : errorId,
                      'data-part': `cell-${String(cell)}`,
                      'data-testid': `${id}-cell-${String(cell)}`,
                      onKeyDown: onCellKey(row, cell === columns.length - 1),
                      onPaste: onCellPaste(row, cell),
                    };
                    return (
                      <td key={cell}>
                        {column.kind === 'arrow' ? (
                          <Select
                            {...control}
                            value={text}
                            disabled={locked}
                            onChange={(event) => {
                              setCell(row, cell, event.target.value);
                            }}
                          >
                            {DIRECTORY_ARROWS.map((arrow) => (
                              <option
                                key={arrow}
                                value={arrow}
                                aria-label={ARROW_OPTIONS[arrow].label}
                              >
                                {arrowText(arrow)}
                              </option>
                            ))}
                          </Select>
                        ) : (
                          <TextInput
                            {...control}
                            value={text}
                            maxLength={DIRECTORY_LIMITS.cell}
                            autoComplete="off"
                            readOnly={locked}
                            onChange={(event) => {
                              setCell(row, cell, event.target.value);
                            }}
                          />
                        )}
                        {error !== undefined && (
                          <p id={errorId} className="tx-field__error">
                            <Icon icon={CircleExclamationPoint} size={16} />
                            <span>{error}</span>
                          </p>
                        )}
                      </td>
                    );
                  })}
                  {!readOnly && (
                    <td className="tx-directory-grid__actions">
                      {manual && (
                        <>
                          <span
                            className="tx-directory-grid__handle"
                            // Dragging is the extra; Move up and Move down are the way for keys.
                            aria-hidden="true"
                            draggable={!locked}
                            data-testid={`${id}-handle`}
                            onDragStart={(event) => {
                              event.dataTransfer.effectAllowed = 'move';
                              event.dataTransfer.setData('text/plain', number);
                              const line = event.currentTarget.closest('tr');
                              if (line !== null) event.dataTransfer.setDragImage(line, 16, 16);
                              setDrag({ from: row, over: null });
                            }}
                            onDragEnd={() => {
                              setDrag(null);
                            }}
                          >
                            <Icon icon={GripVertical} size={16} />
                          </span>
                          <IconButton
                            icon={ArrowUp}
                            size="sm"
                            label={`Move row ${number} up`}
                            aria-disabled={row === 0 || locked || undefined}
                            data-part="up"
                            data-testid={`${id}-up`}
                            onClick={() => {
                              moveRow(row, row - 1, 'up');
                            }}
                          />
                          <IconButton
                            icon={ArrowDown}
                            size="sm"
                            label={`Move row ${number} down`}
                            aria-disabled={row === rows.length - 1 || locked || undefined}
                            data-part="down"
                            data-testid={`${id}-down`}
                            onClick={() => {
                              moveRow(row, row + 1, 'down');
                            }}
                          />
                        </>
                      )}
                      <IconButton
                        icon={Trash}
                        size="sm"
                        label={`Delete row ${number}`}
                        aria-disabled={locked || undefined}
                        data-part="delete"
                        data-testid={`${id}-delete`}
                        onClick={() => {
                          deleteRow(row);
                        }}
                      />
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="tx-cluster">
        {!readOnly && (
          <Button
            icon={Plus}
            aria-disabled={full || locked || undefined}
            aria-describedby={countId}
            data-part="add-row"
            data-testid="directory-add-row"
            onClick={() => {
              addRow(rows.length);
            }}
          >
            Add row
          </Button>
        )}
        <p id={countId} className="tx-small tx-muted" data-testid="directory-row-count">
          {full
            ? `${String(rows.length)} rows, the most a directory holds.`
            : `${String(rows.length)} of ${String(DIRECTORY_LIMITS.rows)} rows`}
        </p>
      </div>

      <ConfirmDialog
        open={pending !== null}
        title={
          pending?.kind === 'retype'
            ? `Change ${pendingPhrase} to ${pending.to === 'arrow' ? 'arrows' : 'text'}?`
            : `Remove ${pendingPhrase}?`
        }
        confirmLabel={pending?.kind === 'retype' ? 'Change column' : 'Remove column'}
        tone="danger"
        onConfirm={confirmPending}
        onCancel={() => {
          setPending(null);
        }}
        testId="directory-column-confirm"
        // Read when the dialog closes, after the confirmed change has been drawn.
        returnFocus={() => {
          const root = rootRef.current;
          const target = afterDialog.current;
          return root === null || target === null ? null : target(root);
        }}
      >
        <p>
          {pending?.kind === 'retype'
            ? 'Every row’s cell in this column is cleared.'
            : 'Every row’s cell in this column is removed with it.'}
        </p>
      </ConfirmDialog>
    </div>
  );
}
