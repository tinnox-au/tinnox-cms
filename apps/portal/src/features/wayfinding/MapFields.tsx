import {
  WAYFINDING_MAP_NAME_MAX_LENGTH,
  WAYFINDING_PUBLIC_TITLE_MAX_LENGTH,
  type SiteDto,
} from '@tinnox/contracts';
import type { LoadState } from '../../hooks/useLoad.ts';
import { guidanceText, MAP_PUBLIC_TITLE_HINT } from '../../lib/guidance.ts';
import type { MapFieldErrors, MapFieldsDraft } from '../../lib/wayfinding.ts';
import { Field, Select, TextInput } from '../../ui/index.ts';

export interface MapFieldsProps {
  readonly draft: MapFieldsDraft;
  readonly errors: MapFieldErrors;
  /** A save is on its way: every field takes no input. */
  readonly locked: boolean;
  readonly sites: LoadState<readonly SiteDto[]>;
  /**
   * Whether the reader may change the title visitors see (`map.publish`, decision W4). Without
   * it the title is shown read-only, with who changes it.
   */
  readonly titleEditable: boolean;
  readonly onChange: (next: MapFieldsDraft) => void;
  /** Prefix of the fields' `data-testid`. */
  readonly testId: string;
}

/**
 * The fields of a map: its name in the portal, the title visitors see, and its site. Shared by
 * the create and the details dialogs.
 */
export function MapFields({
  draft,
  errors,
  locked,
  sites,
  titleEditable,
  onChange,
  testId,
}: MapFieldsProps) {
  const siteChoices = sites.status === 'ready' ? sites.data : [];
  // A map's site that the list does not hold (still loading, or failed): kept as it is.
  const unknownSite = draft.siteId !== '' && !siteChoices.some((site) => site.id === draft.siteId);
  return (
    <>
      <Field
        label="Name"
        hint="What the map is called here in the portal. Visitors never see it."
        error={errors.name}
        required
      >
        {(control) => (
          <TextInput
            {...control}
            value={draft.name}
            width="full"
            maxLength={WAYFINDING_MAP_NAME_MAX_LENGTH}
            autoComplete="off"
            readOnly={locked}
            data-testid={`${testId}-name`}
            onChange={(event) => {
              onChange({ ...draft, name: event.target.value });
            }}
          />
        )}
      </Field>
      <Field
        label="Public title"
        hint={guidanceText(MAP_PUBLIC_TITLE_HINT, titleEditable)}
        error={errors.publicTitle}
        required={titleEditable}
      >
        {(control) => (
          <TextInput
            {...control}
            value={draft.publicTitle}
            width="full"
            maxLength={WAYFINDING_PUBLIC_TITLE_MAX_LENGTH}
            autoComplete="off"
            readOnly={locked || !titleEditable}
            data-testid={`${testId}-title`}
            onChange={(event) => {
              onChange({ ...draft, publicTitle: event.target.value });
            }}
          />
        )}
      </Field>
      <Field
        label="Site"
        hint="A link's opens are counted by the day at the site. Without one, by the day in UTC."
        error={errors.siteId}
        optional
      >
        {(control) => (
          <Select
            {...control}
            value={draft.siteId}
            disabled={locked}
            data-testid={`${testId}-site`}
            onChange={(event) => {
              onChange({ ...draft, siteId: event.target.value });
            }}
          >
            <option value="">No site</option>
            {unknownSite && <option value={draft.siteId}>The map’s site</option>}
            {siteChoices.map((site) => (
              <option key={site.id} value={site.id}>
                {site.name}
              </option>
            ))}
          </Select>
        )}
      </Field>
    </>
  );
}
