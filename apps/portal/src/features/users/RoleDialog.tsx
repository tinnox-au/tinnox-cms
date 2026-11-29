import type { InviteDto, MemberDto, Role } from '@tinnox/contracts';
import { isDemotion, ROLE_LABELS } from '@tinnox/domain';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { patchOf, type ChangedFields } from '../../lib/patchOf.ts';
import { useAtOpening, useOpening } from '../../hooks/useOpening.ts';
import {
  invitesCancelledBy,
  memberLabel,
  memberRefusal,
  roleChangeConsequence,
  roleChoices,
  roleWithArticle,
  sessionsEndedLabel,
} from '../../lib/users.ts';
import { Banner, Button, Dialog, useToast, WriteErrorNotice } from '../../ui/index.ts';
import { RoleChoices } from './RoleChoices.tsx';
import './users.css';

const NOT_CHANGED = 'The role was not changed';

export interface RoleDialogProps {
  /** The member whose role changes; null keeps the dialog closed. Read when it opens. */
  readonly member: MemberDto | null;
  /** The signed-in member's role: the roles they may give (the rank rule). */
  readonly actorRole: Role;
  /** Pending invites as last loaded, to say which ones a demotion cancels. */
  readonly invites: readonly InviteDto[];
  readonly onClose: () => void;
  /** After the server changed something, or the lists turned out to be out of date. */
  readonly onChanged: () => void;
}

/** What one press of the button sends. */
interface RoleChange {
  readonly id: string;
  readonly role: Role;
  /** The role, compared with the one the dialog opened with (D24). */
  readonly patch: ChangedFields<{ readonly role: Role }>;
}

const roleOf = (member: MemberDto | null): Role => member?.role ?? 'viewer';
const roleChanged = (role: Role, member: MemberDto | null) =>
  member !== null && role !== member.role;

/** The last Owner, or a choice refused for this person, in the dialog's own words. */
function roleRefusalNotice(error: unknown) {
  if (!isApiRequestError(error) || (error.code !== 'last_owner' && error.code !== 'conflict')) {
    return null;
  }
  return (
    <Banner tone="danger" live="assertive" title={NOT_CHANGED}>
      <p>{memberRefusal(error).message}</p>
    </Banner>
  );
}

/**
 * Changes a member's role: the roles the actor may give as radio cards, the current one
 * marked, and what the change does said before it is made. A demotion signs the person out
 * everywhere and cancels the invites their new role could not send, so its button is red.
 * The last Owner and an Owner for someone who never signed in are explained in the dialog.
 * The role saves through useDraftSave (adoption plan step 41a): the dialog is held while it is
 * on its way, and a lost answer is said to be unconfirmed, after which the lists are read again
 * (SCR-11).
 */
export function RoleDialog({ member, actorRole, invites, onClose, onChanged }: RoleDialogProps) {
  const toast = useToast();
  const open = member !== null;
  const subject = useOpening(open);
  // The member as it was when the dialog opened; it stays while the dialog fades out.
  const current = useAtOpening(subject, member);
  const name = current === null ? '' : memberLabel(current);
  const form = useDraftSave({
    name: null,
    saved: current,
    draftOf: roleOf,
    isDirty: roleChanged,
    // A role costs nothing to choose again: leaving asks only while it is being saved.
    guard: 'pending',
    subject,
    save: ({ value }: Submitted<MemberDto | null, Role, RoleChange>) =>
      api.patchMember(value.id, value.patch),
    // The dialog closes on the answer: while it fades out it shows what was sent, not what it
    // opened with.
    draftAfterSave: (_answer, { draft }) => draft,
    onSaved: (answer, { base, value }) => {
      const from = base?.role ?? value.role;
      onChanged();
      onClose();
      toast.success(`${name} is now ${roleWithArticle(value.role)}`, {
        ...(isDemotion(from, value.role)
          ? { detail: sessionsEndedLabel(answer.sessionsEnded) }
          : {}),
      });
    },
    onFailed: (reason) => {
      // Not an Owner yet is about this choice; anything else refused as a conflict (removed
      // meanwhile) means the lists on the page are out of date.
      if (isApiRequestError(reason) && reason.code === 'conflict') {
        if (memberRefusal(reason).field !== 'role') onChanged();
      }
    },
    // The role may or may not have changed: the page reads its lists again.
    reread: onChanged,
  });
  const role = form.draft;
  const busy = form.pending;

  const from = current?.role ?? role;
  const unchanged = role === from;
  const demotion = isDemotion(from, role);
  const cancels =
    current === null ? 0 : demotion ? invitesCancelledBy(invites, current.id, role) : 0;
  const choices = current === null ? [] : roleChoices(actorRole, current);

  const save = () => {
    if (form.locked || current === null) return;
    const patch = patchOf({ role: current.role }, { role });
    if (patch === null) return;
    form.submit({ id: current.id, role, patch });
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="md"
      title={`Change role for ${name}`}
      drafts={[form]}
      testId="users-role-dialog"
      footer={
        <>
          <Button onClick={onClose} aria-disabled={busy || undefined}>
            Cancel
          </Button>
          <Button
            variant={demotion ? 'danger-solid' : 'primary'}
            busy={busy}
            aria-disabled={unchanged || undefined}
            onClick={save}
            data-testid="users-role-save"
          >
            {`Make ${ROLE_LABELS[role]}`}
          </Button>
        </>
      }
    >
      {current !== null && (
        <div className="tx-users-form">
          <WriteErrorNotice
            failure={form.failure}
            refused={NOT_CHANGED}
            unconfirmed="The role change could not be confirmed"
            reread={`The lists are read again: check whether ${name} is ${roleWithArticle(role)} before you try again.`}
            renderRefusal={roleRefusalNotice}
            onDismiss={form.dismissFailure}
          />
          <RoleChoices
            choices={choices}
            value={role}
            onChange={(next) => {
              // A refusal shown was about the choice before.
              form.dismissFailure();
              form.edit(next);
            }}
            disabled={form.locked}
            testIdPrefix="users-role-"
          />
          <p
            className="tx-users-consequence"
            aria-live="polite"
            data-testid="users-role-consequence"
          >
            {roleChangeConsequence(name, from, role, cancels)}
          </p>
        </div>
      )}
    </Dialog>
  );
}
