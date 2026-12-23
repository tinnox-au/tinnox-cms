// The wall corners (CMS-86): on the pairing screen a second, small pairing code at the window's
// top-left with the signal size under it, and on the unregistered screen a small "Unregistered"
// there (MC-B), for an LED sending box that crops a wall-sized region out of the signal. Whether
// and where a corner is drawn is the stylesheet's, checked by the
// stackless e2e cases (tests/e2e/09-review-round-2.spec.ts); here only the markup and its
// updates. Runs in the component project, in headless Chromium.
import { formatPairingCode } from '@tinnox/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RESET_ASK_MS, RESET_PRESS_GAP_MS, Screens, signalSize } from './screens.ts';

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** A fresh #screen root in the document, and the player's Screens over it. */
function screens(): { root: HTMLElement; screens: Screens } {
  const root = document.createElement('div');
  root.id = 'screen';
  document.body.append(root);
  return { root, screens: new Screens(root) };
}

describe('signalSize (CMS-86)', () => {
  it.each([
    { width: 1440, height: 900, ratio: 1, shown: '1440 × 900' },
    { width: 960, height: 540, ratio: 2, shown: '1920 × 1080' },
    { width: 1536, height: 864, ratio: 1.25, shown: '1920 × 1080' },
    // Halves round up, as Math.round does.
    { width: 1281, height: 721, ratio: 1.5, shown: '1922 × 1082' },
  ])('$width × $height at pixel ratio $ratio is $shown', ({ width, height, ratio, shown }) => {
    expect(signalSize(width, height, ratio)).toBe(shown);
  });

  it('separates the two numbers with a multiplication sign (U+00D7), not the letter x', () => {
    expect(signalSize(768, 448, 1)).toBe('768 × 448');
  });
});

describe('the pairing corner (CMS-86)', () => {
  it('draws the code once in the card and again, with the signal size, in a corner outside it', () => {
    const { root, screens: shown } = screens();
    shown.pairing('WWWWWWWW', 581, null);
    // The e2e helper matches 'pairing-code' strictly: the corner has its own ids.
    const codes = root.querySelectorAll('[data-testid="pairing-code"]');
    expect(codes).toHaveLength(1);
    const corner = root.querySelector('[data-testid="pairing-corner"]');
    expect(corner).not.toBeNull();
    expect(corner?.parentElement).toBe(root);
    expect(corner?.closest('.card')).toBeNull();
    expect(corner?.classList.contains('pairing-corner')).toBe(true);
    const cornerCode = corner?.querySelector('[data-testid="pairing-corner-code"]');
    expect(cornerCode?.textContent).toBe(formatPairingCode('WWWWWWWW'));
    expect(cornerCode?.textContent).toBe(codes[0]?.textContent);
    expect(corner?.querySelector('[data-testid="pairing-signal-size"]')?.textContent).toBe(
      signalSize(window.innerWidth, window.innerHeight, window.devicePixelRatio),
    );
  });

  it('keeps the same corner for the same code and replaces it for a new code', () => {
    const { root, screens: shown } = screens();
    shown.pairing('ABCDEFGH', 581, null);
    const first = root.querySelector('.pairing-corner');
    const firstSignal = root.querySelector('[data-testid="pairing-signal-size"]');
    shown.pairing('ABCDEFGH', 580, 'Still trying.');
    expect(root.querySelector('.pairing-corner')).toBe(first);
    expect(root.querySelector('[data-testid="pairing-signal-size"]')).toBe(firstSignal);
    expect(root.querySelectorAll('.pairing-corner')).toHaveLength(1);
    expect(firstSignal?.textContent).toBe(
      signalSize(window.innerWidth, window.innerHeight, window.devicePixelRatio),
    );
    shown.pairing('WWWWWWWW', 600, null);
    const second = root.querySelector('.pairing-corner');
    expect(second).not.toBe(first);
    expect(root.querySelectorAll('.pairing-corner')).toHaveLength(1);
    expect(second?.querySelector('[data-testid="pairing-corner-code"]')?.textContent).toBe(
      formatPairingCode('WWWWWWWW'),
    );
  });

  it('refreshes the signal size on a repeat call with the same code, after the window changed', () => {
    const { root, screens: shown } = screens();
    shown.pairing('ABCDEFGH', 581, null);
    const signal = root.querySelector('[data-testid="pairing-signal-size"]');
    // A size and ratio no test browser starts with, so the text must change.
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(768);
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(448);
    vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(2.5);
    shown.pairing('ABCDEFGH', 580, null);
    expect(root.querySelector('[data-testid="pairing-signal-size"]')).toBe(signal);
    expect(signal?.textContent).toBe('1920 × 1120');
  });

  it('leaves no corner behind when the slate follows the pairing screen', () => {
    const { root, screens: shown } = screens();
    shown.pairing('ABCDEFGH', 581, null);
    shown.slate('Reception lobby', 'Waiting for content');
    expect(root.querySelector('.pairing-corner')).toBeNull();
    expect(root.querySelector('[data-testid="pairing-code"]')).toBeNull();
  });

  it('leaves no corner behind when the screen is hidden, and draws a fresh one after', () => {
    const { root, screens: shown } = screens();
    shown.pairing('ABCDEFGH', 581, null);
    const first = root.querySelector('.pairing-corner');
    shown.hide();
    expect(root.querySelector('.pairing-corner')).toBeNull();
    shown.pairing('ABCDEFGH', 580, null);
    const again = root.querySelector('.pairing-corner');
    expect(again).not.toBeNull();
    expect(again).not.toBe(first);
  });
});

