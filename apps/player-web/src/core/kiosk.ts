// A visitor's session at a touch kiosk, as the player runs it (CMS-118;
// docs/wayfinding-kiosk-design.md sections 8.3, 8.7, 8.8 and 11.2). The rules are the engine's
// (`prepareWayfindingKioskV2` of @tinnox/domain) and the picture is the drawing's
// (`renderWayfindingKiosk` of @tinnox/app-render); what is here is time, the limits of I8, and
// the endings that come from outside.
//
// What a visitor typed or chose is in the state this holds and in what it draws, and nowhere
// else. This file is given no transport, no store, no error log and no console, and lint keeps it
// from importing one (KIOSK_SESSION_FILES, eslint.config.js).
import type {
  WayfindingKioskAction,
  WayfindingKioskView,
  WayfindingPathsNotice,
} from '@tinnox/contracts';
import type {
  WayfindingHeardClosures,
  WayfindingKiosk,
  WayfindingKioskEvent,
  WayfindingKioskState,
} from '@tinnox/domain';

/** I8: more actions than this are no person's, and are dropped, not kept for later. */
export const KIOSK_ACTION_GAP_MS = 100;
/** I8, for the actions that work a route out. */
export const KIOSK_ROUTE_GAP_MS = 500;
/**
 * After something heard has changed what a visitor sees: it can move a button, and somebody who has
 * aimed at one still presses where it was (CMS-168).
 */
export const KIOSK_CHANGE_GAP_MS = 500;
const TICK_MS = 1000;
const HOUR_MS = 60 * 60 * 1000;

export interface KioskClock {
  /** A clock the wall clock cannot move, in ms. */
  readonly now: () => number;
  /** Calls `run` every `ms` until the returned stop is called. */
  readonly every: (ms: number, run: () => void) => () => void;
}

export interface KioskDriverDeps {
  readonly kiosk: WayfindingKiosk;
  readonly draw: (view: WayfindingKioskView, notice: WayfindingPathsNotice | null) => void;
  readonly clock: KioskClock;
  /** A fault ended the session. Told nothing of it: its text could hold what a visitor typed. */
  readonly onFault: () => void;
  /** True while no session may begin (`KioskSessions`). */
  readonly held: () => boolean;
  /** True while a finger is on the drawing: nothing may change under it but what it did itself. */
  readonly touched: () => boolean;
}

/** What is to be drawn of something heard: what a visitor sees change, or only the rest. */
type Change = 'seen' | 'unseen' | null;

export class KioskDriver {
  readonly #deps: KioskDriverDeps;
  /** The map round what is closed. */
  #kiosk: WayfindingKiosk;
  #notice: WayfindingPathsNotice | null = null;
  /** The last that was heard, while it waits for a finger to leave. */
  #heard: { closed: WayfindingHeardClosures; notice: WayfindingPathsNotice | null } | null = null;
  #state: WayfindingKioskState;
  /** The one timer; null at rest. */
  #stopTicks: (() => void) | null = null;
  #actedAtMs = -Infinity;
  #routedAtMs = -Infinity;
  /** When something heard last changed what a visitor sees, counted from the end of the drawing. */
  #changedAtMs = -Infinity;
  /** The last finger landed right after that: it was aimed at the screen before. */
  #isLate = false;
  #disposed = false;

  constructor(deps: KioskDriverDeps) {
    this.#deps = deps;
    this.#kiosk = deps.kiosk;
    this.#state = deps.kiosk.rest;
  }

  /** A finished touch on a control, from the drawing. */
  act(action: WayfindingKioskAction): void {
    this.#guarded(() => {
      if (this.#deps.held()) return;
      const atMs = this.#deps.clock.now();
      // "I am still here" too stays where it was, and means what it did.
      const isLate =
        action.kind !== 'stay' && (this.#isLate || atMs - this.#changedAtMs < KIOSK_CHANGE_GAP_MS);
      this.#isLate = false;
      const routes = action.kind === 'place' || action.kind === 'avoid_steps';
      // "Done" is never dropped: it means the same on every screen and works nothing out, and a
      // visitor must always be able to clear what they looked for.
      if (action.kind !== 'done' && (isLate || atMs - this.#actedAtMs < KIOSK_ACTION_GAP_MS))
        return;
      if (routes && atMs - this.#routedAtMs < KIOSK_ROUTE_GAP_MS) return;
      // A new way goes round what is closed from its first moment. Any other press is taken for
      // the screen the visitor saw, and what was heard comes after it.
      const change = routes ? this.#take() : null;
      const before = this.#state;
      try {
        this.#step({ kind: 'act', action, atMs });
        // The press may do nothing any more: "Avoid steps" goes when no way is left.
        if (this.#state === before) this.#show(change);
      } finally {
        // Counted from the end of the work: a tap that waited behind a route was meant for the
        // screen before it.
        this.#actedAtMs = this.#deps.clock.now();
        if (routes) this.#routedAtMs = this.#actedAtMs;
      }
    });
  }

  /** A touch that hit no control, from the drawing. */
  touch(): void {
    this.#guarded(() => {
      const atMs = this.#deps.clock.now();
      this.#isLate = atMs - this.#changedAtMs < KIOSK_CHANGE_GAP_MS;
      this.#step({ kind: 'touch', atMs });
    });
  }

  /**
   * What is closed now, and what the screen says of it. At rest it shows at once; in a session with
   * the next press or tick that finds no finger down, and so within a second of it (CMS-168).
   */
  hear(closed: WayfindingHeardClosures, notice: WayfindingPathsNotice | null): void {
    this.#guarded(() => {
      this.#heard = { closed, notice };
    });
  }

