import type { MediaDto, PlaylistSummaryDto } from '@tinnox/contracts';
import type { PortalPlaylistDto } from '../../../api/webPageContract.ts';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../../api/index.ts';
import { useDraftSave, type Submitted } from '../../../hooks/useDraftSave.ts';
import { useOpening } from '../../../hooks/useOpening.ts';
import { SHUFFLE_SCATTERS_PAGES } from '../../../lib/documentItem.ts';
import { playlistFullReason, playlistWithMediaAppended } from '../../../lib/mediaLibraryActions.ts';
import { mediaDisplayName } from '../../../lib/mediaName.ts';
import { useSession } from '../../../session/SessionContext.tsx';
import { useToast } from '../../../ui/index.ts';
import { usePush } from '../../push/PushContext.tsx';
import { ADD_TO_PLAYLIST_WORDS, PlaylistPickerDialog } from '../../shared/index.ts';

export interface AddToPlaylistProps {
  /** The file to add; null keeps the dialog closed. */
  readonly media: MediaDto | null;
  readonly onClose: () => void;
  /** After the playlist was saved with the file in it (its usage count changed). */
  readonly onAdded: () => void;
}

// The picker keeps the playlist chosen; nothing of it is stored here.
const noDraft = (): null => null;
const nothingUnsaved = () => false;

/** What one press of "Add to playlist" sends: the file as it is now, and where it goes. */
interface Addition {
  readonly media: MediaDto;
  readonly playlist: PlaylistSummaryDto;
}

/**
 * "Add to playlist": choose a playlist, then the file is appended at the end of it. The
 * playlist is read afresh and saved whole (`PUT`), with every item it had, in play order, and
 * the file last: an image with its own default duration or else 10 seconds, a video with its
 * natural length. Nothing changes on a screen until someone pushes.
 */
export function AddToPlaylist({ media, onClose, onAdded }: AddToPlaylistProps) {
  const { limits } = useSession();
  const toast = useToast();
  const navigate = useNavigate();
  const push = usePush();
  const [held, setHeld] = useState<MediaDto | null>(media);
  if (media !== null && media !== held) setHeld(media);
  const shown = media ?? held;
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
    subject: useOpening(media !== null),
    save: async ({ value }: Submitted<null, null, Addition>): Promise<PortalPlaylistDto> => {
      const current = await api.getPlaylist(value.playlist.id);
      if (value.media.kind === 'document' && current.shuffle) {
        throw new Error(SHUFFLE_SCATTERS_PAGES);
      }
      return api.replacePlaylist(current, playlistWithMediaAppended(current, value.media, limits));
    },
    // Screens with this playlist have something new to push, also when the page was left.
    onSavedAnywhere: push.refresh,
    onSaved: (saved, { value }) => {
      onClose();
      onAdded();
      toast.success(`${mediaDisplayName(value.media)} added to ${saved.name}`, {
        detail: 'Screens with this playlist show it after the next push.',
        action: {
          label: 'Open playlist',
          onAction: () => {
            void navigate(`/playlists/${saved.id}`);
          },
        },
      });
    },
    // The library reads where each file is used again (`onAdded` reads the list).
    reread: onAdded,
  });

  return (
    <PlaylistPickerDialog
      open={media !== null}
      onClose={onClose}
      title="Add to playlist"
      description={
        shown === null ? undefined : (
          <>
            <span className="tx-strong">{mediaDisplayName(shown)}</span> is added at the end of the
            playlist you choose. Nothing changes on a screen until you push.
          </>
        )
      }
      confirmLabel="Add to playlist"
      drafts={[form]}
      failure={form.failure}
      failureWords={ADD_TO_PLAYLIST_WORDS}
      disabledReason={(playlist) => playlistFullReason(playlist, limits)}
      testId="media-library-playlist-picker"
      onConfirm={(playlist) => {
        if (playlist !== null && media !== null) form.submit({ media, playlist });
      }}
    />
  );
}
