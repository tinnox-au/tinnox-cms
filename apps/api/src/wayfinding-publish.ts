/**
 * What a publish of a wayfinding map decides (W4; docs/wayfinding-plan.md sections 6.2 and 7.3):
 * which document is checked before the write, and, under the map's lock, whether this version may
 * be what visitors see. The route (routes/wayfinding.ts) checks in a worker in between, writes
 * what is allowed, and commits every refusal with its denied audit row (D3). Outside routes/, as
 * no route file holds a rule another part may need (decision D6).
 */
import {
  wayfindingRefKey,
  type ApiErrorDetail,
  type WayfindingPublishRequest,
} from '@tinnox/contracts';
import type { OrgReadTx, OrgTx } from '@tinnox/db';
import {
  wayfindingNoticeRefuses,
  type WayfindingReviewClosure,
  type WayfindingSameWays,
} from '@tinnox/domain';
import { createHash } from 'node:crypto';
import { licenceRequired } from './auth/permissions.ts';
import type { AppContext } from './context.ts';
import { found, HttpError } from './errors.ts';
import { readLicenceState } from './licence.ts';
import { refusedDocumentDetails } from './wayfinding-check.ts';
import type { WayfindingPublishAgainst, WayfindingPublishResult } from './wayfinding-documents.ts';
import {
  IS_OPEN_CLOSURE,
  lockLiveMap,
  openClosures,
  seenVersion,
  type SeenVersion,
} from './wayfinding-map-rows.ts';
import { WAYFINDING_OFF_MESSAGE, wayfindingSwitchedOn } from './wayfinding-switch.ts';

const MAP = 'The map';
const VERSION = 'The map version';

/** Why a publish was refused, as its denied audit row says (packages/contracts/src/audit.ts). */
export type PublishRefusal =
  | 'stale'
  | 'already_published'
  | 'check_failed'
  | 'link_start_hidden'
  | 'closure_unseen'
  | 'closure_reopened'
  | 'step_free_unconfirmed'
  | 'emergency_unconfirmed'
  | 'emergency_no_way'
  | 'licence_required'
  | 'switched_off'
  | 'not_checked';

/** A refusal of the publish, and the reason its denied audit row gives. */
interface PublishRefused {
  readonly ok: false;
  readonly reason: PublishRefusal;
  readonly error: HttpError;
}

const refused = (reason: PublishRefusal, error: HttpError): PublishRefused => ({
  ok: false,
  reason,
  error,
});

/** A publish that may be written, under the locks the decision took. */
interface PublishAllowed {
  readonly ok: true;
  /** What visitors see until now. */
  readonly replacedVersionId: string | null;
  /** The public part's bytes as published before, or null for a first publish, which sets it. */
  readonly publicBytes: number | null;
  readonly publicDocument: string;
  /** How many closures the version opens, each accepted by the member. */
  readonly closuresReopened: number;
}

/** What the check in a worker reads, and what it was read of: the write compares that again. */
export interface PublishTexts {
  readonly document: string;
  readonly against: WayfindingPublishAgainst;
  /** The version of `against`, and which publish of it. */
  readonly seen: SeenVersion | null;
  /** The ids of the closures of `against`. */
  readonly closureIds: readonly string[];
}

/**
 * The document of a version that can be published, or null when the write refuses it
 * whatever the check would say: already published, the organisation read-only, or wayfinding
 * switched off. An unknown map or version is 404 here, as in the write.
 */
export async function readForPublish(
  ctx: AppContext,
  tx: OrgReadTx,
  id: string,
  body: WayfindingPublishRequest,
): Promise<PublishTexts | null> {
  const map = await tx.query<{ published_version_id: string | null }>(
    `SELECT published_version_id FROM wayfinding_map
     WHERE id = $1 AND org_id = app_org_id() AND deleted_at IS NULL`,
    [id],
  );
  const current = found(map.rows[0], MAP).published_version_id;
  const { rows } = await tx.query<{ document: Buffer | null }>(
    `SELECT CASE WHEN published_at IS NULL OR $3 THEN document END AS document
     FROM wayfinding_map_version
     WHERE id = $1 AND map_id = $2 AND org_id = app_org_id()`,
    [body.versionId, id, body.again !== undefined && current !== body.versionId],
  );
  const document = found(rows[0], VERSION).document;
  if (document === null) return null;
  const { state } = await readLicenceState(tx, ctx.now());
  if (state !== 'active' || !(await wayfindingSwitchedOn(tx))) return null;
  const seen = await seenVersion(tx, id, current);
  const compared = await tx.query<{ document: Buffer }>(
    `SELECT public_document AS document FROM wayfinding_map_version
     WHERE id = $1 AND map_id = $2 AND org_id = app_org_id()`,
    [seen?.versionId ?? null, id],
  );
  const text = compared.rows[0]?.document.toString('utf8');
  const closures = await tx.query<{
    id: string;
    starts_at: Date;
    ends_at: Date;
    path_refs: string[];
    connector_refs: string[];
    read_at: Date;
  }>(
    `SELECT c.id, c.starts_at, c.ends_at, c.path_refs, c.connector_refs, now() AS read_at
     FROM wayfinding_closure c
     WHERE c.map_id = $1 AND c.org_id = app_org_id() AND ${IS_OPEN_CLOSURE}
     ORDER BY c.starts_at, c.id`,
    [id],
  );
  return {
    document: document.toString('utf8'),
    against: {
      compared: text === undefined ? null : { document: text, live: current !== null },
      closures: closures.rows.map((row): WayfindingReviewClosure => ({
        startsAt: row.starts_at.getTime(),
        endsAt: row.ends_at.getTime(),
        pathRefs: row.path_refs,
        connectorRefs: row.connector_refs,
      })),
      now: closures.rows[0]?.read_at.getTime() ?? 0,
    },
    seen,
    closureIds: closures.rows.map((row) => row.id),
  };
}

