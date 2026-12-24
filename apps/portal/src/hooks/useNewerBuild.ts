import { useCallback, useEffect, useRef, useState } from 'react';
import { onUnreadableResponse } from '../api/index.ts';
import { loadServedBuildId } from '../api/servedBuild.ts';
import { BUILD_META_NAME, isBuildId, isDifferentBuild } from '../lib/buildId.ts';
import { usePoll } from './usePoll.ts';

/** How often a visible tab looks at the page the server serves. A release is not urgent. */
export const BUILD_CHECK_EVERY_MS = 5 * 60 * 1000;

/**
 * The least time between two looks that an unreadable answer brings (BEH-3). While the API is
 * down, the edge answers every request with a page the client cannot read, and the screen page's
 * status poll alone fails every 5 seconds: without this a tab would fetch `/` with each failure,
 * some 720 times an hour. With it a failing tab adds at most one look a minute, and a tab that
 * fails because of a release still says so within a minute of its first failure.
 */
export const SUSPECT_LOOK_GAP_MS = 60 * 1000;

/** Where the running build comes from and how the served one is read. */
export interface BuildSource {
  /** The id this page was loaded with; null in development, where there is nothing to compare. */
  readonly own: string | null;
  readonly load: (signal: AbortSignal) => Promise<string | null>;
  /**
   * Calls `listener` when an answer the page cannot read has just come (a response it does not
   * understand, a 400 on a whole-document PUT), and returns how to stop. The page then looks at
   * the served build at once, so a tab that is failing because of a release says so.
   */
  readonly onSuspect?: (listener: () => void) => () => void;
}

/** The id the page showing now was loaded with (the `<meta>` the build wrote), or null. */
export function ownBuildId(doc: Document = document): string | null {
  const content = doc.querySelector(`meta[name="${BUILD_META_NAME}"]`)?.getAttribute('content');
  return content !== null && content !== undefined && isBuildId(content) ? content : null;
}

/** The source of the running portal: its own meta element, and the page the server serves. */
export function pageBuildSource(): BuildSource {
  return {
    own: ownBuildId(),
    load: (signal) => loadServedBuildId(signal),
    onSuspect: onUnreadableResponse,
  };
}

const NOTHING_SERVED = (): Promise<string | null> => Promise.resolve(null);

/**
 * True once the server has served a build other than the one running (EAX-10). It looks when the
 * tab opens, every `everyMs` while the tab is visible, when the tab comes back after a longer
 * pause (usePoll), and at once when the portal meets an answer it cannot read (`onSuspect`: the
 * failure a release explains is the moment to say so), at most once each `suspectGapMs` (a run of
 * failures during an outage brings one look, not one each). A failed look is no news: the next one is
 * due on the same rhythm. The answer is kept: a later look at an error page does not take the
 * notice back, because the page is still the older build until it is reloaded, and nothing
 * reloads it but the person (never by itself).
 */
export function useNewerBuild(
  source: BuildSource,
  everyMs: number = BUILD_CHECK_EVERY_MS,
  suspectGapMs: number = SUSPECT_LOOK_GAP_MS,
): boolean {
  const { own, load, onSuspect } = source;
  // Without an id of its own the page has nothing to compare with, so it asks nothing.
  const read = useCallback(
    (signal: AbortSignal) => (own === null ? NOTHING_SERVED() : load(signal)),
    [own, load],
  );
  const { state, read: lookNow } = usePoll<string | null>(read, { everyMs });
  // When the last look an unreadable answer brought started; none yet.
  const lastSuspectLook = useRef(Number.NEGATIVE_INFINITY);
  // A failure that a release can explain: look now instead of at the next beat, unless such a
  // look started less than `suspectGapMs` ago.
  useEffect(
    () =>
      onSuspect?.(() => {
        const now = Date.now();
        const since = now - lastSuspectLook.current;
        // Below zero the computer's clock was set back: due, or it would wait until it caught up.
        if (since >= 0 && since < suspectGapMs) return;
        lastSuspectLook.current = now;
        void lookNow();
      }),
    [onSuspect, lookNow, suspectGapMs],
  );
  const [seen, setSeen] = useState<string | null>(null);
  const served = state.data;
  if (served !== null && served !== seen && isDifferentBuild(own, served)) setSeen(served);
  return seen !== null;
}
