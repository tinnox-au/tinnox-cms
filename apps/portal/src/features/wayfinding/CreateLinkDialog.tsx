import {
  WAYFINDING_LINK_LABEL_MAX_LENGTH,
  type WayfindingLinkCreate,
  type WayfindingLinkDto,
  type WayfindingMapDto,
} from '@tinnox/contracts';
import { useId, type FormEvent } from 'react';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { useAtOpening, useOpening } from '../../hooks/useOpening.ts';
import { linkLabelError, noStartLabel, placeLabel } from '../../lib/wayfinding.ts';
import type { PublicPlace } from '../../lib/wayfinding.ts';
import { createdWords } from '../../lib/writeFailure.ts';
import { Button, Dialog, Field, Select, TextInput, WriteErrorNotice } from '../../ui/index.ts';
import './wayfinding.css';

export interface CreateLinkDialogProps {
  /** The map to make a link to; null keeps the dialog closed. */
  readonly map: WayfindingMapDto | null;
  /**
   * The places visitors see on the published version, by level and name: what a link may start
   * at (the server refuses any other). Null while none is known, when the link starts nowhere and
   * the visitor chooses.
   */
  readonly places: readonly PublicPlace[] | null;
  readonly onClose: () => void;
  /** After the server made the link; the dialog has closed. The page shows its code next. */
  readonly onCreated: (link: WayfindingLinkDto) => void;
  /** Reads the links again, after a create whose answer was lost (SCR-11). */
  readonly onReread: () => void;
}

interface LinkDraft {
  readonly label: string;
  /** '' for no starting place. */
  readonly startRef: string;
  /**
   * The place last chosen in this opening: it stays on offer while the published places are
   * not offered (the map withdrawn under the dialog), so that it can be kept or taken off.
   */
  readonly lastStart: PublicPlace | null;
  readonly error: string | undefined;
}

const START: LinkDraft = { label: '', startRef: '', lastStart: null, error: undefined };
const startDraft = (): LinkDraft => START;
const changed = (draft: LinkDraft) => draft.label !== '' || draft.startRef !== '';

const CREATE_WORDS = createdWords('The link was not made', 'link', 'The list of links');

/**
 * Makes a link to a map (`map.link`): a label that says where its code will be, and an optional
 * starting place, one of the places visitors see on the published version, so a phone that scans
 * the code starts there. The link's token is made by the server; its address and code are shown
 * next.
 */
export function CreateLinkDialog({
  map,
  places,
  onClose,
  onCreated,
  onReread,
}: CreateLinkDialogProps) {
  const formId = useId();
  const open = map !== null;
  const subject = useOpening(open);
  // The map as it was when the dialog opened; it stays while the dialog fades out.
  const shown = useAtOpening(subject, map);
  const form = useDraftSave({
    name: null,
    saved: null,
    draftOf: startDraft,
    isDirty: changed,
    guard: 'pending',
    subject,
    save: ({ value }: Submitted<null, LinkDraft, { mapId: string; input: WayfindingLinkCreate }>) =>
      api.createWayfindingLink(value.mapId, value.input),
    onSaved: (created) => {
      onClose();
      onCreated(created);
    },
    onFailed: (reason, { draft }) => {
      if (!isApiRequestError(reason) || reason.code !== 'validation_failed') return;
      const label = reason.details.find((detail) => detail.path === 'label');
      if (label !== undefined) form.edit({ ...draft, error: label.message });
    },
    reread: onReread,
  });
  const { label, error } = form.draft;
  // What the picker shows is what is sent, also when the page reads the map again under the open
  // dialog. A place the version published now lacks is gone, and said to be. When the places are
  // no longer offered (the map was withdrawn), the place chosen before stays on offer, to keep or
  // to take off: with nothing published the server takes it unchecked (`requireShownStart`).
  const { lastStart } = form.draft;
  const offered = places ?? (lastStart === null ? [] : [lastStart]);
  const chosen = offered.find((place) => place.ref === form.draft.startRef);
  const kept = places === null && chosen !== undefined;
  const startRef = chosen?.ref ?? '';
  const startGone = places !== null && form.draft.startRef !== '' && chosen === undefined;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (form.locked || shown === null) return;
    const problem = linkLabelError(label);
    if (problem !== undefined) {
      form.edit({ ...form.draft, error: problem });
      return;
    }
    form.edit({ ...form.draft, error: undefined });
    form.submit({
      mapId: shown.id,
      input: { label: label.trim(), startRef: startRef === '' ? null : startRef },
    });
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="md"
      title="Make a link"
      description="Each place a code is shown gets a link of its own, so one can be revoked without the others."
      drafts={[form]}
      testId="wayfinding-link-dialog"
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
            data-testid="wayfinding-link-submit"
          >
            Make link
          </Button>
        </>
      }
    >
      <form id={formId} className="tx-stack" noValidate onSubmit={submit}>
        <WriteErrorNotice failure={form.failure} {...CREATE_WORDS} />
        <Field
          label="Label"
          hint="Where the code will be: “Main entrance sign”, “Gate 3 screen”. Visitors never see it."
          error={error}
          required
        >
          {(control) => (
            <TextInput
              {...control}
              value={label}
              width="full"
              maxLength={WAYFINDING_LINK_LABEL_MAX_LENGTH}
              autoComplete="off"
              readOnly={form.locked}
              data-testid="wayfinding-link-label"
              onChange={(event) => {
                form.edit({ ...form.draft, label: event.target.value, error: undefined });
              }}
            />
          )}
        </Field>
        <Field
          label="Starting place"
          hint={
            kept
              ? 'The published places are not offered now, as after the map is withdrawn. The place you chose is kept, or choose “None”. With no version published, the link is made as it is, and a version that does not show this place cannot be published until the link is revoked.'
              : places === null
                ? (shown?.publishedVersionId ?? null) === null
                  ? 'Once a version is published, a link can start at one of its places.'
                  : 'The published version’s places are not here yet: they are loading or could not be read. Reload the page to try again, or make the link with no starting place.'
                : startGone
                  ? 'The place you chose is not on the version published now. Choose the starting place again, or make the link with none.'
                  : 'A phone that scans the code starts its route here. Only places visitors see are offered. It cannot be changed later.'
          }
          optional
        >
          {(control) => (
            <Select
              {...control}
              value={startRef}
              disabled={form.locked || (places === null && lastStart === null)}
              data-testid="wayfinding-link-start"
              onChange={(event) => {
                const { value } = event.target;
                form.edit({
                  ...form.draft,
                  startRef: value,
                  lastStart: offered.find((place) => place.ref === value) ?? lastStart,
                });
              }}
            >
              <option value="">{noStartLabel(places ?? [])}</option>
              {offered.map((place) => (
                <option key={place.ref} value={place.ref}>
                  {placeLabel(place)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </form>
    </Dialog>
  );
}
