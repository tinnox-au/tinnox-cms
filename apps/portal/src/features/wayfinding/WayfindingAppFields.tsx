import {
  ABSOLUTE,
  WAYFINDING_V2_CATEGORIES,
  type WayfindingAppDto,
  type WayfindingCategoryV2,
  type WayfindingLinkDto,
  type WayfindingMapDto,
} from '@tinnox/contracts';
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { api } from '../../api/index.ts';
import { useLoad, type LoadState } from '../../hooks/useLoad.ts';
import { placeLabel } from '../../lib/wayfinding.ts';
import {
  APP_MAP_GONE,
  CATEGORY_LABELS,
  chooseMapDraft,
  FACING_POINTS,
  IDLE_HINT,
  LOWER_EDGE_HINT,
  NO_PUBLISHED_MAPS,
  PANEL_HINT,
  publishedMaps,
  SCREENS_KEEP_NOTE,
  screenDescription,
  type ScreenWords,
  toggleCategory,
  TOUCH_HINT,
  TOUCH_LIMITS,
  TOUCH_WITHOUT_LINK,
  touchSizeNote,
  type AppErrors,
  type WayfindingAppDraft,
} from '../../lib/wayfindingApps.ts';
import { RefreshCw } from '../../ui/icons.ts';
import {
  Banner,
  Button,
  Checkbox,
  Field,
  FieldGroup,
  Segmented,
  Select,
  Textarea,
  TextInput,
} from '../../ui/index.ts';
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
  /**
   * Changes whenever the dialog has found its maps or places out of date (the API refused the map
   * or the place): the map's places and links are read again, the draft is kept, and so is what
   * was read until the answer, so the refused field can take focus meanwhile.
   */
  readonly readSeq: number;
  /** Reads the maps, and the chosen map's places and links, again: a read of them failed. */
  readonly onReadAgain: () => void;
}

/** The value of the place option for a place that is no longer on the published map. */
const GONE_PLACE = 'no-longer-public';
/**
 * After a refused Save, focus goes to the first field in the form that is marked invalid, once
 * it has rendered: in a dialog this long the field may be out of view, and focus is what tells a
 * screen reader that something is to be done.
 */
export function focusFirstInvalid(form: HTMLElement | null): void {
  window.requestAnimationFrame(() => {
    form?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  });
}

/** A read with no good answer to its last try: the first one failed, or a later one did. */
const readFailed = (state: LoadState<unknown>): boolean =>
  state.status === 'error' || (state.status === 'ready' && state.refreshError !== null);

interface ReadAgainProps {
  /** The read of the choices of the field this stands under. */
  readonly state: LoadState<unknown>;
  /** Reads them again; the draft is kept. */
  readonly onClick: () => void;
  /**
   * The field that takes focus when this one goes, with the button in it, because the read found
   * its map no longer published.
   */
  readonly elseFocus?: RefObject<HTMLElement | null>;
}

/**
 * Under a field whose choices could not be read: "Try again", busy from its press until that
 * read has answered. A second failure is said. Once the read succeeds the button goes; if it
 * still had focus, focus goes to the field it stood under, and focus the member put elsewhere
 * meanwhile, or took off, is left alone. It stays mounted under its field and draws nothing
 * while the read is good.
 */
function ReadAgain({ state, onClick, elseFocus }: ReadAgainProps) {
  const box = useRef<HTMLDivElement>(null);
  // Whether the button has focus. A button that is taken away sends no blur, so this still
  // holds after the answer that removed it.
  const focused = useRef(false);
  // The state as it was at the press: the read is on its way until the state is another.
  const [pressed, setPressed] = useState<LoadState<unknown> | null>(null);
  const failed = readFailed(state);
  const answered = pressed !== null && pressed !== state;
  useEffect(() => {
    if (!answered || failed) return;
    setPressed(null);
    if (!focused.current) return;
    focused.current = false;
    box.current?.parentElement?.querySelector<HTMLElement>('select')?.focus();
  }, [answered, failed]);
  useEffect(
    () => () => {
      if (focused.current) elseFocus?.current?.focus();
    },
    [elseFocus],
  );
  return (
    <div ref={box}>
      {failed && (
        <>
          <Button
            size="sm"
            icon={RefreshCw}
            busy={pressed === state}
            onFocus={() => {
              focused.current = true;
            }}
            onBlur={() => {
              focused.current = false;
            }}
            onClick={() => {
              setPressed(state);
              onClick();
            }}
          >
            Try again
          </Button>
          <p className="tx-field__hint" role="status">
            {answered ? 'That did not work either. Check the connection, then try again.' : ''}
          </p>
        </>
      )}
    </div>
  );
}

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
 * direction its viewer faces, the directory's categories, the link whose code it shows, whether
 * visitors may use it by touch (CMS-118), and a preview with its words. The API judges the map, the place and the link together at every
 * save: what it refuses is shown at the field it names, in its own sentence.
 */
