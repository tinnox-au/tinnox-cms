/**
 * TINNOX's membership and licence provisioning (docs/portal-v2/stage-c.md section 8.2;
 * docs/licence-phase-1-build-spec.md section 5), with the offers a customer pays for
 * (docs/licence-stripe-design.md section 9): one exported function per `provision-member`
 * command. What staff type is parsed in ./provision-args.ts, the rules of a licence's dates are
 * in ./licence-terms.ts, its rows and the report on them in ./licence-records.ts, and the rules of
 * an offer in ./licence-offers.ts. TINNOX staff run it from a controlled host, never from the API's
 * host or container.
 *
 * Every command:
 * - runs only as tinnox_migrator: it takes the MigratorPool that connectMigrator
 *   (@tinnox/db/migrate) returns after checking current_user and session_user. The 0013
 *   exemptions test session_user, and the superuser, whose writes they would not cover, is refused;
 * - reads the identity provider (the member commands) before BEGIN and checks the database facts
 *   again inside one transaction, which also holds its audit rows (actor 'system', no time
 *   passed): the command returns them as { value, audit }, and changePreOrg (or, for org-create,
 *   changeOrgAsMigrator) writes them before COMMIT and holds them to the command's row in
 *   PROVISION_COMMANDS. licence-list only reads: its row states no action, and it writes nothing;
 * - reads across organisations only inside asDefiner (@tinnox/db/migrate), which runs its work
 *   between SET LOCAL ROLE tinnox_definer and RESET ROLE: a member or invite, or, for the licence
 *   commands, the one organization row they name. It writes membership, member_invite,
 *   licence_grant, licence_contact, licence_offer and billing_account as the migrator with
 *   app.org_id taken from a row, never from an argument (the six tables force row-level security on
 *   their owner). Exception: pending's expiry and its audit rows, which run as the definer, in one
 *   statement;
 * - except pending, takes the organisation's membership lock (lockOrgMembership) before it
 *   touches membership or member_invite, as the API's member changes do. The licence commands
 *   touch neither;
 * - that writes a licence (org-create, licence-grant, licence-end), an offer (licence-offer,
 *   licence-offer-withdraw) or the Stripe customer (licence-offer, licence-customer) takes the
 *   organisation's turn with payments first (takeLicenceTurn): before the clock, and before the
 *   membership lock and every row lock, which nobody who waits for the turn may hold.
 *   licence-contact and licence-list take none.
 * Output goes to the staff terminal only; only pending prints people's names and e-mail
 * addresses. The licence commands print the organisation's name, and all but licence-contact its
 * licences and offers, with their prices, the ids of its Stripe customer and invoices, and the
 * purchase order number of an offer; a change of the licence contacts is printed as counts, never as
 * addresses. set-name, mfa-reset and restore-owner print the organisation's name too.
 */
import {
  COMMAND_CHARACTERS,
  LICENCE_CONTACTS_MAX,
  LICENCE_CONTACTS_MIN,
  LICENCE_OFFER_CURRENCY,
  RoleSchema,
  inviteReference,
  type AuditEventOf,
  type Role,
} from '@tinnox/contracts';
import {
  STAGE_C_CONSTRAINTS,
  changePreOrg,
  drawLicenceNumber,
  issueAuditStatement,
  lockOrgMembership,
  sessionRevokeMembership,
  sql,
  unaudited,
  violatedConstraint,
  type AuditInput,
  type AuditStatement,
  type LicenceNumberDraw,
  type OrgId,
  type OrgTx,
  type PreOrgTx,
  type TxEnd,
} from '@tinnox/db';
import {
  asDefiner,
  auditedInSql,
  changeOrgAsMigrator,
  newOrgId,
  type MigratorPool,
} from '@tinnox/db/migrate';
import { ROLE_LABELS, grantableRoles, licenceStateOf, sydneyDateOf } from '@tinnox/domain';
import { CLOSED, isClosed, refuseClosed } from './closed-organisation.ts';
import type { IdpAccount, IdpDirectory } from './idp.ts';
import {
  RefusedError,
  type Command,
  type CommandArgs,
  type ContactsGiven,
  type FulfilArgs,
  type Invocation,
  type InvocationOf,
  type LicenceContactArgs,
  type LicenceCustomerArgs,
  type LicenceEndArgs,
  type LicenceGrantArgs,
  type LicenceListArgs,
  type LicenceOfferArgs,
  type LicenceOfferWithdrawArgs,
  type MfaResetArgs,
  type NamedOrg,
  type OrgCreateArgs,
  type PendingArgs,
  type ProvisionCommand,
  type ReadOnlyCommand,
  type RestoreOwnerArgs,
  type SetNameArgs,
} from './provision-args.ts';
import { iso, periodNamed, plannedEnd, trialPeriod, type RunningTrial } from './licence-terms.ts';
import {
  correctCustomer,
  correctedFrom,
  customerForOffer,
  VOID_ITS_INVOICES,
  customerDiffers,
  ifPaidNow,
  insertOffer,
  invoiceLines,
  offerDifferences,
  offerTrialLines,
  openOfferLines,
  movedOfferLines,
  placeOfOffer,
  refuseMonthBesideGrant,
  paidLicences,
  refuseMonthBesideOthers,
  refuseUnconfirmedContact,
  termsOf,
  unknownOffer,
  withdrawOffer,
  withdrawnLines,
} from './licence-offers.ts';
import {
  LICENCE_COLUMNS,
  databaseNow,
  describeOffer,
  describeLicence,
  first,
  grantOf,
  insertLicence,
  licenceOfRequest,
  copiedPlayerLines,
  licenceReport,
  licenceRows,
  linkedCustomer,
  newLicence,
  offerRows,
  printable,
  runningTrial,
  secondTrial,
  takeLicenceTurn,
  trialNotes,
  trialOf,
  type LicenceRow,
  type NewLicence,
} from './licence-records.ts';

// Taken from here by the tools beside this one and their tests.
export { RefusedError, UsageError, lowerUuid, reference, staffId } from './provision-args.ts';
export type { LicenceGrantArgs } from './provision-args.ts';
export { sydneyDateOf };

// ----------------------------------------------------------------- commands

export interface Result {
  /** What the CLI prints, line by line. */
  readonly lines: readonly string[];
}

async function enabledAccount(idp: IdpDirectory, name: string): Promise<IdpAccount> {
  const account = await idp.findByUsername(name);
  if (account === null) throw new RefusedError('no identity-provider account has this username');
  if (!account.enabled) throw new RefusedError('the identity-provider account is disabled');
  return account;
}

async function subjectOf(idp: IdpDirectory, name: string): Promise<string> {
  const account = await idp.findByUsername(name);
  if (account === null) throw new RefusedError('no identity-provider account has this username');
  return account.subject;
}

function parseRole(value: string): Role | null {
  const parsed = RoleSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** 23505 from 0001's UNIQUE (oidc_sub): one organisation per person, removed rows included. */
// Its own literal and violatedConstraint, not the registry's answer: residual RES-83 in
// docs/security/controls.json.
const SUBJECT_TAKEN = 'membership_oidc_sub_key';

/**
 * A display-name clash (membership_org_display_name_key) becomes a refusal staff can act on, and
 * so does a subject another run added in another organisation after this run's definer read
 * (the membership lock covers one organisation only).
 */
async function named<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    const constraint = violatedConstraint(error);
    if (constraint === STAGE_C_CONSTRAINTS.memberNameTaken) {
      throw new RefusedError(
        'Name in use in this organisation; agree a different name with the requester.',
      );
    }
    if (constraint === SUBJECT_TAKEN) {
      throw new RefusedError(
        'this account already has a membership, removed or not (one organisation per person)',
      );
    }
    throw error;
  }
}

/** The audit actions provisioning writes; the last column of PROVISION_COMMANDS names them. */
export type ProvisionAuditAction =
  | 'invite.cancel'
  | 'membership.create'
  | 'membership.update'
  | 'membership.role_change'
  | 'membership.remove'
  | 'membership.mfa_reset'
  | 'org.licence_grant'
  | 'org.licence_end'
  | 'org.licence_contact_set'
  | 'org.licence_offer'
  | 'org.licence_offer_withdraw'
  | 'org.licence_customer';

/** What a command says about one change; `systemEvent` adds the actor (system) and the result. */
type ProvisionAudit = {
  readonly [A in ProvisionAuditAction]: Pick<
    AuditEventOf<A>,
    'action' | 'objectType' | 'objectId' | 'detail'
  >;
}[ProvisionAuditAction];

/**
 * The audit event of one change, for the command to return: changePreOrg and changeOrgAsMigrator
 * write it on the transaction of the change, before COMMIT.
 */
function systemEvent(event: ProvisionAudit): AuditInput {
  return { actorType: 'system', actorId: null, result: 'success', ...event };
}

// ------------------------------------------------------------------ licences

function grantEvent(orgId: string, number: string, licence: NewLicence): AuditInput {
  return systemEvent({
    action: 'org.licence_grant',
    objectType: 'organization',
    objectId: orgId,
    detail: {
      licenceNumber: number,
      plan: licence.plan,
      screens: licence.screens,
      startsAt: iso(licence.startsAt),
      endsAt: iso(licence.endsAt),
      reason: licence.reason,
      requestRef: licence.requestRef,
      executedBy: licence.executedBy,
    },
  });
}

/**
 * Reads the organisation a licence command names, as tinnox_definer (D25): by its id and its
 * name exactly as stored, compared in the statement, so a name that does not match never leaves
 * the database. An unknown id and a wrong name get the same refusal, which names neither the
 * organisation the id belongs to nor its name: a mistyped id must not show another customer's.
 */
