/**
 * The playback report page (CMS-16 step 6; docs/portal-v2/stage-c-playback-report.md, section 8)
 * against mocked replies built to the contract (playback.test-support.ts): every state of section
 * 8.2, the form's range limits, the conversions, the `more` notice, the two downloads and the
 * wording rule of decision H. The route's guard is tested in shell/RequirePermission.test.tsx and
 * the navigation entry in shell/nav.test.ts.
 */
import {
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
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { ApiRequestError } from '../../api/client.ts';
import { display } from '../../dialogScans.test-support.tsx';
import { localToday, presetRange } from '../../lib/playbackReport.ts';
import { WithSession } from '../../session/session.test-support.tsx';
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
    vi.fn<(request: Omit<ReportRequest, 'groupBy'>, kind: PlaybackExportKind) => Promise<string>>(),
  listDisplays: vi.fn<() => Promise<DisplayDto[]>>(),
  listDisplayStatuses: vi.fn<() => Promise<DeliveryStatusView[]>>(),
  listTags: vi.fn<() => Promise<TagDto[]>>(),
  saveCsv: vi.fn<(fileName: string, text: string) => void>(),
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

async function renderAt(address = '/reports/playback', answer: PlaybackReportResponse = report()) {
  getPlaybackReport.mockResolvedValue(answer);
  return render(
    <WithSession role="viewer">
      <MemoryRouter initialEntries={[address]}>
        <PlaybackReportPage />
      </MemoryRouter>
    </WithSession>,
  );
}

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
      'Logged by the player. Each player reports what its software showed. It cannot see whether the panel was on.',
    );
    expect(intro).toContain('Records can be missing');
    await expect
      .element(
        screen.getByText("Days are counted on each screen's own clock, in its site's time zone."),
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
    expect(film).toContain('Also 12 min under an emergency message (not counted).');
    expect(film).not.toContain('22 min');
    // The time is in the screen's own zone (Melbourne), named.
    expect(film).toMatch(/8 Dec 2026.*AEDT/);
  });

  it('names a deleted screen and a deleted app, and marks a row whose time is uncertain', async () => {
    const screen = await renderAt();
    await expect.element(screen.getByText('Deleted app')).toBeVisible();
    const gone = rowText(screen, 'Deleted app');
    expect(gone).toContain('Old sign (deleted)');
    expect(gone).toContain('45 s');
    expect(gone).toContain("Time uncertain: the player's clock was not set.");
    expect(rowText(screen, 'Breakfast menu')).not.toContain('Time uncertain');
    // A deleted screen or item is not a link; a present one is.
    await expect
      .element(screen.getByRole('link', { name: 'Old sign (deleted)' }))
      .not.toBeInTheDocument();
    await expect.element(screen.getByRole('link', { name: 'Lobby' }).first()).toBeVisible();
  });

  it('is a table with a caption and column headers', async () => {
    const screen = await renderAt();
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    const table = screen.getByRole('table', { name: 'Playback by screen and item' });
    await expect.element(table).toBeVisible();
    for (const header of ['Screen', 'Item', 'Plays', 'Time on screen', 'Last played']) {
      await expect.element(table.getByRole('columnheader', { name: header })).toBeInTheDocument();
    }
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
    await expect.element(screen.getByRole('table', { name: 'Playback by item' })).toBeVisible();
    expect(lastRequest()?.groupBy).toBe('item');
    await expect
      .element(screen.getByRole('columnheader', { name: 'Screen' }))
      .not.toBeInTheDocument();
  });

  it('narrows the rows shown with the item search', async () => {
    const screen = await renderAt();
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    await screen.getByRole('searchbox', { name: 'Search items' }).fill('film');
    await expect.element(screen.getByText('Breakfast menu')).not.toBeInTheDocument();
    await expect
      .element(screen.getByTestId('playback-count'))
      .toMatchTextContent('1 of 3 rows match');
  });
});

