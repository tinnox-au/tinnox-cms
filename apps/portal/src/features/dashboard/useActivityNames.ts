import type { AuditEventDto, DisplayDto, MemberNameDto } from '@tinnox/contracts';
import { useCallback, useMemo, useState } from 'react';
import { api } from '../../api/index.ts';
import { useLoad } from '../../hooks/useLoad.ts';
import {
  activityKindsToLoad,
  activityRefs,
  type ActivityNames,
  type ActivityRef,
  type ActivityObjectKind,
} from '../../lib/activity.ts';

/** The kinds whose names are read on demand; screens come from the dashboard's own list. */
type LoadedKind = Exclude<ActivityObjectKind, 'display'>;

type Names = ReadonlyMap<string, string>;
type Members = ReadonlyMap<string, MemberNameDto>;

function byId(items: readonly { readonly id: string; readonly name: string }[]): Names {
  return new Map(items.map((item) => [item.id.toLowerCase(), item.name]));
}

async function loadNames(kind: LoadedKind, signal: AbortSignal): Promise<Names> {
  switch (kind) {
    case 'playlist':
      return byId(await api.listPlaylists(signal));
    case 'media':
      return byId((await api.listMedia(signal)).items);
    case 'tag':
      return byId(await api.listTags(undefined, signal));
    case 'folder':
      return byId(await api.listFolders(signal));
    case 'schedule':
      return byId(await api.listSchedules(signal));
    case 'layout':
      return byId(await api.listLayouts(signal));
  }
}

/** The ids each kind's list was last read for; a new set starts a new read of that list. */
type Asked = { readonly [K in LoadedKind]?: ReadonlySet<string> };

/** The people's names, with the `generation` they were read for. */
interface MemberList {
  readonly generation: number;
  readonly map: Members;
}

/** The actor ids the member list was read for in a generation. */
interface AskedMembers {
  readonly generation: number;
  readonly ids: ReadonlySet<string>;
}

/**
 * One kind's names, read through useLoad once `ask` names ids to read it for, and again for
 * each new `ask`. The names read before stay while the next read is out, and when it fails.
 */
function useKindNames(kind: LoadedKind, ask: ReadonlySet<string> | undefined): Names | undefined {
  const load = useCallback(
    (signal: AbortSignal) =>
      ask === undefined ? Promise.resolve(undefined) : loadNames(kind, signal),
    [kind, ask],
  );
  const { state } = useLoad(load);
  return state.status === 'ready' ? state.data : undefined;
}

/**
 * The names of the objects that the recent events are about. An audit event names its
 * object by id only, so a list is read for each kind of object the events mention, and only
 * when an event names an object of that kind that is not known yet. An id that is still
 * missing after its list was read belongs to an object deleted since; it does not cause the
 * list to be read again until another unknown id turns up. A list that could not be read is
 * left out, so its objects are shown without a name rather than called deleted.
 *
 * The members name the people who acted. Their list is read once per `generation` (the page
 * load, then each Refresh, since people may have been named or renamed), and again within it
 * only when an event's actor is a person the list does not know yet. No person acted, no read.
 * The names on screen stay until the new list arrives. Until it is read, or when it could not
 * be read, a person is shown as "Person".
 *
 * Every list is read through useLoad (FCX-05): a read that a newer one replaced, or that was
 * still out when the page went away, never changes the names.
 */
export function useActivityNames(
  events: readonly AuditEventDto[] | null,
  displays: readonly DisplayDto[] | null,
  generation = 0,
): ActivityNames {
  const [asked, setAsked] = useState<Asked>({});
  const [askedMembers, setAskedMembers] = useState<AskedMembers | undefined>(undefined);

  const loaded: { readonly [K in LoadedKind]?: Names } = {
    playlist: useKindNames('playlist', asked.playlist),
    media: useKindNames('media', asked.media),
    tag: useKindNames('tag', asked.tag),
    folder: useKindNames('folder', asked.folder),
    schedule: useKindNames('schedule', asked.schedule),
    layout: useKindNames('layout', asked.layout),
  };

  const loadMembers = useCallback(
    async (signal: AbortSignal): Promise<MemberList | undefined> => {
      if (askedMembers === undefined) return undefined;
      const list = await api.listMemberNames(signal);
      return {
        generation: askedMembers.generation,
        map: new Map(list.map((item) => [item.id.toLowerCase(), item])),
      };
    },
    [askedMembers],
  );
  const memberState = useLoad(loadMembers).state;
  // Unknown stays unknown: people read "Person" (or the names read before the Refresh).
  const members = memberState.status === 'ready' ? memberState.data : undefined;

  const refs = useMemo(() => (events === null ? [] : activityRefs(events)), [events]);
  const actorIds = useMemo(() => {
    const ids = new Set<string>();
    for (const event of events ?? []) {
      if (event.actorType === 'operator' && event.actorId !== null) {
        ids.add(event.actorId.toLowerCase());
      }
    }
    return [...ids];
  }, [events]);

  // What to read next, decided while rendering (React's pattern for state derived from props):
  // a kind is read again only for an id that is unknown and was not asked for before.
  const nextAsked = askFor(refs, loaded, asked);
  if (nextAsked !== asked) setAsked(nextAsked);
  const nextMembers = askMembersFor(actorIds, members, askedMembers, generation);
  if (nextMembers !== askedMembers) setAskedMembers(nextMembers);

  const displayNames = useMemo(() => (displays === null ? undefined : byId(displays)), [displays]);
  const { playlist, media, tag, folder, schedule, layout } = loaded;
  const memberMap = members?.map;
  return useMemo<ActivityNames>(
    () => ({
      ...(playlist === undefined ? {} : { playlist }),
      ...(media === undefined ? {} : { media }),
      ...(tag === undefined ? {} : { tag }),
      ...(folder === undefined ? {} : { folder }),
      ...(schedule === undefined ? {} : { schedule }),
      ...(layout === undefined ? {} : { layout }),
      ...(displayNames === undefined ? {} : { display: displayNames }),
      ...(memberMap === undefined ? {} : { member: memberMap }),
    }),
    [playlist, media, tag, folder, schedule, layout, displayNames, memberMap],
  );
}

/** `asked` with each kind that has an unknown id not asked for yet; `asked` itself if none. */
function askFor(
  refs: readonly ActivityRef[],
  loaded: { readonly [K in LoadedKind]?: Names },
  asked: Asked,
): Asked {
  let next = asked;
  for (const kind of activityKindsToLoad(refs, loaded)) {
    // Screens come from the dashboard's own list.
    if (kind === 'display') continue;
    const wanted = refs.filter((ref) => ref.kind === kind).map((ref) => ref.id);
    const before = asked[kind];
    const unknown = wanted.filter((id) => loaded[kind]?.has(id) !== true);
    if (unknown.every((id) => before?.has(id) === true)) continue;
    next = { ...next, [kind]: new Set([...(before ?? []), ...wanted]) };
  }
  return next;
}

/** The actors to read the member list for, or `asked` itself when no read is due. */
function askMembersFor(
  actorIds: readonly string[],
  members: MemberList | undefined,
  asked: AskedMembers | undefined,
  generation: number,
): AskedMembers | undefined {
  if (members?.generation === generation && actorIds.every((id) => members.map.has(id))) {
    return asked;
  }
  const askedNow = asked?.generation === generation ? asked.ids : undefined;
  if (
    actorIds.length === 0 ||
    (askedNow !== undefined && actorIds.every((id) => askedNow.has(id)))
  ) {
    return asked;
  }
  return { generation, ids: new Set([...(askedNow ?? []), ...actorIds]) };
}