  /** The drawing could not draw a screen of the session. */
  fault(): void {
    if (this.#disposed) return;
    this.#rest();
    this.#report();
    this.#take();
    this.refresh();
  }

  /** An ending from outside: an emergency message, the page hidden, the storage gone. */
  end(): void {
    this.#guarded(() => {
      this.#step({ kind: 'end' });
    });
  }

  /** Draws the state as it is: at first, and when the map's turn comes round again. */
  refresh(): void {
    if (this.#disposed) return;
    try {
      this.#deps.draw(this.#kiosk.view(this.#state), this.#notice);
    } catch {
      // With a session on the screen that is a fault; the resting view has no other to fall to.
      if (this.#state !== this.#kiosk.rest) this.fault();
    }
  }

  /** The map leaves the screen. Everything of a session goes with it, and no timer is left. */
  dispose(): void {
    this.#rest();
    this.#disposed = true;
  }

  readonly #report = (): void => {
    try {
      this.#deps.onFault();
    } catch {
      // The session has ended all the same.
    }
  };

  #rest(): void {
    this.#stopTicks?.();
    this.#stopTicks = null;
    this.#isLate = false;
    this.#state = this.#kiosk.rest;
  }

  /** Takes what was heard, unless a finger is down in a session. */
  #take(): Change {
    const heard = this.#heard;
    const before = this.#state;
    const inSession = before !== this.#kiosk.rest;
    if (heard === null || (inSession && this.#deps.touched())) return null;
    this.#heard = null;
    const next = this.#kiosk.withClosures(before, heard.closed);
    // What cannot be worked out leaves the ways as they are, and the screen says so. So it does of
    // a name that is on another version of the map.
    const notice = next === null || next.kiosk.lacks(heard.closed) ? 'may_not_know' : heard.notice;
    const other = notice !== this.#notice;
    if (!other && (next === null || next.kiosk === this.#kiosk)) return null;
    this.#notice = notice;
    if (next !== null) {
      this.#kiosk = next.kiosk;
      this.#state = next.state;
    }
    // Only a route says the notice.
    const said = other && this.#kiosk.view(this.#state).screen === 'route';
    return this.#state !== before || said ? 'seen' : 'unseen';
  }

  /** Draws what `#take` took. A press that is on its way then was meant for the screen before. */
  #show(change: Change): void {
    if (change === null) return;
    this.refresh();
    if (change === 'seen') this.#changedAtMs = this.#deps.clock.now();
  }

  /** The one way in for everything (I9): what is thrown inside is dropped here, unread. */
  #guarded(run: () => void): void {
    if (this.#disposed) return;
    try {
      run();
      this.#show(this.#take());
    } catch {
      this.fault();
    }
  }

  #step(event: WayfindingKioskEvent): void {
    const { clock } = this.#deps;
    const kiosk = this.#kiosk;
    const before = this.#state;
    const next = kiosk.step(before, event, this.#report);
    if (next === before) return;
    if (next === kiosk.rest) this.#rest();
    else {
      this.#state = next;
      this.#stopTicks ??= clock.every(TICK_MS, () => {
        this.#guarded(() => {
          this.#step({ kind: 'tick', atMs: clock.now() });
        });
      });
    }
    this.refresh();
  }
}

/**
 * The visitors' sessions of one registered player, whichever zones they are in, for what ends them
 * all at once. While an emergency message shows none may begin: a browser tab's keyboard could
 * still press a button that lies under it.
 */
export class KioskSessions {
  readonly #ends = new Set<() => void>();
  #held = false;

  get held(): boolean {
    return this.#held;
  }

  /** `end` is called when every session is to end; the returned call forgets it. */
  add(end: () => void): () => void {
    this.#ends.add(end);
    return () => {
      this.#ends.delete(end);
    };
  }

  endAll(): void {
    for (const end of this.#ends) end();
  }

  hold(): void {
    this.#held = true;
    this.endAll();
  }

  release(): void {
    this.#held = false;
  }
}

/** `run`, at most once an hour: a fault that comes back at every touch is one report. */
export function atMostHourly(now: () => number, run: () => void): () => void {
  let last = -Infinity;
  return () => {
    const at = now();
    if (at - last < HOUR_MS) return;
    last = at;
    run();
  };
}
