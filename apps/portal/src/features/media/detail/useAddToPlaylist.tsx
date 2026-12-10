import type { Limits, MediaDto, PlaylistSummaryDto } from '@tinnox/contracts';
import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../../api/index.ts';
import { useDraftSave, type DraftSave, type Submitted } from '../../../hooks/useDraftSave.ts';
import { useOpening } from '../../../hooks/useOpening.ts';
import { durationFieldText } from '../../../lib/duration.ts';
import { appendToPlaylistBody, STANDARD_IMAGE_DURATION_MS } from '../../../lib/mediaDetailDraft.ts';
import { addedToPlaylistMessage } from '../../../lib/mediaDetailState.ts';
import { useToast } from '../../../ui/index.ts';
import { usePush } from '../../push/PushContext.tsx';
import { ADD_TO_PLAYLIST_WORDS, PlaylistPickerDialog } from '../../shared/index.ts';

export interface AddToPlaylist {
  /** Opens the playlist picker. */
  readonly open: () => void;
  /** The picker; render it always. */
  readonly dialog: ReactNode;
  /**
   * The addition and its save: give it to the page's `EditorPage` `drafts`, so leaving asks
   * while a playlist is being saved with the file in it (FCX-04).
   */
  readonly form: DraftSave<null, PlaylistSummaryDto>;
}

// The picker keeps the playlist chosen; nothing of it is stored here.
const noDraft = (): null => null;
const nothingUnsaved = () => false;

export interface UseAddToPlaylistOptions {
  /** The item as saved: what is added is what the server holds, not the draft. */
  readonly media: MediaDto;
  readonly limits: Pick<Limits, 'maxPlaylistItems'>;
  /** True while the form holds changes that are not part of what would be added. */
  readonly unsaved: boolean;
  /** After an addition, for example to read again where the file is used. */
  readonly onAdded?: (playlist: PlaylistSummaryDto) => void;
  /** Reads again where the file is used, after an addition whose answer was lost (SCR-11). */
  readonly onReread: () => void;
}

/** What the picker says about the time an image gets in the playlist. */
function durationNote(media: MediaDto): string {
  if (media.kind === 'video') return 'The video plays for its own length.';
  if (media.kind === 'document') {
    return 'The document is added at the end with 10 seconds a page; change the time per page in the playlist.';
  }
  const ms = media.defaultDurationMs ?? STANDARD_IMAGE_DURATION_MS;
  return `The image is added at the end with ${durationFieldText(ms)} seconds on screen.`;
}

/**
 * Adds the file at the end of a playlist chosen in the shared picker. The API has no append
 * call: the playlist is read, the item appended, and the whole list saved again. Nothing
 * changes on a screen until the next push; the push count is read again afterwards.
 */
export function useAddToPlaylist({
  media,
  limits,
  unsaved,
  onAdded,
  onReread,
}: UseAddToPlaylistOptions): AddToPlaylist {
  const [opened, setOpened] = useState(false);
  const toast = useToast();
  const push = usePush();
  const navigate = useNavigate();
  // The read and the replace are one save (adoption plan step 41), kept by the media editor
  // above its EditorPage: the picker takes no input from the press until the playlist has been
  // saved or refused. The PUT names the version that was read, so a change made to the playlist
  // between the read and the PUT is never replaced: it answers 409 stale, and pressing again
  // reads the playlist afresh (D24, step 41c).
  const form = useDraftSave({
    name: null,
    saved: null,
    draftOf: noDraft,
    isDirty: nothingUnsaved,
    guard: 'pending',
    subject: useOpening(opened),
    save: async ({ value }: Submitted<null, null, PlaylistSummaryDto>) => {
      const current = await api.getPlaylist(value.id);
      const body = appendToPlaylistBody(current, media, limits);
      if (!body.ok) throw new Error(body.message);
      await api.replacePlaylist(current, body.body);
      return current;
    },
    // Screens with this playlist have something new to push, also when the page was left.
    onSavedAnywhere: push.refresh,
    onSaved: (current, { value }) => {
      setOpened(false);
      toast.success(addedToPlaylistMessage(current.name), {
        detail: 'Nothing changes on a screen until you push.',
        action: {
          label: 'Open playlist',
          onAction: () => {
            void navigate(`/playlists/${value.id}`);
          },
        },
      });
      onAdded?.(value);
    },
    reread: onReread,
  });

  const dialog = (
    <PlaylistPickerDialog
      open={opened}
      onClose={() => {
        setOpened(false);
      }}
      title="Add to playlist"
      description={
        <>
          {durationNote(media)}
          {unsaved ? ' Changes that are not saved yet are not part of it.' : ''} Nothing changes on
          a screen until you push.
        </>
      }
      confirmLabel="Add to playlist"
      drafts={[form]}
      failure={form.failure}
      failureWords={ADD_TO_PLAYLIST_WORDS}
      disabledReason={(playlist) =>
        playlist.itemCount >= limits.maxPlaylistItems
          ? `Full: a playlist holds at most ${limits.maxPlaylistItems} items`
          : null
      }
      testId="media-detail-playlist-picker"
      onConfirm={(playlist) => {
        if (playlist !== null) form.submit(playlist);
      }}
    />
  );

  return {
    open: () => {
      setOpened(true);
    },
    dialog,
    form,
  };
}
