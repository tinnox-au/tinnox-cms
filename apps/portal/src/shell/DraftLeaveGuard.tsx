import { useCallback, useEffect, useRef } from 'react';
import { useBlocker, type BlockerFunction } from 'react-router-dom';
import { LeaveDialog } from '../features/shared/useLeaveGuard.tsx';
import { leaveStateOf, type AnyDraftSave } from '../hooks/useDraftSave.ts';

/**
 * Asks before leaving while a draft of the page has unsaved changes or a save that has not
 * answered (FCX-04 in docs/reviews/2026-11-17-frontend-round-2): the router's blocker for links
 * inside the portal, with the "Leave without saving?" dialog, and the browser's own prompt for a
 * reload or a closed tab. A change of the query or the fragment alone is not leaving.
 *
 * `EditorPage` renders it from its required `drafts`, so a page cannot leave it out, and the
 * one blocker a router supports is taken once for all the forms of a page.
 */
export function DraftLeaveGuard({ drafts }: { readonly drafts: readonly AnyDraftSave[] }) {
  const states = drafts.map(leaveStateOf);
  const blocking = states.filter((state) => state.blocks);
  const blocks = blocking.length > 0;
  // Read when a navigation starts: release() and the navigation it allows come in one event.
  const live = useRef(blocking);
  useEffect(() => {
    live.current = blocking;
  });
  const asks = useCallback(() => live.current.some((state) => !state.released()), []);

  const shouldBlock = useCallback<BlockerFunction>(
    ({ currentLocation, nextLocation }) =>
      blocks && currentLocation.pathname !== nextLocation.pathname && asks(),
    [blocks, asks],
  );
  const blocker = useBlocker(shouldBlock);

  useEffect(() => {
    if (!blocks) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (asks()) event.preventDefault();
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
      open={blocker.state === 'blocked'}
      objectName={asked?.name ?? null}
      saving={asked?.pending === true}
      onConfirm={() => {
        blocker.proceed?.();
      }}
      onCancel={() => {
        blocker.reset?.();
      }}
    />
  );
}
