/**
 * The Directory block of the app editor (CMS-142 slice 6d; docs/portal-v2/directory-app-plan.md
 * sections 3, 5 and Q4 a, Q9 a): its settings and colours, the sort on save, errors on cells and
 * rows, paste and CSV import with their summary and Undo, the preview's pages and notes, and the
 * printed checking list.
 */
import type { AppDto, AppPatch, DirectorySettings, Role } from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent, type Locator } from 'vitest/browser';
import { render, type RenderResult } from 'vitest-browser-react';
import { ApiRequestError } from '../../api/client.ts';
import { app } from '../../lib/mediaLibrary.test-support.ts';
import { WithSession } from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import { AppEditor } from './AppEditor.tsx';
import { CARLOW_HOUSE, LONG_LIST } from './directoryFixtures.ts';

const { listDisplays, getApp, patchApp } = vi.hoisted(() => ({
  listDisplays: vi.fn<() => Promise<[]>>(),
  getApp: vi.fn<(id: string) => Promise<AppDto>>(),
  patchApp: vi.fn<(from: AppDto, patch: Partial<AppPatch>) => Promise<AppDto>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { listDisplays, getApp, patchApp } }));
// The page frame needs the whole shell (the leave guard, the account menu); the test reads the body.
vi.mock('../../shell/EditorPage.tsx', () => ({
  EditorPage: (props: { readonly actions?: ReactNode; readonly children: ReactNode }) => (
    <main>
      {props.actions}
      {props.children}
    </main>
  ),
}));
vi.mock('../push/PushContext.tsx', () => ({ usePush: () => ({ refresh: vi.fn() }) }));

/** Two tenants in manual order, so nothing moves unless a test sorts. */
const SMALL: DirectorySettings = {
  ...CARLOW_HOUSE,
  sort: 'manual',
  rows: [
    ['1', 'Acme Legal'],
    ['2', 'Birch Dental'],
  ],
};

function directory(settings: DirectorySettings): AppDto {
  return app(1, { name: 'Lobby directory', content: { type: 'directory', settings } });
}

async function open(settings: DirectorySettings, role: Role = 'editor') {
  const initial = directory(settings);
  listDisplays.mockResolvedValue([]);
  getApp.mockResolvedValue(initial);
  patchApp.mockImplementation((_from, patch) => Promise.resolve({ ...initial, ...patch }));
  return render(
    <WithSession role={role}>
      <ToastProvider>
        <MemoryRouter>
          <AppEditor initial={initial} />
        </MemoryRouter>
      </ToastProvider>
    </WithSession>,
  );
}

const cell = (screen: RenderResult, row: number, column: number) =>
  screen.getByTestId(`directory-row-${String(row)}-cell-${String(column)}`);
const value = (locator: Locator) => (locator.element() as HTMLInputElement).value;
const names = (screen: RenderResult, count: number) =>
  Array.from({ length: count }, (_, row) => value(cell(screen, row, 1)));

/** The settings the one save sent. */
function sentSettings(): DirectorySettings {
  const content = patchApp.mock.calls[0]?.[1].content;
  if (content?.type !== 'directory') throw new Error('no directory was sent');
  return content.settings;
}

/** Text pasted into a cell, as a spreadsheet puts it on the clipboard. */
function paste(target: Locator, text: string) {
  const data = new DataTransfer();
  data.setData('text/plain', text);
  target
    .element()
    .dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
}

