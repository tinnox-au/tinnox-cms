/**
 * The import dialog's picks when the browser reads slowly (CMS-156): the file chosen last is the
 * one shown and sent, whichever read ends last, and a read that ends after the dialog was closed
 * shows nothing in its next opening. And a map file dragged onto the window (CMS-176).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { ToastProvider } from '../../ui/index.ts';
import { ImportMapDialog } from './ImportMapDialog.tsx';
import {
  dragFiles,
  inventedMap,
  wayfindingMap,
  wayfindingVersion,
} from './wayfinding.test-support.ts';

const api = vi.hoisted(() => ({ importWayfindingVersion: vi.fn() }));
vi.mock('../../api/index.ts', () => ({ api }));

const MAP = wayfindingMap(1);
const mapFile = (value: unknown, name: string) =>
  new File([JSON.stringify(value)], name, { type: 'application/json' });

/** The first read of a file waits for `finish`; every later one answers at once. */
function holdFirstRead(): { finish: () => void } {
  const read = File.prototype.text;
  let release: (() => void) | undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.spyOn(File.prototype, 'text').mockImplementationOnce(async function (this: File) {
    await held;
    return read.call(this);
  });
  return { finish: () => release?.() };
}

const dialogFor = (map: typeof MAP | null) => (
  <ToastProvider>
    <ImportMapDialog
      map={map}
      onClose={() => undefined}
      onImported={() => undefined}
      onReread={() => undefined}
    />
  </ToastProvider>
);

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

describe('a slow read of a picked file', () => {
  it('never replaces the file chosen after it', async () => {
    const first = holdFirstRead();
    const screen = await render(dialogFor(MAP));
    const dialog = screen.getByTestId('wayfinding-import-dialog');
    const input = dialog.getByTestId('wayfinding-import-file');
    await userEvent.upload(input, mapFile(inventedMap(), 'old-yard.json'));
    await userEvent.upload(input, mapFile(inventedMap(), 'new-yard.json'));
    const files = dialog.getByTestId('wayfinding-import-files');
    await expect.element(files).toHaveTextContent('Last chosen: new-yard.json');

    first.finish();
    await new Promise((resolve) => setTimeout(resolve, 50));
    await expect.element(files).toHaveTextContent('Last chosen: new-yard.json');
  });

  it('shows nothing in the next opening when it ends after the dialog was closed', async () => {
    const first = holdFirstRead();
    const screen = await render(dialogFor(MAP));
    const dialog = screen.getByTestId('wayfinding-import-dialog');
    await userEvent.upload(
      dialog.getByTestId('wayfinding-import-file'),
      mapFile(inventedMap(), 'old-yard.json'),
    );
    await expect.element(dialog.getByText('Checking the map…')).toBeVisible();
    await screen.rerender(dialogFor(null));
    await screen.rerender(dialogFor(MAP));
    expect(dialog.getByText('Checking the map…').query()).toBeNull();
    first.finish();
    await new Promise((resolve) => setTimeout(resolve, 50));
    await expect.element(dialog.getByTestId('wayfinding-import-file')).toBeVisible();
    expect(dialog.getByTestId('wayfinding-import-files').query()).toBeNull();
    await expect
      .element(dialog.getByTestId('wayfinding-import-submit'))
      .toHaveAttribute('aria-disabled', 'true');
  });
});

