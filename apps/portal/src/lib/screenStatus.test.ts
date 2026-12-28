import { DELIVERY_SUMMARIES, PUSH_STATES, type DeliveryStatusView } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import {
  SCREEN_STATUS_KINDS,
  SCREEN_STATUS_LABELS,
  screenStatus,
  screenStatusGroup,
  screenStatusKindOf,
  screenStatusTone,
} from './screenStatus.ts';
import {
  isParkedPlanRow,
  PARKED_TEXT,
  presentPushRow,
  presentPushState,
  PUSH_STATE_PRESENTATIONS,
  pushIssueText,
} from './screenStatusPush.ts';

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T = '2026-11-14T03:00:00.000Z';

function view(change: Partial<DeliveryStatusView> = {}): DeliveryStatusView {
  return {
    displayId: ID(1),
    paired: true,
    registrationId: ID(2),
    desired: { publicationId: ID(3), publishedAt: T },
    downloaded: { publicationId: ID(3) },
    active: { publicationId: ID(3), itemIndex: 0 },
    playerState: 'playing',
    staging: null,
    lastHeartbeatAt: '2026-11-14T03:09:50.000Z',
    stale: false,
    staleAfterSeconds: 60,
    errors: [],
    summary: 'in_sync',
    parked: false,
    parkedFrom: null,
    holdFrom: null,
    playerSoftware: null,
    reportedSound: null,
    asOf: '2026-11-14T03:10:00.000Z',
    ...change,
  };
}

/** Every combination the API could send, sensible or not. */
function everyView(): DeliveryStatusView[] {
  const views: DeliveryStatusView[] = [];
  for (const summary of DELIVERY_SUMMARIES) {
    for (const stale of [true, false]) {
      for (const paired of [true, false]) {
        for (const lastHeartbeatAt of ['2026-11-14T03:09:50.000Z', null]) {
          views.push(
            view({
              summary,
              stale,
              paired,
              registrationId: paired ? ID(2) : null,
              lastHeartbeatAt,
            }),
          );
        }
      }
    }
  }
  return views;
}

function everyText(status: ReturnType<typeof screenStatus>): string {
  return `${status.label} ${status.detail} ${status.explanation} ${status.lastReportText}`;
}

