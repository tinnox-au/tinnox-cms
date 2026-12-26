import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, renderHook } from 'vitest-browser-react';
import { ApiRequestError } from '../api/client.ts';
import { heldReads, settle, type HeldRead, type HeldReads } from './heldReads.test-support.ts';
import {
  InsideEditorPage,
  leaveStateOf,
  useDraftSave,
  type DraftSaveOptions,
  type Submitted,
} from './useDraftSave.ts';

interface Screen {
  readonly id: string;
  readonly name: string;
  readonly updatedAt: number;
}
interface Draft {
  readonly name: string;
}
type Sent = Submitted<Screen, Draft, string>;
type Options = DraftSaveOptions<Screen, Draft, Screen, string>;

const LOBBY: Screen = { id: 'screen-1', name: 'Lobby', updatedAt: 1 };
const draftOf = (screen: Screen): Draft => ({ name: screen.name });
const isDirty = (draft: Draft, screen: Screen) => draft.name !== screen.name;

let held: HeldReads<Screen>;
const onSaved = vi.fn<(answer: Screen, sent: Sent) => void>();
const onFailed = vi.fn<(error: unknown, sent: Sent) => void>();
const reread = vi.fn<() => void>();

/** A page that keeps `saved` as an editor does: the answer of a save becomes the next base. */
async function mount(overrides: Partial<Options> = {}, initial: Screen = LOBBY) {
  held = heldReads<Screen>();
  let saved = initial;
  const props = (more: Partial<Options>): Options => ({
    name: saved.name,
    saved,
    draftOf,
    isDirty,
    save: (sent) => held.read(sent),
    onSaved: (answer, sent) => {
      saved = answer;
      onSaved(answer, sent);
    },
    onFailed,
    reread,
    ...overrides,
    ...more,
  });
  const hook = await renderHook((more: Partial<Options> | undefined) =>
    useDraftSave(props(more ?? {})),
  );
  return hook;
}

/** The one save that is out, with what the hook handed to `save`. */
function out(): HeldRead<Screen> & { readonly sent: Sent } {
  const calls = held.all();
  const call = calls[calls.length - 1];
  if (call === undefined) throw new Error('no save out');
  return { ...call, sent: call.args[0] as Sent };
}

afterEach(async () => {
  await cleanup();
  vi.resetAllMocks();
});

describe('useDraftSave: the pending state is the hook’s', () => {
  it('starts as stored: not dirty, not pending, not locked, nothing to ask on leaving', async () => {
    const hook = await mount();
    const form = hook.result.current;
    expect(form.draft).toEqual({ name: 'Lobby' });
    expect(form).toMatchObject({ dirty: false, pending: false, locked: false, failure: null });
    expect(leaveStateOf(form)).toMatchObject({ blocks: false, pending: false, name: 'Lobby' });
  });

  it('is pending from submit until the answer, and sends no second save meanwhile', async () => {
    const hook = await mount();
    await hook.act(() => {
      hook.result.current.edit({ name: 'Foyer' });
    });
    expect(hook.result.current.dirty).toBe(true);
    await hook.act(() => {
      expect(hook.result.current.submit('Foyer')).toBe(true);
      // The same press again, before anything rendered.
      expect(hook.result.current.submit('Foyer')).toBe(false);
    });
    expect(hook.result.current).toMatchObject({ pending: true, locked: true });
    await hook.act(() => {
      expect(hook.result.current.submit('Foyer')).toBe(false);
    });
    expect(held.all()).toHaveLength(1);
  });

  it('hands save the draft that was sent, the base it was edited from and the checked value (41b)', async () => {
    const hook = await mount();
    await hook.act(() => {
      hook.result.current.edit({ name: ' Foyer ' });
    });
    await hook.act(() => {
      hook.result.current.submit('Foyer');
    });
    expect(out().sent).toEqual({
      draft: { name: ' Foyer ' },
      base: LOBBY,
      editedFrom: LOBBY,
      value: 'Foyer',
    });
  });

  it('gives the next save the answer of the one before as its base (41c)', async () => {
    const hook = await mount();
    await hook.act(() => {
      hook.result.current.edit({ name: 'Foyer' });
    });
    await hook.act(() => {
      hook.result.current.submit('Foyer');
    });
    const first: Screen = { ...LOBBY, name: 'Foyer', updatedAt: 2 };
    await hook.act(async () => {
      out().answer(first);
      await settle();
    });
    await hook.rerender(undefined);
    await hook.act(() => {
      hook.result.current.edit({ name: 'Atrium' });
    });
    await hook.act(() => {
      hook.result.current.submit('Atrium');
    });
    expect(out().sent.base).toBe(first);
    expect(out().sent.editedFrom).toBe(first);
    expect(out().sent.editedFrom.updatedAt).toBe(2);
  });
});

