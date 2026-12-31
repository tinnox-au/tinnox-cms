/**
 * The playback report page (CMS-16 step 6; docs/portal-v2/stage-c-playback-report.md, section 8)
 * against mocked replies built to the contract (playback.test-support.ts): every state of section
 * 8.2, the form's range limits, the conversions, the `more` notice, the two downloads and the
 * wording rule of decision H. The route's guard is tested in shell/RequirePermission.test.tsx and
 * the navigation entry in shell/nav.test.ts.
 */
import {
  DEFAULT_LIMITS,
  PLAYBACK_FORBIDDEN_CLAIMS,
  type DeliveryStatusView,
  type DisplayDto,
  type PlaybackExportKind,
  type PlaybackGroupBy,
  type PlaybackReportResponse,
  type TagDto,
} from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { ApiRequestError } from '../../api/client.ts';
import { display, tag } from '../../dialogScans.test-support.tsx';
import { localToday, presetRange } from '../../lib/playbackReport.ts';
import { AuthenticatedProvider } from '../../session/AuthenticatedSession.tsx';
import { sessionFor, WithSession } from '../../session/session.test-support.tsx';
import { PlaybackReportPage } from './PlaybackReportPage.tsx';
import {
  FOYER,
  LOBBY,
  MENU,
  OLD_SIGN,
  fullReport,
  report,
  row,
  screenState,
} from './playback.test-support.ts';

interface ReportRequest {
  readonly from: string;
  readonly to: string;
  readonly displayIds: readonly string[];
  readonly groupBy: PlaybackGroupBy;
}

