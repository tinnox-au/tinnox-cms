/**
 * Web pages on screens (CMS-18; docs/portal-v2/stage-c-web-pages.md sections 2, 4.2 and 4.3). A
 * web page is an app row of the type `web`: a name, a public https address, a page width and,
 * if the member wishes, a fallback image of the library. Nothing is uploaded.
 *
 * - THE SERVER NEVER FETCHES OR RESOLVES THE ADDRESS (W12). It is judged as text by the shared
 *   validator, stored as its canonical `href`, and sent to the organisation's own members and,
 *   from build step 6, to its own screens. Lint refuses every outbound request API in this file
 *   (the outbound rule of eslint.config.js; scripts/lib/server-no-fetch.test.ts).
 * - The address is treated as a secret link (section 2.3, W10): it is in no log line, error
 *   message or audit detail. The audit rows are `app.create`, `app.update` and `app.delete`
 *   with `{ type: 'web' }` or the names of the fields that changed.
 * - Create and edit are refused while either switch is off (web-page-rows.ts). The list, the
 *   single read and the delete answer while it is off, so an organisation can still see and
 *   remove the addresses it stored.
 */
import {
  ABSOLUTE,
  IdParamSchema,
  ROUTES,
  WEB_APP_TYPE,
  WEB_PAGE_FIELDS,
  webPageCreateSchema,
  webPagePatchSchema,
  type WebAppAuditDetails,
  type WebPageDto,
  type WebPageField,
  type WebPageListResponse,
} from '@tinnox/contracts';
import { readOrg, type OrgReadTx, type OrgTx } from '@tinnox/db';
import type { FastifyInstance } from 'fastify';
import { changeAsOperator, type ConstraintAnswers } from '../auth/permissions.ts';
import { operatorOf } from '../auth/session.ts';
import type { AppContext } from '../context.ts';
import { found, HttpError, parseInput } from '../errors.ts';
import {
  IS_WEB_PAGE,
  toWebPageDto,
  WEB_PAGE_COLUMNS,
  webPageSettingsOf,
  webPagesOff,
  webPagesSwitchedOn,
  type WebPageRow,
} from '../web-page-rows.ts';

async function loadWebPage(tx: OrgReadTx, id: string): Promise<WebPageDto | null> {
  const { rows } = await tx.query<WebPageRow>(
    `SELECT ${WEB_PAGE_COLUMNS} FROM app a
     WHERE a.id = $1 AND a.org_id = app_org_id() AND ${IS_WEB_PAGE}`,
    [id],
  );
  const row = rows[0];
  return row === undefined ? null : toWebPageDto(row);
}

/**
 * The one answer to a fallback that is not a ready image of the caller's library: an id never
 * issued, another organisation's, a video, a document or one of its pages, an image still being
 * checked or failed, a deleted one. The same for all, so the answer never says that an id exists
 * elsewhere (DEC-35).
 */
const fallbackRefused = (): HttpError =>
  new HttpError('validation_failed', 'The web page is not valid.', {
    details: [{ path: 'fallbackMediaId', message: 'Choose a ready image from your library.' }],
  });

/**
 * The image was deleted between the check below and the write, or the check was wrong: the
 * database's own key (0024) refuses another organisation's id, a page's and an unknown one.
 */
const FALLBACK_GONE = {
  app_fallback_media_fk: fallbackRefused,
} as const satisfies ConstraintAnswers;

/**
 * Refuses a fallback that is not a ready image of the caller's organisation (the database checks
 * only the organisation and that it is not a document's page: design section 9.2, choice 3). The
 * row is held until commit, so the image cannot be deleted before the web page names it; after
 * that the media delete route refuses while it does.
 */
async function requireFallbackImage(tx: OrgTx, mediaId: string | null): Promise<void> {
  if (mediaId === null) return;
  const image = await tx.query(
    `SELECT 1 FROM media
     WHERE id = $1 AND org_id = app_org_id() AND deleted_at IS NULL AND document_id IS NULL
       AND kind = 'image' AND status = 'ready'
     FOR KEY SHARE`,
    [mediaId],
  );
  if (image.rowCount !== 1) throw fallbackRefused();
}

