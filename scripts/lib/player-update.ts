/**
 * TINNOX's staff tool for Linux player updates (docs/linux-player-update-design.md section 14.2):
 * one exported function per `player-update` command, and the argument parser the CLI
 * (scripts/player-update.ts) uses. Only TINNOX staff choose which release a display runs
 * (DEC-39); they run it from a controlled host, never from the API's host or container.
 *
 * Every command runs as tinnox_migrator (the MigratorPool of connectMigrator), in one
 * transaction with its audit row (actor 'system'), held to its row of PLAYER_UPDATE_COMMANDS:
 * - release-publish and channel-move change TINNOX's own tables, which have no organisation and
 *   no policy, so only tinnox_definer reaches them (0018). Each is one statement under asDefiner
 *   that makes the change and inserts its audit row with no organisation, returned as
 *   auditedInSql, as provisioning's `pending` does (D25). Both statements are named whole in
 *   RAW_AUDIT_INSERTS of eslint.config.js;
 * - display-assign, display-pin and display-unpin read the display's organisation (and, for the
 *   result line, its name and the organisation's) as the definer (a display that is not deleted),
 *   enter it, and write display_update as the migrator; changePreOrg writes their audit row in
 *   that organisation.
 * No audit row carries a manifest hash (scripts/lib/audit-row-scan.ts refuses a run of 32 or more
 * token characters, which is also why a product is shorter than 32 characters here).
 */
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import {
  PLAYER_UPDATE_MAX_SEQUENCE,
  PLAYER_UPDATE_PRODUCT,
  type AuditEventOf,
} from '@tinnox/contracts';
import {
  changePreOrg,
  issueAuditStatement,
  unaudited,
  type AuditInput,
  type AuditStatement,
  type OrgId,
  type OrgTx,
  type PreOrgTx,
  type TxEnd,
} from '@tinnox/db';
import { asDefiner, auditedInSql, type MigratorPool } from '@tinnox/db/migrate';
import { refuseClosed } from './closed-organisation.ts';
import { RefusedError, UsageError, lowerUuid, staffId, type StaffTerminal } from './provision.ts';

export { RefusedError, UsageError };

/**
 * The longest sequence the tool records: 8 digits. The heartbeat's version string holds 40
 * characters, and the device leaves a result out that would pass them (design 14.4, RES-117):
 * `player-device/0.5.0 r<running> f<sequence>` carries two sequences of 8 digits.
 * PLAYER_UPDATE_MAX_SEQUENCE stays the contract's and the device's limit.
 */
export const TOOL_MAX_SEQUENCE = 99_999_999;

export const USAGE = `Usage: npm run player-update -- <command> [options]
  release-publish --product <product> --sequence <n> --manifest-sha256 <hex> --keyset-version <n> --executed-by <staff>
  channel-move --product <product> --channel <name> (--sequence <n> [--first-channel] | --none) [--keyset-version <n> [--confirm-keyset-raise]] --executed-by <staff>
  display-assign --display <id> --product <product> --channel <name> --executed-by <staff>
  display-pin --display <id> --sequence <n> --executed-by <staff>
  display-unpin --display <id> --executed-by <staff>
Products: a-z, 0-9 and "-", 1 to 31. Channels: the same, 1 to 31. Sequences: 1 to ${String(TOOL_MAX_SEQUENCE)}.
Record a release only once its files are on the file host. A release record is never changed.
If no channel of this product in this environment offers the release, start with a small channel and confirm with --first-channel.
A new channel starts at the product's highest key set version. A key set version is never lowered,
and a raise of more than 1 above the channel's and the product's releases' needs --confirm-keyset-raise.
--executed-by is a work handle, never a personal e-mail address. A channel name never names a customer.`;

// ---------------------------------------------------------------- arguments

