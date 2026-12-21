import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import type { DirectoryTable } from '../../lib/directory.ts';
import { ToastProvider } from '../../ui/index.ts';
import { DirectoryGrid } from './DirectoryGrid.tsx';

const TABLE: DirectoryTable = {
  columns: [
    { kind: 'arrow', header: '' },
    { kind: 'text', header: 'LVL' },
    { kind: 'text', header: 'TENANTS' },
  ],
  rows: [
    ['left', '2', 'Gamma Cafe'],
    ['none', 'G', 'Beta Pty'],
    ['up', '12', 'Alpha Legal'],
  ],
  sort: 'manual',
};

/** The grid holding its own value, as the editor will, with a control outside it. */
async function renderGrid(
  initial: DirectoryTable = TABLE,
  props: { readonly errors?: Record<string, string>; readonly readOnly?: boolean } = {},
) {
  const changed = vi.fn<(next: DirectoryTable) => void>();
  function Harness() {
    const [value, setValue] = useState(initial);
    return (
      <>
        <DirectoryGrid
          value={value}
          onChange={(next) => {
            changed(next);
            setValue(next);
          }}
          {...props}
        />
        <button type="button">Outside</button>
      </>
    );
  }
  const screen = await render(
    <ToastProvider>
      <Harness />
    </ToastProvider>,
  );
  /** The cells of one column, top to bottom, as the inputs show them. */
  const column = (cell: number) =>
    [
      ...screen.container.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
        `[data-testid^="directory-row-"][data-testid$="-cell-${String(cell)}"]`,
      ),
    ].map((input) => input.value);
  const testId = (id: string) => screen.getByTestId(id);
  return { screen, changed, column, testId };
}

function focused(): string | null {
  return document.activeElement?.getAttribute('data-testid') ?? null;
}

