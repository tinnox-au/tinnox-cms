/**
 * Test harness: the real application (buildApp) on a real listener, against the
 * integration-test PostgreSQL database as the runtime role tinnox_app.
 *
 * These are substituted, and only here in test code:
 *  - Sign-in. Tests do not drive the identity provider; `signIn` creates a session
 *    row through the same sec.session_create function the callback uses. The real
 *    OIDC flow is exercised by scripts/live-check.mjs against Keycloak.
 *  - The validation worker. `actAsWorker` writes a verdict file into the outbox the
 *    way the worker container does; the API's ingestion code is the real one.
 *  - E-mail. `ctx.mail` records each message in `sentMail` instead of sending it
 *    (Mailpit is for local manual checks and the e2e run).
 *  - Stripe. An application with the STRIPE_ settings reads its invoices from a server of the
 *    test's own (startStripeStandIn), never from Stripe.
 */
import { wayfindingConfirms } from '../../../tests/support/wayfinding-confirms.ts';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AppDtoSchema,
  DOCUMENT_PAGE,
  documentPageFileName,
  documentPageThumbFileName,
  LAYOUT_UNITS,
  LayoutDtoSchema,
  ROUTES,
  ScheduleDtoSchema,
  WayfindingAppDtoSchema,
  WebPageDtoSchema,
  type AppContent,
  type ApiError,
  type ApiErrorCode,
  type AuditAction,
  type AppDto,
  type LayoutDto,
  type LayoutZoneInput,
  type MediaJobResult,
  type PlaylistItemInput,
  type PushContent,
  type Role,
  type ScheduleDto,
  type ScheduleEventInput,
  type WayfindingAppDto,
  type WebPageDto,
} from '@tinnox/contracts';
import {
  anyOf,
  MEDIA_PROCESSING_JOBS_CAP,
  mediaProcessingJobs,
  poolAsTx,
  sessionCreate,
  sha256,
  type OrgId,
} from '@tinnox/db';
import {
  testOrgId,
  unjudgedSql,
  withOrg,
  withoutOrg,
  createPool,
  type Pool,
  databaseOn,
} from '@tinnox/db/testing';
import { createDeliveryRegistry } from '@tinnox/delivery';
import { LocalObjectStorage } from '@tinnox/storage';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import pg from 'pg';
import sharp from 'sharp';
import { expect } from 'vitest';
import { runDisplayAlerts, type DisplayAlertDeps, type DisplayAlertResult } from '../src/alerts.ts';
import {
  runCopyEpisodes,
  type CopyEpisodesDeps,
  type CopyEpisodesResult,
} from '../src/copy-episodes.ts';
import {
  runLicenceNotices,
  type LicenceNoticeDeps,
  type LicenceNoticeResult,
} from '../src/licence-notices.ts';
import { buildApp } from '../src/app.ts';
import { IdentityProviderError, type IdentityProvider } from '../src/auth/oidc.ts';
import { ROUTE_PERMISSIONS } from '../src/auth/permissions.ts';
import { createStripe } from '../src/billing/stripe.ts';
import { loadConfig, RUNTIME_ENV_NAMES, type AppConfig } from '../src/config.ts';
import type { AppContext } from '../src/context.ts';
import { createLogger } from '../src/logger.ts';
import type { MailMessage, Mailer } from '../src/mail.ts';
import { MapOpenCounts, writeMapOpenCounts, type MapCountsRun } from '../src/map-counts.ts';
import { MediaPipeline } from '../src/media/pipeline.ts';
import { buildMediaUrl } from '../src/security.ts';
import {
  actionsOf,
  declaredRouteAudit,
  OFF_ROUTE_AUDIT,
  OTHER_ROUTE_AUDIT,
} from '../src/route-audit.ts';
import { installResponseContractCheck } from './response-contract.ts';
import { paidInvoice, signedHeader, type StripeStandIn } from './support/stripe-stand-in.ts';

// Tests outside apps/api reach this harness only as '@tinnox/api/test-support', so the types they
// need are re-exported here. RUNTIME_ENV_NAMES is deliberately not: the e2e stack takes it from
// the light entry '@tinnox/api/test-support/runtime-env' (./runtime-env.ts), so that the
// stackless layout checks never load this file (CHK-9).
export type { IdentityProvider };
// The fault harness and the race helpers (adoption plan step 33): faultHarness, faultyPool and
// statementHolds; waitForLockWaiters, waitForLockWait, twoTransactions and backendPid.
export * from './support/faults.ts';

export * from './support/race.ts';
// The server that answers in Stripe's place, and its invoices and signatures.
export * from './support/stripe-stand-in.ts';
/** The keyed name of a client's address in an audit row, for a test that knows the address. */
export { clientFingerprint } from '../src/security.ts';

export {
  installResponseContractCheck,
  routesCheckedForContract,
  takeResponseContractMismatches,
} from './response-contract.ts';

/**
 * What the route `${METHOD} ${pattern}` says a request to it can audit (src/route-audit.ts and
 * the `audit` field of ROUTE_PERMISSIONS): the actions of its own work, and the refusals its
 * guards record. Undefined for a route that says nothing, which the application refuses to
 * start with.
 */
export function declaredAudit(
  route: string,
): { readonly own: readonly AuditAction[]; readonly guard: readonly AuditAction[] } | undefined {
  const declared = declaredRouteAudit(route, ROUTE_PERMISSIONS);
  return declared === undefined
    ? undefined
    : { own: actionsOf(declared.audit), guard: declared.guard };
}

/** Every route with an audit statement, each with what `declaredAudit` gives for it. */
export function declaredAudits(): {
  readonly route: string;
  readonly own: readonly AuditAction[];
  readonly guard: readonly AuditAction[];
}[] {
  return [...Object.keys(ROUTE_PERMISSIONS), ...Object.keys(OTHER_ROUTE_AUDIT)].flatMap((route) => {
    const declared = declaredAudit(route);
    return declared === undefined ? [] : [{ route, ...declared }];
  });
}

/** What writes `action` outside the routes (a job, provisioning, a migration), or undefined. */
export function offRouteWriter(action: AuditAction): string | undefined {
  return OFF_ROUTE_AUDIT[action];
}

/**
 * Every route the application registers, as `${METHOD} ${pattern}` (HEAD read as GET, OPTIONS
 * left out): the keys of ROUTE_PERMISSIONS and OTHER_ROUTE_AUDIT. The start-up checks on Fastify's
 * onRoute hook (createRouteCheck, createRouteAuditCheck) refuse to start when a registered route
 * is missing from them or a key matches no route, so these are the registered routes; `app`
 * confirms each one is served.
 */
export function registeredRoutes(app: FastifyInstance): string[] {
  const routes = [...Object.keys(ROUTE_PERMISSIONS), ...Object.keys(OTHER_ROUTE_AUDIT)];
  for (const route of routes) {
    const [method = '', url = ''] = route.split(' ');
    if (!app.hasRoute({ method, url })) {
      throw new Error(`${route} has a row in the route tables but is not served`);
    }
  }
  return routes;
}

/**
 * The status each error code is answered with, written out here as the tests' own oracle. Since
 * step 28 of the adoption plan the API takes the status of an HttpError from STATUS_OF
 * (packages/contracts/src/errors.ts); this copy stays separate so that a wrong entry there fails
 * the tests that use expectError instead of moving them with it, for the codes those tests assert.
 * The unit test in packages/contracts/src/contracts.test.ts holds the whole of STATUS_OF to a
 * literal table, every code included. No route answers
 * `pairing_expired`: a poll of an expired pairing answers 200 with `{ status: 'expired' }`.
 */
export const ERROR_STATUS = Object.freeze({
  bad_request: 400,
  validation_failed: 400,
  pairing_code_invalid: 400,
  unauthenticated: 401,
  device_revoked: 401,
  forbidden: 403,
  csrf_failed: 403,
  origin_not_allowed: 403,
  url_expired: 403,
  url_signature_invalid: 403,
  not_found: 404,
  conflict: 409,
  idempotency_conflict: 409,
  media_not_ready: 409,
  media_in_use: 409,
  playlist_in_use: 409,
  app_in_use: 409,
  schedule_in_use: 409,
  layout_in_use: 409,
  last_owner: 409,
  licence_required: 409,
  licence_limit_reached: 409,
  licence_restricted: 409,
  stale: 409,
  payload_too_large: 413,
  storage_quota_exceeded: 413,
  unsupported_media_type: 415,
  range_not_satisfiable: 416,
  publication_rejected: 422,
  report_too_large: 422,
  rate_limited: 429,
  pairing_locked: 429,
  internal_error: 500,
  commit_outcome_unknown: 500,
  service_unavailable: 503,
  mail_not_configured: 503,
  confirmation_not_sent: 503,
} satisfies Record<Exclude<ApiErrorCode, 'pairing_expired'>, number>);
export type AnsweredErrorCode = keyof typeof ERROR_STATUS;

