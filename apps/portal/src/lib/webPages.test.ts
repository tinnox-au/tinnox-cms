import {
  DEFAULT_LIMITS,
  WEB_ADDRESS_PROBLEM_MESSAGES,
  type PlaylistSummaryDto,
} from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { ID, media, webPage } from './mediaLibrary.test-support.ts';
import {
  addEntry,
  editorDraftFromPlaylist,
  filterWebPages,
  NO_LIBRARY_FILTERS,
} from './playlistEditor.ts';
import { draftSignature, itemName, validateDraft } from './playlistDraft.ts';
import { pushIssueText } from './screenStatusPush.ts';
import {
  addressProblem,
  anyHoldsWebPage,
  fallbackChoices,
  fallbackLabel,
  filterWebPageList,
  NEW_WEB_PAGE_DRAFT,
  playlistHoldsWebPage,
  validateNewWebPage,
  validateWebPageEdit,
  WEB_PAGE_IN_ZONE_NOTE,
  WEB_PAGE_LIMITS,
  webPageDraftFromDto,
  webPageHost,
  webPageIsDirty,
  webPageOnScreenNote,
  webPageZoneCount,
  widthProblem,
  withoutErrorsOf,
} from './webPages.ts';

const T = '2026-11-14T03:00:00.000Z';

describe('the address as typed (CMS-18 section 4.4)', () => {
  it('says nothing while the field is empty or holds the start of https://', () => {
    for (const text of ['', 'h', 'http', 'HTTPS:', 'https://']) {
      expect(addressProblem(text), text).toBeNull();
    }
  });

  it('gives the shared validator’s sentence for each refused form', () => {
    expect(addressProblem('http://example.org/')).toBe(WEB_ADDRESS_PROBLEM_MESSAGES.not_https);
    expect(addressProblem('https://192.168.1.10/')).toBe(WEB_ADDRESS_PROBLEM_MESSAGES.ip_address);
    expect(addressProblem('https://printer/')).toBe(WEB_ADDRESS_PROBLEM_MESSAGES.single_label);
    expect(addressProblem('https://nas.local/')).toBe(WEB_ADDRESS_PROBLEM_MESSAGES.reserved_name);
    expect(addressProblem('https://user:pw@example.org/')).toBe(
      WEB_ADDRESS_PROBLEM_MESSAGES.credentials,
    );
    expect(addressProblem('https://example.org:8443/')).toBe(WEB_ADDRESS_PROBLEM_MESSAGES.port);
    expect(addressProblem('www.example.org')).toBe(WEB_ADDRESS_PROBLEM_MESSAGES.not_a_url);
  });

  it('accepts a public https address, and a .test name the end-to-end stack serves', () => {
    expect(addressProblem('https://dashboard.example.org/board?id=7')).toBeNull();
    expect(addressProblem('https://pages.tinnox.test/clock')).toBeNull();
  });
});

describe('the page width', () => {
  it('takes whole pixels from 320 to 3840', () => {
    expect(widthProblem('1920')).toBeNull();
    expect(widthProblem(' 320 ')).toBeNull();
    expect(widthProblem('3840')).toBeNull();
    expect(widthProblem('319')).toBe('Enter a width from 320 to 3840 pixels.');
    expect(widthProblem('3841')).toBe('Enter a width from 320 to 3840 pixels.');
    expect(widthProblem('19.5')).toBe('Enter a whole number of pixels from 320 to 3840.');
    expect(widthProblem('')).toBe('Enter a whole number of pixels from 320 to 3840.');
  });
});

