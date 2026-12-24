/**
 * The import dialog's picks when the browser reads slowly (CMS-156): the file chosen last is the
 * one shown and sent, whichever read ends last, and a read that ends after the dialog was closed
 * shows nothing in its next opening.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { ToastProvider } from '../../ui/index.ts';
import { ImportMapDialog } from './ImportMapDialog.tsx';
import { inventedMap, wayfindingMap } from './wayfinding.test-support.ts';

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
