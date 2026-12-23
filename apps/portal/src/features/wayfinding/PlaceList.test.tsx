/**
 * A map's places as a spreadsheet (docs/wayfinding-plan.md step 5.6): the download, a list held
 * against the map row by row before anything is saved, rows taken out, the save as a new draft,
 * and what a stranger's file cannot do.
 */
import type { WayfindingMapV2 } from '@tinnox/contracts';
import type { CheckedWayfindingMap } from '@tinnox/domain';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { ApiRequestError } from '../../api/client.ts';
import { PLACE_LIST_NOT_UTF8 } from '../../lib/placeList.ts';
import { ToastProvider } from '../../ui/index.ts';
import { PlaceListCard } from './PlaceListCard.tsx';
import { inventedMap, wayfindingMap, wayfindingVersion } from './wayfinding.test-support.ts';

const api = vi.hoisted(() => ({
  getWayfindingVersionDocument: vi.fn(),
  importWayfindingVersion: vi.fn(),
}));
const saveCsv = vi.hoisted(() => vi.fn<(name: string, file: Blob) => Promise<void>>());
vi.mock('../../api/index.ts', () => ({ api }));
vi.mock('../reports/saveCsv.ts', () => ({ saveCsv }));

const MAP = wayfindingMap(1, { name: '../=Yard <b>' });
const DRAFT = wayfindingVersion(2, { importedAt: '2026-12-19T03:00:00.000Z' });
const EARLIER = wayfindingVersion(1, { status: 'earlier' });
const onSaved = vi.fn();
const onReread = vi.fn();

const open = async () => {
  const screen = await render(
    <ToastProvider>
      <PlaceListCard map={MAP} versions={[DRAFT, EARLIER]} onSaved={onSaved} onReread={onReread} />
    </ToastProvider>,
  );
  return screen;
};
const openList = async () => {
  const screen = await open();
  await screen.getByTestId('wayfinding-place-list-open').click();
  const dialog = screen.getByTestId('wayfinding-place-list-dialog');
  await expect.element(dialog.getByTestId('wayfinding-place-list-file')).toBeVisible();
  const choose = (text: BlobPart, name = 'rooms.csv') =>
    userEvent.upload(
      dialog.getByTestId('wayfinding-place-list-file'),
      new File([text], name, { type: 'text/csv' }),
    );
  return { screen, dialog, choose };
};
/** The place of a sent map with this reference. */
const sentPlace = (ref: string) => {
  const checked = api.importWayfindingVersion.mock.calls[0]?.[1] as CheckedWayfindingMap;
  return (checked.map as WayfindingMapV2).places.features.find(
    ({ properties }) => properties.ref === ref,
  )?.properties;
};
const refusal = (status: number, code: 'stale' | 'validation_failed', path?: string) =>
  new ApiRequestError({
    status,
    code,
    message: 'Refused.',
    details: path === undefined ? [] : [{ path, message: 'Not this one. (some_code)' }],
    requestId: 'req_1',
    fromApi: true,
  });

beforeEach(() => {
  api.getWayfindingVersionDocument.mockResolvedValue(inventedMap());
  api.importWayfindingVersion.mockResolvedValue(wayfindingVersion(3));
  saveCsv.mockResolvedValue();
});
afterEach(() => {
  vi.resetAllMocks();
});

const LIST = `Reference,Name,Use,Audience
front-gate,North gate,gate,public
kiosk,Welcome desk,reception,public
plant,Pump room,room,public
nowhere,Lost room,room,public
kiosk-2,,,
`;