describe('adding a web page', () => {
  it('starts at 1920 px with no fallback', () => {
    expect(NEW_WEB_PAGE_DRAFT.widthText).toBe('1920');
    expect(NEW_WEB_PAGE_DRAFT.fallbackMediaId).toBeNull();
  });

  it('gives every field’s problem on save, an empty address included', () => {
    const result = validateNewWebPage({ ...NEW_WEB_PAGE_DRAFT, widthText: '10' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.name).toBe('Enter a name.');
    expect(result.errors.url).toBe('Enter the address of the page, starting with https://.');
    expect(result.errors.pageWidthPx).toBe('Enter a width from 320 to 3840 pixels.');
  });

  it('sends the address in its canonical spelling, and no empty description', () => {
    const result = validateNewWebPage({
      ...NEW_WEB_PAGE_DRAFT,
      name: '  Sales board ',
      url: 'HTTPS://Board.Example.org',
      fallbackMediaId: ID(3),
    });
    expect(result).toEqual({
      ok: true,
      value: {
        name: 'Sales board',
        url: 'https://board.example.org/',
        pageWidthPx: 1920,
        fallbackMediaId: ID(3),
      },
    });
  });
});

describe('editing a web page (D24)', () => {
  const saved = webPage(4, { description: 'Kept', fallbackMediaId: ID(3) });

  it('sends only the fields that changed', () => {
    const draft = { ...webPageDraftFromDto(saved), widthText: '1280' };
    const result = validateWebPageEdit(draft, saved);
    expect(result.ok && result.value).toEqual({ pageWidthPx: 1280 });
  });

  it('counts an address typed again in another spelling as no change', () => {
    const draft = { ...webPageDraftFromDto(saved), url: 'https://PAGE-4.example.org' };
    expect(webPageIsDirty(draft, saved)).toBe(false);
    expect(validateWebPageEdit(draft, saved)).toEqual({ ok: true, value: null });
  });

  it('clears the fallback and the description with null', () => {
    const draft = { ...webPageDraftFromDto(saved), fallbackMediaId: null, description: ' ' };
    const result = validateWebPageEdit(draft, saved);
    expect(result.ok && result.value).toEqual({ fallbackMediaId: null, description: null });
  });

  it('drops an error once its field is typed in again', () => {
    const before = webPageDraftFromDto(saved);
    const errors = { url: 'x', name: 'y', form: 'z' };
    expect(withoutErrorsOf(errors, before, { ...before, url: 'https://a.example.org/' })).toEqual({
      name: 'y',
    });
  });
});

describe('the fallback image', () => {
  it('offers the ready images only, by name', () => {
    const items = [
      media(1, 'image', { name: 'b.png' }),
      media(2, 'video'),
      media(3, 'image', { name: 'a.png' }),
      media(4, 'image', { status: 'processing' }),
    ];
    expect(fallbackChoices(items).map((item) => item.id)).toEqual([ID(3), ID(1)]);
  });

  it('names it, or says it is none or not in the library', () => {
    const library = new Map([[ID(1), media(1, 'image', { name: 'Closed.png' })]]);
    expect(fallbackLabel(null, library)).toBe('None');
    expect(fallbackLabel(ID(1), library)).toBe('Closed.png');
    expect(fallbackLabel(ID(2), library)).toBe('An image not in the library');
    expect(fallbackLabel(ID(2), null)).toBe('An image');
  });
});

describe('the list', () => {
  it('searches the name, the description and the address', () => {
    const pages = [webPage(1), webPage(2, { description: 'Sales' }), webPage(3)];
    expect(filterWebPageList(pages, 'sales').map((p) => p.id)).toEqual([ID(2)]);
    expect(filterWebPageList(pages, 'page-3').map((p) => p.id)).toEqual([ID(3)]);
  });

  it('shows the host alone where the whole address does not fit', () => {
    expect(webPageHost('https://board.example.org/a?b=c')).toBe('board.example.org');
  });
});

describe('layouts (section 3 and 4.3)', () => {
  const summary = (
    n: number,
    holdsWebPage?: boolean,
  ): PlaylistSummaryDto & {
    holdsWebPage?: boolean;
  } => ({
    id: ID(n),
    name: `Playlist ${n}`,
    description: null,
    itemCount: 1,
    totalDurationMs: 1000,
    kinds: ['app'],
    previewMediaIds: [],
    previewFit: null,
    assignedDisplayCount: 0,
    createdAt: T,
    updatedAt: T,
    ...(holdsWebPage === undefined ? {} : { holdsWebPage }),
  });

  it('counts the zones whose playlist holds a web page', () => {
    const playlists = [summary(1, true), summary(2, false), summary(3)];
    expect(webPageZoneCount([{ playlistId: ID(2) }, { playlistId: ID(3) }], playlists)).toBe(0);
    expect(webPageZoneCount([{ playlistId: ID(1) }, { playlistId: '' }], playlists)).toBe(1);
    expect(webPageZoneCount([{ playlistId: ID(1) }, { playlistId: ID(1) }], playlists)).toBe(2);
  });

  it('finds a web page among the playlists a schedule or a layout names', () => {
    const playlists = [summary(1, true), summary(2, false), summary(3)];
    expect(anyHoldsWebPage([ID(2), ID(3)], playlists)).toBe(false);
    expect(anyHoldsWebPage([ID(3), ID(1)], playlists)).toBe(true);
    expect(anyHoldsWebPage([], playlists)).toBe(false);
  });
});

describe('the screen page’s notice (section 3: a rotated screen or one with a content area)', () => {
  const RECT = { x: 0, y: 0, width: 960, height: 540 };

  it('says nothing for a screen that shows a full-screen web page in a window of its own', () => {
    expect(webPageOnScreenNote({ rotation: 0, contentRect: null })).toBeNull();
  });

  it('names why the page is shown inside the player’s page, in the layout notice’s words', () => {
    expect(webPageOnScreenNote({ rotation: 90, contentRect: null })).toBe(
      'This screen is rotated, so a web page in its content is shown inside the player’s page. Sites that refuse to be shown inside another page do not work there.',
    );
    expect(webPageOnScreenNote({ rotation: 0, contentRect: RECT })).toMatch(
      /^This screen has a content area, so/,
    );
    expect(webPageOnScreenNote({ rotation: 270, contentRect: RECT })).toMatch(
      /^This screen is rotated and has a content area, so/,
    );
    // The same wording family: the layout notice's second sentence, the form's limit.
    const sentence = 'Sites that refuse to be shown inside another page do not work there.';
    expect(WEB_PAGE_IN_ZONE_NOTE).toContain(sentence);
    expect(webPageOnScreenNote({ rotation: 180, contentRect: null })).toContain(sentence);
    expect(WEB_PAGE_LIMITS[1]).toMatch(/on a rotated screen or on a screen with a content area/);
  });

  it('reads whether a playlist read in full holds a web page', () => {
    const board = webPage(5);
    expect(
      playlistHoldsWebPage({
        items: [{ id: ID(3), position: 0, appId: board.id, durationMs: 60_000, webPage: board }],
      }),
    ).toBe(true);
    expect(playlistHoldsWebPage({ items: [] })).toBe(false);
  });
});

describe('the push page’s plain reasons for the two web publish codes', () => {
  it('replaces the server’s sentence for those two and keeps it for the rest', () => {
    expect(pushIssueText({ code: 'web_pages_not_enabled', message: 'server' })).toMatch(
      /^Web pages cannot be shown on this screen yet: they are not switched on for this organisation, or this screen cannot show them\.$/,
    );
    expect(pushIssueText({ code: 'web_in_more_than_one_zone', message: 'server' })).toMatch(
      /^Web pages can play in one zone of a layout only/,
    );
    expect(pushIssueText({ code: 'playlist_empty', message: 'The playlist is empty.' })).toBe(
      'The playlist is empty.',
    );
  });
});

describe('a web page in the playlist editor', () => {
  const page = webPage(7);
  const playlist = {
    id: ID(8),
    name: 'Foyer',
    description: null,
    transition: 'cut' as const,
    shuffle: false,
    createdAt: T,
    updatedAt: T,
    items: [{ id: ID(9), position: 0, appId: page.id, durationMs: 90_000, webPage: page }],
  };
  const limits = DEFAULT_LIMITS;

  it('reads it with its time on screen and saves it as an app item', () => {
    const draft = editorDraftFromPlaylist(playlist);
    const [item] = draft.items;
    expect(item?.source).toBe('web');
    expect(item?.durationText).toBe('90');
    expect(item === undefined ? null : itemName(item)).toBe('Web page 7');
    const result = validateDraft(draft, limits);
    expect(result.ok && result.value.items).toEqual([{ appId: page.id, durationMs: 90_000 }]);
  });

  it('is added from the library with a minute on screen, and changes the draft', () => {
    const draft = editorDraftFromPlaylist({ ...playlist, items: [] });
    const added = addEntry(draft, { kind: 'web', webPage: page }, 'k', limits);
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.draft.items[0]).toMatchObject({ source: 'web', durationText: '60' });
    expect(draftSignature(added.draft)).not.toBe(draftSignature(draft));
  });

  it('is listed like an app: by its own kind, or under All with no folder or tag filter', () => {
    const pages = [page, webPage(8, { name: 'Menu board' })];
    expect(filterWebPages(pages, NO_LIBRARY_FILTERS)).toHaveLength(2);
    expect(filterWebPages(pages, { ...NO_LIBRARY_FILTERS, kind: 'web', query: 'menu' })).toEqual([
      pages[1],
    ]);
    expect(filterWebPages(pages, { ...NO_LIBRARY_FILTERS, kind: 'app' })).toEqual([]);
    expect(filterWebPages(pages, { ...NO_LIBRARY_FILTERS, folder: 'root' })).toEqual([]);
  });
});