async function namedOrganisation(pool: MigratorPool, pre: PreOrgTx, args: NamedOrg) {
  const org = await asDefiner(
    pool,
    pre,
    async (definer) =>
      (
        await definer.query<{ org_id: string; name: string }>(
          'SELECT o.id AS org_id, o.name FROM public.organization o WHERE o.id = $1 AND o.name = $2',
          [args.orgId, args.orgName],
        )
      ).rows[0],
  );
  if (org === undefined) {
    throw new RefusedError(
      'the organisation id and name do not match: no organisation has this id with this name. Nothing was written; check both against the request',
    );
  }
  return org;
}

// ---------------------------------------------------------- licence contacts

/** What one run did to the organisation's licence contacts: counts only, never an address. */
interface ContactChange {
  readonly before: number;
  readonly after: number;
  readonly added: number;
  readonly removed: number;
}

/** The organisation's licence contact addresses, read inside it. */
async function contactEmails(tx: OrgTx): Promise<string[]> {
  return (
    await tx.query<{ email: string }>(
      'SELECT email FROM licence_contact WHERE org_id = app_org_id() ORDER BY email',
    )
  ).rows.map((row) => row.email);
}

const sameAddresses = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((email) => b.includes(email));

/**
 * Replaces the organisation's licence contacts with `emails` (design section 3.1), inside the
 * organisation as the migrator, under row-level security. An address that stays keeps its row, so
 * its confirmation and its links are untouched (licence_contact_guard of 0035 never lets an
 * address change); a removed address's row is deleted; a new one is inserted unconfirmed, with no
 * link. Null when the list already is `emails`: nothing is written.
 *
 * First it locks the organisation's row FOR NO KEY UPDATE, so a second run on the same
 * organisation waits until the first commits and then reads its list (under READ COMMITTED each
 * statement sees what committed before it), and two runs can never leave more than five. The lock
 * does not conflict with the FOR KEY SHARE a foreign-key insert takes on the row, so the API's
 * writes never wait; only another staff run that writes the row (a contact write, org-feature)
 * does. It is not a lock over the licence rows (RES-145).
 */
async function replaceContacts(
  tx: OrgTx,
  emails: readonly string[],
): Promise<ContactChange | null> {
  if (emails.length > LICENCE_CONTACTS_MAX) {
    throw new RefusedError(
      `an organisation has at most ${String(LICENCE_CONTACTS_MAX)} licence contacts; nothing was written`,
    );
  }
  if (new Set(emails).size !== emails.length) {
    throw new RefusedError('a licence contact is given twice; nothing was written');
  }
  const locked = await tx.query(
    'SELECT id FROM organization WHERE id = app_org_id() FOR NO KEY UPDATE',
  );
  if (locked.rowCount !== 1) {
    throw new RefusedError(
      'the organisation was not found inside its own transaction, so its licence contacts were not locked; nothing was written',
    );
  }
  await refuseClosed(tx);
  const before = await contactEmails(tx);
  if (sameAddresses(before, emails)) return null;
  const removed = await tx.query(
    'DELETE FROM licence_contact WHERE org_id = app_org_id() AND email <> ALL($1::text[])',
    [emails],
  );
  // The rows of addresses that stay meet licence_contact_org_email_key and are left as they are.
  const added = await tx.query(
    `INSERT INTO licence_contact (org_id, email)
     SELECT app_org_id(), email FROM unnest($1::text[]) AS given (email)
     ON CONFLICT (org_id, email) DO NOTHING`,
    [emails],
  );
  return {
    before: before.length,
    after: emails.length,
    added: added.rowCount ?? 0,
    removed: removed.rowCount ?? 0,
  };
}

/** The org.licence_contact_set row of a change (design section 5.4): counts, never an address. */
function contactEvent(
  orgId: string,
  change: ContactChange,
  by: { readonly requestRef: string; readonly confirmedWith: string; readonly executedBy: string },
): AuditInput {
  return systemEvent({
    action: 'org.licence_contact_set',
    objectType: 'organization',
    objectId: orgId,
    detail: {
      before: change.before,
      after: change.after,
      requestRef: by.requestRef,
      confirmedWith: by.confirmedWith,
      executedBy: by.executedBy,
    },
  });
}

function describeContactChange(change: ContactChange): string {
  const kept = change.after - change.added;
  return `Licence contacts: ${String(change.before)} before, ${String(change.after)} now (${String(kept)} kept as they were, ${String(change.added)} added unconfirmed, ${String(change.removed)} removed).`;
}

/**
 * Every path that creates a licence leaves at least one licence contact (design section 3.1,
 * DECIDED): contacts given with a licence are LICENCE_CONTACTS_MIN or more.
 */
function refuseNoContacts(given: ContactsGiven | null): void {
  if (given !== null && given.emails.length < LICENCE_CONTACTS_MIN) {
    throw new RefusedError(
      'a licence is recorded with at least one licence contact: --contact names none; nothing was written',
    );
  }
}

/** A zone's date and time at `at`, as a person reads a clock. */
function wallClock(timeZone: string, at: number): string {
  return new Intl.DateTimeFormat('en-AU', {
    timeZone,
    dateStyle: 'full',
    timeStyle: 'short',
    hourCycle: 'h23',
  }).format(at);
}

export interface OrgCreateResult extends Result {
  readonly orgId: OrgId;
  readonly siteId: string;
  /** In the order of --owner. */
  readonly ownerIds: readonly string[];
  /** The first licence's number; null for a try-out. */
  readonly licenceNumber: string | null;
}

/**
 * A new customer: the organisation, its site, one or two Owners and, unless it is a try-out, its
 * first licence or its trial, all in one transaction with their audit rows. A new organisation is
 * in try-out and has no trial, so its trial needs none of licence-grant's checks. `say` prints the
 * new id before anything is written: after a lost COMMIT staff have nothing else to look it up by.
 */
export async function orgCreate(
  pool: MigratorPool,
  idp: IdpDirectory,
  args: OrgCreateArgs,
  say: (line: string) => void = console.log,
): Promise<OrgCreateResult> {
  if (args.licence !== 'try-out' && args.contacts === null) {
    throw new RefusedError(
      'a licence or a trial is recorded with at least one licence contact: give --contact and --confirmed-with; nothing was written',
    );
  }
  refuseNoContacts(args.contacts);
  const subjects: string[] = [];
  for (const owner of args.owners)
    subjects.push((await enabledAccount(idp, owner.username)).subject);
  // The one organisation id that no lookup returns: this command creates the organisation (D25).
  const orgId = newOrgId();
  say(
    `New organisation id: ${orgId}. If this command ends without saying that the organisation was created, that it was refused or that nothing was written, run \`licence-list --org ${orgId}\` before you run it again. The answer "no organisation has this id" means that nothing was created.`,
  );
  return changeOrgAsMigrator(pool, orgId, provisionStatement('org-create'), async (tx) => {
    await takeLicenceTurn(tx);
    await lockOrgMembership(tx);
    const taken = await asDefiner(pool, tx, (definer) =>
      definer.query('SELECT 1 FROM public.membership WHERE oidc_sub = ANY($1::text[])', [subjects]),
    );
    if (taken.rows.length > 0) {
      throw new RefusedError(
        'an owner account already has a membership, removed or not (one organisation per person)',
      );
    }
    // Judged before anything is written; the instants are the database's (spec 3.5, item 8).
    const now = await databaseNow(tx);
    const licence =
      args.licence === 'try-out' ? null : newLicence(args.licence, now, undefined, args);
    await tx.query('INSERT INTO organization (id, name) VALUES (app_org_id(), $1)', [args.orgName]);
    // display.site_id is NOT NULL and no route creates sites.
    const site = first(
      (
        await tx.query<{ id: string }>(
          'INSERT INTO site (org_id, name, timezone) VALUES (app_org_id(), $1, $2) RETURNING id',
          [args.siteName, args.timezone],
        )
      ).rows,
    );
    const ownerIds: string[] = [];
    const created: AuditInput[] = [];
    for (const [index, owner] of args.owners.entries()) {
      const { id } = first(
        (
          await named(
            tx.query<{ id: string }>(
              `INSERT INTO membership (org_id, oidc_sub, role, display_name)
               VALUES (app_org_id(), $1, 'owner', $2) RETURNING id`,
              [subjects[index], owner.name],
            ),
          )
        ).rows,
      );
      ownerIds.push(id);
      created.push(
        systemEvent({
          action: 'membership.create',
          objectType: 'membership',
          objectId: id,
          detail: {
            role: 'owner',
            inviteId: null,
            reactivated: false,
            requestRef: args.requestRef,
            executedBy: args.executedBy,
            reason: 'org_create',
          },
        }),
      );
    }
    let licenceNumber: string | null = null;
    if (licence !== null) {
      const written = await insertLicence(tx, licence, drawLicenceNumber);
      // The organisation is new: no licence of it can hold this request reference.
      if (!('inserted' in written)) throw new Error('a new organisation already had a licence');
      licenceNumber = written.inserted;
      created.push(grantEvent(orgId, licenceNumber, licence));
    }
    // In the same change as the licence: both commit, or neither (design section 3.1).
    const contacts =
      args.contacts === null ? null : await replaceContacts(tx, args.contacts.emails);
    if (contacts !== null && args.contacts !== null) {
      created.push(contactEvent(orgId, contacts, { ...args, ...args.contacts }));
    }
    return {
      value: {
        orgId,
        siteId: site.id,
        ownerIds,
        licenceNumber,
        lines: [
          `Organisation ${orgId} created with site ${site.id}.`,
          // A wrong zone looks right on every page; its time does not.
          `Time zone ${args.timezone}: the time there is now ${wallClock(args.timezone, now)}.`,
          ...ownerIds.map((id, index) => `Owner ${index + 1}: membership ${id}`),
          licenceNumber === null
            ? 'A try-out: no licence was written.'
            : `Licence ${licenceNumber} written.`,
          ...(contacts === null ? [] : [describeContactChange(contacts)]),
          ...(await licenceReport(tx, { id: orgId, name: args.orgName })),
        ],
      },
      audit: created,
    };
  });
}

