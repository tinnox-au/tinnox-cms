import { ABSOLUTE, type AppCreate, type AppType } from '@tinnox/contracts';
import { useId, useRef, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { useOpening } from '../../hooks/useOpening.ts';
import { createdWords } from '../../lib/writeFailure.ts';
import {
  APP_TYPE_DESCRIPTIONS,
  APP_TYPE_LABELS,
  defaultContent,
  offeredAppTypes,
} from '../../lib/apps.ts';
import { nameProblem } from '../../lib/playlistEditor.ts';
import { useSession } from '../../session/AuthenticatedSession.tsx';
import {
  Button,
  Dialog,
  Field,
  Icon,
  TextInput,
  useToast,
  WriteErrorNotice,
} from '../../ui/index.ts';
import { APP_TYPE_ICONS } from './appIcons.ts';
import './apps.css';

export interface CreateAppDialogProps {
  readonly open: boolean;
  /** Cancel, Escape and the close button. After a successful create the editor opens instead. */
  readonly onClose: () => void;
  /**
   * Reads the list again, after a create whose answer was lost (SCR-11): the dialog cannot know
   * whether the app exists, so it says to look there before creating it again.
   */
  readonly onReread: () => void;
}

/** The type and the name as chosen, with what the form's own check said about the name. */
interface NewAppDraft {
  readonly type: AppType;
  readonly name: string;
  /** The operator typed a name: choosing another type no longer replaces it. */
  readonly nameEdited: boolean;
  readonly problem: string | undefined;
}

// Nothing is stored before the app is created: every opening starts on a clock.
const START: NewAppDraft = {
  type: 'clock',
  name: APP_TYPE_LABELS.clock,
  nameEdited: false,
  problem: undefined,
};
const startDraft = (): NewAppDraft => START;
const changed = (draft: NewAppDraft) => draft.type !== START.type || draft.name !== START.name;

const CREATE_WORDS = createdWords('The app was not created', 'app', 'The list of apps');

/**
 * Asks for the type and the name of a new app, creates it with the type's starting content
 * and opens its editor. The type is a group of native radio buttons drawn as cards: one tab
 * stop, the arrow keys move the choice, Space or Enter picks the focused card. The name
 * follows the type until the operator types one.
 */
export function CreateAppDialog({ open, onClose, onReread }: CreateAppDialogProps) {
  const navigate = useNavigate();
  const toast = useToast();
  const formId = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const types = offeredAppTypes(useSession().features.directory);
  const subject = useOpening(open);
  const form = useDraftSave({
    name: null,
    saved: null,
    draftOf: startDraft,
    isDirty: changed,
    guard: 'pending',
    subject,
    save: ({ value }: Submitted<null, NewAppDraft, AppCreate>) => api.createApp(value),
    // The page, and this dialog with it, is left for the editor.
    onSaved: (created) => {
      void navigate(`/apps/${created.id}`);
      toast.success('App created');
    },
    reread: onReread,
  });
  const { draft } = form;
  const { type, name } = draft;

  const choose = (next: AppType) => {
    form.edit({ ...draft, type: next, name: draft.nameEdited ? name : APP_TYPE_LABELS[next] });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (form.locked) return;
    const invalid = nameProblem(name);
    if (invalid !== null) {
      form.edit({ ...draft, problem: invalid });
      window.requestAnimationFrame(() => {
        nameRef.current?.focus();
      });
      return;
    }
    form.edit({ ...draft, problem: undefined });
    form.submit({ name: name.trim(), content: defaultContent(type, Date.now()) });
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="md"
      title="Create app"
      description="Choose what the app shows. You set it up in the editor, which opens next."
      drafts={[form]}
      testId="apps-create-dialog"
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
            data-testid="apps-create-submit"
          >
            Create app
          </Button>
        </>
      }
    >
      <form id={formId} className="tx-stack" noValidate onSubmit={submit}>
        <WriteErrorNotice failure={form.failure} {...CREATE_WORDS} />
        <fieldset className="tx-app-types">
          <legend className="tx-field__label">Type</legend>
          <div className="tx-app-types__grid">
            {types.map((option) => (
              <label
                key={option}
                className="tx-app-type"
                data-testid={`apps-create-type-${option}`}
              >
                <input
                  type="radio"
                  name={`${formId}-type`}
                  value={option}
                  className="tx-visually-hidden"
                  checked={type === option}
                  disabled={form.locked}
                  data-autofocus={type === option || undefined}
                  onChange={() => {
                    choose(option);
                  }}
                  onKeyDown={(event) => {
                    // Enter picks the card instead of submitting the form.
                    if (event.key !== 'Enter') return;
                    event.preventDefault();
                    choose(option);
                  }}
                />
                <span className="tx-app-type__icon">
                  <Icon icon={APP_TYPE_ICONS[option]} />
                </span>
                <span className="tx-app-type__label">{APP_TYPE_LABELS[option]}</span>
                <span className="tx-app-type__text">{APP_TYPE_DESCRIPTIONS[option]}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <Field label="Name" error={draft.problem} required>
          {(control) => (
            <TextInput
              {...control}
              ref={nameRef}
              value={name}
              width="full"
              maxLength={ABSOLUTE.maxNameLength}
              autoComplete="off"
              readOnly={form.locked}
              data-testid="apps-create-name"
              onChange={(event) => {
                form.edit({
                  ...draft,
                  name: event.target.value,
                  nameEdited: true,
                  problem: undefined,
                });
              }}
            />
          )}
        </Field>
      </form>
    </Dialog>
  );
}
