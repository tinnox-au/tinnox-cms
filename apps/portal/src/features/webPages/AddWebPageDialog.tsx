import type { MediaDto, WebPageCreate, WebPageDto } from '@tinnox/contracts';
import { useId, useRef, type FormEvent } from 'react';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import type { LoadState } from '../../hooks/useLoad.ts';
import { useOpening } from '../../hooks/useOpening.ts';
import {
  NEW_WEB_PAGE_DRAFT,
  validateNewWebPage,
  detailsAllOnFields,
  webPageErrorsFromApi,
  withoutErrorsOf,
  type WebPageDraft,
  type WebPageErrors,
} from '../../lib/webPages.ts';
import { createdWords } from '../../lib/writeFailure.ts';
import { Button, Dialog, useToast, WriteErrorNotice } from '../../ui/index.ts';
import { WebPageFields, webPagesOffRefusal } from './WebPageFields.tsx';
import './webPages.css';

export interface AddWebPageDialogProps {
  readonly open: boolean;
  /** Cancel, Escape, the close button, and after the web page was added. */
  readonly onClose: () => void;
  /** After the server added it; the dialog has closed. */
  readonly onAdded: (page: WebPageDto) => void;
  /**
   * Reads the list again, after an add whose answer was lost (SCR-11): the dialog cannot know
   * whether the web page exists, so it says to look there before adding it again.
   */
  readonly onReread: () => void;
  /** The ready images of the library, for the fallback. */
  readonly images: LoadState<readonly MediaDto[]>;
}

/** The fields as typed, with what Save and the server said about them. */
interface AddDraft {
  readonly fields: WebPageDraft;
  readonly errors: WebPageErrors;
  /** Save was pressed in this opening: the address is judged as it is typed from then on. */
  readonly attempted: boolean;
}

// Nothing is stored before the web page is added: every opening starts empty.
const START: AddDraft = { fields: NEW_WEB_PAGE_DRAFT, errors: {}, attempted: false };
const startDraft = (): AddDraft => START;
const changed = (draft: AddDraft) => draft.fields !== NEW_WEB_PAGE_DRAFT;

const ADD_WORDS = createdWords('The web page was not added', 'web page', 'The list of web pages');

/**
 * Adds a web page by its address (CMS-18 section 4.4): nothing is uploaded, and the screen loads
 * the page live. Only for a role with `content.write`, while the organisation's switch is on.
 */
export function AddWebPageDialog({
  open,
  onClose,
  onAdded,
  onReread,
  images,
}: AddWebPageDialogProps) {
  const toast = useToast();
  const formId = useId();
  const summaryRef = useRef<HTMLDivElement>(null);
  // After a refused Save, focus goes to the summary, once it has rendered.
  const showSummary = () => {
    window.requestAnimationFrame(() => {
      summaryRef.current?.focus();
    });
  };
  const subject = useOpening(open);
  const form = useDraftSave({
    name: null,
    saved: null,
    draftOf: startDraft,
    isDirty: changed,
    // Nothing typed here is kept elsewhere, but it costs little to type again: leaving asks only
    // while it is being saved, as for the other dialogs that create.
    guard: 'pending',
    subject,
    save: ({ value }: Submitted<null, AddDraft, WebPageCreate>) => api.createWebPage(value),
    onSaved: (created) => {
      onClose();
      onAdded(created);
      toast.success(`${created.name} added`);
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

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (form.locked) return;
    const result = validateNewWebPage(fields);
    if (!result.ok) {
      form.edit({ ...form.draft, errors: result.errors, attempted: true });
      showSummary();
      return;
    }
    form.edit({ ...form.draft, errors: {}, attempted: true });
    form.submit(result.value);
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="md"
      title="Add web page"
      description="A screen shows the page live from its own site, for its time on screen in a playlist."
      drafts={[form]}
      testId="web-pages-add-dialog"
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
            data-testid="web-pages-add-submit"
          >
            Add web page
          </Button>
        </>
      }
    >
      <form id={formId} className="tx-stack" noValidate onSubmit={submit}>
        <WriteErrorNotice
          failure={form.failure}
          {...ADD_WORDS}
          renderRefusal={webPagesOffRefusal(ADD_WORDS.refused)}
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
