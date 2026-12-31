/**
 * TINNOX's staff tool for the per-organisation feature switches (CMS-18; decision G of
 * docs/portal-v2/stage-c-web-pages.md, sections 4.2 and 7; wayfinding maps, CMS-116 decision
 * W16): the one command `set`, and the
 * argument parser the CLI (scripts/org-feature.ts) uses. Only TINNOX staff switch a feature on
 * or off for an organisation, on its written request; they run this from a controlled host,
 * never from the API's host or container (AGENTS.md section 1, "Hosts").
 *
 * The command runs as tinnox_migrator (the MigratorPool of connectMigrator), in one transaction:
 * - it reads the organisation by its id as tinnox_definer (asDefiner), which is how an offline
 *   tool gets the OrgId of an organisation that exists (D25). The statement selects the
 *   organisation's own id under the name `org_id`: on `organization` the row's id is its
 *   organisation;
 * - it enters that organisation and sets the flag as the migrator, in one conditional UPDATE
 *   (tinnox_app holds no UPDATE on organization, so no route can write it);
 * - changePreOrg writes the audit row `org.feature_set` in that organisation before COMMIT,
 *   held to the row of ORG_FEATURE_COMMANDS, so the flag and its row commit together or not at
 *   all. A run that finds the flag already so changes nothing and writes no row.
 *
 * The audit row carries the feature, its new value, the reference of the organisation's request
 * and the staff id; never a name.
 */
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import type { AuditEventOf, OrgFeature } from '@tinnox/contracts';
import {
  changePreOrg,
  issueAuditStatement,
  sql,
  unaudited,
  type SqlFragment,
  type AuditInput,
  type AuditStatement,
  type TxEnd,
} from '@tinnox/db';
import { asDefiner, type MigratorPool } from '@tinnox/db/migrate';
import { refuseClosed } from './closed-organisation.ts';
import {
  RefusedError,
  UsageError,
  lowerUuid,
  reference,
  staffId,
  type StaffTerminal,
} from './provision.ts';

export { RefusedError, UsageError };

/**
 * The features as staff type them: the feature, its words, and the one statement that sets its
 * column. A closed table: no name or statement is built. Wayfinding maps (CMS-116, decision W16)
 * are the second: switching them off also stops the organisation's public map links at once
 * (sec.wayfinding_link_by_token_hash finds no link of an organisation switched off).
 */
const FEATURES = {
  'web-pages': {
    feature: 'web_pages',
    label: 'Web pages',
    plural: true,
    set: sql`UPDATE organization SET web_pages_enabled = $1
       WHERE id = app_org_id() AND web_pages_enabled IS DISTINCT FROM $1`,
    on: 'The API reads the flag on each request: no release is needed.',
    off: 'Stored web pages stay listed and can be deleted. Now push to every screen of this organisation that shows a web page.',
  },
  wayfinding: {
    feature: 'wayfinding',
    label: 'Wayfinding',
    plural: false,
    set: sql`UPDATE organization SET wayfinding_enabled = $1
       WHERE id = app_org_id() AND wayfinding_enabled IS DISTINCT FROM $1`,
    on: 'The API reads the flag on each request: no release is needed. Links published before a switch-off answer again.',
    off: 'Its public map links stopped answering. Stored maps stay listed and can be deleted, withdrawn or have their links revoked.',
  },
} as const satisfies Record<
  string,
  {
    readonly feature: OrgFeature;
    readonly label: string;
    readonly plural: boolean;
    readonly set: SqlFragment;
    readonly on: string;
    readonly off: string;
  }
>;
type FeatureName = keyof typeof FEATURES;

export const USAGE = `Usage: npm run org-feature -- set <feature> <on|off> --org <organisation id> --request-ref <reference> --executed-by <staff>
Features: ${Object.keys(FEATURES).join(', ')}.
--org is the organisation's id, a lower-case UUID. --request-ref names the organisation's written
request (or, for a switch-off TINNOX decided, the ticket that records why): no "@", no spaces.
--executed-by is a work handle, never a personal e-mail address.
For web pages, before a switch-on and after a switch-off, follow the checklists in
docs/security/operations-and-release-checklist.md ("Web pages: switching an organisation on or off").
Switching wayfinding off stops the organisation's public map links at once.`;

// ---------------------------------------------------------------- arguments

export interface SetArgs {
  readonly feature: FeatureName;
  readonly enabled: boolean;
  readonly orgId: string;
  readonly requestRef: string;
  readonly executedBy: string;
}

const COMMANDS = ['set'] as const;
export type OrgFeatureCommand = (typeof COMMANDS)[number];
export interface Invocation {
  readonly command: 'set';
  readonly args: SetArgs;
}

const text = { type: 'string' } as const;
const OPTIONS: ParseArgsOptionsConfig = { org: text, 'request-ref': text, 'executed-by': text };

function required(
  values: Readonly<Record<string, string | boolean | (string | boolean)[] | undefined>>,
  option: string,
): string {
  const value = values[option];
  if (typeof value !== 'string') throw new UsageError(`--${option} is required`);
  return value;
}

