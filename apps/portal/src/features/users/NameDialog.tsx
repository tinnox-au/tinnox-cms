import { ABSOLUTE, type InviteDto, type MemberDto } from '@tinnox/contracts';
import { useId, useRef, type FormEvent } from 'react';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { useAtOpening, useOpening } from '../../hooks/useOpening.ts';
import { patchOf, type ChangedFields } from '../../lib/patchOf.ts';
import { memberLabel, memberNameProblem, memberRefusal } from '../../lib/users.ts';
import {
  Banner,
  Button,
  Dialog,
  Field,
  TextInput,
  useToast,
  WriteErrorNotice,
} from '../../ui/index.ts';
import './users.css';

export interface NameDialogProps {
  /** The member to rename; null keeps the dialog closed. Read when it opens. */
  readonly member: MemberDto | null;
  /** Every member as last loaded, removed ones included: a name used before is refused. */
  readonly members: readonly MemberDto[];
  /** Pending invites as last loaded: their names are taken until TINNOX closes them. */
  readonly invites: readonly InviteDto[];
  readonly onClose: () => void;
  /** After the server changed the name, or the lists turned out to be out of date. */
  readonly onChanged: () => void;
}

const NOT_CHANGED = 'The name was not changed';

/** The name as typed, with what the form's own check and the server said about it. */
interface NameDraft {
  readonly name: string;
  /** Save was pressed: the form's own check is shown from then on. */
  readonly submitted: boolean;
  /** The server refused the name itself (taken, or not one it accepts). */
  readonly serverProblem: string | null;
}

/** What one press of Save sends. */
interface Rename {
  readonly id: string;
  readonly name: string;
  /** The name, compared with the one the dialog opened with (D24). */
  readonly patch: ChangedFields<{ readonly displayName: string }>;
}

const draftOf = (member: MemberDto | null): NameDraft => ({
  name: member?.displayName ?? '',
  submitted: false,
  serverProblem: null,
});
const nameChanged = (draft: NameDraft, member: MemberDto | null) =>
  member !== null && draft.name.trim() !== (member.displayName ?? '');

/** A refusal about the dialog as a whole (removed meanwhile, for example), in its own words. */
function memberRefusalNotice(error: unknown) {
  if (!isApiRequestError(error) || error.code !== 'conflict') return null;
  return (
    <Banner tone="danger" live="assertive" title={NOT_CHANGED}>
      <p>{memberRefusal(error).message}</p>
    </Banner>
  );
}

/**
 * Corrects a member's name, or gives an unnamed member their first one. The new name shows
 * everywhere, for past events too. Only a correction of a set name is marked "renamed" in the
 * audit log (membership.display_name_changed_at, migration 0013), so the dialog says so only
 * then. A name another member has, or had, is refused at the field. The name saves through
 * useDraftSave (adoption plan step 41a): the dialog is held while it is on its way, and a lost
 * answer is said to be unconfirmed, after which the lists are read again (SCR-11).
 */
export function NameDialog({ member, members, invites, onClose, onChanged }: NameDialogProps) {
  const toast = useToast();
  const formId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const open = member !== null;
  const subject = useOpening(open);
  // The member as it was when the dialog opened; it stays while the dialog fades out.
  const current = useAtOpening(subject, member);
  const form = useDraftSave({
    name: null,
    saved: current,
    draftOf,
    isDirty: nameChanged,
    // A name costs nothing to type again: leaving asks only while it is being saved.
    guard: 'pending',
    subject,
    save: ({ value }: Submitted<MemberDto | null, NameDraft, Rename>) =>
      api.patchMember(value.id, value.patch),
    // The dialog closes on the answer: while it fades out it shows what was sent, not what it
    // opened with.
    draftAfterSave: (_answer, { draft }) => draft,
    onSaved: (_answer, { value }) => {
      onChanged();
      onClose();
      toast.success(`Name changed to “${value.name}”`);
    },
    onFailed: (reason, { draft }) => {
      if (!isApiRequestError(reason)) return;
      if (reason.code !== 'conflict' && reason.code !== 'validation_failed') return;
      const words = memberRefusal(reason);
      if (words.field === 'displayName') {
        form.dismissFailure();
        form.edit({ ...draft, serverProblem: words.message });
        inputRef.current?.focus();
        return;
      }
      // Removed meanwhile, for example: the lists on the page are out of date.
      if (reason.code === 'conflict') onChanged();
    },
    // The name may or may not have changed: the page reads its lists again.
    reread: onChanged,
  });
  const { name, submitted, serverProblem } = form.draft;
  const busy = form.pending;

  const unchanged = current !== null && name.trim() === (current.displayName ?? '');
  const localProblem =
    current === null ? null : memberNameProblem(name, members, invites, current.id);
  const fieldError = serverProblem ?? (submitted ? (localProblem ?? undefined) : undefined);

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (form.locked || current === null || unchanged) return;
    form.edit({ ...form.draft, submitted: true, serverProblem: null });
    if (localProblem !== null) {
      inputRef.current?.focus();
      return;
    }
    // An unnamed member compares as an empty name, which the check above never lets through.
    const patch = patchOf({ displayName: current.displayName ?? '' }, { displayName: name.trim() });
    if (patch === null) return;
    form.submit({ id: current.id, name: name.trim(), patch });
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      title={current === null ? 'Correct name' : `Correct the name of ${memberLabel(current)}`}
      description={
        current !== null && current.displayName !== null
          ? 'The new name shows here, in activity and in the audit log, for past events too. The audit log marks the person as renamed.'
          : 'The name shows here, in activity and in the audit log, for past events too.'
      }
      drafts={[form]}
      testId="users-name-dialog"
      footer={
        <>
          <Button onClick={onClose} aria-disabled={busy || undefined}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={formId}
            busy={busy}
            aria-disabled={unchanged || undefined}
            data-testid="users-name-save"
          >
            Save name
          </Button>
        </>
      }
    >
      <form id={formId} className="tx-users-form" noValidate onSubmit={submit}>
        <WriteErrorNotice
          failure={form.failure}
          refused={NOT_CHANGED}
          unconfirmed="The name change could not be confirmed"
          reread={`The lists are read again: check whether the name is “${name.trim()}” before you try again.`}
          renderRefusal={memberRefusalNotice}
          onDismiss={form.dismissFailure}
        />
        <Field
          label="Name"
          required
          error={fieldError}
          hint={fieldError === undefined ? 'Up to 120 characters.' : undefined}
        >
          {(control) => (
            <TextInput
              {...control}
              ref={inputRef}
              value={name}
              maxLength={ABSOLUTE.maxNameLength + 20}
              autoComplete="off"
              data-autofocus
              readOnly={form.locked}
              onChange={(event) => {
                form.edit({ ...form.draft, name: event.target.value, serverProblem: null });
              }}
              data-testid="users-name-input"
            />
          )}
        </Field>
      </form>
    </Dialog>
  );
}
