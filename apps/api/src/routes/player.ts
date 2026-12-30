/**
 * Player protocol v1 (D8, D9, D13). See docs/player-protocol-v1.md.
 *
 * Players are untrusted clients. A device credential identifies exactly one
 * registration, which is bound to one display of one organisation; everything a
 * player may read or report is limited to that display. Nothing a player sends
 * can authorise an operator action.
 *
 * Registered under the prefix /player with CORS limited to the player origin (D7) and, when
 * PLAYER_DEVICE_ORIGIN sets one, the device player's loopback origin.
 *
 * Pairing does not know its organisation when it starts, so create, poll and complete run in
 * changePreOrg, held to the route's entry in OTHER_ROUTE_AUDIT. What a player changes with its
 * credential (giving it up, the heartbeat, its play records) runs in changeAsDevice, for the organisation of the
 * credential. Each change returns its audit event, or says why it records none, and the wrapper
 * writes the row on that transaction. A refused credential has no change to pair with and is
 * recorded on its own (auditStandalone, D2). The manifest, the media addresses, the media
 * bytes, the update pointer and the closures are reads: readOrg.
 */
import { createHash } from 'node:crypto';
import cors from '@fastify/cors';
import {
  ABSOLUTE,
  HEARTBEAT_SCHEMA_VERSION_V4,
  IdParamSchema,
  ManifestSchema,
  MediaIdSchema,
  MediaUrlQuerySchema,
  MediaUrlsRequestSchema,
  OpaqueTokenSchema,
  PLAY_BATCHES_PER_MINUTE,
  PlayBatchEnvelopeSchema,
  PlayBatchResponseSchema,
  PLAYER_CLOSURES_PER_MINUTE,
  PLAYER_PREFIX,
  PlayerUpdatePointerSchema,
  ROUTES,
  manifestEtag,
  publicationIdFromEtag,
  type DisplaySound,
  type EmergencyHeartbeatMessage,
  type HeartbeatResponse,
  type HeartbeatResponseV2,
  type HeartbeatResponseV4,
  type ManifestResponse,
  type MediaUrlsResponse,
  type PairingCreateResponse,
  type PairingPollResponse,
  type PlayBatchResponse,
  type PlayerClosuresResponse,
  type PlayerUpdatePointer,
} from '@tinnox/contracts';
import {
  auditStandalone,
  changePreOrg,
  classifyDbError,
  deviceByRegistrationId,
  lockScreenLicences,
  pairingComplete,
  pairingCreate,
  pairingPoll,
  playerUpdateTarget,
  poolAsTx,
  readOrg,
  sha256,
  unaudited,
  type PairingCreateResult,
} from '@tinnox/db';
import {
  acknowledgedEmergencyId,
  claimedEmergencyId,
  heartbeatRejection,
  isVersion8Uuid,
  reduceHeartbeat,
  RUN_RETURNS_THRESHOLD,
  countedReturn,
  reduceRuns,
  runOf,
  withoutHoldingIds,
} from '@tinnox/domain';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { changeAsDevice, verifyDeviceCredential, type VerifiedDevice } from '../auth/device.ts';
import { AuthFailureGuard, clientKeyOf } from '../auth/failure-guard.ts';
import { lockTimeoutAsUnavailable } from '../auth/permissions.ts';
import {
  mediaUrlExpired,
  mediaUrlInvalid,
  reportForOtherDisplay,
} from '../auth/player-refusals.ts';
import { perMinute, type AppContext } from '../context.ts';
import {
  contentRectOf,
  DELIVERY_COLUMNS,
  reportedStateOf,
  RUN_COLUMNS,
  runStateOf,
  runValues,
  type DeliveryRow,
  type RunRow,
} from '../display-state.ts';
import { found, HttpError, notFound, parseInput } from '../errors.ts';
import { holdingIdOf, holdingManifestOf, readHeldDisplay } from '../holding.ts';
import { publicDocumentsOf } from '../map-documents.ts';
import { playerAssetType, serveObject } from '../media/serve.ts';
import { closuresTurns, readClosuresFor } from '../player-closures.ts';
import {
  activeEmergencyForDisplay,
  emergencyTargetsDisplay,
  recordEmergencyFirstReport,
} from '../player-emergency.ts';
import { storePlayBatch } from '../player-plays.ts';
import { routeStatement } from '../route-audit.ts';
import {
  buildMediaUrl,
  clientFingerprint,
  pairingClientKey,
  randomPairingCode,
  randomToken,
  verifyMediaUrl,
} from '../security.ts';

const PAIRING_POLL_INTERVAL_MS = 2_000;
/** Failed device-credential lookups allowed per client address per window (scaled in tests). */
const AUTH_FAILURES_PER_WINDOW = 30;
const AUTH_FAILURE_WINDOW_MS = 10 * 60 * 1000;
/** At most one stored heartbeat per display in this many seconds. */
const HEARTBEAT_LOG_SAMPLE_SECONDS = 10;
const BEARER = /^Bearer ([A-Za-z0-9_-]{43})$/;

/** Path of a contract route relative to the /player prefix. */
function local(path: string): string {
  if (!path.startsWith(PLAYER_PREFIX)) throw new Error(`${path} is not a player route`);
  return path.slice(PLAYER_PREFIX.length);
}

function bearerToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (typeof header !== 'string' || header.length > 100) return null;
  const match = BEARER.exec(header);
  const token = match?.[1];
  return token !== undefined && OpaqueTokenSchema.safeParse(token).success ? token : null;
}

/**
 * Rate-limit key for credentialed player routes: the credential (hashed), else the address.
 * An invented credential gets its own bucket here; failed lookups are throttled per
 * address by the AuthFailureGuard in authenticate(), before the database is asked.
 */
function playerKey(request: FastifyRequest): string {
  const header = request.headers.authorization;
  if (typeof header === 'string' && header.length <= 100) {
    return `cred:${createHash('sha256').update(header).digest('base64url').slice(0, 22)}`;
  }
  return `ip:${request.ip}`;
}

/**
 * Serves a map's public document to the player that holds its signed address: the bytes the
 * publish stored, whose SHA-256 the manifest carries. JSON and nothing else: never sniffed, never
 * a document in a browser (the sandbox policy the media answers carry), always a download, and
 * unchanging for its id. The whole document in one answer, at most the format's 8 MB; a Range
 * request is answered with all of it. A cached copy (304) is answered from the hash alone,
 * without reading the document.
 */
