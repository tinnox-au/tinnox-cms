import type {
  DeliveryStatusView,
  DisplayDto,
  DisplaySound,
  PairingClaimResponse,
  Rotation,
  WorkingHours,
} from '@tinnox/contracts';
import { useState } from 'react';
import { api } from '../../../api/index.ts';
import { useDraftSave, type DraftSave, type Submitted } from '../../../hooks/useDraftSave.ts';
import { assignedContent, assignmentPatch, type ContentRef } from '../../../lib/assignedContent.ts';
import { displayFormFromDto, type DisplayFormValues } from '../../../lib/displayForm.ts';
import { patchOf, sendChanges } from '../../../lib/patchOf.ts';
import { PUSH_NOT_ALLOWED } from '../../../lib/pushDialog.ts';
import {
  alertsDirty,
  sameTagIds,
  screenDetailsDirty,
  screenDetailsFieldsOf,
  screenDetailsOf,
  tagsSavedText,
  workingHoursDirty,
  workingHoursDraftOf,
  type AlertsDraft,
  type ScreenDetailsFields,
  type ScreenDetailsValues,
  type WorkingHoursDraft,
} from '../../../lib/screenDetail.ts';
import {
  canvasFormDirty,
  storedCanvasFields,
  type CanvasFields,
} from '../../../lib/screenDetailCanvas.ts';
import { soundProvenFrom, soundReport, soundSavedText } from '../../../lib/screenSound.ts';
import { assignedDetail } from '../../../lib/screensList.ts';
import { tagDeltaBetween } from '../../../lib/tagColours.ts';
import { useCan, useRefreshSession } from '../../../session/AuthenticatedSession.tsx';
import { useToast } from '../../../ui/index.ts';
import { usePush } from '../../push/PushContext.tsx';

/** The Canvas tab's form: the canvas values, shared with the Add screen wizard, and the rotation. */
export interface CanvasDraft {
  readonly values: DisplayFormValues;
  readonly rotation: Rotation;
}

/** The name and description as typed, sent as the fields its checks tidied. */
export type DetailsForm = DraftSave<ScreenDetailsValues, ScreenDetailsFields>;

/** The Canvas tab as typed, sent as the fields its checks built. */
export type CanvasForm = DraftSave<CanvasDraft, CanvasFields>;

/** What a press on the content card asks for: `push` once the screen has it, or assign only. */
export interface ContentRequest {
  readonly push: boolean;
}

/**
 * The content card: what is to be assigned, a playlist, a schedule or a layout, or null for
 * "Remove content". It is set and sent in one press, from a picker or the Change menu.
 */
export type ContentForm = DraftSave<ContentRef | null, ContentRequest>;

/** The Pairing tab: the code as typed, sent as the normalised code. */
export type PairingForm = DraftSave<string, string>;

/** Whether the screen is muted: set and sent in one press, by the header's Mute or the Sound tab. */
export type MuteForm = DraftSave<boolean>;

/** The Sound tab's volume, 0 to 100: sent when the slider is let go. */
export type VolumeForm = DraftSave<number>;

/** The drafts of the screen page. */
export interface ScreenDrafts {
  readonly details: DetailsForm;
  readonly canvas: CanvasForm;
  readonly tags: DraftSave<readonly string[]>;
  readonly workingHours: DraftSave<WorkingHoursDraft, WorkingHours | null>;
  readonly alerts: DraftSave<AlertsDraft>;
  readonly content: ContentForm;
  readonly pairing: PairingForm;
  /** Two forms, so that a volume on its way never holds back a mute. */
  readonly mute: MuteForm;
  readonly volume: VolumeForm;
  /** From when on a report proves the last change of the sound shown here (lib/screenSound.ts). */
  readonly soundProvenFrom: number | null;
  /**
   * The five forms with a Save of their own: the ones the header calls "Unsaved changes". A
   * picked content or a typed code is not, as before: leaving asks only while it is being sent.
   */
  readonly forms: readonly [
    DetailsForm,
    CanvasForm,
    DraftSave<readonly string[]>,
    DraftSave<WorkingHoursDraft, WorkingHours | null>,
    DraftSave<AlertsDraft>,
  ];
  /** Every draft of the page, for `EditorPage` and `releaseAll`. */
  readonly all: readonly [
    DetailsForm,
    CanvasForm,
    DraftSave<readonly string[]>,
    DraftSave<WorkingHoursDraft, WorkingHours | null>,
    DraftSave<AlertsDraft>,
    ContentForm,
    PairingForm,
    MuteForm,
    VolumeForm,
  ];
}

