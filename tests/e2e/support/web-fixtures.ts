/**
 * The web page fixtures of the end-to-end run (CMS-18; docs/portal-v2/stage-c-web-pages.md section
 * 9, row 8). The fixtures of tests/fixtures/web-pages are served over https by their own server
 * (serve.mjs) on a loopback port, under the reserved name of support/urls.ts:
 *
 * - The certificate is made for each run by `openssl` (a P-256 key, valid two days, for that one
 *   name) into tests/.run/web-fixtures (gitignored, owner-only). No private key is committed.
 * - A browser that shows a web page of the run is launched by `launchWebBrowser`, with two
 *   switches of Chromium's: `--host-resolver-rules` maps the fixture name (on any port, so 443
 *   too) to the loopback port, and `--ignore-certificate-errors-spki-list` trusts this run's key alone, by
 *   its SPKI digest, for whatever name presents it. Every other certificate is judged as usual.
 *   The switches are the browser's; nothing of the player, its Content-Security-Policy, the
 *   frame's sandbox or the address rules changes.
 * - The player's origin (`http://localhost:5174`) and the fixtures' (`https://pages.tinnox-e2e.test`)
 *   differ in scheme, host and site, as the frame's `allow-same-origin` requires (section 3.1).
 *
 * The server writes one JSON line per request to tests/.run/web-fixtures.log (path and query,
 * fetch metadata, never a cookie's value): the specs read what the framed page asked and
 * reported there, without reaching into the frame.
 */
import { execFileSync, spawn } from 'node:child_process';
import { X509Certificate, createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { request } from 'node:https';
import { connect } from 'node:net';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from '@playwright/test';
import { e2eUrls } from './database.ts';
import { repoRoot, runDir, waitFor } from './stack.ts';
import {
  WEB_FIXTURES_HOST,
  WEB_FIXTURES_LISTEN_URL,
  WEB_FIXTURES_ORIGIN,
  WEB_FIXTURES_SUFFIX,
} from './urls.ts';

export { WEB_FIXTURES_HOST, WEB_FIXTURES_ORIGIN, WEB_FIXTURES_SUFFIX };

/**
 * Where the server listens, read from the one constant the stack's loopback check (EAX-09) also
 * reads, so the address in use is the address checked.
 */
const LISTEN = new URL(WEB_FIXTURES_LISTEN_URL);
const LISTEN_HOST = LISTEN.hostname;
const LISTEN_PORT = Number(LISTEN.port);

const dir = join(runDir, 'web-fixtures');
const certFile = join(dir, 'cert.pem');
const keyFile = join(dir, 'key.pem');
const pidFile = join(runDir, 'web-fixtures.pid');
export const webFixturesLog = join(runDir, 'web-fixtures.log');
const errorLog = join(runDir, 'web-fixtures.err.log');

/** The seeded organisations (scripts/seed.ts): web pages on for the first, off for the second. */
export const FIRST_ORG_ID = '10000000-0000-4000-8000-000000000001';
export const SECOND_ORG_ID = '20000000-0000-4000-8000-000000000001';

/** The address of fixture page `page` (with its query), as a web page of the run names it. */
export function fixtureUrl(page: string): string {
  return `${WEB_FIXTURES_ORIGIN}/${page}`;
}

/** A fresh key and certificate for the fixture name, for this run only. */
function makeCertificate(): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  rmSync(keyFile, { force: true });
  rmSync(certFile, { force: true });
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:prime256v1',
      '-nodes',
      '-keyout',
      keyFile,
      '-out',
      certFile,
      '-days',
      '2',
      '-subj',
      `/CN=${WEB_FIXTURES_HOST}`,
      '-addext',
      `subjectAltName=DNS:${WEB_FIXTURES_HOST}`,
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  chmodSync(keyFile, 0o600);
}

/** Base64 of the SHA-256 of this run's public key (SubjectPublicKeyInfo), as Chromium takes it. */
function certificateSpki(): string {
  const key = new X509Certificate(readFileSync(certFile)).publicKey;
  return createHash('sha256')
    .update(key.export({ type: 'spki', format: 'der' }))
    .digest('base64');
}

/** True when the fixture server answers its index over https with this run's certificate. */
function serving(): Promise<boolean> {
  return new Promise((resolve) => {
    const req = request(
      {
        host: LISTEN_HOST,
        port: LISTEN_PORT,
        path: '/index',
        method: 'GET',
        servername: WEB_FIXTURES_HOST,
        ca: readFileSync(certFile),
        timeout: 1000,
      },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      },
    );
    req.on('error', () => {
      resolve(false);
    });
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.end();
  });
}

/** True when anything accepts a connection on the fixtures' port. */
function portTaken(): Promise<boolean> {
  return portInUse(LISTEN_HOST, LISTEN_PORT);
}

/** True when anything accepts a TCP connection on `host`:`port` within a second. */
export function portInUse(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    socket.setTimeout(1000);
    socket.on('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.on('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.on('error', () => {
      resolve(false);
    });
  });
}

/** Removes this run's key and certificate (global teardown). */
export function removeWebFixtureCertificate(): void {
  rmSync(dir, { recursive: true, force: true });
}

