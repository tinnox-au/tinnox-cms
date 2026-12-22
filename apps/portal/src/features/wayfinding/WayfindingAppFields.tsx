import {
  ABSOLUTE,
  WAYFINDING_V2_CATEGORIES,
  type WayfindingAppDto,
  type WayfindingCategoryV2,
  type WayfindingLinkDto,
  type WayfindingMapDto,
} from '@tinnox/contracts';
import { useCallback, useMemo, useState } from 'react';
import { api } from '../../api/index.ts';
import { useLoad, type LoadState } from '../../hooks/useLoad.ts';
import { placeLabel } from '../../lib/wayfinding.ts';
import {
  APP_MAP_GONE,
  CATEGORY_LABELS,
  chooseMapDraft,
  FACING_POINTS,
  NO_PUBLISHED_MAPS,
  publishedMaps,
  SCREENS_KEEP_NOTE,
  screenDescription,
  toggleCategory,
  type AppErrors,
  type WayfindingAppDraft,
} from '../../lib/wayfindingApps.ts';
import { Banner, Checkbox, Field, Segmented, Select, Textarea, TextInput } from '../../ui/index.ts';
import { usePublicPart } from './usePublicPart.ts';
import { WayfindingScreenPreview } from './WayfindingScreenPreview.tsx';
import './wayfinding.css';

export interface WayfindingAppFieldsProps {
  readonly draft: WayfindingAppDraft;
  /** What Save and the API said, by field. */
  readonly errors: AppErrors;
  readonly onChange: (next: WayfindingAppDraft) => void;
  /** A save is pending: every field shows it and takes no input. */
  readonly locked: boolean;
  /** The organisation's maps, from the page; only the published ones are offered. */
  readonly maps: LoadState<readonly WayfindingMapDto[]>;
  /** The app being edited, so what it names that is not on offer any more can still be shown. */
  readonly stored: WayfindingAppDto | null;
}

/** The value of the place option for a place that is no longer on the published map. */
const GONE_PLACE = 'no-longer-public';
const NO_LINKS: readonly WayfindingLinkDto[] = [];
const NO_MAPS: readonly WayfindingMapDto[] = [];

/** The point of the compass a typed number is, or `other`. */
function pointValue(text: string): string {
  const degrees = /^\d{1,3}$/.test(text.trim()) ? Number(text.trim()) : null;
  return FACING_POINTS.some((point) => point.degrees === degrees) ? String(degrees) : 'other';
}

/**
 * The fields of a Wayfinding app, shared by the add and edit dialogs (CMS-117, step 3.4): a name,
 * one of the published maps, then, once the map is chosen, the place the screen stands at, the
 * direction its viewer faces, the directory's categories, the link whose code it shows, and a
 * preview with its words. The API judges the map, the place and the link together at every
 * save: what it refuses is shown at the field it names, in its own sentence.
 */
