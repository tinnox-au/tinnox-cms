/**
 * UTX-05 (step 42a): consumeUrlMarker and consumeUrlFragment against the browser's real history and
 * a real router. The router is bound as App.tsx binds its own, and the address is the test page's:
 * a marker must leave the address bar and the router's copy of the location together, in the entry
 * it arrived in, and a page with unsaved changes must not be asked to leave by it.
 */
import { useState } from 'react';
import { RouterProvider, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { settle } from '../hooks/heldReads.test-support.ts';
import { useDraftSave } from '../hooks/useDraftSave.ts';
import { DraftLeaveGuard } from '../shell/DraftLeaveGuard.tsx';
import { consumeUrlFragment, consumeUrlMarker } from './urlMarker.ts';
import {
  addressNow,
  arriveAt,
  atPage,
  bindTestRouter,
  restoreAddress,
  walkBackAndForward,
} from './urlMarker.test-support.ts';

let started = '';
let stop: (() => void) | null = null;

beforeEach(() => {
  started = addressNow();
});

afterEach(async () => {
  await cleanup();
  stop?.();
  stop = null;
  restoreAddress(started);
});

function withRouter() {
  const bound = bindTestRouter();
  stop = bound.stop;
  return bound.router;
}

const routerAddress = (router: ReturnType<typeof withRouter>) => {
  const { pathname, search, hash } = router.state.location;
  return `${pathname}${search}${hash}`;
};

describe('a marker removed through the router (UTX-05)', () => {
  it('leaves the address bar and the router together, in the entry it came in', async () => {
    const { before, entries } = arriveAt(atPage('?keep=1&mark=yes#top'));
    const router = withRouter();
    expect(routerAddress(router)).toBe(atPage('?keep=1&mark=yes#top'));

    expect(consumeUrlMarker('mark')).toBe('yes');
    await expect.poll(addressNow).toBe(atPage('?keep=1#top'));
    expect(routerAddress(router)).toBe(atPage('?keep=1#top'));
    // Replaced, not pushed: no new entry.
    expect(window.history.length).toBe(entries);

    // A reload loads the address as it is now, and finds nothing to act on.
    expect(consumeUrlMarker('mark')).toBeNull();

    // Back reaches where the link was followed from, and Forward the page without the marker.
    expect(await walkBackAndForward()).toEqual({ back: before, forward: atPage('?keep=1#top') });
  });

  it('takes two markers in one task and puts neither back', async () => {
    arriveAt(atPage('?state=signed_out&authError=state&k=1'));
    const router = withRouter();
    expect(consumeUrlMarker('state', 'signed_out')).toBe('signed_out');
    expect(consumeUrlMarker('authError')).toBe('state');
    await expect.poll(addressNow).toBe(atPage('?k=1'));
    await expect.poll(() => routerAddress(router)).toBe(atPage('?k=1'));
  });

  it('takes the fragment of a confirmation link and keeps the query', async () => {
    const { before } = arriveAt(atPage('?keep=1#a-token'));
    const router = withRouter();
    expect(consumeUrlFragment()).toBe('a-token');
    await expect.poll(addressNow).toBe(atPage('?keep=1'));
    expect(routerAddress(router)).toBe(atPage('?keep=1'));
    expect(consumeUrlFragment()).toBe('');
    expect((await walkBackAndForward()).back).toBe(before);
  });
});

describe('a marker removed before a router exists (UTX-05)', () => {
  it('replaces the entry and keeps the state a router wrote into it', async () => {
    const { before, entries } = arriveAt(atPage('?mark=yes'));
    window.history.replaceState({ usr: null, key: 'k1', idx: 4 }, '', atPage('?mark=yes'));
    expect(consumeUrlMarker('mark')).toBe('yes');
    expect(addressNow()).toBe(atPage(''));
    expect(window.history.state).toEqual({ usr: null, key: 'k1', idx: 4 });
    expect(window.history.length).toBe(entries);
    expect(consumeUrlMarker('mark')).toBeNull();
    expect(await walkBackAndForward()).toEqual({ back: before, forward: atPage('') });
  });
});

/** A page with unsaved changes, as an editor has, behind the leave guard. */
function EditedPage() {
  const [saved] = useState({ name: 'Lobby' });
  const draft = useDraftSave({
    name: saved.name,
    saved,
    draftOf: (screen: { name: string }) => screen,
    isDirty: (edited, screen: { name: string }) => edited.name !== screen.name,
    save: () => Promise.resolve(saved),
    onSaved: () => undefined,
    reread: () => undefined,
  });
  const location = useLocation();
  return (
    <>
      <button type="button" onClick={() => draft.edit({ name: 'Foyer' })}>
        Rename
      </button>
      <p>Editing {draft.draft.name}</p>
      <p data-testid="router-search">{location.search}</p>
      <DraftLeaveGuard drafts={[draft]} />
    </>
  );
}

describe('a marker removed while the page holds unsaved changes (UTX-05)', () => {
  it('does not ask whether to leave, and keeps the changes', async () => {
    arriveAt(atPage('?mark=yes'));
    const bound = bindTestRouter(<EditedPage />);
    stop = bound.stop;
    const { router } = bound;
    const screen = await render(<RouterProvider router={router} />);
    await screen.getByRole('button', { name: 'Rename' }).click();
    await expect.element(screen.getByText('Editing Foyer')).toBeVisible();
    // The router has taken the blocker (useBlocker registers it from its effects).
    // No state to wait on (TST-4): as in DraftLeaveGuard.test.tsx, the router shows no sign that
    // it has taken the blocker.
    await settle();
    await expect.element(screen.getByTestId('router-search')).toHaveTextContent('?mark=yes');

    expect(consumeUrlMarker('mark')).toBe('yes');
    await expect.poll(addressNow).toBe(atPage(''));
    await expect.poll(() => router.state.location.search).toBe('');
    await expect.element(screen.getByText('Editing Foyer')).toBeVisible();
    // The dialog stays mounted, closed.
    await expect.element(screen.getByTestId('leave-dialog')).not.toBeVisible();

    // The guard was armed all along: leaving for another path is what it asks about.
    void router.navigate('/elsewhere');
    await expect.element(screen.getByTestId('leave-dialog')).toBeVisible();
  });
});