const sameSeen = (
  one: { readonly versionId: string; readonly publishedAt: Date } | null,
  two: SeenVersion | null,
): boolean =>
  one?.versionId === two?.versionId && one?.publishedAt.getTime() === two?.publishedAt.getTime();

/**
 * Decides a publish under the map's update lock and then the version's, which it takes: what the
 * member saw, and the check, against what is there now. A map or version not there answers 404
 * and writes nothing. `texts` and `derived` are null when nothing was checked (readForPublish).
 */
export async function decidePublish(
  ctx: AppContext,
  tx: OrgTx,
  id: string,
  body: WayfindingPublishRequest,
  texts: PublishTexts | null,
  derived: WayfindingPublishResult | null,
): Promise<PublishAllowed | PublishRefused> {
  const map = await lockLiveMap(tx, id, 'update');
  const version = await tx.query<{
    public_sha256: string | null;
    public_bytes: number | null;
  }>(
    `SELECT encode(public_sha256, 'hex') AS public_sha256, public_bytes
     FROM wayfinding_map_version
     WHERE id = $1 AND map_id = $2 AND org_id = app_org_id() FOR UPDATE`,
    [body.versionId, id],
  );
  // Both null until its first publish, which sets them (0027).
  const before = found(version.rows[0], VERSION);
  // By the API's clock, as the read-only gate reads it (assertLicenceAllows).
  const { state, trial } = await readLicenceState(tx, ctx.now());
  if (state !== 'active') return refused('licence_required', licenceRequired(state, trial));
  if (!(await wayfindingSwitchedOn(tx))) {
    return refused('switched_off', new HttpError('conflict', WAYFINDING_OFF_MESSAGE));
  }
  if (
    before.public_sha256 !== null &&
    (body.again === undefined || map.published_version_id === body.versionId)
  ) {
    return refused(
      'already_published',
      new HttpError(
        'conflict',
        'This version has been published already. Load the map again to see what is published now.',
      ),
    );
  }
  // A request sent twice names the same `replacesVersionId`, and finds it again when a
  // colleague has withdrawn the map in between. So a publish again also names the last
  // publish the member saw: read under the map's lock, which every publish holds.
  const lastPublish =
    body.again === undefined ? undefined : (await seenVersion(tx, id, body.versionId))?.publishedAt;
  // What the check compared this version with, and what the member's list was worked out against,
  // is still what visitors see, or saw last: also when the map was withdrawn before and is now.
  const seen = await seenVersion(tx, id, map.published_version_id);
  const said = body.confirms?.compared;
  const listed =
    said === undefined || said === null
      ? null
      : { versionId: said.versionId, publishedAt: new Date(said.publishedAt) };
  if (
    map.published_version_id !== body.replacesVersionId ||
    (body.again !== undefined && lastPublish?.getTime() !== Date.parse(body.again.publishedAt)) ||
    (texts !== null && !sameSeen(texts.seen, seen)) ||
    (body.confirms !== undefined && !sameSeen(listed, seen))
  ) {
    return refused(
      'stale',
      new HttpError(
        'stale',
        'Another version was published or withdrawn after this page was loaded. Load the map again and check what visitors see now.',
      ),
    );
  }
  // Not checked before the write because the organisation was read-only or switched off
  // then, or this version was the one published, and is not now: nothing is refused, so
  // nothing is recorded; the member sends it again.
  if (derived === null || texts === null) {
    throw new HttpError(
      'service_unavailable',
      'The map changed while it was being published. Try again.',
      { headers: { 'retry-after': '2' } },
    );
  }
  if (!derived.ok) {
    return refused(
      'check_failed',
      new HttpError(
        'conflict',
        'This version no longer passes the map checker. Import the map again.',
        { details: refusedDocumentDetails(derived) },
      ),
    );
  }
  // Published before: visitors get the public part stored then, which never changes. Where
  // today's rules would leave something else out, it is not shown again.
  if (
    before.public_sha256 !== null &&
    before.public_sha256 !==
      createHash('sha256').update(derived.publicDocument, 'utf8').digest('hex')
  ) {
    return refused(
      'check_failed',
      new HttpError(
        'conflict',
        'The rules for what visitors may see have changed since this version was published. Download it, import it again and publish the new version.',
      ),
    );
  }
  const stranded = await linksStranded(tx, id, derived.publicPlaceKeys);
  if (stranded !== null) return stranded;
  const closures = await closuresAccepted(tx, id, body, derived.sameWays);
  if (!closures.ok) return closures;
  await closuresAsChecked(tx, texts.closureIds, closures.open);
  const unconfirmed = confirmed(body, derived);
  if (unconfirmed !== null) return unconfirmed;
  return {
    ok: true,
    replacedVersionId: map.published_version_id,
    publicBytes: before.public_bytes,
    publicDocument: derived.publicDocument,
    closuresReopened: closures.reopened,
  };
}

