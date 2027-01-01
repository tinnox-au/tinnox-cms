import type {
  AppDto,
  FolderDto,
  MediaDto,
  MediaListResponse,
  TagDto,
  WayfindingAppDto,
  WebPageDto,
} from '@tinnox/contracts';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import portalStyles from '../../../styles/index.css?inline';
import { heldReads, settle } from '../../../hooks/heldReads.test-support.ts';
import { useLoad, type LoadResult } from '../../../hooks/useLoad.ts';
import type { EditorDraft, LibraryEntry } from '../../../lib/playlistEditor.ts';
import { app, ID, media, wayfindingApp, webPage } from '../../../lib/mediaLibrary.test-support.ts';
import type { DragSource } from './dragSource.ts';
import { LibraryCard } from './LibraryCard.tsx';

const { listTags, listFolders } = vi.hoisted(() => ({
  listTags: vi.fn<() => Promise<TagDto[]>>(),
  listFolders: vi.fn<() => Promise<FolderDto[]>>(),
}));
vi.mock('../../../api/index.ts', () => ({ api: { listTags, listFolders } }));

const TAG: TagDto = { id: ID(8), scope: 'media', name: 'Summer', colour: 'teal', usageCount: 1 };

function ready<T>(data: T): LoadResult<T> {
  return {
    state: { status: 'ready', data, refreshError: null, fetchedAt: 0 },
    reload: () => undefined,
    setData: () => undefined,
  };
}

const DRAFT: EditorDraft = {
  name: 'Loop',
  items: [],
  description: '',
  transition: 'cut',
  shuffle: false,
};

const LIMITS = {
  minImageItemDurationMs: 1_000,
  maxImageItemDurationMs: 3_600_000,
  maxPlaylistItems: 200,
};

function renderCard(
  webPages: LoadResult<WebPageDto[]> | null = null,
  onAdd: (entry: LibraryEntry) => number | null = () => null,
  maps: LoadResult<WayfindingAppDto[]> | null = null,
  dragSource: { current: DragSource | null } | null = { current: null },
  files: MediaDto[] = [],
) {
  listTags.mockResolvedValue([TAG]);
  listFolders.mockResolvedValue([]);
  return render(
    <MemoryRouter>
      <LibraryCard
        media={ready<MediaListResponse>({
          items: files,
          storage: { usedBytes: 0, limitBytes: 1_000_000 },
        })}
        apps={ready<AppDto[]>([app(1)])}
        webPages={webPages}
        maps={maps}
        draft={DRAFT}
        limits={LIMITS}
        dragSource={dragSource}
        onAdd={onAdd}
        locked={false}
      />
    </MemoryRouter>,
  );
}

