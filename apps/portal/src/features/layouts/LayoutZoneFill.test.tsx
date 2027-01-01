import {
  DEFAULT_LIMITS,
  type AppDto,
  type DisplayDto,
  type LayoutDto,
  type LayoutInput,
  type MediaDto,
  type PlaylistDto,
  type PlaylistInput,
  type Role,
  type TagDto,
  type WayfindingAppDto,
  type WebPageDto,
} from '@tinnox/contracts';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { ApiRequestError } from '../../api/client.ts';
import type { StoredVersion } from '../../api/endpoints.ts';
import { heldReads, settle } from '../../hooks/heldReads.test-support.ts';
import { app, ID, media, wayfindingApp, webPage } from '../../lib/mediaLibrary.test-support.ts';
import {
  AuthenticatedProvider,
  type AuthenticatedSession,
} from '../../session/AuthenticatedSession.tsx';
import { sessionFor } from '../../session/session.test-support.tsx';
import {
  LAYOUT,
  renderLayoutEditor,
  summary,
  T,
  type EditorScreen,
} from './layoutEditor.test-support.tsx';
import { LayoutEditorPage } from './LayoutEditorPage.tsx';
import '../../styles/index.css';

type Replace = (from: StoredVersion, body: PlaylistInput) => Promise<PlaylistDto>;
type ReplaceLayout = (from: StoredVersion, body: LayoutInput) => Promise<LayoutDto>;

const { api } = vi.hoisted(() => ({
  api: {
    listDisplays: vi.fn<() => Promise<DisplayDto[]>>(),
    listMedia: vi.fn(),
    listApps: vi.fn<() => Promise<AppDto[]>>(),
    listWebPages: vi.fn<() => Promise<WebPageDto[]>>(),
    listWayfindingApps: vi.fn<() => Promise<WayfindingAppDto[]>>(),
    listTags: vi.fn(),
    listFolders: vi.fn(),
    listPlaylists: vi.fn(),
    getPlaylist: vi.fn<(id: string) => Promise<PlaylistDto>>(),
    createPlaylist: vi.fn<(name: string) => Promise<{ id: string }>>(),
    replacePlaylist: vi.fn<Replace>(),
    getLayout: vi.fn<() => Promise<LayoutDto>>(),
    replaceLayout: vi.fn<ReplaceLayout>(),
  },
}));
vi.mock('../../api/index.ts', () => ({ api }));
vi.mock('../../shell/EditorPage.tsx', async () => {
  const { EditorPageFrame } = await import('../../shell/EditorPage.test-support.tsx');
  return { EditorPage: EditorPageFrame };
});

const SUNRISE = media(5, 'image', { name: 'sunrise.png', defaultDurationMs: 7000 });
const FILM = media(6, 'video', { name: 'film.mp4' });
const CLOCK = app(7);

/**
 * The playlists and the layout as the API keeps them: POST makes an empty playlist from its name,
 * PUT replaces the whole of a playlist or of the layout at the version it names, and the layout's
 * checks the version before the playlists, as apps/api/src/routes/playlists.ts and layouts.ts do.
 */
const server = { made: [] as PlaylistDto[], layout: LAYOUT, version: 0 };
const at = () => new Date(Date.parse(T) + (server.version += 1) * 1000).toISOString();
const files = new Map<string, MediaDto>([SUNRISE, FILM].map((one) => [one.id, one]));

function create(name: string): PlaylistDto {
  const now = at();
  const playlist: PlaylistDto = {
    id: ID(server.made.length + 4),
    name,
    description: null,
    items: [],
    transition: 'cut',
    shuffle: false,
    createdAt: now,
    updatedAt: now,
  };
  server.made.push(playlist);
  return playlist;
}

function find(id: string): PlaylistDto {
  const playlist = server.made.find((one) => one.id === id);
  if (playlist === undefined) throw refusal(404, 'not_found');
  return playlist;
}

function replace(from: StoredVersion, body: PlaylistInput): PlaylistDto {
  const stored = find(from.id);
  if (stored.updatedAt !== from.updatedAt) throw refusal(409, 'stale');
  const next: PlaylistDto = {
    ...stored,
    name: body.name,
    description: body.description ?? null,
    items: body.items.map((item, position) => {
      const id = ID(position + 1);
      if ('appId' in item) return { ...item, id, position, app: CLOCK };
      if ('documentId' in item) throw new Error('no document in this library');
      const file = files.get(item.mediaId);
      if (file === undefined) throw refusal(400, 'validation_failed');
      return { ...item, id, position, fit: item.fit ?? null, media: file };
    }),
    updatedAt: at(),
  };
  server.made[server.made.indexOf(stored)] = next;
  return next;
}

function saveLayout(from: StoredVersion, body: LayoutInput): LayoutDto {
  if (server.layout.updatedAt !== from.updatedAt) throw refusal(409, 'stale');
  server.layout = {
    ...server.layout,
    name: body.name,
    zones: body.zones.map(({ playlistId, ...zone }) => ({
      ...zone,
      name: zone.name ?? null,
      playlist: {
        id: playlistId,
        name:
          [1, 2, 3].map((n) => summary(n)).find(({ id }) => id === playlistId)?.name ??
          find(playlistId).name,
      },
    })),
    updatedAt: at(),
  };
  return server.layout;
}

