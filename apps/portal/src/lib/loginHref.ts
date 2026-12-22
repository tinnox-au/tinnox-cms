import { ROUTES, type AuthErrorCode } from '@tinnox/contracts';

const RETURN_TO_PATTERN = /^\/(?!\/)[A-Za-z0-9\-._~/]*$/;

/**
 * Sign-in is a full-page navigation: the API runs the OIDC flow and sets the session cookie.
 * After a "no access" answer the link asks for a new sign-in (`prompt=login`): the provider
 * still has that account's session and would otherwise return it at once, so the person could
 * not sign in with another account (CMS-138).
 */
export function loginHref(pathname: string, authError: AuthErrorCode | null): string {
  const query = new URLSearchParams();
  if (pathname !== '/' && pathname.length <= 200 && RETURN_TO_PATTERN.test(pathname)) {
    query.set('returnTo', pathname);
  }
  if (authError === 'no_membership') query.set('prompt', 'login');
  const text = query.toString();
  return text === '' ? ROUTES.authLogin : `${ROUTES.authLogin}?${text}`;
}
