import {
  PLAYBACK_FORBIDDEN_CLAIMS,
  PlaybackReportQuerySchema,
  type PlaybackScreenRef,
} from '@tinnox/contracts';
import { assert, describe, expect, it } from 'vitest';
import { ApiRequestError } from '../api/client.ts';
import * as words from './playbackReport.ts';
import {
  SCREEN_NOTE,
  addDays,
  formatCount,
  formatPlaybackTime,
  formatPlayedAt,
  groupByScreen,
  itemLabel,
  itemPath,
  itemTypeMeta,
  localToday,
  maxRangeDays,
  obscuredNotes,
  parsePlaybackFilter,
  playbackCountLabel,
  playbackFileName,
  playbackFilterParams,
  playbackQueryString,
  playbackReportPathFor,
  playbackRequestKey,
  playbackRequestOf,
  playbackRetentionNotice,
  playbackSearchEmptyText,
  presetRange,
  rangeProblem,
  screenLabel,
  screenNotes,
  screensChosenLabel,
  screensProblem,
} from './playbackReport.ts';

const A = '00000000-0000-4000-8000-000000000001';
const B = '00000000-0000-4000-8000-000000000002';
const LOBBY: PlaybackScreenRef = {
  id: A,
  name: 'Lobby',
  deleted: false,
  timeZone: 'Australia/Melbourne',
};

