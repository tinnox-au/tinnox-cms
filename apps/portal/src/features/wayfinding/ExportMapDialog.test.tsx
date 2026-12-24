/**
 * The download of a map's version (CMS-155, step 5.4; docs/wayfinding-plan.md section 14.41): what
 * the browser is handed, what the dialog says of the hidden places in it, and that nothing is
 * read before the member asks. The files themselves are tested in lib/wayfindingExport.test.ts.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { geojsonFile } from '../../lib/wayfindingExport.ts';
import { storedMap } from '../../lib/wayfindingHistory.ts';
import { ExportMapDialog } from './ExportMapDialog.tsx';
import { inventedMap, wayfindingMap, wayfindingVersion } from './wayfinding.test-support.ts';

const { api, saveFile } = vi.hoisted(() => ({
  api: { getWayfindingVersionDocument: vi.fn() },
  saveFile: vi.fn<(name: string, file: Blob) => void>(),
}));
vi.mock('../../api/index.ts', () => ({ api }));
vi.mock('../../lib/saveFile.ts', () => ({ saveFile }));

const MAP = wayfindingMap(1, { name: '../=cmd|<b>', publicTitle: 'Invented Campus' });
const VERSION = wayfindingVersion(1);
const open = (onClose = () => undefined) =>
  render(<ExportMapDialog map={MAP} version={VERSION} onClose={onClose} />);

afterEach(() => {
  vi.resetAllMocks();
});

describe('downloading a version', () => {
  it('says that the file holds the hidden places, and reads nothing until it is asked', async () => {
    const screen = await open();
    await expect
      .element(screen.getByTestId('wayfinding-export-hidden'))
      .toHaveTextContent(
        'The file holds everything of this version, the hidden places and paths too. Give it only to people who may see them.',
      );
    expect(api.getWayfindingVersionDocument).not.toHaveBeenCalled();
  });

  it('does not say of an IMDF file, which has no paths, that it holds the hidden ones', async () => {
    const screen = await open();
    await screen.getByRole('radio', { name: 'IMDF' }).click();
    await expect
      .element(screen.getByTestId('wayfinding-export-hidden'))
      .toHaveTextContent(
        'The file holds the hidden places of this version too. Give it only to people who may see them.',
      );
  });

  it('saves the GeoJSON file under a name that holds nothing of the map’s own text', async () => {
    api.getWayfindingVersionDocument.mockResolvedValue(inventedMap());
    const screen = await open();
    await screen.getByTestId('wayfinding-export-submit').click();
    await expect.element(screen.getByTestId('wayfinding-export-done')).toBeVisible();
    const [name, file] = saveFile.mock.calls[0] ?? [];
    expect(name).toBe('wayfinding-map-2026-12-19-00000201.geojson');
    expect(file?.type).toBe('application/geo+json');
    expect(await file?.text()).toBe(geojsonFile(storedMap(inventedMap())));
  });

  it('asks for what IMDF needs before it reads, then saves the archive and says what it lacks', async () => {
    api.getWayfindingVersionDocument.mockResolvedValue(inventedMap());
    const screen = await open();
    await screen.getByRole('radio', { name: 'IMDF' }).click();
    await screen.getByTestId('wayfinding-export-submit').click();
    await expect.element(screen.getByText('Choose the kind of venue.')).toBeVisible();
    await expect.element(screen.getByTestId('wayfinding-export-category')).toHaveFocus();
    expect(api.getWayfindingVersionDocument).not.toHaveBeenCalled();

    await screen.getByTestId('wayfinding-export-category').selectOptions('university');
    await screen.getByTestId('wayfinding-export-address').fill('1 Made Up Street');
    await screen.getByTestId('wayfinding-export-locality').fill('Nowhere');
    await screen.getByTestId('wayfinding-export-submit').click();
    await expect
      .element(screen.getByTestId('wayfinding-export-left-out'))
      .toHaveTextContent('Places: 3Paths: 2');
    // The fields fill the dialog: the answer is brought into view under them.
    await expect.element(screen.getByTestId('wayfinding-export-left-out')).toBeInViewport();
    const [name, file] = saveFile.mock.calls[0] ?? [];
    expect(name).toBe('wayfinding-map-2026-12-19-00000201-imdf.zip');
    expect(file?.type).toBe('application/zip');
    // PK, the first bytes of a ZIP.
    expect(
      [...new Uint8Array((await file?.arrayBuffer()) ?? new ArrayBuffer(0))].slice(0, 4),
    ).toEqual([0x50, 0x4b, 3, 4]);
  });

  it('says that an IMDF file cannot be imported here', async () => {
    const screen = await open();
    await screen.getByRole('radio', { name: 'IMDF' }).click();
    await expect.element(screen.getByText(/It cannot be imported here/)).toBeVisible();
  });

  it('makes one file, with the text as it was last typed, when a field is changed meanwhile', async () => {
    const answers: ((value: unknown) => void)[] = [];
    api.getWayfindingVersionDocument.mockImplementation(
      () => new Promise((resolve) => answers.push(resolve)),
    );
    const screen = await open();
    await screen.getByRole('radio', { name: 'IMDF' }).click();
    await screen.getByTestId('wayfinding-export-category').selectOptions('university');
    await screen.getByTestId('wayfinding-export-address').fill('1 Old Street');
    await screen.getByTestId('wayfinding-export-locality').fill('Nowhere');
    await screen.getByTestId('wayfinding-export-submit').click();
    await screen.getByTestId('wayfinding-export-address').fill('2 New Street');
    await screen.getByTestId('wayfinding-export-submit').click();
    for (const answer of answers) answer(inventedMap());
    await expect.element(screen.getByTestId('wayfinding-export-done')).toBeVisible();
    expect(saveFile).toHaveBeenCalledTimes(1);
    const text = await saveFile.mock.calls[0]?.[1].text();
    expect(text).toContain('2 New Street');
    expect(text).not.toContain('1 Old Street');
  });

  it('reads the version once however often Download is pressed while it is read', async () => {
    api.getWayfindingVersionDocument.mockReturnValue(new Promise(() => undefined));
    const screen = await open();
    await screen.getByTestId('wayfinding-export-submit').click();
    const form = screen.getByTestId('wayfinding-export-dialog').element().querySelector('form');
    form?.requestSubmit();
    form?.requestSubmit();
    expect(api.getWayfindingVersionDocument).toHaveBeenCalledTimes(1);
  });

  it('says so when the version cannot be read, and saves nothing', async () => {
    api.getWayfindingVersionDocument.mockRejectedValue(new Error('offline'));
    const screen = await open();
    await screen.getByTestId('wayfinding-export-submit').click();
    await expect.element(screen.getByText('The map could not be downloaded')).toBeVisible();
    expect(saveFile).not.toHaveBeenCalled();
  });

  it('saves nothing after the dialog was closed', async () => {
    let answer: (value: unknown) => void = () => undefined;
    api.getWayfindingVersionDocument.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const onClose = vi.fn();
    const screen = await open(onClose);
    await screen.getByTestId('wayfinding-export-submit').click();
    await screen.getByTestId('wayfinding-export-close').click();
    expect(onClose).toHaveBeenCalled();
    answer(inventedMap());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(saveFile).not.toHaveBeenCalled();
  });
});
