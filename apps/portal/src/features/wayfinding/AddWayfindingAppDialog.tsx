import type { WayfindingAppCreate, WayfindingAppDto, WayfindingMapDto } from '@tinnox/contracts';
import { useId, useRef, useState, type FormEvent } from 'react';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import type { LoadState } from '../../hooks/useLoad.ts';
import { useOpening } from '../../hooks/useOpening.ts';
import {
  appErrorsFromApi,
  EMPTY_APP_DRAFT,
  newAppBody,
  withoutErrorsOf,
  type AppErrors,
  type WayfindingAppDraft,
} from '../../lib/wayfindingApps.ts';
import { createdWords } from '../../lib/writeFailure.ts';
import { Button, Dialog, useToast, WriteErrorNotice } from '../../ui/index.ts';
import { useAskBeforeDiscard } from './useAskBeforeDiscard.tsx';
import { focusFirstInvalid, WayfindingAppFields } from './WayfindingAppFields.tsx';
import './wayfinding.css';

export interface AddWayfindingAppDialogProps {
  readonly open: boolean;
  /** Cancel, Escape, the close button, and after the app was added. */
  readonly onClose: () => void;
  /** After the server added it; the dialog has closed. */
  readonly onAdded: (app: WayfindingAppDto) => void;
  /** Reads the list again, after an add whose answer was lost (SCR-11). */
  readonly onReread: () => void;
  readonly maps: LoadState<readonly WayfindingMapDto[]>;
  /** Reads the maps again, when the API refused the map or the place as out of date. */
  readonly onRereadMaps: () => void;
}

interface AddDraft {
  readonly fields: WayfindingAppDraft;
  readonly errors: AppErrors;
}

// Nothing is stored before the app is added: every opening starts empty.
const START: AddDraft = { fields: EMPTY_APP_DRAFT, errors: {} };
const startDraft = (): AddDraft => START;
const NOTHING_ENTERED = JSON.stringify(EMPTY_APP_DRAFT);
/** Whether anything is entered: fields typed in and emptied again hold nothing. */
const changed = (draft: AddDraft) => JSON.stringify(draft.fields) !== NOTHING_ENTERED;

const ADD_WORDS = createdWords(
  'The Wayfinding app was not added',
  'Wayfinding app',
  'The list of Wayfinding apps',
);

/**
 * Adds a Wayfinding app (`content.write`, while the organisation's wayfinding is switched on): a
 * published map on a screen, the place the screen stands at, the direction its viewer faces, the
 * directory's categories and a link whose code it shows. The API judges them together and says
 * at which field it refuses one.
 */
export function AddWayfindingAppDialog({
  open,
  onClose,
  onAdded,
  onReread,
  maps,
  onRereadMaps,
}: AddWayfindingAppDialogProps) {
  const toast = useToast();
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  // Changes when the maps or places a refusal was about are read again.
  const [readSeq, setReadSeq] = useState(0);
  const readAgain = () => {
    setReadSeq((n) => n + 1);
    onRereadMaps();
  };
  const subject = useOpening(open);
  const form = useDraftSave({
    name: null,
    saved: null,
    draftOf: startDraft,
    isDirty: changed,
    // A navigation is held only while the app is being saved, as for the other dialogs that
    // create; closing the window with something entered asks first (`useAskBeforeDiscard`).
    guard: 'pending',
    subject,
    save: ({ value }: Submitted<null, AddDraft, WayfindingAppCreate>) =>
      api.createWayfindingApp(value),
    onSaved: (created) => {
      onClose();
      onAdded(created);
      toast.success(`${created.name} added`);
    },
    onFailed: (reason, { draft }) => {
      if (!isApiRequestError(reason) || reason.code !== 'validation_failed') return;
      if (reason.details.length === 0) return;
      // The server judged the fields: its words go to them; the refusal's own notice stays only
      // for a detail that names none.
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
  const leaving = useAskBeforeDiscard({
    entered: form.dirty,
    onClose,
    lost: 'The Wayfinding app is not added, and what you entered in this window is lost.',
    testId: 'wayfinding-app-add-discard',
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (form.locked) return;
    const result = newAppBody(fields);
    if (!result.ok) {
      form.edit({ ...form.draft, errors: result.errors });
      focusFirstInvalid(formRef.current);
      return;
    }
    form.edit({ ...form.draft, errors: {} });
    form.submit(result.value);
  };

  return (
    <>
      <Dialog
        open={open}
        onClose={leaving.requestClose}
        size="lg"
        title="Add Wayfinding app"
        description="Put a published map on a screen, then add it to a playlist like an image."
        drafts={[form]}
        testId="wayfinding-app-add-dialog"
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
              data-testid="wayfinding-app-add-submit"
            >
              Add Wayfinding app
            </Button>
          </>
        }
      >
        <form id={formId} ref={formRef} className="tx-stack" noValidate onSubmit={submit}>
          <WriteErrorNotice failure={form.failure} {...ADD_WORDS} />
          <WayfindingAppFields
            draft={fields}
            errors={errors}
            locked={form.locked}
            maps={maps}
            readSeq={readSeq}
            onReadAgain={readAgain}
            stored={null}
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
