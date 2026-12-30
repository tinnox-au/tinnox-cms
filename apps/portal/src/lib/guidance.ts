/**
 * Words that depend on what the reader can do (SCR-18 to SCR-20; adoption plan step 44a). A text
 * shown to a role that cannot act states the fact and gives no instruction that role cannot
 * follow (the Viewer walk, scripts/lib/viewer-wording.ts, fails on one). Every such text is an
 * entry of a table of `Guided`, read through `guidanceText` or `<Guidance>`
 * (features/shared/Guidance.tsx): nobody writes `readOnly ? 'fact' : 'fact and instruction'` at
 * the place that shows it (lint: no-restricted-syntax, "words that depend on the role").
 * Pure, no DOM.
 */
import {
  ABSOLUTE,
  LICENCE_PAY_TO_KEEP_GOING,
  LICENCE_PAY_TO_START,
  licencePayToRenew,
  type LicenceInterval,
  type MediaKind,
} from '@tinnox/contracts';
import { parkedHoldSentence } from './screenStatusPush.ts';

/** One text, worded for the role that can act and for the one that cannot. */
export interface Guided {
  /**
   * What is true, said to every reader first. Empty when the whole sentence differs by role (an
   * empty state that tells an editor what to do and a Viewer who does it), so `action` and
   * `otherwise` are then the whole text.
   */
  readonly fact: string;
  /** What to do about it, said after the fact only to a role that can take the step. */
  readonly action?: string;
  /** Said after the fact, in the action's place, to a role that cannot: who can. */
  readonly otherwise?: string;
  /** Only a `GuidedByLicence` has it, so that no such entry is read without the licence. */
  readonly whileReadOnly?: undefined;
}

/**
 * A text about a change that nobody can make while the organisation is read-only (try-out or
 * locked), so neither `action` nor `otherwise` is true then.
 */
export interface GuidedByLicence extends Omit<Guided, 'whileReadOnly'> {
  /** Said then after the fact, in the place of both, to every role. Empty: the fact alone. */
  readonly whileReadOnly: string;
}

/** How a sentence starts that says what nobody can do while the organisation is read-only. */
export const READ_ONLY_SO = 'This organisation is read-only, so';

/**
 * The text for a reader who `mayAct` or not, or null when there is nothing to say to them (a
 * note that only an editor reads). Joined by one space, as the sentences were written by hand.
 * `readOnlyOrganisation` is `useReadOnlyOrganisation()`: the licence's state, never `mayAct`,
 * which is false for a Viewer of an active organisation too.
 */
export function guidanceText(guided: Guided, mayAct: boolean): string | null;
export function guidanceText(
  guided: Guided | GuidedByLicence,
  mayAct: boolean,
  readOnlyOrganisation: boolean,
): string | null;
export function guidanceText(
  guided: Guided | GuidedByLicence,
  mayAct: boolean,
  readOnlyOrganisation = false,
): string | null {
  const byRole = mayAct ? guided.action : guided.otherwise;
  const tail = readOnlyOrganisation ? (guided.whileReadOnly ?? byRole) : byRole;
  const text = [guided.fact, tail].filter((part) => part !== undefined && part !== '').join(' ');
  return text === '' ? null : text;
}

/**
 * `guidanceText` for an entry that has something to say to both readers, as a string. The tests
 * of lib/guidance.test.ts name an entry that does not.
 */
export function guidanceLine(guided: Guided, mayAct: boolean): string;
export function guidanceLine(
  guided: Guided | GuidedByLicence,
  mayAct: boolean,
  readOnlyOrganisation: boolean,
): string;
export function guidanceLine(
  guided: Guided | GuidedByLicence,
  mayAct: boolean,
  readOnlyOrganisation = false,
): string {
  return guidanceText(guided, mayAct, readOnlyOrganisation) ?? '';
}

// ---------------------------------------------------------------------------
// The empty state of each list: what a role that can add one does, and who does it for the rest.

export const SCREENS_EMPTY: GuidedByLicence = {
  fact: '',
  action: 'Add a screen to set its canvas, pair its player, and assign a playlist to it.',
  otherwise: 'An editor adds screens.',
  whileReadOnly: `${READ_ONLY_SO} no screen can be added.`,
};

export const PLAYLISTS_EMPTY: GuidedByLicence = {
  fact: '',
  action:
    'A playlist is an ordered set of images and videos. Create one, add media to it, then assign it to a screen and push.',
  otherwise: 'An editor creates playlists.',
  whileReadOnly: `${READ_ONLY_SO} no playlist can be created.`,
};

