import { ROUTES } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-react';
import { PreviewThumb } from './MediaThumb.tsx';
import { PlaylistMosaic } from './PlaylistMosaic.tsx';

/** A media id of its own for each case, so the requests of one case never answer another. */
const idFor = (n: number): string => `22222222-2222-4222-8222-${String(n).padStart(12, '0')}`;

/**
 * The addresses the browser asked for that name this media id. No server answers them here, so
 * the thumbnail ends failed; the request is what this checks.
 */
async function requestsFor(id: string): Promise<string[]> {
  const asked = (): string[] =>
    performance
      .getEntriesByType('resource')
      .map((entry) => new URL(entry.name).pathname)
      .filter((path) => path.includes(id));
  await expect.poll(asked).not.toEqual([]);
  return [...new Set(asked())];
}

describe('PreviewThumb', () => {
  it("asks for a video's original and for the thumbnail of anything else", async () => {
    const cases = [
      ['video', ROUTES.mediaPreview],
      ['image', ROUTES.mediaThumbnail],
      // A document's preview address is the PDF; its thumbnail is page 1's JPEG (CMS-17).
      ['document', ROUTES.mediaThumbnail],
      // A mixed playlist's mosaic does not know the kind: the thumbnail address serves a video's
      // original and an image's or a document's JPEG, never a PDF.
      ['unknown', ROUTES.mediaThumbnail],
    ] as const;
    for (const [n, [kind, route]] of cases.entries()) {
      const id = idFor(n + 1);
      await render(<PreviewThumb mediaId={id} kind={kind} />);
      expect(await requestsFor(id), kind).toEqual([route(id)]);
    }
  });

  it('never asks for the PDF of a document in a mixed playlist mosaic', async () => {
    const id = idFor(9);
    await render(<PlaylistMosaic mediaIds={[id]} kinds={['image', 'document']} />);
    expect(await requestsFor(id)).toEqual([ROUTES.mediaThumbnail(id)]);
  });
});
