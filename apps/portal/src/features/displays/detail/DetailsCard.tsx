import type { DisplayDto, SiteDto } from '@tinnox/contracts';
import { useRef, useState, type FormEvent } from 'react';
import {
  descriptionCountLabel,
  SCREEN_NAME_MAX,
  validateScreenDetails,
  type ScreenDetailsErrors,
  type ScreenDetailsField,
} from '../../../lib/screenDetail.ts';
import { savedWords } from '../../../lib/writeFailure.ts';
import { Copy } from '../../../ui/icons.ts';
import {
  Button,
  Card,
  CardHeader,
  WriteErrorNotice,
  Fact,
  Facts,
  Field,
  IconButton,
  TextInput,
  Textarea,
  useToast,
} from '../../../ui/index.ts';
import { ReadOnlyNote } from '../../shared/ReadOnlyNote.tsx';
import { focusSaveOnDiscard } from './focusSaveOnDiscard.ts';
import type { DetailsForm } from './useScreenDrafts.ts';

export interface DetailsCardProps {
  readonly display: DisplayDto;
  readonly site: SiteDto | null;
  /**
   * The form as typed and its save, kept by the page. Read-only for a role that may not change
   * the name and description: the form shows them and sends nothing.
   */
  readonly form: DetailsForm;
}

/** Name and description (an inline form with its own Save), and the facts that do not change. */
export function DetailsCard({ display, site, form }: DetailsCardProps) {
  const toast = useToast();
  const { draft: values, dirty, locked, readOnly } = form;
  const saving = form.pending;
  const [errors, setErrors] = useState<ScreenDetailsErrors>({});
  const formRef = useRef<HTMLFormElement>(null);

  // While a save runs the form is read-only (`form.edit` refuses): its answer replaces the
  // draft, so anything typed meanwhile would be lost without a word.
  const set = (field: ScreenDetailsField, value: string) => {
    if (!form.edit({ ...values, [field]: value })) return;
    setErrors((previous) => {
      const next = { ...previous };
      delete next[field];
      return next;
    });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    // Enter in the name field submits the form too: read-only, it sends nothing.
    if (readOnly || saving) return;
    const result = validateScreenDetails(values, display);
    if (!result.ok) {
      setErrors(result.errors);
      window.requestAnimationFrame(() => {
        formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      });
      return;
    }
    setErrors({});
    if (result.value === null) {
      // Only spaces or line endings differ from what is stored.
      form.discard();
      return;
    }
    form.submit(result.value);
  };

  const discard = () => {
    if (form.discard()) setErrors({});
  };

  const copyId = () => {
    navigator.clipboard.writeText(display.id).then(
      () => toast.success('Screen ID copied'),
      () => toast.warn('The screen ID could not be copied. Select it and copy it instead.'),
    );
  };

  return (
    <Card
      as="section"
      className="tx-screen-detail-card"
      aria-labelledby="screen-detail-details-title"
    >
      <CardHeader id="screen-detail-details-title" title="Details" size="title" />
      <form
        ref={formRef}
        className="tx-screen-detail-form"
        noValidate
        onSubmit={submit}
        aria-labelledby="screen-detail-details-title"
        data-testid="screen-detail-details-form"
      >
        {readOnly && <ReadOnlyNote>Editors change the screen’s name and description.</ReadOnlyNote>}
        <WriteErrorNotice
          failure={form.failure}
          {...savedWords('The details were not saved', 'The screen')}
          onDismiss={form.dismissFailure}
        />
        <div className="tx-screen-detail-fields">
          <Field label="Name" error={errors.name} required>
            {(control) => (
              <TextInput
                {...control}
                value={values.name}
                readOnly={locked}
                maxLength={SCREEN_NAME_MAX + 20}
                autoComplete="off"
                data-testid="screen-detail-name"
                onChange={(event) => {
                  set('name', event.target.value);
                }}
              />
            )}
          </Field>
          <Field
            label="Description"
            optional
            error={errors.description}
            hint={descriptionCountLabel(values.description)}
          >
            {(control) => (
              <Textarea
                {...control}
                rows={3}
                value={values.description}
                readOnly={locked}
                data-testid="screen-detail-description"
                onChange={(event) => {
                  set('description', event.target.value);
                }}
              />
            )}
          </Field>
        </div>
        {!readOnly && (
          <div className="tx-screen-detail-form__actions">
            <Button
              type="submit"
              variant="primary"
              busy={saving}
              aria-disabled={!dirty || undefined}
              data-testid="screen-detail-details-save"
            >
              Save
            </Button>
            {dirty && (
              <Button
                ref={focusSaveOnDiscard}
                variant="ghost"
                aria-disabled={saving || undefined}
                onClick={discard}
                data-testid="screen-detail-details-discard"
              >
                Discard
              </Button>
            )}
            {dirty && <span className="tx-screen-detail-unsaved">Unsaved changes</span>}
          </div>
        )}
      </form>

      <Facts className="tx-screen-detail-facts">
        <Fact label="Site" testId="screen-detail-site">
          {site === null ? 'Unknown site' : `${site.name} (${site.timezone})`}
          <span className="tx-screen-detail-note tx-screen-detail-block">
            The site of a screen cannot be changed.
          </span>
        </Fact>
        <Fact label="Delivery route">
          {display.route === 'browser' ? 'Browser player' : display.route}
        </Fact>
        <Fact label="Added" time={display.createdAt} />
        <Fact label="Screen ID">
          <span className="tx-screen-detail-idrow">
            <span className="tx-screen-detail-id" data-testid="screen-detail-id">
              {display.id}
            </span>
            <IconButton icon={Copy} size="sm" label="Copy screen ID" onClick={copyId} />
          </span>
        </Fact>
      </Facts>
    </Card>
  );
}
