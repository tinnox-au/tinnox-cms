/**
 * How the playback report page spends the API's room (CMS-16): the API runs at most two report
 * requests per member and route at once, keeps running one the browser aborted, and answers a
 * third `429 rate_limited` "A report is still being made" with `Retry-After: 2`
 * (`apps/api/src/routes/reports.ts`). So the page sends one request per settled filter, not one
 * per click, and waits out a busy answer a few times before it shows it. On a fake clock
 * (setTimeout only); the page renders in StrictMode (componentTests.setup.ts), as in development.
 */
import type {
  DisplayDto,
  PlaybackExportKind,
  PlaybackGroupBy,
  PlaybackReportResponse,
} from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { ApiRequestError } from '../../api/client.ts';
import { display } from '../../dialogScans.test-support.tsx';
import {
  PLAYBACK_BUSY_MESSAGE,
  PLAYBACK_BUSY_RETRIES,
  PLAYBACK_SETTLE_MS,
  localToday,
  presetRange,
} from '../../lib/playbackReport.ts';
import { WithSession } from '../../session/session.test-support.tsx';
import { PlaybackReportPage } from './PlaybackReportPage.tsx';
import { MENU, report, row } from './playback.test-support.ts';

interface ReportRequest {
  readonly from: string;
  readonly to: string;
  readonly displayIds: readonly string[];
  readonly groupBy: PlaybackGroupBy;
}