/** Stops the fixture server of this or an interrupted run (by its pid file). */
export async function stopWebFixtures(): Promise<void> {
  if (!existsSync(pidFile)) return;
  const pid = Number(readFileSync(pidFile, 'utf8'));
  rmSync(pidFile, { force: true });
  if (!Number.isInteger(pid) || pid <= 1) return;
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    return;
  }
  await waitFor(
    'the web page fixtures to stop',
    () => {
      try {
        process.kill(pid, 0);
        return Promise.resolve(false);
      } catch {
        return Promise.resolve(true);
      }
    },
    10_000,
  );
}

/** Makes this run's certificate and starts the fixture server on its loopback port. */
export async function startWebFixtures(): Promise<void> {
  await stopWebFixtures();
  if (await portTaken()) {
    throw new Error(
      `something already listens on ${LISTEN.host}, the web page fixtures' port; stop it before the E2E run`,
    );
  }
  makeCertificate();
  writeFileSync(webFixturesLog, '');
  const out = openSync(webFixturesLog, 'a');
  const err = openSync(errorLog, 'w');
  const child = spawn(
    process.execPath,
    [
      join(repoRoot, 'tests', 'fixtures', 'web-pages', 'serve.mjs'),
      '--host',
      LISTEN_HOST,
      '--port',
      String(LISTEN_PORT),
      '--port2',
      '0',
      '--tls-cert',
      certFile,
      '--tls-key',
      keyFile,
    ],
    { detached: true, stdio: ['ignore', out, err], env: { PATH: process.env['PATH'] ?? '' } },
  );
  child.unref();
  if (child.pid === undefined) throw new Error('the web page fixture server did not start');
  writeFileSync(pidFile, String(child.pid));
  await waitFor('the web page fixtures to answer over https', serving, 20_000);
}

/**
 * A Chromium that resolves the fixture name to the fixture server and trusts this run's key
 * (above). Every player context that shows a web page of the run is made from it; the portal
 * contexts use the suite's own browser.
 */
export function launchWebBrowser(): Promise<Browser> {
  return chromium.launch({
    args: [
      // Every port of the one name (a web page's address can only be on 443) to the server.
      `--host-resolver-rules=MAP ${WEB_FIXTURES_HOST} ${LISTEN.host}`,
      `--ignore-certificate-errors-spki-list=${certificateSpki()}`,
    ],
  });
}

/** One line of the fixture server's log. */
export interface FixtureLine {
  readonly type: string;
  readonly method?: string;
  readonly path?: string;
  readonly referer?: string | null;
  readonly origin?: string | null;
  readonly secFetchDest?: string | null;
  readonly secFetchSite?: string | null;
  readonly cookie?: string;
  readonly body?: {
    readonly test?: string;
    readonly mode?: string;
    readonly status?: string;
    readonly detail?: string;
    readonly inFrame?: boolean;
  };
}

/** Every line the fixture server has logged in this run. */
export function fixtureLines(): FixtureLine[] {
  return readFileSync(webFixturesLog, 'utf8')
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as FixtureLine);
}

/** The number of lines logged so far: a mark to read later lines from. */
export function fixtureMark(): number {
  return fixtureLines().length;
}

/** The requests for fixture page `path` (with its query) logged after `mark`. */
export function pageRequestsSince(mark: number, path: string): FixtureLine[] {
  return fixtureLines()
    .slice(mark)
    .filter((line) => line.type === 'request' && line.path === path);
}

/**
 * Sets the organisation's web pages switch with the staff tool itself (scripts/org-feature.ts),
 * as TINNOX staff would, on the run's database: one transaction that writes the flag and its
 * `org.feature_set` audit row. Returns what the tool printed; throws when it exits non-zero.
 */
export function setWebPagesWithStaffTool(
  orgId: string,
  state: 'on' | 'off',
  requestRef: string,
): string {
  return setFeatureWithStaffTool('web-pages', orgId, state, requestRef);
}

/**
 * Sets one of the organisation's switches with the staff tool itself (scripts/org-feature.ts):
 * web pages (CMS-18) or wayfinding maps (CMS-116, W16). Returns what the tool printed; throws
 * when it exits non-zero.
 */
export function setFeatureWithStaffTool(
  feature: 'web-pages' | 'wayfinding',
  orgId: string,
  state: 'on' | 'off',
  requestRef: string,
): string {
  return execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      join(repoRoot, 'scripts', 'org-feature.ts'),
      'set',
      feature,
      state,
      '--org',
      orgId,
      '--request-ref',
      requestRef,
      '--executed-by',
      'e2e-runner',
    ],
    {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      // The run's own database, never the development one the root .env names.
      env: { ...process.env, DATABASE_MIGRATOR_URL: e2eUrls().migrator },
    },
  );
}

// ---------------------------------------------------------------------------------------------
// What the player page shows of a web item. Read from the player's own DOM; nothing reaches into
// the frame's document.
// ---------------------------------------------------------------------------------------------