const refusal = (
  status: number,
  code: 'not_found' | 'stale' | 'validation_failed',
  details: { path: string; message: string }[] = [],
) => new ApiRequestError({ status, code, message: `Refused: ${code}`, fromApi: true, details });
const LOST = () =>
  new ApiRequestError({ status: 0, code: 'network_error', message: 'No answer', fromApi: false });

const FRAME = { width: window.innerWidth, height: window.innerHeight };

afterEach(async () => {
  await page.viewport(FRAME.width, FRAME.height);
});

beforeEach(() => {
  vi.resetAllMocks();
  server.made = [];
  server.layout = LAYOUT;
  server.version = 0;
  api.listDisplays.mockResolvedValue([]);
  api.listMedia.mockResolvedValue({
    items: [SUNRISE, FILM],
    storage: { usedBytes: 0, limitBytes: 1_000_000 },
  });
  api.listApps.mockResolvedValue([CLOCK]);
  api.listTags.mockResolvedValue([]);
  api.listFolders.mockResolvedValue([]);
  api.listPlaylists.mockImplementation(() =>
    Promise.resolve([
      ...[1, 2, 3].map((n) => summary(n)),
      ...server.made.map((one) =>
        summary(1, { id: one.id, name: one.name, itemCount: one.items.length }),
      ),
    ]),
  );
  api.getPlaylist.mockImplementation((id) => Promise.resolve().then(() => find(id)));
  api.createPlaylist.mockImplementation((name) => Promise.resolve(create(name)));
  api.replacePlaylist.mockImplementation((from, body) =>
    Promise.resolve().then(() => replace(from, body)),
  );
  api.getLayout.mockImplementation(() => Promise.resolve(server.layout));
  api.replaceLayout.mockImplementation((from, body) =>
    Promise.resolve().then(() => saveLayout(from, body)),
  );
});

const reread = vi.fn();
const openEditor = (role: Role = 'editor', session: Partial<AuthenticatedSession> = {}) =>
  renderLayoutEditor({
    role,
    onPlaylistsReread: reread,
    wrap: (page) => (
      <AuthenticatedProvider session={sessionFor(role, session)}>{page}</AuthenticatedProvider>
    ),
  });
const opener = (screen: EditorScreen, zone = 0) =>
  screen.getByTestId(`layout-zone-${String(zone)}-fill`);
const dialog = (screen: EditorScreen) => screen.getByTestId('layout-fill-dialog');
const confirm = (screen: EditorScreen) => screen.getByTestId('layout-fill-use');
const chosen = (screen: EditorScreen) => screen.getByTestId('layout-fill-chosen');
const file = (screen: EditorScreen, name: string) =>
  dialog(screen).getByRole('button', { name: new RegExp(`^Add ${name}`) });
const playlistOf = (screen: EditorScreen, zone = 0) =>
  screen.getByTestId(`layout-zone-${String(zone)}-playlist`);
const hintOf = (screen: EditorScreen, zone = 0) =>
  screen.getByTestId(`layout-zone-${String(zone)}-empty`);
const closed = (screen: EditorScreen) => expect.element(dialog(screen)).not.toBeVisible();
const isUnsaved = (screen: EditorScreen, unsaved: boolean) =>
  expect
    .element(screen.getByTestId('layout-save-state'))
    .toHaveAttribute('data-dirty', String(unsaved));

/** Opens the dialog for a zone, chooses each file or app named and uses them. */
async function fillZone(screen: EditorScreen, names: readonly string[], zone = 0) {
  await opener(screen, zone).click();
  for (const name of names) await file(screen, name).click();
  await confirm(screen).click();
  await closed(screen);
}
async function save(screen: EditorScreen) {
  await screen.getByTestId('layout-save').click();
}
const refused = (screen: EditorScreen, words: RegExp) =>
  expect.element(screen.getByRole('alert')).toMatchTextContent(words);

/** What each playlist made here holds, by name. */
const madeHere = () =>
  server.made.map((one) => [
    one.name,
    one.items.map((item) => ('app' in item ? item.app.name : 'media' in item && item.media.name)),
  ]);
const zonesPlay = () => server.layout.zones.map(({ playlist }) => playlist.name);
/** Every request that changes something, or could. */
const writes = () => [
  ...api.createPlaylist.mock.calls,
  ...api.replacePlaylist.mock.calls,
  ...api.replaceLayout.mock.calls,
];