describe('PlaybackReportPage: the states of section 8.2', () => {
  it('shows the table busy while the report loads, then the rows', async () => {
    const answer = deferred<PlaybackReportResponse>();
    getPlaybackReport.mockReturnValue(answer.promise);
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
    await expect.element(screen.getByRole('table')).not.toHaveAttribute('aria-busy');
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

  it('says no playback was reported when the period has no records', async () => {
    const screen = await renderAt(
      '/reports/playback',
      report({ rows: [], screens: [screenState(LOBBY)] }),
    );
    await expect
      .element(screen.getByRole('heading', { name: 'No playback was reported in this period.' }))
      .toBeVisible();
    await expect.element(screen.getByRole('table')).not.toBeInTheDocument();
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
      .toMatchTextContent('A browser player starts to report once its page is reloaded.');
    const old = screen.getByTestId(`playback-screen-note-${OLD_SIGN.id}`);
    await expect.element(old).toMatchTextContent('Old sign (deleted)');
    await expect
      .element(old)
      .toMatchTextContent(
        'Some records for this screen are missing: the player was offline for too long.',
      );
    await expect
      .element(old)
      .toMatchTextContent(
        'Some records for this screen are missing: this screen reported more than the daily limit.',
      );
  });

  it('shows the notes with an empty report too', async () => {
    const screen = await renderAt(
      `/reports/playback?screen=${FOYER.id}`,
      report({ rows: [], screens: [screenState(FOYER, { everReported: false })] }),
    );
    await expect.element(screen.getByText('This player has not reported playback.')).toBeVisible();
    await expect
      .element(screen.getByText('No playback was reported in this period.'))
      .toBeVisible();
    await expect.element(screen.getByTestId('playback-screens')).toMatchTextContent('Foyer');
  });

  it('says the list is cut at 1 000 rows and points to the summary file when more matched', async () => {
    const screen = await renderAt('/reports/playback', fullReport());
    await expect
      .element(screen.getByTestId('playback-more'))
      .toMatchTextContent(
        'This list shows the 1,000 rows with the most time on screen. More rows matched. The summary file has every row.',
      );
    await expect.element(screen.getByTestId('playback-count')).toMatchTextContent('1,000 rows');
  });

  it('says nothing about a cut list when every row came', async () => {
    const screen = await renderAt();
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    await expect.element(screen.getByTestId('playback-more')).not.toBeInTheDocument();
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
          'A report for all screens or several screens covers at most 31 days. This period has 32. A report for one screen can cover up to 93 days.',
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
        screen.getByText('A report for one screen covers at most 93 days. This period has 94.'),
      )
      .toBeVisible();
    expect(getPlaybackReport).toHaveBeenCalledTimes(asked);
  });

  it('refuses an end date before the start date', async () => {
    const screen = await renderAt('/reports/playback?period=custom&from=2026-12-05&to=2026-12-01');
    await expect.element(screen.getByText('The end date is before the start date.')).toBeVisible();
    expect(getPlaybackReport).not.toHaveBeenCalled();
  });

  it('starts the dates from the period shown when "Dates" is chosen', async () => {
    const screen = await renderAt();
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    await screen.getByRole('combobox', { name: 'Period' }).selectOptions('Dates');
    await expect.element(screen.getByLabelText('From')).toHaveValue(LAST_7.from);
    await expect.element(screen.getByLabelText('To')).toHaveValue(LAST_7.to);
  });

  it('narrows the report to the screens chosen in the picker, with its search and tag filter', async () => {
    listDisplays.mockResolvedValue([
      display(1, { id: LOBBY.id, name: 'Lobby' }),
      display(2, { id: FOYER.id, name: 'Foyer' }),
    ]);
    listDisplayStatuses.mockResolvedValue([]);
    listTags.mockResolvedValue([]);
    const screen = await renderAt();
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    await screen.getByRole('button', { name: 'Filter screens' }).click();
    const picker = screen.getByTestId('playback-screen-picker');
    await expect
      .element(picker.getByRole('heading', { name: 'Screens in the report' }))
      .toBeVisible();
    await picker.getByRole('checkbox', { name: /^Foyer/ }).click();
    await picker.getByRole('button', { name: 'Show 1 screen' }).click();
    await expect.poll(() => lastRequest()?.displayIds).toEqual([FOYER.id]);
    await expect.element(screen.getByTestId('playback-screens')).toMatchTextContent('Foyer');
    await screen.getByRole('button', { name: 'Show all screens' }).click();
    await expect.poll(() => lastRequest()?.displayIds).toEqual([]);
  });
});

describe('PlaybackReportPage: the two downloads', () => {
  it('fetches the summary and the detail file through the export route and saves each', async () => {
    getPlaybackExport.mockResolvedValue('date_local,plays\r\n');
    const screen = await renderAt(`/reports/playback?screen=${LOBBY.id}`);
    await expect.element(screen.getByText('Welcome film')).toBeVisible();
    await expect
      .element(
        screen.getByText(
          'The files name screens, items and tags as they are now, not as they were when the item played.',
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
      'date_local,plays\r\n',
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
      'date_local,plays\r\n',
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
      .toMatchTextContent(
        'It can hold at most 250,000 records. A shorter period or fewer screens makes it smaller.',
      );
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
    getPlaybackExport.mockResolvedValue('x\r\n');
    await screen.getByRole('button', { name: 'Try again' }).click();
    await expect.poll(() => saveCsv.mock.calls.length).toBe(1);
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
    expect(said).toContain('Also 2 s under a slate (not counted).');
    expectHonestWords(said);
    await screen.unmount();

    // The empty state and a refused period.
    const empty = await renderAt(
      '/reports/playback?period=custom&from=2026-10-01&to=2026-12-01',
      report({ rows: [] }),
    );
    await expect.element(empty.getByText(/covers at most 31 days/)).toBeVisible();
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
