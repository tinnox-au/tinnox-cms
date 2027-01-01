/**
 * The commit-outcome table (adoption plan sections 2.3 and 4.2, step 33; decisions D3 and D9;
 * AGENTS.md section 3): for every route that changes state, what a request answers and what it
 * leaves behind when its transaction is struck by a fault of ./support/faults.ts.
 *
 * TABLE is data: one row per route, as the application registers it, with the arrange step of a
 * request that changes something and what each fault mode must leave. The first test below
 * compares its keys with the routes the application serves (`registeredRoutes`, the inventory
 * the cross-organisation conformance test of step 23 uses), so a state-changing route without a
 * row fails there, with the place to add it.
 *
 * The modes, each delivered for real by the harness and proven by `delivered`:
 *
 *  - `statement-timeout`: PostgreSQL cancels a statement of the change (57014) once everything
 *    the change writes has been sent; the transaction rolls back and the route knows it.
 *  - `lock-timeout`: the same with a wait past lock_timeout (55P03).
 *  - `backend-killed`: the backend is ended mid-transaction; the server rolls back.
 *  - `lost-commit-answer`: the COMMIT is sent and answered, and the connection is lost before
 *    the answer arrives: the change is stored and the route cannot know it.
 *
 * The faults strike at the audit row of the change, the last statement before COMMIT, unless a
 * row names another statement (a route that audits nothing). For each row and mode the test
 * asserts:
 *
 *  1. the wire answer: status, error code, `retry-after`, and for `commit_outcome_unknown` D9's
 *     message and `no-store`;
 *  2. the database: after a known rollback the state the change alters is what it was and no
 *     audit row was written; after a lost COMMIT answer the state changed and exactly the
 *     change's audit rows are there (both or neither, AGENTS.md section 3);
 *  3. nothing outside the transaction: no e-mail in the outbox and no file under the media root
 *     or the job folder that was not there before, in every mode, a lost COMMIT answer included
 *     unless the row says what is kept (the bytes of an upload, whose row may exist).
 *
 * D9: `commit_outcome_unknown` is the answer in the lost-COMMIT mode only, and only where the
 * transaction is not READ ONLY and the method changes state; the third test holds the table to
 * that. A row whose behaviour is pinned as found, not as decided, says so in a comment.
 *
 * The last describe, the desired-pointer cases (P2-05, D10), sends the request of every row once
 * more with no fault, and every player route, and holds every display's pointer to D10's
 * invariant across it.
 */
import { wayfindingConfirms } from '../../../tests/support/wayfinding-confirms.ts';
import { randomBytes, randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { PLAYER_PREFIX } from '@tinnox/contracts';
import { sha256 } from '@tinnox/db';
import { whileUnauditedAllowed, type Pool, type PoolClient } from '@tinnox/db/testing';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ROUTE_PERMISSIONS } from '../src/auth/permissions.ts';
import { COMMIT_OUTCOME_UNKNOWN_MESSAGE } from '../src/errors.ts';
import { declaredRouteAudit } from '../src/route-audit.ts';
import {
  addMember,
  appItem,
  asMigratorIn,
  assignLayout,
  assignPlaylist,
  assignSchedule,
  backendPid,
  capturedLogs,
  CLOCK,
  createApp,
  createWayfindingApp,
  createWebPage,
  createDisplay,
  createLayout,
  createOrg,
  createPlaylist,
  createSchedule,
  declaredAudit,
  desiredPublicationId,
  expectError,
  faultHarness,
  imageItem,
  layoutZones,
  offeredLicence,
  paidStripeInvoice,
  pairPlayer,
  pngBytes,
  PORTAL_ORIGIN,
  publishImages,
  push,
  reachedBefore,
  publicMapLink,
  readyImage,
  registeredRoutes,
  replaceDocument,
  sendStripeMessage,
  signedMediaUrl,
  signIn,
  startStripeStandIn,
  startTestApp,
  stripeSettings,
  switchWayfinding,
  switchWebPages,
  uploadBytes,
  versionOf,
  waitForLockWaiters,
  webPageBody,
  publishedWayfindingMap,
  wayfindingAppBody,
  wayfindingClosureBody,
  wayfindingTestMap,
  createWayfindingMap,
  importWayfindingVersion,
  type AnsweredErrorCode,
  type Fault,
  type IdentityProvider,
  type Operator,
  type PairedPlayer,
  type StatementMatcher,
  type StripeStandIn,
  type TestApp,
  type TestOrg,
} from './support.ts';

const HERE = 'TABLE in apps/api/test/commit-outcome.integration.test.ts';

/** The four modes every row runs, in this order: the three known rollbacks, then the lost answer. */
const MODES = [
  'statement-timeout',
  'lock-timeout',
  'backend-killed',
  'lost-commit-answer',
] as const;
/**
 * The modes only the sign-in callback adds (SCR-07): the other transient failures raised for
 * real, and a database error that is not transient. `database-error` is the one fault the
 * harness does not make PostgreSQL raise: the callback's transaction has no statement a test
 * can make fail otherwise, so the error is the test's own (`never-sent` with an error).
 */
const CALLBACK_MODES = ['deadlock', 'serialization-failure', 'database-error'] as const;
type Mode = (typeof MODES)[number] | (typeof CALLBACK_MODES)[number];
const LOST = 'lost-commit-answer' satisfies Mode;

/** What a request answers: an error of the envelope, a redirect to the portal, or its 200. */
type Answer =
  | { readonly error: AnsweredErrorCode; readonly retryAfter?: string }
  | { readonly redirect: string }
  | { readonly ok: unknown };
const error = (code: AnsweredErrorCode): Answer => ({ error: code });
/** A wait past lock_timeout as every write answers it. */
const BUSY: Answer = { error: 'service_unavailable', retryAfter: '2' };

/** How the route opens the transaction the faults strike: it decides the default answers. */
type Through = 'changeAsOperator' | 'changeAsDevice' | 'changePreOrg' | 'readOrg';

const FAILED = error('internal_error');
const DEFAULT_ANSWERS: Record<Through, Record<(typeof MODES)[number], Answer>> = {
  changeAsOperator: {
    'statement-timeout': FAILED,
    'lock-timeout': BUSY,
    'backend-killed': FAILED,
    'lost-commit-answer': error('commit_outcome_unknown'),
  },
  changeAsDevice: {
    'statement-timeout': FAILED,
    'lock-timeout': BUSY,
    'backend-killed': FAILED,
    'lost-commit-answer': error('commit_outcome_unknown'),
  },
  // Each route on changePreOrg maps a lock timeout itself, with lockTimeoutAsUnavailable, as
  // changeAsOperator and changeAsDevice do for theirs (Michael, 25 Nov 2026).
  changePreOrg: {
    'statement-timeout': FAILED,
    'lock-timeout': BUSY,
    'backend-killed': FAILED,
    'lost-commit-answer': error('commit_outcome_unknown'),
  },
  // A READ ONLY transaction changed nothing, whether or not its COMMIT arrived (D9).
  readOrg: {
    'statement-timeout': FAILED,
    'lock-timeout': FAILED,
    'backend-killed': FAILED,
    'lost-commit-answer': FAILED,
  },
};

/** What is outside the database: the e-mails sent, and every file of the media root and the jobs. */
interface Outside {
  readonly mail: number;
  readonly files: readonly string[];
}

/** One arranged request of a row, sent once per mode. */
interface Scenario {
  /** Runs before each mode, for a request that needs something fresh (a session to end). */
  prepare?(): Promise<void>;
  /** Sends the request: a real one, through the listener. */
  send(): Promise<Response>;
  /** What the change alters, read as the database administrator. */
  state(): Promise<unknown>;
  /** The other side of the `serialization-failure` mode: it has changed a row `at` locks. */
  rival?(): Promise<PoolClient>;
  /** More to assert on the answer of a mode (a cookie that must not be set). */
  check?(mode: Mode, response: Response): void;
  /** After the lost COMMIT answer: what a repeat of the request answers, and what it leaves. */
  afterUnknown?(): Promise<void>;
  /** After the lost COMMIT answer: what is kept outside the database, when something is. */
  outsideAfterUnknown?(before: Outside, after: Outside): Promise<void>;
}

/** One row of the table. */
interface Row {
  readonly through: Through;
  arrange(): Promise<Scenario>;
  /** The statement the faults strike at; the audit row of the change unless given. */
  readonly at?: StatementMatcher;
  /** The statement a mode strikes at, where it needs one of its own. */
  readonly atIn?: Partial<Record<Mode, StatementMatcher>>;
  /** The modes beyond MODES this row runs. */
  readonly more?: readonly (typeof CALLBACK_MODES)[number][];
  /** The answers that differ from DEFAULT_ANSWERS[through], and those of the modes of `more`. */
  readonly answers?: Partial<Record<Mode, Answer>>;
  /**
   * The audit rows of the committed change, as `action:result` or `action:result:reason`, with
   * ` unscoped` for a row with no organisation. The one action the route states, a success,
   * unless given.
   */
  readonly audits?: readonly string[];
  /** The audit rows a known rollback leaves in a mode: none unless given. */
  readonly auditsAfterRollback?: Partial<Record<Mode, readonly string[]>>;
  /** What a known rollback leaves of the state, when that is not "what it was". */
  readonly rollbackLeaves?: (before: unknown, after: unknown) => void;
  /** False for a route that only reads: a lost COMMIT answer leaves the state as it was. */
  readonly changes?: false;
  /** Wraps the request of a mode (the audit-debt guard's leave for a recorded residual). */
  readonly around?: (mode: Mode, work: () => Promise<Response>) => Promise<Response>;
}

/** A route with no transaction of its own to strike, and the reason. */
interface NoTransaction {
  readonly noTransaction: string;
  /** Sends the request; it must answer `answers` without opening a transaction. */
  send(): Promise<Response>;
  readonly answers: number;
}

