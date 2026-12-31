// The device's memory of the server's last answer about closures: its supervisor
// (@tinnox/player-state/closures-route; docs/wayfinding-kiosk-closures-design.md 5.1). Only the
// device build loads this file.
import {
  closuresPath,
  KEPT_CLOSURES_MAX_BYTES,
  KeepClosuresResponseSchema,
  KeptClosuresResponseSchema,
  type KeepClosuresRequest,
  type KeptClosures,
} from '@tinnox/player-state/closures-route';
import type { ClosuresMemory } from '../core/closures.ts';
import { LocalFault, type LocalTransport } from './local-transport.ts';

/** Deadline of one call: the supervisor answers from memory. */
const TIMEOUT_MS = 5_000;

export function deviceClosures(transport: LocalTransport, registrationId: string): ClosuresMemory {
  const path = closuresPath(registrationId);
  /** Of what the supervisor holds, as this page last saw it; null when it cannot say. */
  let version: number | null = null;
  /** A supervisor of an older release has no such address, and logs each request it refuses. */
  let absent = false;

  // What comes back is judged as an answer of the server is: its size, then its schema.
  const read = async (): Promise<KeptClosures | null> => {
    const answer = await transport.readInMemory('closures', path, KEPT_CLOSURES_MAX_BYTES);
    if (!('bytes' in answer)) {
      absent = answer.status === 404;
      if (absent) return null;
      throw new LocalFault('status', 'closures: refused', { status: answer.status });
    }
    const json: unknown = JSON.parse(new TextDecoder().decode(answer.bytes));
    const held = KeptClosuresResponseSchema.parse(json);
    version = held.version;
    return held.closures;
  };

  return {
    read,
    keep: async (maps, ageMs, signal) => {
      if (absent) return;
      if (version === null) await read();
      if (version === null) return;
      const body: KeepClosuresRequest = { version, ageMs: ageMs(), maps };
      // Unknown until the supervisor has answered: a write that failed may still arrive there.
      version = null;
      const { status, json } = await transport.json('closures', 'PUT', path, body, {
        timeoutMs: TIMEOUT_MS,
        signal,
      });
      // Refused where another took the place meanwhile: the next answer reads the version again.
      if (status === 200) version = KeepClosuresResponseSchema.parse(json).version;
    },
  };
}
