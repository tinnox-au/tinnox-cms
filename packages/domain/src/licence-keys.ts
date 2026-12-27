import type { PermissionKey } from '@tinnox/contracts';

// The read-only rule as it falls on each permission key (docs/licence-phase-1-build-spec.md
// sections 6.1 and 7), for the portal, which hides what the API would refuse. The API's table of
// routes (ROUTE_PERMISSIONS, apps/api/src/auth/permissions.ts) cannot be imported by the portal
// (no app imports another app), so this summary of it lives here, where both may import it, and
// apps/api/src/auth/licence-keys.test.ts works it out again from ROUTE_PERMISSIONS and fails on
// any difference.

/**
 * What the read-only rule does to the writes a key allows, over every row of ROUTE_PERMISSIONS
 * that names the key:
 * - `none`: no write needs the key; it only reads, which is never refused.
 * - `active`: every write that needs it is refused while the organisation is not active: its
 *   `active` rows, and its `route` rows, which refuse then too (the pairing claim, upload,
 *   publish and push, spec 6.2 and 6.3; and the publish of a wayfinding map).
 * - `always`: no write that needs it is ever refused for a licence: its rows are `always`
 *   (removals, and clearing an emergency message), or the one `route` row that still lets a
 *   read-only organisation write, sending an emergency message within the licence's limits
 *   (docs/licence-parked-screens-design.md section 3.12), which the portal offers and explains.
 * - `mixed`: some of each. Its adds and changes are refused while not active; its removals are
 *   not. One key then covers both, so a control says which it offers (the portal's `useCan`).
 */
export type KeyLicence = 'none' | 'active' | 'always' | 'mixed';

/**
 * The read-only rule of each key (`KeyLicence`). Marked pure, so a bundle that never reads it
 * (the player imports this package and reads no licence) leaves it out.
 */
export const KEY_LICENCE: { readonly [K in PermissionKey]: KeyLicence } =
  /* @__PURE__ */ Object.freeze({
    'org.read': 'none',
    'activity.read': 'none',
    'audit.read': 'none',
    'content.write': 'active',
    'content.delete': 'always',
    'media.delete': 'always',
    'screen.assign': 'active',
    'push.publish': 'active',
    'screen.details': 'active',
    'screen.hours': 'active',
    // Add a screen, change its canvas or its sound, create or change a tag: active. Delete a
    // screen or a tag, mute a screen: always.
    'screen.setup': 'mixed',
    // Pair a player (the claim): refused while not active. Revoke a player: always.
    'screen.pair': 'mixed',
    'screen.alerts': 'active',
    'member.read': 'none',
    // Invite, change a role or a name: active. Remove, sign out, cancel an invitation: always.
    'member.manage': 'mixed',
    // Add an alert address: active. Delete one: always. Listing them is a read.
    'alerts.manage': 'mixed',
    'emergency.trigger': 'always',
    'report.read': 'none',
    // Wayfinding maps (CMS-116). Create, edit and import a map: active. Delete one, withdraw its
    // published version, end a closure and add one: always.
    'map.write': 'mixed',
    'map.publish': 'active',
    // Make a link: active. Revoke one: always.
    'map.link': 'mixed',
  });

/**
 * The removals of each `mixed` key: the rows of ROUTE_PERMISSIONS that name it and are `always`,
 * keyed `${METHOD} ${pattern}` as that table keys them. Every other row of the key is refused
 * while the organisation is not active. The portal offers a control of a mixed key as a
 * `'remove'` (its `useCan(key, 'remove')`) only when the control sends one of these, and each such
 * call names the entry it relies on. apps/api/src/auth/licence-keys.test.ts fails when the
 * table's rows say otherwise, so a removal that becomes a change, or a change that becomes a
 * removal, cannot leave the portal offering what the API refuses, or hiding what it allows.
 */
export const MIXED_KEY_REMOVALS: {
  readonly [K in PermissionKey]?: readonly string[];
} = /* @__PURE__ */ Object.freeze({
  // ScreensList and SummaryCard (delete a screen), TagsPage (delete a tag). Muting a screen is no
  // removal, but is never refused for a licence either: staff must be able to stop the noise
  // (docs/sound-on-screens-design.md section 7). The portal has no control for it yet.
  'screen.setup': [
    'DELETE /api/displays/:id',
    'DELETE /api/tags/:id',
    'POST /api/displays/:id/mute',
  ],
  // ScreensList, ScreenDetail and its PairingTab (revoke a player).
  'screen.pair': ['POST /api/displays/:id/revoke-player'],
  // UsersPage and InvitesCard (remove a member, sign a member out, cancel an invitation).
  'member.manage': [
    'POST /api/members/:id/remove',
    'POST /api/members/:id/sign-out',
    'POST /api/invites/:id/cancel',
  ],
  // AlertsPage (remove an address): the page's guard is a look, and its Remove needs no more.
  'alerts.manage': ['DELETE /api/alert-recipients/:id'],
  // The wayfinding pages of step 2.4 (CMS-116): delete a map, withdraw its published version,
  // revoke a link. The closures of step 5.2 (MapClosures): end one, and add one, which is no
  // removal but is never refused for a licence either (a way that cannot be used is closed).
  'map.write': [
    'DELETE /api/wayfinding/maps/:id',
    'POST /api/wayfinding/maps/:id/withdraw',
    'POST /api/wayfinding/closures/:id/clear',
    'POST /api/wayfinding/maps/:id/closures',
  ],
  'map.link': ['POST /api/wayfinding/links/:id/revoke'],
});

/**
 * How a control uses its key, for the read-only rule:
 * - `change`: it adds or changes something (the default of the portal's `useCan`).
 * - `remove`: it removes something, or sends one of the few writes that are allowed like a
 *   removal (MIXED_KEY_REMOVALS: adding a closure, muting a screen): allowed while read-only by a key whose
 *   removals are (`always` and `mixed` keys).
 * - `look`: it opens a page or reads; never refused for a licence. Only the role decides.
 */
export type KeyUse = 'change' | 'remove' | 'look';

/**
 * Whether a role holding `key` may use it as `use` while its organisation is `active` or not.
 * The role is the caller's to check first; this is the licence's half of the decision.
 */
export function keyAllowedByLicence(key: PermissionKey, use: KeyUse, active: boolean): boolean {
  if (active || use === 'look') return true;
  const rule = KEY_LICENCE[key];
  if (rule === 'none' || rule === 'always') return true;
  return rule === 'mixed' && use === 'remove';
}