describe('screen status', () => {
  it('uses the approved wording for each summary of the API', () => {
    const labels = Object.fromEntries(
      DELIVERY_SUMMARIES.map((summary) => [
        summary,
        screenStatus(view({ summary, stale: summary === 'stale' }), 0).label,
      ]),
    );
    expect(labels).toEqual({
      held: 'Holding screen',
      unpaired: 'Not paired',
      nothing_published: 'Nothing pushed',
      awaiting_player: 'Waiting for player',
      stale: 'Not reporting',
      updating: 'Updating',
      error: 'Error',
      standing_by: 'Standing by',
      in_sync: 'In sync',
    });
  });

  it('shows the healthy tone only for in_sync that is paired and not stale', () => {
    const healthy = screenStatus(view(), 0);
    expect(healthy.tone).toBe('ok');
    expect(healthy.kind).toBe('in_sync');
    for (const candidate of everyView()) {
      const status = screenStatus(candidate, 0);
      const mayBeHealthy = candidate.summary === 'in_sync' && candidate.paired && !candidate.stale;
      expect(status.tone === 'ok').toBe(mayBeHealthy);
    }
  });

  it('never presents contradictory in_sync data as healthy or as in sync', () => {
    const stale = screenStatus(view({ stale: true }), 0);
    expect(stale.tone).toBe('warn');
    expect(stale.label).toBe('Not reporting');
    expect(stale.explanation).toContain('unverified');

    const unpaired = screenStatus(view({ paired: false, registrationId: null }), 0);
    expect(unpaired.tone).toBe('warn');
    expect(unpaired.label).toBe('Not paired');
    expect(unpaired.explanation).toContain('unverified');
  });

  it('never uses a banned word, and never calls the object a display', () => {
    for (const candidate of everyView()) {
      const text = everyText(screenStatus(candidate, 0)).toLowerCase();
      expect(text).not.toContain('online');
      expect(text).not.toContain('offline');
      expect(text).not.toContain('display');
    }
    for (const label of Object.values(SCREEN_STATUS_LABELS)) {
      expect(label.toLowerCase()).not.toMatch(/online|offline|display/);
    }
  });

  it('shows only labels from the approved set', () => {
    const approved = new Set(Object.values(SCREEN_STATUS_LABELS));
    expect(approved).toEqual(
      new Set([
        'In sync',
        'Standing by',
        'Updating',
        'Not reporting',
        'Error',
        'Holding screen',
        'Waiting for player',
        'Nothing pushed',
        'Not paired',
      ]),
    );
    for (const candidate of everyView()) {
      expect(approved.has(screenStatus(candidate, 0).label)).toBe(true);
    }
  });

  it('takes the stale flag from the API and never derives it from the age of a report', () => {
    const old = screenStatus(view({ lastHeartbeatAt: '2026-11-13T03:00:00.000Z' }), 0);
    expect(old.stale).toBe(false);
    expect(old.reportBadge).toBe('none');
    expect(old.kind).toBe('in_sync');
    expect(old.tone).toBe('ok');

    const flagged = screenStatus(view({ summary: 'stale', stale: true }), 0);
    expect(flagged.stale).toBe(true);
    expect(flagged.reportBadge).toBe('stale');
    expect(flagged.kind).toBe('not_reporting');

    // A long time since the fetch does not change the kind either.
    expect(screenStatus(view(), 3_600_000).kind).toBe('in_sync');
  });

  it('always says when the player last reported', () => {
    expect(screenStatus(view(), 0).detail).toBe('Last report 10 seconds ago');
    expect(screenStatus(view(), 5_000).detail).toBe('Last report 15 seconds ago');
    expect(screenStatus(view(), 5_000).lastReportAgeSeconds).toBe(15);
    expect(screenStatus(view({ asOf: '2026-11-14T03:09:51.000Z' }), 0).detail).toBe(
      'Last report just now',
    );
    // A workstation clock that runs backwards cannot make a report younger.
    expect(screenStatus(view(), -60_000).lastReportAgeSeconds).toBe(10);
    for (const candidate of everyView()) {
      expect(screenStatus(candidate, 0).detail).not.toBe('');
    }
  });

  it('distinguishes no report at all from an old report', () => {
    const none = screenStatus(
      view({ summary: 'awaiting_player', stale: true, lastHeartbeatAt: null }),
      0,
    );
    expect(none.detail).toBe('No report received');
    expect(none.lastReportAgeSeconds).toBeNull();
    expect(none.reportBadge).toBe('no_report');
    expect(none.label).toBe('Waiting for player');
  });

  it('says so when the time of the last report cannot be read', () => {
    const odd = screenStatus(view({ lastHeartbeatAt: 'not a time' }), 0);
    expect(odd.detail).toBe('Last report at an unknown time');
    expect(odd.lastReportAgeSeconds).toBeNull();
  });

  it('passes the summary through unchanged for data attributes', () => {
    for (const summary of DELIVERY_SUMMARIES) {
      expect(screenStatus(view({ summary }), 0).summary).toBe(summary);
    }
  });

  it('gives an error the danger tone and nothing else', () => {
    for (const candidate of everyView()) {
      const status = screenStatus(candidate, 0);
      expect(status.tone === 'danger').toBe(candidate.summary === 'error');
    }
  });

  it('shows standing_by as Standing by, neutral, counted with in sync', () => {
    const status = screenStatus(view({ summary: 'standing_by' }), 0);
    expect(status.label).toBe('Standing by');
    expect(status.tone).toBe('neutral');
    expect(status.explanation).toBe('Has the latest push; nothing in it is due to show right now.');
    expect(screenStatusGroup(status.kind)).toBe('in_sync');
  });

  it('states why an unpaired screen gets nothing, without telling every role to pair it', () => {
    const status = screenStatus(
      view({ summary: 'unpaired', paired: false, registrationId: null, stale: true }),
      0,
    );
    expect(status.kind).toBe('not_paired');
    expect(status.explanation).toBe(
      'No player holds a credential for this screen, so it receives no content.',
    );
  });

  it('maps every summary to a kind, a tone and a counter group', () => {
    const kinds = new Set(DELIVERY_SUMMARIES.map(screenStatusKindOf));
    expect(kinds).toEqual(new Set(SCREEN_STATUS_KINDS));
    expect(screenStatusTone('in_sync')).toBe('ok');
    for (const kind of SCREEN_STATUS_KINDS) {
      if (kind !== 'in_sync') expect(screenStatusTone(kind)).not.toBe('ok');
    }
    expect(SCREEN_STATUS_KINDS.map(screenStatusGroup)).toEqual([
      'in_sync',
      'in_sync',
      'pending',
      'attention',
      'attention',
      'attention',
      'pending',
      'pending',
      'not_paired',
    ]);
  });
});

