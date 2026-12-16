import type { MediaDto, WebPageDto } from '@tinnox/contracts';
import { useId, useRef, type FormEvent } from 'react';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import type { LoadState } from '../../hooks/useLoad.ts';
import { useAtOpening, useOpening } from '../../hooks/useOpening.ts';
import {
  NEW_WEB_PAGE_DRAFT,
  validateWebPageEdit,
  webPageDraftFromDto,
  detailsAllOnFields,
  webPageErrorsFromApi,
  webPageIsDirty,
  withoutErrorsOf,
  type WebPageDraft,
  type WebPageErrors,
  type WebPagePatchBody,
} from '../../lib/webPages.ts';
import { Button, Dialog, useToast, WriteErrorNotice } from '../../ui/index.ts';
import { WebPageFields, webPagesOffRefusal } from './WebPageFields.tsx';
import './webPages.css';

export interface EditWebPageDialogProps {
  /** The web page to edit; null keeps the dialog closed. Read when it opens. */
  readonly page: WebPageDto | null;
  /** Cancel, Escape, the close button, and after the change was saved. */
  readonly onClose: () => void;
  /** After the server saved the change; the dialog has closed. */
  readonly onSaved: (page: WebPageDto) => void;
  /** Reads the list again, after a save whose answer was lost (SCR-11). */
  readonly onReread: () => void;
  /** The ready images of the library, for the fallback. */
  readonly images: LoadState<readonly MediaDto[]>;
}

/** The fields as typed, with what Save and the server said about them. */
interface EditDraft {
  readonly fields: WebPageDraft;
  readonly errors: WebPageErrors;
  /** Save was pressed in this opening: the address is judged as it is typed from then on. */
  readonly attempted: boolean;
}

/** What one press of Save sends: only the fields that changed since the dialog opened (D24). */
interface Change {
  readonly id: string;
  readonly patch: WebPagePatchBody;
}

const draftOf = (page: WebPageDto | null): EditDraft => ({
  fields: page === null ? NEW_WEB_PAGE_DRAFT : webPageDraftFromDto(page),
  errors: {},
  attempted: false,
});
const isDirty = (draft: EditDraft, page: WebPageDto | null) =>
  page !== null && webPageIsDirty(draft.fields, page);

const NOT_SAVED = 'The web page was not saved';

/**
 * Edits a web page (CMS-18 section 4.4): the same fields as adding one. Only for a role with
 * `content.write`. The web page is held as it was when the dialog opened, and Save sends only
 * the fields changed since then (D24), so a field someone else changed meanwhile is kept.
 */
export function EditWebPageDialog({
  page,
  onClose,
  onSaved,
  onReread,
  images,
}: EditWebPageDialogProps) {
  const toast = useToast();
  const formId = useId();
  const summaryRef = useRef<HTMLDivElement>(null);
  // After a refused Save, focus goes to the summary, once it has rendered.
  const showSummary = () => {
    window.requestAnimationFrame(() => {
      summaryRef.current?.focus();
    });
  };
  const open = page !== null;
  const subject = useOpening(open);
  // The web page as it was when the dialog opened; it stays while the dialog fades out.
  const current = useAtOpening(subject, page);
  const form = useDraftSave({
    name: null,
    saved: current,
    draftOf,
    isDirty,
    // A change costs little to make again: leaving asks only while it is being saved.
    guard: 'pending',
    subject,
    save: ({ value }: Submitted<WebPageDto | null, EditDraft, Change>) =>
      api.patchWebPage(value.id, value.patch),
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
      // The server judged the fields: its words go to them and to the summary. The refusal's own
      // notice goes only when every detail landed on a field; any other stays in it and in the
      // summary's form-wide line.
      if (detailsAllOnFields(reason.details)) form.dismissFailure();
      form.edit({ ...draft, errors: webPageErrorsFromApi(reason.details) });
      showSummary();
    },
    reread: onReread,
  });
  const { fields, errors, attempted } = form.draft;
  const unchanged = current === null || !webPageIsDirty(fields, current);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const editedFrom = form.editedFrom();
    if (form.locked || editedFrom === null || unchanged) return;
    const result = validateWebPageEdit(fields, editedFrom);
    if (!result.ok) {
      form.edit({ ...form.draft, errors: result.errors, attempted: true });
      showSummary();
      return;
    }
    form.edit({ ...form.draft, errors: {}, attempted: true });
    if (result.value === null) return;
    form.submit({ id: editedFrom.id, patch: result.value });
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="md"
      title={current === null ? 'Edit web page' : `Edit ${current.name}`}
      description="Screens that already show the page keep the version they were given until their next push."
      drafts={[form]}
      testId="web-pages-edit-dialog"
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
            data-testid="web-pages-edit-submit"
          >
            Save web page
          </Button>
        </>
      }
    >
      <form id={formId} className="tx-stack" noValidate onSubmit={submit}>
        <WriteErrorNotice
          failure={form.failure}
          refused={NOT_SAVED}
          unconfirmed="The save could not be confirmed"
          reread="The list of web pages is read again: check whether your change shows there before you save it again."
          onDismiss={form.dismissFailure}
          renderRefusal={webPagesOffRefusal(NOT_SAVED)}
        />
        <WebPageFields
          key={subject}
          attempted={attempted}
          summaryRef={summaryRef}
          draft={fields}
          errors={errors}
          locked={form.locked}
          images={images}
          onChange={(next) => {
            form.edit({ fields: next, errors: withoutErrorsOf(errors, fields, next), attempted });
          }}
        />
      </form>
    </Dialog>
  );
}
