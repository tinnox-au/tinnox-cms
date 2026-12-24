/**
 * Register of the columns that hold a membership id, read by catalogue.integration.test.ts,
 * which derives the columns from the migrated schema (foreign keys to `membership`, and columns
 * with "membership" in their name, which need no foreign key) and fails on one without an entry
 * (RCX-01). An entry says what the column lets happen on the member's behalf, and how that ends
 * when the member is removed, reactivated, or has their sessions ended (the cut-off,
 * `membership.sessions_valid_after`).
 *
 * Not seen by the derivation: a text column that holds a member id by convention only
 * (`audit_event.actor_id`, a record).
 */
export interface MemberReference {
  /**
   * - `revoked`: ended at once by the change that ends the member's sessions.
   * - `cut-off`: checked where the pending thing is used, against the member row and its cut-off.
   * - `cut-off at confirmation`: as `cut-off`, for an alert address (D22).
   * - `cancelled on removal`: closed by the change that removes or demotes the member.
   * - `record only`: says who did something; authorises nothing afterwards.
   */
  readonly closes:
    'revoked' | 'cut-off' | 'cut-off at confirmation' | 'cancelled on removal' | 'record only';
  readonly how: string;
}

/** Keyed by schema, table and column. */
export const MEMBER_REFERENCES: Readonly<Record<string, MemberReference>> = {
  'public.alert_recipient.created_by': {
    closes: 'cut-off at confirmation',
    how: 'Decision D22: confirming a pending address, and showing it as waiting, require that the member who added it is still active and that the address is newer than their cut-off; an address with no recorded adder is dead, and a reactivation keeps the cut-off. Confirmed addresses stay. One predicate in apps/api/src/routes/alert-recipients.ts (ADDER_STILL_HAS_ACCESS), read by the confirmation and by the list status; pinned by tests/integration/display-alerts.test.ts and, for the reactivation, tests/integration/provision-member.test.ts.',
  },
  'public.emergency_message.cleared_by': {
    closes: 'record only',
    how: 'Who cleared the message; set as it is cleared, and a cleared message never changes (emergency_message_guard).',
  },
  'public.emergency_message.created_by': {
    closes: 'record only',
    how: "Who sent the message. It is the organisation's message once sent: removing the sender, or ending their sessions, does not take it off the screens. It ends at its expiry, 24 hours at most (emergency_message_expiry_window), or when any holder of emergency.trigger clears it (docs/portal-v2/stage-c-emergency.md sections 3 and 7).",
  },
  'public.media.created_by': {
    closes: 'record only',
    how: 'Who uploaded the item. It belongs to the organisation and stays when the member goes.',
  },
  'public.member_invite.closed_by': {
    closes: 'record only',
    how: 'Who cancelled the invite; set as the invite closes, and a closed invite never changes (member_invite_guard).',
  },
  'public.member_invite.fulfilled_membership_id': {
    closes: 'record only',
    how: 'The member the invite became; set as the invite closes. That member is governed by their own row.',
  },
  'public.member_invite.invited_by': {
    closes: 'cancelled on removal',
    how: 'Removing the member cancels every pending invite they sent, and demoting them cancels those for a role they can no longer give, in the same transaction (cancelInvitesOf in apps/api/src/routes/members.ts, and the owner recovery in scripts/lib/provision.ts). provision-member fulfil checks the inviter again and refuses when they are removed or can no longer give the role. A cancelled invite is closed for good, so a reactivation brings none back. Ending the sessions of a member who keeps their role (sign out everywhere, MFA reset, the incident script) leaves their invites pending.',
  },
  'public.membership.removed_by': {
    closes: 'record only',
    how: 'Who removed the member. A removal is final for the API (membership_guard), whoever did it.',
  },
  'public.pairing_claim_failure.membership_id': {
    closes: 'record only',
    how: "A count of the member's wrong pairing codes, kept for a day to throttle guessing. It only ever refuses a claim, and sec.pairing_claim refuses a removed member before it counts.",
  },
  'public.pairing_session.claimed_by_membership': {
    closes: 'cut-off',
    how: 'sec.pairing_complete hands out the device credential only while the member who claimed the code is active and the claim is later than their cut-off (0013, RCX-01). Removal, demotion, sign out everywhere, MFA reset, owner recovery and the incident script all set the cut-off, and a reactivation keeps it, so a claim from before stays dead.',
  },
  'public.publication.created_by': {
    closes: 'record only',
    how: "Who published. A publication is the organisation's content and stays live when the member goes.",
  },
  'public.session.membership_id': {
    closes: 'revoked',
    how: 'sec.session_revoke_membership ends the live sessions and sets the cut-off; sec.session_by_id_hash refuses a session of a removed member or from before the cut-off, and sec.session_create refuses a sign-in authenticated before it. A reactivation keeps the cut-off.',
  },
  'public.wayfinding_closure.cleared_by': {
    closes: 'record only',
    how: 'Who ended the closure early; set as it is cleared, and a cleared closure never changes (wayfinding_closure_guard).',
  },
  'public.wayfinding_closure.created_by': {
    closes: 'record only',
    how: "Who closed the paths or connectors. It is the organisation's closure once made: removing the member, or ending their sessions, does not reopen them. It ends at its end time, or when any holder of map.write clears it (docs/wayfinding-plan.md section 6.2; apps/api/src/routes/wayfinding-closures.ts).",
  },
  'public.wayfinding_link.created_by': {
    closes: 'record only',
    how: "Who made the link. The link is the organisation's public address of the map, not the member's: removing them, or ending their sessions, leaves it answering, as a printed code must. It ends when any holder of map.link revokes it, when the map is withdrawn or deleted, or when TINNOX switches the organisation's wayfinding off (sec.wayfinding_link_by_token_hash, 0027).",
  },
  'public.wayfinding_link.revoked_by': {
    closes: 'record only',
    how: 'Who revoked the link; set as it is revoked, and a revoked link never changes (wayfinding_link_guard).',
  },
  'public.wayfinding_map_version.imported_by': {
    closes: 'record only',
    how: "Who imported the document. A version is the organisation's and authorises nothing by itself: nothing is public until a holder of map.publish publishes it, and that check is on the publisher, at the publish.",
  },
  'public.wayfinding_map_version.published_by': {
    closes: 'record only',
    how: "The Admin or Owner who published the version (W4); set once, as it is published, and a published version never changes (wayfinding_map_version_guard). What they published is the organisation's public map: removing them, or ending their sessions, does not withdraw it. Any holder of map.publish withdraws it or publishes another (docs/wayfinding-plan.md section 6.2).",
  },
};