const { getPlaybackReport, getPlaybackExport, listDisplays } = vi.hoisted(() => ({
  getPlaybackReport:
    vi.fn<(request: ReportRequest, signal?: AbortSignal) => Promise<PlaybackReportResponse>>(),
  getPlaybackExport:
    vi.fn<(request: Omit<ReportRequest, 'groupBy'>, kind: PlaybackExportKind) => Promise<Blob>>(),
  listDisplays: vi.fn<() => Promise<DisplayDto[]>>(),
}));
vi.mock('../../api/index.ts', () => ({
  api: { getPlaybackReport, getPlaybackExport, listDisplays },
}));
vi.mock('../../shell/Page.tsx', () => ({
  Page: ({ title, children }: { readonly title: string; readonly children: ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));

/** The API's busy answer, as the client turns it into an error. */
const busy = () =>
  new ApiRequestError({
    status: 429,
    code: 'rate_limited',
    message: PLAYBACK_BUSY_MESSAGE,
    fromApi: true,
    retryAfterMs: 2_000,
  });

/** The per-minute (or global) limit: the same code, another message, a long wait. */
const tooMany = () =>
  new ApiRequestError({
    status: 429,
    code: 'rate_limited',
    message: 'Too many requests. Try again in 40 seconds.',
    fromApi: true,
    retryAfterMs: 40_000,
  });

const BY_ITEM = report({
  groupBy: 'item',
  rows: [row({ display: null, item: { ...MENU, name: 'Grouped by item' } })],
});

/**
 * Lets React and pending answers run: a few real macrotasks (React schedules its work through a
 * MessageChannel, which the fake clock does not drive), each with the due fake timers.
 */
async function flush() {
  for (let round = 0; round < 5; round += 1) {
    await new Promise<void>((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        resolve();
      };
      channel.port2.postMessage(null);
    });
    await vi.advanceTimersByTimeAsync(0);
  }
}

/** Moves the fake clock on and lets what it starts settle. */
async function advance(ms: number) {
  await flush();
  await vi.advanceTimersByTimeAsync(ms);
  await flush();
}

/** The page's text now, read from the document (no polling on the fake clock). */
const pageText = () => document.querySelector('main')?.textContent ?? '';

async function open() {
  const screen = await render(
    <WithSession role="viewer">
      <MemoryRouter initialEntries={['/reports/playback']}>
        <PlaybackReportPage />
      </MemoryRouter>
    </WithSession>,
  );
  await advance(0);
  return screen;
}

/** The requests that reached the API and were not cancelled before an answer. */
const sent = () => getPlaybackReport.mock.calls.map(([request]) => request);

function choosePeriod(value: string) {
  const select = document.querySelector<HTMLSelectElement>('[data-testid="playback-period"]');
  if (select === null) throw new Error('no period field');
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

function groupByItem() {
  const radio = [...document.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find(
    (input) => input.value === 'item',
  );
  if (radio === undefined) throw new Error('no "Item" choice');
  radio.click();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  listDisplays.mockResolvedValue([display(1), display(2)]);
});

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe('PlaybackReportPage: one request per settled filter', () => {
  it('sends one request on opening, whatever StrictMode and the screen count do', async () => {
    getPlaybackReport.mockResolvedValue(report());
    await open();
    await advance(PLAYBACK_SETTLE_MS * 5);
    expect(sent()).toEqual([
      { ...presetRange('last7', localToday()), displayIds: [], groupBy: 'screen_item' },
    ]);
    expect(pageText()).toContain('Welcome film');
  });

  it('turns three quick changes into one request, for the last filter', async () => {
    getPlaybackReport.mockResolvedValue(report());
    await open();
    expect(sent()).toHaveLength(1);
    getPlaybackReport.mockResolvedValue(BY_ITEM);

    choosePeriod('yesterday');
    await advance(PLAYBACK_SETTLE_MS / 4);
    choosePeriod('last30');
    await advance(PLAYBACK_SETTLE_MS / 4);
    groupByItem();
    await advance(PLAYBACK_SETTLE_MS - 1);
    // The address follows each change at once; nothing is asked yet.
    expect(
      document.querySelector<HTMLSelectElement>('[data-testid="playback-period"]')?.value,
    ).toBe('last30');
    expect(sent()).toHaveLength(1);

    await advance(1);
    expect(sent()).toEqual([
      expect.anything(),
      { ...presetRange('last30', localToday()), displayIds: [], groupBy: 'item' },
    ]);
    await advance(0);
    expect(pageText()).toContain('Grouped by item');
  });
});

describe('PlaybackReportPage: a busy answer is waited out', () => {
  it('retries after Retry-After and shows the report, with no error on the way', async () => {
    getPlaybackReport.mockRejectedValueOnce(busy()).mockResolvedValue(report());
    await open();
    expect(sent()).toHaveLength(1);
    // Still loading: no message, no alert, the table busy.
    expect(pageText()).not.toContain(PLAYBACK_BUSY_MESSAGE);
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(document.querySelector('table[aria-busy="true"]')).not.toBeNull();

    await advance(1_999);
    expect(sent()).toHaveLength(1);
    await advance(1);
    expect(sent()).toHaveLength(2);
    expect(pageText()).toContain('Welcome film');
    expect(pageText()).not.toContain(PLAYBACK_BUSY_MESSAGE);
  });

  it('shows the message with Try again once the retries are spent', async () => {
    getPlaybackReport.mockRejectedValue(busy());
    const screen = await open();
    for (let retry = 0; retry < PLAYBACK_BUSY_RETRIES; retry += 1) {
      expect(pageText()).not.toContain(PLAYBACK_BUSY_MESSAGE);
      await advance(2_000);
    }
    expect(sent()).toHaveLength(1 + PLAYBACK_BUSY_RETRIES);
    expect(pageText()).toContain(PLAYBACK_BUSY_MESSAGE);
    await advance(10_000);
    expect(sent()).toHaveLength(1 + PLAYBACK_BUSY_RETRIES);

    getPlaybackReport.mockResolvedValue(report());
    const tryAgain = screen.getByRole('button', { name: 'Try again' }).element();
    if (!(tryAgain instanceof HTMLElement)) throw new Error('no Try again button');
    tryAgain.click();
    await advance(0);
    expect(pageText()).toContain('Welcome film');
  });

  it('drops a retry when the filter changes, and never shows it under the new one', async () => {
    getPlaybackReport.mockImplementation((request) =>
      request.groupBy === 'screen_item' ? Promise.reject(busy()) : Promise.resolve(BY_ITEM),
    );
    await open();
    expect(sent()).toHaveLength(1);
    groupByItem();
    await advance(PLAYBACK_SETTLE_MS);
    expect(sent().map((request) => request.groupBy)).toEqual(['screen_item', 'item']);
    await advance(0);
    expect(pageText()).toContain('Grouped by item');

    // The old filter's retry would have gone at 2 s: it does not.
    await advance(10_000);
    expect(sent()).toHaveLength(2);
    expect(pageText()).not.toContain(PLAYBACK_BUSY_MESSAGE);
    expect(pageText()).toContain('Grouped by item');
  });

  it('shows the per-minute limit at once, without retrying', async () => {
    getPlaybackReport.mockRejectedValue(tooMany());
    await open();
    expect(sent()).toHaveLength(1);
    expect(pageText()).toContain('Too many requests. Try again in 40 seconds.');
    await advance(60_000);
    expect(sent()).toHaveLength(1);
  });
});
