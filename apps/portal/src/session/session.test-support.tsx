import {
  DEFAULT_LIMITS,
  LICENCE_SUMMARY_MAX,
  type LicenceSummary,
  type LicenceSummaryItem,
  type Role,
} from '@tinnox/contracts';
import { permissionsOf } from '@tinnox/domain';
import { useMemo, type ReactNode } from 'react';
import { AuthenticatedProvider, type AuthenticatedSession } from './AuthenticatedSession.tsx';

/** The membership id of every test session. */
export const TEST_MEMBERSHIP_ID = '99999999-9999-4999-8999-999999999999';
const TEST_ORG_ID = '88888888-8888-4888-8888-888888888888';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The licence of every test session unless a test gives another: active, ten screens, none in
 * use, until the end of 30 June 2036 in Sydney (2036-06-30T14:00Z is midnight there, AEST), as
 * the seed licenses its organisations. The banner compares the end with the real clock, so it is
 * dated far ahead: no test that renders the application sees an ending-soon banner it does not
 * ask for (a test in lib/licence.test.ts fails a year before that could start).
 */
export const ACTIVE_LICENCE: LicenceSummary = {
  state: 'active',
  trial: false,
  screens: { limit: 10, inUse: 0, drop: null },
  activeUntil: '2036-06-30T14:00:00.000Z',
  lockedSince: null,
  paidUntil: null,
  payInvoice: null,
  holdFrom: null,
  held: false,
  licences: [
    {
      number: 'TNX-7K3M-9QWZ',
      kind: 'licence',
      plan: 'essential',
      screens: 10,
      startsAt: '2026-06-30T14:00:00.000Z',
      endsAt: '2036-06-30T14:00:00.000Z',
      status: 'current',
    },
  ],
};

/** A try-out: no licence has counted. The API lists none (or only upcoming or void ones). */
export const TRYOUT_LICENCE: LicenceSummary = {
  state: 'tryout',
  trial: false,
  screens: { limit: 0, inUse: 0, drop: null },
  activeUntil: null,
  lockedSince: null,
  paidUntil: null,
  payInvoice: null,
  holdFrom: null,
  held: false,
  licences: [],
};

/**
 * Locked: the last licence ended at 2028-06-30T14:00Z, the first instant of 1 July 2028 in
 * Sydney, so its last day was 30 June 2028 (the spec's example). Three screens still connected.
 */
export const LOCKED_LICENCE: LicenceSummary = {
  state: 'locked',
  trial: false,
  screens: { limit: 0, inUse: 3, drop: null },
  activeUntil: null,
  lockedSince: '2028-06-30T14:00:00.000Z',
  paidUntil: null,
  payInvoice: null,
  holdFrom: null,
  held: false,
  licences: [
    {
      number: 'TNX-7K3M-9QWZ',
      kind: 'licence',
      plan: 'professional',
      screens: 120,
      startsAt: '2027-06-30T14:00:00.000Z',
      endsAt: '2028-06-30T14:00:00.000Z',
      status: 'ended',
    },
    {
      number: 'TNX-2B4C-6D8E',
      kind: 'licence',
      plan: 'custom',
      screens: 20,
      startsAt: '2027-03-31T13:00:00.000Z',
      endsAt: '2027-03-31T13:00:00.000Z',
      status: 'void',
    },
  ],
};

/**
 * Active, a yearly licence ending within the 60 days of the banner: its last day is 30 June 2028
 * in Sydney, and the test clock should stand before it (`ENDING_SOON_NOW`).
 */
export const ENDING_SOON_LICENCE: LicenceSummary = {
  ...LOCKED_LICENCE,
  state: 'active',
  trial: false,
  screens: { limit: 120, inUse: 37, drop: null },
  activeUntil: '2028-06-30T14:00:00.000Z',
  lockedSince: null,
  holdFrom: null,
  held: false,
  licences: [
    { ...(LOCKED_LICENCE.licences[0] as LicenceSummaryItem), status: 'current' },
    ...LOCKED_LICENCE.licences.slice(1),
  ],
};

/** Thirty days before ENDING_SOON_LICENCE ends: inside the banner’s 60 days of yearly cover. */
export const ENDING_SOON_NOW = Date.parse('2028-06-30T14:00:00.000Z') - 30 * DAY_MS;

/**
 * ENDING_SOON_LICENCE as seen from the real clock, for a test that cannot set it (a scan of the
 * whole application): it locks 30 days from `now`.
 */
export function endingSoonFrom(now: number): LicenceSummary {
  const until = new Date(now + 30 * DAY_MS).toISOString();
  return {
    ...ENDING_SOON_LICENCE,
    activeUntil: until,
    licences: [
      { ...(ENDING_SOON_LICENCE.licences[0] as LicenceSummaryItem), endsAt: until },
      ...ENDING_SOON_LICENCE.licences.slice(1),
    ],
  };
}

/**
 * `licence` with a licence on file that has not started (staff granted it with --from): by
 * default its first day is 15 July 2028 in Sydney (2028-07-14T14:00Z), after the last day of
 * LOCKED_LICENCE and ENDING_SOON_LICENCE.
 */
export function withUpcoming(
  licence: LicenceSummary,
  startsAt = '2028-07-14T14:00:00.000Z',
): LicenceSummary {
  const starts = Date.parse(startsAt);
  return {
    ...licence,
    licences: [
      {
        number: `TNX-3C5D-7E${String(licence.licences.length).padStart(2, '0')}`,
        kind: 'licence',
        plan: 'professional',
        screens: 120,
        startsAt,
        endsAt: new Date(starts + 365 * DAY_MS).toISOString(),
        status: 'upcoming',
      },
      ...licence.licences,
    ],
  };
}