describe('dates', () => {
  it('reads today in the browser zone and counts days on local dates', () => {
    expect(localToday(new Date(2026, 11, 9, 23, 59))).toBe('2026-12-09');
    expect(addDays('2026-12-01', -1)).toBe('2026-11-30');
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('gives each preset its days, both ends counted', () => {
    const today = '2026-12-09';
    expect(presetRange('yesterday', today)).toEqual({ from: '2026-12-08', to: '2026-12-08' });
    expect(presetRange('last7', today)).toEqual({ from: '2026-12-03', to: '2026-12-09' });
    expect(presetRange('last30', today)).toEqual({ from: '2026-11-10', to: '2026-12-09' });
    expect(presetRange('lastMonth', today)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(presetRange('lastMonth', '2026-01-15')).toEqual({
      from: '2025-12-01',
      to: '2025-12-31',
    });
    expect(presetRange('lastMonth', '2024-03-31')).toEqual({
      from: '2024-02-01',
      to: '2024-02-29',
    });
  });
});

describe('playback retention', () => {
  const today = '2027-01-01';

  it('counts today as kept and warns only before the first kept day', () => {
    expect(playbackRetentionNotice(addDays(today, -92), today, 93)).toBeNull();
    expect(playbackRetentionNotice(addDays(today, -93), today, 93)).toBe(
      'TINNOX keeps playback for 93 days. Playback before 1 October 2026 may be missing from this report and its files.',
    );
  });

  it('uses the given number of days for both the date and the words', () => {
    expect(playbackRetentionNotice('2026-12-03', today, 30)).toBeNull();
    expect(playbackRetentionNotice('2026-12-02', today, 30)).toBe(
      'TINNOX keeps playback for 30 days. Playback before 3 December 2026 may be missing from this report and its files.',
    );
  });

  it('says nothing for an unfinished or invalid start date', () => {
    for (const from of ['', '2026-09-', '2026-02-30']) {
      expect(playbackRetentionNotice(from, today, 93)).toBeNull();
    }
  });
});

describe('the range limits (section 7.3)', () => {
  it('allows 93 days for exactly one screen and 31 otherwise', () => {
    expect(maxRangeDays(1)).toBe(93);
    expect(maxRangeDays(0)).toBe(31);
    expect(maxRangeDays(2)).toBe(31);
  });

  it.each([
    ['31 days, all screens', '2026-11-01', '2026-12-01', 0, false],
    ['32 days, all screens', '2026-11-01', '2026-12-02', 0, true],
    ['32 days, two screens', '2026-11-01', '2026-12-02', 2, true],
    ['32 days, one screen', '2026-11-01', '2026-12-02', 1, false],
    ['93 days, one screen', '2026-09-01', '2026-12-02', 1, false],
    ['94 days, one screen', '2026-09-01', '2026-12-03', 1, true],
    ['one day', '2026-12-02', '2026-12-02', 0, false],
  ])('%s: refused is %s, as the contract refuses it', (_name, from, to, screens, refused) => {
    const range = { from, to };
    expect(rangeProblem(range, screens) !== null).toBe(refused);
    const displayId = [A, B, '00000000-0000-4000-8000-000000000003'].slice(0, screens);
    const query = { from, to, ...(screens === 0 ? {} : { displayId }) };
    expect(PlaybackReportQuerySchema.safeParse(query).success).toBe(!refused);
  });

  it('says plainly what is wrong, on the field it belongs to', () => {
    expect(rangeProblem({ from: '', to: '2026-12-02' }, 0)).toEqual({
      field: 'from',
      message: 'A start date is needed.',
    });
    expect(rangeProblem({ from: '2026-12-02', to: '' }, 0)?.field).toBe('to');
    expect(rangeProblem({ from: '2026-12-02', to: '2026-12-01' }, 0)).toEqual({
      field: 'to',
      message: 'The end date is before the start date.',
    });
    expect(rangeProblem({ from: '2026-11-01', to: '2026-12-02' }, 0)?.message).toBe(
      'A report for all screens or several screens can cover up to 31 days. This period is 32 days long. A report for one screen can cover up to 93 days.',
    );
    expect(rangeProblem({ from: '2026-09-01', to: '2026-12-03' }, 1)?.message).toBe(
      'A report for one screen can cover up to 93 days. This period is 94 days long.',
    );
  });

  it('refuses more than 100 screens, and every screen of an organisation of more than 100', () => {
    expect(screensProblem(100, null)).toBeNull();
    expect(screensProblem(101, null)).toBe('A report can cover up to 100 screens. 101 are chosen.');
    expect(screensProblem(0, 100)).toBeNull();
    expect(screensProblem(0, null)).toBeNull();
    expect(screensProblem(0, 1234)).toBe(
      'A report can cover up to 100 screens, and this organisation has 1,234. Choose up to 100 with "Filter screens".',
    );
    // Screens named: the organisation's size does not matter.
    expect(screensProblem(3, 1234)).toBeNull();
    const ids = Array.from(
      { length: 101 },
      (_, index) => `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    );
    const filter = parsePlaybackFilter(
      new URLSearchParams(ids.map((id) => ['screen', id])),
      '2026-12-09',
    );
    // Every id is kept, so the form can say how many, and nothing is asked.
    expect(filter.screenIds).toHaveLength(101);
    expect(playbackRequestOf(filter)).toBeNull();
    expect(playbackRequestOf({ ...filter, screenIds: [] }, 101)).toBeNull();
    expect(playbackRequestOf({ ...filter, screenIds: [] }, 100)).not.toBeNull();
  });

  it('asks nothing while the range is refused', () => {
    const filter = parsePlaybackFilter(
      new URLSearchParams('period=custom&from=2026-09-01&to=2026-12-03'),
      '2026-12-09',
    );
    expect(playbackRequestOf(filter)).toBeNull();
    expect(playbackRequestKey(null)).toBe('');
    const one = { ...filter, screenIds: [A] };
    expect(playbackRequestOf(one)).toBeNull();
    const ninetyThree = { ...one, range: { from: '2026-09-01', to: '2026-12-02' } };
    expect(playbackRequestOf(ninetyThree)).toEqual({
      from: '2026-09-01',
      to: '2026-12-02',
      displayIds: [A],
      groupBy: 'screen_item',
    });
  });
});

describe('the filter in the address', () => {
  const today = '2026-12-09';

  it('defaults to the last 7 days, every screen, by screen and item', () => {
    expect(parsePlaybackFilter(new URLSearchParams(), today)).toEqual({
      period: 'last7',
      range: { from: '2026-12-03', to: '2026-12-09' },
      screenIds: [],
      groupBy: 'screen_item',
    });
  });

  it('reads the dates, the screens once each, and the grouping; ignores the rest', () => {
    const filter = parsePlaybackFilter(
      new URLSearchParams(
        `period=custom&from=2026-11-01&to=2026-11-30&screen=${A}&screen=${A.toUpperCase()}&screen=nope&screen=${B}&group=item`,
      ),
      today,
    );
    expect(filter).toEqual({
      period: 'custom',
      range: { from: '2026-11-01', to: '2026-11-30' },
      screenIds: [A, B],
      groupBy: 'item',
    });
    expect(
      parsePlaybackFilter(new URLSearchParams('period=decade&group=day'), today),
    ).toMatchObject({ period: 'last7', groupBy: 'screen_item' });
  });

  it('writes back only what differs from the defaults, and reads it again the same', () => {
    expect(playbackFilterParams(parsePlaybackFilter(new URLSearchParams(), today)).toString()).toBe(
      '',
    );
    const filter = parsePlaybackFilter(
      new URLSearchParams(`period=custom&from=2026-11-01&to=2026-11-30&screen=${A}&group=item`),
      today,
    );
    const params = playbackFilterParams(filter);
    expect(params.toString()).toBe(
      `period=custom&from=2026-11-01&to=2026-11-30&screen=${A}&group=item`,
    );
    expect(parsePlaybackFilter(params, today)).toEqual(filter);
    expect(playbackReportPathFor(A)).toBe(`/reports/playback?screen=${A}`);
  });

  it('builds the API query as PlaybackReportQuerySchema reads it', () => {
    const query = playbackQueryString(
      { from: '2026-11-01', to: '2026-11-30', displayIds: [A, B] },
      { groupBy: 'item' },
    );
    expect(query).toBe(`from=2026-11-01&to=2026-11-30&displayId=${A}&displayId=${B}&groupBy=item`);
    const params = new URLSearchParams(query);
    const parsed = PlaybackReportQuerySchema.parse({
      from: params.get('from'),
      to: params.get('to'),
      displayId: params.getAll('displayId'),
      groupBy: params.get('groupBy'),
    });
    expect(parsed.displayId).toEqual([A, B]);
    expect(playbackFileName('detail', { from: '2026-11-01', to: '2026-11-30' })).toBe(
      'playback-detail-2026-11-01-to-2026-11-30.csv',
    );
  });
});

describe('figures (decision F: milliseconds in, words out)', () => {
  it.each([
    [0, '0 s'],
    [-5, '0 s'],
    [400, 'under 1 s'],
    [1000, '1 s'],
    [45_000, '45 s'],
    [59_499, '59 s'],
    [59_500, '1 min'],
    [125_000, '2 min 5 s'],
    [720_000, '12 min'],
    [3_599_000, '59 min 59 s'],
    [3_600_000, '1 h'],
    [11_520_000, '3 h 12 min'],
    [11_549_000, '3 h 12 min'],
    [3_600_000 * 1234 + 60_000, '1,234 h 1 min'],
  ])('%d ms reads "%s"', (ms, text) => {
    expect(formatPlaybackTime(ms)).toBe(text);
  });

  it('counts with thousands separators', () => {
    expect(formatCount(0)).toBe('0');
    expect(formatCount(1234567)).toBe('1,234,567');
  });

  it('says the obscured time apart, per cause, and nothing when there is none', () => {
    expect(obscuredNotes({ emergency: 0, slate: 0, hidden: 0 })).toEqual([]);
    expect(obscuredNotes({ emergency: 120_000, slate: 30_000, hidden: 3_600_000 })).toEqual([
      'Also 2 min while an emergency message was showing (not counted).',
      'Also 30 s while a placeholder screen was showing (not counted).',
      'Also 1 h while the browser page was hidden (not counted).',
    ]);
  });

  it('says what an empty search covered, and only the rows shown when the list was cut', () => {
    expect(playbackSearchEmptyText(false)).toBe(
      'Nothing in this list has those words in its item or screen name.',
    );
    expect(playbackSearchEmptyText(true)).toBe(
      'Nothing in this list has those words in its item or screen name. Only the 1,000 rows shown here were searched.',
    );
  });

  it('counts the rows, and the rows a search leaves', () => {
    expect(playbackCountLabel(1, 1, false)).toBe('1 row');
    expect(playbackCountLabel(12, 12, false)).toBe('12 rows');
    expect(playbackCountLabel(3, 1000, true)).toBe('3 of 1,000 rows match');
  });
});

describe('names and times', () => {
  it('marks deleted screens and items, and names a gone app', () => {
    expect(screenLabel(LOBBY)).toBe('Lobby');
    expect(screenLabel({ ...LOBBY, deleted: true })).toBe('Lobby (deleted)');
    const item = { type: 'image' as const, id: B, name: 'Menu', deleted: false };
    expect(itemLabel(item)).toBe('Menu');
    expect(itemPath(item)).toBe(`/media/${B}`);
    expect(itemLabel({ ...item, deleted: true })).toBe('Menu (deleted)');
    expect(itemPath({ ...item, deleted: true })).toBeNull();
    expect(itemLabel({ type: 'app', id: B, name: null, deleted: true })).toBe('Deleted app');
    // A media id that names no media item of the organisation (step 4): never "Deleted app".
    expect(itemLabel({ type: 'image', id: B, name: null, deleted: true })).toBe('Unknown item');
    expect(itemLabel({ type: 'video', id: B, name: null, deleted: true })).toBe('Unknown item');
    expect(itemPath({ type: 'app', id: B, name: 'Clock', deleted: false })).toBe(`/apps/${B}`);
  });

  it('says a web page was counted when shown, never loaded, and links to the Web pages list', () => {
    const web = { type: 'web' as const, id: B, name: 'Sales board', deleted: false };
    expect(itemTypeMeta(web)).toBe('Web page · counted when shown, whatever the page showed');
    expect(itemTypeMeta(web)).not.toMatch(/load/i);
    expect(itemTypeMeta({ type: 'app', id: B, name: 'Clock', deleted: false })).toBe('App');
    expect(itemPath(web)).toBe('/media/web-pages');
    expect(itemPath({ ...web, deleted: true })).toBeNull();
  });

  it('names a web page whose row is gone by its kind, as a gone app is, never "Unknown item"', () => {
    const gone = { type: 'web' as const, id: B, name: null, deleted: true };
    expect(itemLabel(gone)).toBe('Deleted web page');
    expect(itemTypeMeta(gone)).toBe('Web page · counted when shown, whatever the page showed');
    expect(itemPath(gone)).toBeNull();
  });

  it("shows a time in the screen's own zone, with the zone named", () => {
    const iso = '2026-12-08T03:09:41.000Z';
    expect(formatPlayedAt(iso, 'Australia/Melbourne')).toMatch(/8 Dec 2026.*2:09.*pm.*AEDT/i);
    expect(formatPlayedAt(iso, 'Australia/Perth')).toMatch(/8 Dec 2026.*11:09.*am.*AWST/i);
    // An unknown zone falls back to the browser's, still named; a bad time is shown as given.
    expect(formatPlayedAt(iso, 'Mars/Olympus')).toMatch(/2026/);
    expect(formatPlayedAt('not a time', undefined)).toBe('not a time');
  });

  it('names the screens of the filter', () => {
    const known = new Map([[A, LOBBY]]);
    expect(screensChosenLabel([], known)).toBe('All screens');
    expect(screensChosenLabel([A.toUpperCase()], known)).toBe('Lobby');
    expect(screensChosenLabel([B], known)).toBe('1 screen');
    expect(screensChosenLabel([A, B], known)).toBe('2 screens');
  });
});

describe('section 8.2: what is said about each screen', () => {
  it('says what each flag of the response allows, and nothing for a screen with none', () => {
    const notes = screenNotes([
      { display: LOBBY, everReported: true, recordsLost: false, overDailyLimit: false },
      {
        display: { ...LOBBY, id: B, name: 'Foyer' },
        everReported: false,
        recordsLost: true,
        overDailyLimit: true,
      },
    ]);
    expect(notes).toEqual([
      {
        display: { ...LOBBY, id: B, name: 'Foyer' },
        lines: [
          SCREEN_NOTE.neverReported,
          SCREEN_NOTE.neverReportedHint,
          SCREEN_NOTE.recordsLost,
          SCREEN_NOTE.overDailyLimit,
        ],
      },
    ]);
    expect(SCREEN_NOTE.recordsLost).toBe(
      'Some playback for this screen is missing: the player had no connection for too long.',
    );
    expect(SCREEN_NOTE.overDailyLimit).toBe(
      'Some playback for this screen is missing: it logged more than TINNOX keeps for one screen in a day.',
    );
  });
});

describe('section 8.1: grouped by screen, then item', () => {
  it('orders screens by their total time and items by time within each screen', () => {
    const other: PlaybackScreenRef = { ...LOBBY, id: B, name: 'Foyer' };
    const item = (name: string) => ({ type: 'image' as const, id: A, name, deleted: false });
    const make = (display: PlaybackScreenRef, name: string, onScreenMs: number) => ({
      display,
      item: item(name),
      day: null,
      plays: 1,
      onScreenMs,
      obscuredMs: { emergency: 0, slate: 0, hidden: 0 },
      firstEndedAt: '2026-12-08T00:00:00.000Z',
      lastEndedAt: '2026-12-08T00:00:00.000Z',
      uncertainRecords: 0,
    });
    const groups = groupByScreen([
      make(other, 'Foyer big', 1500),
      make(LOBBY, 'Lobby small', 1000),
      make(LOBBY, 'Lobby big', 1200),
    ]);
    expect(groups.map((group) => [group.display.name, group.onScreenMs])).toEqual([
      ['Lobby', 2200],
      ['Foyer', 1500],
    ]);
    expect(groups[0]?.rows.map((row) => row.item?.name)).toEqual(['Lobby big', 'Lobby small']);
  });
});

describe('wording (decision H)', () => {
  /** Every sentence the module holds, from its string constants and tables. */
  const texts = Object.values(words).flatMap((value): string[] => {
    if (typeof value === 'string') return [value];
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      return Object.values(value).filter((entry): entry is string => typeof entry === 'string');
    }
    return [];
  });

  it('never claims more than the player logged', () => {
    expect(texts.length).toBeGreaterThan(15);
    const notice = playbackRetentionNotice('2026-09-30', '2027-01-01', 93);
    assert(notice !== null);
    for (const text of [...texts, notice]) {
      for (const word of PLAYBACK_FORBIDDEN_CLAIMS) expect(text.toLowerCase()).not.toContain(word);
      expect(text).not.toMatch(/\bdisplay/i);
      expect(text).not.toMatch(/\bonline\b/i);
      expect(text).not.toMatch(/\boffline\b/i);
      expect(text).not.toMatch(/\brecords?\b/i);
    }
    expect(words.PLAYBACK_EVIDENCE_TEXT.startsWith('Logged by the player.')).toBe(true);
  });
});

describe('playbackBusyWaitMs: only the busy answer is waited out', () => {
  const error = (message: string, retryAfterMs: number | null, status = 429) =>
    new ApiRequestError({
      status,
      code: 'rate_limited',
      message,
      fromApi: true,
      retryAfterMs,
    });

  it("waits the API's Retry-After, at least a second, for the busy answer", () => {
    expect(words.playbackBusyWaitMs(error(words.PLAYBACK_BUSY_MESSAGE, 2_000))).toBe(2_000);
    expect(words.playbackBusyWaitMs(error(words.PLAYBACK_BUSY_MESSAGE, 0))).toBe(1_000);
  });

  it('shows anything else at once: the rate limits, a long wait, no wait, another error', () => {
    // The per-minute and global limits share the code; their message differs.
    expect(
      words.playbackBusyWaitMs(error('Too many requests. Try again in 1 second.', 1_000)),
    ).toBeNull();
    expect(words.playbackBusyWaitMs(error(words.PLAYBACK_BUSY_MESSAGE, 6_000))).toBeNull();
    expect(words.playbackBusyWaitMs(error(words.PLAYBACK_BUSY_MESSAGE, null))).toBeNull();
    expect(words.playbackBusyWaitMs(error(words.PLAYBACK_BUSY_MESSAGE, 2_000, 503))).toBeNull();
    expect(words.playbackBusyWaitMs(new Error(words.PLAYBACK_BUSY_MESSAGE))).toBeNull();
  });
});
