import { createHash } from 'node:crypto';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  AppIdSchema,
  HeartbeatResponseSchema,
  HeartbeatSchema,
  ManifestSchema,
  ManifestV3Schema,
  PublicationIdSchema,
  manifestEtag,
  publicationIdFromEtag,
} from '@tinnox/contracts';
import { HOLDING_APP_ID, type HoldingDisplay } from '@tinnox/domain';
import { holdingIdOf, holdingManifestOf } from './holding.ts';

// docs/licence-email-phase-design.md sections 6.2 and 6.3, and slice E1's UUID check.

const DISPLAY: HoldingDisplay = {
  id: '3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b',
  canvas: { width: 1920, height: 1080 },
  contentRect: null,
  rotation: 0,
  workingHours: null,
  timeZone: 'Australia/Sydney',
};

const V8 = /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('holdingManifestOf (section 6.3)', () => {
  it('is a manifest version 3 of one text item: "Screen paused", white on dark slate blue', () => {
    const manifest = holdingManifestOf(DISPLAY);
    expect(ManifestV3Schema.safeParse(manifest).success).toBe(true);
    expect(ManifestSchema.safeParse(manifest).success).toBe(true);
    expect(manifest).toEqual({
      schemaVersion: 3,
      publicationId: holdingIdOf(DISPLAY),
      displayId: DISPLAY.id,
      createdAt: '2026-12-18T00:00:00.000Z',
      canvas: { width: 1920, height: 1080 },
      contentRect: null,
      muted: true,
      timeZone: 'Australia/Sydney',
      transition: 'cut',
      shuffle: false,
      rotation: 0,
      workingHours: null,
      assets: [
        {
          kind: 'app',
          appId: HOLDING_APP_ID,
          durationMs: 60000,
          content: {
            type: 'text',
            settings: {
              heading: 'Screen paused',
              body: 'The owner can turn it back on.',
              textColour: '#ffffff',
              backgroundColour: '#1e2a3a',
            },
          },
        },
      ],
    });
  });

  it("keeps the screen's own content rectangle, rotation, time zone and working hours", () => {
    const hours = [null, { start: '08:00', end: '18:00' }, null, null, null, null, null];
    const display: HoldingDisplay = {
      ...DISPLAY,
      canvas: { width: 1080, height: 1920 },
      contentRect: { x: 0, y: 0, width: 1080, height: 1600 },
      rotation: 90,
      workingHours: hours,
      timeZone: 'Australia/Perth',
    };
    const manifest = holdingManifestOf(display);
    expect(ManifestV3Schema.safeParse(manifest).success).toBe(true);
    expect(manifest).toMatchObject({
      canvas: { width: 1080, height: 1920 },
      contentRect: { x: 0, y: 0, width: 1080, height: 1600 },
      rotation: 90,
      workingHours: hours,
      timeZone: 'Australia/Perth',
    });
  });

  it('refuses a display that no manifest can carry', () => {
    expect(() => holdingManifestOf({ ...DISPLAY, timeZone: 'Not/AZone' })).toThrow();
    expect(() =>
      holdingManifestOf({ ...DISPLAY, contentRect: { x: 0, y: 0, width: 4000, height: 10 } }),
    ).toThrow();
  });
});

