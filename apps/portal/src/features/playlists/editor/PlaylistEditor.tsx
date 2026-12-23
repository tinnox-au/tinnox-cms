import type {
  MediaDto,
  PlaylistInput,
  WayfindingAppDto,
  WebPageDto,
  PlaylistDto,
} from '@tinnox/contracts';
import { useCallback, useMemo, useRef, useState } from 'react';
import { api } from '../../../api/index.ts';
import { useDraftSave, type Submitted } from '../../../hooks/useDraftSave.ts';
import { useLoad } from '../../../hooks/useLoad.ts';
import { laterOf, useReread } from '../../../hooks/useReread.ts';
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
  SHUFFLED_DOCUMENT_MESSAGE,
  carryItemKeys,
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
import { touchWithWebNote } from '../../../lib/wayfindingApps.ts';
import { documentWords } from '../../../lib/writeFailure.ts';
import {
  Banner,
  Button,
  ConfirmDialog,
  Icon,
  Truncate,
  useToast,
  WriteErrorNotice,
} from '../../../ui/index.ts';
import { ReadOnlyNote } from '../../shared/ReadOnlyNote.tsx';
import { usePush } from '../../push/PushContext.tsx';
import { DetailsCard } from './DetailsCard.tsx';
import type { DragSource } from './dragSource.ts';
import { LibraryCard } from './LibraryCard.tsx';
import { ProblemSummary } from './ProblemSummary.tsx';
import { PushCard, usePushCardAssign } from './PushCard.tsx';
import { SequenceCard } from './SequenceCard.tsx';
import './playlistEditor.css';

export const PLAYLIST_EDITOR_BACK = { to: '/playlists', label: 'All playlists' } as const;

interface Announcement {
  readonly text: string;
  /** Changes with every message, so the same words twice are read twice. */
  readonly seq: number;
}

