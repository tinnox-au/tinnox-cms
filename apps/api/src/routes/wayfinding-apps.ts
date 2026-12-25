/**
 * A map on a screen (CMS-117; docs/wayfinding-plan.md section 6.5; step 3.1 of its section 9).
 * The Wayfinding app is an app row of the type `wayfinding`: a name, one of the organisation's
 * maps, the place the screen stands at, the direction its viewer faces, the directory's
 * categories and, if the member wishes, the link whose code the screen shows and whether visitors
 * may use the map by touch (CMS-118).
 *
 * - What the app names is judged whenever it is saved: the map is one of the organisation's own,
 *   not deleted, with a published version; the place is one of that version's public part, so
 *   no reference of a place hidden at that moment is stored for a screen, and it is stored as
 *   the document spells it; the link is a link of that map that is not revoked. A later publish,
 *   withdrawal, deletion or revocation does not touch a stored app: the push judges all three
 *   again (the next slice of step 3.1), and until it does nothing puts an app on a screen. An id that fails gets one answer, 400 with the
 *   same sentence, whether it was never issued, is another organisation's or is the caller's own
 *   and unfit, so the answer never says that an id exists elsewhere (DEC-35).
 * - The link's token is never read here and is in no answer of these routes: the push will read
 *   it from the link's row.
 * - The switch (W16): create and edit are refused while wayfinding is switched off (409, the
 *   same for every id). The list, the single read and the delete answer while it is off, so an
 *   organisation can still see and remove what it stored.
 * - Audit: `app.create`, `app.update` and `app.delete` with `{ type: 'wayfinding' }` or the
 *   names of the fields that changed, on the change's own transaction.
 */
import {
  ABSOLUTE,
  IdParamSchema,
  ROUTES,
  WAYFINDING_APP_FIELDS,
  WAYFINDING_APP_TYPE,
  WAYFINDING_V2_CATEGORIES,
  WayfindingAppCreateSchema,
  WayfindingAppPatchSchema,
  type ApiErrorDetail,
  type WayfindingAppAuditDetails,
  type WayfindingAppDto,
  type WayfindingAppField,
  type WayfindingAppListResponse,
  type WayfindingAppPatch,
  type WayfindingScreenSettings,
} from '@tinnox/contracts';
import { readOrg, type OrgReadTx, type OrgTx } from '@tinnox/db';
import type { FastifyInstance } from 'fastify';
import { changeAsOperator, type ConstraintAnswers } from '../auth/permissions.ts';
import { operatorOf } from '../auth/session.ts';
import type { AppContext } from '../context.ts';
import { found, HttpError, parseInput } from '../errors.ts';
import {
  IS_WAYFINDING_APP,
  toWayfindingAppDto,
  WAYFINDING_APP_COLUMNS,
  wayfindingAppSettingsOf,
  type WayfindingAppRow,
} from '../wayfinding-app-rows.ts';
import { publicPlaces } from '../wayfinding-places.ts';
import { requireSwitchedOn } from '../wayfinding-switch.ts';

const APP = 'The Wayfinding app';

async function loadApp(tx: OrgReadTx, id: string): Promise<WayfindingAppDto | null> {
  const { rows } = await tx.query<WayfindingAppRow>(
    `SELECT ${WAYFINDING_APP_COLUMNS} FROM app a
     WHERE a.id = $1 AND a.org_id = app_org_id() AND ${IS_WAYFINDING_APP}`,
    [id],
  );
  const row = rows[0];
  return row === undefined ? null : toWayfindingAppDto(row);
}

/** The one answer to settings that name something unfit: 400, the field and one sentence. */
const refused = (detail: ApiErrorDetail): HttpError =>
  new HttpError('validation_failed', 'The Wayfinding app is not valid.', { details: [detail] });

/**
 * Refuses settings whose map, place or link the app may not name, and returns them with the
 * place's reference as the published document spells it, so whoever draws the map finds the
 * place letter for letter. The map is locked FOR SHARE until the transaction ends, as making a
 * link locks it: a publish, a withdrawal or a deletion, which update the row, wait, so the
 * version the place was judged against is still the published one when the app is written. The
 * link is read, not locked: a revocation that commits just after is for the push to find, which
 * reads the link again.
 */
