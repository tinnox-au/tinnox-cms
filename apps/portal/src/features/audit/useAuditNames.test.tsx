import type { MemberNameDto, PlaylistSummaryDto } from '@tinnox/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from 'vitest-browser-react';
import { heldReads, settle, type HeldReads } from '../../hooks/heldReads.test-support.ts';
import type { AuditTargetKind } from '../../lib/auditView.ts';
import { useAuditNames } from './useAuditNames.ts';

const { listPlaylists, listMemberNames } = vi.hoisted(() => ({
  listPlaylists: vi.fn<(signal?: AbortSignal) => Promise<PlaylistSummaryDto[]>>(),
  listMemberNames: vi.fn<(signal?: AbortSignal) => Promise<MemberNameDto[]>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { listPlaylists, listMemberNames } }));

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PERSON = ID(9);
const T = '2026-11-29T03:00:00.000Z';

function playlist(n: number, name: string): PlaylistSummaryDto {
  return {
    id: ID(n),
    name,
    description: null,
    itemCount: 0,
    totalDurationMs: 0,
    kinds: [],
    previewMediaIds: [],
    previewFit: null,
    assignedDisplayCount: 0,
    createdAt: T,
    updatedAt: T,
  };
}

function person(displayName: string): MemberNameDto[] {
  return [{ id: PERSON, displayName, removed: false, renamedAt: null }];
}

interface Props {
  readonly kinds: readonly AuditTargetKind[];
  readonly generation: number;
}

const PLAYLISTS: readonly AuditTargetKind[] = ['playlist'];
const NONE: readonly AuditTargetKind[] = [];

let lists: HeldReads<PlaylistSummaryDto[]>;
let people: HeldReads<MemberNameDto[]>;

async function mount(first: Props) {
  lists = heldReads();
  people = heldReads();
  listPlaylists.mockImplementation((signal) => lists.read(signal));
  listMemberNames.mockImplementation((signal) => people.read(signal));
  const hook = await renderHook((props: Props | undefined) => {
    const { kinds, generation } = props ?? first;
    return useAuditNames(kinds, generation);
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

describe('useAuditNames: held reads (FCX-05, step 39)', () => {
  it('FCX-05: a list read before a Refresh never replaces the names the Refresh read', async () => {
    const hook = await mount({ kinds: PLAYLISTS, generation: 0 });
    const oldList = only(lists);
    const oldPeople = only(people);
    await hook.rerender({ kinds: PLAYLISTS, generation: 1 });
    await hook.act(settle);
    expect(oldList.cancelled()).toBe(true);
    expect(oldPeople.cancelled()).toBe(true);
    await hook.act(async () => {
      only(lists).answer([playlist(1, 'Evening')]);
      only(people).answer(person('Alex Renamed'));
      await settle();
    });
    await hook.act(async () => {
      oldList.answer([playlist(1, 'Morning')]);
      oldPeople.answer(person('Alex'));
      await settle();
    });
    expect(hook.result.current.playlist?.get(ID(1))).toBe('Evening');
    expect(hook.result.current.member?.get(PERSON)?.displayName).toBe('Alex Renamed');
  });

  it('cancels the reads when the page goes away, and their late answers change nothing', async () => {
    const hook = await mount({ kinds: PLAYLISTS, generation: 0 });
    const list = only(lists);
    const names = only(people);
    await hook.unmount();
    expect(list.cancelled()).toBe(true);
    expect(names.cancelled()).toBe(true);
    list.answer([playlist(1, 'Morning')]);
    names.answer(person('Alex'));
    await settle();
    expect(hook.result.current.playlist).toBeNull();
    expect(hook.result.current.member).toBeNull();
  });
});

describe('useAuditNames: when a list is read (unchanged by step 39)', () => {
  it('reads the members for every page and each kind once per generation', async () => {
    const hook = await mount({ kinds: NONE, generation: 0 });
    expect(listPlaylists).not.toHaveBeenCalled();
    await hook.act(async () => {
      only(people).answer(person('Alex'));
      await settle();
    });
    // More events name a playlist: its list is read; the members are not read again.
    const peopleReads = people.all().length;
    await hook.rerender({ kinds: PLAYLISTS, generation: 0 });
    await hook.act(async () => {
      only(lists).answer([playlist(1, 'Morning')]);
      await settle();
    });
    expect(people.all()).toHaveLength(peopleReads);
    expect(hook.result.current.playlist?.get(ID(1))).toBe('Morning');
    expect(hook.result.current.member?.get(PERSON)?.displayName).toBe('Alex');
  });

  it('shows the names read before a Refresh until it answers, and none for a list it could not read', async () => {
    const hook = await mount({ kinds: PLAYLISTS, generation: 0 });
    await hook.act(async () => {
      only(lists).answer([playlist(1, 'Morning')]);
      only(people).answer(person('Alex'));
      await settle();
    });
    await hook.rerender({ kinds: PLAYLISTS, generation: 1 });
    await hook.act(settle);
    expect(hook.result.current.playlist?.get(ID(1))).toBe('Morning');
    // The Refresh's own reads are the latest of each.
    await hook.act(async () => {
      lists.all().at(-1)?.fail(new Error('read failed'));
      people.all().at(-1)?.answer(person('Alex'));
      await settle();
    });
    // Unknown, never a guess: the page shows the id.
    expect(hook.result.current.playlist).toBeNull();
    expect(hook.result.current.member?.get(PERSON)?.displayName).toBe('Alex');
  });
});