/**
 * Asserts that `response` is the error `code`, with the status that code is answered with, and
 * returns the error envelope. A test asserts the exact answer, never a range or "not 401": those
 * pass on a crash or a rate limit (RCX-03; the lint is NO_RANGE_STATUS in eslint.config.js).
 */
export async function expectError(
  response: Response,
  code: AnsweredErrorCode,
): Promise<ApiError['error']> {
  const text = await response.text();
  const what = `${response.status} ${text.slice(0, 300)}`;
  expect(response.status, what).toBe(ERROR_STATUS[code]);
  const body = JSON.parse(text) as ApiError;
  expect(body.error.code, what).toBe(code);
  return body.error;
}

/**
 * A media address signed with the application's own secret, on its own listener: what
 * POST /player/media-urls would hand out for these claims, valid for a minute from now.
 */
export function signedMediaUrl(
  t: TestApp,
  claims: {
    readonly registrationId: string;
    readonly publicationId: string;
    readonly assetId: string;
  },
): string {
  const expiresAtSeconds = Math.floor(t.ctx.now().getTime() / 1000) + 60;
  const url = new URL(
    buildMediaUrl(t.config.apiPublicOrigin, t.config.mediaUrlHmacSecret, {
      ...claims,
      expiresAtSeconds,
    }),
  );
  return `${t.url}${url.pathname}${url.search}`;
}

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const envFile = join(repoRoot, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

function need(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`${name} is not set; run "npm run setup" and "npm run infra:up"`);
  }
  return value;
}

/**
 * The names of `env` that the API reads (RUNTIME_ENV_NAMES in src/config.ts). A test that starts
 * a real entry point gives it this, never the whole root .env: that file also holds the
 * administrator credentials, which loadConfig refuses in the process environment (D5).
 */
export function apiEnvironment(env: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => RUNTIME_ENV_NAMES.includes(name)),
  );
}

export const PORTAL_ORIGIN = 'http://localhost:5173';
export const PLAYER_ORIGIN = 'http://localhost:5174';

/** Sign-in is not under test here; any attempt to use the provider fails loudly. */
const noIdentityProvider: IdentityProvider = {
  beginLogin: (_options?: { readonly reauthenticate?: boolean }) =>
    Promise.reject(new IdentityProviderError('unavailable', 'not available in tests')),
  completeLogin: () =>
    Promise.reject(new IdentityProviderError('unavailable', 'not available in tests')),
  endSessionUrl: () => Promise.resolve(null),
  check: () => Promise.resolve(false),
};

export interface TestApp {
  readonly app: FastifyInstance;
  readonly ctx: AppContext;
  readonly config: AppConfig;
  /**
   * The application's own pool: every route, the media pipeline and the alert check use it,
   * through `ctx.db`, the handle `databaseOn(pool)` of @tinnox/db/testing gave it.
   */
  readonly pool: Pool;
  /**
   * A second pool as tinnox_app, for SQL a test writes itself: arranging rows no route makes,
   * ending a member's sessions under a route's feet, a sign-in without the provider. The
   * audit-debt guard of the test database judges every write on `pool`, which is product code,
   * and none on this one (packages/db/src/audit-debt-guard.ts), so each use says why: `why` is
   * what the SQL is, and never a route's or a job's own call. Reading on `pool` is fine.
   */
  testSql(why: string): Pool;
  readonly url: string;
  readonly jobsDir: string;
  readonly mediaRoot: string;
  /** Every message given to `ctx.mail`, in order (the default recording mailer). */
  readonly sentMail: MailMessage[];
  /** Moves the application clock forward (signed URL expiry, staleness, job deadlines). */
  advanceClock(ms: number): void;
  close(): Promise<void>;
}

export interface TestAppOptions {
  /** Wraps the app's database pool, for example to inject a fault (used by every route and the pipeline). */
  readonly wrapPool?: (pool: Pool) => Pool;
  /** Replaces the recording mailer; null is a server without SMTP. */
  readonly mail?: Mailer | null;
  /** Replaces the identity provider, which otherwise refuses every sign-in and has no sign-out address. */
  readonly identityProvider?: IdentityProvider;
  /**
   * The port of the stand-in for Stripe (startStripeStandIn), for an application with the settings
   * of stripeSettings(). One with those settings and no port does not start: it would call Stripe.
   */
  readonly stripePort?: number;
  /**
   * The application's logger, for a test that asserts a log line (`capturedLogs`); the
   * application logs nowhere otherwise.
   */
  readonly logger?: FastifyBaseLogger;
}

/** One line the application logged: its level as pino numbers it (40 warn, 50 error) and its message. */
export interface LoggedLine {
  readonly level: number;
  readonly msg: string;
  readonly [field: string]: unknown;
}

/**
 * The production logger (createLogger of src/logger.ts, with its redaction and serializers)
 * writing into `lines` instead of stdout: pass `logger` as `startTestApp(…, { logger })` and
 * read what a request logged from `lines`. It takes every level, so that a test which looks for a
 * detail that no line may hold sees the lines of LOG_LEVEL=trace too.
 */
export function capturedLogs(): {
  readonly logger: FastifyBaseLogger;
  readonly lines: LoggedLine[];
} {
  const lines: LoggedLine[] = [];
  const logger = createLogger('trace', false, {
    write(line: string) {
      lines.push(JSON.parse(line) as LoggedLine);
    },
  });
  return { logger, lines };
}

export async function startTestApp(
  limitOverrides: Record<string, string> = {},
  rateLimitScale = 1000,
  options: TestAppOptions = {},
): Promise<TestApp> {
  const scratch = await mkdtemp(join(tmpdir(), 'tinnox-api-test-'));
  const jobsDir = join(scratch, 'jobs');
  const mediaRoot = join(scratch, 'media');
  const config = loadConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_URL: need('TEST_DATABASE_URL'),
    API_HOST: '127.0.0.1',
    API_PORT: '4000',
    API_PUBLIC_ORIGIN: 'http://localhost:4000',
    PORTAL_ORIGIN,
    PLAYER_ORIGIN,
    // Random per run: tests never depend on the development secrets.
    SESSION_SECRET: randomBytes(32).toString('base64url'),
    MEDIA_URL_HMAC_SECRET: randomBytes(32).toString('base64url'),
    PAIRING_CLIENT_KEY_SECRET: randomBytes(32).toString('base64url'),
    OIDC_ISSUER: 'http://localhost:8080/realms/tinnox-dev',
    OIDC_CLIENT_ID: 'tinnox-portal-bff',
    OIDC_CLIENT_SECRET: randomBytes(24).toString('base64url'),
    OIDC_REDIRECT_URI: `${PORTAL_ORIGIN}/api/auth/callback`,
    OIDC_POST_LOGOUT_REDIRECT_URI: `${PORTAL_ORIGIN}/`,
    MEDIA_ROOT: mediaRoot,
    MEDIA_JOBS_DIR: jobsDir,
    LIMIT_PAIRING_MAX_SESSIONS_PER_IP: '100000',
    ...limitOverrides,
  });
  if (config.stripe !== null && options.stripePort === undefined) {
    throw new Error('startTestApp: the STRIPE_ settings need stripePort, or a test calls Stripe');
  }
  let offsetMs = 0;
  const now = (): Date => new Date(Date.now() + offsetMs);
  const created = createPool({
    connectionString: config.databaseUrl,
    applicationName: 'tinnox-api-test',
    max: 12,
  });
  const pool = options.wrapPool?.(created) ?? created;
  // What the API holds in place of the pool (AppContext.db), as createDatabase gives main.ts.
  const db = databaseOn(pool);
  const testSqlPool = createPool({
    connectionString: config.databaseUrl,
    applicationName: unjudgedSql(
      'the API harness pool for SQL a test writes itself; each use of testSql() gives its own reason',
    ),
    max: 4,
  });
  const storage = await LocalObjectStorage.create({ root: mediaRoot });
  const silent = { info: () => undefined, warn: () => undefined, error: () => undefined };
  const media = new MediaPipeline({
    jobsDir,
    db,
    storage,
    limits: config.limits,
    documents: config.mediaDocumentsEnabled,
    logger: silent,
    now,
  });
  await media.prepare();
  const sentMail: MailMessage[] = [];
  const recording: Mailer = {
    send: (message) => {
      sentMail.push(message);
      return Promise.resolve();
    },
  };
  const ctx: AppContext = {
    config,
    db,
    storage,
    delivery: createDeliveryRegistry({
      browser: {
        maxAssetBytes: config.limits.maxUploadBytes,
        maxItems: config.limits.maxPlaylistItems,
        maxVideoWidthPx: config.limits.maxVideoWidthPx,
        maxVideoHeightPx: config.limits.maxVideoHeightPx,
      },
    }),
    idp: options.identityProvider ?? noIdentityProvider,
    media,
    mail: options.mail === undefined ? recording : options.mail,
    stripe: createStripe(config.stripe, options.stripePort),
    mapOpens: new MapOpenCounts(),
    now,
    rateLimitScale,
  };
  const app = await buildApp(ctx, { logger: options.logger ?? false });
  // Every answer of every test is parsed with the schema its client parses it with (UTX-01).
  installResponseContractCheck(app, registeredRoutes(app));
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address() as AddressInfo;
  return {
    app,
    ctx,
    config,
    pool,
    testSql(why: string): Pool {
      unjudgedSql(why); // refuses a use with no reason
      return testSqlPool;
    },
    url: `http://127.0.0.1:${address.port}`,
    jobsDir,
    mediaRoot,
    sentMail,
    advanceClock(ms: number): void {
      offsetMs += ms;
    },
    async close(): Promise<void> {
      await app.close();
      await media.stop();
      await created.end();
      await testSqlPool.end();
      await rm(scratch, { recursive: true, force: true });
    },
  };
}

