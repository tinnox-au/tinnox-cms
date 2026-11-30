import {
  ALERT_CONFIRM_TTL_DAYS,
  AlertEmailSchema,
  type AlertRecipientDto,
} from '@tinnox/contracts';
import { useId, useRef, type FormEvent } from 'react';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { useOpening } from '../../hooks/useOpening.ts';
import { inviteEmailProblem } from '../../lib/users.ts';
import type { WriteErrorWords } from '../../lib/writeFailure.ts';
import { Button, Dialog, Field, TextInput, useToast, WriteErrorNotice } from '../../ui/index.ts';

export interface AddAlertAddressDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /** After the server stored the address, or may have; the page reads the list again. */
  readonly onSaved: () => void;
}

/** The address as typed, with what the form's own check and the server said about it. */
interface AddressDraft {
  readonly email: string;
  /** Add was pressed: the form's own check is shown from then on. */
  readonly submitted: boolean;
  /** The server refused the address itself (taken, or not one it accepts). */
  readonly serverProblem: string | null;
}

// Nothing is stored before the address is added: every opening starts empty.
const START: AddressDraft = { email: '', submitted: false, serverProblem: null };
const startDraft = (): AddressDraft => START;
const typed = (draft: AddressDraft) => draft.email.trim() !== '';

/**
 * What the dialog says when the address was not added. After a lost answer the list is read
 * again (CLI-2 of the group C review, decided in adoption plan step 41a): if the address was
 * stored it shows as waiting, and adding it again would be refused as already listed. After the
 * API's 500 `commit_outcome_unknown` the server sent no confirmation e-mail at all, since it mails
 * only once the address is known to be stored (D9), so the hint to remove it and add it again is
 * the one way to get the link sent; after a lost answer of any other kind the e-mail may or may
 * not have gone, and the hint holds for when none arrives.
 */
const ADD_WORDS: WriteErrorWords = {
  refused: 'The address was not added',
  unconfirmed: 'The new address could not be confirmed',
  reread: (error) =>
    isApiRequestError(error) && error.code === 'commit_outcome_unknown'
      ? 'The list is read again. No confirmation e-mail was sent: if the address is listed as waiting, remove it and add it again so that its owner gets the link.'
      : 'The list is read again. If the address is listed as waiting and its owner gets no confirmation e-mail, remove it and add it again.',
};

/**
 * "Add address": one e-mail address for the organisation's alert list. The server sends it a
 * confirmation link; it receives no alert until its owner opens that link. The address saves
 * through useDraftSave (adoption plan step 41a): the dialog is held while it is on its way.
 */
export function AddAlertAddressDialog({ open, onClose, onSaved }: AddAlertAddressDialogProps) {
  const toast = useToast();
  const formId = useId();
  const emailRef = useRef<HTMLInputElement>(null);
  const form = useDraftSave({
    name: null,
    saved: null,
    draftOf: startDraft,
    isDirty: typed,
    // An address costs nothing to type again: leaving asks only while it is being added.
    guard: 'pending',
    subject: useOpening(open),
    save: ({ value }: Submitted<null, AddressDraft, string>): Promise<AlertRecipientDto> =>
      api.addAlertRecipient(value),
    // The dialog closes on the answer: while it fades out it shows what was sent, not what it
    // opened with.
    draftAfterSave: (_answer, { draft }) => draft,
    onSaved: (created) => {
      onSaved();
      onClose();
      toast.success(`Confirmation e-mail sent to ${created.email}`, {
        detail: `It receives alerts once its owner opens the link, within ${ALERT_CONFIRM_TTL_DAYS} days.`,
      });
    },
    onFailed: (reason, { draft, value }) => {
      if (!isApiRequestError(reason)) return;
      if (reason.details.some((detail) => detail.path === 'email')) {
        form.dismissFailure();
        form.edit({
          ...draft,
          serverProblem:
            reason.code === 'conflict'
              ? 'This address is already on the alert list.'
              : 'The server did not accept this address. Enter one like name@example.com.',
        });
        emailRef.current?.focus();
        return;
      }
      // Stored, but its link was not sent: the list shows it waiting; say so and close.
      if (reason.code === 'confirmation_not_sent') {
        // The hook stored it as a refusal; the closing dialog must not say "not added" as it fades.
        form.dismissFailure();
        onSaved();
        onClose();
        toast.warn(`${value.toLowerCase()} was added, but its confirmation e-mail was not sent`, {
          detail: 'Remove the address and add it again later.',
        });
      }
    },
    // The address may be stored after a lost answer: the page reads the list again.
    reread: onSaved,
  });
  const { email, submitted, serverProblem } = form.draft;

  // The API's check: an invite address without name, group, list or quoted forms.
  const problem =
    email.trim() === ''
      ? 'Enter an e-mail address.'
      : (inviteEmailProblem(email) ??
        (AlertEmailSchema.safeParse(email).success
          ? null
          : 'Enter a plain address like name@example.com, without spaces or < > ( ) [ ] \\ , ; : ".'));
  const shown = serverProblem ?? (submitted ? (problem ?? undefined) : undefined);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (form.locked) return;
    form.edit({ ...form.draft, submitted: true, serverProblem: null });
    if (problem !== null) {
      emailRef.current?.focus();
      return;
    }
    form.submit(email.trim());
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="md"
      title="Add address"
      description="Screen alerts go to every confirmed address on the list."
      drafts={[form]}
      testId="settings-alerts-add-dialog"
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
            data-testid="settings-alerts-add-submit"
          >
            Add address
          </Button>
        </>
      }
    >
      <form id={formId} className="tx-stack" noValidate onSubmit={submit}>
        <WriteErrorNotice failure={form.failure} {...ADD_WORDS} onDismiss={form.dismissFailure} />
        <Field
          label="E-mail address"
          required
          error={shown}
          hint={`Its owner receives a link to confirm it, valid for ${ALERT_CONFIRM_TTL_DAYS} days. Nothing else is sent until then.`}
        >
          {(control) => (
            <TextInput
              {...control}
              ref={emailRef}
              type="email"
              inputMode="email"
              spellCheck={false}
              autoComplete="off"
              value={email}
              width="full"
              maxLength={274}
              data-autofocus
              readOnly={form.locked}
              onChange={(event) => {
                form.edit({ ...form.draft, email: event.target.value, serverProblem: null });
              }}
              data-testid="settings-alerts-add-email"
            />
          )}
        </Field>
      </form>
    </Dialog>
  );
}
