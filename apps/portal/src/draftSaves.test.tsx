/**
 * The held-save test of every form that saves through `useDraftSave` (adoption plan step 41;
 * FCX-03 and FCX-04 of docs/reviews/2026-11-17-frontend-round-2). Each row of DRAFT_SAVE_CASES
 * (draftSaves.test-support.tsx) is driven through its real page, inside the real `EditorPage`,
 * with the save held until the test answers it:
 *   - the form takes no input while its save is pending, also after its tab or step came back;
 *   - the answer settles the draft that was sent, and leaving no longer asks;
 *   - a failed save keeps the draft, says so, and leaving still asks;
 *   - leaving while the save is pending asks first;
 *   - an answer that arrives after the page was left changes nothing on the page, and still
 *     refreshes what the whole app holds (the push plan).
 * What a person cannot do, changing the draft while its save is pending, is tested on the hook
 * (hooks/useDraftSave.test.tsx) and on its store (lib/draftSave.test.ts).
 *
 * Which forms exist is not written down here: the files of apps/portal/src that call
 * `useDraftSave` are read, and a call with no row fails the coverage tests below.
 */
import { Link, Outlet, createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, type RenderResult } from 'vitest-browser-react';
import { ApiRequestError } from './api/client.ts';
import { DRAFT_SAVE_CASES, type DraftSaveCase } from './draftSaves.test-support.tsx';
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
const HOOK_CALL = /\buseDraftSave\(/g;
const NAMED_HOOK_CALL = /\bconst (\w+) = useDraftSave\(/g;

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

async function open(row: DraftSaveCase) {
  held = heldReads<unknown>();
  row.serve(held);
  const router = createMemoryRouter(
    [
      {
        element: <Around />,
        children: [
          { path: row.path, element: row.element() },
          { path: '/elsewhere', element: <p>Somewhere else</p> },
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

/** True when the control shows, the way a person can tell, that it takes no input now. */
function showsLocked(control: Element): boolean {
  // Something that can still be dragged still changes the draft when it is dropped.
  if (control instanceof HTMLElement && control.draggable) return false;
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
 * outside any `formRoot`).
 */
function openControls(row: DraftSaveCase, screen: RenderResult): string[] {
  const free = row.freeWhilePending ?? [];
  const actions = screen.container.querySelectorAll('.tx-page-header__actions');
  return [row.formRoot(screen).element(), ...actions]
    .flatMap((root) => [...root.querySelectorAll(CONTROLS)])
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

const ROWS = Object.entries(DRAFT_SAVE_CASES).flatMap(([file, rows]) =>
  rows.map((row) => ({ file, row })),
);

afterEach(async () => {
  // Nothing of one page stays for the next: a toast, a dialog or a save still on its way.
  await cleanup();
  vi.resetAllMocks();
});

describe('every form that saves through useDraftSave has a row (step 41)', () => {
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

  it('names every row once', () => {
    const names = ROWS.map(({ row }) => row.name);
    expect(names.length).toBe(new Set(names).size);
  });
});

describe.each(ROWS)('$row.name ($file)', ({ row }) => {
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
    const message = `${row.name}: these controls of the form still look usable while its save is pending, and every input to them is dropped. Give each one \`form.locked\` of the hook's result (\`disabled\`, \`readOnly\` or \`aria-disabled\`, and \`draggable={!form.locked}\`), or, for a control that changes no draft (a search, a filter), name it in the row's \`freeWhilePending\` (apps/portal/src/draftSaves.test-support.tsx)`;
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
    expect(row.read(screen)).toBe(submitted);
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

  it('an answer that arrives after the page was left changes nothing on it, and still refreshes the push plan', async () => {
    const { screen, router } = await open(row);
    await changeAndSave(row, screen);

    await leavePage(row, screen, router);
    await leaveDialog(screen).getByRole('button', { name: 'Leave and discard changes' }).click();
    await expect.element(screen.getByText('Somewhere else')).toBeVisible();
    refreshPush.mockClear();

    const save = sent();
    save.answer(row.answer(save.args));
    await settle();
    await settle();
    // No toast and no way back to the page: the page's part of the answer was dropped.
    expect(toasts(screen)).toBe('');
    await expect.element(screen.getByText('Somewhere else')).toBeVisible();
    // The server did change, so what the whole app holds about it is read again.
    expect(refreshPush).toHaveBeenCalledTimes(row.refreshesPush ? 1 : 0);
  });
});
