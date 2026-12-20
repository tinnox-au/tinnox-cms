/**
 * Contract tests for emergency messages (CMS-14, docs/portal-v2/stage-c-emergency.md sections
 * 1, 3, 4, 5.2, 6, 7; decisions of 6 Dec 2026) and heartbeat version 2.
 */
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  AUDIT_ACTIONS,
  AUDIT_CATEGORIES,
  EMERGENCY_BODY_MAX_LENGTH,
  EMERGENCY_BODY_MAX_LINE_BREAKS,
  EMERGENCY_DEFAULT_DURATION_MINUTES,
  EMERGENCY_DURATIONS_MINUTES,
  EMERGENCY_HEADING_MAX_LENGTH,
  EMERGENCY_MAX_DURATION_MS,
  EMERGENCY_MAX_TARGET_DISPLAYS,
  EMERGENCY_SEVERITIES,
  EMERGENCY_SEVERITY_LABELS,
  EMERGENCY_TRIGGER_ROUTE_PER_MINUTE,
  EMERGENCY_TRIGGERS_PER_HOUR,
  EmergencyClearRequestSchema,
  EmergencyDetailSchema,
  EmergencyHeartbeatMessageSchema,
  EmergencyListResponseSchema,
  EmergencyScreenRowSchema,
  EmergencySummarySchema,
  EmergencyTriggerRequestSchema,
  HEARTBEAT_SCHEMA_VERSION,
  HEARTBEAT_SCHEMA_VERSION_V2,
  HeartbeatResponseSchema,
  HeartbeatResponseV1Schema,
  HeartbeatResponseV2Schema,
  HeartbeatSchema,
  HeartbeatV1Schema,
  HeartbeatV2Schema,
  type AuditEventShapes,
} from './index.ts';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ok = (schema: { safeParse(v: unknown): { success: boolean } }, v: unknown) =>
  schema.safeParse(v).success;

const text = (heading = 'Evacuate the building', body = 'Use the nearest exit.') => ({
  type: 'text',
  heading,
  body,
});

describe('limits (section 1.1, decision C, section 7)', () => {
  it('pins the frozen limits and choices', () => {
    expect(EMERGENCY_SEVERITIES).toEqual(['emergency', 'warning', 'notice']);
    expect(EMERGENCY_SEVERITY_LABELS).toEqual({
      emergency: 'Emergency',
      warning: 'Warning',
      notice: 'Notice',
    });
    expect(EMERGENCY_HEADING_MAX_LENGTH).toBe(60);
    expect(EMERGENCY_BODY_MAX_LENGTH).toBe(280);
    expect(EMERGENCY_BODY_MAX_LINE_BREAKS).toBe(2);
    expect(EMERGENCY_DURATIONS_MINUTES).toEqual([15, 60, 240, 1440]);
    expect(EMERGENCY_DEFAULT_DURATION_MINUTES).toBe(60);
    expect(EMERGENCY_MAX_DURATION_MS).toBe(24 * 60 * 60 * 1000);
    expect(EMERGENCY_TRIGGERS_PER_HOUR).toBe(20);
    expect(EMERGENCY_TRIGGER_ROUTE_PER_MINUTE).toBe(30);
    expect(EMERGENCY_MAX_TARGET_DISPLAYS).toBe(200);
  });
});

