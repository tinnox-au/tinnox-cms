// The lifetime of an emergency message on the player: the six rules of
// docs/portal-v2/stage-c-emergency.md section 4, and that no ordering of replies, failures, timers
// and clock changes leaves a message up after its countdown or after the server stopped naming it.
import type { EmergencyHeartbeatMessage } from '@tinnox/contracts';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EmergencyState, type ShownEmergency } from './emergency.ts';

const A = '0b1e0f8a-7c2d-4e5f-9a6b-1c2d3e4f5a61';
const B = '0b1e0f8a-7c2d-4e5f-9a6b-1c2d3e4f5a62';

function message(
  id: string,
  remainingMs: number,
  heading = 'Evacuate now',
): EmergencyHeartbeatMessage {
  return {
    id,
    severity: 'emergency',
    content: { type: 'text', heading, body: 'Use the nearest exit.' },
    remainingMs,
  };
}

/** A monotonic clock and timers the test moves by hand. */
function harness() {
  let now = 1_000;
  let timers: { at: number; run: () => void; live: boolean }[] = [];
  const changes: (ShownEmergency | null)[] = [];
  const state = new EmergencyState({
    clock: { now: () => now },
    setTimer: (run, ms) => {
      const timer = { at: now + ms, run, live: true };
      timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
    onChange: (shown) => changes.push(shown),
  });
  return {
    state,
    changes,
    get now() {
      return now;
    },
    /** Moves the clock and fires the timers due, as the browser would. */
    advance(ms: number, fireTimers = true) {
      now += ms;
      if (!fireTimers) return;
      const due = timers.filter((t) => t.live && t.at <= now);
      timers = timers.filter((t) => !due.includes(t));
      for (const t of due) if (t.live) t.run();
    },
    liveTimers: () => timers.filter((t) => t.live).length,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('emergency message lifetime (stage-c-emergency.md section 4)', () => {
  it('rule 1: counts the time left from the moment the heartbeat was sent, on the monotonic clock', () => {
    const h = harness();
    const sentAt = h.now;
    // The reply took 4 s to arrive; 10 s were left on the server.
    h.advance(4_000);
    h.state.applyReply(message(A, 10_000), sentAt);
    expect(h.state.shown?.message.id).toBe(A);
    expect(h.state.shown?.endsAtMs).toBe(sentAt + 10_000);
    h.advance(5_999);
    expect(h.state.shown).not.toBeNull();
    h.advance(1);
    expect(h.state.shown).toBeNull();
  });

  it('rule 1: a wall clock that jumps by days, either way, changes nothing', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-06T10:00:00Z'));
    const h = harness();
    h.state.applyReply(message(A, 60_000), h.now);
    vi.setSystemTime(new Date('2027-12-06T10:00:00Z'));
    expect(h.state.shown?.message.id).toBe(A);
    vi.setSystemTime(new Date('2001-01-01T00:00:00Z'));
    h.advance(59_000);
    expect(h.state.shown?.message.id).toBe(A);
    h.advance(1_000);
    expect(h.state.shown).toBeNull();
  });

  it('rule 2: a reply that names no message takes it down at once', () => {
    const h = harness();
    h.state.applyReply(message(A, 60_000), h.now);
    h.state.applyReply(null, h.now);
    expect(h.state.shown).toBeNull();
    expect(h.changes.map((c) => c?.message.id ?? null)).toEqual([A, null]);
    expect(h.liveTimers()).toBe(0);
  });

  it('rule 2: a reply that names another message replaces it at once', () => {
    const h = harness();
    h.state.applyReply(message(A, 60_000), h.now);
    h.state.applyReply(message(B, 30_000), h.now);
    expect(h.state.shown?.message.id).toBe(B);
    expect(h.changes.map((c) => c?.message.id ?? null)).toEqual([A, B]);
    // A taken down by another message may be named again when that one ends (a higher one cleared).
    h.state.applyReply(message(A, 40_000), h.now);
    expect(h.state.shown?.message.id).toBe(A);
  });

  it('rule 2: the same message refreshes the countdown without drawing it again', () => {
    const h = harness();
    h.state.applyReply(message(A, 20_000), h.now);
    h.advance(15_000);
    h.state.applyReply(message(A, 20_000), h.now);
    h.advance(15_000);
    expect(h.state.shown?.message.id).toBe(A);
    expect(h.changes).toHaveLength(1);
    expect(h.liveTimers()).toBe(1);
  });

  it('rule 2: a reply that says the same id has other text is drawn as it says', () => {
    const h = harness();
    h.state.applyReply(message(A, 20_000), h.now);
    h.state.applyReply(message(A, 20_000, 'Shelter in place'), h.now);
    expect(h.changes.map((c) => c?.message.content.heading)).toEqual([
      'Evacuate now',
      'Shelter in place',
    ]);
  });

  it('rule 3: the countdown reaching zero takes the message down, by the timer', () => {
    const h = harness();
    h.state.applyReply(message(A, 15_000), h.now);
    h.advance(15_000);
    expect(h.changes.map((c) => c?.message.id ?? null)).toEqual([A, null]);
  });

  it('rule 3: and without the timer, at the next look (a timer that never fired)', () => {
    const h = harness();
    h.state.applyReply(message(A, 15_000), h.now);
    h.advance(20_000, false);
    expect(h.state.shown).toBeNull();
    expect(h.changes.map((c) => c?.message.id ?? null)).toEqual([A, null]);
  });

  it('rule 3: a timer that fires early waits again and does not take the message down', () => {
    let now = 0;
    const runs: (() => void)[] = [];
    const changes: (ShownEmergency | null)[] = [];
    const state = new EmergencyState({
      clock: { now: () => now },
      setTimer: (run) => {
        runs.push(run);
        return () => undefined;
      },
      onChange: (shown) => changes.push(shown),
    });
    state.applyReply(message(A, 10_000), 0);
    now = 9_990;
    runs.shift()?.();
    expect(state.shown?.message.id).toBe(A);
    expect(runs).toHaveLength(1);
    now = 10_000;
    runs.shift()?.();
    expect(changes.map((c) => c?.message.id ?? null)).toEqual([A, null]);
  });

  it('rule 3: a message whose time ran out before its reply arrived is never shown', () => {
    const h = harness();
    const sentAt = h.now;
    h.advance(5_000);
    h.state.applyReply(message(A, 5_000), sentAt);
    expect(h.state.shown).toBeNull();
    expect(h.changes).toEqual([]);
  });

  it('rule 3: a message whose countdown ran out is not shown again by a later reply', () => {
    const h = harness();
    h.state.applyReply(message(A, 10_000), h.now);
    h.advance(10_000);
    expect(h.state.shown).toBeNull();
    // The server's own expiry is a round trip later; a reply sent meanwhile still names it.
    h.state.applyReply(message(A, 800), h.now);
    expect(h.state.shown).toBeNull();
    expect(h.changes.map((c) => c?.message.id ?? null)).toEqual([A, null]);
    // Another message is shown as usual.
    h.state.applyReply(message(B, 10_000), h.now);
    expect(h.state.shown?.message.id).toBe(B);
  });

  it('rule 4: with no reply, nothing changes until the countdown ends', () => {
    const h = harness();
    h.state.applyReply(message(A, 24 * 60 * 60_000), h.now);
    // A day of failed heartbeats: the player only looks at the countdown.
    for (let i = 0; i < 24 * 60; i += 1) {
      h.advance(59_000);
      h.state.check();
      if (i < 24 * 60 - 1) expect(h.state.shown?.message.id).toBe(A);
    }
    h.advance(24 * 60 * 1_000);
    expect(h.state.shown).toBeNull();
  });

  it('rule 5: a new state, as after any restart, holds no message', () => {
    const h = harness();
    expect(h.state.shown).toBeNull();
    expect(h.changes).toEqual([]);
  });

  it('rule 6: once disposed (revoked, reset), it shows nothing, whatever arrives later', () => {
    const h = harness();
    h.state.applyReply(message(A, 60_000), h.now);
    h.state.dispose();
    expect(h.state.shown).toBeNull();
    h.state.applyReply(message(B, 60_000), h.now);
    expect(h.state.shown).toBeNull();
    expect(h.changes.map((c) => c?.message.id ?? null)).toEqual([A, null]);
    expect(h.liveTimers()).toBe(0);
  });
});

type Event =
  | { kind: 'reply'; id: 0 | 1 | 2 | null; remainingMs: number; delayMs: number }
  | { kind: 'advance'; ms: number; timers: boolean }
  | { kind: 'failure' }
  | { kind: 'dispose' };

const eventArb: fc.Arbitrary<Event> = fc.oneof(
  fc.record({
    kind: fc.constant('reply' as const),
    id: fc.constantFrom(0 as const, 1 as const, 2 as const, null),
    remainingMs: fc.integer({ min: 1, max: 120_000 }),
    delayMs: fc.integer({ min: 0, max: 15_000 }),
  }),
  fc.record({
    kind: fc.constant('advance' as const),
    ms: fc.integer({ min: 0, max: 90_000 }),
    timers: fc.boolean(),
  }),
  fc.constant({ kind: 'failure' as const }),
  fc.constant({ kind: 'dispose' as const }),
);

const IDS = [A, B, '0b1e0f8a-7c2d-4e5f-9a6b-1c2d3e4f5a63'] as const;

describe('emergency message lifetime, in any order of events', () => {
  it('never shows a message past its countdown, after a reply that stopped naming it, or after dispose', () => {
    fc.assert(
      fc.property(fc.array(eventArb, { maxLength: 60 }), (events) => {
        const h = harness();
        /** What the last reply allowed: the id and when it ends; null after none or dispose. */
        let allowed: { id: string; endsAtMs: number } | null = null;
        let disposed = false;
        let drawn: string | null = null;
        const seen = (): void => {
          const last = h.changes.at(-1);
          drawn = last === undefined ? drawn : (last?.message.id ?? null);
        };
        for (const event of events) {
          if (event.kind === 'reply') {
            const sentAt = h.now;
            h.advance(event.delayMs);
            const id = event.id === null ? null : IDS[event.id];
            h.state.applyReply(id === null ? null : message(id, event.remainingMs), sentAt);
            allowed = disposed || id === null ? null : { id, endsAtMs: sentAt + event.remainingMs };
          } else if (event.kind === 'advance') {
            h.advance(event.ms, event.timers);
          } else if (event.kind === 'failure') {
            h.state.check();
          } else {
            h.state.dispose();
            disposed = true;
            allowed = null;
          }
          const shown = h.state.shown;
          seen();
          if (shown !== null) {
            expect(disposed).toBe(false);
            expect(allowed?.id).toBe(shown.message.id);
            expect(h.now).toBeLessThan(shown.endsAtMs);
            expect(shown.endsAtMs).toBeLessThanOrEqual(allowed?.endsAtMs ?? -1);
          }
          // What was last drawn is what is shown: no stale drawing is left behind.
          expect(drawn).toBe(shown?.message.id ?? null);
        }
      }),
      { numRuns: 500 },
    );
  });
});
