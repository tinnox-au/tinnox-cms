import { ROUTES } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-react';
import { media } from '../../../lib/mediaLibrary.test-support.ts';
import { MediaPreview } from './MediaPreview.tsx';

const BROCHURE = media(4, 'image', {
  kind: 'document',
  mimeType: 'application/pdf',
  name: 'Brochure',
  originalName: 'brochure.pdf',
  pageCount: 3,
});

describe('MediaPreview: a document (CMS-17)', () => {
  it('shows page 1, and every page in a strip that chooses the page shown', async () => {
    const screen = await render(<MediaPreview media={BROCHURE} name="Brochure" />);
    // No server answers in a component test, so the picture may fail to load; the box says
    // which page it asks for, and the image its address.
    const preview = screen.getByTestId('media-detail-preview');
    await expect.element(preview).toHaveAttribute('data-page', '1');
    expect(preview.element().querySelector('img')?.getAttribute('src') ?? null).toBeOneOf([
      ROUTES.mediaPage(BROCHURE.id, 1),
      null,
    ]);

    const strip = screen.getByRole('navigation', { name: 'Pages of Brochure' });
    expect(strip.getByTestId('media-detail-page').elements()).toHaveLength(3);
    expect(
      strip
        .getByTestId('media-detail-page')
        .elements()
        .map((b) => b.querySelector('img')?.getAttribute('src')),
    ).toEqual([1, 2, 3].map((n) => ROUTES.mediaPageThumbnail(BROCHURE.id, n)));
    await expect
      .element(strip.getByRole('button', { name: 'Page 1 of 3' }))
      .toHaveAttribute('aria-current', 'page');

    await strip.getByRole('button', { name: 'Page 3 of 3' }).click();
    await expect.element(preview).toHaveAttribute('data-page', '3');
    await expect
      .element(strip.getByRole('button', { name: 'Page 3 of 3' }))
      .toHaveAttribute('aria-current', 'page');
  });

  it('says a document being converted has no preview yet, and shows no strip', async () => {
    const screen = await render(
      <MediaPreview
        media={{ ...BROCHURE, status: 'processing', pageCount: null }}
        name="Brochure"
      />,
    );
    await expect.element(screen.getByText('Converting')).toBeVisible();
    await expect
      .element(screen.getByText('No preview until every page has been converted.'))
      .toBeVisible();
    await expect.element(screen.getByTestId('media-detail-pages')).not.toBeInTheDocument();
  });
});

describe('MediaPreview: a video', () => {
  it('says that screens play it without sound unless theirs is on', async () => {
    const screen = await render(<MediaPreview media={media(2, 'video')} name="Welcome film" />);
    await expect
      .element(
        screen.getByText(
          'Starts muted. A screen plays video without sound unless sound is on for that screen.',
        ),
      )
      .toBeVisible();
  });
});
