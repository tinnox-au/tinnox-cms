/**
 * The held-save test of every form that saves through `useDraftSave` (adoption plan step 41;
 * FCX-03 and FCX-04 of docs/reviews/2026-11-17-frontend-round-2). Each row of DRAFT_SAVE_CASES
 * (draftSaves.test-support.tsx) is driven through its real page, inside the real `EditorPage`,
 * with the save held until the test answers it:
 *   - the form takes no input while its save is pending, also after its tab or step came back,
 *     and every control in it shows that it takes none; a control is a form element, a role or
 *     tab stop, something `draggable`, or a pointer drag surface, found by its computed
 *     `touch-action: none` (a touch drag needs it before the press), which must not be rendered
 *     while the save is pending. Not seen: a pointer handler on an element without
 *     `touch-action: none` (a mouse-only drag). Residual RES-146 in docs/security/controls.json.
 *   - the answer settles the draft that was sent, and leaving no longer asks;
 *   - a failed save keeps the draft, says so, and leaving still asks;
 *   - a save whose answer was lost (a network error, 500 `commit_outcome_unknown`) says it could
 *     not be confirmed, never that it failed, reads the page again, and sends nothing again
 *     (SCR-11, step 41a);
 *   - a PATCH sends only what its change touched, also once `saved` has moved under the draft
 *     (step 41b, D24; BEH-1 of the group E review), and a whole-document PUT names the version it
 *     was edited from, and after a 409 stale loads the current version, by its notice or by
 *     Discard, before the next save names it (step 41c; FE-4 and TST-3 of that review);
 *   - leaving while the save is pending asks first (a page with an EditorPage);
 *   - while the save is pending a reload asks first, and a dialog it is saved from is not
 *     dismissed by Escape or its close button (`Dialog`'s `drafts`);
 *   - an answer that arrives after the page was left changes nothing on the page, and still
 *     refreshes what the whole app holds (the push plan).
 * What a person cannot do, changing the draft while its save is pending, is tested on the hook
 * (hooks/useDraftSave.test.tsx) and on its store (lib/draftSave.test.ts).
 *
 * Which forms exist is not written down here: the files of apps/portal/src that call
 * `useDraftSave` are read, and a call with no row fails the coverage tests below.
 */
import { Link, Outlet, createMemoryRouter, RouterProvider, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render, type RenderResult } from 'vitest-browser-react';
import { ApiRequestError } from './api/client.ts';
import type { Endpoints, StoredVersion } from './api/endpoints.ts';
import {
  bodyOf,
  DRAFT_SAVE_CASES,
  hostReread,
  UNTOUCHED_CHECK_CASES,
  versionSent,
  type DraftSaveCase,
} from './draftSaves.test-support.tsx';
import { api } from './api/index.ts';
import { PushContext, type PushContextValue } from './features/push/PushContext.tsx';
import {
  heldReads,
  settle,
  type HeldRead,
  type HeldReads,
} from './hooks/heldReads.test-support.ts';
import { WithSession } from './session/session.test-support.tsx';
import { ShellContext, type ShellContextValue } from './shell/ShellContext.ts';
import { ToastProvider } from './ui/index.ts';
import type { ChangedFields } from './lib/patchOf.ts';
import { WEB_PAGES_OFF, WEB_PAGES_OFF_NOW } from './lib/webPages.ts';

// Every endpoint is a mock that answers nothing until a row's `serve` says what the page reads.
vi.mock('./api/index.ts', () => {
  const endpoints = new Map<string | symbol, ReturnType<typeof vi.fn>>();
  return {
    api: new Proxy(
      {},
      {
        get: (_target, name) => {
          let endpoint = endpoints.get(name);
          if (endpoint === undefined) {
            endpoint = vi.fn();
            endpoints.set(name, endpoint);
          }
          return endpoint;
        },
      },
    ),
  };
});

type Router = ReturnType<typeof createMemoryRouter>;

const SOURCES = import.meta.glob<string>('./**/*.{ts,tsx}', {
  eager: true,
  query: '?raw',
  import: 'default',
});

