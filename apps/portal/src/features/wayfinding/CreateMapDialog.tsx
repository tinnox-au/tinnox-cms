import type { SiteDto, WayfindingMapCreate } from '@tinnox/contracts';
import { useId, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import type { LoadState } from '../../hooks/useLoad.ts';
import { useOpening } from '../../hooks/useOpening.ts';
import {
  EMPTY_MAP_FIELDS,
  mapErrorsFromApi,
  mapFieldErrors,
  type MapFieldErrors,
  type MapFieldsDraft,
} from '../../lib/wayfinding.ts';
import { createdWords } from '../../lib/writeFailure.ts';
import { Button, Dialog, useToast, WriteErrorNotice } from '../../ui/index.ts';
import { MapFields } from './MapFields.tsx';
import './wayfinding.css';

export interface CreateMapDialogProps {
  readonly open: boolean;
  /** Cancel, Escape and the close button. After a create the map's page opens instead. */
  readonly onClose: () => void;
  /**
   * Reads the list again, after a create whose answer was lost (SCR-11): the dialog cannot know
   * whether the map exists, so it says to look there before creating it again.
   */
  readonly onReread: () => void;
  readonly sites: LoadState<readonly SiteDto[]>;
}

interface NewMapDraft {
  readonly fields: MapFieldsDraft;
  readonly errors: MapFieldErrors;
}

// Nothing is stored before the map is created: every opening starts empty.
const START: NewMapDraft = { fields: EMPTY_MAP_FIELDS, errors: {} };
const startDraft = (): NewMapDraft => START;
const changed = (draft: NewMapDraft) => draft.fields !== EMPTY_MAP_FIELDS;

const CREATE_WORDS = createdWords('The map was not created', 'map', 'The list of maps');

/**
 * Creates a map (`map.write`): its name in the portal, the title visitors see and its site. The
 * map's page opens next, where its file is imported.
 */
export function CreateMapDialog({ open, onClose, onReread, sites }: CreateMapDialogProps) {
  const navigate = useNavigate();
  const toast = useToast();
  const formId = useId();
  const subject = useOpening(open);
  const form = useDraftSave({
    name: null,
    saved: null,
    draftOf: startDraft,
    isDirty: changed,
    guard: 'pending',
    subject,
    save: ({ value }: Submitted<null, NewMapDraft, WayfindingMapCreate>) =>
      api.createWayfindingMap(value),
    // The page, and this dialog with it, is left for the map's own page.
    onSaved: (created) => {
      void navigate(`/apps/wayfinding/${created.id}`);
      toast.success(`${created.name} created`);
    },
    onFailed: (reason, { draft }) => {
      if (!isApiRequestError(reason) || reason.code !== 'validation_failed') return;
      const errors = mapErrorsFromApi(reason.details);
      if (Object.keys(errors).length > 0) form.edit({ ...draft, errors });
    },
    reread: onReread,
  });
  const { fields, errors } = form.draft;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (form.locked) return;
    const found = mapFieldErrors(fields);
    if (Object.keys(found).length > 0) {
      form.edit({ ...form.draft, errors: found });
      return;
    }
    form.edit({ ...form.draft, errors: {} });
    form.submit({
      name: fields.name.trim(),
      publicTitle: fields.publicTitle.trim(),
      siteId: fields.siteId === '' ? null : fields.siteId,
    });
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="md"
      title="Create map"
      description="Name the map, then import its file on the page that opens next."
      drafts={[form]}
      testId="wayfinding-create-dialog"
      footer={
        <>
          <Button onClick={onClose} aria-disabled={form.pending || undefined}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={formId}
            busy={form.pending}
            data-testid="wayfinding-create-submit"
          >
            Create map
          </Button>
        </>
      }
    >
      <form id={formId} className="tx-stack" noValidate onSubmit={submit}>
        <WriteErrorNotice failure={form.failure} {...CREATE_WORDS} />
        <MapFields
          draft={fields}
          errors={errors}
          locked={form.locked}
          sites={sites}
          titleEditable
          testId="wayfinding-create"
          onChange={(next) => {
            form.edit({ fields: next, errors: {} });
          }}
        />
      </form>
    </Dialog>
  );
}
