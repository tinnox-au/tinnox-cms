/**
 * Configuration loader. Reads the environment once, validates it with zod and
 * refuses unsafe combinations (prototype-m0.md D19, brief section 6).
 *
 * The configuration is built from RUNTIME_ENV_NAMES (the keys of EnvSchema and the LIMIT_
 * overrides) and from nothing else. The entry points pass runtimeEnv(process.env): the process
 * environment, and under it those names, and only those, from the root .env (D5 of the poteto
 * pyramid plan).
 *
 * Rules that hold in every mode:
 *   - no administrator credential (migrator, database superuser, Keycloak administrator,
 *     provisioning) is in the environment the process was started with (AG-1.9, AG-1.17, D5);
 *   - DATABASE_URL connects as tinnox_app and its query replaces none of createPool's start-up
 *     settings;
 *   - plain http origins are accepted only for loopback hosts;
 *   - no URL above carries credentials (userinfo), https ones included;
 *   - portal and player must be different origins (D7);
 *   - PLAYER_DEVICE_ORIGIN, when set, is exactly http://127.0.0.1:<port> and differs from the
 *     portal, player and API origins; it is loopback http in production too, which is its purpose;
 *   - MAP_ORIGIN, when set, differs from the portal, player, device and API origins;
 *   - the redirect URI must be the callback route on the portal or API origin.
 *   - e-mail is off without SMTP_HOST; with it, MAIL_FROM is required, and SMTP_USER and
 *     SMTP_PASSWORD come together.
 *   - payments through Stripe are off without the STRIPE_ settings; with any of them,
 *     STRIPE_SECRET_KEY (a key with limited permissions, of the mode STRIPE_MODE names),
 *     STRIPE_WEBHOOK_SECRET and STRIPE_MODE are required, and STRIPE_MODE=live is refused unless
 *     NODE_ENV=production;
 *   - DIRECTORY_APPS_ENABLED, MANIFEST_V8_ENABLED and MANIFEST_V9_ENABLED are exactly "true" or
 *     "false", and version 9 is on only with version 8;
 *   - WEB_PAGES_ENABLED is exactly "true" or "false"; WEB_PAGES_TEST_SUFFIX, when set, is a name
 *     under the reserved .test domain.
 * Extra rules when NODE_ENV=production:
 *   - WEB_PAGES_TEST_SUFFIX is refused (T16): it lifts an address rule for the end-to-end stack;
 *   - no secret may be a development value (prefix "dev-") or a placeholder (SMTP_PASSWORD too);
 *   - issuer, origins and redirect URIs must be https (PLAYER_DEVICE_ORIGIN excepted);
 *   - the sign-in callback and sign-out URLs must not name a loopback host (TR-02.2);
 *   - the development realm is refused;
 *   - an MFA evidence requirement (acr or amr) must be configured;
 *   - SMTP_HOST, when set, must be in REVIEWED_SMTP_HOSTS (DEC-13, D23 of the poteto pyramid plan).
 */
import { existsSync, readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import {
  assertWebAddressRules,
  isLoopbackAddress,
  LICENCE_STAFF_EMAILS_MAX,
  LIMIT_ENV_VARS,
  limitsFromEnv,
  ROUTES,
  SESSION_COOKIE,
  type Limits,
  type WebAddressRules,
} from '@tinnox/contracts';
import { startupSettingsProblem } from '@tinnox/db';
import { z } from 'zod';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export class ConfigError extends Error {
  readonly problems: readonly string[];
  constructor(problems: readonly string[]) {
    super(`Refusing to start: ${problems.join('; ')}`);
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

const origin = z
  .string()
  .min(1)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === value;
    } catch {
      return false;
    }
  }, 'must be an origin such as https://host or http://localhost:4000 (no path, no trailing slash)');

/**
 * The device player's origin (docs/linux-player-build-plan.md, section 2.5): the page the Pi's
 * supervisor serves on its own loopback address, http://127.0.0.1:<port>. Exactly that form: an
 * IPv4 literal, http, an explicit port and nothing else, so no name, no other address, no https
 * and no path. Port 80 is refused too: a browser leaves the default port out of its Origin header,
 * so the setting would never match one character for character.
 */
const DEVICE_ORIGIN = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/;
const deviceOrigin = z.string().refine((value) => {
  const port = DEVICE_ORIGIN.exec(value)?.[1];
  return port !== undefined && Number(port) <= 65535 && new URL(value).origin === value;
}, 'must be a loopback origin of the exact form http://127.0.0.1:<port> (an IPv4 literal, http, an explicit port other than 80, no path, no trailing slash)');

const httpUrl = z
  .string()
  .min(1)
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'must be an http(s) URL');

const secret = z.string().min(32, 'must be at least 32 characters');
/**
 * A secret that Stripe signs its messages with. Stripe documents its start, `whsec_`
 * (https://docs.stripe.com/webhooks), but no length. The least length is ours: whoever guesses a
 * short secret can sign a message as Stripe.
 */
const stripeSigningSecret = z
  .string()
  .regex(
    /^whsec_\S{24,}$/,
    'must be a signing secret of Stripe: whsec_ and at least 24 more characters, with no space',
  );
const intFromEnv = (min: number, max: number) =>
  z
    .string()
    .regex(/^[0-9]{1,9}$/, 'must be an integer')
    .transform(Number)
    .pipe(z.number().int().min(min).max(max));
const EMAIL_ADDRESS = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
const csv = z
  .string()
  .optional()
  .transform((value) =>
    (value ?? '')
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part !== ''),
  );

/**
 * A Cognito user pool: https://cognito-idp.<region>.amazonaws.com/<pool id>. Its discovery
 * document names an end_session_endpoint, but that endpoint (managed login's /logout) does not
 * take the parameters of OpenID Connect RP-initiated logout: it answers "Invalid request" to
 * post_logout_redirect_uri and id_token_hint. It takes `client_id` and `logout_uri`, and
 * `logout_uri` must be, character for character, one of the app client's sign-out URLs
 * (apps/api/src/auth/oidc.ts). Any other host, a look-alike included, is not one.
 */
