import type { MediaDto, PlaylistDto } from '@tinnox/contracts';
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../../api/index.ts';
import { useLoad } from '../../../hooks/useLoad.ts';
import {
  itemName,
  moveItem,
  removeItem,
  updateItem,
  type DraftItem,
  type ItemChange,
} from '../../../lib/playlistDraft.ts';
import {
  addedAnnouncement,
  addEntry,
  capacityMessage,
  carryItemKeys,
  draftAfterSave,
  editorDraftFromPlaylist,
  entryName,
  withCurrentMedia,
  editorIsDirty,
  listProblems,
  movedAnnouncement,
  moveItemToSlot,
  NO_EDITOR_ERRORS,
  removedAnnouncement,
  validateEditorDraft,
  type EditorDraft,
  type LibraryEntry,
  type ProblemTarget,
} from '../../../lib/playlistEditor.ts';
import { useCanAtMount, useSession } from '../../../session/AuthenticatedSession.tsx';
import { EditorPage } from '../../../shell/EditorPage.tsx';
import { CircleCheck, Save } from '../../../ui/icons.ts';
import { Button, ConfirmDialog, ErrorNotice, Icon, useToast } from '../../../ui/index.ts';
import { ReadOnlyNote } from '../../shared/ReadOnlyNote.tsx';
import { useLeaveGuard } from '../../shared/useLeaveGuard.tsx';
import { usePush } from '../../push/PushContext.tsx';
import { DetailsCard } from './DetailsCard.tsx';
import type { DragSource } from './dragSource.ts';
import { LibraryCard } from './LibraryCard.tsx';
import { ProblemSummary } from './ProblemSummary.tsx';
import { PushCard } from './PushCard.tsx';
import { SequenceCard } from './SequenceCard.tsx';
import './playlistEditor.css';

export const PLAYLIST_EDITOR_BACK = { to: '/playlists', label: 'All playlists' } as const;

interface Announcement {
  readonly text: string;
  /** Changes with every message, so the same words twice are read twice. */
  readonly seq: number;
}

export interface PlaylistEditorProps {
  readonly initial: PlaylistDto;
}

/**
 * The editor of one playlist. The draft lives here until "Save draft" replaces the stored
 * playlist with it (`PUT /api/playlists/:id`, the whole item list); nothing reaches a screen
 * until it is pushed. Without `content.write` (decided when the page opens) it is read-only:
 * no header actions, no library, nothing to drag, move, remove or change.
 */