export interface TestOrg {
  readonly orgId: OrgId;
  readonly siteId: string;
  readonly membershipId: string;
  readonly oidcSub: string;
}

/**
 * The screen limit of an organisation's fixture licence: far above any count a test makes (the
 * most any file pairs is a few dozen), so no existing test reaches it when pairing counts
 * screens against the licence. A test of the limit itself says its own with `licenceScreens`.
 */
export const FIXTURE_LICENCE_SCREENS = 1000;

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * A licence number, TNX-XXXX-XXXX in Crockford Base32, from node:crypto. licence_grant_number_key
 * is unique across the whole database and every test creates organisations, so the number is
 * drawn, never counted or reused.
 */
export function fixtureLicenceNumber(): string {
  const characters = Array.from(randomBytes(8), (byte) => CROCKFORD.charAt(byte & 31)).join('');
  return `TNX-${characters.slice(0, 4)}-${characters.slice(4)}`;
}

/**
 * Writes one licence for the organisation `client` is inside (app.org_id set, in a transaction):
 * a "custom" plan with `screens` screens that counts from a day before the database's now() to
 * 3,000 days after it, inside licence_grant_term_max (3,660 days of 24 hours). Every instant is
 * the database's own. Written as tinnox_migrator, like the organisation beside it, with no audit
 * row: a fixture is arranged data, and the audit-debt guard judges tinnox_app sessions only.
 * Arrange-only: staff's own path, with its audit row, is scripts/lib/provision.ts.
 */
export async function insertFixtureLicence(
  client: pg.Client,
  orgId: string,
  screens: number,
): Promise<void> {
  await client.query(
    `INSERT INTO licence_grant
       (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref, created_by)
     VALUES ($1, $2, 'custom', $3, now() - interval '1 day', now() + interval '3000 days',
             'staff_exception', 'api-test-fixture', 'api-test')`,
    [orgId, fixtureLicenceNumber(), screens],
  );
}

/**
 * Creates an organisation with one site and one member, as the migrator (arranging data only).
 * The member is an Owner unless `role` says otherwise, and has no display name unless one is
 * given. The organisation is licensed, in the same transaction, with one licence that counts for
 * the whole of any test run (insertFixtureLicence) and gives FIXTURE_LICENCE_SCREENS screens,
 * or `licenceScreens`. `tryOut: true` leaves it with no licence, as a new customer is before
 * staff license it.
 */