/**
 * licence-grant's refusal of a repeat whose request reference already holds a licence that
 * differs from the command: a RefusedError, so the CLI answers it as any other. `endOnly` when
 * the two differ in the end alone, the one thing licence-end changes: the command's own licence,
 * ended, voided or extended since. The development seed leaves such a licence as it is.
 */
export class LicenceDiffersError extends RefusedError {
  readonly licenceNumber: string;
  readonly endOnly: boolean;

  constructor(message: string, licenceNumber: string, endOnly: boolean) {
    super(message);
    this.licenceNumber = licenceNumber;
    this.endOnly = endOnly;
  }
}

export interface LicenceResult extends Result {
  readonly licenceNumber: string;
  /** False when the run found its change already made and wrote nothing. */
  readonly written: boolean;
}

/**
 * Gives an organisation one more licence (spec section 5), or its trial
 * (docs/licence-trials-design.md sections 3.5, 3.6 and 4.5): a trial only while the organisation
 * is in try-out and has no trial that is not void; a licence without --from while a trial counts
 * starts when the trial ends. Safe to run again: a licence already
 * recorded under the request reference is answered, not written twice. It reads no identity
 * provider: the command's table lists it with the others, and `grantLicence` is what the
 * development seed calls (scripts/seed.ts), so the seed's licences are written, audited and
 * repeated exactly as staff's are.
 */
export async function licenceGrant(
  pool: MigratorPool,
  _idp: IdpDirectory,
  args: LicenceGrantArgs,
  draw: LicenceNumberDraw = drawLicenceNumber,
): Promise<LicenceResult> {
  return grantLicence(pool, args, draw);
}

/** licence-grant without the identity-provider directory it never reads. */
export async function grantLicence(
  pool: MigratorPool,
  args: LicenceGrantArgs,
  draw: LicenceNumberDraw = drawLicenceNumber,
): Promise<LicenceResult> {
  return changePreOrg<LicenceResult>(
    pool,
    provisionStatement('licence-grant'),
    async (pre, enterOrg) => {
      const org = await namedOrganisation(pool, pre, args);
      // The organisation's own id, from its row: never the argument (D25).
      const tx = await enterOrg(org.org_id);
      await takeLicenceTurn(tx);
      await refuseClosed(tx);
      const now = await databaseNow(tx);
      const report = (trialSaid = false) =>
        licenceReport(tx, { id: args.orgId, name: org.name }, { trialSaid });
      const contactsOnFile = (given: ContactsGiven) =>
        `The licence contacts are already these ${String(given.emails.length)}; this run wrote nothing about them.`;

      // A repeat (the same request reference) writes nothing. It is the same licence when what
      // this command names is what was written. With no --from the start was the earlier run's
      // (its now, or the end of the trial that counted then), and a trial's end follows from it.
      const repeat = async (earlier: LicenceRow) => {
        const start = earlier.starts_at.getTime();
        const asked =
          'trial' in args
            ? { reason: 'trial', ...trialPeriod(args.trial, start) }
            : { reason: args.reason, ...periodNamed(args, start) };
        const sameButEnd =
          earlier.plan === args.plan &&
          earlier.screens === args.screens &&
          earlier.reason === asked.reason &&
          start === asked.startsAt;
        if (!sameButEnd || earlier.ends_at.getTime() !== asked.endsAt) {
          throw new LicenceDiffersError(
            `request reference ${args.requestRef} already has licence ${describeLicence(earlier)}, which differs from this command; nothing was written. A new licence needs its own request reference; licence-end changes an end`,
            earlier.licence_number,
            sameButEnd,
          );
        }
        return {
          value: {
            licenceNumber: earlier.licence_number,
            written: false,
            lines: [
              `Licence ${earlier.licence_number} was already written for request reference ${args.requestRef}; nothing changed.`,
              ...(args.contacts === null
                ? []
                : [
                    sameAddresses(await contactEmails(tx), args.contacts.emails)
                      ? contactsOnFile(args.contacts)
                      : 'The licence contacts were not changed: use licence-contact to change them.',
                  ]),
              ...(await report()),
            ],
          },
          audit: unaudited('nothing_changed'),
        };
      };

      const earlier = await licenceOfRequest(tx, args.requestRef);
      if (earlier !== undefined) return repeat(earlier);
      const before = await licenceRows(tx);
      let running: RunningTrial | undefined;
      if ('trial' in args) {
        const trial = await trialOf(tx);
        // Judged inside the organisation, before anything is written (design section 4.5), and in
        // the organisation's turn, so another command's trial is committed by now or not begun. One
        // from a writer that takes no turn meets licence_grant_one_trial, which insertLicence
        // answers with the same refusal.
        if (trial !== undefined) throw secondTrial(trial);
        const { state } = licenceStateOf(before.map(grantOf), now);
        if (state !== 'tryout') {
          throw new RefusedError(
            `the organisation is not in try-out (${state === 'active' ? 'a licence counts now' : 'its licence has ended'}): a trial is only for an organisation no licence has counted for yet; nothing was written. A further evaluation is a licence with --reason pilot`,
          );
        }
      } else {
        running = runningTrial(before, now);
      }
      const licence = newLicence(args, now, running, args);
      // Judged after the licence's own refusals: never a licence that leaves the organisation
      // without a licence contact (design section 3.1). Without --contact this read locks no row,
      // and licence-contact takes no turn (RES-145): a removal on request committed at the same
      // moment can leave the licence with no contact, which fails safe (no new notices; an
      // announced hold still starts; it is listed).
      refuseNoContacts(args.contacts);
      if (args.contacts === null && (await contactEmails(tx)).length === 0) {
        throw new RefusedError(
          'the organisation has no licence contact, and a licence is never recorded without one: give --contact and --confirmed-with; nothing was written',
        );
      }
      const written = await insertLicence(tx, licence, draw);
      if ('existing' in written) return repeat(written.existing);
      // In the same change as the licence: both commit, or neither (design section 3.1).
      const contacts =
        args.contacts === null ? null : await replaceContacts(tx, args.contacts.emails);
      const offers = await offerRows(tx);
      const after = await licenceRows(tx);
      const notes = trialNotes(licence, running, { id: args.orgId, name: org.name }, now);
      return {
        value: {
          licenceNumber: written.inserted,
          written: true,
          lines: [
            `Licence ${written.inserted} written.`,
            ...(contacts !== null
              ? [describeContactChange(contacts)]
              : args.contacts !== null
                ? [contactsOnFile(args.contacts)]
                : []),
            ...notes,
            // An offer with no first day waits for a trial, and takes no notice of another licence.
            ...('trial' in args
              ? movedOfferLines(offers, before, after, now)
              : openOfferLines(offers, after, licence.endsAt, now)),
            ...(await report(notes.length > 1)),
          ],
        },
        audit: [
          grantEvent(args.orgId, written.inserted, licence),
          ...(contacts === null || args.contacts === null
            ? []
            : [contactEvent(args.orgId, contacts, { ...args, ...args.contacts })]),
        ],
      };
    },
  );
}

/**
 * Sets a licence's end again (spec section 5): to the end of a Sydney day, to now, or to its
 * start (void). One conditional UPDATE that names the organisation, the licence and the end this
 * run read, so a change that a writer with no turn made in between is never overwritten.
 */
