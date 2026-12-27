/**
 * The link dialog when the published places change under it (CMS-156): what the picker shows is
 * what is sent, and a chosen place that is no longer offered is said to be gone.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import type { PublicPlace } from '../../lib/wayfinding.ts';
import { ToastProvider } from '../../ui/index.ts';
import { CreateLinkDialog } from './CreateLinkDialog.tsx';
import { wayfindingLink, wayfindingMap, WID } from './wayfinding.test-support.ts';

const api = vi.hoisted(() => ({ createWayfindingLink: vi.fn() }));
vi.mock('../../api/index.ts', () => ({ api }));

const MAP = wayfindingMap(1, { publishedVersionId: WID(201) });
const place = (ref: string, name: string): PublicPlace => ({
  ref,
  name,
  level: 'Ground',
  levelRef: 'ground',
  code: null,
  kind: 'information',
});
const GATE = place('front-gate', 'Front gate');
const KIOSK = place('kiosk', 'Visitor kiosk');

const dialogWith = (places: readonly PublicPlace[] | null) => (
  <ToastProvider>
    <CreateLinkDialog
      map={MAP}
      places={places}
      onClose={() => undefined}
      onCreated={() => undefined}
      onReread={() => undefined}
    />
  </ToastProvider>
);

afterEach(() => {
  vi.resetAllMocks();
});

describe('a starting place that the published version no longer has', () => {
  it('is not sent, and the dialog says to choose again', async () => {
    api.createWayfindingLink.mockResolvedValue(wayfindingLink(1));
    const screen = await render(dialogWith([GATE, KIOSK]));
    const dialog = screen.getByTestId('wayfinding-link-dialog');
    await dialog.getByTestId('wayfinding-link-label').fill('Gate 3 screen');
    const start = dialog.getByTestId('wayfinding-link-start');
    await start.selectOptions('kiosk');

    // Another version, without the kiosk, was published and the page read it.
    await screen.rerender(dialogWith([GATE]));
    await expect.element(start).toHaveValue('');
    await expect
      .element(start)
      .toHaveAccessibleDescription(/The place you chose is not on the version published now\./);

    await dialog.getByTestId('wayfinding-link-submit').click();
    await expect.poll(() => api.createWayfindingLink.mock.calls.length).toBe(1);
    expect(api.createWayfindingLink).toHaveBeenCalledWith(MAP.id, {
      label: 'Gate 3 screen',
      startRef: null,
    });
  });
});

describe('a link with no starting place', () => {
  const none = async (places: readonly PublicPlace[]) => {
    const screen = await render(dialogWith(places));
    const start = screen.getByTestId('wayfinding-link-start').element() as HTMLSelectElement;
    return start.options[0]?.text;
  };

  it('starts at the map’s one kiosk, which is named', async () => {
    const stand = { ...place('stand', 'Lobby map stand'), kind: 'kiosk' as const };
    expect(await none([GATE, stand])).toBe(
      'None: visitors start at the kiosk, Lobby map stand (Ground)',
    );
  });

  it('asks the visitor on a map with no kiosk', async () => {
    expect(await none([GATE, KIOSK])).toBe('None: visitors choose where they are');
  });
});

describe('a starting place chosen before the map was withdrawn under the dialog', () => {
  async function chosenThenWithdrawn() {
    api.createWayfindingLink.mockResolvedValue(wayfindingLink(1));
    const screen = await render(dialogWith([GATE, KIOSK]));
    const dialog = screen.getByTestId('wayfinding-link-dialog');
    await dialog.getByTestId('wayfinding-link-label').fill('Gate 3 screen');
    const start = dialog.getByTestId('wayfinding-link-start');
    await start.selectOptions('kiosk');
    // The page read the map again: nothing is published now, so no places are offered.
    await screen.rerender(dialogWith(null));
    return { dialog, start };
  }

  it('is kept and sent, and the dialog says what the server then does with it', async () => {
    const { dialog, start } = await chosenThenWithdrawn();
    await expect.element(start).toHaveValue('kiosk');
    // With no version published the server takes the place unchecked (`requireShownStart`), and
    // refuses a later publish that does not show it (`link_start_hidden`).
    await expect
      .element(start)
      .toHaveAccessibleDescription(
        /The place you chose is kept, or choose “None”\. With no version published, the link is made as it is, and a version that does not show this place cannot be published until the link is revoked\./,
      );
    await dialog.getByTestId('wayfinding-link-submit').click();
    await expect.poll(() => api.createWayfindingLink.mock.calls.length).toBe(1);
    expect(api.createWayfindingLink).toHaveBeenCalledWith(MAP.id, {
      label: 'Gate 3 screen',
      startRef: 'kiosk',
    });
  });

  it('is no kiosk that a link without a place would start at, when it is one', async () => {
    const stand = { ...place('stand', 'Lobby map stand'), kind: 'kiosk' as const };
    const screen = await render(dialogWith([GATE, stand]));
    const start = screen.getByTestId('wayfinding-link-start');
    await start.selectOptions('stand');
    await screen.rerender(dialogWith(null));
    await expect.element(start).toHaveValue('stand');
    expect((start.element() as HTMLSelectElement).options[0]?.text).toBe(
      'None: visitors choose where they are',
    );
  });

  it('can still be taken off: the picker stays usable, and keeps focus when “None” is chosen', async () => {
    const { dialog, start } = await chosenThenWithdrawn();
    await expect.element(start).not.toBeDisabled();
    (start.element() as HTMLSelectElement).focus();
    await start.selectOptions('');
    await expect.element(start).toHaveValue('');
    // A picker disabled by the choice made in it would throw focus to the page.
    await expect.element(start).not.toBeDisabled();
    await expect.element(start).toHaveFocus();
    // The place can be chosen again, should "None" have been a slip.
    await start.selectOptions('kiosk');
    await start.selectOptions('');
    await dialog.getByTestId('wayfinding-link-submit').click();
    await expect.poll(() => api.createWayfindingLink.mock.calls.length).toBe(1);
    expect(api.createWayfindingLink).toHaveBeenCalledWith(MAP.id, {
      label: 'Gate 3 screen',
      startRef: null,
    });
  });
});
