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

/** The grid holding its own value inside a form, as the editor will, with a control outside it. */
async function renderGrid(
  initial: DirectoryTable = TABLE,
  props: { readonly errors?: Record<string, string>; readonly readOnly?: boolean } = {},
) {
  const changed = vi.fn<(next: DirectoryTable) => void>();
  const submitted = vi.fn();
  function Harness() {
    const [value, setValue] = useState(initial);
    const [shown, setShown] = useState(true);
    const [locked, setLocked] = useState(props.readOnly === true);
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submitted();
        }}
      >
        {shown && (
          <DirectoryGrid
            value={value}
            onChange={(next) => {
              changed(next);
              setValue(next);
            }}
            errors={props.errors}
            readOnly={locked}
          />
        )}
        <button type="button">Outside</button>
        <button type="submit">Submit</button>
        <button
          type="button"
          onClick={() => {
            setShown(false);
          }}
        >
          Leave
        </button>
        <button
          type="button"
          onClick={() => {
            setLocked(true);
          }}
        >
          Lock
        </button>
      </form>
    );
  }
  const screen = await render(
    <ToastProvider>
      <Harness />
    </ToastProvider>,
  );
  /** The cells of one column, top to bottom, as the inputs (or, read-only, the cells) show them. */
  const column = (cell: number) =>
    [
      ...screen.container.querySelectorAll<HTMLElement>(
        `[data-testid^="directory-row-"][data-testid$="-cell-${String(cell)}"]`,
      ),
    ].map((element) =>
      element instanceof HTMLInputElement || element instanceof HTMLSelectElement
        ? element.value
        : (element.textContent ?? ''),
    );
  const testId = (id: string) => screen.getByTestId(id);
  return { screen, changed, submitted, column, testId };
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

  it('never submits the form around it on Enter, and adds a row only from the last cell', async () => {
    const { screen, column, submitted } = await renderGrid();
    await userEvent.type(screen.getByRole('textbox', { name: 'LVL, row 2' }), '{Enter}');
    await userEvent.type(screen.getByRole('combobox', { name: 'Column 1, row 2' }), '{Enter}');
    await userEvent.type(screen.getByRole('textbox', { name: 'TENANTS, row 2' }), '{Enter}');
    expect(column(2)).toEqual(['Gamma Cafe', 'Beta Pty', '', 'Alpha Legal']);
    expect(submitted).not.toHaveBeenCalled();
  });

  it('deletes a row at once, with an Undo toast that puts it back in its place', async () => {
    const { screen, column, testId } = await renderGrid();
    await testId('directory-row-1-delete').click();
    expect(column(2)).toEqual(['Gamma Cafe', 'Alpha Legal']);
    // Focus goes to the row that took its place.
    expect(focused()).toBe('directory-row-1-delete');
    const message = screen.getByText('Beta Pty deleted. Choose Undo to put it back.');
    await expect.element(message).toBeVisible();
    // It stands in for a confirmation, so it does not leave after the usual five seconds.
    await new Promise((resolve) => setTimeout(resolve, 5600));
    await expect.element(message).toBeVisible();

    // A later edit is kept when the row comes back.
    await screen.getByRole('textbox', { name: 'TENANTS, row 2' }).fill('Alpha Law');
    await screen.getByRole('button', { name: 'Undo' }).click();
    expect(column(2)).toEqual(['Gamma Cafe', 'Beta Pty', 'Alpha Law']);
    expect(column(1)).toEqual(['2', 'G', '12']);
    await expect.element(screen.getByText('Beta Pty put back.')).toBeVisible();
  });

  it('keeps one Undo: each delete replaces it, and it puts back the latest row only', async () => {
    const { screen, column, testId } = await renderGrid();
    await testId('directory-row-1-delete').click();
    await testId('directory-row-1-delete').click();
    expect(column(2)).toEqual(['Gamma Cafe']);
    await expect
      .element(screen.getByText('Alpha Legal deleted. Choose Undo to put it back.'))
      .toBeVisible();
    await expect
      .element(screen.getByText('Beta Pty deleted', { exact: false }))
      .not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Undo' }).elements()).toHaveLength(1);

    await screen.getByRole('button', { name: 'Undo' }).click();
    expect(column(2)).toEqual(['Gamma Cafe', 'Alpha Legal']);
    await expect.element(screen.getByText('Alpha Legal put back.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Undo' }).elements()).toHaveLength(0);
  });

  it('drops the Undo once the columns change, as the deleted row no longer fits them', async () => {
    const { screen, testId } = await renderGrid({ ...TABLE, columns: TABLE.columns.slice(0, 2) });
    await testId('directory-row-0-delete').click();
    await expect.element(screen.getByRole('button', { name: 'Undo' })).toBeVisible();
    await testId('directory-add-column').click();
    await expect.element(screen.getByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });

  it.each(['Leave', 'Lock'])(
    'drops the Undo when the grid goes or turns read-only (%s)',
    async (control) => {
      const { screen, changed, testId } = await renderGrid();
      await testId('directory-row-1-delete').click();
      await expect.element(screen.getByRole('button', { name: 'Undo' })).toBeVisible();
      changed.mockClear();
      // The toast may cover the button in the small test frame: the press goes to the element.
      (screen.getByRole('button', { name: control }).element() as HTMLElement).click();
      await expect.element(screen.getByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
      expect(changed).not.toHaveBeenCalled();
    },
  );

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

  it('marks the edge where a dragged row will land: below a row when moving down', async () => {
    const { testId } = await renderGrid();
    const fire = (type: string, id: string) =>
      testId(id)
        .element()
        .dispatchEvent(
          new DragEvent(type, {
            bubbles: true,
            cancelable: true,
            dataTransfer: new DataTransfer(),
          }),
        );
    fire('dragstart', 'directory-row-1-handle');
    await expect.element(testId('directory-row-1')).toHaveAttribute('data-dragging');
    fire('dragover', 'directory-row-2');
    await expect.element(testId('directory-row-2')).toHaveAttribute('data-drop', 'after');
    fire('dragover', 'directory-row-0');
    await expect.element(testId('directory-row-0')).toHaveAttribute('data-drop', 'before');
    await expect.element(testId('directory-row-2')).not.toHaveAttribute('data-drop');
  });

  it('sorts at once when A to Z or By level is chosen, and offers no reordering then', async () => {
    const { screen, column, changed } = await renderGrid();
    await screen.getByRole('radio', { name: 'A to Z' }).click();
    expect(column(2)).toEqual(['Alpha Legal', 'Beta Pty', 'Gamma Cafe']);
    expect(changed.mock.lastCall?.[0].sort).toBe('a-z');
    await expect
      .element(screen.getByText('Rows with an empty TENANTS cell go last.', { exact: false }))
      .toBeVisible();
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

  it('does not re-sort on a press in the table that focuses nothing, so the pressed row goes', async () => {
    const { screen, column, testId } = await renderGrid({
      ...TABLE,
      rows: TABLE.rows.toReversed(),
      sort: 'a-z',
    });
    const name = screen.getByRole('textbox', { name: 'TENANTS, row 1' });
    await name.fill('Zeta Legal');
    // As Safari and Firefox on macOS press a button: the input loses focus to nothing.
    const remove = testId('directory-row-1-delete').element() as HTMLElement;
    // Each step is its own task in a browser, so the table is drawn again between them.
    const nextTask = () => new Promise((resolve) => setTimeout(resolve, 50));
    remove.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    (name.element() as HTMLInputElement).blur();
    await nextTask();
    window.dispatchEvent(new PointerEvent('pointerup'));
    await nextTask();
    remove.click();
    await expect.poll(() => column(2)).toEqual(['Zeta Legal', 'Gamma Cafe']);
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
    const dialog = screen.getByRole('dialog', { name: 'Remove the LVL column?' });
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
    // Focus goes to the column that took its place, not to the page.
    await expect.poll(focused).toBe('directory-column-1-remove');

    await testId('directory-column-0-remove').click();
    await screen.getByRole('button', { name: 'Remove column' }).click();
    await expect.poll(focused).toBe('directory-column-0-remove');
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
    await expect
      .element(single.testId('directory-column-0-remove'))
      .toHaveAccessibleDescription('A directory keeps one text column at least.');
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

  it('shows the cells as text when read-only, with nothing to press or type', async () => {
    // Stored A to Z out of order: read-only shows it as it is and says nothing of moving rows.
    const { screen, changed, column } = await renderGrid(
      { ...TABLE, sort: 'a-z' },
      { readOnly: true },
    );
    expect(column(2)).toEqual(['Gamma Cafe', 'Beta Pty', 'Alpha Legal']);
    expect(column(0)).toEqual(['←  Left', 'None', '↑  Up']);
    // Only the three headers are fields, and they cannot be changed.
    const fields = screen.getByRole('textbox');
    expect(fields.elements()).toHaveLength(3);
    for (const input of fields.elements()) expect((input as HTMLInputElement).readOnly).toBe(true);
    for (const select of screen.getByRole('combobox').elements()) {
      expect((select as HTMLSelectElement).disabled).toBe(true);
    }
    for (const radio of screen.getByRole('radio').elements()) {
      expect((radio as HTMLInputElement).disabled).toBe(true);
    }
    expect(
      screen
        .getByRole('button')
        .elements()
        .map((button) => button.textContent),
    ).toEqual(['Outside', 'Submit', 'Leave', 'Lock']);
    // Nothing says rows will move: nothing can be edited.
    await expect
      .element(screen.getByText('when you leave the table', { exact: false }))
      .not.toBeInTheDocument();
    expect(screen.container.querySelector('[draggable="true"]')).toBeNull();

    await userEvent.type(fields.first(), 'x');
    expect(changed).not.toHaveBeenCalled();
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
    await expect.element(screen.getByText('A directory holds at most 100 rows.')).toBeVisible();
  });
});