/** The hook itself, which declares `useDraftSave` and names it in its messages. */
const HOOK_FILE = 'hooks/useDraftSave.ts';
// A call may carry type arguments (`useDraftSave<S, D, A>({`), which a bare `useDraftSave(` misses
// and would drop the file from the held-save cases (TST-7 of the group E review).
const HOOK_CALL = /\buseDraftSave(?:<[^()]*>)?\(/g;
const NAMED_HOOK_CALL = /\bconst (\w+) = useDraftSave(?:<[^()]*>)?\(/g;
/** An import under another name: the calls above would not find it. */
const RENAMED_IMPORT = /\buseDraftSave\s+as\s+\w+/;

/**
 * The source files, from apps/portal/src, that call `useDraftSave` (not tests, not the hook),
 * each with how often it calls it and the names it gives the results.
 */
function hookFiles(): Map<string, { readonly calls: number; readonly forms: readonly string[] }> {
  const found = Object.entries(SOURCES)
    .map(([path, text]) => [path.replace(/^\.\//, ''), text] as const)
    .filter(([path]) => !/\.test(-support)?\.tsx?$/.test(path) && path !== HOOK_FILE)
    .map(
      ([path, text]) =>
        [
          path,
          {
            calls: text.match(HOOK_CALL)?.length ?? 0,
            forms: [...text.matchAll(NAMED_HOOK_CALL)].map((match) => match[1] ?? ''),
          },
        ] as const,
    )
    .filter(([, file]) => file.calls > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  return new Map(found);
}

/**
 * Whether the form `form` of `file` passes `saved:` what `useAtOpening` returned: directly, or
 * through a constant it was assigned to.
 */
function savedAtOpening(file: string, form: string): boolean {
  const text = SOURCES[`./${file}`] ?? '';
  const call = new RegExp(`\\bconst ${form} = useDraftSave(?:<[^()]*>)?\\(`).exec(text)?.index;
  if (call === undefined) return false;
  const saved = /\bsaved: (\w+)(\()?/.exec(text.slice(call));
  if (saved === null) return false;
  const [, name = '', called] = saved;
  if (called !== undefined) return name === 'useAtOpening';
  return new RegExp(`\\bconst ${name} = useAtOpening\\(`).test(text);
}

const refreshPush = vi.fn<() => void>();
const PUSH: PushContextValue = {
  plan: null,
  planError: null,
  pendingCount: null,
  refresh: refreshPush,
  openDialog: () => undefined,
  openPush: () => undefined,
  refreshPending: () => undefined,
};
const SHELL: ShellContextValue = {
  drawerMode: false,
  navOpen: false,
  openNav: () => undefined,
  signOut: { busy: false, error: null, start: () => undefined, dismissError: () => undefined },
  announcePage: () => undefined,
};

/** Where a save led that opens another page (a created object's editor). */
function Landed() {
  return <p>Landed on {useLocation().pathname}</p>;
}

/** A link out of the page, as the sidebar has, and somewhere for it to lead. */
function Around() {
  return (
    <>
      <Link to="/elsewhere">Leave this page</Link>
      <Outlet />
    </>
  );
}

let held: HeldReads<unknown>;

/** The tabs a two-tab case opened, each its own part of the document, removed after the test. */
const tabs: HTMLElement[] = [];

/**
 * Opens the row's page. For a two-tab case each `tab` gets its own part of the document, where
 * its queries look, and the second one shares the server of the first: its reads and its save.
 */
async function open(row: DraftSaveCase, tab?: 'first' | 'second') {
  if (tab !== 'second') {
    held = heldReads<unknown>();
    row.serve(held);
  }
  let baseElement: HTMLElement | undefined;
  if (tab !== undefined) {
    baseElement = document.body.appendChild(document.createElement('div'));
    tabs.push(baseElement);
  }
  const router = createMemoryRouter(
    [
      {
        element: <Around />,
        children: [
          { path: row.path, element: row.element() },
          { path: '/elsewhere', element: <p>Somewhere else</p> },
          { path: '*', element: <Landed /> },
        ],
      },
    ],
    { initialEntries: [row.at] },
  );
  const screen = await render(
    <WithSession role="owner">
      <ToastProvider>
        <PushContext value={PUSH}>
          <ShellContext value={SHELL}>
            <RouterProvider router={router} />
          </ShellContext>
        </PushContext>
      </ToastProvider>
    </WithSession>,
    baseElement === undefined ? {} : { baseElement },
  );
  await expect.element(row.field(screen)).toBeVisible();
  return { screen, router };
}

/** The one save the page has sent. */
function sent(): HeldRead<unknown> {
  const calls = held.all();
  expect(calls).toHaveLength(1);
  const [call] = calls;
  if (call === undefined) throw new Error('no save was sent');
  return call;
}

/** Changes the form and presses Save. Returns the form's value as it was sent. */
async function changeAndSave(row: DraftSaveCase, screen: RenderResult): Promise<string> {
  const stored = row.read(screen);
  expect(row.unsaved(screen)).toBe(false);
  await row.change(screen);
  if (row.sentByChange !== true) {
    await expect.poll(() => row.read(screen)).not.toBe(stored);
    await expect.poll(() => row.unsaved(screen)).toBe(true);
    await row.saveButton(screen).click();
  }
  await expect.poll(() => held.all().length).toBe(1);
  await expect.element(row.saveButton(screen)).toHaveAttribute('aria-busy', 'true');
  return row.read(screen);
}

/**
 * Tries, as a person would, to change the form again. A control that is disabled takes no input
 * at all, so there is nothing to try; one that is read-only or merely looks the same is typed
 * into or pressed.
 */
async function tryToChange(row: DraftSaveCase, screen: RenderResult): Promise<void> {
  const control = row.field(screen).element();
  if (control.matches(':disabled') || control.closest('[aria-disabled="true"]') !== null) return;
  await row.changeAgain(screen);
  // No state to wait on (TST-4): a control that takes no input shows no sign of having refused it.
  await settle();
}

/** What a person can operate: a field, a button, a custom widget, something to drag. */
const CONTROLS = [
  'input',
  'select',
  'textarea',
  'button',
  '[draggable="true"]',
  '[contenteditable="true"]',
  '[role="checkbox"]',
  '[role="combobox"]',
  '[role="menuitem"]',
  '[role="menuitemradio"]',
  '[role="option"]',
  '[role="radio"]',
  '[role="slider"]',
  '[role="spinbutton"]',
  '[role="switch"]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');
/** The input types on which `readOnly` stops typing; on a checkbox or a radio it stops nothing. */
const TEXT_LIKE =
  /^(text|search|email|url|tel|password|number|date|time|datetime-local|month|week)$/;

/**
 * True for a surface a pointer drags (the layout canvas's handles): a touch drag needs
 * `touch-action: none` before the press, so a real drag surface carries it. A pointer-only `div`
 * matches nothing in CONTROLS.
 */
function takesPointerDrag(element: Element): boolean {
  return getComputedStyle(element).touchAction === 'none';
}

/** True when the control shows, the way a person can tell, that it takes no input now. */
function showsLocked(control: Element): boolean {
  // Something that can still be dragged still changes the draft when it is dropped, whatever an
  // ancestor's aria-disabled says: a drag surface is locked only by not being rendered.
  if (control instanceof HTMLElement && control.draggable) return false;
  if (takesPointerDrag(control)) return false;
  if (control.matches(':disabled')) return true;
  if (control.closest('[aria-disabled="true"], [aria-readonly="true"]') !== null) return true;
  if (control instanceof HTMLTextAreaElement) return control.readOnly;
  if (control instanceof HTMLInputElement) return TEXT_LIKE.test(control.type) && control.readOnly;
  return false;
}

/** How a failing control is named in the message: its test id, its label or its text. */
function describeControl(control: Element): string {
  const name =
    control.getAttribute('data-testid') ??
    control.getAttribute('aria-label') ??
    control.textContent.trim().slice(0, 40);
  return `<${control.tagName.toLowerCase()}> ${name}`;
}

/**
 * The controls of the row's form that still look as if they took input: those in its `formRoot`
 * and those in the `actions` of its EditorPage (a Discard there is part of the form too, and sits
 * outside any `formRoot`), and every pointer drag surface in either.
 */
function openControls(row: DraftSaveCase, screen: RenderResult): string[] {
  const free = row.freeWhilePending ?? [];
  const actions = screen.container.querySelectorAll('.tx-page-header__actions');
  return [row.formRoot(screen).element(), ...actions]
    .flatMap((root) => [
      ...new Set([
        ...root.querySelectorAll(CONTROLS),
        ...[...root.querySelectorAll('*')].filter(takesPointerDrag),
      ]),
    ])
    .filter((control) => control.checkVisibility())
    .filter((control) => !free.some((selector) => control.closest(selector) !== null))
    .filter((control) => !showsLocked(control))
    .map(describeControl);
}

const leaveLink = (screen: RenderResult) => screen.getByRole('link', { name: 'Leave this page' });
/** Leaves the page as a person would while the row's form is shown (the row's `leave`). */
async function leavePage(row: DraftSaveCase, screen: RenderResult, router: Router): Promise<void> {
  if (row.leave === undefined) await leaveLink(screen).click();
  else await row.leave(screen, router);
}
const leaveDialog = (screen: RenderResult) => screen.getByTestId('leave-dialog');
/** The text of the toasts on screen. Empty, the region is a closed popover no role query finds. */
const toasts = (screen: RenderResult) =>
  screen.container.querySelector('[aria-label="Notifications"]')?.textContent;

/** How often the row's page has read again what a lost answer may have changed (`rereads`). */
function rereadCount(row: DraftSaveCase): number {
  const what = row.rereads;
  if (what === null) return 0;
  if (what === 'host') return hostReread.mock.calls.length;
  if (what === 'push') return refreshPush.mock.calls.length;
  return vi.mocked(api[what.endpoint]).mock.calls.length;
}

const ROWS = Object.entries(DRAFT_SAVE_CASES).flatMap(([file, rows]) =>
  rows.map((row) => ({ file, row })),
);

afterEach(async () => {
  // Nothing of one page stays for the next: a toast, a dialog or a save still on its way.
  await cleanup();
  for (const tab of tabs.splice(0)) tab.remove();
  vi.resetAllMocks();
});

/**
 * The methods of Endpoints that take a ChangedFields: every PATCH method, since a PATCH request
 * takes no other body (RequestOptions, apps/portal/src/api/client.ts), and only those.
 */
type PatchMethod = {
  [K in keyof Endpoints]: [
    Extract<
      Parameters<Endpoints[K]>[number],
      ChangedFields<Readonly<Record<PropertyKey, unknown>>>
    >,
  ] extends [never]
    ? never
    : K;
}[keyof Endpoints];

/**
 * The PATCH methods of apps/portal/src/api, which take only what patchOf made (D24). The first
 * test below holds the list to PatchMethod, so a PATCH method added later is checked here too.
 */
const PATCH_METHODS = [
  'patchDisplay',
  'patchDisplaySound',
  'patchWorkingHours',
  'patchMedia',
  'patchTag',
  'patchApp',
  'patchWebPage',
  'patchMember',
  'renameFolder',
  'patchWayfindingMap',
  'patchWayfindingApp',
] as const;
const sentByPatch = () =>
  PATCH_METHODS.some((method) => vi.mocked(api[method]).mock.calls.length > 0);

/** The methods of Endpoints that replace a whole document from a stored version (D24). */
type WholeDocumentMethod = {
  [K in keyof Endpoints]: [Extract<Parameters<Endpoints[K]>[0], StoredVersion>] extends [never]
    ? never
    : K;
}[keyof Endpoints];

/**
 * The whole-document PUTs of apps/portal/src/api (D24, step 41c), and the PATCH that sends an app's
 * content whole, held to the type above.
 */
const WHOLE_DOCUMENT_METHODS = [
  'replacePlaylist',
  'replaceSchedule',
  'replaceLayout',
  'patchApp',
] as const;
const sentWhole = () =>
  WHOLE_DOCUMENT_METHODS.some((method) =>
    vi
      .mocked(api[method])
      // An app's name or description alone is a field, not the whole content.
      .mock.calls.some((args) => method !== 'patchApp' || 'content' in bodyOf(args, 1)),
  );

/** The 409 `stale` of a whole-document PUT whose version the server no longer holds. */
const STALE = new ApiRequestError({
  status: 409,
  code: 'stale',
  message: 'This playlist was saved after the version this change was made on.',
  fromApi: true,
});
/** A save whose answer was lost: the server may or may not have made the change (SCR-11). */
const LOST = new ApiRequestError({
  status: 0,
  code: 'network_error',
  message: 'The server could not be reached.',
  fromApi: false,
});
/** A version later than any row's own: what the server answers a save with. */
const LATER = '2026-11-30T05:06:07.890Z';
/** The name a version saved elsewhere carries (`savedElsewhere`), which `read` then shows. */
const THEIRS = 'Saved elsewhere';
/** The title of the notice of a 409 stale, and nothing else on the page. */
const STALE_TITLE =
  /^This (playlist|schedule|layout|app) was saved after the version you are editing$/;

/**
 * From now on the row's re-read answers the object as someone else saved it at LATER, after the
 * page was opened (`savedElsewhere`).
 */
function savedElsewhere(row: DraftSaveCase): void {
  if (row.savedElsewhere === undefined) {
    throw new Error(
      `${row.name} replaces a whole document and offers to load the current version: give its row \`savedElsewhere\` (apps/portal/src/draftSaves.test-support.tsx)`,
    );
  }
  row.savedElsewhere(LATER, THEIRS);
}

/** Waits until the last read of the row's `rereads` endpoint has answered and the page rendered it. */
async function rereadAnswered(row: DraftSaveCase): Promise<void> {
  const what = row.rereads;
  if (what === null || typeof what === 'string') throw new Error(`${row.name} reads no endpoint`);
  await vi.mocked(api[what.endpoint]).mock.results.at(-1)?.value;
  await settle();
}
/** The keys of a PATCH body, as the server reads them from the JSON. */
const keysOf = (args: readonly unknown[]) => Object.keys(bodyOf(args, 1)).sort();

describe('every form that saves through useDraftSave has a row (step 41)', () => {
  it('TST-7: the calls are found with type arguments, and no file imports the hook under another name', () => {
    expect('useDraftSave<S, D, A>({'.match(HOOK_CALL)).toHaveLength(1);
    expect('const form = useDraftSave<A, B>({'.match(NAMED_HOOK_CALL)).toHaveLength(1);
    expect('useDraftSaveNow({'.match(HOOK_CALL)).toBeNull();
    const renamed = Object.entries(SOURCES)
      .filter(([path]) => !/\.test(-support)?\.tsx?$/.test(path))
      .filter(([, text]) => RENAMED_IMPORT.test(text))
      .map(([path]) => path);
    expect(
      renamed,
      'these files import useDraftSave under another name, so the held-save cases (this file) cannot find their calls: import it as useDraftSave',
    ).toEqual([]);
  });

  it('D24: WHOLE_DOCUMENT_METHODS names every method of the API client that replaces a stored version', () => {
    // Checked by `npm run typecheck`, as PATCH_METHODS is below.
    expectTypeOf<(typeof WHOLE_DOCUMENT_METHODS)[number]>().toEqualTypeOf<WholeDocumentMethod>();
  });

  it('EAX-07, D24: PATCH_METHODS names every method of the API client that sends a PATCH', () => {
    // Checked by `npm run typecheck`: a PATCH method left out of the list would let its form's
    // one-key case pass as a form that saves without a PATCH.
    expectTypeOf<(typeof PATCH_METHODS)[number]>().toEqualTypeOf<PatchMethod>();
    expect(new Set(PATCH_METHODS).size).toBe(PATCH_METHODS.length);
  });

  it('every source file that calls useDraftSave has an entry in DRAFT_SAVE_CASES', () => {
    const files = [...hookFiles().keys()];
    // The glob found the portal, and the files it should: a changed glob cannot pass by finding none.
    expect(files).toContain('features/playlists/editor/PlaylistEditor.tsx');
    expect(files).toContain('features/displays/detail/useScreenDrafts.ts');
    expect(
      files.filter((file) => !(file in DRAFT_SAVE_CASES)),
      'these files of apps/portal/src call useDraftSave and have no entry in DRAFT_SAVE_CASES (apps/portal/src/draftSaves.test-support.tsx): add one keyed by the file, with a row for each form it calls the hook for (the page, how a person changes, reads and saves the form, what the server answers)',
    ).toEqual([]);
  });

  it('every form a file calls the hook for has a row of its own', () => {
    const files = hookFiles();
    for (const [file, rows] of Object.entries(DRAFT_SAVE_CASES)) {
      const source = files.get(file);
      expect(
        source,
        `DRAFT_SAVE_CASES names ${file}, which is not a file of apps/portal/src that calls useDraftSave (renamed, or its form removed): correct the key or delete the entry`,
      ).toBeDefined();
      if (source === undefined) continue;
      expect(
        source.forms.length,
        `${file} calls useDraftSave ${String(source.calls)} time(s) and names ${String(source.forms.length)} of the results with \`const <form> = useDraftSave(\`: write every call that way, so each form has a name its row can use`,
      ).toBe(source.calls);
      const covered = new Set(rows.map((row) => row.form));
      expect(
        source.forms.filter((form) => !covered.has(form)),
        `${file} calls useDraftSave for these forms and DRAFT_SAVE_CASES (apps/portal/src/draftSaves.test-support.tsx) has no row for them: add a row with \`form\` set to the name`,
      ).toEqual([]);
      expect(
        [...covered].filter((form) => !source.forms.includes(form)),
        `DRAFT_SAVE_CASES has rows of ${file} for these forms, which the file does not name with \`const <form> = useDraftSave(\`: correct \`form\` or delete the row`,
      ).toEqual([]);
    }
  });

  it('a form with no EditorPage around it asks before leaving only while it is being saved', () => {
    // Nothing holds a navigation there once the save has answered (draft-save-map.ts, Dialogs a).
    expect(
      ROWS.filter(({ row }) => row.pageGuard === false && row.guard !== 'pending').map(
        ({ row }) => row.name,
      ),
    ).toEqual([]);
  });

  it('EAX-07, D24: a PATCH form that keeps unsaved changes moves `saved` under them in its case; only a dialog or a pick says why it cannot', () => {
    // BEH-1 of the group E review: such a form is where `base` and `editedFrom` part, so its
    // row must drive the case that tells them apart.
    expect(
      ROWS.filter(
        ({ row }) =>
          row.patch !== undefined && 'held' in row.patch.movedUnder && row.guard !== 'pending',
      ).map(({ row }) => row.name),
      'these PATCH forms ask before leaving with unsaved changes, so `saved` can move under them: give their row `patch.movedUnder: { reread, moves }` (apps/portal/src/draftSaves.test-support.tsx), never `held`',
    ).toEqual([]);
  });

  it("BEH-1: a row's `held: 'atOpening'` is a dialog that saves against `useAtOpening`", () => {
    expect(
      ROWS.filter(
        ({ file, row }) =>
          row.patch !== undefined &&
          'held' in row.patch.movedUnder &&
          row.patch.movedUnder.held === 'atOpening' &&
          !savedAtOpening(file, row.form),
      ).map(({ row }) => row.name),
      "these rows say `movedUnder: { held: 'atOpening' }`, but their form's `saved` is not what `useAtOpening` returned, so it can move under the draft: pass `saved: useAtOpening(subject, object)` (hooks/useOpening.ts), or give the row `movedUnder: { reread, moves }`",
    ).toEqual([]);
  });

  it("BEH-1: a row's `held: 'pick'` sends one key and has no other field", () => {
    expect(
      ROWS.filter(
        ({ row }) =>
          row.patch !== undefined &&
          'held' in row.patch.movedUnder &&
          row.patch.movedUnder.held === 'pick' &&
          (row.patch.sends.length !== 1 || row.patch.other !== undefined),
      ).map(({ row }) => row.name),
      "these rows say `movedUnder: { held: 'pick' }` but their form holds more than one field, which a diff against `base` could write back: give the row `movedUnder: { reread, moves }` (apps/portal/src/draftSaves.test-support.tsx)",
    ).toEqual([]);
  });

  it('BEH-1: the field a row moves under the draft is one its form holds and its change leaves alone', () => {
    // A form of more than one field names its other fields through the `other` change of its
    // rows (the two-tab case); a moved field outside the form would let a form that diffs
    // against `base` pass, since that field differs from nothing the form sends.
    const others = new Map<string, Set<string>>();
    for (const { file, row } of ROWS) {
      if (row.patch?.other === undefined) continue;
      const key = `${file}#${row.form}`;
      const fields = others.get(key) ?? new Set<string>();
      for (const field of row.patch.other.sends) fields.add(field);
      others.set(key, fields);
    }
    const wrong = ROWS.flatMap(({ file, row }) => {
      const moved = row.patch?.movedUnder;
      if (row.patch === undefined || moved === undefined || !('reread' in moved)) return [];
      const fields = others.get(`${file}#${row.form}`);
      const touched = row.patch.sends.includes(moved.moves);
      const outside = fields !== undefined && !fields.has(moved.moves);
      return touched || outside ? [`${row.name}: ${moved.moves}`] : [];
    });
    expect(
      wrong,
      'these rows move a field that their change sends, or one their form does not hold: make `movedUnder.moves` a field that the `other` change of the form sends (apps/portal/src/draftSaves.test-support.tsx)',
    ).toEqual([]);
  });

  it('SCR-11: every row says what its page reads again after a lost answer', () => {
    // Only the Add screen wizard before the screen exists has nothing to read (it says to look
    // under Screens): a new form names what its `reread` reads.
    expect(ROWS.filter(({ row }) => row.rereads === null).map(({ row }) => row.name)).toEqual([
      'Add screen: Details, creating the screen',
    ]);
  });

  it('names every row once', () => {
    const names = ROWS.map(({ row }) => row.name);
    expect(names.length).toBe(new Set(names).size);
  });
});

describe.each(ROWS)('$row.name ($file)', ({ row }) => {
  it('EAX-07, D24: a save by PATCH sends only what its one change touched', async () => {
    const { screen } = await open(row);
    await changeAndSave(row, screen);
    const save = sent();
    if (!sentByPatch()) {
      expect(row.patch, `${row.name} saves without a PATCH: drop its \`patch\``).toBeUndefined();
      return;
    }
    expect(
      row.patch,
      `${row.name} saves with a PATCH: give its row \`patch: { sends }\`, the keys its one change sends (apps/portal/src/draftSaves.test-support.tsx)`,
    ).toBeDefined();
    expect(keysOf(save.args)).toEqual([...(row.patch?.sends ?? [])].sort());
  });

  const moved = row.patch?.movedUnder;
  if (row.patch !== undefined && moved !== undefined && 'reread' in moved) {
    const sends = row.patch.sends;
    it('EAX-07, D24 (BEH-1, RES-56): once `saved` has moved under the unsaved draft, a PATCH still sends only what its change touched', async () => {
      const { screen } = await open(row);
      await changeAndSave(row, screen);
      const [first] = held.all();
      if (first === undefined) throw new Error('no save was sent');
      const reads = rereadCount(row);
      // Someone else saved another field meanwhile; the re-read after the lost answer brings it.
      moved.reread();
      first.fail(LOST);
      await expect.poll(() => rereadCount(row)).toBeGreaterThan(reads);
      await rereadAnswered(row);
      expect(row.unsaved(screen)).toBe(true);

      await row.saveButton(screen).click();
      await expect.poll(() => held.all().length).toBe(2);
      const second = held.all()[1];
      if (second === undefined) throw new Error('the second save was not sent');
      expect(
        keysOf(second.args),
        `${row.name}: the person did not touch the field the re-read moved, so the save must not send it back over what someone else saved. Build the body from \`editedFrom\`, \`patchOf(fieldsOf(editedFrom), value)\`, never from \`base\` (apps/portal/src/hooks/useDraftSave.ts)`,
      ).toEqual([...sends].sort());
    });
  }

  it('D24: a whole-document save names the version it was edited from', async () => {
    const { screen } = await open(row);
    await changeAndSave(row, screen);
    const save = sent();
    if (!sentWhole()) {
      expect(
        row.wholeDocument,
        `${row.name} saves no whole document: drop its \`wholeDocument\``,
      ).toBeUndefined();
      return;
    }
    expect(
      row.wholeDocument,
      `${row.name} replaces a whole playlist, schedule, layout or app content: give its row \`wholeDocument\` (apps/portal/src/draftSaves.test-support.tsx)`,
    ).toBeDefined();
    // The rows' objects all carry the version T of the test support: the one opened or read.
    expect(versionSent(save.args)).toEqual(expect.stringMatching(/^2026-11-14T03:00:00/));
  });

  if (row.wholeDocument === 'reload') {
    it('D24: two saves in a row without a reload: the second names the version the first one’s answer carried', async () => {
      const { screen } = await open(row);
      await changeAndSave(row, screen);
      const [first] = held.all();
      if (first === undefined) throw new Error('no save was sent');
      first.answer({ ...(row.answer(first.args) as object), updatedAt: LATER });
      await expect.poll(() => row.unsaved(screen)).toBe(false);

      await row.changeAgain(screen);
      await expect.poll(() => row.unsaved(screen)).toBe(true);
      await row.saveButton(screen).click();
      await expect.poll(() => held.all().length).toBe(2);
      const second = held.all()[1];
      if (second === undefined) throw new Error('the second save was not sent');
      expect(versionSent(second.args)).toBe(LATER);
      expect(versionSent(second.args)).not.toBe(versionSent(first.args));
    });

    it('D24: after a lost answer, a re-read that brings someone else’s version leaves the next save naming the version that was opened (editedFrom, never base)', async () => {
      const { screen } = await open(row);
      await changeAndSave(row, screen);
      const [first] = held.all();
      if (first === undefined) throw new Error('no save was sent');
      const reads = rereadCount(row);
      savedElsewhere(row);

      first.fail(LOST);
      await expect.poll(() => rereadCount(row)).toBeGreaterThan(reads);
      await rereadAnswered(row);
      // Their version does not carry the person's change: the draft is still unsaved.
      expect(row.unsaved(screen)).toBe(true);

      await row.saveButton(screen).click();
      await expect.poll(() => held.all().length).toBe(2);
      const second = held.all()[1];
      if (second === undefined) throw new Error('the second save was not sent');
      expect(
        versionSent(second.args),
        `${row.name}: the person never saw the version the re-read brought in, so the save must name the one the draft was edited from and answer 409 stale, never replace their change. Give the API client \`editedFrom\` from what \`save\` is handed, never \`base\` (apps/portal/src/hooks/useDraftSave.ts)`,
      ).toBe(versionSent(first.args));
      expect(versionSent(second.args)).not.toBe(LATER);
    });

    it('D24: a 409 stale keeps the draft, says it was saved after the version being edited, and loads the current version only after a confirmation; the next save names it (TST-3)', async () => {
      const { screen } = await open(row);
      const submitted = await changeAndSave(row, screen);
      const reads = rereadCount(row);
      savedElsewhere(row);

      sent().fail(STALE);
      await expect.element(screen.getByText(STALE_TITLE)).toBeVisible();
      expect(screen.getByText(row.failureTitle).query()).toBeNull();
      await expect.element(screen.getByText(/every save is refused until you load/)).toBeVisible();
      expect(row.read(screen)).toBe(submitted);
      expect(row.unsaved(screen)).toBe(true);
      // Nothing is read again by itself: the next save would then name the newer version. No state
      // to wait on (TST-4): the banner above is the answer's whole effect, and a read that came
      // from it would be started in the same turn.
      await settle();
      expect(rereadCount(row)).toBe(reads);

      const load = screen.getByRole('button', { name: 'Load the current version' });
      const dialog = screen.getByTestId('stale-reload-dialog');
      await load.click();
      await screen.getByTestId('stale-reload-dialog-cancel').click();
      await expect.element(dialog).not.toBeVisible();
      expect(row.read(screen)).toBe(submitted);
      expect(rereadCount(row)).toBe(reads);

      await load.click();
      await screen.getByTestId('stale-reload-dialog-confirm').click();
      await expect.poll(() => rereadCount(row)).toBeGreaterThan(reads);
      await expect.poll(() => row.unsaved(screen)).toBe(false);
      // The version saved elsewhere, not the one opened: loading, not discarding.
      expect(row.read(screen)).toBe(row.shownElsewhere ?? THEIRS);
      await expect.element(screen.getByText(STALE_TITLE)).not.toBeInTheDocument();
      expect(held.all()).toHaveLength(1);

      // The reason to load it: the next save names it, and is not refused again.
      await row.changeAgain(screen);
      await expect.poll(() => row.unsaved(screen)).toBe(true);
      await row.saveButton(screen).click();
      await expect.poll(() => held.all().length).toBe(2);
      expect(versionSent(held.all()[1]?.args ?? [])).toBe(LATER);
    });

    it('FE-4: after a 409 stale, discarding the changes loads the current version, and the next save names it', async () => {
      const { screen } = await open(row);
      await changeAndSave(row, screen);
      const reads = rereadCount(row);
      savedElsewhere(row);
      sent().fail(STALE);
      await expect.element(screen.getByText(STALE_TITLE)).toBeVisible();

      if (row.discard === undefined) {
        expect(
          screen.getByRole('button', { name: /^Discard/ }).query(),
          `${row.name} offers a Discard: give its row \`discard\` (apps/portal/src/draftSaves.test-support.tsx), and make it load the current version after a 409 stale`,
        ).toBeNull();
        return;
      }
      await row.discard(screen);
      const loads = `${row.name}: after a 409 stale the version as last saved here is out of date, so Discard must load the current one (form.reloadCurrent), never go back to the outdated one`;
      await expect.poll(() => rereadCount(row), { message: loads }).toBeGreaterThan(reads);
      await expect.poll(() => row.unsaved(screen)).toBe(false);
      expect(row.read(screen), loads).toBe(row.shownElsewhere ?? THEIRS);
      await expect.element(screen.getByText(STALE_TITLE)).not.toBeInTheDocument();

      await row.changeAgain(screen);
      await expect.poll(() => row.unsaved(screen)).toBe(true);
      await row.saveButton(screen).click();
      await expect.poll(() => held.all().length).toBe(2);
      expect(versionSent(held.all()[1]?.args ?? [])).toBe(LATER);
    });
  }

  if (row.wholeDocument === 'again') {
    it('D24: a 409 stale says the playlist changed at the same moment and that adding again is safe, never that it was refused', async () => {
      const { screen } = await open(row);
      await changeAndSave(row, screen);
      sent().fail(STALE);
      await expect
        .element(
          screen.getByText(row.staleTitle ?? 'The playlist changed while the file was being added'),
        )
        .toBeVisible();
      expect(screen.getByText(row.failureTitle).query()).toBeNull();
      expect(screen.getByRole('button', { name: 'Load the current version' }).query()).toBeNull();
      await expect.element(row.saveButton(screen)).not.toHaveAttribute('aria-busy', 'true');
    });
  }

  const patch = row.patch;
  const other = patch?.other;
  if (patch !== undefined && other !== undefined) {
    it('EAX-07, D24: two tabs on one object each save another field, and both changes stay', async () => {
      // The first tab saves its change, and the server answers.
      const first = await open(row, 'first');
      await changeAndSave(row, first.screen);
      const [one] = held.all();
      if (one === undefined) throw new Error('the first tab sent no save');
      one.answer(row.answer(one.args));
      await expect.poll(() => row.unsaved(first.screen)).toBe(false);

      // The second tab shows the object as it was before that save: the server's reads still
      // answer the old object, as a tab opened earlier would hold it. (Opened only now, since
      // two modal dialogs cannot both take input.) It saves another field.
      const second = await open(row, 'second');
      await other.change(second.screen);
      await expect.poll(() => row.unsaved(second.screen)).toBe(true);
      await row.saveButton(second.screen).click();
      await expect.poll(() => held.all().length).toBe(2);
      const two = held.all()[1];
      if (two === undefined) throw new Error('the second tab sent no save');

      // The server keeps a key it is not sent: after both saves, each change is still there. A
      // tab that sent its whole object would have put back the first change's old value.
      const stored = { ...bodyOf(one.args, 1), ...bodyOf(two.args, 1) };
      for (const key of patch.sends) {
        expect(stored[key], `${key}, saved by the first tab`).toEqual(bodyOf(one.args, 1)[key]);
      }
      for (const key of other.sends) {
        expect(stored[key], `${key}, saved by the second tab`).toEqual(bodyOf(two.args, 1)[key]);
      }
      expect(keysOf(one.args)).toEqual([...patch.sends].sort());
      expect(keysOf(two.args)).toEqual([...other.sends].sort());
    });
  }

  it('FCX-03: takes no input while its save is pending, also once it has come back', async () => {
    const { screen, router } = await open(row);
    const submitted = await changeAndSave(row, screen);

    await tryToChange(row, screen);
    expect(row.read(screen)).toBe(submitted);

    if (row.awayAndBack !== undefined) {
      // Away and back while the save is pending: the form is still the one that is saving.
      await row.awayAndBack(screen, router);
      await expect.element(row.field(screen)).toBeVisible();
      expect(row.read(screen)).toBe(submitted);
      await expect.element(row.saveButton(screen)).toHaveAttribute('aria-busy', 'true');
      await tryToChange(row, screen);
      expect(row.read(screen)).toBe(submitted);
    }
    // Nothing that was tried sent a second save.
    expect(held.all()).toHaveLength(1);
  });

  it('FCX-03: while its save is pending, every control of the form shows that it takes no input', async () => {
    const { screen, router } = await open(row);
    await changeAndSave(row, screen);
    const message = `${row.name}: these controls of the form still look usable while its save is pending, and every input to them is dropped. Give each one \`form.locked\` of the hook's result (\`disabled\`, \`readOnly\` or \`aria-disabled\`, and \`draggable={!form.locked}\`; a pointer drag surface, one with \`touch-action: none\`, is not rendered while \`form.locked\`), or, for a control that changes no draft (a search, a filter), name it in the row's \`freeWhilePending\` (apps/portal/src/draftSaves.test-support.tsx)`;
    expect(openControls(row, screen), message).toEqual([]);
    if (row.awayAndBack !== undefined) {
      await row.awayAndBack(screen, router);
      await expect.element(row.field(screen)).toBeVisible();
      expect(openControls(row, screen), message).toEqual([]);
    }
  });

  it('FCX-03: the answer settles the draft that was sent, and leaving no longer asks', async () => {
    const { screen, router } = await open(row);
    const submitted = await changeAndSave(row, screen);

    const save = sent();
    save.answer(row.answer(save.args));
    await expect.poll(() => row.unsaved(screen)).toBe(false);
    if (row.settled !== undefined) await row.settled(screen);
    // Where the form is still shown, it shows what was saved, and is no longer busy.
    if (row.field(screen).query() !== null) {
      expect(row.read(screen)).toBe(row.shownAfterSave?.(submitted) ?? submitted);
    }
    expect(held.all()).toHaveLength(1);

    await leavePage(row, screen, router);
    if (row.leavesUnsaved === true) {
      // The answer went into another form of the page: leaving asks about that one, not this.
      await expect.element(leaveDialog(screen).getByText(/are not saved/)).toBeVisible();
      await leaveDialog(screen).getByRole('button', { name: 'Leave and discard changes' }).click();
    }
    await expect.element(screen.getByText('Somewhere else')).toBeVisible();
    await expect.element(leaveDialog(screen)).not.toBeInTheDocument();
  });

  it('FCX-04: a failed save keeps the draft, says so, and keeps the leave protection', async () => {
    const { screen, router } = await open(row);
    const submitted = await changeAndSave(row, screen);

    sent().fail(
      new ApiRequestError({
        status: 409,
        code: 'conflict',
        message: 'Refused for the test.',
        fromApi: true,
      }),
    );
    await expect.element(screen.getByText(row.failureTitle)).toBeVisible();
    // A 409 `conflict` with any other sentence is never called the web page switch going off
    // (the web page dialogs' own notice is for the API's switched-off sentence only, below).
    expect(screen.getByTestId('web-pages-off-now').query()).toBeNull();
    expect(row.read(screen)).toBe(row.afterFailure?.(submitted) ?? submitted);
    expect(row.unsaved(screen)).toBe(true);
    await expect.element(row.saveButton(screen)).not.toHaveAttribute('aria-busy', 'true');

    await leavePage(row, screen, router);
    if (row.guard === 'pending') {
      // A choice that costs nothing to make again: once its save has answered, leaving is free.
      await expect.element(screen.getByText('Somewhere else')).toBeVisible();
      return;
    }
    await expect.element(leaveDialog(screen)).toBeVisible();
    await expect.element(leaveDialog(screen).getByText(/are not saved/)).toBeVisible();
    await leaveDialog(screen).getByRole('button', { name: 'Stay on this page' }).click();
    await expect.element(leaveDialog(screen)).not.toBeVisible();
    expect(router.state.location.pathname).not.toBe('/elsewhere');
    expect(row.read(screen)).toBe(submitted);
  });

  it.each([
    [
      'a network error',
      new ApiRequestError({
        status: 0,
        code: 'network_error',
        message: 'The server could not be reached.',
        fromApi: false,
      }),
    ],
    [
      '500 commit_outcome_unknown',
      new ApiRequestError({
        status: 500,
        code: 'commit_outcome_unknown',
        message:
          'The change may have been saved, but the server could not confirm it. Reload to check before you try again.',
        fromApi: true,
      }),
    ],
  ])(
    'SCR-11: after %s it says the save could not be confirmed, never that it failed, and reads the page again',
    async (_lost, error) => {
      const { screen } = await open(row);
      await changeAndSave(row, screen);
      const reads = rereadCount(row);

      sent().fail(error);
      await expect.element(screen.getByText(/could not be confirmed/).first(), {}).toBeVisible();
      expect(
        screen.getByText(row.failureTitle).query(),
        `${row.name}: a save whose answer was lost may have been carried out, so it is never shown as refused ("${row.failureTitle}"). Give \`form.failure\` to <WriteErrorNotice> (apps/portal/src/ui/WriteErrorNotice.tsx)`,
      ).toBeNull();
      if (row.rereads !== null) {
        await expect
          .poll(() => rereadCount(row), {
            message: `${row.name}: after a lost answer the page must read again what the server holds: give useDraftSave a \`reread\` that does`,
          })
          .toBeGreaterThan(reads);
      }
      // Wait for the re-read to answer and the page to draw it (TST-4), the last thing a lost
      // answer sets going; only a form with no endpoint to read has nothing to wait for.
      if (row.rereads !== null && typeof row.rereads !== 'string') await rereadAnswered(row);
      else await settle();
      // Nothing was sent again by itself: a write without an Idempotency-Key could run twice.
      expect(held.all()).toHaveLength(1);
      await expect.element(row.saveButton(screen)).not.toHaveAttribute('aria-busy', 'true');
    },
  );

  // A dialog on a page with no EditorPage holds no navigation of the router (one blocker per
  // router, scripts/lib/draft-save-map.ts, Dialogs a): the next case is what holds its save.
  if (row.pageGuard !== false) {
    it('FCX-04: leaving while its save is pending asks first', async () => {
      const { screen, router } = await open(row);
      const submitted = await changeAndSave(row, screen);

      await leavePage(row, screen, router);
      await expect.element(leaveDialog(screen)).toBeVisible();
      await expect.element(leaveDialog(screen).getByText(/still being saved/)).toBeVisible();
      await leaveDialog(screen).getByRole('button', { name: 'Stay on this page' }).click();
      await expect.element(leaveDialog(screen)).not.toBeVisible();
      expect(router.state.location.pathname).not.toBe('/elsewhere');
      expect(row.read(screen)).toBe(submitted);
      await expect.element(row.saveButton(screen)).toHaveAttribute('aria-busy', 'true');
    });
  }

  it('FCX-04: while its save is pending a reload asks first, and a dialog it is saved from stays open', async () => {
    const { screen } = await open(row);
    const submitted = await changeAndSave(row, screen);

    const reload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(reload);
    expect(
      reload.defaultPrevented,
      `${row.name}: a reload while the save is pending must ask first: give the form to <EditorPage drafts> or <Dialog drafts>`,
    ).toBe(true);

    const dialog = row.saveButton(screen).element().closest('dialog');
    if (dialog === null) {
      // Only a dialog's own `drafts` hold its save, so a form on a page must have its EditorPage.
      expect(
        row.pageGuard,
        `${row.name}: \`pageGuard: false\` is only for a form saved from a <Dialog drafts>; this one is saved on the page, so give its form to <EditorPage drafts={[form]}> and drop \`pageGuard\``,
      ).not.toBe(false);
      return;
    }
    const message = `${row.name}: the dialog it is saved from must not be dismissed while the save is pending: give the form to <Dialog drafts={[form]}> (or the picker's \`drafts\`) instead of a hand-set \`busy\``;
    const close = dialog.querySelector('.tx-dialog__header button');
    expect(close?.matches(':disabled'), message).toBe(true);
    dialog.focus();
    // More than once: Chromium closes the element itself on a second Escape (ModalSurface).
    for (let press = 0; press < 3; press += 1) {
      await userEvent.type(dialog, '{Escape}', { skipClick: true });
      // No state to wait on (TST-4): a refused Escape leaves the dialog as it was, and Chromium's
      // close happens in a task after the key.
      await settle();
      expect(dialog.open, message).toBe(true);
    }
    await expect.element(row.saveButton(screen)).toHaveAttribute('aria-busy', 'true');
    expect(row.read(screen)).toBe(submitted);
  });

  it('an answer that arrives after the page was left changes nothing on it, and still refreshes the push plan', async () => {
    const { screen, router } = await open(row);
    await changeAndSave(row, screen);

    await leavePage(row, screen, router);
    if (row.pageGuard !== false) {
      await leaveDialog(screen).getByRole('button', { name: 'Leave and discard changes' }).click();
    }
    await expect.element(screen.getByText('Somewhere else')).toBeVisible();
    refreshPush.mockClear();

    const save = sent();
    save.answer(row.answer(save.args));
    // The answer's one effect that is seen is the push plan's refresh: wait for it where the row
    // has one (TST-4). A row with none has no state to wait on, and takes two turns.
    if (row.refreshesPush) await expect.poll(() => refreshPush.mock.calls.length).toBe(1);
    await settle();
    if (!row.refreshesPush) await settle();
    // No toast and no way back to the page: the page's part of the answer was dropped.
    expect(toasts(screen)).toBe('');
    await expect.element(screen.getByText('Somewhere else')).toBeVisible();
    // The server did change, so what the whole app holds about it is read again.
    expect(refreshPush).toHaveBeenCalledTimes(row.refreshesPush ? 1 : 0);
  });
});

describe.each(UNTOUCHED_CHECK_CASES)('$row.name, on Save', ({ row, moved, change, sends }) => {
  it('BEH-1: a field that moved under the draft is neither checked nor sent; the change the person made is', async () => {
    const { screen } = await open(row);
    await change(screen);
    await expect.poll(() => row.unsaved(screen)).toBe(true);
    await row.saveButton(screen).click();
    await expect.poll(() => held.all().length).toBe(1);
    const reads = rereadCount(row);
    // Someone else shortened the name meanwhile; the re-read after the lost answer brings it.
    moved();
    sent().fail(LOST);
    await expect.poll(() => rereadCount(row)).toBeGreaterThan(reads);
    await rereadAnswered(row);
    expect(row.unsaved(screen)).toBe(true);

    await row.saveButton(screen).click();
    await expect
      .poll(() => held.all().length, {
        message: `${row.name}: the name the person did not touch was checked against the item as stored now, and refused. Check the draft on Save against \`form.editedFrom()\`, the version \`save\` is handed (apps/portal/src/hooks/useDraftSave.ts), and decide only "nothing to send" against \`saved\``,
      })
      .toBe(2);
    expect(keysOf(held.all()[1]?.args ?? [])).toEqual([...sends].sort());
  });
});

/** The rows of the web page dialogs (CMS-18), whose 409 `conflict` has a notice of its own. */
const WEB_PAGE_ROWS = ROWS.filter(({ file }) => file.startsWith('features/webPages/'));

describe.each(WEB_PAGE_ROWS)('$row.name ($file), refused with 409 conflict', ({ row }) => {
  it('names the API’s switched-off sentence plainly and keeps the draft', async () => {
    expect(WEB_PAGE_ROWS.length).toBe(2);
    const { screen } = await open(row);
    const submitted = await changeAndSave(row, screen);
    sent().fail(
      new ApiRequestError({
        status: 409,
        code: 'conflict',
        message: WEB_PAGES_OFF,
        fromApi: true,
      }),
    );
    await expect.element(screen.getByText(row.failureTitle)).toBeVisible();
    await expect
      .element(screen.getByTestId('web-pages-off-now'))
      .toHaveTextContent(WEB_PAGES_OFF_NOW);
    expect(row.read(screen)).toBe(row.afterFailure?.(submitted) ?? submitted);
  });

  it('shows a conflict with any other sentence as the standard notice, in the server’s words', async () => {
    const { screen } = await open(row);
    await changeAndSave(row, screen);
    sent().fail(
      new ApiRequestError({
        status: 409,
        code: 'conflict',
        message: 'Refused for the test.',
        fromApi: true,
      }),
    );
    await expect.element(screen.getByText(row.failureTitle)).toBeVisible();
    await expect.element(screen.getByText('Refused for the test.', { exact: false })).toBeVisible();
    expect(screen.getByTestId('web-pages-off-now').query()).toBeNull();
  });
});
