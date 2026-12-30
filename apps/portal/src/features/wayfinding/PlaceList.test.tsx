/**
 * A map's places as a spreadsheet (docs/wayfinding-plan.md step 5.6): the download, a list held
 * against the map row by row before anything is saved, rows taken out, the save as a new draft,
 * and what a stranger's file cannot do.
 */
import type { WayfindingMapV2, WayfindingVersionDto } from '@tinnox/contracts';
import { assertCheckedWayfindingMap, type CheckedWayfindingMap } from '@tinnox/domain';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent, type Locator } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { ApiRequestError } from '../../api/client.ts';
import { PLACE_LIST_NOT_UTF8, PLACE_LIST_SEVERAL } from '../../lib/placeList.ts';
import { Dialog, ToastProvider } from '../../ui/index.ts';
import { PlaceListCard } from './PlaceListCard.tsx';
import {
  dragFiles,
  inventedMap,
  wayfindingMap,
  wayfindingVersion,
  withRoom,
} from './wayfinding.test-support.ts';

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

const card = (versions: readonly WayfindingVersionDto[], canWrite: boolean) => (
  <ToastProvider>
    <PlaceListCard
      map={MAP}
      versions={versions}
      canWrite={canWrite}
      onSaved={onSaved}
      onReread={onReread}
    />
  </ToastProvider>
);
const open = async (versions: readonly WayfindingVersionDto[] = [DRAFT, EARLIER]) =>
  render(card(versions, true));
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
    // Names repeat on a map: the reference tells two places of one name apart.
    await expect.element(kiosk.getByText('Reference kiosk')).toBeVisible();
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

  it('keeps a row out while the pasted list is changed, and saves nothing on Enter at a row', async () => {
    const { dialog } = await openList();
    const field = dialog.getByTestId('wayfinding-place-list-paste');
    await field.fill('Reference\tName\nkiosk\tDesk\nfront-gate\tGate 1\n');
    const out = dialog.getByRole('checkbox', { name: /row 3/ });
    await out.click();
    await expect.element(out).not.toBeChecked();
    // One more letter in the other row: the row taken out stays out, the other stays in.
    await field.fill('Reference\tName\nkiosk\tDesks\nfront-gate\tGate 1\n');
    await expect.element(dialog.getByText('New name: Desks')).toBeVisible();
    await expect.element(out).not.toBeChecked();
    await expect.element(dialog.getByRole('checkbox', { name: /row 2/ })).toBeChecked();
    // Enter at a checkbox or at "Rows to show" is not "Save as draft".
    await userEvent.type(out, '{Enter}');
    await userEvent.type(dialog.getByRole('radio', { name: /Changes/ }), '{Enter}');
    expect(api.importWayfindingVersion).not.toHaveBeenCalled();
    await dialog.getByTestId('wayfinding-place-list-submit').click();
    await expect.poll(() => api.importWayfindingVersion.mock.calls.length).toBe(1);
    expect(sentPlace('kiosk')).toHaveProperty('name', 'Desks');
    expect(sentPlace('front-gate')).toHaveProperty('name', 'Front gate');
  });

  it('keeps a place out, not a row number, when a line is pasted above it', async () => {
    const { dialog } = await openList();
    const field = dialog.getByTestId('wayfinding-place-list-paste');
    await field.fill('Reference\tName\nkiosk\tDesk\nfront-gate\tGate 1\n');
    await dialog.getByRole('checkbox', { name: /row 3, Front gate/ }).click();
    // The gate's line now comes first: it is row 2, and the kiosk's is row 3.
    await field.fill('Reference\tName\nfront-gate\tGate 1\nkiosk\tDesk\n');
    await expect
      .element(dialog.getByRole('checkbox', { name: /row 2, Front gate/ }))
      .not.toBeChecked();
    await expect
      .element(dialog.getByRole('checkbox', { name: /row 3, Visitor kiosk/ }))
      .toBeChecked();
    await dialog.getByTestId('wayfinding-place-list-submit').click();
    await expect.poll(() => api.importWayfindingVersion.mock.calls.length).toBe(1);
    expect(sentPlace('kiosk')).toHaveProperty('name', 'Desk');
    expect(sentPlace('front-gate')).toHaveProperty('name', 'Front gate');
  });

  it('keeps a place out while the pasted text cannot be read for a moment', async () => {
    const { dialog } = await openList();
    const field = dialog.getByTestId('wayfinding-place-list-paste');
    const LIST = 'Reference\tName\nkiosk\tDesk\nfront-gate\tGate 1\n';
    await field.fill(LIST);
    await dialog.getByRole('checkbox', { name: /row 3, Front gate/ }).click();
    // A quotation mark typed and not yet closed: the list cannot be read, and shows no row.
    await field.fill('Reference\tName\nkiosk\t"Desk\nfront-gate\tGate 1\n');
    await expect.element(dialog.getByRole('checkbox', { name: /row 3/ })).not.toBeInTheDocument();
    await field.fill(LIST);
    await expect
      .element(dialog.getByRole('checkbox', { name: /row 3, Front gate/ }))
      .not.toBeChecked();
    await expect
      .element(dialog.getByRole('checkbox', { name: /row 2, Visitor kiosk/ }))
      .toBeChecked();
  });

  it('says what the form is not for, and that a list shows no hidden place', async () => {
    const { dialog } = await openList();
    await expect
      .element(
        dialog.getByText(
          'It is for rooms and shops. Do not use a list of staff or other people: their names would be on the map.',
        ),
      )
      .toBeVisible();
    await expect
      .element(
        dialog.getByText(
          'A list cannot remove, move or hide a place, or show a hidden one to visitors. The Audience column of a download says who sees each place, and is not read back.',
        ),
      )
      .toBeVisible();
  });

  it('shows the use a place had, and what a row says that is not taken', async () => {
    const { dialog, choose } = await openList();
    await choose('Reference,Code,Name,Use\nkiosk,K1,,cafe\nplant,,Pump room,helipad\n');
    await expect.element(dialog.getByText('New use: Café, was Information')).toBeVisible();
    await expect
      .element(
        dialog.getByText('A list does not change room codes: the map has none for this place.'),
      )
      .toBeVisible();
    await expect
      .element(dialog.getByText('“helipad” is not a use the map knows, so the use stays as it is.'))
      .toBeVisible();
  });

  it('T24: says before the save that a room is renamed with its place, while the row is kept', async () => {
    api.getWayfindingVersionDocument.mockResolvedValue(withRoom(inventedMap(), 'Visitor kiosk'));
    const { dialog, choose } = await openList();
    await choose('Reference,Name\nkiosk,Welcome desk\nfront-gate,North gate\n');
    const follow = dialog.getByTestId('wayfinding-place-list-rooms-follow');
    await expect
      .element(follow)
      .toHaveTextContent(
        'The room “Visitor kiosk” (Ground) is renamed “Welcome desk” with its place.',
      );
    await expect.element(dialog.getByText('Rooms that follow their places')).toBeVisible();
    // Nothing is left behind, so nothing is said of rooms that do not follow.
    await expect.element(dialog.getByTestId('wayfinding-place-list-rooms')).not.toBeInTheDocument();
    await dialog.getByRole('checkbox', { name: 'Select row 2, Visitor kiosk' }).click();
    await expect.element(follow).not.toBeInTheDocument();
  });

  it('T24: saves the room under the new name with its place', async () => {
    api.getWayfindingVersionDocument.mockResolvedValue(withRoom(inventedMap(), 'Visitor kiosk'));
    const { dialog, choose } = await openList();
    await choose('Reference,Name\nkiosk,Welcome desk\n');
    await dialog.getByTestId('wayfinding-place-list-submit').click();
    await expect.poll(() => api.importWayfindingVersion.mock.calls.length).toBe(1);
    const checked = api.importWayfindingVersion.mock.calls[0]?.[1] as CheckedWayfindingMap;
    expect(
      (checked.map as WayfindingMapV2).areas.features.map(({ properties }) => properties),
    ).toMatchObject([{ ref: 'room', name: 'Welcome desk', audience: 'public' }]);
  });

  it('T24: says a room of another name that does not follow, apart from those that do', async () => {
    api.getWayfindingVersionDocument.mockResolvedValue(withRoom(inventedMap(), 'Store'));
    const { dialog, choose } = await openList();
    await choose('Reference,Name\nkiosk,Welcome desk\n');
    await expect
      .element(dialog.getByTestId('wayfinding-place-list-rooms'))
      .toHaveTextContent(
        'The room “Store” keeps its name on the visitors’ map (Ground), although its place is now “Welcome desk”.',
      );
    await expect.element(dialog.getByText('Rooms that do not follow their places')).toBeVisible();
    await expect
      .element(dialog.getByTestId('wayfinding-place-list-rooms-follow'))
      .not.toBeInTheDocument();
  });

  it.each([
    ['that follow', 'Visitor kiosk', 'wayfinding-place-list-rooms-follow'],
    ['that do not follow', 'Store', 'wayfinding-place-list-rooms'],
  ])(
    'has a screen reader say the rooms %s, once, when a list is added or a row put back',
    async (_which, room, id) => {
      api.getWayfindingVersionDocument.mockResolvedValue(withRoom(inventedMap(), room));
      const { dialog, choose } = await openList();
      // The region is there before the list: what comes into it later is what is said.
      const result = dialog.getByTestId('wayfinding-place-list-result').element();
      expect(result).toHaveAttribute('aria-live', 'polite');
      await choose('Reference,Name\nkiosk,Welcome desk\n');
      const lines = dialog.getByTestId(id);
      await expect.element(lines).toBeVisible();
      // Nothing between the lines and the region announces on its own, which would say them twice.
      const announcer = '[aria-live], [role="status"], [role="alert"]';
      expect(lines.element().closest(announcer)).toBe(result);
      const row = dialog.getByRole('checkbox', { name: 'Select row 2, Visitor kiosk' });
      await row.click();
      await expect.element(lines).not.toBeInTheDocument();
      await row.click();
      expect(lines.element().closest(announcer)).toBe(result);
    },
  );

  it('does not read the refused rows out with them: the notice above says to look below', async () => {
    api.importWayfindingVersion.mockRejectedValue(
      refusal(400, 'validation_failed', 'places.features.1'),
    );
    const { dialog, choose } = await openList();
    await choose('Reference,Name\nkiosk,Desk\n');
    await dialog.getByTestId('wayfinding-place-list-submit').click();
    const faults = dialog.getByTestId('wayfinding-place-list-faults');
    await expect.element(faults).toBeVisible();
    expect(faults.element().closest('[aria-live]')?.getAttribute('aria-live') ?? 'off').toBe('off');
    await expect.element(dialog.getByText('These changes cannot be saved')).toBeVisible();
  });

  it('opens on the rows left out when no row changes a place', async () => {
    const { dialog, choose } = await openList();
    await choose('Reference,Name\nkiosk,Visitor kiosk\nnowhere,Lost\n');
    await expect.element(dialog.getByRole('radio', { name: 'Left out (1)' })).toBeChecked();
    await expect.element(dialog.getByText('Not matched')).toBeVisible();
  });

  it('counts the columns it does not read past the tenth', async () => {
    const { dialog, choose } = await openList();
    const extra = Array.from({ length: 13 }, (_, n) => `X${String(n)}`);
    await choose(`Reference,Name,${extra.join(',')}\nkiosk,Desk\n`);
    await expect
      .element(dialog.getByTestId('wayfinding-place-list-unread'))
      .toHaveTextContent('Columns not read: X0, X1, X2, X3, X4, X5, X6, X7, X8, X9 and 3 more.');
  });

  it('takes the same file again once it was changed', async () => {
    const { dialog, choose } = await openList();
    await choose('Reference,Name\nkiosk,Desk\n');
    await expect.element(dialog.getByText('New name: Desk')).toBeVisible();
    // A browser sends no change for a file its picker still holds.
    expect(
      (dialog.getByTestId('wayfinding-place-list-file').element() as HTMLInputElement).files,
    ).toHaveLength(0);
    await choose('Reference,Name\nkiosk,Counter\n');
    await expect.element(dialog.getByText('New name: Counter')).toBeVisible();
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
    // Another list starts on its first page.
    await choose(`Reference,Name\n${rows.join('\n')}`, 'again.csv');
    await expect.element(dialog.getByTestId('wayfinding-place-list-row-2')).toBeVisible();
    await expect
      .element(dialog.getByTestId('wayfinding-place-list-row-61'))
      .not.toBeInTheDocument();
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
    // The server names a place by its number in the map: the member reads its row and its name.
    await expect
      .element(dialog.getByTestId('wayfinding-place-list-faults').getByText('Row 2 Visitor kiosk'))
      .toBeVisible();
    await expect.element(save).toHaveAttribute('aria-disabled', 'true');
    await dialog.getByRole('checkbox', { name: 'Select row 2, Visitor kiosk' }).click();
    await expect.element(save).not.toHaveAttribute('aria-disabled');
  });
});

