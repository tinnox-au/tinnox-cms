/**
 * Web pages on screens (CMS-18; docs/portal-v2/stage-c-web-pages.md): the app row of the type
 * `web` as the web page and playlist routes read it, its DTO, and the two switches. Outside
 * routes/ because the web page, playlist and session routes share it (decision D6).
 *
 * The address is tenant content and is treated as a secret (section 2.3): nothing here puts it,
 * or its host, into an error message, a log line or an audit detail.
 */
import { APP_TYPES, WEB_APP_TYPE, WebPageSettingsSchema, type WebPageDto } from '@tinnox/contracts';
import type { OrgReadTx } from '@tinnox/db';
import type { AppContext } from './context.ts';
import { bigintToNumber, iso } from './db-helpers.ts';
import { HttpError } from './errors.ts';

export interface WebPageRow {
  id: string;
  name: string;
  description: string | null;
  settings: unknown;
  fallback_media_id: string | null;
  created_at: Date;
  updated_at: Date;
  usage_count: string;
}

/** Select list for `app a`; the usage count is the number of live playlists containing it. */
export const WEB_PAGE_COLUMNS = `a.id, a.name, a.description, a.settings, a.fallback_media_id,
  a.created_at, a.updated_at,
  (SELECT count(DISTINCT i.playlist_id) FROM playlist_item i
   JOIN playlist p ON p.id = i.playlist_id AND p.org_id = i.org_id
   WHERE i.app_id = a.id AND i.org_id = a.org_id AND p.deleted_at IS NULL) AS usage_count`;

/** The rows of `app a` that are web pages: every statement that reads one carries it. */
export const IS_WEB_PAGE = `a.type = '${WEB_APP_TYPE}'`;
/**
 * The rows of `app a` that are built-in apps (`APP_TYPES`, a directory included): what the Apps
 * routes read and change. Named, not "not a web page", so a map (`wayfinding`, 0030) is left out:
 * hardening, since no route writes a map row yet. A map's playlist kind and DTO are the wayfinding
 * routes slice's: `has_app` and `loadPlaylistDto` in routes/playlists.ts do not handle maps yet.
 */
export const IS_BUILT_IN_APP = `a.type IN (${APP_TYPES.map((type) => `'${type}'`).join(', ')})`;

/**
 * The stored settings of a web page row. They were judged under the full address rules when
 * written and are read back under the read rules (WEB_ADDRESS_READ_RULES), so a failure is a
 * server fault. The error names the row and nothing of its settings: a parser's own error could
 * quote the address.
 */
export function webPageSettingsOf(row: { id: string; settings: unknown }): {
  url: string;
  pageWidthPx: number;
} {
  const settings = WebPageSettingsSchema.safeParse(row.settings);
  if (!settings.success) {
    throw new Error(`the stored settings of web page ${row.id} no longer pass the read rules`);
  }
  return settings.data;
}

export function toWebPageDto(row: WebPageRow): WebPageDto {
  const settings = webPageSettingsOf(row);
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    url: settings.url,
    pageWidthPx: settings.pageWidthPx,
    fallbackMediaId: row.fallback_media_id,
    usageCount: bigintToNumber(row.usage_count),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

/**
 * Whether web pages are switched on for the organisation of `tx` (section 4.2): the
 * environment's switch (WEB_PAGES_ENABLED) and the organisation's own flag, which only TINNOX's
 * staff tool writes (scripts/org-feature.ts; tinnox_app holds no UPDATE on organization). With
 * the environment's switch off the flag is not even read.
 *
 * The flag is read, not locked (tinnox_app may not lock a row of organization), so a write that
 * read it just before a switch-off commits may itself commit just after: the switch-off
 * checklist ends with a look at what is stored.
 */
export async function webPagesSwitchedOn(ctx: AppContext, tx: OrgReadTx): Promise<boolean> {
  if (!ctx.config.webPages.enabled) return false;
  const { rows } = await tx.query<{ web_pages_enabled: boolean }>(
    'SELECT web_pages_enabled FROM organization WHERE id = app_org_id()',
  );
  return rows[0]?.web_pages_enabled === true;
}

/** What the portal says on the Web pages page while the switch is off (section 4.2). */
export const WEB_PAGES_OFF_MESSAGE =
  'Web pages are not switched on for this organisation. Ask TINNOX to turn them on.';

/**
 * The refusal of a gated action while either switch is off: 409, the same whichever switch it
 * is, and decided from the caller's own organisation before the request's id is looked up, so
 * an own, an unknown and another organisation's id get the same answer. A business-rule
 * refusal, so it writes no audit row (D3).
 */
export const webPagesOff = (message: string = WEB_PAGES_OFF_MESSAGE): HttpError =>
  new HttpError('conflict', message);
