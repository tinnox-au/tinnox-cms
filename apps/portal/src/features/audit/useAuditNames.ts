import type { MemberNameDto, TagScope } from '@tinnox/contracts';
import { useCallback, useMemo, useState } from 'react';
import { api } from '../../api/index.ts';
import { useLoad } from '../../hooks/useLoad.ts';
import type { AuditNames, AuditTargetKind } from '../../lib/auditView.ts';
import { mediaDisplayName } from '../../lib/mediaName.ts';
import { memberLabel } from '../../lib/users.ts';

interface Loaded {
  readonly names: ReadonlyMap<string, string>;
  readonly tagScopes?: ReadonlyMap<string, TagScope>;
  readonly members?: ReadonlyMap<string, MemberNameDto>;
}

/** Read for every page of events: it names the actors, and the people events are about. */
const ALWAYS: readonly AuditTargetKind[] = ['membership'];

async function loadKind(kind: AuditTargetKind, signal: AbortSignal): Promise<Loaded> {
  switch (kind) {
    case 'display': {
      const list = await api.listDisplays(signal);
      return { names: new Map(list.map((item) => [item.id.toLowerCase(), item.name])) };
    }
    case 'media': {
      const list = await api.listMedia(signal);
      return {
        names: new Map(list.items.map((item) => [item.id.toLowerCase(), mediaDisplayName(item)])),
      };
    }
    case 'playlist': {
      const list = await api.listPlaylists(signal);
      return { names: new Map(list.map((item) => [item.id.toLowerCase(), item.name])) };
    }
    case 'tag': {
      const list = await api.listTags(undefined, signal);
      return {
        names: new Map(list.map((item) => [item.id.toLowerCase(), item.name])),
        tagScopes: new Map(list.map((item) => [item.id.toLowerCase(), item.scope])),
      };
    }
    case 'folder': {
      const list = await api.listFolders(signal);
      return { names: new Map(list.map((item) => [item.id.toLowerCase(), item.name])) };
    }
    case 'app': {
      const list = await api.listApps(signal);
      return { names: new Map(list.map((item) => [item.id.toLowerCase(), item.name])) };
    }
    case 'schedule': {
      const list = await api.listSchedules(signal);
      return { names: new Map(list.map((item) => [item.id.toLowerCase(), item.name])) };
    }
    case 'layout': {
      const list = await api.listLayouts(signal);
      return { names: new Map(list.map((item) => [item.id.toLowerCase(), item.name])) };
    }
    case 'membership': {
      const list = await api.listMemberNames(signal);
      return {
        names: new Map(list.map((item) => [item.id.toLowerCase(), memberLabel(item)])),
        members: new Map(list.map((item) => [item.id.toLowerCase(), item])),
      };
    }
  }
}

/** The kinds asked for in a generation; each is read once per generation. */
interface Requested {
  readonly generation: number;
  readonly kinds: ReadonlySet<AuditTargetKind>;
}

/**
 * One kind's list, read through useLoad for the generation `ask` names, or not at all while it
 * is null. A list that could not be read is unknown (null), never the names of an earlier
 * generation; those stay only while the new read is out.
 */
function useKind(kind: AuditTargetKind, ask: number | null): Loaded | null {
  const load = useCallback(
    (signal: AbortSignal) => (ask === null ? Promise.resolve(null) : loadKind(kind, signal)),
    [kind, ask],
  );
  const { state } = useLoad(load);
  return state.status === 'ready' && state.refreshError === null ? state.data : null;
}

/**
 * The names of the objects the audit events point at. An event names its object by id only,
 * so each kind's list is read once, and only for the kinds the events on the page need. The
 * members are always read (once per page load and per Refresh): they name every actor. A
 * list that cannot be read stays unknown (null): the page then shows the id, never a guess.
 * `generation` reads the lists again (the page's Refresh), as objects may have been renamed
 * or deleted since; a list that failed is asked for again then.
 *
 * Every list is read through useLoad (FCX-05): a read from before a Refresh, or one still out
 * when the page went away, never changes the names.
 */
export function useAuditNames(kinds: readonly AuditTargetKind[], generation: number): AuditNames {
  const [requested, setRequested] = useState<Requested>({ generation, kinds: new Set() });

  // The kinds to read, decided while rendering (React's pattern for state derived from props).
  const next = requestFor([...ALWAYS, ...kinds], requested, generation);
  if (next !== requested) setRequested(next);
  const ask = (kind: AuditTargetKind) =>
    next.generation === generation && next.kinds.has(kind) ? generation : null;

  const display = useKind('display', ask('display'));
  const media = useKind('media', ask('media'));
  const playlist = useKind('playlist', ask('playlist'));
  const tag = useKind('tag', ask('tag'));
  const folder = useKind('folder', ask('folder'));
  const app = useKind('app', ask('app'));
  const schedule = useKind('schedule', ask('schedule'));
  const layout = useKind('layout', ask('layout'));
  const membership = useKind('membership', ask('membership'));

  return useMemo(
    () => ({
      display: display?.names ?? null,
      media: media?.names ?? null,
      playlist: playlist?.names ?? null,
      tag: tag?.names ?? null,
      folder: folder?.names ?? null,
      app: app?.names ?? null,
      schedule: schedule?.names ?? null,
      layout: layout?.names ?? null,
      tagScopes: tag?.tagScopes ?? null,
      member: membership?.members ?? null,
    }),
    [display, media, playlist, tag, folder, app, schedule, layout, membership],
  );
}

/** `requested` with the kinds of `wanted` it lacks for `generation`; `requested` if none. */
function requestFor(
  wanted: readonly AuditTargetKind[],
  requested: Requested,
  generation: number,
): Requested {
  const before = requested.generation === generation ? requested.kinds : new Set<AuditTargetKind>();
  if (requested.generation === generation && wanted.every((kind) => before.has(kind))) {
    return requested;
  }
  return { generation, kinds: new Set([...before, ...wanted]) };
}
