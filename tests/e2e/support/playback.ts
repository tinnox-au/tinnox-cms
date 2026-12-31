/**
 * Helpers for the playback report journey (21-playback-report-journey.spec.ts; CMS-16 build
 * step 7). Like support/emergency.ts they only observe: what the player page drew and when, the
 * play record batches it sent and the answers it got, the report the portal page asked for, the
 * files it saved, and the rows the server stored (read as the migrator). Nothing here answers a
 * request for the API.
 */
import { expect, type Page, type Request, type Response } from '@playwright/test';
import {
  PLAYBACK_CSV_BOM,
  type PlaybackReportResponse,
  type PlaybackSummaryRow,
} from '@tinnox/contracts';
import pg from 'pg';
import { e2eUrls } from './database.ts';
import { API_URL, PORTAL_URL } from './stack.ts';

// ---------------------------------------------------------------------------------------------
// What the player drew
// ---------------------------------------------------------------------------------------------

/** One change of the item on the main zone, stamped by the page as the DOM changed. */
export interface Showing {
  /** `Date.now()` in the page, when the mutation was delivered. */
  readonly at: number;
  /** The asset id of the newest revealed layer of zone 0, or null when none is revealed. */
  readonly assetId: string | null;
}

/**
 * Records every change of the item on screen in the main zone, from the first moment the
 * document exists, on every load of the page. A layer is revealed when the presenter gives it the
 * test id `active-layer` (apps/player-web/src/ui/presenter.ts, `reveal`), which is where the
 * player's recorder opens a play record (section 2.1); the newest such layer is the one on top.
 * A MutationObserver is delivered in the same task as the change, so `at` is the reveal itself.
 */
export async function watchShowings(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const store = window as unknown as { __tinnoxShowings?: Showing[] };
    const log: Showing[] = [];
    store.__tinnoxShowings = log;
    let last: string | null | undefined;
    const record = (): void => {
      const layers = document.querySelectorAll<HTMLElement>('[data-testid="active-layer"]');
      const top = layers.length === 0 ? null : (layers[layers.length - 1] ?? null);
      const assetId = top?.dataset['assetId'] ?? null;
      if (assetId === last) return;
      last = assetId;
      log.push({ at: Date.now(), assetId });
    };
    const start = (): void => {
      record();
      new MutationObserver(record).observe(document.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['data-testid', 'data-asset-id'],
      });
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
  });
}

/** Every change of the main zone's item since the page last loaded. */
export function showings(page: Page): Promise<Showing[]> {
  return page.evaluate(
    () => (window as unknown as { __tinnoxShowings?: Showing[] }).__tinnoxShowings ?? [],
  );
}

/** A span of time, `from` included and `to` not, on the page's clock (one machine: this one's). */
export interface Span {
  readonly from: number;
  readonly to: number;
}

/** What one item did on screen, as observed: its time and how many showings there were. */
export interface Observed {
  /** Every millisecond it was on top in the main zone, whatever was over it. */
  shownMs: number;
  /** The part of `shownMs` that lay under one of the `obscured` spans (an emergency message). */
  obscuredMs: number;
  /** Showings that another item ended: each is one completed pass. */
  completed: number;
  /**
   * Of `completed`, those that ended outside every `obscured` span. A pass is counted on the
   * record open when its hold ends, and a record under an emergency message is not counted
   * (decision F), so these are the plays the report should count.
   */
  countedPasses: number;
  /** Completed showings that ended within `EDGE_MS` of a span's edge: either side is honest. */
  nearEdge: number;
  /**
   * Cuts at which this item was the one on screen and had been up for its whole hold, so its
   * pass may have been counted just before the page went. At most one item per cut.
   */
  passAtCut: number;
  /** Showings in all, the last one (cut by the page going) included. */
  showings: number;
}

/** How near a span's edge a pass may end and be counted on either side of it. */
const EDGE_MS = 1_000;

function within(at: number, spans: readonly Span[]): boolean {
  return spans.some((span) => at >= span.from && at < span.to);
}

