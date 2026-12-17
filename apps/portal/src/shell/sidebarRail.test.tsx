/**
 * The sidebar starts as the 72 px icon rail between 900 and 1199 px and full width from 1200 px
 * (design-system.md, section 4); once the person uses the toggle, their choice holds for the page
 * session whatever the width does. Runs the real shell, as App.tsx's Gate mounts it.
 */
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { usePortalDocument } from '../a11y.test-support.ts';
import { apiClient } from '../api/index.ts';
import { routes } from '../App.tsx';
import { serveOrganisation } from '../pageScans.test-support.tsx';
import { AuthenticatedProvider } from '../session/AuthenticatedSession.tsx';
import { SessionProvider, useSessionState } from '../session/SessionContext.tsx';
import { sessionFor } from '../session/session.test-support.tsx';
import '../styles/index.css';

// Every endpoint is a mock that answers nothing until serveOrganisation says what it reads.
vi.mock('../api/index.ts', () => {
  const endpoints = new Map<string | symbol, ReturnType<typeof vi.fn>>();
  const noUnsubscribe = () => () => undefined;
  return {
    api: new Proxy(
      {},
      {
        get: (_target, name) => {
          let endpoint = endpoints.get(name);
          if (endpoint === undefined) {
            endpoint = vi.fn();
            endpoints.set(name, endpoint);
          }
          return endpoint;
        },
      },
    ),
    apiClient: { loadSession: vi.fn(), clearSession: vi.fn() },
    onUnauthenticated: noUnsubscribe,
    onForbidden: noUnsubscribe,
    onLicenceRefused: noUnsubscribe,
    onSessionChanged: noUnsubscribe,
  };
});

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

// The frame's own size, read when the file loads, put back after each case.
const FRAME = { width: window.innerWidth, height: window.innerHeight };
const RAIL_WIDTH = 1100;
const WIDE_WIDTH = 1280;

const sidebar = () => document.querySelector('aside.tx-sidebar');

async function openShell(width: number) {
  await page.viewport(width, 800);
  const screen = await render(
    <SessionProvider>
      <SignedIn at="/settings" />
    </SessionProvider>,
  );
  await expect.poll(() => sidebar()).not.toBeNull();
  return screen;
}

beforeEach(() => {
  usePortalDocument();
  serveOrganisation();
  vi.mocked(apiClient.loadSession).mockResolvedValue(sessionFor('owner'));
});

afterEach(async () => {
  await cleanup();
  vi.resetAllMocks();
});

describe('the sidebar rail between 900 and 1199 px', () => {
  it('starts as the rail at 1100 px', async () => {
    try {
      await openShell(RAIL_WIDTH);
      await expect.poll(() => sidebar()?.classList.contains('tx-sidebar--collapsed')).toBe(true);
    } finally {
      await page.viewport(FRAME.width, FRAME.height);
    }
  });

  it('starts full width at 1280 px', async () => {
    try {
      await openShell(WIDE_WIDTH);
      await expect.poll(() => sidebar()?.classList.contains('tx-sidebar--collapsed')).toBe(false);
    } finally {
      await page.viewport(FRAME.width, FRAME.height);
    }
  });

  it('keeps the person’s choice when the width changes', async () => {
    try {
      const screen = await openShell(RAIL_WIDTH);
      await expect.poll(() => sidebar()?.classList.contains('tx-sidebar--collapsed')).toBe(true);
      await screen.getByRole('button', { name: 'Expand sidebar' }).click();
      await expect.poll(() => sidebar()?.classList.contains('tx-sidebar--collapsed')).toBe(false);
      await page.viewport(WIDE_WIDTH, 800);
      await expect.poll(() => window.innerWidth).toBe(WIDE_WIDTH);
      await page.viewport(RAIL_WIDTH, 800);
      await expect.poll(() => window.innerWidth).toBe(RAIL_WIDTH);
      expect(sidebar()?.classList.contains('tx-sidebar--collapsed')).toBe(false);
    } finally {
      await page.viewport(FRAME.width, FRAME.height);
    }
  });

  it('follows the width while no choice was made', async () => {
    try {
      await openShell(WIDE_WIDTH);
      await expect.poll(() => sidebar()?.classList.contains('tx-sidebar--collapsed')).toBe(false);
      await page.viewport(RAIL_WIDTH, 800);
      await expect.poll(() => sidebar()?.classList.contains('tx-sidebar--collapsed')).toBe(true);
    } finally {
      await page.viewport(FRAME.width, FRAME.height);
    }
  });
});
