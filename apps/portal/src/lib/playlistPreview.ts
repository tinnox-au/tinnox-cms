import { ROUTES, type AppContent, type FitMode, type Limits } from '@tinnox/contracts';
import { parseImageDuration } from './duration.ts';
import { documentItemPages, itemName, type DraftItem } from './playlistDraft.ts';

/** One turn in the preview. Keep the draft number even when a file is left out or has many pages. */
export type PreviewStep = {
  readonly position: number;
  readonly name: string;
  readonly durationMs: number;
  readonly page?: number;
} & (
  | {
      readonly kind: 'image' | 'video' | 'document';
      readonly src: string;
      readonly fit: FitMode | null;
    }
  | { readonly kind: 'app'; readonly content: AppContent }
  | { readonly kind: 'web' | 'wayfinding' }
);

/**
 * How a picture is drawn, as the player does it: the item's own fit, else the Default fit of the
 * screen. A general shape ("Landscape 1920 × 1080") has none: it is drawn as on a new screen.
 */
export function shownFit(
  own: FitMode | null,
  screen: { readonly defaultFit?: FitMode } | undefined,
): FitMode {
  return own ?? screen?.defaultFit ?? 'contain';
}

/**
 * As for a playlist on its own screen, check availability at each turn, in the site's wall
 * time (start inclusive, end exclusive). An unknown zone leaves the windows open. A file that
 * is not ready would block a push, so name it and let the rest of the draft play.
 */
export function playlistPreviewPlan(
  items: readonly DraftItem[],
  limits: Pick<Limits, 'minImageItemDurationMs' | 'maxImageItemDurationMs'>,
  stamp: string | null,
) {
  const steps: PreviewStep[] = [];
  const skipped: string[] = [];
  let waiting = false;
  for (const [index, item] of items.entries()) {
    const position = index + 1;
    const name = itemName(item);
    const label = `Item ${position} · ${name}`;
    if (item.source === 'media' || item.source === 'document') {
      const { status, availableFrom, availableUntil } = item.media;
      if (status !== 'ready') {
        skipped.push(`${label} — ${status === 'failed' ? 'file failed' : 'still processing'}`);
        continue;
      }
      if (stamp !== null && availableFrom !== null && stamp < availableFrom) {
        skipped.push(`${label} — not available yet`);
        waiting = true;
        continue;
      }
      if (stamp !== null && availableUntil !== null && stamp >= availableUntil) {
        skipped.push(`${label} — availability ended`);
        continue;
      }
    }
    if (item.source === 'document') {
      // documentItemPages runs the editor's duration check and the shared documentPagePlan.
      const pages = documentItemPages(item, limits);
      if (pages === null) {
        skipped.push(`${label} — check the pages and their times`);
        continue;
      }
      for (const { page, durationMs } of pages) {
        steps.push({
          position,
          name,
          kind: 'document',
          page,
          durationMs,
          fit: item.fit,
          src: ROUTES.mediaPage(item.media.id, page),
        });
      }
      continue;
    }
    if (item.source === 'media' && item.media.kind === 'video') {
      const { id, durationMs } = item.media;
      if (durationMs === null) skipped.push(`${label} — video length unknown`);
      else
        steps.push({
          position,
          name,
          kind: 'video',
          durationMs,
          fit: item.fit,
          src: ROUTES.mediaPreview(id),
        });
      continue;
    }
    const duration = parseImageDuration(item.durationText, limits);
    if (!duration.ok) {
      skipped.push(`${label} — check the duration`);
      continue;
    }
    const turn = { position, name, durationMs: duration.ms };
    if (item.source === 'media') {
      steps.push({
        ...turn,
        kind: 'image',
        src: ROUTES.mediaPreview(item.media.id),
        fit: item.fit,
      });
    } else if (item.source === 'app') {
      steps.push({ ...turn, kind: 'app', content: item.app.content });
    } else {
      // Only the kind and name travel with a placeholder, never a web address or a map.
      steps.push({ ...turn, kind: item.source });
    }
  }
  return { steps, skipped, waiting };
}