describe('LibraryCard: the count while lists are loading', () => {
  async function open(files: MediaDto[], extras = false) {
    listTags.mockResolvedValue([]);
    listFolders.mockResolvedValue([]);
    const mediaList = heldReads<MediaListResponse>();
    const apps = heldReads<AppDto[]>();
    const pages = heldReads<WebPageDto[]>();
    const maps = heldReads<WayfindingAppDto[]>();
    const onAdd = vi.fn(() => 0);
    const dragSource = { current: null };
    function Library() {
      const appList = useLoad(apps.read);
      const webPages = useLoad(pages.read);
      const wayfinding = useLoad(maps.read);
      const waiting = [appList, webPages, wayfinding].filter(
        (one) => one.state.status === 'loading',
      );
      return (
        <>
          <LibraryCard
            media={useLoad(mediaList.read)}
            apps={appList}
            webPages={extras ? webPages : null}
            maps={extras ? wayfinding : null}
            draft={DRAFT}
            limits={LIMITS}
            dragSource={dragSource}
            onAdd={onAdd}
            locked={false}
          />
          <p data-testid="lists-waiting">{waiting.length}</p>
        </>
      );
    }
    const screen = await render(
      <MemoryRouter>
        <Library />
      </MemoryRouter>,
    );
    const card = screen.getByTestId('playlist-editor-library').element();
    const count = screen.getByTestId('playlist-editor-library-count');
    const first = count.query();
    const texts = [first?.textContent ?? ''];
    const empty = /No ready media or apps|Nothing matches/;
    expect(card.textContent).not.toMatch(empty);
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        const nodes = record.type === 'characterData' ? [record.target] : record.addedNodes;
        for (const node of nodes) {
          if (node.textContent && empty.test(node.textContent)) texts.push(node.textContent);
        }
      }
      const text = count.query()?.textContent ?? '';
      if (text !== texts.at(-1)) texts.push(text);
    });
    observer.observe(card, { childList: true, characterData: true, subtree: true });
    onTestFinished(() => observer.disconnect());

    mediaList.live()[0]!.answer({ items: files, storage: { usedBytes: 0, limitBytes: 1_000_000 } });
    await expect.element(screen.getByText('Loading media')).not.toBeInTheDocument();
    const checkCount = async (label: string) => {
      await expect.element(count).toHaveTextContent(label);
      expect(texts).toEqual(['', label]);
      expect(count.element()).toBe(first);
      await expect.element(count).toHaveAttribute('aria-live', 'polite');
    };
    return { screen, count, checkCount, apps, pages, maps, onAdd, dragSource };
  }

  // Load the portal styles before the feature styles, just for the tests that measure the card.
  function loadPortalStyles() {
    const style = document.createElement('style');
    style.textContent = portalStyles;
    document.head.prepend(style);
    onTestFinished(() => style.remove());
  }

  it.each([1280, 390])(
    'keeps the first file in place when the count arrives at %i px',
    async (width) => {
      loadPortalStyles();
      const { innerWidth, innerHeight } = window;
      onTestFinished(() => page.viewport(innerWidth, innerHeight));
      await page.viewport(width, 900);
      expect(window.innerWidth).toBe(width);
      const { screen, apps, checkCount } = await open([media(3, 'image'), media(4, 'video')]);
      const first = screen.getByTestId('playlist-editor-library-item').first();
      await expect.element(first).toBeVisible();
      await document.fonts.ready;
      const top = first.element().getBoundingClientRect().top;
      apps.live()[0]!.answer([app(1)]);
      await checkCount('3 items');
      expect(first.element().getBoundingClientRect().top).toBe(top);
    },
  );

  describe.each([1280, 390])('with a folder selected at %i px', (width) => {
    it.each([
      { lists: 'some made', extras: true, empty: false, count: '2 of 5 items' },
      { lists: 'none made', extras: true, empty: true, count: '2 files' },
      { lists: 'web pages and Wayfinding off', extras: false, empty: false, count: '2 of 3 items' },
    ])('keeps the first file in place ($lists)', async ({ extras, empty, count }) => {
      loadPortalStyles();
      const { innerWidth, innerHeight } = window;
      onTestFinished(() => page.viewport(innerWidth, innerHeight));
      await page.viewport(width, 900);
      expect(window.innerWidth).toBe(width);
      const { screen, apps, pages, maps, checkCount } = await open(
        [media(3, 'image'), media(4, 'video')],
        extras,
      );
      const folder = screen.getByTestId('playlist-editor-library-folder');
      await expect.element(folder).toBeEnabled();
      await folder.selectOptions('root');
      await expect.element(screen.getByText('Loading tags')).not.toBeInTheDocument();
      const first = screen.getByTestId('playlist-editor-library-item').first();
      await expect.element(first).toBeVisible();
      await document.fonts.ready;
      const firstTop = () => {
        expect(window.scrollY).toBe(0);
        return first.element().getBoundingClientRect().top;
      };
      const top = firstTop();
      apps.live()[0]!.answer(empty ? [] : [app(1)]);
      await settle();
      expect(firstTop()).toBe(top);
      if (extras) {
        pages.live()[0]!.answer(empty ? [] : [webPage(5)]);
        await settle();
        expect(firstTop()).toBe(top);
        maps.live()[0]!.answer(empty ? [] : [wayfindingApp(6)]);
        await settle();
        expect(firstTop()).toBe(top);
      }
      await checkCount(count);
      expect(firstTop()).toBe(top);
      const note = extras
        ? 'Apps, web pages and Wayfinding apps have no folder or tags, so they are not listed while those filters are on.'
        : 'Apps have no folder or tags, so they are not listed while those filters are on.';
      expect(screen.getByText(note, { exact: true }).element()).toBeVisible();
    });
  });

  it.each([
    ['no files', 'answer'],
    ['no files', 'failure'],
    ['Apps selected', 'answer'],
    ['Apps selected', 'failure'],
    ['a search that no file matches', 'answer'],
    ['a search that no file matches', 'failure'],
  ])('shows loading with %s until the apps finish (%s)', async (state, result) => {
    loadPortalStyles();
    const noFiles = state === 'no files';
    const { screen, apps, checkCount } = await open(noFiles ? [] : [media(3, 'image')]);
    if (state === 'Apps selected')
      await screen.getByRole('button', { name: 'Apps', exact: true }).click();
    if (state === 'a search that no file matches')
      await screen.getByTestId('playlist-editor-library-search').fill(app(1).name);
    const loading = screen.getByRole('status');
    await expect.element(loading).toHaveTextContent('Loading');
    await expect.element(loading).toHaveAttribute('aria-busy', 'true');
    expect(loading.element().querySelector('.tx-skeleton--block')).toBeVisible();
    expect(screen.getByText(/No ready media or apps|Nothing matches/).query()).toBeNull();

    if (result === 'answer') {
      apps.live()[0]!.answer([app(1)]);
      await checkCount(noFiles ? '1 item' : '1 of 2 items');
    } else {
      apps.live()[0]!.fail(new Error('offline'));
      await expect.element(screen.getByText('Apps could not be loaded')).toBeVisible();
      await expect
        .element(screen.getByText(noFiles ? 'No ready media or apps' : 'Nothing matches'))
        .toBeVisible();
    }
    await expect.element(loading).not.toBeInTheDocument();
  });

  it('shows files in the playlist editor while tags are loading (CMS-308)', async () => {
    const tags = heldReads<TagDto[]>();
    // StrictMode starts the read twice.
    listTags.mockImplementationOnce(tags.read).mockImplementationOnce(tags.read);
    const screen = await renderCard(null, () => null, null, { current: null }, [media(3, 'image')]);
    expect(screen.getByText('Loading tags').element()).toBeInTheDocument();
    expect(screen.getByTestId('playlist-editor-library-item').element()).toBeVisible();
    tags.live()[0]!.answer([]);
    await expect.element(screen.getByText('Loading tags')).not.toBeInTheDocument();
  });

  it('keeps files searchable, draggable and addable until the apps arrive', async () => {
    const file = media(3, 'image');
    const { screen, count, checkCount, apps, onAdd, dragSource } = await open([
      file,
      media(4, 'video'),
    ]);
    const search = screen.getByTestId('playlist-editor-library-search');
    await search.fill('file-3');
    const item = screen.getByTestId('playlist-editor-library-item');
    await item.click();
    expect(onAdd).toHaveBeenCalledWith({ kind: 'media', media: file });
    const dataTransfer = new DataTransfer();
    item.element().dispatchEvent(new DragEvent('dragstart', { dataTransfer, bubbles: true }));
    expect(dragSource.current).toEqual({ kind: 'media', media: file });
    item.element().dispatchEvent(new DragEvent('dragend', { bubbles: true }));
    await search.fill('');
    expect(count.element().textContent).toBe('');
    apps.live()[0]!.answer([app(1)]);
    await checkCount('3 items');
    await screen.getByTestId('playlist-editor-library-refresh').click();
    apps.live()[0]!.fail(new Error('offline'));
    await settle();
    await checkCount('3 items');
  });

  it('never announces an empty library when the first app follows an empty media list', async () => {
    const { apps, checkCount } = await open([]);
    apps.live()[0]!.answer([app(1)]);
    await checkCount('1 item');
  });

  it.each(['Apps', 'Web pages', 'Maps'])('counts what loaded when %s fail', async (kind) => {
    const { screen, count, apps, pages, maps, checkCount } = await open(
      [media(3, 'image')],
      kind !== 'Apps',
    );
    if (kind !== 'Apps') {
      apps.live()[0]!.answer([app(1)]);
      await expect.element(screen.getByTestId('playlist-editor-library-app')).toBeVisible();
      if (kind === 'Maps') {
        pages.live()[0]!.answer([webPage(5)]);
        await expect.element(screen.getByTestId('playlist-editor-library-web-page')).toBeVisible();
      } else {
        maps.live()[0]!.answer([wayfindingApp(6)]);
        await expect.element(screen.getByTestId('lists-waiting')).toHaveTextContent('1');
      }
    }
    expect(count.element().textContent).toBe('');
    const last = kind === 'Apps' ? apps : kind === 'Maps' ? maps : pages;
    last.live()[0]!.fail(new Error('offline'));
    await expect.element(screen.getByText(`${kind} could not be loaded`)).toBeVisible();
    await checkCount(kind === 'Apps' ? '1 file' : '3 items');
    if (kind === 'Web pages') {
      await expect.element(screen.getByTestId('playlist-editor-library-map')).toBeVisible();
    }
  });

  it('waits for a match in the selected kind and for every kind in the count', async () => {
    const { screen, count, apps, pages, maps, checkCount } = await open([media(3, 'image')], true);
    await screen.getByRole('button', { name: 'Wayfinding', exact: true }).click();
    apps.live()[0]!.answer([app(1)]);
    await expect.element(screen.getByTestId('playlist-editor-library-apps-note')).toBeVisible();
    maps.live()[0]!.answer([wayfindingApp(6)]);
    await expect.element(screen.getByTestId('playlist-editor-library-map')).toBeVisible();
    expect(count.element().textContent).toBe('');
    pages.live()[0]!.answer([webPage(5)]);
    await checkCount('1 of 4 items');
  });

  // Under "All" a late list only adds cards at the end, so a press cannot land on another one.
  describe('lists that answer in any order (CMS-317)', () => {
    async function openAll(files = [media(3, 'image')]) {
      const { screen, apps, pages, maps, checkCount } = await open(files, true);
      const waiting = screen.getByTestId('lists-waiting');
      return {
        screen,
        checkCount,
        names: () =>
          [...document.querySelectorAll('.tx-playlist-editor-media__name')].map(
            (name) => name.textContent,
          ),
        // Wait for the answer to be drawn: a later one drawn with it would hide a card that moved.
        answer: async (list: 'apps' | 'pages' | 'maps', left: number) => {
          if (list === 'apps') apps.live()[0]!.answer([app(1)]);
          else if (list === 'pages') pages.live()[0]!.answer([webPage(5)]);
          else maps.live()[0]!.answer([wayfindingApp(6)]);
          await expect.element(waiting).toHaveTextContent(String(left));
        },
        failApps: async (left: number) => {
          apps.live()[0]!.fail(new Error('offline'));
          await expect.element(waiting).toHaveTextContent(String(left));
        },
      };
    }
    const FILE = media(3, 'image').name;
    const CLOCK = app(1).name;
    const PAGE = webPage(5).name;
    const MAP = wayfindingApp(6).name;

    it.each([
      ['apps', 'pages', 'maps'],
      ['apps', 'maps', 'pages'],
      ['pages', 'apps', 'maps'],
      ['pages', 'maps', 'apps'],
      ['maps', 'apps', 'pages'],
      ['maps', 'pages', 'apps'],
    ] as const)('moves no card (%s, %s, %s)', async (...order) => {
      const { names, answer, checkCount } = await openAll();
      let before = names();
      expect(before).toEqual([FILE]);
      for (const [index, list] of order.entries()) {
        await answer(list, 2 - index);
        const now = names();
        expect(now.slice(0, before.length)).toEqual(before);
        before = now;
      }
      await checkCount('4 items');
      expect(names()).toEqual([FILE, CLOCK, PAGE, MAP]);
    });

    it('waits no longer for apps that fail', async () => {
      const { names, answer, failApps } = await openAll();
      await answer('pages', 2);
      await answer('maps', 1);
      expect(names()).toEqual([FILE]);
      await failApps(0);
      expect(names()).toEqual([FILE, PAGE, MAP]);
    });

    it('shows web pages under their own chip while the apps are loading', async () => {
      const { screen, names, answer, checkCount } = await openAll();
      await answer('pages', 2);
      await screen.getByRole('button', { name: 'Web pages', exact: true }).click();
      await expect.element(screen.getByTestId('playlist-editor-library-web-page')).toBeVisible();
      expect(names()).toEqual([PAGE]);
      await screen.getByRole('button', { name: 'All', exact: true }).click();
      await expect.element(screen.getByTestId('playlist-editor-library-item')).toBeVisible();
      expect(names()).toEqual([FILE]);
      await answer('maps', 1);
      await answer('apps', 0);
      await checkCount('4 items');
    });

    it.each([
      [PAGE, 'apps', ['pages', 'maps']],
      [MAP, 'pages', ['apps', 'maps']],
    ] as const)(
      'shows loading, not "Nothing matches", while the only match, %s, waits for the %s',
      async (match, last, [first, second]) => {
        const { screen, names, answer, checkCount } = await openAll();
        await answer(first, 2);
        await answer(second, 1);
        await screen.getByTestId('playlist-editor-library-search').fill(match);
        await expect.element(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true');
        expect(names()).toEqual([]);
        await answer(last, 0);
        await checkCount('1 of 4 items');
        expect(names()).toEqual([match]);
      },
    );

    it('waits in the same way in a library without files', async () => {
      const { screen, names, answer, checkCount } = await openAll([]);
      await answer('pages', 2);
      await answer('maps', 1);
      expect(names()).toEqual([]);
      await expect.element(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true');
      await answer('apps', 0);
      await checkCount('3 items');
      expect(names()).toEqual([CLOCK, PAGE, MAP]);
    });
  });
});

