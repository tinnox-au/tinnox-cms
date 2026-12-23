/**
 * A map on a screen (CMS-117; docs/wayfinding-plan.md section 6.5): the app row of the type
 * `wayfinding` as its routes and the push read it, and its DTO. Outside routes/ because the
 * Wayfinding app's routes, the playlist routes and the push share it (decision D6).
 */
import {
  WAYFINDING_APP_TYPE,
  WayfindingScreenSettingsSchema,
  type WayfindingAppDto,
  type WayfindingScreenSettings,
} from '@tinnox/contracts';
import { bigintToNumber, iso } from './db-helpers.ts';

export interface WayfindingAppRow {
  id: string;
  name: string;
  description: string | null;
  settings: unknown;
  created_at: Date;
  updated_at: Date;
  usage_count: string;
}

/** Select list for `app a`; the usage count is the number of live playlists containing it. */
export const WAYFINDING_APP_COLUMNS = `a.id, a.name, a.description, a.settings,
  a.created_at, a.updated_at,
  (SELECT count(DISTINCT i.playlist_id) FROM playlist_item i
   JOIN playlist p ON p.id = i.playlist_id AND p.org_id = i.org_id
   WHERE i.app_id = a.id AND i.org_id = a.org_id AND p.deleted_at IS NULL) AS usage_count`;

/** The rows of `app a` that are Wayfinding apps: every statement that reads one carries it. */
export const IS_WAYFINDING_APP = `a.type = '${WAYFINDING_APP_TYPE}'`;

/**
 * Those of them with touch on. NULL, not false, for one stored before the setting existed (no
 * `touch` key), which `bool_or` skips.
 */
export const IS_TOUCH_MAP = `(${IS_WAYFINDING_APP} AND jsonb_typeof(a.settings -> 'touch') = 'object')`;

/**
 * The stored settings of a Wayfinding app row. They were judged by the contract when written, so
 * a failure is a server fault; the error names the row and nothing of its settings.
 */
export function wayfindingAppSettingsOf(row: {
  id: string;
  settings: unknown;
}): WayfindingScreenSettings {
  const settings = WayfindingScreenSettingsSchema.safeParse(row.settings);
  if (!settings.success) {
    throw new Error(`the stored settings of Wayfinding app ${row.id} cannot be read back`);
  }
  return settings.data;
}

export function toWayfindingAppDto(row: WayfindingAppRow): WayfindingAppDto {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    ...wayfindingAppSettingsOf(row),
    usageCount: bigintToNumber(row.usage_count),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}