const webPageInUse = (message: string, details?: { path: string; message: string }[]): HttpError =>
  new HttpError('app_in_use', message, details === undefined ? {} : { details });

/** A playlist took the web page between the check of its delete and the DELETE. */
const ADDED_MEANWHILE = {
  playlist_item_app_fk: () =>
    webPageInUse('This web page has just been added to a playlist. Try again.'),
} as const satisfies ConstraintAnswers;

/** The fields a patch names, in the closed list's order: names only, never a value. */
function changedFields(patch: object): WebPageField[] {
  return WEB_PAGE_FIELDS.filter((field) => Object.hasOwn(patch, field));
}

export function registerWebPageRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, config } = ctx;
  // The full rules of section 2.2: TINNOX's own domains from the API's origins, and the
  // end-to-end stack's suffix, which production cannot set. Built once: the rules are checked
  // when the schemas are made.
  const CreateSchema = webPageCreateSchema(config.webPages.addressRules);
  const PatchSchema = webPagePatchSchema(config.webPages.addressRules);

  // Every role reads the list (org.read), also while the switch is off (section 4.2).
  app.get(ROUTES.webPages, async (request): Promise<WebPageListResponse> => {
    const session = operatorOf(request);
    return readOrg(db, session.orgId, async (tx) => {
      const { rows } = await tx.query<WebPageRow>(
        `SELECT ${WEB_PAGE_COLUMNS} FROM app a
         WHERE a.org_id = app_org_id() AND ${IS_WEB_PAGE}
         ORDER BY lower(a.name), a.id
         LIMIT $1`,
        [ABSOLUTE.maxListItems],
      );
      // A row whose stored settings no longer pass the read rules (which only a later
      // tightening of the rules could make) is left out and logged by its id, as publishing
      // leaves out an app it cannot read: one such row must not hide every other.
      const items: WebPageDto[] = [];
      for (const row of rows) {
        try {
          items.push(toWebPageDto(row));
        } catch {
          request.log.error({ webPageId: row.id }, 'a stored web page cannot be read back');
        }
      }
      return { items };
    });
  });

  app.post(ROUTES.webPages, async (request, reply): Promise<WebPageDto> => {
    const session = operatorOf(request);
    const input = parseInput(CreateSchema, request.body, 'web page');
    const dto = await changeAsOperator(
      ctx,
      request,
      async (tx) => {
        if (!(await webPagesSwitchedOn(ctx, tx))) throw webPagesOff();
        await requireFallbackImage(tx, input.fallbackMediaId);
        const inserted = await tx.query<{ id: string }>(
          `INSERT INTO app (org_id, type, name, description, settings, fallback_media_id)
           VALUES (app_org_id(), $1, $2, $3, $4::jsonb, $5) RETURNING id`,
          [
            WEB_APP_TYPE,
            input.name,
            input.description ?? null,
            // The canonical href the validator returned, never the text as entered.
            JSON.stringify({ url: input.url, pageWidthPx: input.pageWidthPx }),
            input.fallbackMediaId,
          ],
        );
        const id = inserted.rows[0]?.id;
        if (id === undefined) throw new Error('web page insert returned no row');
        const created = await loadWebPage(tx, id);
        if (created === null) throw new Error('created web page is not visible');
        const detail: WebAppAuditDetails['app.create'] = { type: WEB_APP_TYPE };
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
      },
      { constraints: FALLBACK_GONE },
    );
    void reply.code(201);
    return dto;
  });

  app.get(ROUTES.webPagePattern, async (request): Promise<WebPageDto> => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    return readOrg(db, session.orgId, async (tx) => {
      const dto = found(await loadWebPage(tx, id), 'The web page');
      return dto;
    });
  });

  app.patch(ROUTES.webPagePattern, async (request): Promise<WebPageDto> => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    const patch = parseInput(PatchSchema, request.body, 'web page');
    return changeAsOperator(
      ctx,
      request,
      async (tx) => {
        // Before the row is looked up: the same answer for any id while the switch is off.
        if (!(await webPagesSwitchedOn(ctx, tx))) throw webPagesOff();
        const locked = await tx.query<{ id: string; settings: unknown }>(
          `SELECT a.id, a.settings FROM app a
           WHERE a.id = $1 AND a.org_id = app_org_id() AND ${IS_WEB_PAGE} FOR UPDATE`,
          [id],
        );
        const current = found(locked.rows[0], 'The web page');
        if (patch.fallbackMediaId !== undefined) {
          await requireFallbackImage(tx, patch.fallbackMediaId);
        }
        const settings =
          patch.url === undefined && patch.pageWidthPx === undefined
            ? null
            : {
                // The stored settings are read only when the patch leaves one of the two out.
                ...(patch.url !== undefined && patch.pageWidthPx !== undefined
                  ? {}
                  : webPageSettingsOf(current)),
                ...definedSettings(patch),
              };
        await tx.query(
          `UPDATE app
           SET name = COALESCE($2, name),
               description = CASE WHEN $3::boolean THEN $4::text ELSE description END,
               settings = COALESCE($5::jsonb, settings),
               fallback_media_id = CASE WHEN $6::boolean THEN $7::uuid ELSE fallback_media_id END
           WHERE id = $1 AND org_id = app_org_id()`,
          [
            id,
            patch.name ?? null,
            patch.description !== undefined,
            patch.description ?? null,
            settings === null ? null : JSON.stringify(settings),
            patch.fallbackMediaId !== undefined,
            patch.fallbackMediaId ?? null,
          ],
        );
        const dto = await loadWebPage(tx, id);
        if (dto === null) throw new Error('updated web page is not visible');
        // Field names only, from the closed list: the address is a value, and never here.
        const detail: WebAppAuditDetails['app.update'] = { fields: changedFields(patch) };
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
      },
      { constraints: FALLBACK_GONE },
    );
  });

  // Not gated by the switch: with web pages off an organisation can still remove the addresses
  // it stored, which may be secret links (sections 2.3 and 4.2). Refused while a live playlist
  // contains the web page, as an app is.
  app.delete(ROUTES.webPagePattern, async (request, reply) => {
    const session = operatorOf(request);
    const { id } = parseInput(IdParamSchema, request.params, 'address');
    await changeAsOperator(
      ctx,
      request,
      async (tx) => {
        const locked = await tx.query(
          `SELECT 1 FROM app a
           WHERE a.id = $1 AND a.org_id = app_org_id() AND ${IS_WEB_PAGE} FOR UPDATE`,
          [id],
        );
        found(locked.rows[0], 'The web page');
        const used = await tx.query<{ name: string }>(
          `SELECT p.name FROM playlist p
           WHERE p.org_id = app_org_id() AND p.deleted_at IS NULL
             AND EXISTS (SELECT 1 FROM playlist_item i
                         WHERE i.playlist_id = p.id AND i.org_id = p.org_id AND i.app_id = $1)
           ORDER BY lower(p.name), p.id LIMIT 5`,
          [id],
        );
        if (used.rows.length > 0) {
          throw webPageInUse(
            'This web page is used in a playlist. Remove it from the playlist first.',
            used.rows.map((r) => ({ path: 'playlist', message: r.name.slice(0, 200) })),
          );
        }
        await tx.query(
          `DELETE FROM app a WHERE a.id = $1 AND a.org_id = app_org_id() AND ${IS_WEB_PAGE}`,
          [id],
        );
        const detail: WebAppAuditDetails['app.delete'] = { type: WEB_APP_TYPE };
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

/** The settings a patch names; a field left out keeps its stored value. */
function definedSettings(patch: { url?: string | undefined; pageWidthPx?: number | undefined }): {
  url?: string;
  pageWidthPx?: number;
} {
  return {
    ...(patch.url === undefined ? {} : { url: patch.url }),
    ...(patch.pageWidthPx === undefined ? {} : { pageWidthPx: patch.pageWidthPx }),
  };
}
