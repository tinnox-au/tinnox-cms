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
  holdFrom: null,
  playerSoftware: null,
  reportedSound: null,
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
        'It shows a holding screen 30 days after we e-mail that it is parked. Nothing new can be pushed to it while more screens are connected than licensed.',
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
        'From 3 March 2027 this screen will be parked, if nothing changes. Nothing new can be pushed to it then. It shows a holding screen 30 days after we e-mail that it is parked.',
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

describe('StatusHeadline: held screens (docs/licence-email-phase-design.md sections 6.6 and 6.10)', () => {
  /** The hold starts at 05:00 on 1 August 2028 in Sydney; the view computed after it. */
  const H = '2028-07-31T19:00:00.000Z';
  const AFTER = '2028-08-05T00:00:00.000Z';

  it('dates the holding screen of a held screen that reports, with no Held badge', async () => {
    const screen = await renderHeadline({ ...VIEW, summary: 'held', holdFrom: H, asOf: AFTER });
    await expect
      .element(screen.getByTestId('screen-detail-held'))
      .toMatchTextContent(/^Holding screen since 1 August 2028\.$/);
    expect(screen.getByTestId('screen-detail-licence-pills').query()).toBeNull();
  });

  it('marks a held screen that has stopped reporting Held, and says what that means', async () => {
    const screen = await renderHeadline({
      ...VIEW,
      summary: 'stale',
      stale: true,
      holdFrom: H,
      asOf: AFTER,
    });
    expect(screen.getByTestId('screen-detail-licence-pills').element().textContent).toBe('Held');
    await expect
      .element(screen.getByTestId('screen-detail-held'))
      .toHaveTextContent(
        'Holding screen since 1 August 2028. A player paired to this screen gets a holding screen instead of its content.',
      );
  });

  it('says from when a parked screen told of its hold shows the holding screen', async () => {
    const screen = await renderHeadline({ ...VIEW, parked: true, holdFrom: H, asOf: T });
    expect(screen.getByTestId('screen-detail-licence-pills').element().textContent).toBe(
      'ParkedHolding screen from 1 Aug',
    );
    expect(screen.getByTestId('screen-detail-held').query()).toBeNull();
  });

  it('once a parked screen is held, gives its hold day and no second 30 days (decision 23, 5c)', async () => {
    const screen = await renderHeadline({
      ...VIEW,
      summary: 'held',
      parked: true,
      holdFrom: H,
      asOf: AFTER,
    });
    await expect
      .element(screen.getByTestId('screen-detail-held'))
      .toMatchTextContent(/^Holding screen since 1 August 2028\.$/);
    await expect
      .element(screen.getByTestId('screen-detail-parked'))
      .toMatchTextContent(
        /^Nothing new can be pushed to it while more screens are connected than licensed\.$/,
      );
  });
});
