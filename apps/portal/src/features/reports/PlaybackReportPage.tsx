import {
  PLAYBACK_REPORT_TITLE,
  type DisplayDto,
  type PlaybackExportKind,
  type PlaybackReportResponse,
  type PlaybackScreenRef,
  type PlaybackSummaryRow,
} from '@tinnox/contracts';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiRequestError, isAbort, isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useLoad } from '../../hooks/useLoad.ts';
import { matchesSearch } from '../../lib/listView.ts';
import {
  PLAYBACK_DAYS_HINT,
  PLAYBACK_DOWNLOAD_LABELS,
  PLAYBACK_EVIDENCE_TEXT,
  PLAYBACK_FILES_NOTE,
  PLAYBACK_GAPS_TEXT,
  PLAYBACK_MORE_TEXT,
  PLAYBACK_NAMES_NOTE,
  PLAYBACK_NOTHING_KEPT,
  PLAYBACK_NOTHING_REPORTED,
  PLAYBACK_OBSCURED_TEXT,
  PLAYBACK_PERIODS,
  PLAYBACK_PERIOD_LABELS,
  PLAYBACK_BUSY_RETRIES,
  PLAYBACK_PICKER_TEXT,
  PLAYBACK_SETTLE_MS,
  playbackBusyWaitMs,
  PLAYBACK_TIME_UNCERTAIN,
  PLAYBACK_TOO_LARGE_TITLES,
  formatCount,
  formatPlaybackTime,
  formatPlayedAt,
  groupByScreen,
  itemLabel,
  itemPath,
  itemTypeMeta,
  localToday,
  obscuredNotes,
  parsePlaybackFilter,
  playbackCountLabel,
  playbackFileName,
  playbackFilterParams,
  playbackRequestKey,
  playbackRequestOf,
  playbackRetentionNotice,
  playbackRowKey,
  playbackSearchEmptyText,
  presetRange,
  rangeProblem,
  screenLabel,
  screenNotes,
  screensChosenLabel,
  screensProblem,
  type PlaybackFilter,
  type PlaybackPeriod,
  type PlaybackRequest,
} from '../../lib/playbackReport.ts';
import { useSession } from '../../session/AuthenticatedSession.tsx';
import { Page } from '../../shell/Page.tsx';
import {
  Blocks,
  ChartColumn,
  Download,
  FileText,
  Film,
  Funnel,
  Globe,
  Image,
  RefreshCw,
  SearchX,
  X,
} from '../../ui/icons.ts';
import {
  Banner,
  Button,
  Card,
  DataTable,
  type DataTableColumn,
  EmptyState,
  ErrorNotice,
  Field,
  FieldGroup,
  Icon,
  IconButton,
  NameCell,
  SearchField,
  Segmented,
  Select,
  TextInput,
} from '../../ui/index.ts';
import { PreviewThumb } from '../shared/MediaThumb.tsx';
import { ScreenPickerDialog } from '../shared/ScreenPickerDialog.tsx';
import { elementByTestId } from '../shared/useRowFocusReturn.ts';
import { saveCsv } from './saveCsv.ts';
import './reports.css';

interface Loaded {
  /** The request the report answers (`playbackRequestKey`); empty when nothing was asked. */
  readonly key: string;
  readonly report: PlaybackReportResponse | null;
}

/**
 * A failed load or download, shown by its cause. `report_too_large` and `rate_limited` show the
 * server's own message, which says which limit was met (too many rows, too slow, two reports
 * still being made, or too many requests); too large has no Try again, since asking again fails
 * the same way. Anything else is an ErrorNotice, with its code and request reference.
 */
