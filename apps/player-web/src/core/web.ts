// Web pages on screens (CMS-18; docs/portal-v2/stage-c-web-pages.md, sections 3 and 3.3): what
// the player decides about a web item that is not the DOM's business. The frame itself is
// ui/web-frame.ts, the layers are ui/presenter.ts, and the device's calls to its supervisor are
// platform/device-web.ts.
//
// The address of a web page is a secret (section 2.3). Nothing in this file, and nothing that
// uses it, puts an address into an error, a log line, a heartbeat or a play record: the functions
// here take it only to hand it to the frame or the supervisor.
import type { Rect, Rotation } from '@tinnox/contracts';

/** The earliest a web item is loaded, hidden, before its turn (section 8). */
export const WEB_PRELOAD_MS = 10_000;
/** How long into its turn a web item may take to be ready before the fallback (section 8). */
export const WEB_READY_LIMIT_MS = 15_000;
/** How often the page renews a shown window's lease (section 3.2). */
export const WEB_SHOW_RENEW_MS = 2_000;
/** How often the page asks whether a prepared window is ready. */
export const WEB_STATUS_POLL_MS = 300;

/** How a web item is shown (section 3). */
export type WebMode =
  /** The device's second browser, over the player's window. */
  | 'window'
  /** A sandboxed frame inside the player page. */
  | 'frame'
  /** Neither: the fallback image, or the next item (section 3.6). Never a frame. */
  | 'none';

/** What the place the player runs in can do. */
export interface WebFeatures {
  /** The device's image has `web-window-1` and its supervisor can open the window. */
  readonly window: boolean;
  /** Frames may be shown: always in a Chrome tab; on the device, an image with `web-frame-1`. */
  readonly frame: boolean;
  /**
   * A map may take a visitor's touches (CMS-118): the device's image has `touch-1`. A Chrome tab
   * has no such test, so true. Null while the device has not answered, which is never a yes.
   */
  readonly touch: boolean | null;
  /**
   * Sound may be played (CMS-242): the device's image has `sound-1`. A Chrome tab is asked by
   * trying, so true. Null while the device has not answered, which is never a yes.
   */
  readonly sound: boolean | null;
}

/** Where a web item is to play. */
export interface WebPlace {
  /** The item is in a zone of a layout (the main zone included). */
  readonly inLayout: boolean;
  /** The screen's content rectangle (an LED wall, CMS-87), or null. */
  readonly contentRect: Rect | null;
  readonly rotation: Rotation;
}

/**
 * The mode of section 3's table. The window is for a page that fills an unturned screen with no
 * content rectangle; everything else is a frame where frames may be shown; a device whose image
 * has neither feature shows no page at all.
 */
export function chooseWebMode(
  features: Pick<WebFeatures, 'window' | 'frame'>,
  place: WebPlace,
): WebMode {
  const fullScreen = !place.inLayout && place.contentRect === null && place.rotation === 0;
  if (features.window && fullScreen) return 'window';
  return features.frame ? 'frame' : 'none';
}

/** What `show` answers: the window shows, it ended, or the ask was for another preparation. */
export type WebShowAnswer = 'showing' | 'failed' | 'stale' | 'not_ready';

/** A prepared window's state, as far as the page acts on it. */
export interface WebWindowStatus {
  readonly state: 'none' | 'preparing' | 'ready' | 'showing' | 'failed';
  readonly ticket: number | null;
}

/**
 * The device's second browser, through the supervisor (platform/device-web.ts). Every call may
 * reject when the supervisor cannot be reached; `hide` never does.
 */
export interface WebWindowControl {
  status(signal?: AbortSignal): Promise<WebWindowStatus>;
  /** Asks for a window of the page; null when the supervisor refuses (no window, the address). */
  prepare(url: string, pageWidthPx: number, signal?: AbortSignal): Promise<number | null>;
  /** Shows the prepared window, or renews the lease of the one showing. */
  show(ticket: number, signal?: AbortSignal): Promise<WebShowAnswer>;
  /** Hides and stops whatever window there is. */
  hide(): Promise<void>;
}

/** Web pages as the platform offers them (PlayerPlatform.web). */
export interface PlatformWeb {
  /** Null in a Chrome tab, which has no second browser. */
  readonly window: WebWindowControl | null;
  /** Never rejects: a device whose supervisor cannot be asked has neither feature for now. */
  features(signal?: AbortSignal): Promise<WebFeatures>;
}

/**
 * The emergency rule of section 3.3. While a message is active no web item is prepared or shown,
 * and when one arrives every web item is stopped first: the window is told to hide before
 * anything else, then every frame is removed so that nothing of it runs on under the message.
 *
 * One gate for the session. A frame or a window turn registers itself while it exists (`add`);
 * `block` removes them all, and one that registers while the gate is blocked is removed at
 * once. A web item whose turn comes while the gate is blocked is not shown
 * (the presenter shows its fallback image or an empty layer under the message), and
 * `onRelease` is called once the message is gone, so the loops start a fresh turn.
 */
export class WebGate {
  readonly #hideWindow: (() => void) | null;
  readonly #onRelease: () => void;
  readonly #live = new Set<() => void>();
  #blocked = false;
  #withheld = false;

