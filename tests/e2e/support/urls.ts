/**
 * The addresses of the end-to-end stack. Here rather than in stack.ts so that
 * tests/playwright.config.ts can give them to the previews without loading stack.ts, which
 * reads the root .env. stack.ts re-exports them and checks every one is loopback (EAX-09).
 */
export const PORTAL_URL = 'http://localhost:5173';
export const PLAYER_URL = 'http://localhost:5174';
export const API_URL = 'http://localhost:4000';
/**
 * The Linux device player's origin in 18-device-player.spec.ts: the loopback address its
 * supervisor serves the device build on. The API accepts it on /player as PLAYER_DEVICE_ORIGIN,
 * which must be exactly http://127.0.0.1:<port> (docs/linux-player-build-plan.md, step 10).
 */
export const DEVICE_URL = 'http://127.0.0.1:5175';
/** Mailpit's web and HTTP API (15-alerts.spec.ts reads the run's e-mail there). */
export const MAILPIT_URL = 'http://127.0.0.1:8025';
