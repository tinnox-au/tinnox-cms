import {
  ABSOLUTE,
  type TagColour,
  type TagCreate,
  type TagDto,
  type TagScope,
} from '@tinnox/contracts';
import { useRef, type FormEvent } from 'react';
import { api } from '../../api/index.ts';
import { isApiRequestError } from '../../api/client.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { useAtOpening, useOpening } from '../../hooks/useOpening.ts';
import type { ChangedFields } from '../../lib/patchOf.ts';
import {
  tagFormNameProblem,
  tagPatchFor,
  tagRefusalNameProblem,
  tagSavedMessage,
  tagScopeWords,
  type TagFormValues,
} from '../../lib/settingsView.ts';
import { suggestTagColour } from '../../lib/tagColours.ts';
import { createdWords, type WriteErrorWords } from '../../lib/writeFailure.ts';
import {
  Button,
  Chip,
  Dialog,
  Field,
  TextInput,
  useToast,
  WriteErrorNotice,
} from '../../ui/index.ts';
import { ColourSwatches } from './ColourSwatches.tsx';
import './settings.css';

/** What the dialog is for: a new tag of a scope, or a change to an existing tag. */
export type TagFormTarget =
  | { readonly mode: 'create'; readonly scope: TagScope }
  | { readonly mode: 'edit'; readonly tag: TagDto; readonly focus: 'name' | 'colour' };

export interface TagFormDialogProps {
  /** Null keeps the dialog closed. Read when it opens. */
  readonly target: TagFormTarget | null;
  /** Every tag of the organisation as last loaded: names to check, colours to suggest from. */
  readonly tags: readonly TagDto[];
  readonly onClose: () => void;
  /** After the server stored the tag; the page reloads its list. */
  readonly onSaved: (tag: TagDto) => void;
  /** Reads the list again, after a save whose answer was lost (SCR-11). */
  readonly onReread: () => void;
}

/** What the dialog works on, read once when it opens. */
interface Opening {
  readonly target: TagFormTarget | null;
  readonly tags: readonly TagDto[];
}

interface Draft {
  readonly name: string;
  readonly colour: TagColour;
  /** The name field was left, or Save pressed: its own check is shown from then on. */
  readonly touched: boolean;
  /** The server refused the name (taken in the scope). */
  readonly serverNameProblem: string | null;
}

/** What one press of Save sends: a new tag, or the fields of a tag that changed. */
type TagSave =
  | { readonly mode: 'create'; readonly body: TagCreate }
  | { readonly mode: 'edit'; readonly id: string; readonly patch: ChangedFields<TagFormValues> };

function draftFor({ target, tags }: Opening): Draft {
  const blank = { touched: false, serverNameProblem: null };
  if (target === null) return { name: '', colour: 'teal', ...blank };
  if (target.mode === 'edit') return { name: target.tag.name, colour: target.tag.colour, ...blank };
  return {
    name: '',
    colour: suggestTagColour(tags.filter((tag) => tag.scope === target.scope)),
    ...blank,
  };
}
const changed = (draft: Draft, opening: Opening) => {
  const start = draftFor(opening);
  return draft.name !== start.name || draft.colour !== start.colour;
};

// After a lost answer the page reads the list of tags again.
const CREATE_WORDS = createdWords('The tag was not created', 'tag', 'The list of tags');
const EDIT_WORDS: WriteErrorWords = {
  refused: 'The tag was not saved',
  unconfirmed: 'The change could not be confirmed',
  reread: 'The list of tags is read again: check the tag there before you save it again.',
};

/**
 * Creates a tag, or renames and recolours one: a name field, the eight colours as a radio
 * group, and a preview of the chip. A name already used in the scope is refused at the field,
 * before sending when the list shows it and from the server's 409 `conflict` otherwise. Any
 * other refusal is shown in the dialog with the server's message and error code. Nothing is
 * reported before the server has answered. The tag saves through useDraftSave (adoption plan
 * step 41a): the dialog is held while it is on its way.
 */
