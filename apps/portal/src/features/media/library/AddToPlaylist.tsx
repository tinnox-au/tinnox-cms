import type { MediaDto, PlaylistSummaryDto, PlaylistDto } from '@tinnox/contracts';
import { useNavigate } from 'react-router-dom';
import { api } from '../../../api/index.ts';
import { useDraftSave, type Submitted } from '../../../hooks/useDraftSave.ts';
import { useAtOpening, useOpening } from '../../../hooks/useOpening.ts';
import { countOf } from '../../../lib/bulkOutcome.ts';
import { SHUFFLE_SCATTERS_PAGES } from '../../../lib/documentItem.ts';
import { playlistFullReason, playlistWithMediaAppended } from '../../../lib/mediaLibraryActions.ts';
import { mediaDisplayName } from '../../../lib/mediaName.ts';
import { refusalOf } from '../../../lib/writeFailure.ts';
import { useSession } from '../../../session/SessionContext.tsx';
import { useToast } from '../../../ui/index.ts';
import { usePush } from '../../push/PushContext.tsx';
import {
  ADD_FILES_TO_PLAYLIST_WORDS,
  ADD_TO_PLAYLIST_WORDS,
  elementByTestId,
  PlaylistPickerDialog,
  rowByTestId,
} from '../../shared/index.ts';

export interface PlaylistTarget {
  readonly files: readonly MediaDto[];
  /** A row action leaves the selection alone, even when that row is ticked. */
  readonly fromSelection: boolean;
}

export interface AddToPlaylistProps {
  readonly target: PlaylistTarget | null;
  readonly onClose: () => void;
  readonly onAdded: (target: PlaylistTarget) => void;
  /** Refresh usage counts after a lost answer without clearing the selection. */
  readonly onReread: () => void;
}

// The picker keeps the playlist chosen; nothing of it is stored here.
const noDraft = (): null => null;
const nothingUnsaved = () => false;

const libraryRow = rowByTestId('media-library-row-', 'media-library-tile-');

/** The fresh read can rule out a playlist the list still offers. */
class PlaylistFullError extends Error {
  readonly playlistId: string;
  readonly reason: string;

  constructor(playlistId: string, reason: string) {
    super(`${reason}. Choose another playlist.`);
    this.playlistId = playlistId;
    this.reason = reason;
  }
}

/** Append the row or the entire selection in one versioned playlist save. */
export function AddToPlaylist({ target, onClose, onAdded, onReread }: AddToPlaylistProps) {
  const { limits } = useSession();
  const toast = useToast();
  const navigate = useNavigate();
  const push = usePush();
  const subject = useOpening(target !== null);
  const shown = useAtOpening(subject, target);
  const files = shown?.files ?? [];
  const single = files.length === 1 ? files[0] : undefined;
  const count = countOf(files.length, 'file');
  // The read and the replace are one save (adoption plan step 41): the picker takes no input
  // from the press until the playlist has been saved or refused. The PUT names the version that
  // was read, so a change made to the playlist between the read and the PUT is never replaced:
  // it answers 409 stale, and pressing again reads the playlist afresh (D24, step 41c).
  const form = useDraftSave({
    name: null,
    saved: null,
    draftOf: noDraft,
    isDirty: nothingUnsaved,
    guard: 'pending',
    subject,
    save: async ({ value }: Submitted<null, null, PlaylistSummaryDto>): Promise<PlaylistDto> => {
      const current = await api.getPlaylist(value.id);
      const full = playlistFullReason({ itemCount: current.items.length }, limits, files.length);
      if (full !== null) throw new PlaylistFullError(current.id, full);
      if (current.shuffle && files.some((file) => file.kind === 'document')) {
        throw new Error(SHUFFLE_SCATTERS_PAGES);
      }
      return api.replacePlaylist(current, playlistWithMediaAppended(current, files, limits));
    },
    // Screens with this playlist have something new to push, also when the page was left.
    onSavedAnywhere: push.refresh,
    onSaved: (saved) => {
      if (shown === null) return;
      onClose();
      onAdded(shown);
      const added = !shown.fromSelection && single ? mediaDisplayName(single) : count;
      toast.success(`${added} added to ${saved.name}`, {
        detail: 'Screens with this playlist show it after the next push.',
        action: {
          label: 'Open playlist',
          onAction: () => {
            void navigate(`/playlists/${saved.id}`);
          },
        },
      });
    },
    reread: onReread,
  });
  const refusal = refusalOf(form.failure);

  return (
    <PlaylistPickerDialog
      open={target !== null}
      onClose={onClose}
      returnFocus={() => {
        // The bar goes away on success. Keep the person's place, as its Clear does: the last
        // added file on view, else the last one on this page of the list or grid.
        const boxes = files.flatMap(
          (file) => libraryRow(file.id)?.querySelector('input[type="checkbox"]') ?? [],
        );
        const onView = boxes.filter((box) => {
          const { top, bottom } = box.getBoundingClientRect();
          return top >= 0 && bottom <= window.innerHeight;
        });
        const box = onView.at(-1) ?? boxes.at(-1);
        return box instanceof HTMLElement ? box : elementByTestId('media-library-add')();
      }}
      title="Add to playlist"
      description={
        shown === null ? undefined : (
          <>
            {single ? (
              <>
                <span className="tx-strong">{mediaDisplayName(single)}</span> is added at the end of
                the playlist you choose.
              </>
            ) : (
              <>
                <span className="tx-strong">{count}</span> are added at the end of the playlist in
                library order.
              </>
            )}{' '}
            Nothing changes on a screen until you push.
          </>
        )
      }
      confirmLabel="Add to playlist"
      drafts={[form]}
      failure={form.failure}
      failureWords={single ? ADD_TO_PLAYLIST_WORDS : ADD_FILES_TO_PLAYLIST_WORDS}
      disabledReason={(playlist) =>
        refusal instanceof PlaylistFullError && refusal.playlistId === playlist.id
          ? refusal.reason
          : playlistFullReason(playlist, limits, files.length)
      }
      testId="media-library-playlist-picker"
      onConfirm={(playlist) => {
        if (playlist !== null && target !== null && files.length > 0) form.submit(playlist);
      }}
    />
  );
}