export async function licenceEnd(
  pool: MigratorPool,
  _idp: IdpDirectory,
  args: LicenceEndArgs,
): Promise<LicenceResult> {
  return changePreOrg<LicenceResult>(
    pool,
    provisionStatement('licence-end'),
    async (pre, enterOrg) => {
      const org = await namedOrganisation(pool, pre, args);
      const tx = await enterOrg(org.org_id);
      await takeLicenceTurn(tx);
      await refuseClosed(tx);
      const now = await databaseNow(tx);
      // Under row-level security: another organisation's licence is not found, as one never issued.
      const licence = (
        await tx.query<LicenceRow & { readonly ends_exact: string }>(
          `SELECT ${LICENCE_COLUMNS},
                to_char(ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS ends_exact
         FROM licence_grant WHERE org_id = app_org_id() AND licence_number = $1`,
          [args.licenceNumber],
        )
      ).rows[0];
      if (licence === undefined) {
        throw new RefusedError(
          `the organisation has no licence numbered ${args.licenceNumber}; nothing was written (licence-list --org lists its licences)`,
        );
      }
      const startsAt = licence.starts_at.getTime();
      const endsAt = licence.ends_at.getTime();
      const plan = plannedEnd(
        { startsAt, endsAt, trial: licence.reason === 'trial' },
        args.end,
        now,
      );
      if (!plan.change) {
        return {
          value: {
            licenceNumber: args.licenceNumber,
            written: false,
            lines: [
              `Licence ${args.licenceNumber} ${plan.why}; nothing changed.`,
              ...(await licenceReport(tx, { id: args.orgId, name: org.name })),
            ],
          },
          audit: unaudited('nothing_changed'),
        };
      }
      const before = await licenceRows(tx);
      // --void sets the end to the stored start, to the microsecond; the others to an instant of
      // this tool's, to the millisecond. The end this run read is compared exactly, as text.
      const changed = await tx.query(
        `UPDATE licence_grant SET ends_at = coalesce($3::timestamptz, starts_at)
       WHERE org_id = app_org_id() AND licence_number = $1 AND ends_at = $2::timestamptz`,
        [args.licenceNumber, licence.ends_exact, args.end.how === 'void' ? null : iso(plan.endsAt)],
      );
      if (changed.rowCount !== 1) {
        throw new RefusedError(
          `another change to licence ${args.licenceNumber} got there first: its end is no longer the one this run read (${iso(endsAt)}). Nothing was written; run licence-list and decide again`,
        );
      }
      const after = await licenceRows(tx);
      const offers = await offerRows(tx);
      return {
        value: {
          licenceNumber: args.licenceNumber,
          written: true,
          lines: [
            `Licence ${args.licenceNumber} now ends at ${iso(plan.endsAt)} (was ${iso(endsAt)}).`,
            ...movedOfferLines(offers, before, after, now),
            ...(licence.reason !== 'trial' && plan.endsAt > endsAt
              ? openOfferLines(offers, after, plan.endsAt, now)
              : []),
            ...(await licenceReport(tx, { id: args.orgId, name: org.name })),
          ],
        },
        audit: systemEvent({
          action: 'org.licence_end',
          objectType: 'organization',
          objectId: args.orgId,
          detail: {
            licenceNumber: args.licenceNumber,
            previousEndsAt: iso(endsAt),
            endsAt: iso(plan.endsAt),
            how: args.end.how,
            requestRef: args.requestRef,
            executedBy: args.executedBy,
          },
        }),
      };
    },
  );
}

export interface LicenceContactResult extends Result {
  /** False when the list already was the one given, and nothing was written. */
  readonly written: boolean;
}

/**
 * Replaces the organisation's licence contacts (design section 3.1): one to five addresses, or
 * none with --removed-on-request, with one org.licence_contact_set row of counts. A run that finds
 * the list already so writes nothing, as licence-grant's repeat, so it is safe to run again. The
 * organisation is read as every licence command reads it (namedOrganisation), and the contacts
 * inside it, as the migrator under row-level security.
 */
export async function licenceContact(
  pool: MigratorPool,
  _idp: IdpDirectory,
  args: LicenceContactArgs,
): Promise<LicenceContactResult> {
  if (args.emails.length === 0 && !args.removedOnRequest) {
    throw new RefusedError(
      'an organisation keeps at least one licence contact unless the customer asked to remove the last (--removed-on-request); nothing was written',
    );
  }
  return changePreOrg<LicenceContactResult>(
    pool,
    provisionStatement('licence-contact'),
    async (pre, enterOrg) => {
      const org = await namedOrganisation(pool, pre, args);
      const tx = await enterOrg(org.org_id);
      const change = await replaceContacts(tx, args.emails);
      const heading = `Organisation ${JSON.stringify(printable(org.name))} (${args.orgId}):`;
      if (change === null) {
        return {
          value: {
            written: false,
            lines: [
              args.emails.length === 0
                ? `${heading} it already has no licence contact; nothing changed.`
                : `${heading} its licence contacts are already these ${String(args.emails.length)}; nothing changed.`,
            ],
          },
          audit: unaudited('nothing_changed'),
        };
      }
      return {
        value: {
          written: true,
          lines: [
            heading,
            describeContactChange(change),
            ...(change.after === 0
              ? [
                  'The organisation has no licence contact now: it gets no new licence notices; a hold already announced still starts on its day; where the daily staff e-mail is switched on, it names this customer once a licence has started, until a contact is recorded.',
                ]
              : []),
          ],
        },
        audit: contactEvent(args.orgId, change, args),
      };
    },
  );
}

export interface OfferResult extends Result {
  readonly offerId: string;
  /** False when the run found its change already made and wrote nothing. */
  readonly written: boolean;
}

function withdrawEvent(
  orgId: string,
  offerId: string,
  { requestRef, executedBy }: { readonly requestRef: string; readonly executedBy: string },
): AuditInput {
  return systemEvent({
    action: 'org.licence_offer_withdraw',
    objectType: 'organization',
    objectId: orgId,
    detail: { offerId, requestRef, executedBy },
  });
}

/**
 * Writes what the customer agreed to pay (docs/licence-stripe-design.md sections 4.1 and 9): an
 * offer, which switches nothing on until an invoice that names it is paid. The first one also links
 * the organisation's Stripe customer, and one that follows an open offer withdraws it, each in the
 * same transaction with its audit row. Safe to run again: an offer already recorded under the
 * request reference is answered, not written twice, before anything else is judged, since a repeat
 * finds the offer it follows withdrawn by the run that wrote it.
 */
export async function licenceOffer(
  pool: MigratorPool,
  _idp: IdpDirectory,
  args: LicenceOfferArgs,
): Promise<OfferResult> {
  return changePreOrg<OfferResult>(
    pool,
    provisionStatement('licence-offer'),
    async (pre, enterOrg) => {
      const org = await namedOrganisation(pool, pre, args);
      const customerOrg = { id: args.orgId, name: org.name };
      const tx = await enterOrg(org.org_id);
      await takeLicenceTurn(tx);
      await refuseClosed(tx);
      const now = await databaseNow(tx);
      const offers = await offerRows(tx);
      const licences = await licenceRows(tx);
      const beside = { offers, licences, running: runningTrial(licences, now), now };

      const earlier = offers.find((offer) => offer.request_ref === args.requestRef);
      if (earlier !== undefined) {
        const customer = await linkedCustomer(tx);
        const differs = offerDifferences(earlier, args, customer);
        // The offer holds no customer, so a new offer would not answer that one.
        if (
          differs.join() === '--stripe-customer' &&
          customer !== null &&
          args.stripeCustomer !== null
        ) {
          throw customerDiffers(customer, args.stripeCustomer);
        }
        if (differs.length > 0) {
          throw new RefusedError(
            `request reference ${args.requestRef} already has offer ${earlier.id}, which differs from this command in ${differs.join(', ')}; nothing was written. licence-list --org shows that offer. A new offer needs its own request reference`,
          );
        }
        // The first offer links the customer, and nothing removes a link.
        if (customer === null) throw new Error('an offer without a linked Stripe customer');
        const place = termsOf(earlier, offers);
        return {
          value: {
            offerId: earlier.id,
            written: false,
            lines: [
              `Offer ${earlier.id} was already written for request reference ${args.requestRef}; nothing changed.`,
              ...(earlier.withdrawn_at === null
                ? [
                    ...(place.follows === null ? [] : withdrawnLines(place.follows.id)),
                    ...invoiceLines(earlier.id, args, customer),
                    ...(paidLicences(licences, earlier.id).length > 0
                      ? []
                      : [
                          ...offerTrialLines(args, place, beside),
                          ...(await ifPaidNow(tx, args, place, beside)),
                        ]),
                  ]
                : [
                    'It is withdrawn: a payment of it switches nothing on, so make no invoice for it. A new offer needs its own request reference.',
                  ]),
              ...(await licenceReport(tx, customerOrg)),
            ],
          },
          audit: unaudited('nothing_changed'),
        };
      }

      const { customer, linkedNow } = await customerForOffer(tx, args.stripeCustomer);
      await refuseUnconfirmedContact(tx);
      const place = placeOfOffer(args, beside);
      refuseMonthBesideOthers(args.interval, place, beside);
      refuseMonthBesideGrant(args.interval, place, beside);
      const { follows, notBefore } = place;
      const withdrawn = follows !== null && follows.withdrawn_at === null ? follows.id : null;
      if (withdrawn !== null) await withdrawOffer(tx, withdrawn, now);
      const offerId = await insertOffer(tx, args, place);
      return {
        value: {
          offerId,
          written: true,
          lines: [
            `Offer ${offerId} written: ${describeOffer({ ...args, amount_cents: args.amountCents })} including GST, by ${args.bankTransfer ? 'card or bank transfer' : 'card only'}.`,
            ...(withdrawn === null ? [] : withdrawnLines(withdrawn)),
            ...invoiceLines(offerId, args, customer),
            ...offerTrialLines(args, place, beside),
            ...(await ifPaidNow(tx, args, place, beside)),
            ...(await licenceReport(tx, customerOrg)),
          ],
        },
        audit: [
          systemEvent({
            action: 'org.licence_offer',
            objectType: 'organization',
            objectId: args.orgId,
            detail: {
              offerId,
              plan: args.plan,
              screens: args.screens,
              interval: args.interval,
              amountCents: args.amountCents,
              currency: LICENCE_OFFER_CURRENCY,
              bankTransfer: args.bankTransfer,
              notBefore: notBefore === null ? null : iso(notBefore),
              followsOfferId: follows?.id ?? null,
              stripeCustomerId: linkedNow ? customer : null,
              requestRef: args.requestRef,
              executedBy: args.executedBy,
            },
          }),
          ...(withdrawn === null ? [] : [withdrawEvent(args.orgId, withdrawn, args)]),
        ],
      };
    },
  );
}

/**
 * Withdraws an offer (docs/licence-stripe-design.md section 9), so that it can no longer be paid.
 * The licences it was paid for stay. An offer already withdrawn is answered so, as a repeat is.
 */