describe('EmergencyTriggerRequestSchema', () => {
  const req = (o: Record<string, unknown> = {}) => ({
    severity: 'emergency',
    content: text(),
    durationMinutes: 60,
    target: { scope: 'all' },
    ...o,
  });

  it('accepts every severity, duration and scope', () => {
    for (const severity of EMERGENCY_SEVERITIES)
      expect(ok(EmergencyTriggerRequestSchema, req({ severity }))).toBe(true);
    for (const durationMinutes of EMERGENCY_DURATIONS_MINUTES)
      expect(ok(EmergencyTriggerRequestSchema, req({ durationMinutes }))).toBe(true);
    expect(
      ok(EmergencyTriggerRequestSchema, req({ target: { scope: 'screens', displayIds: [U(1)] } })),
    ).toBe(true);
  });

  it('takes the heading and body at their limits, and an empty body', () => {
    const h = 'H'.repeat(EMERGENCY_HEADING_MAX_LENGTH);
    const b = 'b'.repeat(EMERGENCY_BODY_MAX_LENGTH);
    expect(ok(EmergencyTriggerRequestSchema, req({ content: text(h, b) }))).toBe(true);
    expect(ok(EmergencyTriggerRequestSchema, req({ content: text('Fire drill', '') }))).toBe(true);
    expect(ok(EmergencyTriggerRequestSchema, req({ content: text(h + 'H') }))).toBe(false);
    expect(ok(EmergencyTriggerRequestSchema, req({ content: text('x', b + 'b') }))).toBe(false);
  });

  it('trims the text and keeps the line breaks of the body, at most two', () => {
    const parsed = EmergencyTriggerRequestSchema.parse(
      req({ content: text('  Lockdown  ', ' Stay inside.\nLock the doors.\nWait. ') }),
    );
    expect(parsed.content).toEqual({
      type: 'text',
      heading: 'Lockdown',
      body: 'Stay inside.\nLock the doors.\nWait.',
    });
    expect(ok(EmergencyTriggerRequestSchema, req({ content: text('x', 'a\nb\nc\nd') }))).toBe(
      false,
    );
    expect(ok(EmergencyTriggerRequestSchema, req({ content: text('x', '\n\n\n') }))).toBe(true); // trimmed to ''
  });

  it('refuses text the player could mis-draw', () => {
    for (const heading of [
      '',
      '   ',
      'a\nb',
      'tab\there',
      'rtl‮override',
      'nul\u0000',
      'lone \ud800',
    ])
      expect(
        ok(EmergencyTriggerRequestSchema, req({ content: text(heading) })),
        JSON.stringify(heading),
      ).toBe(false);
    for (const body of ['cr\r\nlf', 'a b', 'iso⁦late', 'c1\u0085'])
      expect(
        ok(EmergencyTriggerRequestSchema, req({ content: text('x', body) })),
        JSON.stringify(body),
      ).toBe(false);
  });

  it('refuses text that draws nothing, while keeping emoji joiners and accents', () => {
    for (const heading of [
      '\u200b',
      '\u3164',
      '\u2800',
      '\u180e',
      'Fire\u00ad',
      'a\u034fb',
      'tag\u{e0041}',
      '\ufff9x',
      'x\u206a',
      '...',
      'e\u0301\u0301\u0301\u0301\u0301',
    ])
      expect(
        ok(EmergencyTriggerRequestSchema, req({ content: text(heading) })),
        JSON.stringify(heading),
      ).toBe(false);
    expect(ok(EmergencyTriggerRequestSchema, req({ content: text('x', '\u200d\u200c') }))).toBe(
      false,
    );
    expect(ok(EmergencyTriggerRequestSchema, req({ content: text('x', '\u200b\n\u200b') }))).toBe(
      false,
    );
    for (const heading of [
      'Évacuez le bâtiment',
      '火災警報',
      '\u{1f468}\u200d\u{1f692} Fire crew on site',
      '\u26a0 Warning',
      'e\u0301\u0301\u0301\u0301',
      '१२३',
    ])
      expect(
        ok(EmergencyTriggerRequestSchema, req({ content: text(heading) })),
        JSON.stringify(heading),
      ).toBe(true);
  });

  it('refuses a duration off the list, an unknown severity, scope or content type', () => {
    for (const durationMinutes of [0, 1, 30, 59, 61, 120, 1439, 1441, 2880, '60', null])
      expect(
        ok(EmergencyTriggerRequestSchema, req({ durationMinutes })),
        String(durationMinutes),
      ).toBe(false);
    expect(ok(EmergencyTriggerRequestSchema, req({ severity: 'critical' }))).toBe(false);
    expect(
      ok(EmergencyTriggerRequestSchema, req({ target: { scope: 'group', groupId: U(1) } })),
    ).toBe(false);
    expect(ok(EmergencyTriggerRequestSchema, req({ content: { ...text(), type: 'image' } }))).toBe(
      false,
    );
  });

  it('bounds the screen list and refuses duplicates, empty lists and ids on scope all', () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => U(i + 1));
    expect(
      ok(
        EmergencyTriggerRequestSchema,
        req({ target: { scope: 'screens', displayIds: ids(200) } }),
      ),
    ).toBe(true);
    for (const target of [
      { scope: 'screens', displayIds: ids(201) },
      { scope: 'screens', displayIds: [] },
      { scope: 'screens', displayIds: [U(1), U(1)] },
      { scope: 'screens', displayIds: [U(1), U(1).toUpperCase()] },
      { scope: 'screens', displayIds: ['not-a-uuid'] },
      { scope: 'screens' },
      { scope: 'all', displayIds: [U(1)] },
    ])
      expect(
        ok(EmergencyTriggerRequestSchema, req({ target })),
        JSON.stringify(target).slice(0, 80),
      ).toBe(false);
  });

  it('refuses unknown fields everywhere, and a start time or an expiry the client picks', () => {
    for (const extra of [
      { startsAt: '2026-12-06T00:00:00Z' },
      { expiresAt: '2026-12-06T00:00:00Z' },
      { orgId: U(9) },
    ])
      expect(ok(EmergencyTriggerRequestSchema, req(extra))).toBe(false);
    expect(ok(EmergencyTriggerRequestSchema, req({ content: { ...text(), colour: '#f00' } }))).toBe(
      false,
    );
    expect(ok(EmergencyTriggerRequestSchema, req({ target: { scope: 'all', extra: 1 } }))).toBe(
      false,
    );
  });

  it('takes no body for a clear', () => {
    expect(ok(EmergencyClearRequestSchema, {})).toBe(true);
    expect(ok(EmergencyClearRequestSchema, { reason: 'drill over' })).toBe(false);
  });
});