export function WayfindingAppFields({
  draft,
  errors,
  onChange,
  locked,
  maps,
  stored,
  readSeq,
  onReadAgain,
}: WayfindingAppFieldsProps) {
  const all = maps.status === 'ready' ? maps.data : NO_MAPS;
  const choices = useMemo(() => publishedMaps(all), [all]);
  const chosen = choices.find((map) => map.id === draft.mapId) ?? null;
  // The stored map, when the list no longer offers it: withdrawn, deleted, or not read yet.
  const unavailable =
    draft.mapId !== '' && chosen === null && stored !== null && draft.mapId === stored.mapId;
  const gone = unavailable && maps.status === 'ready';

  // The map's own field: it takes focus when the fields of the chosen map go under a retry.
  const mapField = useRef<HTMLSelectElement>(null);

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
              ? 'The maps could not be loaded. Try again below: what you typed is kept.'
              : maps.status === 'ready' && maps.refreshError !== null
                ? 'The maps could not be read again, so these are the maps read before. Try again below.'
                : maps.status === 'ready' && choices.length === 0 && !unavailable
                  ? NO_PUBLISHED_MAPS
                  : 'One of your published maps. The screen shows the version published now, pinned when the playlist is pushed.'
          }
          required
        >
          {(control) => (
            <Select
              {...control}
              ref={mapField}
              value={chosen !== null || unavailable ? draft.mapId : ''}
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
        <ReadAgain state={maps} onClick={onReadAgain} />
      </div>

      {chosen !== null && chosen.publishedVersionId !== null && (
        <ChosenMap
          key={chosen.id}
          map={chosen}
          versionId={chosen.publishedVersionId}
          readSeq={readSeq}
          draft={draft}
          errors={errors}
          locked={locked}
          onChange={onChange}
          onReadAgain={onReadAgain}
          mapField={mapField}
        />
      )}
    </div>
  );
}

interface ChosenMapProps {
  readonly map: WayfindingMapDto;
  readonly versionId: string;
  readonly readSeq: number;
  readonly draft: WayfindingAppDraft;
  readonly errors: AppErrors;
  readonly locked: boolean;
  readonly onChange: (next: WayfindingAppDraft) => void;
  readonly onReadAgain: () => void;
  readonly mapField: RefObject<HTMLElement | null>;
}

/**
 * Everything that depends on the chosen map: its public places and links, read when the map is
 * chosen (mounted under a key of the map, so another map starts from loading), and read again
 * in place when the map's published version or `readSeq` changes: what was read stays until the
 * answer, so the fields keep their focus, and a re-read that fails is said beside what it left.
 * Then the place, the direction, the categories, the link, touch, and the preview with its words.
 */
function ChosenMap({
  map,
  versionId,
  readSeq,
  draft,
  errors,
  locked,
  onChange,
  onReadAgain,
  mapField,
}: ChosenMapProps) {
  const part = usePublicPart(map.id, versionId, readSeq);
  const loadLinks = useCallback(
    (signal: AbortSignal) => {
      void readSeq;
      return api.listWayfindingLinks(map.id, signal);
    },
    [map.id, readSeq],
  );
  const links = useLoad(loadLinks).state;
  const places = part.status === 'ready' ? part.data.places : null;
  const linkList = links.status === 'ready' ? links.data : NO_LINKS;
  const [orientation, setOrientation] = useState<'landscape' | 'portrait'>('landscape');
  const [listed, setListed] = useState<ScreenWords['directory'] | undefined>(undefined);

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
  // A link chosen whose address is not known yet, or never will be, is not "no code".
  const codeState: ScreenWords['code'] =
    code !== null
      ? 'phone'
      : draft.linkId === ''
        ? 'none'
        : links.status === 'loading'
          ? 'loading'
          : links.status === 'error'
            ? 'failed'
            : 'none';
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
              ? 'The places could not be read. Try again below: what you typed is kept.'
              : part.status === 'ready' && part.refreshError !== null
                ? 'The places could not be read again, so these are the places read before. Try again below.'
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
              value={placeGone ? GONE_PLACE : (place?.ref ?? '')}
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
        <ReadAgain state={part} onClick={onReadAgain} elseFocus={mapField} />
      </div>

      <div className="tx-wf-app-facing" data-testid="wayfinding-app-facing-field">
        <Field
          label="Direction"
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
              {pointValue(draft.facingText) === 'other' && (
                <option value="other">Another direction (see the degrees)</option>
              )}
            </Select>
          )}
        </Field>
        <Field
          label="Exact direction"
          error={errors.facingDegrees}
          hint="Whole degrees clockwise from north, 0 to 359."
          required
        >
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

      <div data-testid="wayfinding-app-categories">
        <FieldGroup
          legend="Directory categories"
          hint="The directory lists every named place. The categories you choose come first; none chosen means all of them."
          error={errors.categories}
        >
          <div className="tx-wf-categories__list">
            {WAYFINDING_V2_CATEGORIES.map((category) => (
              <Checkbox
                key={category}
                checked={draft.categories.includes(category)}
                disabled={locked}
                aria-invalid={errors.categories === undefined ? undefined : true}
                label={CATEGORY_LABELS[category]}
                onChange={(on) => {
                  onChange({
                    ...draft,
                    categories: toggleCategory(draft.categories, category, on),
                  });
                }}
              />
            ))}
          </div>
        </FieldGroup>
      </div>

      <div data-testid="wayfinding-app-link-field">
        <Field
          label="Code on the screen"
          optional
          error={errors.linkId}
          hint={
            links.status === 'error'
              ? 'The links could not be read. Try again below: until they are read the code cannot be changed.'
              : links.status === 'ready' && links.refreshError !== null
                ? 'The links could not be read again, so these are the links read before. Try again below.'
                : `A link of this map: the screen draws its code, which a phone scans to open the map. ${SCREENS_KEEP_NOTE}`
          }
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
                {links.status === 'loading'
                  ? 'Loading links'
                  : links.status === 'error'
                    ? 'The links could not be loaded'
                    : 'No code on the screen'}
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
        <ReadAgain state={links} onClick={onReadAgain} elseFocus={mapField} />
      </div>

      <TouchFields draft={draft} errors={errors} locked={locked} onChange={onChange} />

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
                : part.status === 'error'
                  ? 'The map could not be read, so the screen cannot be shown here.'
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
                directory: listed,
                code: codeState,
              })
            : `${map.name}. ${
                part.status === 'loading'
                  ? 'Loading the map.'
                  : part.status === 'error'
                    ? 'The map could not be read, so the screen cannot be shown here.'
                    : 'Choose a place and a direction to see the screen.'
              }`}
        </p>
      </section>
    </>
  );
}