export async function licenceOfferWithdraw(
  pool: MigratorPool,
  _idp: IdpDirectory,
  args: LicenceOfferWithdrawArgs,
): Promise<OfferResult> {
  return changePreOrg<OfferResult>(
    pool,
    provisionStatement('licence-offer-withdraw'),
    async (pre, enterOrg) => {
      const org = await namedOrganisation(pool, pre, args);
      const tx = await enterOrg(org.org_id);
      await takeLicenceTurn(tx);
      await refuseClosed(tx);
      const now = await databaseNow(tx);
      // Under row-level security: another organisation's offer is not found, as one never written.
      const offer = (await offerRows(tx)).find((row) => row.id === args.offerId);
      if (offer === undefined) throw unknownOffer(args.offerId);
      const written = offer.withdrawn_at === null;
      if (written) await withdrawOffer(tx, offer.id, now);
      return {
        value: {
          offerId: offer.id,
          written,
          lines: [
            ...(written
              ? withdrawnLines(offer.id)
              : [`Offer ${offer.id} is already withdrawn; nothing changed.`, VOID_ITS_INVOICES]),
            ...(await licenceReport(tx, { id: args.orgId, name: org.name })),
          ],
        },
        audit: written ? withdrawEvent(args.orgId, offer.id, args) : unaudited('nothing_changed'),
      };
    },
  );
}

export interface LicenceCustomerResult extends Result {
  /** False when the customer already was the one given, and nothing was written. */
  readonly written: boolean;
}

/**
 * Corrects a wrong link: puts the right Stripe customer in the place of the organisation's
 * (docs/licence-stripe-design.md sections 4.2 and 9). It changes no licence and no offer: from its
 * commit a payment by the old customer switches nothing on, and one by the new customer does.
 */
export async function licenceCustomer(
  pool: MigratorPool,
  _idp: IdpDirectory,
  args: LicenceCustomerArgs,
): Promise<LicenceCustomerResult> {
  return changePreOrg<LicenceCustomerResult>(
    pool,
    provisionStatement('licence-customer'),
    async (pre, enterOrg) => {
      const org = await namedOrganisation(pool, pre, args);
      const tx = await enterOrg(org.org_id);
      await takeLicenceTurn(tx);
      await refuseClosed(tx);
      const name = JSON.stringify(printable(org.name));
      const next = args.stripeCustomer;
      // The full version also refuses while a renewal of the organisation runs (design section 9).
      // There are no renewals yet, so there is nothing here to ask.
      const previous = await linkedCustomer(tx);
      if (previous === null) {
        throw new RefusedError(
          `${name} has no Stripe customer yet: its first licence-offer records one. Nothing was written.`,
        );
      }
      const written = previous !== next;
      if (written) await correctCustomer(tx, next);
      // A repeat says the steps again: the answer of the run that made the correction may be lost.
      const from = written ? previous : await correctedFrom(tx, next, args.requestRef);
      return {
        value: {
          written,
          lines: [
            written
              ? `Stripe customer of ${name} corrected: ${previous} is now ${next}. Licences already paid stay as they are.`
              : `${name} is already linked to ${next}. Nothing changed.${from === null ? '' : ` An earlier run with this request reference corrected it from ${from}.`}`,
            ...(from === null
              ? []
              : [
                  `If ${next} has already paid an invoice of an offer, send its "invoice.paid" message again in Stripe (possible for 15 days): the licence then switches on by itself. After 15 days, grant it by hand with the invoice's number as the reference.`,
                  `A payment by ${from} no longer switches a licence on. Void its open invoices in Stripe, but not one whose number a licence has, and send new ones to ${next}.`,
                ]),
            ...(await licenceReport(tx, { id: args.orgId, name: org.name })),
          ],
        },
        audit: written
          ? systemEvent({
              action: 'org.licence_customer',
              objectType: 'organization',
              objectId: args.orgId,
              detail: {
                previousStripeCustomerId: previous,
                stripeCustomerId: next,
                requestRef: args.requestRef,
                executedBy: args.executedBy,
              },
            })
          : unaudited('nothing_changed'),
      };
    },
  );
}

/**
 * Prints an organisation's licences, offers and state (spec section 5), and its copied players recorded
 * or still seen in the last 30 days (docs/licence-copied-players-design.md section 6.4). Reads only: it writes nothing,
 * so no audit row (approval 9). It reads as every licence command does: the organization row as
 * tinnox_definer, then the licences inside the organisation, as the migrator under row-level
 * security.
 */
export async function licenceList(
  pool: MigratorPool,
  _idp: IdpDirectory,
  args: LicenceListArgs,
): Promise<Result> {
  return changePreOrg(pool, provisionStatement('licence-list'), async (pre, enterOrg) => {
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
    return {
      value: {
        lines: [
          ...((await isClosed(tx)) ? [`${CLOSED}. What is kept of it:`] : []),
          ...(await licenceReport(tx, { id: args.orgId, name: org.name })),
          ...(await copiedPlayerLines(tx)),
        ],
      },
      audit: unaudited('nothing_changed'),
    };
  });
}

export interface PendingInvite {
  readonly id: string;
  readonly reference: string;
  readonly orgId: OrgId;
  readonly orgName: string;
  readonly role: string;
  readonly name: string;
  readonly email: string;
  readonly createdAt: string;
  readonly expiresAt: string;
}
export interface PendingResult extends Result {
  readonly expired: number;
  readonly invites: readonly PendingInvite[];
}

/** Text a customer typed, as `pending` shows it: "?" also for what a command line would run. */
const uncommanded = (value: string): string => printable(value).replace(COMMAND_CHARACTERS, '?');
const holdsCommand = (value: string): boolean => value.search(COMMAND_CHARACTERS) !== -1;

/**
 * The daily run: expires every invite past its date (the guard deletes its name and e-mail
 * address), then lists the pending invites of every organisation.
 */
export async function pending(
  pool: MigratorPool,
  _idp: IdpDirectory,
  args: PendingArgs,
): Promise<PendingResult> {
  return changePreOrg(pool, provisionStatement('pending'), async (tx) => {
    // As the definer throughout: there is no organisation context, and the expiry and its audit
    // rows span every organisation (its 0013 UPDATE (status) on member_invite, its INSERT on
    // audit_event). No membership lock: only member_invite rows change, and an invite a
    // concurrent fulfil or cancel holds FOR UPDATE is skipped by the READ COMMITTED re-check.
    // One of the few statements that insert into audit_event outside sec.ts (D25): the statement
    // below is named, whole, in RAW_AUDIT_INSERTS of eslint.config.js, so a change to it is a
    // change to that entry, and its row has the shape AuditEventShapes gives invite.cancel.
    // So this change returns no event (changePreOrg would write the rows a second time): it
    // returns the statement's own result, below.
    const { expired, rows } = await asDefiner(pool, tx, async (definer) => {
      const expired = await definer.query(
        `WITH closed AS (
         UPDATE public.member_invite i SET status = 'expired'
         WHERE i.status = 'pending' AND i.expires_at <= now()
         RETURNING i.id, i.org_id, i.role
       )
       INSERT INTO public.audit_event (org_id, actor_type, actor_id, action, object_type, object_id, result, detail)
       SELECT closed.org_id, 'system', NULL, 'invite.cancel', 'invite', closed.id::text, 'success',
              jsonb_build_object('role', closed.role, 'reason', 'expired', 'executedBy', $1::text)
       FROM closed`,
        [args.executedBy],
      );
      const { rows } = await definer.query<{
        id: string;
        org_id: string;
        org_name: string;
        role: string;
        name: string;
        email: string;
        created_at: Date;
        expires_at: Date;
      }>(
        `SELECT i.id, i.org_id, o.name AS org_name, i.role, i.name, i.email, i.created_at, i.expires_at
       FROM public.member_invite i JOIN public.organization o ON o.id = i.org_id
       WHERE i.status = 'pending'
       ORDER BY i.created_at, i.id`,
      );
      return { expired, rows };
    });
    const invites = rows.map((r) => ({
      id: r.id,
      reference: inviteReference(r.id),
      orgId: r.org_id,
      orgName: r.org_name,
      role: r.role,
      name: r.name,
      email: r.email,
      createdAt: r.created_at.toISOString(),
      expiresAt: r.expires_at.toISOString(),
    }));
    const count = expired.rowCount ?? 0;
    return {
      value: {
        expired: count,
        invites,
        lines: [
          `Expired ${count} invite(s); their names and e-mail addresses are deleted.`,
          `Pending invites: ${invites.length}`,
          ...invites.flatMap((i) => [
            `  ${i.reference}  ${i.role}  ${uncommanded(i.name)} <${uncommanded(i.email)}>  ` +
              `${printable(i.orgName)}  requested ${i.createdAt}  expires ${i.expiresAt}  invite ${i.id}`,
            ...(holdsCommand(i.email)
              ? [
                  '    This address holds characters that a command line would run. Do not type or paste it into a command. Ask the customer to cancel this invite and send a new one with a plain address.',
                ]
              : holdsCommand(i.name)
                ? [
                    '    This name holds characters that a command line would run; they are shown as ?. Do not type or paste it into a command.',
                  ]
                : []),
          ]),
        ],
      },
      // One audit row per expired invite, written by the expiry statement itself: changePreOrg
      // takes the database's count of them, and refuses the run if it is none. With nothing
      // past its date the statement changed no invite and wrote no row.
      audit: count > 0 ? auditedInSql(expired, 'invite.cancel') : unaudited('nothing_changed'),
    };
  });
}

