import { formatPairingCode } from '@tinnox/contracts';
import { el } from './dom.ts';

function countdown(secondsLeft: number): string {
  const s = Math.max(0, Math.floor(secondsLeft));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * The window's size in device pixels, as "1440 × 900": the signal the player draws into, which
 * an LED sending box crops a wall-sized region from (CMS-86).
 */
export function signalSize(width: number, height: number, pixelRatio: number): string {
  return `${String(Math.round(width * pixelRatio))} × ${String(Math.round(height * pixelRatio))}`;
}

function windowSignalSize(): string {
  return signalSize(window.innerWidth, window.innerHeight, window.devicePixelRatio);
}

/** The signal size, for a wall corner (CMS-86): its own element, under the corner's first line. */
function signalSizeElement(testId: string): HTMLElement {
  const signal = el('div', { className: 'signal-size', text: windowSignalSize() });
  signal.setAttribute('data-testid', testId);
  return signal;
}

/**
 * The information screens, each named by the method that shows it: every public method of
 * Screens but hide(). The stackless accessibility scan (tests/e2e/support/player-screens.ts,
 * run by tests/playwright.layout.config.ts) shows each one and is keyed by this type, so a new
 * screen without a scan fails typecheck there. A public method that shows no screen is added to
 * the exclusion here.
 */
export type ScreenName = Exclude<keyof Screens, 'hide'>;

/** Two presses of the reset button closer than this are one: a double-click. */
export const RESET_PRESS_GAP_MS = 1_000;
/** How long the reset button waits for its second press. */
export const RESET_ASK_MS = 10_000;

/** Full-window information screens. Hidden whenever content is playing. */
// shortcut: pairing and slate screens are not rotated (rotation arrives with a publication).
export class Screens {
  readonly #root: HTMLElement;
  #pairing: {
    expiry: HTMLElement;
    note: HTMLElement;
    signal: HTMLElement;
    shown: string;
  } | null = null;

  constructor(root: HTMLElement) {
    this.#root = root;
  }

  /** Shows a card of `children`; `beside` are drawn outside the card (a wall corner). */
  #show(children: readonly Node[], beside: readonly Node[] = []): void {
    this.#pairing = null;
    this.#root.replaceChildren(el('div', { className: 'card' }, children), ...beside);
    this.#root.hidden = false;
  }

  hide(): void {
    if (this.#root.hidden) return;
    this.#pairing = null;
    this.#root.hidden = true;
    this.#root.replaceChildren();
  }

  starting(text: string): void {
    this.#show([el('p', { className: 'brand', text: 'TINNOX Player' }), el('p', { text })]);
  }

  /** Not registered and no code yet (first request, or the server cannot be reached). */
  unpaired(note: string | null): void {
    this.#show([
      el('p', { className: 'brand', text: 'TINNOX Player' }),
      el('h1', { text: 'This screen is not paired' }),
      el('p', { text: 'Requesting a pairing code…' }),
      el('p', { className: 'note', text: note ?? '' }),
    ]);
  }

  /**
   * Shows the pairing code large, and again small at the window's top-left with the signal size
   * under it: an LED sending box shows only a wall-sized region of the signal, usually from its
   * top-left, where the centred code may not be (CMS-86; styles.css decides when the corner is
   * drawn). Calling it again with the same code only updates the countdown, the note and the
   * signal size.
   */
  pairing(code: string, secondsLeft: number, note: string | null): void {
    const expiryText = `This code expires in ${countdown(secondsLeft)}. A new one appears automatically.`;
    if (this.#pairing?.shown === code && !this.#root.hidden) {
      this.#pairing.expiry.textContent = expiryText;
      this.#pairing.note.textContent = note ?? '';
      this.#pairing.signal.textContent = windowSignalSize();
      return;
    }
    const codeEl = el('div', { className: 'code', text: formatPairingCode(code) });
    codeEl.setAttribute('data-testid', 'pairing-code');
    const expiry = el('p', { text: expiryText });
    const noteEl = el('p', { className: 'note', text: note ?? '' });
    // Its own test ids: the e2e helper matches 'pairing-code' strictly, as one element.
    const cornerCode = el('div', { className: 'corner-code', text: formatPairingCode(code) });
    cornerCode.setAttribute('data-testid', 'pairing-corner-code');
    const signal = signalSizeElement('pairing-signal-size');
    const corner = el('div', { className: 'wall-corner pairing-corner' }, [cornerCode, signal]);
    corner.setAttribute('data-testid', 'pairing-corner');
    this.#show(
      [
        el('p', { className: 'brand', text: 'TINNOX Player' }),
        el('h1', { text: 'Pair this screen' }),
        el('p', { text: 'In the TINNOX portal, open the display and enter this code:' }),
        codeEl,
        expiry,
        noteEl,
      ],
      [corner],
    );
    this.#pairing = { expiry, note: noteEl, signal, shown: code };
  }

  /** Registered, nothing to play. Neutral by design: it may be visible to the public. */
  slate(displayName: string, detail: string): void {
    const title = el('h1', { text: displayName });
    title.setAttribute('data-testid', 'slate-display-name');
    const body = el('p', { text: detail });
    body.setAttribute('data-testid', 'slate-detail');
    this.#show([el('p', { className: 'brand', text: 'TINNOX Player' }), title, body]);
  }

  /**
   * The centred page with its Reset button, and at the window's top-left a small
   * "Unregistered" with the signal size under it, drawn the way of the pairing corner (CMS-86):
   * on an LED wall the sending box shows only that corner, and the installer can tell from the
   * wall that this player was unregistered (MC-B in docs/hardware-test-mctrl300-round-1.md).
   * Pressing Reset still needs a pointer on a monitor. The signal size is read once.
   *
   * What follows a reset is a pairing code, which anyone near can read, so the button asks a
   * second time, for ten seconds (a press within a second of the last one does not answer it, or a
   * double-click would), and while `mouseOnly` answers true a finger, a pen or a key does nothing to it
   * (docs/wayfinding-kiosk-design.md, K10).
   */
  revoked(displayName: string | null, onReset: () => void, mouseOnly: () => boolean): void {
    const button = el('button', { className: 'danger', text: 'Reset this player' });
    button.type = 'button';
    button.setAttribute('data-testid', 'reset-player');
    let pressedAtMs: number | null = null;
    let lapse: ReturnType<typeof setTimeout> | undefined;
    let reset = false;
    button.addEventListener('click', (event) => {
      if (mouseOnly() && !(event instanceof PointerEvent && event.pointerType === 'mouse')) return;
      if (reset) return;
      clearTimeout(lapse);
      const now = performance.now();
      if (pressedAtMs !== null && now - pressedAtMs >= RESET_PRESS_GAP_MS) {
        reset = true;
        onReset();
        return;
      }
      pressedAtMs = now;
      button.textContent = 'Press again to reset this player';
      lapse = setTimeout(() => {
        pressedAtMs = null;
        button.textContent = 'Reset this player';
      }, RESET_ASK_MS);
    });
    const title = el('h1', { text: 'This player was unregistered' });
    title.setAttribute('data-testid', 'revoked-title');
    const cornerText = el('div', { className: 'corner-text', text: 'Unregistered' });
    cornerText.setAttribute('data-testid', 'revoked-corner-text');
    const corner = el('div', { className: 'wall-corner revoked-corner' }, [
      cornerText,
      signalSizeElement('revoked-signal-size'),
    ]);
    corner.setAttribute('data-testid', 'revoked-corner');
    this.#show(
      [
        el('p', { className: 'brand', text: 'TINNOX Player' }),
        title,
        el('p', {
          text:
            displayName === null
              ? 'The server no longer accepts this player.'
              : `The server no longer accepts this player for "${displayName}".`,
        }),
        el('p', {
          text: 'Its content and credential have been removed from this browser. Reset to pair it again.',
        }),
        button,
      ],
      [corner],
    );
  }

  standby(): void {
    this.#show([
      el('p', { className: 'brand', text: 'TINNOX Player' }),
      el('h1', { text: 'The player is already running in another tab' }),
      el('p', { text: 'This tab will take over if that one is closed.' }),
    ]);
  }

  fatal(title: string, detail: string): void {
    this.#show([
      el('p', { className: 'brand', text: 'TINNOX Player' }),
      el('h1', { text: title }),
      el('p', { text: detail }),
    ]);
  }
}