export interface ReleasePublishArgs {
  readonly product: string;
  readonly sequence: number;
  readonly manifestSha256: string;
  readonly keysetVersion: number;
  readonly executedBy: string;
}
export interface ChannelMoveArgs {
  readonly product: string;
  readonly channel: string;
  /** null: the channel offers no release (--none). */
  readonly sequence: number | null;
  /** --first-channel: offer this release even if no channel currently does. */
  readonly firstChannel: boolean;
  /**
   * Never lowers the channel's: the statement keeps the greater. null (not given): the channel's
   * own, or for a new channel the product's highest.
   */
  readonly keysetVersion: number | null;
  /** --confirm-keyset-raise: a raise of more than 1 (KEYSET_STEP) is meant. */
  readonly confirmKeysetRaise: boolean;
  readonly executedBy: string;
}
export interface DisplayAssignArgs {
  readonly displayId: string;
  readonly product: string;
  readonly channel: string;
  readonly executedBy: string;
}
export interface DisplayPinArgs {
  readonly displayId: string;
  readonly sequence: number;
  readonly executedBy: string;
}
export interface DisplayUnpinArgs {
  readonly displayId: string;
  readonly executedBy: string;
}

interface CommandArgs {
  readonly 'release-publish': ReleasePublishArgs;
  readonly 'channel-move': ChannelMoveArgs;
  readonly 'display-assign': DisplayAssignArgs;
  readonly 'display-pin': DisplayPinArgs;
  readonly 'display-unpin': DisplayUnpinArgs;
}
const COMMANDS = [
  'release-publish',
  'channel-move',
  'display-assign',
  'display-pin',
  'display-unpin',
] as const;
export type PlayerUpdateCommand = (typeof COMMANDS)[number];
interface InvocationOf<C extends PlayerUpdateCommand> {
  readonly command: C;
  readonly args: CommandArgs[C];
}
export type Invocation = {
  readonly [C in PlayerUpdateCommand]: InvocationOf<C>;
}[PlayerUpdateCommand];

const text = { type: 'string' } as const;
const OPTIONS: { readonly [C in PlayerUpdateCommand]: ParseArgsOptionsConfig } = {
  'release-publish': {
    product: text,
    sequence: text,
    'manifest-sha256': text,
    'keyset-version': text,
    'executed-by': text,
  },
  'channel-move': {
    product: text,
    channel: text,
    sequence: text,
    'first-channel': { type: 'boolean' },
    none: { type: 'boolean' },
    'keyset-version': text,
    'confirm-keyset-raise': { type: 'boolean' },
    'executed-by': text,
  },
  'display-assign': { display: text, product: text, channel: text, 'executed-by': text },
  'display-pin': { display: text, sequence: text, 'executed-by': text },
  'display-unpin': { display: text, 'executed-by': text },
};
type Values = Readonly<Record<string, string | boolean | (string | boolean)[] | undefined>>;

/** The channel's CHECK in 0018 (player_channel_name_shape). */
const CHANNEL = /^[a-z0-9][a-z0-9-]{0,30}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
/** player_release.keyset_version and player_channel.keyset_version are `integer`. */
const MAX_KEYSET_VERSION = 2_147_483_647;

/**
 * PLAYER_UPDATE_PRODUCT, and shorter than 32 characters: an audit row names the product, and
 * one of 32 or more would be a token-shaped run there (design 14.2; today's product has 19).
 */
export function product(value: string, option: string): string {
  if (!PLAYER_UPDATE_PRODUCT.test(value) || value.length >= 32) {
    throw new UsageError(
      `${option} must be a product: a-z or 0-9 first, then a-z, 0-9, "-" (1 to 31)`,
    );
  }
  return value;
}

export function channel(value: string, option: string): string {
  if (!CHANNEL.test(value)) {
    throw new UsageError(
      `${option} must be a channel name: a-z or 0-9 first, then a-z, 0-9, "-" (1 to 31)`,
    );
  }
  return value;
}