export interface FulfilResult extends Result {
  readonly membershipId: string;
  readonly orgId: OrgId;
  readonly role: Role;
  readonly reactivated: boolean;
}

/**
 * Completes an invite with the identity-provider account staff created for it. Refuses, leaving
 * the invite pending and writing nothing, when the invite is closed or expired, the account's
 * e-mail address differs from the invite's, the inviter was removed or can no longer give the
 * role, the account belongs to another organisation, or it is already an active member here.
 */
export async function fulfil(
  pool: MigratorPool,
  idp: IdpDirectory,
  args: FulfilArgs,
): Promise<FulfilResult> {
  const account = await enabledAccount(idp, args.username);
  const accountEmail = account.email?.trim().toLowerCase() ?? '';
  if (accountEmail === '') {
    throw new RefusedError('the identity-provider account has no e-mail address');
  }
  return changePreOrg(pool, provisionStatement('fulfil'), async (pre, enterOrg) => {
    const found = await asDefiner(pool, pre, async (definer) => ({
      invite: (
        await definer.query<{ org_id: string }>(
          'SELECT org_id FROM public.member_invite WHERE id = $1',
          [args.inviteId],
        )
      ).rows[0],
      orgs: (
        await definer.query<{ org_id: string }>(
          'SELECT org_id FROM public.membership WHERE oidc_sub = $1',
          [account.subject],
        )
      ).rows.map((r) => r.org_id),
    }));
    if (found.invite === undefined) throw new RefusedError('no invite has this id');
    const orgId = found.invite.org_id;
    // UNIQUE (oidc_sub): removed rows are never deleted, so one organisation per person.
    if (found.orgs.some((org) => org !== orgId)) {
      throw new RefusedError(
        'this account has a membership in another organisation, removed or not; the invite stays pending (tell only TINNOX staff)',
      );
    }
    const tx = await enterOrg(orgId);
    await lockOrgMembership(tx);
    await refuseClosed(tx);

    const invite = (
      await tx.query<{
        role: string;
        name: string | null;
        email: string | null;
        status: string;
        invited_by: string;
        expired: boolean;
      }>(
        `SELECT role, name, email, status, invited_by, expires_at <= now() AS expired
         FROM member_invite WHERE id = $1 AND org_id = app_org_id() FOR UPDATE`,
        [args.inviteId],
      )
    ).rows[0];
    if (invite === undefined || invite.status !== 'pending' || invite.name === null) {
      throw new RefusedError(`the invite is not pending (${invite?.status ?? 'gone'})`);
    }
    if (invite.expired) throw new RefusedError('the invite has expired; ask for a new one');
    if ((invite.email ?? '').trim().toLowerCase() !== accountEmail) {
      throw new RefusedError(
        "the account's e-mail address differs from the invite's; confirm the person with the requester",
      );
    }
    const role = parseRole(invite.role);
    const inviter = (
      await tx.query<{ role: string; removed: boolean }>(
        `SELECT role, removed_at IS NOT NULL AS removed
         FROM membership WHERE id = $1 AND org_id = app_org_id()`,
        [invite.invited_by],
      )
    ).rows[0];
    const inviterRole = inviter === undefined ? null : parseRole(inviter.role);
    if (
      role === null ||
      inviter === undefined ||
      inviter.removed ||
      inviterRole === null ||
      !grantableRoles(inviterRole, 'invite').includes(role)
    ) {
      throw new RefusedError(
        'the person who requested the invite was removed or can no longer give this role; the organisation requests it again',
      );
    }

    const here = (
      await tx.query<{ id: string; removed: boolean }>(
        `SELECT id, removed_at IS NOT NULL AS removed FROM membership
         WHERE oidc_sub = $1 AND org_id = app_org_id() FOR NO KEY UPDATE`,
        [account.subject],
      )
    ).rows[0];
    if (here !== undefined && !here.removed) {
      throw new RefusedError('this account is already an active member of the organisation');
    }
    let membershipId: string;
    if (here !== undefined) {
      // The person comes back: the invite's role and name, signed in "never", and the cut-off
      // (sessions_valid_after) kept, so their old sessions stay ended.
      await named(
        tx.query(
          `UPDATE membership
           SET role = $2, display_name = $3, removed_at = NULL, removed_by = NULL,
               first_signed_in_at = NULL
           WHERE id = $1 AND org_id = app_org_id()`,
          [here.id, role, invite.name],
        ),
      );
      membershipId = here.id;
    } else {
      membershipId = first(
        (
          await named(
            tx.query<{ id: string }>(
              `INSERT INTO membership (org_id, oidc_sub, role, display_name)
               VALUES (app_org_id(), $1, $2, $3) RETURNING id`,
              [account.subject, role, invite.name],
            ),
          )
        ).rows,
      ).id;
    }
    // The guard deletes the invite's name and e-mail address and stamps closed_at.
    await tx.query(
      `UPDATE member_invite SET status = 'fulfilled', fulfilled_membership_id = $2
       WHERE id = $1 AND org_id = app_org_id()`,
      [args.inviteId, membershipId],
    );
    const reactivated = here !== undefined;
    const org = first(
      (await tx.query<{ name: string }>('SELECT name FROM organization WHERE id = app_org_id()'))
        .rows,
    );
    return {
      value: {
        membershipId,
        orgId,
        role,
        reactivated,
        lines: [
          `Invite ${inviteReference(args.inviteId)} fulfilled${reactivated ? ' (removed member reactivated)' : ''}.`,
          `Membership ${membershipId} in ${printable(org.name)} (${orgId}) as ${ROLE_LABELS[role]}.`,
        ],
      },
      audit: systemEvent({
        action: 'membership.create',
        objectType: 'membership',
        objectId: membershipId,
        detail: {
          role,
          inviteId: args.inviteId,
          reactivated,
          requestRef: inviteReference(args.inviteId),
          confirmedWith: args.confirmedWith,
          executedBy: args.executedBy,
        },
      }),
    };
  });
}

/**
 * The organisation of `tx`, `"<name>" (<id>)`, read inside it. The commands that find a member by a
 * username or an id name it first: a mistyped one may be another customer's.
 */
async function organisationOf(tx: OrgTx): Promise<string> {
  const { id, name } = first(
    (
      await tx.query<{ id: string; name: string }>(
        'SELECT id, name FROM organization WHERE id = app_org_id()',
      )
    ).rows,
  );
  return `${JSON.stringify(printable(name))} (${id})`;
}

export interface MembershipResult extends Result {
  readonly membershipId: string;
}

/** Names an active member (once for every member from before 0013, D4 a). */
export async function setName(
  pool: MigratorPool,
  idp: IdpDirectory,
  args: SetNameArgs,
): Promise<MembershipResult> {
  const lookup =
    'username' in args.target
      ? {
          sql: sql`SELECT id, org_id FROM public.membership WHERE oidc_sub = $1`,
          value: await subjectOf(idp, args.target.username),
        }
      : {
          sql: sql`SELECT id, org_id FROM public.membership WHERE id = $1`,
          value: args.target.membershipId,
        };
  return changePreOrg(pool, provisionStatement('set-name'), async (pre, enterOrg) => {
    const member = await asDefiner(
      pool,
      pre,
      async (definer) =>
        (await definer.query<{ id: string; org_id: string }>(lookup.sql, [lookup.value])).rows[0],
    );
    if (member === undefined) throw new RefusedError('no membership matches');
    const tx = await enterOrg(member.org_id);
    await lockOrgMembership(tx);
    await refuseClosed(tx);
    const current = (
      await tx.query<{ display_name: string | null }>(
        `SELECT display_name FROM membership
         WHERE id = $1 AND org_id = app_org_id() AND removed_at IS NULL FOR NO KEY UPDATE`,
        [member.id],
      )
    ).rows[0];
    if (current === undefined) throw new RefusedError('the member was removed');
    const heading = `Organisation ${await organisationOf(tx)}:`;
    // As PATCH /api/members/:id: the same name again (a repeated run) writes no row and no audit.
    if (current.display_name === args.name) {
      return {
        value: {
          membershipId: member.id,
          lines: [heading, `Membership ${member.id} already has this name; nothing changed.`],
        },
        audit: unaudited('nothing_changed'),
      };
    }
    // As PATCH /api/members/:id: a pending invite keeps its name until it is fulfilled with it,
    // so taking the name would leave the invite stuck. Checked under the membership lock.
    const invited = await tx.query(
      `SELECT 1 FROM member_invite
       WHERE org_id = app_org_id() AND status = 'pending' AND lower(name) = lower($1)
       LIMIT 1`,
      [args.name],
    );
    if (invited.rows.length > 0) {
      throw new RefusedError(
        'an invite waiting for TINNOX uses this name; fulfil or cancel it first, or agree a different name',
      );
    }
    await named(
      tx.query('UPDATE membership SET display_name = $2 WHERE id = $1 AND org_id = app_org_id()', [
        member.id,
        args.name,
      ]),
    );
    return {
      value: {
        membershipId: member.id,
        lines: [heading, `Name set for membership ${member.id}.`],
      },
      audit: systemEvent({
        action: 'membership.update',
        objectType: 'membership',
        objectId: member.id,
        detail: {
          fields: ['displayName'],
          requestRef: args.requestRef,
          executedBy: args.executedBy,
        },
      }),
    };
  });
}

export interface MfaResetResult extends MembershipResult {
  readonly sessionsEnded: number;
}

/**
 * Ends the member's sessions and sets the cut-off, so the next sign-in asks for the password and
 * one-time code. Staff run it before they reset the account at the identity provider, to read whose
 * customer it is, and again after it.
 */
