import {
  ABSOLUTE,
  WEB_ADDRESS_MAX_LENGTH,
  WEB_PAGE_WIDTH_PX,
  type MediaDto,
} from '@tinnox/contracts';
import type { LoadState } from '../../hooks/useLoad.ts';
import { mediaDisplayName } from '../../lib/mediaName.ts';
import {
  addressProblem,
  WEB_PAGE_LIMITS,
  type WebPageDraft,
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
}

/**
 * The fields of a web page, shared by the add and edit dialogs (CMS-18 section 4.4): name,
 * address, page width with its default, fallback image, description, and what a screen can show
 * in plain words. The address is checked as it is typed, with the shared validator and its own
 * sentences; the server's answer still decides. Web pages have no folder or tags, as apps have
 * none.
 */
export function WebPageFields({ draft, errors, onChange, locked, images }: WebPageFieldsProps) {
  const edit = (change: Partial<WebPageDraft>) => {
    onChange({ ...draft, ...change });
  };
  // The answer of Save or of the server wins; until then the address is judged as it is typed.
  const urlError = errors.url ?? addressProblem(draft.url) ?? undefined;
  const choices = images.status === 'ready' ? images.data : [];
  // A fallback the list no longer holds (deleted, or no longer ready) stays chosen until changed.
  const missing =
    draft.fallbackMediaId !== null &&
    images.status === 'ready' &&
    !choices.some((image) => image.id === draft.fallbackMediaId);

  return (
    <div className="tx-stack">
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
            data-testid="web-page-url"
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
