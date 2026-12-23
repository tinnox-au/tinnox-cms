/**
 * The screen's own status headline (features/displays/detail/StatusHeadline.tsx) for a parked
 * screen and one a coming drop will park (docs/licence-parked-screens-design.md sections 3.9 and
 * 3.10).
 */
import type { DeliveryStatusView } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-react';
import { WithSession } from '../../../session/session.test-support.tsx';
import { StatusHeadline } from './StatusHeadline.tsx';

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T = '2026-11-14T03:00:00.000Z';

const VIEW: DeliveryStatusView = {
  displayId: ID(1),
  paired: true,
  registrationId: ID(2),
  desired: { publicationId: ID(3), publishedAt: T },
  downloaded: { publicationId: ID(3) },
  active: { publicationId: ID(3), itemIndex: 0 },
  playerState: 'playing',
  staging: null,
  lastHeartbeatAt: T,
  stale: false,
  staleAfterSeconds: 60,
  errors: [],
  summary: 'in_sync',
  parked: false,
  parkedFrom: null,
  playerSoftware: null,
  asOf: T,
};

function renderHeadline(view: DeliveryStatusView) {
  return render(
    <WithSession role="viewer">
      <StatusHeadline view={view} fetchedAt={performance.now()} />
    </WithSession>,
  );
}

describe('StatusHeadline: parked screens', () => {
  it('says a parked screen keeps playing and takes nothing new, with its pill', async () => {
    const screen = await renderHeadline({ ...VIEW, parked: true });
    await expect
      .element(screen.getByTestId('screen-detail-parked'))
      .toHaveTextContent(
        'Keeps playing what it has. Nothing new can be pushed to it while more screens are connected than licensed.',
      );
    // The sentence is beside the badge already, so the badge does not repeat it for screen
    // readers: each is read once.
    expect(screen.getByTestId('screen-detail-licence-pills').element().textContent).toBe('Parked');
  });

  it('says from when a coming drop will park it', async () => {
    const screen = await renderHeadline({ ...VIEW, parkedFrom: '2027-03-02T13:00:00.000Z' });
    await expect
      .element(screen.getByTestId('screen-detail-parked'))
      .toHaveTextContent(
        'From 3 March 2027 this screen will be parked, if nothing changes. It will keep playing what it has, but nothing new can be pushed to it.',
      );
    await expect
      .element(screen.getByTestId('screen-detail-licence-pills'))
      .toHaveTextContent('Parked from 3 Mar');
  });

  it('shows neither for a screen the licence leaves alone', async () => {
    const screen = await renderHeadline(VIEW);
    await expect.element(screen.getByTestId('status-headline')).toBeVisible();
    expect(screen.getByTestId('screen-detail-parked').query()).toBeNull();
    expect(screen.getByTestId('screen-detail-licence-pills').query()).toBeNull();
  });
});
