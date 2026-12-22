import { DIRECTORY_ARROWS, type DirectorySettings } from '@tinnox/contracts';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent } from 'react';
import { createPortal } from 'react-dom';
import { headerField, type AppErrors } from '../../lib/apps.ts';
import { importSummaryLines, sortDirectoryRows, type DirectoryTable } from '../../lib/directory.ts';
import { importTable, readTableFile, type Separator } from '../../lib/directoryImport.ts';
import { CircleExclamationPoint, Printer, Upload } from '../../ui/icons.ts';
import { Banner, Button, Checkbox, Dialog, Icon, useToast } from '../../ui/index.ts';
import { ARROW_OPTIONS, DirectoryGrid, keepRowId } from './DirectoryGrid.tsx';
import './apps.css';

/** An arrow cell in words for the printed list, as the grid's select names it; blank for none. */
const arrowWords = (cell: string): string => {
  const arrow = DIRECTORY_ARROWS.find((a) => a === cell) ?? 'none';
  return arrow === 'none' ? '' : ARROW_OPTIONS[arrow].label;
};

/** Text waiting for the operator to read its summary: a paste, or a chosen file. */
interface Pending {
  readonly text: string;
  readonly separator: Separator;
  readonly at: { readonly row: number; readonly column: number };
  /** The file's name; null for a paste. */
  readonly file: string | null;
  readonly headers: boolean;
}

/**
 * The editor's errors as the grid takes them: a row or cell (`rows.3.1`) as `3.1`, a header
 * (`columns.1.header`) as it is.
 */
function gridErrors(errors: AppErrors): Record<string, string> {
  return Object.fromEntries(
    Object.entries(errors).flatMap(([key, message]) =>
      key.startsWith('rows.')
        ? [[key.slice('rows.'.length), message]]
        : headerField(key) === null
          ? []
          : [[key, message]],
    ),
  );
}

export interface DirectoryTableEditorProps {
  readonly settings: DirectorySettings;
  readonly errors: AppErrors;
  /** The table changed; `fixed` are the error keys the change answers. */
  readonly onChange: (next: DirectoryTable, fixed: readonly string[]) => void;
  /** The save is on its way: nothing takes input. */
  readonly locked: boolean;
  /** The role may not change the app: the table is shown as text, and can still be printed. */
  readonly readOnly: boolean;
}

/**
 * A directory's table in the app editor (docs/portal-v2/directory-app-plan.md, sections 5.1 to
 * 5.3 and 5.6): the grid; rows pasted from a spreadsheet into a cell, or read from a CSV or TSV
 * file in this browser, applied only after a summary of what they change, with Undo until the
 * table changes again; and the rows printed as a plain checking list (Q9 a).
 */
