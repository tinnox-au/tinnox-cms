import type { SiteDto, WayfindingMapDto } from '@tinnox/contracts';
import { useId, type FormEvent } from 'react';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import type { LoadState } from '../../hooks/useLoad.ts';
import { useAtOpening, useOpening } from '../../hooks/useOpening.ts';
import { patchOf, type ChangedFields } from '../../lib/patchOf.ts';
import {
  EMPTY_MAP_FIELDS,
  mapErrorsFromApi,
  mapFieldErrors,
  type MapFieldErrors,
  type MapFieldsDraft,
} from '../../lib/wayfinding.ts';
import { savedWords } from '../../lib/writeFailure.ts';
import { Button, Dialog, useToast, WriteErrorNotice } from '../../ui/index.ts';
import { MapFields } from './MapFields.tsx';
import './wayfinding.css';

export interface MapDetailsDialogProps {
  /** The map to edit; null keeps the dialog closed. Read when it opens. */
  readonly map: WayfindingMapDto | null;
  /**
   * Whether the reader may change the title visitors see (`map.publish`, decision W4, agreed on
   * 19 December 2026). Renaming and the site need `map.write` alone.
   */
  readonly titleEditable: boolean;
  readonly sites: LoadState<readonly SiteDto[]>;
  readonly onClose: () => void;
  /** After the server saved the change; the dialog has closed. */
  readonly onSaved: (map: WayfindingMapDto) => void;
  /** Reads the map again, after a save whose answer was lost (SCR-11). */
  readonly onReread: () => void;
}

/** A map's fields as the PATCH route takes them. */
interface MapPatchFields {
  readonly name: string;
  readonly publicTitle: string;
  readonly siteId: string | null;
}

interface DetailsDraft {
  readonly fields: MapFieldsDraft;
  readonly errors: MapFieldErrors;
}

/** What one press of Save sends: only the fields changed since the dialog opened (D24). */
interface Change {
  readonly id: string;
  readonly patch: ChangedFields<MapPatchFields>;
}

const fieldsOf = (map: WayfindingMapDto): MapPatchFields => ({
  name: map.name,
  publicTitle: map.publicTitle,
  siteId: map.siteId,
});

/** The typed fields tidied as the server stores them, so that typing a value back is no change. */
const tidied = (fields: MapFieldsDraft): MapPatchFields => ({
  name: fields.name.trim(),
  publicTitle: fields.publicTitle.trim(),
  siteId: fields.siteId === '' ? null : fields.siteId,
});

const draftOf = (map: WayfindingMapDto | null): DetailsDraft => ({
  fields:
    map === null
      ? EMPTY_MAP_FIELDS
      : { name: map.name, publicTitle: map.publicTitle, siteId: map.siteId ?? '' },
  errors: {},
});
const isDirty = (draft: DetailsDraft, map: WayfindingMapDto | null) =>
  map !== null && patchOf(fieldsOf(map), tidied(draft.fields)) !== null;

const SAVE_WORDS = savedWords('The map was not saved', 'The map');

/**
 * Renames a map, changes its site (`map.write`) and, for an Admin or Owner, the title visitors
 * see (`map.publish`). The map is held as it was when the dialog opened, and Save sends only the
 * fields changed since then (D24). A new title reaches visitors at once: the public title is not
 * part of a version.
 */
export function MapDetailsDialog({
  map,
  titleEditable,
  sites,
  onClose,
  onSaved,
  onReread,
}: MapDetailsDialogProps) {
  const toast = useToast();
  const formId = useId();
  const open = map !== null;
  const subject = useOpening(open);
  // The map as it was when the dialog opened; it stays while the dialog fades out.
  const current = useAtOpening(subject, map);
  const form = useDraftSave({
    name: null,
    saved: current,
    draftOf,
    isDirty,
    guard: 'pending',
    subject,
    save: ({ value }: Submitted<WayfindingMapDto | null, DetailsDraft, Change>) =>
      api.patchWayfindingMap(value.id, value.patch),
    // The dialog closes on the answer: while it fades out it shows what was sent.
    draftAfterSave: (_answer, { draft }) => draft,
    onSaved: (saved) => {
      onClose();
      onSaved(saved);
      toast.success(`${saved.name} saved`);
    },
    onFailed: (reason, { draft }) => {
      if (!isApiRequestError(reason) || reason.code !== 'validation_failed') return;
      const errors = mapErrorsFromApi(reason.details);
      if (Object.keys(errors).length > 0) form.edit({ ...draft, errors });
    },
    reread: onReread,
  });
  const { fields, errors } = form.draft;
  const unchanged = current === null || !isDirty(form.draft, current);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const editedFrom = form.editedFrom();
    if (form.locked || editedFrom === null || unchanged) return;
    const found = mapFieldErrors(fields);
    if (Object.keys(found).length > 0) {
      form.edit({ ...form.draft, errors: found });
      return;
    }
    form.edit({ ...form.draft, errors: {} });
    const patch = patchOf(fieldsOf(editedFrom), tidied(fields));
    if (patch === null) return;
    form.submit({ id: editedFrom.id, patch });
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="md"
      title={current === null ? 'Edit map details' : `Edit ${current.name}`}
      description="A new public title shows on every phone that opens the map from now on."
      drafts={[form]}
      testId="wayfinding-details-dialog"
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
            aria-disabled={unchanged || undefined}
            data-testid="wayfinding-details-submit"
          >
            Save details
          </Button>
        </>
      }
    >
      <form id={formId} className="tx-stack" noValidate onSubmit={submit}>
        <WriteErrorNotice failure={form.failure} {...SAVE_WORDS} onDismiss={form.dismissFailure} />
        <MapFields
          draft={fields}
          errors={errors}
          locked={form.locked}
          sites={sites}
          titleEditable={titleEditable}
          testId="wayfinding-details"
          onChange={(next) => {
            form.edit({ fields: next, errors: {} });
          }}
        />
      </form>
    </Dialog>
  );
}
