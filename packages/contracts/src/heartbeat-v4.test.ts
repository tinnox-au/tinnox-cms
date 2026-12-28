import { describe, expect, it } from 'vitest';
import {
  HEARTBEAT_SCHEMA_VERSION_V4,
  HeartbeatResponseV2Schema,
  HeartbeatResponseV4Schema,
  HeartbeatSchema,
  HeartbeatV3Schema,
  HeartbeatV4Schema,
  REPORTED_SOUNDS,
} from './index.ts';

// Heartbeat version 4: version 3 and `sound`, and a reply with the screen's sound setting
// (docs/sound-on-screens-design.md section 2).

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ok = (schema: { safeParse(v: unknown): { success: boolean } }, v: unknown) =>
  schema.safeParse(v).success;

const v3 = (o: Record<string, unknown> = {}) => ({
  schemaVersion: 3,
  seq: 1,
  sentAt: '2026-12-28T00:00:00.000Z',
  displayId: U(3),
  downloadedPublicationId: U(2),
  activePublicationId: U(2),
  activeItemIndex: 0,
  playerState: 'playing',
  staging: null,
  errors: [],
  player: { version: 'player-web/0.14.0', storagePersisted: true, online: true },
  emergency: null,
  run: U(9),
  ...o,
});
const v4 = (o: Record<string, unknown> = {}) => v3({ schemaVersion: 4, sound: 'on', ...o });

describe('HeartbeatV4Schema', () => {
  it('is version 3 and one of the three words for sound', () => {
    expect(HEARTBEAT_SCHEMA_VERSION_V4).toBe(4);
    expect(REPORTED_SOUNDS).toEqual(['on', 'muted', 'blocked']);
    for (const sound of REPORTED_SOUNDS) expect(ok(HeartbeatV4Schema, v4({ sound }))).toBe(true);
    expect(ok(HeartbeatV4Schema, v4({ emergency: { id: U(5) } }))).toBe(true);
  });

  it('requires the sound and keeps every check of version 3', () => {
    const missing = (field: string) =>
      Object.fromEntries(Object.entries(v4()).filter(([key]) => key !== field));
    for (const bad of [
      missing('sound'),
      missing('run'),
      missing('emergency'),
      v4({ sound: null }),
      v4({ sound: 'off' }),
      v4({ sound: { muted: true, volume: 0 } }),
      v4({ run: 'not-a-uuid' }),
      v4({ activeItemIndex: null }),
      v4({ activePublicationId: null, activeItemIndex: null }),
      v4({ staging: { publicationId: U(4), phase: 'downloading', assetsDone: 4, assetsTotal: 3 } }),
      v4({ volume: 50 }),
      v4({ schemaVersion: 3 }),
      v4({ schemaVersion: 5 }),
    ])
      expect(ok(HeartbeatV4Schema, bad), JSON.stringify(bad)).toBe(false);
  });

  it('leaves version 3 as it was, and is one of the versions the contract knows', () => {
    expect(ok(HeartbeatV3Schema, v3({ sound: 'on' }))).toBe(false);
    expect(ok(HeartbeatV3Schema, v4())).toBe(false);
    const parsed = HeartbeatSchema.parse(v4());
    expect(parsed.schemaVersion === 4 && parsed.sound).toBe('on');
    expect(HeartbeatSchema.parse(v3()).schemaVersion).toBe(3);
    expect(ok(HeartbeatSchema, v3({ sound: 'on' }))).toBe(false);
  });
});

describe('HeartbeatResponseV4Schema', () => {
  const reply = (o: Record<string, unknown> = {}) => ({
    accepted: true,
    ignoredReason: null,
    desiredPublicationId: U(2),
    serverTime: '2026-12-28T00:00:00.000Z',
    nextHeartbeatInMs: 15_000,
    emergency: null,
    ...o,
  });

  it('is the version 2 reply and the setting, never without one', () => {
    expect(ok(HeartbeatResponseV4Schema, reply({ sound: { muted: false, volume: 70 } }))).toBe(
      true,
    );
    for (const bad of [
      reply(),
      reply({ sound: null }),
      reply({ sound: { muted: false } }),
      reply({ sound: { muted: false, volume: 101 } }),
      reply({ sound: { muted: false, volume: 70, zone: 1 } }),
      reply({ sound: { muted: true, volume: 0 }, emergency: undefined }),
    ])
      expect(ok(HeartbeatResponseV4Schema, bad), JSON.stringify(bad)).toBe(false);
  });

  it('is refused by a player that reads the version 2 reply', () => {
    expect(ok(HeartbeatResponseV2Schema, reply({ sound: { muted: true, volume: 0 } }))).toBe(false);
  });
});
