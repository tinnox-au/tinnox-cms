import {
  PLAYBACK_MAX_DAYS,
  PLAYBACK_MAX_DAYS_ONE_SCREEN,
  PLAYBACK_REPORT_TITLE,
  type DisplayDto,
  type PlaybackExportKind,
  type PlaybackReportResponse,
  type PlaybackScreenRef,
  type PlaybackSummaryRow,
} from '@tinnox/contracts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { isAbort, isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useLoad } from '../../hooks/useLoad.ts';
import { matchesSearch } from '../../lib/listView.ts';
import {
  ITEM_TYPE_LABELS,
  PLAYBACK_DAYS_HINT,
  PLAYBACK_DOWNLOAD_LABELS,
  PLAYBACK_EVIDENCE_TEXT,
  PLAYBACK_GAPS_TEXT,
  PLAYBACK_MORE_TEXT,
  PLAYBACK_NAMES_NOTE,
  PLAYBACK_NOTHING_REPORTED,
  PLAYBACK_OBSCURED_TEXT,
  PLAYBACK_PERIODS,
  PLAYBACK_PERIOD_LABELS,
  PLAYBACK_TIME_UNCERTAIN,
  PLAYBACK_TOO_LARGE,
  formatCount,
  formatPlaybackTime,
  formatPlayedAt,
  itemLabel,
  itemPath,
  obscuredNotes,
  parsePlaybackFilter,
  playbackCountLabel,
  playbackFileName,
  playbackFilterParams,
  playbackRequestKey,
  playbackRequestOf,
  playbackRowKey,
  localToday,
  presetRange,
  rangeProblem,
  screenLabel,
  screenNotes,
  screensChosenLabel,
  type PlaybackFilter,
  type PlaybackPeriod,
} from '../../lib/playbackReport.ts';
import { Page } from '../../shell/Page.tsx';
import {
  Blocks,
  ChartColumn,
  Download,
  Film,
  Funnel,
  Image,
  Monitor,
  RefreshCw,
  SearchX,
  X,
} from '../../ui/icons.ts';
import {
  Banner,
  Button,
  DataTable,
  type DataTableColumn,
  EmptyState,
  ErrorNotice,
  Field,
  Icon,
  IconButton,
  NameCell,
  SearchField,
  Segmented,
  Select,
  TextInput,
} from '../../ui/index.ts';
import { ScreenPickerDialog } from '../shared/ScreenPickerDialog.tsx';
import { saveCsv } from './saveCsv.ts';
import './reports.css';

interface Loaded {
  /** The request the report answers (`playbackRequestKey`); empty when nothing was asked. */
  readonly key: string;
  readonly report: PlaybackReportResponse | null;
}

type GroupChoice = PlaybackFilter['groupBy'];

const GROUP_CHOICES: readonly { value: GroupChoice; label: string }[] = [
  { value: 'screen_item', label: 'Screen and item' },
  { value: 'item', label: 'Item' },
];

const ITEM_ICONS = { image: Image, video: Film, app: Blocks } as const;

interface DownloadFailure {
  readonly kind: PlaybackExportKind;
  readonly error: unknown;
}

/**
 * The playback report (CMS-16; docs/portal-v2/stage-c-playback-report.md, section 8): per
 * screen and item, how many times each item played and for how long, as the players logged it.
 * The period, the screens and the grouping are kept in the address (`lib/playbackReport.ts`);
 * the period is checked in the form against the limits of section 7.3 before anything is asked.
 * Time under an emergency message, a slate or on a hidden page is shown apart and is not in the
 * totals (decision F). The two CSV files are fetched through the API client, so a refusal such
 * as `report_too_large` is shown on the page and not as a broken download.
 */