describe('LibraryCard: the Apps chip', () => {
  it('says why the folder and tag filters are off, and ties the note to both', async () => {
    const screen = await renderCard();
    const folder = screen.getByTestId('playlist-editor-library-folder');
    const tags = screen.getByRole('group', { name: 'Filter by tag' });
    await expect.element(tags).toBeVisible();
    await expect
      .element(screen.getByTestId('playlist-editor-library-apps-note'))
      .not.toBeInTheDocument();
    await expect.element(folder).not.toHaveAttribute('aria-describedby');

    await screen.getByRole('button', { name: 'Apps', exact: true }).click();
    const note = screen.getByTestId('playlist-editor-library-apps-note');
    await expect.element(note).toHaveTextContent('Apps have no folder or tags.');
    await expect.element(folder).toBeDisabled();
    await expect.element(folder).toHaveAccessibleDescription('Apps have no folder or tags.');
    await expect.element(tags).toHaveAccessibleDescription('Apps have no folder or tags.');

    // The other chips have the filters on and no note.
    await screen.getByRole('button', { name: 'Images', exact: true }).click();
    await expect.element(note).not.toBeInTheDocument();
    await expect.element(folder).toBeEnabled();
    await expect.element(folder).not.toHaveAttribute('aria-describedby');
  });
});

