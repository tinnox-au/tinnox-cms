import {
  AUDIT_ACTIONS,
  AUDIT_ACTOR_TYPES,
  AUDIT_RESULTS,
  LICENCE_PAYMENT_REFUSALS,
  type AuditEventDto,
  type MemberNameDto,
} from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import {
  activityActorKindLabel,
  activityActorLabel,
  activityHref,
  activityKindsToLoad,
  activityRefs,
  activitySentence,
  activityTimeLabel,
  describeActivity,
  presentActivity,
  type ActivityNames,
} from './activity.ts';

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SCREEN = ID(1);
const PLAYLIST = ID(2);
const MEDIA = ID(3);
const TAG = ID(4);
const FOLDER = ID(5);
const SCHEDULE = ID(6);
const LAYOUT = ID(8);

function event(change: Partial<AuditEventDto> = {}): AuditEventDto {
  return {
    id: '10',
    occurredAt: '2026-11-14T03:00:00.000Z',
    actorType: 'operator',
    actorId: ID(9),
    action: 'playlist.update',
    objectType: 'playlist',
    objectId: PLAYLIST,
    result: 'success',
    detail: null,
    ...change,
  };
}

const NAMES: ActivityNames = {
  display: new Map([[SCREEN, 'Foyer']]),
  playlist: new Map([[PLAYLIST, 'Reception loop']]),
  media: new Map([[MEDIA, 'welcome.jpg']]),
  tag: new Map([[TAG, 'Promotions']]),
  folder: new Map([[FOLDER, 'Spring']]),
  schedule: new Map([[SCHEDULE, 'Opening hours']]),
  layout: new Map([[LAYOUT, 'Menu band']]),
};

