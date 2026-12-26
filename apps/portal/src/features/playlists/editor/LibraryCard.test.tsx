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
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import type { LoadResult } from '../../../hooks/useLoad.ts';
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
        limits={{
          minImageItemDurationMs: 1_000,
          maxImageItemDurationMs: 3_600_000,
          maxPlaylistItems: 200,
        }}
        dragSource={dragSource}
        onAdd={onAdd}
        locked={false}
      />
    </MemoryRouter>,
  );
}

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
