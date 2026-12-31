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
