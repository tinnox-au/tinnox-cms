/**
 * Answers of `GET /api/reports/playback` for the page's tests and the page scans, built to the
 * contract (`PlaybackReportResponseSchema`) and checked against it, so a mocked reply cannot say
 * what the API never could (CMS-16 step 6 is built before the route of step 4).
 */
import {
  PLAYBACK_SUMMARY_MAX_ROWS,
  PlaybackReportResponseSchema,
  type PlaybackGroupBy,
  type PlaybackItemRef,
  type PlaybackReportResponse,
  type PlaybackScreenRef,
  type PlaybackScreenState,
  type PlaybackSummaryRow,
} from '@tinnox/contracts';

export const PID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const LOBBY: PlaybackScreenRef = {
  id: PID(101),
  name: 'Lobby',
  deleted: false,
  timeZone: 'Australia/Melbourne',
};
export const FOYER: PlaybackScreenRef = {
  id: PID(102),
  name: 'Foyer',
  deleted: false,
  timeZone: 'Australia/Perth',
};
export const OLD_SIGN: PlaybackScreenRef = {
  id: PID(103),
  name: 'Old sign',
  deleted: true,
  timeZone: 'Australia/Sydney',
};

export const MENU: PlaybackItemRef = {
  type: 'image',
  id: PID(201),
  name: 'Breakfast menu',
  deleted: false,
};
export const FILM: PlaybackItemRef = {
  type: 'video',
  id: PID(202),
  name: 'Welcome film',
  deleted: false,
};
export const GONE_APP: PlaybackItemRef = { type: 'app', id: PID(203), name: null, deleted: true };

/** A counted row: plays and time on screen, nothing obscured unless asked. */
export function row(change: Partial<PlaybackSummaryRow> = {}): PlaybackSummaryRow {
  return {
    display: LOBBY,
    item: MENU,
    day: null,
    plays: 120,
    onScreenMs: 1_200_000,
    obscuredMs: { emergency: 0, slate: 0, hidden: 0 },
    firstEndedAt: '2026-12-02T23:00:00.000Z',
    lastEndedAt: '2026-12-08T03:09:41.000Z',
    uncertainRecords: 0,
    ...change,
  };
}

export function screenState(
  display: PlaybackScreenRef,
  change: Partial<Omit<PlaybackScreenState, 'display'>> = {},
): PlaybackScreenState {
  return { display, everReported: true, recordsLost: false, overDailyLimit: false, ...change };
}

/** A report checked against the contract: a fixture that breaks it fails the test that uses it. */
export function report(change: Partial<PlaybackReportResponse> = {}): PlaybackReportResponse {
  const value: PlaybackReportResponse = {
    from: '2026-12-02',
    to: '2026-12-08',
    groupBy: 'screen_item' satisfies PlaybackGroupBy,
    rows: [
      row(),
      row({
        item: FILM,
        plays: 40,
        onScreenMs: 600_000,
        obscuredMs: { emergency: 720_000, slate: 0, hidden: 0 },
      }),
      row({ display: OLD_SIGN, item: GONE_APP, plays: 3, onScreenMs: 45_000, uncertainRecords: 2 }),
    ],
    more: false,
    screens: [screenState(LOBBY), screenState(OLD_SIGN)],
    ...change,
  };
  return PlaybackReportResponseSchema.parse(value);
}

/** A full page of rows with `more` set: the list is cut at 1 000. */
export function fullReport(): PlaybackReportResponse {
  const rows = Array.from({ length: PLAYBACK_SUMMARY_MAX_ROWS }, (_, index) =>
    row({
      item: {
        type: 'image',
        id: PID(10_000 + index),
        name: `Slide ${String(index + 1)}`,
        deleted: false,
      },
      onScreenMs: 2_000_000 - index * 1000,
    }),
  );
  return report({ rows, more: true });
}