describe('describeActivity', () => {
  it('words the emergency message events without their text (CMS-14)', () => {
    const sent = describeActivity(
      event({
        action: 'emergency.trigger',
        objectType: 'emergency_message',
        detail: {
          severity: 'warning',
          scope: 'all',
          screens: 12,
          expiresAt: '2026-11-14T04:00:00.000Z',
        },
      }),
    );
    expect(sent.text).toBe('Emergency message sent (Warning) to all screens (12 screens)');
    expect(sent.known).toBe(true);
    expect(sent.subject).toBeNull();
    const chosen = describeActivity(
      event({
        action: 'emergency.trigger',
        objectType: 'emergency_message',
        detail: {
          severity: 'notice',
          scope: 'screens',
          screens: 1,
          expiresAt: '2026-11-14T04:00:00.000Z',
        },
      }),
    );
    expect(chosen.text).toBe('Emergency message sent (Notice) to 1 screen');
    const limited = describeActivity(
      event({
        action: 'emergency.trigger',
        objectType: 'emergency_message',
        objectId: null,
        result: 'denied',
        detail: { reason: 'rate_limited' },
      }),
    );
    expect(limited.text).toBe('Sending an emergency message refused');
    expect(limited.reasonCodes).toEqual(['rate_limited']);
    expect(
      describeActivity(event({ action: 'emergency.clear', objectType: 'emergency_message' })).text,
    ).toBe('Emergency message cleared');
  });

  it('words the wayfinding map events from their closed details, with no name (CMS-116)', () => {
    const MAP = ID(7);
    const text = (change: Partial<AuditEventDto>) =>
      describeActivity(event({ objectType: 'wayfinding_map', objectId: MAP, ...change }));
    expect(text({ action: 'wayfinding.map_create', detail: { siteId: null } }).text).toBe(
      'Wayfinding map created',
    );
    expect(
      text({ action: 'wayfinding.map_update', detail: { fields: ['name', 'publicTitle'] } }).text,
    ).toBe('Wayfinding map details changed: name, title visitors see');
    expect(
      text({ action: 'wayfinding.map_update', detail: { fields: ['siteId'], siteId: null } }).text,
    ).toBe('Wayfinding map details changed: site');
    expect(
      text({
        action: 'wayfinding.map_delete',
        detail: { publishedVersionId: null, activeLinks: 2 },
      }).text,
    ).toBe('Wayfinding map deleted for good (2 links stopped working)');
    expect(
      text({
        action: 'wayfinding.version_import',
        objectType: 'wayfinding_map_version',
        detail: { mapId: MAP, bytes: 2048, checkerVersion: 1, warningCodes: 1 },
      }).text,
    ).toBe('Wayfinding map file imported as a draft with 1 kind of warning');
    const refusedImport = text({
      action: 'wayfinding.version_import',
      result: 'denied',
      detail: { mapId: MAP, reason: 'faults', faults: 3 },
    });
    expect(refusedImport.text).toBe('Wayfinding map import (3 faults) refused');
    expect(refusedImport.reasonCodes).toEqual(['faults']);
    expect(
      text({
        action: 'wayfinding.publish',
        detail: {
          versionId: ID(2),
          replacedVersionId: null,
          confirmation: 'public_and_safe_1',
          publicBytes: 900,
        },
      }).text,
    ).toBe('Wayfinding map published, confirmed as public and safe to follow');
    expect(
      text({
        action: 'wayfinding.publish',
        detail: {
          versionId: ID(2),
          replacedVersionId: ID(1),
          confirmation: 'public_and_safe_1',
          publicBytes: 900,
        },
      }).text,
    ).toBe(
      'Wayfinding map published in place of the version before, confirmed as public and safe to follow',
    );
    expect(
      text({
        action: 'wayfinding.publish',
        detail: {
          versionId: ID(2),
          replacedVersionId: ID(1),
          confirmation: 'public_and_safe_1',
          publicBytes: 900,
          closuresReopened: 2,
        },
      }).text,
    ).toMatch(/; it may open again what was closed for a time$/);
    const stale = text({
      action: 'wayfinding.publish',
      result: 'denied',
      detail: { versionId: ID(2), reason: 'stale' },
    });
    expect(stale.text).toBe('Publishing a wayfinding map refused');
    expect(stale.reasonCodes).toEqual(['stale']);
    expect(text({ action: 'wayfinding.withdraw', detail: { versionId: ID(2) } }).text).toBe(
      'Published wayfinding map withdrawn',
    );
    const link = (change: Partial<AuditEventDto>) =>
      describeActivity(event({ objectType: 'wayfinding_link', objectId: ID(5), ...change })).text;
    expect(link({ action: 'wayfinding.link_create', detail: { mapId: MAP, hasStart: true } })).toBe(
      'Wayfinding map link made with a starting place',
    );
    expect(
      link({ action: 'wayfinding.link_create', detail: { mapId: MAP, hasStart: false } }),
    ).toBe('Wayfinding map link made');
    expect(link({ action: 'wayfinding.link_revoke', detail: { mapId: MAP } })).toBe(
      'Wayfinding map link revoked',
    );
    const closure = (change: Partial<AuditEventDto>) =>
      describeActivity(event({ objectType: 'wayfinding_closure', objectId: ID(6), ...change }))
        .text;
    const counts = { mapId: MAP, paths: 2, connectors: 1 };
    expect(
      closure({
        action: 'wayfinding.closure_add',
        detail: { ...counts, confirmed: true, cutOff: { walk: 0, stepFree: 2, vehicle: 0 } },
      }),
    ).toBe(
      'Part of a wayfinding map closed: 1 lift, stairs or door and 2 paths, confirmed as cutting places off',
    );
    // The effect could not be worked out: the member confirmed that, not a list of places.
    expect(
      closure({
        action: 'wayfinding.closure_add',
        detail: { ...counts, confirmed: true, cutOff: null },
      }),
    ).toBe(
      'Part of a wayfinding map closed: 1 lift, stairs or door and 2 paths, confirmed without knowing what it cuts off',
    );
    expect(
      closure({
        action: 'wayfinding.closure_add',
        detail: { ...counts, connectors: 0, confirmed: false },
      }),
    ).toBe('Part of a wayfinding map closed: 2 paths');
    expect(
      closure({ action: 'wayfinding.closure_clear', detail: { ...counts, inForce: true } }),
    ).toBe('Wayfinding map closure ended early: 1 lift, stairs or door and 2 paths');
    expect(
      closure({ action: 'wayfinding.closure_clear', detail: { ...counts, inForce: false } }),
    ).toBe('Wayfinding map closure called off before it began: 1 lift, stairs or door and 2 paths');
    // No map has a name or a page in the activity: the rows hold ids only.
    expect(text({ action: 'wayfinding.map_create', detail: { siteId: null } }).subject).toBeNull();
  });

  it('has its own words for every action of the contract, for every result', () => {
    for (const action of AUDIT_ACTIONS) {
      for (const result of AUDIT_RESULTS) {
        const description = describeActivity(event({ action, result, objectType: null }));
        expect(description.known, action).toBe(true);
        expect(description.text.length, action).toBeGreaterThan(3);
        // Plain words: never the raw action, never a code name. A full stop ends a sentence.
        expect(description.text, action).not.toContain(action);
        expect(description.text, action).not.toMatch(/[._]\w/);
        expect(description.text.charAt(0), action).toMatch(/[A-Z]/);
      }
    }
  });

  it('gives each action wording of its own', () => {
    const texts = AUDIT_ACTIONS.map((action) => describeActivity(event({ action })).text);
    expect(new Set(texts).size).toBe(AUDIT_ACTIONS.length);
  });

  it('never says display, online or offline to an operator', () => {
    const details: AuditEventDto['detail'][] = [
      null,
      { fields: ['assignedPlaylistId'], assignedPlaylistId: PLAYLIST },
      { fields: ['assignedPlaylistId'], assignedPlaylistId: null },
      { fields: ['assignedScheduleId'], assignedScheduleId: SCHEDULE, assignedPlaylistId: null },
      { fields: ['assignedScheduleId'], assignedScheduleId: null },
      { fields: ['assignedLayoutId'], assignedLayoutId: LAYOUT, assignedPlaylistId: null },
      { fields: ['assignedLayoutId'], assignedLayoutId: null },
      {
        fields: ['assignedPlaylistId', 'assignedScheduleId'],
        assignedPlaylistId: null,
        assignedScheduleId: null,
      },
      { reason: 'replaced', displayId: SCREEN },
      { reason: 'player_reset', displayId: SCREEN },
      { scope: 'display' },
      { scope: 'media' },
      { duplicatedFrom: PLAYLIST },
    ];
    for (const action of [...AUDIT_ACTIONS, 'display.archive', 'display.display_moved']) {
      for (const result of AUDIT_RESULTS) {
        for (const detail of details) {
          const item = presentActivity(event({ action, result, detail }), NAMES);
          const text = `${item.text} ${item.resultLabel ?? ''} ${item.actor}`.toLowerCase();
          expect(text, action).not.toMatch(/online|offline|display/);
        }
      }
    }
  });

  it('has the words of section 7.5 for people, invites and refusals by role', () => {
    const words: readonly [string, string, string][] = [
      ['auth.login', 'Person signed in', 'Sign-in refused'],
      ['auth.logout', 'Person signed out', 'Sign-out failed'],
      ['invite.create', 'Invite requested', 'Invite request refused'],
      ['invite.cancel', 'Invite cancelled', 'Invite cancellation refused'],
      ['membership.create', 'Person added by TINNOX', 'Adding a person failed'],
      ['membership.role_change', 'Role changed', 'Role change refused'],
      ['membership.update', 'Name corrected', 'Name correction refused'],
      ['membership.remove', 'Person removed', 'Removing a person refused'],
      ['membership.sessions_end', 'Signed out everywhere', 'Signing out everywhere refused'],
      ['membership.mfa_reset', 'Sign-in reset by TINNOX', 'Sign-in reset failed'],
      [
        'security.permission_denied',
        'Refused by role',
        'Request outside the person’s role refused',
      ],
    ];
    for (const [action, done, attempt] of words) {
      const result = attempt.endsWith('failed') ? 'failure' : 'denied';
      const ok = describeActivity(event({ action, objectType: 'membership' }));
      expect(ok.text, action).toBe(done);
      expect(ok.icon, action).toBe(action.startsWith('security.') ? 'security' : 'account');
      expect(describeActivity(event({ action, result, objectType: 'membership' })).text).toBe(
        attempt,
      );
    }
  });

  it('says what failed or was refused instead of what was done', () => {
    expect(describeActivity(event({ action: 'media.upload', result: 'denied' })).text).toBe(
      'Upload refused',
    );
    expect(describeActivity(event({ action: 'media.upload', result: 'failure' })).text).toBe(
      'Upload failed',
    );
    expect(describeActivity(event({ action: 'auth.login', result: 'denied' })).text).toBe(
      'Sign-in refused',
    );
    expect(describeActivity(event({ action: 'media.validate', result: 'failure' })).text).toBe(
      'Media check failed',
    );
    expect(describeActivity(event({ action: 'playlist.update', result: 'failure' })).text).toBe(
      'Playlist update failed',
    );
  });

  it('words every refused pairing claim alike, the code, a member locked out or the licences, and shows why by its reason', () => {
    for (const reason of [
      'invalid_code',
      'rate_limited',
      'licence_required',
      'licence_limit_reached',
    ] as const) {
      const refused = describeActivity(
        event({
          action: 'pairing.claim',
          objectType: 'display',
          objectId: SCREEN,
          result: 'denied',
          detail: { reason },
        }),
      );
      expect(refused.text, reason).toBe('Pairing code for screen refused');
      expect(refused.subject, reason).toEqual({ kind: 'display', id: SCREEN });
      expect(refused.reasonCodes, reason).toEqual([reason]);
    }
  });

  it('words an upload or a push refused for the licences as any other, and shows why by its reason', () => {
    const upload = describeActivity(
      event({
        action: 'media.upload',
        objectType: 'media',
        objectId: null,
        result: 'denied',
        detail: { reason: 'licence_required', bytes: 1024 },
      }),
    );
    expect(upload.text).toBe('Upload refused');
    expect(upload.reasonCodes).toEqual(['licence_required']);
    const pushed = describeActivity(
      event({
        action: 'publication.create',
        result: 'failure',
        detail: { displayId: SCREEN, reasons: ['licence_required'], via: 'push' },
      }),
    );
    expect(pushed.text).toBe('Push to screen failed');
    expect(pushed.subject).toEqual({ kind: 'display', id: SCREEN });
    expect(pushed.reasonCodes).toEqual(['licence_required']);
  });

  it('names the object of a plain event', () => {
    const description = describeActivity(event());
    expect(description).toMatchObject({
      text: 'Playlist updated',
      subject: { kind: 'playlist', id: PLAYLIST },
      related: null,
      icon: 'playlist',
      removesSubject: false,
    });
  });

  it('reads identifiers in lower case', () => {
    const upper = PLAYLIST.toUpperCase();
    expect(describeActivity(event({ objectId: upper })).subject?.id).toBe(PLAYLIST);
  });

  it('describes a push by its screen and names the playlist as related', () => {
    const pushed = describeActivity(
      event({
        action: 'publication.create',
        objectType: 'publication',
        objectId: ID(7),
        detail: {
          displayId: SCREEN,
          playlistId: PLAYLIST,
          items: 2,
          route: 'browser',
          via: 'push',
        },
      }),
    );
    expect(pushed.text).toBe('Pushed to screen');
    expect(pushed.subject).toEqual({ kind: 'display', id: SCREEN });
    expect(pushed.related).toEqual({ kind: 'playlist', id: PLAYLIST });
    expect(pushed.relatedLabel).toBe('Playlist');
    expect(pushed.icon).toBe('push');

    const refused = describeActivity(
      event({
        action: 'publication.create',
        result: 'failure',
        detail: { displayId: SCREEN, reasons: ['playlist_empty', 'playlist_empty'], via: 'push' },
      }),
    );
    expect(refused.text).toBe('Push to screen failed');
    expect(refused.subject).toEqual({ kind: 'display', id: SCREEN });
    expect(refused.related).toEqual({ kind: 'playlist', id: PLAYLIST });
    expect(refused.reasonCodes).toEqual(['playlist_empty']);
  });

  it('tells an assignment from another change of a screen', () => {
    const base = { action: 'display.update', objectType: 'display', objectId: SCREEN };
    const assigned = describeActivity(
      event({ ...base, detail: { fields: ['assignedPlaylistId'], assignedPlaylistId: PLAYLIST } }),
    );
    expect(assigned.text).toBe('Playlist assigned to screen');
    expect(assigned.related).toEqual({ kind: 'playlist', id: PLAYLIST });

    const removed = describeActivity(
      event({ ...base, detail: { fields: ['assignedPlaylistId'], assignedPlaylistId: null } }),
    );
    expect(removed.text).toBe('Playlist removed from screen');
    expect(removed.related).toBeNull();

    const mixed = describeActivity(
      event({
        ...base,
        detail: { fields: ['assignedPlaylistId', 'name'], assignedPlaylistId: PLAYLIST },
      }),
    );
    expect(mixed.text).toBe('Screen updated');
    expect(describeActivity(event({ ...base, detail: { fields: ['canvas'] } })).text).toBe(
      'Screen updated',
    );
  });

  it('words an assignment by what the patch named and what was assigned', () => {
    const base = { action: 'display.update', objectType: 'display', objectId: SCREEN };
    const describe = (detail: AuditEventDto['detail']) =>
      describeActivity(event({ ...base, detail }));

    // A playlist assigned over a schedule: the API records the side it cleared as null.
    const replaced = describe({
      fields: ['assignedPlaylistId'],
      assignedPlaylistId: PLAYLIST,
      assignedScheduleId: null,
    });
    expect(replaced.text).toBe('Playlist assigned to screen');
    expect(replaced.related).toEqual({ kind: 'playlist', id: PLAYLIST });
    expect(
      describe({
        fields: ['assignedPlaylistId', 'assignedScheduleId'],
        assignedPlaylistId: PLAYLIST,
        assignedScheduleId: null,
      }).text,
    ).toBe('Playlist assigned to screen');

    const scheduled = describe({
      fields: ['assignedScheduleId'],
      assignedScheduleId: SCHEDULE,
      assignedPlaylistId: null,
    });
    expect(scheduled.text).toBe('Schedule assigned to screen');
    expect(scheduled.related).toEqual({ kind: 'schedule', id: SCHEDULE });
    expect(scheduled.relatedLabel).toBe('Schedule');

    const cleared = describe({
      fields: ['assignedPlaylistId', 'assignedScheduleId'],
      assignedPlaylistId: null,
      assignedScheduleId: null,
    });
    expect(cleared.text).toBe('Content removed from screen');
    expect(cleared.related).toBeNull();

    expect(describe({ fields: ['assignedScheduleId'], assignedScheduleId: null }).text).toBe(
      'Schedule removed from screen',
    );
    expect(describe({ fields: ['assignedPlaylistId'], assignedPlaylistId: null }).text).toBe(
      'Playlist removed from screen',
    );
    // Another field in the same patch: an ordinary update.
    expect(
      describe({ fields: ['assignedScheduleId', 'name'], assignedScheduleId: SCHEDULE }).text,
    ).toBe('Screen updated');
    // Attempts that failed, with and without the value on record.
    expect(
      describeActivity(
        event({
          ...base,
          result: 'failure',
          detail: { fields: ['assignedScheduleId'], assignedScheduleId: SCHEDULE },
        }),
      ).text,
    ).toBe('Schedule assignment failed');
    expect(
      describeActivity(
        event({ ...base, result: 'denied', detail: { fields: ['assignedScheduleId'] } }),
      ).text,
    ).toBe('Schedule assignment refused');
  });

  it('words every kind of assignment and removal with three assignment keys', () => {
    const base = { action: 'display.update', objectType: 'display', objectId: SCREEN };
    const words = (detail: AuditEventDto['detail'], result: AuditEventDto['result'] = 'success') =>
      describeActivity(event({ ...base, result, detail }));
    const all = { assignedPlaylistId: null, assignedScheduleId: null, assignedLayoutId: null };
    const keys = ['assignedPlaylistId', 'assignedScheduleId', 'assignedLayoutId'];

    // Each kind assigned: the other two are recorded as cleared.
    for (const [key, kind, id, label] of [
      ['assignedPlaylistId', 'playlist', PLAYLIST, 'Playlist'],
      ['assignedScheduleId', 'schedule', SCHEDULE, 'Schedule'],
      ['assignedLayoutId', 'layout', LAYOUT, 'Layout'],
    ] as const) {
      const assigned = words({ fields: [key], ...all, [key]: id });
      expect(assigned.text, key).toBe(`${label} assigned to screen`);
      expect(assigned.related, key).toEqual({ kind, id });
      expect(assigned.relatedLabel, key).toBe(label);
      // Each kind removed.
      const removed = words({ fields: [key], [key]: null });
      expect(removed.text, key).toBe(`${label} removed from screen`);
      expect(removed.related, key).toBeNull();
      expect(words({ fields: [key], [key]: null }, 'failure').text, key).toBe(
        `Removing the ${kind} from a screen failed`,
      );
      // A failed attempt without the value on record reads as an assignment.
      expect(words({ fields: [key] }, 'denied').text, key).toBe(`${label} assignment refused`);
    }

    // All three removed.
    const cleared = words({ fields: keys, ...all });
    expect(cleared.text).toBe('Content removed from screen');
    expect(cleared.related).toBeNull();
    expect(words({ fields: keys, ...all }, 'failure').text).toBe(
      'Removing the content from a screen failed',
    );

    // A playlist assigned over a layout: the API records the layout it cleared as null.
    const replaced = words({
      fields: ['assignedPlaylistId'],
      assignedPlaylistId: PLAYLIST,
      assignedLayoutId: null,
    });
    expect(replaced.text).toBe('Playlist assigned to screen');
    expect(replaced.related).toEqual({ kind: 'playlist', id: PLAYLIST });
    expect(
      words({
        fields: ['assignedLayoutId', 'assignedScheduleId'],
        assignedLayoutId: LAYOUT,
        assignedScheduleId: null,
      }).text,
    ).toBe('Layout assigned to screen');
    // Another field in the same patch: an ordinary update.
    expect(words({ fields: ['assignedLayoutId', 'name'], assignedLayoutId: LAYOUT }).text).toBe(
      'Screen updated',
    );

    const item = presentActivity(
      event({ ...base, detail: { fields: ['assignedLayoutId'], assignedLayoutId: LAYOUT } }),
      NAMES,
    );
    expect(item.related).toEqual({
      kind: 'layout',
      id: LAYOUT,
      name: 'Menu band',
      href: `/layouts/${LAYOUT}`,
    });
  });

  it('has words for layouts and names the layout of a push', () => {
    const layout = { objectType: 'layout', objectId: LAYOUT };
    const created = describeActivity(
      event({
        ...layout,
        action: 'layout.create',
        detail: { mainPlaylistId: PLAYLIST, zoneCount: 2 },
      }),
    );
    expect(created).toMatchObject({
      text: 'Layout created',
      subject: { kind: 'layout', id: LAYOUT },
      icon: 'other',
      removesSubject: false,
    });
    expect(describeActivity(event({ ...layout, action: 'layout.update' })).text).toBe(
      'Layout updated',
    );
    expect(
      describeActivity(event({ ...layout, action: 'layout.update', result: 'failure' })).text,
    ).toBe('Layout update failed');
    expect(
      describeActivity(event({ ...layout, action: 'layout.create', result: 'denied' })).text,
    ).toBe('Layout creation refused');
    const deleted = describeActivity(event({ ...layout, action: 'layout.delete' }));
    expect(deleted.text).toBe('Layout deleted');
    expect(deleted.removesSubject).toBe(true);
    expect(
      describeActivity(event({ ...layout, action: 'layout.delete', result: 'denied' })).text,
    ).toBe('Layout deletion refused');

    // A layout push: `playlistId` is only the main zone's playlist.
    const pushed = describeActivity(
      event({
        action: 'publication.create',
        objectType: 'publication',
        objectId: ID(7),
        detail: { displayId: SCREEN, playlistId: PLAYLIST, layoutId: LAYOUT, via: 'push' },
      }),
    );
    expect(pushed.subject).toEqual({ kind: 'display', id: SCREEN });
    expect(pushed.related).toEqual({ kind: 'layout', id: LAYOUT });
    expect(pushed.relatedLabel).toBe('Layout');
    // A rejected one is recorded against the layout.
    const rejected = describeActivity(
      event({
        ...layout,
        action: 'publication.create',
        result: 'failure',
        detail: { displayId: SCREEN, reasons: ['zone_too_small'], via: 'push' },
      }),
    );
    expect(rejected.text).toBe('Push to screen failed');
    expect(rejected.related).toEqual({ kind: 'layout', id: LAYOUT });
    expect(rejected.reasonCodes).toEqual(['zone_too_small']);

    const item = presentActivity(event({ ...layout, action: 'layout.update' }), NAMES);
    expect(activitySentence(item)).toBe('Layout updated: Menu band');
    expect(item.subject?.href).toBe(`/layouts/${LAYOUT}`);
  });

  it('has words for schedules and names the schedule of a push', () => {
    const schedule = { objectType: 'schedule', objectId: SCHEDULE };
    const created = describeActivity(
      event({
        ...schedule,
        action: 'schedule.create',
        detail: { defaultPlaylistId: PLAYLIST, eventCount: 0 },
      }),
    );
    expect(created).toMatchObject({
      text: 'Schedule created',
      subject: { kind: 'schedule', id: SCHEDULE },
      icon: 'other',
      removesSubject: false,
    });
    expect(describeActivity(event({ ...schedule, action: 'schedule.update' })).text).toBe(
      'Schedule updated',
    );
    expect(
      describeActivity(event({ ...schedule, action: 'schedule.update', result: 'failure' })).text,
    ).toBe('Schedule update failed');
    expect(
      describeActivity(event({ ...schedule, action: 'schedule.create', result: 'denied' })).text,
    ).toBe('Schedule creation refused');
    const deleted = describeActivity(event({ ...schedule, action: 'schedule.delete' }));
    expect(deleted.text).toBe('Schedule deleted');
    expect(deleted.removesSubject).toBe(true);
    expect(
      describeActivity(event({ ...schedule, action: 'schedule.delete', result: 'denied' })).text,
    ).toBe('Schedule deletion refused');

    // A scheduled push: `playlistId` is only the schedule's default playlist.
    const pushed = describeActivity(
      event({
        action: 'publication.create',
        objectType: 'publication',
        objectId: ID(7),
        detail: { displayId: SCREEN, playlistId: PLAYLIST, scheduleId: SCHEDULE, via: 'push' },
      }),
    );
    expect(pushed.subject).toEqual({ kind: 'display', id: SCREEN });
    expect(pushed.related).toEqual({ kind: 'schedule', id: SCHEDULE });
    expect(pushed.relatedLabel).toBe('Schedule');
    // A rejected one is recorded against the schedule.
    const rejected = describeActivity(
      event({
        ...schedule,
        action: 'publication.create',
        result: 'failure',
        detail: { displayId: SCREEN, reasons: ['playlist_empty'], via: 'push' },
      }),
    );
    expect(rejected.text).toBe('Push to screen failed');
    expect(rejected.related).toEqual({ kind: 'schedule', id: SCHEDULE });

    const item = presentActivity(event({ ...schedule, action: 'schedule.update' }), NAMES);
    expect(activitySentence(item)).toBe('Schedule updated: Opening hours');
    expect(item.subject?.href).toBe(`/schedules/${SCHEDULE}`);
  });

  it('finds the screen of a pairing or revocation in the detail', () => {
    const paired = describeActivity(
      event({
        action: 'pairing.complete',
        actorType: 'player',
        objectType: 'player_registration',
        objectId: ID(8),
        detail: { displayId: SCREEN, pairingId: ID(6) },
      }),
    );
    expect(paired.subject).toEqual({ kind: 'display', id: SCREEN });

    const revoke = { action: 'player.revoke', objectType: 'player_registration', objectId: ID(8) };
    expect(
      describeActivity(event({ ...revoke, detail: { reason: 'operator', displayId: SCREEN } })),
    ).toMatchObject({ text: 'Player revoked on screen', subject: { kind: 'display', id: SCREEN } });
    expect(
      describeActivity(event({ ...revoke, detail: { reason: 'replaced', displayId: SCREEN } }))
        .text,
    ).toBe('Player replaced on screen');
    expect(
      describeActivity(event({ ...revoke, detail: { reason: 'player_reset', displayId: SCREEN } }))
        .text,
    ).toBe('Player unpaired itself from screen');
    // Revoking a screen without a player names the screen itself as the object.
    expect(
      describeActivity(
        event({ action: 'player.revoke', objectType: 'display', objectId: SCREEN, detail: null }),
      ).subject,
    ).toEqual({ kind: 'display', id: SCREEN });
  });

  it('words alert rows as the recorded transition, and says when no address received it', () => {
    const alert = (action: string, detail: AuditEventDto['detail']) =>
      describeActivity(
        event({
          action,
          actorType: 'system',
          actorId: null,
          objectType: 'display',
          objectId: SCREEN,
          detail,
        }),
      );
    expect(alert('display.offline_alert', { recipients: 2 })).toMatchObject({
      text: 'Not-reporting alert recorded for screen',
      subject: { kind: 'display', id: SCREEN },
    });
    expect(alert('display.online_alert', { recipients: 1 }).text).toBe(
      'Reporting-again alert recorded for screen',
    );
    expect(alert('display.offline_alert', { recipients: 0 }).text).toBe(
      'Not-reporting alert recorded (no confirmed address received it) for screen',
    );
    expect(alert('display.online_alert', { recipients: 0 }).text).toBe(
      'Reporting-again alert recorded (no confirmed address received it) for screen',
    );
    // Never claims delivery: the row is written before any e-mail goes out.
    expect(alert('display.offline_alert', null).text).not.toMatch(/sent/i);
  });

  it('says that copies of a screen’s player were seen, and accuses nobody', () => {
    expect(
      describeActivity(
        event({
          action: 'org.licence_copies_seen',
          actorType: 'system',
          actorId: null,
          objectType: 'display',
          objectId: SCREEN,
          detail: { staff: 1 },
        }),
      ),
    ).toMatchObject({
      text: "Two running copies of this screen's player were seen",
      subject: { kind: 'display', id: SCREEN },
    });
  });

  it('says when TINNOX removed every licence contact, so nobody gets the licence notices', () => {
    const contacts = (before: number, after: number) =>
      describeActivity(
        event({
          action: 'org.licence_contact_set',
          actorType: 'system',
          actorId: null,
          objectType: 'organization',
          objectId: ID(7),
          detail: {
            before,
            after,
            requestRef: 'REQ-1',
            confirmedWith: 'T-1',
            executedBy: 'staff.a',
          },
        }),
      ).text;
    expect(contacts(1, 2)).toBe('Licence contacts changed by TINNOX');
    expect(contacts(2, 0)).toBe('All licence contacts removed by TINNOX');
  });

  it('says that TINNOX added or withdrew an offer or corrected the Stripe customer, done and tried', () => {
    const said = (
      action: 'org.licence_offer' | 'org.licence_offer_withdraw' | 'org.licence_customer',
      result: 'success' | 'failure' = 'success',
    ) =>
      describeActivity(
        event({
          action,
          actorType: 'system',
          actorId: null,
          objectType: 'organization',
          objectId: ID(7),
          result,
          detail: null,
        }),
      ).text;
    expect(said('org.licence_offer')).toBe('Licence offer added by TINNOX');
    expect(said('org.licence_offer_withdraw')).toBe('Licence offer withdrawn by TINNOX');
    expect(said('org.licence_customer')).toBe('Stripe customer corrected by TINNOX');
    expect(said('org.licence_offer', 'failure')).toBe('Adding a licence offer failed');
    expect(said('org.licence_offer_withdraw', 'failure')).toBe(
      'Withdrawing a licence offer failed',
    );
    expect(said('org.licence_customer', 'failure')).toBe('Correcting the Stripe customer failed');
  });

  it('says that TINNOX recorded or withdrew a deletion notice, which is what a customer can still read', () => {
    const said = (action: 'org.deletion_notice' | 'org.deletion_notice_withdrawn') =>
      describeActivity(
        event({
          action,
          actorType: 'system',
          actorId: null,
          objectType: 'organization',
          objectId: ID(7),
          result: 'success',
        }),
        {},
      ).text;
    expect(said('org.deletion_notice')).toBe(
      'Notice that this organisation will be deleted recorded by TINNOX',
    );
    expect(said('org.deletion_notice_withdrawn')).toBe('Deletion notice withdrawn by TINNOX');
  });

  it('says that a payment added a licence, and of one that added none that it came in and what TINNOX does', () => {
    const said = (result: 'success' | 'denied', reason?: string) =>
      describeActivity(
        event({
          action: 'org.licence_paid',
          actorType: 'system',
          actorId: null,
          objectType: 'organization',
          objectId: ID(7),
          result,
          detail: reason === undefined ? {} : { reason },
        }),
      ).text;
    expect(said('success')).toBe('Licence added by a payment');
    // The customer has paid: "refused" would read as if the money had not been taken.
    for (const reason of LICENCE_PAYMENT_REFUSALS.filter((r) => r !== 'reference_taken'))
      expect(said('denied', reason), reason).toBe(
        'A payment came in, but no licence was added for it. TINNOX is checking.',
      );
    // It has paid and has the licence.
    expect(said('denied', 'reference_taken')).toBe(
      'A licence for this invoice is already on file. No second licence was written. TINNOX is checking.',
    );
  });

  it('words a licence notice by its step, and never by the days of its kind', () => {
    const notice = (detail: Record<string, unknown>) =>
      describeActivity(
        event({
          action: 'org.licence_notice',
          actorType: 'system',
          actorId: null,
          objectType: 'organization',
          objectId: ID(7),
          detail: { kind: 'ending_7', about: '2026-12-28T00:00:00.000Z', attempt: 1, ...detail },
        }),
      ).text;
    expect(notice({ step: 'attempt' })).toBe('Licence notice due: sending recorded');
    expect(notice({ step: 'sent', recipients: 2 })).toBe(
      'Licence notice sent to 2 licence contacts',
    );
    expect(notice({ step: 'sent', recipients: 1 })).toBe(
      'Licence notice sent to 1 licence contact',
    );
    expect(notice({ kind: 'parked', displayId: ID(9), step: 'closed' })).toBe(
      'Parked-screen notice closed: screen no longer parked',
    );
    expect(notice({ step: 'other' })).toBe('Licence notice recorded');
    // A "sent" row always counts at least one contact; without one, the fallback.
    expect(notice({ step: 'sent' })).toBe('Licence notice recorded');
    expect(notice({ step: 'sent', recipients: 0 })).toBe('Licence notice recorded');
    expect(notice({ step: 'attempt' })).not.toMatch(/\d+ days?/);
  });

  it("words staff's daily list record for TINNOX, with no number and no related screen", () => {
    const listed = (detail: Record<string, unknown>) =>
      describeActivity(
        event({
          action: 'org.licence_notice',
          actorType: 'system',
          actorId: null,
          objectType: 'organization',
          objectId: ID(7),
          detail: { kind: 'unreachable', about: '2026-12-27T13:00:00.000Z', attempt: 1, ...detail },
        }),
      );
    expect(listed({ step: 'attempt' }).text).toBe('Licence notices to check: listed for TINNOX');
    expect(listed({ step: 'sent' }).text).toBe('Licence notices to check: list sent to TINNOX');
    // A row written with the staff-address count still reads as the list, never as a notice
    // sent to the organisation's contacts.
    for (const recipients of [1, 2, 20]) {
      const sent = listed({ step: 'sent', recipients }).text;
      expect(sent).toBe('Licence notices to check: list sent to TINNOX');
      expect(sent).not.toMatch(/Licence notice sent to \d+ licence contacts?/);
      expect(sent).not.toMatch(/\d/);
    }
    expect(listed({ step: 'attempt' }).related).toBeNull();
    expect(listed({ step: 'sent' }).related).toBeNull();
    expect(listed({ step: 'other' }).text).toBe('Licence notice recorded');
  });

  it('names a parked screen as related at each step of its notice, and nothing for an organisation notice', () => {
    const related = (detail: Record<string, unknown>) =>
      describeActivity(
        event({
          action: 'org.licence_notice',
          actorType: 'system',
          actorId: null,
          objectType: 'organization',
          objectId: ID(7),
          detail: { about: '2026-12-28T00:00:00.000Z', attempt: 1, ...detail },
        }),
      );
    for (const step of ['attempt', 'sent', 'closed']) {
      const parked = related({ kind: 'parked', displayId: SCREEN, step, recipients: 1 });
      expect(parked.related, step).toEqual({ kind: 'display', id: SCREEN });
      expect(parked.subject, step).toBeNull();
    }
    expect(related({ kind: 'ended', step: 'attempt' }).related).toBeNull();
  });

  it('says a licence contact was confirmed from its link, and words a failed confirmation', () => {
    const confirmed = (result: 'success' | 'failure') =>
      describeActivity(
        event({
          action: 'org.licence_contact_confirm',
          actorType: 'anonymous',
          actorId: null,
          objectType: 'organization',
          objectId: ID(7),
          result,
          detail: { contactId: ID(8) },
        }),
      ).text;
    expect(confirmed('success')).toBe('Licence contact confirmed from its link');
    expect(confirmed('failure')).toBe('Licence contact confirmation failed');
  });

  it('says which kind of tag was created or deleted', () => {
    const tag = { objectType: 'tag', objectId: TAG };
    expect(
      describeActivity(event({ ...tag, action: 'tag.create', detail: { scope: 'display' } })).text,
    ).toBe('Screen tag created');
    expect(
      describeActivity(event({ ...tag, action: 'tag.delete', detail: { scope: 'media' } })).text,
    ).toBe('Media tag deleted');
    expect(describeActivity(event({ ...tag, action: 'tag.update', detail: null })).text).toBe(
      'Tag updated',
    );
    expect(describeActivity(event({ ...tag, action: 'tag.create', detail: null })).text).toBe(
      'Tag created',
    );
  });

  it('tells a duplicate from a new playlist', () => {
    const copy = describeActivity(
      event({ action: 'playlist.create', detail: { duplicatedFrom: ID(20), itemCount: 3 } }),
    );
    expect(copy.text).toBe('Playlist duplicated');
    expect(copy.related).toEqual({ kind: 'playlist', id: ID(20) });
    expect(copy.relatedLabel).toBe('Copied from');
    expect(describeActivity(event({ action: 'playlist.create' })).relatedLabel).toBeNull();
    expect(describeActivity(event({ action: 'playlist.create' })).text).toBe('Playlist created');
  });

  it('says how a change left a screen’s sound', () => {
    const sound = (detail: AuditEventDto['detail'], result: 'success' | 'failure' = 'success') =>
      describeActivity(event({ action: 'display.sound', detail, result })).text;
    expect(sound({ muted: false, volume: 40 })).toBe('Sound now on, volume 40%, on screen');
    // Also the row of a new volume on a screen that was already muted.
    expect(sound({ muted: true, volume: 40 })).toBe('Sound now muted, volume 40%, on screen');
    expect(sound(null)).toBe('Sound setting of screen changed');
    expect(sound(null, 'failure')).toBe('Sound setting change of screen failed');
  });

  it('marks deletions, whose object can never be named', () => {
    for (const action of [
      'display.delete',
      'media.delete',
      'tag.delete',
      'folder.delete',
      'playlist.delete',
      'schedule.delete',
      'layout.delete',
    ]) {
      expect(describeActivity(event({ action })).removesSubject, action).toBe(true);
      expect(describeActivity(event({ action, result: 'failure' })).removesSubject).toBe(false);
    }
    expect(describeActivity(event({ action: 'display.delete' })).text).toBe('Screen deleted');
    expect(describeActivity(event({ action: 'display.delete', result: 'denied' })).text).toBe(
      'Screen deletion refused',
    );
    expect(describeActivity(event({ action: 'playlist.update' })).removesSubject).toBe(false);
  });

  it('collects reason codes only for events that did not succeed', () => {
    expect(
      describeActivity(
        event({ action: 'media.upload', result: 'denied', detail: { reason: 'quota_exceeded' } }),
      ).reasonCodes,
    ).toEqual(['quota_exceeded']);
    expect(
      describeActivity(
        event({
          action: 'media.validate',
          result: 'failure',
          detail: { errorCode: 'unsupported_codec' },
        }),
      ).reasonCodes,
    ).toEqual(['unsupported_codec']);
    expect(
      describeActivity(event({ action: 'player.revoke', detail: { reason: 'operator' } }))
        .reasonCodes,
    ).toEqual([]);
    // Free text is not a code and is not shown.
    expect(
      describeActivity(event({ result: 'failure', detail: { reason: 'Something went wrong!' } }))
        .reasonCodes,
    ).toEqual([]);
    expect(
      describeActivity(
        event({ result: 'failure', detail: { reasons: ['a', 'b', 'c', 'd', 7, null] } }),
      ).reasonCodes,
    ).toEqual(['a', 'b', 'c']);
  });

  it('falls back to readable words for an action it does not know', () => {
    const unknown = describeActivity(
      event({ action: 'media.transcode_started', objectType: 'media', objectId: MEDIA }),
    );
    expect(unknown).toMatchObject({
      text: 'Media: transcode started',
      known: false,
      icon: 'media',
      subject: { kind: 'media', id: MEDIA },
    });
    expect(
      describeActivity(event({ action: 'billing.invoice_sent', objectType: null })),
    ).toMatchObject({ text: 'Billing: invoice sent', known: false, icon: 'other', subject: null });
    expect(
      describeActivity(event({ action: 'membership.suspend', objectType: 'membership' })),
    ).toMatchObject({ text: 'People: suspend', known: false, icon: 'account' });
    expect(describeActivity(event({ action: 'invite.resend', objectType: 'invite' })).text).toBe(
      'Invites: resend',
    );
    expect(describeActivity(event({ action: 'maintenance', objectType: null })).text).toBe(
      'Maintenance',
    );
    expect(describeActivity(event({ action: '', objectType: null })).text).toBe('Activity');
    expect(
      describeActivity(event({ action: 'display.archive', result: 'denied', objectType: null }))
        .text,
    ).toBe('Screen: archive (refused)');
    expect(
      describeActivity(event({ action: 'schedule.run', result: 'failure', objectType: null })).text,
    ).toBe('Schedule: run (failed)');
    // A category named like a property of every object is still just words.
    expect(describeActivity(event({ action: 'constructor.run', objectType: null })).text).toBe(
      'Constructor: run',
    );
    expect(describeActivity(event({ action: 'toString', objectType: null })).text).toBe('ToString');
  });
});

