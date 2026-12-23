/**
 * The dashboard's "Changes waiting" card with a parked screen (docs/licence-parked-screens-design.md
 * section 3.9): a sentence of its own, not counted among the blocked screens, and no "Review
 * screens" for screens that a push cannot reach and whose content is fine.
 */
import type { PushPlanResponse, PushPlanRow } from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-react';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import { WithSession } from '../../session/session.test-support.tsx';
import { PushContext, type PushContextValue } from '../push/PushContext.tsx';
import { PushCard } from './PushCard.tsx';

const T = '2026-12-13T03:00:00.000Z';

function row(n: number, issues: PushPlanRow['issues']): PushPlanRow {
  return {
    display: { id: ID(n), name: `Screen ${String(n)}` },
    playlist: { id: ID(8), name: 'Foyer loop' },
    schedule: null,
    layout: null,
    state: 'blocked',
    issues,
    lastPushedAt: T,
  };
}

const PARKED = { path: 'playlist', code: 'screen_parked', message: 'Parked.' } as const;
const EMPTY = { path: 'playlist', code: 'playlist_empty', message: 'Empty.' } as const;

function Frame({
  plan,
  children,
}: {
  readonly plan: PushPlanResponse;
  readonly children: ReactNode;
}) {
  const push: PushContextValue = {
    plan,
    planError: null,
    pendingCount: plan.pendingCount,
    refresh: () => undefined,
    openDialog: () => undefined,
    openPush: () => undefined,
    refreshPending: () => undefined,
  };
  return (
    <MemoryRouter>
      <WithSession role="editor">
        <PushContext value={push}>{children}</PushContext>
      </WithSession>
    </MemoryRouter>
  );
}

describe('PushCard: parked screens', () => {
  it('says the parked screens apart from the blocked ones', async () => {
    const plan = { items: [row(1, [PARKED]), row(2, [PARKED]), row(3, [EMPTY])], pendingCount: 0 };
    const screen = await render(
      <Frame plan={plan}>
        <PushCard statuses={null} />
      </Frame>,
    );
    await expect
      .element(screen.getByTestId('dashboard-push-parked'))
      .toHaveTextContent(
        '2 screens are parked: more screens are connected than licensed, so nothing new can be pushed to them.',
      );
    await expect
      .element(screen.getByTestId('dashboard-push-blocked'))
      .toHaveTextContent('1 screen is blocked: the assigned content cannot be pushed as it is.');
  });

  it('offers no review for parked screens alone, and blames no content', async () => {
    const plan = { items: [row(1, [PARKED])], pendingCount: 0 };
    const screen = await render(
      <Frame plan={plan}>
        <PushCard statuses={null} />
      </Frame>,
    );
    await expect
      .element(screen.getByTestId('dashboard-push-parked'))
      .toHaveTextContent(
        '1 screen is parked: more screens are connected than licensed, so nothing new can be pushed to it.',
      );
    expect(screen.getByTestId('dashboard-push-blocked').query()).toBeNull();
    expect(screen.getByTestId('dashboard-push-review').query()).toBeNull();
  });
});