describe('a map file dragged onto the window (CMS-176)', () => {
  it('is checked and sent as a chosen one is, wherever on the page it is let go', async () => {
    api.importWayfindingVersion.mockResolvedValue(wayfindingVersion(1));
    const screen = await render(dialogFor(MAP));
    const dialog = screen.getByTestId('wayfinding-import-dialog');
    await expect.element(dialog.getByText('or drag it onto this window')).toBeVisible();
    dragFiles(document.body, [mapFile(inventedMap(), 'yard.json')]);
    await expect
      .element(dialog.getByTestId('wayfinding-import-files'))
      .toHaveTextContent('Last chosen: yard.json');
    await dialog.getByTestId('wayfinding-import-submit').click();
    await expect.poll(() => api.importWayfindingVersion.mock.calls.length).toBe(1);
    expect(api.importWayfindingVersion.mock.calls[0]?.[0]).toBe(MAP.id);
  });

  it('says while it is over the window that it can be let go', async () => {
    const screen = await render(dialogFor(MAP));
    const dialog = screen.getByTestId('wayfinding-import-dialog');
    dragFiles(document.body, [mapFile(inventedMap(), 'yard.json')], false);
    await expect.element(dialog.getByText('Drop the file to check it')).toBeVisible();
    document.body.dispatchEvent(
      new DragEvent('dragleave', {
        bubbles: true,
        dataTransfer: (() => {
          const data = new DataTransfer();
          data.items.add(mapFile(inventedMap(), 'yard.json'));
          return data;
        })(),
      }),
    );
    await expect.element(dialog.getByText('or drag it onto this window')).toBeVisible();
  });

  it('is refused with what is wrong when it is no map, and when there are several', async () => {
    const screen = await render(dialogFor(MAP));
    const dialog = screen.getByTestId('wayfinding-import-dialog');
    dragFiles(document.body, [new File(['PNG'], 'plan.png', { type: 'image/png' })]);
    const faults = dialog.getByTestId('wayfinding-import-faults');
    await expect.element(faults.getByText(/This file is not JSON\./)).toBeVisible();
    dragFiles(document.body, [mapFile({}, 'one.json'), mapFile({}, 'two.json')]);
    await expect
      .element(dialog.getByTestId('wayfinding-import-files'))
      .toHaveTextContent('Last chosen: one.json, two.json');
    await expect.element(faults).toBeVisible();
    expect(faults.element().textContent).not.toContain('This file is not JSON.');
  });

  it('replaces a chosen one still being read, whose file can then be chosen again', async () => {
    const first = holdFirstRead();
    const screen = await render(dialogFor(MAP));
    const dialog = screen.getByTestId('wayfinding-import-dialog');
    const input = dialog.getByTestId('wayfinding-import-file');
    await userEvent.upload(input, mapFile(inventedMap(), 'old-yard.json'));
    dragFiles(document.body, [mapFile(inventedMap(), 'new-yard.json')]);
    const files = dialog.getByTestId('wayfinding-import-files');
    await expect.element(files).toHaveTextContent('Last chosen: new-yard.json');
    first.finish();
    await new Promise((resolve) => setTimeout(resolve, 50));
    await expect.element(files).toHaveTextContent('Last chosen: new-yard.json');
    // A browser sends no change event for a file the picker still holds.
    expect((input.element() as HTMLInputElement).files).toHaveLength(0);
  });

  it('changes nothing while the map is being saved', async () => {
    api.importWayfindingVersion.mockReturnValue(new Promise(() => undefined));
    const screen = await render(dialogFor(MAP));
    const dialog = screen.getByTestId('wayfinding-import-dialog');
    dragFiles(document.body, [mapFile(inventedMap(), 'yard.json')]);
    await dialog.getByTestId('wayfinding-import-submit').click();
    await expect.element(dialog.getByTestId('wayfinding-import-file')).toBeDisabled();
    const read = vi.spyOn(File.prototype, 'text');
    const other = [mapFile(inventedMap(), 'other.json')];
    dragFiles(document.body, other, false);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(dialog.getByText('Drop the file to check it').query()).toBeNull();
    expect(dragFiles(document.body, other).defaultPrevented).toBe(true);
    expect(read).not.toHaveBeenCalled();
    await expect
      .element(dialog.getByTestId('wayfinding-import-files'))
      .toHaveTextContent('Last chosen: yard.json');
  });

  it('is left alone, and never opened by the browser, while the window is closed', async () => {
    const read = vi.spyOn(File.prototype, 'text');
    const screen = await render(dialogFor(null));
    const event = dragFiles(document.body, [mapFile(inventedMap(), 'yard.json')]);
    expect(event.defaultPrevented).toBe(true);
    expect(read).not.toHaveBeenCalled();
    await screen.rerender(dialogFor(MAP));
    const dialog = screen.getByTestId('wayfinding-import-dialog');
    await expect.element(dialog.getByTestId('wayfinding-import-file')).toBeVisible();
    expect(dialog.getByTestId('wayfinding-import-files').query()).toBeNull();
  });
});