describe('presentActivity', () => {
  it('adds the name and the page of the object', () => {
    const item = presentActivity(event(), NAMES);
    expect(item.subject).toEqual({
      kind: 'playlist',
      id: PLAYLIST,
      name: 'Reception loop',
      href: `/playlists/${PLAYLIST}`,
    });
    expect(activitySentence(item)).toBe('Playlist updated: Reception loop');
    expect(item).toMatchObject({
      resultLabel: null,
      tone: 'neutral',
      actor: 'Person',
      subjectGone: false,
    });
  });

  it('names the screen last in a change of its sound', () => {
    const item = presentActivity(
      event({
        action: 'display.sound',
        objectType: 'display',
        objectId: SCREEN,
        detail: { muted: true, volume: 40 },
      }),
      NAMES,
    );
    expect(activitySentence(item)).toBe('Sound now muted, volume 40%, on screen: Foyer');
  });

  it('shows a push with its screen and its playlist', () => {
    const item = presentActivity(
      event({
        action: 'publication.create',
        objectType: 'publication',
        objectId: ID(7),
        detail: { displayId: SCREEN, playlistId: PLAYLIST },
      }),
      NAMES,
    );
    expect(activitySentence(item)).toBe('Pushed to screen: Foyer');
    expect(item.subject?.href).toBe(`/screens/${SCREEN}`);
    expect(item.related?.name).toBe('Reception loop');
  });

  it('leaves out the name and the link of an object that has been deleted since', () => {
    const item = presentActivity(event({ objectId: ID(77) }), NAMES);
    expect(item.subject).toBeNull();
    expect(item.subjectGone).toBe(true);
    expect(activitySentence(item)).toBe('Playlist updated');
  });

  it('does not call an object deleted while its list is not loaded', () => {
    const item = presentActivity(event(), {});
    expect(item.subject).toBeNull();
    expect(item.subjectGone).toBe(false);
  });

  it('never names or links the object of a deletion', () => {
    // Even when a list read before the deletion still holds the name.
    const item = presentActivity(event({ action: 'playlist.delete' }), NAMES);
    expect(item.subject).toBeNull();
    expect(item.subjectGone).toBe(false);
    expect(activitySentence(item)).toBe('Playlist deleted');
    const gone = presentActivity(event({ action: 'playlist.delete', objectId: ID(78) }), NAMES);
    expect(gone.subject).toBeNull();
    expect(gone.subjectGone).toBe(false);
  });

  it('labels what failed and what was refused', () => {
    expect(presentActivity(event({ result: 'failure' }), NAMES)).toMatchObject({
      resultLabel: 'Failed',
      tone: 'danger',
    });
    expect(presentActivity(event({ result: 'denied' }), NAMES)).toMatchObject({
      resultLabel: 'Refused',
      tone: 'warn',
    });
  });

  it('names every kind of actor, a customer’s person as "Person"', () => {
    const labels = AUDIT_ACTOR_TYPES.map(activityActorKindLabel);
    expect(new Set(labels).size).toBe(AUDIT_ACTOR_TYPES.length);
    for (const label of labels) expect(label.length).toBeGreaterThan(3);
    expect(activityActorKindLabel('operator')).toBe('Person');
    expect(labels.join(' ').toLowerCase()).not.toContain('operator');
  });

  it('names the person who acted from the member list, and guesses nothing', () => {
    const member = (id: string, displayName: string | null): [string, MemberNameDto] => [
      id,
      { id, displayName, removed: false, renamedAt: null },
    ];
    const names: ActivityNames = {
      ...NAMES,
      member: new Map([member(ID(9), 'Dana Lee'), member(ID(10), null)]),
    };
    expect(presentActivity(event(), names).actor).toBe('Dana Lee');
    // The audit trail may write the id in upper case; the list is keyed in lower case.
    expect(activityActorLabel({ actorType: 'operator', actorId: ID(9).toUpperCase() }, names)).toBe(
      'Dana Lee',
    );
    // A member without a name is told apart by their reference, as on the Users page (SCR-12).
    expect(presentActivity(event({ actorId: ID(10) }), names).actor).toBe(
      'Unnamed person 00000000',
    );
    expect(presentActivity(event({ actorId: ID(11) }), names).actor).toBe('Person');
    expect(presentActivity(event(), NAMES).actor).toBe('Person');
    expect(activityActorLabel({ actorType: 'operator', actorId: null }, names)).toBe('Person');
    expect(activityActorLabel({ actorType: 'system', actorId: ID(9) }, names)).toBe('System');
    expect(activityActorLabel({ actorType: 'player', actorId: ID(9) }, names)).toBe(
      'Player software',
    );
  });

  it('keeps the raw action for an event it does not know', () => {
    const item = presentActivity(event({ action: 'media.transcode_started' }), NAMES);
    expect(item.known).toBe(false);
    expect(item.action).toBe('media.transcode_started');
  });
});

