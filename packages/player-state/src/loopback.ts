// The loopback interface between the device player and its supervisor
// (docs/linux-player-build-plan.md, section 2.3). Both sides import these, so the address the
// page is opened on, the header the supervisor requires and the headers it sends cannot drift.

/** The address the supervisor listens on. It binds this address and nothing else. */
export const DEVICE_LOOPBACK_HOST = '127.0.0.1';
/** The port the supervisor listens on unless its configuration names another. */
export const DEVICE_LOOPBACK_PORT = 7421;
/** The one origin of the device: the bundle, the state interface and the asset interface. */
export const DEVICE_LOOPBACK_ORIGIN = `http://${DEVICE_LOOPBACK_HOST}:${DEVICE_LOOPBACK_PORT}`;

/** The path prefix the supervisor keeps for its own interface. No bundle file is served under it. */
export const LOCAL_PATH_PREFIX = '/local/';

/**
 * The header every request to the supervisor's own interface carries, except its health answer.
 * A page of another origin cannot send a custom header without a CORS preflight, and the
 * supervisor refuses every preflight, so the header proves the request came from a script of the
 * device's own origin.
 */
export const LOCAL_REQUEST_HEADER = 'X-Tinnox-Local';
export const LOCAL_REQUEST_HEADER_VALUE = '1';

/**
 * The security headers of every page of the player: what `vite dev` and `vite preview` send
 * (SECURITY_HEADERS of apps/player-web/build/shell-plugin.mjs, held equal by
 * apps/player-web/src/security-headers.test.ts) and what the supervisor sends with every answer.
 */
export const PLAYER_SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  // frame-ancestors cannot be set from a <meta> policy; this header adds only that directive,
  // so it never loosens the meta policy.
  'Content-Security-Policy': "frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
});
