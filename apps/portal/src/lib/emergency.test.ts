import {
  EMERGENCY_BODY_MAX_LENGTH,
  EMERGENCY_HEADING_MAX_LENGTH,
  EMERGENCY_SCREEN_STATUSES,
  type EmergencySummary,
} from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { ApiRequestError } from '../api/client.ts';
import {
  bodyProblem,
  EMERGENCY_LIMIT_NOTES,
  EMPTY_DRAFT,
  emergencyLimitOf,
  emergencyLimitProblem,
  endsAtLabel,
  headingProblem,
  keyForTrigger,
  lengthCount,
  namesPreview,
  reportedLine,
  retryAfterLabel,
  SCREEN_STATUS_WORDS,
  showOnLabel,
  targetProblem,
  triggerRefusalOf,
  triggerRequestOf,
} from './emergency.ts';

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const message = (change: Partial<EmergencySummary>): EmergencySummary => ({
  id: ID(1),
  severity: 'warning',
  content: { type: 'text', heading: 'Lift closed', body: '' },
  scope: 'all',
  status: 'active',
  createdAt: '2026-12-06T03:00:00.000Z',
  createdBy: null,
  expiresAt: '2026-12-06T04:00:00.000Z',
  clearedAt: null,
  clearedBy: null,
  screenCount: 12,
  showingCount: 10,
  reportedCount: 11,
  ...change,
});

const apiError = (status: number, code: 'rate_limited' | 'not_found' | 'bad_request') =>
  new ApiRequestError({ status, code, message: 'No.', fromApi: true, retryAfterMs: 125_000 });

describe('the panel checks against the contract', () => {
  it('counts as the contract counts and words the live limit', () => {
    expect(lengthCount('Fire', EMERGENCY_HEADING_MAX_LENGTH)).toBe('4 of 60 characters');
  });

  it('needs a heading of at most 60 characters, with something to see', () => {
    expect(headingProblem('   ')).toBe('Enter a heading.');
    expect(headingProblem('x'.repeat(EMERGENCY_HEADING_MAX_LENGTH))).toBeNull();
    expect(headingProblem('x'.repeat(EMERGENCY_HEADING_MAX_LENGTH + 1))).toMatch(/Shorten/);
    // Only invisible characters: the contract refuses it, and so does the panel.
    expect(headingProblem('​')).not.toBeNull();
  });

  it('allows an empty message, at most 280 characters and two line breaks', () => {
    expect(bodyProblem('')).toBeNull();
    expect(bodyProblem('a\nb\nc')).toBeNull();
    expect(bodyProblem('a\nb\nc\nd')).toMatch(/at most 2 line breaks/);
    expect(bodyProblem('x'.repeat(EMERGENCY_BODY_MAX_LENGTH + 1))).toMatch(/Shorten/);
  });

  it('needs a chosen screen unless the message goes to all', () => {
    expect(targetProblem(EMPTY_DRAFT)).toBeNull();
    expect(targetProblem({ ...EMPTY_DRAFT, scope: 'screens' })).toBe('Choose at least one screen.');
    expect(targetProblem({ ...EMPTY_DRAFT, scope: 'screens', displayIds: [ID(2)] })).toBeNull();
  });

  it('builds the request the contract accepts, or none', () => {
    expect(triggerRequestOf(EMPTY_DRAFT)).toBeNull();
    expect(
      triggerRequestOf({
        ...EMPTY_DRAFT,
        heading: ' Evacuate ',
        scope: 'screens',
        displayIds: [ID(2)],
        durationMinutes: 15,
      }),
    ).toEqual({
      severity: 'emergency',
      content: { type: 'text', heading: 'Evacuate', body: '' },
      durationMinutes: 15,
      target: { scope: 'screens', displayIds: [ID(2)] },
    });
  });
});

describe('the confirmation', () => {
  it('names the number of screens on its button', () => {
    expect(showOnLabel(12)).toBe('Show on 12 screens');
    expect(showOnLabel(1)).toBe('Show on 1 screen');
  });

  it('names up to five screens, then how many more', () => {
    expect(namesPreview(['A'])).toBe('A');
    expect(namesPreview(['A', 'B', 'C'])).toBe('A, B and C');
    expect(namesPreview(['A', 'B', 'C', 'D', 'E', 'F', 'G'])).toBe('A, B, C, D, E and 2 more');
  });

  it('says when it ends, with the day when it is not today', () => {
    const now = Date.parse('2026-12-06T03:00:00.000Z');
    expect(endsAtLabel('2026-12-06T04:30:00.000Z', now, 'UTC')).toBe('04:30');
    expect(endsAtLabel('2026-12-07T02:00:00.000Z', now, 'UTC')).toMatch(/7 Dec.*02:00/);
  });
});