export async function createOrg(
  name: string,
  options: {
    readonly role?: Role;
    readonly displayName?: string | null;
    readonly tryOut?: boolean;
    readonly licenceScreens?: number;
  } = {},
): Promise<TestOrg> {
  if (options.tryOut === true && options.licenceScreens !== undefined) {
    throw new Error('createOrg: a try-out organisation has no licence, so no screen limit');
  }
  const org: TestOrg = {
    orgId: testOrgId(randomUUID()),
    siteId: randomUUID(),
    membershipId: randomUUID(),
    oidcSub: `api-test-${randomUUID()}`,
  };
  const client = new pg.Client({ connectionString: need('TEST_DATABASE_MIGRATOR_URL') });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.org_id', $1, true)", [org.orgId]);
    await client.query('INSERT INTO organization (id, name) VALUES ($1, $2)', [org.orgId, name]);
    await client.query('INSERT INTO site (id, org_id, name, timezone) VALUES ($1, $2, $3, $4)', [
      org.siteId,
      org.orgId,
      `${name} site`,
      'Australia/Melbourne',
    ]);
    await client.query(
      'INSERT INTO membership (id, org_id, oidc_sub, role, display_name) VALUES ($1, $2, $3, $4, $5)',
      [
        org.membershipId,
        org.orgId,
        org.oidcSub,
        options.role ?? 'owner',
        options.displayName ?? null,
      ],
    );
    if (options.tryOut !== true) {
      await insertFixtureLicence(
        client,
        org.orgId,
        options.licenceScreens ?? FIXTURE_LICENCE_SCREENS,
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
  return org;
}

/** The STRIPE_ settings, invented for one application: this file holds nothing like a key. */
export function stripeSettings(): Record<string, string> {
  const invented = (): string => randomBytes(24).toString('hex');
  return {
    STRIPE_SECRET_KEY: ['rk', 'test', invented()].join('_'),
    STRIPE_WEBHOOK_SECRET: ['whsec', invented()].join('_'),
    STRIPE_WEBHOOK_SECRET_NEXT: ['whsec', invented()].join('_'),
    STRIPE_MODE: 'test',
  };
}

/** An invented id of Stripe's, as long as a real one: the audit row scan stops at 32 characters. */
export function stripeId(prefix: 'cus_' | 'in_'): string {
  // In capital and small letters, as Stripe's are.
  return `${prefix}Ab${randomBytes(prefix === 'cus_' ? 6 : 11).toString('hex')}`;
}

/** An offer of an organisation, and the Stripe customer that pays for it. */
export interface TestOffer {
  readonly offerId: string;
  readonly customerId: string;
}

/**
 * Arranging only: a licence offer as staff write it, with the organisation's Stripe customer
 * linked by its first one. Five screens for A$1,200 a month, by card, unless `terms` differ.
 */
export async function offeredLicence(
  org: TestOrg,
  terms: Readonly<Record<string, unknown>> = {},
): Promise<TestOffer> {
  const row = {
    org_id: org.orgId,
    plan: 'professional',
    screens: 5,
    interval: 'month',
    amount_cents: 120_000,
    currency: 'aud',
    bank_transfer: false,
    request_ref: `Q-${randomUUID()}`,
    created_by: 'api-test',
    ...terms,
  };
  const names = Object.keys(row);
  const places = names.map((_, index) => `$${String(index + 1)}`);
  let offerId = '';
  let customerId = '';
  await asMigratorIn(org.orgId, async (migrator) => {
    await migrator.query(
      `INSERT INTO billing_account (org_id, stripe_customer_id) VALUES ($1, $2)
       ON CONFLICT DO NOTHING`,
      [org.orgId, stripeId('cus_')],
    );
    const account = await migrator.query<{ id: string }>(
      'SELECT stripe_customer_id AS id FROM billing_account WHERE org_id = $1',
      [org.orgId],
    );
    customerId = account.rows[0]?.id ?? '';
    const offer = await migrator.query<{ id: string }>(
      `INSERT INTO licence_offer (${names.join(', ')}) VALUES (${places.join(', ')}) RETURNING id`,
      Object.values(row),
    );
    offerId = offer.rows[0]?.id ?? '';
  });
  return { offerId, customerId };
}

/**
 * A new invoice for the offer, paid by card, which `stripe` gives from now on; `fields` stand in
 * place of its own. Answers its id, which is all that a message says of it.
 */
export function paidStripeInvoice(
  stripe: StripeStandIn,
  offer: TestOffer,
  fields: Parameters<typeof paidInvoice>[0] = {},
): string {
  const id = stripeId('in_');
  const invoice = paidInvoice({
    id,
    customer: offer.customerId,
    number: `${randomBytes(4).toString('hex').toUpperCase()}-0001`,
    metadata: { licence_offer_id: offer.offerId },
    ...fields,
  });
  stripe.answers.set(id, invoice);
  return id;
}

/** Sends what Stripe sends once an invoice is paid, signed at the application's clock. */
export function sendStripeMessage(t: TestApp, invoiceId: string): Promise<Response> {
  const secret = t.config.stripe?.webhookSecrets[0];
  if (secret === undefined) throw new Error('the application has no STRIPE_ settings');
  const body = JSON.stringify({
    id: 'evt_1',
    object: 'event',
    type: 'invoice.paid',
    livemode: false,
    data: { object: { id: invoiceId, object: 'invoice' } },
  });
  return fetch(`${t.url}${ROUTES.stripeWebhook}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'stripe-signature': signedHeader(body, secret, t.ctx.now()),
    },
    body,
  });
}

/** Adds another member to an organisation, an Owner unless `role` says otherwise. */
export async function addMember(
  org: TestOrg,
  role: Role = 'owner',
  displayName: string | null = null,
): Promise<TestOrg> {
  const member: TestOrg = {
    ...org,
    membershipId: randomUUID(),
    oidcSub: `api-test-${randomUUID()}`,
  };
  const client = new pg.Client({ connectionString: need('TEST_DATABASE_MIGRATOR_URL') });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.org_id', $1, true)", [org.orgId]);
    await client.query(
      'INSERT INTO membership (id, org_id, oidc_sub, role, display_name) VALUES ($1, $2, $3, $4, $5)',
      [member.membershipId, member.orgId, member.oidcSub, role, displayName],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
  return member;
}

export interface Operator {
  /** Sends a request as the signed-in operator; state-changing methods get Origin and the CSRF token. */
  fetch(path: string, init?: RequestInit & { json?: unknown }): Promise<Response>;
  readonly cookie: string;
  readonly csrfToken: string;
}

/**
 * Creates a session for the member through sec.session_create and returns a client that uses it.
 * `authTime` defaults to a minute from now, after any cut-off a test has set (even within the
 * same second, or with the database clock a little ahead; nothing checks an upper bound). Tests
 * of the cut-off pass their own. `idToken` is what the provider would have issued; none unless
 * given.
 */
export async function signIn(
  t: TestApp,
  org: TestOrg,
  options: { readonly authTime?: Date | null; readonly idToken?: string } = {},
): Promise<Operator> {
  const sessionId = randomBytes(32).toString('base64url');
  const csrfToken = randomBytes(32).toString('base64url');
  // In a transaction, as the callback route calls it: sessionCreate takes a PreOrgTx (D2). On the
  // test's own pool: the callback writes auth.login with the session, and this stand-in for it
  // writes no audit row, which the audit-debt guard would refuse on the application's pool.
  const created = await withoutOrg(
    t.testSql('a sign-in without the provider, standing in for the callback'),
    (tx) =>
      sessionCreate(tx, {
        idHash: sha256(sessionId),
        oidcSub: org.oidcSub,
        csrfToken,
        ttlSeconds: 3600,
        idToken: options.idToken ?? null,
        authTime: options.authTime === undefined ? new Date(Date.now() + 60_000) : options.authTime,
      }),
  );
  if (created.outcome !== 'created') {
    throw new Error(`test member could not sign in: ${created.outcome}`);
  }
  const cookie = `${t.config.sessionCookieName}=${sessionId}`;
  return {
    cookie,
    csrfToken,
    fetch(path, init = {}) {
      const { json, ...rest } = init;
      const method = (rest.method ?? 'GET').toUpperCase();
      const headers = new Headers(rest.headers);
      headers.set('cookie', cookie);
      if (method !== 'GET' && method !== 'HEAD') {
        if (!headers.has('origin')) headers.set('origin', PORTAL_ORIGIN);
        if (!headers.has('x-csrf-token')) headers.set('x-csrf-token', csrfToken);
      }
      if (json !== undefined) headers.set('content-type', 'application/json');
      return fetch(`${t.url}${path}`, {
        ...rest,
        method,
        headers,
        ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
      });
    },
  };
}

export async function createDisplay(
  operator: Operator,
  org: TestOrg,
  name = 'Test display',
): Promise<{ id: string }> {
  const response = await operator.fetch('/api/displays', {
    method: 'POST',
    json: { siteId: org.siteId, name, canvas: { width: 640, height: 360 } },
  });
  if (response.status !== 201) throw new Error(`display create failed: ${response.status}`);
  return (await response.json()) as { id: string };
}

export async function pngBytes(width = 32, height = 16): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: randomBytes(1)[0] ?? 0, g: 80, b: 160 },
    },
  })
    .png()
    .toBuffer();
}

/** Format and pixel size of an image, decoded here in test code only (the API never decodes). */
export async function imageMetadata(
  bytes: Uint8Array,
): Promise<{ format: string | null; width: number; height: number; chroma: string | null }> {
  const meta = await sharp(bytes).metadata();
  return {
    format: meta.format ?? null,
    width: meta.width ?? 0,
    height: meta.height ?? 0,
    // A JPEG's chroma subsampling: "4:4:4" is full chroma (a document's pages, CMS-17).
    chroma: meta.chromaSubsampling ?? null,
  };
}

export async function uploadBytes(
  operator: Operator,
  bytes: Uint8Array,
  name = 'sample.png',
): Promise<Response> {
  const body = new FormData();
  body.set('file', new Blob([Uint8Array.from(bytes)]), name);
  return operator.fetch('/api/media', { method: 'POST', body });
}

/** Writes a verdict into the outbox exactly as the worker container does (temp file, then rename). */
export async function actAsWorker(
  t: TestApp,
  result: MediaJobResult | string,
  jobId?: string,
): Promise<void> {
  const id = typeof result === 'string' ? jobId : result.jobId;
  if (id === undefined) throw new Error('job id is required for a raw verdict');
  const text = typeof result === 'string' ? result : JSON.stringify(result);
  await writeFile(join(t.jobsDir, 'outbox', `${id}.json`), text);
}

/** Uploads a PNG, lets the "worker" accept it and has the API ingest the verdict. Returns the ready media. */
export async function readyImage(
  t: TestApp,
  operator: Operator,
  size: { width: number; height: number } = { width: 32, height: 16 },
): Promise<{ id: string; bytes: number; sha256: string }> {
  const upload = await uploadBytes(operator, await pngBytes(size.width, size.height));
  if (upload.status !== 201)
    throw new Error(`upload failed: ${upload.status} ${await upload.text()}`);
  const { media } = (await upload.json()) as { media: { id: string } };
  await actAsWorker(t, {
    schemaVersion: 1,
    jobId: media.id,
    outcome: 'accepted',
    kind: 'image',
    mimeType: 'image/png',
    width: size.width,
    height: size.height,
    durationMs: null,
    codec: null,
  });
  await t.ctx.media.tick();
  const after = await operator.fetch(`/api/media/${media.id}`);
  const dto = (await after.json()) as { id: string; status: string; bytes: number; sha256: string };
  if (dto.status !== 'ready') throw new Error(`media did not become ready: ${JSON.stringify(dto)}`);
  return dto;
}

/** Bytes that pass the API's PDF check (CMS-17); the "worker" of these tests decides the rest. */
export function pdfBytes(): Buffer {
  return Buffer.from(`%PDF-1.7\n% ${randomUUID()}\n1 0 obj\n<<>>\nendobj\n%%EOF\n`, 'latin1');
}

/** One page of a document as the worker writes it: the page JPEG and its thumbnail JPEG. */
export interface DocumentPageFiles {
  readonly page: Buffer;
  readonly thumb: Buffer;
}

/** `count` distinct small JPEG pages with their thumbnails. The API never decodes them. */
export async function documentPageFiles(count: number): Promise<DocumentPageFiles[]> {
  const files: DocumentPageFiles[] = [];
  for (let n = 0; n < count; n += 1) {
    const page = await sharp(await pngBytes(24, 16))
      .jpeg()
      .toBuffer();
    const thumb = await sharp(await pngBytes(6, 4))
      .jpeg()
      .toBuffer();
    files.push({ page, thumb });
  }
  return files;
}

/** The accepted verdict of a document whose pages are `files`, each named as the contract has it. */
export function documentVerdict(
  jobId: string,
  files: readonly DocumentPageFiles[],
): Extract<MediaJobResult, { kind: 'document' }> {
  const width = DOCUMENT_PAGE.longSidePx;
  const height = 2716;
  return {
    schemaVersion: 1,
    jobId,
    outcome: 'accepted',
    kind: 'document',
    mimeType: 'application/pdf',
    width,
    height,
    pageCount: files.length,
    pages: files.map((file, index) => ({
      fileName: documentPageFileName(index + 1),
      width,
      height,
      bytes: file.page.length,
      thumbFileName: documentPageThumbFileName(index + 1),
      thumbBytes: file.thumb.length,
    })),
  };
}

/** Writes a document's pages into `outbox/<jobId>.pages/` as the worker does, and returns the folder. */
export async function writeDocumentPages(
  t: TestApp,
  jobId: string,
  files: readonly DocumentPageFiles[],
): Promise<string> {
  const dir = join(t.jobsDir, 'outbox', `${jobId}.pages`);
  await mkdir(dir, { mode: 0o777 });
  for (const [index, file] of files.entries()) {
    await writeFile(join(dir, documentPageFileName(index + 1)), file.page);
    await writeFile(join(dir, documentPageThumbFileName(index + 1)), file.thumb);
  }
  return dir;
}

/** Uploads a PDF as `operator` and answers its media id. Needs MEDIA_DOCUMENTS_ENABLED=true. */
export async function uploadPdf(operator: Operator, name = 'Brochure.pdf'): Promise<string> {
  const upload = await uploadBytes(operator, pdfBytes(), name);
  if (upload.status !== 201) {
    throw new Error(`PDF upload failed: ${upload.status} ${await upload.text()}`);
  }
  return ((await upload.json()) as { media: { id: string } }).media.id;
}

/**
 * Uploads a PDF, lets the "worker" render `pageCount` pages and has the API store them (CMS-17).
 * The app must run with MEDIA_DOCUMENTS_ENABLED=true. Answers the document's id, its page rows'
 * ids in page order, and the files the pages were made from.
 */
export async function readyDocument(
  t: TestApp,
  operator: Operator,
  org: TestOrg,
  pageCount = 3,
  name = 'Brochure.pdf',
): Promise<{ id: string; pageIds: string[]; files: DocumentPageFiles[] }> {
  const id = await uploadPdf(operator, name);
  const files = await documentPageFiles(pageCount);
  await writeDocumentPages(t, id, files);
  await actAsWorker(t, documentVerdict(id, files));
  await t.ctx.media.tick();
  const pageIds = await withOrg(t.pool, org.orgId, async (tx) => {
    const { rows } = await tx.query<{ id: string }>(
      'SELECT id FROM media WHERE document_id = $1 ORDER BY page_number',
      [id],
    );
    return rows.map((row) => row.id);
  });
  if (pageIds.length !== pageCount) {
    const dto = await (await operator.fetch(`/api/media/${id}`)).text();
    throw new Error(`document did not become ready: ${dto}`);
  }
  return { id, pageIds, files };
}

export interface PairedPlayer {
  readonly deviceToken: string;
  readonly registrationId: string;
  readonly headers: Record<string, string>;
}

/** Runs the whole pairing flow over HTTP: player asks, operator claims, player collects. */
export async function pairPlayer(
  t: TestApp,
  operator: Operator,
  displayId: string,
): Promise<PairedPlayer> {
  const created = await fetch(`${t.url}/player/pairing`, { method: 'POST' });
  const pairing = (await created.json()) as {
    pairingId: string;
    code: string;
    pollingToken: string;
  };
  const claim = await operator.fetch(`/api/displays/${displayId}/claim`, {
    method: 'POST',
    json: { code: pairing.code },
  });
  if (claim.status !== 200) throw new Error(`claim failed: ${claim.status}`);
  const poll = await fetch(`${t.url}/player/pairing/${pairing.pairingId}`, {
    headers: { authorization: `Bearer ${pairing.pollingToken}` },
  });
  const body = (await poll.json()) as {
    status: string;
    deviceToken: string;
    registrationId: string;
  };
  if (body.status !== 'claimed') throw new Error(`pairing was not completed: ${body.status}`);
  return {
    deviceToken: body.deviceToken,
    registrationId: body.registrationId,
    headers: { authorization: `Bearer ${body.deviceToken}` },
  };
}

/** Creates a playlist with the given image ids (5 s each) and publishes it to the display. */
export async function publishImages(
  operator: Operator,
  displayId: string,
  mediaIds: readonly string[],
): Promise<{ publicationId: string; playlistId: string }> {
  const playlist = (await (
    await operator.fetch('/api/playlists', { method: 'POST', json: { name: 'Test playlist' } })
  ).json()) as { id: string; updatedAt: string };
  const put = await operator.fetch(`/api/playlists/${playlist.id}`, {
    method: 'PUT',
    json: {
      name: 'Test playlist',
      items: mediaIds.map((mediaId) => ({ mediaId, durationMs: 5000, fit: null })),
      expectedUpdatedAt: playlist.updatedAt,
    },
  });
  if (put.status !== 200) throw new Error(`playlist save failed: ${put.status}`);
  const publish = await operator.fetch(`/api/playlists/${playlist.id}/publish`, {
    method: 'POST',
    json: { displayId },
    headers: { 'idempotency-key': randomUUID() },
  });
  if (publish.status !== 201)
    throw new Error(`publish failed: ${publish.status} ${await publish.text()}`);
  const body = (await publish.json()) as { publicationId: string };
  return { publicationId: body.publicationId, playlistId: playlist.id };
}

/**
 * Uploads bytes that begin like an MP4 file and lets the "worker" accept them as an
 * H.264 video. Nothing decodes the bytes here; the real worker is exercised by
 * tests/integration/media-worker.test.ts.
 */
export async function readyVideo(
  t: TestApp,
  operator: Operator,
  durationMs = 8000,
): Promise<{ id: string }> {
  const head = Buffer.from([0, 0, 0, 32, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
  const upload = await uploadBytes(operator, Buffer.concat([head, randomBytes(52)]), 'clip.mp4');
  if (upload.status !== 201)
    throw new Error(`upload failed: ${upload.status} ${await upload.text()}`);
  const { media } = (await upload.json()) as { media: { id: string } };
  await actAsWorker(t, {
    schemaVersion: 1,
    jobId: media.id,
    outcome: 'accepted',
    kind: 'video',
    mimeType: 'video/mp4',
    width: 1280,
    height: 720,
    durationMs,
    codec: 'h264',
  });
  await t.ctx.media.tick();
  const after = await operator.fetch(`/api/media/${media.id}`);
  const dto = (await after.json()) as { id: string; status: string };
  if (dto.status !== 'ready') throw new Error(`video did not become ready: ${JSON.stringify(dto)}`);
  return { id: dto.id };
}

/** Creates a playlist and, when items are given, saves them. Returns its id. */
export async function createPlaylist(
  operator: Operator,
  name: string,
  items: readonly PlaylistItemInput[] = [],
): Promise<string> {
  const created = await operator.fetch('/api/playlists', { method: 'POST', json: { name } });
  if (created.status !== 201) throw new Error(`playlist create failed: ${created.status}`);
  const { id, updatedAt } = (await created.json()) as { id: string; updatedAt: string };
  if (items.length > 0) {
    const saved = await operator.fetch(`/api/playlists/${id}`, {
      method: 'PUT',
      json: { name, items, expectedUpdatedAt: updatedAt },
    });
    if (saved.status !== 200)
      throw new Error(`playlist save failed: ${saved.status} ${await saved.text()}`);
  }
  return id;
}

/**
 * The version a whole-document PUT (playlist, schedule, layout) names (D24, adoption plan step
 * 41c): the `updatedAt` the document's GET at `path` answers now. A test that is not about the
 * version check reads it just before its PUT; one that is names the version itself.
 */
export async function versionOf(operator: Operator, path: string): Promise<string> {
  const response = await operator.fetch(path);
  if (response.status !== 200) {
    throw new Error(`reading the version of ${path} failed: ${response.status}`);
  }
  return ((await response.json()) as { updatedAt: string }).updatedAt;
}

/** A whole-document PUT of `body` to `path`, from the version stored now (`versionOf`). */
export async function replaceDocument(
  operator: Operator,
  path: string,
  body: Readonly<Record<string, unknown>>,
): Promise<Response> {
  const expectedUpdatedAt = await versionOf(operator, path);
  return operator.fetch(path, { method: 'PUT', json: { ...body, expectedUpdatedAt } });
}

/** One image item of `seconds` seconds with the display's default fit. */
export function imageItem(mediaId: string, seconds = 5): PlaylistItemInput {
  return { mediaId, durationMs: seconds * 1000, fit: null };
}

/** A 24-hour Clock with seconds, white on black. */
export const CLOCK: AppContent = {
  type: 'clock',
  settings: {
    hourCycle: '24',
    showSeconds: true,
    textColour: '#ffffff',
    backgroundColour: '#000000',
  },
};

/** Creates an app through the API and returns it. */
export async function createApp(
  operator: Operator,
  content: AppContent = CLOCK,
  name = 'Lobby clock',
): Promise<AppDto> {
  const response = await operator.fetch('/api/apps', { method: 'POST', json: { name, content } });
  if (response.status !== 201)
    throw new Error(`app create failed: ${response.status} ${await response.text()}`);
  return AppDtoSchema.parse(await response.json());
}

/** One app item of `seconds` seconds. */
export function appItem(appId: string, seconds = 10): PlaylistItemInput {
  return { appId, durationMs: seconds * 1000 };
}

/**
 * Arranging only: sets an organisation's web pages flag (CMS-18) as the migrator, which is what
 * TINNOX's staff tool does (scripts/org-feature.ts; its own tests are
 * tests/integration/org-feature-tool.test.ts). The environment's switch is the app's
 * `WEB_PAGES_ENABLED`, given to `startTestApp`.
 */
export async function switchWebPages(org: TestOrg, enabled: boolean): Promise<void> {
  await asMigratorIn(org.orgId, (client) =>
    client.query('UPDATE organization SET web_pages_enabled = $2 WHERE id = $1', [
      org.orgId,
      enabled,
    ]),
  );
}

/**
 * Arranging only: switches an organisation's wayfinding on or off (decision W16) as the
 * migrator, which is what TINNOX's staff do. Off stops its public map links at once.
 */
export async function switchWayfinding(org: TestOrg, enabled: boolean): Promise<void> {
  await asMigratorIn(org.orgId, (client) =>
    client.query('UPDATE organization SET wayfinding_enabled = $2 WHERE id = $1', [
      org.orgId,
      enabled,
    ]),
  );
}

/** What visitors get of a test map: the public part. Every map of the tests is INVENTED. */
export const testPublicMapDocument = (marker: string): string =>
  `{"format":2,"name":"${marker}","places":[{"ref":"gate-3"},{"ref":"cafe"}]}`;
/** The whole test map: the public part and `plant-room`, which is hidden. */
export const testWholeMapDocument = (marker: string): string =>
  `{"format":2,"name":"${marker}","places":[{"ref":"gate-3"},{"ref":"cafe"},{"ref":"plant-room"}]}`;

export interface TestMapLink {
  readonly mapId: string;
  readonly versionId: string;
  readonly linkId: string;
  /** The token of the link's public address. */
  readonly token: string;
}

/**
 * Arranging only: a map with one version and one link, written as the runtime role writes
 * them, as the operator routes of wayfinding step 2.2 will (no route does yet; the public map
 * route of step 2.3 only reads them). The version is published and shown unless `publish` is
 * false. The organisation's wayfinding switch is not touched: see `switchWayfinding`.
 */
export async function publicMapLink(
  t: TestApp,
  org: TestOrg,
  options: {
    readonly marker?: string;
    readonly publicTitle?: string;
    readonly startRef?: string | null;
    readonly siteId?: string | null;
    readonly publish?: boolean;
  } = {},
): Promise<TestMapLink> {
  const token = randomBytes(32).toString('base64url');
  const marker = options.marker ?? 'Invented campus';
  const ids = await withOrg(
    t.testSql(
      'arranges a map, its version, the publish and a link, which the operator routes of wayfinding step 2.2 will write',
    ),
    org.orgId,
    async (tx) => {
      const one = async (text: string, values: unknown[]): Promise<string> => {
        const { rows } = await tx.query<{ id: string }>(text, values);
        const id = rows[0]?.id;
        if (id === undefined) throw new Error(`no row: ${text}`);
        return id;
      };
      const mapId = await one(
        `INSERT INTO wayfinding_map (org_id, name, public_title, site_id)
         VALUES (app_org_id(), 'Internal name of the map', $1, $2) RETURNING id`,
        [options.publicTitle ?? 'Invented Campus', options.siteId ?? null],
      );
      const versionId = await one(
        `INSERT INTO wayfinding_map_version
           (org_id, map_id, document, checker_version, warning_codes, imported_by)
         VALUES (app_org_id(), $1, $2, 1, '{}', $3) RETURNING id`,
        [mapId, Buffer.from(testWholeMapDocument(marker)), org.membershipId],
      );
      if (options.publish !== false) {
        await tx.query(
          `UPDATE wayfinding_map_version
           SET public_document = $2, published_by = $3, published_at = now(),
               publish_confirmation = 'public_and_safe_1'
           WHERE id = $1 AND published_at IS NULL`,
          [versionId, Buffer.from(testPublicMapDocument(marker)), org.membershipId],
        );
        await tx.query('UPDATE wayfinding_map SET published_version_id = $2 WHERE id = $1', [
          mapId,
          versionId,
        ]);
      }
      const linkId = await one(
        `INSERT INTO wayfinding_link (org_id, map_id, label, start_ref, token, created_by)
         VALUES (app_org_id(), $1, 'Gate 3 screen label', $2, $3, $4) RETURNING id`,
        [mapId, options.startRef ?? null, token, org.membershipId],
      );
      return { mapId, versionId, linkId };
    },
  );
  return { ...ids, token };
}

/** The body of a web page: a public https address, 1920 wide, no fallback image. */
export function webPageBody(overrides: Readonly<Record<string, unknown>> = {}): {
  [field: string]: unknown;
} {
  return {
    name: 'Arrivals board',
    url: 'https://dashboards.customer-site.com/arrivals?key=k1',
    pageWidthPx: 1920,
    fallbackMediaId: null,
    ...overrides,
  };
}

/**
 * A format 2 map the checker accepts: one outdoor level, two public places on a public path and
 * a hidden store at the end of a hidden one, so its public part leaves something out. INVENTED,
 * around longitude 135, latitude -30, with made-up names: no real map enters the repository.
 * Built afresh on every call, so a test may change its copy.
 */
export function wayfindingTestMap(): {
  format: 2;
  [layer: string]: unknown;
} {
  const fc = (features: unknown[]) => ({ type: 'FeatureCollection', features });
  const place = (ref: string, kind: string, name: string, lon: number, audience: string) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [lon, -30.00001] },
    properties: { ref, level: 'ground', kind, name, code: null, audience },
  });
  const path = (ref: string, from: number, to: number, audience: string) => ({
    type: 'Feature',
    geometry: {
      type: 'LineString',
      coordinates: [
        [from, -30],
        [to, -30],
      ],
    },
    properties: {
      ref,
      level: 'ground',
      name: null,
      modes: 'walk',
      step_free: true,
      oneway: 'no',
      max_height_m: null,
      audience,
    },
  });
  return {
    format: 2,
    levels: fc([
      {
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [134.9995, -30.0005],
              [135.0011, -30.0005],
              [135.0011, -29.9995],
              [134.9995, -29.9995],
              [134.9995, -30.0005],
            ],
          ],
        },
        properties: {
          ref: 'ground',
          ordinal: 0,
          name: 'Ground',
          short_name: 'G',
          building: null,
          outdoor: true,
          audience: 'public',
        },
      },
    ]),
    buildings: fc([]),
    areas: fc([]),
    places: fc([
      place('entry', 'gate', 'Entry', 135.00001, 'public'),
      place('desk', 'information', 'Desk', 135.00029, 'public'),
      place('store', 'room', 'Store', 135.00059, 'hidden'),
    ]),
    paths: fc([
      path('corridor', 135, 135.0003, 'public'),
      path('store-way', 135.0003, 135.0006, 'hidden'),
    ]),
    connectors: fc([]),
  };
}

/** Creates a wayfinding map through the API and returns its id. The switch must be on. */
export async function createWayfindingMap(
  operator: Operator,
  overrides: Readonly<Record<string, unknown>> = {},
): Promise<string> {
  const response = await operator.fetch('/api/wayfinding/maps', {
    method: 'POST',
    json: { name: 'Campus map', publicTitle: 'Campus', siteId: null, ...overrides },
  });
  if (response.status !== 201)
    throw new Error(`map create failed: ${response.status} ${await response.text()}`);
  return ((await response.json()) as { id: string }).id;
}

/** Imports a version of a map (wayfindingTestMap unless given) and returns its id. */
export async function importWayfindingVersion(
  operator: Operator,
  mapId: string,
  document: unknown = wayfindingTestMap(),
): Promise<string> {
  const response = await operator.fetch(`/api/wayfinding/maps/${mapId}/versions`, {
    method: 'POST',
    json: document,
  });
  if (response.status !== 201)
    throw new Error(`map import failed: ${response.status} ${await response.text()}`);
  return ((await response.json()) as { id: string }).id;
}

/** A published map with one link that starts nowhere: what a Wayfinding app names. */
export interface PublishedWayfindingMap {
  readonly mapId: string;
  readonly versionId: string;
  readonly linkId: string;
  readonly token: string;
}

/**
 * Creates a map of `operator`'s organisation, imports wayfindingTestMap, publishes it and makes
 * one link. The organisation's wayfinding switch must be on.
 */
export async function publishedWayfindingMap(
  operator: Operator,
  name = 'Campus map',
): Promise<PublishedWayfindingMap> {
  const mapId = await createWayfindingMap(operator, { name });
  const versionId = await importWayfindingVersion(operator, mapId);
  const published = await operator.fetch(`/api/wayfinding/maps/${mapId}/publish`, {
    method: 'POST',
    json: {
      versionId,
      replacesVersionId: null,
      confirmation: 'public_and_safe_1',
      confirms: wayfindingConfirms(wayfindingTestMap()),
    },
  });
  if (published.status !== 200)
    throw new Error(`map publish failed: ${published.status} ${await published.text()}`);
  const made = await createWayfindingLink(operator, mapId);
  return { mapId, versionId, linkId: made.id, token: made.token };
}

/** Creates a link of the map that starts nowhere and returns its id and token. */
export async function createWayfindingLink(
  operator: Operator,
  mapId: string,
): Promise<{ id: string; token: string }> {
  const response = await operator.fetch(`/api/wayfinding/maps/${mapId}/links`, {
    method: 'POST',
    json: { label: 'Lobby screen', startRef: null },
  });
  if (response.status !== 201)
    throw new Error(`link create failed: ${response.status} ${await response.text()}`);
  return (await response.json()) as { id: string; token: string };
}

/** A valid Wayfinding app body for `map`: the screen stands at the public place `entry`. */
export function wayfindingAppBody(
  map: Pick<PublishedWayfindingMap, 'mapId' | 'linkId'>,
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    name: 'Lobby map',
    mapId: map.mapId,
    hereRef: 'entry',
    facingDegrees: 90,
    categories: ['food'],
    linkId: map.linkId,
    ...overrides,
  };
}

/**
 * The body that closes `corridor`, the one public path of wayfindingTestMap, for an hour from
 * now. It cuts the desk off from the entry, so it is confirmed.
 */
export function wayfindingClosureBody(
  versionId: string,
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    versionId,
    pathRefs: ['corridor'],
    connectorRefs: [],
    reason: 'works',
    startsAt: null,
    endsAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    confirmsCutOff: true,
    ...overrides,
  };
}

/** Creates a Wayfinding app through the API and returns it. The switch must be on. */
export async function createWayfindingApp(
  operator: Operator,
  map: Pick<PublishedWayfindingMap, 'mapId' | 'linkId'>,
  overrides: Readonly<Record<string, unknown>> = {},
): Promise<WayfindingAppDto> {
  const response = await operator.fetch('/api/wayfinding/apps', {
    method: 'POST',
    json: wayfindingAppBody(map, overrides),
  });
  if (response.status !== 201)
    throw new Error(`Wayfinding app create failed: ${response.status} ${await response.text()}`);
  return WayfindingAppDtoSchema.parse(await response.json());
}

/** Creates a web page through the API and returns it. The switches must be on. */
export async function createWebPage(
  operator: Operator,
  overrides: Readonly<Record<string, unknown>> = {},
): Promise<WebPageDto> {
  const response = await operator.fetch('/api/web-pages', {
    method: 'POST',
    json: webPageBody(overrides),
  });
  if (response.status !== 201)
    throw new Error(`web page create failed: ${response.status} ${await response.text()}`);
  return WebPageDtoSchema.parse(await response.json());
}

/** Assigns a playlist to a display (null removes the assignment). Nothing is pushed. */
export async function assignPlaylist(
  operator: Operator,
  displayId: string,
  playlistId: string | null,
): Promise<void> {
  const response = await operator.fetch(`/api/displays/${displayId}`, {
    method: 'PATCH',
    json: { assignedPlaylistId: playlistId },
  });
  if (response.status !== 200)
    throw new Error(`assignment failed: ${response.status} ${await response.text()}`);
}

/**
 * One event for the playlist: every day unless `days` (Monday first) says otherwise, and without
 * end unless `dates` names a first or a last day (which needs MANIFEST_V8_ENABLED).
 */
export function scheduleEvent(
  playlistId: string,
  start = '09:00',
  end = '17:00',
  days: readonly boolean[] = [true, true, true, true, true, true, true],
  dates: Partial<Pick<ScheduleEventInput, 'startDate' | 'endDate'>> = {},
): ScheduleEventInput {
  return {
    playlistId,
    layoutId: null,
    days: [...days],
    start,
    end,
    startDate: null,
    endDate: null,
    ...dates,
  };
}

/** One event that shows a layout (CMS-203, which needs MANIFEST_V9_ENABLED): as `scheduleEvent`. */
export function layoutEvent(
  layoutId: string,
  start = '09:00',
  end = '17:00',
  days: readonly boolean[] = [true, true, true, true, true, true, true],
): ScheduleEventInput {
  return { ...scheduleEvent('', start, end, days), playlistId: null, layoutId };
}

/** Creates a schedule through the API and returns it. `events` are in priority order. */
export async function createSchedule(
  operator: Operator,
  name: string,
  defaultPlaylistId: string,
  events: readonly ScheduleEventInput[] = [],
): Promise<ScheduleDto> {
  const response = await operator.fetch('/api/schedules', {
    method: 'POST',
    json: { name, defaultPlaylistId, events },
  });
  if (response.status !== 201)
    throw new Error(`schedule create failed: ${response.status} ${await response.text()}`);
  return ScheduleDtoSchema.parse(await response.json());
}

/**
 * Assigns a schedule to a display, which takes a playlist off it (null removes
 * the schedule). Nothing is pushed.
 */
export async function assignSchedule(
  operator: Operator,
  displayId: string,
  scheduleId: string | null,
): Promise<void> {
  const response = await operator.fetch(`/api/displays/${displayId}`, {
    method: 'PATCH',
    json: { assignedScheduleId: scheduleId },
  });
  if (response.status !== 200)
    throw new Error(`assignment failed: ${response.status} ${await response.text()}`);
}

/**
 * The portal's one preset: a main zone over the whole width and a band of `bandPercent` %
 * of the height along the bottom, in basis points.
 */
export function layoutZones(
  mainPlaylistId: string,
  bandPlaylistId: string,
  bandPercent = 15,
): LayoutZoneInput[] {
  const band = bandPercent * 100;
  return [
    { playlistId: mainPlaylistId, x: 0, y: 0, width: LAYOUT_UNITS, height: LAYOUT_UNITS - band },
    { playlistId: bandPlaylistId, x: 0, y: LAYOUT_UNITS - band, width: LAYOUT_UNITS, height: band },
  ];
}

/** Creates a layout through the API and returns it. `zones[0]` is the main zone. */
export async function createLayout(
  operator: Operator,
  name: string,
  zones: readonly LayoutZoneInput[],
): Promise<LayoutDto> {
  const response = await operator.fetch('/api/layouts', { method: 'POST', json: { name, zones } });
  if (response.status !== 201)
    throw new Error(`layout create failed: ${response.status} ${await response.text()}`);
  return LayoutDtoSchema.parse(await response.json());
}

/**
 * Assigns a layout to a display, which takes a playlist or a schedule off it (null
 * removes the layout). Nothing is pushed.
 */
export async function assignLayout(
  operator: Operator,
  displayId: string,
  layoutId: string | null,
): Promise<void> {
  const response = await operator.fetch(`/api/displays/${displayId}`, {
    method: 'PATCH',
    json: { assignedLayoutId: layoutId },
  });
  if (response.status !== 200)
    throw new Error(`assignment failed: ${response.status} ${await response.text()}`);
}

/** `POST /api/push` for the given displays; a fresh Idempotency-Key unless one is passed. */
export function push(
  operator: Operator,
  displayIds: readonly string[],
  key: string = randomUUID(),
  contents?: readonly PushContent[],
): Promise<Response> {
  return operator.fetch('/api/push', {
    method: 'POST',
    json: { displayIds, contents },
    headers: { 'idempotency-key': key },
  });
}

/** The publication a display is currently meant to play, as its status view reports it. */
export async function desiredPublicationId(
  operator: Operator,
  displayId: string,
): Promise<string | null> {
  const response = await operator.fetch(`/api/displays/${displayId}/status`);
  if (response.status !== 200) throw new Error(`status failed: ${response.status}`);
  const view = (await response.json()) as { desired: { publicationId: string } | null };
  return view.desired?.publicationId ?? null;
}

export interface AuditEntry {
  readonly action: string;
  readonly result: string;
  readonly actorId: string | null;
  readonly objectType: string | null;
  readonly objectId: string | null;
  readonly detail: Record<string, unknown> | null;
}

/** The newest audit events of the operator's organisation, newest first. */
export async function auditEvents(operator: Operator, filter = ''): Promise<AuditEntry[]> {
  const response = await operator.fetch(`/api/audit?limit=200${filter}`);
  if (response.status !== 200) throw new Error(`audit list failed: ${response.status}`);
  return ((await response.json()) as { items: AuditEntry[] }).items;
}

/**
 * Fails every media row that is still waiting for validation, in whatever
 * organisation, and returns how many there were.
 *
 * The pipeline has one queue for the whole database, oldest job first, and the
 * deadline of a job grows with every job ahead of it. A test file that finished
 * may have left rows in `processing` (an upload that was never given a verdict,
 * a media row inserted for a database test), and for 30 seconds nothing clears
 * them. A test that measures when a job times out calls this first, so that its
 * result does not depend on which file happened to run before it.
 */
export async function settleStrayMediaJobs(pool: Pool): Promise<number> {
  let settled = 0;
  for (;;) {
    // Through the typed wrapper: the organisation it names is what withOrg takes.
    const jobs = anyOf(
      await mediaProcessingJobs(poolAsTx(databaseOn(pool)), MEDIA_PROCESSING_JOBS_CAP),
    );
    if (jobs.length === 0) return settled;
    const byOrg = new Map<OrgId, string[]>();
    for (const job of jobs) byOrg.set(job.orgId, [...(byOrg.get(job.orgId) ?? []), job.mediaId]);
    let changed = 0;
    for (const [orgId, mediaIds] of byOrg) {
      changed += await withOrg(pool, orgId, async (tx) => {
        const done = await tx.query(
          `UPDATE media
           SET status = 'failed', error_code = 'inspection_timeout',
               error_detail = 'Left in processing by an earlier test file.'
           WHERE org_id = app_org_id() AND id = ANY($1::uuid[]) AND status = 'processing'`,
          [mediaIds],
        );
        return done.rowCount ?? 0;
      });
    }
    if (changed === 0) throw new Error('media rows in processing could not be settled');
    settled += changed;
  }
}

export async function listDir(path: string): Promise<string[]> {
  return (await readdir(path)).filter((name) => !name.startsWith('.worker-alive'));
}

/** The in-write role check of every write transaction (membershipForCheck, auth/permissions.ts). */
export const isRoleCheck = (text: string): boolean =>
  text.includes('FROM membership WHERE id = $1 AND org_id = app_org_id() FOR SHARE');

/**
 * Runs the e-mail alert check once at the app's clock, sending through `ctx.mail` unless given
 * another, and logging nowhere unless given a logger.
 */
export function checkAlerts(
  t: TestApp,
  overrides: Partial<
    Pick<DisplayAlertDeps, 'mail' | 'shouldStop' | 'logger' | 'playerUpdateAlertEmails'>
  > = {},
): Promise<DisplayAlertResult> {
  const mail = overrides.mail ?? t.ctx.mail;
  if (mail === null) throw new Error('this test app has no mailer');
  return runDisplayAlerts({
    db: t.ctx.db,
    now: t.ctx.now(),
    mail,
    portalOrigin: t.config.portalOrigin,
    playerUpdateAlertEmails: overrides.playerUpdateAlertEmails ?? t.config.playerUpdateAlertEmails,
    logger: overrides.logger ?? { error: () => undefined },
    shouldStop: overrides.shouldStop,
  });
}

/**
 * Runs the licence notice job once (src/licence-notices.ts), at the app's clock unless given
 * another, sending through `ctx.mail` unless given another, to a mail server it can sign in to
 * unless given another check, with holds on and logging nowhere.
 * Its clock stands still at the run's start unless given another, so sent_at is that start.
 */
export function checkLicenceNotices(
  t: TestApp,
  overrides: Partial<Omit<LicenceNoticeDeps, 'db' | 'portalOrigin'>> = {},
): Promise<LicenceNoticeResult> {
  const now = overrides.now ?? t.ctx.now();
  return runLicenceNotices({
    db: t.ctx.db,
    now,
    clock: () => now,
    mail: t.ctx.mail,
    verifyMail: () => Promise.resolve(),
    portalOrigin: t.config.portalOrigin,
    staffEmails: t.config.licenceStaffEmails,
    production: false,
    holdsOff: false,
    stripe: t.config.stripe !== null,
    logger: { error: () => undefined },
    ...overrides,
  });
}

/**
 * Runs the copy episodes job once (src/copy-episodes.ts), sending through `ctx.mail` unless given
 * another, and logging nowhere unless given a logger.
 */
export function checkCopyEpisodes(
  t: TestApp,
  overrides: Partial<CopyEpisodesDeps> = {},
): Promise<CopyEpisodesResult> {
  return runCopyEpisodes({
    db: t.ctx.db,
    mail: t.ctx.mail,
    staffEmails: t.config.licenceStaffEmails,
    logger: { warn: () => undefined, error: () => undefined },
    ...overrides,
  });
}

/** Leaves an episode of copies on a paired screen's row, as its player's heartbeats do. */
export async function openCopyEpisode(
  t: TestApp,
  org: Pick<TestOrg, 'orgId'>,
  displayId: string,
  registrationId: string,
  firstSeenAt: Date,
): Promise<void> {
  await withOrg(t.testSql('leaves an episode of copies on a screen'), org.orgId, async (tx) => {
    await tx.query(
      `INSERT INTO display_delivery (display_id, org_id) VALUES ($1, app_org_id())
         ON CONFLICT (display_id) DO NOTHING`,
      [displayId],
    );
    await tx.query(
      `UPDATE display_delivery SET reporting_registration_id = $2, run_returns = 10,
                copies_first_seen_at = $3, copies_last_seen_at = $3
         WHERE display_id = $1 AND org_id = app_org_id()`,
      [displayId, registrationId, firstSeenAt],
    );
  });
}

/**
 * One run of the count of map link opens (src/map-counts.ts), as main.ts runs it once a
 * minute: what this application's public map route counted is written to the database.
 */
export function writeMapCounts(
  t: TestApp,
  onError: (error: unknown) => void = () => undefined,
): Promise<MapCountsRun> {
  return writeMapOpenCounts({ db: t.ctx.db, counts: t.ctx.mapOpens, onError });
}

/**
 * Arranging only: runs `work` as the migrator in one committed transaction with the
 * organisation's context, which row-level security and membership_guard need (stage-c.md 9.3).
 */
export async function asMigratorIn(
  orgId: string,
  work: (client: pg.Client) => Promise<unknown>,
): Promise<void> {
  const client = new pg.Client({ connectionString: need('TEST_DATABASE_MIGRATOR_URL') });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.org_id', $1, true)", [orgId]);
    await work(client);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
}