describe('LayoutEditor: keeping files in place in the dialog (CMS-308)', () => {
  const search = (screen: EditorScreen) => screen.getByTestId('playlist-editor-library-search');
  const count = (screen: EditorScreen) => screen.getByTestId('playlist-editor-library-count');

  async function openLibrary(width: number, height = 900) {
    await page.viewport(width, height);
    const screen = await openEditor('editor', {
      features: { ...sessionFor('editor').features, webPages: true, wayfinding: true },
    });
    await opener(screen).click();
    return screen;
  }

  async function settledDialog(screen: EditorScreen) {
    await expect.element(screen.getByText('Loading tags')).not.toBeInTheDocument();
    await expect.element(file(screen, SUNRISE.name)).toBeVisible();
    const box = dialog(screen).element();
    // Only the opening transition moves the dialog. The footer's scroll animation never ends.
    await Promise.all(
      box
        .getAnimations()
        .filter((run) => run instanceof CSSTransition)
        .map((run) => run.finished),
    );
    await document.fonts.ready;
    return box;
  }

  describe.each([1280, 390])('at %i px', (width) => {
    it.each(['ready', 'late'])(
      'keeps files, search and Use in place as lists arrive (tags %s)',
      async (timing) => {
        const apps = heldReads<AppDto[]>();
        const pages = heldReads<WebPageDto[]>();
        const maps = heldReads<WayfindingAppDto[]>();
        const tags = heldReads<TagDto[]>();
        api.listApps.mockImplementation(apps.read);
        api.listWebPages.mockImplementation(pages.read);
        api.listWayfindingApps.mockImplementation(maps.read);
        if (timing === 'late') api.listTags.mockImplementation(tags.read);
        const screen = await openLibrary(width);
        if (timing === 'late') {
          // Let the two files arrive while the tag filter still has its placeholder.
          await settle();
          expect(screen.getByText('Loading tags').element()).toBeInTheDocument();
          expect(screen.getByTestId('playlist-editor-library-item').elements()).toHaveLength(0);
          expect(screen.getByText('Loading media').element()).toBeInTheDocument();
          tags.live()[0]!.answer([]);
        }
        const box = await settledDialog(screen);
        await expect.element(file(screen, FILM.name)).toBeVisible();
        const footer = box.querySelector('.tx-dialog__footer');
        if (footer === null) throw new Error('the dialog has a footer');
        const bounds = box.getBoundingClientRect();
        expect(Math.abs(footer.getBoundingClientRect().bottom - bounds.bottom)).toBeLessThanOrEqual(
          0.5,
        );
        if (width === 1280) expect(bounds.top).toBeGreaterThanOrEqual(24);
        // A late card listed before the files would push them along their row or to the next one.
        const places = () => ({
          files: [SUNRISE, FILM].map(({ name }) => {
            const { left, top } = file(screen, name).element().getBoundingClientRect();
            return { left, top };
          }),
          search: search(screen).element().getBoundingClientRect().top,
          use: confirm(screen).element().getBoundingClientRect().top,
        });
        const before = places();
        apps.live()[0]!.answer([CLOCK]);
        await expect.element(file(screen, CLOCK.name)).toBeVisible();
        expect(places()).toEqual(before);
        pages.live()[0]!.answer([webPage(8)]);
        await expect.element(file(screen, webPage(8).name)).toBeVisible();
        expect(places()).toEqual(before);
        maps.live()[0]!.answer([wayfindingApp(9)]);
        await expect.element(file(screen, wayfindingApp(9).name)).toBeVisible();
        await expect.element(count(screen)).toHaveTextContent('5 items');
        expect(places()).toEqual(before);
      },
    );
  });

  it.each([1280, 390])(
    'moves no card when the apps answer last at %i px (CMS-317)',
    async (width) => {
      const apps = heldReads<AppDto[]>();
      api.listApps.mockImplementation(apps.read);
      api.listWebPages.mockResolvedValue([webPage(8)]);
      api.listWayfindingApps.mockResolvedValue([wayfindingApp(9)]);
      const screen = await openLibrary(width);
      const box = await settledDialog(screen);
      const cards = () =>
        [...box.querySelectorAll('.tx-playlist-editor-media')].map((card) => {
          const { left, top } = card.getBoundingClientRect();
          return { name: card.textContent, left, top };
        });
      const before = cards();
      apps.live()[0]!.answer([CLOCK]);
      await expect.element(count(screen)).toHaveTextContent('5 items');
      expect(cards()).toHaveLength(5);
      expect(cards().slice(0, before.length)).toEqual(before);
    },
  );

  // Chromium hides its scrollbars in the tests, so no file moves here without the kept room. What
  // these cases hold is that room, in the part that scrolls in a window of that size.
  it.each([
    [1280, '.tx-layout-fill-dialog > .tx-dialog__body'],
    [750, '.tx-layout-fill-dialog > .tx-dialog__body'],
    [390, '.tx-layout-fill-dialog'],
  ])(
    'keeps room for the scrollbar that a late list brings, at %i px (CMS-317)',
    async (width, scroller) => {
      const style = document.createElement('style');
      // The page's own scrollbar colour would switch the width off.
      style.textContent = `
        ${scroller} { scrollbar-color: auto }
        ${scroller}::-webkit-scrollbar { inline-size: 15px }
      `;
      document.head.append(style);
      onTestFinished(() => style.remove());

      api.listMedia.mockResolvedValue({
        items: [SUNRISE],
        storage: { usedBytes: 0, limitBytes: 1_000_000 },
      });
      const apps = heldReads<AppDto[]>();
      api.listApps.mockImplementation(apps.read);
      api.listWebPages.mockResolvedValue([]);
      api.listWayfindingApps.mockResolvedValue([]);
      // High enough in any typeface: one file must not make the dialog scroll yet.
      const screen = await openLibrary(width, width === 390 ? 1200 : 900);
      await settledDialog(screen);
      const box = document.querySelector<HTMLElement>(scroller)!;
      const room = () => box.offsetWidth - box.clientLeft * 2 - box.clientWidth;
      const scrolls = () => box.scrollHeight > box.clientHeight;
      expect([scrolls(), room()]).toEqual([false, 15]);
      apps.live()[0]!.answer([1, 2, 3, 4, 6, 7].map((n) => ({ ...CLOCK, id: ID(n) })));
      await expect.element(count(screen)).toHaveTextContent('7 items');
      expect([scrolls(), room()]).toEqual([true, 15]);
    },
  );

  it('keeps the search field in place when five matches become one', async () => {
    api.listWebPages.mockResolvedValue([webPage(8)]);
    api.listWayfindingApps.mockResolvedValue([wayfindingApp(9)]);
    const screen = await openLibrary(1280);
    await expect.element(count(screen)).toHaveTextContent('5 items');
    await settledDialog(screen);
    const field = search(screen);
    const top = field.element().getBoundingClientRect().top;
    await field.fill('sunrise');
    await expect.element(count(screen)).toHaveTextContent('1 of 5 items');
    expect(field.element().getBoundingClientRect().top).toBe(top);

    const match = file(screen, SUNRISE.name);
    const fileTop = match.element().getBoundingClientRect().top;
    await match.click();
    await expect.element(chosen(screen)).toHaveTextContent('1 item: sunrise.png');
    expect(match.element().getBoundingClientRect().top).toBe(fileTop);
  });

  it('says only that the media failed while the tags are loading', async () => {
    api.listMedia.mockRejectedValue(LOST());
    api.listTags.mockImplementation(heldReads<TagDto[]>().read);
    const screen = await openEditor();
    await opener(screen).click();
    await expect.element(screen.getByText('Media could not be loaded')).toBeVisible();
    expect(screen.getByText('Loading tags').element()).toBeInTheDocument();
    expect(screen.getByText('Loading media').elements()).toHaveLength(0);
  });

  it('shows the files even if the tags fail', async () => {
    const tags = heldReads<TagDto[]>();
    api.listTags.mockImplementation(tags.read);
    const screen = await openEditor();
    await opener(screen).click();
    await settle();
    expect(count(screen).element().textContent).toBe('');
    tags.live()[0]!.fail(LOST());
    await expect.element(screen.getByText(/The tags could not be loaded/)).toBeVisible();
    await expect.element(count(screen)).toHaveTextContent('3 items');
    await file(screen, SUNRISE.name).click();
    await expect.element(chosen(screen)).toHaveTextContent('1 item: sunrise.png');
  });
});

