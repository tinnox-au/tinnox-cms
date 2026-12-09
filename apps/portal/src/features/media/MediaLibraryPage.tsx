import type { LibraryKind } from '../../lib/mediaLibraryList.ts';
import { MediaLibrary } from './library/MediaLibrary.tsx';

export type MediaLibraryKind = LibraryKind;

/**
 * The media library, filtered by kind: `/media` lists every file ("All media"),
 * `/media/images` the images, `/media/videos` the videos and `/media/documents` the PDF
 * documents (CMS-17; a document's pages are never listed). The page is
 * `library/MediaLibrary.tsx` (docs/portal-v2/stage-a.md, section 3.2).
 */
export function MediaLibraryPage({ kind }: { readonly kind: MediaLibraryKind }) {
  return <MediaLibrary kind={kind} />;
}
