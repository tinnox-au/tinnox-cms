/**
 * Emergency message fixtures for the component tests and the accessibility scans, valid by the
 * contract (`EmergencyDetailSchema` holds that the rows agree with the counts). They stand in for
 * the operator routes of build step 3, which do not exist yet.
 */
import {
  EmergencyDetailSchema,
  EmergencyListResponseSchema,
  type EmergencyDetail,
  type EmergencyListResponse,
  type EmergencyScreenRow,
  type EmergencySummary,
} from '@tinnox/contracts';

export const MESSAGE_ID = '0e0e0e0e-0000-4000-8000-000000000001';
export const ENDED_ID = '0e0e0e0e-0000-4000-8000-000000000002';
export const SENDER = { id: '0e0e0e0e-0000-4000-8000-0000000000aa', displayName: 'Alex Admin' };
const T = '2026-12-06T03:00:00.000Z';
/** Far ahead, so a fixture message stays active whatever day a test runs. */
const LATER = '2026-12-07T02:00:00.000Z';

const screenId = (n: number) => `0e0e0e0e-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`;

/** One row of each status an active message can have, then more as needed. */
export const ACTIVE_ROWS: readonly EmergencyScreenRow[] = [
  {
    display: { id: screenId(1), name: 'Lobby' },
    status: 'showing',
    firstReportedAt: T,
    lastReportAt: T,
  },
  {
    display: { id: screenId(2), name: 'Reception' },
    status: 'waiting',
    firstReportedAt: null,
    lastReportAt: T,
  },
  {
    display: { id: screenId(3), name: 'Car park' },
    status: 'not_reporting',
    firstReportedAt: null,
    lastReportAt: '2026-12-06T01:00:00.000Z',
  },
  {
    display: { id: screenId(4), name: 'Foyer' },
    status: 'player_too_old',
    firstReportedAt: null,
    lastReportAt: T,
  },
  {
    display: { id: screenId(5), name: 'Loading dock' },
    status: 'no_player',
    firstReportedAt: null,
    lastReportAt: null,
  },
];

export function summary(change: Partial<EmergencySummary> = {}): EmergencySummary {
  return {
    id: MESSAGE_ID,
    severity: 'emergency',
    content: { type: 'text', heading: 'Evacuate the building', body: 'Use the nearest exit.' },
    scope: 'all',
    status: 'active',
    createdAt: T,
    createdBy: SENDER,
    expiresAt: LATER,
    clearedAt: null,
    clearedBy: null,
    screenCount: ACTIVE_ROWS.length,
    showingCount: 1,
    reportedCount: 1,
    ...change,
  };
}

export const ENDED: EmergencySummary = summary({
  id: ENDED_ID,
  severity: 'warning',
  content: { type: 'text', heading: 'Lift out of order', body: '' },
  scope: 'screens',
  status: 'cleared',
  expiresAt: '2026-12-06T04:00:00.000Z',
  clearedAt: '2026-12-06T03:30:00.000Z',
  clearedBy: SENDER,
  screenCount: 2,
  showingCount: 0,
  reportedCount: 2,
});

export function detail(message: EmergencySummary = summary()): EmergencyDetail {
  const rows =
    message.status === 'active'
      ? ACTIVE_ROWS
      : ACTIVE_ROWS.slice(0, message.screenCount).map((row) => ({
          ...row,
          status: 'ended' as const,
        }));
  return EmergencyDetailSchema.parse({ message, screens: rows });
}

export function list(
  active: readonly EmergencySummary[] = [summary()],
  recent: readonly EmergencySummary[] = [ENDED],
): EmergencyListResponse {
  return EmergencyListResponseSchema.parse({ active, recent });
}

export const NO_MESSAGES: EmergencyListResponse = { active: [], recent: [] };
