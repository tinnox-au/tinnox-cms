import type { WriteErrorWords } from '../../lib/writeFailure.ts';

/** The quieter button of a picker whose main one assigns and pushes in one press (CMS-268). */
export const ASSIGN_ONLY = 'Assign only';
/** Why that one is grey for what is assigned already. */
export const ASSIGNED_NOW = 'Nothing to assign: this is assigned already.';
/** Why a playlist without items gets no push button. */
export const EMPTY_PLAYLIST_NOTE =
  'This playlist has no items yet, so it cannot be pushed until it has some.';

/** What a picker says of a failed save when its caller gives no words of its own. */
export const PICKER_WORDS: WriteErrorWords = {
  refused: 'The change was not saved',
  unconfirmed: 'The change could not be confirmed',
  reread: 'The page is read again: check it before you try again.',
};

/**
 * What "Add to playlist" says when the read-then-replace did not go through. After a lost answer
 * the file may be in the playlist already, and adding it again would make it play twice.
 */
export const ADD_TO_PLAYLIST_WORDS: WriteErrorWords = {
  refused: 'The file was not added',
  unconfirmed: 'The addition could not be confirmed',
  reread:
    'Where the file is used is read again. Open the playlist and check it before you add the file again: it would then play twice.',
  // The playlist is read afresh on every press, so a 409 stale only means another save of it
  // came between that read and this save (D24): pressing again is safe and adds the file once.
  // Whose save it was is not known (another tab may be the person's own).
  stale: {
    title: 'The playlist changed while the file was being added',
    detail:
      'Another save of the playlist came in at the same moment, so the file was not added and nothing was changed. Add it again: the playlist is read afresh first.',
  },
};

/** A single save adds the whole selection, so a lost answer can mean all the files are there. */
export const ADD_FILES_TO_PLAYLIST_WORDS: WriteErrorWords = {
  refused: 'The files were not added',
  unconfirmed: 'The addition could not be confirmed',
  reread:
    'The library is being refreshed. Open the playlist and check it before you add the files again. They may already be there and would play twice.',
  stale: {
    title: 'The playlist changed while the files were being added',
    detail:
      'Another save came in at the same time. No files were added. Try again to add them to the latest version of the playlist.',
  },
};