describe('LibraryCard: web pages (CMS-18)', () => {
  it('offers no web page while the organisation’s switch is off', async () => {
    const screen = await renderCard(null);
    await expect.element(screen.getByRole('button', { name: 'Apps', exact: true })).toBeVisible();
    await expect
      .element(screen.getByRole('button', { name: 'Web pages', exact: true }))
      .not.toBeInTheDocument();
    await expect
      .element(screen.getByTestId('playlist-editor-library-web-page'))
      .not.toBeInTheDocument();
  });

  it('offers the web pages while it is on, by their own chip, and adds one on a press', async () => {
    const added: unknown[] = [];
    const screen = await renderCard(ready([webPage(5, { name: 'Sales board' })]), (entry) => {
      added.push(entry);
      return 0;
    });
    const card = screen.getByTestId('playlist-editor-library-web-page');
    await expect
      .element(card)
      .toHaveAccessibleName('Add Sales board , Web page · page-5.example.org');
    await screen.getByRole('button', { name: 'Web pages', exact: true }).click();
    await expect
      .element(screen.getByTestId('playlist-editor-library-apps-note'))
      .toHaveTextContent('Web pages have no folder or tags.');
    await expect.element(screen.getByTestId('playlist-editor-library-app')).not.toBeInTheDocument();
    await card.click();
    expect(added).toEqual([{ kind: 'web', webPage: webPage(5, { name: 'Sales board' }) }]);
  });
});

