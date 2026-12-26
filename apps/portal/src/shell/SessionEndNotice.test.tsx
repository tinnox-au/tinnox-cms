/** The notice before the session's time limit: when it shows, what it says and where it leads. */
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { AuthenticatedProvider } from '../session/AuthenticatedSession.tsx';
import { sessionFor } from '../session/session.test-support.tsx';
import { NoticeStrip } from './NoticeStrip.tsx';
import { SessionEndNotice } from './SessionEndNotice.tsx';
import '../styles/index.css';

/** 5:00 pm where the test runs. */
const END = new Date(2026, 10, 14, 17, 0).getTime();
const MINUTE = 60_000;

const router = createMemoryRouter(
  [
    {
      path: '*',
      element: (
        <NoticeStrip>
          <SessionEndNotice />
        </NoticeStrip>
      ),
    },
  ],
  { initialEntries: ['/layouts/abc?tab=x'] },
);

const signedInUntil = (end: number) => (
  <AuthenticatedProvider session={sessionFor('viewer', { expiresAt: new Date(end).toISOString() })}>
    <RouterProvider router={router} />
  </AuthenticatedProvider>
);

const notice = () => document.querySelector('.tx-notice-strip [role="status"]');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
});

afterEach(async () => {
  await cleanup();
  vi.useRealTimers();
});

describe('SessionEndNotice', () => {
  it('shows from ten minutes before the end, and goes at the end', async () => {
    vi.setSystemTime(END - 10 * MINUTE - 1);
    await render(signedInUntil(END));
    expect(notice()).toBeNull();

    vi.advanceTimersByTime(MINUTE);
    await vi.waitFor(() => {
      expect(notice()).not.toBeNull();
    });
    expect(notice()?.textContent).toMatch(/Your session ends at 5:00\spm\./);
    expect(notice()?.textContent).toContain(
      'Save any changes, then sign in again to keep working.',
    );

    vi.advanceTimersByTime(10 * MINUTE);
    await vi.waitFor(() => {
      expect(notice()).toBeNull();
    });
  });

  it('shows at once on a page opened in the last ten minutes', async () => {
    vi.setSystemTime(END - 3 * MINUTE);
    await render(signedInUntil(END));
    expect(notice()).not.toBeNull();
  });

  it('goes when a new session is read, such as after a sign-in in another tab', async () => {
    vi.setSystemTime(END - 3 * MINUTE);
    const screen = await render(signedInUntil(END));
    expect(notice()).not.toBeNull();
    await screen.rerender(signedInUntil(END + 8 * 60 * MINUTE));
    expect(notice()).toBeNull();
  });

  it('leads to the sign-in and back to this page', async () => {
    vi.setSystemTime(END - 3 * MINUTE);
    const screen = await render(signedInUntil(END));
    await expect
      .element(screen.getByRole('link', { name: 'Sign in again' }))
      .toHaveAttribute('href', '/api/auth/login?returnTo=%2Flayouts%2Fabc');
  });

  it('takes no room while the strip is empty', async () => {
    vi.setSystemTime(END - 60 * MINUTE);
    await render(signedInUntil(END));
    const strip = document.querySelector('.tx-notice-strip');
    expect(strip?.getBoundingClientRect().height).toBe(0);
    expect(document.documentElement.style.getPropertyValue('--tx-notice-h')).toBe('0px');
  });
});
