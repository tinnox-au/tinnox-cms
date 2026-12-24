import type { MediaDto } from '@tinnox/contracts';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { isApiRequestError } from '../../../api/client.ts';
import { api } from '../../../api/index.ts';
import { useDraftSave, type Submitted } from '../../../hooks/useDraftSave.ts';
import { useLoad } from '../../../hooks/useLoad.ts';
import {
  draftFromMedia,
  fieldErrorsFromApi,
  isDraftDirty,
  NO_MEDIA_DETAIL_ERRORS,
  validateMediaDraft,
  withoutError,
  type DurationLimits,
  type MediaDetailDraft,
  type MediaDetailErrors,
  type MediaDetailField,
} from '../../../lib/mediaDetailDraft.ts';
import { sendChanges } from '../../../lib/patchOf.ts';
import {
  headerStatusLabel,
  saveRefusalNeedsReload,
  staleListsAfterSave,
} from '../../../lib/mediaDetailState.ts';
import { useCan, useCanOnceGiven, useSession } from '../../../session/AuthenticatedSession.tsx';
import { EditorPage } from '../../../shell/EditorPage.tsx';
import { CircleCheck, CircleDashed, ListPlus } from '../../../ui/icons.ts';
import { Button, Icon, MenuItem, useToast } from '../../../ui/index.ts';
import { useFolders, useNewFolder, useNewTag, useTags } from '../../shared/index.ts';
import { ReadOnlyNote } from '../../shared/ReadOnlyNote.tsx';
import { MediaDetailForm } from './MediaDetailForm.tsx';
import { MediaDetailsCard } from './MediaDetailsCard.tsx';
import { SaveSplit } from './SaveSplit.tsx';
import { useAddToPlaylist } from './useAddToPlaylist.tsx';
import { usePush } from '../../push/PushContext.tsx';
import { useMediaDelete } from './useMediaDelete.tsx';
import './media-detail.css';

/** What Save hands one save: whether "Save and add to playlist" pressed it. */
interface MediaSave {
  /** Open "Add to playlist" once the save has gone through. */
  readonly thenAdd: boolean;
}

type SentMedia = Submitted<MediaDto, MediaDetailDraft, MediaSave>;

/**
 * The body of a save: the fields of the draft that differ from the version it was edited from
 * (validateMediaDraft, through patchOf: EAX-07, D24), null when none does. Not the item as the
 * page holds it now: a re-read after a lost answer can move it under the draft, and a field the
 * person did not touch would then go back over what someone else saved since. The check made
 * when Save was pressed was made against this same version (`form.editedFrom()`), so a draft it
 * refuses is an error of the portal.
 */
function patchSent({ draft, editedFrom }: SentMedia, limits: DurationLimits) {
  const checked = validateMediaDraft(draft, editedFrom, limits);
  if (!checked.ok) {
    throw new Error('The changes could not be checked. Reload the page and make them again.');
  }
  return checked.patch;
}

export interface MediaEditorProps {
  /** The item as last read or saved; ready. */
  readonly media: MediaDto;
  /** Replaces the page's copy of the item with the answer of a save. */
  readonly onSaved: (media: MediaDto) => void;
  /** Reads the item again, after a save whose answer was lost (SCR-11). */
  readonly onReread: () => void;
  /** A notice about the last refresh, from the page. */
  readonly notice?: ReactNode;
}

/**
 * The media details page for a ready file: the details card on the left, the settings form
 * on the right, Cancel and Save in the header (section 3.3). Save is split, offering "Save
 * and add to playlist", only while there is something to save; with no changes the item is
 * added from Used in. Cancel leaves for the library, and the leave guard asks first when the
 * draft has changes: like the playlist editor's Discard, nothing is thrown away unasked. The draft lives here; the pure
 * rules (what changed, what is sent, what is refused before sending) are in
 * `lib/mediaDetailDraft.ts`. The server stays the authority: its refusal is shown with the
 * error code, and at the field when it names one. Without `content.write` (decided when the
 * page opens) it is read-only: no header actions, every field locked, nothing submits; Delete
 * stays for a role that holds `media.delete`.
 */