const AT_AUDIT: StatementMatcher = (text) =>
  /^\s*INSERT INTO audit_event \(org_id/.test(text) || text.includes('sec.audit_unscoped(');

const faults = faultHarness();
/** What the application logged, for the sign-out catch-all's log lines. */
const logs = capturedLogs();
/** What answers in Stripe's place. */
let stripe: StripeStandIn;
let t: TestApp;
let org: TestOrg;
let owner: Operator;
/** The test's own statements, never wrapped. */
let sql: Pool;
let admin: pg.Client;

/** Where the stand-in identity provider ends its own session. */
const PROVIDER_SIGN_OUT = 'http://localhost:8080/sign-out';
/** What the provider issued at sign-in; not a real token. */
const ID_TOKEN = 'header.payload.signature';

/** The subject the stand-in identity provider answers a sign-in with, and its last state. */
let signingIn = '';
let lastState = '';
const provider: IdentityProvider = {
  beginLogin: (_options?: { readonly reauthenticate?: boolean }) => {
    lastState = randomUUID();
    return Promise.resolve({
      state: lastState,
      nonce: randomBytes(32).toString('base64url'),
      codeVerifier: randomBytes(32).toString('base64url'),
      url: 'http://localhost:8080/sign-in',
    });
  },
  completeLogin: () =>
    Promise.resolve({ sub: signingIn, acr: null, amr: [], idToken: null, authTime: null }),
  // Shows the ID token it was given, so a test can tell which sign-out handed one over.
  endSessionUrl: (idToken) =>
    Promise.resolve(idToken === null ? null : `${PROVIDER_SIGN_OUT}?id_token_hint=${idToken}`),
  check: () => Promise.resolve(true),
};

function need(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set`);
  return value;
}
const migratorUrl = (): string => need('TEST_DATABASE_MIGRATOR_URL');

/** One read as the database administrator, who sees every organisation's rows and those with none. */
async function administrator<R extends pg.QueryResultRow>(
  text: string,
  values: readonly unknown[] = [],
): Promise<R[]> {
  return (await admin.query<R>(text, [...values])).rows;
}

/** The whole row of `table` whose `column` is `value`, or null: any column a change touches shows. */
async function rowOf(table: string, value: string, column = 'id'): Promise<unknown> {
  if (!/^[a-z_]+$/.test(table) || !/^[a-z_]+$/.test(column)) throw new Error('unexpected name');
  const rows = await administrator<{ row: unknown }>(
    `SELECT to_jsonb(x) AS row FROM public.${table} x WHERE x.${column} = $1`,
    [value],
  );
  return rows[0]?.row ?? null;
}

/** How many rows of `table` have `column` = `value`. */
async function countOf(table: string, column: string, value: string): Promise<number> {
  if (!/^[a-z_]+$/.test(table) || !/^[a-z_]+$/.test(column)) throw new Error('unexpected name');
  const rows = await administrator<{ n: number }>(
    `SELECT count(*)::int AS n FROM public.${table} x WHERE x.${column} = $1`,
    [value],
  );
  return rows[0]?.n ?? 0;
}

/** The id of the newest audit row, in any organisation or none. */
async function newestAuditRow(): Promise<string> {
  const rows = await administrator<{ id: string }>(
    'SELECT coalesce(max(id), 0)::text AS id FROM public.audit_event',
  );
  return rows[0]?.id ?? '0';
}

/** The audit rows written after row `id`, oldest first, in the notation of Row.audits. */
async function auditRowsAfter(id: string): Promise<string[]> {
  const rows = await administrator<{
    action: string;
    result: string;
    reason: string | null;
    unscoped: boolean;
  }>(
    `SELECT action, result, detail->>'reason' AS reason, org_id IS NULL AS unscoped
       FROM public.audit_event WHERE id > $1::bigint ORDER BY id`,
    [id],
  );
  return rows.map(
    (row) =>
      `${row.action}:${row.result}${row.reason === null ? '' : `:${row.reason}`}${row.unscoped ? ' unscoped' : ''}`,
  );
}

/** Every file under `root`, relative to it. */
async function filesUnder(root: string, prefix: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) found.push(...(await filesUnder(join(root, entry.name), path)));
    else found.push(path);
  }
  return found.sort();
}

async function outside(): Promise<Outside> {
  return {
    mail: t.sentMail.length,
    files: [...(await filesUnder(t.jobsDir, 'jobs')), ...(await filesUnder(t.mediaRoot, 'media'))],
  };
}

const send = (
  operator: Operator,
  method: string,
  path: string,
  json?: unknown,
): Promise<Response> => operator.fetch(path, json === undefined ? { method } : { method, json });

/** The id of a row a POST created. */
async function created(response: Promise<Response>): Promise<string> {
  const answer = await response;
  const text = await answer.text();
  if (answer.status !== 201) throw new Error(`arranging failed: ${String(answer.status)} ${text}`);
  return (JSON.parse(text) as { id: string }).id;
}

/** A scenario of one request and the row or the count it alters. */
const change = (request: () => Promise<Response>, state: () => Promise<unknown>): Scenario => ({
  send: request,
  state,
});

/** Sends an emergency notice to the named screens under the given Idempotency-Key. */
const sendEmergency = (displayIds: readonly string[], key: string): Promise<Response> =>
  owner.fetch('/api/emergency-messages', {
    method: 'POST',
    json: {
      severity: 'notice',
      content: { type: 'text', heading: 'Commit outcome notice', body: '' },
      durationMinutes: 15,
      target: { scope: 'screens', displayIds },
    },
    headers: { 'idempotency-key': key },
  });

/** A row of an operator route: one request, struck at its audit row. */
const operator = (arrange: () => Promise<Scenario>, more: Partial<Row> = {}): Row => ({
  through: 'changeAsOperator',
  arrange,
  ...more,
});

async function twoPlaylists(name: string): Promise<[string, string]> {
  return [await createPlaylist(owner, `${name} A`), await createPlaylist(owner, `${name} B`)];
}

/**
 * A whole-document PUT (D24, step 41c), named with the version it started from: the known
 * rollbacks change nothing, so each mode sends the same version. After the lost COMMIT answer
 * the save is stored, and the client's repeat with that version answers 409 stale, writes no
 * audit row and leaves the document as the lost save made it: what the portal's "could not be
 * confirmed" notice copes with, by reading the document again before anything is sent.
 */
function replaceOnce(save: () => Promise<Response>, state: () => Promise<unknown>): Scenario {
  return {
    ...change(save, state),
    afterUnknown: async () => {
      const stored = await state();
      const mark = await newestAuditRow();
      await expectError(await save(), 'stale');
      expect(await state()).toEqual(stored);
      expect(await auditRowsAfter(mark)).toEqual([]);
    },
  };
}

interface Pairing {
  readonly pairingId: string;
  readonly code: string;
  readonly pollingToken: string;
}
async function newPairing(): Promise<Pairing> {
  const response = await fetch(`${t.url}/player/pairing`, { method: 'POST' });
  if (response.status !== 201) throw new Error(`pairing create failed: ${response.status}`);
  return (await response.json()) as Pairing;
}

/** A display of the organisation with a paired player. */
async function pairedDisplay(name: string): Promise<{ id: string; player: PairedPlayer }> {
  const display = await createDisplay(owner, org, name);
  return { id: display.id, player: await pairPlayer(t, owner, display.id) };
}

const asPlayer = (
  player: PairedPlayer,
  method: string,
  path: string,
  body?: unknown,
): Promise<Response> =>
  fetch(`${t.url}${path}`, {
    method,
    headers:
      body === undefined
        ? player.headers
        : { ...player.headers, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

/** The value of a cookie the response sets, or null ('' when it is cleared). */
function setCookie(response: Response, name: string): string | null {
  for (const line of response.headers.getSetCookie()) {
    const [pair = ''] = line.split(';');
    const at = pair.indexOf('=');
    if (pair.slice(0, at) === name) return pair.slice(at + 1);
  }
  return null;
}

/** An invite the owner asked for, still pending. */
const invite = (name: string, email: string): Promise<string> =>
  created(send(owner, 'POST', '/api/invites', { name, email, role: 'viewer' }));

const ALERT_ALREADY_LISTED = 'This address is already on the alert list.';
/** The sign-in the portal shows as "try again later". */
const SIGN_IN_UNAVAILABLE: Answer = {
  redirect: `${PORTAL_ORIGIN}/?authError=provider_unavailable`,
};
/** A sign-in a server error ended: the portal's sign-in page with a notice, not a JSON 500 (CMS-40). */
const SIGN_IN_FAILED: Answer = { redirect: `${PORTAL_ORIGIN}/?authError=server_error` };
/** The failure row of a sign-in whose transaction a transient failure ended (step 26). */
const MEMBER_LOCKED = ['auth.login:failure:member_locked unscoped'];

/**
 * Every route that changes state, as registered: the 36 state-changing operator routes
 * (tests/integration/routes.ts lists the same ones, and session-csrf.test.ts holds that list to
 * the application), sign-in and sign-out, the public alert confirmation, and the player routes
 * that write or are POSTs.
 */
const TABLE: Readonly<Record<string, Row | NoTransaction>> = {
  'POST /api/displays': operator(async () => {
    const name = `Outcome screen ${randomUUID()}`;
    return change(
      () =>
        send(owner, 'POST', '/api/displays', {
          siteId: org.siteId,
          name,
          canvas: { width: 640, height: 360 },
        }),
      () => countOf('display', 'name', name),
    );
  }),
  'PATCH /api/displays/:id': operator(async () => {
    const display = await createDisplay(owner, org, 'Before the update');
    return change(
      () => send(owner, 'PATCH', `/api/displays/${display.id}`, { name: 'After the update' }),
      () => rowOf('display', display.id),
    );
  }),
  // A paired screen, so the registration is revoked in the same change.
  'DELETE /api/displays/:id': operator(async () => {
    const display = await pairedDisplay('Deleted screen');
    return change(
      () => send(owner, 'DELETE', `/api/displays/${display.id}`),
      () =>
        Promise.all([
          rowOf('display', display.id),
          rowOf('player_registration', display.player.registrationId),
        ]),
    );
  }),
  'POST /api/displays/:id/claim': operator(
    async () => {
      const display = await createDisplay(owner, org, 'Claimed screen');
      const pairing = await newPairing();
      return change(
        () => send(owner, 'POST', `/api/displays/${display.id}/claim`, { code: pairing.code }),
        () => rowOf('pairing_session', pairing.pairingId),
      );
    },
    // The display had no player, so nothing is revoked with the claim.
    { audits: ['pairing.claim:success'] },
  ),
  'POST /api/displays/:id/revoke-player': operator(
    async () => {
      const display = await pairedDisplay('Revoked screen');
      return change(
        () => send(owner, 'POST', `/api/displays/${display.id}/revoke-player`),
        () => rowOf('player_registration', display.player.registrationId),
      );
    },
    { audits: ['player.revoke:success:operator'] },
  ),
  'PATCH /api/displays/:id/sound': operator(async () => {
    const display = await createDisplay(owner, org, 'Screen with sound');
    return change(
      () => send(owner, 'PATCH', `/api/displays/${display.id}/sound`, { muted: false }),
      () => rowOf('display', display.id),
    );
  }),
  'POST /api/displays/:id/mute': operator(async () => {
    const display = await createDisplay(owner, org, 'Muted screen');
    // Its sound is on, so that the mute changes something.
    const on = await send(owner, 'PATCH', `/api/displays/${display.id}/sound`, { muted: false });
    expect(on.status).toBe(200);
    return change(
      () => send(owner, 'POST', `/api/displays/${display.id}/mute`),
      () => rowOf('display', display.id),
    );
  }),
  'POST /api/media': operator(async () => {
    const mediaIds = async (): Promise<string[]> =>
      (
        await administrator<{ id: string }>(
          'SELECT id FROM public.media WHERE org_id = $1 ORDER BY id',
          [org.orgId],
        )
      ).map((row) => row.id);
    let before: string[] = [];
    return {
      prepare: async () => {
        before = await mediaIds();
      },
      send: async () => uploadBytes(owner, await pngBytes(), 'outcome.png'),
      state: mediaIds,
      // The row may exist, so the received bytes are kept for it and nothing else is: no job is
      // queued, since the route cannot say there is a row to validate (SCX-03).
      outsideAfterUnknown: async (was, now) => {
        const [id] = (await mediaIds()).filter((one) => !before.includes(one));
        expect(now.mail).toBe(was.mail);
        expect(now.files.filter((file) => !was.files.includes(file))).toEqual([
          `jobs/inbox/${String(id)}.part`,
        ]);
        expect(was.files.filter((file) => !now.files.includes(file))).toEqual([]);
      },
    };
  }),
  'PATCH /api/media/:id': operator(async () => {
    const image = await readyImage(t, owner);
    return change(
      () => send(owner, 'PATCH', `/api/media/${image.id}`, { name: 'Renamed image' }),
      () => rowOf('media', image.id),
    );
  }),
  // After the lost answer the row is gone and its stored bytes stay: the route deletes them only
  // once it knows the row went (step 27). Nothing names those bytes afterwards.
  'DELETE /api/media/:id': operator(async () => {
    const image = await readyImage(t, owner);
    return change(
      () => send(owner, 'DELETE', `/api/media/${image.id}`),
      () => rowOf('media', image.id),
    );
  }),
  'POST /api/apps': operator(async () => {
    const name = `Outcome clock ${randomUUID()}`;
    return change(
      () => send(owner, 'POST', '/api/apps', { name, content: CLOCK }),
      () => countOf('app', 'name', name),
    );
  }),
  'PATCH /api/apps/:id': operator(async () => {
    const app = await createApp(owner, CLOCK, 'Clock A');
    return change(
      () => send(owner, 'PATCH', `/api/apps/${app.id}`, { name: 'Clock A renamed' }),
      () => rowOf('app', app.id),
    );
  }),
  'DELETE /api/apps/:id': operator(async () => {
    const app = await createApp(owner, CLOCK, 'Clock B');
    return change(
      () => send(owner, 'DELETE', `/api/apps/${app.id}`),
      () => rowOf('app', app.id),
    );
  }),
  // Web pages (CMS-18): app rows of their own type, written by routes of their own.
  'POST /api/web-pages': operator(async () => {
    const name = `Outcome web page ${randomUUID()}`;
    return change(
      () => send(owner, 'POST', '/api/web-pages', webPageBody({ name })),
      () => countOf('app', 'name', name),
    );
  }),
  'PATCH /api/web-pages/:id': operator(async () => {
    const page = await createWebPage(owner, { name: 'Web page A' });
    return change(
      () =>
        send(owner, 'PATCH', `/api/web-pages/${page.id}`, {
          name: 'Web page A renamed',
          pageWidthPx: 1280,
        }),
      () => rowOf('app', page.id),
    );
  }),
  'DELETE /api/web-pages/:id': operator(async () => {
    const page = await createWebPage(owner, { name: 'Web page B' });
    return change(
      () => send(owner, 'DELETE', `/api/web-pages/${page.id}`),
      () => rowOf('app', page.id),
    );
  }),
  // Wayfinding apps (CMS-117): app rows of their own type, on a published map of the organisation.
  'POST /api/wayfinding/apps': operator(async () => {
    const map = await publishedWayfindingMap(owner, 'Screen map A');
    const name = `Outcome Wayfinding app ${randomUUID()}`;
    return change(
      () => send(owner, 'POST', '/api/wayfinding/apps', wayfindingAppBody(map, { name })),
      () => countOf('app', 'name', name),
    );
  }),
  'PATCH /api/wayfinding/apps/:id': operator(async () => {
    const map = await publishedWayfindingMap(owner, 'Screen map B');
    const made = await createWayfindingApp(owner, map, { name: 'Wayfinding app A' });
    return change(
      () =>
        send(owner, 'PATCH', `/api/wayfinding/apps/${made.id}`, {
          name: 'Wayfinding app A renamed',
          facingDegrees: 180,
        }),
      () => rowOf('app', made.id),
    );
  }),
  'DELETE /api/wayfinding/apps/:id': operator(async () => {
    const map = await publishedWayfindingMap(owner, 'Screen map C');
    const made = await createWayfindingApp(owner, map, { name: 'Wayfinding app B' });
    return change(
      () => send(owner, 'DELETE', `/api/wayfinding/apps/${made.id}`),
      () => rowOf('app', made.id),
    );
  }),
  'POST /api/schedules': operator(async () => {
    const [playlist] = await twoPlaylists('Schedule create');
    const name = `Outcome hours ${randomUUID()}`;
    return change(
      () =>
        send(owner, 'POST', '/api/schedules', { name, defaultPlaylistId: playlist, events: [] }),
      () => countOf('schedule', 'name', name),
    );
  }),
  'PUT /api/schedules/:id': operator(async () => {
    const [playlist] = await twoPlaylists('Schedule update');
    const schedule = await createSchedule(owner, 'Hours A', playlist);
    return replaceOnce(
      () =>
        send(owner, 'PUT', `/api/schedules/${schedule.id}`, {
          name: 'Hours A renamed',
          defaultPlaylistId: playlist,
          events: [],
          expectedUpdatedAt: schedule.updatedAt,
        }),
      () => rowOf('schedule', schedule.id),
    );
  }),
  'DELETE /api/schedules/:id': operator(async () => {
    const [playlist] = await twoPlaylists('Schedule delete');
    const schedule = await createSchedule(owner, 'Hours B', playlist);
    return change(
      () => send(owner, 'DELETE', `/api/schedules/${schedule.id}`),
      () => rowOf('schedule', schedule.id),
    );
  }),
  'POST /api/layouts': operator(async () => {
    const [main, band] = await twoPlaylists('Layout create');
    const name = `Outcome layout ${randomUUID()}`;
    return change(
      () => send(owner, 'POST', '/api/layouts', { name, zones: layoutZones(main, band) }),
      () => countOf('layout', 'name', name),
    );
  }),
  'PUT /api/layouts/:id': operator(async () => {
    const [main, band] = await twoPlaylists('Layout update');
    const layout = await createLayout(owner, 'Layout A', layoutZones(main, band));
    return replaceOnce(
      () =>
        send(owner, 'PUT', `/api/layouts/${layout.id}`, {
          name: 'Layout A renamed',
          zones: layoutZones(main, band),
          expectedUpdatedAt: layout.updatedAt,
        }),
      () => rowOf('layout', layout.id),
    );
  }),
  'DELETE /api/layouts/:id': operator(async () => {
    const [main, band] = await twoPlaylists('Layout delete');
    const layout = await createLayout(owner, 'Layout B', layoutZones(main, band));
    return change(
      () => send(owner, 'DELETE', `/api/layouts/${layout.id}`),
      () => rowOf('layout', layout.id),
    );
  }),
  'POST /api/tags': operator(async () => {
    const name = `outcome-${randomUUID().slice(0, 8)}`;
    return change(
      () => send(owner, 'POST', '/api/tags', { scope: 'media', name }),
      () => countOf('tag', 'name', name),
    );
  }),
  'PATCH /api/tags/:id': operator(async () => {
    const id = await created(send(owner, 'POST', '/api/tags', { scope: 'media', name: 'Tag A' }));
    return change(
      () => send(owner, 'PATCH', `/api/tags/${id}`, { name: 'Tag A renamed' }),
      () => rowOf('tag', id),
    );
  }),
  'DELETE /api/tags/:id': operator(async () => {
    const id = await created(send(owner, 'POST', '/api/tags', { scope: 'media', name: 'Tag B' }));
    return change(
      () => send(owner, 'DELETE', `/api/tags/${id}`),
      () => rowOf('tag', id),
    );
  }),
  'POST /api/folders': operator(async () => {
    const name = `Outcome folder ${randomUUID()}`;
    return change(
      () => send(owner, 'POST', '/api/folders', { name }),
      () => countOf('folder', 'name', name),
    );
  }),
  'PATCH /api/folders/:id': operator(async () => {
    const id = await created(send(owner, 'POST', '/api/folders', { name: 'Folder A' }));
    return change(
      () => send(owner, 'PATCH', `/api/folders/${id}`, { name: 'Folder A renamed' }),
      () => rowOf('folder', id),
    );
  }),
  'DELETE /api/folders/:id': operator(async () => {
    const id = await created(send(owner, 'POST', '/api/folders', { name: 'Folder B' }));
    return change(
      () => send(owner, 'DELETE', `/api/folders/${id}`),
      () => rowOf('folder', id),
    );
  }),
  'POST /api/playlists': operator(async () => {
    const name = `Outcome loop ${randomUUID()}`;
    return change(
      () => send(owner, 'POST', '/api/playlists', { name }),
      () => countOf('playlist', 'name', name),
    );
  }),
  'PUT /api/playlists/:id': operator(async () => {
    const id = await createPlaylist(owner, 'Loop A');
    const expectedUpdatedAt = await versionOf(owner, `/api/playlists/${id}`);
    return replaceOnce(
      () =>
        send(owner, 'PUT', `/api/playlists/${id}`, {
          name: 'Loop A renamed',
          items: [],
          expectedUpdatedAt,
        }),
      () => rowOf('playlist', id),
    );
  }),
  'DELETE /api/playlists/:id': operator(async () => {
    const id = await createPlaylist(owner, 'Loop B');
    return change(
      () => send(owner, 'DELETE', `/api/playlists/${id}`),
      () => rowOf('playlist', id),
    );
  }),
  'POST /api/playlists/:id/duplicate': operator(async () => {
    const id = await createPlaylist(owner, `Loop to copy ${randomUUID()}`);
    return change(
      () => send(owner, 'POST', `/api/playlists/${id}/duplicate`),
      () => countOf('playlist', 'org_id', org.orgId),
    );
  }),
  // The client's repeat with the same key replays the one publication the lost answer made
  // (changeOncePerKey, step 27): the server did not run the publish again by itself.
  'POST /api/playlists/:id/publish': operator(async () => {
    const display = await createDisplay(owner, org, 'Published screen');
    const image = await readyImage(t, owner);
    const playlist = await createPlaylist(owner, 'Published loop', [imageItem(image.id)]);
    const key = randomUUID();
    const publish = (): Promise<Response> =>
      owner.fetch(`/api/playlists/${playlist}/publish`, {
        method: 'POST',
        json: { displayId: display.id },
        headers: { 'idempotency-key': key },
      });
    const publications = (): Promise<number> => countOf('publication', 'display_id', display.id);
    return {
      send: publish,
      state: publications,
      afterUnknown: async () => {
        expect(await publications()).toBe(1);
        const mark = await newestAuditRow();
        const again = await publish();
        expect(again.status).toBe(200);
        const body = (await again.json()) as { publicationId: string; replayed: boolean };
        expect(body.replayed).toBe(true);
        expect(await publications()).toBe(1);
        expect(await desiredPublicationId(owner, display.id)).toBe(body.publicationId);
        // One audit row for the publication, which it names, and none for the replay.
        expect(await auditRowsAfter(mark)).toEqual([]);
        expect(await countOf('audit_event', 'object_id', body.publicationId)).toBe(1);
      },
    };
  }),
  'POST /api/push': operator(async () => {
    const display = await createDisplay(owner, org, 'Pushed screen');
    const image = await readyImage(t, owner);
    const playlist = await createPlaylist(owner, 'Pushed loop', [imageItem(image.id)]);
    await assignPlaylist(owner, display.id, playlist);
    const key = randomUUID();
    const publications = (): Promise<number> => countOf('publication', 'display_id', display.id);
    return {
      send: () => push(owner, [display.id], key),
      state: publications,
      afterUnknown: async () => {
        const mark = await newestAuditRow();
        const again = await push(owner, [display.id], key);
        expect(again.status).toBe(200);
        expect(await publications()).toBe(1);
        expect(await auditRowsAfter(mark)).toEqual([]);
      },
    };
  }),
  'PATCH /api/members/:id': operator(
    async () => {
      const member = await addMember(org, 'viewer', 'Rae Role');
      return change(
        () => send(owner, 'PATCH', `/api/members/${member.membershipId}`, { role: 'editor' }),
        () => rowOf('membership', member.membershipId),
      );
    },
    { audits: ['membership.role_change:success'] },
  ),
  'POST /api/members/:id/remove': operator(
    async () => {
      const member = await addMember(org, 'viewer', 'Rem Removed');
      return change(
        () => send(owner, 'POST', `/api/members/${member.membershipId}/remove`),
        () => rowOf('membership', member.membershipId),
      );
    },
    { audits: ['membership.remove:success'] },
  ),
  'POST /api/members/:id/sign-out': operator(async () => {
    const member = await addMember(org, 'viewer', 'Sal Signed-Out');
    return change(
      () => send(owner, 'POST', `/api/members/${member.membershipId}/sign-out`),
      () => rowOf('membership', member.membershipId),
    );
  }),
  'POST /api/invites': operator(async () => {
    const email = `invited-${randomUUID().slice(0, 8)}@example.com`;
    return change(
      () => send(owner, 'POST', '/api/invites', { name: 'Ines Invitee', email, role: 'viewer' }),
      () => countOf('member_invite', 'email', email),
    );
  }),
  'POST /api/invites/:id/cancel': operator(
    async () => {
      const id = await invite('Cam Cancelled', 'cancelled@example.com');
      return change(
        () => send(owner, 'POST', `/api/invites/${id}/cancel`),
        () => rowOf('member_invite', id),
      );
    },
    { audits: ['invite.cancel:success:cancelled'] },
  ),
  // D9: no confirmation goes to an address the server cannot say it stored, and adding it again
  // answers 409, since it was stored. Section 3 of the head of this file holds the "no mail".
  'POST /api/alert-recipients': operator(async () => {
    const email = `maybe-${randomUUID().slice(0, 8)}@example.com`;
    const add = (): Promise<Response> => send(owner, 'POST', '/api/alert-recipients', { email });
    return {
      send: add,
      state: () => rowOf('alert_recipient', email, 'email'),
      afterUnknown: async () => {
        // It was stored: the list shows it waiting for its confirmation.
        const listed = (await (await owner.fetch('/api/alert-recipients')).json()) as {
          items: { email: string; status: string }[];
        };
        expect(listed.items.filter((item) => item.email === email)).toMatchObject([
          { status: 'waiting' },
        ]);
        // A repeat neither adds a second row, nor mails the first, nor audits anything.
        const mail = t.sentMail.length;
        const mark = await newestAuditRow();
        expect((await expectError(await add(), 'conflict')).message).toBe(ALERT_ALREADY_LISTED);
        expect(t.sentMail.length).toBe(mail);
        expect(await countOf('alert_recipient', 'email', email)).toBe(1);
        expect(await auditRowsAfter(mark)).toEqual([]);
      },
    };
  }),
  'DELETE /api/alert-recipients/:id': operator(async () => {
    const id = await created(
      send(owner, 'POST', '/api/alert-recipients', { email: 'removed@example.com' }),
    );
    return change(
      () => send(owner, 'DELETE', `/api/alert-recipients/${id}`),
      () => rowOf('alert_recipient', id),
    );
  }),
  // One Idempotency-Key for every mode, as a client's repeat has: a known rollback made no
  // message, and after the lost COMMIT answer the repeat answers the message that was stored,
  // sends no second one and writes no second audit row (CMS-14).
  'POST /api/emergency-messages': operator(async () => {
    const display = await createDisplay(owner, org, 'Emergency screen');
    const key = randomUUID();
    const targets = (): Promise<number> => countOf('emergency_target', 'display_id', display.id);
    const trigger = (): Promise<Response> => sendEmergency([display.id], key);
    return {
      send: trigger,
      state: targets,
      afterUnknown: async () => {
        const mark = await newestAuditRow();
        const again = await trigger();
        expect(again.status).toBe(200);
        expect(await targets()).toBe(1);
        expect(await auditRowsAfter(mark)).toEqual([]);
      },
    };
  }),
  // After the lost COMMIT answer the message is cleared: a repeat answers the 404 of a message
  // that has ended, and writes nothing.
  'POST /api/emergency-messages/:id/clear': operator(async () => {
    const display = await createDisplay(owner, org, 'Cleared emergency screen');
    const sent = await sendEmergency([display.id], randomUUID());
    if (sent.status !== 201) throw new Error(`arranging failed: ${String(sent.status)}`);
    const id = ((await sent.json()) as { message: { id: string } }).message.id;
    const clear = (): Promise<Response> =>
      send(owner, 'POST', `/api/emergency-messages/${id}/clear`);
    return {
      send: clear,
      state: () => rowOf('emergency_message', id),
      afterUnknown: async () => {
        const mark = await newestAuditRow();
        await expectError(await clear(), 'not_found');
        expect(await auditRowsAfter(mark)).toEqual([]);
      },
    };
  }),

  // Wayfinding maps (CMS-116): each change on its own transaction, struck at its audit row.
  'POST /api/wayfinding/maps': operator(async () => {
    const name = `Outcome map ${randomUUID()}`;
    return change(
      () => send(owner, 'POST', '/api/wayfinding/maps', { name, publicTitle: 'Map', siteId: null }),
      () => countOf('wayfinding_map', 'name', name),
    );
  }),
  'PATCH /api/wayfinding/maps/:id': operator(async () => {
    const id = await createWayfindingMap(owner, { name: 'Map A' });
    return change(
      () => send(owner, 'PATCH', `/api/wayfinding/maps/${id}`, { name: 'Map A renamed' }),
      () => rowOf('wayfinding_map', id),
    );
  }),
  'DELETE /api/wayfinding/maps/:id': operator(async () => {
    const id = await createWayfindingMap(owner, { name: 'Map B' });
    return change(
      () => send(owner, 'DELETE', `/api/wayfinding/maps/${id}`),
      () => rowOf('wayfinding_map', id),
    );
  }),
  // The check runs in a worker before the transaction opens: nothing of it is struck.
  'POST /api/wayfinding/maps/:id/versions': operator(async () => {
    const id = await createWayfindingMap(owner, { name: 'Map C' });
    return change(
      () => send(owner, 'POST', `/api/wayfinding/maps/${id}/versions`, wayfindingTestMap()),
      () => countOf('wayfinding_map_version', 'map_id', id),
    );
  }),
  // After the lost COMMIT answer the version is published: a repeat naming nothing as replaced
  // is refused, and that attempt is audited (denied, already_published).
  'POST /api/wayfinding/maps/:id/publish': operator(async () => {
    const id = await createWayfindingMap(owner, { name: 'Map D' });
    const versionId = await importWayfindingVersion(owner, id);
    const publish = (): Promise<Response> =>
      send(owner, 'POST', `/api/wayfinding/maps/${id}/publish`, {
        versionId,
        replacesVersionId: null,
        confirmation: 'public_and_safe_1',
        confirms: wayfindingConfirms(wayfindingTestMap()),
      });
    return {
      send: publish,
      state: () => rowOf('wayfinding_map', id),
      afterUnknown: async () => {
        const stored = await rowOf('wayfinding_map', id);
        const mark = await newestAuditRow();
        await expectError(await publish(), 'conflict');
        expect(await rowOf('wayfinding_map', id)).toEqual(stored);
        expect(await auditRowsAfter(mark)).toEqual(['wayfinding.publish:denied:already_published']);
      },
    };
  }),
  'POST /api/wayfinding/maps/:id/withdraw': operator(async () => {
    const id = await createWayfindingMap(owner, { name: 'Map E' });
    const versionId = await importWayfindingVersion(owner, id);
    const published = await send(owner, 'POST', `/api/wayfinding/maps/${id}/publish`, {
      versionId,
      replacesVersionId: null,
      confirmation: 'public_and_safe_1',
      confirms: wayfindingConfirms(wayfindingTestMap()),
    });
    if (published.status !== 200) throw new Error(`arranging failed: ${String(published.status)}`);
    return change(
      () => send(owner, 'POST', `/api/wayfinding/maps/${id}/withdraw`, { versionId }),
      () => rowOf('wayfinding_map', id),
    );
  }),
  'POST /api/wayfinding/maps/:id/links': operator(async () => {
    const id = await createWayfindingMap(owner, { name: 'Map F' });
    return change(
      () =>
        send(owner, 'POST', `/api/wayfinding/maps/${id}/links`, { label: 'Gate', startRef: null }),
      () => countOf('wayfinding_link', 'map_id', id),
    );
  }),
  // After the lost COMMIT answer the link is revoked: a repeat answers 404 and writes nothing.
  'POST /api/wayfinding/links/:id/revoke': operator(async () => {
    const id = await createWayfindingMap(owner, { name: 'Map G' });
    const linkId = await created(
      send(owner, 'POST', `/api/wayfinding/maps/${id}/links`, { label: 'Gate', startRef: null }),
    );
    const revoke = (): Promise<Response> =>
      send(owner, 'POST', `/api/wayfinding/links/${linkId}/revoke`);
    return {
      send: revoke,
      state: () => rowOf('wayfinding_link', linkId),
      afterUnknown: async () => {
        const mark = await newestAuditRow();
        await expectError(await revoke(), 'not_found');
        expect(await auditRowsAfter(mark)).toEqual([]);
      },
    };
  }),
  // The check runs in a worker before the transaction opens: nothing of it is struck.
  'POST /api/wayfinding/maps/:id/closures': operator(
    async () => {
      const { mapId, versionId } = await publishedWayfindingMap(owner, 'Map H');
      return change(
        () =>
          send(
            owner,
            'POST',
            `/api/wayfinding/maps/${mapId}/closures`,
            wayfindingClosureBody(versionId),
          ),
        () => countOf('wayfinding_closure', 'map_id', mapId),
      );
    },
    { audits: ['wayfinding.closure_add:success:works'] },
  ),
  // After the lost COMMIT answer the closure is ended: a repeat answers 404 and writes nothing.
  'POST /api/wayfinding/closures/:id/clear': operator(async () => {
    const { mapId, versionId } = await publishedWayfindingMap(owner, 'Map I');
    const closureId = await created(
      send(
        owner,
        'POST',
        `/api/wayfinding/maps/${mapId}/closures`,
        wayfindingClosureBody(versionId),
      ),
    );
    const clear = (): Promise<Response> =>
      send(owner, 'POST', `/api/wayfinding/closures/${closureId}/clear`);
    return {
      send: clear,
      state: () => rowOf('wayfinding_closure', closureId),
      afterUnknown: async () => {
        const mark = await newestAuditRow();
        await expectError(await clear(), 'not_found');
        expect(await auditRowsAfter(mark)).toEqual([]);
      },
    };
  }),

  // One autocommit statement stores the login state (poolAsTx): there is no transaction whose
  // COMMIT could be lost, and the route audits nothing (login_state, D3).
  'GET /api/auth/login': {
    noTransaction:
      'stores the login state in one autocommit statement of its own, so it has no transaction to strike and no COMMIT to lose',
    send: () => fetch(`${t.url}/api/auth/login`, { redirect: 'manual' }),
    answers: 303,
  },
  // SCR-07: every sign-in that ends without a session writes an auth.login row. A transaction
  // that rolled back took its own row with it, so the failure is recorded on its own, with the
  // classifier's reading of the error as the reason: member_locked for the four transient
  // failures (step 26), database_error for any other error of the database, server_error for
  // anything else. After a lost COMMIT answer no failure row is written: the session and its
  // success row may both be stored (D9). Every failure that is not transient sends the browser to
  // the portal's sign-in page with the server_error notice, never a JSON 500 (CMS-40).
  'GET /api/auth/callback': {
    through: 'changePreOrg',
    arrange: async () => {
      const member = await addMember(org, 'viewer', 'Sig Signing-In');
      return {
        send: async () => {
          signingIn = member.oidcSub;
          const begin = await fetch(`${t.url}/api/auth/login`, { redirect: 'manual' });
          const preAuth = setCookie(begin, t.config.loginCookieName);
          if (begin.status !== 303 || preAuth === null) throw new Error('sign-in did not begin');
          return fetch(`${t.url}/api/auth/callback?code=test&state=${lastState}`, {
            redirect: 'manual',
            headers: { cookie: `${t.config.loginCookieName}=${preAuth}` },
          });
        },
        state: () => countOf('session', 'membership_id', member.membershipId),
        rival: async () => {
          const client = await sql.connect();
          await client.query('BEGIN');
          await client.query("SELECT set_config('app.org_id', $1, true)", [org.orgId]);
          await client.query(
            'UPDATE membership SET display_name = $2 WHERE id = $1 AND org_id = app_org_id()',
            [member.membershipId, 'Sig Changed-Meanwhile'],
          );
          return client;
        },
        // No mode hands the browser a session: the one a lost answer left has no holder.
        check: (_mode, response) => {
          expect(setCookie(response, t.config.sessionCookieName) ?? '').toBe('');
        },
      };
    },
    more: CALLBACK_MODES,
    // The statement that locks the member row, which the rival changed.
    atIn: { 'serialization-failure': (text) => text.includes('sec.session_create') },
    answers: {
      'statement-timeout': SIGN_IN_UNAVAILABLE,
      'lock-timeout': SIGN_IN_UNAVAILABLE,
      deadlock: SIGN_IN_UNAVAILABLE,
      'serialization-failure': SIGN_IN_UNAVAILABLE,
      'database-error': SIGN_IN_FAILED,
      'backend-killed': SIGN_IN_FAILED,
      'lost-commit-answer': SIGN_IN_FAILED,
    },
    auditsAfterRollback: {
      'statement-timeout': MEMBER_LOCKED,
      'lock-timeout': MEMBER_LOCKED,
      deadlock: MEMBER_LOCKED,
      'serialization-failure': MEMBER_LOCKED,
      'database-error': ['auth.login:failure:database_error unscoped'],
      'backend-killed': ['auth.login:failure:server_error unscoped'],
    },
  },
  // The sign-out catch-all, as decided (Michael, 25 Nov 2026; adoption plan section 7, item 11):
  // after any failure of its change the route runs sessionRevokeUnaudited, so the session is
  // ended all the same, in a statement of its own. In this row the fallback always ends it:
  //  - a statement timeout or a killed backend answers 500 internal_error, and no auth.logout
  //    row exists: the accepted CX-01 residual (the audit-debt guard is given leave for it, as
  //    in audit-failure.test.ts);
  //  - a lock timeout rolled back too, and the fallback then ended the session, so the sign-out
  //    happened and answers as one, with no audit row (the same residual). "Try again" (503)
  //    would be untrue: there is nothing left to end. The cases where the fallback finds
  //    nothing, or fails too, are in the describe "the sign-out catch-all says what happened"
  //    below (the answers kept by Michael, 29 Nov 2026);
  //  - a lost COMMIT answer answers 500 commit_outcome_unknown; the first transaction did end
  //    the session and write its auth.logout row, and the fallback finds nothing to end.
  // The browser's cookie is cleared in every mode.
  'POST /api/auth/logout': {
    through: 'changePreOrg',
    arrange: async () => {
      const member = await addMember(org, 'viewer', 'Lou Leaving');
      let session: Operator | undefined;
      return {
        prepare: async () => {
          session = await signIn(t, member);
        },
        send: () => {
          if (session === undefined) throw new Error('no session to end');
          return send(session, 'POST', '/api/auth/logout');
        },
        // The member's live sessions: one before each mode.
        state: async () =>
          (
            await administrator<{ n: number }>(
              'SELECT count(*)::int AS n FROM public.session WHERE membership_id = $1 AND revoked_at IS NULL',
              [member.membershipId],
            )
          )[0]?.n,
        check: (_mode, response) => {
          expect(setCookie(response, t.config.sessionCookieName)).toBe('');
        },
      };
    },
    answers: { 'lock-timeout': { ok: { redirectTo: null } } },
    rollbackLeaves: (before, after) => {
      expect([before, after]).toEqual([1, 0]);
    },
    around: (mode, work) =>
      mode === LOST
        ? work()
        : whileUnauditedAllowed(
            migratorUrl(),
            'session',
            'the accepted CX-01 residual: a sign-out whose change rolled back still ends the session, through sessionRevokeUnaudited (adoption plan section 2.1 A)',
            work,
          ),
  },
  // Public: the link's owner posts the token. A lost answer uses the link up: the address is
  // confirmed, and a repeat answers the 404 of a link that is not valid.
  'POST /api/alert-recipients/confirm': {
    through: 'changePreOrg',
    arrange: async () => {
      const id = await created(
        send(owner, 'POST', '/api/alert-recipients', { email: 'confirmed@example.com' }),
      );
      const token = /\/alerts\/confirm#([A-Za-z0-9_-]{43})/.exec(
        t.sentMail.at(-1)?.text ?? '',
      )?.[1];
      if (token === undefined) throw new Error('no confirmation e-mail');
      const confirm = (): Promise<Response> =>
        fetch(`${t.url}/api/alert-recipients/confirm`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ token }),
        });
      return {
        send: confirm,
        state: () => rowOf('alert_recipient', id),
        afterUnknown: async () => {
          await expectError(await confirm(), 'not_found');
        },
      };
    },
    audits: ['alert_recipient.confirm:success'],
  },
  // Public, as the alert confirmation above (docs/licence-email-phase-design.md section 3.2). The
  // staff tool adds contacts and the notice job stores links; arranged here as they leave them, an
  // unconfirmed contact with one counted link out.
  'POST /api/licence-contacts/confirm': {
    through: 'changePreOrg',
    arrange: async () => {
      const token = randomBytes(32).toString('base64url');
      let id = '';
      await asMigratorIn(org.orgId, async (client) => {
        const added = await client.query<{ id: string }>(
          'INSERT INTO licence_contact (org_id, email) VALUES ($1, $2) RETURNING id',
          [org.orgId, `contact-${randomUUID()}@example.com`],
        );
        id = added.rows[0]?.id ?? '';
        await client.query(
          `UPDATE licence_contact
           SET confirm_token_hash = $2, confirm_expires_at = now() + interval '14 days',
               confirm_links = confirm_links + 1
           WHERE id = $1`,
          [id, sha256(token)],
        );
      });
      const confirm = (): Promise<Response> =>
        fetch(`${t.url}/api/licence-contacts/confirm`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ token }),
        });
      return {
        send: confirm,
        state: () => rowOf('licence_contact', id),
        afterUnknown: async () => {
          await expectError(await confirm(), 'not_found');
        },
      };
    },
    audits: ['org.licence_contact_confirm:success'],
  },
  // A paid Stripe invoice (docs/licence-stripe-design.md section 6.3). Stripe sends its message
  // again after any answer but a 2xx, so a lost answer is made good by the message itself.
  'POST /api/billing/stripe-webhook': {
    through: 'changePreOrg',
    arrange: async () => {
      const paying = await createOrg('Commit outcomes of a payment');
      const invoiceId = paidStripeInvoice(stripe, await offeredLicence(paying));
      const deliver = (): Promise<Response> => sendStripeMessage(t, invoiceId);
      const state = (): Promise<unknown> => rowOf('licence_grant', invoiceId, 'stripe_invoice_id');
      return {
        send: deliver,
        state,
        afterUnknown: async () => {
          const stored = await state();
          expect((await deliver()).status).toBe(200);
          expect(await state()).toEqual(stored);
        },
      };
    },
    audits: ['org.licence_paid:success'],
  },

  'POST /player/pairing': {
    through: 'changePreOrg',
    arrange: () =>
      Promise.resolve(
        change(
          () => fetch(`${t.url}/player/pairing`, { method: 'POST' }),
          async () =>
            (
              await administrator<{ n: number }>(
                'SELECT count(*)::int AS n FROM public.pairing_session',
              )
            )[0]?.n,
        ),
      ),
    audits: ['pairing.create:success unscoped'],
  },
  // A GET that writes: the poll that collects the credential completes the pairing. After a lost
  // COMMIT answer it answers internal_error (D9, SEC-8 of the group C review): the registration
  // and its audit row exist, and the device token the player never received is held by nobody.
  'GET /player/pairing/:id': {
    through: 'changePreOrg',
    arrange: async () => {
      const display = await createDisplay(owner, org, 'Paired screen');
      const pairing = await newPairing();
      const claim = await send(owner, 'POST', `/api/displays/${display.id}/claim`, {
        code: pairing.code,
      });
      if (claim.status !== 200) throw new Error(`claim failed: ${String(claim.status)}`);
      const poll = () =>
        fetch(`${t.url}/player/pairing/${pairing.pairingId}`, {
          headers: { authorization: `Bearer ${pairing.pollingToken}` },
        });
      return {
        send: poll,
        state: () => countOf('player_registration', 'display_id', display.id),
        afterUnknown: async () => {
          const consumed = await poll();
          expect(consumed.status).toBe(200);
          expect(await consumed.json()).toEqual({ status: 'consumed' });
          const replacement = await pairPlayer(t, owner, display.id);
          expect((await asPlayer(replacement, 'GET', '/player/manifest')).status).toBe(204);
        },
      };
    },
    answers: { 'lost-commit-answer': FAILED },
    audits: ['pairing.complete:success'],
  },
  'DELETE /player/registration': {
    through: 'changeAsDevice',
    arrange: async () => {
      const display = await pairedDisplay('Reset screen');
      return change(
        () => asPlayer(display.player, 'DELETE', '/player/registration'),
        () => rowOf('player_registration', display.player.registrationId),
      );
    },
    audits: ['player.revoke:success:player_reset'],
  },
  // A POST that only reads (D9): its transaction is READ ONLY, so a lost COMMIT answer is a
  // plain failure and nothing changed either way.
  'POST /player/media-urls': {
    through: 'readOrg',
    arrange: async () => {
      const display = await pairedDisplay('Addressed screen');
      const image = await readyImage(t, owner);
      const { publicationId } = await publishImages(owner, display.id, [image.id]);
      return change(
        () =>
          asPlayer(display.player, 'POST', '/player/media-urls', {
            publicationId,
            assetIds: [image.id],
          }),
        () => rowOf('display_delivery', display.id, 'display_id'),
      );
    },
    at: /FROM display_delivery/,
    audits: [],
    changes: false,
  },
  // Public, and a POST that only reads (D9), as the media addresses above: the open of a map
  // link reads the public map on a READ ONLY transaction, so a lost COMMIT answer is a plain
  // failure. Its counts are kept in memory and written by a job, never by the request.
  'POST /map/v1/open': {
    through: 'readOrg',
    arrange: async () => {
      await switchWayfinding(org, true);
      const link = await publicMapLink(t, org);
      return change(
        () =>
          fetch(`${t.url}/map/v1/open`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ token: link.token }),
          }),
        async () => [
          await rowOf('wayfinding_link', link.linkId),
          await countOf('wayfinding_link_day', 'link_id', link.linkId),
        ],
      );
    },
    at: /FROM wayfinding_link l/,
    audits: [],
    changes: false,
  },
  // Telemetry: audited nowhere (D3), so the faults strike at its last write.
  'POST /player/heartbeat': {
    through: 'changeAsDevice',
    arrange: async () => {
      const display = await pairedDisplay('Reporting screen');
      return change(
        () =>
          asPlayer(display.player, 'POST', '/player/heartbeat', {
            schemaVersion: 1,
            seq: 1,
            sentAt: new Date().toISOString(),
            displayId: display.id,
            downloadedPublicationId: null,
            activePublicationId: null,
            activeItemIndex: null,
            playerState: 'idle',
            staging: null,
            errors: [],
            player: { version: 'integration-test', storagePersisted: null, online: true },
          }),
        () => rowOf('display_delivery', display.id, 'display_id'),
      );
    },
    at: /^\s*INSERT INTO heartbeat_log/,
    audits: [],
  },
  // Telemetry too (CMS-16): one statement writes the batch and its records, and the faults
  // strike there. The player keeps a batch that is not answered 200 and sends it again under
  // the same id, so after a lost COMMIT answer the repeat is a duplicate and stores nothing more.
  'POST /player/plays': {
    through: 'changeAsDevice',
    arrange: async () => {
      const display = await pairedDisplay('Logging screen');
      const image = await readyImage(t, owner);
      const { publicationId } = await publishImages(owner, display.id, [image.id]);
      let batch: unknown;
      const send = (): Promise<Response> =>
        asPlayer(display.player, 'POST', '/player/plays', batch);
      const stored = async () => ({
        batches: await countOf('play_batch', 'display_id', display.id),
        records: await countOf('play_record', 'display_id', display.id),
      });
      return {
        // A batch of its own for each mode, as a player makes one.
        prepare: () => {
          batch = {
            schemaVersion: 1,
            batchId: randomUUID(),
            sentAt: new Date().toISOString(),
            lost: 0,
            records: [
              {
                publicationId,
                itemIndex: 0,
                zone: 0,
                endedAt: new Date(Date.now() - 20_000).toISOString(),
                durationMs: 5000,
                plays: 1,
                end: 'completed',
                obscured: 'none',
                clock: 'server',
              },
            ],
          };
          return Promise.resolve();
        },
        send,
        state: stored,
        afterUnknown: async () => {
          const before = await stored();
          const repeat = await send();
          expect(repeat.status).toBe(200);
          expect(await repeat.json()).toEqual({ stored: 0, dropped: 0, duplicate: true });
          expect(await stored()).toEqual(before);
        },
      };
    },
    at: /INSERT INTO play_batch/,
    audits: [],
  },
};

const isRow = (entry: Row | NoTransaction): entry is Row => 'through' in entry;
const methodOf = (route: string): string => route.slice(0, route.indexOf(' '));

/** A route that changes state: any method but GET, and a GET whose statement is not read_only. */
function changesState(route: string): boolean {
  if (methodOf(route) !== 'GET') return true;
  const declared = declaredRouteAudit(route, ROUTE_PERMISSIONS);
  if (declared === undefined) throw new Error(`${route} has no audit statement`);
  return !('none' in declared.audit && declared.audit.none === 'read_only');
}

const modesOf = (row: Row): readonly Mode[] => [...MODES, ...(row.more ?? [])];

function answerOf(route: string, row: Row, mode: Mode): Answer {
  const given = row.answers?.[mode];
  if (given !== undefined) return given;
  const byDefault = MODES.find((one) => one === mode);
  if (byDefault === undefined) {
    throw new Error(
      `the row of ${route} runs ${mode} and gives no answer for it: add it to its answers in ${HERE}`,
    );
  }
  return DEFAULT_ANSWERS[row.through][byDefault];
}

/** The audit rows of the row's committed change. */
function auditsOf(route: string, row: Row): readonly string[] {
  if (row.audits !== undefined) return row.audits;
  const own = declaredAudit(route)?.own ?? [];
  const [action, ...others] = own;
  if (action === undefined || others.length > 0) {
    throw new Error(
      `${route} states ${own.length === 0 ? 'no audit action' : own.join(', ')}: give its row in ${HERE} the audit rows its request writes, as audits`,
    );
  }
  return [`${action}:success`];
}

/** The fault of a mode at `at`. */
function faultOf(mode: Mode, at: StatementMatcher, rival: PoolClient | undefined): Fault {
  switch (mode) {
    case 'statement-timeout':
    case 'lock-timeout':
    case 'backend-killed':
    case 'lost-commit-answer':
    case 'deadlock':
      return { mode, at };
    case 'serialization-failure':
      if (rival === undefined) throw new Error('the serialization-failure mode needs a rival');
      return { mode, at, rival };
    case 'database-error':
      return {
        mode: 'never-sent',
        at,
        // A violation no route maps and the classifier does not call transient.
        error: Object.assign(new pg.DatabaseError('a refusal the test made up', 0, 'error'), {
          code: '23001',
        }),
      };
  }
}

beforeAll(async () => {
  // Web pages on (CMS-18), for the rows of the web page routes.
  stripe = await startStripeStandIn();
  t = await startTestApp({ WEB_PAGES_ENABLED: 'true', ...stripeSettings() }, 1000, {
    stripePort: stripe.port,
    wrapPool: faults.wrapPool,
    identityProvider: provider,
    logger: logs.logger,
  });
  org = await createOrg('Commit outcomes', { displayName: 'Olive Owner' });
  await switchWebPages(org, true);
  // Wayfinding on (CMS-116), for the rows of the wayfinding routes.
  await switchWayfinding(org, true);
  owner = await signIn(t, org);
  sql = t.testSql('the rival of a race the commit-outcome table loses on purpose');
  const url = new URL(migratorUrl());
  url.username = 'postgres';
  url.password = encodeURIComponent(need('POSTGRES_SUPERUSER_PASSWORD'));
  admin = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
});
afterEach(() => {
  faults.disarmAll();
});
afterAll(async () => {
  await admin.end();
  await t.close();
  await stripe.close();
});

describe('the commit-outcome table has a row for every route that changes state (step 33)', () => {
  it('has a row for every state-changing route the application registers, and for no other', () => {
    const routes = registeredRoutes(t.app).filter(changesState);
    // The API's two route tables were read: the 38 operator writes and the routes outside them.
    expect(routes.length).toBeGreaterThan(40);
    const missing = routes
      .filter((route) => !Object.hasOwn(TABLE, route))
      .map(
        (route) =>
          `No commit-outcome row for ${route}: the route changes state, so add a row for it to ${HERE}, with the arrange step of a request that changes something and what each fault mode must leave (adoption plan step 33). A route that only reads says so in its audit statement instead: read(...) in ROUTE_PERMISSIONS, or noAudit('read_only') in OTHER_ROUTE_AUDIT`,
      );
    expect(missing).toEqual([]);
    const unknown = Object.keys(TABLE)
      .filter((route) => !routes.includes(route))
      .map(
        (route) =>
          `${route} has a row in ${HERE}, but the application registers no such state-changing route: remove the row, or correct its method and pattern`,
      );
    expect(unknown).toEqual([]);
  });

  it('strikes the audit row of every route that states one, and names another statement only for a route that audits nothing', () => {
    for (const [route, row] of Object.entries(TABLE)) {
      if (!isRow(row)) continue;
      const audited = (declaredAudit(route)?.own ?? []).length > 0;
      expect(
        row.at === undefined,
        `${route}: the faults strike at the audit row of a change that has one`,
      ).toBe(audited);
    }
  });

  it('answers commit_outcome_unknown in the lost-COMMIT mode only, and only for a method that changes state on a transaction that is not READ ONLY (D9)', () => {
    for (const [route, row] of Object.entries(TABLE)) {
      if (!isRow(row)) continue;
      for (const mode of modesOf(row)) {
        const answer = answerOf(route, row, mode);
        const unknown = 'error' in answer && answer.error === 'commit_outcome_unknown';
        expect(unknown, `${route} in the ${mode} mode`).toBe(
          mode === LOST && row.through !== 'readOrg' && methodOf(route) !== 'GET',
        );
      }
    }
  });
});

for (const [route, entry] of Object.entries(TABLE)) {
  if (!isRow(entry)) {
    describe(`${route}: no transaction to strike`, () => {
      it(`answers without opening a transaction: ${entry.noTransaction}`, async () => {
        // A transaction of the route would begin on a connection the harness wraps, and fail.
        const begun = faults.arm({
          mode: 'never-sent',
          at: /^BEGIN/,
          error: new Error('the route opened a transaction'),
        });
        const response = await entry.send();
        expect(
          response.status,
          `${route} opens a transaction now: give it a full row in ${HERE}`,
        ).toBe(entry.answers);
        begun.disarm();
        await expect(begun.delivered).rejects.toThrow('disarmed before it struck');
      });
    });
    continue;
  }

  const row = entry;
  // The sign-in callback's rows are the proof B11 cites for the failure rows of a rolled-back
  // sign-in, so its title carries the id as a literal check:controls reads.
  describe(
    route === 'GET /api/auth/callback'
      ? '[B11] GET /api/auth/callback: what each fault leaves'
      : `${route}: what each fault leaves`,
    () => {
      // Arranged once, by the first mode that runs: a known rollback leaves it as it was, and the
      // lost answer, which changes it, comes last.
      let arranged: Promise<Scenario> | undefined;

      for (const mode of [...(row.more ?? []), ...MODES]) {
        const expected = answerOf(route, row, mode);
        const title =
          'error' in expected
            ? `answers ${expected.error}`
            : 'redirect' in expected
              ? `redirects to ${expected.redirect}`
              : `answers 200 ${JSON.stringify(expected.ok)}`;
        it(`${mode}: ${title}`, async () => {
          arranged ??= row.arrange();
          const scenario = await arranged;
          await scenario.prepare?.();
          const before = await scenario.state();
          const outsideBefore = await outside();
          const mark = await newestAuditRow();

          const rival = mode === 'serialization-failure' ? await scenario.rival?.() : undefined;
          let response: Response;
          let struck;
          try {
            const fault = faults.arm(faultOf(mode, row.atIn?.[mode] ?? row.at ?? AT_AUDIT, rival));
            const request = (): Promise<Response> => scenario.send();
            response = await (row.around === undefined ? request() : row.around(mode, request));
            // A fault that never struck shows nothing: the request did not reach the statement.
            fault.disarm();
            struck = await fault.delivered;
          } finally {
            await rival?.query('ROLLBACK').catch(() => undefined);
            rival?.release();
          }
          if (mode === LOST) expect(struck.commitTag).toBe('COMMIT');

          // 1. The wire answer.
          scenario.check?.(mode, response);
          if ('redirect' in expected) {
            expect(response.status).toBe(303);
            expect(response.headers.get('location')).toBe(expected.redirect);
          } else if ('ok' in expected) {
            expect(response.status).toBe(200);
            expect(await response.json()).toEqual(expected.ok);
          } else {
            expect(response.headers.get('retry-after')).toBe(expected.retryAfter ?? null);
            const { message } = await expectError(response, expected.error);
            if (expected.error === 'commit_outcome_unknown') {
              expect(message).toBe(COMMIT_OUTCOME_UNKNOWN_MESSAGE);
              expect(response.headers.get('cache-control')).toBe('no-store');
            }
          }

          const after = await scenario.state();
          const audited = await auditRowsAfter(mark);
          const outsideAfter = await outside();

          if (mode !== LOST) {
            // 2. A known rollback: the state is what it was, and nothing was audited.
            if (row.rollbackLeaves === undefined) expect(after).toEqual(before);
            else row.rollbackLeaves(before, after);
            expect(audited).toEqual(row.auditsAfterRollback?.[mode] ?? []);
            // 3. Nothing outside the transaction either.
            expect(outsideAfter).toEqual(outsideBefore);
            return;
          }

          // 2. The lost answer: the change is stored, with exactly its audit rows.
          if (row.changes === false) expect(after).toEqual(before);
          else expect(after).not.toEqual(before);
          expect(audited).toEqual(auditsOf(route, row));
          // 3. Nothing outside the transaction, but what the row says is kept for the change.
          if (scenario.outsideAfterUnknown === undefined)
            expect(outsideAfter).toEqual(outsideBefore);
          else await scenario.outsideAfterUnknown(outsideBefore, outsideAfter);
          await scenario.afterUnknown?.();
        });
      }
    },
  );
}

/**
 * The sign-out catch-all (adoption plan section 7, item 11; Michael, 25 Nov 2026): the route
 * ends the session with sessionRevokeUnaudited after any failure of its audited transaction.
 * The behaviour is kept; what is held here is that the answer and the log line are true in each
 * case. The log is read through `capturedLogs`, the production logger writing into an array.
 */
describe('[S24] the sign-out catch-all says what happened, in its answer and its log line (CX-01)', () => {
  const NOT_AUDITED = 'sign-out was not audited; the session was ended anyway';
  const COMMITTED_OR_ENDED_ELSEWHERE =
    'sign-out did not confirm its COMMIT and no live session was left to end: it committed, with its audit row, or another request ended the session; nothing was ended without an audit row';
  const ENDED_ELSEWHERE =
    'sign-out failed and no live session was left to end: another request ended the session; nothing was ended without an audit row';
  const STILL_ACTIVE = 'sign-out failed and the session may still be active';
  const RESIDUAL =
    'the accepted CX-01 residual: a sign-out whose change rolled back still ends the session, through sessionRevokeUnaudited (adoption plan section 2.1 A)';

  /** A member with one live session, and what the test reads of it afterwards. */
  async function signedIn(name: string, options: { readonly idToken?: string } = {}) {
    const member = await addMember(org, 'viewer', name);
    const session = await signIn(t, member, options);
    const live = async (): Promise<number | undefined> =>
      (
        await administrator<{ n: number }>(
          'SELECT count(*)::int AS n FROM public.session WHERE membership_id = $1 AND revoked_at IS NULL',
          [member.membershipId],
        )
      )[0]?.n;
    return {
      session,
      live,
      idHash: sha256(session.cookie.slice(session.cookie.indexOf('=') + 1)),
      signOut: () => send(session, 'POST', '/api/auth/logout'),
      /** Who each sign-out line must name (SEC-2): the member and organisation, nothing else. */
      whose: { membershipId: member.membershipId, orgId: member.orgId },
    };
  }

  /** The sign-out lines logged since line `from`, with the level of each. */
  const signOutLines = (from: number): string[] =>
    logs.lines
      .slice(from)
      .filter((line) => line.msg.startsWith('sign-out'))
      .map((line) => `${String(line.level)} ${line.msg}`);

  /**
   * SEC-2: every sign-out line since `from` names the session's member and organisation, so a
   * sign-out with no audit row can be attributed from the log, and none carries the cookie's
   * hash, the ID token or the cookie itself.
   */
  function expectLinesName(
    from: number,
    leaving: {
      readonly whose: { membershipId: string; orgId: string };
      readonly idHash: Buffer;
      readonly session: { readonly cookie: string };
    },
  ): void {
    const lines = logs.lines.slice(from).filter((line) => line.msg.startsWith('sign-out'));
    expect(lines.length).toBeGreaterThan(0);
    const cookieValue = leaving.session.cookie.slice(leaving.session.cookie.indexOf('=') + 1);
    for (const line of lines) {
      expect({ membershipId: line.membershipId, orgId: line.orgId }, line.msg).toEqual(
        leaving.whose,
      );
      const text = JSON.stringify(line);
      for (const secret of [leaving.idHash.toString('hex'), cookieValue, ID_TOKEN]) {
        expect(text, line.msg).not.toContain(secret);
      }
    }
  }

  /**
   * Holds the session row as a transaction that has ended the session and not committed, so
   * the sign-out waits for it: what a concurrent revocation of the same session is.
   */
  async function whileSessionRowIsHeld(
    idHash: Buffer,
    work: (holder: PoolClient) => Promise<void>,
  ): Promise<void> {
    const holder = await sql.connect();
    try {
      await holder.query('BEGIN');
      await holder.query('SELECT 1 FROM sec.session_revoke($1)', [idHash]);
      await work(holder);
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined);
      holder.release();
    }
  }

  /**
   * Waits until the fallback's own statement waits for a lock of backend `holder`. The pool may
   * give the fallback the connection the audited transaction just used, so the wait is told
   * from the first one by its statement, read from the server, not by its backend.
   */
  async function fallbackWaitsBehind(holder: number, signingOut: Promise<unknown>): Promise<void> {
    let ended = false;
    const mark = (): void => {
      ended = true;
    };
    signingOut.then(mark, mark);
    const deadline = Date.now() + 15_000;
    for (;;) {
      const endedBefore = ended;
      const { rowCount } = await sql.query(
        `SELECT 1 FROM pg_stat_activity a
          WHERE a.datname = current_database() AND a.wait_event_type = 'Lock'
            AND a.query LIKE 'SELECT id_token FROM sec.session_revoke(%'
            AND $1 = ANY (pg_blocking_pids(a.pid))`,
        [holder],
      );
      if (rowCount !== null && rowCount > 0) return;
      if (endedBefore) throw new Error('the sign-out ended before its fallback waited for a lock');
      if (Date.now() > deadline) {
        throw new Error('the sign-out fallback did not wait for the session row within 15 s');
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  it('a lost COMMIT answer: 500 commit_outcome_unknown; the session is ended with its one auth.logout row, and the log line does not say "not audited"', async () => {
    const leaving = await signedIn('Una Unknown');
    const mark = await newestAuditRow();
    const from = logs.lines.length;
    const fault = faults.arm({ mode: 'lost-commit-answer', at: AT_AUDIT });
    const response = await leaving.signOut();
    expect((await fault.delivered).commitTag).toBe('COMMIT');
    await expectError(response, 'commit_outcome_unknown');
    expect(setCookie(response, t.config.sessionCookieName)).toBe('');
    expect(await leaving.live()).toBe(0);
    expect(await auditRowsAfter(mark)).toEqual(['auth.logout:success']);
    expect(signOutLines(from)).toEqual([`50 ${COMMITTED_OR_ENDED_ELSEWHERE}`]);
    expectLinesName(from, leaving);
  });

  it('a known rollback: 500 internal_error; the fallback ends the session with no audit row, and the log line says so', async () => {
    const leaving = await signedIn('Rollo Rolled-Back');
    const mark = await newestAuditRow();
    const from = logs.lines.length;
    const fault = faults.arm({ mode: 'statement-timeout', at: AT_AUDIT });
    const response = await whileUnauditedAllowed(migratorUrl(), 'session', RESIDUAL, () =>
      leaving.signOut(),
    );
    await fault.delivered;
    await expectError(response, 'internal_error');
    expect(setCookie(response, t.config.sessionCookieName)).toBe('');
    expect(await leaving.live()).toBe(0);
    expect(await auditRowsAfter(mark)).toEqual([]);
    expect(signOutLines(from)).toEqual([`50 ${NOT_AUDITED}`]);
    expectLinesName(from, leaving);
  });

  it('a lock timeout, and the fallback ends the session: the sign-out answers 200 with the cookie cleared, not 503, with the provider URL of any sign-out, and the log line says it was not audited', async () => {
    const leaving = await signedIn('Lottie Locked', { idToken: ID_TOKEN });
    const mark = await newestAuditRow();
    const from = logs.lines.length;
    const fault = faults.arm({ mode: 'lock-timeout', at: AT_AUDIT });
    const response = await whileUnauditedAllowed(migratorUrl(), 'session', RESIDUAL, () =>
      leaving.signOut(),
    );
    expect((await fault.delivered).sqlstate).toBe('55P03');
    expect(response.status).toBe(200);
    // The fallback hands on the ID token it got back from sec.session_revoke, so the provider
    // ends its own session as after any sign-out, without asking the user to confirm.
    expect(await response.json()).toEqual({
      redirectTo: `${PROVIDER_SIGN_OUT}?id_token_hint=${ID_TOKEN}`,
    });
    // Given up once: the session row keeps no copy.
    expect(
      await administrator(
        'SELECT revoked_at IS NOT NULL AS ended, id_token FROM public.session WHERE id_hash = $1',
        [leaving.idHash],
      ),
    ).toEqual([{ ended: true, id_token: null }]);
    expect(response.headers.get('retry-after')).toBeNull();
    expect(setCookie(response, t.config.sessionCookieName)).toBe('');
    expect(await leaving.live()).toBe(0);
    expect(await auditRowsAfter(mark)).toEqual([]);
    expect(signOutLines(from)).toEqual([`50 ${NOT_AUDITED}`]);
    expectLinesName(from, leaving);
    // The session is gone for the browser too.
    await expectError(await leaving.session.fetch('/api/displays'), 'unauthenticated');
  });

  // The two cases below take the session row for real, for the fallback: it runs outside the
  // wrapped pool (sessionRevokeUnaudited through poolAsTx), so only a real lock makes it wait.
  // The guard's own session lookup records activity on that row, so the row is taken once the
  // request is past it: the sign-out is held before its sec.session_revoke, the other
  // revocation takes the row, and the hold is released. The audited transaction's own lock
  // timeout comes from the harness, at the same statement, in 50 ms rather than lock_timeout's
  // 5 s (TST-1): the route sees the same 55P03 in the same transaction.
  const AT_REVOKE = (text: string): boolean => text.includes('sec.session_revoke(');

  it('a lock timeout behind a revocation that then commits: the fallback waits for it too and finds nothing to end, so the answer is the 401 of a session that is not live, and no row is missing', async () => {
    const leaving = await signedIn('Elsa Elsewhere');
    const mark = await newestAuditRow();
    const from = logs.lines.length;
    const held = faults.hold(AT_REVOKE);
    const fault = faults.arm({ mode: 'lock-timeout', at: AT_REVOKE });
    const signingOut = leaving.signOut();
    await reachedBefore(held, signingOut, 'the sign-out');
    await whileSessionRowIsHeld(leaving.idHash, async (holder) => {
      held.release();
      expect((await fault.delivered).sqlstate).toBe('55P03');
      // The audited transaction timed out, and the fallback now waits for the session row the
      // other revocation holds.
      await fallbackWaitsBehind(backendPid(holder), signingOut);
      await holder.query('COMMIT');
    });
    const response = await signingOut;
    expect(response.headers.get('retry-after')).toBeNull();
    await expectError(response, 'unauthenticated');
    expect(setCookie(response, t.config.sessionCookieName)).toBe('');
    expect(await leaving.live()).toBe(0);
    // The sign-out wrote nothing: the other revocation ended the session (the test's own SQL).
    expect(await auditRowsAfter(mark)).toEqual([]);
    expect(signOutLines(from)).toEqual([`50 ${ENDED_ELSEWHERE}`]);
    expectLinesName(from, leaving);
  });

  it.each([
    { mode: 'lock-timeout', sqlstate: '55P03', code: 'service_unavailable', retryAfter: '2' },
    { mode: 'deadlock', sqlstate: '40P01', code: 'service_unavailable', retryAfter: '2' },
    { mode: 'database-error', sqlstate: '23001', code: 'internal_error', retryAfter: null },
  ] as const)(
    'keeps the browser cookie after $mode and a failed fallback so a retry can end the live session',
    async ({ mode, sqlstate, code, retryAfter }) => {
      const leaving = await signedIn(`Still active after ${mode}`);
      const mark = await newestAuditRow();
      const from = logs.lines.length;
      const held = faults.hold(AT_REVOKE);
      const fault = faults.arm(faultOf(mode, AT_REVOKE, undefined));
      const signingOut = leaving.signOut();
      await reachedBefore(held, signingOut, 'the sign-out');
      let response: Response | undefined;
      await whileSessionRowIsHeld(leaving.idHash, async () => {
        held.release();
        expect((await fault.delivered).sqlstate).toBe(sqlstate);
        // The row is not let go while the route runs: the fallback waits out lock_timeout (5 s).
        response = await signingOut;
      });
      if (response === undefined) throw new Error('no answer');
      expect(response.headers.get('retry-after')).toBe(retryAfter);
      await expectError(response, code);
      expect(await leaving.live()).toBe(1);
      expect(await auditRowsAfter(mark)).toEqual([]);
      expect(signOutLines(from)).toEqual([
        '50 sign-out could not end the session either',
        `50 ${STILL_ACTIVE}`,
      ]);
      expectLinesName(from, leaving);
      expect(setCookie(response, t.config.sessionCookieName)).toBeNull();
      const retry = await leaving.signOut();
      expect(retry.status).toBe(200);
      expect(setCookie(retry, t.config.sessionCookieName)).toBe('');
      expect(await leaving.live()).toBe(0);
      expect(await auditRowsAfter(mark)).toEqual(['auth.logout:success']);
      await expectError(await leaving.session.fetch('/api/displays'), 'unauthenticated');
    },
  );

  // PINNED, a finding (Low), not decided: the guard's session lookup records activity on the
  // session row (sec.session_by_id_hash), outside any transaction of the route. When another
  // transaction holds that row past lock_timeout (a slow member change that ends the member's
  // sessions, the incident script), the request answers 500 internal_error, not the 503 of a
  // lock timeout inside a write, and the route never runs: a sign-out then ends nothing.
  // Michael decides (SEC-6 of the review of 2026-11-29): residual RES-40 in
  // docs/security/controls.json.
  it('pins: a request whose session row is held past lock_timeout at the session lookup answers 500 internal_error, before the route runs (RES-40)', async () => {
    const leaving = await signedIn('Gus Guarded');
    const mark = await newestAuditRow();
    const from = logs.lines.length;
    let response: Response | undefined;
    await whileSessionRowIsHeld(leaving.idHash, async (holder) => {
      const signingOut = leaving.signOut();
      await waitForLockWaiters(sql, backendPid(holder), 1, 'the session lookup never waited', {
        waiter: signingOut,
      });
      response = await signingOut;
    });
    if (response === undefined) throw new Error('no answer');
    expect(response.headers.get('retry-after')).toBeNull();
    await expectError(response, 'internal_error');
    // The route did not run: no cookie was cleared, nothing was logged by it, nothing changed.
    expect(setCookie(response, t.config.sessionCookieName)).toBeNull();
    expect(signOutLines(from)).toEqual([]);
    expect(await leaving.live()).toBe(1);
    expect(await auditRowsAfter(mark)).toEqual([]);
  });
});

// CMS-323: one write through each wrapper that maps a lock timeout (changeAsOperator, a
// transaction on changePreOrg, changeAsDevice). The fault strikes at the audit row, after the
// change, so the rollback has work to undo. Sign-in answers a deadlock with its own redirect and
// failure row (its row of TABLE), and sign-out by what its fallback found (the describe above).
it.each(['POST /api/displays', 'POST /player/pairing', 'DELETE /player/registration'])(
  'a deadlock on %s answers 503 with Retry-After 2 and leaves no change or audit row',
  async (route) => {
    const row = TABLE[route];
    if (row === undefined || !isRow(row)) throw new Error(`No transaction for ${route} in ${HERE}`);
    const scenario = await row.arrange();
    const before = await scenario.state();
    const mark = await newestAuditRow();
    const fault = faults.arm({ mode: 'deadlock', at: AT_AUDIT });
    const response = await scenario.send();
    fault.disarm();
    expect((await fault.delivered).sqlstate).toBe('40P01');
    await expectError(response, 'service_unavailable');
    expect(response.headers.get('retry-after')).toBe('2');
    expect(await scenario.state()).toEqual(before);
    expect(await auditRowsAfter(mark)).toEqual([]);
  },
);

/**
 * The pairing poll runs two transactions: the read of the session (sec.pairing_poll, which locks
 * the session row) and, for a claimed session, the collection. The table above strikes the
 * collection, at its audit row. This holds the read to the same answer (Michael, 25 Nov 2026).
 * The lock timeout is the harness's, raised in the read's own transaction just before
 * sec.pairing_poll, in 50 ms (TST-1): what a claim still holding the session row would cause
 * after lock_timeout's 5 s, and the route cannot tell the two apart.
 */
describe('the pairing poll answers a lock timeout in its read as it does in its collection', () => {
  it('a poll whose read waits past lock_timeout answers 503 service_unavailable with retry-after 2 and stores nothing; the next poll collects', async () => {
    const display = await createDisplay(owner, org, 'Slowly claimed screen');
    const pairing = await newPairing();
    const poll = (): Promise<Response> =>
      fetch(`${t.url}/player/pairing/${pairing.pairingId}`, {
        headers: { authorization: `Bearer ${pairing.pollingToken}` },
      });
    const mark = await newestAuditRow();
    const claimed = await send(owner, 'POST', `/api/displays/${display.id}/claim`, {
      code: pairing.code,
    });
    expect(claimed.status).toBe(200);

    const fault = faults.arm({ mode: 'lock-timeout', at: /sec\.pairing_poll\(/ });
    const timedOut = await poll();
    expect((await fault.delivered).sqlstate).toBe('55P03');
    expect(timedOut.headers.get('retry-after')).toBe('2');
    await expectError(timedOut, 'service_unavailable');

    // The poll stored nothing: no credential, no wrong attempt, no audit row.
    expect(await countOf('player_registration', 'display_id', display.id)).toBe(0);
    expect(await auditRowsAfter(mark)).toEqual(['pairing.claim:success']);
    // "Try again" was true: the next poll collects the credential.
    const collected = await poll();
    expect(collected.status).toBe(200);
    expect(await collected.json()).toMatchObject({ status: 'claimed' });
    expect(await countOf('player_registration', 'display_id', display.id)).toBe(1);
    expect(await auditRowsAfter(mark)).toEqual([
      'pairing.claim:success',
      'pairing.complete:success',
    ]);
  });
});

/**
 * The desired pointer (P2-05, D10; adoption plan step 33). "Manifest version" is the publication
 * id, and publications never change (trigger and grant), so the one thing that can move what a
 * screen is told to play is its `display_delivery.desired_publication_id`. D10's invariant: it
 * changes only in a transaction that inserts a publication for that display, and then equals a
 * publication inserted in it. Every route of the table above, and every player route, is sent
 * once with no fault, and every display's pointer (a missing delivery row counts as null) and
 * the set of publications are read before and after it, in every organisation. A request is
 * one transaction for the routes that move the pointer (publish and push), so "inserted by this
 * request" stands for "inserted in this transaction".
 *
 * A deleted screen keeps its row (migration 0017 sets deleted_at; tinnox_app has no DELETE on
 * display), so its delivery row and its pointer stay too: deleting a screen is not a change of
 * what it was given, and a display that disappears fails here. There is no database constraint
 * behind the invariant: one writer (scripts/lib/pointer-writer-check.ts holds it) and this test.
 */
describe('the desired pointer moves only to a publication the request inserted for that display (P2-05, D10)', () => {
  const PLACE = 'the desired-pointer cases in apps/api/test/commit-outcome.integration.test.ts';

  // The rows of TABLE arrange with fixed names, which are unique in an organisation, and the
  // fault cases above have used them already: these cases run in an organisation of their own.
  beforeAll(async () => {
    org = await createOrg('Desired pointers', { displayName: 'Dee Pointer' });
    await switchWebPages(org, true);
    await switchWayfinding(org, true);
    owner = await signIn(t, org);
  });
  /** How a route answers success: by its method, but where it says otherwise here. */
  const SUCCESS: Readonly<Record<string, number>> = {
    'POST /api/displays/:id/claim': 200,
    'POST /api/displays/:id/revoke-player': 200,
    'POST /api/displays/:id/mute': 200,
    'POST /api/push': 200,
    'POST /api/members/:id/remove': 200,
    'POST /api/members/:id/sign-out': 200,
    'POST /api/invites/:id/cancel': 204,
    'GET /api/auth/login': 303,
    'GET /api/auth/callback': 303,
    'POST /api/auth/logout': 200,
    'POST /api/alert-recipients/confirm': 204,
    'POST /api/licence-contacts/confirm': 204,
    'POST /api/billing/stripe-webhook': 200,
    'POST /api/emergency-messages/:id/clear': 200,
    'POST /api/wayfinding/maps/:id/publish': 200,
    'POST /api/wayfinding/maps/:id/withdraw': 200,
    'POST /api/wayfinding/links/:id/revoke': 200,
    'POST /api/wayfinding/closures/:id/clear': 200,
    'POST /player/media-urls': 200,
    'POST /player/heartbeat': 200,
    'POST /player/plays': 200,
    'POST /map/v1/open': 200,
  };
  const BY_METHOD: Readonly<Record<string, number>> = {
    GET: 200,
    POST: 201,
    PUT: 200,
    PATCH: 200,
    DELETE: 204,
  };
  const successOf = (route: string): number | undefined =>
    Object.hasOwn(SUCCESS, route) ? SUCCESS[route] : BY_METHOD[methodOf(route)];
  /** The routes that insert a publication, and so move a pointer when they succeed. */
  const MOVES = new Set(['POST /api/playlists/:id/publish', 'POST /api/push']);

  interface Snapshot {
    /** Every display, deleted ones included, and its pointer (null without a delivery row). */
    readonly pointers: ReadonlyMap<string, string | null>;
    /** Every publication, and the display it was built for. */
    readonly publications: ReadonlyMap<string, string>;
  }

  async function snapshot(): Promise<Snapshot> {
    const displays = await administrator<{ id: string; desired: string | null }>(
      `SELECT d.id, dd.desired_publication_id AS desired
         FROM public.display d
         LEFT JOIN public.display_delivery dd ON dd.display_id = d.id AND dd.org_id = d.org_id`,
    );
    const publications = await administrator<{ id: string; display_id: string }>(
      'SELECT id, display_id FROM public.publication',
    );
    return {
      pointers: new Map(displays.map((row) => [row.id, row.desired])),
      publications: new Map(publications.map((row) => [row.id, row.display_id])),
    };
  }

  /** What broke D10 between the two snapshots, and the displays whose pointer moved. */
  function compare(
    route: string,
    before: Snapshot,
    after: Snapshot,
  ): { problems: string[]; moved: string[] } {
    const problems: string[] = [];
    const moved: string[] = [];
    for (const id of before.pointers.keys()) {
      if (!after.pointers.has(id)) {
        problems.push(
          `${route}: display ${id} disappeared. A screen delete keeps the row (deleted_at, migration 0017) and so its pointer; if displays are ever removed for real, decide what D10 says for them and change ${PLACE}`,
        );
      }
    }
    for (const id of before.publications.keys()) {
      if (!after.publications.has(id)) {
        problems.push(`${route}: publication ${id} disappeared, but publications never change`);
      }
    }
    for (const [id, now] of after.pointers) {
      const was = before.pointers.get(id) ?? null;
      if (now === was) continue;
      const inserted = now !== null && !before.publications.has(now);
      if (inserted && after.publications.get(now) === id) {
        moved.push(id);
        continue;
      }
      problems.push(
        `${route}: the pointer of display ${id} moved from ${String(was)} to ${String(now)}, which is not a publication this request inserted for that display. Only createPublication in apps/api/src/publishing.ts moves it, to the publication it inserts in the same transaction (D10, P2-05)`,
      );
    }
    return { problems, moved };
  }

  /**
   * A display of the organisation with a paired player and a published image, its pointer set:
   * only a pointer that is there shows a write that clears or moves it.
   */
  async function publishedDisplay(name: string) {
    const display = await pairedDisplay(name);
    const image = await readyImage(t, owner);
    const published = await publishImages(owner, display.id, [image.id]);
    expect((await snapshot()).pointers.get(display.id)).toBe(published.publicationId);
    return { ...display, imageId: image.id, ...published };
  }

  /**
   * A request, and whether it is sent to a published screen (`published`): the routes that act
   * on one screen are each sent to one, so a write that clears or moves its pointer shows.
   */
  type Case = readonly [
    string,
    string,
    () => Promise<() => Promise<Response>>,
    ('published' | undefined)?,
  ];
  /** The rows of TABLE whose arrange already publishes to the screen they act on. */
  const PUBLISHED_IN_TABLE = new Set(['POST /player/media-urls', 'POST /player/plays']);
  /**
   * The routes that act on one screen: those of a display, and every player route but the one
   * that starts a pairing, which has no display yet.
   */
  const actsOnOneScreen = (route: string): boolean =>
    route.includes(' /api/displays/:id') ||
    (route.includes(` ${PLAYER_PREFIX}/`) && route !== `POST ${PLAYER_PREFIX}/pairing`);
  /**
   * The edits and deletes of what a screen shows (TST-4): each is sent while a published screen
   * shows that object, so a write that moved or cleared that screen's pointer would show. A web
   * page (CMS-18) is published from build step 6.
   */
  const changesPublishedContent = (route: string): boolean =>
    /^(PUT|PATCH|DELETE) \/api\/(playlists|media|apps|web-pages|schedules|layouts)\/:id$/.test(
      route,
    );

  /**
   * A display with a paired player whose content `assign` sets, pushed, its pointer set: a
   * screen that shows an app, a schedule or a layout, for the content cases below.
   */
  async function pushedDisplay(name: string, assign: (displayId: string) => Promise<void>) {
    const display = await pairedDisplay(name);
    await assign(display.id);
    const pushed = await push(owner, [display.id]);
    expect(pushed.status, await pushed.clone().text()).toBe(200);
    const pointer = (await snapshot()).pointers.get(display.id);
    expect(pointer, `${name} has a publication`).toEqual(expect.any(String));
    return display;
  }

  /** A published screen that a new pairing has been claimed for, and that pairing. */
  async function publishedAndClaimed(name: string) {
    const display = await publishedDisplay(name);
    const pairing = await newPairing();
    const claim = await send(owner, 'POST', `/api/displays/${display.id}/claim`, {
      code: pairing.code,
    });
    if (claim.status !== 200) throw new Error(`claim failed: ${String(claim.status)}`);
    return { display, pairing };
  }

  /**
   * The routes the table above does not send, each with a request: the player routes that only
   * read, and edits of what a published screen shows, which must not reach it before a push
   * (P2-05). Then the routes of the table that act on one screen, sent once more to a published
   * one, and the edits and deletes of a playlist, a file, an app, a schedule and a layout that a
   * published screen shows (TST-4): the table's own rows arrange screens and content that were
   * never published, whose pointers are null and stay null whatever a write does to them.
   */
  const MORE: readonly Case[] = [
    [
      'GET /player/manifest',
      'the player reads its manifest',
      async () => {
        const display = await publishedDisplay('Manifest screen');
        return () => asPlayer(display.player, 'GET', '/player/manifest');
      },
      'published',
    ],
    [
      'GET /player/closures',
      'the player of a published screen asks what is closed',
      async () => {
        const display = await publishedDisplay('Closures screen');
        return () => asPlayer(display.player, 'GET', '/player/closures');
      },
      'published',
    ],
    [
      'GET /player/update',
      'the player of a published screen asks which release to run',
      async () => {
        const display = await publishedDisplay('Updating screen');
        // No route writes these: as the staff tool does (docs/linux-player-update-design.md 14.2).
        await asMigratorIn(org.orgId, async (client) => {
          await client.query('SET LOCAL ROLE tinnox_definer');
          await client.query(
            `INSERT INTO player_channel (product, name) VALUES ('player-device-linux', 'commit-outcome')
             ON CONFLICT (product, name) DO NOTHING`,
          );
        });
        await asMigratorIn(org.orgId, (client) =>
          client.query(
            `INSERT INTO display_update (display_id, org_id, product, channel)
             VALUES ($1, $2, 'player-device-linux', 'commit-outcome')`,
            [display.id, org.orgId],
          ),
        );
        return () => asPlayer(display.player, 'GET', '/player/update');
      },
      'published',
    ],
    [
      `GET /player/media/:assetId`,
      'the player downloads a published image',
      async () => {
        const display = await publishedDisplay('Downloading screen');
        return () =>
          fetch(
            signedMediaUrl(t, {
              registrationId: display.player.registrationId,
              publicationId: display.publicationId,
              assetId: display.imageId,
            }),
          );
      },
      'published',
    ],
    [
      'PATCH /api/displays/:id',
      'another playlist assigned to a published screen (P2-05)',
      async () => {
        const display = await publishedDisplay('Reassigned screen');
        const next = await createPlaylist(owner, 'Next loop', [
          imageItem((await readyImage(t, owner)).id),
        ]);
        return () =>
          send(owner, 'PATCH', `/api/displays/${display.id}`, { assignedPlaylistId: next });
      },
      'published',
    ],
    [
      'PUT /api/playlists/:id',
      'the playlist a published screen shows, edited (P2-05)',
      async () => {
        const display = await publishedDisplay('Edited screen');
        const image = await readyImage(t, owner);
        const path = `/api/playlists/${display.playlistId}`;
        const expectedUpdatedAt = await versionOf(owner, path);
        return () =>
          send(owner, 'PUT', path, {
            name: 'Edited loop',
            items: [imageItem(display.imageId), imageItem(image.id)],
            expectedUpdatedAt,
          });
      },
      'published',
    ],
    [
      'DELETE /api/playlists/:id',
      'the playlist a published screen shows, taken off it and deleted (TST-4)',
      async () => {
        const display = await publishedDisplay('Screen of a deleted loop');
        await assignPlaylist(owner, display.id, null);
        return () => send(owner, 'DELETE', `/api/playlists/${display.playlistId}`);
      },
      'published',
    ],
    [
      'PATCH /api/media/:id',
      'a file a published screen shows, renamed (TST-4)',
      async () => {
        const display = await publishedDisplay('Screen of a renamed file');
        return () =>
          send(owner, 'PATCH', `/api/media/${display.imageId}`, { name: 'Renamed published' });
      },
      'published',
    ],
    [
      'DELETE /api/media/:id',
      'a file a published screen still shows, deleted once it has left the playlist: kept for the publication (TST-4)',
      async () => {
        const display = await publishedDisplay('Screen of a deleted file');
        const other = await readyImage(t, owner);
        const saved = await replaceDocument(owner, `/api/playlists/${display.playlistId}`, {
          name: 'Without the file',
          items: [imageItem(other.id)],
        });
        expect(saved.status).toBe(200);
        return () => send(owner, 'DELETE', `/api/media/${display.imageId}`);
      },
      'published',
    ],
    [
      'PATCH /api/apps/:id',
      'an app a published screen shows, edited (TST-4)',
      async () => {
        const app = await createApp(owner, CLOCK, 'Published clock');
        await pushedDisplay('Screen of an edited app', async (id) => {
          await assignPlaylist(
            owner,
            id,
            await createPlaylist(owner, 'App loop', [appItem(app.id)]),
          );
        });
        return () =>
          send(owner, 'PATCH', `/api/apps/${app.id}`, { name: 'Published clock, renamed' });
      },
      'published',
    ],
    [
      'DELETE /api/apps/:id',
      'an app a published screen shows, deleted once it has left the playlist (TST-4)',
      async () => {
        const app = await createApp(owner, CLOCK, 'Deleted published clock');
        const loop = await createPlaylist(owner, 'Deleted app loop', [appItem(app.id)]);
        await pushedDisplay('Screen of a deleted app', (id) => assignPlaylist(owner, id, loop));
        const saved = await replaceDocument(owner, `/api/playlists/${loop}`, {
          name: 'Deleted app loop',
          items: [imageItem((await readyImage(t, owner)).id)],
        });
        expect(saved.status).toBe(200);
        return () => send(owner, 'DELETE', `/api/apps/${app.id}`);
      },
      'published',
    ],
    [
      'PATCH /api/web-pages/:id',
      'a web page a published screen shows, edited (TST-4)',
      async () => {
        const page = await createWebPage(owner, { name: 'Published web page' });
        await pushedDisplay('Screen of an edited web page', async (id) => {
          await assignPlaylist(
            owner,
            id,
            await createPlaylist(owner, 'Web page loop', [appItem(page.id, 60)]),
          );
        });
        return () =>
          send(owner, 'PATCH', `/api/web-pages/${page.id}`, {
            name: 'Published web page, renamed',
            pageWidthPx: 1024,
          });
      },
      'published',
    ],
    [
      'DELETE /api/web-pages/:id',
      'a web page a published screen shows, deleted once it has left the playlist (TST-4)',
      async () => {
        const page = await createWebPage(owner, { name: 'Deleted published web page' });
        const loop = await createPlaylist(owner, 'Deleted web page loop', [appItem(page.id, 60)]);
        await pushedDisplay('Screen of a deleted web page', (id) =>
          assignPlaylist(owner, id, loop),
        );
        const saved = await replaceDocument(owner, `/api/playlists/${loop}`, {
          name: 'Deleted web page loop',
          items: [imageItem((await readyImage(t, owner)).id)],
        });
        expect(saved.status).toBe(200);
        return () => send(owner, 'DELETE', `/api/web-pages/${page.id}`);
      },
      'published',
    ],
    // No playlist can hold a Wayfinding app yet (CMS-117: the playlist routes take one from a
    // later step), so no screen can show one: each write is sent while another screen of the
    // organisation is published, and must leave that screen's pointer where it was.
    [
      'POST /api/wayfinding/apps',
      'a Wayfinding app created while a published screen shows something else',
      async () => {
        await publishedDisplay('Screen beside a new Wayfinding app');
        const map = await publishedWayfindingMap(owner, 'Screen map D');
        return () =>
          send(
            owner,
            'POST',
            '/api/wayfinding/apps',
            wayfindingAppBody(map, { name: 'Wayfinding app C' }),
          );
      },
    ],
    [
      'PATCH /api/wayfinding/apps/:id',
      'a Wayfinding app edited while a published screen shows something else',
      async () => {
        await publishedDisplay('Screen beside an edited Wayfinding app');
        const map = await publishedWayfindingMap(owner, 'Screen map E');
        const made = await createWayfindingApp(owner, map, { name: 'Wayfinding app D' });
        return () =>
          send(owner, 'PATCH', `/api/wayfinding/apps/${made.id}`, {
            name: 'Wayfinding app D renamed',
            hereRef: 'desk',
          });
      },
    ],
    [
      'DELETE /api/wayfinding/apps/:id',
      'a Wayfinding app deleted while a published screen shows something else',
      async () => {
        await publishedDisplay('Screen beside a deleted Wayfinding app');
        const map = await publishedWayfindingMap(owner, 'Screen map F');
        const made = await createWayfindingApp(owner, map, { name: 'Wayfinding app E' });
        return () => send(owner, 'DELETE', `/api/wayfinding/apps/${made.id}`);
      },
    ],
    [
      'PUT /api/schedules/:id',
      'the schedule a published screen follows, edited (TST-4)',
      async () => {
        const loop = await createPlaylist(owner, 'Scheduled loop', [
          imageItem((await readyImage(t, owner)).id),
        ]);
        const schedule = await createSchedule(owner, 'Published hours', loop);
        await pushedDisplay('Screen of edited hours', (id) =>
          assignSchedule(owner, id, schedule.id),
        );
        return () =>
          send(owner, 'PUT', `/api/schedules/${schedule.id}`, {
            name: 'Published hours, edited',
            defaultPlaylistId: loop,
            events: [],
            expectedUpdatedAt: schedule.updatedAt,
          });
      },
      'published',
    ],
    [
      'DELETE /api/schedules/:id',
      'the schedule a published screen follows, taken off it and deleted (TST-4)',
      async () => {
        const loop = await createPlaylist(owner, 'Deleted hours loop', [
          imageItem((await readyImage(t, owner)).id),
        ]);
        const schedule = await createSchedule(owner, 'Deleted published hours', loop);
        const display = await pushedDisplay('Screen of deleted hours', (id) =>
          assignSchedule(owner, id, schedule.id),
        );
        await assignSchedule(owner, display.id, null);
        return () => send(owner, 'DELETE', `/api/schedules/${schedule.id}`);
      },
      'published',
    ],
    [
      'PUT /api/layouts/:id',
      'the layout a published screen shows, edited (TST-4)',
      async () => {
        const image = imageItem((await readyImage(t, owner)).id);
        const [main, band] = [
          await createPlaylist(owner, 'Layout main', [image]),
          await createPlaylist(owner, 'Layout band', [image]),
        ];
        const layout = await createLayout(owner, 'Published layout', layoutZones(main, band));
        await pushedDisplay('Screen of an edited layout', (id) =>
          assignLayout(owner, id, layout.id),
        );
        return () =>
          send(owner, 'PUT', `/api/layouts/${layout.id}`, {
            name: 'Published layout, edited',
            zones: layoutZones(main, band, 20),
            expectedUpdatedAt: layout.updatedAt,
          });
      },
      'published',
    ],
    [
      'DELETE /api/layouts/:id',
      'the layout a published screen shows, taken off it and deleted (TST-4)',
      async () => {
        const image = imageItem((await readyImage(t, owner)).id);
        const [main, band] = [
          await createPlaylist(owner, 'Deleted layout main', [image]),
          await createPlaylist(owner, 'Deleted layout band', [image]),
        ];
        const layout = await createLayout(
          owner,
          'Deleted published layout',
          layoutZones(main, band),
        );
        const display = await pushedDisplay('Screen of a deleted layout', (id) =>
          assignLayout(owner, id, layout.id),
        );
        await assignLayout(owner, display.id, null);
        return () => send(owner, 'DELETE', `/api/layouts/${layout.id}`);
      },
      'published',
    ],
    [
      'DELETE /api/displays/:id',
      'a published screen deleted: its pointer stays with its row',
      async () => {
        const display = await publishedDisplay('Deleted published screen');
        return () => send(owner, 'DELETE', `/api/displays/${display.id}`);
      },
      'published',
    ],
    [
      'POST /api/displays/:id/claim',
      'a new player claimed for a published screen, which revokes the old one',
      async () => {
        const display = await publishedDisplay('Reclaimed screen');
        const pairing = await newPairing();
        return () =>
          send(owner, 'POST', `/api/displays/${display.id}/claim`, { code: pairing.code });
      },
      'published',
    ],
    [
      'POST /api/displays/:id/revoke-player',
      'the player of a published screen revoked',
      async () => {
        const display = await publishedDisplay('Revoked published screen');
        return () => send(owner, 'POST', `/api/displays/${display.id}/revoke-player`);
      },
      'published',
    ],
    [
      'PATCH /api/displays/:id/sound',
      'the sound of a published screen turned on',
      async () => {
        const display = await publishedDisplay('Published screen with sound');
        return () => send(owner, 'PATCH', `/api/displays/${display.id}/sound`, { muted: false });
      },
      'published',
    ],
    [
      'POST /api/displays/:id/mute',
      'a published screen muted',
      async () => {
        const display = await publishedDisplay('Muted published screen');
        const on = await send(owner, 'PATCH', `/api/displays/${display.id}/sound`, {
          muted: false,
        });
        expect(on.status).toBe(200);
        return () => send(owner, 'POST', `/api/displays/${display.id}/mute`);
      },
      'published',
    ],
    [
      'GET /player/pairing/:id',
      'a new player of a published screen collects its credential',
      async () => {
        const { pairing } = await publishedAndClaimed('Re-paired screen');
        return () =>
          fetch(`${t.url}/player/pairing/${pairing.pairingId}`, {
            headers: { authorization: `Bearer ${pairing.pollingToken}` },
          });
      },
      'published',
    ],
    [
      'DELETE /player/registration',
      'the player of a published screen gives up its credential',
      async () => {
        const display = await publishedDisplay('Reset published screen');
        return () => asPlayer(display.player, 'DELETE', '/player/registration');
      },
      'published',
    ],
    [
      'POST /player/heartbeat',
      'a published screen reports that it plays its publication',
      async () => {
        const display = await publishedDisplay('Playing screen');
        return () =>
          asPlayer(display.player, 'POST', '/player/heartbeat', {
            schemaVersion: 1,
            seq: 1,
            sentAt: new Date().toISOString(),
            displayId: display.id,
            downloadedPublicationId: display.publicationId,
            activePublicationId: display.publicationId,
            activeItemIndex: 0,
            playerState: 'playing',
            staging: null,
            errors: [],
            player: { version: 'integration-test', storagePersisted: null, online: true },
          });
      },
      'published',
    ],
  ];

  it('sends every route that changes state and every player route', () => {
    const routes = registeredRoutes(t.app);
    const sent = new Set([...Object.keys(TABLE), ...MORE.map(([route]) => route)]);
    const gaps = routes
      .filter((route) => !sent.has(route))
      .filter((route) => changesState(route) || route.includes(` ${PLAYER_PREFIX}/`))
      .map(
        (route) =>
          `${route} is sent by no desired-pointer case: give it a row in TABLE if it changes state, or a request in MORE of ${PLACE}. A route that only reads says so in its audit statement (read(...) or noAudit('read_only')), and runs on a READ ONLY transaction, which cannot move the pointer`,
      );
    expect(gaps).toEqual([]);
  });

  it('sends every route that acts on one screen, or edits or deletes what a screen shows, with a published screen in place (TST-4)', () => {
    const published = new Set([
      ...PUBLISHED_IN_TABLE,
      ...MORE.filter(([, , , on]) => on === 'published').map(([route]) => route),
    ]);
    const gaps = registeredRoutes(t.app)
      .filter(
        (route) =>
          (actsOnOneScreen(route) || changesPublishedContent(route)) && !published.has(route),
      )
      .filter((route) => changesState(route) || route.includes(` ${PLAYER_PREFIX}/`))
      .map((route) =>
        actsOnOneScreen(route)
          ? `${route} acts on one screen but is never sent to a published one, so a write that clears or moves its pointer would not show: add a request in MORE of ${PLACE} that sends it to a publishedDisplay(...), marked 'published'`
          : `${route} changes content a screen can show but is never sent while a published screen shows it, so a write that moved or cleared that screen's pointer would not show: add a request in MORE of ${PLACE} that edits the content of a publishedDisplay(...) or pushedDisplay(...), marked 'published'`,
      );
    expect(gaps).toEqual([]);
  });

  const cases: readonly Case[] = [
    ...Object.entries(TABLE).map(([route, entry]): Case => [
      route,
      'the request of its commit-outcome row',
      async () => {
        if (!isRow(entry)) return entry.send;
        const scenario = await entry.arrange();
        await scenario.prepare?.();
        return () => scenario.send();
      },
    ]),
    ...MORE,
  ];
  for (const [route, what, arrange] of cases) {
    it(`${route}: ${what}`, async () => {
      const request = await arrange();
      const before = await snapshot();
      const response = await request();
      const after = await snapshot();
      // A request that succeeded: one that changed nothing would prove nothing.
      expect(response.status, `${route} must succeed here`).toBe(successOf(route));
      const { problems, moved } = compare(route, before, after);
      expect(problems).toEqual([]);
      expect(
        moved.length > 0,
        MOVES.has(route)
          ? `${route} inserts a publication, so it moves the pointer of the display it targets`
          : `${route} moved a pointer, which only publish and push do today: if it now inserts a publication on purpose, add it to MOVES in ${PLACE}`,
      ).toBe(MOVES.has(route));
    });
  }
});

