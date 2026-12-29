import type { FitMode } from '@tinnox/contracts';
import { useState } from 'react';
import type { PortalPlaylistSummary } from '../../api/playlistSummary.ts';
import {
  NOTHING_CHOSEN,
  withFit,
  zoneContentName,
  type ZoneContent,
} from '../../lib/layoutFill.ts';
import { itemName, removeItem } from '../../lib/playlistDraft.ts';
import {
  addedAnnouncement,
  addEntry,
  entryName,
  listProblems,
  removedAnnouncement,
  validateEditorDraft,
  type EditorDraft,
  type LibraryEntry,
} from '../../lib/playlistEditor.ts';
import { useSession } from '../../session/AuthenticatedSession.tsx';

export interface ZoneFillOptions {
  /** The layout's name as typed, for the name of the playlist. */
  readonly layoutName: string;
  /** Every playlist the selects offer, those of the zones' own content included. */
  readonly playlists: readonly PortalPlaylistSummary[];
  /** The playlists that are stored, as they were read last. */
  readonly stored: readonly PortalPlaylistSummary[];
  /** By zone: the playlist it holds, or the key of its content. */
  readonly playlistIds: readonly string[];
  /** What was chosen for a zone, while no playlist is made of it. */
  readonly contentOf: (zone: number) => ZoneContent | null;
  readonly onUse: (zone: number, content: ZoneContent) => void;
}

/** What the dialog that chooses media and apps for a zone shows and may call. */
export interface ZoneFill {
  readonly opened: boolean;
  /** The zone it was opened for, by position; it stays while the dialog closes. */
  readonly zone: number;
  /** What is chosen, in the order it plays. */
  readonly draft: EditorDraft;
  /** The one fit of all that is chosen; null for "Screen default". */
  readonly fit: FitMode | null;
  /** Why a playlist cannot be made of it, found when it was to be used. */
  readonly problem: string | null;
  /** For a live region; `seq` tells the same words said twice apart. */
  readonly announcement: { readonly text: string; readonly seq: number };
  readonly open: (zone: number) => void;
  readonly close: () => void;
  /** Where the file or app went, or null when it was refused. */
  readonly add: (entry: LibraryEntry) => number | null;
  readonly removeLast: () => void;
  readonly chooseFit: (fit: FitMode | null) => void;
  readonly use: () => void;
}

/**
 * Chooses the media and apps of a zone (docs/portal-v2/layout-canvas-editor-plan.md, 4.19). It
 * sends nothing: `onUse` gives the choice to the layout's draft, and the layout's Save makes a
 * playlist of it. Until then it can be opened again as it was left.
 */
export function useZoneFill({
  layoutName,
  playlists,
  stored,
  playlistIds,
  contentOf,
  onUse,
}: ZoneFillOptions): ZoneFill {
  const { limits } = useSession();
  const [at, setAt] = useState({ opened: false, zone: 0 });
  const [draft, setDraft] = useState(NOTHING_CHOSEN);
  const [fit, setFit] = useState<FitMode | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState({ text: '', seq: 0 });

  const change = (next: EditorDraft, said: string) => {
    setDraft(next);
    setProblem(null);
    setAnnouncement((previous) => ({ text: said, seq: previous.seq + 1 }));
  };

  return {
    ...at,
    draft,
    fit,
    problem,
    announcement,
    open: (zone) => {
      const content = contentOf(zone);
      setDraft(content?.draft ?? NOTHING_CHOSEN);
      setFit(content?.fit ?? null);
      setProblem(null);
      setAnnouncement({ text: '', seq: 0 });
      setAt({ opened: true, zone });
    },
    close: () => {
      setAt({ ...at, opened: false });
    },
    add: (entry) => {
      const result = addEntry(draft, entry, crypto.randomUUID(), limits);
      // Full: the library says so, and offers nothing more.
      if (!result.ok) return null;
      change(result.draft, addedAnnouncement(entryName(entry), result.index + 1));
      return result.index;
    },
    removeLast: () => {
      const last = draft.items.at(-1);
      if (last === undefined) return;
      change(
        { ...draft, ...removeItem(draft, last.key) },
        removedAnnouncement(itemName(last), draft.items.length),
      );
    },
    chooseFit: setFit,
    use: () => {
      if (!at.opened || draft.items.length === 0) return;
      // The zone's own content of before gives way, so its name is free: unless another zone holds
      // it, or a playlist was made of it and only the answer was lost.
      const before = contentOf(at.zone);
      const replaced = before === null ? undefined : playlistIds[at.zone];
      const kept = playlistIds.filter((id, zone) => zone !== at.zone && id === replaced).length > 0;
      const taken = [...stored, ...playlists.filter(({ id }) => kept || id !== replaced)].map(
        ({ name }) => name,
      );
      const named = {
        ...withFit(draft, fit),
        name: zoneContentName(draft.items, layoutName, taken),
      };
      const checked = validateEditorDraft(named, limits);
      if (!checked.ok) {
        const [first] = listProblems(named, checked.errors);
        setProblem(first === undefined ? null : `${first.label}: ${first.message}`);
        return;
      }
      setAt({ ...at, opened: false });
      // The same again is the same content: a playlist may have been made of it already.
      if (JSON.stringify(before?.body.items) === JSON.stringify(checked.value.items)) return;
      onUse(at.zone, { draft: named, fit, body: checked.value });
    },
  };
}