describe('the unregistered corner (MC-B)', () => {
  it('keeps the centred page and its Reset button, and adds a corner outside the card', () => {
    const { root, screens: shown } = screens();
    const onReset = vi.fn();
    vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
    shown.revoked('Reception lobby', onReset, () => false);
    const card = root.querySelector('.card');
    expect(card?.querySelector('[data-testid="revoked-title"]')?.textContent).toBe(
      'This player was unregistered',
    );
    const button = card?.querySelector<HTMLButtonElement>('[data-testid="reset-player"]');
    expect(button?.textContent).toBe('Reset this player');
    const corner = root.querySelector('[data-testid="revoked-corner"]');
    expect(corner?.parentElement).toBe(root);
    expect(card?.contains(corner ?? null)).toBe(false);
    expect(corner?.classList.contains('wall-corner')).toBe(true);
    expect(corner?.querySelector('[data-testid="revoked-corner-text"]')?.textContent).toBe(
      'Unregistered',
    );
    expect(corner?.querySelector('[data-testid="revoked-signal-size"]')?.textContent).toBe(
      signalSize(window.innerWidth, window.innerHeight, window.devicePixelRatio),
    );
    // The corner is not a control: the button alone resets, once.
    expect(corner?.querySelector('button')).toBeNull();
    button?.click();
    expect(onReset).not.toHaveBeenCalled();
    expect(button?.textContent).toBe('Press again to reset this player');
    // A double-click, or presses in a row, are one press.
    for (let n = 0; n < 5; n += 1) {
      vi.advanceTimersByTime(RESET_PRESS_GAP_MS - 1);
      button?.click();
    }
    expect(onReset).not.toHaveBeenCalled();
    for (let n = 0; n < 2; n += 1) {
      vi.advanceTimersByTime(RESET_PRESS_GAP_MS);
      button?.click();
    }
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it('[B29.3] takes a mouse and nothing else on a touch image, and still asks twice (K10)', () => {
    const { root, screens: shown } = screens();
    const onReset = vi.fn();
    vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
    let touchImage = true;
    shown.revoked('Reception lobby', onReset, () => touchImage);
    const button = root.querySelector<HTMLButtonElement>('[data-testid="reset-player"]');
    const press = (pointerType: string) =>
      button?.dispatchEvent(new PointerEvent('click', { pointerType, bubbles: true }));
    for (const pointer of ['touch', 'pen', '', 'touch', 'pen', '']) press(pointer);
    expect(button?.textContent).toBe('Reset this player');
    press('mouse');
    vi.advanceTimersByTime(RESET_PRESS_GAP_MS);
    press('touch');
    expect(onReset).not.toHaveBeenCalled();
    press('mouse');
    expect(onReset).toHaveBeenCalledTimes(1);

    // Where the image is known to take no touches, a finger resets it as before, in two presses.
    touchImage = false;
    shown.revoked('Reception lobby', onReset, () => touchImage);
    const again = root.querySelector<HTMLButtonElement>('[data-testid="reset-player"]');
    for (let n = 0; n < 2; n += 1) {
      again?.dispatchEvent(new PointerEvent('click', { pointerType: 'touch', bubbles: true }));
      vi.advanceTimersByTime(RESET_PRESS_GAP_MS);
    }
    expect(onReset).toHaveBeenCalledTimes(2);
  });

  it('stops waiting for the second press after some seconds, and asks again', () => {
    vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
    const { root, screens: shown } = screens();
    const onReset = vi.fn();
    shown.revoked('Reception lobby', onReset, () => false);
    const button = root.querySelector<HTMLButtonElement>('[data-testid="reset-player"]');
    button?.click();
    vi.advanceTimersByTime(RESET_ASK_MS - 1);
    expect(button?.textContent).toBe('Press again to reset this player');
    vi.advanceTimersByTime(1);
    expect(button?.textContent).toBe('Reset this player');
    button?.click();
    expect(onReset).not.toHaveBeenCalled();
    vi.advanceTimersByTime(RESET_ASK_MS - 1);
    button?.click();
    expect(onReset).toHaveBeenCalledTimes(1);
    // Reset, it is done: no timer puts the words back.
    vi.advanceTimersByTime(RESET_ASK_MS);
    expect(button?.textContent).toBe('Press again to reset this player');
  });

  it('draws the corner when no display name is known', () => {
    const { root, screens: shown } = screens();
    shown.revoked(
      null,
      () => undefined,
      () => false,
    );
    expect(root.querySelectorAll('.wall-corner')).toHaveLength(1);
    expect(root.querySelector('[data-testid="revoked-corner-text"]')?.textContent).toBe(
      'Unregistered',
    );
  });

  it('leaves no corner behind when another screen follows or the screen is hidden', () => {
    const { root, screens: shown } = screens();
    shown.revoked(
      'Reception lobby',
      () => undefined,
      () => false,
    );
    shown.pairing('ABCDEFGH', 581, null);
    expect(root.querySelector('.revoked-corner')).toBeNull();
    expect(root.querySelectorAll('.wall-corner')).toHaveLength(1);
    shown.revoked(
      'Reception lobby',
      () => undefined,
      () => false,
    );
    expect(root.querySelector('.pairing-corner')).toBeNull();
    shown.hide();
    expect(root.querySelector('.wall-corner')).toBeNull();
  });
});