export const SCHEDULES_EMPTY: GuidedByLicence = {
  fact: '',
  action:
    'A schedule shows different playlists at different days and times, and a default playlist the rest of the time.',
  otherwise: 'An editor creates schedules.',
  whileReadOnly: `${READ_ONLY_SO} no schedule can be created.`,
};

export const LAYOUTS_EMPTY: GuidedByLicence = {
  fact: '',
  action: 'A layout splits a screen into two to four zones, each with its own playlist.',
  otherwise: 'An editor creates layouts.',
  whileReadOnly: `${READ_ONLY_SO} no layout can be created.`,
};

export const APPS_EMPTY: GuidedByLicence = {
  fact: '',
  action:
    'Apps show a clock, the date, a countdown, scrolling text, a QR code or a message, drawn by the screen itself.',
  otherwise: 'An editor creates apps.',
  whileReadOnly: `${READ_ONLY_SO} no app can be created.`,
};

/** Media, Web pages, with no page stored and the organisation's switch on. */
export const WEB_PAGES_EMPTY: GuidedByLicence = {
  fact: '',
  action: 'Add a web page by its public address, then put it into a playlist like an image.',
  otherwise: 'An editor adds web pages by their public address.',
  whileReadOnly: `${READ_ONLY_SO} no web page can be added.`,
};

/** The media library with no file at all. */
export const MEDIA_EMPTY: GuidedByLicence = {
  fact: '',
  action:
    'Upload an image, a video or a PDF to start building a playlist. You can also drop files anywhere on this page.',
  otherwise: 'An editor adds media.',
  whileReadOnly: `${READ_ONLY_SO} no media can be added.`,
};

/** The media library filtered to one kind that has no file. */
export const MEDIA_KIND_EMPTY = {
  video: {
    fact: '',
    action: 'Upload an MP4 video (H.264) and it appears here once the server has checked it.',
    otherwise: 'An editor adds media.',
    whileReadOnly: `${READ_ONLY_SO} no media can be added.`,
  },
  image: {
    fact: '',
    action: 'Upload a JPEG or PNG image and it appears here once the server has checked it.',
    otherwise: 'An editor adds media.',
    whileReadOnly: `${READ_ONLY_SO} no media can be added.`,
  },
  document: {
    fact: '',
    action: 'Upload a PDF and it appears here once the server has turned each page into an image.',
    otherwise: 'An editor adds media.',
    whileReadOnly: `${READ_ONLY_SO} no media can be added.`,
  },
} as const satisfies Record<MediaKind, GuidedByLicence>;

/** The Tags page with no tag of a scope. */
export const TAGS_EMPTY = {
  media: {
    fact: '',
    action: 'Media tags label files in the library, so they can be found and filtered.',
    otherwise: 'An editor adds tags.',
    whileReadOnly: `${READ_ONLY_SO} no tag can be added.`,
  },
  display: {
    fact: '',
    action: 'Screen tags label screens, so a group of them can be found and filtered.',
    otherwise: 'An editor adds tags.',
    whileReadOnly: `${READ_ONLY_SO} no tag can be added.`,
  },
} as const satisfies Record<'media' | 'display', GuidedByLicence>;

/** Settings, Folders: the fact is the same for everyone. */
export const FOLDERS_EMPTY: GuidedByLicence = {
  fact: 'Folders group files in the media library.',
  action: 'Create one there with New folder.',
  otherwise: 'An editor creates them there.',
  whileReadOnly: '',
};

/** The screen picker and the push dialog when the organisation has no screen. */
export const PICKER_NO_SCREENS: GuidedByLicence = {
  fact: '',
  action: 'Add a screen first, then come back to choose it.',
  otherwise: 'An editor adds screens.',
  whileReadOnly: `${READ_ONLY_SO} no screen can be added.`,
};

export const PUSH_NO_SCREENS: GuidedByLicence = {
  fact: '',
  action: 'Add a screen and assign a playlist, a schedule or a layout to it, then push from here.',
  otherwise: 'An editor adds screens.',
  whileReadOnly: `${READ_ONLY_SO} no screen can be added.`,
};

// ---------------------------------------------------------------------------
// The screen's pages.

/** The Content card of a screen: what choosing does, and who may choose. */
export const SCREEN_CONTENT_NOTE: GuidedByLicence = {
  fact: '',
  action: 'Choose a playlist, a schedule or a layout for this screen, then push it.',
  otherwise: 'An editor assigns content.',
  whileReadOnly: '',
};

export const SCREEN_CONTENT_DESCRIPTION: Guided = {
  fact: '',
  action: 'Assigning changes nothing on the screen until you push.',
};