/** A whole number from `min` to `max`, written plainly: no sign, no leading zero, no exponent. */
function wholeNumber(min: number, max: number) {
  return (value: string, option: string): number => {
    const n = /^[1-9][0-9]{0,14}$/.test(value) ? Number(value) : Number.NaN;
    if (!(n >= min && n <= max))
      throw new UsageError(
        `${option} must be a whole number from ${String(min)} to ${String(max)}`,
      );
    return n;
  };
}
const contractSequence = wholeNumber(1, PLAYER_UPDATE_MAX_SEQUENCE);
export function sequence(value: string, option: string): number {
  const n = contractSequence(value, option);
  if (n > TOOL_MAX_SEQUENCE) {
    throw new UsageError(
      `${option} must be at most ${String(TOOL_MAX_SEQUENCE)} (8 digits): the heartbeat's 40-character version string cannot carry the result of a longer sequence (design 14.4, RES-117)`,
    );
  }
  return n;
}
export const keysetVersion = wholeNumber(1, MAX_KEYSET_VERSION);

function manifestSha256(value: string, option: string): string {
  if (!SHA256_HEX.test(value)) throw new UsageError(`${option} must be 64 lower-case hex digits`);
  return value;
}

function optional(values: Values, option: string): string | undefined {
  const value = values[option];
  return typeof value === 'string' ? value : undefined;
}

function required(values: Values, option: string): string {
  const value = optional(values, option);
  if (value === undefined) throw new UsageError(`--${option} is required`);
  return value;
}

/** Parses `player-update` arguments (after the script name). Throws UsageError. */
export function parseInvocation(argv: readonly string[]): Invocation {
  const command = argv[0];
  if (command === undefined || !(COMMANDS as readonly string[]).includes(command)) {
    throw new UsageError(
      command === undefined ? 'name a command' : `unknown command ${JSON.stringify(command)}`,
    );
  }
  let values: Values;
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: [...argv],
      options: OPTIONS[command as PlayerUpdateCommand],
      strict: true,
      allowPositionals: true,
    }));
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
  if (positionals.length !== 1) throw new UsageError(`${command} takes no positional value`);
  const executedBy = staffId(required(values, 'executed-by'), '--executed-by');

  switch (command as PlayerUpdateCommand) {
    case 'release-publish':
      return {
        command: 'release-publish',
        args: {
          product: product(required(values, 'product'), '--product'),
          sequence: sequence(required(values, 'sequence'), '--sequence'),
          manifestSha256: manifestSha256(required(values, 'manifest-sha256'), '--manifest-sha256'),
          keysetVersion: keysetVersion(required(values, 'keyset-version'), '--keyset-version'),
          executedBy,
        },
      };
    case 'channel-move': {
      const given = optional(values, 'sequence');
      const none = values['none'] === true;
      if ((given === undefined) === !none) {
        throw new UsageError('name exactly one of --sequence <n> or --none');
      }
      const firstChannel = values['first-channel'] === true;
      if (none && firstChannel) {
        throw new UsageError('--first-channel requires --sequence and cannot be used with --none');
      }
      const keyset = optional(values, 'keyset-version');
      if (keyset === undefined && values['confirm-keyset-raise'] === true) {
        throw new UsageError('--confirm-keyset-raise confirms a --keyset-version: name one');
      }
      return {
        command: 'channel-move',
        args: {
          product: product(required(values, 'product'), '--product'),
          channel: channel(required(values, 'channel'), '--channel'),
          sequence: given === undefined ? null : sequence(given, '--sequence'),
          firstChannel,
          keysetVersion: keyset === undefined ? null : keysetVersion(keyset, '--keyset-version'),
          confirmKeysetRaise: values['confirm-keyset-raise'] === true,
          executedBy,
        },
      };
    }
    case 'display-assign':
      return {
        command: 'display-assign',
        args: {
          displayId: lowerUuid(required(values, 'display'), '--display'),
          product: product(required(values, 'product'), '--product'),
          channel: channel(required(values, 'channel'), '--channel'),
          executedBy,
        },
      };
    case 'display-pin':
      return {
        command: 'display-pin',
        args: {
          displayId: lowerUuid(required(values, 'display'), '--display'),
          sequence: sequence(required(values, 'sequence'), '--sequence'),
          executedBy,
        },
      };
    case 'display-unpin':
      return {
        command: 'display-unpin',
        args: { displayId: lowerUuid(required(values, 'display'), '--display'), executedBy },
      };
  }
}

