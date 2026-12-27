/**
 * Built-in apps (stage B, slice 2): Clock, Date, Countdown, Ticker, QR code and
 * Text, and the Directory (CMS-142). An app is a row whose settings are always validated by the contract
 * schema before they are written; its type is fixed for life. Publishing copies
 * the settings into the manifest, so editing or deleting an app never changes a
 * publication.
 *
 * A web page (CMS-18) is an app row too, of the type `web`, with routes of its own
 * (./web-pages.ts), and so is a map (`wayfinding`). Every statement here leaves those types out
 * (IS_BUILT_IN_APP), so these routes neither list one nor read, change or delete one: its id
 * answers 404 here, as an id never issued.
 */
import {
  ABSOLUTE,
  AppCreateSchema,
  AppPatchSchema,
  hasTextLook,
  IdParamSchema,
  ROUTES,
  type AppDto,
  type AppListResponse,
} from '@tinnox/contracts';
import { readOrg, type OrgReadTx } from '@tinnox/db';
import type { FastifyInstance } from 'fastify';
import { APP_COLUMNS, directoriesOff, textLookOff, toAppDto, type AppRow } from '../app-rows.ts';
import { changeAsOperator, type ConstraintAnswers } from '../auth/permissions.ts';
import { operatorOf } from '../auth/session.ts';
import type { AppContext } from '../context.ts';
import { lockAtVersion } from '../document-version.ts';
import { found, HttpError, parseInput } from '../errors.ts';
import { IS_BUILT_IN_APP } from '../web-page-rows.ts';

async function loadApp(tx: OrgReadTx, id: string): Promise<AppDto | null> {
  const { rows } = await tx.query<AppRow>(
    `SELECT ${APP_COLUMNS} FROM app a
     WHERE a.id = $1 AND a.org_id = app_org_id() AND ${IS_BUILT_IN_APP}`,
    [id],
  );
  const row = rows[0];
  return row === undefined ? null : toAppDto(row);
}

const appInUse = (message: string, details?: { path: string; message: string }[]): HttpError =>
  new HttpError('app_in_use', message, details === undefined ? {} : { details });

/** A playlist took the app between the check of its delete and the DELETE. */
const ADDED_MEANWHILE = {
  playlist_item_app_fk: () => appInUse('This app has just been added to a playlist. Try again.'),
} as const satisfies ConstraintAnswers;