describe('LibraryCard: maps (CMS-117, step 3.4)', () => {
  it('drags a map as it drags an app: the card’s entry is what the filmstrip receives', async () => {
    const made = wayfindingApp(6, { name: 'Foyer map' });
    const dragSource: { current: DragSource | null } = { current: null };
    const screen = await renderCard(null, () => null, ready([made]), dragSource);
    const card = screen.getByTestId('playlist-editor-library-map').element();
    const transfer = new DataTransfer();
    card.dispatchEvent(new DragEvent('dragstart', { dataTransfer: transfer, bubbles: true }));
    expect(dragSource.current).toEqual({ kind: 'wayfinding', wayfindingApp: made });
    expect(transfer.getData('text/plain')).toBe('Foyer map');
    card.dispatchEvent(new DragEvent('dragend', { bubbles: true }));
    expect(dragSource.current).toBeNull();
  });

  it('offers no map while the organisation’s wayfinding is switched off', async () => {
    const screen = await renderCard(null, () => null, null);
    await expect.element(screen.getByTestId('playlist-editor-library-app')).toBeVisible();
    await expect
      .element(screen.getByRole('button', { name: 'Wayfinding', exact: true }))
      .not.toBeInTheDocument();
    await expect.element(screen.getByTestId('playlist-editor-library-map')).not.toBeInTheDocument();
  });

  it('offers the maps while it is on, by their own chip, and adds one on a press', async () => {
    const added: unknown[] = [];
    const made = wayfindingApp(6, { name: 'Foyer map' });
    const screen = await renderCard(
      null,
      (entry) => {
        added.push(entry);
        return 0;
      },
      ready([made]),
    );
    const card = screen.getByTestId('playlist-editor-library-map');
    // What Apps › Wayfinding calls a Wayfinding app has that name here too (Michael, 24 December
    // 2026): the chip is "Wayfinding", the card says "Wayfinding app", and no chip says "Maps".
    await expect.element(card).toHaveAccessibleName('Add Foyer map , Wayfinding app');
    await expect
      .element(screen.getByRole('button', { name: 'Maps', exact: true }))
      .not.toBeInTheDocument();
    await screen.getByRole('button', { name: 'Wayfinding', exact: true }).click();
    await expect
      .element(screen.getByTestId('playlist-editor-library-apps-note'))
      .toHaveTextContent('Wayfinding apps have no folder or tags.');
    await expect.element(screen.getByTestId('playlist-editor-library-app')).not.toBeInTheDocument();
    await card.click();
    expect(added).toEqual([{ kind: 'wayfinding', wayfindingApp: made }]);
  });

  it('names them as Wayfinding apps where a tag filter leaves them out of "All"', async () => {
    // One file carries the tag, so the list is not empty and says what it leaves out.
    const screen = await renderCard(
      null,
      () => null,
      ready([wayfindingApp(6, { name: 'Foyer map' })]),
      undefined,
      [media(3, 'image', { tagIds: [TAG.id] })],
    );
    await expect.element(screen.getByTestId('playlist-editor-library-map')).toBeVisible();
    await screen
      .getByRole('group', { name: 'Filter by tag' })
      .getByRole('button', { name: 'Summer' })
      .click();
    await expect
      .element(
        screen.getByText(
          'Apps, web pages and Wayfinding apps have no folder or tags, so they are not listed while those filters are on.',
        ),
      )
      .toBeVisible();
    await expect.element(screen.getByTestId('playlist-editor-library-map')).not.toBeInTheDocument();
  });
});