// ----------------------------------------------------------------- commands

export interface Result {
  /** What the CLI prints, line by line. */
  readonly lines: readonly string[];
}

/** The audit actions the tool writes; the last column of PLAYER_UPDATE_COMMANDS names them. */
export type PlayerUpdateAuditAction =
  | 'player_release.publish'
  | 'player_channel.move'
  | 'player_update.assign'
  | 'player_update.pin'
  | 'player_update.unpin';

type DisplayAudit = {
  readonly [A in 'player_update.assign' | 'player_update.pin' | 'player_update.unpin']: Pick<
    AuditEventOf<A>,
    'action' | 'objectType' | 'objectId' | 'detail'
  >;
}['player_update.assign' | 'player_update.pin' | 'player_update.unpin'];

/** The audit event of a display command; changePreOrg writes it in the display's organisation. */
function systemEvent(event: DisplayAudit): AuditInput {
  return { actorType: 'system', actorId: null, result: 'success', ...event };
}

/** Records a release whose files are already on the file host. Never changes one. */
export async function releasePublish(
  pool: MigratorPool,
  args: ReleasePublishArgs,
): Promise<Result> {
  return changePreOrg(pool, playerUpdateStatement('release-publish'), async (tx) => {
    const published = await asDefiner(pool, tx, (definer) =>
      definer.query(
        `WITH changed AS (
         INSERT INTO public.player_release (product, sequence, manifest_sha256, keyset_version)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (product, sequence) DO NOTHING
         RETURNING product, sequence, keyset_version
       )
       INSERT INTO public.audit_event (org_id, actor_type, actor_id, action, object_type, object_id, result, detail)
       SELECT NULL, 'system', NULL, 'player_release.publish', 'player_release', changed.product || '/' || changed.sequence, 'success',
              jsonb_build_object('keysetVersion', changed.keyset_version, 'executedBy', $5::text)
       FROM changed`,
        [args.product, args.sequence, args.manifestSha256, args.keysetVersion, args.executedBy],
      ),
    );
    if ((published.rowCount ?? 0) === 0) {
      const release = `release ${args.product}/${String(args.sequence)}`;
      const stored = await asDefiner(pool, tx, async (definer) => {
        const { rows } = await definer.query<{ manifest_sha256: string }>(
          'SELECT manifest_sha256 FROM public.player_release WHERE product = $1 AND sequence = $2',
          [args.product, args.sequence],
        );
        return rows[0]?.manifest_sha256;
      });
      throw new RefusedError(
        stored === args.manifestSha256
          ? `${release} is already recorded with the same hash: nothing to do`
          : `${release} is already recorded with a different hash, and a record is never changed: publish the next sequence`,
      );
    }
    return {
      value: { lines: [`Release ${args.product}/${String(args.sequence)} recorded.`] },
      audit: auditedInSql(published, 'player_release.publish'),
    };
  });
}

/**
 * How far one channel-move may raise a key set version above the higher of the channel's and the
 * product's highest recorded release's without --confirm-keyset-raise: a mistyped raise cannot
 * be taken back, and every display of the channel would wait for a key set that does not exist.
 */
const KEYSET_STEP = 1;

/**
 * Creates a channel or moves it to another release, or to none. Its key set version is never
 * lowered: the statement keeps the greater of the stored one and the one given. A new channel
 * given none starts at the product's highest (over its channels and its recorded releases).
 */