export function registerAppRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

  app.get(ROUTES.apps, async (request): Promise<AppListResponse> => {
    const session = operatorOf(request);
    return readOrg(db, session.orgId, async (tx) => {
      const { rows } = await tx.query<AppRow>(
        `SELECT ${APP_COLUMNS} FROM app a
         WHERE a.org_id = app_org_id() AND ${IS_BUILT_IN_APP}
         ORDER BY lower(a.name), a.id
         LIMIT $1`,
        [ABSOLUTE.maxListItems],
      );
      return { items: rows.map(toAppDto) };
    });
  });

  app.post(ROUTES.apps, async (request, reply): Promise<AppDto> => {
    const session = operatorOf(request);
    const input = parseInput(AppCreateSchema, request.body, 'app');
    const dto = await changeAsOperator(ctx, request, async (tx) => {
      // Decided after the role is checked again, before the insert (CMS-142).
      if (input.content.type === 'directory' && !ctx.config.directoryAppsEnabled) {
        throw directoriesOff();
      }
      if (hasTextLook(input.content) && !ctx.config.manifestV8Enabled) {
        throw textLookOff(input.content);
      }
      const inserted = await tx.query<{ id: string }>(
        `INSERT INTO app (org_id, type, name, description, settings)
         VALUES (app_org_id(), $1, $2, $3, $4::jsonb) RETURNING id`,
        [
          input.content.type,
          input.name,
          input.description ?? null,
          JSON.stringify(input.content.settings),
        ],
      );
      const id = inserted.rows[0]?.id;
      if (id === undefined) throw new Error('app insert returned no row');
      const created = await loadApp(tx, id);
      if (created === null) throw new Error('created app is not visible');
      return {
        value: created,
        audit: {
          actorType: 'operator',
          actorId: session.membershipId,
          action: 'app.create',
          objectType: 'app',
          objectId: id,
          result: 'success',
          detail: { type: input.content.type },
        },
      };
    });
    void reply.code(201);
    return dto;
  });

  app.get(ROUTES.appPattern, async (request): Promise<AppDto> => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    return readOrg(db, session.orgId, async (tx) => {
      const dto = found(await loadApp(tx, id), 'The app');
      return dto;
    });
  });

  app.patch(ROUTES.appPattern, async (request): Promise<AppDto> => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    const { expectedUpdatedAt, ...patch } = parseInput(AppPatchSchema, request.body, 'app');
    return changeAsOperator(ctx, request, async (tx) => {
      const locked = await tx.query<{ type: string }>(
        `SELECT a.type FROM app a
         WHERE a.id = $1 AND a.org_id = app_org_id() AND ${IS_BUILT_IN_APP} FOR UPDATE`,
        [id],
      );
      const current = found(locked.rows[0], 'The app');
      if (patch.content !== undefined && patch.content.type !== current.type) {
        throw new HttpError('validation_failed', "An app's type cannot be changed.", {
          details: [{ path: 'content.type', message: `must be ${current.type}` }],
        });
      }
      // Sent with content, which replaces every row of a directory (D24): 409 stale unless the
      // row, held by the lock above, still has the version the edit started from.
      if (expectedUpdatedAt !== undefined) await lockAtVersion(tx, 'app', id, expectedUpdatedAt);
      // An app that has a look keeps, changes or loses it with the switch off; none gains one.
      if (
        patch.content !== undefined &&
        hasTextLook(patch.content) &&
        !ctx.config.manifestV8Enabled
      ) {
        const stored = await loadApp(tx, id);
        if (stored === null || !hasTextLook(stored.content)) throw textLookOff(patch.content);
      }
      await tx.query(
        `UPDATE app
         SET name = COALESCE($2, name),
             description = CASE WHEN $3::boolean THEN $4::text ELSE description END,
             settings = COALESCE($5::jsonb, settings)
         WHERE id = $1 AND org_id = app_org_id()`,
        [
          id,
          patch.name ?? null,
          patch.description !== undefined,
          patch.description ?? null,
          patch.content === undefined ? null : JSON.stringify(patch.content.settings),
        ],
      );
      const dto = await loadApp(tx, id);
      if (dto === null) throw new Error('updated app is not visible');
      return {
        value: dto,
        audit: {
          actorType: 'operator',
          actorId: session.membershipId,
          action: 'app.update',
          objectType: 'app',
          objectId: id,
          result: 'success',
          // Field names only: settings hold operator text.
          detail: { fields: Object.keys(patch).sort() },
        },
      };
    });
  });

  // Refused while a live playlist contains the app. Publications hold a copy of
  // the settings, so they are not affected.
  app.delete(ROUTES.appPattern, async (request, reply) => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    await changeAsOperator(
      ctx,
      request,
      async (tx) => {
        const locked = await tx.query<{ type: string }>(
          `SELECT a.type FROM app a
         WHERE a.id = $1 AND a.org_id = app_org_id() AND ${IS_BUILT_IN_APP} FOR UPDATE`,
          [id],
        );
        const current = found(locked.rows[0], 'The app');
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
            'This app is used in a playlist. Remove it from the playlist first.',
            used.rows.map((r) => ({ path: 'playlist', message: r.name.slice(0, 200) })),
          );
        }
        await tx.query('DELETE FROM app WHERE id = $1 AND org_id = app_org_id()', [id]);
        return {
          value: undefined,
          audit: {
            actorType: 'operator',
            actorId: session.membershipId,
            action: 'app.delete',
            objectType: 'app',
            objectId: id,
            result: 'success',
            detail: { type: current.type },
          },
        };
      },
      { constraints: ADDED_MEANWHILE },
    );
    return reply.code(204).send();
  });
}