export function isCognitoIssuer(issuer: string): boolean {
  try {
    return /^cognito-idp\.[a-z0-9-]+\.amazonaws\.com$/.test(new URL(issuer).hostname);
  } catch {
    return false;
  }
}

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.string().min(1),
  API_HOST: z.string().min(1).default('127.0.0.1'),
  API_PORT: intFromEnv(1, 65535).default(4000),
  API_PUBLIC_ORIGIN: origin,
  PORTAL_ORIGIN: origin,
  PLAYER_ORIGIN: origin,
  /**
   * The device player's loopback origin, the second and last origin /player accepts through CORS
   * (docs/linux-player-build-plan.md, section 2.5). Unset, /player accepts PLAYER_ORIGIN alone.
   */
  PLAYER_DEVICE_ORIGIN: deviceOrigin.optional(),
  /**
   * The origin of the public map page (docs/wayfinding-plan.md sections 6.3 and 6.6): the one
   * Origin `POST /map/v1/open` accepts from a browser. Unset, that route accepts no Origin at
   * all, so no page can open a map through this API; a request with no Origin header is not a
   * browser's and is answered either way.
   */
  MAP_ORIGIN: origin.optional(),
  SESSION_SECRET: secret,
  SESSION_TTL_SECONDS: intFromEnv(60, 86_400).default(28_800),
  SESSION_IDLE_TIMEOUT_SECONDS: intFromEnv(60, 86_400).default(1_800),
  MEDIA_URL_HMAC_SECRET: secret,
  PAIRING_CLIENT_KEY_SECRET: secret,
  OIDC_ISSUER: httpUrl,
  OIDC_CLIENT_ID: z.string().min(1).max(200),
  OIDC_CLIENT_SECRET: z.string().min(16, 'must be at least 16 characters'),
  OIDC_REDIRECT_URI: httpUrl,
  OIDC_POST_LOGOUT_REDIRECT_URI: httpUrl,
  /** Accepted `acr` values that prove multi-factor sign-in, comma separated. */
  OIDC_MFA_ACR_VALUES: csv,
  /** `amr` values of which at least one must be present, comma separated (for example "otp,mfa"). */
  OIDC_MFA_AMR_VALUES: csv,
  MEDIA_ROOT: z.string().min(1).default('./data/media'),
  MEDIA_JOBS_DIR: z.string().min(1).default('./data/jobs'),
  /**
   * PDF documents (CMS-17): "true" accepts application/pdf uploads and stores a document's pages;
   * "false" (default) answers a PDF as any unrecognised file. Switched on per environment only
   * after the media worker's self-test has passed on that host
   * (docs/portal-v2/stage-c-documents.md section 5.2); the worker reads the same setting
   * (infra/deploy/release.sh). Any other value stops the API at start-up.
   */
  MEDIA_DOCUMENTS_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * Web pages on screens (CMS-18, docs/portal-v2/stage-c-web-pages.md section 4.2): the
   * environment's switch. "true" lets an organisation whose own flag is on
   * (organization.web_pages_enabled, set by scripts/org-feature.ts) create and edit web pages and
   * put them into playlists; "false" (default) refuses that for every organisation, whatever its
   * flag. Any other value stops the API at start-up.
   */
  WEB_PAGES_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * The Directory app (CMS-142; docs/portal-v2/directory-app-plan.md section 11, decided
   * 2026-12-22): "true" lets an operator create a directory, add one to a playlist and publish
   * or push content that holds one; "false" (default) refuses all three, because no player
   * reads the manifest version a directory needs until wayfinding step 3.3. Stored directories
   * stay listed, editable and deletable, and a playlist keeps one it holds. Any other value
   * stops the API at start-up.
   */
  DIRECTORY_APPS_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * Whatever only manifest version 8 carries (CMS-199; docs/portal-v2/schedule-event-dates.md
   * section 6, decided 2026-12-26): "true" lets it be saved and pushed; "false" (default) holds it
   * back until the environment's players read version 8. The dates of schedule events (CMS-199;
   * the schedule routes and the push ask it) and the look of a text app (CMS-200; the app routes
   * and the publishing rule ask it) share it. Any other value stops the API at start-up.
   */
  MANIFEST_V8_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * Whatever only manifest version 9 carries (CMS-203; docs/portal-v2/schedule-layouts.md section
   * 5.3, decided 2026-12-27): "true" lets it be pushed; "false" (default) holds it back until the
   * environment's players read version 9. Layouts in schedules need it. It needs
   * MANIFEST_V8_ENABLED, because version 9 carries what version 8 does. Any other value stops the
   * API at start-up.
   */
  MANIFEST_V9_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * The end-to-end stack only (design section 9): one name under the reserved `.test` domain
   * whose hosts a web page's address may name, where the address rules refuse every other
   * reserved name. Production refuses to set it (T16). Lower case, as a host is after parsing.
   */
  WEB_PAGES_TEST_SUFFIX: z
    .string()
    .max(253)
    .regex(
      /^([a-z0-9-]+\.)*test$/,
      'must be "test" or a lower-case name under the reserved .test domain',
    )
    .optional(),
  /**
   * Which X-Forwarded-For hops to believe: "false" (default, no proxy) or a comma-separated
   * list of the reverse proxies' addresses or CIDR ranges. "true" (believe every hop) is
   * refused: the client controls the leftmost entry. A hop count is refused too, because
   * Fastify 5.12 deliberately ignores X-Forwarded-For for hop-count trust (it cannot check
   * the immediate peer), so it would silently do nothing.
   */
  TRUST_PROXY: z.string().max(1000).default('false'),
  /** E-mail alerts (CMS-15) are off when unset. Any SMTP provider; SES offers SMTP too. */
  SMTP_HOST: z.string().max(253).optional(),
  /** 587 (STARTTLS) by default. */
  SMTP_PORT: intFromEnv(1, 65535).default(587),
  /** "true" for implicit TLS (usually port 465). Otherwise STARTTLS is required, except to 127.0.0.1 or ::1. */
  SMTP_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  SMTP_USER: z.string().max(200).optional(),
  SMTP_PASSWORD: z.string().max(200).optional(),
  MAIL_FROM: z
    .string()
    .max(254)
    .regex(EMAIL_ADDRESS, 'must be an e-mail address such as alerts@example.com')
    .optional(),
  /** Where a reply to our e-mails goes. Without it, to MAIL_FROM. Every recipient can see it. */
  MAIL_REPLY_TO: z
    .string()
    .max(254)
    .regex(EMAIL_ADDRESS, 'must be an e-mail address such as support@example.com')
    .optional(),
  /**
   * TINNOX staff who get the rollback alert of a Linux player update (design 14.4): e-mail
   * addresses, comma separated. Optional: with none no alert is claimed, audited or mailed, and
   * the log says that one waits (alerts.ts).
   */
  PLAYER_UPDATE_ALERT_EMAILS: csv.pipe(
    z.array(z.string().max(254).regex(EMAIL_ADDRESS, 'must be e-mail addresses')).max(20),
  ),
  /**
   * TINNOX staff for every licence matter (docs/licence-email-phase-design.md section 4.3), and
   * for a paid Stripe invoice that switched no licence on: refused, of a customer linked to no
   * organisation, or without an offer id (docs/licence-stripe-design.md sections 5.2 and 6.3).
   * E-mail addresses, comma separated. With none, nobody is told of such a payment, and the
   * licence notice job may not send in production (licence-notices.ts): it only closes the notices
   * of screens no longer parked, so no new notice goes out; a hold already announced still starts
   * on its day.
   */
  LICENCE_STAFF_EMAILS: csv.pipe(
    z
      .array(z.string().max(254).regex(EMAIL_ADDRESS, 'must be e-mail addresses'))
      .max(LICENCE_STAFF_EMAILS_MAX),
  ),
  /**
   * The switch that turns every holding screen off (design section 6.9): "true" holds no screen
   * and makes the notice job wait with `held` and `parked_held`. Read at start; "false" (default)
   * leaves holds on. Any other value stops the API at start-up.
   */
  LICENCE_HOLDS_OFF: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * Payments through Stripe (docs/licence-stripe-design.md section 13, item 14) are off when the
   * four are unset. The key needs one right, to read invoices (`invoice_read`, section 10.1), so
   * one with full access (`sk_`) is refused. A key with limited permissions starts with `rk_`
   * (https://docs.stripe.com/keys); which ones it has, only Stripe's Dashboard shows.
   */
  STRIPE_SECRET_KEY: z
    .string()
    .regex(
      /^rk_(test|live)_\S+$/,
      'must be a key of Stripe with limited permissions: rk_test_ or rk_live_ and the rest of it, with no space',
    )
    .optional(),
  STRIPE_WEBHOOK_SECRET: stripeSigningSecret.optional(),
  /** The secret that comes after it, set only while a secret is rolled (section 6.2). */
  STRIPE_WEBHOOK_SECRET_NEXT: stripeSigningSecret.optional(),
  /**
   * "test" for a Stripe sandbox, "live" for real payments. A setting of its own, because NODE_ENV
   * cannot tell the test server from the live one: every API image sets production.
   */
  STRIPE_MODE: z.enum(['test', 'live']).optional(),
});

