// The device's memory of the server's last answer about closures: its supervisor
// (@tinnox/player-state/closures-route; docs/wayfinding-kiosk-closures-design.md 5.1). Only the
// device build loads this file.
import {
  closuresPath,
  KEPT_CLOSURES_MAX_BYTES,
  KeptClosuresResponseSchema,
} from '@tinnox/player-state/closures-route';
import type { ClosuresMemory } from '../core/closures.ts';
import type { LocalTransport } from './local-transport.ts';

/** Deadline of one call: the supervisor answers from memory. */
const TIMEOUT_MS = 5_000;

export function deviceClosures(transport: LocalTransport, registrationId: string): ClosuresMemory {
  const path = closuresPath(registrationId);
  /** A supervisor of an older release has no such address, and logs each request it refuses. */
  let absent = false;
  return {
    // What comes back is judged as an answer of the server is: its size, then its schema.
    read: async () => {
      const answer = await transport.readInMemory('closures', path, KEPT_CLOSURES_MAX_BYTES);
      if (!('bytes' in answer)) return null;
      const json: unknown = JSON.parse(new TextDecoder().decode(answer.bytes));
      return KeptClosuresResponseSchema.parse(json).closures;
    },
    keep: async (closures, signal) => {
      if (absent) return;
      const { status } = await transport.json('closures', 'PUT', path, closures, {
        timeoutMs: TIMEOUT_MS,
        signal,
      });
      absent = status === 404;
    },
  };
}