/** Under the list of people, for an Admin. While read-only no role changes, but people still go. */
export const USERS_RANK_NOTE: GuidedByLicence = {
  fact: '',
  action: 'Only an Owner can change or remove Admins and Owners.',
  whileReadOnly: 'Only an Owner can remove Admins and Owners.',
};

/** Over the people removed. Nobody can be invited while the organisation is read-only. */
export const USERS_REMOVED_NOTE: GuidedByLicence = {
  fact: 'Removed people keep their name in the activity history.',
  action: 'To bring someone back, invite them again.',
  whileReadOnly: '',
};

/** The window that removes an alert address, after what it does: how the address comes back. */
export const ALERT_ADDRESS_BACK: GuidedByLicence = {
  fact: '',
  action: 'To add it again, its owner must confirm it again.',
  whileReadOnly: `${READ_ONLY_SO} no address can be added now.`,
};

/** The Alerts tab: who receives them; the role that may manage addresses gets the link instead. */
export const SCREEN_ALERT_ADDRESSES: Guided = {
  fact: 'Alerts go to every confirmed address on the organisation’s alert list.',
  otherwise: 'An Admin or Owner chooses who receives them.',
};

/** The Sound tab: the player reports that sound is on, which is no proof that anybody hears it. */
export const SOUND_REPORTED_ON: Guided = {
  fact: 'TINNOX CMS cannot tell whether anybody hears it.',
  action: 'Check the screen’s speakers and its own volume.',
};

/** The Sound tab: a Linux device whose image has no sound (docs/sound-on-screens-design.md 9). */
export const DEVICE_WITHOUT_SOUND: Guided = {
  fact: 'This device’s system image cannot play sound yet.',
  action: 'Contact TINNOX.',
};

/** The playlist editor's Details card, after when it was saved. */
export const PLAYLIST_SAVE_REPLACES: Guided = {
  fact: '',
  action: 'Saving replaces the whole sequence.',
};

// ---------------------------------------------------------------------------
// Hints under form fields.

/** The media name field. The file name is the editor's step to take, so it is built with it. */
export function mediaNameHint(originalName: string): Guided {
  return {
    fact: 'Shown in the library and in playlists.',
    action: `Leave it empty to use the file name, “${originalName}”.`,
  };
}

export const MEDIA_AVAILABLE_FROM_HINT: Guided = {
  fact: '',
  action: "Leave empty for no limit. Times are local to each screen's site.",
  otherwise: "Empty means no limit. Times are local to each screen's site.",
};

/** The schedule's default playlist field. */
export const SCHEDULE_DEFAULT_HINT: Guided = {
  fact: 'Plays whenever no event applies.',
  action:
    'Keep at least one item in it that has no availability window, so the screen is never empty.',
};

/**
 * Under a schedule event whose last run is over, by what it shows; whose clock says so is part of
 * the fact.
 */
export const SCHEDULE_EVENT_ENDED: Readonly<Record<'playlist' | 'layout', Guided>> = {
  playlist: {
    fact: "Over by this computer's clock. Its files still go to the screens, and a push still checks its playlist.",
    action: 'Remove the event if it is not needed again.',
  },
  layout: {
    fact: "Over by this computer's clock. Its files still go to the screens, and a push still checks its layout.",
    action: 'Remove the event if it is not needed again.',
  },
};

/** Under a schedule event that has dates and is not the first in the list. */
export const SCHEDULE_EVENT_BELOW: Guided = {
  fact: 'Events above this one still win at the same times.',
  action: 'Move it up if it should replace them on these days.',
};

/** The notice under an app's preview when the text had to shrink to fit the screen shape. */
export const APP_OVERFLOW: Guided = {
  fact: 'The text does not fit this screen shape at a readable size, so it is shown smaller.',
  action: 'Shorten the text or preview another shape.',
  otherwise: 'Preview another shape to compare.',
};

/** The media library in a folder that holds no file of the kind. */
export const FOLDER_NO_FILES: Guided = {
  fact: '',
  action: 'Choose files in the library and use Move to folder to put them here.',
};

/** The canvas tab's "limit content to a rectangle" switch. */
export const CANVAS_RECT_HINT: Guided = {
  fact: 'Optional. Content is drawn only inside this rectangle and the rest of the frame stays black. With a rectangle, the player draws the canvas 1:1 from the top left corner of the signal when the rectangle fits the output, as an LED wall needs.',
  action: 'Leave it off to use the whole canvas.',
  otherwise: 'Off, the whole canvas is used.',
};