function FailureNotice({
  error,
  title,
  tooLargeTitle,
  onRetry,
  onDismiss,
}: {
  readonly error: unknown;
  readonly title: string;
  readonly tooLargeTitle: string;
  readonly onRetry: () => void;
  readonly onDismiss?: () => void;
}): ReactNode {
  if (isApiRequestError(error) && error.code === 'report_too_large') {
    return (
      <Banner
        tone="danger"
        live="assertive"
        title={tooLargeTitle}
        {...(onDismiss === undefined ? {} : { onDismiss })}
      >
        {error.message}
      </Banner>
    );
  }
  if (isApiRequestError(error) && error.code === 'rate_limited') {
    return (
      <Banner
        tone="warn"
        live="polite"
        actions={
          <Button variant="secondary" onClick={onRetry}>
            Try again
          </Button>
        }
        {...(onDismiss === undefined ? {} : { onDismiss })}
      >
        {error.message}
      </Banner>
    );
  }
  return (
    <ErrorNotice
      error={error}
      title={title}
      onRetry={onRetry}
      {...(onDismiss === undefined ? {} : { onDismiss })}
    />
  );
}

/**
 * A failed report load with the request it was for. The page shows a failure only under the
 * filter it belongs to: after a change of filter, an earlier request's failure (a 429 among
 * them) is never shown while the new one loads.
 */
class ReportLoadError extends Error {
  readonly key: string;
  readonly failure: unknown;

  constructor(key: string, failure: unknown) {
    super('the playback report was not loaded');
    this.name = 'ReportLoadError';
    this.key = key;
    this.failure = failure;
  }
}

/** The request a load is for, with its key; null request when the filter is refused. */
interface Settled {
  readonly key: string;
  readonly request: PlaybackRequest | null;
}

/** The key of the answer before any request was settled: never a filter's key. */
const NOT_ASKED = '\u0000not-asked';

/** Waits `ms`, or rejects as an aborted request as soon as `signal` aborts. */
function waitUnlessAborted(ms: number, signal: AbortSignal): Promise<void> {
  const aborted = () =>
    new ApiRequestError({
      status: 0,
      code: 'aborted',
      message: 'The request was cancelled.',
      fromApi: false,
    });
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(aborted());
      return;
    }
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(aborted());
    };
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

type GroupChoice = PlaybackFilter['groupBy'];

const GROUP_CHOICES: readonly { value: GroupChoice; label: string }[] = [
  { value: 'screen_item', label: 'Screen and item' },
  { value: 'item', label: 'Item' },
];

const ITEM_ICONS = {
  image: Image,
  video: Film,
  document: FileText,
  app: Blocks,
  web: Globe,
} as const;

interface DownloadFailure {
  readonly kind: PlaybackExportKind;
  readonly error: unknown;
}

/** An item's picture: the media thumbnail as the other lists load it, an icon for apps and deleted media. */
function ItemMedia({ item }: { readonly item: NonNullable<PlaybackSummaryRow['item']> }) {
  if (item.type !== 'app' && item.type !== 'web' && !item.deleted) {
    return <PreviewThumb mediaId={item.id} kind={item.type} size="sm" noBadge />;
  }
  return (
    <span className="tx-playback-item-icon">
      <Icon icon={ITEM_ICONS[item.type]} size={18} />
    </span>
  );
}

/**
 * The notes that qualify a row's time on screen: in its column, and in a phone-narrow table on a
 * line of their own under the row (`timeNoteLine`), so the item's name keeps the width.
 */
function timeNotes(row: PlaybackSummaryRow): string[] {
  const notes = obscuredNotes(row.obscuredMs);
  return row.uncertainRecords > 0 ? [...notes, PLAYBACK_TIME_UNCERTAIN] : notes;
}

function timeNoteLine(row: PlaybackSummaryRow): ReactNode {
  const notes = timeNotes(row);
  return notes.length === 0 ? null : notes.map((note, index) => <span key={index}>{note}</span>);
}

