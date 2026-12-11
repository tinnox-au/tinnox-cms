/**
 * Words that depend on what the reader can do (SCR-18 to SCR-20; adoption plan step 44a). A text
 * shown to a role that cannot act states the fact and gives no instruction that role cannot
 * follow (the Viewer walk, scripts/lib/viewer-wording.ts, fails on one). Every such text is an
 * entry of a table of `Guided`, read through `guidanceText` or `<Guidance>`
 * (features/shared/Guidance.tsx): nobody writes `readOnly ? 'fact' : 'fact and instruction'` at
 * the place that shows it (lint: no-restricted-syntax, "words that depend on the role").
 * Pure, no DOM.
 */
import type { MediaKind } from '@tinnox/contracts';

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
}

/**
 * The text for a reader who `mayAct` or not, or null when there is nothing to say to them (a
 * note that only an editor reads). Joined by one space, as the sentences were written by hand.
 */
export function guidanceText(guided: Guided, mayAct: boolean): string | null {
  const tail = mayAct ? guided.action : guided.otherwise;
  const text = [guided.fact, tail].filter((part) => part !== undefined && part !== '').join(' ');
  return text === '' ? null : text;
}

/**
 * `guidanceText` for an entry that has something to say to both readers, as a string. The tests
 * of lib/guidance.test.ts name an entry that does not.
 */
export function guidanceLine(guided: Guided, mayAct: boolean): string {
  return guidanceText(guided, mayAct) ?? '';
}

// ---------------------------------------------------------------------------
// The empty state of each list: what a role that can add one does, and who does it for the rest.

export const SCREENS_EMPTY: Guided = {
  fact: '',
  action: 'Add a screen to set its canvas, pair its player, and assign a playlist to it.',
  otherwise: 'An editor adds screens.',
};

export const PLAYLISTS_EMPTY: Guided = {
  fact: '',
  action:
    'A playlist is an ordered set of images and videos. Create one, add media to it, then assign it to a screen and push.',
  otherwise: 'An editor creates playlists.',
};

export const SCHEDULES_EMPTY: Guided = {
  fact: '',
  action:
    'A schedule shows different playlists at different days and times, and a default playlist the rest of the time.',
  otherwise: 'An editor creates schedules.',
};

export const LAYOUTS_EMPTY: Guided = {
  fact: '',
  action:
    'A layout splits a screen into a main zone and a band along the bottom, each with its own playlist.',
  otherwise: 'An editor creates layouts.',
};

export const APPS_EMPTY: Guided = {
  fact: '',
  action:
    'Apps show a clock, the date, a countdown, scrolling text, a QR code or a message, drawn by the screen itself.',
  otherwise: 'An editor creates apps.',
};

/** The media library with no file at all. */
export const MEDIA_EMPTY: Guided = {
  fact: '',
  action:
    'Upload an image, a video or a PDF to start building a playlist. You can also drop files anywhere on this page.',
  otherwise: 'An editor adds media.',
};

/** The media library filtered to one kind that has no file. */
export const MEDIA_KIND_EMPTY = {
  video: {
    fact: '',
    action: 'Upload an MP4 video (H.264) and it appears here once the server has checked it.',
    otherwise: 'An editor adds media.',
  },
  image: {
    fact: '',
    action: 'Upload a JPEG or PNG image and it appears here once the server has checked it.',
    otherwise: 'An editor adds media.',
  },
  document: {
    fact: '',
    action: 'Upload a PDF and it appears here once the server has turned each page into an image.',
    otherwise: 'An editor adds media.',
  },
} as const satisfies Record<MediaKind, Guided>;

/** The Tags page with no tag of a scope. */
export const TAGS_EMPTY = {
  media: {
    fact: '',
    action: 'Media tags label files in the library, so they can be found and filtered.',
    otherwise: 'An editor adds tags.',
  },
  display: {
    fact: '',
    action: 'Screen tags label screens, so a group of them can be found and filtered.',
    otherwise: 'An editor adds tags.',
  },
} as const satisfies Record<'media' | 'display', Guided>;

/** Settings, Folders: the fact is the same for everyone. */
export const FOLDERS_EMPTY: Guided = {
  fact: 'Folders group files in the media library.',
  action: 'Create one there with New folder.',
  otherwise: 'An editor creates them there.',
};

/** The screen picker and the push dialog when the organisation has no screen. */
export const PICKER_NO_SCREENS: Guided = {
  fact: '',
  action: 'Add a screen first, then come back to choose it.',
  otherwise: 'An editor adds screens.',
};

export const PUSH_NO_SCREENS: Guided = {
  fact: '',
  action: 'Add a screen and assign a playlist, a schedule or a layout to it, then push from here.',
  otherwise: 'An editor adds screens.',
};

// ---------------------------------------------------------------------------
// The screen's pages.

/** The Content card of a screen: what choosing does, and who may choose. */
export const SCREEN_CONTENT_NOTE: Guided = {
  fact: '',
  action: 'Choose a playlist, a schedule or a layout for this screen, then push it.',
  otherwise: 'An editor assigns content.',
};

export const SCREEN_CONTENT_DESCRIPTION: Guided = {
  fact: '',
  action: 'Assigning changes nothing on the screen until you push.',
};

/** The Alerts tab: who receives them; the role that may manage addresses gets the link instead. */
export const SCREEN_ALERT_ADDRESSES: Guided = {
  fact: 'Alerts go to every confirmed address on the organisation’s alert list.',
  otherwise: 'An Admin or Owner chooses who receives them.',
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

/** The playlist field of a layout's band zone. */
export const LAYOUT_BAND_HINT: Guided = {
  fact: '',
  action: 'Put a Ticker or Text app in the band; its text is sized to the band.',
  otherwise: 'A Ticker or Text app in the band has its text sized to the band.',
};

// ---------------------------------------------------------------------------
// The dashboard.

/** The Screens card while the organisation has no screen. */
export const DASHBOARD_NO_SCREENS: Guided = {
  fact: '',
  action: 'Add a screen and pair its player. What the player reports then shows here.',
  otherwise:
    'An editor adds screens and pairs their players. What the players report then shows here.',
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
  },
  no_screens: {
    fact: '',
    action:
      'Add a screen and assign a playlist, a schedule or a layout to it. Its changes then wait here until you push.',
    otherwise:
      'An editor adds screens and assigns content. Changes then wait here until an editor pushes.',
  },
  nothing_assigned: {
    fact: '',
    action:
      'Assign a playlist, a schedule or a layout to a screen. Its changes then wait here until you push.',
    otherwise:
      'An editor assigns a playlist, a schedule or a layout to a screen. Its changes then wait here until an editor pushes.',
  },
} as const satisfies Record<string, Guided>;