export function PlaybackReportPage() {
  const [params, setParams] = useSearchParams();
  // The day the presets count from: fixed while the page is open, so a report left open past
  // midnight keeps the period it showed.
  const [today] = useState(() => localToday());
  const filter = useMemo(() => parsePlaybackFilter(params, today), [params, today]);
  const problem = rangeProblem(filter.range, filter.screenIds.length);
  const request = useMemo(() => playbackRequestOf(filter), [filter]);
  const key = playbackRequestKey(request);

  const load = useCallback(
    async (signal: AbortSignal): Promise<Loaded> => {
      if (request === null) return { key: '', report: null };
      const report = await api.getPlaybackReport(
        {
          from: request.from,
          to: request.to,
          displayIds: request.displayIds,
          groupBy: request.groupBy,
        },
        signal,
      );
      return { key: playbackRequestKey(request), report };
    },
    [request],
  );
  const { state, reload } = useLoad(load);
  const [query, setQuery] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [picked, setPicked] = useState<ReadonlyMap<string, PlaybackScreenRef>>(new Map());
  const [downloading, setDownloading] = useState<PlaybackExportKind | null>(null);
  const [downloadFailure, setDownloadFailure] = useState<DownloadFailure | null>(null);
  const downloadRequest = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      downloadRequest.current?.abort();
    },
    [],
  );

  const report =
    state.status === 'ready' && state.data.key === key && key !== '' ? state.data.report : null;
  const switching = request !== null && state.status === 'ready' && state.data.key !== key;
  const switchError = switching && state.refreshError !== null ? state.refreshError : null;
  const loading = request !== null && (state.status === 'loading' || switching);
  const loadError = request === null ? null : state.status === 'error' ? state.error : switchError;

  const known = useMemo(() => {
    const names = new Map(picked);
    for (const screen of report?.screens ?? []) {
      names.set(screen.display.id.toLowerCase(), screen.display);
    }
    return names;
  }, [picked, report]);

  const rows = useMemo(() => report?.rows ?? [], [report]);
  const searching = query.trim() !== '';
  const shown = useMemo(
    () =>
      searching
        ? rows.filter((row) =>
            matchesSearch(
              [
                row.item === null ? undefined : itemLabel(row.item),
                row.display === null ? undefined : row.display.name,
              ],
              query,
            ),
          )
        : rows,
    [rows, query, searching],
  );
  const notes = useMemo(() => screenNotes(report?.screens ?? []), [report]);

  /** Changes the given parts of the filter; the notice of an earlier download goes. */
  const setFilter = (change: Partial<PlaybackFilter>) => {
    setDownloadFailure(null);
    setParams(
      (previous) => playbackFilterParams({ ...parsePlaybackFilter(previous, today), ...change }),
      { replace: true },
    );
  };

  const choosePeriod = (period: PlaybackPeriod) => {
    if (period === 'custom') {
      // The dates start as the period shown, so a person adjusts it rather than starting blank.
      setFilter({ period, range: filter.range });
    } else {
      setFilter({ period, range: presetRange(period, today) });
    }
  };

  const download = (kind: PlaybackExportKind) => {
    if (request === null || downloading !== null) return;
    const controller = new AbortController();
    downloadRequest.current = controller;
    setDownloading(kind);
    setDownloadFailure(null);
    api
      .getPlaybackExport(
        { from: request.from, to: request.to, displayIds: request.displayIds },
        kind,
        controller.signal,
      )
      .then((text) => {
        saveCsv(playbackFileName(kind, request), text);
      })
      .catch((error: unknown) => {
        if (!isAbort(error)) setDownloadFailure({ kind, error });
      })
      .finally(() => {
        if (downloadRequest.current !== controller) return;
        downloadRequest.current = null;
        setDownloading(null);
      });
  };

  const confirmScreens = (displays: readonly DisplayDto[]) => {
    const names = new Map(picked);
    for (const display of displays) {
      names.set(display.id.toLowerCase(), {
        id: display.id,
        name: display.name,
        deleted: false,
        timeZone: '',
      });
    }
    setPicked(names);
    setPickerOpen(false);
    setFilter({ screenIds: displays.map((display) => display.id) });
  };

  const byScreen = filter.groupBy === 'screen_item';
  const columns: DataTableColumn<PlaybackSummaryRow>[] = [];
  if (byScreen) {
    columns.push({
      id: 'screen',
      header: 'Screen',
      width: '200px',
      cell: (row) =>
        row.display === null ? null : (
          <NameCell
            name={screenLabel(row.display)}
            to={row.display.deleted ? undefined : `/screens/${row.display.id}`}
            media={<Icon icon={Monitor} size={18} />}
          />
        ),
    });
  }
  columns.push(
    {
      id: 'item',
      header: 'Item',
      grow: true,
      cell: (row) =>
        row.item === null ? null : (
          <NameCell
            name={itemLabel(row.item)}
            to={itemPath(row.item) ?? undefined}
            media={<Icon icon={ITEM_ICONS[row.item.type]} size={18} />}
            meta={ITEM_TYPE_LABELS[row.item.type]}
          />
        ),
    },
    {
      id: 'plays',
      header: 'Plays',
      numeric: true,
      nowrap: true,
      cell: (row) => formatCount(row.plays),
    },
    {
      id: 'time',
      header: 'Time on screen',
      numeric: true,
      cell: (row) => (
        <span className="tx-playback-time">
          <span className="tx-playback-time__total">{formatPlaybackTime(row.onScreenMs)}</span>
          {obscuredNotes(row.obscuredMs).map((note) => (
            <span key={note} className="tx-playback-time__apart">
              {note}
            </span>
          ))}
        </span>
      ),
    },
    {
      id: 'last',
      header: 'Last played',
      width: '190px',
      priority: 2,
      cell: (row) => (
        <span className="tx-playback-last">
          {row.lastEndedAt === null ? (
            <span>
              <span aria-hidden="true">–</span>
              <span className="tx-visually-hidden">None counted</span>
            </span>
          ) : (
            <time dateTime={row.lastEndedAt} title={row.lastEndedAt}>
              {formatPlayedAt(row.lastEndedAt, row.display?.timeZone)}
            </time>
          )}
          {row.uncertainRecords > 0 && (
            <span className="tx-playback-last__note">{PLAYBACK_TIME_UNCERTAIN}</span>
          )}
        </span>
      ),
    },
  );

  const filters = (
    <div className="tx-playback-filters" data-testid="playback-filters">
      <Field label="Period" hint={PLAYBACK_DAYS_HINT} className="tx-playback-filters__period">
        {(control) => (
          <Select
            {...control}
            value={filter.period}
            onChange={(event) => {
              choosePeriod(event.target.value as PlaybackPeriod);
            }}
            data-testid="playback-period"
          >
            {PLAYBACK_PERIODS.map((period) => (
              <option key={period} value={period}>
                {PLAYBACK_PERIOD_LABELS[period]}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {filter.period === 'custom' && (
        <>
          <Field label="From" error={problem?.field === 'from' ? problem.message : undefined}>
            {(control) => (
              <TextInput
                {...control}
                type="date"
                value={filter.range.from}
                onChange={(event) => {
                  setFilter({ range: { ...filter.range, from: event.target.value } });
                }}
                data-testid="playback-from"
              />
            )}
          </Field>
          <Field label="To" error={problem?.field === 'to' ? problem.message : undefined}>
            {(control) => (
              <TextInput
                {...control}
                type="date"
                value={filter.range.to}
                onChange={(event) => {
                  setFilter({ range: { ...filter.range, to: event.target.value } });
                }}
                data-testid="playback-to"
              />
            )}
          </Field>
        </>
      )}
      <div className="tx-playback-filters__screens">
        <p className="tx-field__label">Screens</p>
        <div className="tx-playback-filters__screens-row">
          <span className="tx-playback-filters__chosen" data-testid="playback-screens">
            {screensChosenLabel(filter.screenIds, known)}
          </span>
          <Button
            size="sm"
            icon={Funnel}
            onClick={() => {
              setPickerOpen(true);
            }}
            data-testid="playback-screens-filter"
          >
            Filter screens
          </Button>
          {filter.screenIds.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              icon={X}
              onClick={() => {
                setFilter({ screenIds: [] });
              }}
              data-testid="playback-screens-all"
            >
              Show all screens
            </Button>
          )}
        </div>
      </div>
      {problem !== null && filter.period !== 'custom' && (
        // A preset is never too long for one screen, but may be for several (Last month has 31).
        <p className="tx-field__error" role="alert" data-testid="playback-range-problem">
          {problem.message}
        </p>
      )}
    </div>
  );

  const downloads = (
    <div className="tx-playback-downloads" data-testid="playback-downloads">
      <div className="tx-playback-downloads__buttons">
        {(['summary', 'detail'] as const).map((kind) => (
          <Button
            key={kind}
            icon={Download}
            busy={downloading === kind}
            aria-disabled={request === null || (downloading !== null && downloading !== kind)}
            onClick={() => {
              download(kind);
            }}
            data-testid={`playback-download-${kind}`}
          >
            {PLAYBACK_DOWNLOAD_LABELS[kind]}
          </Button>
        ))}
      </div>
      <p className="tx-small tx-muted">{PLAYBACK_NAMES_NOTE}</p>
      {downloadFailure !== null &&
        (isApiRequestError(downloadFailure.error) &&
        downloadFailure.error.code === 'report_too_large' ? (
          <Banner
            tone="danger"
            live="assertive"
            title={PLAYBACK_TOO_LARGE.title}
            onDismiss={() => {
              setDownloadFailure(null);
            }}
          >
            {PLAYBACK_TOO_LARGE.text}
          </Banner>
        ) : (
          <ErrorNotice
            error={downloadFailure.error}
            title={
              downloadFailure.kind === 'summary'
                ? 'The summary file was not downloaded'
                : 'The detail file was not downloaded'
            }
            onRetry={() => {
              download(downloadFailure.kind);
            }}
            onDismiss={() => {
              setDownloadFailure(null);
            }}
          />
        ))}
    </div>
  );

  let content;
  if (request === null) {
    content = null;
  } else if (loadError !== null) {
    content = (
      <ErrorNotice
        error={loadError}
        title="The playback report could not be loaded"
        onRetry={reload}
      />
    );
  } else {
    content = (
      <>
        {notes.length > 0 && (
          <Banner tone="warn" title="About these screens" live="polite">
            <ul className="tx-playback-notes" data-testid="playback-screen-notes">
              {notes.map((note) => (
                <li key={note.display.id} data-testid={`playback-screen-note-${note.display.id}`}>
                  <strong>{screenLabel(note.display)}</strong>
                  {note.lines.map((line, index) => (
                    <span key={index}> {line}</span>
                  ))}
                </li>
              ))}
            </ul>
          </Banner>
        )}
        {report !== null && report.rows.length === 0 && !loading ? (
          <EmptyState
            icon={ChartColumn}
            title={PLAYBACK_NOTHING_REPORTED}
            level={2}
            className="tx-playback-empty"
          >
            {PLAYBACK_GAPS_TEXT}
          </EmptyState>
        ) : (
          <>
            <div className="tx-toolbar">
              <div className="tx-playback-toolbar__start">
                <SearchField
                  label="Search items"
                  value={query}
                  onChange={setQuery}
                  data-testid="playback-search"
                />
                <Segmented<GroupChoice>
                  label="Group by"
                  size="sm"
                  options={GROUP_CHOICES}
                  value={filter.groupBy}
                  onChange={(value) => {
                    setFilter({ groupBy: value });
                  }}
                />
              </div>
              <div className="tx-toolbar__end">
                <p className="tx-toolbar__count" aria-live="polite" data-testid="playback-count">
                  {loading || report === null
                    ? ''
                    : playbackCountLabel(shown.length, rows.length, searching)}
                </p>
                <IconButton
                  icon={RefreshCw}
                  label="Refresh"
                  onClick={reload}
                  data-testid="playback-refresh"
                />
              </div>
            </div>
            {report?.more === true && !loading && (
              <div data-testid="playback-more">
                <Banner tone="info">{PLAYBACK_MORE_TEXT}</Banner>
              </div>
            )}
            <DataTable
              caption={byScreen ? 'Playback by screen and item' : 'Playback by item'}
              columns={columns}
              rows={loading ? [] : shown}
              rowId={playbackRowKey}
              loading={loading}
              loadingRows={6}
              rowTestId={(row) => `playback-row-${playbackRowKey(row)}`}
              empty={
                <EmptyState
                  variant="inline"
                  icon={SearchX}
                  title="No item matches this search"
                  action={
                    <Button
                      onClick={() => {
                        setQuery('');
                      }}
                    >
                      Clear search
                    </Button>
                  }
                >
                  No row shown here has those words in its item or screen name.
                </EmptyState>
              }
              className="tx-playback-table"
            />
          </>
        )}
      </>
    );
  }

  return (
    <Page title={PLAYBACK_REPORT_TITLE}>
      <div className="tx-stack tx-playback" data-testid="playback-page">
        <div className="tx-playback-intro" data-testid="playback-intro">
          <p>{PLAYBACK_EVIDENCE_TEXT}</p>
          <p>{PLAYBACK_GAPS_TEXT}</p>
          <p>{PLAYBACK_OBSCURED_TEXT}</p>
        </div>
        {filters}
        {downloads}
        {state.status === 'ready' && !switching && state.refreshError !== null && (
          <ErrorNotice
            error={state.refreshError}
            title="The playback report could not be refreshed"
            onRetry={reload}
          />
        )}
        {content}
      </div>
      <ScreenPickerDialog
        open={pickerOpen}
        multiple
        tagFilter
        title="Screens in the report"
        description={`A report for one screen can cover up to ${String(PLAYBACK_MAX_DAYS_ONE_SCREEN)} days. A report for several screens covers up to ${String(PLAYBACK_MAX_DAYS)} days.`}
        confirmLabel={(count) => (count === 1 ? 'Show 1 screen' : `Show ${String(count)} screens`)}
        initialSelectedIds={filter.screenIds}
        onClose={() => {
          setPickerOpen(false);
        }}
        onConfirm={confirmScreens}
        testId="playback-screen-picker"
      />
    </Page>
  );
}