const itemColumns: readonly DataTableColumn<PlaybackSummaryRow>[] = [
  {
    id: 'item',
    header: 'Item',
    grow: true,
    cell: (row) =>
      row.item === null ? null : (
        <NameCell
          name={itemLabel(row.item)}
          to={itemPath(row.item) ?? undefined}
          media={<ItemMedia item={row.item} />}
          meta={itemTypeMeta(row.item)}
        />
      ),
  },
  {
    id: 'plays',
    header: 'Plays',
    numeric: true,
    align: 'end',
    nowrap: true,
    cell: (row) => formatCount(row.plays),
  },
  {
    id: 'time',
    header: 'Time on screen',
    numeric: true,
    align: 'end',
    // Always shown, also at phone width: the notes that qualify the figures live here.
    cell: (row) => (
      <span className="tx-playback-time">
        <span className="tx-playback-time__total">{formatPlaybackTime(row.onScreenMs)}</span>
        {timeNotes(row).map((note, index) => (
          <span key={index} className="tx-playback-time__apart">
            {note}
          </span>
        ))}
      </span>
    ),
  },
  {
    id: 'last',
    header: 'Last played',
    width: '230px',
    nowrap: true,
    priority: 2,
    cell: (row) =>
      row.lastEndedAt === null ? (
        <span>
          <span aria-hidden="true">–</span>
          <span className="tx-visually-hidden">None counted</span>
        </span>
      ) : (
        <time dateTime={row.lastEndedAt} title={row.lastEndedAt}>
          {formatPlayedAt(row.lastEndedAt, row.display?.timeZone)}
        </time>
      ),
  },
];

/** One screen's rows under its own heading: the "Screen and item" view (section 8.1). */
function ScreenSection({
  display,
  onScreenMs,
  rows,
}: {
  readonly display: PlaybackScreenRef;
  readonly onScreenMs: number;
  readonly rows: readonly PlaybackSummaryRow[];
}) {
  const headingId = useId();
  const name = screenLabel(display);
  return (
    <Card
      as="section"
      flush
      className="tx-playback-screen"
      aria-labelledby={headingId}
      data-testid={`playback-screen-${display.id}`}
    >
      <div className="tx-card__head">
        <h2 id={headingId} className="tx-h2 tx-playback-screen__name">
          {display.deleted ? name : <Link to={`/screens/${display.id}`}>{name}</Link>}
        </h2>
        <p className="tx-playback-screen__total">{formatPlaybackTime(onScreenMs)} on screen</p>
      </div>
      <DataTable
        caption={`Playback on ${name}`}
        columns={itemColumns}
        rows={rows}
        rowId={playbackRowKey}
        rowTestId={(row) => `playback-row-${playbackRowKey(row)}`}
        narrowRowNote={timeNoteLine}
        className="tx-playback-table"
      />
    </Card>
  );
}

/**
 * The playback report (CMS-16; docs/portal-v2/stage-c-playback-report.md, section 8): per
 * screen and item, how many times each item played and for how long, as the players logged it.
 * The period, the screens and the grouping are kept in the address (`lib/playbackReport.ts`);
 * the filter is checked in the form against the limits of section 7.3 before anything is asked.
 * In the "Screen and item" view each screen has its own heading and table, screens ordered by
 * their time on screen. Time when something else was showing is listed apart and is not in the
 * totals (decision F). The two CSV files are fetched through the API client, so a refusal such
 * as `report_too_large` is shown on the page and not as a broken download.
 */
