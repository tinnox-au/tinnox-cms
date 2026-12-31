import { ROUTES, type DocumentPageException, type Limits } from '@tinnox/contracts';
import { useId, useRef, useState } from 'react';
import { exceptionsFromRows, pageRowsFrom, type PageRow } from '../../../lib/documentItem.ts';
import { formatDurationMs } from '../../../lib/format.ts';
import { countLabel } from '../../../lib/listView.ts';
import { Banner, Button, Checkbox, Dialog, Field, TextInput } from '../../../ui/index.ts';
import './playlistEditor.css';

export interface DocumentPagesDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly documentId: string;
  /** The document's name, for the title. */
  readonly name: string;
  readonly pageCount: number;
  /** The item's time per page, in milliseconds. */
  readonly pageDurationMs: number;
  readonly exceptions: readonly DocumentPageException[];
  readonly limits: Pick<Limits, 'minImageItemDurationMs' | 'maxImageItemDurationMs'>;
  /** The role may not change playlists: the pages are listed, nothing can be changed. */
  readonly readOnly: boolean;
  readonly onApply: (exceptions: readonly DocumentPageException[]) => void;
}

/**
 * The Pages panel of a document item (CMS-17 section 7): every page with its picture, where a
 * page gets its own time or is skipped; the total follows as it is typed. Applying changes the
 * draft only; the playlist is saved as any other change is. The opener mounts it afresh (a new
 * `key`) each time, so its rows start from the item.
 */
export function DocumentPagesDialog({
  open,
  onClose,
  documentId,
  name,
  pageCount,
  pageDurationMs,
  exceptions,
  limits,
  readOnly,
  onApply,
}: DocumentPagesDialogProps) {
  const [rows, setRows] = useState<readonly PageRow[]>(() => pageRowsFrom(pageCount, exceptions));
  const [attempted, setAttempted] = useState(false);
  const pages = useRef<HTMLOListElement>(null);
  const problemId = useId();
  const result = exceptionsFromRows(rows, pageDurationMs, limits);
  const shown = attempted && !result.ok ? result : null;
  const skipProblem = shown?.form ?? null;

  const change = (page: number, next: Partial<PageRow>) => {
    setRows((current) => current.map((row) => (row.page === page ? { ...row, ...next } : row)));
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Pages of ${name}`}
      description={`Each page shows for ${formatDurationMs(pageDurationMs)}, the time per page, unless it has a time of its own. A skipped page is not shown.`}
      size="md"
      testId="playlist-editor-pages-dialog"
      footerStart={
        <span className="tx-num" role="status" data-testid="playlist-editor-pages-total">
          {result.ok
            ? `${String(result.played)} of ${countLabel(pageCount, 'page')}, ${formatDurationMs(result.totalMs)} in all`
            : result.form !== null
              ? `0 of ${countLabel(pageCount, 'page')}`
              : 'The total shows once every time is valid.'}
        </span>
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {readOnly ? 'Close' : 'Cancel'}
          </Button>
          {!readOnly && (
            <Button
              variant="primary"
              data-testid="playlist-editor-pages-apply"
              onClick={() => {
                setAttempted(true);
                if (!result.ok) {
                  // The first invalid time or Skip box takes focus once its message is in place.
                  window.requestAnimationFrame(() => {
                    pages.current
                      ?.querySelector<HTMLInputElement>('[aria-invalid="true"]')
                      ?.focus();
                  });
                  return;
                }
                onApply(result.exceptions);
                onClose();
              }}
            >
              Apply
            </Button>
          )}
        </>
      }
    >
      {skipProblem !== null && (
        <Banner tone="danger">
          <span id={problemId}>{skipProblem}</span>
        </Banner>
      )}
      <ol ref={pages} className="tx-playlist-editor-pages" data-testid="playlist-editor-pages">
        {rows.map((row) => (
          <li
            key={row.page}
            className="tx-playlist-editor-pages__row"
            data-testid="playlist-editor-page"
          >
            <img
              className="tx-playlist-editor-pages__thumb"
              src={ROUTES.mediaPageThumbnail(documentId, row.page)}
              alt=""
              loading="lazy"
              decoding="async"
              draggable={false}
            />
            <span className="tx-playlist-editor-pages__number tx-num">Page {row.page}</span>
            <Field
              label={`Own time for page ${String(row.page)}`}
              optional
              error={shown?.pages[row.page]}
              className="tx-playlist-editor-pages__time"
            >
              {(control) => (
                <TextInput
                  {...control}
                  numeric
                  inputMode="decimal"
                  width="xs"
                  suffix="s"
                  autoComplete="off"
                  placeholder={String(pageDurationMs / 1000)}
                  value={row.ownText}
                  disabled={row.skip}
                  readOnly={readOnly}
                  data-testid="playlist-editor-page-time"
                  onChange={(event) => {
                    change(row.page, { ownText: event.target.value });
                  }}
                />
              )}
            </Field>
            <Checkbox
              label={`Skip page ${String(row.page)}`}
              aria-invalid={skipProblem === null ? undefined : true}
              aria-describedby={skipProblem === null ? undefined : problemId}
              checked={row.skip}
              disabled={readOnly}
              className="tx-playlist-editor-pages__skip"
              data-testid="playlist-editor-page-skip"
              onChange={(skip) => {
                change(row.page, { skip });
              }}
            />
          </li>
        ))}
      </ol>
    </Dialog>
  );
}