export function WayfindingAppFields({
  draft,
  errors,
  onChange,
  locked,
  maps,
  stored,
}: WayfindingAppFieldsProps) {
  const all = maps.status === 'ready' ? maps.data : NO_MAPS;
  const choices = useMemo(() => publishedMaps(all), [all]);
  const chosen = choices.find((map) => map.id === draft.mapId) ?? null;
  // The stored map, when the list no longer offers it: withdrawn, deleted, or not read yet.
  const unavailable =
    draft.mapId !== '' && chosen === null && stored !== null && draft.mapId === stored.mapId;
  const gone = unavailable && maps.status === 'ready';

  const edit = (change: Partial<WayfindingAppDraft>) => {
    onChange({ ...draft, ...change });
  };

  return (
    <div className="tx-stack">
      {gone && (
        <Banner tone="warn" title="This app’s map is not published">
          <p data-testid="wayfinding-app-map-gone">{APP_MAP_GONE}</p>
        </Banner>
      )}

      <Field label="Name" error={errors.name} required>
        {(control) => (
          <TextInput
            {...control}
            value={draft.name}
            width="full"
            maxLength={ABSOLUTE.maxNameLength + 20}
            autoComplete="off"
            readOnly={locked}
            data-autofocus
            data-testid="wayfinding-app-name"
            onChange={(event) => {
              edit({ name: event.target.value });
            }}
          />
        )}
      </Field>

      <Field label="Description" optional error={errors.description}>
        {(control) => (
          <Textarea
            {...control}
            value={draft.description}
            maxLength={ABSOLUTE.maxDescriptionLength + 20}
            readOnly={locked}
            data-testid="wayfinding-app-description"
            onChange={(event) => {
              edit({ description: event.target.value });
            }}
          />
        )}
      </Field>

      <div data-testid="wayfinding-app-map-field">
        <Field
          label="Map"
          error={errors.mapId}
          hint={
            maps.status === 'error'
              ? 'The maps could not be loaded. Close this window and try again.'
              : maps.status === 'ready' && choices.length === 0 && !unavailable
                ? NO_PUBLISHED_MAPS
                : 'One of your published maps. The screen shows the version published now, pinned when the playlist is pushed.'
          }
          required
        >
          {(control) => (
            <Select
              {...control}
              value={draft.mapId}
              disabled={locked || maps.status !== 'ready'}
              data-testid="wayfinding-app-map"
              onChange={(event) => {
                // A place and a link belong to one map: both are chosen again.
                onChange(chooseMapDraft(draft, event.target.value));
              }}
            >
              <option value="">
                {maps.status === 'loading' ? 'Loading maps' : 'Choose a map'}
              </option>
              {unavailable && (
                <option value={draft.mapId}>
                  {maps.status === 'ready' ? 'The app’s map (not published)' : 'The app’s map'}
                </option>
              )}
              {choices.map((map) => (
                <option key={map.id} value={map.id}>
                  {map.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>

      {chosen !== null && chosen.publishedVersionId !== null && (
        <ChosenMap
          key={`${chosen.id}:${chosen.publishedVersionId}`}
          map={chosen}
          versionId={chosen.publishedVersionId}
          draft={draft}
          errors={errors}
          locked={locked}
          onChange={onChange}
        />
      )}
    </div>
  );
}

interface ChosenMapProps {
  readonly map: WayfindingMapDto;
  readonly versionId: string;
  readonly draft: WayfindingAppDraft;
  readonly errors: AppErrors;
  readonly locked: boolean;
  readonly onChange: (next: WayfindingAppDraft) => void;
}

/**
 * Everything that depends on the chosen map: its public places and links, read when the map is
 * chosen (mounted under a key of the map and its published version, so another map starts from
 * loading), the place, the direction, the categories, the link, and the preview with its words.
 */
function ChosenMap({ map, versionId, draft, errors, locked, onChange }: ChosenMapProps) {
  const part = usePublicPart(map.id, versionId);
  const loadLinks = useCallback(
    (signal: AbortSignal) => api.listWayfindingLinks(map.id, signal),
    [map.id],
  );
  const links = useLoad(loadLinks).state;
  const places = part.status === 'ready' ? part.data.places : null;
  const linkList = links.status === 'ready' ? links.data : NO_LINKS;
  const [orientation, setOrientation] = useState<'landscape' | 'portrait'>('landscape');
  const [listed, setListed] = useState<number | null | undefined>(undefined);

  // The place the screen stands at: kept only if the map's public part has it, else chosen again.
  const place = places?.find((item) => item.ref.toLowerCase() === draft.hereRef.toLowerCase());
  const placeGone = places !== null && draft.hereRef !== '' && place === undefined;
  const link = linkList.find((item) => item.id === draft.linkId);
  const activeLinks = linkList.filter((item) => item.revokedAt === null);
  // A link chosen that is revoked, or not read: shown as chosen, so the member can change it.
  const linkNotOffered =
    draft.linkId !== '' && !activeLinks.some((item) => item.id === draft.linkId);

  // A stable list: a new array would work the directory out again.
  const categories = useMemo<readonly WayfindingCategoryV2[]>(
    () => draft.categories,
    [draft.categories],
  );
  const facing = /^\d{1,3}$/.test(draft.facingText.trim()) ? Number(draft.facingText.trim()) : null;
  const facingValid = facing !== null && facing <= 359;
  const code = link !== undefined && link.revokedAt === null ? link.address : null;
  const ready = part.status === 'ready' ? part.data : null;
  const shown =
    ready !== null && place !== undefined && facing !== null && facingValid
      ? { ready, place, facing }
      : null;

  return (
    <>
      <div data-testid="wayfinding-app-place-field">
        <Field
          label="You are here"
          error={errors.hereRef}
          hint={
            part.status === 'error'
              ? 'The places could not be read. Close this window and try again.'
              : placeGone
                ? 'The place this screen stands at is no longer on the published map. Choose another.'
                : 'The place the screen stands at, by name and level. Only places visitors see are offered.'
          }
          required
        >
          {(control) => (
            <Select
              {...control}
              // A place that is no longer public is chosen by a word of ours, never by its own
              // reference: the page must not carry the reference of a hidden place.
              value={placeGone ? GONE_PLACE : draft.hereRef}
              disabled={locked || places === null}
              data-testid="wayfinding-app-place"
              onChange={(event) => {
                if (event.target.value !== GONE_PLACE) {
                  onChange({ ...draft, hereRef: event.target.value });
                }
              }}
            >
              <option value="">
                {part.status === 'loading' ? 'Loading places' : 'Choose a place'}
              </option>
              {placeGone && (
                <option value={GONE_PLACE}>
                  The current place (no longer on the published map)
                </option>
              )}
              {(places ?? []).map((item) => (
                <option key={item.ref} value={item.ref}>
                  {placeLabel(item)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>

      <div className="tx-wf-app-facing" data-testid="wayfinding-app-facing-field">
        <Field
          label="Direction"
          error={errors.facingDegrees}
          hint="Which way a person looking at the screen faces. The map is turned so that what is ahead of them is at the top."
          required
        >
          {(control) => (
            <Select
              {...control}
              value={pointValue(draft.facingText)}
              disabled={locked}
              data-testid="wayfinding-app-facing"
              onChange={(event) => {
                if (event.target.value !== 'other')
                  onChange({ ...draft, facingText: event.target.value });
              }}
            >
              {FACING_POINTS.map((point) => (
                <option key={point.degrees} value={String(point.degrees)}>
                  {point.name} ({String(point.degrees)}°)
                </option>
              ))}
              <option value="other">Another direction (see the degrees)</option>
            </Select>
          )}
        </Field>
        <Field label="Exact direction" hint="Whole degrees clockwise from north, 0 to 359.">
          {(control) => (
            <TextInput
              {...control}
              numeric
              inputMode="numeric"
              suffix="°"
              width="sm"
              value={draft.facingText}
              autoComplete="off"
              readOnly={locked}
              data-testid="wayfinding-app-degrees"
              onChange={(event) => {
                onChange({ ...draft, facingText: event.target.value });
              }}
            />
          )}
        </Field>
      </div>

      <fieldset className="tx-wf-categories" data-testid="wayfinding-app-categories">
        <legend>Directory categories</legend>
        <p className="tx-field__hint">
          The directory lists every named place. The categories you choose come first; none chosen
          means all of them.
        </p>
        {errors.categories !== undefined && <p className="tx-field__error">{errors.categories}</p>}
        <div className="tx-wf-categories__list">
          {WAYFINDING_V2_CATEGORIES.map((category) => (
            <Checkbox
              key={category}
              checked={draft.categories.includes(category)}
              disabled={locked}
              label={CATEGORY_LABELS[category]}
              onChange={(on) => {
                onChange({ ...draft, categories: toggleCategory(draft.categories, category, on) });
              }}
            />
          ))}
        </div>
      </fieldset>

      <div data-testid="wayfinding-app-link-field">
        <Field
          label="Code on the screen"
          optional
          error={errors.linkId}
          hint={`A link of this map: the screen draws its code, which a phone scans to open the map. ${SCREENS_KEEP_NOTE}`}
        >
          {(control) => (
            <Select
              {...control}
              value={draft.linkId}
              disabled={locked || links.status !== 'ready'}
              data-testid="wayfinding-app-link"
              onChange={(event) => {
                onChange({ ...draft, linkId: event.target.value });
              }}
            >
              <option value="">
                {links.status === 'loading' ? 'Loading links' : 'No code on the screen'}
              </option>
              {linkNotOffered && (
                <option value={draft.linkId}>
                  {link === undefined ? 'The current link' : `${link.label} (revoked)`}
                </option>
              )}
              {activeLinks.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>

      <section className="tx-wf-app-preview" aria-labelledby="wayfinding-app-preview-title">
        <h3 id="wayfinding-app-preview-title" className="tx-wf-app-preview__title">
          Preview
        </h3>
        <Segmented
          label="Screen shape"
          size="sm"
          disabled={locked}
          options={[
            { value: 'landscape', label: 'Landscape screen' },
            { value: 'portrait', label: 'Portrait screen' },
          ]}
          value={orientation}
          onChange={setOrientation}
        />
        <div
          className="tx-wf-app-preview__box"
          data-orientation={orientation}
          data-testid="wayfinding-app-preview-box"
        >
          {shown !== null ? (
            <WayfindingScreenPreview
              document={shown.ready.document}
              hereRef={shown.place.ref}
              facingDegrees={shown.facing}
              categories={categories}
              code={code}
              onListed={setListed}
            />
          ) : (
            <p className="tx-wf-app-preview__none">
              {part.status === 'loading'
                ? 'Loading the map'
                : 'Choose a place and a direction to see the screen.'}
            </p>
          )}
        </div>
        <p className="tx-wf-app-preview__words" data-testid="wayfinding-app-preview-words">
          {shown !== null && listed !== undefined
            ? screenDescription({
                mapName: map.name,
                placeName: shown.place.name,
                level: shown.place.level,
                facing: shown.facing,
                directoryPlaces: listed,
                code: code !== null,
              })
            : `${map.name}. Choose a place and a direction to see the screen.`}
        </p>
      </section>
    </>
  );
}
