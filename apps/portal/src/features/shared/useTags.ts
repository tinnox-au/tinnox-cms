import type { TagColour, TagDto, TagScope } from '@tinnox/contracts';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useDraftSave, type DraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { useLoad } from '../../hooks/useLoad.ts';
import { sortTags, tagsById } from '../../lib/tagColours.ts';

/**
 * The tags of one scope as a page holds them. Call `useTags` once per page and hand the
 * result to every shared tag component on it, so they show one list.
 */
export interface TagsResource {
  readonly scope: TagScope;
  /** `error` only when the first load failed; a failed reload keeps the list (`refreshError`). */
  readonly status: 'loading' | 'error' | 'ready';
  /** Ordered by name. Empty until `status` is `ready`. */
  readonly tags: readonly TagDto[];
  readonly byId: ReadonlyMap<string, TagDto>;
  /** What the first load threw, while `status` is `error`; otherwise null. */
  readonly error: unknown;
  /** What a later reload threw; `tags` is then the last list that arrived. Otherwise null. */
  readonly refreshError: unknown;
  /** Fetches the list again, keeping the current one on screen meanwhile. */
  readonly reload: () => void;
  /**
   * Puts a tag the server has just created (by `useNewTag`) into `tags` from the next render,
   * then reads the list again: the server's list is the truth, the merge only spares the wait.
   */
  readonly added: (tag: TagDto) => void;
}

/** A tag to create, as its form passed it: the trimmed name and the chosen colour. */
export interface NewTag {
  readonly name: string;
  readonly colour: TagColour;
}

/**
 * A tag being created inside a picker (`TagChecklist`), from `useNewTag`. Its form keeps the
 * typed name itself, so nothing is stored here: `submit(tag)` sends it.
 */
export type NewTagForm = DraftSave<null, NewTag>;

export interface NewTagOptions {
  /** The tag was created: put it where the person was choosing (turn it on in the draft). */
  readonly onCreated: (tag: TagDto) => void;
  /** The role may not create tags in this scope: nothing is sent. */
  readonly readOnly?: boolean;
  /** For a dialog: its opening (`useOpening`), so an answer of an earlier opening is dropped. */
  readonly subject?: string;
}

const NO_TAGS: readonly TagDto[] = [];

/**
 * Loads the tags of `scope` (`media` or `display`) with the portal's `useLoad` pattern.
 * A dialog mounted closed can pass `wanted` as false to defer the first read until it opens.
 */
export function useTags(scope: TagScope, wanted = true): TagsResource {
  const load = useCallback(
    (signal: AbortSignal) =>
      wanted ? api.listTags(scope, signal) : new Promise<TagDto[]>(() => undefined),
    [scope, wanted],
  );
  const { state, reload, setData } = useLoad(load);
  const data = state.status === 'ready' ? state.data : null;

  // The newest list, for a create that finishes after the list was reloaded.
  const latest = useRef<readonly TagDto[] | null>(null);
  useEffect(() => {
    latest.current = data;
  }, [data]);

  const tags = useMemo(
    () => (data === null ? NO_TAGS : sortTags(data.filter((tag) => tag.scope === scope))),
    [data, scope],
  );
  const byId = useMemo(() => tagsById(tags), [tags]);

  const added = useCallback(
    (created: TagDto) => {
      const current = latest.current;
      if (current !== null) {
        const merged = [...current.filter((tag) => tag.id !== created.id), created];
        latest.current = merged;
        setData(merged);
      }
      // The server's list is the truth; the merge above only spares the wait for it.
      reload();
    },
    [reload, setData],
  );

  return {
    scope,
    status: state.status,
    tags,
    byId,
    error: state.status === 'error' ? state.error : null,
    refreshError: state.status === 'ready' ? state.refreshError : null,
    reload,
    added,
  };
}

// A new tag's form stores nothing: the name is typed into the picker's search.
const noDraft = (): null => null;
const neverUnsaved = () => false;

/**
 * Creates tags in the scope of `tags` from a picker (adoption plan step 41): the one place a
 * tag is created inside a choice, on `useDraftSave`, so the picker takes no input while the
 * create is on its way (FCX-03) and leaving asks until it has answered (FCX-04). Call it where
 * the created tag goes: in a dialog (`TagsDialog`), or in the component that renders the
 * `EditorPage` (the screen page, the media editor), which gives the result to `drafts`. Hand the
 * result to `TagChecklist` (or `TagPicker`) as `create`. The created tag is merged into `tags`
 * and given to `onCreated`; a name taken a moment ago (409 `conflict`) reads the list again.
 */
export function useNewTag(
  tags: TagsResource,
  { onCreated, readOnly, subject }: NewTagOptions,
): NewTagForm {
  const form = useDraftSave({
    name: null,
    saved: null,
    draftOf: noDraft,
    isDirty: neverUnsaved,
    // A typed name costs nothing to type again: leaving asks only while it is being created.
    guard: 'pending',
    readOnly,
    subject,
    save: ({ value }: Submitted<null, null, NewTag>) =>
      api.createTag({ scope: tags.scope, name: value.name, colour: value.colour }),
    onSaved: (created) => {
      tags.added(created);
      onCreated(created);
    },
    onFailed: (error) => {
      // Someone else may have taken the name: show the list as the server has it.
      if (isApiRequestError(error) && error.code === 'conflict') tags.reload();
    },
    // The tag may or may not exist now: the list says (TagChecklist shows the notice).
    reread: tags.reload,
  });
  return form;
}