/**
 * Whether visitors may use the map by touch (docs/wayfinding-kiosk-design.md section 12.1). What
 * was typed stays in the form while touch is off, and is sent only with it on.
 */
function TouchFields({
  draft,
  errors,
  locked,
  onChange,
}: Pick<ChosenMapProps, 'draft' | 'errors' | 'locked' | 'onChange'>) {
  const sizeNote = touchSizeNote(draft.panelText);
  return (
    <div data-testid="wayfinding-app-touch-field">
      <FieldGroup legend="Touch" error={errors.touch} className="tx-wf-app-touch">
        <Checkbox
          checked={draft.touch}
          disabled={locked}
          aria-invalid={errors.touch === undefined ? undefined : true}
          label="Visitors can use this map by touch"
          hint={TOUCH_HINT}
          data-testid="wayfinding-app-touch"
          onChange={(touch) => {
            onChange({ ...draft, touch });
          }}
        />
        {draft.touch && (
          <div className="tx-stack" data-testid="wayfinding-app-touch-settings">
            <Banner tone="info" title="What touch needs, and what it does not do">
              <ul className="tx-wf-app-touch__limits" data-testid="wayfinding-app-touch-limits">
                {TOUCH_LIMITS.map((limit) => (
                  <li key={limit}>{limit}</li>
                ))}
              </ul>
            </Banner>
            {draft.linkId === '' && (
              <div data-testid="wayfinding-app-touch-no-link">
                <Banner tone="warn" live="polite">
                  {TOUCH_WITHOUT_LINK}
                </Banner>
              </div>
            )}
            <Field
              label="Size of the panel"
              error={errors['touch.panelDiagonalMm']}
              hint={PANEL_HINT}
              required
            >
              {(control) => (
                <TextInput
                  {...control}
                  numeric
                  inputMode="decimal"
                  suffix="inches"
                  width="sm"
                  value={draft.panelText}
                  autoComplete="off"
                  readOnly={locked}
                  data-testid="wayfinding-app-panel"
                  onChange={(event) => {
                    onChange({ ...draft, panelText: event.target.value });
                  }}
                />
              )}
            </Field>
            {sizeNote !== null && (
              <div data-testid="wayfinding-app-panel-note">
                <Banner tone="warn" live="polite">
                  {sizeNote}
                </Banner>
              </div>
            )}
            <Field
              label="Height of the panel’s lower edge"
              optional
              error={errors['touch.panelLowerEdgeMm']}
              hint={LOWER_EDGE_HINT}
            >
              {(control) => (
                <TextInput
                  {...control}
                  numeric
                  inputMode="numeric"
                  suffix="mm"
                  width="sm"
                  value={draft.lowerEdgeText}
                  autoComplete="off"
                  readOnly={locked}
                  data-testid="wayfinding-app-lower-edge"
                  onChange={(event) => {
                    onChange({ ...draft, lowerEdgeText: event.target.value });
                  }}
                />
              )}
            </Field>
            <Field label="Idle time" error={errors['touch.idleSeconds']} hint={IDLE_HINT} required>
              {(control) => (
                <TextInput
                  {...control}
                  numeric
                  inputMode="numeric"
                  suffix="seconds"
                  width="sm"
                  value={draft.idleText}
                  autoComplete="off"
                  readOnly={locked}
                  data-testid="wayfinding-app-idle"
                  onChange={(event) => {
                    onChange({ ...draft, idleText: event.target.value });
                  }}
                />
              )}
            </Field>
          </div>
        )}
      </FieldGroup>
    </div>
  );
}
