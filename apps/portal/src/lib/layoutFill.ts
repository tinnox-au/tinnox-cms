/**
 * Media and apps chosen for a zone of a layout
 * (docs/portal-v2/layout-canvas-editor-plan.md, 4.19). Choosing them sends nothing: the zone holds
 * a key (a UUID, as a playlist's id is) where it holds a playlist's id otherwise, and Save makes an
 * ordinary playlist for each key the zones still hold, then sends the layout. A key means the same
 * for as long as the page is open, so an Undo step that holds one leads to the playlist made of it.
 * Pure, with no DOM and no request of its own.
 */
import {
  ABSOLUTE,
  NameSchema,
  PLAYLIST_ITEM_KINDS,
  PLAYLIST_PREVIEW_COUNT,
  type FitMode,
  type LayoutInput,
  type PlaylistDto,
  type PlaylistInput,
} from '@tinnox/contracts';
import { isApiRequestError } from '../api/client.ts';
import type { StoredVersion } from '../api/endpoints.ts';
import type { PortalPlaylistSummary } from '../api/playlistSummary.ts';
import type { LayoutDraft, LayoutErrors } from './layouts.ts';
import { itemName, type DraftItem } from './playlistDraft.ts';
import { editorIsDirty, FIT_CHOICES, type EditorDraft } from './playlistEditor.ts';

/** The draft of the playlist to be made: no items, and the playback options a new playlist has. */
export const NOTHING_CHOSEN: EditorDraft = {
  name: '',
  description: '',
  items: [],
  transition: 'cut',
  shuffle: false,
};

/** What was chosen for a zone: the playlist to make of it, and its body as the checks passed it. */
export interface ZoneContent {
  readonly draft: EditorDraft;
  /** The one fit chosen for all of it (`withFit`), for the dialog when it opens again. */
  readonly fit: FitMode | null;
  readonly body: PlaylistInput;
}

/** The requests that make a playlist. */
export interface PlaylistCalls {
  readonly list: () => Promise<readonly PortalPlaylistSummary[]>;
  readonly create: (name: string) => Promise<{ readonly id: string }>;
  readonly read: (id: string) => Promise<PlaylistDto>;
  readonly replace: (from: StoredVersion, body: PlaylistInput) => Promise<unknown>;
}

/** The start of `text`, at most `most` long, with no character cut in half and no space at its end. */
function startOf(text: string, most: number): string {
  let start = '';
  for (const character of text.trim()) {
    if (start.length + character.length > most) break;
    start += character;
  }
  return start.trimEnd();
}

/**
 * "sunrise.jpg · Foyer", "sunrise.jpg and 2 more · Foyer": what it holds first, since a zone's
 * label and a select cut the end of a long name, then the layout it was made for, then a number
 * when a playlist has that name already. The zone is left out: its label changes with the zones.
 */
export function zoneContentName(
  items: readonly DraftItem[],
  layoutName: string,
  taken: Iterable<string>,
): string {
  const used = new Set([...taken].map((name) => name.trim().toLowerCase()));
  // A file's name, and a layout's as typed, may hold what a playlist's may not.
  const valid = (text: string): string | null => {
    const start = startOf(text, ABSOLUTE.maxNameLength);
    return NameSchema.safeParse(start).success ? start : null;
  };
  const [first] = items;
  const head = (first === undefined ? null : valid(itemName(first))) ?? 'Zone content';
  const layout = valid(layoutName);
  const more = items.length > 1 ? ` and ${String(items.length - 1)} more` : '';
  const nameOf = (number: string): string => {
    const room = ABSOLUTE.maxNameLength - more.length - number.length;
    if (layout === null) return `${startOf(head, room)}${more}${number}`;
    const both = room - ' · '.length;
    const tail = startOf(layout, Math.max(Math.floor(both / 2), both - head.length));
    return `${startOf(head, both - tail.length)}${more} · ${tail}${number}`;
  };
  for (let n = 1; ; n += 1) {
    const name = nameOf(n === 1 ? '' : ` (${String(n)})`);
    if (!used.has(name.toLowerCase())) return name;
  }
}

/**
 * The draft with one fit for all it holds (CMS-258), null for "Screen default". An app, a web page
 * and a map have no fit. A document has no "Screen default": it is whole, as when it was added.
 */
