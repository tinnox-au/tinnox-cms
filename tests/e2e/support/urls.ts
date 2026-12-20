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
/**
 * The public map page's origin (CMS-116, MAP_ORIGIN): a map link's address is built on it. Nothing
 * listens there in this run: the portal's pages show the address and draw its code, and the phone
 * page is tested by its own suite. It differs from every other origin, as loadConfig requires.
 */
export const MAP_URL = 'http://localhost:5177';
/** Mailpit's web and HTTP API (15-alerts.spec.ts reads the run's e-mail there). */
export const MAILPIT_URL = 'http://127.0.0.1:8025';
/**
 * The web page fixtures (CMS-18, tests/fixtures/web-pages): the API's extra allowed suffix
 * (WEB_PAGES_TEST_SUFFIX), the host name a web page's address names, and where the fixture
 * server really listens. The address rules refuse http, an IP address, `localhost` and a port
 * other than 443 (packages/contracts/src/web-page.ts), so a web page of the run is
 * `https://pages.tinnox-e2e.test/<page>`, and the browser that shows it maps that name and port
 * 443 to the loopback port below (support/web-fixtures.ts). Nothing resolves the name in DNS:
 * `.test` is reserved (RFC 6761), and the API never resolves or fetches an address.
 */
export const WEB_FIXTURES_SUFFIX = 'tinnox-e2e.test';
export const WEB_FIXTURES_HOST = `pages.${WEB_FIXTURES_SUFFIX}`;
export const WEB_FIXTURES_ORIGIN = `https://${WEB_FIXTURES_HOST}`;
export const WEB_FIXTURES_PORT = 5176;
export const WEB_FIXTURES_LISTEN_URL = `https://127.0.0.1:${String(WEB_FIXTURES_PORT)}`;
