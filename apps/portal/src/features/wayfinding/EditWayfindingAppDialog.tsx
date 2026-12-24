import type { WayfindingAppDto, WayfindingMapDto } from '@tinnox/contracts';
import { useId, useRef, useState, type FormEvent } from 'react';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import type { LoadState } from '../../hooks/useLoad.ts';
import { useAtOpening, useOpening } from '../../hooks/useOpening.ts';
import {
  appDraftFromDto,
  appErrorsFromApi,
  appPatchOf,
  EMPTY_APP_DRAFT,
  withoutErrorsOf,
  type AppErrors,
  type AppPatchBody,
  type WayfindingAppDraft,
} from '../../lib/wayfindingApps.ts';
import { savedWords } from '../../lib/writeFailure.ts';
import { Button, Dialog, useToast, WriteErrorNotice } from '../../ui/index.ts';
import { useAskBeforeDiscard } from './useAskBeforeDiscard.tsx';
import { focusFirstInvalid, WayfindingAppFields } from './WayfindingAppFields.tsx';
import './wayfinding.css';

export interface EditWayfindingAppDialogProps {
  /** The app to edit; null keeps the dialog closed. Read when it opens. */
  readonly app: WayfindingAppDto | null;
  readonly onClose: () => void;
  /** After the server saved the change; the dialog has closed. */
  readonly onSaved: (app: WayfindingAppDto) => void;
  /** Reads the list again, after a save whose answer was lost (SCR-11). */
  readonly onReread: () => void;
  readonly maps: LoadState<readonly WayfindingMapDto[]>;
  /** Reads the maps again, when the API refused the map or the place as out of date. */
  readonly onRereadMaps: () => void;
}

interface EditDraft {
  readonly fields: WayfindingAppDraft;
  readonly errors: AppErrors;
}

/** What one press of Save sends: only the fields changed since the dialog opened (D24). */
interface Change {
  readonly id: string;
  readonly patch: AppPatchBody;
}

const draftOf = (app: WayfindingAppDto | null): EditDraft => ({
  fields: app === null ? EMPTY_APP_DRAFT : appDraftFromDto(app),
  errors: {},
});
const isDirty = (draft: EditDraft, app: WayfindingAppDto | null) => {
  if (app === null) return false;
  const result = appPatchOf(draft.fields, app);
  // Fields that fail their own check are a change the member has yet to finish.
  return !result.ok || result.value !== null;
};

const SAVE_WORDS = savedWords('The Wayfinding app was not saved', 'The Wayfinding app');

/**
 * Edits a Wayfinding app (`content.write`, while the organisation's wayfinding is switched on):
 * the same fields as adding one. The app is held as it was when the dialog opened, and Save sends
 * only the fields changed since then (D24). The API judges the map, the place and the link
 * together as the edit leaves them, so an edit of the name alone is refused, at the field, for a
 * link revoked or a map withdrawn since: the dialog shows the field the member can then change.
 */
export function EditWayfindingAppDialog({
  app,
  onClose,
  onSaved,
  onReread,
  maps,
  onRereadMaps,
}: EditWayfindingAppDialogProps) {
  const toast = useToast();
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  // Changes when the maps or places a refusal was about are read again.
  const [readSeq, setReadSeq] = useState(0);
  const open = app !== null;
  const readAgain = () => {
    setReadSeq((n) => n + 1);
    onRereadMaps();
  };
  const subject = useOpening(open);
  // The app as it was when the dialog opened; it stays while the dialog fades out.
  const current = useAtOpening(subject, app);
  const form = useDraftSave({
    name: null,
    saved: current,
    draftOf,
    isDirty,
    // A navigation is held only while the change is being saved; closing the window with a
    // change in it asks first (`useAskBeforeDiscard`).
    guard: 'pending',
    subject,
    save: ({ value }: Submitted<WayfindingAppDto | null, EditDraft, Change>) =>
      api.patchWayfindingApp(value.id, value.patch),
    // The dialog closes on the answer: while it fades out it shows what was sent.
    draftAfterSave: (_answer, { draft }) => draft,
    onSaved: (saved) => {
      onClose();
      onSaved(saved);
      toast.success(`${saved.name} saved`);
    },
    onFailed: (reason, { draft }) => {
      if (!isApiRequestError(reason) || reason.code !== 'validation_failed') return;
      if (reason.details.length === 0) return;
      const errors = appErrorsFromApi(reason.details);
      if (errors.form === undefined) form.dismissFailure();
      form.edit({ ...draft, errors });
      focusFirstInvalid(formRef.current);
      // A map or a place the API no longer accepts may be one this page offers from old data.
      if (errors.mapId !== undefined || errors.hereRef !== undefined) readAgain();
    },
    reread: onReread,
  });
  const { fields, errors } = form.draft;
  const unchanged = current === null || !isDirty(form.draft, current);
  const leaving = useAskBeforeDiscard({
    entered: !unchanged,
    onClose,
    lost: `Your changes to ${current?.name ?? 'this Wayfinding app'} are not saved.`,
    testId: 'wayfinding-app-edit-discard',
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const editedFrom = form.editedFrom();
    if (form.locked || editedFrom === null || unchanged) return;
    const result = appPatchOf(fields, editedFrom);
    if (!result.ok) {
      form.edit({ ...form.draft, errors: result.errors });
      focusFirstInvalid(formRef.current);
      return;
    }
    form.edit({ ...form.draft, errors: {} });
    if (result.value === null) return;
    form.submit({ id: editedFrom.id, patch: result.value });
  };

  return (
    <>
      <Dialog
        open={open}
        onClose={leaving.requestClose}
        size="lg"
        title={current === null ? 'Edit Wayfinding app' : `Edit ${current.name}`}
        description="Screens that already show the map keep what their last push gave them until their next push."
        drafts={[form]}
        testId="wayfinding-app-edit-dialog"
        footer={
          <>
            <Button onClick={leaving.requestClose} aria-disabled={form.pending || undefined}>
              Cancel
            </Button>
            <Button
              variant="primary"
              type="submit"
              form={formId}
              busy={form.pending}
              aria-disabled={unchanged || undefined}
              data-testid="wayfinding-app-edit-submit"
            >
              Save Wayfinding app
            </Button>
          </>
        }
      >
        <form id={formId} ref={formRef} className="tx-stack" noValidate onSubmit={submit}>
          <WriteErrorNotice
            failure={form.failure}
            {...SAVE_WORDS}
            onDismiss={form.dismissFailure}
          />
          <WayfindingAppFields
            draft={fields}
            errors={errors}
            locked={form.locked}
            maps={maps}
            readSeq={readSeq}
            onReadAgain={readAgain}
            stored={current}
            onChange={(next) => {
              form.edit({ fields: next, errors: withoutErrorsOf(errors, fields, next) });
            }}
          />
        </form>
      </Dialog>
      {leaving.question}
    </>
  );
}