export function PlaylistEditor({ initial }: PlaylistEditorProps) {
  const { limits } = useSession();
  const toast = useToast();
  const push = usePush();
  const readOnly = !useCanAtMount('content.write');

  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState<EditorDraft>(() => editorDraftFromPlaylist(initial));
  // Errors are shown from the first attempt to save, and follow the draft from then on.
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<unknown>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [announcement, setAnnouncement] = useState<Announcement>({ text: '', seq: 0 });
  const dragSource = useRef<DragSource | null>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  // The draft as last committed, read when a save is answered (its closure holds an older one).
  const draftRef = useRef(draft);
  useLayoutEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  const loadMedia = useCallback((signal: AbortSignal) => api.listMedia(signal), []);
  const media = useLoad(loadMedia);
  const mediaById = useMemo(
    () =>
      new Map<string, MediaDto>(
        media.state.status === 'ready' ? media.state.data.items.map((item) => [item.id, item]) : [],
      ),
    [media.state],
  );
  const loadApps = useCallback((signal: AbortSignal) => api.listApps(signal), []);
  const apps = useLoad(loadApps);

  const dirty = editorIsDirty(draft, saved);
  const validation = useMemo(() => validateEditorDraft(draft, limits), [draft, limits]);
  const errors = attempted && !validation.ok ? validation.errors : NO_EDITOR_ERRORS;
  const problems = useMemo(() => listProblems(draft, errors), [draft, errors]);

  // The M0 safeguards: leaving the page inside the portal asks first, and so does the browser.
  const leaveGuard = useLeaveGuard(dirty && !readOnly, saved.name);

  const announce = useCallback((text: string) => {
    setAnnouncement((previous) => ({ text, seq: previous.seq + 1 }));
  }, []);

  const change = (next: EditorDraft) => {
    if (readOnly) return;
    setDraft(next);
  };

  const nameOf = (item: DraftItem) => itemName(withCurrentMedia(item, mediaById));

  /** Adds a library item at the end, or at a drop position. Returns where it went, or null. */
  const add = (entry: LibraryEntry, slot?: number): number | null => {
    const result = addEntry(draft, entry, crypto.randomUUID(), limits, slot);
    if (!result.ok) {
      announce(
        result.reason === 'full' ? capacityMessage(limits) : 'Only ready media can be added.',
      );
      return null;
    }
    change(result.draft);
    announce(addedAnnouncement(entryName(entry), result.index + 1));
    return result.index;
  };

  const move = (index: number, delta: number) => {
    const item = draft.items[index];
    const next = moveItem(draft, index, delta);
    if (item === undefined || next === draft) return;
    change({ ...draft, ...next });
    announce(movedAnnouncement(nameOf(item), index + delta + 1, draft.items.length));
  };

  const moveToSlot = (fromIndex: number, slot: number) => {
    const item = draft.items[fromIndex];
    const next = moveItemToSlot(draft, fromIndex, slot);
    if (item === undefined || next === draft) return;
    change(next);
    const position = next.items.findIndex((candidate) => candidate.key === item.key) + 1;
    announce(movedAnnouncement(nameOf(item), position, next.items.length));
  };

  const remove = (key: string) => {
    const index = draft.items.findIndex((item) => item.key === key);
    const item = draft.items[index];
    if (item === undefined) return;
    change({ ...draft, ...removeItem(draft, key) });
    announce(removedAnnouncement(nameOf(item), index + 1));
  };

  const changeItem = (key: string, itemChange: ItemChange) => {
    change({ ...draft, ...updateItem(draft, key, itemChange) });
  };

  const save = () => {
    if (readOnly || saving) return;
    setAttempted(true);
    if (!validation.ok) {
      // Let the summary render, then take the reader to it.
      window.requestAnimationFrame(() => {
        summaryRef.current?.focus();
      });
      return;
    }
    setSaving(true);
    setSaveError(null);
    const sentFrom = draft;
    api
      .replacePlaylist(saved.id, validation.value)
      .then((playlist) => {
        // The editor stays open during the save; what was typed meanwhile is kept, unsaved.
        const after = draftAfterSave(draftRef.current, sentFrom, playlist);
        setSaved(playlist);
        if (after.settled) {
          setDraft(after.draft);
          setAttempted(false);
        }
        toast.success('Playlist saved', {
          detail: 'Nothing changes on a screen until you push.',
        });
        // What is waiting to be pushed may have changed.
        push.refresh();
      })
      .catch((error: unknown) => {
        setSaveError(error);
      })
      .finally(() => {
        setSaving(false);
      });
  };

  const discard = () => {
    setDraft(carryItemKeys(editorDraftFromPlaylist(saved), draft));
    setAttempted(false);
    setSaveError(null);
    setConfirmDiscard(false);
    announce('Changes discarded. The playlist is as it was last saved.');
  };

  const goTo = (target: ProblemTarget | null) => {
    if (target === null) return;
    const element =
      target.kind === 'name'
        ? nameRef.current
        : target.kind === 'description'
          ? descriptionRef.current
          : document.querySelector<HTMLElement>(
              `[data-item-key="${CSS.escape(target.key)}"] [role="spinbutton"]`,
            );
    if (element === null) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    element.scrollIntoView({
      block: 'center',
      inline: 'center',
      behavior: reduce ? 'auto' : 'smooth',
    });
    element.focus({ preventScroll: true });
  };

  const title = draft.name.trim() === '' ? saved.name : draft.name.trim();

  return (
    <EditorPage
      title={title}
      back={PLAYLIST_EDITOR_BACK}
      status={
        readOnly ? undefined : (
          <span
            className="tx-playlist-editor-state"
            data-state={dirty ? 'unsaved' : 'saved'}
            data-testid="playlist-editor-save-state"
          >
            {dirty ? (
              <span className="tx-playlist-editor-state__dot" aria-hidden="true" />
            ) : (
              <Icon icon={CircleCheck} size={16} />
            )}
            <span role="status" className="tx-playlist-editor-state__text">
              {dirty ? 'Unsaved changes' : 'Saved'}
            </span>
          </span>
        )
      }
      actions={
        readOnly ? undefined : (
          <>
            <Button
              variant="ghost"
              aria-disabled={!dirty || saving || undefined}
              onClick={() => {
                if (dirty && !saving) setConfirmDiscard(true);
              }}
              className="tx-playlist-editor__discard"
              data-testid="playlist-editor-discard"
            >
              Discard changes
            </Button>
            <Button
              variant="primary"
              icon={Save}
              busy={saving}
              aria-disabled={!dirty || undefined}
              onClick={() => {
                if (dirty) save();
              }}
              className="tx-playlist-editor__save"
              data-testid="playlist-editor-save"
            >
              Save draft
            </Button>
          </>
        )
      }
    >
      <div className="tx-playlist-editor" data-testid="playlist-editor">
        {readOnly && <ReadOnlyNote>You can view this playlist. Editors make changes.</ReadOnlyNote>}
        <p
          className="tx-visually-hidden"
          aria-live="polite"
          data-testid="playlist-editor-announcer"
        >
          <span key={announcement.seq}>{announcement.text}</span>
        </p>

        {problems.length > 0 && (
          <ProblemSummary
            ref={summaryRef}
            problems={problems}
            invalidDurations={Object.keys(errors.items).length}
            onGoTo={goTo}
          />
        )}
        {saveError !== null && (
          <ErrorNotice
            error={saveError}
            title="The draft was not saved"
            onRetry={save}
            onDismiss={() => {
              setSaveError(null);
            }}
          />
        )}

        {/* The sequence is the work of the page: it takes the wide column, with the details
            and the screens beside it (restyle mockup Playlist.dc.html). Below 1100 px the
            three stack in this order. */}
        <div className="tx-playlist-editor__layout">
          <SequenceCard
            draft={draft}
            errors={errors}
            limits={limits}
            mediaById={mediaById}
            dragSource={dragSource}
            onAdd={add}
            onMove={move}
            onMoveToSlot={moveToSlot}
            onRemove={remove}
            onChangeItem={changeItem}
            onAnnounce={announce}
            readOnly={readOnly}
          />
          <div className="tx-playlist-editor__side">
            <DetailsCard
              draft={draft}
              saved={saved}
              errors={errors}
              nameRef={nameRef}
              descriptionRef={descriptionRef}
              onChange={change}
              readOnly={readOnly}
            />
            <PushCard playlist={saved} dirty={dirty} />
          </div>
        </div>

        {!readOnly && (
          <LibraryCard
            media={media}
            apps={apps}
            draft={draft}
            limits={limits}
            dragSource={dragSource}
            onAdd={add}
          />
        )}
      </div>

      <DiscardChangesDialog
        open={confirmDiscard}
        savedName={saved.name}
        onConfirm={discard}
        onCancel={() => {
          setConfirmDiscard(false);
        }}
      />

      {leaveGuard.dialog}
    </EditorPage>
  );
}

/** "Discard your changes?": the editor goes back to the playlist as last saved. */
export function DiscardChangesDialog({
  open,
  savedName,
  onConfirm,
  onCancel,
}: {
  readonly open: boolean;
  /** The playlist's name as last saved. */
  readonly savedName: string;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  return (
    <ConfirmDialog
      open={open}
      returnFocus="opener"
      title="Discard your changes?"
      confirmLabel="Discard changes"
      tone="danger"
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      <p>
        The name, description, playback settings and sequence go back to how{' '}
        <strong>{savedName}</strong> was last saved. This cannot be undone.
      </p>
    </ConfirmDialog>
  );
}