describe('the words of what players reported', () => {
  it('says "reported showing", never that a screen showed or received it', () => {
    expect(reportedLine(message({}))).toBe('Reported showing on 10 of 12 screens');
    const ended = message({ status: 'expired', showingCount: 0 });
    expect(reportedLine(ended)).toBe('Players reported showing it on 11 screens');
    expect(reportedLine({ ...ended, reportedCount: 0 })).toBe('No player reported showing it');
    for (const status of EMERGENCY_SCREEN_STATUSES) {
      const { label, detail } = SCREEN_STATUS_WORDS[status];
      expect(`${label} ${detail}`).not.toMatch(
        /\b(delivered|displayed|received|online|offline)\b/i,
      );
    }
    expect(SCREEN_STATUS_WORDS.player_too_old.label).toBe('Player too old');
    expect(SCREEN_STATUS_WORDS.showing.label).toBe('Reported showing');
  });
});

describe('refusals and the Idempotency-Key', () => {
  it('tells the hourly limit and a deleted screen from other refusals', () => {
    expect(triggerRefusalOf(apiError(429, 'rate_limited'), 'all')).toBe('hourly_limit');
    expect(triggerRefusalOf(apiError(404, 'not_found'), 'screens')).toBe('screen_gone');
    expect(triggerRefusalOf(apiError(404, 'not_found'), 'all')).toBeNull();
    expect(triggerRefusalOf(apiError(400, 'bad_request'), 'screens')).toBeNull();
    expect(triggerRefusalOf(new Error('x'), 'all')).toBeNull();
    expect(retryAfterLabel(apiError(429, 'rate_limited'))).toBe('Try again in about 3 minutes.');
  });

  it('repeats the key only for the same request after a lost answer', () => {
    const request = triggerRequestOf({ ...EMPTY_DRAFT, heading: 'Fire' });
    if (request === null) throw new Error('fixture');
    let n = 0;
    const fresh = () => `k${String((n += 1))}`;
    const sent = { key: 'k0', request: JSON.stringify(request), unknown: true };
    expect(keyForTrigger(sent, request, fresh)).toBe('k0');
    expect(keyForTrigger({ ...sent, unknown: false }, request, fresh)).toBe('k1');
    expect(keyForTrigger(sent, { ...request, durationMinutes: 15 }, fresh)).toBe('k2');
    expect(keyForTrigger(null, request, fresh)).toBe('k3');
  });
});

describe("the licence's limits in the send panel (shared decision 5, parked screens section 3.12)", () => {
  it('limits a read-only organisation, and an active one only for a chosen parked screen', () => {
    expect(emergencyLimitOf(false, false)).toBe('read_only');
    expect(emergencyLimitOf(false, true)).toBe('read_only');
    expect(emergencyLimitOf(true, true)).toBe('parked');
    expect(emergencyLimitOf(true, false)).toBeNull();
  });

  it('says the limit, and what to choose when the draft does not fit it', () => {
    expect(EMERGENCY_LIMIT_NOTES).toEqual({
      read_only:
        'This organisation is read-only, so only an Emergency message of up to 60 minutes may be sent, at most 3 in 24 hours.',
      parked:
        'This message reaches a parked screen, and a parked screen shows only Emergency messages of up to 60 minutes, at most 3 in 24 hours.',
    });
    const fits = { severity: 'emergency', durationMinutes: 60 } as const;
    expect(emergencyLimitProblem('parked', fits)).toBeNull();
    expect(emergencyLimitProblem(null, { severity: 'notice', durationMinutes: 1440 })).toBeNull();
    expect(emergencyLimitProblem('parked', { ...fits, severity: 'warning' })).toBe(
      'Choose Emergency and 60 minutes or less, or send it only to screens that are not parked.',
    );
    expect(emergencyLimitProblem('read_only', { ...fits, durationMinutes: 240 })).toBe(
      'Choose Emergency and 60 minutes or less.',
    );
    // The panel's default fits: an Emergency of 60 minutes.
    expect(emergencyLimitProblem('read_only', EMPTY_DRAFT)).toBeNull();
  });
});