/** An environment as a process or a .env file gives it. */
export type Env = Readonly<Record<string, string | undefined>>;

/**
 * Every name the API and the alert job read: the keys of EnvSchema and the LIMIT_ overrides
 * (D5 of the poteto pyramid plan). loadConfig builds the configuration from these names and
 * ignores the rest of the map it is given; runtimeEnv takes no other name from the root .env.
 */
export const RUNTIME_ENV_NAMES: readonly string[] = Object.freeze([
  ...Object.keys(EnvSchema.shape),
  ...Object.values(LIMIT_ENV_VARS),
]);

// The credentials of the offline tools and the administrators (AG-1.9, AG-1.17, D5): the
// migrator's connection strings and password, the database superuser's password, the Keycloak
// administrator's password, and everything the provisioning script reads.
const ADMINISTRATOR_NAMES: ReadonlySet<string> = new Set([
  'DATABASE_MIGRATOR_URL',
  'TEST_DATABASE_MIGRATOR_URL',
  'TINNOX_MIGRATOR_PASSWORD',
  'POSTGRES_SUPERUSER_PASSWORD',
  'KC_BOOTSTRAP_ADMIN_PASSWORD',
]);
const PROVISIONING_PREFIX = 'PROVISION_';

/**
 * True for a name that must never be in the environment of the API or the alert job. A deny-list
 * can only refuse the names it knows: what keeps a new administrator variable out of the
 * configuration is RUNTIME_ENV_NAMES, which it is not on.
 */
export function isAdministratorName(name: string): boolean {
  return ADMINISTRATOR_NAMES.has(name) || name.startsWith(PROVISIONING_PREFIX);
}

/** The refusal of an environment that holds administrator names; it carries names, never a value. */
function administratorNamesProblem(names: readonly string[]): string | null {
  const found = names.filter(isAdministratorName).sort();
  if (found.length === 0) return null;
  const one = found.length === 1;
  return (
    `${found.join(', ')} ${one ? 'is' : 'are'} set in the environment of this process. ` +
    `${one ? 'It belongs' : 'They belong'} to the migrator, the database superuser, the Keycloak ` +
    'administrator or the provisioning script, and must never reach the API or the alert job ' +
    '(AG-1.9, AG-1.17). Start the process with its own environment, not the whole root .env: do ' +
    'not export that file into the shell or pass it with --env-file. The entry points read the ' +
    'names they need (RUNTIME_ENV_NAMES in apps/api/src/config.ts) from it themselves, and a ' +
    'deployment sets only those'
  );
}

const ROOT_ENV_FILE = join(REPO_ROOT, '.env');

/** The root .env as `npm run setup` writes it on a development machine; empty when there is none. */
function readRootEnvFile(): Env {
  return existsSync(ROOT_ENV_FILE) ? parseEnv(readFileSync(ROOT_ENV_FILE, 'utf8')) : {};
}

/**
 * The environment an entry point gives loadConfig: the process environment, and under it the
 * RUNTIME_ENV_NAMES that the root .env sets. A name the process environment holds wins, even
 * when it is empty (as with Node's --env-file, which the npm scripts used before D5), so a
 * caller can blank a value of the file. Nothing else is read from the file: on a development
 * machine it also holds the administrator credentials, which therefore never enter the process.
 * The process environment passes through whole, so that loadConfig can refuse one that holds
 * such a credential.
 */
