import type { Fix, PositionFailure } from '../core/session.ts';

// The phone's position, behind a small interface so the page can be driven by a fake. The
// position goes to the callbacks and nowhere else: nothing here sends it anywhere.

export interface PositionWatch {
  /**
   * Starts watching and returns the function that stops it. Call it inside the tap handler:
   * Safari on iPhone asks for permission only in answer to a user gesture.
   */
  start(onFix: (fix: Fix) => void, onFailure: (reason: PositionFailure) => void): () => void;
}

/** GeolocationPositionError codes (W3C Geolocation API). */
const PERMISSION_DENIED = 1;
const POSITION_UNAVAILABLE = 2;

export function browserPositionWatch(clock: () => number = Date.now): PositionWatch {
  return {
    start(onFix, onFailure) {
      if (!window.isSecureContext) {
        onFailure('insecure');
        return () => undefined;
      }
      if (!('geolocation' in navigator)) {
        onFailure('unsupported');
        return () => undefined;
      }
      const id = navigator.geolocation.watchPosition(
        (position) => {
          // The fix's own time, unless the device dates it in the future.
          const now = clock();
          const at = Number.isFinite(position.timestamp) ? Math.min(position.timestamp, now) : now;
          onFix({
            lon: position.coords.longitude,
            lat: position.coords.latitude,
            accuracyM: position.coords.accuracy,
            at,
            // Null when the phone is still, or does not know: then no lane is guessed.
            headingDeg: Number.isFinite(position.coords.heading) ? position.coords.heading : null,
          });
        },
        (error) => {
          onFailure(
            error.code === PERMISSION_DENIED
              ? 'denied'
              : error.code === POSITION_UNAVAILABLE
                ? 'unavailable'
                : 'timeout',
          );
        },
        { enableHighAccuracy: true, maximumAge: 0 },
      );
      return () => navigator.geolocation.clearWatch(id);
    },
  };
}