function nearAnEdge(at: number, spans: readonly Span[]): boolean {
  return spans.some(
    (span) => Math.abs(at - span.from) < EDGE_MS || Math.abs(at - span.to) < EDGE_MS,
  );
}

function overlap(a: Span, b: Span): number {
  return Math.max(0, Math.min(a.to, b.to) - Math.max(a.from, b.from));
}

/**
 * The hold may end within this much of the cut, as the DOM measures it, and still be counted on
 * either side: the DOM stamp and the player's timer are a few milliseconds apart.
 */
const CUT_EDGE_MS = 100;

/**
 * Folds a load's showings into per-item figures, up to `cutAt` (when the page was sent away).
 * `obscured` are the spans an emergency message was on screen. `holdMs` is each item's hold: the
 * showing on screen at the cut completed a pass inside it only if it had been up that long.
 */
export function foldShowings(
  log: readonly Showing[],
  cutAt: number,
  holdMs: number,
  obscured: readonly Span[] = [],
  into: Map<string, Observed> = new Map(),
): Map<string, Observed> {
  log.forEach((showing, index) => {
    if (showing.assetId === null || showing.at >= cutAt) return;
    const next = log[index + 1];
    const end = next === undefined ? cutAt : Math.min(next.at, cutAt);
    const span = { from: showing.at, to: end };
    const item = into.get(showing.assetId) ?? {
      shownMs: 0,
      obscuredMs: 0,
      completed: 0,
      countedPasses: 0,
      nearEdge: 0,
      passAtCut: 0,
      showings: 0,
    };
    item.shownMs += end - showing.at;
    item.obscuredMs += obscured.reduce((sum, o) => sum + overlap(span, o), 0);
    item.showings += 1;
    if (next !== undefined && next.at < cutAt && next.assetId !== null) {
      item.completed += 1;
      if (!within(next.at, obscured)) item.countedPasses += 1;
      if (nearAnEdge(next.at, obscured)) item.nearEdge += 1;
    } else if (end - showing.at >= holdMs - CUT_EDGE_MS && !within(cutAt, obscured)) {
      // On screen at the cut, and up for its whole hold: that pass may have been counted.
      item.passAtCut += 1;
    }
    into.set(showing.assetId, item);
  });
  return into;
}

/**
 * Sends the player page away (`about:blank`), which fires its `pagehide`: the player closes its
 * open play records and sends the last batch with `keepalive` (section 3.5). This is the only
 * way the player sends before its 60 s wait; nothing in the product was changed for the test.
 * Returns the page's clock just before the navigation, with the page's showings of this load.
 */
export async function sendPlayerAway(page: Page): Promise<{ cutAt: number; log: Showing[] }> {
  const log = await showings(page);
  const cutAt = await page.evaluate(() => Date.now());
  await page.goto('about:blank');
  return { cutAt, log };
}

// ---------------------------------------------------------------------------------------------
// The batches the player sent
// ---------------------------------------------------------------------------------------------

/** One `POST /player/plays` the page sent, as its network saw it. */
export interface PlayPost {
  /** When the answer arrived (or the request failed), `Date.now()` in this process. */
  readonly at: number;
  /** 0 when the request failed (offline, aborted). */
  readonly status: number;
  readonly records: number;
  readonly stored: number | null;
  /** The batch's own id, as the player made it; the same at every attempt. */
  readonly batchId: string | null;
}

/** One `POST /player/plays` as it left the page, answered or not. */
export interface PlaySend {
  /** `Date.now()` in this process when the request was issued. */
  readonly at: number;
  readonly batchId: string | null;
}

const PLAYS_URL = `${API_URL}/player/plays`;

function bodyOf(body: string | null): { records: number; batchId: string | null } {
  try {
    const parsed = (body === null ? {} : JSON.parse(body)) as {
      records?: unknown[];
      batchId?: string;
    };
    return { records: parsed.records?.length ?? 0, batchId: parsed.batchId ?? null };
  } catch {
    return { records: 0, batchId: null };
  }
}

