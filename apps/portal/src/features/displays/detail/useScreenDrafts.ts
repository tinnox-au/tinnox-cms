import type { DisplayDto, DisplayPatch, Rotation, WorkingHours } from '@tinnox/contracts';
import { api } from '../../../api/index.ts';
import { useDraftSave, type DraftSave, type Submitted } from '../../../hooks/useDraftSave.ts';
import { displayFormFromDto, type DisplayFormValues } from '../../../lib/displayForm.ts';
import {
  alertsDirty,
  sameTagIds,
  screenDetailsDirty,
  screenDetailsOf,
  tagsSavedText,
  workingHoursDirty,
  workingHoursDraftOf,
  type AlertsDraft,
  type ScreenDetailsValues,
  type WorkingHoursDraft,
} from '../../../lib/screenDetail.ts';
import { canvasFormDirty } from '../../../lib/screenDetailCanvas.ts';
import { useToast } from '../../../ui/index.ts';
import { usePush } from '../../push/PushContext.tsx';

/** The Canvas tab's form: the canvas values, shared with the Add screen wizard, and the rotation. */
export interface CanvasDraft {
  readonly values: DisplayFormValues;
  readonly rotation: Rotation;
}

/** A form of the screen page that sends the patch its own checks built. */
export type PatchForm<D> = DraftSave<D, DisplayPatch>;

/** The five forms of the screen page, each with its own Save. */
export interface ScreenDrafts {
  readonly details: PatchForm<ScreenDetailsValues>;
  readonly canvas: PatchForm<CanvasDraft>;
  readonly tags: DraftSave<readonly string[]>;
  readonly workingHours: DraftSave<WorkingHoursDraft, WorkingHours | null>;
  readonly alerts: DraftSave<AlertsDraft>;
  /** All of them, for `EditorPage` and `releaseAll`. */
  readonly all: readonly [
    PatchForm<ScreenDetailsValues>,
    PatchForm<CanvasDraft>,
    DraftSave<readonly string[]>,
    DraftSave<WorkingHoursDraft, WorkingHours | null>,
    DraftSave<AlertsDraft>,
  ];
}

export interface ScreenDraftsOptions {
  readonly display: DisplayDto;
  /** Puts a save's answer in the page's data, from where `display` comes. */
  readonly onChanged: (display: DisplayDto) => void;
  /** Reads the organisation's screen tags again: a save may have met a deleted tag. */
  readonly onTagsStale: () => void;
  /** What the role may not change, decided per section when the page opened. */
  readonly readOnly: {
    readonly details: boolean;
    readonly canvas: boolean;
    readonly tags: boolean;
    readonly workingHours: boolean;
    readonly alerts: boolean;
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

/**
 * The drafts of the screen page and their saves, kept by the page: switching tabs unmounts a
 * tab, and a save still running when its tab comes back must still hold the form read-only, so
 * the answer replaces only the draft it saved, and a failure must still be shown (FCX-03 in
 * docs/reviews/2026-11-17-frontend-round-2). Each form saves on its own: a save of one does not
 * lock another.
 */
export function useScreenDrafts({
  display,
  onChanged,
  onTagsStale,
  readOnly,
}: ScreenDraftsOptions): ScreenDrafts {
  const toast = useToast();
  const push = usePush();
  const name = display.name;

  const details = useDraftSave({
    name,
    saved: display,
    draftOf: screenDetailsOf,
    isDirty: screenDetailsDirty,
    readOnly: readOnly.details,
    save: ({ base, value }: Submitted<DisplayDto, ScreenDetailsValues, DisplayPatch>) =>
      api.patchDisplay(base.id, value),
    onSaved: (saved) => {
      onChanged(saved);
      toast.success('Details saved');
    },
  });

  const canvas = useDraftSave({
    name,
    saved: display,
    draftOf: canvasDraftOf,
    isDirty: canvasDirty,
    readOnly: readOnly.canvas,
    save: ({ base, value }: Submitted<DisplayDto, CanvasDraft, DisplayPatch>) =>
      api.patchDisplay(base.id, value),
    onSavedAnywhere: push.refresh,
    onSaved: (saved) => {
      onChanged(saved);
      toast.success('Canvas saved', {
        detail: 'Push to this screen to deliver content for the new canvas.',
      });
    },
  });

  const tags = useDraftSave({
    name,
    saved: display,
    draftOf: tagsOf,
    isDirty: tagsDirty,
    readOnly: readOnly.tags,
    save: ({ base, draft }: Submitted<DisplayDto, readonly string[], void>) =>
      api.patchDisplay(base.id, { tagIds: [...draft] }),
    onSaved: (saved) => {
      onChanged(saved);
      onTagsStale();
      toast.success(tagsSavedText(saved.tagIds.length));
    },
    onFailed: onTagsStale,
  });

  const workingHours = useDraftSave({
    name,
    saved: display,
    draftOf: hoursOf,
    isDirty: hoursDirty,
    readOnly: readOnly.workingHours,
    save: ({ base, value }: Submitted<DisplayDto, WorkingHoursDraft, WorkingHours | null>) =>
      api.patchDisplay(base.id, { workingHours: value }),
    onSavedAnywhere: push.refresh,
    onSaved: (saved) => {
      onChanged(saved);
      toast.success('Working hours saved');
    },
  });

  // Alerts change nothing on the player, so a save does not refresh the push state.
  const alerts = useDraftSave({
    name,
    saved: display,
    draftOf: alertsOf,
    isDirty: alertsDirty,
    readOnly: readOnly.alerts,
    save: ({ base, draft }: Submitted<DisplayDto, AlertsDraft, void>) => {
      // Only what this editor changed, so a stale tab does not write back another editor's
      // change to the other setting (the API keeps an omitted key).
      const patch: Partial<AlertsDraft> = {};
      if (draft.alertOfflineMinutes !== base.alertOfflineMinutes) {
        patch.alertOfflineMinutes = draft.alertOfflineMinutes;
      }
      if (draft.alertBackOnline !== base.alertBackOnline) {
        patch.alertBackOnline = draft.alertBackOnline;
      }
      return api.patchDisplay(base.id, patch);
    },
    onSaved: (saved) => {
      onChanged(saved);
      toast.success('Alerts saved');
    },
  });

  return {
    details,
    canvas,
    tags,
    workingHours,
    alerts,
    all: [details, canvas, tags, workingHours, alerts],
  };
}
