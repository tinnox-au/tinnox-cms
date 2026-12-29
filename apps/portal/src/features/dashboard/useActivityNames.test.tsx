import type { AuditEventDto, MemberNameDto, PlaylistSummaryDto } from '@tinnox/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from 'vitest-browser-react';
import { heldReads, settle, type HeldReads } from '../../hooks/heldReads.test-support.ts';
import { useActivityNames } from './useActivityNames.ts';

const { listPlaylists, listMemberNames } = vi.hoisted(() => ({
  listPlaylists: vi.fn<(signal?: AbortSignal) => Promise<PlaylistSummaryDto[]>>(),
  listMemberNames: vi.fn<(signal?: AbortSignal) => Promise<MemberNameDto[]>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { listPlaylists, listMemberNames } }));

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PERSON = ID(9);

function edited(n: number): AuditEventDto {
  return {
    id: String(n),
    occurredAt: '2026-11-29T03:00:00.000Z',
    actorType: 'operator',
    actorId: PERSON,
    action: 'playlist.update',
    objectType: 'playlist',
    objectId: ID(n),
    result: 'success',
    detail: null,
  };
}

function playlists(...entries: [number, string][]): PlaylistSummaryDto[] {
  return entries.map(([n, name]) => ({
    id: ID(n),
    name,
    description: null,
    itemCount: 0,
    totalDurationMs: 0,
    kinds: [],
    previewMediaIds: [],
    previewFit: null,
    assignedDisplayCount: 0,
    createdAt: '2026-11-29T03:00:00.000Z',
    updatedAt: '2026-11-29T03:00:00.000Z',
  }));
}

function person(displayName: string): MemberNameDto[] {
  return [{ id: PERSON, displayName, removed: false, renamedAt: null }];
}

interface Props {
  readonly events: readonly AuditEventDto[];
  readonly generation: number;
}

let lists: HeldReads<PlaylistSummaryDto[]>;
let people: HeldReads<MemberNameDto[]>;

async function mount(first: Props) {
  lists = heldReads();
  people = heldReads();
  listPlaylists.mockImplementation((signal) => lists.read(signal));
  listMemberNames.mockImplementation((signal) => people.read(signal));
  const hook = await renderHook((props: Props | undefined) => {
    const { events, generation } = props ?? first;
    return useActivityNames(events, [], generation);
  });
  await hook.act(settle);
  return hook;
}

function only<T>(held: HeldReads<T>) {
  const live = held.live();
  expect(live).toHaveLength(1);
  const [call] = live;
  if (call === undefined) throw new Error('no read out');
  return call;
}

afterEach(async () => {
  await cleanup();
  listPlaylists.mockReset();
  listMemberNames.mockReset();
});

describe('useActivityNames: held reads (FCX-05, step 39)', () => {
  it('FCX-05: a list read that a newer one replaced never puts its names back', async () => {
    const hook = await mount({ events: [edited(1)], generation: 0 });
    const first = only(lists);
    // A new event names a playlist the first read was not asked for: the list is read again.
    await hook.rerender({ events: [edited(2), edited(1)], generation: 0 });
    await hook.act(settle);
    expect(first.cancelled()).toBe(true);
    await hook.act(async () => {
      only(lists).answer(playlists([1, 'Morning'], [2, 'Evening']));
      await settle();
    });
    await hook.act(async () => {
      first.answer(playlists([1, 'Morning (old)']));
      await settle();
    });
    expect(hook.result.current.playlist?.get(ID(1))).toBe('Morning');
    expect(hook.result.current.playlist?.get(ID(2))).toBe('Evening');
  });

  it("FCX-05: the people read before a Refresh never replace the Refresh's names", async () => {
    const hook = await mount({ events: [edited(1)], generation: 0 });
    const before = only(people);
    await hook.rerender({ events: [edited(1)], generation: 1 });
    await hook.act(settle);
    expect(before.cancelled()).toBe(true);
    await hook.act(async () => {
      only(people).answer(person('Alex Renamed'));
      await settle();
    });
    await hook.act(async () => {
      before.answer(person('Alex'));
      await settle();
    });
    expect(hook.result.current.member?.get(PERSON)?.displayName).toBe('Alex Renamed');
  });

  it('cancels the reads when the dashboard goes away, and their late answers change nothing', async () => {
    const hook = await mount({ events: [edited(1)], generation: 0 });
    const list = only(lists);
    const names = only(people);
    await hook.unmount();
    expect(list.cancelled()).toBe(true);
    expect(names.cancelled()).toBe(true);
    list.answer(playlists([1, 'Morning']));
    names.answer(person('Alex'));
    await settle();
    expect(hook.result.current.playlist).toBeUndefined();
    expect(hook.result.current.member).toBeUndefined();
  });
});

describe('useActivityNames: when a list is read (unchanged by step 39)', () => {
  it('reads a list again only for an unknown id it was not asked for, and keeps names on a failure', async () => {
    const hook = await mount({ events: [edited(1), edited(3)], generation: 0 });
    // Playlist 3 was deleted since: it is missing from the answer.
    await hook.act(async () => {
      only(lists).answer(playlists([1, 'Morning']));
      only(people).answer(person('Alex'));
      await settle();
    });
    const reads = lists.all().length;
    const peopleReads = people.all().length;
    await hook.rerender({ events: [edited(3), edited(1)], generation: 0 });
    await hook.act(settle);
    expect(lists.all()).toHaveLength(reads);

    // Another unknown id turns up: the list is read again; a failure keeps the names shown.
    await hook.rerender({ events: [edited(4), edited(3), edited(1)], generation: 0 });
    await hook.act(settle);
    const again = lists.all().at(-1);
    expect(lists.all().length).toBeGreaterThan(reads);
    await hook.act(async () => {
      again?.fail(new Error('read failed'));
      await settle();
    });
    expect(hook.result.current.playlist?.get(ID(1))).toBe('Morning');
    // The people were known already, and no Refresh came: they are not read again.
    expect(people.all()).toHaveLength(peopleReads);
  });
});