describe('LibraryCard: without a sequence to drag to (CMS-198)', () => {
  it('drags nothing and says nothing of dragging; a press adds', async () => {
    const onAdd = vi.fn(() => 0);
    const screen = await renderCard(null, onAdd, null, null, [media(3, 'image')]);
    const card = screen.getByTestId('playlist-editor-library');
    await expect
      .element(screen.getByText('Choose a file or an app to add it at the end.', { exact: true }))
      .toBeVisible();
    await expect.element(card).not.toMatchTextContent(/drag/);
    const file = screen.getByTestId('playlist-editor-library-item');
    expect(card.element().querySelectorAll('[draggable="true"]')).toHaveLength(0);
    await file.click();
    expect(onAdd).toHaveBeenCalledWith({ kind: 'media', media: media(3, 'image') });
  });

  it('opens the media library in a new tab, so that nothing chosen is lost', async () => {
    const waiting = [media(4, 'image', { status: 'processing' })];
    const dialog = await renderCard(null, () => null, null, null, waiting);
    await expect
      .element(dialog.getByRole('link', { name: 'media library, in a new tab' }))
      .toHaveAttribute('target', '_blank');
    await dialog.unmount();
    const editor = await renderCard(null, () => null, null, { current: null }, waiting);
    await expect
      .element(editor.getByRole('link', { name: 'media library', exact: true }))
      .not.toHaveAttribute('target');
  });
});