/** The frame of a revealed web layer, as the player built it. */
export interface WebFrameInfo {
  readonly src: string | null;
  readonly hasSrcdoc: boolean;
  readonly sandbox: string | null;
  readonly allow: string | null;
  readonly referrerPolicy: string | null;
  readonly tabIndex: string | null;
  readonly inert: boolean;
  readonly pointerEvents: string;
  readonly title: string | null;
  /** The frame's layout width in CSS pixels (the page width) and its drawn box on screen. */
  readonly layoutWidth: number;
  readonly box: { x: number; y: number; width: number; height: number };
}

/** The revealed layer of a zone (0 is the main zone) when it is a web item's, else null. */
export interface WebLayerInfo {
  /** `frame`, `fallback`, `withheld` or `window` (apps/player-web/src/ui/presenter.ts). */
  readonly web: string | null;
  readonly assetId: string | null;
  readonly frame: WebFrameInfo | null;
  readonly image: { naturalWidth: number; naturalHeight: number } | null;
}

export function webLayerInfo(page: Page, zone: number): Promise<WebLayerInfo | null> {
  return page.evaluate(
    (testId) => {
      const layer = document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
      if (layer === null || layer.dataset['kind'] !== 'web') return null;
      const frame = layer.querySelector('iframe');
      const img = layer.querySelector('img');
      let frameInfo: WebFrameInfo | null = null;
      if (frame !== null) {
        const rect = frame.getBoundingClientRect();
        frameInfo = {
          src: frame.getAttribute('src'),
          hasSrcdoc: frame.hasAttribute('srcdoc'),
          sandbox: frame.getAttribute('sandbox'),
          allow: frame.getAttribute('allow'),
          referrerPolicy: frame.getAttribute('referrerpolicy'),
          tabIndex: frame.getAttribute('tabindex'),
          inert: frame.inert,
          pointerEvents: getComputedStyle(frame).pointerEvents,
          title: frame.getAttribute('title'),
          layoutWidth: frame.offsetWidth,
          box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        };
      }
      return {
        web: layer.dataset['web'] ?? null,
        assetId: layer.dataset['assetId'] ?? null,
        frame: frameInfo,
        image:
          img === null
            ? null
            : { naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight },
      };
    },
    zone === 0 ? 'active-layer' : `zone-${String(zone)}-active-layer`,
  );
}

/** How many frames the player's document holds now, revealed or loading unseen. */
export function frameCount(page: Page): Promise<number> {
  return page.evaluate(() => document.querySelectorAll('iframe').length);
}

/** One reveal of the main zone: what kind of item, and for a web item what stood in. */
export interface Reveal {
  readonly at: number;
  readonly kind: string;
  readonly web: string | null;
  readonly assetId: string | null;
  /** A web item's frame address, when the layer holds a frame. */
  readonly src: string | null;
}

/**
 * Starts (or restarts) a log of every layer the main zone reveals, stamped with the page's clock,
 * as 07-apps-player.spec.ts logs apps.
 */
export async function startRevealLog(page: Page): Promise<void> {
  await page.evaluate(() => {
    const store = window as unknown as {
      __reveals?: Reveal[];
      __revealObserver?: MutationObserver;
    };
    store.__revealObserver?.disconnect();
    const log: Reveal[] = [];
    store.__reveals = log;
    store.__revealObserver = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type !== 'attributes' || record.attributeName !== 'data-testid') continue;
        const layer = record.target as HTMLElement;
        if (layer.getAttribute('data-testid') !== 'active-layer') continue;
        if (record.oldValue === 'active-layer') continue;
        log.push({
          at: Date.now(),
          kind: layer.dataset['kind'] ?? '',
          web: layer.dataset['web'] ?? null,
          assetId: layer.dataset['assetId'] ?? null,
          src: layer.querySelector('iframe')?.getAttribute('src') ?? null,
        });
      }
    });
    store.__revealObserver.observe(document.documentElement, {
      subtree: true,
      attributes: true,
      attributeFilter: ['data-testid'],
      attributeOldValue: true,
    });
  });
}

export function reveals(page: Page): Promise<Reveal[]> {
  return page.evaluate(() => (window as unknown as { __reveals?: Reveal[] }).__reveals ?? []);
}

/**
 * The features the player's frame withholds, `WEB_FRAME_WITHHELD`, read from the player's source
 * (apps/player-web/src/ui/web-frame.ts) as text: the player package exports no entry for it, and
 * this suite changes nothing in apps/. Throws when the constant cannot be read, so a renamed or
 * reshaped list fails loudly instead of comparing against nothing.
 */
export function playerFrameWithheld(): string[] {
  const source = readFileSync(
    join(repoRoot, 'apps', 'player-web', 'src', 'ui', 'web-frame.ts'),
    'utf8',
  );
  const list = /export const WEB_FRAME_WITHHELD = \[([\s\S]*?)\] as const;/.exec(source)?.[1];
  const names = [...(list ?? '').matchAll(/'([a-z-]+)'/g)].map((match) => match[1] ?? '');
  if (names.length < 10) throw new Error('could not read WEB_FRAME_WITHHELD from web-frame.ts');
  return names;
}