describe('useDraftSave: no input while a save is pending (FCX-03)', () => {
  it('refuses edit and discard until the answer, and leaves the draft as it was sent', async () => {
    const hook = await mount();
    await hook.act(() => {
      hook.result.current.edit({ name: 'Foyer' });
    });
    await hook.act(() => {
      hook.result.current.submit('Foyer');
    });
    await hook.act(() => {
      // A draft changed from code, as a field that forgot `locked` would.
      expect(hook.result.current.edit({ name: 'Typed during the save' })).toBe(false);
      expect(hook.result.current.discard()).toBe(false);
    });
    expect(hook.result.current.draft).toEqual({ name: 'Foyer' });

    await hook.act(async () => {
      out().answer({ ...LOBBY, name: 'Foyer', updatedAt: 2 });
      await settle();
    });
    await hook.rerender(undefined);
    // The answer settled exactly what was sent: the form is as stored, and takes input again.
    expect(hook.result.current).toMatchObject({ dirty: false, pending: false, locked: false });
    expect(hook.result.current.draft).toEqual({ name: 'Foyer' });
    await hook.act(() => {
      expect(hook.result.current.edit({ name: 'Atrium' })).toBe(true);
    });
    expect(hook.result.current.draft).toEqual({ name: 'Atrium' });
  });

  it('refuses the edit that comes in the same event as the submit', async () => {
    const hook = await mount();
    await hook.act(() => {
      hook.result.current.edit({ name: 'Foyer' });
    });
    await hook.act(() => {
      const form = hook.result.current;
      form.submit('Foyer');
      // `form` is still the result of the render before the submit.
      expect(form.edit({ name: 'Too late' })).toBe(false);
    });
    expect(hook.result.current.draft).toEqual({ name: 'Foyer' });
  });

  it('a role that may not change it: no edit, no submit, never dirty, never asks', async () => {
    const hook = await mount({ readOnly: true });
    await hook.act(() => {
      expect(hook.result.current.edit({ name: 'Foyer' })).toBe(false);
      expect(hook.result.current.submit('Foyer')).toBe(false);
    });
    expect(hook.result.current).toMatchObject({ dirty: false, locked: true, readOnly: true });
    expect(leaveStateOf(hook.result.current).blocks).toBe(false);
    expect(held.all()).toHaveLength(0);
  });
});

describe('useDraftSave: a form that opened read-only and may be changed now', () => {
  const NEWER: Screen = { ...LOBBY, name: 'Entrance', updatedAt: 2 };

  it('reads again once what the server holds, and shows it', async () => {
    const hook = await mount({ readOnly: true });
    expect(reread).not.toHaveBeenCalled();
    await hook.rerender({ readOnly: false });
    expect(reread).toHaveBeenCalledTimes(1);
    // Not held back until the read answers: one that fails would leave the form locked.
    expect(hook.result.current).toMatchObject({ locked: false, draft: { name: 'Lobby' } });
    await hook.rerender({ readOnly: false, saved: NEWER });
    expect(reread).toHaveBeenCalledTimes(1);
    expect(hook.result.current).toMatchObject({ dirty: false, draft: { name: 'Entrance' } });
    expect(hook.result.current.editedFrom()).toBe(NEWER);
  });

  it('keeps what was typed before the read answered, edited from the version it was', async () => {
    const hook = await mount({ readOnly: true });
    await hook.rerender({ readOnly: false });
    await hook.act(() => {
      hook.result.current.edit({ name: 'Foyer' });
    });
    await hook.rerender({ readOnly: false, saved: NEWER });
    expect(hook.result.current).toMatchObject({ dirty: true, draft: { name: 'Foyer' } });
    expect(hook.result.current.editedFrom()).toBe(LOBBY);
  });

  it('reads nothing again when it could be changed from the start, or never can', async () => {
    const editable = await mount();
    await editable.rerender({ saved: NEWER });
    const locked = await mount({ readOnly: true });
    await locked.rerender({ saved: NEWER });
    expect(reread).not.toHaveBeenCalled();
  });
});

