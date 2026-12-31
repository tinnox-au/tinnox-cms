import type { FitMode, Limits } from '@tinnox/contracts';
import { useId, useState, type DragEvent } from 'react';
import { mediaFailureText } from '../../../lib/mediaDetailFacts.ts';
import { presentMediaStatus } from '../../../lib/mediaName.ts';
import { itemName, type DraftItem, type ItemChange } from '../../../lib/playlistDraft.ts';
import {
  appMetaLabel,
  DOCUMENT_FIT_CHOICES,
  documentItemSummary,
  FIT_CHOICES,
  fitLabel,
  itemNotReadyMessage,
  libraryMetaLabel,
  videoLengthLabel,
  WAYFINDING_META_LABEL,
  webPageMetaLabel,
} from '../../../lib/playlistEditor.ts';
import { parseImageDuration } from '../../../lib/duration.ts';
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  FileText,
  Globe,
  GripVertical,
  MapPinned,
  Trash,
} from '../../../ui/icons.ts';
import {
  Button,
  cx,
  Field,
  Icon,
  IconButton,
  Menu,
  MenuItem,
  StatusPill,
  Stepper,
  Truncate,
  VisuallyHidden,
} from '../../../ui/index.ts';
import { MediaThumb } from '../../shared/index.ts';
import { APP_TYPE_ICONS } from '../../apps/appIcons.ts';
import { DocumentPagesDialog } from './DocumentPagesDialog.tsx';
import './playlistEditor.css';

/** The time per page as typed, or the portal's 10 seconds while it is not a valid number. */
function pageDurationMs(
  text: string,
  limits: Pick<Limits, 'minImageItemDurationMs' | 'maxImageItemDurationMs'>,
): number {
  const parsed = parseImageDuration(text, limits);
  return parsed.ok ? parsed.ms : 10_000;
}

/** The controls of a tile that keep focus across a move; marked with `data-action`. */
export type TileAction = 'earlier' | 'later' | 'remove';

export interface SequenceTileProps {
  /** The item, with the media record as the library holds it now. */
  readonly item: DraftItem;
  readonly index: number;
  readonly count: number;
  readonly error: string | undefined;
  readonly bounds: { readonly min: number; readonly max: number };
  /** The image limits: a document's time per page and its pages' own times keep to them. */
  readonly limits: Pick<Limits, 'minImageItemDurationMs' | 'maxImageItemDurationMs'>;
  /** A dragged item would land just before this tile, or (for the last tile) just after it. */
  readonly dropBefore: boolean;
  readonly dropAfter: boolean;
  /** This tile is the one being dragged. */
  readonly dragging: boolean;
  /** The role may not change playlists: no drag, move or remove; the fit shown as text. */
  readonly readOnly: boolean;
  /**
   * The tile takes no input now (`locked` of the editor's useDraftSave: a save is pending, or
   * `readOnly`): every control stays where it is but shows it and does nothing.
   */
  readonly locked: boolean;
  readonly onMove: (delta: -1 | 1) => void;
  readonly onRemove: () => void;
  readonly onChange: (change: ItemChange) => void;
  readonly onDragStart: (event: DragEvent<HTMLElement>) => void;
  readonly onDragEnd: (event: DragEvent<HTMLElement>) => void;
}

/**
 * One item of the filmstrip: the picture (the drag handle), its place in the play order, its
 * name, how long it shows, how it fits the screen, and buttons to move or remove it. The
 * buttons are the keyboard and assistive-technology equivalent of dragging.
 */