/** The canvas set up for an LED wall (CMS-87), shown while that set-up is in use. */
export const LED_WALL_HINT: Guided = {
  fact: "LED wall. The canvas is the wall's size in pixels. When it fits, the player draws it 1:1 from the top left corner of the signal.",
  action: "Set the sending box's start to 0,0 in its own tool, such as NovaLCT.",
  otherwise: "An installer sets the sending box's start to 0,0 in its own tool, such as NovaLCT.",
};

/** After "On {shape}, the band is 192 × 5 px." under the layout preview. */
export const LAYOUT_ZONE_TOO_SMALL: Guided = {
  fact: `A zone needs at least ${String(ABSOLUTE.minCanvasSidePx)} px each way, so screens of this shape cannot show this layout.`,
  action: 'Make it larger.',
};

/** Under the layout preview, for a role that can change the layout; a Viewer gets nothing. */
export const LAYOUT_CANVAS_HINT: Guided = {
  fact: '',
  action:
    'Drag an edge, or click or Tab to it and use the arrow keys. Drag a zone with no room to move onto another to swap them. Or use the Zones card.',
};

/** In place of `LAYOUT_CANVAS_HINT` while a zone has no box to drag. */
export const LAYOUT_CANVAS_PAUSED: Guided = {
  fact: '',
  action:
    'Dragging and the arrow keys on the preview are paused until every edge has a number, with Right after Left and Bottom after Top.',
};

/** The first words of a layout's Zones card. */
export const LAYOUT_ZONES_INTRO: Guided = {
  fact: 'A zone is a part of the screen with its own playlist.',
  action: 'To add one, open a zone’s actions menu (…) and split it.',
};

/** Under a zone's Playlist select while the chosen playlist is empty: every push checks it (`playlist_empty`). */
export const LAYOUT_EMPTY_PLAYLIST: Guided = {
  fact: 'This playlist has no items, so this layout cannot be pushed.',
};

/** In the same place, for media or apps chosen for the zone: the playlist does not exist yet. */
export const LAYOUT_NEW_PLAYLIST = 'New. Saving the layout makes this playlist.';

/** The delete dialog of a layout that a screen has assigned, before the server is asked. */
export const LAYOUT_IN_USE: Guided = {
  fact: 'A layout cannot be deleted while a screen has it assigned.',
  action: 'Assign other content there first, or this delete will be refused.',
};

/** The same dialog, for a layout that an event of a schedule shows. */
export const LAYOUT_IN_SCHEDULE: Guided = {
  fact: 'A layout cannot be deleted while a schedule uses it.',
  action: 'Change the schedule first, or this delete will be refused.',
};

/** The playlist field of a layout's band zone. */
export const LAYOUT_BAND_HINT: Guided = {
  fact: '',
  action: 'Put a Ticker or Text app in the band; its text is sized to the band.',
  otherwise: 'A Ticker or Text app in the band has its text sized to the band.',
};

// ---------------------------------------------------------------------------
// The dashboard.

/** The Screens card while the organisation has no screen. */
export const DASHBOARD_NO_SCREENS: GuidedByLicence = {
  fact: '',
  action: 'Add a screen and pair its player. What the player reports then shows here.',
  otherwise:
    'An editor adds screens and pairs their players. What the players report then shows here.',
  whileReadOnly: `${READ_ONLY_SO} no screen can be added.`,
};

/** The last step of the setup list. */
export const SETUP_PUSH_STEP: Guided = {
  fact: '',
  action: 'Put media in a playlist, assign it to a screen, then push.',
  otherwise: 'An editor or admin pushes.',
};

/** The "Changes waiting" card, by what it says: the role that pushes, and the role that waits. */
export const PUSH_CARD = {
  changes: {
    fact: '',
    action: 'Nothing changes on a screen until you push.',
    otherwise: 'Nothing changes on a screen until an editor pushes.',
    whileReadOnly: `${READ_ONLY_SO} nothing can be pushed.`,
  },
  no_screens: {
    fact: '',
    action:
      'Add a screen and assign a playlist, a schedule or a layout to it. Its changes then wait here until you push.',
    otherwise:
      'An editor adds screens and assigns content. Changes then wait here until an editor pushes.',
    whileReadOnly: '',
  },
  nothing_assigned: {
    fact: '',
    action:
      'Assign a playlist, a schedule or a layout to a screen. Its changes then wait here until you push.',
    otherwise:
      'An editor assigns a playlist, a schedule or a layout to a screen. Its changes then wait here until an editor pushes.',
    whileReadOnly: '',
  },
} as const satisfies Record<string, GuidedByLicence>;

// ---------------------------------------------------------------------------
// The organisation's licence (docs/licence-phase-1-build-spec.md section 7).