export interface ScreenDraftsOptions {
  readonly display: DisplayDto;
  /** What the player last reported, or null while that is not known: said with a saved sound. */
  readonly status: DeliveryStatusView | null;
  /** Puts a save's answer in the page's data, from where `display` comes. */
  readonly onChanged: (display: DisplayDto) => void;
  /** Reads the organisation's screen tags again: a save may have met a deleted tag. */
  readonly onTagsStale: () => void;
  /** The server accepted a pairing code for the screen. */
  readonly onPaired: (claim: PairingClaimResponse) => void;
  /**
   * Reads the screen and its status again, after a save whose answer was lost (SCR-11) and once a
   * section that opened read-only may be changed: the page then shows what the server holds, and
   * the form keeps its draft.
   */
  readonly onReread: () => void;
  /** What the member may not change, per section (`useCanOnceGiven`). */
  readonly readOnly: {
    readonly details: boolean;
    readonly canvas: boolean;
    readonly pairing: boolean;
    readonly tags: boolean;
    readonly workingHours: boolean;
    readonly alerts: boolean;
    /** The member may neither turn sound on nor mute. */
    readonly mute: boolean;
    readonly volume: boolean;
  };
}

const canvasDraftOf = (display: DisplayDto): CanvasDraft => ({
  values: displayFormFromDto(display),
  rotation: display.rotation,
});
const canvasDirty = (draft: CanvasDraft, display: DisplayDto) =>
  canvasFormDirty(draft.values, display, draft.rotation);

const tagsOf = (display: DisplayDto): readonly string[] => display.tagIds;
const tagsDirty = (draft: readonly string[], display: DisplayDto) =>
  !sameTagIds(draft, display.tagIds);

const hoursOf = (display: DisplayDto) => workingHoursDraftOf(display.workingHours);
const hoursDirty = (draft: WorkingHoursDraft, display: DisplayDto) =>
  workingHoursDirty(draft, display.workingHours);

const alertsOf = (display: DisplayDto): AlertsDraft => ({
  alertOfflineMinutes: display.alertOfflineMinutes,
  alertBackOnline: display.alertBackOnline,
});

const contentDiffers = (draft: ContentRef | null, display: DisplayDto) => {
  const now = assignedContent(display);
  return draft?.kind !== now?.kind || draft?.id !== now?.id;
};
const mutedOf = (display: DisplayDto): boolean => display.sound.muted;
const mutedDiffers = (muted: boolean, display: DisplayDto) => muted !== display.sound.muted;
const volumeOf = (display: DisplayDto): number => display.sound.volume;
const volumeDiffers = (volume: number, display: DisplayDto) => volume !== display.sound.volume;

// A pairing code is not part of the screen: nothing is stored, and a claim that went through
// leaves the field empty again.
const NO_CODE = '';
const codeOf = (stored: string) => stored;
const codeTyped = (code: string) => code.trim() !== '';

/**
 * The drafts of the screen page and their saves, kept by the page: switching tabs unmounts a
 * tab, and a save still running when its tab comes back must still hold the form read-only, so
 * the answer replaces only the draft it saved, and a failure must still be shown (FCX-03 in
 * docs/reviews/2026-11-17-frontend-round-2). Each form saves on its own: a save of one does not
 * lock another.
 */
