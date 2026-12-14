import {
  ABSOLUTE,
  WEB_ADDRESS_MAX_LENGTH,
  WEB_PAGE_WIDTH_PX,
  type MediaDto,
} from '@tinnox/contracts';
import { useRef, useState, type Ref } from 'react';
import { isApiRequestError } from '../../api/client.ts';
import type { LoadState } from '../../hooks/useLoad.ts';
import { mediaDisplayName } from '../../lib/mediaName.ts';
import {
  addressProblem,
  WEB_PAGE_FIELD_LABELS,
  WEB_PAGE_LIMITS,
  WEB_PAGES_OFF,
  WEB_PAGES_OFF_NOW,
  webPageErrorFields,
  type WebPageDraft,
  type WebPageErrorField,
  type WebPageErrors,
} from '../../lib/webPages.ts';
import { Banner, Field, Select, Textarea, TextInput } from '../../ui/index.ts';

export interface WebPageFieldsProps {
  readonly draft: WebPageDraft;
  /** What the form's own check (on Save) and the server said, by field. */
  readonly errors: WebPageErrors;
  readonly onChange: (next: WebPageDraft) => void;
  /** A save is pending: every field shows it and takes no input. */
  readonly locked: boolean;
  /** The ready images of the library, for the fallback. */
  readonly images: LoadState<readonly MediaDto[]>;
  /** Save has been pressed in this opening: the address is judged as it is typed from then on. */
  readonly attempted: boolean;
  /** The error summary, which the dialog focuses after a refused Save. */
  readonly summaryRef: Ref<HTMLDivElement>;
}

/**
 * The fields of a web page, shared by the add and edit dialogs (CMS-18 section 4.4): name,
 * address, page width with its default, fallback image, description, and what a screen can show
 * in plain words. The address is checked as it is typed, with the shared validator and its own
 * sentences; the server's answer still decides. Web pages have no folder or tags, as apps have
 * none.
 */
