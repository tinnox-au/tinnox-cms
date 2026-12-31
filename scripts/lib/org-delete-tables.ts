/**
 * What a customer's deletion does with each table (docs/customer-deletion-design.md section 7),
 * in the order of the foreign keys. org-delete reads the table list from the database and refuses
 * to work when it holds a table that is not here: whoever adds a table decides about it here.
 */
import { joinSql, sql, type SqlFragment } from '@tinnox/db';
import type { DeletionStep } from '@tinnox/contracts';

/**
 * The newest migration these decisions were checked against. The tool refuses a database at any
 * other: an older restored copy is migrated first. Whoever adds a migration reads this file, and
 * decides about each new table, about a new column of a kept table and about a new foreign key.
 */
export const DECIDED_AT = '0044_organisation_deletion.sql';

/** Kept: the audit rows point at the organisation, and decision 8 keeps the licence records. */
export const KEPT = ['organization', 'audit_event', 'licence_grant', 'licence_offer'] as const;

/** Not touched: they hold no customer. */
export const NOT_TOUCHED = [
  'login_state',
  'player_release',
  'player_channel',
  'schema_migrations',
] as const;

/** One statement of a group. */
export interface Deletion {
  /** The tables it empties. */
  readonly tables: readonly SqlFragment[];
  /** Deletes at most `limit` rows ($1), or all of the organisation when there is no limit. */
  readonly text: SqlFragment;
  readonly limit: number | null;
  /** The statement answers one row, `rows`, with its count: its command tag counts one table only. */
  readonly counted?: true;
  /**
   * Run as tinnox_definer with the organisation as $1: the table has forced row-level security and
   * no policy, so the migrator sees no row of it.
   */
  readonly definer?: true;
}

/** Rows of one round of a table that may be large. */
const ROWS = 5000;

const rowsOf = (table: SqlFragment, limit = ROWS): Deletion => ({
  tables: [table],
  text: sql`DELETE FROM ${table} WHERE ctid = ANY (ARRAY(
    SELECT ctid FROM ${table} WHERE org_id = app_org_id() LIMIT $1))`,
  limit,
});

export interface Group {
  readonly step: DeletionStep;
  readonly deletions: readonly Deletion[];
  /** Sets tinnox.deletion_step, which opens the immutable rows of this organisation (0044). */
  readonly opens?: 'publications';
  /** Each statement may run this long: the ones whose foreign keys read other customers' rows. */
  readonly statementLimit?: SqlFragment;
}

const STATEMENT_LIMIT = sql`SET LOCAL statement_timeout = '30s'`;

const allOf = (table: SqlFragment): Deletion => ({
  tables: [table],
  text: sql`DELETE FROM ${table} WHERE org_id = app_org_id()`,
  limit: null,
});

/** Deleted by the start itself, each kind with its own audit row. */
export const START: readonly { readonly step: DeletionStep; readonly deletion: Deletion }[] = [
  {
    step: 'sessions',
    deletion: {
      tables: [sql`session`],
      text: sql`DELETE FROM public.session WHERE org_id = $1`,
      limit: null,
      definer: true,
    },
  },
  {
    // Before the members go, or are marked: afterwards nothing links them to a customer.
    step: 'pairing_claim_failures',
    deletion: {
      tables: [sql`pairing_claim_failure`],
      text: sql`DELETE FROM public.pairing_claim_failure
        WHERE membership_id IN (SELECT id FROM public.membership WHERE org_id = $1)`,
      limit: null,
      definer: true,
    },
  },
  { step: 'invites', deletion: allOf(sql`member_invite`) },
  { step: 'licence_contacts', deletion: allOf(sql`licence_contact`) },
  { step: 'billing_account', deletion: allOf(sql`billing_account`) },
];

/**
 * Right after the start: two public routes lock the first two before the member row, so not inside
 * it. The start's own tables come again, so that a row which slipped in beside the start never
 * stands in the way of the end.
 */
export const ACCESS: Group = {
  step: 'access',
  deletions: [
    {
      tables: [sql`pairing_session`],
      text: sql`DELETE FROM public.pairing_session WHERE org_id = $1`,
      limit: null,
      definer: true,
    },
    rowsOf(sql`alert_recipient`),
    ...START.map(({ deletion }) => deletion),
  ],
};