export function TagFormDialog({ target, tags, onClose, onSaved, onReread }: TagFormDialogProps) {
  const toast = useToast();
  const nameRef = useRef<HTMLInputElement>(null);
  const open = target !== null;
  const subject = useOpening(open);
  // The target as it was when the dialog opened; it stays while the dialog fades out.
  const opening = useAtOpening(subject, { target, tags });
  const current = opening.target;

  const scope: TagScope =
    current === null ? 'media' : current.mode === 'edit' ? current.tag.scope : current.scope;
  const words = tagScopeWords(scope);
  const form = useDraftSave({
    name: null,
    saved: opening,
    draftOf: draftFor,
    isDirty: changed,
    // A name and a colour cost little to choose again: leaving asks only while saving.
    guard: 'pending',
    subject,
    save: ({ value }: Submitted<Opening, Draft, TagSave>): Promise<TagDto> =>
      value.mode === 'create' ? api.createTag(value.body) : api.patchTag(value.id, value.patch),
    // The dialog closes on the answer: while it fades out it shows what was sent, not what it
    // opened with.
    draftAfterSave: (_answer, { draft }) => draft,
    onSaved: (saved, { value }) => {
      onSaved(saved);
      onClose();
      toast.success(
        value.mode === 'create'
          ? `${words.tag.charAt(0).toUpperCase()}${words.tag.slice(1)} “${saved.name}” created`
          : tagSavedMessage(value.patch),
      );
    },
    onFailed: (caught, { draft }) => {
      const problem = isApiRequestError(caught)
        ? tagRefusalNameProblem(scope, caught, tags.length)
        : null;
      if (problem === null) return;
      form.dismissFailure();
      form.edit({ ...draft, serverNameProblem: problem });
      nameRef.current?.focus();
    },
    // The tag may or may not be stored, or changed: the page reads its list again.
    reread: onReread,
  });
  const { draft } = form;
  const busy = form.pending;
  const selfId = current?.mode === 'edit' ? current.tag.id : null;
  const scopeTags = tags.filter((tag) => tag.scope === scope);
  const localProblem = tagFormNameProblem(draft.name, scope, scopeTags, selfId);
  const nameError =
    draft.serverNameProblem ?? (draft.touched ? (localProblem ?? undefined) : undefined);
  const editing = current?.mode === 'edit' ? current : null;
  const unchanged = editing !== null && tagPatchFor(editing.tag, draft) === null;

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (form.locked || current === null) return;
    form.edit({ ...draft, touched: true, serverNameProblem: null });
    if (localProblem !== null) {
      nameRef.current?.focus();
      return;
    }
    if (current.mode === 'create') {
      form.submit({
        mode: 'create',
        body: { scope, name: draft.name.trim(), colour: draft.colour },
      });
      return;
    }
    const patch = tagPatchFor(current.tag, draft);
    if (patch === null) {
      onClose();
      return;
    }
    form.submit({ mode: 'edit', id: current.tag.id, patch });
  };

  const title = current?.mode === 'edit' ? 'Edit tag' : `New ${words.tag}`;
  const description =
    current?.mode === 'edit'
      ? `Renaming or recolouring changes the tag everywhere it is used. ${
          current.tag.usageCount === 0
            ? 'No item carries it yet.'
            : `It is on ${current.tag.usageCount} ${current.tag.usageCount === 1 ? words.item : words.items}.`
        }`
      : `A ${words.tag} labels ${words.items} so they can be found and filtered.`;
  const previewName = draft.name.trim();

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      size="sm"
      drafts={[form]}
      className="tx-settings-tag-dialog"
      footer={
        <>
          <Button onClick={onClose} data-testid="settings-tag-form-cancel">
            Cancel
          </Button>
          <Button
            variant="primary"
            busy={busy}
            aria-disabled={unchanged || undefined}
            onClick={() => {
              if (unchanged) return;
              submit();
            }}
            data-testid="settings-tag-form-save"
          >
            {current?.mode === 'edit' ? 'Save tag' : 'Create tag'}
          </Button>
        </>
      }
    >
      <form
        className="tx-settings-tagform"
        noValidate
        onSubmit={(event) => {
          if (unchanged) {
            event.preventDefault();
            return;
          }
          submit(event);
        }}
        onKeyDown={(event) => {
          // Enter on a colour swatch saves too, as it does in the name field.
          if (
            event.key === 'Enter' &&
            event.target instanceof HTMLInputElement &&
            event.target.type === 'radio'
          ) {
            event.preventDefault();
            if (!unchanged) submit();
          }
        }}
        data-testid="settings-tag-form"
      >
        <WriteErrorNotice
          failure={form.failure}
          {...(editing === null ? CREATE_WORDS : EDIT_WORDS)}
          onDismiss={form.dismissFailure}
        />
        <Field
          label="Name"
          required
          error={nameError}
          hint={
            nameError === undefined ? `Up to ${ABSOLUTE.maxTagNameLength} characters.` : undefined
          }
        >
          {(control) => (
            <TextInput
              {...control}
              ref={nameRef}
              value={draft.name}
              maxLength={ABSOLUTE.maxTagNameLength + 20}
              autoComplete="off"
              spellCheck={false}
              data-autofocus={editing === null || editing.focus === 'name' ? '' : undefined}
              disabled={form.locked}
              onChange={(event) => {
                form.edit({ ...draft, name: event.target.value, serverNameProblem: null });
              }}
              onBlur={() => {
                if (draft.name !== '' && !draft.touched) form.edit({ ...draft, touched: true });
              }}
              data-testid="settings-tag-form-name"
            />
          )}
        </Field>
        <ColourSwatches
          value={draft.colour}
          disabled={form.locked}
          autoFocus={editing?.focus === 'colour'}
          onChange={(colour) => {
            form.edit({ ...draft, colour });
          }}
        />
        <div className="tx-settings-preview" aria-hidden="true">
          <span className="tx-settings-preview__label">Preview</span>
          {previewName === '' ? (
            <span className="tx-settings-preview__empty">Type a name to see the tag.</span>
          ) : (
            <Chip colour={draft.colour} className="tx-settings-preview__chip">
              {previewName}
            </Chip>
          )}
        </div>
      </form>
    </Dialog>
  );
}
