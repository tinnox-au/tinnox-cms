/**
 * The notice of a newer portal (EAX-10, adoption plan step 44a). The server's page is faked: a
 * `load` that answers the id the server serves now, with no network.
 */
import { useState } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { settle } from '../hooks/heldReads.test-support.ts';
import { useDraftSave } from '../hooks/useDraftSave.ts';
import type { BuildSource } from '../hooks/useNewerBuild.ts';
import { DraftLeaveGuard } from './DraftLeaveGuard.tsx';
import { NEW_BUILD_WORDS, NewBuildNotice } from './NewBuildNotice.tsx';
import { UnsavedWorkContext, useUnsavedWorkValue } from './UnsavedWork.ts';

const OLD = '0123456789ab';
const NEW = 'ba9876543210';

/** A source whose served id the test can change; `loads` counts the looks at the page. */
function served(own: string | null, first: string | null) {
  let id = first;
  const loads = vi.fn(() => Promise.resolve(id));
  const source: BuildSource = { own, load: loads };
  return {
    source,
    loads,
    serve: (next: string | null) => {
      id = next;
    },
  };
}

afterEach(async () => {
  await cleanup();
});

describe('NewBuildNotice (EAX-10)', () => {
  it('shows nothing while the server serves the build that is running', async () => {
    const { source, loads } = served(OLD, OLD);
    const screen = await render(<NewBuildNotice source={source} onReload={() => undefined} />);
    await expect.poll(() => loads.mock.calls.length).toBeGreaterThan(0);
    // No state to wait on (TST-4): an answer of 'the same build' draws nothing, so only a turn of
    // the page after the look can show that nothing came.
    await settle();
    await expect.element(screen.getByText(NEW_BUILD_WORDS.fact)).not.toBeInTheDocument();
    await expect
      .element(screen.getByRole('button', { name: 'Reload page' }))
      .not.toBeInTheDocument();
  });

  it('says a newer version is available when the server serves another build', async () => {
    const { source } = served(OLD, NEW);
    const screen = await render(<NewBuildNotice source={source} onReload={() => undefined} />);
    await expect.element(screen.getByText(NEW_BUILD_WORDS.fact)).toBeVisible();
    await expect.element(screen.getByText(NEW_BUILD_WORDS.action)).toBeVisible();
    await expect.element(screen.getByRole('button', { name: 'Reload page' })).toBeVisible();
  });

  it('reloads only when the person presses the button, never by itself', async () => {
    const { source } = served(OLD, NEW);
    const onReload = vi.fn();
    const screen = await render(<NewBuildNotice source={source} onReload={onReload} />);
    await expect.element(screen.getByText(NEW_BUILD_WORDS.fact)).toBeVisible();
    // No state to wait on (TST-4): the notice's own press is what is under test, and a reload
    // that comes by itself would come within a turn of the notice showing.
    await settle();
    expect(onReload).not.toHaveBeenCalled();
    await screen.getByRole('button', { name: 'Reload page' }).click();
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it('asks nothing of the server when the page has no build id (a development server)', async () => {
    const { source, loads } = served(null, NEW);
    const screen = await render(<NewBuildNotice source={source} onReload={() => undefined} />);
    // No state to wait on (TST-4): with no build id the hook never looks, so there is no answer
    // whose effect could be waited for; two turns stand in for 'it did not look'.
    await settle();
    await settle();
    expect(loads).not.toHaveBeenCalled();
    await expect.element(screen.getByText(NEW_BUILD_WORDS.fact)).not.toBeInTheDocument();
  });

  it('is not moved by an answer that is not a build (a proxy error page)', async () => {
    const { source, loads } = served(OLD, null);
    const screen = await render(<NewBuildNotice source={source} onReload={() => undefined} />);
    await expect.poll(() => loads.mock.calls.length).toBeGreaterThan(0);
    // No state to wait on (TST-4): an unreadable answer moves nothing.
    await settle();
    await expect.element(screen.getByText(NEW_BUILD_WORDS.fact)).not.toBeInTheDocument();
  });

  it('shows the notice at the moment of a failure a release explains (EAX-10)', async () => {
    const { source, serve } = served(OLD, OLD);
    let suspect: () => void = () => undefined;
    const watched: BuildSource = {
      ...source,
      onSuspect: (listener) => {
        suspect = listener;
        return () => undefined;
      },
    };
    const screen = await render(<NewBuildNotice source={watched} onReload={() => undefined} />);
    // No state to wait on (TST-4): before the failure the notice shows nothing, by design.
    await settle();
    await expect.element(screen.getByText(NEW_BUILD_WORDS.fact)).not.toBeInTheDocument();
    serve(NEW);
    suspect();
    await expect.element(screen.getByText(NEW_BUILD_WORDS.fact)).toBeVisible();
  });

  it('does not say a draft would be lost when no page holds one', async () => {
    const { source } = served(OLD, NEW);
    const screen = await render(<NewBuildNotice source={source} onReload={() => undefined} />);
    await expect.element(screen.getByText(NEW_BUILD_WORDS.fact)).toBeVisible();
    await expect.element(screen.getByText(/unsaved changes/)).not.toBeInTheDocument();
  });
});

interface Screen {
  readonly name: string;
}

/** The shell's wiring, with a page that holds a draft: the real hook, guard and notice. */
function Shell({ source }: { readonly source: BuildSource }) {
  const unsaved = useUnsavedWorkValue();
  return (
    <UnsavedWorkContext value={unsaved}>
      <NewBuildNotice source={source} onReload={() => undefined} />
      <Draft />
    </UnsavedWorkContext>
  );
}

function Draft() {
  const [saved] = useState<Screen>({ name: 'Lobby' });
  const form = useDraftSave<Screen, Screen, Screen>({
    name: saved.name,
    saved,
    draftOf: (screen) => screen,
    isDirty: (draft, screen) => draft.name !== screen.name,
    save: () => Promise.resolve(saved),
    onSaved: () => undefined,
    reread: () => undefined,
  });
  return (
    <>
      <button
        type="button"
        onClick={() => {
          form.edit({ name: 'Foyer' });
        }}
      >
        Edit the name
      </button>
      <DraftLeaveGuard drafts={[form]} />
    </>
  );
}

describe('NewBuildNotice with a draft open (EAX-10)', () => {
  it('says the changes would be lost once a page holds a draft, and not before', async () => {
    const { source } = served(OLD, NEW);
    const router = createMemoryRouter([{ path: '/', element: <Shell source={source} /> }]);
    const screen = await render(<RouterProvider router={router} />);
    await expect.element(screen.getByText(NEW_BUILD_WORDS.fact)).toBeVisible();
    await expect.element(screen.getByText(NEW_BUILD_WORDS.unsaved)).not.toBeInTheDocument();
    await screen.getByRole('button', { name: 'Edit the name' }).click();
    await expect.element(screen.getByText(NEW_BUILD_WORDS.unsaved)).toBeVisible();
  });
});