export function withFit(draft: EditorDraft, fit: FitMode | null): EditorDraft {
  return {
    ...draft,
    items: draft.items.map((item) =>
      item.source === 'media'
        ? { ...item, fit }
        : item.source === 'document'
          ? { ...item, fit: fit ?? 'contain' }
          : item,
    ),
  };
}

/** What a fit does to what is chosen for a zone, under the choice. */
export function zoneFitHint(fit: FitMode | null): string {
  const hint = FIT_CHOICES.find((choice) => choice.value === fit)?.hint ?? '';
  return `${hint}.${fit === null ? ' Documents are shown whole.' : ''}`;
}

/** What the list of playlists will say of it, for the select, the preview and the zones' notices. */
function summaryOf(id: string, { draft }: ZoneContent): PortalPlaylistSummary {
  const { items } = draft;
  const held = new Set<string>(
    items.map((item) => (item.source === 'media' ? item.media.kind : item.source)),
  );
  const now = new Date().toISOString();
  return {
    id,
    name: draft.name,
    description: null,
    itemCount: items.length,
    // Not known here, and nothing in the layout editor shows it.
    totalDurationMs: 0,
    kinds: PLAYLIST_ITEM_KINDS.filter(
      (kind) => kind !== 'web' && kind !== 'wayfinding' && held.has(kind),
    ),
    holdsWebPage: held.has('web'),
    holdsWayfinding: held.has('wayfinding'),
    ...(items.some((item) => item.source === 'wayfinding' && item.wayfindingApp.touch !== null)
      ? { holdsTouchMap: true as const }
      : {}),
    previewMediaIds: [
      ...new Set(items.flatMap((item) => ('media' in item ? [item.media.id] : []))),
    ].slice(0, PLAYLIST_PREVIEW_COUNT),
    previewFit: items.find((item) => 'media' in item)?.fit ?? null,
    assignedDisplayCount: 0,
    createdAt: now,
    updatedAt: now,
  };
}

interface Fill extends ZoneContent {
  readonly summary: PortalPlaylistSummary;
  /** The playlist made of it, once it holds the items; null before. */
  storedAs: string | null;
}

/** What is said in place of a refusal that would speak of the layout in the layout's own notice. */
const CHANGED = (what: string) =>
  new Error(`${what} while it was being made. Save again to go on; the layout was not changed.`);

export type LayoutFill = ReturnType<typeof createLayoutFill>;

/**
 * What the keys of one page stand for. Only `add` and `make` change it, and each is followed by a
 * render: of the draft that takes the key, and of the answer of the save.
 *
 * Making a playlist is two requests, one that creates it and one that fills it, and the answer of
 * either can be lost. `make` carries on where the last save stopped, so it never makes a second
 * playlist without a word, and never writes into one that holds anything it did not send.
 */