  constructor(deps: { hideWindow: (() => void) | null; onRelease: () => void }) {
    this.#hideWindow = deps.hideWindow;
    this.#onRelease = deps.onRelease;
  }

  /** True while an emergency message is active. */
  get blocked(): boolean {
    return this.#blocked;
  }

  /** Frames and window turns that exist now, for the tests. */
  get liveCount(): number {
    return this.#live.size;
  }

  /**
   * Registers something of a web item that exists now: a frame, shown or still hidden, or a
   * window turn. `remove` takes it off at once. Returns the call that unregisters it.
   */
  add(remove: () => void): () => void {
    if (this.#blocked) {
      // Made while a message is active (a turn that was already under way): gone at once.
      this.#withheld = true;
      try {
        remove();
      } catch {
        // As in `block`.
      }
      return () => undefined;
    }
    this.#live.add(remove);
    return () => {
      this.#live.delete(remove);
    };
  }

  /** A web item was not shown, or not prepared, because the gate is blocked. */
  noteWithheld(): void {
    this.#withheld = true;
  }

  /** An emergency message is active from now. */
  block(): void {
    if (this.#blocked) return;
    this.#blocked = true;
    // The window first: it is above the message until it is hidden (section 3.3).
    try {
      this.#hideWindow?.();
    } catch {
      // The frames below must still go.
    }
    for (const remove of [...this.#live]) {
      this.#live.delete(remove);
      this.#withheld = true;
      try {
        remove();
      } catch {
        // One layer's trouble never keeps the next one on screen.
      }
    }
  }

  /** No message is active any more. */
  unblock(): void {
    if (!this.#blocked) return;
    this.#blocked = false;
    if (!this.#withheld) return;
    this.#withheld = false;
    this.#onRelease();
  }
}

/**
 * The one window the device has, as the presenters share it. `hide` takes no ticket, so a turn
 * that ends must not hide the window of a later preparation: only the newest ticket's turn may.
 */
export class WebWindowTurns {
  readonly #control: WebWindowControl;
  #ticket: number | null = null;

  constructor(control: WebWindowControl) {
    this.#control = control;
  }

  get control(): WebWindowControl {
    return this.#control;
  }

  /** Asks for a window; a ticket, or null when refused or the supervisor cannot be reached. */
  async prepare(url: string, pageWidthPx: number, signal?: AbortSignal): Promise<number | null> {
    let ticket: number | null;
    try {
      ticket = await this.#control.prepare(url, pageWidthPx, signal);
    } catch {
      ticket = null;
    }
    // A preparation replaces any window there is, whoever asked for it.
    if (ticket !== null) this.#ticket = ticket;
    return ticket;
  }

  /** The turn of `ticket` is over: hides the window unless a later preparation replaced it. */
  end(ticket: number): void {
    if (this.#ticket !== ticket) return;
    this.#ticket = null;
    void this.#control.hide();
  }

  /** Hides whatever window there is (the emergency rule). */
  hideAll(): void {
    this.#ticket = null;
    void this.#control.hide();
  }
}

export interface WebTurnTimers {
  /** Resolves after `ms`; rejects when `signal` aborts. */
  readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** A clock the wall clock cannot move, in ms. */
  readonly now: () => number;
}

/**
 * Waits for a prepared window to be ready, until `deadline` on the timers' clock. False when it
 * failed, was replaced or stopped, or is not ready in time. A status call that fails is asked
 * again: the supervisor may be away for a moment. Rejects only when `signal` aborts.
 */
export async function awaitWindowReady(
  control: WebWindowControl,
  ticket: number,
  deadline: number,
  timers: WebTurnTimers,
  signal: AbortSignal,
  pollMs: number = WEB_STATUS_POLL_MS,
): Promise<boolean> {
  for (;;) {
    signal.throwIfAborted();
    let status: WebWindowStatus | null = null;
    try {
      status = await control.status(signal);
    } catch {
      signal.throwIfAborted();
    }
    if (status !== null) {
      if (status.ticket !== ticket) return false;
      if (status.state === 'ready' || status.state === 'showing') return true;
      if (status.state !== 'preparing') return false;
    }
    const left = deadline - timers.now();
    if (left <= 0) return false;
    await timers.sleep(Math.min(pollMs, left), signal);
  }
}

/**
 * Renews a shown window's lease every `renewMs` until the returned stop is called. `onLost` is
 * told once when the supervisor says the window is no longer this one's or ended; a call that
 * fails is only tried again, since the lease itself ends a window nobody renews.
 */
export function keepWindowShown(
  control: WebWindowControl,
  ticket: number,
  onLost: () => void,
  renewMs: number = WEB_SHOW_RENEW_MS,
): () => void {
  let stopped = false;
  let renewing = false;
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
  };
  const timer = setInterval(() => {
    // One renewal at a time: a slow supervisor gets no queue of them.
    if (stopped || renewing) return;
    renewing = true;
    control
      .show(ticket)
      .then(
        (answer) => {
          if (stopped || answer === 'showing') return;
          stop();
          onLost();
        },
        () => undefined,
      )
      .finally(() => {
        renewing = false;
      });
  }, renewMs);
  return stop;
}