/** Who can ask TINNOX about the licence, as an Editor reads it. */
const LICENCE_MANAGERS = 'An Owner or an Admin of this organisation';

/**
 * The licence banner's words (shell/LicenceBanner.tsx, which reads them with `<Guidance>`):
 * - `line` is every reader's: the state, and the last licensed day in Sydney ("30 June 2028").
 * - `ask` follows it for a reader whose changes read-only stops, a holder of content.write: its
 *   `action`, whom to ask, for an Owner or an Admin, who deal with TINNOX (member.manage); its
 *   `otherwise`, who can, for an Editor. A Viewer, who changes nothing in any state, reads the
 *   line alone.
 * - When a licence is already on file to start later (staff granted it with a first day), the
 *   line says when it starts and there is nobody to ask: `ask` is null.
 * - When paying an invoice continues or restarts the licence (the session's `payInvoice`, which
 *   names what the next one buys; docs/licence-stripe-design.md section 8.2), that is the step of
 *   an Owner or an Admin. `otherwise` stays: they can still ask TINNOX.
 */
export interface LicenceBannerWords {
  readonly line: Guided;
  readonly ask: Guided | null;
}

/** What the next invoice buys, for a customer whose licence it continues or restarts; else null. */
type PayInvoice = LicenceInterval | null;

/** `ask` with the step `pay` in the place of the one that asks TINNOX, for a customer who pays. */
const payOrAsk = (payInvoice: PayInvoice, pay: string, ask: Guided): Guided =>
  payInvoice === null ? ask : { ...ask, action: pay };

const askTinnox = (to: string): Guided => ({
  fact: '',
  action: `Ask TINNOX to ${to}.`,
  otherwise: `${LICENCE_MANAGERS} can ask TINNOX to ${to}.`,
});

/** The ask of a trial's rows: "Ask TINNOX for a licence[ to keep going]." */
const askTinnoxForALicence = (then: string): Guided => ({
  fact: '',
  action: `Ask TINNOX for a licence${then === '' ? '' : ` ${then}`}.`,
  otherwise: `${LICENCE_MANAGERS} can ask TINNOX for a licence.`,
});

/**
 * The ask of the warned and held rows (section 15; decision 22, point 2): renewing, or after a
 * trial a licence, brings the screens back, whether TINNOX is asked or an invoice paid.
 */
const askTinnoxToComeBack = (trial: boolean, payInvoice: PayInvoice): Guided =>
  trial
    ? {
        fact: '',
        action: `${payInvoice === null ? 'Ask TINNOX for a licence.' : LICENCE_PAY_TO_START} When a licence starts, every screen it covers comes back within minutes.`,
        otherwise: `${LICENCE_MANAGERS} can ask TINNOX for a licence.`,
      }
    : {
        fact: '',
        action: `${payInvoice === null ? 'Ask TINNOX to renew it.' : LICENCE_PAY_TO_START} Renewing brings back every screen the licence covers within minutes.`,
        otherwise: `${LICENCE_MANAGERS} can ask TINNOX to renew it.`,
      };

/** The ask of the parked and fewer-screens rows (section 15). */
const ASK_FOR_MORE_LICENCES: Guided = {
  fact: '',
  action: 'Ask TINNOX for more licences, or disconnect screens you no longer need.',
  otherwise: `${LICENCE_MANAGERS} can ask TINNOX for more licences.`,
};

/** The sentence of a licence on file that starts later, or nothing. */
const startsOn = (sentence: string, starts: string | null): string =>
  starts === null ? '' : ` ${sentence} ${starts}.`;

/**
 * The banner of each state. `starts` is the first day of a licence on file that has not started
 * yet (and, while ending, starts after the end), or null. `payInvoice` is the session's, and is
 * not read while there is such a licence.
 */
