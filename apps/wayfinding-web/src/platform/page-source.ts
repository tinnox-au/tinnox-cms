import type { CheckedWayfindingMap } from '@tinnox/domain';
import type { ClosureWindow } from '../core/closures.ts';
import type { LoadProblem } from '../core/findings.ts';
import type { DeepLink } from '../core/fragment.ts';
import type { PageMessageKey } from '../core/page-messages.ts';
import { checkSite, type SiteFiles } from '../core/site.ts';
import { DEVELOPER_TEXT } from '../developer-text.ts';
import { loadMap, openMap, type OpenFailure } from './map-source.ts';

// What the page shows first, and which of its two ways of getting a map it uses (README.md):
// - a link (the address has `#t=<token>`): the map comes from `POST /map/v1/open`, is checked
//   with the same checker as the files, and the page draws it only then. This is the page a
//   visitor gets, and it never reads a file;
// - no link: in `vite dev` and the files build only (DEVELOPER_TEXT), the files mode, which reads
//   the map files the Vite servers serve (`loadMap`). The public build has no files mode: a
//   visitor who opens the bare address gets one plain sentence about links, and nothing is
//   fetched.

/** The public title, the starting place and the closures of an open, with its map checked. */
export interface LinkLoad {
  readonly kind: 'link';
  readonly publicTitle: string;
  readonly startRef: string | null;
  readonly closures: readonly ClosureWindow[];
  /** Server clock less phone clock, for judging when a closure ends (see `OpenedMap`). */
  readonly clockOffsetMs: number;
  readonly checked: CheckedWayfindingMap;
  /** What the checker said of the public part; for development only, never shown to a visitor. */
  readonly warnings: readonly string[];
}

export type PageLoad =
  | LinkLoad
  | { readonly kind: 'files'; readonly files: SiteFiles }
  | { readonly kind: 'unreadable'; readonly problems: readonly LoadProblem[] }
  /**
   * The page has no map to show. `detail` is what a developer needs (a checker's faults); the
   * page shows it only in the development server (`vite dev`), and a visitor sees the message alone.
   */
  | {
      readonly kind: 'message';
      readonly message: PageMessageKey;
      readonly detail: readonly string[];
    };

const OF_FAILURE: Record<OpenFailure, PageMessageKey> = {
  not_answering: 'not_answering',
  try_again: 'try_again',
  bad_answer: 'cannot_show',
};

const message = (key: PageMessageKey, detail: readonly string[] = []): PageLoad => ({
  kind: 'message',
  message: key,
  detail,
});

/**
 * Gets the page's map for the address it was opened with. A link that is there but is not a
 * token of the fixed shape is not sent: it gets the message of a link that does not answer. Never
 * throws.
 */
export async function loadPage(link: DeepLink, now: () => number = Date.now): Promise<PageLoad> {
  if (link.hasLink) {
    if (link.token === null) return message('not_answering');
    const result = await openMap(link.token, now);
    if (result.kind === 'failed') {
      return message(OF_FAILURE[result.failure], [`the open failed: ${result.failure}`]);
    }
    const { opened } = result;
    // The map goes through the format's own parser and checker (checkSite runs
    // checkWayfindingMapV2, which parses first) before anything is drawn.
    const checked = checkSite({ kind: 'v2', document: opened.document });
    if (!checked.ok) return message('cannot_show', checked.faults);
    return {
      kind: 'link',
      publicTitle: opened.publicTitle,
      startRef: opened.startRef,
      closures: opened.closures,
      clockOffsetMs: opened.clockOffsetMs,
      checked: checked.checked,
      warnings: checked.warnings,
    };
  }
  if (!DEVELOPER_TEXT) return message('no_link');
  const load = await loadMap();
  if (load.kind === 'unreadable' && load.absent === true) return message('no_link');
  return load;
}