/**
 * The open sends a link's starting place to visitors as it is stored (step 2.3), and
 * tinnox_app cannot change it (it holds UPDATE on revoked_at and revoked_by alone), so a
 * version whose public part lacks the starting place of an active link is refused: the
 * reference would name a place visitors must not see, or one they cannot find. Links are
 * made under the map's share lock, which this publish's update lock excludes.
 */
async function linksStranded(
  tx: OrgReadTx,
  id: string,
  publicPlaceKeys: readonly string[],
): Promise<PublishRefused | null> {
  const starts = await tx.query<{ id: string; start_ref: string }>(
    `SELECT id, start_ref FROM wayfinding_link
     WHERE map_id = $1 AND org_id = app_org_id() AND revoked_at IS NULL
       AND start_ref IS NOT NULL
     ORDER BY created_at, id`,
    [id],
  );
  const shown = new Set(publicPlaceKeys);
  const stranded = starts.rows.filter((link) => !shown.has(wayfindingRefKey(link.start_ref)));
  if (stranded.length > 0) {
    return refused(
      'link_start_hidden',
      new HttpError(
        'conflict',
        'Some links start at a place visitors would not see on this version. Revoke or replace those links first.',
        {
          details: stranded.slice(0, 50).map((link) => ({
            path: 'links',
            message: `The link ${link.id} starts at a place this version does not show.`,
          })),
        },
      ),
    );
  }
  return null;
}

/**
 * Every closure in force or to come was on the member's screen, so none added since is
 * passed over. One whose path was renamed, split, hidden or drawn anew no longer closes
 * all it did, so visitors may be sent that way again: the member accepted that (T29).
 */
async function closuresAccepted(
  tx: OrgReadTx,
  id: string,
  body: WayfindingPublishRequest,
  sameWays: WayfindingSameWays,
): Promise<
  | PublishRefused
  | { readonly ok: true; readonly reopened: number; readonly open: readonly string[] }
> {
  const accepted = new Set(body.reopensClosures);
  const seen = new Set([...(body.closuresSeen ?? []), ...accepted]);
  const closures = await openClosures(tx, id, sameWays);
  const unseen = closures.filter((closure) => !seen.has(closure.id));
  if (unseen.length > 0) {
    return refused(
      'closure_unseen',
      new HttpError(
        'conflict',
        'This map has closures you were not shown: they were added after you opened the publish. Look at them, then publish again.',
        {
          details: unseen.map((closure) => ({
            path: 'closuresSeen',
            message: `The closure ${closure.id} is not among those you were shown.`,
          })),
        },
      ),
    );
  }
  const reopened = closures.filter((closure) => closure.reopened);
  const unconfirmed = reopened.filter((closure) => !accepted.has(closure.id));
  if (unconfirmed.length > 0) {
    return refused(
      'closure_reopened',
      new HttpError(
        'conflict',
        'Some closures close something this version lacks or draws differently, so visitors may be sent that way again. Check them and confirm each one, or go back.',
        {
          details: unconfirmed.map((closure) => ({
            path: 'reopensClosures',
            message: `The closure ${closure.id} closes something this version lacks or draws differently.`,
          })),
        },
      ),
    );
  }
  return { ok: true, reopened: reopened.length, open: closures.map(({ id }) => id) };
}

/**
 * The closures the check counted with are still those of the map: one added since, or ended early,
 * makes what it said of closed ways untrue. Nothing is refused then, so nothing is recorded, and
 * the member sends it again. One that only ran out changes nothing: every time to come was checked.
 */