export function MediaEditor({ media, onSaved, onReread, notice }: MediaEditorProps) {
  const { limits } = useSession();
  const toast = useToast();
  const push = usePush();
  const navigate = useNavigate();
  const tags = useTags('media');
  const folders = useFolders();
  const readOnly = !useCanOnceGiven('content.write');
  const canDelete = useCan('media.delete');

  const [errors, setErrors] = useState<MediaDetailErrors>(NO_MEDIA_DETAIL_ERRORS);
  const summaryRef = useRef<HTMLDivElement>(null);
  const isDirty = useCallback(
    (draft: MediaDetailDraft, stored: MediaDto) => isDraftDirty(draft, stored, limits),
    [limits],
  );

  const loadUsage = useCallback(
    (signal: AbortSignal) => api.getMediaUsage(media.id, signal),
    [media.id],
  );
  const usage = useLoad(loadUsage);
  const usageData = usage.state.status === 'ready' ? usage.state.data : null;

  // The draft, its save and the leave protection. The item is the page's: a newer copy from
  // the page shows through an untouched draft, and a draft with changes is compared with it to
  // tell whether there is anything to save; what is sent is compared with the version the draft
  // was edited from (patchSent). While the save is on its way nothing changes the draft, and
  // leaving asks until it has answered (FCX-03, FCX-04).
  const form = useDraftSave({
    name: media.name,
    saved: media,
    draftOf: draftFromMedia,
    isDirty,
    readOnly,
    save: (sent: SentMedia) =>
      sendChanges(
        patchSent(sent, limits),
        (patch) => api.patchMedia(sent.base.id, patch),
        sent.base,
      ),
    // A new availability window changes what a push would send, also when the page was left.
    onSavedAnywhere: (_saved, sent) => {
      if (patchSent(sent, limits)?.availableFrom !== undefined) push.refresh();
    },
    onSaved: (saved, sent) => {
      onSaved(saved);
      // Nothing sent (null) leaves both lists as they are.
      const stale = staleListsAfterSave(patchSent(sent, limits) ?? {});
      if (stale.tags) tags.reload();
      if (stale.folders) folders.reload();
      toast.success('Changes saved');
      if (sent.value.thenAdd) addition.open();
    },
    onFailed: (error, sent) => {
      if (!isApiRequestError(error)) return;
      const fieldErrors = fieldErrorsFromApi(error.details);
      if (Object.keys(fieldErrors).length > 0) setErrors(fieldErrors);
      if (saveRefusalNeedsReload(error, patchSent(sent, limits) ?? {})) {
        tags.reload();
        folders.reload();
      }
    },
    reread: onReread,
  });
  const { draft, dirty } = form;
  const saving = form.pending;
  // A tag or a folder created in the pickers joins the draft when it answers. Kept here with
  // the draft, so leaving asks while one is on its way (FCX-04).
  const newTag = useNewTag(tags, {
    readOnly,
    onCreated: (created) => {
      const current = form.draft;
      if (!current.tagIds.includes(created.id)) {
        form.edit({ ...current, tagIds: [...current.tagIds, created.id] });
      }
    },
  });
  const newFolder = useNewFolder(folders, {
    readOnly,
    onCreated: (created) => {
      form.edit({ ...form.draft, folderId: created.id });
    },
  });

  const remove = useMediaDelete({
    media,
    usage: usageData,
    onDeleted: form.release,
    onRefused: usage.reload,
  });
  const addition = useAddToPlaylist({
    media,
    limits,
    unsaved: dirty,
    onAdded: usage.reload,
    onReread: usage.reload,
  });

  const change = (field: MediaDetailField, next: MediaDetailDraft) => {
    // Refused while the save is on its way, and for a role that may not change media.
    if (!form.edit(next)) return;
    // The order message sits on Available until but is fixed from either side.
    setErrors((current) =>
      withoutError(
        withoutError(current, field),
        field === 'availableFrom' ? 'availableUntil' : field,
      ),
    );
  };

  const focusSummary = () => {
    // After the summary has rendered.
    window.requestAnimationFrame(() => {
      summaryRef.current?.focus();
    });
  };

  /**
   * Saves the draft. With `thenAdd` ("Save and add to playlist"), "Add to playlist" opens once
   * the item as saved matches the draft: at once when there is nothing to send.
   */
  const save = (thenAdd: boolean) => {
    if (readOnly || saving) return;
    // Nothing to send is decided against the item as stored now (`dirty`), as Save always did.
    if (!dirty) {
      setErrors(NO_MEDIA_DETAIL_ERRORS);
      if (thenAdd) addition.open();
      return;
    }
    // The checks look at the fields the person changed, against the version the draft was edited
    // from, which `save` is handed too: against the item as stored now, a field that moved under
    // the draft would count as changed and be refused (someone else shortened a long file name
    // the form still shows; BEH-1 of the group E review). A draft that differs from that version
    // in nothing is sent all the same: `save` then sends nothing and answers the item as stored,
    // which the form shows from then on.
    const result = validateMediaDraft(draft, form.editedFrom(), limits);
    if (!result.ok) {
      setErrors(result.errors);
      form.dismissFailure();
      focusSummary();
      return;
    }
    setErrors(NO_MEDIA_DETAIL_ERRORS);
    // The body is made in `save`, from the version the draft was edited from (patchSent).
    form.submit({ thenAdd });
  };

  return (
    <EditorPage
      drafts={[form, newTag, newFolder, addition.form]}
      title={media.name}
      back={{ to: '/media', label: 'All media' }}
      status={
        readOnly ? undefined : (
          <span className="tx-media-detail-status" data-state={dirty ? 'unsaved' : 'saved'}>
            <Icon icon={dirty ? CircleDashed : CircleCheck} size={16} />
            <span role="status" data-testid="media-detail-save-state" data-dirty={dirty}>
              {headerStatusLabel(dirty)}
            </span>
          </span>
        )
      }
      actions={
        readOnly ? undefined : (
          <>
            <Button
              variant="ghost"
              onClick={() => {
                void navigate('/media');
              }}
              data-testid="media-detail-cancel"
            >
              Cancel
            </Button>
            <SaveSplit
              busy={saving}
              unavailableReason={dirty ? null : 'There are no changes to save'}
              onSave={() => {
                save(false);
              }}
              menu={
                <MenuItem
                  icon={ListPlus}
                  onSelect={() => {
                    save(true);
                  }}
                >
                  Save and add to playlist
                </MenuItem>
              }
            />
          </>
        )
      }
    >
      <div className="tx-media-detail" data-testid="media-detail" data-status={media.status}>
        {readOnly && <ReadOnlyNote>You can view this file. Editors make changes.</ReadOnlyNote>}
        {notice}
        <div className="tx-editor">
          <MediaDetailsCard
            media={media}
            name={media.name}
            usage={{
              state: usage.state,
              onRetry: usage.reload,
              onAddToPlaylist: readOnly ? undefined : addition.open,
            }}
          />
          <MediaDetailForm
            media={media}
            draft={draft}
            errors={errors}
            onChange={change}
            onSubmit={() => {
              save(false);
            }}
            tags={tags}
            folders={folders}
            newTag={newTag}
            newFolder={newFolder}
            limits={limits}
            saving={saving}
            readOnly={readOnly}
            saveFailure={form.failure}
            onDismissSaveError={form.dismissFailure}
            summaryRef={summaryRef}
            onDelete={canDelete ? remove.ask : undefined}
          />
        </div>
      </div>
      {remove.dialog}
      {addition.dialog}
    </EditorPage>
  );
}