describe('activityHref', () => {
  it('links to the page of the object where one exists', () => {
    expect(activityHref({ kind: 'display', id: SCREEN })).toBe(`/screens/${SCREEN}`);
    expect(activityHref({ kind: 'playlist', id: PLAYLIST })).toBe(`/playlists/${PLAYLIST}`);
    expect(activityHref({ kind: 'schedule', id: SCHEDULE })).toBe(`/schedules/${SCHEDULE}`);
    expect(activityHref({ kind: 'layout', id: LAYOUT })).toBe(`/layouts/${LAYOUT}`);
    expect(activityHref({ kind: 'media', id: MEDIA })).toBe(`/media/${MEDIA}`);
    expect(activityHref({ kind: 'tag', id: TAG })).toBe('/settings/tags');
    expect(activityHref({ kind: 'folder', id: FOLDER })).toBeNull();
  });

  it('never links to the M0 address of a screen', () => {
    expect(activityHref({ kind: 'display', id: SCREEN })).not.toContain('display');
  });
});

describe('activityRefs and activityKindsToLoad', () => {
  const events = [
    event({ id: '3' }),
    event({ id: '2' }),
    event({ id: '1', action: 'playlist.delete', objectId: ID(30) }),
    event({
      id: '0',
      action: 'publication.create',
      objectType: 'publication',
      objectId: ID(7),
      detail: { displayId: SCREEN, playlistId: ID(31) },
    }),
    event({ id: '-1', action: 'auth.login', objectType: 'membership', objectId: ID(9) }),
  ];

  it('lists each named object once and skips what was deleted', () => {
    expect(activityRefs(events)).toEqual([
      { kind: 'playlist', id: PLAYLIST },
      { kind: 'display', id: SCREEN },
      { kind: 'playlist', id: ID(31) },
    ]);
    expect(activityRefs([])).toEqual([]);
  });

  it('asks only for the kinds with a name that is missing', () => {
    const refs = activityRefs(events);
    expect(activityKindsToLoad(refs, {})).toEqual(['display', 'playlist']);
    expect(activityKindsToLoad(refs, NAMES)).toEqual(['playlist']);
    expect(
      activityKindsToLoad(refs, {
        ...NAMES,
        playlist: new Map([
          [PLAYLIST, 'Reception loop'],
          [ID(31), 'Evening loop'],
        ]),
      }),
    ).toEqual([]);
    expect(activityKindsToLoad([], {})).toEqual([]);
  });
});

describe('activityTimeLabel', () => {
  const at = '2026-11-14T03:00:00.000Z';
  const base = Date.parse(at);

  it('counts within a day', () => {
    expect(activityTimeLabel(at, base + 2_000)).toBe('just now');
    expect(activityTimeLabel(at, base + 42_000)).toBe('42 seconds ago');
    expect(activityTimeLabel(at, base + 5 * 60_000)).toBe('5 minutes ago');
    expect(activityTimeLabel(at, base + 23 * 3_600_000)).toBe('23 hours ago');
  });

  it('reads a time in the future as just now', () => {
    expect(activityTimeLabel(at, base - 60_000)).toBe('just now');
  });

  it('gives the day after a day, and the year after about a year', () => {
    const midday = '2026-11-14T12:00:00.000Z';
    const later = activityTimeLabel(midday, Date.parse(midday) + 3 * 86_400_000);
    expect(later).toMatch(/1[45] Nov/);
    expect(later).not.toContain('2026');
    expect(activityTimeLabel(midday, Date.parse(midday) + 400 * 86_400_000)).toMatch(
      /1[45] Nov 2026/,
    );
  });

  it('returns what it was given when that is not a time', () => {
    expect(activityTimeLabel('not a time', base)).toBe('not a time');
  });
});