const member = { id: U(7), displayName: 'Sam' };
const summary = (o: Record<string, unknown> = {}) => ({
  id: U(5),
  severity: 'warning',
  content: text(),
  scope: 'screens',
  status: 'active',
  createdAt: '2026-12-06T01:00:00.000Z',
  createdBy: member,
  expiresAt: '2026-12-06T02:00:00.000Z',
  clearedAt: null,
  clearedBy: null,
  screenCount: 12,
  showingCount: 10,
  reportedCount: 10,
  ...o,
});
const row = (o: Record<string, unknown> = {}) => ({
  display: { id: U(1), name: 'Foyer' },
  status: 'showing',
  firstReportedAt: '2026-12-06T01:00:08.000Z',
  lastReportAt: '2026-12-06T01:00:23.000Z',
  ...o,
});

describe('EmergencySummarySchema, list and detail (section 6)', () => {
  it('accepts an active, a cleared and an expired message', () => {
    expect(ok(EmergencySummarySchema, summary())).toBe(true);
    expect(ok(EmergencySummarySchema, summary({ createdBy: null, scope: 'all' }))).toBe(true);
    expect(
      ok(
        EmergencySummarySchema,
        summary({
          status: 'cleared',
          clearedAt: '2026-12-06T01:30:00.000Z',
          clearedBy: member,
          showingCount: 0,
        }),
      ),
    ).toBe(true);
    expect(ok(EmergencySummarySchema, summary({ status: 'expired', showingCount: 0 }))).toBe(true);
  });

  it('refuses inconsistent states and a lifetime over 24 hours', () => {
    for (const bad of [
      summary({ status: 'cleared', showingCount: 0 }),
      summary({ clearedAt: '2026-12-06T01:30:00.000Z' }),
      summary({ clearedBy: member }),
      summary({ showingCount: 13 }),
      summary({ status: 'expired' }),
      summary({ expiresAt: '2026-12-07T01:00:00.001Z' }),
      summary({ severity: 'critical' }),
      summary({ createdBy: { id: U(7), displayName: 'Sam', email: 'sam@example.com' } }),
      summary({ text: 'smuggled' }),
    ])
      expect(ok(EmergencySummarySchema, bad)).toBe(false);
    expect(ok(EmergencySummarySchema, summary({ expiresAt: '2026-12-07T01:00:00.000Z' }))).toBe(
      true,
    );
  });

  it('lists active and ended messages apart', () => {
    const ended = summary({ status: 'expired', showingCount: 0 });
    expect(ok(EmergencyListResponseSchema, { active: [summary()], recent: [ended] })).toBe(true);
    expect(ok(EmergencyListResponseSchema, { active: [ended], recent: [] })).toBe(false);
    expect(ok(EmergencyListResponseSchema, { active: [], recent: [summary()] })).toBe(false);
    expect(
      ok(EmergencyListResponseSchema, {
        active: [],
        recent: Array.from({ length: 51 }, () => ended),
      }),
    ).toBe(false);
    expect(ok(EmergencyListResponseSchema, { active: [], recent: [], next: null })).toBe(false);
  });

  it('gives each screen one of the six statuses', () => {
    expect(ok(EmergencyScreenRowSchema, row())).toBe(true);
    expect(ok(EmergencyScreenRowSchema, row({ status: 'waiting', firstReportedAt: null }))).toBe(
      true,
    );
    expect(ok(EmergencyScreenRowSchema, row({ status: 'not_reporting' }))).toBe(true);
    expect(
      ok(EmergencyScreenRowSchema, row({ status: 'player_too_old', firstReportedAt: null })),
    ).toBe(true);
    expect(
      ok(
        EmergencyScreenRowSchema,
        row({ status: 'no_player', firstReportedAt: null, lastReportAt: null }),
      ),
    ).toBe(true);
    expect(ok(EmergencyScreenRowSchema, row({ status: 'delivered' }))).toBe(false);
    expect(ok(EmergencyScreenRowSchema, row({ firstReportedAt: null }))).toBe(false);
    expect(ok(EmergencyScreenRowSchema, row({ playerVersion: '0.6.0' }))).toBe(false);
    expect(ok(EmergencyScreenRowSchema, row({ status: 'ended' }))).toBe(true);
  });

  it('keeps the detail rows and the counts of the message in step', () => {
    const one = { screenCount: 1, showingCount: 1, reportedCount: 1 };
    expect(ok(EmergencyDetailSchema, { message: summary(one), screens: [row()] })).toBe(true);
    const ended = summary({ ...one, status: 'expired', showingCount: 0 });
    expect(ok(EmergencyDetailSchema, { message: ended, screens: [row({ status: 'ended' })] })).toBe(
      true,
    );
    // A screen deleted after it reported keeps its delivery row, and has no screen row.
    expect(
      ok(EmergencyDetailSchema, {
        message: summary({ ...one, reportedCount: 2 }),
        screens: [row()],
      }),
    ).toBe(true);
    for (const bad of [
      { message: summary(one), screens: [row()], extra: 1 },
      { message: ended, screens: [row()] }, // an ended message still "showing"
      { message: summary(one), screens: [row({ status: 'ended' })] },
      { message: summary(), screens: [row()] }, // 12 screens, one row
      { message: summary({ ...one, showingCount: 0 }), screens: [row()] },
    ])
      expect(ok(EmergencyDetailSchema, bad)).toBe(false);
  });
});

