/**
 * A push the API rejected for the organisation's licence (licence spec 6.3: a 200 whose screens
 * are rejected with the issue `licence_required`): the dialog's summary says so without blaming
 * the content (lib/pushDialog.ts, reportAttempt), and the rejected row offers no "Open playlist",
 * which nothing in the playlist would mend. A rejection for the content still offers it. A parked
 * screen (`screen_parked`, docs/licence-parked-screens-design.md sections 3.3 and 3.9) is the same:
 * its own words and group, never "Blocked" or "Fix the assigned content".
 */
import type { PushIssue, PushPlanResponse, PushResponse } from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import { WithSession } from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import { PushContext, type PushContextValue } from './PushContext.tsx';
import { PushDialog } from './PushDialog.tsx';

const { push } = vi.hoisted(() => ({
  push: vi.fn<(displayIds: readonly string[], key: string) => Promise<PushResponse>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { push } }));

afterEach(() => {
  vi.resetAllMocks();
});

const T = '2026-12-13T03:00:00.000Z';

const PLAN: PushPlanResponse = {
  items: [
    {
      display: { id: ID(1), name: 'Lobby' },
      playlist: { id: ID(8), name: 'Foyer loop' },
      schedule: null,
      layout: null,
      state: 'changes',
      issues: [],
      lastPushedAt: T,
    },
  ],
  pendingCount: 1,
};

const PUSH: PushContextValue = {
  plan: PLAN,
  planError: null,
  pendingCount: 1,
  refresh: () => undefined,
  openDialog: () => undefined,
  openPush: () => undefined,
  refreshPending: () => undefined,
};

function Frame({ children }: { readonly children: ReactNode }) {
  return (
    <MemoryRouter>
      <WithSession role="editor">
        <ToastProvider>
          <PushContext value={PUSH}>{children}</PushContext>
        </ToastProvider>
      </WithSession>
    </MemoryRouter>
  );
}

/** The dialog, after pushing Lobby and getting `issue` back as its rejection. */
async function pushRejectedWith(issue: PushIssue) {
  push.mockResolvedValue({
    results: [{ displayId: ID(1), outcome: 'rejected', publicationId: null, issues: [issue] }],
  });
  const screen = await render(
    <Frame>
      <PushDialog
        open
        onClose={() => undefined}
        preselect={[ID(1)]}
        plan={PLAN}
        planLoadedAt={Date.parse(T)}
        planError={null}
        reload={() => Promise.resolve()}
      />
    </Frame>,
  );
  await screen.getByTestId('push-submit').click();
  await expect
    .element(screen.getByTestId(`push-row-${ID(1)}`))
    .toHaveAttribute('data-outcome', 'rejected');
  return screen;
}

describe('a push rejected for the licence (licence spec 6.3 and 7)', () => {
  it('says the organisation has no active licence, and offers no "Open playlist"', async () => {
    const screen = await pushRejectedWith({
      path: '',
      code: 'licence_required',
      message: 'This organisation has no licence yet. It is read-only. Ask TINNOX to switch it on.',
    });
    await expect
      .element(
        screen.getByText(
          '1 screen was rejected: the organisation has no active licence, so nothing can be pushed. It keeps the version it has.',
        ),
      )
      .toBeVisible();
    await expect.element(screen.getByTestId('push-row-issues')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Open playlist Foyer loop' }).query()).toBeNull();
  });

  it('still offers "Open playlist" for a rejection the content can fix', async () => {
    const screen = await pushRejectedWith({
      path: 'playlist',
      code: 'playlist_empty',
      message: 'The playlist has no items. Add at least one image or video.',
    });
    await expect
      .element(screen.getByRole('link', { name: 'Open playlist Foyer loop' }))
      .toBeVisible();
  });
});

const PARKED_ISSUE: PushIssue = {
  path: 'playlist',
  code: 'screen_parked',
  message:
    'This screen is parked: 3 screens are connected and this organisation has 2 screen licences, so the one added last is parked. It shows a holding screen 30 days after we e-mail that it is parked. New content reaches it once screens are disconnected or TINNOX adds licences.',
};

describe('a parked screen (docs/licence-parked-screens-design.md sections 3.3 and 3.9)', () => {
  it('says a rejected push found the screen parked, and offers no "Open playlist"', async () => {
    const screen = await pushRejectedWith(PARKED_ISSUE);
    await expect
      .element(
        screen.getByText(
          '1 screen was not pushed: it is parked, because more screens are connected than licensed. It shows a holding screen 30 days after we e-mail that it is parked.',
        ),
      )
      .toBeVisible();
    expect(screen.getByRole('link', { name: 'Open playlist Foyer loop' }).query()).toBeNull();
  });

  it('lists a parked screen under "Parked", not "Blocked", and tells nobody to fix its content', async () => {
    const plan: PushPlanResponse = {
      items: [
        {
          display: { id: ID(2), name: 'Foyer' },
          playlist: { id: ID(8), name: 'Foyer loop' },
          schedule: null,
          layout: null,
          state: 'blocked',
          issues: [PARKED_ISSUE],
          lastPushedAt: T,
        },
      ],
      pendingCount: 0,
    };
    const screen = await render(
      <Frame>
        <PushDialog
          open
          onClose={() => undefined}
          plan={plan}
          planLoadedAt={Date.parse(T)}
          planError={null}
          reload={() => Promise.resolve()}
        />
      </Frame>,
    );
    await expect
      .element(screen.getByTestId('push-idle'))
      .toHaveTextContent(
        'Nothing can be pushed right now1 screen is parked, because more screens are connected than licensed. It shows a holding screen 30 days after we e-mail that it is parked.',
      );
    expect(screen.getByTestId('push-idle').element().textContent).not.toContain('Fix');
    await expect.element(screen.getByTestId('push-group-parked')).toBeVisible();
    expect(screen.getByTestId('push-group-blocked').query()).toBeNull();
    await expect
      .element(screen.getByTestId('push-row-state'))
      .toHaveAttribute('data-parked', 'true');
    await expect.element(screen.getByTestId('push-row-state')).toHaveTextContent('Parked');
    expect(screen.getByRole('link', { name: 'Open playlist Foyer loop' }).query()).toBeNull();
    expect(screen.getByRole('checkbox', { name: /Foyer/ }).query()).toBeNull();
  });
});
