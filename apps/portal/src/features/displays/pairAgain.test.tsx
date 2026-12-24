/**
 * What the windows that take a player from its screen say about pairing it again
 * (licence-portal-questions-2026-12-24.md item 1; Michael, 2026-12-24): nobody can while the
 * organisation is read-only, and over the screen limit only when a licence is free. In every
 * other state they say what they said before.
 */
import type { LicenceSummary } from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import {
  ACTIVE_LICENCE,
  LOCKED_LICENCE,
  OVER_LIMIT_LICENCE,
  TRIAL_ENDED_LICENCE,
  TRIAL_LICENCE,
  TRYOUT_LICENCE,
  WithSession,
} from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import { DeleteScreenDialog, type ScreenToDelete } from './DeleteScreenDialog.tsx';
import { EndPairingDialog } from './detail/ScreenDetail.tsx';
import { DeleteScreensDialog } from './list/DeleteScreensDialog.tsx';
import { RevokePlayerDialog } from './list/ScreensList.tsx';

vi.mock('../../api/index.ts', () => ({ api: {} }));

const noop = () => undefined;

const NO_PAIRING = 'This organisation is read-only, so no player can be paired now.';
const ONE_AGAIN =
  'More screens are connected than licensed, so it can be paired again only when a licence is free.';
const SEVERAL_AGAIN =
  'More screens are connected than licensed, so they can be paired again only when licences are free.';
const ANY_PLAYER =
  'More screens are connected than licensed, so a player can be paired only when a licence is free.';

const READ_ONLY = [
  ['in a try-out', TRYOUT_LICENCE],
  ['when locked', LOCKED_LICENCE],
  ['locked after a trial', TRIAL_ENDED_LICENCE],
] as const;
/** Active, and within the limit: `inUse` screens of `limit` too. */
const AS_BEFORE = [
  ['active', ACTIVE_LICENCE],
  ['in a trial', TRIAL_LICENCE],
  ['active with every licence in use', within(20, 20)],
] as const;

function within(limit: number, inUse: number): LicenceSummary {
  return { ...OVER_LIMIT_LICENCE, screens: { limit, inUse, drop: null } };
}

/** The paragraphs of the window, each on its own. */
async function paragraphs(licence: LicenceSummary, dialog: ReactNode): Promise<string[]> {
  const screen = await render(
    <WithSession role="editor" licence={licence}>
      <ToastProvider>{dialog}</ToastProvider>
    </WithSession>,
  );
  const window = page.getByRole('dialog').or(page.getByRole('alertdialog'));
  await expect.element(window).toBeVisible();
  const texts = [...window.element().querySelectorAll('p')].map((p) => p.textContent);
  await screen.unmount();
  return texts;
}

const screenOf = (n: number, paired: boolean): ScreenToDelete => ({
  id: ID(n),
  name: `Screen ${String(n)}`,
  paired,
});

function several(...paired: readonly boolean[]): ReactNode {
  const targets = paired.map((is, index) => screenOf(index + 1, is));
  return (
    <DeleteScreensDialog
      targets={targets}
      onClose={noop}
      onDeleted={noop}
      rowFocus={{
        mode: 'bulk',
        order: targets.map((target) => target.id),
        row: () => null,
        primary: () => null,
      }}
    />
  );
}

/** Each window that takes one player: the paragraph that says so today. */
const ONE_PLAYER = [
  [
    'Revoke player, on the list',
    <RevokePlayerDialog open screenName="Lobby" busy={false} onConfirm={noop} onCancel={noop} />,
    'The player paired with “Lobby” will lose access immediately. To use it again it must be paired with a new code.',
  ],
  [
    "Revoke player, on the screen's page",
    <EndPairingDialog
      open
      paired
      screenName="Lobby"
      busy={false}
      onConfirm={noop}
      onCancel={noop}
    />,
    'The player paired with Lobby will lose access immediately. To use it again it must be paired with a new code. Content it already cached stays on the device until it is reset there. Every pairing code accepted for this screen that no player has collected yet is cancelled too.',
  ],
  [
    'Delete a screen',
    <DeleteScreenDialog
      screen={screenOf(1, true)}
      onClose={noop}
      onDeleted={noop}
      rowFocus="opener"
    />,
    'The player paired with it loses access immediately. When it next reports it shows “This player was unregistered”, and it must be reset there before it can be paired again. A player that is not reporting keeps showing what it has cached until then.',
  ],
  [
    'Delete a selected screen',
    several(true),
    'The player paired with it loses access immediately. When it next reports it shows “This player was unregistered”, and it must be reset there before it can be paired again. A player that is not reporting keeps showing what it has cached until then.',
  ],
] as const;