describe('heartbeat version 2 (section 5.2)', () => {
  const v1 = (o: Record<string, unknown> = {}) => ({
    schemaVersion: 1,
    seq: 1,
    sentAt: '2026-12-06T00:00:00.000Z',
    displayId: U(3),
    downloadedPublicationId: U(2),
    activePublicationId: U(2),
    activeItemIndex: 0,
    playerState: 'playing',
    staging: null,
    errors: [],
    player: { version: 'player-web/0.6.0', storagePersisted: true, online: true },
    ...o,
  });
  const v2 = (o: Record<string, unknown> = {}) => v1({ schemaVersion: 2, emergency: null, ...o });
  const reply = (o: Record<string, unknown> = {}) => ({
    accepted: true,
    ignoredReason: null,
    desiredPublicationId: U(2),
    serverTime: '2026-12-06T00:00:01.000Z',
    nextHeartbeatInMs: 15_000,
    ...o,
  });
  const message = (o: Record<string, unknown> = {}) => ({
    id: U(5),
    severity: 'emergency',
    content: text(),
    remainingMs: 3_600_000,
    ...o,
  });

  it('numbers the versions', () => {
    expect(HEARTBEAT_SCHEMA_VERSION).toBe(1);
    expect(HEARTBEAT_SCHEMA_VERSION_V2).toBe(2);
  });

  it('accepts a version 2 report with and without a message on screen', () => {
    expect(ok(HeartbeatV2Schema, v2())).toBe(true);
    expect(ok(HeartbeatV2Schema, v2({ emergency: { id: U(5) } }))).toBe(true);
    expect(
      ok(
        HeartbeatV2Schema,
        v2({
          playerState: 'idle',
          activePublicationId: null,
          activeItemIndex: null,
          emergency: { id: U(5) },
        }),
      ),
    ).toBe(true);
  });

  it('requires emergency on version 2 and keeps every check of version 1', () => {
    const { emergency: _omit, ...missing }: Record<string, unknown> = v2();
    for (const bad of [
      missing,
      v2({ emergency: { id: 'nope' } }),
      v2({ emergency: { id: U(5), heading: 'smuggled' } }),
      v2({ emergency: U(5) }),
      v2({ activeItemIndex: null }),
      v2({ playerState: 'playing', activePublicationId: null, activeItemIndex: null }),
      v2({ staging: { publicationId: U(4), phase: 'downloading', assetsDone: 4, assetsTotal: 3 } }),
      v2({ telemetry: {} }),
      v2({ schemaVersion: 3 }),
    ])
      expect(ok(HeartbeatV2Schema, bad)).toBe(false);
  });

  it('leaves version 1 exactly as it was: a version 1 server refuses every version 2 report', () => {
    expect(ok(HeartbeatV1Schema, v1())).toBe(true);
    expect(ok(HeartbeatV1Schema, v1({ emergency: null }))).toBe(false);
    expect(ok(HeartbeatV1Schema, v2())).toBe(false);
    expect(ok(HeartbeatV1Schema, v2({ schemaVersion: 1 }))).toBe(false); // emergency is unknown to v1
    expect(ok(HeartbeatV2Schema, v1())).toBe(false);
    // Parsing keeps the field order of version 1, schemaVersion first.
    expect(Object.keys(HeartbeatV1Schema.parse(v1()))).toEqual(Object.keys(v1()));
  });

  it('routes each report to its version, and nothing else', () => {
    expect(HeartbeatSchema.parse(v1()).schemaVersion).toBe(1);
    const parsed = HeartbeatSchema.parse(v2({ emergency: { id: U(5) } }));
    expect(parsed.schemaVersion === 2 && parsed.emergency).toEqual({ id: U(5) });
    for (const bad of [
      v1({ schemaVersion: 3 }),
      v1({ schemaVersion: '1' }),
      v1({ emergency: null }),
    ])
      expect(ok(HeartbeatSchema, bad)).toBe(false);
  });

  it('a version 1 reply is the reply of today, and a version 1 player refuses a version 2 reply', () => {
    expect(HeartbeatResponseV1Schema).toBe(HeartbeatResponseSchema);
    expect(ok(HeartbeatResponseSchema, reply())).toBe(true);
    expect(ok(HeartbeatResponseSchema, reply({ emergency: null }))).toBe(false);
    expect(ok(HeartbeatResponseSchema, reply({ emergency: message() }))).toBe(false);
  });

  it('a version 2 reply names one message or none, and needs the field', () => {
    expect(ok(HeartbeatResponseV2Schema, reply({ emergency: null }))).toBe(true);
    expect(ok(HeartbeatResponseV2Schema, reply({ emergency: message() }))).toBe(true);
    expect(ok(HeartbeatResponseV2Schema, reply())).toBe(false);
    expect(ok(HeartbeatResponseV2Schema, reply({ emergency: [message()] }))).toBe(false);
  });

  it('bounds the remaining time to 1 ms to 24 hours, whole milliseconds', () => {
    expect(ok(EmergencyHeartbeatMessageSchema, message({ remainingMs: 1 }))).toBe(true);
    expect(
      ok(EmergencyHeartbeatMessageSchema, message({ remainingMs: EMERGENCY_MAX_DURATION_MS })),
    ).toBe(true);
    for (const remainingMs of [0, -1, 1.5, EMERGENCY_MAX_DURATION_MS + 1, '1000', null])
      expect(
        ok(EmergencyHeartbeatMessageSchema, message({ remainingMs })),
        String(remainingMs),
      ).toBe(false);
  });

  it('carries no expiry time, sender, target or field the player does not draw', () => {
    for (const extra of [
      { expiresAt: '2026-12-06T02:00:00.000Z' },
      { createdBy: member },
      { scope: 'all' },
      { url: 'https://example.com/a.png' },
    ])
      expect(ok(EmergencyHeartbeatMessageSchema, message(extra)), Object.keys(extra)[0]).toBe(
        false,
      );
    expect(
      ok(EmergencyHeartbeatMessageSchema, message({ content: { ...text(), html: '<b>x</b>' } })),
    ).toBe(false);
    expect(ok(EmergencyHeartbeatMessageSchema, message({ content: text('x'.repeat(61)) }))).toBe(
      false,
    );
  });
});