export function runtimeEnv(processEnv: Env, file: Env = readRootEnvFile()): Env {
  const env: Record<string, string | undefined> = {};
  for (const name of RUNTIME_ENV_NAMES) {
    if (file[name] !== undefined) env[name] = file[name];
  }
  for (const [name, value] of Object.entries(processEnv)) {
    if (value !== undefined) env[name] = value;
  }
  return env;
}

export interface AppConfig {
  readonly nodeEnv: 'development' | 'test' | 'production';
  readonly logLevel: string;
  readonly databaseUrl: string;
  readonly host: string;
  readonly port: number;
  readonly apiPublicOrigin: string;
  readonly portalOrigin: string;
  readonly playerOrigin: string;
  /** The device player's loopback origin; null when PLAYER_DEVICE_ORIGIN is unset. */
  readonly playerDeviceOrigin: string | null;
  /** The public map page's origin; null when MAP_ORIGIN is unset. */
  readonly mapOrigin: string | null;
  readonly sessionSecret: string;
  readonly sessionTtlSeconds: number;
  readonly sessionIdleTimeoutSeconds: number;
  readonly mediaUrlHmacSecret: string;
  readonly pairingClientKeySecret: string;
  readonly oidc: {
    readonly issuer: string;
    readonly clientId: string;
    readonly clientSecret: string;
    readonly redirectUri: string;
    readonly postLogoutRedirectUri: string;
    readonly mfaAcrValues: readonly string[];
    readonly mfaAmrValues: readonly string[];
    /** True only for an http issuer on a loopback host in a non-production mode. */
    readonly allowInsecureRequests: boolean;
  };
  /** Absolute paths. */
  readonly mediaRoot: string;
  readonly mediaJobsDir: string;
  /** MEDIA_DOCUMENTS_ENABLED: PDF uploads are accepted and their pages stored (CMS-17). */
  readonly mediaDocumentsEnabled: boolean;
  /** DIRECTORY_APPS_ENABLED: a directory may be created, added to a playlist and published (CMS-142). */
  readonly directoryAppsEnabled: boolean;
  /** MANIFEST_V8_ENABLED: what only manifest version 8 carries may be saved and pushed (CMS-199). */
  readonly manifestV8Enabled: boolean;
  /** MANIFEST_V9_ENABLED: what only manifest version 9 carries may be pushed (CMS-203). */
  readonly manifestV9Enabled: boolean;
  /** Web pages on screens (CMS-18). */
  readonly webPages: {
    /** WEB_PAGES_ENABLED: the environment's switch. The organisation's flag is the other. */
    readonly enabled: boolean;
    /**
     * What an address is judged under when a web page is written (design section 2.2):
     * TINNOX's own domains from the three origins (`ownDomainsOf`), and the end-to-end stack's
     * suffix, which is null in production.
     */
    readonly addressRules: WebAddressRules;
  };
  /** Passed to Fastify's trustProxy: false, or a list of trusted proxy addresses and ranges. */
  readonly trustProxy: false | string;
  /** Secure cookies with the `__Host-` prefix whenever the portal origin is https. */
  readonly secureCookies: boolean;
  readonly sessionCookieName: string;
  readonly loginCookieName: string;
  readonly limits: Limits;
  /** TINNOX staff for the player update alert; empty means no result is claimed or mailed, and each run logs an error while one waits. */
  readonly playerUpdateAlertEmails: readonly string[];
  /** TINNOX staff for licence matters (the notice job's e-mails, each limited emergency message's, each copied player's, and those about a paid Stripe invoice that switched no licence on); empty in production, the licence notice job closes parked notices and sends nothing. */
  readonly licenceStaffEmails: readonly string[];
  /** LICENCE_HOLDS_OFF (design section 6.9): no screen is held, and the licence notice job holds back `held` and `parked_held` e-mails. */
  readonly licenceHoldsOff: boolean;
  /** Null when SMTP_HOST is unset: no e-mail, so no alerts. */
  readonly mail: {
    readonly host: string;
    readonly port: number;
    readonly secure: boolean;
    readonly user: string | null;
    readonly password: string | null;
    readonly from: string;
    /** Where a reply goes; null: to `from`. */
    readonly replyTo: string | null;
  } | null;
  /** Null when the STRIPE_ settings are unset: no payment through Stripe. */
  readonly stripe: {
    readonly mode: 'test' | 'live';
    readonly secretKey: string;
    /** The current signing secret, then the next one when it is set. */
    readonly webhookSecrets: readonly string[];
  } | null;
}

/**
 * The SMTP hosts production may use. A host is added after its provider's data-location review
 * under DEC-13 (contract, sub-processors, support location: item 4 of the pre-customer-release
 * checklist in docs/security/operations-and-release-checklist.md). Amazon SES was added on
 * Michael's decision of 2026-12-29 before AWS had answered those questions in writing; they stay
 * open in that item. Production refuses any other SMTP_HOST
 * (D23 of the poteto pyramid plan). Exact host names, compared lower-cased: no wildcards, and no
 * loopback exemption, because a local relay can forward mail anywhere. The one host is Amazon
 * SES's SMTP endpoint in Sydney; an environment sends nothing until its SMTP_HOST names it.
 */
export const REVIEWED_SMTP_HOSTS: readonly string[] = Object.freeze([
  'email-smtp.ap-southeast-2.amazonaws.com',
]);

export interface LoadConfigOptions {
  /**
   * Unit tests only: a stand-in for REVIEWED_SMTP_HOSTS, so no real host is listed for a test.
   * Lint (NO_LOADCONFIG_OPTIONS in eslint.config.js) refuses it in product code.
   */
  readonly reviewedSmtpHosts?: readonly string[];
}

/**
 * True for a URL on this machine: a loopback address (isLoopbackAddress, the one rule of
 * @tinnox/contracts) or the name `localhost`, which the development configuration writes. Not
 * `*.localhost` (EAX-08): a name is loopback only once resolved, and only this file may name
 * `localhost` (NO_LOOPBACK_NAME in eslint.config.js).
 */
function isLoopback(url: URL): boolean {
  return url.hostname === 'localhost' || isLoopbackAddress(url.hostname);
}

