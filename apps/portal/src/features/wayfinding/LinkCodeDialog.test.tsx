/**
 * A link's window with a place chosen (CMS-210): the address, the code and the printed sheet lead
 * to it, by the reference of the place. The codes are read back (`decodeQr`), so what is
 * tested is what a phone would open.
 */
import type { WayfindingLinkDto } from '@tinnox/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import type { PublicPlace } from '../../lib/wayfinding.ts';
import { AuthenticatedProvider } from '../../session/AuthenticatedSession.tsx';
import { sessionFor } from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import { LinkCodeDialog } from './LinkCodeDialog.tsx';
import { decodeQr } from './qrDecode.test-support.ts';
import type { CheckedVersion } from './useCheckedVersion.ts';
import { inventedPreview, wayfindingLink } from './wayfinding.test-support.ts';

const place = (ref: string, name: string, more: Partial<PublicPlace> = {}): PublicPlace => ({
  ref,
  name,
  level: 'Ground',
  levelRef: 'ground',
  code: null,
  kind: 'room',
  ...more,
});
const LIBRARY = place('Lib-1.02_b', 'Library', { level: 'Level 1', levelRef: '1' });
const DESK = place('desk', 'Front desk', { kind: 'information' });
const STAND = place('stand', 'Lobby map stand', { kind: 'kiosk' });

const LINK = wayfindingLink(1);
const ADDRESS = LINK.address ?? '';

function published(places: readonly PublicPlace[]): CheckedVersion {
  const checked = inventedPreview();
  return {
    status: 'ready',
    data: { ...checked, preview: { ...checked.preview, places } },
  };
}

const windowOf = (check: CheckedVersion, link: WayfindingLinkDto | null = LINK) => (
  <AuthenticatedProvider session={sessionFor('editor')}>
    <ToastProvider>
      <LinkCodeDialog
        link={link}
        publicTitle="Campus 1"
        published={check}
        onClose={() => undefined}
      />
    </ToastProvider>
  </AuthenticatedProvider>
);

