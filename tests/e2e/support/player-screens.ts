/**
 * Each of the player's information screens (apps/player-web/src/ui/screens.ts), shown the way
 * the player shows it, with the texts it passes (apps/player-web/src/app.ts). Keyed by the
 * player's `ScreenName`, so a new screen without an entry here fails typecheck, and the
 * stackless accessibility scan (09-review-round-2.spec.ts, "player and app renderer") scans
 * every entry. The spec bundles this file for the page, so it runs the player's own code.
 */
import { Screens, type ScreenName } from '@tinnox/player-web/screens';

export { Screens };

export const SHOW_SCREEN = {
  starting: (screens) => {
    screens.starting('Starting…');
  },
  unpaired: (screens) => {
    screens.unpaired('Could not get a pairing code (Failed to fetch). Trying again.');
  },
  pairing: (screens) => {
    screens.pairing(
      'ABCDEFGH',
      581,
      'The server cannot be reached (Failed to fetch). Still trying.',
    );
  },
  slate: (screens) => {
    screens.slate('Reception lobby', 'Waiting for content');
  },
  revoked: (screens) => {
    screens.revoked('Reception lobby', () => undefined);
  },
  standby: (screens) => {
    screens.standby();
  },
  fatal: (screens) => {
    screens.fatal(
      'This browser will not store player data',
      'The player needs IndexedDB and Cache Storage. Private or restricted browsing modes often block them.',
    );
  },
} satisfies Record<ScreenName, (screens: Screens) => void>;

/** The screens by name, in the order above. */
export const SCREEN_NAMES = Object.keys(SHOW_SCREEN) as ScreenName[];
