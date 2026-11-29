import type { WriteErrorWords } from '../../lib/writeFailure.ts';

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
};