describe('DirectoryGrid', () => {
  it('draws an input per cell under its column header, and names each arrow in words', async () => {
    const { screen, column } = await renderGrid();
    await expect.element(screen.getByRole('columnheader', { name: 'TENANTS' })).toBeInTheDocument();
    // A column with no header is named by its place.
    await expect
      .element(screen.getByRole('columnheader', { name: 'Column 1' }))
      .toBeInTheDocument();
    await expect
      .element(screen.getByRole('textbox', { name: 'TENANTS, row 2' }))
      .toHaveValue('Beta Pty');
    expect(column(1)).toEqual(['2', 'G', '12']);

    const arrow = screen.getByRole('combobox', { name: 'Column 1, row 1' });
    await expect.element(arrow).toHaveValue('left');
    const options = [...arrow.element().querySelectorAll('option')];
    expect(options.map((option) => option.value)).toEqual([
      'none',
      'left',
      'right',
      'up',
      'down',
      'up-left',
      'up-right',
    ]);
    expect(options.map((option) => option.getAttribute('aria-label'))).toEqual([
      'None',
      'Left',
      'Right',
      'Up',
      'Down',
      'Up and left',
      'Up and right',
    ]);
    // Each arrow is also drawn, before its name.
    expect(options[5]?.textContent).toMatch(/^↖\s+Up and left$/);
  });

  it('adds an empty row below the table, and under a row on Enter in its last cell', async () => {
    const { screen, column, testId } = await renderGrid();
    await testId('directory-add-row').click();
    expect(column(2)).toEqual(['Gamma Cafe', 'Beta Pty', 'Alpha Legal', '']);
    expect(column(0)).toEqual(['left', 'none', 'up', 'none']);
    expect(focused()).toBe('directory-row-3-cell-0');
    await expect.element(testId('directory-row-count')).toHaveTextContent('4 of 100 rows');

    await userEvent.type(screen.getByRole('textbox', { name: 'TENANTS, row 1' }), '{Enter}');
    expect(column(2)).toEqual(['Gamma Cafe', '', 'Beta Pty', 'Alpha Legal', '']);
    expect(focused()).toBe('directory-row-1-cell-0');
  });

  it('deletes a row at once, with an Undo toast that puts it back in its place', async () => {
    const { screen, column, testId } = await renderGrid();
    await testId('directory-row-1-delete').click();
    expect(column(2)).toEqual(['Gamma Cafe', 'Alpha Legal']);
    // Focus goes to the row that took its place.
    expect(focused()).toBe('directory-row-1-delete');
    await expect.element(screen.getByText('Beta Pty deleted')).toBeVisible();

    // A later edit is kept when the row comes back.
    await screen.getByRole('textbox', { name: 'TENANTS, row 2' }).fill('Alpha Law');
    await screen.getByRole('button', { name: 'Undo' }).click();
    expect(column(2)).toEqual(['Gamma Cafe', 'Beta Pty', 'Alpha Law']);
    expect(column(1)).toEqual(['2', 'G', '12']);
  });

  it('moves a row up and down from the keyboard, and focus stays with the row', async () => {
    const { column, testId } = await renderGrid();
    await expect.element(testId('directory-row-0-up')).toHaveAttribute('aria-disabled', 'true');
    await expect.element(testId('directory-row-2-down')).toHaveAttribute('aria-disabled', 'true');

    await userEvent.type(testId('directory-row-1-up'), '{Enter}');
    expect(column(2)).toEqual(['Beta Pty', 'Gamma Cafe', 'Alpha Legal']);
    expect(focused()).toBe('directory-row-0-up');

    await userEvent.type(testId('directory-row-0-down'), ' ');
    expect(focused()).toBe('directory-row-1-down');
    await userEvent.type(testId('directory-row-1-down'), ' ');
    expect(column(2)).toEqual(['Gamma Cafe', 'Alpha Legal', 'Beta Pty']);
    expect(focused()).toBe('directory-row-2-down');
  });

  it('moves a row by dragging its handle onto another row', async () => {
    const { column, testId } = await renderGrid();
    await userEvent.dragAndDrop(testId('directory-row-0-handle'), testId('directory-row-2'));
    expect(column(2)).toEqual(['Beta Pty', 'Alpha Legal', 'Gamma Cafe']);
  });

  it('sorts at once when A to Z or By level is chosen, and offers no reordering then', async () => {
    const { screen, column, changed } = await renderGrid();
    await screen.getByRole('radio', { name: 'A to Z' }).click();
    expect(column(2)).toEqual(['Alpha Legal', 'Beta Pty', 'Gamma Cafe']);
    expect(changed.mock.lastCall?.[0].sort).toBe('a-z');
    expect(screen.container.querySelector('[data-testid$="-up"]')).toBeNull();
    expect(screen.container.querySelector('[data-testid$="-down"]')).toBeNull();
    expect(screen.container.querySelector('[draggable="true"]')).toBeNull();

    await screen.getByRole('radio', { name: 'By level' }).click();
    expect(column(1)).toEqual(['2', '12', 'G']);

    await screen.getByRole('radio', { name: 'Manual' }).click();
    expect(column(1)).toEqual(['2', '12', 'G']);
    await expect.element(screen.getByRole('button', { name: 'Move row 2 up' })).toBeVisible();
  });

  it('keeps an edited row in place while focus is in the table, then moves it into place', async () => {
    const { screen, column } = await renderGrid({
      ...TABLE,
      rows: TABLE.rows.toReversed(),
      sort: 'a-z',
    });

    await screen.getByRole('textbox', { name: 'TENANTS, row 1' }).fill('Zeta Legal');
    await screen.getByRole('textbox', { name: 'LVL, row 2' }).click();
    expect(column(2)).toEqual(['Zeta Legal', 'Beta Pty', 'Gamma Cafe']);

    await screen.getByRole('button', { name: 'Outside' }).click();
    expect(column(2)).toEqual(['Beta Pty', 'Gamma Cafe', 'Zeta Legal']);

    // A new row has no name yet: it stays last.
    await screen.getByRole('button', { name: 'Add row' }).click();
    await screen.getByRole('button', { name: 'Outside' }).click();
    expect(column(2)).toEqual(['Beta Pty', 'Gamma Cafe', 'Zeta Legal', '']);
  });

  it('offers By level only with a text column before the last one', async () => {
    const { screen } = await renderGrid({
      columns: [
        { kind: 'arrow', header: '' },
        { kind: 'text', header: 'TENANTS' },
      ],
      rows: [['left', 'Acme']],
      sort: 'manual',
    });
    await expect.element(screen.getByRole('radio', { name: 'By level' })).toBeDisabled();
    await expect.element(screen.getByRole('radio', { name: 'A to Z' })).toBeEnabled();
  });

  it('asks before removing a column, and drops its cells only when confirmed', async () => {
    const { screen, column, testId } = await renderGrid({ ...TABLE, sort: 'level' });
    await testId('directory-column-1-remove').click();
    const dialog = screen.getByRole('dialog', { name: 'Remove LVL?' });
    await expect.element(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect(column(1)).toEqual(['2', 'G', '12']);

    await testId('directory-column-1-remove').click();
    await screen.getByRole('button', { name: 'Remove column' }).click();
    expect(screen.getByRole('columnheader').elements()).toHaveLength(3);
    expect(column(0)).toEqual(['left', 'none', 'up']);
    expect(column(1)).toEqual(['Gamma Cafe', 'Beta Pty', 'Alpha Legal']);
    // By level has no column left to read: the rows keep their order, sorted by hand.
    await expect.element(screen.getByRole('radio', { name: 'Manual' })).toBeChecked();
  });

  it('asks before changing the kind of a column that holds cells, and clears them', async () => {
    const { screen, column, testId } = await renderGrid();
    await testId('directory-column-0-kind').selectOptions('text');
    await screen.getByRole('button', { name: 'Change column' }).click();
    expect(column(0)).toEqual(['', '', '']);
    await expect
      .element(screen.getByRole('textbox', { name: 'Column 1, row 1' }))
      .toBeInTheDocument();

    // An empty column changes at once.
    await testId('directory-column-0-kind').selectOptions('arrow');
    await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
    expect(column(0)).toEqual(['none', 'none', 'none']);
  });

  it('holds at most 3 columns and one arrow column', async () => {
    const { testId } = await renderGrid();
    await expect.element(testId('directory-add-column')).toHaveAttribute('aria-disabled', 'true');
    const arrowIn = (column: number) =>
      testId(`directory-column-${String(column)}-kind`)
        .element()
        .querySelector<HTMLOptionElement>('option[value="arrow"]');
    expect(arrowIn(1)?.disabled).toBe(true);
    expect(arrowIn(0)?.disabled).toBe(false);
  });

  it('keeps at least one text column, and adds columns as text', async () => {
    const single = await renderGrid({
      columns: [{ kind: 'text', header: 'Name' }],
      rows: [['Acme']],
      sort: 'manual',
    });
    await expect
      .element(single.testId('directory-column-0-remove'))
      .toHaveAttribute('aria-disabled', 'true');
    expect(
      single
        .testId('directory-column-0-kind')
        .element()
        .querySelector<HTMLOptionElement>('option[value="arrow"]')?.disabled,
    ).toBe(true);
    await single.testId('directory-add-column').click();
    expect(single.column(1)).toEqual(['']);
    expect(focused()).toBe('directory-column-1-header');
  });

  it('shows a cell’s error on that cell', async () => {
    const { screen } = await renderGrid(TABLE, { errors: { '1.2': 'Enter a name.' } });
    const cell = screen.getByRole('textbox', { name: 'TENANTS, row 2' });
    await expect.element(cell).toHaveAttribute('aria-invalid', 'true');
    await expect.element(cell).toHaveAccessibleDescription('Enter a name.');
    await expect
      .element(screen.getByRole('textbox', { name: 'TENANTS, row 1' }))
      .not.toHaveAttribute('aria-invalid');
  });

  it('locks every control when read-only', async () => {
    const { screen, changed, testId } = await renderGrid(TABLE, { readOnly: true });
    for (const input of screen.getByRole('textbox').elements()) {
      expect((input as HTMLInputElement).readOnly).toBe(true);
    }
    for (const select of screen.getByRole('combobox').elements()) {
      expect((select as HTMLSelectElement).disabled).toBe(true);
    }
    for (const radio of screen.getByRole('radio').elements()) {
      expect((radio as HTMLInputElement).disabled).toBe(true);
    }
    for (const button of screen.getByRole('button').elements()) {
      if (button.textContent === 'Outside') continue;
      expect(button.getAttribute('aria-disabled'), button.textContent ?? '').toBe('true');
    }
    expect(screen.container.querySelector('[draggable="true"]')).toBeNull();

    // A soft-disabled button is not pressable for Playwright: the press goes to the element.
    for (const id of [
      'directory-add-row',
      'directory-add-column',
      'directory-row-1-delete',
      'directory-row-1-up',
      'directory-column-0-remove',
    ]) {
      (testId(id).element() as HTMLElement).click();
    }
    await userEvent.type(screen.getByRole('textbox', { name: 'TENANTS, row 1' }), '{Enter}');
    expect(changed).not.toHaveBeenCalled();
    await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
  });

  it('holds the limits: 80 characters a cell, 40 a header and 100 rows', async () => {
    const { screen, column, testId } = await renderGrid({
      ...TABLE,
      rows: Array.from({ length: 100 }, (_, at) => ['none', '1', `Tenant ${String(at)}`]),
    });
    await expect
      .element(screen.getByRole('textbox', { name: 'TENANTS, row 1' }))
      .toHaveAttribute('maxlength', '80');
    await expect.element(testId('directory-column-1-header')).toHaveAttribute('maxlength', '40');
    await expect.element(testId('directory-add-row')).toHaveAttribute('aria-disabled', 'true');
    await expect
      .element(testId('directory-row-count'))
      .toHaveTextContent('100 rows, the most a directory holds.');

    await userEvent.type(screen.getByRole('textbox', { name: 'TENANTS, row 1' }), '{Enter}');
    expect(column(2)).toHaveLength(100);
  });
});