describe('audit actions of emergency messages (section 7)', () => {
  it('are in the one list of audit actions since step 3 writes them, with their category', () => {
    for (const action of ['emergency.trigger', 'emergency.clear']) {
      expect(AUDIT_ACTIONS as readonly string[]).toContain(action);
    }
    expect(AUDIT_CATEGORIES as readonly string[]).toContain('emergency');
  });

  it('record no text of the message: the detail is closed', () => {
    type Trigger = AuditEventShapes['emergency.trigger']['detail'];
    type Clear = AuditEventShapes['emergency.clear']['detail'];
    expectTypeOf<Extract<Trigger, { severity: unknown }>>().toEqualTypeOf<{
      readonly severity: 'emergency' | 'warning' | 'notice';
      readonly scope: 'all' | 'screens';
      readonly screens: number;
      readonly expiresAt: string;
    }>();
    // The hourly limit, and the licence's limits (parked screens, section 3.12).
    expectTypeOf<Extract<Trigger, { reason: unknown }>>().toEqualTypeOf<{
      readonly reason: 'rate_limited' | 'licence_restricted';
    }>();
    expectTypeOf<Clear>().toEqualTypeOf<null>();
    const withHeading: Trigger = {
      severity: 'notice',
      scope: 'all',
      screens: 1,
      expiresAt: '',
      // @ts-expect-error -- the heading is content, never in an audit row
      heading: 'x',
    };
    expect(withHeading).toBeDefined();
  });
});
