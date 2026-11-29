import {
  ABSOLUTE,
  inviteReference,
  type InviteCreate,
  type InviteDto,
  type InviteRole,
  type MemberDto,
  type Role,
} from '@tinnox/contracts';
import { grantableRoles } from '@tinnox/domain';
import { useId, useRef, type FormEvent } from 'react';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { useOpening } from '../../hooks/useOpening.ts';
import {
  inviteEmailProblem,
  inviteNameProblem,
  inviteRoleChoices,
  memberRefusal,
} from '../../lib/users.ts';
import type { WriteErrorWords } from '../../lib/writeFailure.ts';
import { Button, Dialog, Field, TextInput, useToast, WriteErrorNotice } from '../../ui/index.ts';
import { RoleChoices } from './RoleChoices.tsx';
import './users.css';

export interface InviteDialogProps {
  readonly open: boolean;
  /** The signed-in member's role: the roles they may invite with (the rank rule). */
  readonly actorRole: Role;
  /** As last loaded, to refuse a name in use before sending; the API checks again. */
  readonly members: readonly MemberDto[];
  readonly invites: readonly InviteDto[];
  readonly onClose: () => void;
  /** After the server stored the invite, or may have; the page reloads its lists. */
  readonly onSaved: () => void;
}

type FieldName = 'name' | 'email';

/** The invite as typed, with what the form's own check and the server said about it. */
interface InviteDraft {
  readonly name: string;
  readonly email: string;
  readonly role: InviteRole;
  /** Request was pressed: the form's own checks are shown from then on. */
  readonly submitted: boolean;
  /** A field the server refused, with its words. */
  readonly serverProblem: { readonly field: FieldName; readonly message: string } | null;
}

// Nothing is stored before the invite is saved: every opening starts empty, as a Viewer.
const START: InviteDraft = {
  name: '',
  email: '',
  role: 'viewer',
  submitted: false,
  serverProblem: null,
};
const startDraft = (): InviteDraft => START;
const typed = (draft: InviteDraft) => draft.name.trim() !== '' || draft.email.trim() !== '';

/**
 * After a lost answer the lists are read again, so the page shows the invite if it was stored,
 * and a second try meets the name check here instead of a clash with itself.
 */
const INVITE_WORDS: WriteErrorWords = {
  refused: 'The invite was not saved',
  unconfirmed: 'The invite could not be confirmed',
  reread:
    'The lists are read again: look for the invite under Pending invites before you request it again.',
};

/**
 * "Invite person": the name, the work e-mail address and the role of someone TINNOX is to set
 * up. TINNOX CMS sends no e-mail; the request waits for TINNOX, who sets the person up and
 * sends their sign-in details. Problems the page can see are shown at the field before
 * anything is sent; the server's field refusals land on the same fields. The invite saves
 * through useDraftSave (adoption plan step 41a): the dialog is held while it is on its way.
 */
export function InviteDialog({
  open,
  actorRole,
  members,
  invites,
  onClose,
  onSaved,
}: InviteDialogProps) {
  const toast = useToast();
  const formId = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const focus = (field: FieldName) => {
    (field === 'name' ? nameRef : emailRef).current?.focus();
  };
  const form = useDraftSave({
    name: null,
    saved: null,
    draftOf: startDraft,
    isDirty: typed,
    // Typed words cost little to type again: leaving asks only while the invite is being saved.
    guard: 'pending',
    subject: useOpening(open),
    save: ({ value }: Submitted<null, InviteDraft, InviteCreate>) => api.createInvite(value),
    // The dialog closes on the answer: while it fades out it shows what was sent, not what it
    // opened with.
    draftAfterSave: (_answer, { draft }) => draft,
    onSaved: (created) => {
      onSaved();
      onClose();
      toast.success(`Invite for ${created.name} saved`, {
        detail: `Waiting for TINNOX. Reference ${inviteReference(created.id)}.`,
      });
    },
    onFailed: (reason, { draft }) => {
      const refusal =
        isApiRequestError(reason) &&
        (reason.code === 'conflict' || reason.code === 'validation_failed')
          ? memberRefusal(reason)
          : null;
      if (refusal !== null && (refusal.field === 'name' || refusal.field === 'email')) {
        form.dismissFailure();
        form.edit({ ...draft, serverProblem: { field: refusal.field, message: refusal.message } });
        focus(refusal.field);
      }
    },
    // The server may have stored it: the page reads its lists again.
    reread: onSaved,
  });
  const { name, email, role, submitted, serverProblem } = form.draft;
  const busy = form.pending;

  const nameProblem = inviteNameProblem(name, members, invites);
  const emailProblem = inviteEmailProblem(email);
  const shown = (field: FieldName, local: string | null): string | undefined => {
    if (serverProblem?.field === field) return serverProblem.message;
    return submitted ? (local ?? undefined) : undefined;
  };
  const change = (next: Partial<InviteDraft>, field?: FieldName) => {
    const current = form.draft;
    form.edit({
      ...current,
      ...next,
      serverProblem: current.serverProblem?.field === field ? null : current.serverProblem,
    });
  };

  const choices = inviteRoleChoices(actorRole).map((option) => ({
    role: option,
    current: false,
    disabledReason: null,
  }));
  const ownerNote = grantableRoles(actorRole, 'change').includes('owner');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (form.locked) return;
    form.edit({ ...form.draft, submitted: true, serverProblem: null });
    if (nameProblem !== null) {
      focus('name');
      return;
    }
    if (emailProblem !== null) {
      focus('email');
      return;
    }
    form.submit({ name: name.trim(), email: email.trim(), role });
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="md"
      title="Invite person"
      description="TINNOX sets the person up and sends them their sign-in details. TINNOX CMS sends no e-mail."
      drafts={[form]}
      testId="users-invite-dialog"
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
            data-testid="users-invite-submit"
          >
            Request invite
          </Button>
        </>
      }
    >
      <form id={formId} className="tx-users-form" noValidate onSubmit={submit}>
        <WriteErrorNotice
          failure={form.failure}
          {...INVITE_WORDS}
          onDismiss={form.dismissFailure}
        />
        <Field
          label="Name"
          required
          error={shown('name', nameProblem)}
          hint="Up to 120 characters, as it should appear in TINNOX CMS. No two people here can share a name."
        >
          {(control) => (
            <TextInput
              {...control}
              ref={nameRef}
              value={name}
              width="full"
              maxLength={ABSOLUTE.maxNameLength + 20}
              autoComplete="off"
              data-autofocus
              readOnly={form.locked}
              onChange={(event) => {
                change({ name: event.target.value }, 'name');
              }}
              data-testid="users-invite-name"
            />
          )}
        </Field>
        <Field
          label="Work e-mail"
          required
          error={shown('email', emailProblem)}
          hint="TINNOX uses it once, to set up the sign-in account. It is deleted when the invite closes."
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
              readOnly={form.locked}
              onChange={(event) => {
                change({ email: event.target.value }, 'email');
              }}
              data-testid="users-invite-email"
            />
          )}
        </Field>
        <RoleChoices
          choices={choices}
          value={role}
          onChange={(next) => {
            // The choices are invite roles only.
            if (next !== 'owner') change({ role: next });
          }}
          disabled={form.locked}
          testIdPrefix="users-invite-role-"
          note={
            ownerNote
              ? 'To make someone an Owner, invite them as an Admin and promote them after their first sign-in.'
              : undefined
          }
        />
      </form>
    </Dialog>
  );
}
