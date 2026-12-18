import type { PermissionKey } from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { useCan } from '../session/AuthenticatedSession.tsx';
import { ForbiddenPage } from './ForbiddenPage.tsx';

/**
 * Renders a page only for a member whose role holds `permission`, and the "Your role doesn't
 * allow this" page otherwise. A convenience: the API refuses the page's requests anyway. The
 * role alone decides: opening a page is a look, which the licence never refuses, and a page that
 * would only offer what read-only refuses shows the licence banner and hides those controls.
 */
export function RequirePermission({
  permission,
  children,
}: {
  readonly permission: PermissionKey;
  readonly children: ReactNode;
}) {
  return useCan(permission, 'look') ? children : <ForbiddenPage />;
}