export const licenceBannerWords = {
  tryout: (starts: string | null, payInvoice: PayInvoice): LicenceBannerWords => ({
    line: {
      fact: `This is a try-out. You can look around; nothing can be changed yet.${startsOn('A licence starts on', starts)}`,
    },
    ask:
      starts === null
        ? payOrAsk(payInvoice, LICENCE_PAY_TO_START, askTinnox('switch it on'))
        : null,
  }),
  /**
   * `lastDay` is null only if the summary names no end (it always does when locked). "for now"
   * here and on the trial-ended row: the e-mail phase's build (docs/licence-email-phase-design.md
   * section 15).
   */
  locked: (
    lastDay: string | null,
    starts: string | null,
    payInvoice: PayInvoice,
  ): LicenceBannerWords => ({
    line: {
      fact: `${lastDay === null ? 'Your licence has ended.' : `Your licence ended on ${lastDay}.`} Screens keep playing for now. Nothing can be changed until it is renewed.${startsOn('The next licence starts on', starts)}`,
    },
    ask: starts === null ? payOrAsk(payInvoice, LICENCE_PAY_TO_START, askTinnox('renew it')) : null,
  }),
  /**
   * A trial alone counts (docs/licence-trials-design.md section 3.7): its row of the one banner
   * table (docs/licence-email-phase-design.md section 15). `lastDay` is the trial's own last day.
   */
  trial: (lastDay: string, starts: string | null, payInvoice: PayInvoice): LicenceBannerWords => ({
    line: {
      fact: `This is a trial. It ends on ${lastDay}. After that, screens keep playing for now, but nothing can be changed until a licence starts.${startsOn('A licence starts on', starts)}`,
    },
    ask:
      starts === null
        ? payOrAsk(payInvoice, LICENCE_PAY_TO_KEEP_GOING, askTinnoxForALicence('to keep going'))
        : null,
  }),
  /** Locked after a trial alone (section 3.7): the locked row with the trial's words. */
  trialEnded: (
    lastDay: string | null,
    starts: string | null,
    payInvoice: PayInvoice,
  ): LicenceBannerWords => ({
    line: {
      fact: `${lastDay === null ? 'Your trial has ended.' : `Your trial ended on ${lastDay}.`} Screens keep playing for now. Nothing can be changed until a licence starts.${startsOn('The next licence starts on', starts)}`,
    },
    ask:
      starts === null ? payOrAsk(payInvoice, LICENCE_PAY_TO_START, askTinnoxForALicence('')) : null,
  }),
  /**
   * The ending row's words of the one banner table (section 15, changed by the e-mail phase);
   * with a licence on file that starts after the end, its first day and no step. "the next month"
   * or "year" is what the invoice buys, which may differ from the licence that ends.
   */
  ending: (lastDay: string, starts: string | null, payInvoice: PayInvoice): LicenceBannerWords => ({
    line: {
      fact: `Your licence ends on ${lastDay}. After that, nothing can be changed until it is renewed, and screens keep playing for at least 30 days after we e-mail that it has ended.${startsOn('The next licence starts on', starts)}`,
    },
    ask:
      starts === null
        ? {
            fact: '',
            action:
              payInvoice === null
                ? 'Ask TINNOX to renew it before then.'
                : licencePayToRenew(payInvoice),
            otherwise: `${LICENCE_MANAGERS} can ask TINNOX to renew it.`,
          }
        : null,
  }),
  /**
   * Locked, the `ended` e-mail handed over, before the hold day (section 15; decision 22, point
   * 2): `lastPlaying` is the day before the hold day `holdDay`. After a trial alone (`trial`), the
   * locked row's trial words. With a licence on file that starts after the hold day, its first
   * day and no step, as the locked row.
   */
  warned: (
    trial: boolean,
    lastDay: string,
    lastPlaying: string,
    holdDay: string,
    starts: string | null,
    payInvoice: PayInvoice,
  ): LicenceBannerWords => ({
    line: {
      fact: `Your ${trial ? 'trial' : 'licence'} ended on ${lastDay}. Screens keep playing until ${lastPlaying}; from ${holdDay} they show a holding screen. Nothing can be changed until ${trial ? 'a licence starts' : 'it is renewed'}.${startsOn('The next licence starts on', starts)}`,
    },
    ask: starts === null ? askTinnoxToComeBack(trial, payInvoice) : null,
  }),
  /** Locked and past the hold day, holds on (section 15; decision 22, point 2): as `warned`. */
  held: (
    trial: boolean,
    lastDay: string,
    starts: string | null,
    payInvoice: PayInvoice,
  ): LicenceBannerWords => ({
    line: {
      fact: `Your ${trial ? 'trial' : 'licence'} ended on ${lastDay}. Your screens show a holding screen until ${trial ? 'a licence starts' : 'it is renewed'}. Nothing can be changed until then.${startsOn('The next licence starts on', starts)}`,
    },
    ask: starts === null ? askTinnoxToComeBack(trial, payInvoice) : null,
  }),
  /**
   * Active and over the limit: the table's row 8 without its held count, which the Screens page
   * gives (decision 22, point 1). `parked` and `inUse` are written counts, `licences` "20 screen
   * licences". The one-screen form is this build's, final with item 45 (decision 23).
   */
  parked: (parked: string, one: boolean, inUse: string, licences: string): LicenceBannerWords => ({
    line: {
      fact: one
        ? `1 screen is parked: ${inUse} are connected and this organisation has ${licences}. It keeps playing what it has but gets nothing new, and shows a holding screen 30 days after we e-mail that it is parked.`
        : `${parked} screens are parked: ${inUse} are connected and this organisation has ${licences}. They keep playing what they have but get nothing new, and each shows a holding screen 30 days after we e-mail that it is parked.`,
    },
    ask: ASK_FOR_MORE_LICENCES,
  }),
  /**
   * From 14 days before a drop that parks screens, while none is parked (the parked row comes
   * first): the table's row 9. `parked` is "the 3 screens added last", or "the screen added last"
   * (the one-screen form is this build's, final with item 45, decision 23).
   */
  coming: (day: string, licences: string, inUse: string, parked: string): LicenceBannerWords => ({
    line: {
      fact: `From ${day} this organisation will have ${licences}, and ${inUse} screens are connected. If nothing changes, ${parked} will be parked from that day. The Screens page shows which.`,
    },
    ask: ASK_FOR_MORE_LICENCES,
  }),
} as const;