export async function mfaReset(
  pool: MigratorPool,
  idp: IdpDirectory,
  args: MfaResetArgs,
): Promise<MfaResetResult> {
  const subject = await subjectOf(idp, args.username);
  return changePreOrg(pool, provisionStatement('mfa-reset'), async (pre, enterOrg) => {
    const member = await asDefiner(
      pool,
      pre,
      async (definer) =>
        (
          await definer.query<{ id: string; org_id: string }>(
            'SELECT id, org_id FROM public.membership WHERE oidc_sub = $1 AND removed_at IS NULL',
            [subject],
          )
        ).rows[0],
    );
    if (member === undefined) throw new RefusedError('this account has no active membership');
    const tx = await enterOrg(member.org_id);
    await lockOrgMembership(tx);
    await refuseClosed(tx);
    const target = await tx.query(
      `SELECT 1 FROM membership WHERE id = $1 AND org_id = app_org_id() AND removed_at IS NULL
       FOR NO KEY UPDATE`,
      [member.id],
    );
    if (target.rows.length === 0) throw new RefusedError('the member was removed');
    const organisation = await organisationOf(tx);
    const others = await tx.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM membership
       WHERE org_id = app_org_id() AND id <> $1 AND removed_at IS NULL AND role IN ('owner', 'admin')`,
      [member.id],
    );
    if ((others.rows[0]?.n ?? 0) > 0 && args.confirmedWith === null) {
      throw new RefusedError(
        `organisation ${organisation} has another active Owner or Admin: confirm the reset with them first, then pass --confirmed-with <ref>`,
      );
    }
    // The definer owns sec.session_revoke_membership; the migrator gets no EXECUTE grant.
    const sessionsEnded = await asDefiner(pool, tx, () => sessionRevokeMembership(tx, member.id));
    return {
      value: {
        membershipId: member.id,
        sessionsEnded,
        lines: [
          `Organisation ${organisation}:`,
          `Membership ${member.id}: ${sessionsEnded} session(s) ended; the next sign-in asks for the password and one-time code.`,
          'Sign the user out at the identity provider too.',
        ],
      },
      audit: systemEvent({
        action: 'membership.mfa_reset',
        objectType: 'membership',
        objectId: member.id,
        detail: {
          requestRef: args.requestRef,
          executedBy: args.executedBy,
          ...(args.confirmedWith === null ? {} : { confirmedWith: args.confirmedWith }),
          sessionsEnded,
        },
      }),
    };
  });
}

export interface RestoreOwnerResult extends Result {
  readonly ownerId: string;
  /** Everyone replaced (successor path only). */
  readonly removedIds: readonly string[];
  readonly sessionsEnded: number;
  readonly invitesCancelled: number;
}

/**
 * Refuses unless `usedRecently` names exactly those of `members` who signed in within the last 7
 * days, with a line for each it leaves out and each it should not name. The organisation's activity
 * history tells: a session's own row is deleted about a day after it ends.
 */
async function refuseRecentSignIn<M extends { readonly id: string }>(
  tx: OrgTx,
  members: readonly M[],
  usedRecently: readonly string[],
  line: (member: M, day: string) => string,
): Promise<void> {
  const { rows } = await tx.query<{ id: string; day: string }>(
    `SELECT actor_id AS id,
            to_char(max(occurred_at) AT TIME ZONE 'Australia/Sydney', 'FMDD FMMonth YYYY') AS day
     FROM audit_event
     WHERE org_id = app_org_id() AND category = 'auth' AND action = 'auth.login'
       AND result = 'success' AND actor_id = ANY($1) AND occurred_at > now() - interval '7 days'
     GROUP BY actor_id`,
    [members.map((member) => member.id)],
  );
  const days = new Map(rows.map(({ id, day }) => [id, day]));
  const problems = [
    ...members.flatMap((member) => {
      const day = days.get(member.id);
      return day === undefined || usedRecently.includes(member.id) ? [] : [line(member, day)];
    }),
    ...usedRecently
      .filter((id) => !days.has(id))
      .map(
        (id) =>
          `--used-recently names ${id}, but the command does not stop for that id: it is not somebody this command checks, or they did not sign in within the last 7 days. Nothing was written. Run the command again without --used-recently for this id.`,
      ),
  ];
  if (problems.length > 0) throw new RefusedError(problems.join('\n'));
}

/**
 * Lost-owner break-glass, on a written request approved by a second staff member: promote an
 * active member who has signed in, or, when everyone is gone, put a successor in place of every
 * active member. Staff name each of them, so nobody they did not name is removed.
 */
export async function restoreOwner(
  pool: MigratorPool,
  idp: IdpDirectory,
  args: RestoreOwnerArgs,
): Promise<RestoreOwnerResult> {
  const approval = {
    requestRef: args.requestRef,
    executedBy: args.executedBy,
    approvedBy: args.approvedBy,
    ...(args.usedRecently.length > 0 ? { usedRecently: args.usedRecently } : {}),
  };
  const statement = provisionStatement('restore-owner');
  if (args.mode === 'promote') {
    return changePreOrg(pool, statement, async (pre, enterOrg) => {
      const member = await asDefiner(
        pool,
        pre,
        async (definer) =>
          (
            await definer.query<{ org_id: string }>(
              'SELECT org_id FROM public.membership WHERE id = $1',
              [args.membershipId],
            )
          ).rows[0],
      );
      if (member === undefined) throw new RefusedError('no membership has this id');
      const tx = await enterOrg(member.org_id);
      await lockOrgMembership(tx);
      await refuseClosed(tx);
      const target = first(
        (
          await tx.query<{ role: string; removed: boolean; signed_in: boolean }>(
            `SELECT role, removed_at IS NOT NULL AS removed, first_signed_in_at IS NOT NULL AS signed_in
             FROM membership WHERE id = $1 AND org_id = app_org_id() FOR NO KEY UPDATE`,
            [args.membershipId],
          )
        ).rows,
      );
      if (target.removed) {
        throw new RefusedError(
          'the member was removed. A removed member comes back only through an invite that an active Owner or Admin asks for (`fulfil`); --successor takes an account that was never a member of any organisation',
        );
      }
      if (!target.signed_in) {
        throw new RefusedError('only someone who has signed in at least once can be made an Owner');
      }
      if (target.role === 'owner') throw new RefusedError('the member is already an Owner');
      // The audit row names the role the member had, from the closed list.
      const from = parseRole(target.role);
      if (from === null) throw new RefusedError('the member has a role this tool does not know');
      // The row locks wait for a sign-in under way, which holds its member's row until its commit.
      const owners = await tx.query<{ id: string }>(
        `SELECT id FROM membership
         WHERE org_id = app_org_id() AND role = 'owner' AND removed_at IS NULL
         ORDER BY created_at, id FOR NO KEY UPDATE`,
      );
      await refuseRecentSignIn(
        tx,
        owners.rows,
        args.usedRecently,
        ({ id }, day) =>
          `Owner ${id} last signed in to TINNOX on ${day}. Nothing was written. Ask that Owner first: while a licence or a trial counts, they can make this person an Owner on the Users page. If that Owner is really gone, run the command again with --used-recently ${id}.`,
      );
      await tx.query(
        "UPDATE membership SET role = 'owner' WHERE id = $1 AND org_id = app_org_id()",
        [args.membershipId],
      );
      return {
        value: {
          ownerId: args.membershipId,
          removedIds: [],
          sessionsEnded: 0,
          invitesCancelled: 0,
          lines: [
            `Organisation ${await organisationOf(tx)}:`,
            `Membership ${args.membershipId} is now an Owner.`,
          ],
        },
        audit: systemEvent({
          action: 'membership.role_change',
          objectType: 'membership',
          objectId: args.membershipId,
          detail: {
            from,
            to: 'owner',
            sessionsEnded: 0,
            invitesCancelled: 0,
            reason: 'owner_recovery',
            ...approval,
          },
        }),
      };
    });
  }

  const { successor, replaces } = args;
  const account = await enabledAccount(idp, successor.username);
  return changePreOrg(pool, statement, async (pre, enterOrg) => {
    const found = await asDefiner(pool, pre, async (definer) => ({
      old: (
        await definer.query<{ org_id: string }>(
          'SELECT org_id FROM public.membership WHERE id = $1',
          [replaces[0]],
        )
      ).rows[0],
      taken:
        (
          await definer.query('SELECT 1 FROM public.membership WHERE oidc_sub = $1', [
            account.subject,
          ])
        ).rows.length > 0,
    }));
    if (found.old === undefined) {
      throw new RefusedError('no membership has the first --replaces id; nothing was written');
    }
    if (found.taken) {
      throw new RefusedError(
        'the successor account already has a membership, removed or not (one organisation per person)',
      );
    }
    const tx = await enterOrg(found.old.org_id);
    await lockOrgMembership(tx);
    await refuseClosed(tx);
    const active = (
      await tx.query<{ id: string; role: string }>(
        `SELECT id, role FROM membership WHERE org_id = app_org_id() AND removed_at IS NULL
         ORDER BY created_at, id FOR NO KEY UPDATE`,
      )
    ).rows;
    const names = new Set(replaces);
    const hit = active.filter((member) => names.has(member.id)).length;
    if (hit !== active.length || hit !== names.size) {
      const more = names.size - hit;
      throw new RefusedError(
        `--replaces must name every active member of one organisation and nobody else: the organisation of the first id has ${active.length} active member${active.length === 1 ? '' : 's'}, and you named ${hit} of them${more === 0 ? '' : ` and ${more} more id(s)`}; nothing was written. If someone is still there, do not replace anybody: if that person is an Owner, no new Owner is needed, and another member who has signed in can be made an Owner with --promote`,
      );
    }
    const gone = active.map(({ id, role }) => {
      // The audit row names the role the member had, from the closed list.
      const previousRole = parseRole(role);
      if (previousRole === null) {
        throw new RefusedError('a member has a role this tool does not know');
      }
      return { id, previousRole };
    });
    await refuseRecentSignIn(
      tx,
      gone,
      args.usedRecently,
      ({ id, previousRole }, day) =>
        `Membership ${id} (${ROLE_LABELS[previousRole]}) last signed in to TINNOX on ${day}. Nothing was written. Check with that person first; if they are really gone, run the command again with --used-recently ${id}.`,
    );
    // First, so the last-owner trigger finds an Owner when the old ones are removed.
    const { id: ownerId } = first(
      (
        await named(
          tx.query<{ id: string }>(
            `INSERT INTO membership (org_id, oidc_sub, role, display_name)
             VALUES (app_org_id(), $1, 'owner', $2) RETURNING id`,
            [account.subject, successor.name],
          ),
        )
      ).rows,
    );
    const removed = [];
    for (const { id, previousRole } of gone) {
      await tx.query(
        'UPDATE membership SET removed_at = now() WHERE id = $1 AND org_id = app_org_id()',
        [id],
      );
      const { rows: invites } = await tx.query<{ id: string; role: string }>(
        `UPDATE member_invite SET status = 'cancelled'
         WHERE org_id = app_org_id() AND invited_by = $1 AND status = 'pending'
         RETURNING id, role`,
        [id],
      );
      const sessionsEnded = await asDefiner(pool, tx, () => sessionRevokeMembership(tx, id));
      removed.push({ id, previousRole, invites, sessionsEnded });
    }
    const cancelled = removed.flatMap((member) => member.invites);
    return {
      value: {
        ownerId,
        removedIds: removed.map((member) => member.id),
        sessionsEnded: removed.reduce((sum, member) => sum + member.sessionsEnded, 0),
        invitesCancelled: cancelled.length,
        lines: [
          `Organisation ${await organisationOf(tx)}:`,
          `Owner membership ${ownerId} created.`,
          ...removed.map(
            (member) =>
              `Membership ${member.id} (${ROLE_LABELS[member.previousRole]}) removed: ${member.sessionsEnded} session(s) ended, ${member.invites.length} invite(s) cancelled.`,
          ),
          'Disable the identity-provider account of everyone removed.',
        ],
      },
      // Each cancelled invite, the new Owner, then everyone removed.
      audit: [
        ...cancelled.map((invite) =>
          systemEvent({
            action: 'invite.cancel',
            objectType: 'invite',
            objectId: invite.id,
            detail: {
              role: invite.role,
              reason: 'inviter_removed',
              executedBy: args.executedBy,
            },
          }),
        ),
        systemEvent({
          action: 'membership.create',
          objectType: 'membership',
          objectId: ownerId,
          detail: {
            role: 'owner',
            inviteId: null,
            reactivated: false,
            reason: 'owner_recovery',
            ...approval,
          },
        }),
        ...removed.map((member) =>
          systemEvent({
            action: 'membership.remove',
            objectType: 'membership',
            objectId: member.id,
            detail: {
              previousRole: member.previousRole,
              sessionsEnded: member.sessionsEnded,
              invitesCancelled: member.invites.length,
              reason: 'owner_recovery',
              ...approval,
            },
          }),
        ),
      ],
    };
  });
}

/**
 * Every provision-member command: the function the CLI runs for it, and each audit action the
 * command can write. tests/integration/provision-member.test.ts goes through this table and
 * fails each of those actions in turn, so a new command, or a new audit row in an old one,
 * needs a case there that shows nothing is committed (SCR-09). A command of
 * READ_ONLY_PROVISION_COMMANDS states no action, and the type allows that to it alone.
 */
export const PROVISION_COMMANDS = {
  'org-create': {
    run: orgCreate,
    audits: ['membership.create', 'org.licence_grant', 'org.licence_contact_set'],
  },
  'licence-grant': {
    run: licenceGrant,
    audits: ['org.licence_grant', 'org.licence_contact_set'],
  },
  'licence-end': { run: licenceEnd, audits: ['org.licence_end'] },
  'licence-contact': { run: licenceContact, audits: ['org.licence_contact_set'] },
  'licence-offer': {
    run: licenceOffer,
    audits: ['org.licence_offer', 'org.licence_offer_withdraw'],
  },
  'licence-offer-withdraw': { run: licenceOfferWithdraw, audits: ['org.licence_offer_withdraw'] },
  'licence-customer': { run: licenceCustomer, audits: ['org.licence_customer'] },
  // Reads only (READ_ONLY_PROVISION_COMMANDS): no action, and nothing written.
  'licence-list': { run: licenceList, audits: [] },
  // The one audit row no helper writes: the expiry and its rows are one statement (see pending).
  pending: { run: pending, audits: ['invite.cancel'] },
  fulfil: { run: fulfil, audits: ['membership.create'] },
  'set-name': { run: setName, audits: ['membership.update'] },
  'mfa-reset': { run: mfaReset, audits: ['membership.mfa_reset'] },
  'restore-owner': {
    run: restoreOwner,
    audits: ['membership.role_change', 'invite.cancel', 'membership.create', 'membership.remove'],
  },
} as const satisfies ProvisionCommandTable;

/**
 * The statement a change of `command` is held to: the audits of its row in PROVISION_COMMANDS,
 * which changePreOrg and changeOrgAsMigrator of @tinnox/db compare with what the change recorded
 * before COMMIT (adoption plan step 20). They take no statement written in place, so a command
 * gets its statement here, from the table the audit-failure test goes through.
 */
export function provisionStatement(command: ProvisionCommand): AuditStatement {
  // A name the type checker did not read reaches no row.
  if (!Object.hasOwn(PROVISION_COMMANDS, command)) {
    throw new Error(
      `no provisioning command is called ${String(command)}: a command gets its row in PROVISION_COMMANDS (scripts/lib/provision.ts) with the audit actions it writes, and each its case in tests/integration/provision-member.test.ts`,
    );
  }
  const row: { readonly audits: readonly ProvisionAuditAction[] } = PROVISION_COMMANDS[command];
  return issueAuditStatement({
    stated: { actions: row.audits },
    statedIn: `the audits of ${command} in PROVISION_COMMANDS (scripts/lib/provision.ts)`,
  });
}

type ProvisionCommandTable = {
  readonly [C in Command]: {
    readonly run: (pool: MigratorPool, idp: IdpDirectory, args: CommandArgs[C]) => Promise<Result>;
    // At least one: every command that changes tenant or security state, which D3 audits. Only
    // the seed's statement (seedStatement of @tinnox/db/migrate) and the commands that only read
    // (READ_ONLY_PROVISION_COMMANDS, which change nothing) state none (step 20).
    readonly audits: C extends ReadOnlyCommand
      ? readonly []
      : readonly [ProvisionAuditAction, ...ProvisionAuditAction[]];
  };
};

function runCommand<C extends Command>(
  pool: MigratorPool,
  idp: IdpDirectory,
  call: InvocationOf<C>,
): Promise<Result> {
  // Typed as the mapped table, so the command's own run takes the command's own arguments.
  const table: ProvisionCommandTable = PROVISION_COMMANDS;
  return table[call.command].run(pool, idp, call.args);
}

/**
 * Runs one parsed invocation through PROVISION_COMMANDS: the CLI (scripts/provision-member.ts)
 * has no dispatch of its own, so the table the audit-failure test goes through is the one the
 * CLI runs (SCR-09).
 */
export function runInvocation(
  pool: MigratorPool,
  idp: IdpDirectory,
  call: Invocation,
): Promise<Result> {
  return runCommand(pool, idp, call);
}

/** Where the CLI prints: the staff terminal. */
export interface StaffTerminal {
  log(line: string): void;
  error(line: unknown): void;
}

/**
 * What a run that did not confirm tells staff: the command may or may not have been applied.
 * Every licence command that writes, but org-create, may be run again as it was: a repeat that
 * finds its change made writes nothing.
 */
export const OUTCOME_UNKNOWN =
  'outcome unknown: read the audit log, or run `pending` or `licence-list --org <id>`, before running again; licence-grant, licence-end, licence-contact, licence-offer, licence-offer-withdraw and licence-customer may be run again unchanged (a repeat that finds its change made writes nothing)';

/**
 * Prints how a command ended and returns the exit code: 0 done, 1 refused, failed or unknown.
 * `ended` is settle(runInvocation(...)): each command is one transaction, so its three outcomes
 * are the three reports. A COMMIT that did not confirm is never reported as a refusal or a
 * failure, either of which would tell staff to run the command again (SCX-03).
 */
export function reportEnd(ended: TxEnd<Result>, terminal: StaffTerminal): 0 | 1 {
  switch (ended.end) {
    case 'committed':
      for (const line of ended.value.lines) terminal.log(line);
      return 0;
    case 'rolled_back':
      if (ended.error instanceof RefusedError) terminal.error(`refused: ${ended.error.message}`);
      else {
        terminal.error(ended.error instanceof Error ? ended.error.message : ended.error);
        terminal.error('Nothing was written. Running it again is safe.');
      }
      return 1;
    case 'unknown':
      terminal.error(OUTCOME_UNKNOWN);
      return 1;
  }
}