async function requireFit(
  tx: OrgTx,
  settings: WayfindingScreenSettings,
): Promise<WayfindingScreenSettings> {
  const map = await tx.query<{ published_version_id: string | null }>(
    `SELECT published_version_id FROM wayfinding_map
     WHERE id = $1 AND org_id = app_org_id() AND deleted_at IS NULL FOR SHARE`,
    [settings.mapId],
  );
  const versionId = map.rows[0]?.published_version_id ?? null;
  if (versionId === null) {
    // No such map here, a deleted one, or one with nothing published: one answer for all.
    throw refused({ path: 'mapId', message: 'Choose one of your maps that is published.' });
  }
  const hereRef = (await publicPlaces(tx, versionId, [settings.hereRef]))(settings.hereRef);
  if (hereRef === null) {
    throw refused({
      path: 'hereRef',
      message: 'Choose a place visitors can see on the published map.',
    });
  }
  const fit = { ...settings, hereRef };
  if (settings.linkId === null) return fit;
  const link = await tx.query(
    `SELECT 1 FROM wayfinding_link
     WHERE id = $1 AND org_id = app_org_id() AND map_id = $2 AND revoked_at IS NULL`,
    [settings.linkId, settings.mapId],
  );
  if (link.rowCount !== 1) {
    throw refused({ path: 'linkId', message: 'Choose a link of this map that is not revoked.' });
  }
  return fit;
}

const appInUse = (message: string, details?: ApiErrorDetail[]): HttpError =>
  new HttpError('app_in_use', message, details === undefined ? {} : { details });

/** A playlist took the app between the check of its delete and the DELETE. */
const ADDED_MEANWHILE = {
  playlist_item_app_fk: () =>
    appInUse('This Wayfinding app has just been added to a playlist. Try again.'),
} as const satisfies ConstraintAnswers;

/** The fields a patch names, in the closed list's order: names only, never a value. */
function changedFields({ categoryChanges, ...patch }: WayfindingAppPatch): WayfindingAppField[] {
  return WAYFINDING_APP_FIELDS.filter(
    (field) =>
      Object.hasOwn(patch, field) || (field === 'categories' && categoryChanges !== undefined),
  );
}

/** The categories as a patch leaves them, in the format's order when it adds and removes. */
function categoriesAfter(
  { categories, categoryChanges }: WayfindingAppPatch,
  stored: WayfindingScreenSettings['categories'],
): WayfindingScreenSettings['categories'] {
  if (categoryChanges === undefined) return categories ?? stored;
  const { add, remove } = categoryChanges;
  return WAYFINDING_V2_CATEGORIES.filter(
    (one) => add.includes(one) || (stored.includes(one) && !remove.includes(one)),
  );
}

/** The settings among a patch's fields; a field left out keeps its stored value. */
function settingsOf(
  patch: WayfindingAppPatch,
  stored: WayfindingScreenSettings,
): WayfindingScreenSettings {
  return {
    mapId: patch.mapId ?? stored.mapId,
    hereRef: patch.hereRef ?? stored.hereRef,
    facingDegrees: patch.facingDegrees ?? stored.facingDegrees,
    categories: categoriesAfter(patch, stored.categories),
    linkId: patch.linkId === undefined ? stored.linkId : patch.linkId,
    touch: patch.touch === undefined ? stored.touch : patch.touch,
  };
}

/**
 * The settings as the row holds them. With touch off the key is left out and not stored as null,
 * so an API put back to a version before the setting still reads the app.
 */
function storedJson(settings: WayfindingScreenSettings): string {
  return JSON.stringify({ ...settings, touch: settings.touch ?? undefined });
}