/**
 * The Screens page's notices about parked screens (docs/licence-parked-screens-design.md sections
 * 3.9 and 3.10), read as the licence banner's are: `line` with `<Guidance>` by screen.pair, whose
 * action (disconnecting screens, which Editors, Admins and Owners may do) follows the fact for
 * those who can; then `ask` by member.manage, whom to ask, for them. A Viewer reads the fact alone.
 * These are this build's rows of the one banner table (shared decision 9 of the later licence
 * phases). The numbers and the names come written: lib/licence.ts writes them.
 */
export interface ParkingWords {
  readonly line: Guided;
  readonly ask: Guided;
}

const askTinnoxForLicences = (to: string): Guided => ({
  fact: '',
  action: `Or ask TINNOX ${to}.`,
  otherwise: `${LICENCE_MANAGERS} can ask TINNOX ${to}.`,
});

export const parkingWords = {
  /**
   * Over the limit now: "25 screens are connected and this organisation has 20 screen licences."
   * Then when a parked screen shows the holding screen, and `held`, how many do now, or nothing
   * (decision 22, point 1). One parked screen that is held reads `overOneHeld` instead.
   */
  over: (
    inUse: string,
    licences: string,
    parked: string,
    one: boolean,
    held: string,
  ): ParkingWords => ({
    line: {
      fact: `${inUse} screens are connected and this organisation has ${licences}. ${parked}: ${one ? 'it keeps playing what it has, and nothing new can be pushed to it' : 'they keep playing what they have, and nothing new can be pushed to them'}. ${parkedHoldSentence(one)}${held} No other screen can be paired.`,
      action: 'Disconnect screens that are no longer used to unpark the others.',
    },
    ask: askTinnoxForLicences('for more licences'),
  }),
  /**
   * Over the limit by one screen, which shows the holding screen now (decision 23, 5a): no "keeps
   * playing" and no 30 days, which are no longer true of it.
   */
  overOneHeld: (inUse: string, licences: string): ParkingWords => ({
    line: {
      fact: `${inUse} screens are connected and this organisation has ${licences}. The screen added last is parked: nothing new can be pushed to it, and it shows a holding screen now. No other screen can be paired.`,
      action: 'Disconnect screens that are no longer used to unpark the others.',
    },
    ask: askTinnoxForLicences('for more licences'),
  }),
  /**
   * A coming drop of the limit, from 14 days before it: `parked` is "the screen added last" or
   * "the 5 screens added last" ("one more screen" or "2 more screens" while some are parked
   * already), `one` says whether it is one, and `which` follows it (the names, or where they are
   * named).
   */
  coming: (
    day: string,
    licences: string,
    inUse: string,
    parked: string,
    one: boolean,
    which: string,
  ): ParkingWords => ({
    line: {
      // The hold sentence added (decision 22, point 1).
      fact: `From ${day} this organisation will have ${licences}, and ${inUse} screens are connected. If nothing changes, ${parked} will be parked${which}. ${one ? 'It will keep playing what it has, but nothing new can be pushed to it' : 'They will keep playing what they have, but nothing new can be pushed to them'}. ${parkedHoldSentence(one)}`,
      action: 'Disconnect screens that are no longer used before then to keep the others live.',
    },
    ask: askTinnoxForLicences('to keep more licences'),
  }),
} as const;

/** The empty list of alert addresses: the add button is the step, while a licence lets one add. */
export const ALERT_ADDRESSES_EMPTY: Guided = {
  fact: '',
  action: 'Add an address to receive an e-mail when a screen stops reporting.',
  otherwise: 'An address added here receives an e-mail when a screen stops reporting.',
};