describe.each(ONE_PLAYER)('%s', (_window, dialog, today) => {
  it.each(READ_ONLY)('says %s that no player can be paired now', async (_state, licence) => {
    expect(await paragraphs(licence, dialog)).toContain(`${today} ${NO_PAIRING}`);
  });

  it('says over the screen limit that a licence must be free first', async () => {
    expect(await paragraphs(OVER_LIMIT_LICENCE, dialog)).toContain(`${today} ${ONE_AGAIN}`);
    // By one screen: without its player that many screens still use every licence.
    expect(await paragraphs(within(20, 21), dialog)).toContain(`${today} ${ONE_AGAIN}`);
  });

  it.each(AS_BEFORE)('says %s what it said before', async (_state, licence) => {
    expect(await paragraphs(licence, dialog)).toContain(today);
  });
});

describe('Delete screens, several at once', () => {
  const TWO =
    'The players paired with them lose access immediately. When each next reports it shows “This player was unregistered”, and it must be reset there before it can be paired again. A player that is not reporting keeps showing what it has cached until then.';
  const ONE_OF_TWO =
    'The player paired with 1 of them loses access immediately. When it next reports it shows “This player was unregistered”, and it must be reset there before it can be paired again. A player that is not reporting keeps showing what it has cached until then.';

  it.each(READ_ONLY)('says %s that no player can be paired now', async (_state, licence) => {
    expect(await paragraphs(licence, several(true, true))).toContain(`${TWO} ${NO_PAIRING}`);
  });

  it('says over the screen limit that licences must be free first, by the players it takes', async () => {
    expect(await paragraphs(within(20, 22), several(true, true))).toContain(
      `${TWO} ${SEVERAL_AGAIN}`,
    );
    // One player of two screens: "it".
    expect(await paragraphs(within(20, 21), several(true, false))).toContain(
      `${ONE_OF_TWO} ${ONE_AGAIN}`,
    );
  });

  it('says nothing of it when the deletion itself frees a licence', async () => {
    expect(await paragraphs(within(20, 21), several(true, true))).toContain(TWO);
  });

  it('says nothing of pairing again when no player is lost', async () => {
    for (const licence of [LOCKED_LICENCE, OVER_LIMIT_LICENCE]) {
      const texts = await paragraphs(licence, several(false, false));
      expect(texts.join(' ')).not.toMatch(/read-only|than licensed/);
      const one = await paragraphs(
        licence,
        <DeleteScreenDialog
          screen={screenOf(1, false)}
          onClose={noop}
          onDeleted={noop}
          rowFocus="opener"
        />,
      );
      expect(one.join(' ')).not.toMatch(/read-only|than licensed/);
    }
  });
});

describe('Cancel pairing', () => {
  const FACTS =
    'This applies to the whole screen: every pairing code accepted for Lobby that no player has collected yet will stop working. If a player has collected its credential in the meantime, that credential is revoked.';
  const HOW = 'To pair a player afterwards, enter the code it shows then.';
  const dialog = (
    <EndPairingDialog
      open
      paired={false}
      screenName="Lobby"
      busy={false}
      onConfirm={noop}
      onCancel={noop}
    />
  );

  it.each(READ_ONLY)('says %s that none can be paired, not how to', async (_state, licence) => {
    expect(await paragraphs(licence, dialog)).toEqual([`${FACTS} ${NO_PAIRING}`]);
  });

  it('says over the screen limit how to, and that a licence must be free first', async () => {
    expect(await paragraphs(OVER_LIMIT_LICENCE, dialog)).toEqual([`${FACTS} ${HOW} ${ANY_PLAYER}`]);
  });

  it.each(AS_BEFORE)('says %s what it said before', async (_state, licence) => {
    expect(await paragraphs(licence, dialog)).toEqual([`${FACTS} ${HOW}`]);
  });
});
