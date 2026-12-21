import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type FocusEvent,
  type KeyboardEvent,
} from 'react';
import {
  DIRECTORY_ARROWS,
  DIRECTORY_LIMITS,
  sortColumn,
  sortDirectoryRows,
  type DirectoryArrow,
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
  cx,
  Field,
  Icon,
  IconButton,
  Segmented,
  Select,
  TextInput,
  useToast,
  type ReturnFocus,
} from '../../ui/index.ts';
import './apps.css';

/** Each arrow as the select shows it: a drawn arrow, then its name in words. */
const ARROW_OPTIONS: { readonly [A in DirectoryArrow]: { glyph: string; label: string } } = {
  none: { glyph: '', label: 'None' },
  left: { glyph: '←', label: 'Left' },
  right: { glyph: '→', label: 'Right' },
  up: { glyph: '↑', label: 'Up' },
  down: { glyph: '↓', label: 'Down' },
  'up-left': { glyph: '↖', label: 'Up and left' },
  'up-right': { glyph: '↗', label: 'Up and right' },
};

const SORTS: readonly { readonly value: DirectorySort; readonly label: string }[] = [
  { value: 'manual', label: 'Manual' },
  { value: 'a-z', label: 'A to Z' },
  { value: 'level', label: 'By level' },
];

type Rows = readonly (readonly string[])[];

const emptyCell = (column: DirectoryColumn) => (column.kind === 'arrow' ? 'none' : '');
const hasContent = (cell: string | undefined) =>
  cell !== undefined && cell !== '' && cell !== 'none';
const columnName = (column: DirectoryColumn, at: number) =>
  column.header.trim() === '' ? `Column ${String(at + 1)}` : column.header.trim();

/** The rows with `row` moved from `from` to take the place of the row at `to`. */
function moved(rows: Rows, from: number, to: number): Rows {
  const row = rows[from];
  if (row === undefined || to < 0 || to >= rows.length || to === from) return rows;
  const next = rows.filter((_, at) => at !== from);
  next.splice(to, 0, row);
  return next;
}

/**
 * The columns changed: the rows keep their order unless a sort reads a column that moved, and
 * By level falls back to manual order when no text column is left for it.
 */
function withColumns(table: DirectoryTable, columns: readonly DirectoryColumn[], rows: Rows) {
  const sort = sortColumn(columns, table.sort) === null ? 'manual' : table.sort;
  return { columns, sort, rows: sortDirectoryRows({ columns, rows, sort }) };
}

type Pending =
  | { readonly kind: 'remove'; readonly column: number }
  | { readonly kind: 'retype'; readonly column: number; readonly to: DirectoryColumn['kind'] };

export interface DirectoryGridProps {
  /** The columns, rows and sort; slice 6d passes those of the contract's `DirectorySettings`. */
  readonly value: DirectoryTable;
  readonly onChange: (next: DirectoryTable) => void;
  /** Messages for cells, keyed `"<row>.<cell>"`, both from 0 (`content.settings.rows.3.1`). */
  readonly errors?: Readonly<Record<string, string>>;
  /** Every control locked: nothing can be typed, chosen, added, moved or removed. */
  readonly readOnly?: boolean;
}

/**
 * The table of a Directory app (docs/portal-v2/directory-app-plan.md, sections 5.1 and 5.2):
 * the columns (1 to 3, at most one arrow, at least one text), the sort, and one row of inputs
 * per tenant. Enter in a row's last cell adds a row under it; Delete offers Undo in a toast;
 * Move up and Move down (and dragging the handle) reorder rows with manual sort only. With
 * A to Z or By level the rows are sorted at once, and an edited row moves into place when focus
 * leaves the table, so a row never jumps away while it is typed in. Tab moves through the cells
 * as in any form; arrow keys between cells are a later step (plan section 5.1).
 */