/** One save of the editor: the draft as typed, the playlist it was edited from, the body sent. */
type SentPlaylist = Submitted<PlaylistDto, EditorDraft, PlaylistInput>;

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
  const { limits, features } = useSession();
  // Web pages are offered only while the organisation's switch is on (CMS-18 section 4.2).
  const webPagesOn = features.webPages;
  // Maps likewise only while the organisation's wayfinding is switched on (W16); a held one stays.
  const wayfindingOn = features.wayfinding;
  // Directories likewise only while their switch is on (CMS-142); a held one stays in the list.
  const directoryOn = features.directory;
  const toast = useToast();
  const push = usePush();
  const readOnly = !useCanAtMount('content.write');

  const [saved, setSaved] = useState(initial);
  const reread = useReread(
    useCallback((signal: AbortSignal) => api.getPlaylist(initial.id, signal), [initial.id]),
    useCallback((fresh: PlaylistDto) => {
      setSaved((held) => laterOf(held, fresh));
    }, []),
  );
  // Errors are shown from the first attempt to save, and follow the draft from then on.
  const [attempted, setAttempted] = useState(false);
  // The draft, its save and the leave protection (the M0 safeguards: leaving the page inside
  // the portal asks first, and so does the browser). While a save is on its way nothing changes
  // the draft, so its answer settles exactly what was sent.
  const form = useDraftSave({
    name: saved.name,
    saved,
    draftOf: editorDraftFromPlaylist,
    isDirty: editorIsDirty,
    readOnly,
    save: ({ editedFrom, value }: SentPlaylist) => api.replacePlaylist(editedFrom, value),
    // The tiles keep their keys, so the filmstrip is not built again.
    draftAfterSave: (playlist, sent) =>
      carryItemKeys(editorDraftFromPlaylist(playlist), sent.draft),
    // What is waiting to be pushed may have changed, also when the page was left meanwhile.
    onSavedAnywhere: push.refresh,
    onSaved: (playlist) => {
      setSaved(playlist);
      setAttempted(false);
      toast.success('Playlist saved', {
        detail: 'Nothing changes on a screen until you push.',
      });
    },
    reread,
  });
  const { draft, dirty } = form;
  const saving = form.pending;
  // The push card's "Assign to screens", kept here: the card is inside the page (FCX-03).
  const assign = usePushCardAssign(saved);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [announcement, setAnnouncement] = useState<Announcement>({ text: '', seq: 0 });
  const dragSource = useRef<DragSource | null>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);

  const loadMedia = useCallback((signal: AbortSignal) => api.listMedia(signal), []);
  const media = useLoad(loadMedia);
  const mediaById = useMemo(
    () =>
      new Map<string, MediaDto>(
        media.state.status === 'ready' ? media.state.data.items.map((item) => [item.id, item]) : [],
      ),
    [media.state],
  );
  const loadApps = useCallback(
    async (signal: AbortSignal) => {
      const list = await api.listApps(signal);
      return directoryOn ? list : list.filter((one) => one.content.type !== 'directory');
    },
    [directoryOn],
  );
  const apps = useLoad(loadApps);
  const loadWebPages = useCallback(
    (signal: AbortSignal) =>
      webPagesOn ? api.listWebPages(signal) : Promise.resolve<WebPageDto[]>([]),
    [webPagesOn],
  );
  const webPages = useLoad(loadWebPages);
  const loadMaps = useCallback(
    (signal: AbortSignal) =>
      wayfindingOn ? api.listWayfindingApps(signal) : Promise.resolve<WayfindingAppDto[]>([]),
    [wayfindingOn],
  );
  const maps = useLoad(loadMaps);

  const validation = useMemo(() => validateEditorDraft(draft, limits), [draft, limits]);
  const errors = attempted && !validation.ok ? validation.errors : NO_EDITOR_ERRORS;
  const touchWithWeb = touchWithWebNote(
    'playlist',
    draft.items.map((item) => ({
      holdsWebPage: item.source === 'web',
      holdsTouchMap: item.source === 'wayfinding' && item.wayfindingApp.touch !== null,
    })),
  );
  const problems = useMemo(() => listProblems(draft, errors), [draft, errors]);

  const announce = useCallback((text: string) => {
    setAnnouncement((previous) => ({ text, seq: previous.seq + 1 }));
  }, []);

  /** Takes a change of the draft. False while a save is on its way, or for a role that may not. */
  const change = (next: EditorDraft): boolean => {
    if (form.edit(next)) return true;
    if (form.pending)
      announce('The draft is being saved. Make this change once it has been saved.');
    return false;
  };

  const nameOf = (item: DraftItem) => itemName(withCurrentMedia(item, mediaById));

  /** Adds a library item at the end, or at a drop position. Returns where it went, or null. */
  const add = (entry: LibraryEntry, slot?: number): number | null => {
    const result = addEntry(draft, entry, crypto.randomUUID(), limits, slot);
    if (!result.ok) {
      announce(
        result.reason === 'full'
          ? capacityMessage(limits)
          : result.reason === 'shuffled'
            ? SHUFFLED_DOCUMENT_MESSAGE
            : 'Only ready media can be added.',
      );
      return null;
    }
    if (!change(result.draft)) return null;
    announce(addedAnnouncement(entryName(entry), result.index + 1));
    return result.index;
  };

  const move = (index: number, delta: number) => {
    const item = draft.items[index];
    const next = moveItem(draft, index, delta);
    if (item === undefined || next === draft) return;
    if (!change({ ...draft, ...next })) return;
    announce(movedAnnouncement(nameOf(item), index + delta + 1, draft.items.length));
  };

  const moveToSlot = (fromIndex: number, slot: number) => {
    const item = draft.items[fromIndex];
    const next = moveItemToSlot(draft, fromIndex, slot);
    if (item === undefined || next === draft) return;
    if (!change(next)) return;
    const position = next.items.findIndex((candidate) => candidate.key === item.key) + 1;
    announce(movedAnnouncement(nameOf(item), position, next.items.length));
  };

  const remove = (key: string) => {
    const index = draft.items.findIndex((item) => item.key === key);
    const item = draft.items[index];
    if (item === undefined) return;
    if (!change({ ...draft, ...removeItem(draft, key) })) return;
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
    form.submit(validation.value);
  };

  const discard = () => {
    setConfirmDiscard(false);
    if (form.failure?.kind === 'stale') {
      // After a 409 stale the playlist as last saved here is known to be out of date, and every
      // save of a draft edited from it is refused: discarding loads the current version instead
      // (FE-4 of the group E review). The draft goes once that read has answered; a read that
      // fails leaves it and the notice, with its "Load the current version".
      if (!form.reloadCurrent()) return;
      setAttempted(false);
      announce('Loading the current version. Your changes are discarded once it has loaded.');
      return;
    }
    // The tiles that stay keep their keys.
    const asSaved = carryItemKeys(editorDraftFromPlaylist(saved), draft);
    if (!form.discard()) return;
    form.edit(asSaved);
    setAttempted(false);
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
      drafts={[form, assign]}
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
            <Truncate role="status" className="tx-playlist-editor-state__text">
              {dirty ? 'Unsaved changes' : 'Saved'}
            </Truncate>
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
              {/* A phone shows the first word; the whole name stays for assistive technology. */}
              Discard <span className="tx-visually-hidden-phone">changes</span>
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
              Save <span className="tx-visually-hidden-phone">draft</span>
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
        <WriteErrorNotice
          failure={form.failure}
          {...documentWords('The draft was not saved', 'playlist')}
          onRetry={save}
          onReload={form.reloadCurrent}
          onDismiss={form.dismissFailure}
        />

        {touchWithWeb !== null && (
          <div data-testid="playlist-touch-web">
            <Banner tone="warn" live="polite">
              {touchWithWeb}
            </Banner>
          </div>
        )}

        {/* The sequence is the work of the page: it takes the wide column with the library
            under it, and the details and the screens beside them (restyle mockup
            Playlist.dc.html). Below 1100 px the four stack in this order, so on a phone the
            library sits right under the sequence it adds to. */}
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
            locked={form.locked}
          />
          {!readOnly && (
            <LibraryCard
              media={media}
              apps={apps}
              webPages={webPagesOn ? webPages : null}
              maps={wayfindingOn ? maps : null}
              draft={draft}
              limits={limits}
              dragSource={dragSource}
              onAdd={add}
              locked={form.locked}
            />
          )}
          <div className="tx-playlist-editor__side">
            <DetailsCard
              draft={draft}
              saved={saved}
              errors={errors}
              nameRef={nameRef}
              descriptionRef={descriptionRef}
              onChange={change}
              readOnly={readOnly}
              locked={form.locked}
            />
            <PushCard playlist={saved} dirty={dirty} assign={assign} />
          </div>
        </div>
      </div>

      <DiscardChangesDialog
        open={confirmDiscard}
        savedName={saved.name}
        stale={form.failure?.kind === 'stale'}
        onConfirm={discard}
        onCancel={() => {
          setConfirmDiscard(false);
        }}
      />
    </EditorPage>
  );
}

/**
 * "Discard your changes?": the editor goes back to the playlist as last saved. After a 409 stale
 * (`stale`) that version is out of date, so discarding loads the current one, and the dialog says
 * so.
 */
export function DiscardChangesDialog({
  open,
  savedName,
  stale = false,
  onConfirm,
  onCancel,
}: {
  readonly open: boolean;
  /** The playlist's name as last saved. */
  readonly savedName: string;
  /** The last save was refused as stale: discarding loads the current version. */
  readonly stale?: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  return (
    <ConfirmDialog
      open={open}
      returnFocus="opener"
      title={stale ? 'Discard your changes and load the current version?' : 'Discard your changes?'}
      confirmLabel={stale ? 'Discard and load it' : 'Discard changes'}
      tone="danger"
      testId="playlist-editor-discard-dialog"
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      {stale ? (
        <p>
          <strong>{savedName}</strong> was saved after the version you are editing. The name,
          description, playback settings and sequence are replaced by what is saved now. This cannot
          be undone.
        </p>
      ) : (
        <p>
          The name, description, playback settings and sequence go back to how{' '}
          <strong>{savedName}</strong> was last saved. This cannot be undone.
        </p>
      )}
    </ConfirmDialog>
  );
}