/** The groups after the files are recorded, in order. VACUUM and ANALYZE run after `plays`. */
export const GROUPS: readonly Group[] = [
  {
    step: 'plays',
    deletions: [
      {
        // A round is 500 batches with their records, at most 100 each.
        tables: [sql`play_record`, sql`play_batch`],
        text: sql`WITH round AS MATERIALIZED (
            SELECT id, display_id FROM play_batch WHERE org_id = app_org_id() LIMIT $1),
          records AS (
            DELETE FROM play_record r USING round
            WHERE r.batch = round.id AND r.display_id = round.display_id AND r.org_id = app_org_id()
            RETURNING 1),
          batches AS (
            DELETE FROM play_batch b USING round WHERE b.id = round.id AND b.org_id = app_org_id()
            RETURNING 1)
          SELECT ((SELECT count(*) FROM records) + (SELECT count(*) FROM batches))::int AS rows`,
        limit: 500,
        counted: true,
      },
      rowsOf(sql`play_quarter`),
      rowsOf(sql`play_day`),
    ],
  },
  {
    step: 'screens_and_messages',
    deletions: [
      rowsOf(sql`heartbeat_log`),
      rowsOf(sql`display_delivery`),
      rowsOf(sql`display_alert`),
      rowsOf(sql`display_update`),
      rowsOf(sql`emergency_delivery`),
      rowsOf(sql`emergency_target`),
      rowsOf(sql`emergency_message`),
      rowsOf(sql`licence_notice`),
    ],
  },
  {
    step: 'publications',
    opens: 'publications',
    statementLimit: STATEMENT_LIMIT,
    deletions: [
      rowsOf(sql`publication_map_asset`),
      rowsOf(sql`publication_asset`),
      // Each one looks for its plays among every customer's.
      rowsOf(sql`publication`, 100),
    ],
  },
  {
    step: 'screens',
    statementLimit: STATEMENT_LIMIT,
    deletions: [
      // Each one reads every customer's heartbeats of the last day.
      rowsOf(sql`player_registration`, 10),
      rowsOf(sql`display_tag`),
      rowsOf(sql`display`),
    ],
  },
  {
    step: 'content',
    deletions: [
      rowsOf(sql`schedule_event`),
      rowsOf(sql`schedule`),
      rowsOf(sql`layout_zone`),
      rowsOf(sql`layout`),
      rowsOf(sql`playlist_item`),
      rowsOf(sql`playlist`),
      rowsOf(sql`app`),
      rowsOf(sql`media_tag`),
      rowsOf(sql`tag`),
      {
        // The pages before their documents, whose delete would take them along uncounted.
        tables: [sql`media`],
        text: sql`DELETE FROM media WHERE ctid = ANY (ARRAY(
          SELECT ctid FROM media WHERE org_id = app_org_id() AND document_id IS NOT NULL LIMIT $1))`,
        limit: ROWS,
      },
      rowsOf(sql`media`),
      rowsOf(sql`folder`),
    ],
  },
  {
    step: 'maps_and_sites',
    deletions: [
      rowsOf(sql`wayfinding_link_day`),
      rowsOf(sql`wayfinding_closure`),
      rowsOf(sql`wayfinding_link`),
      {
        // Each points at the other, and a deleted map may not be updated: one statement or none.
        tables: [sql`wayfinding_map`, sql`wayfinding_map_version`],
        text: sql`WITH maps AS (DELETE FROM wayfinding_map WHERE org_id = app_org_id() RETURNING 1),
          versions AS (DELETE FROM wayfinding_map_version WHERE org_id = app_org_id() RETURNING 1)
          SELECT ((SELECT count(*) FROM maps) + (SELECT count(*) FROM versions))::int AS rows`,
        limit: null,
        counted: true,
      },
      rowsOf(sql`site`),
    ],
  },
];

/** Last, after staff have confirmed the sign-in accounts. */
export const MEMBERS: Group = { step: 'members', deletions: [allOf(sql`membership`)] };

const DELETIONS: readonly Deletion[] = [
  ...START.map(({ deletion }) => deletion),
  ...[ACCESS, ...GROUPS, MEMBERS].flatMap(({ deletions }) => deletions),
];
const tablesOf = (deletions: readonly Deletion[]): SqlFragment[] => [
  ...new Set(deletions.flatMap(({ tables }) => tables)),
];

/** Every table that holds nothing of this customer at the end. */
export const DELETED: readonly string[] = tablesOf(DELETIONS);

const countOf = (table: SqlFragment): SqlFragment =>
  sql`SELECT '${table}' AS name, count(*)::int AS rows FROM ${table} WHERE org_id = app_org_id()`;

/** One line for each table of the customer the migrator may read, deleted or kept, with its rows. */
export const COUNTS = joinSql(
  [
    ...tablesOf(DELETIONS.filter(({ definer }) => definer !== true)),
    sql`audit_event`,
    sql`licence_grant`,
    sql`licence_offer`,
  ].map(countOf),
  sql` UNION ALL `,
);

/** The same for the three tables without a policy, as tinnox_definer; $1 is the organisation. */
export const DEFINER_COUNTS = sql`
  SELECT 'session' AS name, count(*)::int AS rows FROM public.session WHERE org_id = $1
  UNION ALL SELECT 'pairing_session', count(*)::int FROM public.pairing_session WHERE org_id = $1
  UNION ALL SELECT 'pairing_claim_failure', count(*)::int FROM public.pairing_claim_failure
    WHERE membership_id IN (SELECT id FROM public.membership WHERE org_id = $1)`;
