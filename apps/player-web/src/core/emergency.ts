import type { EmergencyHeartbeatMessage } from '@tinnox/contracts';
import type { Clock } from './types.ts';

/**
 * The emergency message the player shows, and when it takes it down (CMS-14,
 * docs/portal-v2/stage-c-emergency.md section 4). Held in memory only: nothing is written to the
 * state store, so after any restart there is none until a reply names one (rule 5).
 *
 * Every time here is on a clock the wall clock cannot move (`monotonicClock`): the player never
 * compares a server time with its own (rule 1). A reply's `remainingMs` is counted from the moment
 * its heartbeat was sent, not from when the reply arrived: the server measured the time left after
 * the request reached it, so counting from the send can only end the message a round trip early,
 * never late, however slow the reply was.
 */

/** What a version 2 reply said about messages, or nothing (a version 1 reply, or no reply at all). */
export type EmergencyReply = EmergencyHeartbeatMessage | null;

/** A message on screen: the reply's message and when it ends, on the monotonic clock. */
export interface ShownEmergency {
  readonly message: EmergencyHeartbeatMessage;
  readonly endsAtMs: number;
}

/** Ids whose countdown ran out, so that a late reply cannot show them again. Bounded. */
const ENDED_KEPT = 64;

export interface EmergencyStateDeps {
  /** The monotonic clock. */
  readonly clock: Clock;
  /** Calls `run` after `ms`; returns a cancel. The countdown never relies on it alone. */
  readonly setTimer: (run: () => void, ms: number) => () => void;
  /** The message to draw changed: a message, or none. Not called for a refresh of the same one. */
  readonly onChange: (shown: ShownEmergency | null) => void;
}

export class EmergencyState {
  readonly #deps: EmergencyStateDeps;
  #shown: ShownEmergency | null = null;
  #cancelTimer: (() => void) | null = null;
  readonly #ended: string[] = [];
  #disposed = false;

  constructor(deps: EmergencyStateDeps) {
    this.#deps = deps;
  }

  /** The message drawn now, after taking down one whose countdown has run out. */
  get shown(): ShownEmergency | null {
    this.check();
    return this.#shown;
  }

  /**
   * A version 2 reply arrived to the heartbeat sent at `sentAtMs` (monotonic). Rule 2: a reply
   * that names no message, or another one, takes the old one down at once; the same one refreshes
   * the countdown. A message whose time has already run out by now is not shown.
   */
  applyReply(reply: EmergencyReply, sentAtMs: number): void {
    if (this.#disposed) return;
    const now = this.#deps.clock.now();
    if (reply === null) {
      this.#set(null);
      return;
    }
    const endsAtMs = sentAtMs + reply.remainingMs;
    if (endsAtMs <= now || this.#ended.includes(reply.id)) {
      this.#markEnded(reply.id);
      this.#set(null);
      return;
    }
    this.#set({ message: reply, endsAtMs });
  }

  /**
   * Rule 3: takes the message down once its countdown has run out, with or without a network.
   * Called by the timer, and also on every heartbeat attempt and whenever the page is shown again,
   * so a timer that fired late or not at all cannot keep a message up.
   */
  check(): void {
    const shown = this.#shown;
    if (shown === null || this.#disposed) return;
    if (this.#deps.clock.now() < shown.endsAtMs) return;
    this.#markEnded(shown.message.id);
    this.#set(null);
  }

  /** Rule 6 and every end of the session (revocation, reset, storage lost): no message, for good. */
  dispose(): void {
    if (this.#disposed) return;
    this.#set(null);
    this.#disposed = true;
  }

  #markEnded(id: string): void {
    if (this.#ended.includes(id)) return;
    this.#ended.push(id);
    if (this.#ended.length > ENDED_KEPT) this.#ended.shift();
  }

  #set(next: ShownEmergency | null): void {
    const before = this.#shown;
    this.#shown = next;
    this.#cancelTimer?.();
    this.#cancelTimer = null;
    if (next !== null) {
      const wait = Math.max(0, next.endsAtMs - this.#deps.clock.now());
      this.#cancelTimer = this.#deps.setTimer(() => {
        this.#cancelTimer = null;
        this.check();
        // Fired early (timers and the monotonic clock may disagree slightly): wait again.
        if (this.#shown !== null && this.#cancelTimer === null) this.#set(this.#shown);
      }, wait);
    }
    if (!sameDrawing(before, next)) this.#deps.onChange(next);
  }
}

/**
 * True when the screen would look the same. A message's text never changes on the server, but the
 * whole drawing is compared so that a reply that says otherwise is drawn as it says.
 */
function sameDrawing(a: ShownEmergency | null, b: ShownEmergency | null): boolean {
  if (a === null || b === null) return a === b;
  const [x, y] = [a.message, b.message];
  return (
    x.id === y.id &&
    x.severity === y.severity &&
    x.content.type === y.content.type &&
    x.content.heading === y.content.heading &&
    x.content.body === y.content.body
  );
}