async function serveMapDocument(
  request: FastifyRequest,
  reply: FastifyReply,
  map: {
    readonly versionId: string;
    readonly sha256: string;
    readonly read: () => Promise<Buffer | null>;
  },
): Promise<FastifyReply> {
  const etag = `"${map.sha256}"`;
  void reply
    .header('etag', etag)
    .header('cache-control', 'private, max-age=31536000, immutable')
    .header('accept-ranges', 'none')
    .header('x-content-type-options', 'nosniff')
    .header('content-security-policy', "default-src 'none'; sandbox")
    .header('content-disposition', `attachment; filename="tinnox-map-${map.versionId}.json"`);
  const ifNoneMatch = request.headers['if-none-match'];
  if (typeof ifNoneMatch === 'string' && ifNoneMatch.split(',').some((v) => v.trim() === etag)) {
    return reply.code(304).send();
  }
  // A HEAD takes this path too: Fastify sends the headers and the size of the body it drops. No
  // player sends one for a map, and the route's rate limit bounds what it costs.
  const document = await map.read();
  if (document === null) throw notFound('The media file');
  return reply.type('application/json').send(document);
}

export async function registerPlayerRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { db, config } = ctx;
  const limits = config.limits;
  const unscoped = poolAsTx(db);
  const mapDocuments = publicDocumentsOf(ctx);

  // D7: exactly the player origin, only under /player, no credentials (the device token
  // travels in the Authorization header, never in a cookie). The device player's loopback
  // origin, when PLAYER_DEVICE_ORIGIN configures one, is the only other origin accepted, by the
  // same exact comparison (docs/linux-player-build-plan.md, section 2.5).
  const deviceOrigin = config.playerDeviceOrigin;
  await app.register(cors, {
    origin: (origin, callback) => {
      if (deviceOrigin !== null && origin === deviceOrigin) {
        callback(null, true);
        return;
      }
      callback(null, origin === config.playerOrigin);
    },
    methods: ['GET', 'HEAD', 'POST', 'DELETE'],
    allowedHeaders: ['authorization', 'content-type', 'if-none-match', 'range', 'if-range'],
    exposedHeaders: ['etag', 'content-range', 'accept-ranges', 'content-length', 'retry-after'],
    credentials: false,
    maxAge: 600,
    strictPreflight: true,
  });

  app.addHook('onSend', async (_request, reply) => {
    if (reply.getHeader('cache-control') === undefined)
      void reply.header('cache-control', 'no-store');
    // Cross-origin by design: the player origin reads these responses through CORS.
    void reply.header('cross-origin-resource-policy', 'same-site');
  });

  // Failed lookups are counted per client address. An address over its budget is refused
  // before the database is asked, and the audit trail gets one row when an address starts
  // failing and one when it is throttled, never one row per invented token.
  const failures = new AuthFailureGuard({
    maxFailures: Math.ceil(AUTH_FAILURES_PER_WINDOW * (ctx.rateLimitScale ?? 1)),
    windowMs: AUTH_FAILURE_WINDOW_MS,
    now: () => ctx.now().getTime(),
  });
  async function auditRejected(
    request: FastifyRequest,
    record: { count: number; crossedLimit: boolean },
  ): Promise<void> {
    await auditStandalone(db, {
      actorType: 'player',
      actorId: null,
      action: 'player.auth_rejected',
      objectType: null,
      objectId: null,
      result: 'denied',
      detail: {
        route: request.routeOptions.url ?? 'unknown',
        client: clientFingerprint(config.pairingClientKeySecret, clientKeyOf(request.ip)),
        failuresInWindow: record.count,
        throttled: record.crossedLimit,
      },
    });
  }

  /** Resolves the device credential. Unknown and revoked credentials are indistinguishable (401). */
  async function authenticate(request: FastifyRequest): Promise<VerifiedDevice> {
    const token = bearerToken(request);
    if (token === null) {
      throw new HttpError('unauthenticated', 'A device credential is required.', {
        headers: { 'www-authenticate': 'Bearer' },
      });
    }
    const tokenHash = sha256(token);
    const credential = tokenHash.toString('base64url');
    if (failures.isBlocked(request.ip, credential)) {
      throw new HttpError(
        'rate_limited',
        'Too many requests with invalid device credentials. Wait and try again.',
        { headers: { 'retry-after': String(failures.retryAfterSeconds(request.ip)) } },
      );
    }
    const device = await verifyDeviceCredential(unscoped, tokenHash);
    if (device === null) {
      const record = failures.recordFailure(request.ip, credential);
      if (record.first || record.crossedLimit) {
        await auditRejected(request, record).catch((error: unknown) =>
          request.log.error({ err: error }, 'failed to audit rejected credential'),
        );
      }
      throw new HttpError(
        'device_revoked',
        'This device credential is not valid. It may have been revoked; pair the player again.',
        { headers: { 'www-authenticate': 'Bearer error="invalid_token"' } },
      );
    }
    failures.recordSuccess(credential);
    return device;
  }

  const credentialLimit = (max: number) => ({
    rateLimit: { ...perMinute(ctx, max), keyGenerator: playerKey },
  });

  /**
   * For the pairing transactions on changePreOrg: a wait past lock_timeout (55P03) answers 503
   * service_unavailable with retry-after 2, as changeAsOperator and changeAsDevice answer it
   * (Michael, 25 Nov 2026); nothing of the transaction is stored. Every other failure, and a
   * COMMIT that did not confirm, is thrown as it came.
   */
  const lockTimeoutAs503 =
    (request: FastifyRequest) =>
    (error: unknown): never => {
      throw lockTimeoutAsUnavailable(request, error);
    };

  /* ------------------------------------------------------------- pairing */

  app.post(
    local(ROUTES.playerPairing),
    { config: { rateLimit: perMinute(ctx, 30) } },
    async (request, reply): Promise<PairingCreateResponse> => {
      const pollingToken = randomToken();
      const clientKey = pairingClientKey(config.pairingClientKeySecret, request.ip);
      const statement = routeStatement(request);
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const code = randomPairingCode();
        // One transaction: the pairing session and its audit event commit together, so a
        // failed audit leaves no session behind (round 3, SCU-01 and SCX-04).
        const result = await changePreOrg<PairingCreateResult>(db, statement, async (pre) => {
          const created = await pairingCreate(pre, {
            code,
            pollingTokenHash: sha256(pollingToken),
            clientKey,
            ttlSeconds: limits.pairingCodeTtlSeconds,
            maxSessionsPerClient: limits.pairingMaxSessionsPerIp,
            windowSeconds: limits.pairingSessionWindowSeconds,
          });
          if (created.outcome !== 'created') {
            // Rate-limited (rate_limited), or the code was taken (code_collision): no session
            // was made, and the refusal is not audited anywhere (exempt under D3, as is the 503
            // after five collisions below; CMS-36). All that
            // sec.pairing_create can have written is the mark on the pending sessions whose time
            // had passed, and it may have marked none. The reason is given for every such run, not only for one
            // that marked a session, because the run cannot tell (it returns no row count) and
            // the write is exempt under D3 (CMS-36). It is "may have marked", not "marked".
            return { value: created, audit: unaudited('pairing_expired_by_time') };
          }
          return {
            value: created,
            audit: {
              actorType: 'anonymous',
              actorId: null,
              action: 'pairing.create',
              objectType: 'pairing_session',
              objectId: created.pairingId,
              result: 'success',
              detail: null,
            },
          };
        }).catch(lockTimeoutAs503(request));
        if (result.outcome === 'rate_limited') {
          throw new HttpError(
            'rate_limited',
            'Too many pairing codes were requested from this network. Wait a few minutes and try again.',
            {
              headers: { 'retry-after': String(Math.min(limits.pairingSessionWindowSeconds, 600)) },
            },
          );
        }
        if (result.outcome === 'code_collision') continue;
        void reply.code(201);
        return {
          pairingId: result.pairingId,
          code,
          pollingToken,
          expiresAt: result.expiresAt,
          expiresInSeconds: limits.pairingCodeTtlSeconds,
          pollIntervalMs: PAIRING_POLL_INTERVAL_MS,
        };
      }
      throw new HttpError('service_unavailable', 'A pairing code could not be created. Try again.');
    },
  );

  app.get(
    local(ROUTES.playerPairingPollPattern),
    { config: { rateLimit: perMinute(ctx, 120) } },
    async (request): Promise<PairingPollResponse> => {
      const { id } = parseInput(IdParamSchema, request.params, 'address');
      // Every way of not having a valid pairing session looks the same from outside.
      const gone = (): HttpError => notFound('The pairing session');
      const pollingToken = bearerToken(request);
      if (pollingToken === null) throw gone();
      const pollingTokenHash = sha256(pollingToken);

      // One transaction: the wrong token that locks the session and the lockout's audit
      // event commit together (round 3, SCX-04). The answer is decided after the commit;
      // throwing inside would roll back the counted attempt.
      const statement = routeStatement(request);
      const poll = await changePreOrg(db, statement, async (pre) => {
        const polled = await pairingPoll(pre, {
          pairingId: id,
          pollingTokenHash,
          maxWrongAttempts: limits.pairingMaxWrongAttempts,
        });
        if (polled.outcome === 'wrong_token_locked') {
          return {
            value: polled,
            // Never the code or a polling token.
            audit: {
              actorType: 'anonymous',
              actorId: null,
              action: 'pairing.lock',
              objectType: 'pairing_session',
              objectId: id,
              result: 'denied',
              detail: {
                reason: 'wrong_polling_token',
                client: clientFingerprint(config.pairingClientKeySecret, clientKeyOf(request.ip)),
              },
            },
          };
        }
        // A wrong token under the limit is only counted (D3).
        if (polled.outcome === 'wrong_token') {
          return { value: polled, audit: unaudited('counter_under_threshold') };
        }
        // sec.pairing_poll marks the session expired once its time has passed, which is not
        // audited, as before (exempt under D3, CMS-36).
        if (polled.outcome === 'expired') {
          return { value: polled, audit: unaudited('pairing_expired_by_time') };
        }
        // Every other outcome only read the session.
        return { value: polled, audit: unaudited('nothing_changed') };
      }).catch(lockTimeoutAs503(request));
      switch (poll.outcome) {
        case 'pending':
          if (poll.expiresAt === null) throw new Error('pending pairing session without expiry');
          return { status: 'pending', expiresAt: poll.expiresAt };
        case 'expired':
          return { status: 'expired' };
        case 'completed':
          return { status: 'consumed' };
        case 'locked':
        case 'not_found':
        case 'wrong_token':
        case 'wrong_token_locked':
          throw gone();
        case 'claimed':
          break;
        default: {
          const unexpected: never = poll.outcome;
          throw new Error(`unexpected pairing poll outcome ${String(unexpected)}`);
        }
      }

      // The device token exists in clear only in this response; the database gets its hash.
      // A rollback leaves the claim collectable. If collection commits and its response is
      // lost, a later poll returns consumed and the screen must pair again (SEC-8, D9).
      const deviceToken = randomToken();
      const paired = await changePreOrg(db, statement, async (pre, enterOrg) => {
        const done = await pairingComplete(pre, {
          pairingId: id,
          pollingTokenHash,
          deviceTokenHash: sha256(deviceToken),
        });
        if (done.outcome !== 'completed') {
          // Every attempt at pairing is audited, whatever its result (D3). A refusal here can
          // also end the claim: the member who claimed the code has left or had their sessions
          // ended, or the screen got a player meanwhile. That change commits with this row. A
          // refusal names no organisation (sec.pairing_complete returns none), and none is
          // entered, so the row has none, like pairing.create and pairing.lock.
          return {
            value: null,
            audit: {
              actorType: 'anonymous',
              actorId: null,
              action: 'pairing.complete',
              objectType: 'pairing_session',
              objectId: id,
              result: 'denied',
              detail: { reason: done.outcome },
            },
          };
        }
        const tx = await enterOrg(done.orgId);
        // Not filtered on deleted_at: deleting a screen cancels its claims first, and the claim
        // checks the screen again under the same lock (migration 0017), so none completes here.
        const { rows } = await tx.query<{
          id: string;
          name: string;
          canvas_width: number;
          canvas_height: number;
          content_x: number | null;
          content_y: number | null;
          content_width: number | null;
          content_height: number | null;
        }>(
          `SELECT id, name, canvas_width, canvas_height, content_x, content_y, content_width, content_height
           FROM display WHERE id = $1 AND org_id = app_org_id()`,
          [done.displayId],
        );
        const row = rows[0];
        if (row === undefined) throw new Error('display of a completed pairing is not visible');
        // Written for the organisation entered above.
        return {
          value: { done, display: row },
          audit: {
            actorType: 'player',
            actorId: done.registrationId,
            action: 'pairing.complete',
            objectType: 'player_registration',
            objectId: done.registrationId,
            result: 'success',
            detail: { displayId: done.displayId, pairingId: id },
          },
        };
      }).catch(lockTimeoutAs503(request));
      if (paired === null) return { status: 'consumed' };
      const { done, display } = paired;
      return {
        status: 'claimed',
        deviceToken,
        registrationId: done.registrationId,
        orgId: done.orgId,
        display: {
          id: display.id,
          name: display.name,
          canvas: { width: display.canvas_width, height: display.canvas_height },
          contentRect: contentRectOf(display),
        },
      };
    },
  );

  /* -------------------------------------------------------- registration */

  // Player-initiated reset: the player gives up its own credential. Not part of
  // packages/contracts ROUTES; documented in docs/player-protocol-v1.md.
  app.delete('/registration', { config: credentialLimit(30) }, async (request, reply) => {
    const device = await authenticate(request);
    await changeAsDevice(ctx, request, device, async (tx) => {
      // First the 'screen_licence' lock, as an operator's revocation takes it: a pairing claim
      // that decided under it that this screen uses a licence replaces this player before the
      // reset, so the claim never connects a screen that no longer uses one (spec 6.2).
      await lockScreenLicences(tx);
      const revoked = await tx.query(
        `UPDATE player_registration SET revoked_at = now(), revoked_reason = 'player_reset'
         WHERE id = $1 AND org_id = app_org_id() AND revoked_at IS NULL`,
        [device.registrationId],
      );
      // Revoked between the credential lookup and here (an operator, or a second reset).
      if (revoked.rowCount !== 1) return { value: undefined, audit: unaudited('nothing_changed') };
      return {
        value: undefined,
        audit: {
          actorType: 'player',
          actorId: device.registrationId,
          action: 'player.revoke',
          objectType: 'player_registration',
          objectId: device.registrationId,
          result: 'success',
          detail: { reason: 'player_reset', displayId: device.displayId },
        },
      };
    });
    return reply.code(204).send();
  });

  /* ------------------------------------------------------------ manifest */

  app.get(
    local(ROUTES.playerManifest),
    { config: credentialLimit(240) },
    async (request, reply): Promise<ManifestResponse | undefined> => {
      const device = await authenticate(request);
      const row = await readOrg(db, device.orgId, async (tx) => {
        // By id first, and only then this display's: see PLAY_ITEMS_SQL.
        const { rows } = await tx.query<{ id: string; manifest: unknown }>(
          `SELECT p.id, p.manifest
           FROM display_delivery dd
           CROSS JOIN LATERAL (
             SELECT id, display_id, manifest FROM publication
             WHERE id = dd.desired_publication_id AND org_id = app_org_id() OFFSET 0
           ) p
           WHERE dd.display_id = $1 AND dd.org_id = app_org_id() AND p.display_id = dd.display_id`,
          [device.displayId],
          { prepared: true },
        );
        const stored = rows[0];
        // A screen with nothing published is answered 204 even while its organisation is held, or
        // it is parked past its hold day: it is never held (section 6.1) and keeps its own
        // slate. A held screen with a publication is answered its holding manifest in its place
        // (docs/licence-email-phase-design.md sections 6.1 and 6.4): its id is the ETag, so the
        // checks below serve it as they serve a publication.
        if (stored === undefined) return undefined;
        const held = await readHeldDisplay(tx, device.displayId, ctx.now(), config.licenceHoldsOff);
        if (held === null) return stored;
        const manifest = holdingManifestOf(held);
        return { id: manifest.publicationId, manifest };
      });
      void reply.header('cache-control', 'private, no-cache');
      if (row === undefined) {
        void reply.code(204);
        return undefined;
      }
      const etag = manifestEtag(row.id);
      void reply.header('etag', etag);
      const ifNoneMatch = request.headers['if-none-match'];
      if (
        typeof ifNoneMatch === 'string' &&
        ifNoneMatch.length <= 1000 &&
        ifNoneMatch.split(',').some((value) => publicationIdFromEtag(value) === row.id)
      ) {
        void reply.code(304);
        return undefined;
      }
      const manifest = ManifestSchema.safeParse(row.manifest);
      if (!manifest.success) throw new Error('stored manifest failed schema validation');
      return { manifest: manifest.data };
    },
  );

  /* -------------------------------------------------------- update pointer */

  // Which release this display should run (docs/linux-player-update-design.md section 14.3). The
  // supervisor asks once an hour and every 15 minutes inside its update window
  // (apps/player-supervisor/src/update/schedule.ts); 10 a minute leaves room for its retries.
  // Answered `no-store` by the onSend hook above, with Node's own `Date`: the device's trusted time.
  app.get(
    local(ROUTES.playerUpdate),
    { config: credentialLimit(10) },
    async (request): Promise<PlayerUpdatePointer> => {
      const device = await authenticate(request);
      const pointer = await readOrg(db, device.orgId, async (tx) => {
        // pinned_sequence is a bigint, which arrives as text; its foreign key keeps it in range.
        const { rows } = await tx.query<{
          product: string;
          channel: string;
          pinned_sequence: string | null;
        }>(
          `SELECT product, channel, pinned_sequence FROM display_update
           WHERE display_id = $1 AND org_id = app_org_id()`,
          [device.displayId],
        );
        const follows = rows[0];
        // No row: staff never assigned this display, so it is offered no update (UPD-01).
        if (follows === undefined) return null;
        const offered = await playerUpdateTarget(tx, {
          product: follows.product,
          channel: follows.channel,
          pinnedSequence: follows.pinned_sequence === null ? null : Number(follows.pinned_sequence),
        });
        // display_update_channel_fk holds the channel, and channels are never deleted.
        if (offered === null) throw new Error('display_update names a channel that does not exist');
        return { product: follows.product, ...offered };
      });
      if (pointer === null) throw notFound('An update for this display');
      // The device reads this strictly, and it never grows (packages/contracts/src/player-update.ts).
      const parsed = PlayerUpdatePointerSchema.safeParse(pointer);
      if (!parsed.success) throw new Error('update pointer failed schema validation');
      return parsed.data;
    },
  );

  /* ---------------------------------------------------------- media URLs */

  app.post(
    local(ROUTES.playerMediaUrls),
    { config: credentialLimit(120) },
    async (request): Promise<MediaUrlsResponse> => {
      const device = await authenticate(request);
      const input = parseInput(MediaUrlsRequestSchema, request.body, 'request');
      const wanted = [...new Set(input.assetIds)];
      const found = await readOrg(db, device.orgId, async (tx) => {
        // Only the publication currently assigned to this credential's display.
        const current = await tx.query(
          `SELECT 1 FROM display_delivery
           WHERE display_id = $1 AND org_id = app_org_id() AND desired_publication_id = $2`,
          [device.displayId, input.publicationId],
        );
        if (current.rowCount !== 1) return null;
        const { rows } = await tx.query<{ media_id: string }>(
          `SELECT DISTINCT pa.media_id
           FROM publication_asset pa
           JOIN publication p ON p.id = pa.publication_id AND p.org_id = pa.org_id
           WHERE pa.publication_id = $1 AND pa.org_id = app_org_id()
             AND p.display_id = $2 AND pa.media_id = ANY($3::uuid[])`,
          [input.publicationId, device.displayId, wanted],
        );
        // A map (manifest version 7): the published version its publication names (0030).
        const maps = await tx.query<{ map_version_id: string }>(
          `SELECT DISTINCT pa.map_version_id
           FROM publication_map_asset pa
           JOIN publication p ON p.id = pa.publication_id AND p.org_id = pa.org_id
           WHERE pa.publication_id = $1 AND pa.org_id = app_org_id()
             AND p.display_id = $2 AND pa.map_version_id = ANY($3::uuid[])`,
          [input.publicationId, device.displayId, wanted],
        );
        return new Set([...rows.map((r) => r.media_id), ...maps.rows.map((r) => r.map_version_id)]);
      });
      if (found === null) {
        throw new HttpError(
          'not_found',
          'That publication is not the current publication of this display. Fetch the manifest again.',
        );
      }
      if (wanted.some((assetId) => !found.has(assetId))) {
        throw new HttpError('not_found', 'An asset is not part of that publication.');
      }
      const expiresAtSeconds = Math.floor(ctx.now().getTime() / 1000) + limits.mediaUrlTtlSeconds;
      const expiresAt = new Date(expiresAtSeconds * 1000).toISOString();
      return {
        publicationId: input.publicationId,
        urls: wanted.map((assetId) => ({
          assetId,
          url: buildMediaUrl(config.apiPublicOrigin, config.mediaUrlHmacSecret, {
            registrationId: device.registrationId,
            publicationId: input.publicationId,
            assetId,
            expiresAtSeconds,
          }),
          expiresAt,
        })),
      };
    },
  );

  /* --------------------------------------------------------------- media */

  // Authorised by the signed URL alone (no bearer header), so the bytes can be
  // fetched by a service worker or a media element. The signature binds the
  // registration, the publication, the asset and the expiry; the registration is
  // looked up again on every request, so revocation takes effect immediately.
  app.get(
    local(ROUTES.playerMediaPattern),
    { config: { rateLimit: perMinute(ctx, 900) } },
    async (request, reply) => {
      const params = z.object({ assetId: MediaIdSchema }).strict().safeParse(request.params);
      const query = MediaUrlQuerySchema.safeParse(request.query);
      if (!params.success || !query.success) throw mediaUrlInvalid();
      const claims = {
        registrationId: query.data.reg,
        publicationId: query.data.pub,
        assetId: params.data.assetId,
        expiresAtSeconds: Number(query.data.exp),
      };
      const check = verifyMediaUrl(
        config.mediaUrlHmacSecret,
        claims,
        query.data.sig,
        Math.floor(ctx.now().getTime() / 1000),
      );
      if (check === 'bad_signature') throw mediaUrlInvalid();
      if (check === 'expired') throw mediaUrlExpired();

      // A `reg` of another organisation answers 404 below, an unknown one 401; only a holder of
      // the signing secret can make the first (residual RES-33 in docs/security/controls.json).
      const device = await deviceByRegistrationId(unscoped, claims.registrationId);
      if (device === null) {
        throw new HttpError('device_revoked', 'This device registration is no longer valid.');
      }

      const asset = await readOrg(db, device.orgId, async (tx) => {
        const { rows } = await tx.query<{
          storage_key: string | null;
          mime_type: string | null;
          sha256: string | null;
        }>(
          `SELECT m.storage_key, m.mime_type, m.sha256
           FROM publication p
           JOIN publication_asset pa ON pa.publication_id = p.id AND pa.org_id = p.org_id
           JOIN media m ON m.id = pa.media_id AND m.org_id = pa.org_id
           WHERE p.id = $1 AND p.org_id = app_org_id() AND p.display_id = $2 AND pa.media_id = $3
           LIMIT 1`,
          [claims.publicationId, device.displayId, claims.assetId],
        );
        if (rows[0] !== undefined) return rows[0];
        // Not a media file of this publication: a map of it (manifest version 7; migration
        // 0030), by the same three bindings. Its row exists only for the version this
        // publication's manifest names, so no other version, draft or organisation's map is read.
        // Its hash only: the document itself is read below, and only for an answer that
        // carries it.
        const maps = await tx.query<{ map_sha256: string }>(
          `SELECT encode(v.public_sha256, 'hex') AS map_sha256
           FROM publication p
           JOIN publication_map_asset pa ON pa.publication_id = p.id AND pa.org_id = p.org_id
           JOIN wayfinding_map_version v ON v.id = pa.map_version_id AND v.org_id = pa.org_id
           WHERE p.id = $1 AND p.org_id = app_org_id() AND p.display_id = $2
             AND pa.map_version_id = $3
           LIMIT 1`,
          [claims.publicationId, device.displayId, claims.assetId],
        );
        return maps.rows[0];
      });
      if (asset !== undefined && 'map_sha256' in asset) {
        return serveMapDocument(request, reply, {
          versionId: claims.assetId,
          sha256: asset.map_sha256,
          // By the same three bindings again: the document of the version this publication names.
          // Kept in memory once read, as the public open keeps it (../map-documents.ts): the
          // statement above has just held this address to the version, and a published
          // version's bytes never change, so a file fetched again costs the database no document.
          read: async () => {
            const kept = mapDocuments.get(claims.assetId);
            if (kept !== undefined) return kept;
            const document = await readOrg(db, device.orgId, async (tx) => {
              const { rows } = await tx.query<{ public_document: Buffer }>(
                `SELECT v.public_document
                 FROM publication p
                 JOIN publication_map_asset pa
                   ON pa.publication_id = p.id AND pa.org_id = p.org_id
                 JOIN wayfinding_map_version v
                   ON v.id = pa.map_version_id AND v.org_id = pa.org_id
                 WHERE p.id = $1 AND p.org_id = app_org_id() AND p.display_id = $2
                   AND pa.map_version_id = $3
                 LIMIT 1`,
                [claims.publicationId, device.displayId, claims.assetId],
              );
              return rows[0]?.public_document ?? null;
            });
            if (document !== null) mapDocuments.put(claims.assetId, document);
            return document;
          },
        });
      }
      // The manifest's types only: a library type a manifest never carries (a PDF) is no asset.
      const mimeType = playerAssetType(asset?.mime_type);
      if (
        asset === undefined ||
        asset.storage_key === null ||
        asset.sha256 === null ||
        mimeType === null
      ) {
        throw notFound('The media file');
      }
      return serveObject(request, reply, {
        storage: ctx.storage,
        orgId: device.orgId,
        storageKey: asset.storage_key,
        mimeType,
        sha256: asset.sha256,
        mediaId: claims.assetId,
        // The bytes behind an asset id never change.
        cacheControl: 'private, max-age=31536000, immutable',
      });
    },
  );

  /* ----------------------------------------------------------- heartbeat */

  /** The unsendable emergency messages already reported in the log by this process. */
  const unsendableLogged = new Set<string>();

  app.post(
    local(ROUTES.playerHeartbeat),
    { bodyLimit: ABSOLUTE.maxHeartbeatBodyBytes, config: credentialLimit(120) },
    async (request): Promise<HeartbeatResponse | HeartbeatResponseV2 | HeartbeatResponseV4> => {
      const device = await authenticate(request);
      const receivedAt = ctx.now();

      // What this stores is telemetry (D3): the route's statement in OTHER_ROUTE_AUDIT says so.
      const { reply, returned, opened } = await changeAsDevice(ctx, request, device, async (tx) => {
        const displays = await tx.query<{ route: 'browser' }>(
          'SELECT route FROM display WHERE id = $1 AND org_id = app_org_id()',
          [device.displayId],
          { prepared: true },
        );
        const display = found(displays.rows[0], 'The display');

        // The display's delivery route validates and normalises the untrusted report.
        const normalized = ctx.delivery.get(display.route).normalizeStatus(request.body);
        if (!normalized.ok) {
          throw new HttpError('validation_failed', 'The report is not valid.', {
            details: [{ path: 'report', message: normalized.message.slice(0, 500) }],
          });
        }
        const report = normalized.report;

        if (report.displayId !== device.displayId) {
          throw reportForOtherDisplay();
        }
        const named = new Set<string>();
        if (report.downloadedPublicationId !== null) named.add(report.downloadedPublicationId);
        if (report.activePublicationId !== null) named.add(report.activePublicationId);
        if (report.staging !== null) named.add(report.staging.publicationId);
        for (const e of report.errors) if (e.publicationId !== null) named.add(e.publicationId);
        const known = new Set<string>();
        if (named.size > 0) {
          const { rows } = await tx.query<{ id: string }>(
            // By id first, and only then this display's: see PLAY_ITEMS_SQL.
            `SELECT p.id FROM unnest($2::uuid[]) AS named(id)
             CROSS JOIN LATERAL (
               SELECT id, display_id FROM publication
               WHERE id = named.id AND org_id = app_org_id() OFFSET 0
             ) p
             WHERE p.display_id = $1`,
            [device.displayId, [...named]],
            { prepared: true },
          );
          for (const r of rows) known.add(r.id);
        }
        // A version 8 id that is no publication of this screen is taken as a holding id, whether
        // or not the screen is held now, and stored as none (docs/licence-email-phase-design.md
        // section 6.5): a player still drawing an outdated holding screen reports it. It is
        // judged by its form alone, so the answer is the same whoever's id it is. Any other
        // unknown id is refused.
        const holdingIds = new Set([...named].filter((id) => !known.has(id) && isVersion8Uuid(id)));
        const rejection = heartbeatRejection(report, {
          displayId: device.displayId,
          isPublicationOfDisplay: (id) => known.has(id) || holdingIds.has(id),
        });
        if (rejection !== null) {
          throw new HttpError(
            'conflict',
            'The report names a publication that was not published to this display.',
          );
        }

        // One row per display; the row lock serialises concurrent reports so the
        // sequence check and the update are atomic.
        await tx.query(
          `INSERT INTO display_delivery (display_id, org_id) VALUES ($1, app_org_id())
           ON CONFLICT (display_id) DO NOTHING`,
          [device.displayId],
          { prepared: true },
        );
        const current = await tx.query<
          DeliveryRow & RunRow & { reported_emergency_id: string | null }
        >(
          `SELECT ${DELIVERY_COLUMNS}, ${RUN_COLUMNS}, reported_emergency_id FROM display_delivery
           WHERE display_id = $1 AND org_id = app_org_id() FOR UPDATE`,
          [device.displayId],
          { prepared: true },
        );
        const row = current.rows[0];
        if (row === undefined) throw new Error('delivery row is missing after upsert');

        // While a screen with a publication is held, by the manifest route's rule and this
        // report's clock, the id it should play is its holding id; the stored publication is
        // untouched. A fault of the rule itself must not cost the screen its emergency message, so
        // the report is then answered as if the screen were not held (section 6.5). An error of
        // the server is thrown on: it has ended the transaction, as a lost connection does, which
        // fails the report at its next statement.
        let heldId: string | null = null;
        if (row.desired_publication_id !== null) {
          try {
            const held = await readHeldDisplay(
              tx,
              device.displayId,
              receivedAt,
              config.licenceHoldsOff,
            );
            if (held !== null) heldId = holdingIdOf(held);
          } catch (error) {
            if (classifyDbError(error) !== null) throw error;
            request.log.error(
              { err: error, displayId: device.displayId },
              'the hold of a screen could not be judged: its report goes on as not held',
            );
          }
        }

        const reduced = reduceHeartbeat(reportedStateOf(row), {
          registrationId: device.registrationId,
          report,
          receivedAt,
        });
        // Copied players (docs/licence-copied-players-design.md section 6.3): the report's run
        // counts once nothing above has refused the report, also when it is ignored for a stale
        // seq, as every report of one of two copies can be.
        const runs = reduceRuns(runStateOf(row), {
          registrationId: device.registrationId,
          run: runOf(report),
          receivedAt,
        });

        // Emergency messages (CMS-14; docs/portal-v2/stage-c-emergency.md sections 5 and 6), for a
        // report of version 2 or later: a version 1 report runs none of this and is answered as
        // before.
        // Read after the row lock, so the database's clock is past any wait for it. A report
        // ignored for a stale seq is told the current message all the same, so the player never
        // takes one down by mistake; it stores nothing but its run, so its claim is not looked at.
        const v2OrLater = report.schemaVersion >= 2;
        let emergency: EmergencyHeartbeatMessage | null = null;
        if (v2OrLater) {
          const read = await activeEmergencyForDisplay(tx, device);
          emergency = read.message;
          // Once per message and process: every screen it targets would say so every 15 s.
          for (const emergencyId of read.unsendableIds) {
            if (unsendableLogged.has(emergencyId) || unsendableLogged.size >= 1000) continue;
            unsendableLogged.add(emergencyId);
            request.log.error(
              { emergencyId },
              'an active emergency message breaks the contract and is not sent to players',
            );
          }
        }
        // What the player says it is drawing counts only for a message that targets this display,
        // active or just ended. Any other id (unknown, another screen's, another organisation's) is
        // stored as none and the report is accepted and answered as usual: a refusal would leave
        // the player without a reply, and a player with no reply keeps its message. The message
        // just read targets the display, and so does the one already stored for it (checked when
        // it was stored; targets never change), so a player that goes on showing one message
        // costs no statement here.
        const claimed = reduced.accepted ? claimedEmergencyId(report) : null;
        const knownToTarget = new Set<string>();
        if (emergency !== null) knownToTarget.add(emergency.id);
        if (row.reported_emergency_id !== null) knownToTarget.add(row.reported_emergency_id);
        if (claimed !== null && !knownToTarget.has(claimed)) {
          if (await emergencyTargetsDisplay(tx, device.displayId, claimed)) {
            knownToTarget.add(claimed);
          }
        }
        const acknowledged = acknowledgedEmergencyId(claimed, (id) => knownToTarget.has(id));

        // The screen's sound (CMS-242; docs/sound-on-screens-design.md section 2), for a report of
        // version 4 or later. Read after the row lock as the message is, so a report that waited is
        // not answered with a setting from before its wait, and read for an ignored report too:
        // otherwise a mute would never reach one of two copied players.
        let sound: DisplaySound | null = null;
        if (report.schemaVersion >= HEARTBEAT_SCHEMA_VERSION_V4) {
          const { rows } = await tx.query<DisplaySound>(
            `SELECT sound_muted AS muted, sound_volume AS volume FROM display
             WHERE id = $1 AND org_id = app_org_id()`,
            [device.displayId],
            { prepared: true },
          );
          sound = found(rows[0], 'The display');
        }

        // The write takes effect only while this credential's registration is still the active
        // one (D8). A request past its credential lookup finishes its transaction, so the
        // registration may have been revoked since: by an operator, a reset, or a newer claim of
        // the display. The condition is part of the UPDATE, so nothing can come between the check
        // and the write, and no lock is added. With the row lock taken above it means a late
        // report never replaces the new player's: that player reports only after the old
        // registration's revocation has committed, and either its report waits for this
        // transaction and is written after it, or it committed before this statement began, which
        // then reads the revocation and writes nothing.
        let stored = false;
        if (reduced.accepted) {
          // A holding id is the id of no publication: it is stored as none, with the item index.
          const s = withoutHoldingIds(reduced.state, holdingIds);
          const written = await tx.query(
            `UPDATE display_delivery
             SET reporting_registration_id = $2, last_seq = $3, downloaded_publication_id = $4,
                 active_publication_id = $5, active_item_index = $6, player_state = $7,
                 staging = $8::jsonb, last_errors = $9::jsonb, last_heartbeat_at = $10,
                 reported_emergency_id = $11, reported_schema_version = $12,
                 recent_runs = $13::uuid[], recent_runs_at = $14::timestamptz[],
                 run_returns = $15, run_returns_since = $16,
                 copies_first_seen_at = $17, copies_last_seen_at = $18, reported_sound = $19,
                 copies_recorded_for = CASE WHEN reporting_registration_id = $2
                                            THEN copies_recorded_for END,
                 copies_alerted_for = CASE WHEN reporting_registration_id = $2
                                           THEN copies_alerted_for END
             WHERE display_id = $1 AND org_id = app_org_id()
               AND EXISTS (
                 SELECT 1 FROM player_registration pr
                 WHERE pr.id = $2 AND pr.org_id = app_org_id() AND pr.display_id = $1
                   AND pr.revoked_at IS NULL)`,
            [
              device.displayId,
              s.registrationId,
              s.lastSeq,
              s.downloadedPublicationId,
              s.activePublicationId,
              s.activeItemIndex,
              s.playerState,
              s.staging === null ? null : JSON.stringify(s.staging),
              JSON.stringify(s.errors),
              receivedAt,
              acknowledged,
              report.schemaVersion,
              ...runValues(runs),
              s.sound,
            ],
            { prepared: true },
          );
          stored = written.rowCount === 1;
        }
        // An ignored report stores its run and nothing else, under the same condition. It is of
        // the registration the row is for: a report is stale only against its own seq. Prepared, as
        // every report of one of two copies can be ignored, all day.
        let runStored = stored;
        if (!reduced.accepted) {
          const written = await tx.query(
            `UPDATE display_delivery
             SET recent_runs = $3::uuid[], recent_runs_at = $4::timestamptz[],
                 run_returns = $5, run_returns_since = $6,
                 copies_first_seen_at = $7, copies_last_seen_at = $8
             WHERE display_id = $1 AND org_id = app_org_id() AND reporting_registration_id = $2
               AND EXISTS (
                 SELECT 1 FROM player_registration pr
                 WHERE pr.id = $2 AND pr.org_id = app_org_id() AND pr.display_id = $1
                   AND pr.revoked_at IS NULL)`,
            [device.displayId, device.registrationId, ...runValues(runs)],
            { prepared: true },
          );
          runStored = written.rowCount === 1;
        }
        // The first time a display names a message, the time is recorded and kept. Only with a
        // stored report: a stale or replayed one, and one whose registration ended, write nothing.
        if (stored && acknowledged !== null && acknowledged !== row.reported_emergency_id) {
          await recordEmergencyFirstReport(tx, device.displayId, acknowledged);
        }
        // A report that stored nothing, not even its run, lost its registration between the
        // credential lookup and the write. The message was read just before that; it is not handed
        // to a credential now known to be revoked. The player's next request answers 401, which
        // clears everything it shows. Nor is the setting: it is told to be silent.
        if (!runStored) {
          emergency = null;
          if (sound !== null) sound = { muted: true, volume: 0 };
        }
        // History is diagnostic only. Ignored reports (stale or replayed seq, or one whose
        // registration is no longer active) are not kept, and stored ones are sampled to at most
        // one row per display per interval, so a player cannot grow the table faster than that.
        // Housekeeping removes rows older than the retention period by time; nothing depends on
        // values the player sends.
        if (stored) {
          await tx.query(
            `INSERT INTO heartbeat_log (org_id, display_id, registration_id, seq, accepted, received_at, payload)
             SELECT app_org_id(), $1, $2, $3, true, $4, $5::jsonb
             WHERE NOT EXISTS (
               SELECT 1 FROM heartbeat_log
               WHERE org_id = app_org_id() AND display_id = $1
                 AND received_at > $4::timestamptz - make_interval(secs => $6)
             )`,
            [
              device.displayId,
              device.registrationId,
              report.seq,
              receivedAt,
              JSON.stringify(report),
              HEARTBEAT_LOG_SAMPLE_SECONDS,
            ],
            { prepared: true },
          );
        }
        // The answer is the sequence rule's, as before, also for a report that was not stored
        // because its registration ended meanwhile (D8 lets the request finish and names no
        // answer of its own): the player's next request is answered 401 device_revoked. Nothing
        // is audited either way: a heartbeat is telemetry (D3), and the route's statement says so.
        const reply: HeartbeatResponse = {
          accepted: reduced.accepted,
          ignoredReason: reduced.ignoredReason,
          desiredPublicationId: heldId ?? row.desired_publication_id,
          serverTime: receivedAt.toISOString(),
          nextHeartbeatInMs: limits.heartbeatIntervalSeconds * 1000,
        };
        // The answer is in the version of the request: a version 1 player refuses a reply with a
        // field it does not know, so `emergency` is sent to a report of version 2 or later, and
        // `sound` to one of version 4 or later.
        return {
          value: {
            reply: {
              ...reply,
              ...(v2OrLater ? { emergency } : {}),
              ...(sound === null ? {} : { sound }),
            },
            // How near a screen comes to the threshold, for the pilot of copied players. Up to the
            // threshold only: two copies would write a line for nearly every report after it.
            returned:
              runStored &&
              countedReturn(runStateOf(row), runs) &&
              runs.runReturns <= RUN_RETURNS_THRESHOLD
                ? runs.runReturns
                : null,
            // Once an episode: the time it began is the one thing that is new.
            opened:
              runStored &&
              runs.copiesFirstSeenAt !== null &&
              runs.copiesFirstSeenAt.getTime() !== row.copies_first_seen_at?.getTime(),
          },
          audit: unaudited('telemetry'),
        };
      });
      // Only after the commit, so that no line speaks of a report that was not stored. Neither
      // names a run.
      const from = {
        orgId: device.orgId,
        displayId: device.displayId,
        registrationId: device.registrationId,
      };
      if (returned !== null) {
        request.log.info(
          { ...from, runReturns: returned },
          'a player start reported again after another start',
        );
      }
      if (opened) request.log.warn(from, 'copies of one player are reporting in turn');
      return reply;
    },
  );

  /* --------------------------------------------------------- play records */

  // The playback report's device side (CMS-16; docs/portal-v2/stage-c-playback-report.md section
  // 3; docs/player-protocol-v1.md section 13). A route of its own: it shares no statement, no
  // row lock, no rate-limit bucket and no version with the heartbeat above.
  //
  // Every answer but a broken envelope (400), a body over the limit (413), a refused credential
  // (401), the rate limit (429) and a fault (5xx) is a 200, because a player keeps a batch that
  // is not answered 200: a record the server will not store is dropped and counted, never
  // refused. The display, the registration and the organisation are the credential's; the body
  // names none of them.
  app.post(
    local(ROUTES.playerPlays),
    {
      bodyLimit: ABSOLUTE.maxPlayBatchBodyBytes,
      config: credentialLimit(PLAY_BATCHES_PER_MINUTE),
    },
    async (request): Promise<PlayBatchResponse> => {
      const device = await authenticate(request);
      const envelope = parseInput(PlayBatchEnvelopeSchema, request.body, 'batch');

      // What this stores is telemetry (D3): the route's statement in OTHER_ROUTE_AUDIT says so.
      const result = await changeAsDevice(ctx, request, device, async (tx) => {
        const stored = await storePlayBatch(tx, device, envelope);
        return {
          value: stored,
          audit: unaudited(
            stored.outcome === 'duplicate'
              ? 'idempotent_replay'
              : stored.outcome === 'revoked'
                ? 'nothing_changed'
                : 'telemetry',
          ),
        };
      });

      // After the commit, and ids and counts only (section 9). A stored batch with nothing
      // dropped and nothing odd says nothing: it is one a minute per screen.
      const { reply, outcome, droppedBy, overlapping } = result;
      const facts = {
        displayId: device.displayId,
        registrationId: device.registrationId,
        batchId: envelope.batchId,
        outcome,
        stored: reply.stored,
        dropped: reply.dropped,
        droppedBy,
      };
      if (droppedBy.manifest !== undefined) {
        request.log.error(facts, 'a stored manifest could not be read for a play record');
      } else if (reply.dropped > 0) {
        request.log.info(facts, 'play records were dropped');
      }
      // One player shows one item at a time in a zone: records that share time are the sign of
      // a cloned player or of records made by hand (section 6.2, T7 and T8). Stored all the same.
      if (overlapping.inBatch > 0 || overlapping.withStored > 0) {
        request.log.warn(
          { ...facts, overlapping },
          'play records overlap in a zone of one display',
        );
      }
      const answer = PlayBatchResponseSchema.safeParse(reply);
      if (!answer.success) throw new Error('play batch reply failed schema validation');
      return answer.data;
    },
  );

  /* ------------------------------------------------------------ closures */

  const takeTurn = closuresTurns();
  // What is closed now on the maps of this screen (CMS-168; docs/player-protocol-v1.md section
  // 14). The question names nothing: the screen is the credential's. No HEAD: it would do the
  // whole read, under a count of its own.
  app.get(
    local(ROUTES.playerClosures),
    { exposeHeadRoute: false, config: credentialLimit(PLAYER_CLOSURES_PER_MINUTE) },
    async (request): Promise<PlayerClosuresResponse> => {
      const device = await authenticate(request);
      const release = takeTurn(device.orgId);
      try {
        return await readOrg(db, device.orgId, (tx) => readClosuresFor(tx, device.displayId));
      } finally {
        release();
      }
    },
  );
}