export function createLayoutFill() {
  const fills = new Map<string, Fill>();
  /** A playlist's name from the first request to the second: no other page has it, so a lost one is found. */
  const unfinished = `Unfinished, from a layout (${crypto.randomUUID().slice(0, 8)})`;
  /** The playlist that is asked for and not filled yet, and what was sent to it. */
  let open: { id: string | null; readonly sent: Fill[] } | null = null;
  let refused: { readonly fill: Fill; readonly error: unknown } | null = null;

  const idOf = (id: string): string => fills.get(id)?.storedAs ?? id;
  /** The content under `id`, while no playlist is made of it. */
  const unmade = (id: string): Fill | null => {
    const fill = fills.get(id);
    return fill?.storedAs === null ? fill : null;
  };
  /** The contents in `value` with no playlist yet, each once. */
  const due = (value: LayoutInput): readonly Fill[] => [
    ...new Set(value.zones.flatMap((zone) => unmade(zone.playlistId) ?? [])),
  ];

  const makeOne = async (fill: Fill, calls: PlaylistCalls): Promise<void> => {
    if (open !== null && open.id === null) {
      const left = (await calls.list()).find(
        (one) => one.name === unfinished && one.itemCount === 0,
      );
      open.id = left?.id ?? null;
    }
    open ??= { id: null, sent: [] };
    open.id ??= (await calls.create(unfinished)).id;
    const current = await calls.read(open.id);
    // The answer was lost, and it did go through, perhaps late: it is the playlist of what it
    // holds. So it is of an equal choice, for an Undo that leads back to that one.
    const went = [fill, ...open.sent].filter((one) => !editorIsDirty(one.draft, current));
    if (went.length > 0) {
      for (const one of went) one.storedAs = current.id;
      open = null;
      if (!went.includes(fill)) await makeOne(fill, calls);
      return;
    }
    if (editorIsDirty({ ...NOTHING_CHOSEN, name: unfinished }, current)) {
      open = null;
      throw CHANGED('The new playlist was changed');
    }
    open.sent.push(fill);
    await calls.replace(current, fill.body);
    fill.storedAs = current.id;
    open = null;
  };

  return {
    /** Keeps what was chosen, and answers the key a zone holds for it. */
    add: (content: ZoneContent): string => {
      const key = crypto.randomUUID();
      fills.set(key, { ...content, summary: summaryOf(key, content), storedAs: null });
      return key;
    },
    /** What `id` stands for while no playlist is made of it; null for a playlist. */
    contentOf: (id: string): ZoneContent | null => unmade(id),
    /** The draft with the ids of the playlists made; the same draft while it holds no such key. */
    withIds: (draft: LayoutDraft): LayoutDraft =>
      draft.zones.every((zone) => idOf(zone.playlistId) === zone.playlistId)
        ? draft
        : {
            ...draft,
            zones: draft.zones.map((zone) => ({ ...zone, playlistId: idOf(zone.playlistId) })),
          },
    /**
     * The playlists `read`, and after them what `draft` (`withIds`) holds that they do not. Without
     * the one this page has not filled, and, unless a zone holds it, without the one whose answer
     * was lost while an entry of the same name stands for it: it would be there twice.
     */
    listed: (
      read: readonly PortalPlaylistSummary[],
      draft: LayoutDraft,
    ): readonly PortalPlaylistSummary[] => {
      const used = new Set(draft.zones.map((zone) => zone.playlistId));
      const waiting = new Set([...used].flatMap((id) => unmade(id)?.draft.name ?? []));
      const others = read.filter(
        (one) =>
          one.name !== unfinished &&
          (used.has(one.id) || one.id !== open?.id || !waiting.has(one.name)),
      );
      const own = [...fills].flatMap(([key, { summary }]) => {
        const id = idOf(key);
        return used.has(id) && !others.some((one) => one.id === id) ? [{ ...summary, id }] : [];
      });
      return others.length === read.length && own.length === 0 ? read : [...others, ...own];
    },
    /** Whether `value` holds a content with no playlist yet. */
    isDue: (value: LayoutInput): boolean => due(value).length > 0,
    /** Makes the playlists `value` needs, one after another; the first that fails ends it. */
    make: async (value: LayoutInput, calls: PlaylistCalls): Promise<void> => {
      refused = null;
      for (const fill of due(value)) {
        // Found meanwhile to be the playlist whose answer was lost.
        if (fill.storedAs !== null) continue;
        try {
          await makeOne(fill, calls);
        } catch (error) {
          const code = isApiRequestError(error) ? error.code : null;
          // Deleted: the next save makes another. Changed: the next save reads it, and decides.
          if (code === 'not_found') open = null;
          const said =
            code === 'not_found'
              ? CHANGED('The new playlist was deleted')
              : code === 'stale'
                ? CHANGED('The new playlist was changed')
                : error;
          refused = { fill, error: said };
          throw said;
        }
      }
    },
    /** The layout as it is sent: with the ids of the playlists made. */
    sent: (value: LayoutInput): LayoutInput => ({
      ...value,
      zones: value.zones.map((zone) => ({ ...zone, playlistId: idOf(zone.playlistId) })),
    }),
    /**
     * What a refusal of a zone's content (a file deleted since it was chosen) says at each zone of
     * `draft` that holds it; null for any other failure.
     */
    errorsOf: (error: unknown, draft: LayoutDraft): LayoutErrors | null => {
      if (refused === null || refused.error !== error || !isApiRequestError(error)) return null;
      if (error.code !== 'validation_failed' && error.code !== 'conflict') return null;
      const { fill } = refused;
      const said = error.details.map(({ path, message }) => {
        const item = fill.draft.items[Number(/^items\[(\d+)\]/.exec(path)?.[1])];
        return item === undefined ? message : `${itemName(item)}: ${message}`;
      });
      const playlistId = said.length === 0 ? error.message : said.join(' ');
      return {
        zones: new Map(
          draft.zones.flatMap((zone, index) =>
            unmade(zone.playlistId) === fill ? [[index, { playlistId }] as const] : [],
          ),
        ),
      };
    },
  };
}
