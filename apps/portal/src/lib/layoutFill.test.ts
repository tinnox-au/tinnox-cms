import {
  ABSOLUTE,
  DEFAULT_LIMITS,
  type LayoutInput,
  type MediaDto,
  type PlaylistDto,
} from '@tinnox/contracts';
import { describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../api/client.ts';
import type { PortalPlaylistSummary } from '../api/playlistSummary.ts';
import {
  createLayoutFill,
  NOTHING_CHOSEN,
  zoneContentName,
  type LayoutFill,
  type PlaylistCalls,
  withFit,
  type ZoneContent,
} from './layoutFill.ts';
import type { LayoutDraft } from './layouts.ts';
import { app, ID, media, wayfindingApp, webPage } from './mediaLibrary.test-support.ts';
import { addEntry, validateEditorDraft, type LibraryEntry } from './playlistEditor.ts';

const SUNRISE = media(5, 'image', { name: 'sunrise.jpg' });
const FILM = media(6, 'video', { name: 'film.mp4' });

/** What the dialog hands over for these files and apps. */
function chosen(name: string, ...picked: readonly (MediaDto | LibraryEntry)[]): ZoneContent {
  let draft = { ...NOTHING_CHOSEN, name };
  for (const [index, one] of picked.entries()) {
    const entry: LibraryEntry = 'sha256' in one ? { kind: 'media', media: one } : one;
    const added = addEntry(draft, entry, `item-${String(index)}`, DEFAULT_LIMITS);
    if (!added.ok) throw new Error('refused');
    draft = added.draft;
  }
  const checked = validateEditorDraft(draft, DEFAULT_LIMITS);
  if (!checked.ok) throw new Error('not valid');
  return { draft, fit: null, body: checked.value };
}

const items = (...files: readonly MediaDto[]) => chosen('any', ...files).draft.items;

const zones = (...playlistIds: readonly string[]) => ({
  name: 'Foyer',
  description: null,
  zones: playlistIds.map((playlistId) => ({
    playlistId,
    name: null,
    x: 0,
    y: 0,
    width: 10,
    height: 10,
  })),
});
const input = (...playlistIds: readonly string[]) =>
  zones(...playlistIds) as unknown as LayoutInput;
const draftOf = (...playlistIds: readonly string[]) =>
  zones(...playlistIds) as unknown as LayoutDraft;

const refusal = (
  status: number,
  code: 'not_found' | 'stale' | 'validation_failed',
  details: { path: string; message: string }[] = [],
) => new ApiRequestError({ status, code, message: `Refused: ${code}`, fromApi: true, details });
const LOST = () =>
  new ApiRequestError({ status: 0, code: 'network_error', message: 'No answer', fromApi: false });

/** The playlists as the API keeps them: POST takes a name, PUT replaces the version it names. */
function playlistServer() {
  const stored: PlaylistDto[] = [];
  let version = 0;
  const at = () => new Date(Date.UTC(2026, 11, 20) + (version += 1) * 1000).toISOString();
  const create = (name: string): PlaylistDto => {
    const now = at();
    const made: PlaylistDto = {
      id: crypto.randomUUID(),
      name,
      description: null,
      items: [],
      transition: 'cut',
      shuffle: false,
      createdAt: now,
      updatedAt: now,
    };
    stored.push(made);
    return made;
  };
  const read = (id: string): PlaylistDto => {
    const one = stored.find((playlist) => playlist.id === id);
    if (one === undefined) throw refusal(404, 'not_found');
    return one;
  };
  const replace: (...args: Parameters<PlaylistCalls['replace']>) => PlaylistDto = (from, body) => {
    const before = read(from.id);
    if (before.updatedAt !== from.updatedAt) throw refusal(409, 'stale');
    const next: PlaylistDto = {
      ...before,
      name: body.name,
      description: body.description ?? null,
      transition: body.transition ?? before.transition,
      shuffle: body.shuffle ?? before.shuffle,
      items: body.items.map((item, position) => {
        if (!('mediaId' in item)) throw new Error('these tests store files only');
        const file = item.mediaId === SUNRISE.id ? SUNRISE : FILM;
        return { ...item, id: ID(position), position, fit: item.fit ?? null, media: file };
      }),
      updatedAt: at(),
    };
    stored[stored.indexOf(before)] = next;
    return next;
  };
  const calls = {
    list: vi.fn(() =>
      Promise.resolve(
        stored.map(
          ({ id, name, items: held }) =>
            ({ id, name, itemCount: held.length }) as PortalPlaylistSummary,
        ),
      ),
    ),
    create: vi.fn((name: string) => Promise.resolve(create(name))),
    read: vi.fn((id: string) => Promise.resolve().then(() => read(id))),
    replace: vi.fn<PlaylistCalls['replace']>((from, body) =>
      Promise.resolve().then(() => replace(from, body)),
    ),
  };
  return {
    calls,
    stored,
    create,
    replace,
    /** What each playlist holds, by name. */
    held: () =>
      stored.map(({ name, items: held }) => [
        name,
        ...held.map((item) => ('media' in item ? item.media.name : '')),
      ]),
  };
}

const failed = async (attempt: Promise<void>): Promise<unknown> => {
  try {
    await attempt;
  } catch (error) {
    return error;
  }
  throw new Error('it was to fail');
};

/** The id a layout is sent with for `key`. */
const sentAs = (fill: LayoutFill, key: string) => fill.sent(input(key)).zones[0]?.playlistId;

describe('zoneContentName', () => {
  it('names what it holds, then the layout', () => {
    expect(zoneContentName(items(SUNRISE), 'Foyer', [])).toBe('sunrise.jpg · Foyer');
    expect(zoneContentName(items(SUNRISE, FILM, FILM), ' Foyer ', [])).toBe(
      'sunrise.jpg and 2 more · Foyer',
    );
  });

  it('takes the first number that is free, whatever the case of the names there are', () => {
    expect(zoneContentName(items(SUNRISE), 'Foyer', ['Sunrise.jpg · foyer', 'Lobby'])).toBe(
      'sunrise.jpg · Foyer (2)',
    );
    expect(
      zoneContentName(items(SUNRISE), 'Foyer', ['sunrise.jpg · Foyer', 'sunrise.jpg · Foyer (2)']),
    ).toBe('sunrise.jpg · Foyer (3)');
  });

  it('cuts both names to the limit, never the count, the number or a character in half', () => {
    const long = media(1, 'image', { name: `a${'🎬'.repeat(80)}` });
    const first = zoneContentName(items(long, FILM), 'L'.repeat(ABSOLUTE.maxNameLength), []);
    expect(first.length).toBeLessThanOrEqual(ABSOLUTE.maxNameLength);
    expect(first).toMatch(/^a(?:🎬)+ and 1 more · L+$/u);
    const second = zoneContentName(items(long, FILM), 'L'.repeat(ABSOLUTE.maxNameLength), [first]);
    expect(second.length).toBeLessThanOrEqual(ABSOLUTE.maxNameLength);
    expect(second).toMatch(/^a(?:🎬)+ and 1 more · L+ \(2\)$/u);
    // The room one name does not need goes to the other.
    expect(zoneContentName(items(SUNRISE), 'L'.repeat(ABSOLUTE.maxNameLength), [])).toBe(
      `sunrise.jpg · ${'L'.repeat(ABSOLUTE.maxNameLength - 'sunrise.jpg · '.length)}`,
    );
  });

  it('leaves out a file name that a playlist may not have', () => {
    const odd = media(1, 'image', { name: 'one\u202Etwo.png' });
    expect(zoneContentName(items(odd), 'Foyer', [])).toBe('Zone content · Foyer');
  });

  it('leaves out a layout name that is not valid as typed, which only Save says', () => {
    for (const typed of ['Foyer\u200E', 'Foy\ter', '  ']) {
      expect(zoneContentName(items(SUNRISE), typed, [])).toBe('sunrise.jpg');
    }
    expect(zoneContentName(items(SUNRISE, FILM), 'Foy\ter', ['sunrise.jpg and 1 more'])).toBe(
      'sunrise.jpg and 1 more (2)',
    );
  });
});

describe('createLayoutFill: what a zone shows before Save', () => {
  it('lists the content a zone holds as the playlist it will be, and no other', () => {
    const fill = createLayoutFill();
    const key = fill.add(
      chosen('Mixed', SUNRISE, FILM, SUNRISE, { kind: 'web', webPage: webPage(7) }),
    );
    const read = [{ id: ID(1) } as PortalPlaylistSummary];
    expect(fill.listed(read, draftOf(ID(1)))).toBe(read);
    const [, own] = fill.listed(read, draftOf(ID(1), key));
    expect(own).toMatchObject({
      id: key,
      name: 'Mixed',
      itemCount: 4,
      kinds: ['image', 'video'],
      holdsWebPage: true,
      holdsWayfinding: false,
      previewMediaIds: [SUNRISE.id, FILM.id],
      previewFit: null,
    });
    expect(fill.contentOf(key)?.draft.name).toBe('Mixed');
    expect(fill.contentOf(ID(1))).toBeNull();
  });

  it('says that it holds a map', () => {
    const fill = createLayoutFill();
    const key = fill.add(chosen('Map', { kind: 'wayfinding', wayfindingApp: wayfindingApp(8) }));
    expect(fill.listed([], draftOf(key))[0]).toMatchObject({ holdsWayfinding: true, kinds: [] });
    expect(fill.listed([], draftOf(key))[0]?.holdsTouchMap).toBeUndefined();
    const touch = { idleSeconds: 60, panelDiagonalMm: 1_400, panelLowerEdgeMm: null };
    const kiosk = fill.add(
      chosen('Kiosk', { kind: 'wayfinding', wayfindingApp: wayfindingApp(8, { touch }) }),
    );
    expect(fill.listed([], draftOf(kiosk))[0]?.holdsTouchMap).toBe(true);
  });
});

describe('withFit: one fit for all that is chosen (CMS-258)', () => {
  const PLAN = media(9, 'image', { kind: 'document', name: 'plan.pdf', pageCount: 2 });
  const { draft } = chosen('any', { kind: 'app', app: app(7) }, SUNRISE, PLAN, FILM);
  const fits = (of: typeof draft) => of.items.map((item) => ('fit' in item ? item.fit : 'no fit'));
  const listed = (content: ZoneContent) => {
    const fill = createLayoutFill();
    return fill.listed([], draftOf(fill.add(content)))[0]?.previewFit;
  };

  it('gives it to every picture, video and document, and none to an app', () => {
    const cover = withFit(draft, 'cover');
    expect(fits(cover)).toEqual(['no fit', 'cover', 'cover', 'cover']);
    const checked = validateEditorDraft(cover, DEFAULT_LIMITS);
    expect(checked.ok && checked.value.items[0]).toEqual({ appId: ID(7), durationMs: 10_000 });
    // Back to the screen's own: a document has no such choice, and is whole as when it was added.
    expect(fits(withFit(cover, null))).toEqual(['no fit', null, 'contain', null]);
    expect(withFit(draft, null)).toEqual(draft);
  });

  it('is what the zone’s picture is shown with: that of the first item with one', () => {
    const { body } = chosen('any', SUNRISE);
    const content = (fit: 'contain' | 'cover' | null) =>
      ({ draft: withFit(draft, fit), fit, body }) satisfies ZoneContent;
    expect(listed(content('cover'))).toBe('cover');
    expect(listed(content('contain'))).toBe('contain');
    expect(listed(content(null))).toBeNull();
    expect(listed(chosen('Plan', PLAN, SUNRISE))).toBe('contain');
    expect(listed(chosen('Clock', { kind: 'app', app: app(7) }))).toBeNull();
  });
});

describe('createLayoutFill: making the playlists', () => {
  it('makes one for each content once, and sends the layout with their ids', async () => {
    const server = playlistServer();
    const fill = createLayoutFill();
    const [a, b] = [fill.add(chosen('A', SUNRISE)), fill.add(chosen('B', FILM, SUNRISE))];
    expect(fill.isDue(input(ID(1)))).toBe(false);
    expect(fill.isDue(input(a, ID(1), b))).toBe(true);
    // Two zones play the first.
    await fill.make(input(a, ID(1), b, a), server.calls);
    expect(server.held()).toEqual([
      ['A', 'sunrise.jpg'],
      ['B', 'film.mp4', 'sunrise.jpg'],
    ]);
    const [idA, idB] = server.stored.map(({ id }) => id);
    expect(fill.sent(input(a, ID(1), b, a)).zones.map((zone) => zone.playlistId)).toEqual([
      idA,
      ID(1),
      idB,
      idA,
    ]);
    // An Undo step that holds the key leads to the same playlist.
    expect(fill.withIds(draftOf(a)).zones[0]?.playlistId).toBe(idA);
    expect(fill.isDue(input(a, b))).toBe(false);
    expect(fill.contentOf(a)).toBeNull();
    await fill.make(input(a, b), server.calls);
    expect(server.calls.create).toHaveBeenCalledTimes(2);
  });

  it('leaves out content no zone holds any more', async () => {
    const server = playlistServer();
    const fill = createLayoutFill();
    fill.add(chosen('Dropped', SUNRISE));
    await fill.make(input(fill.add(chosen('Kept', FILM))), server.calls);
    expect(server.held()).toEqual([['Kept', 'film.mp4']]);
  });

  it('finds the playlist of a create whose answer was lost, and no other that is empty', async () => {
    const server = playlistServer();
    server.create('Lobby loop');
    const fill = createLayoutFill();
    const key = fill.add(chosen('A', SUNRISE));
    server.calls.create.mockImplementationOnce((name) => {
      server.create(name);
      return Promise.reject(LOST());
    });
    expect(await failed(fill.make(input(key), server.calls))).toMatchObject({
      code: 'network_error',
    });
    await fill.make(input(key), server.calls);
    expect(server.calls.create).toHaveBeenCalledOnce();
    expect(server.held()).toEqual([['Lobby loop'], ['A', 'sunrise.jpg']]);
  });

  it('makes it again when the lost create never arrived', async () => {
    const server = playlistServer();
    const fill = createLayoutFill();
    const key = fill.add(chosen('A', SUNRISE));
    server.calls.create.mockRejectedValueOnce(LOST());
    await failed(fill.make(input(key), server.calls));
    await fill.make(input(key), server.calls);
    expect(server.held()).toEqual([['A', 'sunrise.jpg']]);
  });

  it('knows its own content after the answer that filled it was lost', async () => {
    const server = playlistServer();
    const fill = createLayoutFill();
    const key = fill.add(chosen('A', SUNRISE));
    server.calls.replace.mockImplementationOnce((from, body) => {
      server.replace(from, body);
      return Promise.reject(LOST());
    });
    await failed(fill.make(input(key), server.calls));
    await fill.make(input(key), server.calls);
    expect(server.calls.replace).toHaveBeenCalledOnce();
    expect(sentAs(fill, key)).toBe(server.stored[0]?.id);
    expect(server.held()).toEqual([['A', 'sunrise.jpg']]);
  });

  it('makes no second one when another zone comes before the content whose answer was lost', async () => {
    const server = playlistServer();
    const fill = createLayoutFill();
    const [first, lost] = [fill.add(chosen('A', SUNRISE)), fill.add(chosen('B', FILM))];
    server.calls.replace.mockImplementationOnce((from, body) => {
      server.replace(from, body);
      return Promise.reject(LOST());
    });
    await failed(fill.make(input(ID(1), lost), server.calls));
    await fill.make(input(first, lost), server.calls);
    expect(server.held()).toEqual([
      ['B', 'film.mp4'],
      ['A', 'sunrise.jpg'],
    ]);
    expect(sentAs(fill, lost)).toBe(server.stored[0]?.id);
  });

  it('knows the same content chosen again, whichever of the two arrived', async () => {
    for (const arrived of [0, 1]) {
      const server = playlistServer();
      const fill = createLayoutFill();
      const [before, again] = [fill.add(chosen('A', SUNRISE)), fill.add(chosen('A', SUNRISE))];
      for (const [turn, key] of [before, again].slice(0, arrived + 1).entries()) {
        server.calls.replace.mockImplementationOnce((from, body) => {
          if (turn === arrived) server.replace(from, body);
          return Promise.reject(LOST());
        });
        await failed(fill.make(input(key), server.calls));
      }
      await fill.make(input(again), server.calls);
      expect(server.held()).toEqual([['A', 'sunrise.jpg']]);
      expect(sentAs(fill, again)).toBe(server.stored[0]?.id);
    }
  });

  it('leads each of two equal choices to the one playlist, so that Undo makes no other', async () => {
    const server = playlistServer();
    const fill = createLayoutFill();
    const [before, again] = [fill.add(chosen('A', SUNRISE)), fill.add(chosen('A', SUNRISE))];
    server.calls.replace.mockImplementationOnce((from, body) => {
      server.replace(from, body);
      return Promise.reject(LOST());
    });
    await failed(fill.make(input(before), server.calls));
    await fill.make(input(again), server.calls);
    await fill.make(input(before), server.calls);
    expect(server.held()).toEqual([['A', 'sunrise.jpg']]);
    expect(sentAs(fill, before)).toBe(sentAs(fill, again));
  });

  it('never offers the playlist it has not filled, and names it right once it has', async () => {
    const server = playlistServer();
    const fill = createLayoutFill();
    const key = fill.add(chosen('A', SUNRISE));
    server.calls.replace.mockRejectedValueOnce(refusal(400, 'validation_failed'));
    await failed(fill.make(input(key), server.calls));
    const read = await server.calls.list();
    expect(read).toHaveLength(1);
    expect(fill.listed(read, draftOf(ID(1)))).toEqual([]);
    await fill.make(input(key), server.calls);
    // The list of before the save is still the one that was read.
    expect(fill.listed(read, fill.withIds(draftOf(key)))).toMatchObject([
      { id: server.stored[0]?.id, name: 'A', itemCount: 1 },
    ]);
  });

  it('lists a playlist that is not confirmed once, as the content the zone holds', async () => {
    const server = playlistServer();
    const fill = createLayoutFill();
    const key = fill.add(chosen('A', SUNRISE));
    const ids = async () =>
      fill.listed(await server.calls.list(), draftOf(key)).map(({ id }) => id);
    server.calls.create.mockImplementationOnce((name) => {
      server.create(name);
      return Promise.reject(LOST());
    });
    await failed(fill.make(input(key), server.calls));
    expect(await ids()).toEqual([key]);
    server.calls.replace.mockImplementationOnce((from, body) => {
      server.replace(from, body);
      return Promise.reject(LOST());
    });
    await failed(fill.make(input(key), server.calls));
    expect(await ids()).toEqual([key]);
    // A zone that holds the stored one needs it in the list, whatever another zone waits for.
    const stored = server.stored[0]?.id ?? '';
    const other = fill.add(chosen('B', FILM));
    const both = fill.listed(await server.calls.list(), draftOf(other, stored));
    expect(both.map(({ id }) => id)).toEqual([stored, other]);
    // Content of another name does not stand for it.
    expect(fill.listed(await server.calls.list(), draftOf(other))).toHaveLength(2);
    // Once no zone waits for it, it is a playlist like any other.
    expect(fill.listed(await server.calls.list(), draftOf(ID(1)))).toHaveLength(1);
  });

  it('never changes a playlist that was filled, when the content was changed after a lost answer', async () => {
    const server = playlistServer();
    const fill = createLayoutFill();
    const [before, after] = [fill.add(chosen('A', SUNRISE)), fill.add(chosen('A', FILM))];
    server.calls.replace.mockImplementationOnce((from, body) => {
      server.replace(from, body);
      return Promise.reject(LOST());
    });
    await failed(fill.make(input(before), server.calls));
    await fill.make(input(after), server.calls);
    expect(server.held()).toEqual([
      ['A', 'sunrise.jpg'],
      ['A', 'film.mp4'],
    ]);
    expect(sentAs(fill, after)).toBe(server.stored[1]?.id);
    // Undo goes back to what the first one holds.
    expect(sentAs(fill, before)).toBe(server.stored[0]?.id);
  });

  it('fills the same playlist after a refusal, and says it at the zones that hold the content', async () => {
    const server = playlistServer();
    const fill = createLayoutFill();
    const [bad, good] = [fill.add(chosen('A', SUNRISE, FILM)), fill.add(chosen('A', SUNRISE))];
    server.calls.replace.mockRejectedValueOnce(
      refusal(400, 'validation_failed', [{ path: 'items[1]', message: 'It was deleted.' }]),
    );
    const error = await failed(fill.make(input(ID(1), bad, bad), server.calls));
    const errors = fill.errorsOf(error, draftOf(ID(1), bad, bad));
    expect([...(errors?.zones ?? [])]).toEqual([
      [1, { playlistId: 'film.mp4: It was deleted.' }],
      [2, { playlistId: 'film.mp4: It was deleted.' }],
    ]);
    expect(fill.errorsOf(refusal(400, 'validation_failed'), draftOf(bad))).toBeNull();
    // Another zone with new content of its own is not the one to mend.
    expect([...(fill.errorsOf(error, draftOf(bad, good))?.zones.keys() ?? [])]).toEqual([0]);
    await fill.make(input(good), server.calls);
    expect(server.calls.create).toHaveBeenCalledOnce();
    expect(server.held()).toEqual([['A', 'sunrise.jpg']]);
  });

  it('leaves the new playlist alone once someone else has changed it, and makes another', async () => {
    const server = playlistServer();
    const fill = createLayoutFill();
    const key = fill.add(chosen('A', SUNRISE));
    server.calls.replace.mockRejectedValueOnce(LOST());
    await failed(fill.make(input(key), server.calls));
    const [made] = server.stored;
    if (made === undefined) throw new Error('no playlist was made');
    server.replace(made, chosen('Theirs', FILM).body);
    expect(String(await failed(fill.make(input(key), server.calls)))).toMatch(
      /The new playlist was changed while it was being made/,
    );
    await fill.make(input(key), server.calls);
    expect(server.held()).toEqual([
      ['Theirs', 'film.mp4'],
      ['A', 'sunrise.jpg'],
    ]);
  });

  it.each([
    ['gave it items and kept its name', (name: string) => chosen(name, FILM).body, 'film.mp4'],
    [
      'only described it',
      (name: string) => ({ ...chosen(name, FILM).body, items: [], description: 'For the foyer' }),
      undefined,
    ],
    ['only named it', () => ({ ...chosen('Theirs', FILM).body, items: [] }), undefined],
  ])('leaves it alone too when someone else %s', async (_how, theirs, held) => {
    const server = playlistServer();
    const fill = createLayoutFill();
    const key = fill.add(chosen('A', SUNRISE));
    server.calls.replace.mockRejectedValueOnce(LOST());
    await failed(fill.make(input(key), server.calls));
    const [made] = server.stored;
    if (made === undefined) throw new Error('no playlist was made');
    const { name } = server.replace(made, theirs(made.name));
    expect(String(await failed(fill.make(input(key), server.calls)))).toMatch(/was changed/);
    expect(server.held()).toEqual([[name, ...(held === undefined ? [] : [held])]]);
  });

  it('has done with a playlist once it is made, whatever becomes of it', async () => {
    const server = playlistServer();
    const fill = createLayoutFill();
    const [a, b] = [fill.add(chosen('A', SUNRISE)), fill.add(chosen('B', FILM))];
    await fill.make(input(a), server.calls);
    const [made] = server.stored;
    if (made === undefined) throw new Error('no playlist was made');
    server.replace(made, chosen('A, edited', FILM).body);
    await fill.make(input(a, b), server.calls);
    expect(server.held()).toEqual([
      ['A, edited', 'film.mp4'],
      ['B', 'film.mp4'],
    ]);
  });

  it('knows its own content that arrives after another was chosen', async () => {
    const server = playlistServer();
    const fill = createLayoutFill();
    const [a, b] = [fill.add(chosen('A', SUNRISE)), fill.add(chosen('B', FILM))];
    let late = () => undefined as unknown;
    server.calls.replace
      .mockImplementationOnce((from, body) => {
        late = () => server.replace(from, body);
        return Promise.reject(LOST());
      })
      .mockImplementationOnce((from, body) => {
        late();
        return Promise.resolve().then(() => server.replace(from, body));
      });
    await failed(fill.make(input(a), server.calls));
    expect(String(await failed(fill.make(input(b), server.calls)))).toMatch(/was changed/);
    await fill.make(input(b), server.calls);
    expect(server.held()).toEqual([
      ['A', 'sunrise.jpg'],
      ['B', 'film.mp4'],
    ]);
    expect(sentAs(fill, a)).toBe(server.stored[0]?.id);
  });

  it('makes another once the new playlist was deleted, and keeps what was made before it', async () => {
    const server = playlistServer();
    const fill = createLayoutFill();
    const [a, b] = [fill.add(chosen('A', SUNRISE)), fill.add(chosen('B', FILM))];
    server.calls.replace
      .mockImplementationOnce((from, body) => Promise.resolve(server.replace(from, body)))
      .mockRejectedValueOnce(LOST());
    await failed(fill.make(input(a, b), server.calls));
    server.stored.splice(1);
    const error = await failed(fill.make(input(a, b), server.calls));
    expect(String(error)).toMatch(/The new playlist was deleted while it was being made/);
    expect(fill.errorsOf(error, draftOf(a, b))).toBeNull();
    await fill.make(input(a, b), server.calls);
    expect(server.held()).toEqual([
      ['A', 'sunrise.jpg'],
      ['B', 'film.mp4'],
    ]);
  });
});
