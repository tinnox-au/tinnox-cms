/**
 * The real application frame for the component tests that measure a page at a phone's or a
 * tablet's width (`*.phone.test.tsx`, `*.tablet.test.tsx`, `*.coarse.test.tsx`), and the two
 * measures they all take. A test file still mocks `api/index.ts` itself, since `vi.mock` is
 * hoisted in the file that calls it, and serves the organisation (pageScans.test-support.tsx).
 */
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { expect } from 'vitest';
import { render } from 'vitest-browser-react';
import { routes } from './App.tsx';
import { PAGE_SCANS } from './pageScans.test-support.tsx';
import type { PagePath } from './routes.manifest.ts';
import { AuthenticatedProvider } from './session/AuthenticatedSession.tsx';
import { SessionProvider, useSessionState } from './session/SessionContext.tsx';

/** What App.tsx's Gate does once the session is read: the signed-in provider, then the router. */
function SignedIn({ at }: { readonly at: string }) {
  const { state } = useSessionState();
  if (state.status !== 'authenticated') return null;
  return (
    <AuthenticatedProvider session={state.session}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [at] })} />
    </AuthenticatedProvider>
  );
}

/** Renders the application frame at `at`, signed in with the session the API mock serves. */
export function open(at: string) {
  return render(
    <SessionProvider>
      <SignedIn at={at} />
    </SessionProvider>,
  );
}

/** Opens a routed page as its page scan does, and waits until it shows its data. */
export async function openPage(path: PagePath) {
  const scan = PAGE_SCANS[path];
  const screen = await open(scan.at);
  for (const locator of [scan.ready(screen)].flat()) {
    await expect.element(locator).toBeInTheDocument();
  }
  return screen;
}

/** Where the element is drawn, in the page's coordinates. */
export const box = (element: Element): DOMRect => element.getBoundingClientRect();

/** The first element in `within` that `selector` matches; the test fails when there is none. */
export function one(selector: string, within: ParentNode = document): HTMLElement {
  const found = within.querySelector(selector);
  if (!(found instanceof HTMLElement)) throw new Error(`nothing matches ${selector}`);
  return found;
}
