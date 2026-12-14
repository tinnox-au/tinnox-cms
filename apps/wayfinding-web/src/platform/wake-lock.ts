import type { WakeLockState } from '../core/session.ts';

// Keeps the screen on while the driver follows the route, where the browser has the Screen Wake
// Lock API. The browser drops the lock when the page is hidden; the page asks again when it is
// visible (src/app.ts).

export interface ScreenWakeLock {
  /** Asks for the lock; `onChange` hears 'held', then 'released' when the browser drops it. */
  request(onChange: (state: WakeLockState) => void): void;
}

export function browserWakeLock(): ScreenWakeLock {
  let sentinel: WakeLockSentinel | null = null;
  return {
    request(onChange) {
      if (!('wakeLock' in navigator)) {
        onChange('unsupported');
        return;
      }
      if (sentinel !== null && !sentinel.released) {
        onChange('held');
        return;
      }
      navigator.wakeLock.request('screen').then(
        (lock) => {
          sentinel = lock;
          lock.addEventListener('release', () => onChange('released'), { once: true });
          onChange('held');
        },
        () => onChange('refused'),
      );
    },
  };
}