const {
  getPlaybackReport,
  getPlaybackExport,
  listDisplays,
  listDisplayStatuses,
  listTags,
  saveCsv,
} = vi.hoisted(() => ({
  getPlaybackReport: vi.fn<(request: ReportRequest) => Promise<PlaybackReportResponse>>(),
  getPlaybackExport:
    vi.fn<(request: Omit<ReportRequest, 'groupBy'>, kind: PlaybackExportKind) => Promise<Blob>>(),
  listDisplays: vi.fn<() => Promise<DisplayDto[]>>(),
  listDisplayStatuses: vi.fn<() => Promise<DeliveryStatusView[]>>(),
  listTags: vi.fn<() => Promise<TagDto[]>>(),
  saveCsv: vi.fn<(fileName: string, file: Blob) => Promise<void>>(),
}));
vi.mock('../../api/index.ts', () => ({
  api: { getPlaybackReport, getPlaybackExport, listDisplays, listDisplayStatuses, listTags },
}));
vi.mock('./saveCsv.ts', () => ({ saveCsv }));
// The page frame needs the whole shell (SessionContext, push); the test reads the page body.
vi.mock('../../shell/Page.tsx', () => ({
  Page: ({ title, children }: { readonly title: string; readonly children: ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));

const LAST_7 = presetRange('last7', localToday());

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

/** Renders the page at `address`; the organisation has the screens given (two by default). */
async function renderAt(
  address = '/reports/playback',
  answer: PlaybackReportResponse = report(),
  screens: readonly DisplayDto[] = [display(1), display(2)],
) {
  getPlaybackReport.mockResolvedValue(answer);
  listDisplays.mockResolvedValue([...screens]);
  saveCsv.mockResolvedValue(undefined);
  return render(
    <WithSession role="viewer">
      <MemoryRouter initialEntries={[address]}>
        <PlaybackReportPage />
      </MemoryRouter>
    </WithSession>,
  );
}

/** The API's answer while two of the member's reports are still being made (CMS-16 step 4). */
const BUSY = new ApiRequestError({
  status: 429,
  code: 'rate_limited',
  message: 'A report is still being made. Try again in a moment.',
  fromApi: true,
});

type Screen = Awaited<ReturnType<typeof renderAt>>;

/** The text of a table row, found by a word in it. */
function rowText(screen: Screen, name: string): string {
  return screen.getByRole('row', { name: new RegExp(name) }).element().textContent ?? '';
}

const lastRequest = (): ReportRequest | undefined => getPlaybackReport.mock.lastCall?.[0];

afterEach(() => {
  vi.resetAllMocks();
});

describe('PlaybackReportPage: the report', () => {
  it('asks for the last 7 days of every screen by screen and item, and says what the evidence is', async () => {
    const screen = await renderAt();
    await expect
      .element(screen.getByRole('heading', { level: 1, name: 'Playback report' }))
      .toBeVisible();
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    expect(lastRequest()).toEqual({ ...LAST_7, displayIds: [], groupBy: 'screen_item' });

    const intro = screen.getByTestId('playback-intro').element().textContent ?? '';
    expect(intro).toContain(
      'Logged by the player. Each player logs what it showed. It cannot tell whether the screen was switched on.',
    );
    expect(intro).toContain('Some playback can be missing from this report');
    expect(intro).toContain(
      'Time when something else was showing is listed separately and is not counted: an emergency message, a placeholder screen, or a browser page that was hidden. Time when a holding screen ("Screen paused") was showing is not in this report.',
    );
    await expect
      .element(
        screen.getByText(
          "Each day runs from midnight to midnight in the time zone of the screen's site.",
        ),
      )
      .toBeVisible();
    await expect.element(screen.getByTestId('playback-screens')).toMatchTextContent('All screens');
    await expect.element(screen.getByTestId('playback-count')).toMatchTextContent('3 rows');
  });

  it('turns milliseconds into time on screen and keeps obscured time out of the total', async () => {
    const screen = await renderAt();
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    // 1 200 000 ms, 120 plays.
    expect(rowText(screen, 'Breakfast menu')).toContain('20 min');
    expect(rowText(screen, 'Breakfast menu')).toContain('120');
    // 600 000 ms counted; 720 000 ms under an emergency message, apart and not counted.
    const film = rowText(screen, 'Welcome film');
    expect(film).toContain('10 min');
    expect(film).toContain('Also 12 min while an emergency message was showing (not counted).');
    expect(film).not.toContain('22 min');
    // The time is in the screen's own zone (Melbourne), named.
    expect(film).toMatch(/8 Dec 2026.*AEDT/);
  });

  it('names a deleted screen and a deleted app, and marks a row whose time is uncertain', async () => {
    const screen = await renderAt();
    await expect.element(screen.getByText('Deleted app')).toBeVisible();
    const old = screen.getByTestId(`playback-screen-${OLD_SIGN.id}`);
    await expect
      .element(old.getByRole('heading', { level: 2, name: 'Old sign (deleted)' }))
      .toBeVisible();
    const gone = rowText(screen, 'Deleted app');
    expect(gone).toContain('45 s');
    expect(gone).toContain("Time uncertain: the player's clock was not set.");
    expect(rowText(screen, 'Breakfast menu')).not.toContain('Time uncertain');
    // A deleted screen or item is not a link; a present one is.
    await expect
      .element(screen.getByRole('link', { name: 'Old sign (deleted)' }))
      .not.toBeInTheDocument();
    await expect.element(screen.getByRole('link', { name: 'Lobby' })).toBeVisible();
  });

  it('keeps the uncertain note in the time column, which shows at any width', async () => {
    const screen = await renderAt();
    await expect.element(screen.getByText('Deleted app')).toBeVisible();
    const cells = screen
      .getByRole('row', { name: /Deleted app/ })
      .getByRole('cell')
      .elements();
    const timeCell = cells.find((cell) => (cell.textContent ?? '').includes('45 s'));
    expect(timeCell?.textContent).toContain("Time uncertain: the player's clock was not set.");
    expect(timeCell?.textContent).not.toMatch(/Dec 2026/);
  });

  it('shows a thumbnail for media rows and an icon for apps and deleted media', async () => {
    const screen = await renderAt(
      '/reports/playback',
      report({
        rows: [row(), row({ item: { ...MENU, id: FOYER.id, name: 'Old poster', deleted: true } })],
      }),
    );
    await expect.element(screen.getByText('Old poster (deleted)')).toBeVisible();
    const menu = screen.getByRole('row', { name: /Breakfast menu/ }).element();
    expect(menu.querySelector('[data-status="ready"]')).not.toBeNull();
    expect(menu.querySelector('.tx-playback-item-icon')).toBeNull();
    const poster = screen.getByRole('row', { name: /Old poster/ }).element();
    expect(poster.querySelector('[data-status="ready"]')).toBeNull();
    expect(poster.querySelector('.tx-playback-item-icon')).not.toBeNull();
    await screen.unmount();

    const apps = await renderAt();
    await expect.element(apps.getByText('Deleted app')).toBeVisible();
    const app = apps.getByRole('row', { name: /Deleted app/ }).element();
    expect(app.querySelector('.tx-playback-item-icon')).not.toBeNull();
  });

  it('puts each screen under its own heading, screens by total time, items by time within', async () => {
    const screen = await renderAt(
      '/reports/playback',
      report({
        // The server's order, by row time: Foyer's one row is the largest; Lobby has more in all.
        rows: [
          row({ display: FOYER, onScreenMs: 1_500_000 }),
          row({ display: LOBBY, item: { ...MENU, name: 'Small' }, onScreenMs: 1_000_000 }),
          row({
            display: LOBBY,
            item: { ...MENU, id: OLD_SIGN.id, name: 'Big' },
            onScreenMs: 1_200_000,
          }),
        ],
        screens: [screenState(LOBBY), screenState(FOYER)],
      }),
    );
    await expect.element(screen.getByText('Big')).toBeVisible();
    const headings = screen
      .getByRole('heading', { level: 2 })
      .elements()
      .map((heading) => heading.textContent);
    expect(headings).toEqual(['Lobby', 'Foyer']);
    await expect
      .element(screen.getByTestId(`playback-screen-${LOBBY.id}`))
      .toMatchTextContent('36 min 40 s on screen');
    const table = screen.getByRole('table', { name: 'Playback on Lobby' });
    for (const header of ['Item', 'Plays', 'Time on screen', 'Last played']) {
      await expect.element(table.getByRole('columnheader', { name: header })).toBeInTheDocument();
    }
    const firstIsBig = table
      .getByRole('row')
      .elements()
      .slice(1)
      .map((tr) => (tr.textContent ?? '').includes('Big'));
    expect(firstIsBig).toEqual([true, false]);
    await expect.element(screen.getByRole('table', { name: 'Playback on Foyer' })).toBeVisible();
  });

  it('groups by item across screens when asked, and drops the screen column', async () => {
    const screen = await renderAt();
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    getPlaybackReport.mockResolvedValue(
      report({
        groupBy: 'item',
        rows: [
          row({ display: null }),
          row({ display: null, item: { ...MENU, id: FOYER.id, name: 'Other' } }),
        ],
      }),
    );
    await screen.getByRole('radio', { name: 'Item' }).click();
    // The request goes once the filter has settled; the answer's rows show then.
    await expect.element(screen.getByText('Other')).toBeVisible();
    await expect.element(screen.getByRole('table', { name: 'Playback by item' })).toBeVisible();
    expect(lastRequest()?.groupBy).toBe('item');
    await expect.element(screen.getByRole('heading', { level: 2 })).not.toBeInTheDocument();
  });

  it('narrows the rows shown with the item search', async () => {
    const screen = await renderAt();
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    await screen.getByRole('searchbox', { name: 'Search items and screens' }).fill('film');
    await expect.element(screen.getByText('Breakfast menu')).not.toBeInTheDocument();
    await expect
      .element(screen.getByTestId('playback-count'))
      .toMatchTextContent('1 of 3 rows match');
    // Old sign has nothing left, so its heading goes.
    await expect
      .element(screen.getByTestId(`playback-screen-${OLD_SIGN.id}`))
      .not.toBeInTheDocument();
  });

  it('says only the rows shown were searched when the list was cut', async () => {
    const screen = await renderAt('/reports/playback', fullReport());
    await expect.element(screen.getByTestId('playback-more')).toBeVisible();
    await screen.getByRole('searchbox', { name: 'Search items and screens' }).fill('no such item');
    await expect
      .element(
        screen.getByText(
          'Nothing in this list has those words in its item or screen name. Only the 1,000 rows shown here were searched.',
        ),
      )
      .toBeVisible();
  });

  it('says plainly that a report is still being made (429), and tries again', async () => {
    getPlaybackReport.mockRejectedValue(BUSY);
    listDisplays.mockResolvedValue([]);
    const screen = await render(
      <WithSession role="viewer">
        <MemoryRouter initialEntries={['/reports/playback']}>
          <PlaybackReportPage />
        </MemoryRouter>
      </WithSession>,
    );
    await expect
      .element(screen.getByText('A report is still being made. Try again in a moment.'))
      .toBeVisible();
    getPlaybackReport.mockResolvedValue(report());
    await screen.getByRole('button', { name: 'Try again' }).click();
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
  });

  it('never shows a superseded request’s failure under the new filter', async () => {
    getPlaybackReport.mockRejectedValue(BUSY);
    listDisplays.mockResolvedValue([]);
    const screen = await render(
      <WithSession role="viewer">
        <MemoryRouter initialEntries={['/reports/playback']}>
          <PlaybackReportPage />
        </MemoryRouter>
      </WithSession>,
    );
    const busy = screen.getByText('A report is still being made. Try again in a moment.');
    await expect.element(busy).toBeVisible();
    // A new filter: the failure was the old filter's, so it goes while the new one loads.
    const newer = deferred<PlaybackReportResponse>();
    getPlaybackReport.mockReturnValue(newer.promise);
    await screen.getByRole('combobox', { name: 'Period' }).selectOptions('Yesterday');
    await expect.element(busy).not.toBeInTheDocument();
    await expect.element(screen.getByRole('table')).toHaveAttribute('aria-busy', 'true');
    newer.resolve(report({ rows: [row({ item: { ...MENU, name: 'Newer answer' } })] }));
    await expect.element(screen.getByText('Newer answer')).toBeVisible();
  });

  it('returns focus to Filter screens and announces the empty title when Refresh finds no rows', async () => {
    const screen = await renderAt();
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    const next = deferred<PlaybackReportResponse>();
    getPlaybackReport.mockReturnValue(next.promise);
    const refresh = screen.getByRole('button', { name: 'Refresh' });
    await refresh.click();
    await expect.element(refresh).toHaveFocus();
    next.resolve(report({ rows: [] }));
    const title = 'No playback was logged in this period.';
    await expect.element(screen.getByRole('heading', { name: title })).toBeVisible();
    await expect.element(screen.getByRole('button', { name: 'Filter screens' })).toHaveFocus();
    await expect.element(screen.getByTestId('playback-announce')).toHaveTextContent(title);
  });

  it('leaves focus on Refresh and the status quiet when rows remain', async () => {
    const screen = await renderAt();
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    getPlaybackReport.mockResolvedValue(report({ rows: [row()] }));
    const refresh = screen.getByRole('button', { name: 'Refresh' });
    await refresh.click();
    await expect.element(screen.getByTestId('playback-count')).toHaveTextContent('1 row');
    await expect.element(refresh).toHaveFocus();
    const status = screen.getByTestId('playback-announce');
    expect(status.element().textContent).toBe('');

    // An empty answer for a new period is not the result of that Refresh.
    getPlaybackReport.mockResolvedValue(report({ rows: [] }));
    await screen.getByRole('combobox', { name: 'Period' }).selectOptions('Yesterday');
    await expect
      .element(screen.getByRole('heading', { name: 'No playback was logged in this period.' }))
      .toBeVisible();
    expect(status.element().textContent).toBe('');
  });

  it('shows a failed refresh of the report on screen by its cause, with its code and reference', async () => {
    const screen = await renderAt();
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    getPlaybackReport.mockRejectedValue(
      new ApiRequestError({
        status: 500,
        code: 'internal_error',
        message: 'Something went wrong on the server.',
        fromApi: true,
        requestId: 'req-refresh-1',
      }),
    );
    await screen.getByTestId('playback-refresh').click();
    const alert = screen.getByRole('alert');
    await expect.element(alert).toMatchTextContent('The playback report could not be refreshed');
    await expect.element(alert).toMatchTextContent('Something went wrong on the server.');
    await expect.element(alert).toMatchTextContent('internal_error');
    await expect.element(alert).toMatchTextContent('Request reference req-refresh-1');
    await expect.element(alert).not.toMatchTextContent('the playback report was not loaded');
    // The report stays on screen.
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
  });

  it('says a report is still being made when Refresh is refused (429)', async () => {
    const screen = await renderAt();
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    getPlaybackReport.mockRejectedValue(BUSY);
    await screen.getByTestId('playback-refresh').click();
    await expect
      .element(screen.getByText('A report is still being made. Try again in a moment.'))
      .toBeVisible();
    getPlaybackReport.mockResolvedValue(report());
    await screen.getByRole('button', { name: 'Try again' }).click();
    await expect
      .element(screen.getByText('A report is still being made. Try again in a moment.'))
      .not.toBeInTheDocument();
  });

  it('never shows one filter’s failure under another, coming back to a report on screen', async () => {
    const screen = await renderAt();
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    // Filter B fails: its failure is shown under B.
    getPlaybackReport.mockRejectedValue(
      new ApiRequestError({
        status: 500,
        code: 'internal_error',
        message: 'The yesterday report failed.',
        fromApi: true,
      }),
    );
    await screen.getByRole('combobox', { name: 'Period' }).selectOptions('Yesterday');
    await expect
      .element(screen.getByRole('alert'))
      .toMatchTextContent('The yesterday report failed.');
    // Back to filter A, whose report is still on screen while it is read again: B's failure
    // is not A's.
    const again = deferred<PlaybackReportResponse>();
    getPlaybackReport.mockReturnValue(again.promise);
    await screen.getByRole('combobox', { name: 'Period' }).selectOptions('Last 7 days');
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    await expect.element(screen.getByRole('alert')).not.toBeInTheDocument();
    again.resolve(report());
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    await screen.unmount();
  });

  it('shows the newer filter when an older answer arrives after it', async () => {
    const older = deferred<PlaybackReportResponse>();
    const newer = report({
      groupBy: 'item',
      rows: [row({ display: null, item: { ...MENU, name: 'Newer answer' } })],
    });
    getPlaybackReport.mockReturnValueOnce(older.promise).mockResolvedValue(newer);
    listDisplays.mockResolvedValue([]);
    const screen = await render(
      <WithSession role="viewer">
        <MemoryRouter initialEntries={['/reports/playback']}>
          <PlaybackReportPage />
        </MemoryRouter>
      </WithSession>,
    );
    await screen.getByRole('radio', { name: 'Item' }).click();
    await expect.element(screen.getByText('Newer answer')).toBeVisible();
    older.resolve(report());
    await new Promise((done) => setTimeout(done, 50));
    await expect.element(screen.getByText('Newer answer')).toBeVisible();
    await expect.element(screen.getByText('Welcome film')).not.toBeInTheDocument();
  });
});

describe('PlaybackReportPage: the states of section 8.2', () => {
  it('shows the table busy while the report loads, then the rows', async () => {
    const answer = deferred<PlaybackReportResponse>();
    getPlaybackReport.mockReturnValue(answer.promise);
    listDisplays.mockResolvedValue([]);
    const screen = await render(
      <WithSession role="viewer">
        <MemoryRouter initialEntries={['/reports/playback']}>
          <PlaybackReportPage />
        </MemoryRouter>
      </WithSession>,
    );
    await expect.element(screen.getByRole('table')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByTestId('playback-count').element().textContent).toBe('');
    answer.resolve(report());
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    await expect.element(screen.getByRole('table').first()).not.toHaveAttribute('aria-busy');
  });

  it('says plainly that the report could not be loaded, as an alert, and tries again', async () => {
    getPlaybackReport.mockRejectedValue(
      new ApiRequestError({
        status: 500,
        code: 'internal_error',
        message: 'Something went wrong on the server.',
        fromApi: true,
      }),
    );
    listDisplays.mockResolvedValue([]);
    const screen = await render(
      <WithSession role="viewer">
        <MemoryRouter initialEntries={['/reports/playback']}>
          <PlaybackReportPage />
        </MemoryRouter>
      </WithSession>,
    );
    const alert = screen.getByRole('alert');
    await expect.element(alert).toMatchTextContent('The playback report could not be loaded');
    await expect.element(alert).toMatchTextContent('Something went wrong on the server.');
    getPlaybackReport.mockResolvedValue(report());
    await screen.getByRole('button', { name: 'Try again' }).click();
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
  });

  it('says a report too large to make in one go is too large, with no Try again (report_too_large)', async () => {
    getPlaybackReport.mockRejectedValue(
      new ApiRequestError({
        status: 422,
        code: 'report_too_large',
        message:
          'This report is too large to make in one go. Choose fewer screens or a shorter period.',
        fromApi: true,
      }),
    );
    listDisplays.mockResolvedValue([]);
    const screen = await render(
      <WithSession role="viewer">
        <MemoryRouter initialEntries={['/reports/playback']}>
          <PlaybackReportPage />
        </MemoryRouter>
      </WithSession>,
    );
    const alert = screen.getByRole('alert');
    await expect.element(alert).toMatchTextContent('This report is too large');
    await expect
      .element(alert)
      .toMatchTextContent(
        'This report is too large to make in one go. Choose fewer screens or a shorter period.',
      );
    expect(screen.getByRole('button', { name: 'Try again' }).elements()).toHaveLength(0);
  });

  it('says no playback was logged when the period has none', async () => {
    const screen = await renderAt(
      '/reports/playback',
      report({ rows: [], screens: [screenState(LOBBY)] }),
    );
    await expect
      .element(screen.getByRole('heading', { name: 'No playback was logged in this period.' }))
      .toBeVisible();
    await expect.element(screen.getByRole('table')).not.toBeInTheDocument();
    expect(screen.getByTestId('playback-announce').element().textContent).toBe('');
  });

  it('says which screens never reported, lost records, or passed the daily limit', async () => {
    const screen = await renderAt(
      '/reports/playback',
      report({
        rows: [row()],
        screens: [
          screenState(LOBBY),
          screenState(FOYER, { everReported: false }),
          screenState(OLD_SIGN, { recordsLost: true, overDailyLimit: true }),
        ],
      }),
    );
    const notes = screen.getByTestId('playback-screen-notes');
    await expect.element(notes).toBeVisible();
    await expect
      .element(screen.getByTestId(`playback-screen-note-${LOBBY.id}`))
      .not.toBeInTheDocument();
    const foyer = screen.getByTestId(`playback-screen-note-${FOYER.id}`);
    await expect.element(foyer).toMatchTextContent('Foyer');
    await expect.element(foyer).toMatchTextContent('This player has not reported playback.');
    await expect
      .element(foyer)
      .toMatchTextContent(
        'A player running in a browser starts to report when its page is reloaded. A player on a device starts to report after it is updated.',
      );
    const old = screen.getByTestId(`playback-screen-note-${OLD_SIGN.id}`);
    await expect.element(old).toMatchTextContent('Old sign (deleted)');
    await expect
      .element(old)
      .toMatchTextContent(
        'Some playback for this screen is missing: the player had no connection for too long.',
      );
    await expect
      .element(old)
      .toMatchTextContent(
        'Some playback for this screen is missing: it logged more than TINNOX keeps for one screen in a day.',
      );
  });

  it('says only that a screen never reported, not also that nothing was logged', async () => {
    const screen = await renderAt(
      `/reports/playback?screen=${FOYER.id}`,
      report({ rows: [], screens: [screenState(FOYER, { everReported: false })] }),
    );
    await expect.element(screen.getByText('This player has not reported playback.')).toBeVisible();
    await expect
      .element(screen.getByText('No playback was logged in this period.'))
      .not.toBeInTheDocument();
    await expect.element(screen.getByTestId('playback-screens')).toMatchTextContent('Foyer');
  });

  it('still says nothing was logged when other screens did report', async () => {
    const screen = await renderAt(
      '/reports/playback',
      report({
        rows: [],
        screens: [screenState(LOBBY), screenState(FOYER, { everReported: false })],
      }),
    );
    await expect.element(screen.getByText('This player has not reported playback.')).toBeVisible();
    await expect
      .element(screen.getByRole('heading', { name: 'No playback was logged in this period.' }))
      .toBeVisible();
  });

  it('says the list is cut at 1 000 rows and points to the summary file when more matched', async () => {
    const screen = await renderAt('/reports/playback', fullReport());
    await expect
      .element(screen.getByTestId('playback-more'))
      .toMatchTextContent(
        'This list shows the 1,000 rows with the most time on screen. More rows matched than can be shown here. The summary file has every row.',
      );
    await expect.element(screen.getByTestId('playback-count')).toMatchTextContent('1,000 rows');
  });

  it('says nothing about a cut list when every row came', async () => {
    const screen = await renderAt();
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    await expect.element(screen.getByTestId('playback-more')).not.toBeInTheDocument();
  });
});

describe('PlaybackReportPage: playback retention', () => {
  const old = '/reports/playback?period=custom&from=2026-09-30&to=2026-10-02';
  const notice =
    'TINNOX keeps playback for 93 days. Playback before 1 October 2026 may be missing from this report and its files.';
  const title = 'No playback is kept for this period.';

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2027, 0, 1, 12));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('warns about older days but still shows the rows and offers both files for the full period', async () => {
    const screen = await renderAt(old);
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    await expect.element(screen.getByText(notice)).toBeVisible();
    const range = { from: '2026-09-30', to: '2026-10-02', displayIds: [] };
    expect(lastRequest()).toEqual({ ...range, groupBy: 'screen_item' });
    getPlaybackExport.mockResolvedValue(new Blob());
    for (const kind of ['summary', 'detail'] as const) {
      await screen.getByTestId(`playback-download-${kind}`).click();
      expect(getPlaybackExport).toHaveBeenLastCalledWith(range, kind, expect.any(AbortSignal));
    }
    await screen.getByLabelText('To').fill('2026-11-01');
    await expect.element(screen.getByTestId('playback-blocked')).toBeVisible();
    await expect.element(screen.getByText(notice)).not.toBeInTheDocument();
  });

  it('shows the kept title only with the notice, and stays quiet on load and a change of period', async () => {
    const screen = await renderAt(old, report({ rows: [] }));
    await expect.element(screen.getByText(notice)).toBeVisible();
    await expect.element(screen.getByRole('heading', { name: title })).toBeVisible();
    const status = screen.getByTestId('playback-announce');
    expect(status.element().textContent).toBe('');
    await screen.getByLabelText('From').fill('2026-10-01');
    await expect
      .element(screen.getByRole('heading', { name: 'No playback was logged in this period.' }))
      .toBeVisible();
    await expect.element(screen.getByText(notice)).not.toBeInTheDocument();
    await expect.element(screen.getByRole('heading', { name: title })).not.toBeInTheDocument();
    expect(status.element().textContent).toBe('');
  });

  it('announces the kept title and leaves focus where the person moved it during Refresh', async () => {
    const screen = await renderAt(old);
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    const next = deferred<PlaybackReportResponse>();
    getPlaybackReport.mockReturnValue(next.promise);
    await screen.getByRole('button', { name: 'Refresh' }).click();
    const period = screen.getByRole('combobox', { name: 'Period' });
    period.element().focus();
    next.resolve(report({ rows: [] }));
    await expect.element(screen.getByRole('heading', { name: title })).toBeVisible();
    await expect.element(period).toHaveFocus();
    await expect.element(screen.getByTestId('playback-announce')).toHaveTextContent(title);
  });

  it('keeps all five period choices within 93 days, including 93 days ending today', async () => {
    const screen = await renderAt(
      `/reports/playback?period=custom&from=2026-10-01&to=2027-01-01&screen=${LOBBY.id}`,
    );
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    const period = screen.getByRole('combobox', { name: 'Period' });
    for (const choice of [
      'Custom dates',
      'Yesterday',
      'Last 7 days',
      'Last 30 days',
      'Last month',
    ]) {
      await period.selectOptions(choice);
      await expect.element(screen.getByText(/TINNOX keeps playback/)).not.toBeInTheDocument();
    }
  });

  it('warns for Last 30 days when the session keeps nine days', async () => {
    const session = sessionFor('viewer', {
      limits: { ...DEFAULT_LIMITS, playRecordRetentionDays: 9 },
    });
    listDisplays.mockResolvedValue([]);
    getPlaybackReport.mockResolvedValue(report());
    const screen = await render(
      <AuthenticatedProvider session={session}>
        <MemoryRouter initialEntries={['/reports/playback?period=last30']}>
          <PlaybackReportPage />
        </MemoryRouter>
      </AuthenticatedProvider>,
    );
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    await expect
      .element(
        screen.getByText(
          'TINNOX keeps playback for 9 days. Playback before 24 December 2026 may be missing from this report and its files.',
        ),
      )
      .toBeVisible();
  });
});

describe('PlaybackReportPage: the period and its limits', () => {
  it('asks for a preset period when it is chosen', async () => {
    const screen = await renderAt();
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    await screen.getByRole('combobox', { name: 'Period' }).selectOptions('Yesterday');
    await expect.poll(() => lastRequest()).toMatchObject(presetRange('yesterday', localToday()));
  });

  it('refuses more than 31 days for every screen in the form, and asks nothing', async () => {
    const screen = await renderAt('/reports/playback?period=custom&from=2026-11-01&to=2026-12-02');
    const to = screen.getByLabelText('To');
    await expect.element(to).toHaveAttribute('aria-invalid', 'true');
    await expect
      .element(
        screen.getByText(
          'A report for all screens or several screens can cover up to 31 days. This period is 32 days long. A report for one screen can cover up to 93 days.',
        ),
      )
      .toBeVisible();
    expect(getPlaybackReport).not.toHaveBeenCalled();
    // Downloads are not offered for a period the server would refuse.
    await expect
      .element(screen.getByTestId('playback-download-summary'))
      .toHaveAttribute('aria-disabled', 'true');
  });

  it('allows up to 93 days for one named screen, and asks with that screen', async () => {
    const screen = await renderAt(
      `/reports/playback?period=custom&from=2026-09-01&to=2026-12-02&screen=${LOBBY.id}`,
    );
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    expect(lastRequest()).toEqual({
      from: '2026-09-01',
      to: '2026-12-02',
      displayIds: [LOBBY.id],
      groupBy: 'screen_item',
    });
    const asked = getPlaybackReport.mock.calls.length;
    await screen.getByLabelText('To').fill('2026-12-03');
    await expect
      .element(
        screen.getByText(
          'A report for one screen can cover up to 93 days. This period is 94 days long.',
        ),
      )
      .toBeVisible();
    expect(getPlaybackReport).toHaveBeenCalledTimes(asked);
    // The removal of the report is said, not only shown.
    const announce = screen.getByTestId('playback-announce');
    await expect.element(announce).toHaveAttribute('role', 'status');
    await expect
      .element(announce)
      .toHaveTextContent(
        'No report is shown. A report for one screen can cover up to 93 days. This period is 94 days long.',
      );
    await expect.element(screen.getByRole('table')).not.toBeInTheDocument();
  });

  it('refuses an end date before the start date', async () => {
    const screen = await renderAt('/reports/playback?period=custom&from=2026-12-05&to=2026-12-01');
    await expect.element(screen.getByText('The end date is before the start date.')).toBeVisible();
    expect(getPlaybackReport).not.toHaveBeenCalled();
  });

  it('starts the dates from the period shown when "Custom dates" is chosen', async () => {
    const screen = await renderAt();
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    await screen.getByRole('combobox', { name: 'Period' }).selectOptions('Custom dates');
    await expect.element(screen.getByLabelText('From')).toHaveValue(LAST_7.from);
    await expect.element(screen.getByLabelText('To')).toHaveValue(LAST_7.to);
  });

  it('narrows the report to the screens chosen in the picker, with its search and tag filter', async () => {
    const floor = { ...tag(60, 'Ground floor'), scope: 'display' as const };
    const screens = [
      display(1, { id: LOBBY.id, name: 'Lobby', tagIds: [floor.id] }),
      display(2, { id: FOYER.id, name: 'Foyer', tagIds: [floor.id] }),
      display(3, { name: 'Roof', tagIds: [] }),
    ];
    listDisplayStatuses.mockResolvedValue([]);
    listTags.mockResolvedValue([floor]);
    const screen = await renderAt('/reports/playback', report(), screens);
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    await screen.getByRole('button', { name: 'Filter screens' }).click();
    const picker = screen.getByTestId('playback-screen-picker');
    await expect
      .element(picker.getByRole('heading', { name: 'Screens in the report' }))
      .toBeVisible();
    await expect.element(picker.getByRole('checkbox', { name: /^Roof/ })).toBeVisible();
    // The tag filter leaves the two screens on the ground floor.
    await picker.getByTestId('playback-screen-picker-tags').getByText('Ground floor').click();
    await expect.element(picker.getByRole('checkbox', { name: /^Roof/ })).not.toBeInTheDocument();
    // The search leaves Foyer.
    await picker.getByRole('searchbox', { name: 'Search screens' }).fill('Foy');
    await expect.element(picker.getByRole('checkbox', { name: /^Lobby/ })).not.toBeInTheDocument();
    await picker.getByRole('checkbox', { name: /^Foyer/ }).click();
    await picker.getByRole('button', { name: 'Show 1 screen' }).click();
    await expect.poll(() => lastRequest()?.displayIds).toEqual([FOYER.id]);
    await expect.element(screen.getByTestId('playback-screens')).toMatchTextContent('Foyer');
    await screen.getByRole('button', { name: 'Show all screens' }).click();
    await expect.poll(() => lastRequest()?.displayIds).toEqual([]);
    await expect.element(screen.getByRole('button', { name: 'Filter screens' })).toHaveFocus();
  });
});

describe('PlaybackReportPage: the screens limit', () => {
  it('refuses more than 100 chosen screens in the form, and asks nothing', async () => {
    const ids = Array.from(
      { length: 101 },
      (_, index) => `00000000-0000-4000-8000-${String(500 + index).padStart(12, '0')}`,
    );
    const screen = await renderAt(`/reports/playback?${ids.map((id) => `screen=${id}`).join('&')}`);
    await expect
      .element(screen.getByText('A report can cover up to 100 screens. 101 are chosen.').first())
      .toBeVisible();
    await expect
      .element(screen.getByRole('group', { name: 'Screens' }))
      .toHaveAttribute('aria-describedby');
    await expect.element(screen.getByTestId('playback-screens')).toMatchTextContent('101 screens');
    expect(getPlaybackReport).not.toHaveBeenCalled();
  });

  it('says beforehand that "All screens" cannot cover an organisation of more than 100', async () => {
    const many = Array.from({ length: 101 }, (_, index) => display(1000 + index));
    const screen = await renderAt('/reports/playback', report(), many);
    await expect.element(screen.getByTestId('playback-blocked')).toBeVisible();
    await expect
      .element(screen.getByTestId('playback-blocked'))
      .toMatchTextContent(
        'A report can cover up to 100 screens, and this organisation has 101. Choose up to 100 with "Filter screens".',
      );
    await expect.element(screen.getByRole('table')).not.toBeInTheDocument();
  });
});

describe('PlaybackReportPage: the two downloads', () => {
  it('fetches the summary and the detail file through the export route and saves each', async () => {
    const file = new Blob(['date_local,plays\r\n']);
    getPlaybackExport.mockResolvedValue(file);
    const screen = await renderAt(`/reports/playback?screen=${LOBBY.id}`);
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    await expect
      .element(
        screen.getByText(
          'The downloaded files use the names and tags that screens and items have now, not the ones they had when the item played.',
        ),
      )
      .toBeVisible();
    await expect
      .element(
        screen.getByText(
          'The summary file has one row per screen, item and day. The detail file has one row per logged play, each covering at most 5 minutes of one item.',
        ),
      )
      .toBeVisible();

    await screen.getByRole('button', { name: 'Download summary (CSV)' }).click();
    await expect.poll(() => saveCsv.mock.calls.length).toBe(1);
    expect(getPlaybackExport).toHaveBeenLastCalledWith(
      { ...LAST_7, displayIds: [LOBBY.id] },
      'summary',
      expect.any(AbortSignal),
    );
    expect(saveCsv).toHaveBeenLastCalledWith(
      `playback-summary-${LAST_7.from}-to-${LAST_7.to}.csv`,
      file,
    );

    await screen.getByRole('button', { name: 'Download detail (CSV)' }).click();
    await expect.poll(() => saveCsv.mock.calls.length).toBe(2);
    expect(getPlaybackExport).toHaveBeenLastCalledWith(
      { ...LAST_7, displayIds: [LOBBY.id] },
      'detail',
      expect.any(AbortSignal),
    );
    expect(saveCsv).toHaveBeenLastCalledWith(
      `playback-detail-${LAST_7.from}-to-${LAST_7.to}.csv`,
      file,
    );
  });

  it('says plainly when the detail file is too large (report_too_large)', async () => {
    getPlaybackExport.mockRejectedValue(
      new ApiRequestError({
        status: 422,
        code: 'report_too_large',
        message: 'The detail file would have 300000 rows; the most is 250000.',
        fromApi: true,
      }),
    );
    const screen = await renderAt();
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    await screen.getByRole('button', { name: 'Download detail (CSV)' }).click();
    const alert = screen.getByRole('alert');
    await expect.element(alert).toMatchTextContent('The detail file is too large');
    await expect
      .element(alert)
      .toMatchTextContent('The detail file would have 300000 rows; the most is 250000.');
    expect(screen.getByRole('button', { name: 'Try again' }).elements()).toHaveLength(0);
    expect(saveCsv).not.toHaveBeenCalled();
  });

  it('says which file was not downloaded on any other failure, and tries again', async () => {
    getPlaybackExport.mockRejectedValueOnce(
      new ApiRequestError({
        status: 0,
        code: 'network_error',
        message: 'The server could not be reached. Check the connection and try again.',
        fromApi: false,
      }),
    );
    const screen = await renderAt();
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    await screen.getByRole('button', { name: 'Download summary (CSV)' }).click();
    await expect
      .element(screen.getByRole('alert'))
      .toMatchTextContent('The summary file was not downloaded');
    getPlaybackExport.mockResolvedValue(new Blob(['x\r\n']));
    await screen.getByRole('button', { name: 'Try again' }).click();
    await expect.poll(() => saveCsv.mock.calls.length).toBe(1);
  });

  it('drops a download whose filter has changed: nothing is saved or reported under the new one', async () => {
    const answer = deferred<Blob>();
    getPlaybackExport.mockReturnValue(answer.promise);
    const screen = await renderAt();
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    await screen.getByRole('button', { name: 'Download summary (CSV)' }).click();
    await expect.poll(() => getPlaybackExport.mock.calls.length).toBe(1);
    await screen.getByRole('combobox', { name: 'Period' }).selectOptions('Yesterday');
    answer.reject(
      new ApiRequestError({ status: 500, code: 'internal_error', message: 'Late.', fromApi: true }),
    );
    await new Promise((done) => setTimeout(done, 50));
    expect(screen.getByText('The summary file was not downloaded').query()).toBeNull();
    expect(saveCsv).not.toHaveBeenCalled();
    // And a file that does arrive late is not saved either.
    const late = deferred<Blob>();
    getPlaybackExport.mockReturnValue(late.promise);
    await screen.getByRole('button', { name: 'Download detail (CSV)' }).click();
    await expect.poll(() => getPlaybackExport.mock.calls.length).toBe(2);
    await screen.getByRole('radio', { name: 'Item' }).click();
    late.resolve(new Blob(['x']));
    await new Promise((done) => setTimeout(done, 50));
    expect(saveCsv).not.toHaveBeenCalled();
  });
});

describe('PlaybackReportPage: wording (decision H)', () => {
  /** Everything a member can read or hear on the page: its text and its labels and titles. */
  function everythingSaid(): string {
    const texts = [document.body.innerText];
    for (const element of document.body.querySelectorAll('*')) {
      for (const name of ['aria-label', 'title', 'alt', 'placeholder']) {
        const value = element.getAttribute(name);
        if (value !== null) texts.push(value);
      }
    }
    return texts.join('\n');
  }

  function expectHonestWords(said: string) {
    for (const word of PLAYBACK_FORBIDDEN_CLAIMS) {
      expect(said.toLowerCase(), `the page says "${word}"`).not.toContain(word);
    }
    expect(said, 'operators read "screen"').not.toMatch(/\bdisplays?\b/i);
    expect(said, 'a screen is never called online').not.toMatch(/\bonline\b/i);
    expect(said, 'member text says playback or rows').not.toMatch(/\brecords?\b/i);
    expect(said, 'member text never says offline').not.toMatch(/\boffline\b/i);
  }

  it('never says proof, audited, verified, display or online, in any state', async () => {
    getPlaybackExport.mockRejectedValue(
      new ApiRequestError({
        status: 422,
        code: 'report_too_large',
        message: 'Too many rows.',
        fromApi: true,
      }),
    );
    const screen = await renderAt(
      `/reports/playback?period=custom&from=2026-12-01&to=2026-12-07&screen=${LOBBY.id}`,
      report({
        rows: [
          ...fullReport().rows.slice(0, 999),
          row({ obscuredMs: { emergency: 1000, slate: 2000, hidden: 3000 }, uncertainRecords: 1 }),
        ],
        more: true,
        screens: [
          screenState(LOBBY, { everReported: false, recordsLost: true, overDailyLimit: true }),
        ],
      }),
    );
    await expect.element(screen.getByTestId('playback-more')).toBeVisible();
    await screen.getByRole('button', { name: 'Download detail (CSV)' }).click();
    await expect.element(screen.getByText('The detail file is too large')).toBeVisible();
    const said = everythingSaid();
    expect(said).toContain('Logged by the player');
    expect(said).toContain('Also 2 s while a placeholder screen was showing (not counted).');
    expectHonestWords(said);
    await screen.unmount();

    // The empty state and a refused period.
    const empty = await renderAt(
      '/reports/playback?period=custom&from=2026-10-01&to=2026-12-01',
      report({ rows: [] }),
    );
    await expect.element(empty.getByText(/can cover up to 31 days/).first()).toBeVisible();
    expectHonestWords(everythingSaid());
  });

  it('fails when a forbidden word is on the page: the check is not silent', () => {
    const planted = document.createElement('p');
    planted.textContent = 'Proof of play, verified.';
    document.body.append(planted);
    try {
      const said = everythingSaid().toLowerCase();
      expect(PLAYBACK_FORBIDDEN_CLAIMS.filter((word) => said.includes(word))).toEqual([
        'verified',
        'proof',
      ]);
    } finally {
      planted.remove();
    }
  });
});
