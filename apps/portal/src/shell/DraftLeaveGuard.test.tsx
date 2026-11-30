/**
 * The leave guard decides when a navigation starts, from each draft as it is then, not from the
 * last render (FCX-04). Every navigation below is sent in the same task as the change it
 * follows, before React has rendered that change: each case first checks that the render it
 * holds still shows the state of before, so it cannot pass by a render having caught up.
 */
import { useState } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { settle } from '../hooks/heldReads.test-support.ts';
import {
  leaveStateOf,
  useDraftSave,
  type DraftSave,
  type DraftSaveOptions,
} from '../hooks/useDraftSave.ts';
import { DraftLeaveGuard } from './DraftLeaveGuard.tsx';

interface Screen {
  readonly name: string;
}
type Options = DraftSaveOptions<Screen, Screen, Screen>;

const draftOf = (screen: Screen) => screen;
const isDirty = (draft: Screen, screen: Screen) => draft.name !== screen.name;

/** The form of the last render: what the page's event handlers would hold. */
let rendered: DraftSave<Screen> | null = null;
function form(): DraftSave<Screen> {
  if (rendered === null) throw new Error('the page has not rendered');
  return rendered;
}

function Page({ save, more }: { readonly save: Options['save']; readonly more: Partial<Options> }) {
  const [saved, setSaved] = useState<Screen>({ name: 'Lobby' });
  const draft = useDraftSave<Screen, Screen, Screen>({
    name: saved.name,
    saved,
    draftOf,
    isDirty,
    save,
    onSaved: (answer) => {
      setSaved(answer);
    },
    reread: () => undefined,
    ...more,
  });
  rendered = draft;
  return (
    <>
      <p>Editing {draft.draft.name}</p>
      <DraftLeaveGuard drafts={[draft]} />
    </>
  );
}

/** A save the test answers, and the promise the hook waits on, to chain after its own handler. */
function heldSave() {
  let answer: (screen: Screen) => void = () => undefined;
  let fail: (error: unknown) => void = () => undefined;
  const request = new Promise<Screen>((resolve, reject) => {
    answer = resolve;
    fail = reject;
  });
  return { request, answer: (screen: Screen) => answer(screen), fail: (e: unknown) => fail(e) };
}

async function open(more: Partial<Options> = {}) {
  const save = heldSave();
  const router = createMemoryRouter(
    [
      { path: '/screen', element: <Page save={() => save.request} more={more} /> },
      { path: '/elsewhere', element: <p>Somewhere else</p> },
    ],
    { initialEntries: ['/screen'] },
  );
  const screen = await render(<RouterProvider router={router} />);
  await expect.element(screen.getByText('Editing Lobby')).toBeVisible();
  // The router has taken the blocker (useBlocker registers it from its effects).
  // No state to wait on (TST-4): useBlocker registers the blocker inside the router from its
  // effects and shows nothing of it; the guard's own test is the leave that follows.
  await settle();
  return { screen, router, save };
}

const leaveDialog = (screen: Awaited<ReturnType<typeof open>>['screen']) =>
  screen.getByTestId('leave-dialog');

afterEach(async () => {
  await cleanup();
  rendered = null;
});

describe('DraftLeaveGuard decides at the moment of leaving (FCX-04)', () => {
  it.each([
    { kind: 'as stored', more: {} },
    { kind: 'from draftAfterSave', more: { draftAfterSave: (answer: Screen) => answer } },
  ])(
    'a navigation in the same task as the answer goes through without a question (draft $kind)',
    async ({ more }) => {
      const { screen, router, save } = await open(more);
      form().edit({ name: 'Foyer' });
      await expect.element(screen.getByText('Editing Foyer')).toBeVisible();
      form().submit();
      await expect.poll(() => form().pending).toBe(true);

      let shownWhenLeaving: boolean | null = null;
      // Chained after the hook's own handler of the same promise: it runs right after the answer
      // settled the draft, in the same task, before React renders it.
      const left = save.request.then(() => {
        shownWhenLeaving = leaveStateOf(form()).blocks;
        void router.navigate('/elsewhere');
      });
      save.answer({ name: 'Foyer' });
      await left;

      expect(shownWhenLeaving, 'the navigation came after the render of the answer').toBe(true);
      await expect.element(screen.getByText('Somewhere else')).toBeVisible();
      await expect.element(leaveDialog(screen)).not.toBeInTheDocument();
    },
  );

  it('a navigation in the same task as a failed answer still asks: the changes are not saved', async () => {
    const { screen, router, save } = await open();
    form().edit({ name: 'Foyer' });
    await expect.element(screen.getByText('Editing Foyer')).toBeVisible();
    form().submit();
    await expect.poll(() => form().pending).toBe(true);

    const left = save.request.catch(() => {
      void router.navigate('/elsewhere');
    });
    save.fail(new Error('Refused for the test.'));
    await left;

    await expect.element(leaveDialog(screen).getByText(/are not saved/)).toBeVisible();
    expect(router.state.location.pathname).toBe('/screen');
  });

  it('a navigation right after submit asks: the changes are still being saved', async () => {
    // A choice (`guard: 'pending'`) asks only while its save is pending, so before the render of
    // the submit the page shows nothing that would ask.
    const { screen, router } = await open({ guard: 'pending' });
    form().edit({ name: 'Foyer' });
    await expect.element(screen.getByText('Editing Foyer')).toBeVisible();
    expect(leaveStateOf(form()).blocks).toBe(false);

    expect(form().submit()).toBe(true);
    expect(leaveStateOf(form()).blocks, 'the submit was rendered before leaving').toBe(false);
    void router.navigate('/elsewhere');

    await expect.element(leaveDialog(screen).getByText(/still being saved/)).toBeVisible();
    expect(router.state.location.pathname).toBe('/screen');
  });

  it('a navigation right after the first edit asks: the changes are not saved', async () => {
    const { screen, router } = await open();
    expect(form().edit({ name: 'Foyer' })).toBe(true);
    expect(leaveStateOf(form()).blocks, 'the edit was rendered before leaving').toBe(false);
    void router.navigate('/elsewhere');

    await expect.element(leaveDialog(screen).getByText(/are not saved/)).toBeVisible();
    expect(router.state.location.pathname).toBe('/screen');
    await expect.element(screen.getByText('Editing Foyer')).toBeVisible();
  });
});