/** A file chosen in Import CSV's file picker. */
function choose(screen: RenderResult, file: File) {
  const input = screen.getByTestId('directory-import-file').element() as HTMLInputElement;
  const files = new DataTransfer();
  files.items.add(file);
  input.files = files.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

afterEach(() => {
  vi.resetAllMocks();
});

describe('the Directory block of the app editor', () => {
  it('saves the title, row slots, text size and seconds per page', async () => {
    const screen = await open(SMALL);
    await screen.getByTestId('app-editor-title').fill('CARLOW HOUSE');
    await screen.getByTestId('app-editor-rowSlots').selectOptions('20');
    await screen.getByRole('radio', { name: 'Large' }).click();
    await screen.getByTestId('app-editor-pageSeconds').selectOptions('20');
    await screen.getByTestId('app-editor-save').click();

    await expect.poll(() => patchApp.mock.calls.length).toBe(1);
    expect(sentSettings()).toMatchObject({
      title: 'CARLOW HOUSE',
      rowSlots: 20,
      textSize: 'large',
      pageSeconds: 20,
    });
  });

  it('D24: rows someone else saved meanwhile: the save is refused, and loading the current version takes the Undo of a deleted row with the draft', async () => {
    const screen = await open(SMALL);
    const theirs = directory({ ...SMALL, rows: [...SMALL.rows, ['3', 'Saved by a colleague']] });
    getApp.mockResolvedValue({ ...theirs, updatedAt: '2026-12-24T01:02:03.456Z' });
    patchApp.mockRejectedValue(
      new ApiRequestError({ status: 409, code: 'stale', message: 'Saved after.', fromApi: true }),
    );
    await screen.getByTestId('directory-row-0-delete').click();
    await expect.element(screen.getByRole('button', { name: 'Undo' })).toBeVisible();
    await screen.getByTestId('app-editor-save').click();
    await expect
      .element(screen.getByText('This app was saved after the version you are editing'))
      .toBeVisible();
    expect(names(screen, 1)).toEqual(['Birch Dental']);

    await screen.getByRole('button', { name: 'Load the current version' }).click();
    await screen.getByTestId('stale-reload-dialog-confirm').click();
    await expect.element(cell(screen, 2, 1)).toBeVisible();
    expect(names(screen, 3)).toEqual(['Acme Legal', 'Birch Dental', 'Saved by a colleague']);
    // It would put a second "Acme Legal" into the version just loaded.
    await expect.element(screen.getByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });

  it('Q4 a: sorts the rows on save when a sort is chosen', async () => {
    const screen = await open({
      ...SMALL,
      sort: 'a-z',
      rows: [
        ['2', 'Zeta Labs'],
        ['1', 'Acme Legal'],
      ],
    });
    await screen.getByTestId('app-editor-title').fill('Lobby');
    await screen.getByTestId('app-editor-save').click();

    await expect.poll(() => patchApp.mock.calls.length).toBe(1);
    expect(sentSettings().rows).toEqual([
      ['1', 'Acme Legal'],
      ['2', 'Zeta Labs'],
    ]);
    expect(names(screen, 2)).toEqual(['Acme Legal', 'Zeta Labs']);
  });

  it("files the server's errors on the cell and on the row, and an edit clears its row's", async () => {
    const screen = await open(SMALL);
    patchApp.mockRejectedValue(
      new ApiRequestError({
        status: 400,
        code: 'validation_failed',
        message: 'The request is not valid.',
        fromApi: true,
        details: [
          { path: 'content.settings.rows.1.1', message: 'too long' },
          { path: 'content.settings.rows.0', message: 'each row needs 2 cells' },
        ],
      }),
    );
    await screen.getByTestId('app-editor-title').fill('Lobby');
    await screen.getByTestId('app-editor-save').click();

    const summary = screen.getByTestId('app-editor-error-summary');
    await expect.element(summary).toMatchTextContent('Row 1: The server refused this value');
    await expect.element(summary).toMatchTextContent('Row 2, column 2: The server refused');
    await expect.element(cell(screen, 1, 1)).toHaveAttribute('aria-invalid', 'true');
    await expect
      .element(cell(screen, 1, 1))
      .toHaveAccessibleDescription('The server refused this value: too long');
    await expect
      .element(cell(screen, 0, 0))
      .toHaveAccessibleDescription('The server refused this value: each row needs 2 cells');
    // Not the form as a whole.
    expect(summary.element().textContent).not.toContain('App:');

    await screen.getByRole('link', { name: 'Row 2, column 2' }).click();
    await expect.element(cell(screen, 1, 1)).toHaveFocus();
    await userEvent.type(cell(screen, 1, 1), ' Co');
    await expect.element(cell(screen, 1, 1)).not.toHaveAttribute('aria-invalid');
    await expect.element(cell(screen, 0, 0)).toHaveAttribute('aria-invalid', 'true');
  });

  it("files the editor's own check on the cell it is about", async () => {
    const screen = await open(SMALL);
    paste(cell(screen, 0, 0), `9\t${'W'.repeat(81)}\n`);
    await screen.getByTestId('directory-import-dialog-confirm').click();
    await screen.getByTestId('app-editor-save').click();

    await expect
      .element(cell(screen, 0, 1))
      .toHaveAccessibleDescription('Use at most 80 characters.');
    await expect
      .element(screen.getByTestId('app-editor-error-summary'))
      .toMatchTextContent('Row 1, column 2: Use at most 80 characters.');
    expect(patchApp).not.toHaveBeenCalled();
  });

  it('says an imported header is too long, and files it on that header on save', async () => {
    const screen = await open(SMALL);
    choose(screen, new File([`Level,${'H'.repeat(41)}\n5,Zeta Labs\n`], 'tenants.csv'));
    await screen.getByTestId('directory-import-headers').click();
    await expect
      .element(screen.getByTestId('directory-import-dialog'))
      .toMatchTextContent('1 header is over 40 characters: shorten it before saving.');
    await screen.getByTestId('directory-import-dialog-confirm').click();
    await screen.getByTestId('app-editor-save').click();

    const header = screen.getByTestId('directory-column-1-header');
    await expect.element(header).toHaveAccessibleDescription('Use at most 40 characters.');
    await expect
      .element(screen.getByTestId('app-editor-error-summary'))
      .toMatchTextContent('Column 2 header: Use at most 40 characters.');
    await expect.element(screen.getByTestId('directory-error-columns')).not.toBeInTheDocument();
    expect(patchApp).not.toHaveBeenCalled();

    await screen.getByRole('link', { name: 'Column 2 header' }).click();
    await expect.element(header).toHaveFocus();
    await header.fill('Tenant');
    await expect.element(header).not.toHaveAttribute('aria-invalid');
  });

  it('plan 5.3: a paste of rows says what it changes first, keeps the rows it leaves, and can be undone', async () => {
    const screen = await open(SMALL);
    const rowId = (row: number) =>
      screen
        .getByTestId(`directory-row-${String(row)}`)
        .element()
        .getAttribute('data-row-id');
    const untouched = rowId(0);
    const replaced = rowId(1);
    await cell(screen, 1, 0).click();
    paste(cell(screen, 1, 0), '3\tCedar Cafe\r\n4\tDelta Design\r\n');

    const dialog = screen.getByTestId('directory-import-dialog');
    await expect.element(dialog).toMatchTextContent('Apply the pasted rows?');
    await expect.element(dialog).toMatchTextContent('This adds 1 row and replaces 1 row.');
    // Nothing changes before Apply.
    expect(names(screen, 2)).toEqual(['Acme Legal', 'Birch Dental']);
    await screen.getByTestId('directory-import-dialog-confirm').click();

    await expect.element(cell(screen, 2, 1)).toHaveValue('Delta Design');
    expect(names(screen, 3)).toEqual(['Acme Legal', 'Cedar Cafe', 'Delta Design']);
    // The rows keep their ids, so the cell pasted into is still there and has focus back.
    expect([rowId(0), rowId(1)]).toEqual([untouched, replaced]);
    await expect.element(cell(screen, 1, 0)).toHaveFocus();
    const toasts = screen.getByRole('region', { name: 'Notifications' });
    await expect
      .element(toasts.getByText(/^Pasted rows applied\. This adds 1 row and replaces 1 row\./u))
      .toBeVisible();

    await toasts.getByRole('button', { name: 'Undo' }).click();
    await expect.element(screen.getByTestId('directory-row-2')).not.toBeInTheDocument();
    expect(names(screen, 2)).toEqual(['Acme Legal', 'Birch Dental']);
  });

  it('a paste of one line is typed into the cell, and a cancelled paste changes nothing', async () => {
    const screen = await open(SMALL);
    const dialog = screen.getByTestId('directory-import-dialog');
    paste(cell(screen, 0, 1), 'Acme');
    await expect.element(dialog).not.toBeVisible();
    // Excel ends a one-cell copy with a line break.
    paste(cell(screen, 0, 1), 'Acme\r\n');
    await expect.element(dialog).not.toBeVisible();

    paste(cell(screen, 0, 1), 'A\nB\nC');
    await expect.element(dialog).toBeVisible();
    await screen.getByTestId('directory-import-dialog-cancel').click();
    await expect.element(dialog).not.toBeVisible();
    expect(names(screen, 2)).toEqual(['Acme Legal', 'Birch Dental']);
    expect(screen.getByTestId('directory-row-2').query()).toBeNull();
  });

  it('withdraws Undo when the table changes again, also by its sort or columns', async () => {
    const screen = await open(SMALL);
    paste(cell(screen, 0, 0), '3\tCedar Cafe\n4\tDelta Design');
    await screen.getByTestId('directory-import-dialog-confirm').click();
    const undo = screen
      .getByRole('region', { name: 'Notifications' })
      .getByRole('button', { name: 'Undo' });
    await expect.element(undo).toBeVisible();
    await screen.getByRole('radio', { name: 'A to Z' }).click();
    await expect.element(undo).not.toBeInTheDocument();

    paste(cell(screen, 0, 0), '5\tEcho Media\n6\tFern Physio');
    await screen.getByTestId('directory-import-dialog-confirm').click();
    await expect.element(undo).toBeVisible();
    await screen.getByTestId('directory-column-0-header').fill('Level');
    await expect.element(undo).not.toBeInTheDocument();
  });

  it('keeps Apply from applying, and says why, when the file leaves no rows', async () => {
    const screen = await open(SMALL);
    choose(screen, new File(['Level,Tenant\n'], 'headers.csv'));
    const dialog = screen.getByTestId('directory-import-dialog');
    await expect.element(dialog).toMatchTextContent('This replaces 1 row.');
    await screen.getByTestId('directory-import-headers').click();

    const apply = screen.getByTestId('directory-import-dialog-confirm');
    await expect.element(apply).toHaveAttribute('aria-disabled', 'true');
    await expect.element(apply).toHaveAccessibleDescription('There are no rows to add.');
    // A press the browser lets through still applies nothing.
    (apply.element() as HTMLElement).click();
    await expect.element(dialog).toBeVisible();
    expect(names(screen, 2)).toEqual(['Acme Legal', 'Birch Dental']);
  });

  it('imports a CSV file from the first cell, with its first row as the headers when ticked', async () => {
    const screen = await open({ ...SMALL, rows: [...SMALL.rows, ['3', 'Cedar Cafe']] });
    choose(screen, new File(['Level,Tenant\n5,Zeta Labs\n6,"Young, Yew & Co"\n'], 'tenants.csv'));

    const dialog = screen.getByTestId('directory-import-dialog');
    await expect.element(dialog).toMatchTextContent('Import tenants.csv?');
    await expect.element(dialog).toMatchTextContent('This replaces 3 rows.');
    await screen.getByTestId('directory-import-headers').click();
    await expect.element(dialog).toMatchTextContent('This replaces 2 rows.');
    await expect.element(dialog).toMatchTextContent('The row after them stays as it is.');
    await screen.getByTestId('directory-import-dialog-confirm').click();

    await expect.element(cell(screen, 1, 1)).toHaveValue('Young, Yew & Co');
    expect(names(screen, 3)).toEqual(['Zeta Labs', 'Young, Yew & Co', 'Cedar Cafe']);
    await expect.element(screen.getByTestId('directory-column-0-header')).toHaveValue('Level');
    await expect.element(screen.getByTestId('directory-column-1-header')).toHaveValue('Tenant');
  });

  it('warns about each colour pair that is hard to read, the title only with a title', async () => {
    const screen = await open({
      ...SMALL,
      title: 'Lobby',
      textColour: '#ffffff',
      backgroundColour: '#000000',
      rowStripeColour: '#eeeeee',
      titleTextColour: '#777777',
      titleBarColour: '#ffffff',
      headerTextColour: '#333333',
      headerRowColour: '#333333',
    });
    expect(screen.getByTestId('app-editor-contrast').query()).toBeNull();
    await expect
      .element(screen.getByTestId('app-editor-contrast-title'))
      .toMatchTextContent('The title text and title bar colours are hard to tell apart (4.4:1).');
    await expect
      .element(screen.getByTestId('app-editor-contrast-header'))
      .toMatchTextContent('The header text and header row colours are hard to tell apart (1.0:1).');
    await expect
      .element(screen.getByTestId('app-editor-contrast-stripe'))
      .toMatchTextContent('The text and row stripe colours are hard to tell apart');
    // Seven colours.
    expect(screen.container.querySelectorAll('input[type="color"]')).toHaveLength(7);

    await screen.getByTestId('app-editor-title').fill('');
    await expect.element(screen.getByTestId('app-editor-contrast-title')).not.toBeInTheDocument();
  });

  it('gives one note when the stripe is the background colour', async () => {
    const screen = await open({
      ...SMALL,
      textColour: '#777777',
      backgroundColour: '#ffffff',
      rowStripeColour: '#ffffff',
    });
    await expect.element(screen.getByTestId('app-editor-contrast')).toBeVisible();
    expect(screen.getByTestId('app-editor-contrast-stripe').query()).toBeNull();
  });

  it('pages the preview with Previous and Next, keeps the page through a redraw, and says the time', async () => {
    const screen = await open(LONG_LIST);
    await screen.getByTestId('app-editor-preview-shape').selectOptions('portrait');
    const page = screen.getByTestId('app-editor-page');
    await expect.element(page).toMatchTextContent(/^Page 1 of \d+$/u);
    const count = Number(/of (\d+)/u.exec(page.element().textContent)?.[1]);
    expect(count).toBeGreaterThan(1);
    await expect
      .element(screen.getByTestId('app-editor-time-hint'))
      .toMatchTextContent(
        `On Portrait 1080 × 1920: ${String(count)} pages, ${String(count * 10)} seconds.`,
      );
    const previous = screen.getByTestId('app-editor-page-previous');
    await expect.element(previous).toHaveAttribute('aria-disabled', 'true');

    const marker = () =>
      screen.getByTestId('app-preview').element().querySelector('[data-part="marker"]')
        ?.textContent;
    await screen.getByTestId('app-editor-page-next').click();
    await expect.element(page).toHaveTextContent(`Page 2 of ${String(count)}`);
    await expect.poll(marker).toBe(`2 / ${String(count)}`);

    // A change draws the app afresh; the page chosen stays.
    await screen.getByTestId('app-editor-title').fill('MERIDIAN TOWER NORTH');
    await expect.poll(marker).toBe(`2 / ${String(count)}`);
    await previous.click();
    await expect.poll(marker).toBe(`1 / ${String(count)}`);
  });

  it('lists the names drawn smaller or cut on the chosen shape', async () => {
    const long = 'Wollongong Wide Widget Wholesalers and Warehousing Worldwide Pty Ltd';
    const screen = await open({
      ...SMALL,
      textSize: 'large',
      rows: [...SMALL.rows, ['3', long]],
    });
    await screen.getByTestId('app-editor-preview-shape').selectOptions('portrait');
    const note = screen.getByTestId('app-editor-fit-note');
    await expect
      .element(note)
      .toMatchTextContent(
        /^On Portrait 1080 × 1920, 1 name is (drawn smaller to fit|cut short): /u,
      );
    await expect.element(note).toMatchTextContent(long);
    expect(note.element().textContent).not.toContain('Acme Legal');
  });

  it('Q9 a: prints the rows as a plain list, in their sorted order with arrows in words', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const screen = await open({
      ...SMALL,
      title: 'Lobby',
      sort: 'a-z',
      columns: [{ kind: 'arrow', header: '' }, ...SMALL.columns],
      rows: [
        ['up-left', '2', 'Zeta Labs'],
        ['right', '1', 'Acme Legal'],
      ],
    });
    await screen.getByTestId('directory-print').click();

    expect(print).toHaveBeenCalledOnce();
    const sheet = document.querySelector('[data-testid="directory-print-sheet"]');
    expect(sheet?.parentElement).toBe(document.body);
    expect(sheet?.querySelector('h1')?.textContent).toBe('Lobby');
    expect(
      [...(sheet?.querySelectorAll('tbody tr') ?? [])].map((row) =>
        [...row.children].map((c) => c.textContent),
      ),
    ).toEqual([
      ['Right', '1', 'Acme Legal'],
      ['Up and left', '2', 'Zeta Labs'],
    ]);

    window.dispatchEvent(new Event('afterprint'));
    await expect
      .poll(() => document.querySelector('[data-testid="directory-print-sheet"]'))
      .toBeNull();
    print.mockRestore();
  });

  it('prints again when no afterprint came, and takes the sheet away with the editor', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const sheet = () => document.querySelector('[data-testid="directory-print-sheet"]');
    const screen = await open(SMALL);
    await screen.getByTestId('directory-print').click();
    await screen.getByTestId('directory-print').click();
    expect(print).toHaveBeenCalledTimes(2);
    expect(sheet()).not.toBeNull();

    await screen.unmount();
    expect(sheet()).toBeNull();
    print.mockRestore();
  });

  it('a viewer sees the table as text and may print it, not import into it', async () => {
    const screen = await open(SMALL, 'viewer');
    await expect.element(cell(screen, 1, 1)).toHaveTextContent('Birch Dental');
    expect(screen.getByTestId('directory-import').query()).toBeNull();
    await expect.element(screen.getByTestId('directory-print')).toBeVisible();
  });
});