// ---------------------------------------------------------------------------
// Apps › Wayfinding (CMS-116, step 2.4): maps by `map.write`, publishing by `map.publish` (Admin
// and Owner, decision W4), links by `map.link`.

/**
 * The empty list of maps. Read by whoever may create one, an Editor too, who publishes nothing
 * (W4): it says who does, and gives no instruction to publish.
 */
export const WAYFINDING_MAPS_EMPTY: Guided = {
  fact: '',
  action:
    'Create a map and import its file. Once an Admin or Owner has published it, make a link whose code visitors scan.',
  otherwise: 'An editor creates maps and imports their files.',
};

/** The empty list of Wayfinding apps (CMS-117). */
export const WAYFINDING_APPS_EMPTY: Guided = {
  fact: 'No Wayfinding apps yet.',
  action: 'Add one to put a published map on a screen.',
  otherwise: 'An editor adds Wayfinding apps.',
};

/** A map with no version yet. */
export const MAP_NO_VERSIONS: Guided = {
  fact: 'This map has no version yet.',
  action: 'Import the map file to make a draft.',
  otherwise: 'An editor imports the map file.',
};

/** A draft newer than what visitors see, for the reader who may or may not publish it. */
export const MAP_DRAFT_WAITING: Guided = {
  fact: 'A draft is not published yet: visitors do not see it.',
  action: 'Publish it once you have checked what visitors will see.',
  otherwise: 'An Admin or Owner publishes it.',
};

/** A map with no link yet. */
export const MAP_NO_LINKS: Guided = {
  fact: 'This map has no link yet.',
  action: 'Make a link, then print its code where visitors start.',
  otherwise: 'An editor makes links and prints their codes.',
};

/** A map with no closure in force, to come or lately ended (step 5.2). */
export const MAP_NO_CLOSURES: Guided = {
  fact: 'Nothing is closed on this map.',
  action: 'While a path, a lift or a door cannot be used, close it here.',
  otherwise: 'An editor closes a path, a lift or a door that cannot be used.',
};

/**
 * Said directly before a sentence of what screens go on showing while the organisation is held
 * (the session's `held`), when they show the holding screen instead (Michael, 25 December 2026).
 */
export const SCREENS_ON_HOLD =
  'Your screens are on hold now. What follows is about what they show when the hold ends.';

const CLOSURE_SCREENS_NOTE = {
  fact: 'Screens and kiosks do not know about closures: they go on showing the map as it was last pushed. A touch kiosk can still send people this way, and the walking times on screens without touch may be wrong too.',
  action: 'Put a sign where the way is closed.',
} satisfies Guided;

/**
 * What a closure does not reach (step 5.2): screens hold the map of their last push and are told
 * of no closure. The sign is asked of those who can close. `held` is the session's.
 */
export const closureScreensNote = (held: boolean): Guided =>
  held
    ? { ...CLOSURE_SCREENS_NOTE, fact: `${SCREENS_ON_HOLD} ${CLOSURE_SCREENS_NOTE.fact}` }
    : CLOSURE_SCREENS_NOTE;

const noOtherContent = (screens: string): string =>
  `${READ_ONLY_SO} ${screens} cannot be given other content until the licence is renewed.`;

/** Of screens that keep a map which is deleted, for a member who deletes it (`map.write`). */
export const giveOtherContent = (screens: string): GuidedByLicence => ({
  fact: '',
  action: `Give ${screens} other content.`,
  whileReadOnly: noOtherContent(screens),
});

const SIGN_THERE = 'If a screen still shows this map, put a sign where the way is closed';

/** Why nothing can be closed on a map with no published version, for `map.write` too. */
export const closingUnpublished = (held: boolean): GuidedByLicence => ({
  fact: `Nothing can be closed until a version is published.${held ? ` ${SCREENS_ON_HOLD}` : ''}`,
  action: `${SIGN_THERE} and give the screen other content.`,
  whileReadOnly: `${SIGN_THERE}. ${noOtherContent('the screen')}`,
});

/** Under a link's address, in the code dialog: who may stop the link (`map.link`, remove). */
export const LINK_ADDRESS_KEY: Guided = {
  fact: 'Share the address only where the code may be seen.',
  action: 'To stop it, revoke the link.',
  otherwise: 'An editor revokes the link to stop it.',
};

/** The public title in the details dialog, for a reader who may not change it (W4). */
export const MAP_PUBLIC_TITLE_HINT: Guided = {
  fact: 'Visitors see this title at the top of the map.',
  otherwise: 'An Admin or Owner changes it.',
};