export function WebPageFields({
  draft,
  errors,
  onChange,
  locked,
  images,
  attempted,
  summaryRef,
}: WebPageFieldsProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const edit = (change: Partial<WebPageDraft>) => {
    onChange({ ...draft, ...change });
  };
  // The address is judged once the field has been left, once it has been a valid address, or once
  // Save was pressed; from then on as it is typed. Before that a half-typed address is not called
  // wrong at every keystroke.
  const [left, setLeft] = useState(false);
  const live = addressProblem(draft.url);
  const [wasValid, setWasValid] = useState(false);
  if (!wasValid && live === null && draft.url !== '' && !'https://'.startsWith(draft.url)) {
    setWasValid(true);
  }
  const judged = left || wasValid || attempted;
  // The answer of Save or of the server wins; until then the address is judged as described.
  const urlError = errors.url ?? (judged ? (live ?? undefined) : undefined);
  const invalid = webPageErrorFields(errors);
  const focusField = (field: WebPageErrorField) => {
    rootRef.current?.querySelector<HTMLElement>(`[data-field="${field}"]`)?.focus();
  };
  const choices = images.status === 'ready' ? images.data : [];
  // A fallback the list no longer holds (deleted, or no longer ready) stays chosen until changed.
  const missing =
    draft.fallbackMediaId !== null &&
    images.status === 'ready' &&
    !choices.some((image) => image.id === draft.fallbackMediaId);

  return (
    <div className="tx-stack" ref={rootRef}>
      {invalid.length > 0 && (
        <div
          ref={summaryRef}
          tabIndex={-1}
          className="tx-web-page-summary"
          data-testid="web-page-error-summary"
        >
          <Banner
            tone="danger"
            live="assertive"
            title={
              invalid.length === 1
                ? 'One thing needs a change before saving'
                : `${String(invalid.length)} things need a change before saving`
            }
          >
            <ul>
              {invalid.map((field) => (
                <li key={field}>
                  {field === 'form' ? (
                    WEB_PAGE_FIELD_LABELS[field]
                  ) : (
                    <a
                      href={`#web-page-${field}`}
                      onClick={(event) => {
                        event.preventDefault();
                        focusField(field);
                      }}
                    >
                      {WEB_PAGE_FIELD_LABELS[field]}
                    </a>
                  )}
                  : {errors[field]}
                </li>
              ))}
            </ul>
          </Banner>
        </div>
      )}

      <Banner tone="info" title="What a screen can show">
        <ul className="tx-web-page-limits" data-testid="web-page-limits">
          {WEB_PAGE_LIMITS.map((sentence) => (
            <li key={sentence}>{sentence}</li>
          ))}
        </ul>
      </Banner>

      <Field label="Name" error={errors.name} required>
        {(control) => (
          <TextInput
            {...control}
            value={draft.name}
            maxLength={ABSOLUTE.maxNameLength + 20}
            autoComplete="off"
            readOnly={locked}
            data-autofocus
            data-field="name"
            data-testid="web-page-name"
            onChange={(event) => {
              edit({ name: event.target.value });
            }}
          />
        )}
      </Field>

      <Field
        label="Address"
        error={urlError}
        hint={urlError === undefined ? 'The public https:// address of the page.' : undefined}
        required
      >
        {(control) => (
          <TextInput
            {...control}
            type="url"
            inputMode="url"
            value={draft.url}
            maxLength={WEB_ADDRESS_MAX_LENGTH + 20}
            autoComplete="off"
            spellCheck={false}
            placeholder="https://"
            readOnly={locked}
            data-field="url"
            data-testid="web-page-url"
            onBlur={() => {
              if (draft.url !== '' && !'https://'.startsWith(draft.url)) setLeft(true);
            }}
            onChange={(event) => {
              edit({ url: event.target.value });
            }}
          />
        )}
      </Field>

      <Field
        label="Page width"
        error={errors.pageWidthPx}
        hint={`The page is laid out as if the browser were this wide, then scaled to fit the screen. ${String(WEB_PAGE_WIDTH_PX.min)} to ${String(WEB_PAGE_WIDTH_PX.max)} pixels; most pages are made for ${String(WEB_PAGE_WIDTH_PX.default)}.`}
        required
      >
        {(control) => (
          <TextInput
            {...control}
            numeric
            inputMode="numeric"
            suffix="px"
            width="sm"
            value={draft.widthText}
            autoComplete="off"
            readOnly={locked}
            data-field="pageWidthPx"
            data-testid="web-page-width"
            onChange={(event) => {
              edit({ widthText: event.target.value });
            }}
          />
        )}
      </Field>

      <Field
        label="Fallback image"
        optional
        error={errors.fallbackMediaId}
        hint="Shown for the page’s time on screen when the page cannot be loaded. Without one, the screen goes on to the next item."
      >
        {(control) => (
          <Select
            {...control}
            value={draft.fallbackMediaId ?? ''}
            disabled={locked || images.status !== 'ready'}
            data-field="fallbackMediaId"
            data-testid="web-page-fallback"
            onChange={(event) => {
              const value = event.target.value;
              edit({ fallbackMediaId: value === '' ? null : value });
            }}
          >
            <option value="">
              {images.status === 'loading'
                ? 'Loading images'
                : images.status === 'error'
                  ? 'The images could not be loaded'
                  : 'No fallback image'}
            </option>
            {missing && draft.fallbackMediaId !== null && (
              <option value={draft.fallbackMediaId}>An image no longer ready in the library</option>
            )}
            {/* While the images load, or when they cannot be read, the stored choice is still
                the choice: it is shown as such, not as "none". */}
            {images.status !== 'ready' && draft.fallbackMediaId !== null && (
              <option value={draft.fallbackMediaId}>The current fallback image</option>
            )}
            {choices.map((image) => (
              <option key={image.id} value={image.id}>
                {mediaDisplayName(image)}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <Field label="Description" optional error={errors.description}>
        {(control) => (
          <Textarea
            {...control}
            value={draft.description}
            maxLength={ABSOLUTE.maxDescriptionLength + 20}
            readOnly={locked}
            data-field="description"
            data-testid="web-page-description"
            onChange={(event) => {
              edit({ description: event.target.value });
            }}
          />
        )}
      </Field>
    </div>
  );
}

/**
 * The add and edit dialogs' own form of one refusal: 409 `conflict`, which `POST` and `PATCH
 * /api/web-pages` answer while the organisation's switch is off (CMS-18 9.3). The page read the
 * switch as on, so it went off meanwhile: a plain sentence, as the members' dialogs show their
 * 409s, and the typed fields stay. Null for any other refusal, which the standard notice shows.
 *
 * Only that refusal: a 409 `conflict` whose message is the API's switched-off sentence,
 * `WEB_PAGES_OFF_MESSAGE` of `apps/api/src/web-page-rows.ts` (not in the contracts), which the
 * portal's `WEB_PAGES_OFF` repeats word for word. Any other conflict, with whatever sentence the
 * server gave it, falls through to the standard notice, so it is never called a switch-off.
 */
export function webPagesOffRefusal(title: string) {
  return function render(error: unknown) {
    if (!isApiRequestError(error) || error.code !== 'conflict') return null;
    if (error.message !== WEB_PAGES_OFF) return null;
    return (
      <Banner tone="danger" live="assertive" title={title}>
        <p data-testid="web-pages-off-now">{WEB_PAGES_OFF_NOW}</p>
      </Banner>
    );
  };
}