async function closuresAsChecked(
  tx: OrgReadTx,
  checked: readonly string[],
  open: readonly string[],
): Promise<void> {
  const { rows } = await tx.query(
    `SELECT 1 FROM wayfinding_closure
     WHERE id = ANY($1::uuid[]) AND org_id = app_org_id() AND cleared_at IS NOT NULL LIMIT 1`,
    [checked],
  );
  if (rows.length === 0 && open.every((id) => checked.includes(id))) return;
  throw new HttpError(
    'service_unavailable',
    'The closures changed while the map was being published. Try again.',
    { headers: { 'retry-after': '2' } },
  );
}

/** How many of what a refusal is about it names; its message gives the total. */
const NAMED = 50;

/**
 * What the member confirmed by name against what the publish does (DEC-63;
 * docs/wayfinding-map-drawing-design.md, "What the server refuses"): an emergency place nobody can
 * walk to is refused whatever was confirmed; anything newly free of steps, an emergency place that
 * changes, and one whose every way is closed for a time, until each is.
 */
function confirmed(
  { confirms }: WayfindingPublishRequest,
  { asks, emergency }: Extract<WayfindingPublishResult, { ok: true }>,
): PublishRefused | null {
  const refuse = (reason: PublishRefusal, message: string, details: readonly ApiErrorDetail[]) =>
    refused(
      reason,
      new HttpError(
        'conflict',
        // A page loaded before the portal asked any of this sends no list at all.
        confirms === undefined && reason !== 'emergency_no_way'
          ? `${message} Load the page again and publish from there.`
          : message,
        { details: details.slice(0, NAMED) },
      ),
    );
  const cut = emergency.filter(wayfindingNoticeRefuses);
  if (cut.length > 0) {
    const unsure = cut.some(({ noWay }) => noWay === 'unsure');
    return refuse(
      'emergency_no_way',
      `${unsure ? 'We could not check whether people can walk to' : 'Nobody could walk to'} ${cut.length === 1 ? '1 emergency place' : `${String(cut.length)} emergency places`} of this version.`,
      cut.map(({ name, noWay }) => ({
        path: 'emergency',
        message: `"${name}": ${
          noWay === 'unsure'
            ? 'This map has too many walks and places close together. Take out some of them.'
            : noWay === 'lost'
              ? 'Draw the way again, or hide this place.'
              : 'No walk leads to this place yet. Draw one, or keep the place hidden.'
        }`,
      })),
    );
  }
  const without = (refs: readonly string[], ...given: (readonly string[] | undefined)[]) => {
    const keys = new Set(given.flatMap((list) => list ?? []).map(wayfindingRefKey));
    return refs.filter((ref) => !keys.has(wayfindingRefKey(ref)));
  };
  const walks = without(asks.walks, confirms?.walks);
  const connectors = without(asks.connectors, confirms?.connectors);
  const unnamed = asks.walksWithoutRef > (confirms?.walksWithoutRef ?? 0);
  const ways = walks.length + connectors.length + (unnamed ? asks.walksWithoutRef : 0);
  if (ways > 0) {
    return refuse(
      'step_free_unconfirmed',
      `${ways === 1 ? '1 way is' : `${String(ways)} ways are`} newly marked as free of steps and not confirmed.`,
      [
        ...connectors.map((ref) => ({
          path: 'confirms.connectors',
          message: `The lift, ramp, travelator or door "${ref}" is newly free of steps.`,
        })),
        ...(unnamed
          ? [
              {
                path: 'confirms.walksWithoutRef',
                message: `Walks without a reference that are newly free of steps: ${String(asks.walksWithoutRef)}.`,
              },
            ]
          : []),
        ...walks.map((ref) => ({
          path: 'confirms.walks',
          message: `The walk "${ref}" is newly free of steps.`,
        })),
      ],
    );
  }
  const names = new Map(emergency.map(({ ref, name }) => [ref, name]));
  const closed = without(asks.closedOff, confirms?.closedOff);
  const changed = without(asks.emergency, confirms?.emergency, confirms?.closedOff);
  const places = closed.length + changed.length;
  if (places > 0) {
    return refuse(
      'emergency_unconfirmed',
      `${places === 1 ? '1 emergency place changes, or a way to it does, and is' : `${String(places)} emergency places change, or a way to them does, and are`} not confirmed.`,
      [
        ...closed.map((ref) => ({
          path: 'confirms.closedOff',
          message: `"${names.get(ref) ?? ref}": every way to it may be closed for a time.`,
        })),
        ...changed.map((ref) => ({
          path: 'confirms.emergency',
          message: `"${names.get(ref) ?? ref}": it changes, or a way to it does.`,
        })),
      ],
    );
  }
  return null;
}