/** Parses `org-feature` arguments (after the script name). Throws UsageError. */
export function parseInvocation(argv: readonly string[]): Invocation {
  const command = argv[0];
  if (command === undefined || !(COMMANDS as readonly string[]).includes(command)) {
    throw new UsageError(
      command === undefined ? 'name a command' : `unknown command ${JSON.stringify(command)}`,
    );
  }
  let values: ReturnType<typeof parseArgs>['values'];
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: [...argv],
      options: OPTIONS,
      strict: true,
      allowPositionals: true,
    }));
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
  const [, feature, state, ...rest] = positionals;
  if (feature === undefined || state === undefined || rest.length > 0) {
    throw new UsageError('set takes a feature and "on" or "off"');
  }
  if (!Object.hasOwn(FEATURES, feature)) {
    throw new UsageError(`unknown feature ${JSON.stringify(feature)}`);
  }
  if (state !== 'on' && state !== 'off') {
    throw new UsageError('the state must be exactly "on" or "off"');
  }
  return {
    command: 'set',
    args: {
      feature: feature as FeatureName,
      enabled: state === 'on',
      orgId: lowerUuid(required(values, 'org'), '--org'),
      requestRef: reference(required(values, 'request-ref'), '--request-ref'),
      executedBy: staffId(required(values, 'executed-by'), '--executed-by'),
    },
  };
}

// ----------------------------------------------------------------- commands

export interface Result {
  /** What the CLI prints, line by line. */
  readonly lines: readonly string[];
}

/** The audit actions the tool writes; the last column of ORG_FEATURE_COMMANDS names them. */
export type OrgFeatureAuditAction = 'org.feature_set';

/** The audit event of a switch; changePreOrg writes it in the organisation. */
function systemEvent(
  event: Pick<AuditEventOf<'org.feature_set'>, 'action' | 'objectType' | 'objectId' | 'detail'>,
): AuditInput {
  return { actorType: 'system', actorId: null, result: 'success', ...event };
}

const quoted = (name: string): string => JSON.stringify(name);

/**
 * Switches a feature on or off for one organisation. With web pages switched off, the pages an
 * organisation stored stay listed and can be deleted, and a screen keeps showing a publication
 * it already holds until its next push: the switch-off checklist ends with that push.
 */
export async function setFeature(pool: MigratorPool, args: SetArgs): Promise<Result> {
  const { feature, label, plural, set, on, off } = FEATURES[args.feature];
  const verb = plural ? 'are' : 'is';
  return changePreOrg(pool, orgFeatureStatement('set'), async (pre, enterOrg) => {
    const org = await asDefiner(
      pool,
      pre,
      async (definer) =>
        (
          await definer.query<{ org_id: string; name: string }>(
            'SELECT o.id AS org_id, o.name FROM public.organization o WHERE o.id = $1',
            [args.orgId],
          )
        ).rows[0],
    );
    if (org === undefined) throw new RefusedError('no organisation has this id');
    const tx = await enterOrg(org.org_id);
    await refuseClosed(tx, { lock: true });
    const organisation = `organisation ${args.orgId} (${quoted(org.name)})`;
    const state = args.enabled ? 'on' : 'off';
    // One conditional statement: it changes the row only when the flag differs, so "nothing
    // changed" is the database's answer, not a read made earlier. Under row-level security the
    // migrator sees this one organisation.
    const changed = await tx.query(set, [args.enabled]);
    if (changed.rowCount !== 1) {
      return {
        value: {
          lines: [`${label} ${verb} already ${state} for ${organisation}; nothing changed.`],
        },
        audit: unaudited('nothing_changed'),
      };
    }
    return {
      value: {
        lines: [`${label} switched ${state} for ${organisation}.`, args.enabled ? on : off],
      },
      audit: systemEvent({
        action: 'org.feature_set',
        objectType: 'organization',
        objectId: args.orgId,
        detail: {
          feature,
          enabled: args.enabled,
          requestRef: args.requestRef,
          executedBy: args.executedBy,
        },
      }),
    };
  });
}

interface OrgFeatureCommandRow {
  readonly run: (pool: MigratorPool, args: SetArgs) => Promise<Result>;
  readonly audits: readonly [OrgFeatureAuditAction, ...OrgFeatureAuditAction[]];
}

/**
 * Every org-feature command: the function the CLI runs for it, and the one audit action it
 * writes. tests/integration/org-feature-tool.test.ts goes through this table and fails the
 * action, as tests/integration/player-update-tool.test.ts does for PLAYER_UPDATE_COMMANDS.
 */
export const ORG_FEATURE_COMMANDS = {
  set: { run: setFeature, audits: ['org.feature_set'] },
} as const satisfies Record<OrgFeatureCommand, OrgFeatureCommandRow>;

/**
 * The statement a change of `command` is held to: the audits of its row in ORG_FEATURE_COMMANDS,
 * which changePreOrg compares with what the change recorded before COMMIT.
 */
export function orgFeatureStatement(command: OrgFeatureCommand): AuditStatement {
  // A name the type checker did not read reaches no row.
  if (!Object.hasOwn(ORG_FEATURE_COMMANDS, command)) {
    throw new Error(
      `no org-feature command is called ${String(command)}: a command gets its row in ORG_FEATURE_COMMANDS (scripts/lib/org-feature.ts) with the audit action it writes, and its case in tests/integration/org-feature-tool.test.ts`,
    );
  }
  const row: { readonly audits: readonly OrgFeatureAuditAction[] } = ORG_FEATURE_COMMANDS[command];
  return issueAuditStatement({
    stated: { actions: row.audits },
    statedIn: `the audits of ${command} in ORG_FEATURE_COMMANDS (scripts/lib/org-feature.ts)`,
  });
}

/** Runs one parsed invocation through ORG_FEATURE_COMMANDS: the CLI has no dispatch of its own. */
export function runInvocation(pool: MigratorPool, call: Invocation): Promise<Result> {
  return ORG_FEATURE_COMMANDS[call.command].run(pool, call.args);
}

/** What a run that did not confirm tells staff: the switch may or may not have been set. */
export const OUTCOME_UNKNOWN =
  'outcome unknown: run the same command again (a run that finds the flag already set changes nothing), then read the audit log';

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