export function DirectoryTableEditor({
  settings,
  errors,
  onChange,
  locked,
  readOnly,
}: DirectoryTableEditorProps) {
  const toast = useToast();
  const baseId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  /** Counts the presses of Print list until the print is done: each press prints again. */
  const [printing, setPrinting] = useState(0);
  /** The Undo of the last import, while the table is still as it left it. */
  const undo = useRef<{ readonly id: string; readonly after: DirectoryTable } | null>(null);
  const { columns, rows, sort } = settings;

  /**
   * The error keys a change of the table answers: its rows' where they moved or changed, and the
   * columns' and headers' when the columns changed.
   */
  const fixedBy = (next: DirectoryTable): string[] => {
    const keys = Object.keys(errors).filter((key) => key === 'rows' || key.startsWith('rows.'));
    if (next.columns !== columns || next.rows.length !== rows.length) {
      return [
        'columns',
        ...Object.keys(errors).filter((key) => headerField(key) !== null),
        ...keys,
      ];
    }
    return keys.filter((key) => {
      const at = Number(key.split('.')[1]);
      return key === 'rows' || next.rows[at] !== rows[at];
    });
  };
  const change = (next: DirectoryTable) => {
    onChange(next, fixedBy(next));
  };
  // Undo runs after later edits of other fields: it must change the draft as it is then.
  const latest = useRef(change);

  useLayoutEffect(() => {
    latest.current = change;
    const held = undo.current;
    const same =
      held !== null &&
      held.after.rows === rows &&
      held.after.columns === columns &&
      held.after.sort === sort;
    if (held !== null && (!same || readOnly || locked)) {
      toast.dismiss(held.id);
      undo.current = null;
    }
  });
  useEffect(
    () => () => {
      if (undo.current !== null) toast.dismiss(undo.current.id);
    },
    [toast],
  );

  useEffect(() => {
    if (printing === 0) return undefined;
    const done = () => {
      setPrinting(0);
    };
    window.addEventListener('afterprint', done);
    window.print();
    return () => {
      window.removeEventListener('afterprint', done);
    };
  }, [printing]);

  const result =
    pending === null
      ? null
      : importTable(settings, pending.text, {
          at: pending.at,
          firstRowIsHeaders: pending.headers,
          separator: pending.separator,
        });

  const offer = (next: Pending) => {
    const first = importTable(settings, next.text, {
      at: next.at,
      firstRowIsHeaders: false,
      separator: next.separator,
    });
    if (first.ok) setPending(next);
    else toast.warn(first.message);
  };

  const chooseFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    // The same file can be chosen again.
    input.value = '';
    if (file === undefined) return;
    const read = await readTableFile(file);
    if (!read.ok) {
      toast.warn(read.message);
      return;
    }
    offer({ ...read, at: { row: 0, column: 0 }, file: file.name, headers: false });
  };

  const apply = () => {
    if (pending === null || result === null || !result.ok || locked) return;
    const { at } = pending;
    const headers = result.headers;
    // The grid knows a row by its array: a row the import did not change stays the same array,
    // and one it changed keeps its id, so its cells stay and the one pasted into gets focus back.
    const kept = result.rows.map((row, index) => {
      const old = rows[index];
      if (old === undefined) return row;
      return old.every((cell, c) => cell === row[c]) ? old : keepRowId(old, row);
    });
    const nextColumns =
      headers === null
        ? columns
        : columns.map((column, index) => {
            const header = headers[index - at.column];
            return index < at.column || header === undefined ? column : { ...column, header };
          });
    const before: DirectoryTable = { columns, rows, sort };
    const next: DirectoryTable = {
      columns: nextColumns,
      sort,
      rows: sortDirectoryRows({ columns: nextColumns, rows: kept, sort }),
    };
    change(next);
    setPending(null);
    const said = importSummaryLines(result.summary, 0)[0] ?? '';
    if (undo.current !== null) toast.dismiss(undo.current.id);
    const what = pending.file === null ? 'Pasted rows' : `Rows from ${pending.file}`;
    const id = toast.info(`${what} applied. ${said} Choose Undo to go back.`, {
      durationMs: null,
      action: {
        label: 'Undo',
        onAction: () => {
          if (undo.current?.id !== id) return;
          undo.current = null;
          latest.current(before);
          toast.info('The rows are back as they were.');
        },
      },
    });
    undo.current = { id, after: next };
  };

  const cancel = () => {
    setPending(null);
  };
  // Why Apply does nothing now, shown beside it.
  const refusal =
    result !== null && !result.ok
      ? result.message
      : locked
        ? 'The changes are being saved. Apply the rows once the save is done.'
        : null;
  const refusalId = `${baseId}-refusal`;

  const after = (() => {
    if (pending === null || result === null || !result.ok) return 0;
    const written = result.summary.added + result.summary.replaced;
    return Math.max(0, rows.length - (pending.at.row + written));
  })();
  const printed = sortDirectoryRows(settings);

  return (
    <div className="tx-stack" data-testid="directory-table">
      {(['columns', 'rows'] as const).map((field) =>
        errors[field] === undefined ? null : (
          <p key={field} className="tx-field__error" data-testid={`directory-error-${field}`}>
            <Icon icon={CircleExclamationPoint} size={16} />
            <span>{errors[field]}</span>
          </p>
        ),
      )}
      <DirectoryGrid
        value={{ columns, rows, sort }}
        onChange={change}
        errors={gridErrors(errors)}
        readOnly={readOnly}
        locked={locked}
        onPasteTable={(at, text) => {
          offer({ text, separator: '\t', at, file: null, headers: false });
        }}
      />
      <div className="tx-cluster">
        {!readOnly && (
          <>
            <Button
              icon={Upload}
              aria-disabled={locked || undefined}
              data-testid="directory-import"
              onClick={() => fileRef.current?.click()}
            >
              Import CSV
            </Button>
            <input
              ref={fileRef}
              type="file"
              hidden
              accept=".csv,.tsv,text/csv,text/tab-separated-values"
              disabled={locked}
              data-testid="directory-import-file"
              onChange={(event) => {
                void chooseFile(event);
              }}
            />
          </>
        )}
        <Button
          icon={Printer}
          data-testid="directory-print"
          onClick={() => {
            setPrinting((presses) => presses + 1);
          }}
        >
          Print list
        </Button>
      </div>
      {!readOnly && (
        <p className="tx-small tx-muted">
          Paste rows copied from a spreadsheet into any cell, or import a CSV or TSV file. You see
          what changes before it is applied.
        </p>
      )}

      <Dialog
        open={pending !== null}
        onClose={cancel}
        title={
          pending === null || pending.file === null
            ? 'Apply the pasted rows?'
            : `Import ${pending.file}?`
        }
        testId="directory-import-dialog"
        returnFocus="opener"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={cancel}
              data-autofocus
              data-testid="directory-import-dialog-cancel"
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              aria-disabled={refusal !== null || undefined}
              aria-describedby={refusal === null ? undefined : refusalId}
              onClick={apply}
              data-testid="directory-import-dialog-confirm"
            >
              Apply
            </Button>
          </>
        }
      >
        <div className="tx-stack" data-testid="directory-import-summary">
          {result?.ok === true && (
            <ul>
              {importSummaryLines(result.summary, after).map((line, index) => (
                <li key={index}>{line}</li>
              ))}
            </ul>
          )}
          {refusal !== null && (
            <div id={refusalId}>
              <Banner tone="warn">{refusal}</Banner>
            </div>
          )}
          <Checkbox
            checked={pending?.headers === true}
            label="First row is headers"
            hint="Its cells become the column headers, from the column the rows start in."
            data-testid="directory-import-headers"
            onChange={(headers) => {
              if (pending !== null) setPending({ ...pending, headers });
            }}
          />
        </div>
      </Dialog>

      {printing > 0 &&
        createPortal(
          <div
            className="tx-directory-print"
            aria-hidden="true"
            data-testid="directory-print-sheet"
          >
            {settings.title.trim() !== '' && <h1>{settings.title}</h1>}
            <table>
              <thead>
                <tr>
                  {columns.map((column, index) => (
                    <th key={index} scope="col">
                      {column.header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {printed.map((row, index) => (
                  <tr key={index}>
                    {columns.map((column, c) => {
                      const cell = row[c] ?? '';
                      return <td key={c}>{column.kind === 'arrow' ? arrowWords(cell) : cell}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
          document.body,
        )}
    </div>
  );
}