describe('LayoutEditor: media or apps for a zone (CMS-198)', () => {
  it('names each choice for its zone, including when another zone becomes main', async () => {
    const screen = await openEditor();
    const check = async (legend: string, zone: string) => {
      const group = screen.getByRole('group', { name: legend, exact: true });
      const button = group.getByRole('button', {
        name: `Choose media or apps for ${zone}`,
        exact: true,
      });
      await expect.element(button).toBeVisible();
      const copy = button.element().cloneNode(true) as HTMLElement;
      copy.querySelector('.tx-visually-hidden')?.remove();
      expect(copy.textContent).toBe('Choose media or apps');
    };
    await screen.getByTestId('layout-zone-1-name').fill('Ticker');
    await check('Band · Ticker', 'the band');

    await screen.getByTestId('layout-zone-0-actions').click();
    await screen.getByRole('menuitem', { name: 'Split into columns' }).click();
    await screen.getByTestId('layout-zone-2-name').fill('News');
    await check('Main zone', 'the main zone');
    await check('Zone 2 · Ticker', 'zone 2');
    await check('Zone 3 · News', 'zone 3');

    await screen.getByTestId('layout-zone-2-actions').click();
    await screen.getByRole('menuitem', { name: 'Make main zone' }).click();
    await check('Main zone · News', 'the main zone');
    await check('Zone 2', 'zone 2');
    await check('Zone 3 · Ticker', 'zone 3');
  });

  it('sends nothing until Save, which makes the playlist and the layout that plays it', async () => {
    const screen = await openEditor();
    await fillZone(screen, ['Clock 7', 'sunrise.png', 'film.mp4']);
    await expect.element(opener(screen)).toHaveFocus();
    await expect.element(playlistOf(screen)).toHaveDisplayValue('Clock 7 and 2 more · Foyer band');
    await expect
      .element(hintOf(screen))
      .toHaveTextContent('New. Saving the layout makes this playlist.');
    // There is no page of it yet; the other zone's link stays.
    await expect.element(screen.getByTestId('layout-zone-0-open')).not.toBeInTheDocument();
    await expect.element(screen.getByTestId('layout-zone-1-open')).toBeVisible();
    await isUnsaved(screen, true);
    expect(writes()).toEqual([]);

    await save(screen);
    await isUnsaved(screen, false);
    expect(server.made).toHaveLength(1);
    expect(server.made[0]?.name).toBe('Clock 7 and 2 more · Foyer band');
    expect(
      server.made[0]?.items.map((item) => [
        'app' in item ? item.app.name : 'media' in item ? item.media.name : '',
        'durationMs' in item ? item.durationMs : undefined,
      ]),
    ).toEqual([
      ['Clock 7', 10_000],
      ['sunrise.png', 7000],
      ['film.mp4', null],
    ]);
    expect(zonesPlay()).toEqual(['Clock 7 and 2 more · Foyer band', 'Playlist 2']);
    // Only the playlist that was made was written: the one the zone played before is as it was.
    expect(api.replacePlaylist.mock.calls.map(([from]) => from.id)).toEqual([server.made[0]?.id]);
    await expect.element(playlistOf(screen)).toHaveValue(server.made[0]?.id);
    await expect
      .element(screen.getByTestId('layout-zone-0-open'))
      .toHaveAttribute('href', `/playlists/${String(server.made[0]?.id)}`);
    await expect.element(hintOf(screen)).toHaveTextContent('');
    expect(reread).toHaveBeenCalled();
  });

  it('gives all that is chosen one fit, seen in the preview at once and saved (CMS-258)', async () => {
    const screen = await openEditor();
    const fit = (id: string) => screen.getByTestId(`layout-fill-fit-${id}`);
    const whole = () =>
      screen
        .getByTestId('layout-preview-zone-0')
        .element()
        .querySelector('.tx-thumb')
        ?.classList.contains('tx-thumb--contain');
    await opener(screen).click();
    await expect.element(fit('default')).toBeChecked();
    for (const name of ['Clock 7', 'sunrise.png', 'film.mp4']) await file(screen, name).click();
    await confirm(screen).click();
    await closed(screen);
    // The Default fit of a new screen.
    await expect.poll(whole).toBe(true);

    await opener(screen).click();
    await fit('cover').click();
    await expect.element(dialog(screen)).toMatchTextContent('Fills the frame, edges may be cut.');
    await confirm(screen).click();
    await closed(screen);
    await expect.poll(whole).toBe(false);
    await opener(screen).click();
    await expect.element(fit('cover')).toBeChecked();
    await dialog(screen).getByRole('button', { name: 'Cancel' }).click();
    await closed(screen);
    // Another zone starts with its own choice.
    await opener(screen, 1).click();
    await expect.element(fit('default')).toBeChecked();
    await dialog(screen).getByRole('button', { name: 'Cancel' }).click();
    await closed(screen);

    await save(screen);
    await isUnsaved(screen, false);
    expect(api.replacePlaylist.mock.calls.map(([, { items }]) => items)).toEqual([
      [
        { appId: CLOCK.id, durationMs: 10_000 },
        { mediaId: SUNRISE.id, durationMs: 7000, fit: 'cover' },
        { mediaId: FILM.id, durationMs: null, fit: 'cover' },
      ],
    ]);
  });

  it('is one step for Undo and Redo; an undone choice makes no playlist', async () => {
    const screen = await openEditor();
    await fillZone(screen, ['sunrise.png']);
    await screen.getByTestId('layout-undo').click();
    await expect.element(playlistOf(screen)).toHaveValue(ID(1));
    await expect
      .element(screen.getByTestId('layout-editor-announcer'))
      .toHaveTextContent('Undone: Main zone playlist changed.');
    await isUnsaved(screen, false);
    await screen.getByTestId('layout-redo').click();
    await expect.element(playlistOf(screen)).toHaveDisplayValue('sunrise.png · Foyer band');
    await screen.getByTestId('layout-undo').click();
    await screen.getByTestId('layout-name').fill('Foyer strip');
    await save(screen);
    await isUnsaved(screen, false);
    expect(server.made).toEqual([]);
    // A save without new content is the one request it always was.
    expect(api.getLayout).not.toHaveBeenCalled();
    expect(writes()).toHaveLength(1);
  });

  it('is a step of its own between two presses of an arrow key on the canvas', async () => {
    const screen = await openEditor();
    const top = screen.getByTestId('layout-zone-1-top');
    const nudge = () =>
      userEvent.type(screen.getByTestId('layout-preview-grip-0-bottom'), '{ArrowDown}');
    await nudge();
    await expect.element(top).toHaveValue('85.09');
    await fillZone(screen, ['Clock 7']);
    await nudge();
    await expect.element(top).toHaveValue('85.19');

    const undo = screen.getByTestId('layout-undo');
    await undo.click();
    await expect.element(top).toHaveValue('85.09');
    await expect.element(playlistOf(screen)).toHaveDisplayValue('Clock 7 · Foyer band');
    await undo.click();
    await expect.element(playlistOf(screen)).toHaveDisplayValue('Playlist 1');
    await expect.element(top).toHaveValue('85.09');
    await undo.click();
    await expect.element(top).toHaveValue('85');
    await expect.element(undo).toHaveAttribute('aria-disabled', 'true');
  });

  it('leads back to the same playlist when it is undone and redone after a save', async () => {
    const screen = await openEditor();
    await fillZone(screen, ['sunrise.png']);
    await save(screen);
    await isUnsaved(screen, false);
    await screen.getByTestId('layout-undo').click();
    await expect.element(playlistOf(screen)).toHaveValue(ID(1));
    await save(screen);
    await isUnsaved(screen, false);
    expect(zonesPlay()).toEqual(['Playlist 1', 'Playlist 2']);
    await screen.getByTestId('layout-redo').click();
    await expect.element(playlistOf(screen)).toHaveValue(server.made[0]?.id);
    await expect.element(playlistOf(screen)).toHaveDisplayValue('sunrise.png · Foyer band');
    await expect.element(screen.getByTestId('layout-zone-0-open')).toBeVisible();
    await save(screen);
    await isUnsaved(screen, false);
    expect(zonesPlay()).toEqual(['sunrise.png · Foyer band', 'Playlist 2']);
    expect(api.createPlaylist).toHaveBeenCalledOnce();
  });

  it('starts in the search, and one Escape leaves', async () => {
    const screen = await openEditor();
    await opener(screen).click();
    await expect.element(screen.getByTestId('playlist-editor-library-search')).toHaveFocus();
    await userEvent.type(dialog(screen), '{Escape}', { skipClick: true });
    await closed(screen);
    await expect.element(opener(screen)).toHaveFocus();
  });

  it('changes nothing when the dialog is left, and starts empty the next time', async () => {
    const screen = await openEditor();
    await opener(screen).click();
    await file(screen, 'sunrise.png').click();
    await userEvent.type(dialog(screen), '{Escape}', { skipClick: true });
    await closed(screen);
    await opener(screen).click();
    await expect.element(chosen(screen)).toHaveTextContent('Nothing chosen yet');
    await confirm(screen).click({ force: true });
    await expect.element(dialog(screen)).toBeVisible();
    await dialog(screen).getByRole('button', { name: 'Cancel' }).click();
    await closed(screen);
    await expect.element(playlistOf(screen)).toHaveValue(ID(1));
    await isUnsaved(screen, false);
    expect(writes()).toEqual([]);
  });

  it('opens unsaved content as it was left, and makes one playlist of the last choice', async () => {
    const screen = await openEditor();
    await fillZone(screen, ['sunrise.png', 'film.mp4', 'sunrise.png'], 1);
    await opener(screen, 1).click();
    await expect.element(chosen(screen)).toHaveTextContent('3 items, last: sunrise.png');
    await screen.getByTestId('layout-fill-remove-last').click();
    await expect.element(chosen(screen)).toHaveTextContent('2 items, last: film.mp4');
    await expect
      .element(screen.getByTestId('layout-fill-announcer'))
      .toHaveTextContent('Removed sunrise.png from position 3.');
    await confirm(screen).click();
    await closed(screen);
    await save(screen);
    await isUnsaved(screen, false);
    expect(madeHere()).toEqual([
      ['sunrise.png and 1 more · Foyer band', ['sunrise.png', 'film.mp4']],
    ]);
    expect(zonesPlay()).toEqual(['Playlist 1', 'sunrise.png and 1 more · Foyer band']);
    // Once it is a playlist, the dialog starts a new one: it never changes one that is stored.
    await opener(screen, 1).click();
    await expect.element(chosen(screen)).toHaveTextContent('Nothing chosen yet');
  });

  it('makes a playlist for each zone, and numbers a name that is taken', async () => {
    const screen = await openEditor();
    await fillZone(screen, ['sunrise.png']);
    await fillZone(screen, ['sunrise.png'], 1);
    await expect.element(playlistOf(screen, 1)).toHaveDisplayValue('sunrise.png · Foyer band (2)');
    await save(screen);
    await isUnsaved(screen, false);
    expect(zonesPlay()).toEqual(['sunrise.png · Foyer band', 'sunrise.png · Foyer band (2)']);
    expect(server.made).toHaveLength(2);
  });

  it('makes one playlist of a double click on Save, and takes no other choice meanwhile', async () => {
    let answer = () => undefined as void;
    api.createPlaylist.mockImplementation(
      (name) =>
        new Promise((resolve) => {
          answer = () => {
            resolve(create(name));
          };
        }),
    );
    const screen = await openEditor();
    await fillZone(screen, ['sunrise.png']);
    const button = screen.getByTestId('layout-save').element() as HTMLButtonElement;
    button.click();
    button.click();
    await expect.element(opener(screen)).toHaveAttribute('aria-disabled', 'true');
    await opener(screen).click({ force: true });
    await closed(screen);
    await vi.waitFor(() => {
      expect(api.createPlaylist).toHaveBeenCalled();
    });
    answer();
    await isUnsaved(screen, false);
    expect(api.createPlaylist).toHaveBeenCalledOnce();
    expect(madeHere()).toEqual([['sunrise.png · Foyer band', ['sunrise.png']]]);
  });

  it.each([320, 1100])(
    'keeps the count in sight and moves no button, however much is chosen, at %i px',
    async (width) => {
      await page.viewport(width, 800);
      const screen = await openEditor();
      await opener(screen).click();
      // The first press on a card adds its "In this playlist" line; no later one changes a card.
      await file(screen, 'sunrise.png').click();
      await file(screen, 'film.mp4').click();
      await expect.element(chosen(screen)).toHaveTextContent('2 items, last: film.mp4');
      const places = () =>
        [confirm(screen), screen.getByTestId('layout-fill-remove-last')].map((button) => {
          const { left, top } = button.element().getBoundingClientRect();
          return [left, top];
        });
      const before = places();
      for (let n = 0; n < 11; n += 1) await file(screen, 'film.mp4').click();
      await expect.element(chosen(screen)).toHaveTextContent('13 items, last: film.mp4');
      const footer = dialog(screen).element().querySelector('.tx-dialog__footer');
      if (footer === null) throw new Error('the dialog has a footer');
      const inside = footer.getBoundingClientRect();
      for (const part of [chosen(screen), screen.getByTestId('layout-fill-remove-last')]) {
        const box = part.element().getBoundingClientRect();
        expect(box.left).toBeGreaterThanOrEqual(inside.left);
        expect(box.right).toBeLessThanOrEqual(inside.right);
      }
      expect(places()).toEqual(before);
    },
  );

  it('scrolls as a whole in a window too short for its title and its buttons', async () => {
    await page.viewport(320, 256);
    const screen = await openEditor();
    await opener(screen).click();
    await file(screen, 'sunrise.png').click();
    const box = dialog(screen).element();
    expect(getComputedStyle(box).overflowY).toBe('auto');
    box.scrollTop = box.scrollHeight;
    expect(confirm(screen).element().getBoundingClientRect().bottom).toBeLessThanOrEqual(256);
  });

  it('numbers a name that another zone, or a stored playlist, has', async () => {
    const screen = await openEditor();
    await fillZone(screen, ['sunrise.png', 'film.mp4']);
    const [option] = playlistOf(screen).element().querySelectorAll('option:checked');
    // The band plays the same content; then the main zone's changes, under the same words.
    await playlistOf(screen, 1).selectOptions((option as HTMLOptionElement).value);
    await opener(screen).click();
    await screen.getByTestId('layout-fill-remove-last').click();
    await file(screen, 'Clock 7').click();
    await confirm(screen).click();
    await closed(screen);
    await expect
      .element(playlistOf(screen))
      .toHaveDisplayValue('sunrise.png and 1 more · Foyer band (2)');
    await expect
      .element(playlistOf(screen, 1))
      .toHaveDisplayValue('sunrise.png and 1 more · Foyer band');
    await save(screen);
    await isUnsaved(screen, false);
    await fillZone(screen, ['sunrise.png', 'film.mp4']);
    await expect
      .element(playlistOf(screen))
      .toHaveDisplayValue('sunrise.png and 1 more · Foyer band (3)');
  });

  it('lists the new playlist once after the save, when the page has read the playlists again', async () => {
    const screen = await renderLayoutEditor({ element: <LayoutEditorPage /> });
    await fillZone(screen, ['sunrise.png']);
    const reads = api.listPlaylists.mock.calls.length;
    await save(screen);
    await isUnsaved(screen, false);
    await vi.waitFor(() => {
      expect(api.listPlaylists.mock.calls.length).toBeGreaterThan(reads);
    });
    const options = () =>
      [...playlistOf(screen, 1).element().querySelectorAll('option')].filter(
        ({ text }) => text === 'sunrise.png · Foyer band',
      );
    await vi.waitFor(() => {
      expect(options()).toHaveLength(1);
    });
    await screen.getByTestId('layout-undo').click();
    await expect.element(playlistOf(screen)).toHaveValue(ID(1));
    expect(options()).toHaveLength(1);
  });

  it('changes nothing when the same content is used again', async () => {
    const screen = await openEditor();
    await fillZone(screen, ['sunrise.png', 'film.mp4']);
    const key = playlistOf(screen).element().querySelector('option:checked');
    await opener(screen).click();
    await screen.getByTestId('layout-fill-remove-last').click();
    await file(screen, 'film.mp4').click();
    await confirm(screen).click();
    await closed(screen);
    await expect.element(playlistOf(screen)).toHaveValue((key as HTMLOptionElement).value);
    await screen.getByTestId('layout-undo').click();
    await expect.element(playlistOf(screen)).toHaveValue(ID(1));
  });

  it('tells content that was changed after a lost answer from the playlist that was made', async () => {
    api.replacePlaylist.mockImplementationOnce((from, body) => {
      replace(from, body);
      return Promise.reject(LOST());
    });
    const screen = await renderLayoutEditor({ element: <LayoutEditorPage /> });
    await fillZone(screen, ['sunrise.png', 'film.mp4']);
    const reads = api.listPlaylists.mock.calls.length;
    await save(screen);
    await vi.waitFor(() => {
      expect(api.listPlaylists.mock.calls.length).toBeGreaterThan(reads);
    });
    await opener(screen).click();
    await screen.getByTestId('layout-fill-remove-last').click();
    await file(screen, 'Clock 7').click();
    await confirm(screen).click();
    await closed(screen);
    await expect
      .element(playlistOf(screen))
      .toHaveDisplayValue('sunrise.png and 1 more · Foyer band (2)');
    const names = [...playlistOf(screen, 1).element().querySelectorAll('option')]
      .map(({ text }) => text)
      .filter((text) => text.startsWith('sunrise'));
    expect(names).toEqual([
      'sunrise.png and 1 more · Foyer band',
      'sunrise.png and 1 more · Foyer band (2)',
    ]);
  });

  it('takes no more than a playlist may hold', async () => {
    const screen = await openEditor('editor', {
      limits: { ...DEFAULT_LIMITS, maxPlaylistItems: 2 },
    });
    await opener(screen).click();
    await file(screen, 'sunrise.png').click();
    await file(screen, 'film.mp4').click();
    await expect.element(screen.getByTestId('playlist-editor-library-full')).toBeVisible();
    await file(screen, 'Clock 7').click({ force: true });
    await expect.element(chosen(screen)).toHaveTextContent('2 items, last: film.mp4');
  });

  it('offers a web page only while they are switched on, and says at once what it means', async () => {
    api.listWebPages.mockResolvedValue([webPage(8)]);
    const off = await openEditor();
    await opener(off).click();
    await expect.element(file(off, 'Clock 7')).toBeVisible();
    await expect.element(file(off, webPage(8).name)).not.toBeInTheDocument();
    expect(api.listWebPages).not.toHaveBeenCalled();
    await off.unmount();

    const on = await openEditor('editor', {
      features: {
        webPages: true,
        wayfinding: false,
        directory: false,
        manifestV8: false,
        manifestV9: false,
      },
    });
    await fillZone(on, [webPage(8).name]);
    await expect.element(on.getByTestId('layout-web-zone')).toBeVisible();
    expect(writes()).toEqual([]);
  });

  it('offers a Viewer nothing', async () => {
    const screen = await openEditor('viewer');
    await expect.element(playlistOf(screen)).toBeVisible();
    await expect.element(opener(screen)).not.toBeInTheDocument();
    await expect.element(dialog(screen)).not.toBeInTheDocument();
  });
});

