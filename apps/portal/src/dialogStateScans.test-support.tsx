/**
 * The modals of dialogScans.test-support.tsx in the states their first scan does not reach (card
 * CMS-47, FE-10 of the review of 2026-11-29): the write refused, the write whose answer was lost
 * ("could not be confirmed"), the write held while it is on its way (`busy`), a bulk delete with a
 * failure list, an in-use refusal, and a web page dialog's refusal after the switch went off. Each scan opens the dialog of an existing entry of
 * DIALOG_SCANS (its `element`, `serve` and `act`), does what a person does to send the write, and
 * makes the endpoint fail as the state says, so the notice is the real one of the real dialog.
 * dialogs.a11y.test.tsx makes the scans, with the rule set and frame of the first state.
 *
 * Which dialogs have these states is written here, not read from the source: the dialogs that
 * send no write of their own (the pickers, the audit detail, the navigation drawer, the leave
 * and discard questions) have no entry, and `DIALOG_WITHOUT_WRITE_STATES` says why, each.
 */
import { expect, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import type { RenderResult } from 'vitest-browser-react';
import { ApiRequestError } from './api/client.ts';
import { api } from './api/index.ts';
import { DIALOG_SCANS, type DialogScan } from './dialogScans.test-support.tsx';
import { inventedMap, WID } from './features/wayfinding/wayfinding.test-support.ts';
import { ID } from './lib/mediaLibrary.test-support.ts';

type Screen = RenderResult;
/** What a person does, after the dialog is open, to send the write. */
type Step = (screen: Screen) => Promise<void>;

/** The state a scan shows. */
export type WriteState =
  | 'refused'
  | 'unconfirmed'
  | 'held'
  | 'in use'
  | 'switched off'
  | 'bulk failures'
  | 'bulk unconfirmed';

/** One scan of a dialog in a state. */
export interface DialogStateScan {
  /** The scan's name in tests/a11y-allowlist.json, as `component: <name> (light)` or `(dark)`. */
  readonly name: string;
  /** The first-state scan of DIALOG_SCANS this one opens. */
  readonly base: DialogScan;
  readonly state: WriteState;
  /** The endpoint the dialog calls: a scan whose send never reached it judges a form's own error. */
  readonly endpoint: keyof typeof api;
  /** Serves what the dialog reads and makes the write fail (or wait) as `state` says. */
  readonly serve: () => void;
  /** What a person does to send the write. */
  readonly send: Step;
  /** The wait that says the dialog shows the state. */
  readonly shown: (screen: Screen) => Promise<void>;
}

const REFUSAL = new ApiRequestError({
  status: 400,
  code: 'bad_request',
  message: 'The server did not accept this change.',
  requestId: 'req_refused_0001',
  fromApi: true,
});

const LOST = new ApiRequestError({
  status: 500,
  code: 'commit_outcome_unknown',
  message: 'The server did not confirm the change.',
  requestId: 'req_lost_0002',
  fromApi: true,
});

/** The 409 of an object that something still uses, naming up to five users in `details`. */
const inUse = (
  code: 'schedule_in_use' | 'layout_in_use' | 'playlist_in_use' | 'app_in_use',
  message: string,
  path: 'display' | 'schedule' | 'playlist',
  names: readonly string[],
): ApiRequestError =>
  new ApiRequestError({
    status: 409,
    code,
    message,
    details: names.map((name) => ({ path, message: name })),
    requestId: 'req_in_use_0003',
    fromApi: true,
  });

const click =
  (name: string | RegExp): Step =>
  async (screen) => {
    await screen.getByRole('button', { name }).click();
  };

const fill =
  (label: RegExp, text: string): Step =>
  async (screen) => {
    await screen.getByRole('textbox', { name: label }).fill(text);
  };

const inOrder =
  (...steps: readonly Step[]): Step =>
  async (screen) => {
    for (const step of steps) await step(screen);
  };

/**
 * 409 `conflict` of `POST` and `PATCH /api/web-pages` once the organisation's switch is off
 * (CMS-18 9.3): the add and edit dialogs show it in a form of their own.
 */
const WEB_PAGES_SWITCHED_OFF = new ApiRequestError({
  status: 409,
  code: 'conflict',
  message: 'Web pages are not switched on for this organisation. Ask TINNOX to turn them on.',
  requestId: 'req_switched_off_0004',
  fromApi: true,
});

/** What a dialog says when the write may or may not have gone through. */
const UNCONFIRMED = /could not be confirmed|may or may not/i;

/** The text of each assertive notice in the open dialog. */
const alertTexts = (): string[] =>
  [...document.querySelectorAll('dialog[open] [role="alert"]')].map((el) => el.textContent ?? '');

/** The refusal's notice is on screen in the open dialog: an alert that is not the unconfirmed one. */
const refusedShown: Step = async () => {
  await expect
    .poll(() => alertTexts().some((text) => text.trim() !== '' && !UNCONFIRMED.test(text)))
    .toBe(true);
};

/** The unconfirmed notice is on screen in the open dialog. */
const unconfirmedShown: Step = async () => {
  await expect.poll(() => alertTexts().some((text) => UNCONFIRMED.test(text))).toBe(true);
};

/** The dialog holds: its `busy` is on, so Escape and the backdrop do nothing. */
const heldShown: Step = async (screen) => {
  await expect.element(screen.getByRole('dialog')).toHaveAttribute('aria-busy', 'true');
};

type Endpoint = (...args: never[]) => Promise<unknown>;
export const endpointOf = (name: keyof typeof api) => vi.mocked(api[name] as Endpoint);

/** A single write: what each dialog of this kind sends, and the endpoint it calls. */
interface Write {
  /** The `name` of the dialog's scan in DIALOG_SCANS. */
  readonly scan: string;
  readonly endpoint: keyof typeof api;
  readonly send: Step;
  /** A refusal the dialog shows in a form of its own, for the in-use state. */
  readonly inUse?: ApiRequestError;
  /** The refusal of a web page dialog after the switch went off, shown in a form of its own. */
  readonly switchedOff?: ApiRequestError;
}

const ofScan = (name: string): DialogScan => {
  const found = Object.values(DIALOG_SCANS)
    .flatMap((entry) => entry.scans)
    .find((scan) => scan.name === name);
  if (found === undefined) throw new Error(`DIALOG_SCANS has no scan named "${name}"`);
  return found;
};

const NAME = /^Name/;

/** Every dialog that sends one write, by what it sends. */
const WRITES: readonly Write[] = [
  // ---- forms that create or change one thing ----
  {
    scan: 'new playlist dialog',
    endpoint: 'createPlaylist',
    send: inOrder(fill(NAME, 'Evening loop'), click('Create playlist')),
  },
  { scan: 'create app dialog', endpoint: 'createApp', send: click('Create app') },
  {
    scan: 'add web page dialog',
    endpoint: 'createWebPage',
    send: inOrder(
      fill(NAME, 'Sales board'),
      fill(/^Address/, 'https://board.example.org/'),
      click('Add web page'),
    ),
    switchedOff: WEB_PAGES_SWITCHED_OFF,
  },
  {
    scan: 'edit web page dialog',
    endpoint: 'patchWebPage',
    send: inOrder(fill(NAME, 'Sales board'), click('Save web page')),
    switchedOff: WEB_PAGES_SWITCHED_OFF,
  },
  {
    scan: 'add alert address dialog',
    endpoint: 'addAlertRecipient',
    send: inOrder(fill(/^E-mail address/, 'night@example.com'), click('Add address')),
  },
  {
    scan: 'new tag dialog',
    endpoint: 'createTag',
    send: inOrder(fill(NAME, 'Dinner'), click('Create tag')),
  },
  {
    scan: 'edit tag dialog',
    endpoint: 'patchTag',
    send: inOrder(fill(NAME, 'Dinner'), click('Save tag')),
  },
  {
    scan: 'new folder dialog',
    endpoint: 'createFolder',
    send: inOrder(fill(/^Folder name/, 'Winter'), click(/^Create folder/)),
  },
  {
    scan: 'create schedule dialog',
    endpoint: 'createSchedule',
    send: inOrder(
      fill(NAME, 'Weekend schedule'),
      async (screen) => {
        await screen.getByTestId('schedules-create-playlist').selectOptions(ID(8));
      },
      click('Create schedule'),
    ),
  },
  {
    scan: 'create layout dialog',
    endpoint: 'createLayout',
    send: inOrder(
      fill(NAME, 'Menu and ticker'),
      async (screen) => {
        await screen.getByTestId('layouts-create-main').selectOptions(ID(8));
        await screen.getByTestId('layouts-create-second').selectOptions(ID(9));
      },
      click('Create layout'),
    ),
  },
  {
    scan: 'change role dialog',
    endpoint: 'patchMember',
    send: inOrder(async (screen) => {
      // The cards' radio buttons are visually hidden, so the browser cannot press them: press it
      // as a click on the element, which is what pressing its card does.
      const radio = screen.getByRole('radio', { name: /Viewer/ }).element();
      if (radio instanceof HTMLElement) radio.click();
    }, click('Make Viewer')),
  },
  {
    scan: 'invite dialog',
    endpoint: 'createInvite',
    send: inOrder(
      fill(NAME, 'Ned Newcomer'),
      fill(/^Work e-mail/, 'ned@example.com'),
      click('Request invite'),
    ),
  },
  {
    scan: 'change name dialog',
    endpoint: 'patchMember',
    send: inOrder(fill(NAME, 'Edwin Editor'), click('Save name')),
  },
  // ---- confirmations of one delete or removal ----
  {
    scan: 'delete tag dialog',
    endpoint: 'deleteTag',
    send: click('Delete tag'),
  },
  {
    scan: 'delete schedule dialog',
    endpoint: 'deleteSchedule',
    send: click('Delete schedule'),
    inUse: inUse('schedule_in_use', 'Two screens still show this schedule.', 'display', [
      'Lobby',
      'Reception',
    ]),
  },
  { scan: 'delete layout dialog', endpoint: 'deleteLayout', send: click('Delete layout') },
  {
    scan: 'delete layout dialog, on a screen',
    endpoint: 'deleteLayout',
    send: click('Delete layout'),
    inUse: inUse('layout_in_use', 'This layout is assigned to a screen.', 'display', [
      'Lobby',
      'Reception',
    ]),
  },
  {
    scan: 'delete layout dialog, in a schedule',
    endpoint: 'deleteLayout',
    send: click('Delete layout'),
    inUse: inUse('layout_in_use', 'This layout is used by a schedule.', 'schedule', [
      'Shop week',
      'Weekend',
    ]),
  },
  { scan: 'delete app dialog', endpoint: 'deleteApp', send: click('Delete app') },
  {
    scan: 'delete web page dialog',
    endpoint: 'deleteWebPage',
    send: click('Delete web page'),
    inUse: inUse('app_in_use', 'A playlist holds this web page.', 'playlist', ['Foyer loop']),
  },
  { scan: 'delete folder dialog', endpoint: 'deleteFolder', send: click('Delete folder') },
  {
    scan: 'delete file dialog (details page)',
    endpoint: 'deleteMedia',
    send: click('Delete file'),
  },
  { scan: 'delete screen dialog', endpoint: 'deleteDisplay', send: click('Delete screen') },
  {
    scan: 'remove alert address dialog',
    endpoint: 'removeAlertRecipient',
    send: click('Remove address'),
  },
  {
    scan: 'sign out everywhere dialog',
    endpoint: 'signOutMember',
    send: click('Sign out everywhere'),
  },
  { scan: 'remove person dialog', endpoint: 'removeMember', send: click('Remove person') },
  // ---- emergency messages: the confirmation's send, and the clear ----
  {
    scan: 'send emergency message dialog, confirmation',
    endpoint: 'triggerEmergency',
    send: click('Show on 2 screens'),
  },
  {
    scan: 'clear emergency message dialog',
    endpoint: 'clearEmergency',
    send: click('Clear message'),
  },
  { scan: 'cancel invite dialog', endpoint: 'cancelInvite', send: click('Cancel invite') },
  // ---- wayfinding maps (CMS-116) ----
  {
    scan: 'create wayfinding map dialog',
    endpoint: 'createWayfindingMap',
    send: inOrder(
      fill(NAME, 'North campus'),
      fill(/^Public title/, 'North campus'),
      click('Create map'),
    ),
  },
  {
    scan: 'wayfinding map details dialog',
    endpoint: 'patchWayfindingMap',
    send: inOrder(fill(NAME, 'South campus'), click('Save details')),
  },
  {
    scan: 'wayfinding import dialog',
    endpoint: 'importWayfindingVersion',
    send: inOrder(async (screen) => {
      await userEvent.upload(
        screen.getByTestId('wayfinding-import-file'),
        new File([JSON.stringify(inventedMap())], 'yard.json', { type: 'application/json' }),
      );
      await expect.element(screen.getByTestId('wayfinding-import-summary')).toBeVisible();
    }, click('Import draft')),
  },
  {
    scan: 'wayfinding place list dialog',
    endpoint: 'importWayfindingVersion',
    send: inOrder(async (screen) => {
      await userEvent.upload(
        screen.getByTestId('wayfinding-place-list-file'),
        new File(['Reference,Name\nkiosk,Welcome desk\n'], 'a.csv', { type: 'text/csv' }),
      );
      await expect.element(screen.getByText('New name: Welcome desk')).toBeVisible();
    }, click('Save as draft')),
  },
  {
    scan: 'wayfinding place list dialog, reference removed since download',
    endpoint: 'importWayfindingVersion',
    send: click('Save as draft'),
  },
  {
    scan: 'wayfinding place list dialog, new places',
    endpoint: 'importWayfindingVersion',
    send: click('Save as draft'),
  },
  {
    scan: 'wayfinding place list dialog, position refused',
    endpoint: 'importWayfindingVersion',
    send: inOrder(async (screen) => {
      await screen.getByRole('checkbox', { name: 'Select row 5, Back office' }).click();
    }, click('Save as draft')),
  },
  {
    scan: 'wayfinding publish dialog',
    endpoint: 'publishWayfindingMap',
    send: inOrder(async (screen) => {
      await screen.getByRole('checkbox', { name: /^1\. Path between/ }).click();
      await screen.getByRole('checkbox', { name: /has walked the ways/ }).click();
      await screen.getByRole('checkbox', { name: /This map shows only/ }).click();
    }, click('Publish map')),
  },
  {
    scan: 'wayfinding withdraw dialog',
    endpoint: 'withdrawWayfindingMap',
    send: click('Withdraw map'),
  },
  {
    scan: 'delete wayfinding map dialog',
    endpoint: 'deleteWayfindingMap',
    send: click('Delete map for good'),
  },
  {
    scan: 'make wayfinding link dialog',
    endpoint: 'createWayfindingLink',
    send: inOrder(fill(/^Label/, 'Gate 3 sign'), click('Make link')),
  },
  {
    scan: 'revoke wayfinding link dialog',
    endpoint: 'revokeWayfindingLink',
    send: click('Revoke link'),
  },
  // ---- closures of a wayfinding map (step 5.2) ----
  {
    scan: 'close part of a wayfinding map dialog, what it cuts off',
    endpoint: 'createWayfindingClosure',
    send: click('Close it'),
  },
  {
    scan: 'end wayfinding closure dialog',
    endpoint: 'clearWayfindingClosure',
    send: click('End now'),
  },
  // ---- Wayfinding apps (CMS-117) ----
  {
    scan: 'add wayfinding app dialog',
    endpoint: 'createWayfindingApp',
    send: inOrder(
      fill(NAME, 'Lobby map'),
      async (screen) => {
        await screen.getByTestId('wayfinding-app-map').selectOptions(WID(101));
        await expect.element(screen.getByTestId('wayfinding-app-place')).not.toBeDisabled();
        await screen.getByTestId('wayfinding-app-place').selectOptions('kiosk');
      },
      click('Add Wayfinding app'),
    ),
  },
  {
    scan: 'edit wayfinding app dialog',
    endpoint: 'patchWayfindingApp',
    send: inOrder(fill(NAME, 'Lift lobby'), click('Save Wayfinding app')),
  },
  {
    scan: 'edit wayfinding app dialog, with touch on, no link and a small panel',
    endpoint: 'patchWayfindingApp',
    send: inOrder(fill(NAME, 'Lift kiosk'), click('Save Wayfinding app')),
  },
  {
    scan: 'delete wayfinding app dialog',
    endpoint: 'deleteWayfindingApp',
    send: click('Delete Wayfinding app'),
    inUse: inUse('app_in_use', 'This Wayfinding app is used in a playlist.', 'playlist', [
      'Foyer loop',
    ]),
  },
];

/** A write that is held: the answer never comes. */
const held = (endpoint: keyof typeof api) => () => {
  endpointOf(endpoint).mockReturnValue(new Promise<never>(() => undefined));
};

/** A write that fails with `error`. */
const failing = (endpoint: keyof typeof api, error: ApiRequestError) => () => {
  endpointOf(endpoint).mockRejectedValue(error);
};

const single = (write: Write, state: WriteState): DialogStateScan => {
  const base = ofScan(write.scan);
  const serve =
    state === 'held'
      ? held(write.endpoint)
      : failing(
          write.endpoint,
          state === 'in use'
            ? (write.inUse ?? REFUSAL)
            : state === 'switched off'
              ? (write.switchedOff ?? REFUSAL)
              : state === 'refused'
                ? REFUSAL
                : LOST,
        );
  return {
    name: `${write.scan}, ${state}`,
    base,
    state,
    endpoint: write.endpoint,
    serve: () => {
      base.serve?.();
      serve();
    },
    send: write.send,
    shown: state === 'held' ? heldShown : state === 'unconfirmed' ? unconfirmedShown : refusedShown,
  };
};

/** Bulk deletes: two targets, the first refused and the second lost, or the first refused. */
interface Bulk {
  readonly scan: string;
  readonly endpoint: keyof typeof api;
  readonly send: Step;
  /** The id of the first target, which the server refuses. */
  readonly refusedId: string;
  readonly refusal: ApiRequestError;
}

const BULKS: readonly Bulk[] = [
  {
    scan: 'delete playlists dialog',
    endpoint: 'deletePlaylist',
    send: click('Delete 2 playlists'),
    refusedId: ID(8),
    refusal: inUse('playlist_in_use', 'A schedule uses this playlist.', 'schedule', [
      'Weekday schedule',
    ]),
  },
  {
    scan: 'delete media dialog',
    endpoint: 'deleteMedia',
    send: click('Delete 2 files'),
    refusedId: ID(1),
    refusal: REFUSAL,
  },
  {
    scan: 'delete screens dialog',
    endpoint: 'deleteDisplay',
    send: async (screen) => {
      await screen.getByTestId('screens-bulk-delete-confirm').click();
    },
    refusedId: ID(1),
    refusal: REFUSAL,
  },
  {
    scan: 'end all wayfinding closures dialog',
    endpoint: 'clearWayfindingClosure',
    send: click('End all'),
    refusedId: WID(401),
    refusal: REFUSAL,
  },
];

const bulk = (write: Bulk, state: 'bulk failures' | 'bulk unconfirmed'): DialogStateScan => {
  const base = ofScan(write.scan);
  return {
    name: `${write.scan}, ${state === 'bulk failures' ? 'failure list' : 'one answer lost'}`,
    base,
    state,
    endpoint: write.endpoint,
    serve: () => {
      base.serve?.();
      endpointOf(write.endpoint).mockImplementation(((id: string) =>
        Promise.reject(
          id === write.refusedId || state === 'bulk failures' ? write.refusal : LOST,
        )) as Endpoint);
    },
    send: write.send,
    shown: state === 'bulk failures' ? refusedShown : unconfirmedShown,
  };
};

/**
 * Every state scan: for each single write the refused, unconfirmed and held states (and in use,
 * or switched off, where the dialog has a form of its own for it), for each bulk delete the failure list and the
 * list with an answer lost.
 */
export const DIALOG_STATE_SCANS: readonly DialogStateScan[] = [
  ...WRITES.flatMap((write) => [
    single(write, 'refused'),
    single(write, 'unconfirmed'),
    single(write, 'held'),
    ...(write.inUse === undefined ? [] : [single(write, 'in use')]),
    ...(write.switchedOff === undefined ? [] : [single(write, 'switched off')]),
  ]),
  ...BULKS.flatMap((write) => [bulk(write, 'bulk failures'), bulk(write, 'bulk unconfirmed')]),
];

/** The names of every state scan, as the allow-list names them (without the prefix). */
export const DIALOG_STATE_SCAN_NAMES: readonly string[] = DIALOG_STATE_SCANS.flatMap((scan) => [
  `${scan.name} (light)`,
  `${scan.name} (dark)`,
]);

/**
 * The scans of DIALOG_SCANS that have no state scan, each with why. dialogs.a11y.test.tsx fails
 * a scan that is neither in DIALOG_STATE_SCANS nor here, so a new dialog says which it is.
 * "Not scanned" marks a dialog that does write, or shows a failure, in a state no scan reaches
 * yet (card CMS-47 lists them as still unscanned).
 */
export const DIALOG_WITHOUT_WRITE_STATES: Readonly<Record<string, string>> = {
  'media or apps for a zone dialog':
    'Sends nothing: the choice goes into the draft of the layout, whose own Save makes the playlist.',
  'wayfinding map details dialog, public title read-only':
    'The details dialog for a reader who may not change the public title: the same write, scanned in its states as "wayfinding map details dialog".',
  'delete wayfinding map dialog, with closures':
    'The same delete, with what it says of closures: scanned in its states as "delete wayfinding map dialog".',
  'close part of a wayfinding map dialog':
    'The form before anything is chosen: the write is scanned in its states as "close part of a wayfinding map dialog, what it cuts off".',
  'wayfinding import dialog, faults listed':
    'The browser’s faults, before any write: the import is scanned in its states as "wayfinding import dialog".',
  'wayfinding place list dialog, rows listed':
    'The rows of a list, before any write: the save is scanned in its states as "wayfinding place list dialog".',
  'wayfinding publish dialog, an earlier version again and what it leaves without a place':
    'The same publish, of an earlier version: scanned in its states as "wayfinding publish dialog".',
  'wayfinding publish dialog, preview read from the server':
    'The same publish, its preview read from the server: scanned in its states as "wayfinding publish dialog".',
  'add wayfinding app dialog, with the preview drawn':
    'The same add, with the map and the place chosen and the preview drawn: scanned in its states as "add wayfinding app dialog".',
  'wayfinding publish dialog, closures it would open again':
    'The same publish, with closures to confirm: scanned in its states as "wayfinding publish dialog".',
  'edit wayfinding app dialog, the map no longer published':
    'The edit dialog of an app whose map was withdrawn or deleted, before any write: the same write is scanned in its states as "edit wayfinding app dialog".',
  'wayfinding room returns question':
    'Sends nothing: the answer goes into the draft of the map, which the editor’s own Save sends.',
  'wayfinding room dialog': 'Sends nothing: Apply puts both fields into the draft of the map.',
  'wayfinding compare versions dialog': 'Counts what changed between two versions; no write.',
  'wayfinding download dialog, IMDF with its fields refused':
    'Makes a file in the browser from a version it reads; no write.',
  'wayfinding link code dialog': 'Shows a link’s address and code, and prints; no write.',
  'wayfinding link code dialog, a search over many places':
    'Chooses the place the address leads to, which is kept nowhere; no write.',
  'wayfinding link code dialog, no map host': 'Says there is no map host here; no write.',
  'form dialog':
    'The kit sample: it sends nothing; the dialogs built on it are scanned in their states.',
  'confirm dialog':
    'The kit sample: it sends nothing; the dialogs built on it are scanned in their states.',
  'load the current version dialog':
    'A question after a 409 stale: it is the state, and sends nothing.',
  'wayfinding discard question':
    'Asks before a long form is closed with something entered; it sends nothing, and the forms it stands over are scanned in their states.',
  'wayfinding stop drawing question':
    'Asks before an outline that is not in the draft is lost; it sends nothing.',
  'navigation drawer': 'Navigation, no write.',
  'discard playlist changes dialog': 'A question, no write.',
  'discard playlist changes dialog after a stale save': 'A question, no write.',
  'playlist preview': 'Plays the draft locally. It has no write or save states.',
  'leave without saving dialog': 'A question, no write.',
  'leave while uploading dialog': 'A question, no write.',
  'pages of a document item':
    "It changes the editor's draft only; the playlist is saved, in its states, by the editor.",
  'screen picker dialog': 'A picker: it reads, and the page sends what is chosen.',
  'screen picker dialog, to push a playlist':
    'A picker: it reads, and the page sends what is chosen.',
  'screen picker dialog, ticked screens outside the search':
    'A picker: it reads, and the page sends what is chosen.',
  'playlist picker dialog': 'A picker: it reads, and the page sends what is chosen.',
  'playlist picker dialog, to push': 'A picker: it reads, and the page sends what is chosen.',
  'schedule picker dialog': 'A picker: it reads, and the page sends what is chosen.',
  'schedule picker dialog, to push': 'A picker: it reads, and the page sends what is chosen.',
  'layout picker dialog': 'A picker: it reads, and the page sends what is chosen.',
  'directory column dialog, remove':
    'A question about the editor’s draft, no write: the app is saved, in its states, by the editor.',
  'directory column dialog, change kind':
    'A question about the editor’s draft, no write: the app is saved, in its states, by the editor.',
  'directory import dialog':
    'Applies rows to the editor’s draft only, no write: the app is saved, in its states, by the editor.',
  'audit event dialog': 'Shows one event, no write.',
  'style guide: new playlist dialog': 'Development only; the real dialog is scanned in its states.',
  'style guide: push to screens dialog': 'Development only.',
  'style guide: add media dialog': 'Development only.',
  'style guide: delete this file dialog':
    'Development only; the real dialog is scanned in its states.',
  'assign result dialog':
    'Not scanned: the failure list of the assign result (patchDisplay refused).',
  'tags dialog': 'Not scanned: the failure list of the tags it writes (patchMedia, patchDisplay).',
  'move to folder dialog':
    'Not scanned: the failure of the move (patchMedia) and of its new folder.',
  'push dialog (plan)': 'Not scanned: the push dialog after a refused or lost push.',
  'push dialog (a parked screen)':
    'Not scanned: the push dialog after a refused or lost push, as for its plan scan.',
  'push dialog, ticked screens outside the search':
    'Not scanned: the push dialog after a refused or lost push, as for its plan scan.',
  'revoke player dialog':
    'Not scanned: held (its `busy` prop); the page owns the write and its notice.',
  'end pairing dialog (paired)': 'Not scanned: held (its `busy` prop); the page owns the write.',
  'end pairing dialog (codes only)':
    'Not scanned: held (its `busy` prop); the page owns the write.',
  'add media dialog': 'Not scanned: an upload that failed (the queue entries of AddMediaDialog).',
  'send emergency message dialog':
    'The panel sends nothing: its confirmation step sends, and is scanned in its states.',
  'send emergency message dialog, choosing screens':
    'The panel sends nothing: its confirmation step sends, and is scanned in its states.',
  'send emergency message dialog, limited by the licence':
    'The panel sends nothing: its confirmation step sends, and is scanned in its states.',
};
