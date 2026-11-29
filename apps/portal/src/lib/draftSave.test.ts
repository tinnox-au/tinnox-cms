import { describe, expect, it } from 'vitest';
import { createDraftStore, type SaveTicket } from './draftSave.ts';

interface Draft {
  readonly name: string;
}

/** A store with `draft` in it and its save started. */
function saving(draft: Draft) {
  const store = createDraftStore<Draft>();
  store.set(draft);
  const ticket = store.begin();
  if (ticket === null) throw new Error('the first save did not start');
  return { store, ticket };
}

describe('the draft store: one save at a time', () => {
  it('starts as stored, with nothing pending and no failure', () => {
    expect(createDraftStore<Draft>().snapshot()).toEqual({
      draft: null,
      pending: false,
      error: undefined,
    });
  });

  it('is pending from begin until the answer, and starts no second save meanwhile', () => {
    const { store, ticket } = saving({ name: 'Lobby' });
    expect(store.snapshot().pending).toBe(true);
    expect(store.begin()).toBeNull();
    store.succeed(ticket, null);
    expect(store.snapshot().pending).toBe(false);
    expect(store.begin()).not.toBeNull();
  });

  it('refuses the answer of a save that was already answered', () => {
    const { store, ticket } = saving({ name: 'Lobby' });
    store.fail(ticket, new Error('refused'));
    expect(() => store.succeed(ticket, null)).toThrow('already answered');
  });

  it('tells its listeners of every change, until they leave', () => {
    const store = createDraftStore<Draft>();
    let calls = 0;
    const leave = store.subscribe(() => {
      calls += 1;
    });
    store.set({ name: 'Lobby' });
    store.discard();
    expect(calls).toBe(2);
    leave();
    store.set({ name: 'Foyer' });
    expect(calls).toBe(2);
  });
});

describe('the draft store: an answer settles only the draft that was sent (FCX-03)', () => {
  it('a success puts the form back to what is stored when nothing changed meanwhile', () => {
    const { store, ticket } = saving({ name: 'Lobby' });
    expect(store.succeed(ticket, null)).toBe('settled');
    expect(store.snapshot()).toEqual({ draft: null, pending: false, error: undefined });
  });

  it('a success shows the draft the caller gives, when it gives one', () => {
    const { store, ticket } = saving({ name: ' Lobby ' });
    const tidied = { name: 'Lobby' };
    expect(store.succeed(ticket, tidied)).toBe('settled');
    expect(store.snapshot().draft).toBe(tidied);
  });

  it('a success leaves a draft that changed while the save was on its way, still unsaved', () => {
    const { store, ticket } = saving({ name: 'Lobby 1' });
    // Nothing the hook offers does this while a save is pending; the store still holds the rule.
    const typedMeanwhile = { name: 'Lobby 2 typed during the save' };
    store.set(typedMeanwhile);
    expect(store.succeed(ticket, null)).toBe('kept');
    expect(store.snapshot()).toEqual({ draft: typedMeanwhile, pending: false, error: undefined });
  });

  it('keeps a draft changed meanwhile even when it equals what was sent in value', () => {
    const sent = { name: 'Lobby' };
    const { store, ticket } = saving(sent);
    const typedAndRestored = { ...sent };
    store.set(typedAndRestored);
    expect(store.succeed(ticket, null)).toBe('kept');
    expect(store.snapshot().draft).toBe(typedAndRestored);
  });

  it('keeps a draft that was discarded and typed again while the save was on its way', () => {
    const { store, ticket } = saving({ name: 'Lobby 1' });
    store.discard();
    const again = { name: 'Lobby 3' };
    store.set(again);
    expect(store.succeed(ticket, { name: 'from the answer' })).toBe('kept');
    expect(store.snapshot().draft).toBe(again);
  });

  it('settles the next save on its own draft', () => {
    const { store, ticket } = saving({ name: 'Lobby 1' });
    store.set({ name: 'Lobby 2' });
    store.succeed(ticket, null);
    const next: SaveTicket | null = store.begin();
    if (next === null) throw new Error('the second save did not start');
    expect(store.succeed(next, null)).toBe('settled');
    expect(store.snapshot().draft).toBeNull();
  });
});

describe('the draft store: a failed save (FCX-04)', () => {
  it('keeps the draft, with the failure beside it', () => {
    const draft = { name: 'Lobby' };
    const { store, ticket } = saving(draft);
    const refused = new Error('refused');
    store.fail(ticket, refused);
    expect(store.snapshot()).toEqual({ draft, pending: false, error: refused });
  });

  it('keeps a draft that changed while the failed save was on its way', () => {
    const { store, ticket } = saving({ name: 'Lobby 1' });
    const typedMeanwhile = { name: 'Lobby 2' };
    store.set(typedMeanwhile);
    store.fail(ticket, new Error('refused'));
    expect(store.snapshot().draft).toBe(typedMeanwhile);
  });

  it('drops the failure when the next save starts, on discard, and when it is dismissed', () => {
    const { store, ticket } = saving({ name: 'Lobby' });
    store.fail(ticket, new Error('refused'));
    store.dismissError();
    expect(store.snapshot().error).toBeUndefined();

    const second = store.begin();
    if (second === null) throw new Error('the second save did not start');
    store.fail(second, new Error('refused again'));
    store.discard();
    expect(store.snapshot()).toEqual({ draft: null, pending: false, error: undefined });

    store.set({ name: 'Foyer' });
    const third = store.begin();
    if (third === null) throw new Error('the third save did not start');
    store.fail(third, new Error('refused a third time'));
    expect(store.begin()).not.toBeNull();
    expect(store.snapshot().error).toBeUndefined();
  });
});