describe('LayoutEditor: a save that could not make a playlist (CMS-198)', () => {
  it('keeps the choice after a refusal and says it at the zone; the next save goes on', async () => {
    api.replacePlaylist.mockRejectedValueOnce(
      refusal(400, 'validation_failed', [{ path: 'items[1]', message: 'The file was deleted.' }]),
    );
    const screen = await openEditor();
    await fillZone(screen, ['sunrise.png', 'film.mp4']);
    await save(screen);
    await expect
      .element(screen.getByTestId('layout-error-summary'))
      .toMatchTextContent(/film\.mp4: The file was deleted\./);
    await expect.element(screen.getByTestId('layout-error-summary')).toHaveFocus();
    await expect.element(playlistOf(screen)).toHaveAttribute('aria-invalid', 'true');
    // A layout never gets a playlist that holds nothing.
    expect(api.replaceLayout).not.toHaveBeenCalled();
    await isUnsaved(screen, true);

    await opener(screen).click();
    await screen.getByTestId('layout-fill-remove-last').click();
    await confirm(screen).click();
    await closed(screen);
    await expect.element(playlistOf(screen)).not.toHaveAttribute('aria-invalid', 'true');
    await save(screen);
    await isUnsaved(screen, false);
    expect(api.createPlaylist).toHaveBeenCalledOnce();
    expect(madeHere()).toEqual([['sunrise.png · Foyer band', ['sunrise.png']]]);
  });

  it('goes on with the playlist of a create whose answer was lost', async () => {
    api.createPlaylist.mockImplementationOnce((name) => {
      create(name);
      return Promise.reject(LOST());
    });
    const screen = await openEditor();
    await fillZone(screen, ['sunrise.png']);
    await save(screen);
    await refused(screen, /The save could not be confirmed/);
    expect(api.replaceLayout).not.toHaveBeenCalled();
    await save(screen);
    await isUnsaved(screen, false);
    expect(api.createPlaylist).toHaveBeenCalledOnce();
    expect(madeHere()).toEqual([['sunrise.png · Foyer band', ['sunrise.png']]]);
  });

  it('shows as saved when only the answer of the layout was lost', async () => {
    api.replaceLayout.mockImplementationOnce((from, body) => {
      saveLayout(from, body);
      return Promise.reject(LOST());
    });
    const screen = await openEditor();
    await fillZone(screen, ['sunrise.png']);
    await save(screen);
    await isUnsaved(screen, false);
    await expect.element(playlistOf(screen)).toHaveValue(server.made[0]?.id);
    expect(zonesPlay()).toEqual(['sunrise.png · Foyer band', 'Playlist 2']);
    expect(server.made).toHaveLength(1);
  });

  it('makes no second playlist when the layout itself was refused', async () => {
    api.replaceLayout.mockRejectedValueOnce(LOST());
    const screen = await openEditor();
    await fillZone(screen, ['sunrise.png']);
    await save(screen);
    await refused(screen, /The save could not be confirmed/);
    // It is a playlist now, and the zone holds it: the layout is what is not saved.
    await expect.element(playlistOf(screen)).toHaveValue(server.made[0]?.id);
    await expect.element(hintOf(screen)).toHaveTextContent('');
    await isUnsaved(screen, true);
    await save(screen);
    await isUnsaved(screen, false);
    expect(api.createPlaylist).toHaveBeenCalledOnce();
    expect(zonesPlay()).toEqual(['sunrise.png · Foyer band', 'Playlist 2']);
  });

  it('makes no playlist for a layout that someone else has saved since', async () => {
    const screen = await openEditor();
    await fillZone(screen, ['sunrise.png']);
    server.layout = { ...server.layout, name: 'Theirs', updatedAt: at() };
    await save(screen);
    await refused(screen, /This layout was saved after the version you are editing/);
    expect(api.createPlaylist).not.toHaveBeenCalled();
    expect(server.layout.name).toBe('Theirs');
    await expect.element(playlistOf(screen)).toHaveDisplayValue('sunrise.png · Foyer band');
  });

  it('never takes a new playlist that changed for a layout that changed', async () => {
    api.replacePlaylist.mockRejectedValueOnce(refusal(409, 'stale'));
    const screen = await openEditor();
    await fillZone(screen, ['sunrise.png']);
    await save(screen);
    await refused(screen, /The new playlist was changed while it was being made/);
    await expect
      .element(screen.getByRole('button', { name: 'Load the current version' }))
      .not.toBeInTheDocument();
  });

  it('leaves the new playlist alone once someone else has filled it', async () => {
    api.replacePlaylist.mockRejectedValueOnce(LOST());
    const screen = await openEditor();
    await fillZone(screen, ['sunrise.png']);
    await save(screen);
    await refused(screen, /The save could not be confirmed/);
    const [made] = server.made;
    if (made === undefined) throw new Error('no playlist was made');
    replace(made, { name: 'Theirs', items: [{ mediaId: FILM.id, durationMs: null, fit: null }] });
    await save(screen);
    await refused(screen, /The new playlist was changed while it was being made/);
    expect(api.replaceLayout).not.toHaveBeenCalled();
    await save(screen);
    await isUnsaved(screen, false);
    expect(madeHere()).toEqual([
      ['Theirs', ['film.mp4']],
      ['sunrise.png · Foyer band', ['sunrise.png']],
    ]);
    expect(zonesPlay()).toEqual(['sunrise.png · Foyer band', 'Playlist 2']);
  });
});
