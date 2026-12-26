import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useBlocker, type BlockerFunction } from 'react-router-dom';
import { leaveStateOf, type AnyDraftSave } from '../hooks/useDraftSave.ts';
import { LeaveDialog } from './LeaveDialog.tsx';
import { useAskBeforeSignOut, useReportUnsavedWork, type AskBeforeLeaving } from './UnsavedWork.ts';

/**
 * Asks before leaving while a draft of the page has unsaved changes or a save that has not
 * answered (FCX-04 in docs/reviews/2026-11-17-frontend-round-2): the router's blocker for links
 * inside the portal, with the "Leave without saving?" dialog, and the browser's own prompt for a
 * reload or a closed tab. A change of the query or the fragment alone is not leaving. "Sign out"
 * asks with the same dialog before it signs out, since nothing can be saved after it.
 *
 * `EditorPage` renders it from its required `drafts`, so a page cannot leave it out, and the
 * one blocker a router supports is taken once for all the forms of a page.
 */
export function DraftLeaveGuard({ drafts }: { readonly drafts: readonly AnyDraftSave[] }) {
  const states = drafts.map(leaveStateOf);
  const blocking = states.filter((state) => state.blocks);
  const blocks = blocking.length > 0;
  // The shell's notice of a newer build says what a reload would lose.
  useReportUnsavedWork(blocks);
  // The drafts of the last commit, written in a layout effect: before the browser can deliver
  // the next event, so a navigation never meets the drafts of a page it no longer shows.
  const live = useRef(states);
  useLayoutEffect(() => {
    live.current = states;
  });
  // Decided when a navigation starts, from each draft as it is then (`blocksNow` reads its
  // store), never from a render: a save that answered, or a first edit or a submit, in the same
  // task as the navigation has not been rendered yet. release() and the navigation it allows
  // come in one event, and are read the same way.
  const asks = useCallback(
    () => live.current.some((state) => state.blocksNow() && !state.released()),
    [],
  );

  // One function for the life of the page: useBlocker hands a new one to the router only in a
  // passive effect, after the paint, so a decision that changed with each render would lag.
  const shouldBlock = useCallback<BlockerFunction>(
    ({ currentLocation, nextLocation }) =>
      currentLocation.pathname !== nextLocation.pathname && asks(),
    [asks],
  );
  const blocker = useBlocker(shouldBlock);

  // The sign-out that waits for the answer to the question.
  const [signOut, setSignOut] = useState<(() => Promise<boolean>) | null>(null);
  useAskBeforeSignOut(
    useCallback<AskBeforeLeaving>(
      (leave) => {
        if (!asks()) return false;
        setSignOut(() => leave);
        return true;
      },
      [asks],
    ),
  );
  // The save answered while the question was open: there is nothing left to ask, and the person
  // stays, also when the browser's Back was pressed meanwhile. Read after the render from the
  // drafts as they are, like every other decision here.
  useEffect(() => {
    if (signOut === null || asks()) return;
    blocker.reset?.();
    setSignOut(null);
  }, [signOut, asks, blocks, blocker]);
  // From "Leave and discard changes" on, unless the sign-out fails: the browser does not ask the
  // same question again when the portal leaves for the identity provider.
  const discarded = useRef(false);

  // The browser's prompt is listened for while the page shows unsaved changes, and decided, as a
  // navigation is, from the drafts as they are when it comes.
  useEffect(() => {
    if (!blocks) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (asks() && !discarded.current) event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
    };
  }, [blocks, asks]);

  // The question names the draft that holds leaving up; a pending save comes first, because
  // its changes are the ones that can still be lost without the page saying so.
  const asked = blocking.find((state) => state.pending) ?? blocking[0];
  return (
    <LeaveDialog
      open={blocker.state === 'blocked' || signOut !== null}
      objectName={asked?.name ?? null}
      saving={asked?.pending === true}
      signingOut={signOut !== null}
      onConfirm={() => {
        if (signOut === null) {
          blocker.proceed?.();
          return;
        }
        // The browser's Back may have been pressed while the question was open: signing out wins.
        blocker.reset?.();
        setSignOut(null);
        discarded.current = true;
        void signOut().then((left) => {
          discarded.current = left;
        });
      }}
      onCancel={() => {
        blocker.reset?.();
        setSignOut(null);
      }}
    />
  );
}
