import type { DisplayCreate, DisplayDto } from '@tinnox/contracts';
import { useCallback } from 'react';
import { api } from '../../../api/index.ts';
import { useDraftSave, type DraftSave, type Submitted } from '../../../hooks/useDraftSave.ts';
import {
  displayFormFromDto,
  EMPTY_DISPLAY_FORM,
  toDisplayPatch,
  type DisplayFormValues,
} from '../../../lib/displayForm.ts';
import { contentStepAction, sameDisplayForm } from '../../../lib/screenWizard.ts';
import { useToast } from '../../../ui/index.ts';
import { usePush } from '../../push/PushContext.tsx';

/** The details form: the values as typed, sent as the checked screen. */
export type DetailsForm = DraftSave<DisplayFormValues, DisplayCreate>;
/** The content step: the id of the chosen playlist, or null while none is chosen. */
export type ContentForm = DraftSave<string | null>;

export interface WizardDrafts {
  readonly details: DetailsForm;
  readonly content: ContentForm;
}

export interface WizardDraftsOptions {
  /** The screen the address names (`?screen=<id>`), or null on the bare address. */
  readonly displayId: string | null;
  /** The screen the wizard works on, once it is created or read; null before. */
  readonly display: DisplayDto | null;
  /** The organisation's only site, which a new screen starts on; null with several or none. */
  readonly onlySiteId: string | null;
  /** The screen was created by `POST /api/displays`. */
  readonly onCreated: (display: DisplayDto) => void;
  /** The created screen was changed by `PATCH /api/displays/:id`. */
  readonly onSaved: (display: DisplayDto) => void;
  /** The screen as `PATCH /api/displays/:id` answered after an assignment. */
  readonly onAssigned: (display: DisplayDto) => void;
}

/** Before the screen exists, anything typed into the details is unsaved too. */
const detailsDirty = (values: DisplayFormValues, display: DisplayDto | null) =>
  display === null
    ? !sameDisplayForm({ ...values, siteId: '' }, EMPTY_DISPLAY_FORM)
    : !sameDisplayForm(values, displayFormFromDto(display));

const typedName = (values: DisplayFormValues) =>
  values.name.trim() === '' ? null : values.name.trim();

const assignedIdOf = (display: DisplayDto | null) => display?.assignedPlaylist?.id ?? null;
const choiceDiffers = (chosen: string | null, display: DisplayDto | null) =>
  contentStepAction(chosen, assignedIdOf(display)) === 'assign';

/**
 * The two drafts of the Add screen wizard and their saves, kept by the page so they outlive the
 * steps: a step that comes back while its save is on its way is still read-only, and the answer
 * settles only what was sent (FCX-03 in docs/reviews/2026-11-17-frontend-round-2). The address
 * names the screen, so it is the `subject`: on another screen, or on the bare address again,
 * both drafts start from what is stored and an answer for the screen before is dropped.
 */
export function useWizardDrafts({
  displayId,
  display,
  onlySiteId,
  onCreated,
  onSaved,
  onAssigned,
}: WizardDraftsOptions): WizardDrafts {
  const toast = useToast();
  const push = usePush();
  const subject = displayId ?? 'new';

  // A new screen in an organisation with one site starts on that site, as in M0.
  const detailsOf = useCallback(
    (saved: DisplayDto | null): DisplayFormValues =>
      saved === null
        ? { ...EMPTY_DISPLAY_FORM, siteId: onlySiteId ?? '' }
        : displayFormFromDto(saved),
    [onlySiteId],
  );

  const details = useDraftSave({
    name: typedName,
    subject,
    saved: display,
    draftOf: detailsOf,
    isDirty: detailsDirty,
    // The first pass creates the screen; from then on the same screen is changed.
    save: ({ base, value }: Submitted<DisplayDto | null, DisplayFormValues, DisplayCreate>) =>
      base === null ? api.createDisplay(value) : api.patchDisplay(base.id, toDisplayPatch(value)),
    // A screen without a playlist changes nothing that is waiting, but the list of the push
    // dialog gains a row; a new canvas or content rectangle can change what is waiting.
    onSavedAnywhere: push.refresh,
    onSaved: (saved, { base }) => {
      if (base === null) {
        toast.success('Screen created', { detail: saved.name });
        onCreated(saved);
      } else {
        toast.success('Screen saved', { detail: saved.name });
        onSaved(saved);
      }
    },
  });

  const content = useDraftSave({
    name: display?.name ?? null,
    subject,
    saved: display,
    draftOf: assignedIdOf,
    isDirty: choiceDiffers,
    // A picked row costs nothing to pick again: leaving asks only while its save is pending.
    guard: 'pending',
    save: ({ base, draft }: Submitted<DisplayDto | null, string | null, void>) =>
      base === null || draft === null
        ? Promise.reject(new Error('There is no screen or no playlist to assign.'))
        : api.patchDisplay(base.id, { assignedPlaylistId: draft }),
    onSavedAnywhere: push.refresh,
    onSaved: onAssigned,
  });

  return { details, content };
}
