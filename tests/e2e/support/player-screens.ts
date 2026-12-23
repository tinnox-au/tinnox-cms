/**
 * Each of the player's information screens (apps/player-web/src/ui/screens.ts), shown the way
 * the player shows it. A screen is named by the player's `ScreenName` and shown by a
 * `ScreenCall`: the method and the texts it is passed. `EXAMPLE_CALLS` holds one call per screen
 * with the texts the player passes (apps/player-web/src/app.ts), so a new screen without an
 * entry here fails typecheck; the stackless accessibility scan (09-review-round-2.spec.ts,
 * "player and app renderer") scans every entry, and the layout properties
 * (17-rendering-properties.spec.ts) call every screen with generated texts. The specs bundle this
 * file for the page, so they run the player's own code, never a copy of its markup.
 */
import { Screens, type ScreenName } from '@tinnox/player-web/screens';

export { Screens };

/** One information screen and the texts its method of `Screens` is given. */
export type ScreenCall =
  | { readonly screen: 'starting'; readonly text: string }
  | { readonly screen: 'unpaired'; readonly note: string | null }
  | {
      readonly screen: 'pairing';
      readonly code: string;
      readonly secondsLeft: number;
      readonly note: string | null;
    }
  | { readonly screen: 'slate'; readonly displayName: string; readonly detail: string }
  | { readonly screen: 'revoked'; readonly displayName: string | null }
  | { readonly screen: 'standby' }
  | { readonly screen: 'fatal'; readonly title: string; readonly detail: string };

/** Shows `call` with the player's own `Screens`. */
export function showScreen(screens: Screens, call: ScreenCall): void {
  switch (call.screen) {
    case 'starting':
      screens.starting(call.text);
      return;
    case 'unpaired':
      screens.unpaired(call.note);
      return;
    case 'pairing':
      screens.pairing(call.code, call.secondsLeft, call.note);
      return;
    case 'slate':
      screens.slate(call.displayName, call.detail);
      return;
    case 'revoked':
      screens.revoked(
        call.displayName,
        () => undefined,
        () => false,
      );
      return;
    case 'standby':
      screens.standby();
      return;
    case 'fatal':
      screens.fatal(call.title, call.detail);
  }
}

/** One call per screen, with the texts the player passes. */
export const EXAMPLE_CALLS: { readonly [K in ScreenName]: Extract<ScreenCall, { screen: K }> } = {
  starting: { screen: 'starting', text: 'Starting…' },
  unpaired: {
    screen: 'unpaired',
    note: 'Could not get a pairing code (Failed to fetch). Trying again.',
  },
  pairing: {
    screen: 'pairing',
    code: 'ABCDEFGH',
    secondsLeft: 581,
    note: 'The server cannot be reached (Failed to fetch). Still trying.',
  },
  slate: { screen: 'slate', displayName: 'Reception lobby', detail: 'Waiting for content' },
  revoked: { screen: 'revoked', displayName: 'Reception lobby' },
  standby: { screen: 'standby' },
  fatal: {
    screen: 'fatal',
    title: 'This browser will not store player data',
    detail:
      'The player needs IndexedDB and Cache Storage. Private or restricted browsing modes often block them.',
  },
};

/** The screens by name, in the order above. */
export const SCREEN_NAMES = Object.keys(EXAMPLE_CALLS) as ScreenName[];
