import { ROUTES, type MediaDto } from '@tinnox/contracts';
import { useRef, useState } from 'react';
import { presentMediaStatus } from '../../../lib/mediaName.ts';
import { ImageOff, RefreshCw } from '../../../ui/icons.ts';
import { Button, cssVars, Icon, StatusPill } from '../../../ui/index.ts';
import { MediaThumb } from '../../shared/index.ts';
import './media-detail.css';

type PreviewState = 'loading' | 'loaded' | 'failed';

/** The shape of the preview box: the file's own, kept within what a narrow column can show. */
function previewRatio(media: Pick<MediaDto, 'width' | 'height'>): number {
  if (media.width === null || media.height === null) return 16 / 9;
  return Math.min(4, Math.max(0.6, media.width / media.height));
}

interface ReadyPreviewProps {
  readonly media: MediaDto;
  readonly name: string;
  /** For a document, the page shown (1 to its page count); ignored otherwise. */
  readonly page: number;
}

function ReadyPreview({ media, name, page }: ReadyPreviewProps) {
  const preview = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<PreviewState>('loading');
  const [attempt, setAttempt] = useState(0);
  const retryTarget = state === 'failed' || attempt > 0;
  const document = media.kind === 'document';
  const label = document ? `Page ${String(page)} of ${name}` : `Preview of ${name}`;
  // A document's preview is the image of a page, never the PDF itself.
  const src = document ? ROUTES.mediaPage(media.id, page) : ROUTES.mediaPreview(media.id);
  const loaded = () => {
    setState('loaded');
  };
  const failed = () => {
    setState('failed');
  };
  return (
    <div
      ref={preview}
      tabIndex={-1}
      role={retryTarget ? 'group' : undefined}
      aria-label={retryTarget ? label : undefined}
      className="tx-media-detail-preview"
      data-state={state}
      data-kind={media.kind}
      data-page={document ? page : undefined}
      data-testid="media-detail-preview"
      style={cssVars({ '--tx-media-detail-ratio': previewRatio(media) })}
    >
      {state === 'failed' ? (
        <div className="tx-media-detail-preview__message" role="status">
          <Icon icon={ImageOff} size={24} />
          <span>The preview could not be loaded.</span>
          <Button
            size="sm"
            icon={RefreshCw}
            data-testid="media-detail-preview-retry"
            onClick={() => {
              preview.current?.focus();
              setState('loading');
              setAttempt((value) => value + 1);
            }}
          >
            Try again
          </Button>
        </div>
      ) : media.kind === 'video' ? (
        <video
          // A new attempt is a new element, so the browser asks for the file again.
          key={attempt}
          className="tx-media-detail-preview__media"
          src={src}
          controls
          muted
          playsInline
          preload="metadata"
          aria-label={label}
          // Some browsers stop at the metadata until playback starts; either event will do.
          onLoadedMetadata={loaded}
          onLoadedData={loaded}
          onError={failed}
        />
      ) : (
        <img
          key={`${String(attempt)}:${src}`}
          className="tx-media-detail-preview__media"
          src={src}
          alt={label}
          decoding="async"
          draggable={false}
          onLoad={loaded}
          onError={failed}
        />
      )}
    </div>
  );
}

export interface MediaPreviewProps {
  readonly media: MediaDto;
  /** The name shown as the page title, for the text alternative. */
  readonly name: string;
}

/**
 * The preview of the details page. Ready image: the picture, whole, in a box of its own
 * shape. Ready video: the browser's own player, muted to start with, loading only the
 * metadata until it is played. Processing and failed media have no preview; the box then
 * shows the state. Under it: the status in words.
 */
export function MediaPreview({ media, name }: MediaPreviewProps) {
  const status = presentMediaStatus(media.status, media.kind);
  const [page, setPage] = useState(1);
  const pageCount = media.status === 'ready' ? media.pageCount : null;
  return (
    <>
      {media.status === 'ready' ? (
        <ReadyPreview key={page} media={media} name={name} page={page} />
      ) : (
        <div
          className="tx-media-detail-preview tx-media-detail-preview--state"
          data-state={media.status}
          data-kind={media.kind}
          data-testid="media-detail-preview"
        >
          <MediaThumb media={media} />
        </div>
      )}
      <p className="tx-media-detail-preview__caption">
        <span data-testid="media-detail-status" data-status={media.status}>
          <StatusPill tone={status.tone}>{status.label}</StatusPill>
        </span>
        {media.status === 'ready' && media.kind === 'video' && (
          <span>
            Starts muted. A screen plays video without sound unless sound is on for that screen.
          </span>
        )}
        {media.status === 'processing' &&
          (media.kind === 'document' ? (
            <span>No preview until every page has been converted.</span>
          ) : (
            <span>No preview until the check has finished.</span>
          ))}
        {media.status === 'failed' && <span>No preview: the file was not accepted.</span>}
      </p>
      {pageCount !== null && (
        <DocumentPageStrip
          mediaId={media.id}
          name={name}
          pageCount={pageCount}
          page={page}
          onPage={setPage}
        />
      )}
    </>
  );
}

interface DocumentPageStripProps {
  readonly mediaId: string;
  readonly name: string;
  readonly pageCount: number;
  readonly page: number;
  readonly onPage: (page: number) => void;
}

/**
 * Every page of a document, as the screens will show it (CMS-17 section 7): a row of page
 * thumbnails under the preview, never the full pages; choosing one shows that page above. The
 * thumbnails load as they scroll in.
 */
function DocumentPageStrip({ mediaId, name, pageCount, page, onPage }: DocumentPageStripProps) {
  const pages = Array.from({ length: pageCount }, (_, i) => i + 1);
  return (
    <nav aria-label={`Pages of ${name}`} data-testid="media-detail-pages">
      <ol className="tx-media-detail-pages">
        {pages.map((n) => (
          <li key={n}>
            <button
              type="button"
              className="tx-media-detail-pages__page"
              aria-current={n === page ? 'page' : undefined}
              aria-label={`Page ${String(n)} of ${String(pageCount)}`}
              data-testid="media-detail-page"
              onClick={() => {
                onPage(n);
              }}
            >
              <img
                src={ROUTES.mediaPageThumbnail(mediaId, n)}
                alt=""
                loading="lazy"
                decoding="async"
                draggable={false}
              />
              <span className="tx-media-detail-pages__number tx-num" aria-hidden="true">
                {n}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}