/**
 * True for a host a production sign-in callback or sign-out URL must never name (TR-02.2): the
 * name `localhost` and every name under it, any address in 127.0.0.0/8, ::1, and the
 * unspecified addresses, in the spellings the WHATWG URL parser leaves. The parser has already
 * lower-cased the name, turned IPv4 shorthands (2130706433, 0x7f.1, 127.1) into dotted quads and
 * compressed IPv6 literals ([0:0::1] is [::1]); what is left to judge here is a trailing dot
 * (`localhost.`), the whole 127/8 range, 0.0.0.0 and [::], and those IPv4 addresses inside IPv6
 * (mapped, translated, compatible). Not judged: other names a resolver may send here
 * (`localhost.localdomain`, a public name with a 127.0.0.1 record), NAT64 and 6to4 forms, and
 * private or link-local addresses; each still needs PORTAL_ORIGIN or API_PUBLIC_ORIGIN on the same
 * host and a certificate for it. Wider than isLoopback on purpose: that one says where
 * development may use plain http.
 */
export function isLoopbackForProduction(url: URL): boolean {
  let host = url.hostname.toLowerCase();
  while (host.endsWith('.')) host = host.slice(0, -1);
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host === '0.0.0.0' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (host.startsWith('[') && host.endsWith(']')) {
    const v6 = host.slice(1, -1);
    if (v6 === '::' || isLoopbackAddress(host)) return true;
    // IPv4-mapped (::ffff:127.x.y.z, which the parser writes as ::ffff:7fxx:xxxx), the
    // IPv4-translated form of RFC 2765 (::ffff:0:127.x.y.z, written ::ffff:0:7fxx:xxxx) and the
    // deprecated IPv4-compatible form (::127.x.y.z, written ::7fxx:xxxx). Most stacks do not
    // route the translated one to this machine, but none of them names a real portal either.
    if (/^::(ffff:(0:)?)?7f[0-9a-f]{2}:[0-9a-f]{1,4}$/.test(v6)) return true;
    // 0.0.0.0 inside IPv6 in the same three forms (::ffff:0:0, ::ffff:0:0:0; ::0.0.0.0 is ::).
    if (v6 === '::ffff:0:0' || v6 === '::ffff:0:0:0') return true;
  }
  return false;
}

/**
 * Second-level labels that registries use as public suffixes under a two-letter country code
 * (`com.au`, `co.uk`, `net.nz`): under one of these the registrable domain has three labels.
 */
const SECOND_LEVEL_SUFFIXES: ReadonlySet<string> = new Set([
  'ac',
  'asn',
  'co',
  'com',
  'edu',
  'gov',
  'id',
  'net',
  'org',
]);

/**
 * The registrable domain of a host name, or null for a host that has none here (an IP address,
 * `localhost`, a name of one label): the last two labels, or the last three under a two-letter
 * country code with one of SECOND_LEVEL_SUFFIXES (`app.test.tinnox-one.com.au` gives
 * `tinnox-one.com.au`).
 */
// shortcut: TINNOX's registrable domain is reckoned by this rule, not from the public suffix list, which the repository does not carry: an origin under a suffix the rule does not know (a hosting provider's shared domain, say) gives a wider domain, so more addresses are refused, never fewer than the origin's own host.
export function registrableDomainOf(hostname: string): string | null {
  const host = hostname.toLowerCase();
  if (isIP(host) !== 0 || host.startsWith('[') || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) {
    return null;
  }
  const labels = host.split('.');
  const tld = labels.at(-1) ?? '';
  const second = labels.at(-2) ?? '';
  const take = tld.length === 2 && SECOND_LEVEL_SUFFIXES.has(second) && labels.length >= 3 ? 3 : 2;
  return labels.slice(-take).join('.');
}

/**
 * TINNOX's own registrable domains, which no web page's address may name (design section 2.2):
 * those of the API's, the portal's and the player's origins, each once. A loopback or address
 * origin (development) gives none: the address rules refuse those hosts by themselves.
 */
export function ownDomainsOf(origins: readonly string[]): readonly string[] {
  const domains = new Set<string>();
  for (const origin of origins) {
    const domain = registrableDomainOf(new URL(origin).hostname);
    if (domain !== null) domains.add(domain);
  }
  return Object.freeze([...domains].sort());
}

function looksLikeDevSecret(value: string): boolean {
  const lower = value.toLowerCase();
  return (
    lower.startsWith('dev-') ||
    lower.startsWith('change-me') ||
    lower.startsWith('changeme') ||
    lower === 'secret' ||
    lower === 'password'
  );
}

const NAMED_PROXY_RANGES = new Set(['loopback', 'linklocal', 'uniquelocal']);

/** Parses TRUST_PROXY. Returns the Fastify value, or a problem text (never the value itself). */
export function parseTrustProxy(raw: string): { value: false | string } | { problem: string } {
  const text = raw.trim();
  if (text === 'false' || text === '' || text === '0') return { value: false };
  if (text === 'true') {
    return {
      problem:
        'TRUST_PROXY=true would trust every X-Forwarded-For hop, which the client controls; list the reverse proxy addresses instead',
    };
  }
  if (/^[0-9]+$/.test(text)) {
    return {
      problem:
        'TRUST_PROXY hop counts are ignored by Fastify (fail closed); list the reverse proxy addresses instead',
    };
  }
  const entries = text.split(',').map((part) => part.trim());
  for (const entry of entries) {
    if (NAMED_PROXY_RANGES.has(entry)) continue;
    const [address = '', prefix, extra] = entry.split('/');
    const family = isIP(address);
    const maxPrefix = family === 4 ? 32 : 128;
    const prefixOk =
      prefix === undefined ||
      (/^[0-9]{1,3}$/.test(prefix) &&
        Number(prefix) >= (family === 4 ? 8 : 16) &&
        Number(prefix) <= maxPrefix);
    if (family === 0 || extra !== undefined || !prefixOk) {
      return {
        problem:
          'TRUST_PROXY must be false or a comma-separated list of proxy addresses or CIDR ranges (no prefix wider than /8 for IPv4 or /16 for IPv6)',
      };
    }
  }
  return { value: entries.join(',') };
}