export function SequenceTile({
  item,
  index,
  count,
  error,
  bounds,
  limits,
  dropBefore,
  dropAfter,
  dragging,
  readOnly,
  locked,
  onMove,
  onRemove,
  onChange,
  onDragStart,
  onDragEnd,
}: SequenceTileProps) {
  const media =
    item.source === 'app' || item.source === 'web' || item.source === 'wayfinding'
      ? null
      : item.media;
  const [pagesOpened, setPagesOpened] = useState(0);
  const [pagesOpen, setPagesOpen] = useState(false);
  const name = itemName(item);
  const position = index + 1;
  const nameAtPosition = `${name} at position ${position}`;
  const moveLabelId = useId();
  const notReady = media === null ? null : itemNotReadyMessage(media);
  const failure = media?.status === 'failed' ? mediaFailureText(media) : null;
  const status = presentMediaStatus(media?.status ?? 'ready', media?.kind);

  return (
    <li
      className={cx(
        'tx-playlist-editor-tile',
        dropBefore && 'tx-playlist-editor-tile--drop-before',
        dropAfter && 'tx-playlist-editor-tile--drop-after',
        dragging && 'tx-playlist-editor-tile--dragging',
        (error !== undefined || notReady !== null) && 'tx-playlist-editor-tile--invalid',
      )}
      data-tile=""
      data-item-key={item.key}
      data-media-id={media?.id}
      data-app-id={item.source === 'app' ? item.app.id : undefined}
      data-web-page-id={item.source === 'web' ? item.webPage.id : undefined}
      data-wayfinding-app-id={item.source === 'wayfinding' ? item.wayfindingApp.id : undefined}
      data-position={position}
      data-testid="playlist-editor-item"
    >
      <div
        className="tx-playlist-editor-tile__handle"
        draggable={!locked}
        onDragStart={locked ? undefined : onDragStart}
        onDragEnd={locked ? undefined : onDragEnd}
      >
        {item.source === 'app' ? (
          <span className="tx-playlist-editor-app-thumb">
            <Icon icon={APP_TYPE_ICONS[item.app.content.type]} size={28} />
          </span>
        ) : item.source === 'web' ? (
          <span className="tx-playlist-editor-app-thumb">
            <Icon icon={Globe} size={28} />
          </span>
        ) : item.source === 'wayfinding' ? (
          <span className="tx-playlist-editor-app-thumb">
            <Icon icon={MapPinned} size={28} />
          </span>
        ) : (
          <MediaThumb media={item.media} size="fill" ratio="wide" />
        )}
        <span className="tx-playlist-editor-tile__position tx-num" aria-hidden="true">
          {position}
        </span>
        {!readOnly && (
          <span className="tx-playlist-editor-tile__grip" aria-hidden="true">
            <Icon icon={GripVertical} size={16} />
          </span>
        )}
      </div>

      <div className="tx-playlist-editor-tile__body">
        <h3 className="tx-playlist-editor-tile__name">
          <VisuallyHidden>{`Item ${position} of ${count}: `}</VisuallyHidden>
          <Truncate>{name}</Truncate>
        </h3>
        <Truncate as="p" className="tx-playlist-editor-tile__meta">
          {item.source === 'app'
            ? appMetaLabel(item.app)
            : item.source === 'web'
              ? webPageMetaLabel(item.webPage)
              : item.source === 'wayfinding'
                ? WAYFINDING_META_LABEL
                : libraryMetaLabel(item.media)}
        </Truncate>

        {notReady !== null && (
          <div className="tx-playlist-editor-tile__problem">
            <StatusPill tone={status.tone}>{status.label}</StatusPill>
            <p>{notReady}</p>
            {failure !== null && (
              <p>
                {failure.message}{' '}
                {failure.code !== null && <span className="tx-code">{failure.code}</span>}
              </p>
            )}
          </div>
        )}

        {item.source === 'document' ? (
          <>
            <Field label="Time per page" error={error} className="tx-playlist-editor-tile__field">
              {(control) => (
                <Stepper
                  {...control}
                  value={item.durationText}
                  min={bounds.min}
                  max={bounds.max}
                  unit="s"
                  aria-label={`Time per page of ${nameAtPosition}`}
                  stepLabel={`time per page of ${nameAtPosition}`}
                  disabled={locked}
                  data-testid="playlist-editor-item-duration"
                  onChange={(durationText) => {
                    if (!locked) onChange({ durationText });
                  }}
                />
              )}
            </Field>
            <p className="tx-playlist-editor-tile__pages">
              <span className="tx-num" data-testid="playlist-editor-item-pages-summary">
                {documentItemSummary(item, limits) ?? 'Pages not known yet'}
              </span>
              {item.media.pageCount !== null && (
                <Button
                  size="sm"
                  variant="secondary"
                  icon={FileText}
                  aria-label={`Pages of ${nameAtPosition}`}
                  data-testid="playlist-editor-item-pages"
                  onClick={() => {
                    setPagesOpened((n) => n + 1);
                    setPagesOpen(true);
                  }}
                >
                  Pages
                </Button>
              )}
            </p>
            {item.media.pageCount !== null && pagesOpened > 0 && (
              <DocumentPagesDialog
                key={pagesOpened}
                open={pagesOpen}
                onClose={() => {
                  setPagesOpen(false);
                }}
                documentId={item.media.id}
                name={name}
                pageCount={item.media.pageCount}
                pageDurationMs={pageDurationMs(item.durationText, limits)}
                exceptions={item.pageExceptions}
                limits={limits}
                readOnly={readOnly}
                onApply={(pageExceptions) => {
                  if (!locked) onChange({ pageExceptions });
                }}
              />
            )}
          </>
        ) : media === null || media.kind === 'image' ? (
          <Field label="Seconds on screen" error={error} className="tx-playlist-editor-tile__field">
            {(control) => (
              <Stepper
                {...control}
                value={item.durationText}
                min={bounds.min}
                max={bounds.max}
                unit="s"
                aria-label={`Seconds on screen of ${nameAtPosition}`}
                stepLabel={`time on screen of ${nameAtPosition}`}
                disabled={locked}
                data-testid="playlist-editor-item-duration"
                onChange={(durationText) => {
                  if (!locked) onChange({ durationText });
                }}
              />
            )}
          </Field>
        ) : (
          <div className="tx-playlist-editor-tile__fixed">
            <span className="tx-playlist-editor-tile__label">Length</span>
            <span className="tx-playlist-editor-tile__value">
              <span className="tx-num" data-testid="playlist-editor-item-length">
                {videoLengthLabel(media)}
              </span>
              <span className="tx-muted">· plays in full</span>
            </span>
          </div>
        )}

        {item.source !== 'app' &&
          item.source !== 'web' &&
          item.source !== 'wayfinding' &&
          readOnly && (
            <div className="tx-playlist-editor-tile__fit">
              <span className="tx-playlist-editor-tile__label">Fit</span>
              <span className="tx-playlist-editor-tile__value">{fitLabel(item.fit)}</span>
            </div>
          )}
        {item.source !== 'app' &&
          item.source !== 'web' &&
          item.source !== 'wayfinding' &&
          !readOnly && (
            <div className="tx-playlist-editor-tile__fit">
              <span className="tx-playlist-editor-tile__label" aria-hidden="true">
                Fit
              </span>
              <Menu
                placement="bottom-start"
                trigger={(props) => (
                  <Button
                    {...props}
                    size="sm"
                    variant="secondary"
                    trailingIcon={ChevronDown}
                    aria-disabled={locked || undefined}
                    aria-label={`Fit for ${nameAtPosition}: ${fitLabel(item.fit)}`}
                    className="tx-playlist-editor-tile__fit-button"
                    data-testid="playlist-editor-item-fit"
                  >
                    {fitLabel(item.fit)}
                  </Button>
                )}
              >
                {(item.source === 'document' ? DOCUMENT_FIT_CHOICES : FIT_CHOICES).map((choice) => (
                  <MenuItem
                    key={choice.id}
                    type="radio"
                    checked={choice.value === item.fit}
                    hint={choice.hint}
                    disabled={locked}
                    onSelect={() => {
                      const fit: FitMode | null = choice.value;
                      onChange({ fit });
                    }}
                  >
                    {choice.label}
                  </MenuItem>
                ))}
              </Menu>
            </div>
          )}
      </div>

      {!readOnly && (
        <div className="tx-playlist-editor-tile__actions">
          {/* IconButton shows its label as a tooltip. Only the accessible name needs the position. */}
          <span hidden id={`${moveLabelId}-earlier`}>
            Move {nameAtPosition} earlier
          </span>
          <span hidden id={`${moveLabelId}-later`}>
            Move {nameAtPosition} later
          </span>
          <IconButton
            icon={ArrowLeft}
            size="sm"
            label={`Move ${name} earlier`}
            aria-labelledby={`${moveLabelId}-earlier`}
            aria-disabled={index === 0 || locked || undefined}
            data-action="earlier"
            data-testid="playlist-editor-item-earlier"
            onClick={() => {
              onMove(-1);
            }}
          />
          <IconButton
            icon={ArrowRight}
            size="sm"
            label={`Move ${name} later`}
            aria-labelledby={`${moveLabelId}-later`}
            aria-disabled={index === count - 1 || locked || undefined}
            data-action="later"
            data-testid="playlist-editor-item-later"
            onClick={() => {
              onMove(1);
            }}
          />
          <span className="tx-playlist-editor-tile__spacer" />
          <IconButton
            icon={Trash}
            size="sm"
            variant="danger"
            label={`Remove ${name} from position ${position}`}
            aria-disabled={locked || undefined}
            data-action="remove"
            data-testid="playlist-editor-item-remove"
            onClick={onRemove}
          />
        </div>
      )}
    </li>
  );
}
