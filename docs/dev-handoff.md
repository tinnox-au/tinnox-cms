# Developer handoff: foundation of prototype M0

> Updated 2026-11-14 by the integration step: the stubs in section 7 are now full applications, and the run, test and reset instructions live in the README ("Run the prototype"). Validation results: `docs/prototype-validation.md`.

Written 2026-11-14 by the foundation step. Read `docs/first-prototype-agent-prompt.md` and `docs/prototype-m0.md` first; this page says what already exists and how to use it. No secret value appears here; secrets live in gitignored files.

## 1. Commands

Run everything from the repository root. You should not need `npm install`; `node_modules` and `package-lock.json` are complete.

| Command | What it does |
|---|---|
| `npm run setup` | Writes `.env`, `infra/.generated/tinnox-dev-realm.json`, `infra/.generated/dev-credentials.json`. Idempotent. `-- --quiet` hides the sign-in details, `-- --force` regenerates every secret. |
| `npm run infra:up` | Builds the media-worker image if needed, starts PostgreSQL, Keycloak and the worker, and waits until all three are healthy. |
| `npm run infra:down` / `npm run infra:logs` | Stops the containers (data kept) / shows recent logs. |
| `npm run db:migrate` | Applies `db/migrations` as `tinnox_migrator`. `-- --test` targets `tinnox_test`. It also checks the schema invariants, also with nothing pending, and exits 1 on a database changed outside the migrations; the repair is in operations checklist section 8. |
| `npm run db:seed` | Creates "TINNOX Internal", site "Melbourne Workshop" (Australia/Melbourne) and one member per role: the operator (Owner, "Dev Owner"), `org-admin` (Admin), `editor` and `viewer`. `-- --second-org` also creates "Isolation Test Organisation" with the second test user as its Owner ("Second Owner"). Each organisation also gets one licence, until 30 June 2036 (1,000 screens for the first, 100 for the second), written by the audited `licence-grant` code with its `org.licence_grant` audit row; each licence has one licence contact, `licence.contact@example.com` for the first and `licence.contact.second@example.com` for the second, unconfirmed, set by the `licence-contact` code with its `org.licence_contact_set` audit row (only when the organisation has none, so a re-seed keeps a contact set by hand; a database seeded before contacts existed gets them on the next run); a second run answers "already written", and leaves a licence ended since with `licence-end` as it is. The licences start at the database's `now()` and the API judges by its host's clock, so when the database's clock runs ahead (a Docker VM after the machine sleeps), writes made right after seeding answer `409 licence_required` as a try-out until the host's clock catches up: wait a moment, or check the Docker VM's clock against the host's. |
| `npm run verify:oidc` | Signs the test operator in to Keycloak over HTTP (PKCE, password, TOTP) and exchanges the code; checks `auth_time`, a forced re-authentication (`prompt=login`) and the provisioning reader (`view-users` only). Takes a user key (`operator`, `secondOrgOperator`, `admin`, `editor`, `viewer`). Prints no secret. |
| `npm run dev` | Runs `dev` in `@tinnox/api`, `@tinnox/portal`, `@tinnox/player-web` together. |
| `npm run typecheck` / `npm run lint` / `npm run format` / `npm run format:check` | Type check every workspace plus `scripts/`; ESLint, in two runs that together lint every file once: `apps/portal` with `packages`, then everything else (each with a 6 GB heap: one run over all of it needs more than that, the two about 4 and 4.5 GB); Prettier. |
| `npm test` | Unit tests (vitest projects `unit`, then `process`: the tests that start processes, one file at a time). |
| `npm run test:integration` | Integration tests against PostgreSQL. Rebuilds database `tinnox_test` first. |
| `npm run test:e2e` | Playwright suite in `tests/e2e` (rebuilds database `tinnox_e2e_test`, builds and starts portal, player and API itself; evidence to `tests/.run/evidence` unless `E2E_EVIDENCE_DIR` is set). |
| `npm run build` | `vite build` for portal and player. The API and worker run from TypeScript source. |
| `npm run audit` | `scripts/audit.ts`: `npm audit`, failing on high or critical advisories apart from the dated development-only exceptions in `scripts/audit-exceptions.json` (operations checklist section 6). |
| `npm run scan:secrets` | gitleaks (container, no network) over git history and all non-ignored files. |
| `npm run reset -- --yes` | Deletes the database volume, the Keycloak container and `./data`. Keeps `.env`. Run `npm run setup -- --quiet` afterwards: it recreates `./data/jobs`, without which the media worker stays unhealthy. |
| `npm run otp` | Prints the current TOTP code of the development operator (`-- --show-password`; `-- --as <user>` for another development user: `operator`, `second`, `admin`, `editor` or `viewer`; `-- --second` as before). |
| `npm run provision` | TINNOX's membership provisioning (`scripts/provision-member.ts`; `-- --help` lists the commands). Runs as `tinnox_migrator` from a controlled host, with the provisioning reader; see operations checklist section 7. |
| `npm run fixtures` | Writes synthetic sample media to `apps/api/test-fixtures/out/`. |
| `npm run backup:verify` | Backup and restore exercise (API must be stopped). |
| `npm run start:built` | Like `dev`, but with production builds of portal and player (service worker active). |

Fresh machine: `npm ci && npm run setup && npm run infra:up && npm run db:migrate && npm run db:seed`.

To add or change a dependency use `npx npm@11.21.2 install <pkg>@<exact version> -w <workspace>`. The host's npm 10.9.2 crashes on `npm install` (a resolver bug triggered by vitest's optional peers); `npm ci` is fine with npm 10. A refresh of `package-lock.json` that only follows edited manifests may be written with the host's npm 10.9.2 (`npm install --package-lock-only`), as was done on 2026-11-22; the committed lockfile carries 32 `"peer": true` flags that npm 11.21.2 drops (found on 2026-11-22), so the first lockfile write with npm 11 should drop them in a commit of its own.

## 2. Current state of this machine

- PostgreSQL 17 is running on **127.0.0.1:54330**, not 54329: another project already listens on 54329, so setup chose the next port. Always take the port from `.env` (`POSTGRES_HOST_PORT`, `DATABASE_URL`).
- Keycloak 26.8.2 is running on 127.0.0.1:8080 with realm `tinnox-dev` imported.
- Database `tinnox` is migrated and seeded with both organisations. Database `tinnox_test` is rebuilt by every integration run.
- Chromium for Playwright 1.65.1 (build 1255) is installed in `~/Library/Caches/ms-playwright`.