function absoluteFromRepo(path: string): string {
  return isAbsolute(path) ? resolve(path) : join(REPO_ROOT, path);
}

/**
 * Builds the configuration from an environment map. Throws ConfigError with
 * every problem found; error text names variables, never their values.
 */
export function loadConfig(
  env: Env,
  { reviewedSmtpHosts = REVIEWED_SMTP_HOSTS }: LoadConfigOptions = {},
): AppConfig {
  // Treat empty strings as "not set" so defaults apply.
  const cleaned: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === 'string' && value.trim() !== '') cleaned[key] = value.trim();
  }
  // In every mode, and first, so it is reported whatever else is wrong (D5).
  const problems: string[] = [];
  const administrator = administratorNamesProblem(Object.keys(cleaned));
  if (administrator !== null) problems.push(administrator);
  const parsed = EnvSchema.safeParse(cleaned);
  if (!parsed.success) {
    throw new ConfigError([
      ...problems,
      ...parsed.error.issues.map(
        (issue) => `${issue.path.join('.') || 'environment'} ${issue.message}`,
      ),
    ]);
  }
  const e = parsed.data;
  const production = e.NODE_ENV === 'production';

  let limits: Limits | undefined;
  try {
    limits = limitsFromEnv(cleaned);
  } catch (error) {
    problems.push(error instanceof Error ? error.message : 'invalid limits');
  }

  const urls: [string, URL][] = [
    ['API_PUBLIC_ORIGIN', new URL(e.API_PUBLIC_ORIGIN)],
    ['PORTAL_ORIGIN', new URL(e.PORTAL_ORIGIN)],
    ['PLAYER_ORIGIN', new URL(e.PLAYER_ORIGIN)],
    ['OIDC_ISSUER', new URL(e.OIDC_ISSUER)],
    ['OIDC_REDIRECT_URI', new URL(e.OIDC_REDIRECT_URI)],
    ['OIDC_POST_LOGOUT_REDIRECT_URI', new URL(e.OIDC_POST_LOGOUT_REDIRECT_URI)],
    ...(e.MAP_ORIGIN === undefined ? [] : [['MAP_ORIGIN', new URL(e.MAP_ORIGIN)] as [string, URL]]),
  ];
  for (const [name, url] of urls) {
    // Checked before the https test: a credential in an https URL is as wrong as in an http one.
    if (url.username !== '' || url.password !== '') {
      problems.push(`${name} must not contain credentials`);
    }
    if (url.protocol === 'https:') continue;
    if (production) {
      problems.push(`${name} must use https in production`);
    } else if (!isLoopback(url)) {
      problems.push(`${name} may use http only on a loopback host (localhost, 127.0.0.1)`);
    }
  }
  // TR-02.2: the identity provider returns the browser to these two addresses. In production
  // neither may be this machine, whatever the scheme; development and tests keep loopback.
  if (production) {
    for (const [name, url] of urls) {
      if (
        (name === 'OIDC_REDIRECT_URI' || name === 'OIDC_POST_LOGOUT_REDIRECT_URI') &&
        isLoopbackForProduction(url)
      ) {
        problems.push(`${name} must not be a loopback host in production`);
      }
    }
  }

  const trustProxy = parseTrustProxy(e.TRUST_PROXY);
  if ('problem' in trustProxy) problems.push(trustProxy.problem);

  if (e.PORTAL_ORIGIN === e.PLAYER_ORIGIN) {
    problems.push('PORTAL_ORIGIN and PLAYER_ORIGIN must be different origins');
  }
  // Not in the https loop above: a page on the device's own loopback address is what this
  // setting names, in production as anywhere (deviceOrigin holds it to that one form). It names
  // the device, so it may not be any origin of the deployment itself; the API's own origin only
  // can be loopback in development, where it would be a mistake.
  if (
    e.PLAYER_DEVICE_ORIGIN !== undefined &&
    (e.PLAYER_DEVICE_ORIGIN === e.PORTAL_ORIGIN ||
      e.PLAYER_DEVICE_ORIGIN === e.PLAYER_ORIGIN ||
      e.PLAYER_DEVICE_ORIGIN === e.API_PUBLIC_ORIGIN)
  ) {
    problems.push(
      'PLAYER_DEVICE_ORIGIN must differ from PORTAL_ORIGIN, PLAYER_ORIGIN and API_PUBLIC_ORIGIN',
    );
  }

  // The map host is a site of its own (docs/wayfinding-plan.md section 7.3, item 7): were it the
  // portal's origin, the Origin check of the public map route would accept the portal's pages,
  // and the map page would share an origin with the session cookie's.
  if (
    e.MAP_ORIGIN !== undefined &&
    (e.MAP_ORIGIN === e.PORTAL_ORIGIN ||
      e.MAP_ORIGIN === e.PLAYER_ORIGIN ||
      e.MAP_ORIGIN === e.API_PUBLIC_ORIGIN ||
      e.MAP_ORIGIN === e.PLAYER_DEVICE_ORIGIN)
  ) {
    problems.push(
      'MAP_ORIGIN must differ from PORTAL_ORIGIN, PLAYER_ORIGIN, PLAYER_DEVICE_ORIGIN and API_PUBLIC_ORIGIN',
    );
  }

  const redirect = new URL(e.OIDC_REDIRECT_URI);
  if (
    redirect.pathname !== ROUTES.authCallback ||
    redirect.search !== '' ||
    redirect.hash !== '' ||
    (redirect.origin !== e.PORTAL_ORIGIN && redirect.origin !== e.API_PUBLIC_ORIGIN)
  ) {
    problems.push(
      `OIDC_REDIRECT_URI must be ${ROUTES.authCallback} on PORTAL_ORIGIN or API_PUBLIC_ORIGIN`,
    );
  }
  const postLogout = new URL(e.OIDC_POST_LOGOUT_REDIRECT_URI);
  if (postLogout.origin !== e.PORTAL_ORIGIN) {
    problems.push('OIDC_POST_LOGOUT_REDIRECT_URI must be on PORTAL_ORIGIN');
  } else if (
    isCognitoIssuer(e.OIDC_ISSUER) &&
    (postLogout.pathname !== '/' || postLogout.search !== '' || postLogout.hash !== '')
  ) {
    // Cognito returns only to a sign-out URL registered character for character, and the
    // one registered for the signed-out notice is "<PORTAL_ORIGIN>/?state=signed_out"
    // (infra/aws/identity.yml). Any other path, a query or a fragment would send every
    // sign-out to Cognito's error page, and nothing would say so.
    problems.push(
      'OIDC_POST_LOGOUT_REDIRECT_URI must be PORTAL_ORIGIN followed by "/" and nothing else when OIDC_ISSUER is a Cognito user pool',
    );
  }

  let databasePassword = '';
  try {
    const db = new URL(e.DATABASE_URL);
    if (db.protocol !== 'postgres:' && db.protocol !== 'postgresql:') {
      problems.push('DATABASE_URL must be a postgres:// URL');
    }
    // What pg sends: a non-empty ?password= in the query wins over the one in the authority
    // (pg-connection-string), so the placeholder refusal below judges that one (SEC-2). pg
    // copies the query one parameter at a time, so of several ?password= the last one wins.
    // The user name is judged in the authority only: a ?user= that names another login is
    // refused by createPool's session check when it connects, as runtime-role-refusal.test.ts
    // shows.
    const queryPassword = db.searchParams.getAll('password').at(-1) ?? '';
    databasePassword = queryPassword !== '' ? queryPassword : decodeURIComponent(db.password);
    if (decodeURIComponent(db.username) !== 'tinnox_app') {
      problems.push('DATABASE_URL must connect as the runtime role tinnox_app');
    }
    // createPool refuses it too; here it is reported with every other problem.
    const startup = startupSettingsProblem(e.DATABASE_URL, 'DATABASE_URL');
    if (startup !== null) problems.push(startup);
  } catch {
    problems.push('DATABASE_URL is not a valid URL');
  }

  if (e.SMTP_HOST !== undefined && e.MAIL_FROM === undefined) {
    problems.push('MAIL_FROM is required when SMTP_HOST is set');
  }
  if ((e.SMTP_USER === undefined) !== (e.SMTP_PASSWORD === undefined)) {
    problems.push('SMTP_USER and SMTP_PASSWORD must be set together');
  }

  // Payments through Stripe (docs/licence-stripe-design.md section 13, item 14). Only some of the
  // settings would leave payments off without a word, so the API does not start with them.
  const stripeSettings = [e.STRIPE_SECRET_KEY, e.STRIPE_WEBHOOK_SECRET, e.STRIPE_MODE];
  if (
    stripeSettings.includes(undefined) &&
    [...stripeSettings, e.STRIPE_WEBHOOK_SECRET_NEXT].some((value) => value !== undefined)
  ) {
    problems.push(
      'STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET and STRIPE_MODE must be set together, and STRIPE_WEBHOOK_SECRET_NEXT only with them',
    );
  }
  // A key sees the invoices of its own mode only, so one of the other mode would confirm none.
  if (
    e.STRIPE_SECRET_KEY !== undefined &&
    e.STRIPE_MODE !== undefined &&
    !e.STRIPE_SECRET_KEY.startsWith(`rk_${e.STRIPE_MODE}_`)
  ) {
    problems.push('STRIPE_SECRET_KEY must be a key of the mode that STRIPE_MODE names');
  }
  // A live key needs this mode, so it too is refused on a developer's computer.
  if (!production && e.STRIPE_MODE === 'live') {
    problems.push(
      'STRIPE_MODE must be test unless NODE_ENV=production: only production may take real payments',
    );
  }

  // T16: the suffix lifts the reserved-name rule for the end-to-end stack's fixture host, so a
  // production API must not have it, whatever WEB_PAGES_ENABLED says.
  if (production && e.WEB_PAGES_TEST_SUFFIX !== undefined) {
    problems.push(
      'WEB_PAGES_TEST_SUFFIX must not be set in production: it allows web page addresses under the reserved .test domain, for the end-to-end stack only',
    );
  }
  const webAddressRules: WebAddressRules = Object.freeze({
    ownDomains: ownDomainsOf([e.API_PUBLIC_ORIGIN, e.PORTAL_ORIGIN, e.PLAYER_ORIGIN]),
    extraAllowedSuffix: e.WEB_PAGES_TEST_SUFFIX ?? null,
  });
  try {
    assertWebAddressRules(webAddressRules);
  } catch (error) {
    problems.push(
      `the web page address rules are not valid: ${error instanceof Error ? error.message : 'unknown'}`,
    );
  }

  if (production) {
    const secrets: [string, string][] = [
      ['SESSION_SECRET', e.SESSION_SECRET],
      ['MEDIA_URL_HMAC_SECRET', e.MEDIA_URL_HMAC_SECRET],
      ['PAIRING_CLIENT_KEY_SECRET', e.PAIRING_CLIENT_KEY_SECRET],
      ['OIDC_CLIENT_SECRET', e.OIDC_CLIENT_SECRET],
      ['DATABASE_URL password', databasePassword],
    ];
    if (e.SMTP_PASSWORD !== undefined) secrets.push(['SMTP_PASSWORD', e.SMTP_PASSWORD]);
    for (const [name, value] of secrets) {
      if (value === '' || looksLikeDevSecret(value)) {
        problems.push(`${name} is a development or placeholder value`);
      }
    }
    if (/\/realms\/tinnox-dev\/?$/.test(new URL(e.OIDC_ISSUER).pathname)) {
      problems.push('OIDC_ISSUER points at the development realm tinnox-dev');
    }
    if (e.OIDC_MFA_ACR_VALUES.length === 0 && e.OIDC_MFA_AMR_VALUES.length === 0) {
      problems.push(
        'production requires MFA evidence: set OIDC_MFA_ACR_VALUES or OIDC_MFA_AMR_VALUES',
      );
    }
    // Alert e-mails carry screen, site and organisation names, so where the provider keeps them
    // is a DEC-13 question. Without SMTP_HOST there is no e-mail and nothing to refuse.
    const smtpHost = e.SMTP_HOST?.toLowerCase();
    if (
      smtpHost !== undefined &&
      !reviewedSmtpHosts.some((host) => host.toLowerCase() === smtpHost)
    ) {
      problems.push(
        'SMTP_HOST is not a reviewed mail host: production sends e-mail only through a host listed in REVIEWED_SMTP_HOSTS (apps/api/src/config.ts), and a host joins that list after the data-location review of its provider under DEC-13 or by a recorded decision of TINNOX; get the host added there, or leave SMTP_HOST unset to run without e-mail alerts',
      );
    }
  }
  const distinct = new Set([
    e.SESSION_SECRET,
    e.MEDIA_URL_HMAC_SECRET,
    e.PAIRING_CLIENT_KEY_SECRET,
  ]);
  if (distinct.size !== 3) {
    problems.push(
      'SESSION_SECRET, MEDIA_URL_HMAC_SECRET and PAIRING_CLIENT_KEY_SECRET must be three different values',
    );
  }
  if (e.SESSION_IDLE_TIMEOUT_SECONDS > e.SESSION_TTL_SECONDS) {
    problems.push('SESSION_IDLE_TIMEOUT_SECONDS must not exceed SESSION_TTL_SECONDS');
  }
  if (e.MANIFEST_V9_ENABLED && !e.MANIFEST_V8_ENABLED) {
    problems.push(
      'MANIFEST_V9_ENABLED needs MANIFEST_V8_ENABLED to be true as well: version 9 carries what version 8 does',
    );
  }

  if (problems.length > 0 || limits === undefined || 'problem' in trustProxy) {
    throw new ConfigError(problems);
  }

  const secureCookies = new URL(e.PORTAL_ORIGIN).protocol === 'https:';
  const issuer = new URL(e.OIDC_ISSUER);
  return Object.freeze({
    nodeEnv: e.NODE_ENV,
    logLevel: e.LOG_LEVEL,
    databaseUrl: e.DATABASE_URL,
    host: e.API_HOST,
    port: e.API_PORT,
    apiPublicOrigin: e.API_PUBLIC_ORIGIN,
    portalOrigin: e.PORTAL_ORIGIN,
    playerOrigin: e.PLAYER_ORIGIN,
    playerDeviceOrigin: e.PLAYER_DEVICE_ORIGIN ?? null,
    mapOrigin: e.MAP_ORIGIN ?? null,
    sessionSecret: e.SESSION_SECRET,
    sessionTtlSeconds: e.SESSION_TTL_SECONDS,
    sessionIdleTimeoutSeconds: e.SESSION_IDLE_TIMEOUT_SECONDS,
    mediaUrlHmacSecret: e.MEDIA_URL_HMAC_SECRET,
    pairingClientKeySecret: e.PAIRING_CLIENT_KEY_SECRET,
    oidc: Object.freeze({
      issuer: e.OIDC_ISSUER,
      clientId: e.OIDC_CLIENT_ID,
      clientSecret: e.OIDC_CLIENT_SECRET,
      redirectUri: e.OIDC_REDIRECT_URI,
      postLogoutRedirectUri: e.OIDC_POST_LOGOUT_REDIRECT_URI,
      mfaAcrValues: Object.freeze([...e.OIDC_MFA_ACR_VALUES]),
      mfaAmrValues: Object.freeze([...e.OIDC_MFA_AMR_VALUES]),
      allowInsecureRequests: !production && issuer.protocol === 'http:' && isLoopback(issuer),
    }),
    mediaRoot: absoluteFromRepo(e.MEDIA_ROOT),
    mediaJobsDir: absoluteFromRepo(e.MEDIA_JOBS_DIR),
    mediaDocumentsEnabled: e.MEDIA_DOCUMENTS_ENABLED,
    directoryAppsEnabled: e.DIRECTORY_APPS_ENABLED,
    manifestV8Enabled: e.MANIFEST_V8_ENABLED,
    manifestV9Enabled: e.MANIFEST_V9_ENABLED,
    webPages: Object.freeze({ enabled: e.WEB_PAGES_ENABLED, addressRules: webAddressRules }),
    trustProxy: 'value' in trustProxy ? trustProxy.value : false,
    secureCookies,
    sessionCookieName: secureCookies ? SESSION_COOKIE.secure : SESSION_COOKIE.development,
    loginCookieName: secureCookies ? '__Host-tinnox_login' : 'tinnox_login',
    limits,
    playerUpdateAlertEmails: Object.freeze([...e.PLAYER_UPDATE_ALERT_EMAILS]),
    licenceStaffEmails: Object.freeze([...e.LICENCE_STAFF_EMAILS]),
    licenceHoldsOff: e.LICENCE_HOLDS_OFF,
    mail:
      e.SMTP_HOST === undefined || e.MAIL_FROM === undefined
        ? null
        : Object.freeze({
            host: e.SMTP_HOST,
            port: e.SMTP_PORT,
            secure: e.SMTP_SECURE,
            user: e.SMTP_USER ?? null,
            password: e.SMTP_PASSWORD ?? null,
            from: e.MAIL_FROM,
            replyTo: e.MAIL_REPLY_TO ?? null,
          }),
    stripe:
      e.STRIPE_SECRET_KEY === undefined ||
      e.STRIPE_WEBHOOK_SECRET === undefined ||
      e.STRIPE_MODE === undefined
        ? null
        : Object.freeze({
            mode: e.STRIPE_MODE,
            secretKey: e.STRIPE_SECRET_KEY,
            webhookSecrets: Object.freeze(
              [e.STRIPE_WEBHOOK_SECRET, e.STRIPE_WEBHOOK_SECRET_NEXT].filter(
                (secret) => secret !== undefined,
              ),
            ),
          }),
  });
}

/**
 * What to say when payments through Stripe are on and nobody would be told of a refused one,
 * because there is no mail server or no staff address (docs/licence-stripe-design.md section
 * 5.2); null otherwise. No rule of loadConfig, because the start logs it and goes on: only
 * `main.ts --check-settings`, which a release runs before it stops the running server, refuses it
 * (section 14, slice P9).
 */
export function unheardPaymentsProblem(config: AppConfig): string | null {
  if (config.stripe === null) return null;
  if (config.mail !== null && config.licenceStaffEmails.length > 0) return null;
  return 'the STRIPE_ settings are set, but SMTP_HOST or LICENCE_STAFF_EMAILS is not: nobody will be told of a refused payment';
}
