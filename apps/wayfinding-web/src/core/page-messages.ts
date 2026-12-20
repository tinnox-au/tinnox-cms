// What the page says when it has no map to show. Plain sentences for a visitor, each saying what
// to do; none carries a detail of the link, the map or the checker (plan 6.3, 6.4): the page
// cannot tell, and does not say, whether a link never existed or was revoked.

export type PageMessageKey = 'no_link' | 'not_answering' | 'try_again' | 'cannot_show';

export interface PageMessage {
  readonly heading: string;
  readonly body: string;
}

export const PAGE_MESSAGES: Readonly<Record<PageMessageKey, PageMessage>> = Object.freeze({
  /** The page was opened with no link in its address (no `#t=`). */
  no_link: {
    heading: 'Open a map from its link',
    body: 'This page shows a map through a link or a QR code from the site you are visiting. Scan the code at the site again, or use the link its staff gave you.',
  },
  /** The route's one 404, and a link of the wrong shape. */
  not_answering: {
    heading: 'This link does not open a map',
    body: 'The link or code may be out of date, or may have been copied wrongly. Scan the code at the site again, or ask the site’s staff for a current one.',
  },
  /** No connection, a deadline, 429 (too many tries) or a server error. */
  try_again: {
    heading: 'The map could not be reached',
    body: 'Check that your phone is online and open the link again in a few minutes. If it keeps happening, ask the site’s staff.',
  },
  /** An answer that is not of the contract, or a map the page's check refuses. */
  cannot_show: {
    heading: 'This map cannot be shown',
    body: 'Something is wrong with the map itself, so this page cannot draw it. Please tell the site’s staff.',
  },
});