describe('a list of places', () => {
  it('shows what every row does, saves the rows that are kept, and shows no hidden place', async () => {
    const { dialog, choose } = await openList();
    const save = dialog.getByTestId('wayfinding-place-list-submit');
    await expect.element(save).toHaveAttribute('aria-disabled', 'true');
    await choose(LIST);
    const summary = dialog.getByTestId('wayfinding-place-list-summary');
    await expect.element(summary).toHaveTextContent('3 places change. 2 rows fit no one place.');
    await expect
      .element(dialog.getByTestId('wayfinding-place-list-unread'))
      .toHaveTextContent('Columns not read: Audience.');
    const kiosk = dialog.getByTestId('wayfinding-place-list-row-3');
    await expect.element(kiosk.getByText('Visitor kiosk')).toBeVisible();
    await expect.element(kiosk.getByText('New name: Welcome desk')).toBeVisible();
    expect(api.importWayfindingVersion).not.toHaveBeenCalled();

    await dialog.getByRole('checkbox', { name: 'Select row 2, Front gate' }).click();
    await expect
      .element(summary)
      .toHaveTextContent('2 of 3 changes chosen. 2 rows fit no one place.');
    await dialog.getByText('Left out (2)').click();
    await expect
      .element(dialog.getByText('The map has no place with the reference “nowhere”.'))
      .toBeVisible();

    await save.click();
    await expect.poll(() => onSaved.mock.calls.length).toBe(1);
    // The version the change started from was the newest of two, and the save says so.
    expect(api.getWayfindingVersionDocument.mock.calls[0]?.slice(0, 2)).toEqual([MAP.id, DRAFT.id]);
    expect(api.importWayfindingVersion.mock.calls[0]?.[0]).toBe(MAP.id);
    expect(api.importWayfindingVersion.mock.calls[0]?.[2]).toBe(2);
    expect(sentPlace('front-gate')?.name).toBe('Front gate');
    expect(sentPlace('kiosk')).toMatchObject({ name: 'Welcome desk', kind: 'information' });
    expect(sentPlace('plant')).toMatchObject({ name: 'Pump room', audience: 'hidden' });
  });

  it('shows text of the file as text, never as markup', async () => {
    const { dialog, choose } = await openList();
    const markup = '<img src=x onerror=alert(1)>';
    await choose(`Reference,Name,${markup}\nkiosk,${markup},\n${markup},Other,\n`, `${markup}.csv`);
    await expect.element(dialog.getByText(`New name: ${markup}`)).toBeVisible();
    await expect.element(dialog.getByText(`Columns not read: ${markup}.`)).toBeVisible();
    await expect.element(dialog.getByText(`Last chosen: ${markup}.csv`)).toBeVisible();
    await dialog.getByText('Left out (1)').click();
    await expect.element(dialog.getByText(/no place with the reference “<img/)).toBeVisible();
    expect(document.querySelector('img')).toBeNull();
  });

  it('says why a file cannot be used, and takes the next one', async () => {
    const { dialog, choose } = await openList();
    const said = dialog.getByTestId('wayfinding-place-list-refusal');
    await choose(new Uint8Array([0x4e, 0xe9]));
    await expect.element(said).toHaveTextContent(PLACE_LIST_NOT_UTF8);
    await choose('Room,Phone\n1,2\n');
    await expect
      .element(said)
      .toHaveTextContent(
        'Row 1: The first row must name the columns: Reference or Room code to find each place, and Name or Use for what to change.',
      );
    await expect
      .element(dialog.getByTestId('wayfinding-place-list-submit'))
      .toHaveAttribute('aria-disabled', 'true');
    await choose('Reference,Name\nkiosk,Desk\n');
    await expect.element(said).not.toBeInTheDocument();
    await expect.element(dialog.getByText('New name: Desk')).toBeVisible();
  });

  it('takes cells pasted from a spreadsheet, until a file is chosen or the field is emptied', async () => {
    const { dialog, choose } = await openList();
    const field = dialog.getByTestId('wayfinding-place-list-paste');
    await field.fill('Reference\tName\nkiosk\t=1+1\n');
    await expect.element(dialog.getByText('New name: =1+1')).toBeVisible();
    await field.fill('');
    await expect
      .element(dialog.getByTestId('wayfinding-place-list-summary'))
      .not.toBeInTheDocument();
    await field.fill('Reference\tName\nkiosk\tDesk\n');
    await expect.element(dialog.getByText('New name: Desk')).toBeVisible();
    await choose('Reference,Name\nkiosk,Counter\n');
    await expect.element(dialog.getByText('New name: Counter')).toBeVisible();
    await expect.element(field).toHaveValue('');
  });

  it('shows fifty rows at a time, and saves the changes of every page', async () => {
    const map = inventedMap();
    const places = map['places'] as { features: { properties: { ref: string } }[] };
    const [gate] = places.features;
    for (let n = 0; n < 60; n += 1) {
      places.features.push({
        ...gate!,
        properties: { ...gate!.properties, ref: `gate-${String(n)}` },
      });
    }
    api.getWayfindingVersionDocument.mockResolvedValue(map);
    const { dialog, choose } = await openList();
    const rows = Array.from({ length: 60 }, (_, n) => `gate-${String(n)},Gate ${String(n)}`);
    await choose(`Reference,Name\n${rows.join('\n')}`);
    await expect.element(dialog.getByTestId('wayfinding-place-list-row-51')).toBeVisible();
    await expect
      .element(dialog.getByTestId('wayfinding-place-list-row-52'))
      .not.toBeInTheDocument();
    await dialog.getByRole('button', { name: 'Next page' }).click();
    await expect.element(dialog.getByTestId('wayfinding-place-list-row-61')).toBeVisible();
    await dialog.getByTestId('wayfinding-place-list-submit').click();
    await expect.poll(() => onSaved.mock.calls.length).toBe(1);
    expect([sentPlace('gate-0')?.name, sentPlace('gate-59')?.name]).toEqual(['Gate 0', 'Gate 59']);
  });

  it('is refused when another version came first, and says to open the list again', async () => {
    api.importWayfindingVersion.mockRejectedValue(refusal(409, 'stale'));
    const { dialog, choose } = await openList();
    await choose('Reference,Name\nkiosk,Desk\n');
    await dialog.getByTestId('wayfinding-place-list-submit').click();
    await expect.element(dialog.getByText('This map has a newer version')).toBeVisible();
    expect(onReread).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('lists the server’s refusal, and offers the save again once a row is taken out', async () => {
    api.importWayfindingVersion.mockRejectedValue(
      refusal(400, 'validation_failed', 'places.features.1'),
    );
    const { dialog, choose } = await openList();
    await choose('Reference,Name\nkiosk,Desk\nfront-gate,Gate\n');
    const save = dialog.getByTestId('wayfinding-place-list-submit');
    await save.click();
    await expect.element(dialog.getByText('These changes cannot be saved')).toBeVisible();
    await expect.element(dialog.getByText('Not this one.')).toBeVisible();
    await expect.element(save).toHaveAttribute('aria-disabled', 'true');
    await dialog.getByRole('checkbox', { name: 'Select row 2, Visitor kiosk' }).click();
    await expect.element(save).not.toHaveAttribute('aria-disabled');
  });
});

describe('the download', () => {
  it('holds every place, hidden ones too, under a name with nothing of the map in it', async () => {
    const screen = await open();
    await screen.getByTestId('wayfinding-place-list-download').click();
    await expect.poll(() => saveCsv.mock.calls.length).toBe(1);
    const [name, file] = saveCsv.mock.calls[0]!;
    expect(name).toBe('map-places.csv');
    expect(await file.text()).toBe(
      [
        '"Reference","Building","Level","Room code","Name","Use"',
        '"front-gate","","Ground","","Front gate","gate"',
        '"kiosk","","Ground","","Visitor kiosk","information"',
        '"plant","","Ground","","Plant room","room"',
        '',
      ].join('\r\n'),
    );
  });

  it('says when the places could not be read', async () => {
    api.getWayfindingVersionDocument.mockRejectedValue(new Error('The server is away.'));
    const screen = await open();
    await screen.getByTestId('wayfinding-place-list-download').click();
    await expect.element(screen.getByText('The map’s places could not be read')).toBeVisible();
    expect(saveCsv).not.toHaveBeenCalled();
  });
});
