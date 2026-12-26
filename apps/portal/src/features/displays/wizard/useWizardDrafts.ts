import type { DisplayCreate, DisplayDto, PairingClaimResponse } from '@tinnox/contracts';
import { useCallback } from 'react';
import { api } from '../../../api/index.ts';
import { useDraftSave, type DraftSave, type Submitted } from '../../../hooks/useDraftSave.ts';
import { playlistAssignmentPatch } from '../../../lib/assignedContent.ts';
import {
  displayFormFields,
  displayFormFromDto,
  EMPTY_DISPLAY_FORM,
  type DisplayFormValues,
} from '../../../lib/displayForm.ts';
import { patchOf, sendChanges } from '../../../lib/patchOf.ts';
import { contentStepAction, sameDisplayForm } from '../../../lib/screenWizard.ts';
import { useRefreshSession } from '../../../session/AuthenticatedSession.tsx';
import { useToast } from '../../../ui/index.ts';
import { usePush } from '../../push/PushContext.tsx';

/** The details form: the values as typed, sent as the checked screen. */
export type DetailsForm = DraftSave<DisplayFormValues, DisplayCreate>;
/** The content step: the id of the chosen playlist, or null while none is chosen. */
export type ContentForm = DraftSave<string | null>;
/** The pair step: the code as typed, sent as the normalised code. */
export type PairingForm = DraftSave<string, string>;

export interface WizardDrafts {
  readonly details: DetailsForm;
  readonly pairing: PairingForm;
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
  /** The server accepted a pairing code for the screen. */
  readonly onClaimed: (claim: PairingClaimResponse) => void;
  /**
   * Reads the screen again, after a save whose answer was lost (SCR-11) and once `readOnly` ends.
   * Before the screen exists there is nothing to read: the details step says to look for it under
   * Screens.
   */
  readonly onReread: () => void;
  /** The page offers no step yet: the organisation is read-only (`useCanOnceGiven`). */
  readonly readOnly: boolean;
}

/** Before the screen exists, anything typed into the details is unsaved too. */
const detailsDirty = (values: DisplayFormValues, display: DisplayDto | null) =>
  display === null
    ? !sameDisplayForm({ ...values, siteId: '' }, EMPTY_DISPLAY_FORM)
    : !sameDisplayForm(values, displayFormFromDto(display));

const typedName = (values: DisplayFormValues) =>
  values.name.trim() === '' ? null : values.name.trim();

// A pairing code is not part of the screen: nothing is stored, and a claim that went through
// leaves the field empty again.
const NO_CODE = '';
const codeOf = (stored: string) => stored;
const codeTyped = (code: string) => code.trim() !== '';

const assignedIdOf = (display: DisplayDto | null) => display?.assignedPlaylist?.id ?? null;
const choiceDiffers = (chosen: string | null, display: DisplayDto | null) =>
  contentStepAction(chosen, assignedIdOf(display)) === 'assign';

/**
 * The three drafts of the Add screen wizard and their saves, kept by the page so they outlive
 * the steps: a step that comes back while its save is on its way is still read-only, and the
 * answer settles only what was sent (FCX-03 in docs/reviews/2026-11-17-frontend-round-2). The address
 * names the screen, so it is the `subject`: on another screen, or on the bare address again,
 * every draft starts from what is stored and an answer for the screen before is dropped.
 */
export function useWizardDrafts({
  displayId,
  display,
  onlySiteId,
  onCreated,
  onSaved,
  onAssigned,
  onClaimed,
  onReread,
  readOnly,
}: WizardDraftsOptions): WizardDrafts {
  const toast = useToast();
  const push = usePush();
  const refreshSession = useRefreshSession();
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
    // For all three steps: they show the same screen, which this form reads again once it may be
    // changed.
    readOnly,
    // The first pass creates the screen; from then on the same screen is changed, by what
    // differs from the version the draft was edited from only: a re-read can move `display`
    // under the draft, and a field the person did not touch must not go back (EAX-07, D24).
    save: ({
      base,
      editedFrom,
      value,
    }: Submitted<DisplayDto | null, DisplayFormValues, DisplayCreate>) =>
      base === null
        ? api.createDisplay(value)
        : sendChanges(
            patchOf(displayFormFields(editedFrom ?? base), displayFormFields(value)),
            (patch) => api.patchDisplay(base.id, patch),
            base,
          ),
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
    reread: onReread,
  });

  const content = useDraftSave({
    name: display?.name ?? null,
    subject,
    saved: display,
    draftOf: assignedIdOf,
    isDirty: choiceDiffers,
    // A picked row costs nothing to pick again: leaving asks only while its save is pending.
    guard: 'pending',
    // One key, the playlist picked: compared with what the screen has now (`base`) only to send
    // nothing when it has that playlist already, so there is no untouched field to write back.
    save: ({ base, draft }: Submitted<DisplayDto | null, string | null, void>) =>
      base === null || draft === null
        ? Promise.reject(new Error('There is no screen or no playlist to assign.'))
        : sendChanges(
            playlistAssignmentPatch(base, draft),
            (patch) => api.patchDisplay(base.id, patch),
            base,
          ),
    onSavedAnywhere: push.refresh,
    onSaved: onAssigned,
    reread: onReread,
  });

  // A claim, not a change of the screen. A typed code costs nothing to type again, so leaving
  // asks only while it is being sent.
  const pairing = useDraftSave({
    name: display?.name ?? null,
    subject,
    saved: NO_CODE,
    draftOf: codeOf,
    isDirty: codeTyped,
    guard: 'pending',
    save: ({ value }: Submitted<string, string, string>) =>
      display === null
        ? Promise.reject(new Error('There is no screen to pair a player with.'))
        : api.claimPairing(display.id, value),
    // The session's licence counts the screens in use.
    onSavedAnywhere: refreshSession,
    onSaved: onClaimed,
    reread: () => {
      onReread();
      refreshSession();
    },
  });

  return { details, pairing, content };
}