export async function channelMove(pool: MigratorPool, args: ChannelMoveArgs): Promise<Result> {
  return changePreOrg(pool, playerUpdateStatement('channel-move'), async (tx) => {
    const moved = await asDefiner(pool, tx, async (definer) => {
      // Release records are never deleted, so one found here is there at the move.
      if (args.sequence !== null) {
        const { rows } = await definer.query(
          'SELECT 1 FROM public.player_release WHERE product = $1 AND sequence = $2',
          [args.product, args.sequence],
        );
        if (rows.length === 0) {
          throw new RefusedError(
            `no release ${args.product}/${String(args.sequence)} is recorded: run release-publish first`,
          );
        }
      }
      // Serialize moves of this product through commit, including --none. Otherwise another
      // channel could stop offering the release between the check and the move. Each
      // environment has its own database.
      await definer.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('tinnox.player_channel:' || $1, 0))",
        [args.product],
      );
      const { rows: known } = await definer.query<{
        stored: number | null;
        channels: number | null;
        releases: number | null;
        already_offered: boolean;
      }>(
        `SELECT (SELECT keyset_version FROM public.player_channel WHERE product = $1 AND name = $2) AS stored,
                (SELECT max(keyset_version) FROM public.player_channel WHERE product = $1) AS channels,
                (SELECT max(keyset_version) FROM public.player_release WHERE product = $1) AS releases,
                EXISTS (SELECT 1 FROM public.player_channel
                        WHERE product = $1 AND sequence = $3) AS already_offered`,
        [args.product, args.channel, args.sequence],
      );
      // Include this channel. Repeating its sequence or raising only its key set offers nothing new.
      const firstOffer = args.sequence !== null && !known[0]?.already_offered;
      if (firstOffer && !args.firstChannel) {
        throw new RefusedError(
          `no other channel offers release ${args.product}/${String(args.sequence)} in this environment. Every unpinned screen on ${args.channel} will take it at its next check. Move a small channel first. Add --first-channel to confirm this first offer.`,
        );
      }
      const stored = known[0]?.stored ?? null;
      const releases = known[0]?.releases ?? 1;
      // What the channel holds before this move: its own, or for a new one the product's highest.
      const before = stored ?? Math.max(known[0]?.channels ?? 1, releases);
      // A new channel never starts below the product's highest: greatest() guards only a stored row.
      const given =
        stored === null
          ? Math.max(args.keysetVersion ?? before, before)
          : (args.keysetVersion ?? before);
      const ceiling = Math.max(before, releases) + KEYSET_STEP;
      if (given > ceiling && !args.confirmKeysetRaise) {
        throw new RefusedError(
          `--keyset-version ${String(given)} is more than ${String(KEYSET_STEP)} above ${String(ceiling - KEYSET_STEP)} (the channel's and the product's releases'), and a key set version is never lowered: add --confirm-keyset-raise if it is meant`,
        );
      }
      const statement = await definer.query(
        `WITH previous AS (
         SELECT c.sequence, c.keyset_version FROM public.player_channel c WHERE c.product = $1 AND c.name = $2
       ), changed AS (
         INSERT INTO public.player_channel AS c (product, name, sequence, keyset_version)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (product, name) DO UPDATE
           SET sequence = EXCLUDED.sequence, keyset_version = greatest(c.keyset_version, EXCLUDED.keyset_version)
           WHERE (c.sequence, c.keyset_version) IS DISTINCT FROM (EXCLUDED.sequence, greatest(c.keyset_version, EXCLUDED.keyset_version))
         RETURNING c.product, c.name, c.sequence, c.keyset_version
       )
       INSERT INTO public.audit_event (org_id, actor_type, actor_id, action, object_type, object_id, result, detail)
       SELECT NULL, 'system', NULL, 'player_channel.move', 'player_channel', changed.product || '/' || changed.name, 'success',
              jsonb_build_object('sequence', changed.sequence, 'previousSequence', (SELECT previous.sequence FROM previous),
                                 'keysetVersion', changed.keyset_version,
                                 'previousKeysetVersion', (SELECT previous.keyset_version FROM previous), 'executedBy', $5::text)
       FROM changed`,
        [args.product, args.channel, args.sequence, given, args.executedBy],
      );
      // tinnox_definer may insert into audit_event and not read it, so the channel is read back.
      const { rows } = await definer.query<{ keyset_version: number }>(
        'SELECT keyset_version FROM public.player_channel WHERE product = $1 AND name = $2',
        [args.product, args.channel],
      );
      return { statement, stored, before, firstOffer, keyset: rows[0]?.keyset_version };
    });
    const offers = args.sequence === null ? 'no release' : `release ${String(args.sequence)}`;
    // The channel already offered this, with this key set version or a higher one: the
    // statement changed no row and wrote no audit row.
    if ((moved.statement.rowCount ?? 0) === 0) {
      return {
        value: {
          lines: [
            `Channel ${args.product}/${args.channel} already offers ${offers}, key set version ${String(moved.keyset)}; nothing changed.`,
          ],
        },
        audit: unaudited('nothing_changed'),
      };
    }
    const confirmation = moved.firstOffer ? ' Confirmed with --first-channel.' : '';
    const was =
      moved.stored !== null
        ? `was ${String(moved.stored)}`
        : args.keysetVersion !== null && args.keysetVersion < moved.before
          ? `a new channel: --keyset-version ${String(args.keysetVersion)} raised to the product's highest`
          : 'a new channel';
    return {
      value: {
        lines: [
          `Channel ${args.product}/${args.channel} offers ${offers}, key set version ${String(moved.keyset)} (${was}).${confirmation}`,
        ],
      },
      audit: auditedInSql(moved.statement, 'player_channel.move'),
    };
  });
}

