import { describe, expect, it } from 'vitest';
import {
  HEARTBEAT_SCHEMA_VERSION_V3,
  HeartbeatSchema,
  HeartbeatV1Schema,
  HeartbeatV2Schema,
  HeartbeatV3Schema,
} from './index.ts';

// Heartbeat version 3: version 2 and `run` (docs/licence-copied-players-design.md section 6.1).

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ok = (schema: { safeParse(v: unknown): { success: boolean } }, v: unknown) =>
  schema.safeParse(v).success;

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
const v3 = (o: Record<string, unknown> = {}) => v2({ schemaVersion: 3, run: U(9), ...o });

describe('HeartbeatV3Schema', () => {
  it('is version 3', () => {
    expect(HEARTBEAT_SCHEMA_VERSION_V3).toBe(3);
  });

  it('accepts version 2 and a run, with and without a message on screen', () => {
    expect(ok(HeartbeatV3Schema, v3())).toBe(true);
    expect(ok(HeartbeatV3Schema, v3({ emergency: { id: U(5) } }))).toBe(true);
  });

  it('requires a well-formed run and keeps every check of version 2', () => {
    const { run: _run, ...noRun }: Record<string, unknown> = v3();
    const { emergency: _e, ...noEmergency }: Record<string, unknown> = v3();
    for (const bad of [
      noRun,
      noEmergency,
      v3({ run: null }),
      v3({ run: '' }),
      v3({ run: 'not-a-uuid' }),
      v3({ run: 42 }),
      v3({ run: { id: U(9) } }),
      v3({ activeItemIndex: null }),
      v3({ playerState: 'playing', activePublicationId: null, activeItemIndex: null }),
      v3({ staging: { publicationId: U(4), phase: 'downloading', assetsDone: 4, assetsTotal: 3 } }),
      v3({ telemetry: {} }),
      v3({ schemaVersion: 2 }),
      v3({ schemaVersion: 4 }),
    ])
      expect(ok(HeartbeatV3Schema, bad)).toBe(false);
  });

  it('leaves versions 1 and 2 as they were: neither takes a run', () => {
    expect(ok(HeartbeatV2Schema, v2({ run: U(9) }))).toBe(false);
    expect(ok(HeartbeatV1Schema, v1({ run: U(9) }))).toBe(false);
    expect(ok(HeartbeatV2Schema, v3())).toBe(false);
    expect(ok(HeartbeatV1Schema, v3())).toBe(false);
  });

  it('is one of the versions the contract knows', () => {
    const parsed = HeartbeatSchema.parse(v3());
    expect(parsed.schemaVersion === 3 && parsed.run).toBe(U(9));
    expect(HeartbeatSchema.parse(v2()).schemaVersion).toBe(2);
    expect(ok(HeartbeatSchema, v2({ run: U(9) }))).toBe(false);
  });
});