export function PlaybackReportPage() {
  const { limits } = useSession();
  const [params, setParams] = useSearchParams();
  // The day the presets count from: fixed while the page is open, so a report left open past
  // midnight keeps the period it showed.
  const [today] = useState(() => localToday());
  const filter = useMemo(() => parsePlaybackFilter(params, today), [params, today]);

  // The organisation's screens, counted so that "All screens" over 100 is refused beforehand.
  const loadScreens = useCallback((signal: AbortSignal) => api.listDisplays(signal), []);
  const screensRead = useLoad(loadScreens).state;
  const screenCount =
    screensRead.status === 'ready' && Array.isArray(screensRead.data)
      ? screensRead.data.length
      : null;

  const problem = rangeProblem(filter.range, filter.screenIds.length);
  const screensIssue = screensProblem(filter.screenIds.length, screenCount);
  const blocked = problem?.message ?? screensIssue;
  const request = useMemo(() => playbackRequestOf(filter, screenCount), [filter, screenCount]);
  const retentionNotice =
    request === null
      ? null
      : playbackRetentionNotice(request.from, today, limits.playRecordRetentionDays);
  const key = playbackRequestKey(request);
  const keyNow = useRef(key);
  useEffect(() => {
    keyNow.current = key;
  });

  // The request the report is loaded for: the filter's, once it has stayed the same for
  // PLAYBACK_SETTLE_MS (at once on the first load), so a burst of changes sends one request. Held
  // by its key, so a new object for the same filter (the screen count arriving) sends nothing.
  // "All screens" waits for the screen count, which may refuse it (more than 100 screens).
  const [settled, setSettled] = useState<Settled | null>(null);
  const countPending = filter.screenIds.length === 0 && screensRead.status === 'loading';
  useEffect(() => {
    if (countPending || (settled !== null && settled.key === key)) return undefined;
    // A timer even for the first load: StrictMode's trial mount clears it, so it sends nothing.
    const timer = window.setTimeout(
      () => {
        setSettled({ key, request });
      },
      settled === null ? 0 : PLAYBACK_SETTLE_MS,
    );
    return () => {
      window.clearTimeout(timer);
    };
  }, [countPending, key, request, settled]);

  const load = useCallback(
    async (signal: AbortSignal): Promise<Loaded> => {
      if (settled === null) return { key: NOT_ASKED, report: null };
      const asked = settled.request;
      if (asked === null) return { key: '', report: null };
      // A busy answer (both of the member's report slots taken) is waited out a few times
      // before it is shown; the page stays in its loading state meanwhile. A change of filter
      // aborts the signal, which drops the wait and the retry with it.
      for (let retries = 0; ; retries += 1) {
        try {
          const report = await api.getPlaybackReport(
            {
              from: asked.from,
              to: asked.to,
              displayIds: asked.displayIds,
              groupBy: asked.groupBy,
            },
            signal,
          );
          return { key: settled.key, report };
        } catch (error) {
          // An abort stays an abort, so useLoad drops it.
          if (isAbort(error)) throw error;
          const wait = playbackBusyWaitMs(error);
          if (wait === null || retries >= PLAYBACK_BUSY_RETRIES) {
            throw new ReportLoadError(settled.key, error);
          }
          await waitUnlessAborted(wait, signal);
        }
      }
    },
    [settled],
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
  // A failure is this filter's only when its request was this filter's.
  const ownFailure = (error: unknown): unknown =>
    error instanceof ReportLoadError ? (error.key === key ? error.failure : null) : error;
  const failed = state.status === 'error' ? ownFailure(state.error) : null;
  const switchError =
    switching && state.refreshError !== null ? ownFailure(state.refreshError) : null;
  const loading =
    request !== null &&
    (state.status === 'loading' || switching || (state.status === 'error' && failed === null));
  const loadError = request === null ? null : (failed ?? switchError);
  // A refresh of the report on screen that failed, this filter's only (unwrapped like the others).
  const refreshFailure =
    request !== null && state.status === 'ready' && !switching && state.refreshError !== null
      ? ownFailure(state.refreshError)
      : null;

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
  const byScreen = filter.groupBy === 'screen_item';
  const groups = useMemo(() => (byScreen ? groupByScreen(shown) : []), [byScreen, shown]);
  // Section 8.2: for screens that never reported, their note says it; "nothing logged" would
  // only repeat it.
  const onlyNeverReported =
    report !== null &&
    report.screens.length > 0 &&
    report.screens.every((screen) => !screen.everReported);
  const empty = report !== null && report.rows.length === 0 && !loading;
  const emptyTitle =
    retentionNotice !== null
      ? PLAYBACK_NOTHING_KEPT
      : onlyNeverReported
        ? null
        : PLAYBACK_NOTHING_REPORTED;

  // A new filter has its own settled request, even on returning to the same dates.
  const [refreshed, setRefreshed] = useState<Settled | null>(null);
  const refreshedEmpty = empty && refreshed !== null && refreshed === settled;
  const refreshHadFocus = useRef(false);
  // React detaches the ref before the button leaves the document.
  const trackRefresh = useCallback(
    (button: HTMLButtonElement | null) => () => {
      refreshHadFocus.current = document.activeElement === button;
    },
    [],
  );
  useLayoutEffect(() => {
    if (refreshedEmpty && refreshHadFocus.current && document.activeElement === document.body) {
      elementByTestId('playback-screens-filter')()?.focus();
    }
  }, [refreshedEmpty]);

  /** Stops a download under way: its answer belongs to the filter it was asked for. */
  const dropDownload = () => {
    downloadRequest.current?.abort();
    downloadRequest.current = null;
    setDownloading(null);
    setDownloadFailure(null);
  };

  /** Changes the given parts of the filter; a download of the old filter is dropped. */
  const setFilter = (change: Partial<PlaybackFilter>) => {
    dropDownload();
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
    const startedFor = key;
    const controller = new AbortController();
    const current = () => keyNow.current === startedFor && downloadRequest.current === controller;
    downloadRequest.current = controller;
    setDownloading(kind);
    setDownloadFailure(null);
    api
      .getPlaybackExport(
        { from: request.from, to: request.to, displayIds: request.displayIds },
        kind,
        controller.signal,
      )
      .then(async (file) => {
        if (current()) await saveCsv(playbackFileName(kind, request), file);
      })
      .catch((error: unknown) => {
        if (!isAbort(error) && current()) setDownloadFailure({ kind, error });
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
    // Every chosen id goes to the address; more than 100 is refused in the form, not dropped.
    setFilter({ screenIds: displays.map((display) => display.id) });
  };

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
      <FieldGroup
        legend="Screens"
        error={screensIssue ?? undefined}
        className="tx-playback-filters__screens"
      >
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
              elementByTestId('playback-screens-filter')()?.focus();
            }}
            data-testid="playback-screens-all"
          >
            Show all screens
          </Button>
        )}
      </FieldGroup>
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
      <p className="tx-small tx-muted">{PLAYBACK_FILES_NOTE}</p>
      <p className="tx-small tx-muted">{PLAYBACK_NAMES_NOTE}</p>
      {downloadFailure !== null && (
        <FailureNotice
          error={downloadFailure.error}
          title={
            downloadFailure.kind === 'summary'
              ? 'The summary file was not downloaded'
              : 'The detail file was not downloaded'
          }
          tooLargeTitle={PLAYBACK_TOO_LARGE_TITLES[downloadFailure.kind]}
          onRetry={() => {
            download(downloadFailure.kind);
          }}
          onDismiss={() => {
            setDownloadFailure(null);
          }}
        />
      )}
    </div>
  );

  const searchEmpty = (
    <EmptyState
      variant="inline"
      icon={SearchX}
      title="No item matches this search"
      action={
        <Button
          onClick={() => {
            setQuery('');
            // This button goes with the empty state.
            elementByTestId('playback-search')()?.focus();
          }}
        >
          Clear search
        </Button>
      }
    >
      {playbackSearchEmptyText(report?.more === true)}
    </EmptyState>
  );

  let table: ReactNode;
  if (loading || !byScreen) {
    table = (
      <DataTable
        caption={byScreen ? 'Playback by screen and item' : 'Playback by item'}
        columns={itemColumns}
        rows={loading ? [] : shown}
        rowId={playbackRowKey}
        loading={loading}
        loadingRows={6}
        rowTestId={(row) => `playback-row-${playbackRowKey(row)}`}
        empty={searchEmpty}
        narrowRowNote={timeNoteLine}
        className="tx-playback-table"
      />
    );
  } else if (groups.length === 0) {
    table = <Card flush>{searchEmpty}</Card>;
  } else {
    table = (
      <div className="tx-stack tx-stack--loose" data-testid="playback-screens-list">
        {groups.map((group) => (
          <ScreenSection
            key={group.display.id}
            display={group.display}
            onScreenMs={group.onScreenMs}
            rows={group.rows}
          />
        ))}
      </div>
    );
  }

  let content: ReactNode;
  if (request === null) {
    content =
      blocked === null ? null : (
        <p className="tx-playback-blocked" data-testid="playback-blocked">
          No report is shown. {blocked}
        </p>
      );
  } else if (loadError !== null) {
    content = (
      <FailureNotice
        error={loadError}
        title="The playback report could not be loaded"
        tooLargeTitle={PLAYBACK_TOO_LARGE_TITLES.report}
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
        {empty ? (
          emptyTitle === null ? null : (
            <Card flush>
              <EmptyState icon={ChartColumn} title={emptyTitle} level={2}>
                {PLAYBACK_GAPS_TEXT}
              </EmptyState>
            </Card>
          )
        ) : (
          <>
            <div className="tx-filter-row">
              <div className="tx-filter-row__filters">
                <SearchField
                  label={byScreen ? 'Search items and screens' : 'Search items'}
                  value={query}
                  onChange={setQuery}
                  data-testid="playback-search"
                />
                <Segmented<GroupChoice>
                  label="Group by"
                  options={GROUP_CHOICES}
                  value={filter.groupBy}
                  onChange={(value) => {
                    setFilter({ groupBy: value });
                  }}
                />
              </div>
              <div className="tx-filter-row__end">
                <p className="tx-toolbar__count" aria-live="polite" data-testid="playback-count">
                  {loading || report === null
                    ? ''
                    : playbackCountLabel(shown.length, rows.length, searching)}
                </p>
                <IconButton
                  ref={trackRefresh}
                  icon={RefreshCw}
                  label="Refresh"
                  onClick={() => {
                    setRefreshed(settled);
                    reload();
                  }}
                  data-testid="playback-refresh"
                />
              </div>
            </div>
            {report?.more === true && !loading && (
              <div data-testid="playback-more">
                <Banner tone="info">{PLAYBACK_MORE_TEXT}</Banner>
              </div>
            )}
            {table}
          </>
        )}
      </>
    );
  }

  return (
    <Page title={PLAYBACK_REPORT_TITLE}>
      <div className="tx-stack tx-playback" data-testid="playback-page">
        <div className="tx-page-intro tx-playback-intro" data-testid="playback-intro">
          <p>{PLAYBACK_EVIDENCE_TEXT}</p>
          <p>{PLAYBACK_GAPS_TEXT}</p>
          <p>{PLAYBACK_OBSCURED_TEXT}</p>
        </div>
        <div className="tx-playback-controls">
          {filters}
          {downloads}
        </div>
        {retentionNotice !== null && (
          <Banner tone="warn" live="polite">
            {retentionNotice}
          </Banner>
        )}
        {/* A refused filter or a refresh that took the toolbar away. */}
        <p className="tx-visually-hidden" role="status" data-testid="playback-announce">
          {blocked !== null ? `No report is shown. ${blocked}` : refreshedEmpty ? emptyTitle : ''}
        </p>
        {refreshFailure !== null && (
          <FailureNotice
            error={refreshFailure}
            title="The playback report could not be refreshed"
            tooLargeTitle={PLAYBACK_TOO_LARGE_TITLES.report}
            onRetry={reload}
          />
        )}
        {content}
      </div>
      <ScreenPickerDialog
        open={pickerOpen}
        multiple
        title="Screens in the report"
        description={PLAYBACK_PICKER_TEXT}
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