/**
 * Records every play batch of `page`: each request as it leaves (`sends`, which also sees the
 * `keepalive` request of `pagehide`, whose answer reaches no page), and each answer or failure
 * (`posts`).
 */
export function recordPlayPosts(page: Page): { posts: PlayPost[]; sends: PlaySend[] } {
  const posts: PlayPost[] = [];
  const sends: PlaySend[] = [];
  page.on('request', (request) => {
    if (request.url() !== PLAYS_URL || request.method() !== 'POST') return;
    sends.push({ at: Date.now(), batchId: bodyOf(request.postData()).batchId });
  });
  page.on('response', (response) => {
    const request = response.request();
    if (request.url() !== PLAYS_URL || request.method() !== 'POST') return;
    const at = Date.now();
    const sent = bodyOf(request.postData());
    void response
      .json()
      .catch(() => ({}))
      .then((answer: { stored?: number }) => {
        posts.push({
          at,
          status: response.status(),
          records: sent.records,
          stored: answer.stored ?? null,
          batchId: sent.batchId,
        });
      });
  });
  page.on('requestfailed', (request) => {
    if (request.url() !== PLAYS_URL || request.method() !== 'POST') return;
    const sent = bodyOf(request.postData());
    posts.push({ at: Date.now(), status: 0, stored: null, ...sent });
  });
  return { posts, sends };
}

// ---------------------------------------------------------------------------------------------
// What the server stored, read as the migrator
// ---------------------------------------------------------------------------------------------

export interface StoredTotals {
  readonly records: number;
  readonly batches: number;
  readonly durationMs: number;
}

/**
 * Test only: what the server stored for one display, read as the migrator under the
 * organisation's row-level security (as `expireIn` of support/emergency.ts). Used to time when
 * a batch landed without spending the member's report requests (30 a minute).
 */
export async function storedTotals(orgId: string, displayId: string): Promise<StoredTotals> {
  const client = new pg.Client({ connectionString: e2eUrls().migrator });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.org_id', $1, true)", [orgId]);
    const records = await client.query<{ records: string; duration: string | null }>(
      'SELECT count(*) AS records, sum(duration_ms) AS duration FROM play_record WHERE display_id = $1',
      [displayId],
    );
    const batches = await client.query<{ batches: string }>(
      'SELECT count(*) AS batches FROM play_batch WHERE display_id = $1',
      [displayId],
    );
    await client.query('COMMIT');
    return {
      records: Number(records.rows[0]?.records ?? 0),
      batches: Number(batches.rows[0]?.batches ?? 0),
      durationMs: Number(records.rows[0]?.duration ?? 0),
    };
  } finally {
    await client.end();
  }
}

/** Runs `read` as the migrator under the organisation's row-level security. */
export async function asMigrator<T>(
  orgId: string,
  read: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({ connectionString: e2eUrls().migrator });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.org_id', $1, true)", [orgId]);
    const result = await read(client);
    await client.query('COMMIT');
    return result;
  } finally {
    await client.end();
  }
}

/** The batch ids the server stored for the display. */
export function storedBatchIds(orgId: string, displayId: string): Promise<Set<string>> {
  return asMigrator(orgId, async (client) => {
    const { rows } = await client.query<{ batch_id: string }>(
      'SELECT batch_id FROM play_batch WHERE display_id = $1',
      [displayId],
    );
    return new Set(rows.map((row) => row.batch_id));
  });
}

/**
 * How many of the display's records that ended in `[from, to)` (the player's `endedAt`, in
 * milliseconds since the epoch) are marked "time uncertain", and how many are not.
 */
export function uncertaintyBetween(
  orgId: string,
  displayId: string,
  from: number,
  to: number,
): Promise<{ uncertain: number; certain: number }> {
  return asMigrator(orgId, async (client) => {
    const { rows } = await client.query<{ uncertain: string; certain: string }>(
      `SELECT count(*) FILTER (WHERE time_uncertain) AS uncertain,
              count(*) FILTER (WHERE NOT time_uncertain) AS certain
       FROM play_record
       WHERE display_id = $1 AND ended_at >= to_timestamp($2 / 1000.0)
         AND ended_at < to_timestamp($3 / 1000.0)`,
      [displayId, from, to],
    );
    return {
      uncertain: Number(rows[0]?.uncertain ?? 0),
      certain: Number(rows[0]?.certain ?? 0),
    };
  });
}