async function opened(places: readonly PublicPlace[], link = LINK) {
  const screen = await render(windowOf(published(places), link));
  const dialog = screen.getByTestId('wayfinding-code-dialog');
  return {
    screen,
    dialog,
    to: dialog.getByTestId('wayfinding-code-to'),
    from: dialog.getByTestId('wayfinding-code-from'),
    /** The address written out, and the one the code says. */
    says: () => ({
      address: dialog.getByTestId('wayfinding-code-address').element().textContent,
      code: decodeQr(dialog.getByTestId('wayfinding-code-qr').element()),
    }),
  };
}
const both = (address: string) => ({ address, code: address });
const optionsOf = (select: { element: () => Element }) =>
  [...(select.element() as HTMLSelectElement).options].map((option) => option.text);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a place chosen for a link', () => {
  it('is in the address, the code, what is copied and the printed sheet', async () => {
    const copied = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    const { dialog, to, from, says } = await opened([DESK, LIBRARY]);
    // With none chosen the address is the link's own.
    expect(says()).toEqual(both(ADDRESS));

    await to.selectOptions('Library (Level 1)');
    expect(says()).toEqual(both(`${ADDRESS}&to=Lib-1.02_b`));
    await from.selectOptions('Front desk (Ground)');
    const whole = `${ADDRESS}&from=desk&to=Lib-1.02_b`;
    expect(says()).toEqual(both(whole));

    await dialog.getByTestId('wayfinding-code-copy').click();
    expect(copied).toHaveBeenCalledWith(whole);

    const print = vi.fn();
    vi.stubGlobal('print', print);
    await dialog.getByTestId('wayfinding-code-print').click();
    await expect.poll(() => print.mock.calls.length).toBe(1);
    const sheet = document.querySelector('[data-testid="wayfinding-print-sheet"]');
    const code = sheet?.querySelector('svg');
    expect(code && decodeQr(code)).toBe(whole);
    // Two sheets of one link are told apart, also by the door each is hung at.
    expect(sheet?.textContent).toContain(
      'Scan for the way to Library (Level 1) from Front desk (Ground)',
    );
    window.dispatchEvent(new Event('afterprint'));

    // Taken off again, the address is the link's own.
    await to.selectOptions('');
    await from.selectOptions('');
    expect(says()).toEqual(both(ADDRESS));
  });

  it('may be only where the visitor starts, and then goes before the link’s own start', async () => {
    const { dialog, from, says } = await opened([DESK, LIBRARY], { ...LINK, startRef: 'DESK' });
    // The link's own start is named, and needs no key: the phone page knows it.
    expect(optionsOf(from)[0]).toBe('The link’s own: Front desk (Ground)');
    expect(says()).toEqual(both(ADDRESS));
    await from.selectOptions('Library (Level 1)');
    expect(says()).toEqual(both(`${ADDRESS}&from=Lib-1.02_b`));

    vi.stubGlobal('print', vi.fn());
    await dialog.getByTestId('wayfinding-code-print').click();
    await expect
      .poll(() => document.querySelector('[data-testid="wayfinding-print-sheet"]')?.textContent)
      .toContain('Scan for the map and directions from Library (Level 1)');
    window.dispatchEvent(new Event('afterprint'));
  });

  it('leaves the start to the map’s one kiosk, which is then named, and with two asks', async () => {
    const other = place('stand-2', 'Upper map stand', { kind: 'kiosk' });
    const { screen, from } = await opened([DESK, STAND]);
    expect(optionsOf(from)[0]).toBe('None: visitors start at the kiosk, Lobby map stand (Ground)');
    await screen.rerender(windowOf(published([DESK, STAND, other])));
    expect(optionsOf(from)[0]).toBe('None: visitors choose where they are');
  });

  it('leaves the key of the link told apart from the place', async () => {
    const { dialog, to } = await opened([DESK, LIBRARY]);
    const key = dialog.getByTestId('wayfinding-code-key');
    await expect
      .poll(() => key.element().textContent)
      .toContain('The part after #t= is the link’s key.');
    await to.selectOptions('Library (Level 1)');
    await expect
      .poll(() => key.element().textContent)
      .toContain('The part between #t= and the next & is the link’s key.');
  });

  it('is never a kiosk to go to, which the phone page would drop, but may be one to start at', async () => {
    const { to, from } = await opened([DESK, STAND]);
    expect(optionsOf(to)).toEqual(['None: visitors choose', 'Front desk (Ground)']);
    expect(optionsOf(from)).toEqual([
      'None: visitors start at the kiosk, Lobby map stand (Ground)',
      'Front desk (Ground)',
      'Lobby map stand (Ground)',
    ]);
  });

  it('is told from another of its name by the level, and on one level by the reference', async () => {
    const { dialog, to, from, says } = await opened([
      place('wc-1', 'Toilets'),
      place('wc-2', 'Toilets'),
      place('wc-3', 'Toilets', { level: 'Level 1', levelRef: '1' }),
    ]);
    expect(optionsOf(to).slice(1)).toEqual([
      'Toilets (Ground), wc-1',
      'Toilets (Ground), wc-2',
      'Toilets (Level 1)',
    ]);
    await to.selectOptions('Toilets (Ground), wc-2');
    expect(says()).toEqual(both(`${ADDRESS}&to=wc-2`));
    // The sheet has no reference on it, so the member is told which of the two it is for.
    const note = dialog.getByTestId('wayfinding-code-same-name');
    await expect
      .element(note)
      .toHaveTextContent(
        'Another place has the same name on that level, and the sheet does not say which it is. This one means Toilets (Ground), wc-2: note it before you hang the sheet.',
      );
    await to.selectOptions('Toilets (Level 1)');
    await expect.element(note).not.toBeInTheDocument();
    await from.selectOptions('Toilets (Ground), wc-1');
    await expect
      .poll(() => note.query()?.textContent)
      .toContain('This one means Toilets (Ground), wc-1');
    // The same place at both ends is named once.
    await to.selectOptions('Toilets (Ground), wc-1');
    await expect
      .poll(() => note.query()?.textContent)
      .toContain('This one means Toilets (Ground), wc-1: note it');
  });

  it('is found among hundreds by a part of its name, whatever is in it', async () => {
    const odd = 'Café “R&D” #7 <b>&to=x</b> 100% 图书馆';
    const rooms = Array.from({ length: 400 }, (_, n) =>
      place(`r-${String(n)}`, `Room ${String(n)}`),
    );
    const { dialog, to, says } = await opened([...rooms, place('odd', odd)]);
    const search = dialog.getByRole('searchbox', { name: 'Search places to go to' });
    await search.fill('cafe r&d');
    await expect.element(dialog.getByText('1 place matches')).toBeVisible();
    expect(optionsOf(to)).toEqual(['None: visitors choose', `${odd} (Ground)`]);
    await to.selectOptions(`${odd} (Ground)`);
    expect(says()).toEqual(both(`${ADDRESS}&to=odd`));

    // Another search never takes the chosen place away.
    await search.fill('room 399');
    expect(optionsOf(to)).toEqual([
      'None: visitors choose',
      'Room 399 (Ground)',
      `${odd} (Ground)`,
    ]);
    await expect.element(to).toHaveValue('odd');
    await search.fill('nothing of the kind');
    await expect.element(dialog.getByText('No place matches')).toBeVisible();
    expect(says()).toEqual(both(`${ADDRESS}&to=odd`));
  });

  it('is said to be lost without a word when a later version hides it', async () => {
    const { to, from } = await opened([DESK, LIBRARY]);
    await expect
      .element(to)
      .toHaveAccessibleDescription(/later version hides or removes it, .* does not say so/);
    await expect
      .element(from)
      .toHaveAccessibleDescription(/later version hides or removes it, .* does not say so/);
  });

  it('is forgotten when the window is opened again', async () => {
    const { screen, to, says } = await opened([DESK, LIBRARY]);
    await to.selectOptions('Library (Level 1)');
    await screen.rerender(windowOf(published([DESK, LIBRARY]), null));
    await screen.rerender(windowOf(published([DESK, LIBRARY])));
    await expect.element(to).toHaveValue('');
    expect(says()).toEqual(both(ADDRESS));
  });
});