describe('holdingIdOf (section 6.3)', () => {
  it('is the SHA-256 of "tinnox-holding/1", the display id and the canonical JSON, as a version 8 UUID', () => {
    // Worked out by hand from the design's recipe with node:crypto: the three parts joined by a
    // line feed, the manifest without its id with every object's keys in code-point order.
    const body = {
      assets: [
        {
          appId: HOLDING_APP_ID,
          content: {
            settings: {
              backgroundColour: '#1e2a3a',
              body: 'The owner can turn it back on.',
              heading: 'Screen paused',
              textColour: '#ffffff',
            },
            type: 'text',
          },
          durationMs: 60000,
          kind: 'app',
        },
      ],
      canvas: { height: 1080, width: 1920 },
      contentRect: null,
      createdAt: '2026-12-18T00:00:00.000Z',
      displayId: DISPLAY.id,
      muted: true,
      rotation: 0,
      schemaVersion: 3,
      shuffle: false,
      timeZone: 'Australia/Sydney',
      transition: 'cut',
      workingHours: null,
    };
    const digest = createHash('sha256')
      .update(['tinnox-holding/1', DISPLAY.id, JSON.stringify(body)].join('\n'), 'utf8')
      .digest();
    digest[6] = ((digest[6] ?? 0) & 0x0f) | 0x80;
    digest[8] = ((digest[8] ?? 0) & 0x3f) | 0x80;
    const hex = digest.subarray(0, 16).toString('hex');
    const expected = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    expect(holdingIdOf(DISPLAY)).toBe(expected);
    expect(holdingIdOf(DISPLAY)).toMatch(V8);
  });

  it('is stable, and new for any change of the screen or of what it shows', () => {
    const id = holdingIdOf(DISPLAY);
    expect(holdingIdOf({ ...DISPLAY })).toBe(id);
    const changed: HoldingDisplay[] = [
      { ...DISPLAY, id: '3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6c' },
      { ...DISPLAY, canvas: { width: 1920, height: 1200 } },
      { ...DISPLAY, contentRect: { x: 0, y: 0, width: 1920, height: 1000 } },
      { ...DISPLAY, rotation: 180 },
      { ...DISPLAY, timeZone: 'Australia/Brisbane' },
      {
        ...DISPLAY,
        workingHours: [null, { start: '08:00', end: '18:00' }, null, null, null, null, null],
      },
    ];
    const ids = changed.map(holdingIdOf);
    expect(new Set([id, ...ids]).size).toBe(changed.length + 1);
  });

  it('is never a version 4 id, for any display id', () => {
    fc.assert(
      fc.property(fc.uuid({ version: 4 }), (displayId) => {
        const holding = holdingIdOf({ ...DISPLAY, id: displayId });
        expect(holding).toMatch(V8);
        expect(holding).not.toBe(displayId);
      }),
    );
  });
});

describe('HOLDING_APP_ID', () => {
  it('is the version 8 UUID of "tinnox-holding-app/1", as its comment says', () => {
    const digest = createHash('sha256').update('tinnox-holding-app/1').digest().subarray(0, 16);
    digest[6] = ((digest[6] ?? 0) & 0x0f) | 0x80;
    digest[8] = ((digest[8] ?? 0) & 0x3f) | 0x80;
    const hex = digest.toString('hex');
    expect(HOLDING_APP_ID).toBe(
      `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`,
    );
  });
});

describe('the UUID check of slice E1: every check that reads a publication id takes version 8', () => {
  const id = holdingIdOf(DISPLAY);

  it('passes the publication id, the app id and the ETag', () => {
    expect(PublicationIdSchema.safeParse(id).success).toBe(true);
    expect(AppIdSchema.safeParse(HOLDING_APP_ID).success).toBe(true);
    expect(publicationIdFromEtag(manifestEtag(id))).toBe(id);
    expect(publicationIdFromEtag(`W/${manifestEtag(id)}`)).toBe(id);
  });

  it('passes a heartbeat that reports it, and a reply that names it as the desired publication', () => {
    const report = {
      schemaVersion: 1,
      seq: 1,
      sentAt: '2027-03-01T00:00:00.000Z',
      displayId: DISPLAY.id,
      downloadedPublicationId: id,
      activePublicationId: id,
      activeItemIndex: 0,
      playerState: 'playing',
      staging: null,
      errors: [],
      player: { version: 'player-web/0.3.0', storagePersisted: true, online: true },
    };
    expect(HeartbeatSchema.safeParse(report).success).toBe(true);
    expect(
      HeartbeatResponseSchema.safeParse({
        accepted: true,
        ignoredReason: null,
        desiredPublicationId: id,
        serverTime: '2027-03-01T00:00:00.000Z',
        nextHeartbeatInMs: 30000,
      }).success,
    ).toBe(true);
  });
});