export function registerWayfindingAppRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

  // Every role reads the list (org.read), also while the switch is off.
  app.get(ROUTES.wayfindingApps, async (request): Promise<WayfindingAppListResponse> => {
    const session = operatorOf(request);
    return readOrg(db, session.orgId, async (tx) => {
      const { rows } = await tx.query<WayfindingAppRow>(
        `SELECT ${WAYFINDING_APP_COLUMNS} FROM app a
         WHERE a.org_id = app_org_id() AND ${IS_WAYFINDING_APP}
         ORDER BY lower(a.name), a.id
         LIMIT $1`,
        [ABSOLUTE.maxListItems],
      );
      // A row whose stored settings can no longer be read is left out and logged by its id, as
      // the web page list does: one such row must not hide every other.
      const items: WayfindingAppDto[] = [];
      for (const row of rows) {
        try {
          items.push(toWayfindingAppDto(row));
        } catch {
          request.log.error({ appId: row.id }, 'a stored Wayfinding app cannot be read back');
        }
      }
      return { items };
    });
  });

  app.post(ROUTES.wayfindingApps, async (request, reply): Promise<WayfindingAppDto> => {
    const session = operatorOf(request);
    const input = parseInput(WayfindingAppCreateSchema, request.body, 'Wayfinding app');
    const asked: WayfindingScreenSettings = {
      mapId: input.mapId,
      hereRef: input.hereRef,
      facingDegrees: input.facingDegrees,
      categories: input.categories,
      linkId: input.linkId,
      touch: input.touch ?? null,
    };
    const dto = await changeAsOperator(ctx, request, async (tx) => {
      // Before anything is looked up: the same answer for any id while the switch is off.
      await requireSwitchedOn(tx);
      const settings = await requireFit(tx, asked);
      const inserted = await tx.query<{ id: string }>(
        `INSERT INTO app (org_id, type, name, description, settings)
         VALUES (app_org_id(), $1, $2, $3, $4::jsonb) RETURNING id`,
        [WAYFINDING_APP_TYPE, input.name, input.description ?? null, storedJson(settings)],
      );
      const id = inserted.rows[0]?.id;
      if (id === undefined) throw new Error('Wayfinding app insert returned no row');
      const created = await loadApp(tx, id);
      if (created === null) throw new Error('created Wayfinding app is not visible');
      const detail: WayfindingAppAuditDetails['app.create'] = { type: WAYFINDING_APP_TYPE };
      return {
        value: created,
        audit: {
          actorType: 'operator',
          actorId: session.membershipId,
          action: 'app.create',
          objectType: 'app',
          objectId: id,
          result: 'success',
          detail,
        },
      };
    });
    void reply.code(201);
    return dto;
  });

  app.get(ROUTES.wayfindingAppPattern, async (request): Promise<WayfindingAppDto> => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    return readOrg(db, session.orgId, async (tx) => found(await loadApp(tx, id), APP));
  });

  app.patch(ROUTES.wayfindingAppPattern, async (request): Promise<WayfindingAppDto> => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    const patch = parseInput(WayfindingAppPatchSchema, request.body, 'Wayfinding app');
    return changeAsOperator(ctx, request, async (tx) => {
      // Before the row is looked up: the same answer for any id while the switch is off.
      await requireSwitchedOn(tx);
      const locked = await tx.query<{ id: string; settings: unknown }>(
        `SELECT a.id, a.settings FROM app a
         WHERE a.id = $1 AND a.org_id = app_org_id() AND ${IS_WAYFINDING_APP} FOR UPDATE`,
        [id],
      );
      const current = found(locked.rows[0], APP);
      // Judged together as the edit leaves them, whichever of them the edit names: an edit of
      // the name alone also finds a map deleted or a link revoked since the app was saved.
      const settings = await requireFit(tx, settingsOf(patch, wayfindingAppSettingsOf(current)));
      await tx.query(
        `UPDATE app
         SET name = COALESCE($2, name),
             description = CASE WHEN $3::boolean THEN $4::text ELSE description END,
             settings = $5::jsonb
         WHERE id = $1 AND org_id = app_org_id()`,
        [
          id,
          patch.name ?? null,
          patch.description !== undefined,
          patch.description ?? null,
          storedJson(settings),
        ],
      );
      const dto = await loadApp(tx, id);
      if (dto === null) throw new Error('updated Wayfinding app is not visible');
      const detail: WayfindingAppAuditDetails['app.update'] = { fields: changedFields(patch) };
      return {
        value: dto,
        audit: {
          actorType: 'operator',
          actorId: session.membershipId,
          action: 'app.update',
          objectType: 'app',
          objectId: id,
          result: 'success',
          detail,
        },
      };
    });
  });

  // Not gated by the switch: with wayfinding off an organisation can still remove what it
  // stored. Refused while a live playlist contains the app, as an app and a web page are.
  app.delete(ROUTES.wayfindingAppPattern, async (request, reply) => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    await changeAsOperator(
      ctx,
      request,
      async (tx) => {
        const locked = await tx.query(
          `SELECT 1 FROM app a
           WHERE a.id = $1 AND a.org_id = app_org_id() AND ${IS_WAYFINDING_APP} FOR UPDATE`,
          [id],
        );
        found(locked.rows[0], APP);
        const used = await tx.query<{ name: string }>(
          `SELECT p.name FROM playlist p
           WHERE p.org_id = app_org_id() AND p.deleted_at IS NULL
             AND EXISTS (SELECT 1 FROM playlist_item i
                         WHERE i.playlist_id = p.id AND i.org_id = p.org_id AND i.app_id = $1)
           ORDER BY lower(p.name), p.id LIMIT 5`,
          [id],
        );
        if (used.rows.length > 0) {
          throw appInUse(
            'This Wayfinding app is used in a playlist. Remove it from the playlist first.',
            used.rows.map((r) => ({ path: 'playlist', message: r.name.slice(0, 200) })),
          );
        }
        await tx.query(
          `DELETE FROM app a WHERE a.id = $1 AND a.org_id = app_org_id() AND ${IS_WAYFINDING_APP}`,
          [id],
        );
        const detail: WayfindingAppAuditDetails['app.delete'] = { type: WAYFINDING_APP_TYPE };
        return {
          value: undefined,
          audit: {
            actorType: 'operator',
            actorId: session.membershipId,
            action: 'app.delete',
            objectType: 'app',
            objectId: id,
            result: 'success',
            detail,
          },
        };
      },
      { constraints: ADDED_MEANWHILE },
    );
    return reply.code(204).send();
  });
}