describe('another version found while the window is open', () => {
  it('leaves the pickers, the focus and the choice where they are while it is read', async () => {
    const { screen, dialog, to, says } = await opened([DESK, LIBRARY]);
    await to.selectOptions('Library (Level 1)');
    (to.element() as HTMLSelectElement).focus();
    const chosen = both(`${ADDRESS}&to=Lib-1.02_b`);

    await screen.rerender(windowOf({ status: 'loading' }));
    await expect.element(to).toHaveFocus();
    expect(says()).toEqual(chosen);

    // The place is there still, under another name: the choice stays.
    await screen.rerender(windowOf(published([DESK, { ...LIBRARY, name: 'New library' }])));
    await expect.element(to).toHaveFocus();
    expect(optionsOf(to)).toContain('New library (Level 1)');
    expect(says()).toEqual(chosen);

    // It could not be read: the places read before stay, and that is said.
    const failed = { status: 'error', error: new Error('offline'), retry: vi.fn() } as const;
    await screen.rerender(windowOf(failed));
    await expect
      .element(
        dialog.getByText('The places could not be read again, so these are the ones read before'),
      )
      .toBeVisible();
    expect(says()).toEqual(chosen);
  });

  it('says that the chosen place is gone, and leads there no more', async () => {
    const { screen, to, from, says } = await opened([DESK, LIBRARY]);
    await to.selectOptions('Library (Level 1)');
    await from.selectOptions('Front desk (Ground)');
    await screen.rerender(windowOf(published([STAND, place('hall', 'Hall')])));
    for (const picker of [to, from]) {
      await expect.element(picker).toHaveValue('');
      await expect
        .element(picker)
        .toHaveAccessibleDescription(
          'The place you chose is not on the version published now. Choose again, or leave it with none.',
        );
    }
    expect(says()).toEqual(both(ADDRESS));
    await to.selectOptions('Hall (Ground)');
    await expect
      .element(to)
      .toHaveAccessibleDescription(/^The map opens with the way to this place/);
  });
});

describe('a link’s window without the published places', () => {
  it('offers no place while none is published or the reader is not given them', async () => {
    const screen = await render(windowOf({ status: 'ready', data: null }));
    const dialog = screen.getByTestId('wayfinding-code-dialog');
    await expect.element(dialog.getByTestId('wayfinding-code-address')).toBeVisible();
    await expect.element(dialog.getByRole('combobox')).not.toBeInTheDocument();
  });

  it('says that they are on their way, and that they could not be read, with another try', async () => {
    const retry = vi.fn();
    const screen = await render(windowOf({ status: 'loading' }));
    const dialog = screen.getByTestId('wayfinding-code-dialog');
    await expect.element(dialog.getByText('Reading the map’s places…')).toBeVisible();
    await screen.rerender(windowOf({ status: 'error', error: new Error('offline'), retry }));
    await expect.element(dialog.getByText('The map’s places could not be read')).toBeVisible();
    // The link's own address and code are there all the same.
    await expect.element(dialog.getByTestId('wayfinding-code-qr')).toBeVisible();
    await dialog.getByRole('button', { name: 'Try again' }).click();
    expect(retry).toHaveBeenCalledOnce();
  });
});
