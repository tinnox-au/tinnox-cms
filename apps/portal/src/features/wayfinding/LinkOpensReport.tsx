import {
  localWallClock,
  WayfindingLinkOpensQuerySchema,
  type WayfindingLinkOpensQuery,
  type WayfindingLinkOpensRow,
} from '@tinnox/contracts';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useLoad } from '../../hooks/useLoad.ts';
import { DEFAULT_PAGE_SIZE, paginate } from '../../lib/listView.ts';
import { formatCount, presetRange } from '../../lib/playbackReport.ts';
import { Download } from '../../ui/icons.ts';
import {
  Banner,
  Button,
  DataTable,
  ErrorNotice,
  Field,
  Pagination,
  TextInput,
  type DataTableColumn,
} from '../../ui/index.ts';
import { saveCsv } from '../reports/saveCsv.ts';

// The stored calendar date already follows the site. Never shift it to the browser's zone.
const date = new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeZone: 'UTC' });
const columns: readonly DataTableColumn<WayfindingLinkOpensRow>[] = [
  {
    id: 'day',
    header: 'Date',
    numeric: true,
    cell: ({ day }) => <time dateTime={day}>{date.format(Date.parse(day))}</time>,
  },
  {
    id: 'label',
    header: 'Link',
    grow: true,
    cell: ({ label }) => <bdi className="tx-wf-link-label">{label}</bdi>,
  },
  {
    id: 'opens',
    header: 'Opens',
    numeric: true,
    align: 'end',
    cell: ({ opens }) => formatCount(opens),
  },
];

function Failure({ error, title, retry }: { error: unknown; title: string; retry: () => void }) {
  if (isApiRequestError(error) && error.code === 'report_too_large') {
    return (
      <Banner tone="warn" live="polite" title="This report is too large">
        <p>{error.message}</p>
      </Banner>
    );
  }
  return <ErrorNotice error={error} title={title} onRetry={retry} />;
}

/** Keyed by range so a new date drops the old table, page, errors and pending download together. */
function Results({ mapId, from, to }: WayfindingLinkOpensQuery & { mapId: string }) {
  const { state, reload } = useLoad(
    useCallback(
      (signal) => api.getWayfindingLinkOpens(mapId, { from, to }, signal),
      [mapId, from, to],
    ),
  );
  const [page, setPage] = useState(1);
  const [downloading, setDownloading] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => pending.current?.abort(), []);

  const download = async () => {
    if (pending.current !== null) return;
    const controller = new AbortController();
    pending.current = controller;
    setDownloading(true);
    setFailure(null);
    try {
      const file = await api.getWayfindingLinkOpensExport(mapId, { from, to }, controller.signal);
      if (!controller.signal.aborted) await saveCsv(`link-opens-${from}-to-${to}.csv`, file);
    } catch (error) {
      if (!controller.signal.aborted) setFailure(error);
    } finally {
      pending.current = null;
      setDownloading(false);
    }
  };

  if (state.status === 'loading') {
    return (
      <p className="tx-stack tx-wf-card-note" role="status">
        Loading opens…
      </p>
    );
  }
  if (state.status === 'error') {
    return (
      <div className="tx-stack">
        <Failure error={state.error} title="The report could not be loaded" retry={reload} />
      </div>
    );
  }

  const { rows, info } = paginate(state.data.rows, page, DEFAULT_PAGE_SIZE);
  return (
    <>
      <Button icon={Download} busy={downloading} onClick={() => void download()}>
        Download CSV
      </Button>
      <div className="tx-stack">
        {failure !== null && (
          <Failure
            error={failure}
            title="The CSV could not be downloaded"
            retry={() => void download()}
          />
        )}
        {rows.length === 0 ? (
          <p role="status" className="tx-wf-card-note">
            No links were opened on these dates.
          </p>
        ) : (
          <DataTable
            caption="Opens by day"
            density="compact"
            columns={columns}
            rows={rows}
            rowId={(row) => `${row.day}-${row.linkId}`}
            footer={info.pageCount > 1 && <Pagination info={info} onPageChange={setPage} />}
          />
        )}
      </div>
    </>
  );
}

export function LinkOpensReport({ mapId, zone }: { mapId: string; zone: string }) {
  const [params, setParams] = useSearchParams();
  const [range, setRange] = useState(() => {
    const now = new Date();
    const today = localWallClock(now.getTime(), zone)?.stamp ?? now.toISOString();
    const initial = presetRange('last30', today.slice(0, 10));
    return { from: params.get('from') ?? initial.from, to: params.get('to') ?? initial.to };
  });
  const checked = WayfindingLinkOpensQuerySchema.safeParse(range);
  const issue = checked.error?.issues[0];

  return (
    <div className="tx-wf-opens">
      <div className="tx-cluster tx-wf-opens-dates" aria-live="polite">
        {(['from', 'to'] as const).map((field) => (
          <Field
            key={field}
            label={field === 'from' ? 'From' : 'To'}
            required
            error={
              issue?.path[0] === field
                ? issue.code === 'custom'
                  ? issue.message
                  : 'Enter a valid date.'
                : undefined
            }
          >
            {(control) => (
              <TextInput
                {...control}
                type="date"
                name={field}
                autoComplete="off"
                value={range[field]}
                onChange={(event) => {
                  const next = { ...range, [field]: event.target.value };
                  // Drop the old result immediately, before the router finishes its transition.
                  setRange(next);
                  setParams({ opens: 'day', ...next }, { replace: true });
                }}
              />
            )}
          </Field>
        ))}
      </div>
      {checked.success && (
        <Results key={`${range.from}/${range.to}`} mapId={mapId} {...checked.data} />
      )}
    </div>
  );
}