describe('push state wording', () => {
  it('has a label and a sentence for every state of the contract', () => {
    expect(PUSH_STATE_PRESENTATIONS.map((p) => [p.state, p.label, p.tone])).toEqual([
      ['nothing_assigned', 'Nothing assigned', 'neutral'],
      ['never_pushed', 'Not pushed yet', 'warn'],
      ['changes', 'Changes waiting', 'warn'],
      ['up_to_date', 'Up to date', 'neutral'],
      ['blocked', 'Blocked', 'danger'],
    ]);
    for (const state of PUSH_STATES) {
      expect(presentPushState(state).detail.endsWith('.')).toBe(true);
    }
  });

  it('speaks of content, because a screen has a playlist, a schedule or a layout', () => {
    expect(presentPushState('nothing_assigned').detail).toBe(
      'No playlist, schedule or layout is assigned to this screen, so there is nothing to push.',
    );
    expect(presentPushState('never_pushed').detail).toBe(
      'Content is assigned, but nothing has been pushed to this screen yet.',
    );
    expect(presentPushState('blocked').detail).toBe(
      'The assigned content cannot be pushed to this screen until its problems are fixed.',
    );
  });

  it('never borrows the healthy tone, which belongs to a player that reports in sync', () => {
    for (const state of PUSH_STATES) expect(presentPushState(state).tone).not.toBe('ok');
  });

  it('never uses a banned word, and never calls the object a display', () => {
    for (const state of PUSH_STATES) {
      const p = presentPushState(state);
      expect(`${p.label} ${p.detail}`.toLowerCase()).not.toMatch(/online|offline|display/);
    }
  });
});

describe('a parked screen in the push plan (docs/licence-parked-screens-design.md section 3.9)', () => {
  const PARKED = {
    path: 'playlist',
    message: 'This screen is parked.',
    code: 'screen_parked',
  } as const;
  const EMPTY = {
    path: 'playlist',
    message: 'The playlist has no items.',
    code: 'playlist_empty',
  } as const;

  it('is a blocked row whose only issues are screen_parked', () => {
    expect(isParkedPlanRow({ state: 'blocked', issues: [PARKED] })).toBe(true);
    expect(isParkedPlanRow({ state: 'blocked', issues: [PARKED, PARKED] })).toBe(true);
    // Content with problems of its own stays blocked: there is something to fix.
    expect(isParkedPlanRow({ state: 'blocked', issues: [PARKED, EMPTY] })).toBe(false);
    expect(isParkedPlanRow({ state: 'blocked', issues: [EMPTY] })).toBe(false);
    expect(isParkedPlanRow({ state: 'blocked', issues: [] })).toBe(false);
    for (const state of PUSH_STATES.filter((s) => s !== 'blocked')) {
      expect(isParkedPlanRow({ state, issues: [PARKED] })).toBe(false);
    }
  });

  it('reads "Parked" in the warning tone, never "Blocked" and never "fix"', () => {
    const p = presentPushRow({ state: 'blocked', issues: [PARKED] });
    expect([p.state, p.label, p.tone]).toEqual(['blocked', 'Parked', 'warn']);
    // Not the badge's sentence, which the screen page shows beside the push state already.
    expect(p.detail).not.toBe(PARKED_TEXT);
    expect(p.detail).toBe('Nothing new can be pushed to this screen while it is parked.');
    expect(p.detail.toLowerCase()).not.toMatch(/fix|problem|display/);
    expect(presentPushRow({ state: 'blocked', issues: [PARKED, EMPTY] }).label).toBe('Blocked');
    expect(presentPushRow({ state: 'changes', issues: [] })).toEqual(presentPushState('changes'));
  });
});

describe('why a screen cannot be pushed to (CMS-203: a layout in a schedule)', () => {
  const text = (path: string, code: Parameters<typeof pushIssueText>[0]['code'], message: string) =>
    pushIssueText({ path, code, message });

  it('names the event, and the zone, of an issue whose sentence names neither', () => {
    expect(
      text('events[4].layout', 'layout_missing', 'A layout of this schedule no longer exists.'),
    ).toBe('Event 5: A layout of this schedule no longer exists.');
    const small = 'On this screen zone 2 of the layout is 1920 × 5 px.';
    expect(text('events[4].zones[1]', 'zone_too_small', small)).toBe(`Event 5, zone 2: ${small}`);
    expect(text('events[0].zones[0].playlist', 'playlist_empty', 'It is empty.')).toBe(
      'Event 1, zone 1: It is empty.',
    );
    expect(text('events[11].zones[1].items[2]', 'media_not_ready', 'Item 3 is not ready.')).toBe(
      'Event 12, zone 2: Item 3 is not ready.',
    );
  });

  it('names them before a reason in the portal’s own words too', () => {
    expect(text('events[0].zones[1].playlist', 'web_in_more_than_one_zone', 'server')).toMatch(
      /^Event 1, zone 2: Web pages can play in one zone/,
    );
  });

  it('leaves every other sentence as it is', () => {
    // The server's sentence starts with the event already.
    const off = 'Event 5 of this schedule shows a layout, and layouts are not switched on yet.';
    expect(text('events[4]', 'schedule_layouts_not_enabled', off)).toBe(off);
    for (const path of ['events[4].playlist', 'events[4].items[2]', 'zones[1]', 'schedule', '']) {
      expect(text(path, 'playlist_empty', 'It is empty.'), path).toBe('It is empty.');
    }
  });
});