describe('a sign-in that fails on the server sends the browser to the sign-in page (CMS-40)', () => {
  // The login route stores its state with one autocommit pool.query, which the fault harness
  // (it wraps the clients of connect()) does not see: this app's pool refuses that one
  // statement itself, with a database error, once armed.
  let refuseLoginState = false;
  let refusing: TestApp;
  const madeUp = (): Error =>
    Object.assign(new pg.DatabaseError('a refusal the test made up', 0, 'error'), {
      code: '23001',
    });
  beforeAll(async () => {
    refusing = await startTestApp({}, 1000, {
      identityProvider: provider,
      logger: logs.logger,
      wrapPool: (pool) =>
        new Proxy(pool, {
          get(target, key) {
            const value: unknown = Reflect.get(target, key);
            if (key === 'query') {
              return (text: unknown, values?: unknown) => {
                const sql = typeof text === 'string' ? text : '';
                if (refuseLoginState && sql.includes('sec.login_state_put')) {
                  refuseLoginState = false;
                  return Promise.reject(madeUp());
                }
                return (target.query as (t: unknown, v?: unknown) => unknown)(text, values);
              };
            }
            return typeof value === 'function'
              ? (value as (...args: unknown[]) => unknown).bind(target)
              : value;
          },
        }),
    });
  });
  afterAll(async () => {
    await refusing.close();
  });

  it('GET /api/auth/login: the login state cannot be stored, so a redirect with server_error; the session cookie is left alone', async () => {
    const from = logs.lines.length;
    refuseLoginState = true;
    const response = await fetch(`${refusing.url}/api/auth/login`, {
      redirect: 'manual',
      headers: { cookie: `${refusing.config.sessionCookieName}=a-session-the-browser-holds` },
    });
    expect(refuseLoginState).toBe(false);
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(`${PORTAL_ORIGIN}/?authError=server_error`);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(setCookie(response, refusing.config.sessionCookieName)).toBeNull();
    expect(setCookie(response, refusing.config.loginCookieName)).toBeNull();
    // The log names the error by its SQLSTATE, never by its text.
    const logged = logs.lines
      .slice(from)
      .filter((line) => line.msg === 'sign-in ended by a server error');
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ level: 50, pgCode: '23001' });
    expect(JSON.stringify(logged[0])).not.toContain('a refusal the test made up');
  });

  it('GET /api/auth/login: a returnTo that is not a local path still answers 400, not the sign-in page', async () => {
    const response = await fetch(
      `${refusing.url}/api/auth/login?returnTo=${encodeURIComponent('//evil.example/')}`,
      { redirect: 'manual' },
    );
    await expectError(response, 'validation_failed');
  });
});