describe('useDraftSave: an answer settles only the draft that was sent (FCX-03)', () => {
  it('a draft of another subject, typed while the save was on its way, is neither replaced nor marked saved', async () => {
    const hook = await mount({ subject: 'screen-1' });
    await hook.act(() => {
      hook.result.current.edit({ name: 'Foyer' });
    });
    await hook.act(() => {
      hook.result.current.submit('Foyer');
    });
    const late = out();

    // The page turns to another screen (the wizard's address) and its form is typed into.
    await hook.rerender({ subject: 'screen-2' });
    expect(hook.result.current).toMatchObject({ dirty: false, pending: false });
    await hook.act(() => {
      expect(hook.result.current.edit({ name: 'Typed for the second screen' })).toBe(true);
    });

    await hook.act(async () => {
      late.answer({ ...LOBBY, name: 'Foyer', updatedAt: 2 });
      await settle();
    });
    await hook.rerender({ subject: 'screen-2' });
    expect(hook.result.current.draft).toEqual({ name: 'Typed for the second screen' });
    expect(hook.result.current.dirty).toBe(true);
    expect(leaveStateOf(hook.result.current).blocks).toBe(true);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('a late failure for another subject is not shown on this one', async () => {
    const hook = await mount({ subject: 'screen-1' });
    await hook.act(() => {
      hook.result.current.edit({ name: 'Foyer' });
    });
    await hook.act(() => {
      hook.result.current.submit('Foyer');
    });
    const late = out();
    await hook.rerender({ subject: 'screen-2' });
    await hook.act(async () => {
      late.fail(new Error('refused'));
      await settle();
    });
    expect(hook.result.current.failure).toBeNull();
    expect(onFailed).not.toHaveBeenCalled();
  });

  it('shows the draft that draftAfterSave gives, made from what was sent', async () => {
    const hook = await mount({
      draftAfterSave: (answer, sent) => ({ name: `${answer.name} (was ${sent.base.name})` }),
    });
    await hook.act(() => {
      hook.result.current.edit({ name: 'Foyer' });
    });
    await hook.act(() => {
      hook.result.current.submit('Foyer');
    });
    await hook.act(async () => {
      out().answer({ ...LOBBY, name: 'Foyer', updatedAt: 2 });
      await settle();
    });
    await hook.rerender(undefined);
    expect(hook.result.current.draft).toEqual({ name: 'Foyer (was Lobby)' });
  });

  it('a newer copy of the object shows through an untouched form, and a changed one is compared with it', async () => {
    const hook = await mount();
    await hook.rerender({ saved: { ...LOBBY, name: 'Renamed elsewhere' } });
    expect(hook.result.current.draft).toEqual({ name: 'Renamed elsewhere' });

    await hook.act(() => {
      hook.result.current.edit({ name: 'Mine' });
    });
    await hook.rerender({ saved: { ...LOBBY, name: 'Mine' } });
    expect(hook.result.current.draft).toEqual({ name: 'Mine' });
    expect(hook.result.current.dirty).toBe(false);
  });
});

describe('useDraftSave: a failed save keeps the draft and the leave protection (FCX-04)', () => {
  it('asks before leaving from the edit until a save has gone through', async () => {
    const hook = await mount();
    await hook.act(() => {
      hook.result.current.edit({ name: 'Foyer' });
    });
    expect(leaveStateOf(hook.result.current)).toMatchObject({ blocks: true, pending: false });

    await hook.act(() => {
      hook.result.current.submit('Foyer');
    });
    // Pending: the changes are not safe until the answer.
    expect(leaveStateOf(hook.result.current)).toMatchObject({ blocks: true, pending: true });

    const refused = new Error('refused');
    await hook.act(async () => {
      out().fail(refused);
      await settle();
    });
    expect(hook.result.current.draft).toEqual({ name: 'Foyer' });
    expect(hook.result.current).toMatchObject({ dirty: true, pending: false, locked: false });
    // An error of the portal's own, before any request: nothing reached the server.
    expect(hook.result.current.failure).toEqual({ kind: 'refused', error: refused });
    expect(leaveStateOf(hook.result.current)).toMatchObject({ blocks: true, pending: false });
    expect(onFailed).toHaveBeenCalledWith(refused, out().sent);
    expect(onSaved).not.toHaveBeenCalled();
    expect(reread).not.toHaveBeenCalled();
  });

  it.each([
    [
      'a network error',
      new ApiRequestError({
        status: 0,
        code: 'network_error',
        message: 'Offline.',
        fromApi: false,
      }),
    ],
    [
      '500 commit_outcome_unknown',
      new ApiRequestError({
        status: 500,
        code: 'commit_outcome_unknown',
        message: 'The change may have been saved.',
        fromApi: true,
      }),
    ],
    [
      'a proxy 502',
      new ApiRequestError({
        status: 502,
        code: 'invalid_response',
        message: 'Bad gateway.',
        fromApi: false,
      }),
    ],
  ])(
    'SCR-11: after %s the failure is unconfirmed, the page reads again, and nothing is sent again',
    async (_name, lost) => {
      const hook = await mount();
      await hook.act(() => {
        hook.result.current.edit({ name: 'Foyer' });
      });
      await hook.act(() => {
        hook.result.current.submit('Foyer');
      });
      await hook.act(async () => {
        out().fail(lost);
        await settle();
      });
      expect(hook.result.current.failure).toEqual({ kind: 'unconfirmed', error: lost });
      // The draft stays: if the change was made, the page's re-read makes it equal what is stored.
      expect(hook.result.current.draft).toEqual({ name: 'Foyer' });
      expect(reread).toHaveBeenCalledTimes(1);
      expect(held.all()).toHaveLength(1);
    },
  );

  it('SCR-11: a refusal the API answered is refused, its 429 and lock timeout included', async () => {
    for (const [status, code] of [
      [409, 'conflict'],
      [429, 'rate_limited'],
      [503, 'service_unavailable'],
    ] as const) {
      const hook = await mount();
      await hook.act(() => {
        hook.result.current.edit({ name: 'Foyer' });
      });
      await hook.act(() => {
        hook.result.current.submit('Foyer');
      });
      const refusal = new ApiRequestError({ status, code, message: 'No.', fromApi: true });
      await hook.act(async () => {
        out().fail(refusal);
        await settle();
      });
      expect(hook.result.current.failure).toEqual({ kind: 'refused', error: refusal });
      await cleanup();
    }
    expect(reread).not.toHaveBeenCalled();
  });

  it('D24: a 409 stale keeps the draft, reads nothing, and the next save still names the base it was edited from', async () => {
    const hook = await mount();
    await hook.act(() => {
      hook.result.current.edit({ name: 'Foyer' });
    });
    await hook.act(() => {
      hook.result.current.submit('Foyer');
    });
    const stale = new ApiRequestError({
      status: 409,
      code: 'stale',
      message: 'Saved by someone else.',
      fromApi: true,
    });
    await hook.act(async () => {
      out().fail(stale);
      await settle();
    });
    expect(hook.result.current.failure).toEqual({ kind: 'stale', error: stale });
    expect(hook.result.current).toMatchObject({ draft: { name: 'Foyer' }, dirty: true });
    // A re-read would make the next save name the newer version and replace the other change.
    expect(reread).not.toHaveBeenCalled();
    await hook.act(() => {
      hook.result.current.submit('Foyer');
    });
    expect(out().sent.editedFrom).toBe(LOBBY);
  });

  it('D24: after a lost answer, a re-read that brings someone else’s version leaves the next save naming the one the draft was edited from', async () => {
    const hook = await mount();
    await hook.act(() => {
      hook.result.current.edit({ name: 'Foyer' });
    });
    await hook.act(() => {
      hook.result.current.submit('Foyer');
    });
    await hook.act(async () => {
      out().fail(
        new ApiRequestError({
          status: 0,
          code: 'network_error',
          message: 'Offline.',
          fromApi: false,
        }),
      );
      await settle();
    });
    expect(reread).toHaveBeenCalledTimes(1);
    // The re-read answers with a version someone else saved; the draft stays, still unsaved.
    const theirs: Screen = { ...LOBBY, name: 'Theirs', updatedAt: 3 };
    await hook.rerender({ saved: theirs });
    expect(hook.result.current).toMatchObject({ draft: { name: 'Foyer' }, dirty: true });
    await hook.act(() => {
      hook.result.current.submit('Foyer');
    });
    expect(out().sent.base).toBe(theirs);
    // The person never saw their version: the PUT names LOBBY and answers 409 stale.
    expect(out().sent.editedFrom).toBe(LOBBY);
  });

  it('D24: after a lost answer whose save did commit, the re-read makes the draft a draft of it', async () => {
    const hook = await mount();
    await hook.act(() => {
      hook.result.current.edit({ name: 'Foyer' });
    });
    await hook.act(() => {
      hook.result.current.submit('Foyer');
    });
    await hook.act(async () => {
      out().fail(
        new ApiRequestError({
          status: 0,
          code: 'network_error',
          message: 'Offline.',
          fromApi: false,
        }),
      );
      await settle();
    });
    const committed: Screen = { ...LOBBY, name: 'Foyer', updatedAt: 2 };
    await hook.rerender({ saved: committed });
    expect(hook.result.current.dirty).toBe(false);
    await hook.act(() => {
      hook.result.current.edit({ name: 'Atrium' });
    });
    await hook.act(() => {
      hook.result.current.submit('Atrium');
    });
    expect(out().sent.editedFrom).toBe(committed);
  });

  /** Edits to `name`, saves it, and loses the answer: the save may or may not have gone through. */
  async function saveAndLose(hook: Awaited<ReturnType<typeof mount>>, name: string) {
    await hook.act(() => {
      hook.result.current.edit({ name });
    });
    await hook.act(() => {
      hook.result.current.submit(name);
    });
    await hook.act(async () => {
      out().fail(
        new ApiRequestError({
          status: 0,
          code: 'network_error',
          message: 'Offline.',
          fromApi: false,
        }),
      );
      await settle();
    });
    expect(reread).toHaveBeenCalledTimes(1);
  }

  it('BEH-2: the re-read after a lost answer lands with the person’s own version: the next save names it', async () => {
    const hook = await mount();
    await saveAndLose(hook, 'Foyer');
    const own: Screen = { ...LOBBY, name: 'Foyer', updatedAt: 2 };
    await hook.rerender({ saved: own });
    expect(hook.result.current).toMatchObject({ draft: { name: 'Foyer' }, dirty: false });
    await hook.act(() => {
      hook.result.current.edit({ name: 'Atrium' });
    });
    await hook.act(() => {
      hook.result.current.submit('Atrium');
    });
    expect(out().sent.editedFrom).toBe(own);
  });

  it('BEH-2: the person edited on before the re-read landed with their own lost save: the next save names that version, not the one before it', async () => {
    const hook = await mount();
    await saveAndLose(hook, 'Foyer');
    // They go on typing while the re-read is on its way.
    await hook.act(() => {
      hook.result.current.edit({ name: 'Foyer, edited on' });
    });
    // The lost save did go through: the re-read brings the version that carries it.
    const own: Screen = { ...LOBBY, name: 'Foyer', updatedAt: 2 };
    await hook.rerender({ saved: own });
    expect(hook.result.current).toMatchObject({
      draft: { name: 'Foyer, edited on' },
      dirty: true,
    });
    await hook.act(() => {
      hook.result.current.submit('Foyer, edited on');
    });
    expect(
      out().sent.editedFrom,
      'the version the re-read brought is the person’s own save: naming LOBBY would be refused as stale, and loading would discard what they typed since',
    ).toBe(own);
  });

  it('BEH-2, RES-57: the re-read after a lost answer fails: nothing is recognised, and the next save still names the version it was edited from', async () => {
    const hook = await mount();
    await saveAndLose(hook, 'Foyer');
    await hook.act(() => {
      hook.result.current.edit({ name: 'Foyer, edited on' });
    });
    // The read failed: `saved` never moves (useReread changes nothing on a failed read).
    await hook.rerender(undefined);
    await hook.act(() => {
      hook.result.current.submit('Foyer, edited on');
    });
    // If the lost save did go through, this one answers 409 stale: the words of that notice say
    // it may have been the person's own save (documentWords, lib/writeFailure.ts).
    expect(out().sent.editedFrom).toBe(LOBBY);
  });

  it('BEH-2: a later save that answered ends the recognition: a version that equals the lost draft is not taken as the person’s own', async () => {
    const hook = await mount();
    await saveAndLose(hook, 'Foyer');
    await hook.act(() => {
      hook.result.current.edit({ name: 'Atrium' });
    });
    await hook.act(() => {
      hook.result.current.submit('Atrium');
    });
    const atrium: Screen = { ...LOBBY, name: 'Atrium', updatedAt: 3 };
    await hook.act(async () => {
      out().answer(atrium);
      await settle();
    });
    await hook.rerender(undefined);
    await hook.act(() => {
      hook.result.current.edit({ name: 'Mine' });
    });
    // Someone else then saves the name the lost draft had; the person has not seen it.
    const theirs: Screen = { ...LOBBY, name: 'Foyer', updatedAt: 4 };
    await hook.rerender({ saved: theirs });
    await hook.act(() => {
      hook.result.current.submit('Mine');
    });
    expect(out().sent.editedFrom).toBe(atrium);
  });

  it('D24: a stale code from anything but the API is not a stale answer', async () => {
    const hook = await mount();
    await hook.act(() => {
      hook.result.current.edit({ name: 'Foyer' });
    });
    await hook.act(() => {
      hook.result.current.submit('Foyer');
    });
    const notTheApi = new ApiRequestError({
      status: 409,
      code: 'stale',
      message: 'A proxy page.',
      fromApi: false,
    });
    await hook.act(async () => {
      out().fail(notTheApi);
      await settle();
    });
    expect(hook.result.current.failure).toEqual({ kind: 'refused', error: notTheApi });
  });

  it('D24: reloadCurrent reads the current version and drops the draft and its failure once it has answered, but not while a save is pending', async () => {
    const hook = await mount();
    await hook.act(() => {
      hook.result.current.edit({ name: 'Foyer' });
    });
    await hook.act(() => {
      hook.result.current.submit('Foyer');
    });
    await hook.act(() => {
      expect(hook.result.current.reloadCurrent()).toBe(false);
    });
    expect(reread).not.toHaveBeenCalled();
    const stale = new ApiRequestError({
      status: 409,
      code: 'stale',
      message: 'Stale.',
      fromApi: true,
    });
    await hook.act(async () => {
      out().fail(stale);
      await settle();
    });
    await hook.act(() => {
      expect(hook.result.current.reloadCurrent()).toBe(true);
    });
    expect(reread).toHaveBeenCalledTimes(1);
    // Nothing goes until the read has answered.
    expect(hook.result.current).toMatchObject({
      draft: { name: 'Foyer' },
      dirty: true,
      failure: { kind: 'stale', error: stale },
    });
    const current: Screen = { ...LOBBY, name: 'Theirs', updatedAt: 3 };
    await hook.rerender({ saved: current });
    expect(hook.result.current).toMatchObject({
      draft: { name: 'Theirs' },
      dirty: false,
      failure: null,
    });
  });

  it('D24: a reloadCurrent whose re-read fails loses nothing: the draft and the stale notice stay, and it can be asked again', async () => {
    const hook = await mount();
    await hook.act(() => {
      hook.result.current.edit({ name: 'Foyer' });
    });
    await hook.act(() => {
      hook.result.current.submit('Foyer');
    });
    const stale = new ApiRequestError({
      status: 409,
      code: 'stale',
      message: 'Stale.',
      fromApi: true,
    });
    await hook.act(async () => {
      out().fail(stale);
      await settle();
    });
    await hook.act(() => {
      hook.result.current.reloadCurrent();
    });
    // The read failed: `saved` never moves (useReread changes nothing on a failed read).
    await hook.act(async () => {
      await settle();
    });
    expect(hook.result.current).toMatchObject({
      draft: { name: 'Foyer' },
      dirty: true,
      failure: { kind: 'stale', error: stale },
    });
    await hook.act(() => {
      expect(hook.result.current.reloadCurrent()).toBe(true);
    });
    expect(reread).toHaveBeenCalledTimes(2);
  });

  it('D24: an edit made after reloadCurrent and before its re-read answers keeps the draft, still edited from the version it was made on', async () => {
    const hook = await mount();
    await hook.act(() => {
      hook.result.current.edit({ name: 'Foyer' });
    });
    await hook.act(() => {
      hook.result.current.submit('Foyer');
    });
    await hook.act(async () => {
      out().fail(
        new ApiRequestError({ status: 409, code: 'stale', message: 'Stale.', fromApi: true }),
      );
      await settle();
    });
    await hook.act(() => {
      hook.result.current.reloadCurrent();
    });
    // The re-read is slow, and the person goes on editing the draft meanwhile.
    await hook.act(() => {
      expect(hook.result.current.edit({ name: 'Foyer, edited on' })).toBe(true);
    });
    const current: Screen = { ...LOBBY, name: 'Theirs', updatedAt: 3 };
    await hook.rerender({ saved: current });
    expect(hook.result.current).toMatchObject({
      draft: { name: 'Foyer, edited on' },
      dirty: true,
      failure: { kind: 'stale' },
    });
    await hook.act(() => {
      hook.result.current.submit('Foyer, edited on');
    });
    expect(out().sent.editedFrom).toBe(LOBBY);
  });

  it('D24: once the re-read of reloadCurrent has answered, the next save names the current version', async () => {
    const hook = await mount();
    await hook.act(() => {
      hook.result.current.edit({ name: 'Foyer' });
    });
    await hook.act(() => {
      hook.result.current.submit('Foyer');
    });
    await hook.act(async () => {
      out().fail(
        new ApiRequestError({ status: 409, code: 'stale', message: 'Stale.', fromApi: true }),
      );
      await settle();
    });
    await hook.act(() => {
      hook.result.current.reloadCurrent();
    });
    const current: Screen = { ...LOBBY, name: 'Theirs', updatedAt: 3 };
    await hook.rerender({ saved: current });
    expect(hook.result.current.draft).toEqual({ name: 'Theirs' });
    await hook.act(() => {
      hook.result.current.edit({ name: 'Mine on theirs' });
    });
    await hook.act(() => {
      hook.result.current.submit('Mine on theirs');
    });
    expect(out().sent.editedFrom).toBe(current);
  });

  it('asks while a save is pending even when the form no longer differs from what is stored', async () => {
    const hook = await mount();
    await hook.act(() => {
      hook.result.current.edit({ name: 'Foyer' });
    });
    await hook.act(() => {
      hook.result.current.submit('Foyer');
    });
    // The object was read again meanwhile and already holds the new name.
    await hook.rerender({ saved: { ...LOBBY, name: 'Foyer' } });
    expect(hook.result.current.dirty).toBe(false);
    expect(leaveStateOf(hook.result.current)).toMatchObject({ blocks: true, pending: true });
  });

  it('guard "pending": a choice asks only while its save is pending', async () => {
    const hook = await mount({ guard: 'pending' });
    await hook.act(() => {
      hook.result.current.edit({ name: 'Foyer' });
    });
    expect(hook.result.current.dirty).toBe(true);
    expect(leaveStateOf(hook.result.current).blocks).toBe(false);
    await hook.act(() => {
      hook.result.current.submit('Foyer');
    });
    expect(leaveStateOf(hook.result.current)).toMatchObject({ blocks: true, pending: true });
  });

  it('a failure goes with the next save, a discard, or when it is dismissed', async () => {
    const hook = await mount();
    const failOnce = async () => {
      await hook.act(() => {
        hook.result.current.edit({ name: 'Foyer' });
      });
      await hook.act(() => {
        hook.result.current.submit('Foyer');
      });
      await hook.act(async () => {
        out().fail(new Error('refused'));
        await settle();
      });
      expect(hook.result.current.failure).not.toBeNull();
    };
    await failOnce();
    await hook.act(() => {
      hook.result.current.dismissFailure();
    });
    expect(hook.result.current.failure).toBeNull();

    await failOnce();
    await hook.act(() => {
      expect(hook.result.current.discard()).toBe(true);
    });
    expect(hook.result.current).toMatchObject({ failure: null, dirty: false });

    await failOnce();
    await hook.act(() => {
      hook.result.current.submit('Foyer');
    });
    expect(hook.result.current.failure).toBeNull();
  });

  it('release lets the next navigation through, for a page whose object was deleted', async () => {
    const hook = await mount();
    await hook.act(() => {
      hook.result.current.edit({ name: 'Foyer' });
    });
    const state = leaveStateOf(hook.result.current);
    expect(state.released()).toBe(false);
    hook.result.current.release();
    // Read when the navigation starts, with no render in between.
    expect(state.released()).toBe(true);
  });

  it('takes the name for the leave question from the draft when the object has none yet', async () => {
    const hook = await mount({ name: (draft) => (draft.name === '' ? null : draft.name) });
    await hook.act(() => {
      hook.result.current.edit({ name: 'Typed name' });
    });
    expect(leaveStateOf(hook.result.current).name).toBe('Typed name');
  });
});

describe('useDraftSave: the page has gone', () => {
  it('drops the answer of a save that was pending when the page was left', async () => {
    const hook = await mount();
    await hook.act(() => {
      hook.result.current.edit({ name: 'Foyer' });
    });
    await hook.act(() => {
      hook.result.current.submit('Foyer');
    });
    const late = out();
    await hook.unmount();
    late.answer({ ...LOBBY, name: 'Foyer', updatedAt: 2 });
    await settle();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('still tells the rest of the app that the server changed (onSavedAnywhere)', async () => {
    const anywhere = vi.fn<(answer: Screen, sent: Sent) => void>();
    const hook = await mount({ onSavedAnywhere: anywhere });
    await hook.act(() => {
      hook.result.current.edit({ name: 'Foyer' });
    });
    await hook.act(() => {
      hook.result.current.submit('Foyer');
    });
    const late = out();
    await hook.unmount();
    const answer = { ...LOBBY, name: 'Foyer', updatedAt: 2 };
    late.answer(answer);
    await settle();
    expect(anywhere).toHaveBeenCalledExactlyOnceWith(answer, late.sent);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('calls the onSavedAnywhere of the save that was sent, not that of the next subject', async () => {
    const first = vi.fn<(answer: Screen, sent: Sent) => void>();
    const second = vi.fn<(answer: Screen, sent: Sent) => void>();
    const hook = await mount({ subject: 'screen-1', onSavedAnywhere: first });
    await hook.act(() => {
      hook.result.current.edit({ name: 'Foyer' });
    });
    await hook.act(() => {
      hook.result.current.submit('Foyer');
    });
    const late = out();
    await hook.rerender({ subject: 'screen-2', onSavedAnywhere: second });
    const answer = { ...LOBBY, name: 'Foyer', updatedAt: 2 };
    await hook.act(async () => {
      late.answer(answer);
      await settle();
    });
    expect(first).toHaveBeenCalledExactlyOnceWith(answer, late.sent);
    expect(second).not.toHaveBeenCalled();
  });

  it('settles the save when onSavedAnywhere throws, and still reports the throw', async () => {
    const thrown = new Error('push plan refresh broke');
    const reported: unknown[] = [];
    // A listener of its own takes the rejection from the test runner, which would fail the test.
    const onRejection = (event: PromiseRejectionEvent) => {
      reported.push(event.reason);
      event.preventDefault();
    };
    window.addEventListener('unhandledrejection', onRejection);
    try {
      const hook = await mount({
        onSavedAnywhere: () => {
          throw thrown;
        },
      });
      await hook.act(() => {
        hook.result.current.edit({ name: 'Foyer' });
      });
      await hook.act(() => {
        hook.result.current.submit('Foyer');
      });
      const answer = { ...LOBBY, name: 'Foyer', updatedAt: 2 };
      await hook.act(async () => {
        out().answer(answer);
        await settle();
      });
      await hook.rerender(undefined);
      expect(hook.result.current).toMatchObject({ pending: false, locked: false, dirty: false });
      expect(leaveStateOf(hook.result.current).blocks).toBe(false);
      expect(onSaved).toHaveBeenCalledOnce();
      await vi.waitFor(() => {
        expect(reported).toEqual([thrown]);
      });
    } finally {
      window.removeEventListener('unhandledrejection', onRejection);
    }
  });

  it('drops a late failure too', async () => {
    const hook = await mount();
    await hook.act(() => {
      hook.result.current.edit({ name: 'Foyer' });
    });
    await hook.act(() => {
      hook.result.current.submit('Foyer');
    });
    const late = out();
    await hook.unmount();
    late.fail(new Error('refused'));
    await settle();
    expect(onFailed).not.toHaveBeenCalled();
  });
});

describe('useDraftSave: called by the page, not inside it (FCX-03)', () => {
  it('refuses to run below an EditorPage, where a tab or a step would lose it', async () => {
    function Tab() {
      useDraftSave({
        name: null,
        saved: LOBBY,
        draftOf,
        isDirty,
        save: () => Promise.resolve(LOBBY),
        reread: () => undefined,
        onSaved: () => undefined,
      });
      return null;
    }
    // React reports the thrown error on the console; expected here.
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(
      render(
        <InsideEditorPage value>
          <Tab />
        </InsideEditorPage>,
      ),
    ).rejects.toThrow(
      /useDraftSave was called inside an <EditorPage>\. Call it in the component that renders the <EditorPage>/,
    );
    quiet.mockRestore();
  });
});