// ---------------------------------------------------------------------------------------------
// The report, as the page asked for it and as it shows it
// ---------------------------------------------------------------------------------------------

/** True for the page's own request of the summary (not an export). */
export function isReportResponse(response: Response): boolean {
  const url = new URL(response.url());
  return (
    url.origin === PORTAL_URL &&
    url.pathname === '/api/reports/playback' &&
    response.request().method() === 'GET'
  );
}

/** How long the page must ask nothing more before its report is taken as the one it shows. */
const REPORT_QUIET_MS = 750;

/**
 * Opens the report at `query` and returns the summary the page shows. The page may ask more than
 * once on opening (a later answer, such as the organisation's screen count, rebuilds the
 * request), so this waits until no report request is in flight and none has started for
 * `REPORT_QUIET_MS`, and returns the last answer, which must be a 200 for the dates the address
 * names. The page's own loading state must be over too.
 */
export async function openReport(page: Page, query: string): Promise<PlaybackReportResponse> {
  let pending = 0;
  let lastChange = Date.now();
  let last: Response | null = null;
  const isReport = (url: string, method: string): boolean => {
    const parsed = new URL(url);
    return (
      parsed.origin === PORTAL_URL &&
      parsed.pathname === '/api/reports/playback' &&
      method === 'GET'
    );
  };
  const onRequest = (request: Request): void => {
    if (!isReport(request.url(), request.method())) return;
    pending += 1;
    lastChange = Date.now();
  };
  const onDone = (request: Request): void => {
    if (!isReport(request.url(), request.method())) return;
    pending -= 1;
    lastChange = Date.now();
  };
  const onResponse = (response: Response): void => {
    if (isReportResponse(response)) last = response;
  };
  page.on('request', onRequest);
  page.on('requestfinished', onDone);
  page.on('requestfailed', onDone);
  page.on('response', onResponse);
  try {
    await page.goto(`${PORTAL_URL}/reports/playback${query === '' ? '' : `?${query}`}`);
    await expect
      .poll(() => last !== null && pending === 0 && Date.now() - lastChange >= REPORT_QUIET_MS, {
        message: 'waiting for the report page to stop asking',
        timeout: 30_000,
        intervals: [100],
      })
      .toBe(true);
  } finally {
    page.off('request', onRequest);
    page.off('requestfinished', onDone);
    page.off('requestfailed', onDone);
    page.off('response', onResponse);
  }
  const response = last as Response | null;
  if (response === null) throw new Error('the report page asked for no report');
  expect(response.status(), await response.text()).toBe(200);
  const report = (await response.json()) as PlaybackReportResponse;
  const wanted = new URLSearchParams(query);
  if (wanted.get('period') === 'custom') {
    expect([report.from, report.to]).toEqual([wanted.get('from'), wanted.get('to')]);
  }
  // Not loading: the count above the table, the empty state or a screen's note is drawn.
  await expect(
    page
      .getByTestId('playback-count')
      .filter({ hasText: /\S/ })
      .or(page.getByRole('heading', { name: 'No playback was logged in this period.' }))
      .or(page.getByTestId('playback-screen-notes'))
      .first(),
  ).toBeVisible();
  return report;
}

/** `screen=a&screen=b`, the page's own address for those screens (lib/playbackReport.ts). */
export function screensQuery(...displayIds: string[]): string {
  const params = new URLSearchParams();
  for (const id of displayIds) params.append('screen', id);
  return params.toString();
}

/**
 * The page's address for those screens from yesterday to tomorrow on this machine's clock. The
 * page's presets end on the browser's today, but each screen's days are its site's (decision G):
 * in CI the browser runs in UTC and the seeded site in Melbourne, whose today is UTC's tomorrow
 * from 13:00 UTC, so "Last 7 days" would not hold the records just made. Three days hold them
 * in any zone.
 */
