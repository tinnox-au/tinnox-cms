/**
 * The closed lists of a customer's deletion (docs/customer-deletion-design.md), which the staff
 * tool org-delete takes from staff (scripts/lib/org-delete-args.ts) and records in the audit rows
 * (./audit.ts). The bases are those of the CHECK organization_deletion_basis_known (0044).
 */

/** A case number, as the CHECKs of organization have it (0044). */
export const DELETION_REF_PATTERN = /^DEL-[0-9]{1,9}$/;

/** Why a deletion may start: section 1, decisions 2, 3 and 14. */
export const DELETION_BASES = ['notice', 'written_request', 'restore'] as const;
export type DeletionBasis = (typeof DELETION_BASES)[number];

/** Why a recorded notice is withdrawn (section 2). */
export const DELETION_WITHDRAWALS = ['bounced', 'objected', 'sent-in-error', 'overtaken'] as const;
export type DeletionWithdrawal = (typeof DELETION_WITHDRAWALS)[number];

/**
 * What one `org.deletion_step` row counts (section 4). The first nine are changes of the start,
 * the rest one group of tables each (scripts/lib/org-delete-tables.ts).
 */
export const DELETION_STEPS = [
  'features_off',
  'members_removed',
  'screens_revoked',
  'sessions',
  'pairing_claim_failures',
  'invites',
  'licence_contacts',
  'billing_account',
  'media_failed',
  'access',
  'plays',
  'screens_and_messages',
  'publications',
  'screens',
  'content',
  'maps_and_sites',
  'members',
] as const;
export type DeletionStep = (typeof DELETION_STEPS)[number];

/** What org-files-delete found on the server (section 8). */
export interface FilesResult {
  /** The database host it asked, which tells the environments apart. */
  readonly host: string;
  readonly orgId: string;
  readonly requestRef: string;
  readonly removed: number;
  /** The media folder of the organisation is not there. */
  readonly absent: boolean;
  /** Entries older than an hour in the folders all customers share. */
  readonly oldSharedEntries: number;
  /** The database's time, read before the folder was looked at. */
  readonly at: string;
}

const FILES_RESULT =
  /^org-files-delete host=([A-Za-z0-9.:-]+) org=([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}) case=(DEL-[0-9]{1,9}) removed=([0-9]{1,9}) folder=(absent|present) old-shared=([0-9]{1,9}) at=([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z)$/;

/** The one line a person carries from the server to `org-delete run --files-result`. */
export function filesResultLine(result: FilesResult): string {
  return `org-files-delete host=${result.host} org=${result.orgId} case=${result.requestRef} removed=${String(result.removed)} folder=${result.absent ? 'absent' : 'present'} old-shared=${String(result.oldSharedEntries)} at=${result.at}`;
}

/** The line read back, or null when it is not one whole line of org-files-delete. */
export function parseFilesResultLine(line: string): FilesResult | null {
  const parts = FILES_RESULT.exec(line.trim());
  if (parts === null) return null;
  const [, host = '', orgId = '', requestRef = '', removed, folder, shared, at = ''] = parts;
  const time = new Date(at);
  if (Number.isNaN(time.getTime()) || time.toISOString() !== at) return null;
  return {
    host,
    orgId,
    requestRef,
    removed: Number(removed),
    absent: folder === 'absent',
    oldSharedEntries: Number(shared),
    at,
  };
}