## 3. Code conventions that the tooling enforces

- ES modules, TypeScript 6 strict, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `erasableSyntaxOnly` (no enums, no constructor parameter properties, no namespaces).
- **Relative imports carry the `.ts` extension** (`import { x } from './x.ts'`). Workspace packages are imported by name (`@tinnox/contracts`); their `exports` point at `src/index.ts`, so there is no build step and tsx, Vite and vitest all resolve them. Nothing is emitted (`noEmit`).
- Server-side workspaces extend `tsconfig.base.json` (NodeNext). Portal and player extend `tsconfig.web.json` (Bundler resolution, DOM libs).
- ESLint uses type-aware rules. The repository's own rules are in `scripts/eslint-rules/`, in TypeScript: one file per rule, built with `createRule`, with `RuleTester` cases beside it; `index.test.ts` there fails when a rule has no test or no block of `eslint.config.js` turns it on. Floating promises are errors. In portal and player, `localStorage`, `sessionStorage`, `innerHTML`, `document.write` and `dangerouslySetInnerHTML` are errors. `packages/domain` may import only `@tinnox/contracts`.
- Unit tests: `apps/*/src/**/*.test.ts`, `packages/*/src/**/*.test.ts`, `packages/*/test/**/*.test.ts`. Integration tests: `tests/integration/**/*.test.ts` and `packages/*/test/**/*.integration.test.ts`; they run one file at a time.
- Loopback (EAX-08, `isLoopbackAddress` in `packages/contracts/src/loopback.ts`): the one rule for "this host is this machine" accepts only the literal `127.0.0.1` and `::1` (in any spelling of the groups, bare or in URL brackets). A name is never loopback by that rule, and neither is another `127.x` address or a `::1` with a zone id. Since step 22 of the poteto adoption plan this holds for the mail relay's `requireTLS` exemption (`apps/api/src/mail.ts`), for the end-to-end stack (`scripts/lib/loopback-targets.ts`: `localhost` only after it resolves to loopback, and `127.0.0.2` or `127.9.9.9` is refused), and for `isLoopback` in `apps/api/src/config.ts`. That one also accepts the name `localhost` outside production, for an http origin and for an http OIDC issuer (`allowInsecureRequests`), because the development issuer is `http://localhost:8080` and `.env.example` writes `localhost`; production refuses http whatever the host. `*.localhost` names (such as `http://portal.localhost:5173`) were accepted before step 22 and now fail start-up outside production.
- Node: engines `>=22.18` (raised from 22.13 on 2026-11-23: `eslint.config.js` loads the repository's own lint rules from `scripts/eslint-rules/*.ts`, and Node runs TypeScript files without a flag from 22.18; ESLint 10 itself needs `^22.13.0`). `engines` is advice only (`.npmrc` sets no `engine-strict`), so `eslint.config.js` checks `process.features.typescript` before it loads the rules and stops with a message that says what to do; `NODE_OPTIONS=--no-experimental-strip-types` stops it the same way. An editor's ESLint extension that runs the config on its own, older Node shows that message in place of lint results: point the extension at the Node of `.nvmrc` (in VS Code, the `eslint.runtime` setting). No editor was tried. The host has Node 23.10, which eslint 10 and vitest 5 do not list as supported (they warn at install); both were run on it without problems, and on it every lint run prints one `ExperimentalWarning` line for type stripping, which is not a lint warning. CI runs on Node 22 (v22.23.4 in run 43835309136, control matrix B12).

## 4. Environment variables (`.env`, documented in `.env.example`)

`NODE_ENV`, `LOG_LEVEL`, `POSTGRES_HOST_PORT`, `POSTGRES_SUPERUSER_PASSWORD`, `TINNOX_MIGRATOR_PASSWORD`, `TINNOX_APP_PASSWORD`, `DATABASE_URL`, `DATABASE_MIGRATOR_URL`, `TEST_DATABASE_URL`, `TEST_DATABASE_MIGRATOR_URL`, `API_HOST`, `API_PORT`, `API_PUBLIC_ORIGIN`, `PORTAL_ORIGIN`, `PLAYER_ORIGIN`, optional `PLAYER_DEVICE_ORIGIN` (the Linux device player's loopback origin, exactly `http://127.0.0.1:<port>`), `SESSION_SECRET`, `SESSION_TTL_SECONDS`, `SESSION_IDLE_TIMEOUT_SECONDS`, `MEDIA_URL_HMAC_SECRET`, `PAIRING_CLIENT_KEY_SECRET`, `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_REDIRECT_URI`, `OIDC_POST_LOGOUT_REDIRECT_URI`, `KC_BOOTSTRAP_ADMIN_USERNAME`, `KC_BOOTSTRAP_ADMIN_PASSWORD`, `DEV_OPERATOR_OIDC_SUB`, `DEV_SECOND_ORG_OIDC_SUB`, `DEV_ADMIN_OIDC_SUB`, `DEV_EDITOR_OIDC_SUB`, `DEV_VIEWER_OIDC_SUB`, `PROVISION_IDP_CLIENT_ID`, `PROVISION_IDP_CLIENT_SECRET` (and optional `PROVISION_IDP_ISSUER`; read only by `scripts/provision-member.ts`, never set for the API, compose or the worker outside development), `MEDIA_ROOT`, `MEDIA_JOBS_DIR`, and optional `LIMIT_*` overrides (names in `LIMIT_ENV_VARS`).

The API's `dev`, `start` and `alerts:once` scripts pass no `--env-file`. The entry points read the root `.env` themselves and take from it only the names the API reads (`RUNTIME_ENV_NAMES` in `apps/api/src/config.ts`: the keys of `EnvSchema` and the `LIMIT_*` names); a variable set in the shell wins, even when empty. The migrator, superuser, Keycloak-administrator and `PROVISION_*` variables of the same file never enter the process, and `loadConfig` refuses to start in every mode when one of them is in the process environment (so do not export `.env` into the shell that starts the API). `MEDIA_ROOT` and `MEDIA_JOBS_DIR` are relative to the repository root; resolve them against it, not against `apps/api`.

**Every generated secret starts with `dev-`.** D19: when `NODE_ENV=production` the API must refuse to start if any secret starts with `dev-`, if the issuer or an origin is `http://`, or if the issuer ends in `/realms/tinnox-dev`.

## 5. Database

### Connection strings by role

| Variable | Role | Database | Use |
|---|---|---|---|
| `DATABASE_URL` | `tinnox_app` | `tinnox` | The running API. Nothing else. |
| `DATABASE_MIGRATOR_URL` | `tinnox_migrator` | `tinnox` | Offline tools only: `db:migrate`, `db:seed` and `npm run provision` (from a controlled host), each through `connectMigrator` (`@tinnox/db/migrate`); the e2e setup also reads it to build its own database. |
| `TEST_DATABASE_URL` | `tinnox_app` | `tinnox_test` | Integration tests, acting as the application. |
| `TEST_DATABASE_MIGRATOR_URL` | `tinnox_migrator` | `tinnox_test` | Integration tests, arranging data. |

Form: `postgres://<role>:<password>@127.0.0.1:<POSTGRES_HOST_PORT>/<database>`.

Roles: `tinnox_migrator` owns the schema. `tinnox_app` is `NOSUPERUSER NOBYPASSRLS`, owns nothing, has a 15 s statement timeout. `tinnox_definer` cannot log in, has `BYPASSRLS`, and owns only the functions in schema `sec`. Both API entry points (`main.ts`, `alerts-once.ts`) call `assertConnectionRole(DATABASE_URL, 'tinnox_app')` on the configuration and then `await assertRuntimeRole(db)` on the `Database` of `createDatabase`, which reads the session and the role from the catalogue (not superuser, no `BYPASSRLS`, `REPLICATION`, `CREATEROLE` or `CREATEDB`, a member of no role, owning nothing) and makes them exit non-zero before they listen or run. The same call needs the database to answer within the pool's 5 s connect timeout, so a database that is down at start-up is an exit 1, not a degraded start (operations checklist section 8). The pool behind it (`createPool`, which `@tinnox/db` does not export) also refuses, on every new connection, a session that does not log in and act as `tinnox_app`.

### Tenant context: `@tinnox/db`

```ts
createDatabase(options: { connectionString: string; applicationName?: string; max?: number; statementTimeoutMs?: number }): Database
interface Database { end(): Promise<void> }   // marked; the API's AppContext.db: no query(), no connect()
readOrg<T>(db: Database, orgId: OrgId, fn: (tx: OrgReadTx) => Promise<T>): Promise<T>   // BEGIN READ ONLY
changeOrg<T, G>(db: Database, orgId: OrgId, permit: WritePermit<G>, fn: (tx: OrgTx, granted: G) => Promise<Change<T>>): Promise<T>
changePreOrg<T>(db: Database, statement: AuditStatement, fn: (tx: PreOrgTx, enterOrg: (orgId: OrgId) => Promise<OrgTx>) => Promise<Change<T>>): Promise<T>
interface Change<T> { value: T; audit: Audit }   // the change returns its audit events; changeOrg and changePreOrg write them before COMMIT
poolAsTx(db: Database): Autocommit    // single-statement sec.* lookups; each statement commits on its own
type OrgId = string & { /* marked */ }  // an organisation the database named; only the sec.* lookups return one
interface Autocommit { query<R>(text: string, values?: readonly unknown[]): Promise<QueryResult<R>> }
interface OrgReadTx extends Autocommit {}  // marked; the READ ONLY transaction of readOrg
interface OrgTx extends OrgReadTx {}    // marked; a transaction with the organisation set: takes your statements
interface PreOrgTx {}                   // marked; a transaction before the organisation is known: no query()
type Tx = OrgTx | PreOrgTx
assertConnectionRole(connectionString: string, expectedRole: string): void
assertRuntimeRole(db: Database): Promise<void>   // rejects with RuntimeRoleError, problems listed
ping(db: Database): Promise<void>                // the liveness probe of /readyz
withSessionLock(db: Database, lock: SessionLock, work: (signal: AbortSignal) => Promise<T>): Promise<{ held: false } | { held: true; value: T }>   // try-lock; the signal aborts when the lock's connection is lost
sql`...`, sqlParameter(position), joinSql(parts, separator): SqlFragment   // fixed SQL text put together at run time
sha256(value: string | Uint8Array): Buffer
```

The package has three entries. `@tinnox/db` is the runtime API above. `@tinnox/db/migrate` holds what only an offline tool that connects as `tinnox_migrator` may use: `connectMigrator`, `MigratorPool` (also its own `Database`, which a tool passes to `changePreOrg`), `runMigrations`, `resetTestDatabase`, `asDefiner(pool, tx, work)`, the one place that switches to `tinnox_definer` (provisioning's reads across organisations: `work` sends them on the handle it is given, and a row it reads has its `org_id` typed `OrgId`), and `newOrgId()`, for an organisation that is being created (org-create and the seed only; lint refuses it in every other script). `@tinnox/db/testing` holds what only tests may use (`createPool` and `databaseOn(pool)`, for a pool of the test's own and its `Database`, `inTx`, `testOrgId` to name a test's organisation, `withNoOrgSet` to send a statement where no organisation is set, the openers `withOrg`, `withoutOrg` and `withResolvedOrg`, and the audit writers `auditScoped` and `auditUnscoped`; `changeOrg` runs on `withOrg`, `changePreOrg` on `withResolvedOrg`, and both write a change's events with the audit writers). Lint refuses the migrator entry in the API's source and the testing entry in every file that is not a test.

Lint also holds how the API and the scripts reach the database (`eslint.config.js`; `scripts/lib/db-access-lint.test.ts` runs each rule against fixture text):

- `tinnox/no-query-off-transaction`: `query()` is called only on an `OrgTx` or `OrgReadTx` (or, in an offline tool, on the handle `asDefiner` gives its work). A statement on the pool, a pooled client or a `poolAsTx` handle is an error; use `readOrg` for a read, `changeAsOperator` (`apps/api/src/auth/permissions.ts`) for an operator change, a typed `sec.*` wrapper, or `ping(ctx.db)`. No statement is excepted (`QUERY_OFF_TRANSACTION` is empty since step 22): the alert check takes its session lock through `withSessionLock`, and lint refuses session advisory-lock SQL outside `packages/db/src`.
- `sec.*` SQL is written only in `packages/db/src/sec.ts`; add a wrapper there.
- `poolAsTx` may be imported only by the files of `UNSCOPED_HELPER_FILES`, each with its reason.
- Nothing makes an `OrgId` or a transaction handle by a cast, a type predicate or a type argument of a call such as the row type of `query()` (`NO_ORG_ID_FORGERY`, `NO_TX_CAST`); `packages/db/src/org-id.ts` is the one file that makes an `OrgId`.
- `tinnox/sql-fragments`: the statement given to `query()` is a literal or a template that interpolates only an UPPER_CASE module constant or a `SqlFragment`. Everything else is a parameter (`$1`). A statement sent with `{ prepared: true }` as the third argument, for fixed text that runs often, keeps its plan on every connection (`packages/db/src/prepared.ts`), so its text may interpolate module constants only.
- Outside tests, `SET ROLE` text in TypeScript exists only in `asDefiner` (`packages/db/src/definer.ts`); the incident SQL scripts (`scripts/revoke-*-sessions.sql`) carry their own.
- `tinnox/no-raw-audit-insert`: a change returns its audit events as `{ value, audit }` and `changeOrg` or `changePreOrg` writes them, never a statement that inserts into `audit_event` itself. The set-based invite expiry of provisioning is the one listed exception (`RAW_AUDIT_INSERTS`). Its change returns `auditedInSql(result, action)` (`@tinnox/db/migrate`) in place of its events, and `changePreOrg` refuses that when the statement inserted no row.

`changeOrg` (built on `withOrg`, which tests use) and `readOrg` (on the same opener as `withOrg`, `packages/db/src/tx.ts`) do `BEGIN` (`BEGIN READ ONLY` for `readOrg`), `SELECT set_config('app.org_id', $1, true)`, run `fn` on that one connection, then `COMMIT` (or `ROLLBACK` when `fn` throws). `orgId` is an `OrgId`: the type checker takes only what a verified session or device lookup (or another lookup of `packages/db/src/sec.ts`) returned, so a string from the request does not compile there; the value is still checked to be a lower-case UUID. Outside them every tenant table is empty to the application, and the handle of `withoutOrg` and of `withResolvedOrg` (a `PreOrgTx`) has no `query()` at all: it goes to the `sec.*` wrappers, and `enterOrg(orgId)` returns the `OrgTx` for the tenant statements of the same transaction. The `tx` handle works only until `fn` returns or throws: a `query` on it afterwards rejects and sends nothing, so await every query inside `fn`. `withOrg`, `withoutOrg`, `withResolvedOrg` and a `poolAsTx` statement reject when called while a transaction is open on the same asynchronous path, in `fn` or in a helper it calls: a second transaction takes another connection and commits on its own, so pass the outer `tx` to the helper instead (lint reports the cases it can read as `tinnox/no-nested-transaction`). A test that plays a second writer starts that writer's transaction from the test body, not from inside the first transaction. pg returns `bigint` columns (`audit_event.id`, `media.bytes`, `last_seq`) as strings.

Inside `changeOrg` write `org_id` explicitly or use `app_org_id()`: `INSERT INTO playlist (org_id, name) VALUES (app_org_id(), $1)`.

Two things are checked when the code runs, not when it compiles (since steps 19 and 20 of the poteto adoption plan; unverified pending runtime for any path the integration suite does not run). The audit a route states in `ROUTE_PERMISSIONS` or `OTHER_ROUTE_AUDIT` (`apps/api/src/route-audit.ts`) is held against what the change records: a mismatch rolls the transaction back and the route answers 500 where it once answered 2xx. And a tenant read runs in `readOrg`, `BEGIN READ ONLY`: a read path that writes or takes a lock fails with SQLSTATE 25006 and answers 500.

### Lookups before the organisation is known (schema `sec`, wrappers in `@tinnox/db`)

The wrappers that change data and the two audit writers take a transaction handle, so the change and its audit row commit together, and each names the kind it needs: `sessionCreate`, `sessionRevoke`, `pairingCreate`, `pairingPoll`, `pairingComplete` and `auditUnscoped` take a `PreOrgTx` (inside `changePreOrg`, or `withoutOrg` or `withResolvedOrg` in a test); `pairingClaim`, `pairingCancelClaims`, `sessionRevokeMembership`, `auditScoped`, `lockOrgMembership` and `membershipForCheck` take an `OrgTx` (inside `changeOrg` or `withOrg`, or after `enterOrg`). The other kind of handle, a pool, the `Database`, or the handle of `poolAsTx(db)`, is a type error there. The lookups, the login state and the purges take any handle, so `poolAsTx(ctx.db)` or a transaction of either kind will do. A lookup that resolves a credential, a job or a confirmation link returns its organisation as an `OrgId` (`membershipByOidcSub`, which takes whatever subject the caller names, returns a plain string). Two functions take the database and write in a statement of their own: `auditStandalone(db, event)`, for a refused or failed sign-in and a rejected device credential only (its event type has no `success`), and `sessionRevokeUnaudited(db, idHash)`, for the sign-out fallback only. Called while a transaction is open, both are refused like any second transaction, and the message names what to do on the outer transaction instead: return the event from the outer change, and `sessionRevoke`. Nothing casts to a transaction handle (lint refuses it); a test opens a transaction with `withoutOrg`, or `inTx` from `@tinnox/db/testing`.

```ts
membershipByOidcSub(tx, oidcSub): Promise<{ membershipId, orgId, role, orgName } | null>
loginStatePut(tx, { stateHash, codeVerifier, nonce, returnTo, ttlSeconds }): Promise<void>      // ttl 30..900
loginStateTake(tx, stateHash): Promise<{ codeVerifier, nonce, returnTo } | null>               // one-time
sessionCreate(tx, { idHash, oidcSub, csrfToken, ttlSeconds, idToken }): Promise<{ membershipId, orgId, role, expiresAt } | null>
sessionByIdHash(tx, idHash, idleTimeoutSeconds): Promise<{ membershipId, orgId, oidcSub, role, orgName, csrfToken, createdAt, expiresAt } | null>
sessionRevoke(tx, idHash): Promise<{ membershipId, orgId, idToken } | null>
sessionPurgeExpired(tx): Promise<number>
pairingCreate(tx, { code, pollingTokenHash, clientKey, ttlSeconds, maxSessionsPerClient, windowSeconds })
  : Promise<{ outcome: 'created', pairingId, expiresAt } | { outcome: 'rate_limited' } | { outcome: 'code_collision' }>
pairingPoll(tx, { pairingId, pollingTokenHash, maxWrongAttempts })
  : Promise<{ outcome: 'pending' | 'claimed' | 'completed' | 'expired' | 'locked' | 'not_found' | 'wrong_token', expiresAt }>
pairingClaim(tx /* changeOrg */, { code, displayId, membershipId, maxFailures, windowSeconds })
  : Promise<{ outcome: 'claimed', pairingId, replacedRegistrationId } | { outcome: 'invalid_code' | 'display_not_found' | 'rate_limited' }>
pairingComplete(tx, { pairingId, pollingTokenHash, deviceTokenHash })
  : Promise<{ outcome: 'completed', registrationId, orgId, displayId } | { outcome: 'not_claimable' }>
pairingPurge(tx, olderThanSeconds): Promise<number>
deviceByTokenHash(tx, tokenHash): Promise<{ registrationId, orgId, displayId } | null>         // null when revoked
auditScoped(tx /* changeOrg */, event): Promise<void>                                             // @tinnox/db/testing only
auditUnscoped(tx, event): Promise<void>                                                         // org_id NULL; @tinnox/db/testing only
auditStandalone(db, event): Promise<void>                                                       // org_id NULL, refusals only
sessionRevokeUnaudited(db, idHash): Promise<{ idToken } | null>                                 // sign-out fallback only; null when no live session was left
```

Hashes are `sha256(rawValue)` Buffers. Raw session ids, polling tokens and device tokens are never stored.

An audit `event` is an `AuditInput`: its `action` is a member of `AUDIT_ACTIONS`, and the action fixes who the actor may be, the kind of object and the closed shape of `detail` (`AuditEventShapes` in `packages/contracts/src/audit.ts`, which `packages/db` imports as types only). To add an action: add it to `AUDIT_ACTIONS` and `AuditEventShapes`, give it its wording in `apps/portal/src/lib/activity.ts`, name it in the audit statement of the route that writes it (`write(rule, ...actions)` in `ROUTE_PERMISSIONS`, or `OTHER_ROUTE_AUDIT` in `apps/api/src/route-audit.ts`; the API refuses to start with a route that states nothing), and give it a case in `tests/integration/audit-failure.test.ts`. The type checker and the tests ask for each of these.

Pairing sequence the API should implement:

1. `POST /player/pairing`: generate a code (8 symbols from `PAIRING_CODE_ALPHABET`, CSPRNG) and a polling token (32 random bytes, base64url); call `pairingCreate` with `clientKey` = HMAC of the client address under `PAIRING_CLIENT_KEY_SECRET`. On `code_collision` generate a new code and retry.
2. `POST /api/displays/:id/claim`: inside `changeAsOperator`, call `pairingClaim` with the session's `membershipId`. It also revokes the display's current registration and returns its id for the audit record. Before it, the route finds the display (404), then refuses an organisation that is not active (`409 licence_required`) or whose screens in use, this display left out, fill its licences while this display uses none (`409 licence_limit_reached`, under the `screen_licence` lock of `withCountedLimit`, which a revocation, a delete and a player's reset also take; over the limit the message names both numbers), each with a `pairing.claim` denied row and no wrong-code attempt (`docs/licence-phase-1-build-spec.md` section 6.2).
3. `GET /player/pairing/:id` (polling token as `Authorization: Bearer`): call `pairingPoll`. On `claimed`, generate the device token, call `pairingComplete` with its hash and return the token in a `claimed` response. Map `completed` to the contract's `consumed`; map `expired` to `expired`; answer `locked`, `not_found` and `wrong_token` with the same 404 so they cannot be told apart.

The device token is delivered in exactly one response. If that response is lost, the player starts a new pairing.

### Tables and what `tinnox_app` may do

| Table | Privileges | Notes |
|---|---|---|
| `organization`, `site` | SELECT | Created by the seed or by TINNOX's `provision-member org-create`. |
| `membership` | SELECT, UPDATE of `role`, `display_name`, `removed_at`, `removed_by` (migration 0013) | Created only by the seed and `provision-member`. Never `INSERT`, `oidc_sub`, `org_id`, `first_signed_in_at` or `sessions_valid_after`; the last-owner and removal rules are a trigger (`membership_guard`). Sessions end through `sec.session_revoke_membership`. |
| `member_invite` | SELECT, INSERT, UPDATE of `status`, `closed_by` (migration 0013) | Invite requests. `tinnox_app` may only move `pending` to `cancelled`; TINNOX's script fulfils or expires them; name and e-mail are cleared when an invite closes (trigger `member_invite_guard`). |
| `display` | SELECT, INSERT, UPDATE of name, canvas, content rectangle, default fit | `route` and `org_id` cannot be updated. |
| `player_registration` | SELECT, UPDATE of `revoked_at`, `revoked_reason` | Created only by `pairingComplete`. Revocation is permanent (trigger). Reasons: `operator`, `replaced`, `player_reset`. One active row per display. |
| `media`, `playlist`, `playlist_item` | SELECT, INSERT, UPDATE, DELETE | `media.status = 'ready'` requires all inspection columns. `storage_key` must start with the row's `org_id`. Media referenced by a playlist item or a publication cannot be hard-deleted (foreign key); use `deleted_at`. |
| `publication`, `publication_asset` | SELECT, INSERT | Immutable for every role (triggers). `UNIQUE (org_id, display_id, idempotency_key)`. `manifest.publicationId` and `manifest.displayId` must equal the row. Insert one `publication_asset` row per manifest entry. |
| `display_delivery` | SELECT, INSERT, UPDATE | One row per display. Publication columns must reference a publication of the same display. |
| `heartbeat_log` | SELECT, INSERT, DELETE | Payload up to 16 KiB. |
| `audit_event` | SELECT, INSERT | No UPDATE for anyone (trigger). `action` must look like `noun.verb`. |
| `session`, `login_state`, `pairing_session`, `pairing_claim_failure` | none | Reached only through `sec.*`. |

Composite foreign keys `(id, org_id)` stop a row from referencing another organisation's row. A cross-organisation attempt surfaces as PostgreSQL error `42501` (policy) or `23503` (foreign key). `42501` answers 404 in the API's error handler (`apps/api/src/errors.ts`), never a message that confirms the other row exists. A `23503` is not mapped as a class: a route answers a named, registered constraint through `changeAsOperator(..., { constraints })` (`ConstraintAnswers`; the registry is `packages/db/src/constraints.ts`), and the answer it picks may be 404, 400 with details or 409, whichever says what the violation means. A constraint no route maps stays a 500, logged by its name. Work outside the database that follows a change (an e-mail, deleting bytes) runs on the outcome of `settle()` (`packages/db/src/outcome.ts`): an unconfirmed COMMIT answers 500 `commit_outcome_unknown` for a POST, PUT, PATCH or DELETE (`apps/api/src/errors.ts`), and nothing is sent or deleted.

Migration `0004_review_hardening.sql` (review fixes, 2026-11-14) adds the `publication_asset` insert guard, the audit time stamp trigger, `sec.heartbeat_log_purge` (wrapper `heartbeatLogPurge`) and a `sec.session_purge_expired` that also clears ended sessions' ID tokens, which made 17 `sec` functions; later migrations add more, and `packages/db/test/sec.integration.test.ts` pins how many there are. New migrations: add `db/migrations/000N_name.sql`; never edit an applied file (the runner compares SHA-256 and refuses). To change a `sec` function use `SET LOCAL ROLE tinnox_definer; CREATE OR REPLACE FUNCTION ...; RESET ROLE;`. A new table needs `ENABLE` and `FORCE ROW LEVEL SECURITY`, a `tenant_isolation` policy and explicit grants; migration 0001 ends with a check that fails if a table lacks forced row-level security.

## 6. Packages

### `@tinnox/contracts` (zod 4 schemas, inferred types, constants)

For every `XSchema` there is a type `X`.

- Identifiers and scalars: `UuidSchema`, `OrgIdSchema`, `SiteIdSchema`, `DisplayIdSchema`, `MediaIdSchema`, `PlaylistIdSchema`, `PlaylistItemIdSchema`, `PublicationIdSchema`, `RegistrationIdSchema`, `PairingSessionIdSchema`, `UtcTimestampSchema`, `Sha256HexSchema`, `IdParamSchema`, `NameSchema`.
- Canvas: `FitModeSchema`, `FIT_MODES`, `CanvasSchema`, `RectSchema`, `CanvasSpecSchema` (canvas plus content rectangle with bounds check), `contentRectProblem`.
- Limits: `LimitsSchema`, `DEFAULT_LIMITS`, `LIMIT_ENV_VARS`, `limitsFromEnv(env)`, `ABSOLUTE` (hard ceilings; use `ABSOLUTE.maxHeartbeatBodyBytes` and `ABSOLUTE.maxJsonBodyBytes` as Fastify body limits).
- Errors: `ApiErrorSchema`, `ApiErrorCodeSchema`, `API_ERROR_CODES`, `ApiErrorDetailSchema`, `apiError(code, message, extra?)`.
- Session: `SessionResponseSchema` (signed in, it carries `licence`, `LicenceSummarySchema`: the organisation's licence state, screens licensed and in use, and its 50 newest licences; `docs/licence-phase-1-build-spec.md` section 6.4), `LoginQuerySchema`, `LogoutResponseSchema`, `RoleSchema`, `ROLES`.
- Sites and displays: `SiteDtoSchema`, `SiteListResponseSchema`, `DisplayDtoSchema`, `DisplayListResponseSchema`, `DisplayCreateSchema`, `DisplayPatchSchema`, `RevokePlayerResponseSchema`, `DeliveryRouteIdSchema`, `DELIVERY_ROUTE_IDS`.
- Pairing: `PairingCodeSchema`, `PAIRING_CODE_ALPHABET`, `PAIRING_CODE_LENGTH`, `normalisePairingCode`, `formatPairingCode`, `OpaqueTokenSchema`, `PairingCreateResponseSchema`, `PairingPollResponseSchema`, `PairingClaimRequestSchema`, `PairingClaimResponseSchema`.
- Media: `MediaDtoSchema`, `MediaListResponseSchema`, `MediaUploadResponseSchema`, `MediaKindSchema`, `MediaStatusSchema`, `MediaMimeTypeSchema`, `MediaErrorCodeSchema`, `MEDIA_ERROR_MESSAGES`, `MEDIA_KIND_BY_MIME`, `MEDIA_MIME_TYPES`, `SUPPORTED_VIDEO_CODECS`, `MEDIA_UPLOAD_FIELD` (`file`), `MediaJobSpecSchema` (`inbox/<jobId>.json`), `MediaJobResultSchema` (`outbox/<jobId>.json`).
- Playlists and publishing: `PlaylistItemInputSchema`, `PlaylistItemDtoSchema`, `PlaylistSummaryDtoSchema`, `PlaylistDtoSchema`, `PlaylistListResponseSchema`, `PlaylistCreateSchema`, `PlaylistReplaceSchema`, `PublishRequestSchema`, `PublishResponseSchema`, `IdempotencyKeySchema`, `PublishRejectionCodeSchema`, `PUBLISH_REJECTION_CODES`.
- Manifest v1: `ManifestV1Schema`, `ManifestAssetV1Schema`, `MANIFEST_SCHEMA_VERSION`, `parseManifest(input)`.
- Player protocol: `ManifestResponseSchema`, `manifestEtag`, `publicationIdFromEtag`, `MediaUrlsRequestSchema`, `MediaUrlsResponseSchema`, `MediaUrlQuerySchema` (`pub`, `reg`, `exp`, `sig`), `HeartbeatV1Schema`, `HEARTBEAT_SCHEMA_VERSION`, `HeartbeatResponseSchema`, `PlayerStateSchema`, `StagingPhaseSchema`, `PlayerErrorSchema`, `PlayerErrorCodeSchema`, `REDACTED_HEADERS`, `REDACTED_QUERY_PARAMS`.
- Status: `DeliveryStatusViewSchema`, `DeliverySummarySchema`, `DELIVERY_SUMMARIES`.
- Capability: `CapabilityProfileSchema`.
- Audit: `AuditEventDtoSchema`, `AuditListQuerySchema`, `AuditListResponseSchema`, `AuditActionSchema`, `AUDIT_ACTIONS`, `AuditActorTypeSchema`, `AuditResultSchema`.
- Routes: `ROUTES` (constants, `*Pattern` strings for Fastify, builder functions), `HEADERS` (`x-csrf-token`, `idempotency-key`, `x-request-id`), `SESSION_COOKIE`, `API_PREFIX`, `PLAYER_PREFIX`, `DEV_PORTS`.

Object schemas are strict: unknown keys are rejected.

### `@tinnox/domain` (pure functions)

```ts
fitRect(source: Size, frame: FloatRect, fit: FitMode): Placement      // { scale, dest, clip, visible, sourceCrop }
placeOnCanvas(source, canvas, contentRect, fit): Placement
effectiveContentRect(canvas, contentRect): Rect
canvasToViewport(canvas, viewport): { scale, offsetX, offsetY }       // preview scaling in the player
validatePlaylist(items, mediaById, limits, { mode: 'draft' | 'publish' }): PublishIssue[]
buildPublicationDraft(display, items, mediaById, limits): { ok: true, draft } | { ok: false, issues }
planPublication({ display, items, mediaById, limits, route }): { ok: true, draft } | { ok: false, issues }
buildManifest(draft, { publicationId, createdAt }): ManifestV1
checkCapabilities(draft, profile): PublishIssue[]
manifestAssetIds(manifest): string[];  manifestStorageBytes(manifest): number
reduceHeartbeat(current: ReportedState, { registrationId, report, receivedAt }): { accepted, ignoredReason, state }
heartbeatRejection(report, { displayId, isPublicationOfDisplay }): string | null
isStale(lastHeartbeatAt, now, staleAfterSeconds): boolean
buildDeliveryStatusView({ displayId, activeRegistrationId, desired, reported, now, staleAfterSeconds, parked, parkedFrom, reportedVersion }): DeliveryStatusView
EMPTY_REPORTED_STATE
```

Publishing in the API: load display, items and media inside `changeAsOperator`; `planPublication` with `registry.get(display.route)`; on success generate the id, `buildManifest`, insert `publication` and `publication_asset`, upsert `display_delivery.desired_publication_id`. On an idempotency-key conflict return the existing row (`replayed: true`) if the playlist matches and the stored manifest has no `schedule` or `zones` block, otherwise `idempotency_conflict`.

`ReportedState` maps onto `display_delivery` (`reporting_registration_id`, `last_seq`, `downloaded_publication_id`, `active_publication_id`, `active_item_index`, `player_state`, `staging`, `last_errors`, `last_heartbeat_at`, and `reported_sound`, read only beside a `reported_schema_version` of 4 or later). A heartbeat from a newly registered player starts a new sequence; `seq` only has to increase within one registration. The heartbeat's `UPDATE` of `display_delivery` is conditional on the credential's registration still being active, so a request that was past its credential lookup when the registration was revoked or replaced stores nothing (`apps/api/test/revocation-window.integration.test.ts`).

### `@tinnox/delivery`

`DeliveryRoute<TPrepared>` (`id`, `capabilities()`, `validate(draft)`, `prepare(manifest)`, `normalizeStatus(report)`), `createDeliveryRegistry(options?)` with `get(routeId)` and `ids()`, `createBrowserRoute(options?)`. Only `browser` exists. `packages/delivery/test/fake-route.ts` is test-only and is neither exported nor registered. Pass the configured limits when creating the registry: `createDeliveryRegistry({ browser: { maxAssetBytes: limits.maxUploadBytes, maxItems: limits.maxPlaylistItems, maxVideoWidthPx: limits.maxVideoWidthPx, maxVideoHeightPx: limits.maxVideoHeightPx } })`.

### `@tinnox/storage`

```ts
LocalObjectStorage.create({ root }): Promise<LocalObjectStorage>      // implements ObjectStorage
put(key, source: Readable | Uint8Array, { maxBytes? }): Promise<{ key, bytes, sha256 }>
putFile(key, sourcePath, { maxBytes? }): Promise<{ key, bytes, sha256 }>   // source file is left in place
stat(key): Promise<{ bytes } | null>
openRead(key, range?: { start, end }): Promise<{ stream, length, totalBytes, range }>
delete(key): Promise<boolean>;  check(): Promise<void>;  removeStaleTempFiles(olderThanMs): Promise<number>
newObjectKey(orgId): string;  isValidObjectKey(key);  parseObjectKey(key);  keyBelongsToOrg(key, orgId)
parseRangeHeader(header, size): { kind: 'full' } | { kind: 'partial', range } | { kind: 'unsatisfiable' }
contentRangeHeader(range, size);  unsatisfiableContentRangeHeader(size)
StorageError (code: invalid_key | not_found | already_exists | too_large | invalid_range | not_a_regular_file | io_error)
```

Keys are `<org uuid>/<object uuid>` and nothing else is accepted. `put` never replaces an object and stores nothing on failure. `putFile` computes bytes and SHA-256 in the API process, which is what D11 requires after the worker accepts a file.

## 7. Stubs left for the next engineers

| Directory | What exists | What is missing |
|---|---|---|
| `apps/api` | `package.json` (all dependencies; scripts `dev`, `start`, `typecheck`), `tsconfig.json`, `src/index.ts` placeholder | Everything. `dev` runs `tsx watch src/main.ts`, so the entry point is `src/main.ts`; delete `src/index.ts`. |
| `apps/media-worker` | `package.json` (sharp, file-type, zod), `tsconfig.json`, placeholder | The worker and `apps/media-worker/Dockerfile`. The compose service `media-worker` (profile `worker`) already applies no network, read-only root, uid 10001, no capabilities, `no-new-privileges`, 128 PIDs, 768 MB, 1 CPU, a tmpfs `/tmp`, and mounts only `./data/jobs` at `/jobs`. The image needs ffprobe and a user with uid 10001. Create `data/jobs/inbox` and `data/jobs/outbox` writable by that uid. |
| `apps/portal` | `package.json`, `tsconfig.json`, `vite.config.ts` (127.0.0.1:5173, strict port, `/api` proxied to 127.0.0.1:4000), placeholder `index.html` and `src/index.ts` | The React application. |
| `apps/player-web` | `package.json` (idb; fake-indexeddb for tests), `tsconfig.json`, `vite.config.ts` (127.0.0.1:5174), placeholders | The player and its service worker. |
| `tests` | `package.json`, `tsconfig.json`, `support/dev-identity.ts` (`devUser()`, `totpCode()`), `README.md` | `playwright.config.ts`, `integration/`, `e2e/`. |

## 8. Keycloak

- Image `quay.io/keycloak/keycloak:26.8.2`, `start-dev --import-realm`, http://localhost:8080. The realm is imported only when it does not exist; after `npm run setup -- --force`, run `npm run reset -- --yes` and start again.
- Realm `tinnox-dev`. Issuer `http://localhost:8080/realms/tinnox-dev`. Discovery at `<issuer>/.well-known/openid-configuration`.
- Client `tinnox-portal-bff`: confidential (client secret in `OIDC_CLIENT_SECRET`), standard flow only, PKCE S256 required, no implicit flow, no direct grants, no service account. Redirect URIs, exact: `http://localhost:5173/api/auth/callback` (default, `OIDC_REDIRECT_URI`) and `http://localhost:4000/api/auth/callback`. Post-logout redirect: `http://localhost:5173/`. Scopes: `basic`, `acr`, `profile`.
- Users: `operator` (Owner of organisation "TINNOX Internal"), `second-operator` (Owner of "Isolation Test Organisation"), and, since stage C, `org-admin`, `editor` and `viewer` (Admin, Editor and Viewer of "TINNOX Internal"). Each has a random password and a pre-provisioned TOTP credential (SHA-1, 6 digits, 30 s). Values are in `infra/.generated/dev-credentials.json` (`operator`, `secondOrgOperator`, `admin`, `editor`, `viewer`: `username`, `password`, `oidcSub`, `totpSecretBase32`). Users added to an existing credentials file need a Keycloak container recreate (the command `npm run setup` prints) and a re-seed. New users must configure TOTP (default required action).
- The user id in the realm import is the `sub` claim; it equals the five subjects `DEV_OPERATOR_OIDC_SUB`, `DEV_SECOND_ORG_OIDC_SUB`, `DEV_ADMIN_OIDC_SUB`, `DEV_EDITOR_OIDC_SUB`, `DEV_VIEWER_OIDC_SUB` and `membership.oidc_sub`. Verified by `npm run verify:oidc` (`-- <user key>` for another user).
- Client `tinnox-provisioning` (stage C): confidential, service account only, with the realm-management role `view-users` and nothing else; `scripts/provision-member.ts` reads accounts with it (`PROVISION_IDP_CLIENT_ID`, `PROVISION_IDP_CLIENT_SECRET`). `npm run verify:oidc` checks that it finds an account, cannot create one and holds `view-users` and its composites only.
- The id token contains `sub`, `preferred_username`, `name`, `given_name`, `family_name`, `acr`, `auth_time`, `nonce`, `sid`. It has **no `amr` claim**, and `acr` was `0` when a code was issued from an existing Keycloak session. Do not treat `acr` or `amr` as proof of MFA with this realm as configured; MFA is enforced by Keycloak's browser flow. If the API should verify it, the realm needs an ACR-to-level mapping first.
- Keycloak rejects a TOTP code that was already used. An automated test that signs the same user in twice within one 30-second window must wait for the next window or reuse the session.
- Admin console: user from `KC_BOOTSTRAP_ADMIN_USERNAME`, password in `.env`.

## 9. What was verified, and what was not

Run and passed on 2026-11-14 (macOS, Node 23.10, Docker 29.8): `npm ci`; `npm run typecheck`; `npm run lint`; `npm run format:check`; `npm test` (105 tests); `npm run test:integration` (46 tests, including the row-level security proof in `packages/db/test/rls.integration.test.ts`); `npm run build` (placeholder shells); `npm run audit` (no high or critical; 7 moderate, all the `minimatch` advisory inside the typescript-eslint development toolchain); `npm run scan:secrets` (clean, and a planted private key was detected); `npm run setup` twice (second run changed nothing); `npm run infra:up`; `npm run db:migrate` twice; `npm run db:seed`; `npm run verify:oidc`.

Written but not run: the GitHub Actions workflow (`.github/workflows/ci.yml`) has never executed; `npm run reset`; `npm run dev` and `npm run test:e2e` (nothing to run yet); the `media-worker` compose service (no Dockerfile yet); `infra/postgres/init/01-roles.sh` through the CI path (`docker cp` + `docker exec`).

Added 2026-12-01: the GitHub Actions workflow named above has since run. The CI workflow runs on every push and pull request (on `main`, run [46419387277](https://github.com/tinnox-au/tinnox-cms/actions/runs/46419387277) passed). The browser suite runs through `.github/workflows/e2e.yml`, first on a schedule on `main` on 2026-11-29, and passed at its first attempt (run [46321597262](https://github.com/tinnox-au/tinnox-cms/actions/runs/46321597262)).

2026-12-03. Full CI runs on every pull request and every push to `main` that changes a file other than `STATUS.md`. Every branch push runs the secret scan.

Known gaps:

- `tinnox_app` can set `app.org_id` to any organisation. Row-level security protects against a query that forgets its filter or runs outside `readOrg` or `changeOrg`; it does not protect against application code that passes the wrong organisation to `readOrg` or `changeOrg`.
- There is no way to delete an organisation or a publication: publications are immutable for every role. Deletion and retention need a designed, migrator-run procedure.
- Audit events with no organisation (`auditUnscoped`) can be read only by a database administrator.
- The Keycloak development database lives inside the container; removing the container loses Keycloak sessions and events (the realm is re-imported).
- The second organisation is seeded in the development database as well as in tests, so the second test user can sign in during manual checks.