export function useScreenDrafts({
  display,
  status,
  onChanged,
  onTagsStale,
  onPaired,
  onReread,
  readOnly,
}: ScreenDraftsOptions): ScreenDrafts {
  const toast = useToast();
  const push = usePush();
  const mayPush = useCan('push.publish');
  const refreshSession = useRefreshSession();
  const name = display.name;

  const details = useDraftSave({
    name,
    saved: display,
    draftOf: screenDetailsOf,
    isDirty: screenDetailsDirty,
    readOnly: readOnly.details,
    // Only what the person changed is sent, compared with the version the draft was edited
    // from: another form's answer or a re-read moves `display` under this draft, and a field
    // they did not touch must not go back over what someone else saved since (EAX-07, D24). The
    // API keeps an omitted key.
    save: ({
      base,
      editedFrom,
      value,
    }: Submitted<DisplayDto, ScreenDetailsValues, ScreenDetailsFields>) =>
      sendChanges(
        patchOf(screenDetailsFieldsOf(editedFrom), value),
        (patch) => api.patchDisplay(base.id, patch),
        base,
      ),
    onSaved: (saved) => {
      onChanged(saved);
      toast.success('Details saved');
    },
    reread: onReread,
  });

  const canvas = useDraftSave({
    name,
    saved: display,
    draftOf: canvasDraftOf,
    isDirty: canvasDirty,
    readOnly: readOnly.canvas,
    save: ({ base, editedFrom, value }: Submitted<DisplayDto, CanvasDraft, CanvasFields>) =>
      sendChanges(
        patchOf(storedCanvasFields(editedFrom), value),
        (patch) => api.patchDisplay(base.id, patch),
        base,
      ),
    onSavedAnywhere: push.refresh,
    onSaved: (saved) => {
      onChanged(saved);
      toast.success('Canvas saved', {
        detail: 'Push to this screen to deliver content for the new canvas.',
      });
    },
    reread: onReread,
  });

  const tags = useDraftSave({
    name,
    saved: display,
    draftOf: tagsOf,
    isDirty: tagsDirty,
    readOnly: readOnly.tags,
    // The tags put on and taken off, never the whole set: a tag someone else changed since the
    // draft's version stays as they left it.
    save: ({ base, editedFrom, draft }: Submitted<DisplayDto, readonly string[], void>) =>
      sendChanges(
        patchOf(
          { tagChanges: { add: [], remove: [] } },
          { tagChanges: tagDeltaBetween(editedFrom.tagIds, draft) },
        ),
        (patch) => api.patchDisplay(base.id, patch),
        base,
      ),
    onSaved: (saved) => {
      onChanged(saved);
      onTagsStale();
      toast.success(tagsSavedText(saved.tagIds.length));
    },
    onFailed: onTagsStale,
    reread: onReread,
  });

  const workingHours = useDraftSave({
    name,
    saved: display,
    draftOf: hoursOf,
    isDirty: hoursDirty,
    readOnly: readOnly.workingHours,
    save: ({
      base,
      editedFrom,
      value,
    }: Submitted<DisplayDto, WorkingHoursDraft, WorkingHours | null>) =>
      sendChanges(
        patchOf({ workingHours: editedFrom.workingHours }, { workingHours: value }),
        (patch) => api.patchWorkingHours(editedFrom, patch),
        base,
      ),
    onSavedAnywhere: push.refresh,
    onSaved: (saved) => {
      onChanged(saved);
      toast.success('Working hours saved');
    },
    reread: onReread,
  });

  // Alerts change nothing on the player, so a save does not refresh the push state.
  const alerts = useDraftSave({
    name,
    saved: display,
    draftOf: alertsOf,
    isDirty: alertsDirty,
    readOnly: readOnly.alerts,
    save: ({ base, editedFrom, draft }: Submitted<DisplayDto, AlertsDraft, void>) =>
      sendChanges(
        patchOf(alertsOf(editedFrom), draft),
        (patch) => api.patchDisplay(base.id, patch),
        base,
      ),
    onSaved: (saved) => {
      onChanged(saved);
      toast.success('Alerts saved');
    },
    reread: onReread,
  });

  // The content card sends what was picked at once. A picked row costs nothing to pick again,
  // so leaving asks only while it is being sent. The pick is made on what the card shows, the
  // screen as stored now, so it compares with `base`: there is no field typed on an older version.
  const content = useDraftSave({
    name,
    saved: display,
    draftOf: assignedContent,
    isDirty: contentDiffers,
    guard: 'pending',
    save: ({ base, draft }: Submitted<DisplayDto, ContentRef | null, ContentRequest>) =>
      sendChanges(assignmentPatch(base, draft), (patch) => api.patchDisplay(base.id, patch), base),
    // What is waiting to be pushed changes with the assignment, also when the page was left.
    onSavedAnywhere: push.refresh,
    onSaved: (saved, { base, draft, value }) => {
      onChanged(saved);
      if (draft !== null && value.push) {
        if (mayPush) push.openDialog({ only: [saved.id], preselect: [saved.id], send: draft });
        else toast.info(`${draft.name} assigned`, { detail: PUSH_NOT_ALLOWED });
        // What the page shows was not sent to be assigned; someone else may have changed it since.
        if (saved === base) onReread();
        return;
      }
      toast.success(draft === null ? 'Content removed' : `${draft.name} assigned`, {
        detail: assignedDetail(draft?.name ?? null, 1),
      });
    },
    reread: onReread,
  });

  // A claim, not a change of the screen: the answer says which registration it replaced, and
  // the page reads the screen and its status again. A typed code costs nothing to type again,
  // so leaving asks only while it is being sent.
  const pairing = useDraftSave({
    name,
    saved: NO_CODE,
    draftOf: codeOf,
    isDirty: codeTyped,
    readOnly: readOnly.pairing,
    guard: 'pending',
    save: ({ value }: Submitted<string, string, string>) => api.claimPairing(display.id, value),
    // The session's licence counts the screens in use.
    onSavedAnywhere: refreshSession,
    onSaved: onPaired,
    reread: () => {
      onReread();
      refreshSession();
    },
  });

  // Kept from the screen as it is shown, not from the answer of a save: after a lost answer the
  // change comes with the next read of the screen.
  const [previous, setPrevious] = useState(display);
  const [provenFrom, setProvenFrom] = useState<number | null>(null);
  if (previous !== display) {
    setPrevious(display);
    const from = soundProvenFrom(previous.sound, display, status);
    if (from !== null) setProvenFrom(from);
  }
  /** Says what was stored, and beside it what the player does: it may not follow, or not yet. */
  const soundSaved = (message: string, saved: DisplayDto, before: DisplaySound) => {
    const from = soundProvenFrom(before, saved, status) ?? provenFrom;
    toast.success(
      message,
      status === null
        ? undefined
        : {
            detail: `${soundReport(saved.sound, status, { provenFrom: from, mayAct: true }).title}.`,
          },
    );
  };

  // The sound is no part of a publication, so neither form refreshes the push plan. Each is a pick
  // sent as it is made, compared with what the page showed (`base`), and what is shown after a
  // failure is what is stored.
  const mute = useDraftSave({
    name,
    saved: display,
    draftOf: mutedOf,
    isDirty: mutedDiffers,
    readOnly: readOnly.mute,
    guard: 'pending',
    save: ({ base, draft }: Submitted<DisplayDto, boolean, void>) =>
      // Muting has a route of its own, which a lapsed licence does not refuse.
      draft
        ? api.muteDisplay(base.id)
        : sendChanges(
            patchOf({ muted: base.sound.muted }, { muted: draft }),
            (patch) => api.patchDisplaySound(base.id, patch),
            base,
          ),
    onSaved: (saved, { base }) => {
      onChanged(saved);
      soundSaved(soundSavedText(saved.sound), saved, base.sound);
    },
    reread: onReread,
  });

  const volume = useDraftSave({
    name,
    saved: display,
    draftOf: volumeOf,
    isDirty: volumeDiffers,
    readOnly: readOnly.volume,
    guard: 'pending',
    save: ({ base, draft }: Submitted<DisplayDto, number, void>) =>
      sendChanges(
        patchOf({ volume: base.sound.volume }, { volume: draft }),
        (patch) => api.patchDisplaySound(base.id, patch),
        base,
      ),
    onSaved: (saved, { base }) => {
      onChanged(saved);
      // The volume can turn sound on too, from 0, so this says what the player does as well.
      soundSaved(`Volume saved: ${String(saved.sound.volume)}`, saved, base.sound);
    },
    reread: onReread,
  });

  return {
    details,
    canvas,
    tags,
    workingHours,
    alerts,
    content,
    pairing,
    mute,
    volume,
    soundProvenFrom: provenFrom,
    forms: [details, canvas, tags, workingHours, alerts],
    all: [details, canvas, tags, workingHours, alerts, content, pairing, mute, volume],
  };
}
