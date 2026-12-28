import type { DeliveryStatusView, DisplayDto, DisplaySound } from '@tinnox/contracts';
import { guidanceLine, SOUND_REPORTED_ON } from './guidance.ts';
import type { WriteErrorWords } from './writeFailure.ts';

/**
 * The words of a screen's Sound tab and of its Mute (docs/sound-on-screens-design.md, sections 3, 4
 * and 9). Pure. The setting (`sound` of the display) and what the player last reported
 * (`reportedSound` of its status) are two things: the page never says that a screen is silent or
 * loud because it was set so, only what its player reported, and never that anybody hears it.
 */

/** Whether the setting lets a video be heard: volume 0 counts as muted (section 3). */
export function soundIsOn(sound: DisplaySound): boolean {
  return !sound.muted && sound.volume > 0;
}

/**
 * What the page can say of a screen's sound now. The order is the design's: the first that fits.
 * - `no_player`, `no_report`: nothing to report it, or nothing reported yet.
 * - `not_reporting`: its last report took the setting, so it may still play sound.
 * - `not_reporting_silent`: its last report came from a player that takes no setting, and plays
 *   without sound: "may still play sound" would be wrong.
 * - `too_old`: it reports, and its player takes no setting yet.
 * - `waiting`: the report does not fit the setting yet, or is too early to prove that the player
 *   follows it (`provenFrom`).
 * - `blocked`, `muted`, `on`: the report.
 */
export type SoundCase =
  | 'no_player'
  | 'no_report'
  | 'not_reporting'
  | 'not_reporting_silent'
  | 'too_old'
  | 'waiting'
  | 'blocked'
  | 'muted'
  | 'on';

/** Whether the player reports what is set. `blocked` was told to play sound, and could not. */
function reportFits(sound: DisplaySound, view: DeliveryStatusView): boolean {
  return soundIsOn(sound) === (view.reportedSound !== 'muted');
}

/** The longest time between two heartbeats (13.5 to 16.5 s; section 2), rounded up. */
const HEARTBEAT_GAP_MS = 17_000;

/**
 * From which time of the server (ms) on a report proves that the player follows the change to
 * `saved`; null for a change that turned the sound neither on nor off. A report older than the
 * change never does. When the last report fits the new setting already, as after "on" and at once
 * "mute", neither does the next one: it was sent before its reply brought the change.
 */
export function soundProvenFrom(
  before: DisplaySound,
  saved: Pick<DisplayDto, 'sound' | 'updatedAt'>,
  view: DeliveryStatusView | null,
): number | null {
  if (soundIsOn(before) === soundIsOn(saved.sound)) return null;
  const fitsAlready = view === null || reportFits(saved.sound, view);
  return Date.parse(saved.updatedAt) + (fitsAlready ? HEARTBEAT_GAP_MS : 0);
}

export function soundCaseOf(
  sound: DisplaySound,
  view: DeliveryStatusView,
  provenFrom: number | null,
): SoundCase {
  const { reportedSound } = view;
  if (!view.paired) return 'no_player';
  if (view.lastHeartbeatAt === null) return 'no_report';
  if (view.stale) return reportedSound === null ? 'not_reporting_silent' : 'not_reporting';
  if (reportedSound === null) return 'too_old';
  if (!reportFits(sound, view)) return 'waiting';
  if (provenFrom !== null && Date.parse(view.lastHeartbeatAt) < provenFrom) return 'waiting';
  return reportedSound;
}

export interface SoundReport {
  readonly case: SoundCase;
  /** For the kit's Banner. Never `ok`: a report is no proof that anybody hears it. */
  readonly tone: 'info' | 'warn';
  readonly title: string;
  readonly text: string;
}

const REPORTS: {
  readonly [K in Exclude<SoundCase, 'too_old' | 'on'>]: Omit<SoundReport, 'case'>;
} = {
  no_player: {
    tone: 'info',
    title: 'No player is paired with this screen',
    text: 'The setting is kept for its next player.',
  },
  no_report: {
    tone: 'info',
    title: 'This screen has not reported yet',
    text: 'Its first report says whether its player can take a sound setting.',
  },
  not_reporting: {
    tone: 'warn',
    title: 'This screen is not reporting',
    text: 'It keeps the last setting it received, and may still play sound.',
  },
  not_reporting_silent: {
    tone: 'warn',
    title: 'This screen is not reporting',
    text: 'At its last report its player could not take a sound setting yet. Such a player plays videos without sound.',
  },
  waiting: {
    tone: 'info',
    title: 'Waiting for the screen',
    text: 'This normally takes less than 30 seconds.',
  },
  blocked: {
    tone: 'warn',
    title: 'The browser on this screen does not allow sound',
    text: 'Videos play without it.',
  },
  muted: {
    tone: 'info',
    title: 'Muted',
    text: 'The player reports that it plays videos without sound.',
  },
};

/**
 * What the page says of the screen's sound, from the setting and the player's last report.
 * `mayAct`: the reader may set the sound, so is told what to check.
 */
export function soundReport(
  sound: DisplaySound,
  view: DeliveryStatusView,
  { provenFrom, mayAct }: { readonly provenFrom: number | null; readonly mayAct: boolean },
): SoundReport {
  const found = soundCaseOf(sound, view, provenFrom);
  if (found === 'on') {
    return {
      case: found,
      tone: 'info',
      title: 'The player reports that sound is on',
      text: guidanceLine(SOUND_REPORTED_ON, mayAct),
    };
  }
  if (found !== 'too_old') return { case: found, ...REPORTS[found] };
  // Sound that starts by itself, months after somebody set it, must not come as a surprise: both
  // texts say so before the switch is used and after.
  return soundIsOn(sound)
    ? {
        case: found,
        tone: 'warn',
        title: 'This player cannot take a sound setting yet',
        text: 'It plays videos without sound, although sound is on here. Sound starts by itself after a player update.',
      }
    : {
        case: found,
        tone: 'info',
        title: 'This player cannot take a sound setting yet',
        text: 'It plays videos without sound. Sound turned on here starts by itself after a player update.',
      };
}

/** The toast of a change that was stored: what is set, never that the screen follows already. */
export function soundSavedText(sound: DisplaySound): string {
  if (sound.muted) return 'Sound setting saved: muted';
  return sound.volume > 0 ? 'Sound setting saved: on' : 'Sound setting saved: on, at volume 0';
}

/** Said in the Sound tab and in the layout editor (section 4). */
export const ONE_ZONE_HEARD =
  'On a screen with sound on, one zone of a layout is heard: the main zone, or, if its playlist holds no video, the first zone whose playlist does.';

const REREAD = 'The screen is being read again. This page then shows the sound as it is stored.';

/** When a mute, or turning sound on, did not go through; `muted` is what was asked for. */
export function muteWords(muted: boolean): WriteErrorWords {
  return {
    refused: muted ? 'The screen was not muted' : 'The sound was not turned on',
    unconfirmed: muted ? 'The mute could not be confirmed' : 'The change could not be confirmed',
    reread: REREAD,
  };
}

export const VOLUME_WORDS: WriteErrorWords = {
  refused: 'The volume was not saved',
  unconfirmed: 'The volume could not be confirmed',
  reread: REREAD,
};