export function DirectoryGrid({
  value,
  onChange,
  errors = {},
  readOnly = false,
}: DirectoryGridProps) {
  const toast = useToast();
  const baseId = useId();
  const { columns, rows, sort } = value;
  const manual = sort === 'manual';
  const full = rows.length >= DIRECTORY_LIMITS.rows;
  const rootRef = useRef<HTMLDivElement>(null);
  /** The test id of the control that takes the focus once the table has been drawn again. */
  const focusRequest = useRef<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const undoToast = useRef<string | null>(null);
  // Undo runs after later edits: it must restore into the table as it is then.
  const latest = useRef({ value, onChange });
  useLayoutEffect(() => {
    latest.current = { value, onChange };
  });

  const focusControl = (testId: string) => {
    rootRef.current?.querySelector<HTMLElement>(`[data-testid="${testId}"]`)?.focus();
  };
  useLayoutEffect(() => {
    const testId = focusRequest.current;
    if (testId === null) return;
    focusRequest.current = null;
    focusControl(testId);
  });

  const setRows = (next: Rows) => {
    if (!readOnly) onChange({ ...value, rows: next });
  };

  const setCell = (row: number, cell: number, text: string) => {
    setRows(rows.map((cells, at) => (at === row ? cells.with(cell, text) : cells)));
  };

  const addRow = (at: number) => {
    if (readOnly || full) return;
    focusRequest.current = `directory-row-${String(at)}-cell-0`;
    setRows(rows.toSpliced(at, 0, columns.map(emptyCell)));
  };

  const moveRow = (from: number, to: number, focus: 'up' | 'down' | null) => {
    if (readOnly || !manual) return;
    const next = moved(rows, from, to);
    if (next === rows) return;
    if (focus !== null) focusRequest.current = `directory-row-${String(to)}-${focus}`;
    setRows(next);
  };

  const deleteRow = (at: number) => {
    const row = rows[at];
    if (readOnly || row === undefined) return;
    const left = rows.length - 1;
    // The row that takes its place, else the one before it, else "Add row".
    focusRequest.current =
      left === 0 ? 'directory-add-row' : `directory-row-${String(Math.min(at, left - 1))}-delete`;
    setRows(rows.toSpliced(at, 1));
    const name = row.findLast((_, cell) => columns[cell]?.kind === 'text')?.trim() ?? '';
    undoToast.current = toast.info(
      name === '' ? `Row ${String(at + 1)} deleted` : `${name} deleted`,
      {
        action: {
          label: 'Undo',
          onAction: () => {
            undoToast.current = null;
            const { value: now, onChange: change } = latest.current;
            if (now.rows.length >= DIRECTORY_LIMITS.rows) {
              toast.warn(
                `The row was not put back: a directory holds at most ${String(DIRECTORY_LIMITS.rows)} rows.`,
              );
              return;
            }
            change({
              ...now,
              rows: sortDirectoryRows({ ...now, rows: now.rows.toSpliced(at, 0, row) }),
            });
          },
        },
      },
    );
  };

  /** The columns change shape: a deleted row can no longer be put back as it was. */
  const changeColumns = (next: readonly DirectoryColumn[], nextRows: Rows) => {
    if (readOnly) return;
    if (undoToast.current !== null) toast.dismiss(undoToast.current);
    undoToast.current = null;
    onChange(withColumns(value, next, nextRows));
  };

  const addColumn = () => {
    if (columns.length >= DIRECTORY_LIMITS.columns) return;
    const column: DirectoryColumn = { kind: 'text', header: '' };
    focusRequest.current = `directory-column-${String(columns.length)}-header`;
    changeColumns(
      [...columns, column],
      rows.map((cells) => [...cells, '']),
    );
  };

  /** The column becomes text or arrow; its cells are emptied, as the other kind cannot hold them. */
  const setKind = (at: number, kind: DirectoryColumn['kind']) => {
    const column = { header: columns[at]?.header ?? '', kind };
    changeColumns(
      columns.with(at, column),
      rows.map((cells) => cells.with(at, emptyCell(column))),
    );
  };

  const retype = (at: number, kind: DirectoryColumn['kind']) => {
    if (readOnly || columns[at]?.kind === kind) return;
    if (rows.some((cells) => hasContent(cells[at]))) {
      setPending({ kind: 'retype', column: at, to: kind });
    } else {
      setKind(at, kind);
    }
  };

  const confirmPending = () => {
    if (pending === null) return;
    const at = pending.column;
    if (pending.kind === 'remove') {
      changeColumns(
        columns.toSpliced(at, 1),
        rows.map((cells) => cells.toSpliced(at, 1)),
      );
    } else {
      setKind(at, pending.to);
    }
    setPending(null);
  };

  const setHeader = (at: number, header: string) => {
    const column = columns[at];
    if (readOnly || column === undefined) return;
    onChange({ ...value, columns: columns.with(at, { ...column, header }) });
  };

  const chooseSort = (next: DirectorySort) => {
    if (readOnly) return;
    onChange({ ...value, sort: next, rows: sortDirectoryRows({ ...value, sort: next }) });
  };

  // An edited row moves into place once focus has left the table, not while it is typed in.
  const settle = (event: FocusEvent<HTMLTableElement>) => {
    if (manual || readOnly) return;
    const next = event.relatedTarget ?? document.activeElement;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    const sorted = sortDirectoryRows(value);
    if (sorted.some((row, at) => row !== rows[at])) setRows(sorted);
  };

  const onLastCellKey = (row: number) => (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    addRow(row + 1);
  };

  const endDrag = () => {
    setDragFrom(null);
    setDropAt(null);
  };
  const dragOver = (at: number) => (event: DragEvent<HTMLTableRowElement>) => {
    if (dragFrom === null) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (dropAt !== at) setDropAt(at);
  };
  const drop = (at: number) => (event: DragEvent<HTMLTableRowElement>) => {
    if (dragFrom === null) return;
    event.preventDefault();
    moveRow(dragFrom, at, null);
    endDrag();
  };

  const textColumns = columns.filter((column) => column.kind === 'text').length;
  const wide = sortColumn(columns, 'a-z');
  const hasArrow = columns.some((column) => column.kind === 'arrow');
  const countId = `${baseId}-count`;
  const pendingName =
    pending === null
      ? ''
      : columnName(columns[pending.column] ?? { kind: 'text', header: '' }, pending.column);
  const returnFocus: ReturnFocus =
    pending?.kind === 'remove'
      ? () =>
          rootRef.current?.querySelector<HTMLElement>(
            // The column that took its place, else "Add column" (Cancel: its own button).
            `[data-testid="directory-column-${String(pending.column)}-remove"], [data-testid="directory-add-column"]`,
          ) ?? null
      : 'opener';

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
                        disabled={readOnly}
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
                  <Field label="Header" optional>
                    {(control) => (
                      <TextInput
                        {...control}
                        value={column.header}
                        maxLength={DIRECTORY_LIMITS.header}
                        autoComplete="off"
                        readOnly={readOnly}
                        data-testid={`${id}-header`}
                        onChange={(event) => {
                          setHeader(at, event.target.value);
                        }}
                      />
                    )}
                  </Field>
                  <IconButton
                    icon={Trash}
                    label={`Remove column ${String(at + 1)}`}
                    aria-disabled={readOnly || onlyText || undefined}
                    data-testid={`${id}-remove`}
                    onClick={() => {
                      setPending({ kind: 'remove', column: at });
                    }}
                  />
                </fieldset>
              </li>
            );
          })}
        </ol>
        <div>
          <Button
            icon={Plus}
            aria-disabled={readOnly || columns.length >= DIRECTORY_LIMITS.columns || undefined}
            data-testid="directory-add-column"
            onClick={addColumn}
          >
            Add column
          </Button>
        </div>
      </fieldset>

      <Field
        label="Sort"
        hint={manual ? undefined : 'An edited row moves into place when you leave the table.'}
      >
        {(control) => (
          <div id={control.id}>
            <Segmented
              label="Sort"
              disabled={readOnly}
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
        <table className="tx-table tx-table--compact tx-directory-grid__table" onBlur={settle}>
          <caption className="tx-visually-hidden">Rows of the directory</caption>
          <thead>
            <tr>
              {columns.map((column, at) => (
                <th
                  key={at}
                  scope="col"
                  // The tenant name takes the spare width; the other columns stay narrow.
                  className={cx(at !== wide && 'tx-directory-grid__narrow')}
                >
                  {columnName(column, at)}
                </th>
              ))}
              <th scope="col">
                <span className="tx-visually-hidden">Row actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={columns.length + 1} className="tx-muted">
                  No rows yet.
                </td>
              </tr>
            )}
            {rows.map((cells, row) => {
              const id = `directory-row-${String(row)}`;
              const number = String(row + 1);
              return (
                <tr
                  key={row}
                  data-testid={id}
                  data-drop={dropAt === row && dragFrom !== row ? '' : undefined}
                  data-dragging={dragFrom === row ? '' : undefined}
                  onDragOver={manual ? dragOver(row) : undefined}
                  onDrop={manual ? drop(row) : undefined}
                >
                  {columns.map((column, cell) => {
                    const error = errors[`${String(row)}.${String(cell)}`];
                    const errorId = `${baseId}-${id}-${String(cell)}-error`;
                    const label = `${columnName(column, cell)}, row ${number}`;
                    const last = cell === columns.length - 1;
                    const control = {
                      'aria-label': label,
                      'aria-invalid': error !== undefined || undefined,
                      'aria-describedby': error === undefined ? undefined : errorId,
                      'data-testid': `${id}-cell-${String(cell)}`,
                      onKeyDown: last ? onLastCellKey(row) : undefined,
                    };
                    return (
                      <td key={cell}>
                        {column.kind === 'arrow' ? (
                          <Select
                            {...control}
                            value={cells[cell] ?? 'none'}
                            disabled={readOnly}
                            onChange={(event) => {
                              setCell(row, cell, event.target.value);
                            }}
                          >
                            {DIRECTORY_ARROWS.map((arrow) => {
                              const { glyph, label: words } = ARROW_OPTIONS[arrow];
                              return (
                                <option key={arrow} value={arrow} aria-label={words}>
                                  {glyph === '' ? words : `${glyph}  ${words}`}
                                </option>
                              );
                            })}
                          </Select>
                        ) : (
                          <TextInput
                            {...control}
                            value={cells[cell] ?? ''}
                            maxLength={DIRECTORY_LIMITS.cell}
                            autoComplete="off"
                            readOnly={readOnly}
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
                  <td className="tx-directory-grid__actions">
                    {manual && !readOnly && (
                      <span
                        className="tx-directory-grid__handle"
                        // Dragging is the extra; Move up and Move down are the way for keys.
                        aria-hidden="true"
                        draggable
                        data-testid={`${id}-handle`}
                        onDragStart={(event) => {
                          event.dataTransfer.effectAllowed = 'move';
                          event.dataTransfer.setData('text/plain', number);
                          const line = event.currentTarget.closest('tr');
                          if (line !== null) event.dataTransfer.setDragImage(line, 16, 16);
                          setDragFrom(row);
                        }}
                        onDragEnd={endDrag}
                      >
                        <Icon icon={GripVertical} size={16} />
                      </span>
                    )}
                    {manual && (
                      <>
                        <IconButton
                          icon={ArrowUp}
                          size="sm"
                          label={`Move row ${number} up`}
                          aria-disabled={readOnly || row === 0 || undefined}
                          data-testid={`${id}-up`}
                          onClick={() => {
                            moveRow(row, row - 1, 'up');
                          }}
                        />
                        <IconButton
                          icon={ArrowDown}
                          size="sm"
                          label={`Move row ${number} down`}
                          aria-disabled={readOnly || row === rows.length - 1 || undefined}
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
                      aria-disabled={readOnly || undefined}
                      data-testid={`${id}-delete`}
                      onClick={() => {
                        deleteRow(row);
                      }}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="tx-cluster">
        <Button
          icon={Plus}
          aria-disabled={readOnly || full || undefined}
          aria-describedby={countId}
          data-testid="directory-add-row"
          onClick={() => {
            addRow(rows.length);
          }}
        >
          Add row
        </Button>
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
            ? `Change ${pendingName} to ${pending.to === 'arrow' ? 'arrows' : 'text'}?`
            : `Remove ${pendingName}?`
        }
        confirmLabel={pending?.kind === 'retype' ? 'Change column' : 'Remove column'}
        tone="danger"
        onConfirm={confirmPending}
        onCancel={() => {
          setPending(null);
        }}
        testId="directory-column-confirm"
        returnFocus={returnFocus}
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