export function aroundToday(...displayIds: string[]): string {
  const range = `period=custom&from=${localDate(-1)}&to=${localDate(1)}`;
  return displayIds.length === 0 ? range : `${range}&${screensQuery(...displayIds)}`;
}

/** The row of one screen and media item, or undefined. */
export function rowOf(
  report: PlaybackReportResponse,
  displayId: string,
  mediaId: string,
): PlaybackSummaryRow | undefined {
  return report.rows.find((row) => row.display?.id === displayId && row.item?.id === mediaId);
}

/** The test id the page gives a row: its screen, `type:id` of its item, and its day. */
export function rowTestId(row: PlaybackSummaryRow): string {
  const key = [
    row.display?.id ?? '',
    row.item === null ? '' : `${row.item.type}:${row.item.id}`,
    row.day ?? '',
  ].join('|');
  return `playback-row-${key}`;
}

/**
 * What a person reads for a time on screen, written out here from the page's rule rather than
 * imported, so a change of wording fails here: "45 s", "2 min 5 s", "12 min", "under 1 s".
 */
export function readableTime(ms: number): string {
  if (ms <= 0) return '0 s';
  if (ms < 1000) return 'under 1 s';
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${String(seconds)} s`;
  if (seconds < 3600) {
    const minutes = Math.floor(seconds / 60);
    const rest = seconds % 60;
    return rest === 0 ? `${String(minutes)} min` : `${String(minutes)} min ${String(rest)} s`;
  }
  const minutes = Math.round(seconds / 60);
  const rest = minutes % 60;
  return rest === 0
    ? `${String(Math.floor(minutes / 60))} h`
    : `${String(Math.floor(minutes / 60))} h ${String(rest)} min`;
}

/**
 * Local date `days` from today on this machine's clock, `YYYY-MM-DD` (as the page counts).
 * Steps calendar days, not multiples of 24 hours: a span that crosses a change of daylight saving
 * is 23 or 25 hours short or long of `days * 24` hours, and between midnight and the hour of the
 * change that lands on the neighbouring date. Noon is used so no day's own change reaches it.
 */
export function localDate(days = 0): string {
  const today = new Date();
  const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + days, 12);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// ---------------------------------------------------------------------------------------------
// The two files
// ---------------------------------------------------------------------------------------------

/**
 * Parses a CSV file as RFC 4180 writes it: quoted cells with doubled quotes, CRLF line ends.
 * Returns the header and the rows as objects. Fails on a file that does not start with the
 * byte-order mark, or whose lines do not end in CRLF, or a row whose width is not the header's.
 */
export function parseCsv(text: string): { header: string[]; rows: Record<string, string>[] } {
  expect(text.startsWith(PLAYBACK_CSV_BOM), 'the file starts with the byte-order mark').toBe(true);
  const body = text.slice(PLAYBACK_CSV_BOM.length);
  const lines: string[][] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ',') {
      cells.push(cell);
      cell = '';
    } else if (ch === '\r' && body[i + 1] === '\n') {
      cells.push(cell);
      lines.push(cells);
      cells = [];
      cell = '';
      i += 1;
    } else {
      expect(ch, `a bare line feed or carriage return at ${String(i)}`).not.toMatch(/[\r\n]/);
      cell += ch;
    }
  }
  expect(quoted, 'the file ends inside a quoted cell').toBe(false);
  expect(cell === '' && cells.length === 0, 'the last line ends in CRLF').toBe(true);
  const [header = [], ...data] = lines;
  const rows = data.map((line, index) => {
    expect(line.length, `width of row ${String(index + 1)}`).toBe(header.length);
    return Object.fromEntries(header.map((name, at) => [name, line[at] ?? '']));
  });
  return { header, rows };
}

/** Sums a numeric column over the rows `accept` takes. */
export function sumOf(
  rows: readonly Record<string, string>[],
  column: string,
  accept: (row: Record<string, string>) => boolean = () => true,
): number {
  return rows.filter(accept).reduce((sum, row) => sum + Number(row[column] ?? 'NaN'), 0);
}
