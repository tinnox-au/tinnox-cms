import type { DraftSave } from '../../../hooks/useDraftSave.ts';
import { useCan } from '../../../session/AuthenticatedSession.tsx';
import { Button, ErrorNotice, Field } from '../../../ui/index.ts';
import { TagPicker, type TagsResource } from '../../shared/index.ts';
import { ReadOnlyNote } from '../../shared/ReadOnlyNote.tsx';

export interface TagsTabProps {
  /** The screen tags of the organisation (`useTags('display')`, once for the page). */
  readonly tags: TagsResource;
  /**
   * The chosen tag ids and their save, kept by the page so both outlive the tab (FCX-03).
   * Read-only for a role that may not change the screen's tags (`screen.details`): the picker
   * shows them only.
   */
  readonly form: DraftSave<readonly string[]>;
}

/**
 * The screen's tags: choose or create them, then save. Tags group screens in the list. New
 * screen tags need `screen.setup`.
 */
export function TagsTab({ tags, form }: TagsTabProps) {
  const canCreate = useCan('screen.setup');
  const { draft: value, dirty, readOnly } = form;
  const saving = form.pending;

  const save = () => {
    if (dirty) form.submit();
  };

  return (
    <div className="tx-screen-detail-tags" data-testid="screen-detail-tags">
      {readOnly && <ReadOnlyNote>Editors change this screen’s tags.</ReadOnlyNote>}
      <p className="tx-screen-detail-note">
        Tags group screens, so the screens list can be filtered by them. They change nothing on the
        screen.
      </p>
      {form.failure !== null && (
        <ErrorNotice
          error={form.failure.error}
          title="The tags were not saved"
          onDismiss={form.dismissFailure}
        />
      )}
      <Field label="Tags of this screen">
        {(control) => (
          <TagPicker
            {...control}
            tags={tags}
            value={value}
            disabled={saving}
            readOnly={readOnly}
            allowCreate={canCreate}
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
            aria-disabled={!dirty || undefined}
            onClick={save}
            data-testid="screen-detail-tags-save"
          >
            Save tags
          </Button>
          {dirty && (
            <Button
              variant="ghost"
              aria-disabled={saving || undefined}
              onClick={form.discard}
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
