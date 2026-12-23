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

describe('a starting place chosen before the published places stopped being known', () => {
  it('is kept in the picker and sent, and the dialog says why the places are not offered', async () => {
    api.createWayfindingLink.mockResolvedValue(wayfindingLink(1));
    const screen = await render(dialogWith([GATE, KIOSK]));
    const dialog = screen.getByTestId('wayfinding-link-dialog');
    await dialog.getByTestId('wayfinding-link-label').fill('Gate 3 screen');
    const start = dialog.getByTestId('wayfinding-link-start');
    await start.selectOptions('kiosk');

    // The page reads the published version again, cannot read it, or the map was withdrawn.
    await screen.rerender(dialogWith(null));
    await expect.element(start).toBeDisabled();
    await expect.element(start).toHaveValue('kiosk');
    await expect
      .element(start)
      .toHaveAccessibleDescription(
        /being read again, could not be read, or the map was withdrawn\. The place you chose is kept/,
      );

    await dialog.getByTestId('wayfinding-link-submit').click();
    await expect.poll(() => api.createWayfindingLink.mock.calls.length).toBe(1);
    expect(api.createWayfindingLink).toHaveBeenCalledWith(MAP.id, {
      label: 'Gate 3 screen',
      startRef: 'kiosk',
    });
  });
});
