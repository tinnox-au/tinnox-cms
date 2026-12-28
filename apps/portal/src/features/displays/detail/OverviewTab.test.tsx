import type { DeliveryStatusView } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-react';
import { WithSession } from '../../../session/session.test-support.tsx';
import { OverviewTab } from './OverviewTab.tsx';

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

const TOO_OLD: DeliveryStatusView['errors'][number] = {
  code: 'manifest_unsupported_version',
  message: 'manifest version 7 is not known to this player',
  at: T,
  publicationId: ID(4),
  assetId: null,
};

const renderTab = (change: Partial<DeliveryStatusView>) =>
  render(
    <WithSession role="viewer">
      <OverviewTab
        status={{
          status: 'ready',
          data: { ...VIEW, ...change },
          refreshError: null,
          fetchedAt: performance.now(),
        }}
        onReload={() => undefined}
        contentKind={null}
      />
    </WithSession>,
  );

describe('OverviewTab', () => {
  it('says what was set in TINNOX CMS, never "the operator", to every role', async () => {
    const screen = await render(
      <WithSession role="viewer">
        <OverviewTab
          status={{ status: 'ready', data: VIEW, refreshError: null, fetchedAt: performance.now() }}
          onReload={() => undefined}
          contentKind={null}
        />
      </WithSession>,
    );
    await expect.element(screen.getByRole('heading', { name: 'Set in TINNOX CMS' })).toBeVisible();
    await expect
      .element(screen.getByRole('heading', { name: 'Reported by player software' }))
      .toBeVisible();
    expect(screen.getByTestId('screen-detail-overview').element().textContent).not.toMatch(
      /operator/i,
    );
  });

  // The one thing said of a player too old for what was pushed, web pages and maps alike: the push
  // itself never asks which build a screen runs (docs/wayfinding-plan.md section 14.26).
  it('says a player is too old when it reports a manifest version it cannot read, and for no other error', async () => {
    const errors: DeliveryStatusView['errors'] = [
      {
        code: 'manifest_unsupported_version',
        message: 'Manifest version 7 is not supported.',
        at: T,
        publicationId: ID(3),
        assetId: null,
      },
      {
        code: 'integrity_mismatch',
        message: 'The file is not the one published.',
        at: T,
        publicationId: ID(3),
        assetId: ID(4),
      },
    ];
    const screen = await render(
      <WithSession role="viewer">
        <OverviewTab
          status={{
            status: 'ready',
            data: { ...VIEW, errors },
            refreshError: null,
            fetchedAt: performance.now(),
          }}
          onReload={() => undefined}
          contentKind={null}
        />
      </WithSession>,
    );
    const rows = screen.getByTestId('status-errors').getByRole('listitem');
    const tooOld = /This player is older than these settings\./;
    await expect.element(rows.nth(0)).toMatchTextContent(tooOld);
    await expect.element(rows.nth(1)).toMatchTextContent(/integrity_mismatch/);
    await expect.element(rows.nth(1)).not.toMatchTextContent(tooOld);
  });

  it.each<[string, DeliveryStatusView['playerSoftware'], string]>([
    ['a browser', { kind: 'browser', version: '0.9.0' }, 'Browser player 0.9.0'],
    [
      'a Linux device',
      { kind: 'device', version: '0.10.0', release: 13 },
      'Linux device, player 0.10.0, release r13',
    ],
    [
      'a Linux device that did not name its release',
      { kind: 'device', version: '0.10.0', release: null },
      'Linux device, player 0.10.0, release number not reported',
    ],
    [
      'a version it cannot read',
      { kind: 'unknown' },
      'Reported in a form TINNOX CMS does not recognise',
    ],
  ])('says which player last reported: %s', async (_name, playerSoftware, text) => {
    const screen = await renderTab({ playerSoftware });
    await expect.element(screen.getByTestId('status-player')).toHaveTextContent(text);
    // The last report is not old here, so nothing is said about its age.
    await expect
      .element(screen.getByTestId('status-player'))
      .not.toMatchTextContent(/last report|another version/);
  });

  it('says that no version was reported, apart from one that is no longer kept', async () => {
    const never = await renderTab({ playerSoftware: null, lastHeartbeatAt: null, stale: true });
    await expect
      .element(never.getByTestId('status-player'))
      .toHaveTextContent('No player version reported');
    await never.unmount();
    const old = await renderTab({ playerSoftware: null, stale: true });
    await expect
      .element(old.getByTestId('status-player'))
      .toHaveTextContent(
        'Not known. TINNOX CMS keeps the version for a limited time after a report.',
      );
  });

  it('does not say that a screen that stopped reporting still runs that version', async () => {
    const screen = await renderTab({
      playerSoftware: { kind: 'device', version: '0.10.0', release: 13 },
      stale: true,
      summary: 'stale',
    });
    await expect
      .element(screen.getByTestId('status-player'))
      .toHaveTextContent(
        'Linux device, player 0.10.0, release r13 This is from its last report. The screen may run another version now.',
      );
  });

  it.each<[string, DeliveryStatusView['playerSoftware'], string]>([
    [
      'a browser',
      { kind: 'browser', version: '0.9.0' },
      'This player is older than these settings. Reload the player page on the screen to update it.',
    ],
    [
      'a Linux device',
      { kind: 'device', version: '0.10.0', release: 13 },
      "This player is older than these settings. A Linux device normally updates by itself in its update window (02:00 to 05:00 in the device's time zone, unless another window was set), once TINNOX offers it a release that can show this content. It may take more than one update before the content shows.",
    ],
    [
      'a player it cannot tell',
      { kind: 'unknown' },
      'This player is older than these settings. The screen shows the new content once its player is updated.',
    ],
    [
      'a player whose version is not known',
      null,
      'This player is older than these settings. The screen shows the new content once its player is updated.',
    ],
  ])('says what updates a player that is too old: %s', async (_name, playerSoftware, text) => {
    const screen = await renderTab({ playerSoftware, errors: [TOO_OLD] });
    await expect.element(screen.getByTestId('status-error-update-hint')).toHaveTextContent(text);
  });
});
