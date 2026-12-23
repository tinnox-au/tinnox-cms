import type { PermissionKey, SessionResponse } from '@tinnox/contracts';
import { keyAllowedByLicence, type KeyUse } from '@tinnox/domain';
import { createContext, useContext, useState, type ReactNode } from 'react';

// Imports nothing from api/: component tests mock api/index.ts with only `{ api }`, and a
// gated component that reached SessionContext.tsx (which imports apiClient) would fail to link.

export type AuthenticatedSession = Extract<SessionResponse, { authenticated: true }>;

const AuthenticatedContext = createContext<AuthenticatedSession | null>(null);

export function AuthenticatedProvider({
  session,
  children,
}: {
  readonly session: AuthenticatedSession;
  readonly children: ReactNode;
}) {
  return <AuthenticatedContext.Provider value={session}>{children}</AuthenticatedContext.Provider>;
}

/** The signed-in session. Only usable below the authenticated part of the tree. */
export function useSession(): AuthenticatedSession {
  const value = useContext(AuthenticatedContext);
  if (value === null) throw new Error('useSession must be used inside the signed-in area');
  return value;
}

/**
 * The one rule that hides a control: true when the member's role grants `key` and the
 * organisation's licence lets it be used as `use` now. While the organisation is in try-out or
 * locked it is read-only, "look and remove" (docs/licence-phase-1-build-spec.md sections 6.1 and
 * 7): a key whose every write the API then refuses allows nothing, and a key that covers both an
 * add and a removal (the `mixed` keys of KEY_LICENCE in @tinnox/domain) allows its removals
 * only, so a control that sends one of the removals MIXED_KEY_REMOVALS lists for its key says
 * `'remove'`, and names that entry. A page guard says
 * `'look'`: reading is never refused.
 */
export function canUse(
  session: AuthenticatedSession,
  key: PermissionKey,
  use: KeyUse = 'change',
): boolean {
  return (
    session.user.permissions.includes(key) &&
    keyAllowedByLicence(key, use, session.licence.state === 'active')
  );
}

/**
 * True when the signed-in member may use `key` as `use` now (`canUse`): an add or a change
 * unless `use` says otherwise. Only below AuthenticatedProvider. Hiding a control is a
 * convenience; the API decides every request.
 */
export function useCan(key: PermissionKey, use: KeyUse = 'change'): boolean {
  return canUse(useSession(), key, use);
}

/** useCan frozen at the first render: an editor decides read-only once, when it mounts. */
export function useCanAtMount(key: PermissionKey, use: KeyUse = 'change'): boolean {
  const now = useCan(key, use);
  // shortcut: read-only is decided at mount, so a promotion shows only after the editor is
  // opened again; follow the live value once editors can switch modes without losing drafts.
  const [atMount] = useState(now);
  return atMount;
}

/** Whether the organisation is read-only, for every role: a try-out, or its licence has ended. */
export function useReadOnlyOrganisation(): boolean {
  return useSession().licence.state !== 'active';
}

/**
 * useCan that stays true once it was: a refusal by the licence takes the key away, and must not
 * take the form, what was typed and the message with it. Given while the form is open, when the
 * licence is renewed, it shows at once. The API decides every request.
 */
export function useCanOnceGiven(key: PermissionKey, use: KeyUse = 'change'): boolean {
  const now = useCan(key, use);
  const [given, setGiven] = useState(now);
  if (now && !given) setGiven(true);
  return given || now;
}

/** What `useRefreshSession` gives; SessionProvider fills it with its silent refresh. */
export const RefreshSessionContext = createContext<() => void>(() => undefined);

/**
 * Reads the session again. A page calls it after a request that changed the screens in use (a
 * player paired or revoked, a screen deleted): the session's licence counts them, and "Screens
 * parked" must go once the person did what it asks. A refusal by the licence needs no call.
 */
export function useRefreshSession(): () => void {
  return useContext(RefreshSessionContext);
}