/** A customer's name for a terminal: JSON quoting, with C1 and bidi controls escaped too. */
const quoted = (name: string): string =>
  JSON.stringify(name).replace(
    /[\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );

/** A display's row of display_update; pinned_sequence is a bigint, which arrives as text. */
interface DisplayUpdateRow {
  readonly product: string;
  readonly channel: string;
  readonly pinned_sequence: string | null;
}

/**
 * The display's organisation, its name and the organisation's name, read as the definer: a
 * display that exists and is not deleted. Then that organisation is entered, and the display's
 * row of display_update locked. `display` names the screen and whose it is in every result line,
 * so a wrong id pasted from another ticket shows (names quoted: they are the customer's text).
 */
async function displayUpdateRow(
  pool: MigratorPool,
  displayId: string,
  pre: PreOrgTx,
  enterOrg: (orgId: OrgId) => Promise<OrgTx>,
): Promise<{
  readonly tx: OrgTx;
  readonly current: DisplayUpdateRow | undefined;
  readonly display: string;
}> {
  const display = await asDefiner(
    pool,
    pre,
    async (definer) =>
      (
        await definer.query<{ org_id: string; name: string; org_name: string }>(
          `SELECT d.org_id, d.name, o.name AS org_name
           FROM public.display d JOIN public.organization o ON o.id = d.org_id
           WHERE d.id = $1 AND d.deleted_at IS NULL`,
          [displayId],
        )
      ).rows[0],
  );
  if (display === undefined) throw new RefusedError('no display has this id, or it is deleted');
  const tx = await enterOrg(display.org_id);
  // The organisation's row before the display's, as a deletion takes them (CMS-195).
  await refuseClosed(tx, { lock: true });
  // Again inside the organisation, locked, so a deletion cannot commit before this change does.
  const live = await tx.query(
    'SELECT 1 FROM display WHERE id = $1 AND org_id = app_org_id() AND deleted_at IS NULL FOR SHARE',
    [displayId],
  );
  if (live.rows.length === 0) throw new RefusedError('no display has this id, or it is deleted');
  const current = (
    await tx.query<DisplayUpdateRow>(
      `SELECT product, channel, pinned_sequence FROM display_update
       WHERE display_id = $1 AND org_id = app_org_id() FOR UPDATE`,
      [displayId],
    )
  ).rows[0];
  return {
    tx,
    current,
    display: `Display ${displayId} (${quoted(display.name)} of ${quoted(display.org_name)})`,
  };
}

/** Puts a display on a channel, or moves it to another; its pin stays. */
export async function displayAssign(pool: MigratorPool, args: DisplayAssignArgs): Promise<Result> {
  return changePreOrg(pool, playerUpdateStatement('display-assign'), async (pre, enterOrg) => {
    // Channels are never deleted, so one found here is there at the write.
    const found = await asDefiner(pool, pre, async (definer) => {
      const { rows } = await definer.query(
        'SELECT 1 FROM public.player_channel WHERE product = $1 AND name = $2',
        [args.product, args.channel],
      );
      return rows.length > 0;
    });
    if (!found) {
      throw new RefusedError(
        `no channel ${args.product}/${args.channel}: create it with channel-move first`,
      );
    }
    const { tx, current, display } = await displayUpdateRow(pool, args.displayId, pre, enterOrg);
    if (
      current !== undefined &&
      current.product === args.product &&
      current.channel === args.channel
    ) {
      return {
        value: {
          lines: [`${display} already follows ${args.product}/${args.channel}; nothing changed.`],
        },
        audit: unaudited('nothing_changed'),
      };
    }
    // A pin names a release of the display's product, which a move to another product would break.
    if (
      current !== undefined &&
      current.pinned_sequence !== null &&
      current.product !== args.product
    ) {
      throw new RefusedError(
        `display ${args.displayId} is pinned to ${current.product}/${current.pinned_sequence}: run display-unpin before moving it to another product`,
      );
    }
    await tx.query(
      `INSERT INTO display_update (display_id, org_id, product, channel)
       VALUES ($1, app_org_id(), $2, $3)
       ON CONFLICT (display_id) DO UPDATE SET product = EXCLUDED.product, channel = EXCLUDED.channel`,
      [args.displayId, args.product, args.channel],
    );
    return {
      value: { lines: [`${display} follows ${args.product}/${args.channel}.`] },
      audit: systemEvent({
        action: 'player_update.assign',
        objectType: 'display',
        objectId: args.displayId,
        detail: { product: args.product, channel: args.channel, executedBy: args.executedBy },
      }),
    };
  });
}

/** Pins an assigned display to a release of its product, whatever its channel offers (UPD-05). */
export async function displayPin(pool: MigratorPool, args: DisplayPinArgs): Promise<Result> {
  return changePreOrg(pool, playerUpdateStatement('display-pin'), async (pre, enterOrg) => {
    const { tx, current, display } = await displayUpdateRow(pool, args.displayId, pre, enterOrg);
    if (current === undefined) {
      throw new RefusedError(`display ${args.displayId} is not assigned: run display-assign first`);
    }
    if (current.pinned_sequence === String(args.sequence)) {
      return {
        value: {
          lines: [
            `${display} is already pinned to ${current.product}/${current.pinned_sequence}; nothing changed.`,
          ],
        },
        audit: unaudited('nothing_changed'),
      };
    }
    // Release records are never deleted, so one found here is there at the write.
    const recorded = await asDefiner(pool, tx, async (definer) => {
      const { rows } = await definer.query(
        'SELECT 1 FROM public.player_release WHERE product = $1 AND sequence = $2',
        [current.product, args.sequence],
      );
      return rows.length > 0;
    });
    if (!recorded) {
      throw new RefusedError(
        `no release ${current.product}/${String(args.sequence)} is recorded: a pin names a release of the display's product (${current.product})`,
      );
    }
    await tx.query(
      'UPDATE display_update SET pinned_sequence = $2 WHERE display_id = $1 AND org_id = app_org_id()',
      [args.displayId, args.sequence],
    );
    return {
      value: {
        lines: [`${display} pinned to ${current.product}/${String(args.sequence)}.`],
      },
      audit: systemEvent({
        action: 'player_update.pin',
        objectType: 'display',
        objectId: args.displayId,
        detail: { sequence: args.sequence, executedBy: args.executedBy },
      }),
    };
  });
}

/** Takes a display's pin away: it follows its channel again. */
export async function displayUnpin(pool: MigratorPool, args: DisplayUnpinArgs): Promise<Result> {
  return changePreOrg(pool, playerUpdateStatement('display-unpin'), async (pre, enterOrg) => {
    const { tx, current, display } = await displayUpdateRow(pool, args.displayId, pre, enterOrg);
    if (current === undefined) {
      throw new RefusedError(`display ${args.displayId} is not assigned: run display-assign first`);
    }
    if (current.pinned_sequence === null) {
      return {
        value: { lines: [`${display} has no pin; nothing changed.`] },
        audit: unaudited('nothing_changed'),
      };
    }
    await tx.query(
      'UPDATE display_update SET pinned_sequence = NULL WHERE display_id = $1 AND org_id = app_org_id()',
      [args.displayId],
    );
    return {
      value: {
        lines: [`${display} follows ${current.product}/${current.channel} again.`],
      },
      audit: systemEvent({
        action: 'player_update.unpin',
        objectType: 'display',
        objectId: args.displayId,
        detail: { executedBy: args.executedBy },
      }),
    };
  });
}

type PlayerUpdateCommandTable = {
  readonly [C in PlayerUpdateCommand]: {
    readonly run: (pool: MigratorPool, args: CommandArgs[C]) => Promise<Result>;
    readonly audits: readonly [PlayerUpdateAuditAction, ...PlayerUpdateAuditAction[]];
  };
};

/**
 * Every player-update command: the function the CLI runs for it, and the one audit action it
 * writes. tests/integration/player-update-tool.test.ts goes through this table and fails each
 * action in turn, as tests/integration/provision-member.test.ts does for PROVISION_COMMANDS.
 */
export const PLAYER_UPDATE_COMMANDS = {
  // The two commands on TINNOX's own tables: one statement writes the change and its row.
  'release-publish': { run: releasePublish, audits: ['player_release.publish'] },
  'channel-move': { run: channelMove, audits: ['player_channel.move'] },
  'display-assign': { run: displayAssign, audits: ['player_update.assign'] },
  'display-pin': { run: displayPin, audits: ['player_update.pin'] },
  'display-unpin': { run: displayUnpin, audits: ['player_update.unpin'] },
} as const satisfies PlayerUpdateCommandTable;

/**
 * The statement a change of `command` is held to: the audits of its row in
 * PLAYER_UPDATE_COMMANDS, which changePreOrg compares with what the change recorded before
 * COMMIT, as provisionStatement does for provisioning.
 */
export function playerUpdateStatement(command: PlayerUpdateCommand): AuditStatement {
  // A name the type checker did not read reaches no row.
  if (!Object.hasOwn(PLAYER_UPDATE_COMMANDS, command)) {
    throw new Error(
      `no player-update command is called ${String(command)}: a command gets its row in PLAYER_UPDATE_COMMANDS (scripts/lib/player-update.ts) with the audit action it writes, and its case in tests/integration/player-update-tool.test.ts`,
    );
  }
  const row: { readonly audits: readonly PlayerUpdateAuditAction[] } =
    PLAYER_UPDATE_COMMANDS[command];
  return issueAuditStatement({
    stated: { actions: row.audits },
    statedIn: `the audits of ${command} in PLAYER_UPDATE_COMMANDS (scripts/lib/player-update.ts)`,
  });
}

function runCommand<C extends PlayerUpdateCommand>(
  pool: MigratorPool,
  call: InvocationOf<C>,
): Promise<Result> {
  const table: PlayerUpdateCommandTable = PLAYER_UPDATE_COMMANDS;
  return table[call.command].run(pool, call.args);
}

/** Runs one parsed invocation through PLAYER_UPDATE_COMMANDS: the CLI has no dispatch of its own. */
export function runInvocation(pool: MigratorPool, call: Invocation): Promise<Result> {
  return runCommand(pool, call);
}

/** What a run that did not confirm tells staff: the command may or may not have been applied. */
export const OUTCOME_UNKNOWN =
  'outcome unknown: read the audit log (as the database administrator) before running again';

/** Prints how a command ended and returns the exit code: 0 done, 1 refused, failed or unknown. */
export function reportEnd(ended: TxEnd<Result>, terminal: StaffTerminal): 0 | 1 {
  switch (ended.end) {
    case 'committed':
      for (const line of ended.value.lines) terminal.log(line);
      return 0;
    case 'rolled_back':
      if (ended.error instanceof RefusedError) terminal.error(`refused: ${ended.error.message}`);
      else terminal.error(ended.error instanceof Error ? ended.error.message : ended.error);
      return 1;
    case 'unknown':
      terminal.error(OUTCOME_UNKNOWN);
      return 1;
  }
}