/** A try-out whose first licence is on file and starts on 15 July 2028 (org-create --from). */
export const BOOKED_TRYOUT_LICENCE: LicenceSummary = withUpcoming(TRYOUT_LICENCE);

/**
 * A 30-day trial of 3 screens (docs/licence-trials-design.md), the only licence that counts: it
 * started at 14:00 on 31 May 2028 in Sydney and its last day is 30 June 2028, as
 * ENDING_SOON_LICENCE's, so ENDING_SOON_NOW stands inside it. Two screens connected.
 */
export const TRIAL_LICENCE: LicenceSummary = {
  state: 'active',
  trial: true,
  screens: { limit: 3, inUse: 2, drop: null },
  activeUntil: '2028-06-30T14:00:00.000Z',
  lockedSince: null,
  paidUntil: null,
  payInvoice: null,
  holdFrom: null,
  held: false,
  licences: [
    {
      number: 'TNX-TR1A-3D0K',
      kind: 'trial',
      plan: 'professional',
      screens: 3,
      startsAt: '2028-05-31T04:00:00.000Z',
      endsAt: '2028-06-30T14:00:00.000Z',
      status: 'current',
    },
  ],
};

/** TRIAL_LICENCE after its last day, with nothing after it: locked after a trial alone. */
export const TRIAL_ENDED_LICENCE: LicenceSummary = {
  ...TRIAL_LICENCE,
  state: 'locked',
  screens: { limit: 0, inUse: 2, drop: null },
  activeUntil: null,
  lockedSince: '2028-06-30T14:00:00.000Z',
  holdFrom: null,
  held: false,
  licences: [{ ...(TRIAL_LICENCE.licences[0] as LicenceSummaryItem), status: 'ended' }],
};

/**
 * LOCKED_LICENCE once its `ended` e-mail was handed over (docs/licence-email-phase-design.md
 * section 6.1): screens hold from 05:00 on 1 August 2028 in Sydney (2028-07-31T19:00Z, AEST).
 */
export const WARNED_LICENCE: LicenceSummary = {
  ...LOCKED_LICENCE,
  holdFrom: '2028-07-31T19:00:00.000Z',
  held: false,
};

/** WARNED_LICENCE past its hold day: every screen with something published is held. */
export const HELD_LICENCE: LicenceSummary = { ...WARNED_LICENCE, held: true };

/** The same two after a trial alone. */
export const TRIAL_WARNED_LICENCE: LicenceSummary = {
  ...TRIAL_ENDED_LICENCE,
  holdFrom: WARNED_LICENCE.holdFrom,
  held: false,
};
export const TRIAL_HELD_LICENCE: LicenceSummary = { ...TRIAL_WARNED_LICENCE, held: true };

/** Active and over its limit (a licence ended while more screens were connected; spec 9). */
export const OVER_LIMIT_LICENCE: LicenceSummary = {
  ...ACTIVE_LICENCE,
  screens: { limit: 20, inUse: 37, drop: null },
};

/** 25 screens on 25 licences, with a drop to 20 announced for 3 March 2027 (Sydney). */
export const COMING_LICENCE: LicenceSummary = {
  ...ACTIVE_LICENCE,
  screens: { limit: 25, inUse: 25, drop: { at: '2027-03-02T13:00:00.000Z', limit: 20 } },
};

/** The most licences the session lists (LICENCE_SUMMARY_MAX), all ended but the newest. */
export const CAPPED_LICENCE: LicenceSummary = {
  ...ACTIVE_LICENCE,
  licences: Array.from({ length: LICENCE_SUMMARY_MAX }, (_, index): LicenceSummaryItem => {
    return {
      number: `TNX-AAAA-AA${String(index).padStart(2, '0')}`,
      kind: 'licence',
      plan: 'essential',
      screens: 1,
      startsAt: '2020-06-30T14:00:00.000Z',
      endsAt: index === 0 ? '2036-06-30T14:00:00.000Z' : '2021-06-30T14:00:00.000Z',
      status: index === 0 ? 'current' : 'ended',
    };
  }),
};

/** A signed-in session for `role`, with that role's keys; `overrides` replaces top-level fields. */
export function sessionFor(
  role: Role,
  overrides: Partial<AuthenticatedSession> = {},
): AuthenticatedSession {
  return {
    authenticated: true,
    user: {
      membershipId: TEST_MEMBERSHIP_ID,
      displayName: 'Test person',
      role,
      permissions: permissionsOf(role),
    },
    organization: { id: TEST_ORG_ID, name: 'Test organisation' },
    csrfToken: 'csrf-token-test-aaaaaaaaaaaa',
    // Far away: the notice before the session's end stays off (SessionEndNotice).
    expiresAt: '2099-01-01T00:00:00.000Z',
    limits: DEFAULT_LIMITS,
    features: {
      webPages: false,
      wayfinding: false,
      directory: true,
      manifestV8: true,
      manifestV9: false,
    },
    licence: ACTIVE_LICENCE,
    ...overrides,
  };
}

/**
 * Renders `children` signed in as `role`, with an active licence unless `licence` says otherwise.
 * Every component test of a gated component uses it.
 */
export function WithSession({
  role,
  licence = ACTIVE_LICENCE,
  children,
}: {
  readonly role: Role;
  readonly licence?: LicenceSummary;
  readonly children: ReactNode;
}) {
  const session = useMemo(() => sessionFor(role, { licence }), [role, licence]);
  return <AuthenticatedProvider session={session}>{children}</AuthenticatedProvider>;
}