describe('a slow read of a chosen list', () => {
  /** The first read of a file waits for `finish`; every later one answers at once. */
  function holdFirstRead(): { finish: () => void } {
    const read = File.prototype.arrayBuffer;
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(File.prototype, 'arrayBuffer').mockImplementationOnce(async function (this: File) {
      await held;
      return read.call(this);
    });
    return { finish: () => release?.() };
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('never replaces the list chosen after it', async () => {
    const first = holdFirstRead();
    const { dialog, choose } = await openList();
    await choose('Reference,Name\nkiosk,Desk\n', 'old.csv');
    await choose('Reference,Name\nkiosk,Counter\n', 'new.csv');
    await expect.element(dialog.getByText('New name: Counter')).toBeVisible();
    first.finish();
    await settle();
    await expect.element(dialog.getByText('New name: Counter')).toBeVisible();
    await expect.element(dialog.getByText('Last chosen: new.csv')).toBeVisible();
    expect(dialog.getByText('New name: Desk').query()).toBeNull();
  });

  it('shows nothing in the next opening when it ends after the window was closed', async () => {
    const first = holdFirstRead();
    const { screen, dialog, choose } = await openList();
    await choose('Reference,Name\nkiosk,Desk\n', 'old.csv');
    await expect.element(dialog.getByText('Reading the list…')).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await screen.getByTestId('wayfinding-place-list-open').click();
    await expect.element(dialog.getByTestId('wayfinding-place-list-file')).toBeVisible();
    expect(dialog.getByText('Reading the list…').query()).toBeNull();
    first.finish();
    await settle();
    expect(dialog.getByText('New name: Desk').query()).toBeNull();
    expect(dialog.getByTestId('wayfinding-place-list-summary').query()).toBeNull();
    await expect
      .element(dialog.getByTestId('wayfinding-place-list-submit'))
      .toHaveAttribute('aria-disabled', 'true');
  });
});

describe('leaving the list: "Discard what you entered?" (Michael, 24 December 2026)', () => {
  const isOpen = (dialog: Locator) => dialog.query()?.hasAttribute('open') ?? false;

  it('asks before a window with a list in it is closed, keeps the list on "Keep editing" and drops it on "Discard"', async () => {
    const { screen, dialog, choose } = await openList();
    await choose(LIST);
    await dialog.getByRole('checkbox', { name: 'Select row 2, Front gate' }).click();
    const summary = dialog.getByTestId('wayfinding-place-list-summary');
    const question = screen.getByTestId('wayfinding-place-list-discard');
    const ways = [
      () => dialog.getByRole('button', { name: 'Cancel' }).click(),
      () => dialog.getByRole('button', { name: 'Close' }).click(),
      () => userEvent.type(dialog.getByTestId('wayfinding-place-list-paste'), '{Escape}'),
    ];
    for (const leave of ways) {
      await leave();
      await expect.element(question.getByText('Discard what you entered?')).toBeVisible();
      await expect
        .element(question.getByText('Nothing is saved, and the list in this window is lost.'))
        .toBeVisible();
      await question.getByRole('button', { name: 'Keep editing' }).click();
      await expect.poll(() => isOpen(question)).toBe(false);
      expect(isOpen(dialog)).toBe(true);
      // The row taken out is still out.
      await expect
        .element(summary)
        .toHaveTextContent('2 of 3 changes chosen. 2 rows fit no one place.');
    }
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await question.getByRole('button', { name: 'Discard' }).click();
    await expect.poll(() => isOpen(dialog)).toBe(false);
    expect(isOpen(question)).toBe(false);
    expect(api.importWayfindingVersion).not.toHaveBeenCalled();
    // The next opening holds no list.
    await screen.getByTestId('wayfinding-place-list-open').click();
    await expect.element(dialog.getByTestId('wayfinding-place-list-file')).toBeVisible();
    expect(summary.query()).toBeNull();
  });

  it('asks about a pasted list too, and nothing once the field is emptied or with no list at all', async () => {
    const { screen, dialog } = await openList();
    const question = screen.getByTestId('wayfinding-place-list-discard');
    const paste = dialog.getByTestId('wayfinding-place-list-paste');
    await paste.fill('Reference\tName\nkiosk\tDesk\n');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect.element(question.getByText('Discard what you entered?')).toBeVisible();
    await question.getByRole('button', { name: 'Keep editing' }).click();
    await paste.fill('');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect.poll(() => isOpen(dialog)).toBe(false);
    expect(isOpen(question)).toBe(false);

    await screen.getByTestId('wayfinding-place-list-open').click();
    await expect.poll(() => isOpen(dialog)).toBe(true);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect.poll(() => isOpen(dialog)).toBe(false);
    expect(isOpen(question)).toBe(false);
  });

  it('closes without a question once the draft was saved', async () => {
    const { screen, dialog, choose } = await openList();
    await choose(LIST);
    await dialog.getByTestId('wayfinding-place-list-submit').click();
    await expect.poll(() => onSaved.mock.calls.length).toBe(1);
    await expect.poll(() => isOpen(dialog)).toBe(false);
    expect(isOpen(screen.getByTestId('wayfinding-place-list-discard'))).toBe(false);
  });
});

describe('a list dragged onto the window (CMS-176)', () => {
  const csv = (text: string, name: string) => new File([text], name, { type: 'text/csv' });

  it('is read as a chosen one is, and one of several is not picked for the member', async () => {
    const { dialog } = await openList();
    await expect.element(dialog.getByText('or drag it onto this window')).toBeVisible();
    dragFiles(document.body, [csv(LIST, 'rooms.csv')]);
    await expect
      .element(dialog.getByTestId('wayfinding-place-list-summary'))
      .toHaveTextContent('3 places change. 2 rows fit no one place.');
    await expect.element(dialog.getByText('Last chosen: rooms.csv')).toBeVisible();

    dragFiles(document.body, [csv(LIST, 'one.csv'), csv(LIST, 'two.csv')]);
    await expect
      .element(dialog.getByTestId('wayfinding-place-list-refusal'))
      .toHaveTextContent(PLACE_LIST_SEVERAL);
    await expect.element(dialog.getByText('Last chosen: 2 files')).toBeVisible();
  });

  it('changes nothing while the draft is being saved', async () => {
    api.importWayfindingVersion.mockReturnValue(new Promise(() => undefined));
    const { dialog, choose } = await openList();
    await choose(LIST);
    await dialog.getByTestId('wayfinding-place-list-submit').click();
    await expect.element(dialog.getByTestId('wayfinding-place-list-file')).toBeDisabled();
    const other = csv(LIST, 'other.csv');
    dragFiles(document.body, [other], false);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(dialog.getByText('Drop the file to read it').query()).toBeNull();
    const read = vi.spyOn(File.prototype, 'arrayBuffer');
    expect(dragFiles(document.body, [other]).defaultPrevented).toBe(true);
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
    await expect.element(dialog.getByText('Last chosen: rooms.csv')).toBeVisible();
  });

  it('never goes to two windows: the list does not open over one opened while its map was read', async () => {
    let answer: (value: unknown) => void = () => undefined;
    api.getWayfindingVersionDocument.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const page = (other: boolean) => (
      <>
        {card([DRAFT], true)}
        <Dialog open={other} onClose={() => undefined} title="Another window">
          <p>Opened meanwhile</p>
        </Dialog>
      </>
    );
    const screen = await render(page(false));
    const button = screen.getByTestId('wayfinding-place-list-open');
    await button.click();
    await screen.rerender(page(true));
    await expect.element(screen.getByText('Opened meanwhile')).toBeVisible();
    answer(inventedMap());
    await expect.element(button).not.toHaveAttribute('aria-busy', 'true');
    const dialog = screen.getByTestId('wayfinding-place-list-dialog');
    expect(dialog.query()?.hasAttribute('open') ?? false).toBe(false);
    await screen.rerender(page(false));
    await button.click();
    await expect.element(dialog.getByTestId('wayfinding-place-list-file')).toBeVisible();
  });

  it('let go over the paste field is read, not pasted', async () => {
    const { dialog } = await openList();
    const paste = dialog.getByTestId('wayfinding-place-list-paste');
    dragFiles(paste.element(), [csv(LIST, 'rooms.csv')], false);
    await expect.element(dialog.getByText('Drop the file to read it')).toBeVisible();
    const event = dragFiles(paste.element(), [csv(LIST, 'rooms.csv')]);
    expect(event.defaultPrevented).toBe(true);
    await expect.element(dialog.getByText('Last chosen: rooms.csv')).toBeVisible();
    await expect.element(paste).toHaveValue('');
  });

  it('changes nothing while the window asks "Discard what you entered?", and none while closed', async () => {
    const { screen, dialog, choose } = await openList();
    await choose(LIST);
    await expect.element(dialog.getByText('Last chosen: rooms.csv')).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    const question = screen.getByTestId('wayfinding-place-list-discard');
    await expect.element(question).toBeVisible();
    dragFiles(document.body, [csv(LIST, 'other.csv')], false);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(dialog.getByText('Drop the file to read it').query()).toBeNull();
    dragFiles(document.body, [csv(LIST, 'other.csv')]);
    await question.getByRole('button', { name: 'Keep editing' }).click();
    await expect.element(dialog.getByText('Last chosen: rooms.csv')).toBeVisible();

    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await question.getByRole('button', { name: 'Discard' }).click();
    const event = dragFiles(document.body, [csv(LIST, 'other.csv')]);
    expect(event.defaultPrevented).toBe(true);
    await screen.getByTestId('wayfinding-place-list-open').click();
    await expect.element(dialog.getByTestId('wayfinding-place-list-file')).toBeVisible();
    expect(dialog.getByText(/Last chosen/).query()).toBeNull();
  });
});

describe('the versions a map may have', () => {
  const versions = (count: number) =>
    Array.from({ length: count }, (_, n) => wayfindingVersion(count - n));

  it('says how many are left from the fortieth, and not before', async () => {
    const before = await open(versions(39));
    await expect.element(before.getByTestId('wayfinding-place-list-open')).toBeVisible();
    expect(before.getByTestId('places-few-left').query()).toBeNull();
    await before.unmount();
    const screen = await open(versions(40));
    await expect.element(screen.getByText('Few versions are left')).toBeVisible();
    await expect
      .element(screen.getByTestId('places-few-left'))
      .toHaveTextContent(
        'Every save adds a version. This map has 40 of the 50 it may have, so make your changes together, then save once.',
      );
    await expect
      .element(screen.getByTestId('wayfinding-place-list-open'))
      .not.toHaveAttribute('aria-disabled');
  });

  it('takes no list at the fiftieth, and still gives the download', async () => {
    const screen = await open(versions(50));
    await expect
      .element(screen.getByTestId('places-full'))
      .toHaveTextContent(
        'It has 50 versions, the most a map may have, and every save adds one. Ask TINNOX to remove old ones.',
      );
    await expect
      .element(screen.getByTestId('wayfinding-place-list-open'))
      .toHaveAttribute('aria-disabled', 'true');
    await screen.getByTestId('wayfinding-place-list-download').click();
    await expect.poll(() => saveCsv.mock.calls.length).toBe(1);
  });
});

describe('a map that cannot be changed now', () => {
  it('keeps an open list and its rows when that comes while the member is away', async () => {
    api.getWayfindingVersionDocument.mockResolvedValue(inventedMap());
    const { screen, dialog, choose } = await openList();
    await choose('Reference,Name\nkiosk,Help desk\n');
    await expect.element(dialog.getByText('1 place changes.')).toBeVisible();
    await screen.rerender(card([DRAFT, EARLIER], false));
    await expect.element(dialog.getByText('1 place changes.')).toBeVisible();
    // No other list can be started: the one open is the member's to close.
    expect(screen.getByTestId('wayfinding-place-list-open').query()).toBeNull();
  });

  it('gives the download, a read, and no way to update', async () => {
    api.getWayfindingVersionDocument.mockResolvedValue(inventedMap());
    const screen = await render(card([DRAFT, EARLIER], false));
    await expect
      .element(
        screen.getByText(
          'Download the places with their names and uses. The file also holds the places hidden from visitors, so share it with care.',
        ),
      )
      .toBeVisible();
    expect(screen.getByTestId('wayfinding-place-list-open').query()).toBeNull();
    await screen.getByTestId('wayfinding-place-list-download').click();
    await expect.poll(() => saveCsv.mock.calls.length).toBe(1);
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
        '"Reference","Building","Level","Room code","Name","Use","Audience"',
        '"front-gate","","Ground","","Front gate","gate","public"',
        '"kiosk","","Ground","","Visitor kiosk","information","public"',
        '"plant","","Ground","","Plant room","room","hidden"',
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

describe('adding places from a CSV list', () => {
  const header = 'Reference,Name,Use,Latitude,Longitude,Audience\n';
  const studio = ',Studio,room,-30.00001,135.00010,public\n';
  const counter = ',Counter,Café,-30.0000,135.00012,public\n';
  const kiosk = 'kiosk,Welcome desk,shop,-30.00008,135.00017,hidden\n';
  const save = (dialog: Locator) => dialog.getByTestId('wayfinding-place-list-submit');
  const added = () => {
    const value: unknown = api.importWayfindingVersion.mock.calls[0]?.[1];
    assertCheckedWayfindingMap(value);
    return value.map.places.features.slice(3);
  };

  it('explains both columns and separates ticked new places from changes and left-out rows', async () => {
    const { dialog, choose } = await openList();
    await expect
      .element(dialog.getByText(/Latitude and Longitude.*New places start hidden/))
      .toBeVisible();
    await choose(header + studio + counter + kiosk + ',Library,room,-32.00001,135.00010,public\n');
    const summary = dialog.getByTestId('wayfinding-place-list-summary');
    await expect
      .element(summary)
      .toHaveTextContent(
        '2 new places. 1 place changes. 1 row is refused. 1 row holds something a list does not change.',
      );
    await expect.element(dialog.getByRole('radio', { name: 'New places (2)' })).toBeChecked();
    const row = dialog.getByTestId('wayfinding-place-list-row-2');
    for (const text of [
      'Studio',
      'Ground',
      'Room · Starts hidden',
      'Latitude -30.00001, Longitude 135.00010.',
    ]) {
      await expect.element(row.getByText(text, { exact: true })).toBeVisible();
    }
    await expect
      .element(dialog.getByTestId('wayfinding-place-list-row-3').getByText(/10 m off or more/))
      .toBeVisible();
    const tick = dialog.getByRole('checkbox', { name: 'Select row 3, Counter' });
    await expect.element(tick).toBeChecked();
    await tick.click();
    await expect
      .element(summary)
      .toHaveTextContent(
        '1 of 2 new places chosen. 1 place changes. 1 row is refused. 1 row holds something a list does not change.',
      );
    await dialog.getByRole('radio', { name: 'Left out (1)' }).click();
    await expect
      .element(dialog.getByTestId('wayfinding-place-list-row-5').getByText(/outside.*Ground/))
      .toBeVisible();
    await dialog.getByRole('radio', { name: 'Changes (1)' }).click();
    await expect
      .element(dialog.getByRole('checkbox', { name: 'Select row 4, Visitor kiosk' }))
      .toBeChecked();
    await expect
      .element(
        dialog.getByTestId('wayfinding-place-list-row-4').getByText(/A list does not move places/),
      )
      .toBeVisible();
    expect(api.importWayfindingVersion).not.toHaveBeenCalled();
    await save(dialog).click();
    await expect.poll(() => onSaved.mock.calls.length).toBe(1);
    expect(api.importWayfindingVersion).toHaveBeenCalledTimes(1);
    expect(api.importWayfindingVersion.mock.calls[0]).toHaveLength(3);
    expect(api.importWayfindingVersion.mock.calls[0]?.[2]).toBe(2);
    expect(sentPlace('kiosk')).toMatchObject({
      name: 'Welcome desk',
      kind: 'shop',
      audience: 'public',
    });
    expect(added()).toMatchObject([
      {
        geometry: { coordinates: [135.0001, -30.00001] },
        properties: {
          name: 'Studio',
          level: 'ground',
          kind: 'room',
          audience: 'hidden',
          code: null,
        },
      },
    ]);
    expect(added()[0]?.properties.ref).toMatch(/^place-/);
  });

  it('keeps a new place unticked through reordering, a broken paste and edits to a namesake', async () => {
    const { dialog } = await openList();
    const field = dialog.getByTestId('wayfinding-place-list-paste');
    const other = ',Studio,room,-30.00001,135.00022,\n';
    await field.fill(header + studio + other);
    await dialog.getByRole('checkbox', { name: 'Select row 2, Studio' }).click();
    await field.fill(header + other + studio);
    await expect
      .element(dialog.getByRole('checkbox', { name: 'Select row 2, Studio' }))
      .toBeChecked();
    await expect
      .element(dialog.getByRole('checkbox', { name: 'Select row 3, Studio' }))
      .not.toBeChecked();
    await field.fill(header + '",');
    await expect.element(dialog.getByTestId('wayfinding-place-list-refusal')).toBeVisible();
    await field.fill(header + counter + other.replace('room', 'shop') + studio);
    await expect
      .element(dialog.getByRole('checkbox', { name: 'Select row 4, Studio' }))
      .not.toBeChecked();
    await expect
      .element(dialog.getByRole('checkbox', { name: 'Select row 3, Studio' }))
      .toBeChecked();
    await save(dialog).click();
    await expect.poll(() => onSaved.mock.calls.length).toBe(1);
    expect(added().map(({ geometry }) => geometry.coordinates)).toEqual([
      [135.00012, -30],
      [135.00022, -30.00001],
    ]);
  });

  it('checks the path at Save, names its row and sends nothing until that row is left out', async () => {
    const { dialog, choose } = await openList();
    await choose(header + kiosk + studio + ',Far room,room,-30.00049,135.00015,\n');
    const faults = dialog.getByTestId('wayfinding-place-list-faults');
    await expect.element(dialog.getByRole('radio', { name: 'New places (2)' })).toBeChecked();
    await expect.element(faults).not.toBeInTheDocument();
    await save(dialog).click();
    await expect.element(faults.getByText('Row 4 Far room')).toBeVisible();
    await expect.element(faults.getByText(/more than 50 m from every path/)).toBeVisible();
    expect(api.importWayfindingVersion).not.toHaveBeenCalled();
    await dialog.getByRole('checkbox', { name: 'Select row 4, Far room' }).click();
    await expect.element(faults).not.toBeInTheDocument();
    await save(dialog).click();
    await expect.poll(() => onSaved.mock.calls.length).toBe(1);
    expect(added().map(({ properties }) => properties.name)).toEqual(['Studio']);
    expect(sentPlace('kiosk')?.name).toBe('Welcome desk');
  });

  it('keeps the other refused rows named when one of them is taken out', async () => {
    const { dialog, choose } = await openList();
    const far = (name: string) => `,${name},room,-30.00049,135.00015,\n`;
    await choose(header + far('Far A') + far('Far B') + studio);
    await save(dialog).click();
    const faults = dialog.getByTestId('wayfinding-place-list-faults');
    await expect.element(faults.getByText('Row 2 Far A')).toBeVisible();
    await dialog.getByRole('checkbox', { name: 'Select row 2, Far A' }).click();
    await expect.element(faults.getByText('Row 2 Far A')).not.toBeInTheDocument();
    await expect.element(faults.getByText('Row 3 Far B')).toBeVisible();
    await expect.element(save(dialog)).toHaveAttribute('aria-disabled', 'true');
    await dialog.getByRole('checkbox', { name: 'Select row 3, Far B' }).click();
    await expect.element(faults).not.toBeInTheDocument();
    await save(dialog).click();
    await expect.poll(() => onSaved.mock.calls.length).toBe(1);
    expect(added().map(({ properties }) => properties.name)).toEqual(['Studio']);
  });

  it('opens on Changes and says so when a row makes a place an emergency place', async () => {
    const { dialog, choose } = await openList();
    await choose(`${header}${studio}kiosk,,AED,-30.00008,135.00017,\n`);
    await expect.element(dialog.getByRole('radio', { name: 'Changes (1)' })).toBeChecked();
    await expect
      .element(dialog.getByTestId('wayfinding-place-list-summary'))
      .toHaveTextContent(
        '1 new place. 1 place changes. 1 change makes a place a defibrillator, a first aid room or an assembly point, or stops it being one. Check it under Changes. 1 row holds something a list does not change.',
      );
  });

  it('shows the code of a new place, and names the rows left out as duplicates', async () => {
    const { dialog, choose } = await openList();
    const twin = ',,Twin,room,-30.00001,135.00022\n';
    await choose(
      `Reference,Code,Name,Use,Latitude,Longitude\n,Z-9,Studio,room,-30.00001,135.00010\n${twin}${twin}`,
    );
    await expect
      .element(dialog.getByTestId('wayfinding-place-list-row-2').getByText(/Z-9/))
      .toBeVisible();
    await dialog.getByRole('radio', { name: 'Left out (2)' }).click();
    await expect
      .element(dialog.getByTestId('wayfinding-place-list-row-3').getByText('Twin', { exact: true }))
      .toBeVisible();
  });

  it('keeps a row of the second page unticked while the text changes', async () => {
    const { dialog } = await openList();
    const field = dialog.getByTestId('wayfinding-place-list-paste');
    const rows = Array.from(
      { length: 51 },
      (_, n) => `,New ${String(n)},room,-30.00001,135.00016,\n`,
    );
    const next = dialog.getByRole('button', { name: 'Next page' });
    const last = dialog.getByRole('checkbox', { name: 'Select row 52, New 50' });
    await field.fill(header + rows.join(''));
    await next.click();
    await last.click();
    await field.fill(`${header}${rows.join('')} `);
    await next.click();
    await expect.element(last).not.toBeChecked();
  });

  it('shows the checker’s one overflow sentence for more than one hundred path faults', async () => {
    const { dialog, choose } = await openList();
    const rows = Array.from(
      { length: 101 },
      (_, i) => `,Far ${String(i)},room,-30.00049,135.00015,\n`,
    );
    await choose(header + rows.join(''));
    await expect.element(dialog.getByRole('radio', { name: 'New places (101)' })).toBeChecked();
    await save(dialog).click();
    const faults = dialog.getByTestId('wayfinding-place-list-faults');
    await expect.element(faults).toBeVisible();
    expect(faults.getByRole('listitem').elements()).toHaveLength(101);
    expect(
      faults
        .getByText('More places were refused for the same reasons than are listed here.')
        .elements(),
    ).toHaveLength(1);
    expect(api.importWayfindingVersion).not.toHaveBeenCalled();
  });

  it('maps a server fault back to its new row after taking out an earlier addition', async () => {
    api.importWayfindingVersion.mockRejectedValue(
      refusal(400, 'validation_failed', 'places.features.3'),
    );
    const { dialog, choose } = await openList();
    await choose(header + studio + kiosk + counter);
    await dialog.getByRole('checkbox', { name: 'Select row 2, Studio' }).click();
    await save(dialog).click();
    const faults = dialog.getByTestId('wayfinding-place-list-faults');
    await expect.element(faults.getByText('Row 4 Counter')).toBeVisible();
    await expect.element(faults.getByText('Not this one.', { exact: true })).toBeVisible();
    await expect.element(save(dialog)).toHaveAttribute('aria-disabled', 'true');
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('keeps the list and stores nothing when a colleague saved first', async () => {
    api.importWayfindingVersion.mockRejectedValueOnce(refusal(409, 'stale'));
    const { dialog, choose } = await openList();
    await choose(header + studio + kiosk);
    await expect
      .element(dialog.getByRole('checkbox', { name: 'Select row 2, Studio' }))
      .toBeChecked();
    await save(dialog).click();
    await expect.element(dialog.getByText('This map has a newer version')).toBeVisible();
    await expect
      .element(dialog.getByRole('checkbox', { name: 'Select row 2, Studio' }))
      .toBeChecked();
    expect(api.importWayfindingVersion).toHaveBeenCalledTimes(1);
    expect(api.importWayfindingVersion.mock.calls[0]?.[2]).toBe(2);
    expect(onReread).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('shows new names that look like markup and formulas only as plain text', async () => {
    const { dialog, choose } = await openList();
    const names = ['<b>Hall</b>', '=1+1'];
    await choose(header + names.map((name) => `,${name},room,-30.00001,135.00016,\n`).join(''));
    for (const name of names)
      await expect.element(dialog.getByText(name, { exact: true })).toBeVisible();
    expect(
      dialog.getByTestId('wayfinding-place-list-row-2').element().querySelector('b'),
    ).toBeNull();
    await save(dialog).click();
    await expect.poll(() => onSaved.mock.calls.length).toBe(1);
    expect(added().map(({ properties }) => properties.name)).toEqual(names);
  });
});
