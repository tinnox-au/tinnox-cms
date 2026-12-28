import type { DraftSave } from '../../../hooks/useDraftSave.ts';
import { savedWords } from '../../../lib/writeFailure.ts';
import { Button, WriteErrorNotice, Field } from '../../../ui/index.ts';
import { TagPicker, type NewTagForm, type TagsResource } from '../../shared/index.ts';
import { ReadOnlyNote } from '../../shared/ReadOnlyNote.tsx';
import { focusSaveOnDiscard } from './focusSaveOnDiscard.ts';

export interface TagsTabProps {
  /** The screen tags of the organisation (`useTags('display')`, once for the page). */
  readonly tags: TagsResource;
  /**
   * The chosen tag ids and their save, kept by the page so both outlive the tab (FCX-03).
   * Read-only for a role that may not change the screen's tags (`screen.details`): the picker
   * shows them only.
   */
  readonly form: DraftSave<readonly string[]>;
  /**
   * A tag being created in the picker, kept by the page (`useNewTag`): it joins `form`'s draft
   * when it answers. Read-only for a member who may not create screen tags
   * (`screen.setup`; `useCanOnceGiven`): then the picker offers no new tag.
   */
  readonly create?: NewTagForm;
}

/**
 * The screen's tags: choose or create them, then save. Tags group screens in the list. New
 * screen tags need `screen.setup`.
 */
export function TagsTab({ tags, form, create }: TagsTabProps) {
  const { draft: value, dirty, readOnly } = form;
  const saving = form.pending;
  // The tag being created joins the draft when it answers: the draft is not saved meanwhile.
  const held = saving || create?.pending === true;

  const save = () => {
    if (dirty && !held) form.submit();
  };

  return (
    <div className="tx-screen-detail-tags" data-testid="screen-detail-tags">
      {readOnly && <ReadOnlyNote>Editors change this screen’s tags.</ReadOnlyNote>}
      <p className="tx-screen-detail-note">
        Tags group screens, so the screens list can be filtered by them. They change nothing on the
        screen.
      </p>
      <WriteErrorNotice
        failure={form.failure}
        {...savedWords('The tags were not saved', 'The screen')}
        onDismiss={form.dismissFailure}
      />
      <Field label="Tags of this screen">
        {(control) => (
          <TagPicker
            {...control}
            tags={tags}
            value={value}
            disabled={saving}
            readOnly={readOnly}
            create={create}
            label="Tags of this screen"
            testId="screen-detail-tag-picker"
            onChange={(tagIds) => {
              form.edit(tagIds);
            }}
          />
        )}
      </Field>
      {!readOnly && (
        <div className="tx-screen-detail-form__actions">
          <Button
            variant="primary"
            busy={saving}
            aria-disabled={!dirty || held || undefined}
            onClick={save}
            data-testid="screen-detail-tags-save"
          >
            Save tags
          </Button>
          {dirty && (
            <Button
              ref={focusSaveOnDiscard}
              variant="ghost"
              aria-disabled={held || undefined}
              onClick={() => {
                if (!held) form.discard();
              }}
              data-testid="screen-detail-tags-discard"
            >
              Discard changes
            </Button>
          )}
          {dirty && <span className="tx-screen-detail-unsaved">Unsaved changes</span>}
        </div>
      )}
    </div>
  );
}
