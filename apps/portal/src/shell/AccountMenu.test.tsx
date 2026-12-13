import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { AuthenticatedProvider } from '../session/AuthenticatedSession.tsx';
import { sessionFor, TEST_MEMBERSHIP_ID } from '../session/session.test-support.tsx';
import { AccountMenu } from './AccountMenu.tsx';
import { ShellContext, type ShellContextValue } from './ShellContext.ts';

const SHELL: ShellContextValue = {
  drawerMode: false,
  navOpen: false,
  openNav: () => undefined,
  signOut: { busy: false, error: null, start: () => undefined, dismissError: () => undefined },
  announcePage: () => undefined,
};

async function open(displayName: string | null) {
  const base = sessionFor('editor');
  const session = { ...base, user: { ...base.user, displayName } };
  const router = createMemoryRouter([
    {
      path: '/',
      element: (
        <AuthenticatedProvider session={session}>
          <ShellContext value={SHELL}>
            <AccountMenu />
          </ShellContext>
        </AuthenticatedProvider>
      ),
    },
  ]);
  const screen = await render(<RouterProvider router={router} />);
  await screen.getByTestId('account-menu').click();
}

afterEach(async () => {
  await cleanup();
});

/** The name and the line under it, as the menu's card shows them. */
async function card(displayName: string | null) {
  await open(displayName);
  await expect
    .poll(() => document.querySelector('.tx-account-card__name')?.textContent ?? null)
    .not.toBeNull();
  return {
    name: document.querySelector('.tx-account-card__name')?.textContent,
    meta: document.querySelector('.tx-account-card__meta')?.textContent,
  };
}

describe('AccountMenu names the signed-in person with memberLabel (SCR-12)', () => {
  it('shows the name TINNOX recorded, and the role and organisation under it', async () => {
    expect(await card('Edie Editor')).toEqual({
      name: 'Edie Editor',
      meta: 'Editor · Test organisation',
    });
  });

  it('shows "Unnamed person" and the reference for a member TINNOX has not named', async () => {
    const reference = TEST_MEMBERSHIP_ID.slice(0, 8).toUpperCase();
    expect(await card(null)).toEqual({
      name: `Unnamed person ${reference}`,
      meta: 'Editor · Test organisation',
    });
  });
});
